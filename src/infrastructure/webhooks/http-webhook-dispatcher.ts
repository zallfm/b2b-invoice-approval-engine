import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import { WebhookDispatcher } from '../../application/ports/security.js';

interface ActiveWebhookRow {
  id: string;
  url: string;
  secret: string;
  events: string[];
}

export class HttpWebhookDispatcher implements WebhookDispatcher {
  constructor(private readonly pool: Pool) {}

  async dispatchForTenant(
    tenantId: string,
    eventType: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      const res = await client.query<ActiveWebhookRow>(
        `SELECT id, url, secret, events
         FROM webhooks
         WHERE is_active = true AND ($1 = ANY(events) OR '*' = ANY(events))`,
        [eventType]
      );
      await client.query('COMMIT');

      if (res.rows.length === 0) return;

      const body = JSON.stringify({ eventType, tenantId, timestamp: new Date().toISOString(), data: payload });
      await Promise.all(res.rows.map((hook) => this.deliverOne(tenantId, hook, eventType, payload, body)));
    } catch {
      await client.query('ROLLBACK').catch(() => {});
    } finally {
      client.release();
    }
  }

  private async deliverOne(
    tenantId: string,
    hook: ActiveWebhookRow,
    eventType: string,
    payload: Record<string, unknown>,
    body: string
  ): Promise<void> {
    const sig = createHmac('sha256', hook.secret).update(body).digest('hex');
    let status: 'DELIVERED' | 'FAILED' = 'FAILED';
    let responseStatus: number | null = null;
    let errorMessage: string | null = null;

    try {
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Event': eventType,
          'X-Webhook-Signature': `sha256=${sig}`
        },
        body,
        signal: AbortSignal.timeout(3000)
      });
      responseStatus = res.status;
      status = res.ok ? 'DELIVERED' : 'FAILED';
      if (!res.ok) {
        errorMessage = `HTTP ${res.status}`;
      }
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : 'Delivery failed';
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      await client.query(
        `INSERT INTO webhook_deliveries
          (tenant_id, webhook_id, event_type, payload, status, response_status, error_message)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenantId, hook.id, eventType, JSON.stringify(payload), status, responseStatus, errorMessage]
      );
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => {});
    } finally {
      client.release();
    }
  }
}
