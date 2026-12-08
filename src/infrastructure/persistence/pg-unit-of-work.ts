import type { Pool } from 'pg';
import { TenantRepositories, TenantUnitOfWork } from '../../application/ports/unit-of-work.js';
import {
  PgAuditLogRepository,
  PgPolicyRepository,
  PgTenantRepository,
  PgUserRepository,
  PgVendorRepository,
  PgWebhookRepository
} from './pg-core-repos.js';
import { PgInvoiceRepository, PgPaymentBatchRepository } from './pg-invoice-repos.js';
import { PgPurchaseOrderRepository } from './pg-procurement-repos.js';

export class PgTenantUnitOfWork implements TenantUnitOfWork {
  public readonly tenants: PgTenantRepository;

  constructor(private readonly pool: Pool) {
    this.tenants = new PgTenantRepository(pool);
  }

  async runInTenantTx<T>(
    tenantId: string,
    fn: (repos: TenantRepositories) => Promise<T>,
    advisoryLockKey?: string
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      if (advisoryLockKey) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [advisoryLockKey]);
      }

      const repos: TenantRepositories = {
        tenants: new PgTenantRepository(client),
        policies: new PgPolicyRepository(client),
        users: new PgUserRepository(client),
        vendors: new PgVendorRepository(client),
        purchaseOrders: new PgPurchaseOrderRepository(client),
        invoices: new PgInvoiceRepository(client),
        paymentBatches: new PgPaymentBatchRepository(client),
        auditLogs: new PgAuditLogRepository(client),
        webhooks: new PgWebhookRepository(client)
      };

      const result = await fn(repos);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
