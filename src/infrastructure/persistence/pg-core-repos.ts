import type { Pool, PoolClient } from 'pg';
import {
  AuditLogRecord,
  AuditLogRepository,
  PolicyRecord,
  PolicyRepository,
  TenantRecord,
  TenantRepository,
  UserRecord,
  UserRepository,
  VendorRecord,
  VendorRepository,
  WebhookDeliveryRecord,
  WebhookRecord,
  WebhookRepository
} from '../../application/ports/repositories.js';
import { conflictError } from '../../domain/errors.js';
import { Role } from '../../domain/roles.js';

export function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function isPgUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

export class PgTenantRepository implements TenantRepository {
  constructor(private readonly db: Pool | PoolClient) {}

  async list(): Promise<TenantRecord[]> {
    const res = await this.db.query<{ id: string; slug: string; name: string; created_at: Date }>(
      'SELECT id, slug, name, created_at FROM tenants ORDER BY name ASC'
    );
    return res.rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      createdAt: toIso(r.created_at)
    }));
  }

  async findById(id: string): Promise<TenantRecord | null> {
    const res = await this.db.query<{ id: string; slug: string; name: string; created_at: Date }>(
      'SELECT id, slug, name, created_at FROM tenants WHERE id = $1',
      [id]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { id: r.id, slug: r.slug, name: r.name, createdAt: toIso(r.created_at) };
  }

  async create(input: { id: string; slug: string; name: string }): Promise<TenantRecord> {
    try {
      const res = await this.db.query<{ id: string; slug: string; name: string; created_at: Date }>(
        'INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3) RETURNING id, slug, name, created_at',
        [input.id, input.slug, input.name]
      );
      const r = res.rows[0];
      return { id: r.id, slug: r.slug, name: r.name, createdAt: toIso(r.created_at) };
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflictError('DUPLICATE_TENANT_SLUG', `Tenant slug "${input.slug}" already exists`);
      }
      throw err;
    }
  }
}

export class PgPolicyRepository implements PolicyRepository {
  constructor(private readonly client: PoolClient) {}

  private mapRow(r: Record<string, unknown>): PolicyRecord {
    return {
      tenantId: String(r.tenant_id),
      priceToleranceBps: Number(r.price_tolerance_bps),
      qtyToleranceBps: Number(r.qty_tolerance_bps),
      amountToleranceCents: Number(r.amount_tolerance_cents),
      l1MaxCents: Number(r.l1_max_cents),
      l2MaxCents: Number(r.l2_max_cents),
      updatedAt: toIso(r.updated_at as Date)
    };
  }

  async findByTenantId(tenantId: string): Promise<PolicyRecord | null> {
    const res = await this.client.query(
      'SELECT * FROM tenant_policies WHERE tenant_id = $1',
      [tenantId]
    );
    return res.rowCount ? this.mapRow(res.rows[0]) : null;
  }

  async insertDefault(tenantId: string): Promise<PolicyRecord> {
    const res = await this.client.query(
      'INSERT INTO tenant_policies (tenant_id) VALUES ($1) RETURNING *',
      [tenantId]
    );
    return this.mapRow(res.rows[0]);
  }

  async update(
    tenantId: string,
    input: Omit<PolicyRecord, 'tenantId' | 'updatedAt'>
  ): Promise<PolicyRecord | null> {
    const res = await this.client.query(
      `UPDATE tenant_policies
       SET price_tolerance_bps = $1, qty_tolerance_bps = $2, amount_tolerance_cents = $3,
           l1_max_cents = $4, l2_max_cents = $5, updated_at = now()
       WHERE tenant_id = $6 RETURNING *`,
      [
        input.priceToleranceBps,
        input.qtyToleranceBps,
        input.amountToleranceCents,
        input.l1MaxCents,
        input.l2MaxCents,
        tenantId
      ]
    );
    return res.rowCount ? this.mapRow(res.rows[0]) : null;
  }
}

export class PgUserRepository implements UserRepository {
  constructor(private readonly client: PoolClient) {}

  private mapPublic(r: Record<string, unknown>): Omit<UserRecord, 'passwordHash'> {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      email: String(r.email),
      name: String(r.name),
      role: r.role as Role,
      isActive: Boolean(r.is_active),
      createdAt: toIso(r.created_at as Date),
      updatedAt: toIso(r.updated_at as Date)
    };
  }

  async list() {
    const res = await this.client.query(
      'SELECT id, tenant_id, email, name, role, is_active, created_at, updated_at FROM users ORDER BY created_at ASC'
    );
    return res.rows.map((r) => this.mapPublic(r));
  }

  async findById(id: string): Promise<UserRecord | null> {
    const res = await this.client.query('SELECT * FROM users WHERE id = $1', [id]);
    if (!res.rowCount) return null;
    const r = res.rows[0];
    return { ...this.mapPublic(r), passwordHash: String(r.password_hash) };
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.client.query('SELECT * FROM users WHERE email = $1', [email]);
    if (!res.rowCount) return null;
    const r = res.rows[0];
    return { ...this.mapPublic(r), passwordHash: String(r.password_hash) };
  }

  async create(input: {
    id: string;
    tenantId: string;
    email: string;
    name: string;
    role: Role;
    passwordHash: string;
  }) {
    try {
      const res = await this.client.query(
        `INSERT INTO users (id, tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, tenant_id, email, name, role, is_active, created_at, updated_at`,
        [input.id, input.tenantId, input.email, input.name, input.role, input.passwordHash]
      );
      return this.mapPublic(res.rows[0]);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflictError('DUPLICATE_USER_EMAIL', `User ${input.email} already exists`);
      }
      throw err;
    }
  }

  async update(id: string, input: Partial<Pick<UserRecord, 'role' | 'isActive' | 'name'>>) {
    const res = await this.client.query(
      `UPDATE users
       SET role = COALESCE($1, role),
           is_active = COALESCE($2, is_active),
           name = COALESCE($3, name),
           updated_at = now()
       WHERE id = $4
       RETURNING id, tenant_id, email, name, role, is_active, created_at, updated_at`,
      [input.role ?? null, input.isActive ?? null, input.name ?? null, id]
    );
    return res.rowCount ? this.mapPublic(res.rows[0]) : null;
  }
}

export class PgVendorRepository implements VendorRepository {
  constructor(private readonly client: PoolClient) {}

  private mapRow(r: Record<string, unknown>): VendorRecord {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      vendorCode: String(r.vendor_code),
      name: String(r.name),
      taxId: String(r.tax_id),
      paymentTermsDays: Number(r.payment_terms_days),
      bankAccountLast4: String(r.bank_account_last4).trim(),
      status: r.status as 'ACTIVE' | 'BLOCKED',
      createdAt: toIso(r.created_at as Date),
      updatedAt: toIso(r.updated_at as Date)
    };
  }

  async list() {
    const res = await this.client.query('SELECT * FROM vendors ORDER BY vendor_code ASC');
    return res.rows.map((r) => this.mapRow(r));
  }

  async findById(id: string) {
    const res = await this.client.query('SELECT * FROM vendors WHERE id = $1', [id]);
    return res.rowCount ? this.mapRow(res.rows[0]) : null;
  }

  async findByName(name: string) {
    const res = await this.client.query(
      'SELECT * FROM vendors WHERE LOWER(name) = LOWER($1) LIMIT 1',
      [name]
    );
    return res.rowCount ? this.mapRow(res.rows[0]) : null;
  }

  async create(input: {
    id: string;
    tenantId: string;
    vendorCode: string;
    name: string;
    taxId: string;
    paymentTermsDays: number;
    bankAccountLast4: string;
  }) {
    try {
      const res = await this.client.query(
        `INSERT INTO vendors (id, tenant_id, vendor_code, name, tax_id, payment_terms_days, bank_account_last4)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.vendorCode,
          input.name,
          input.taxId,
          input.paymentTermsDays,
          input.bankAccountLast4
        ]
      );
      return this.mapRow(res.rows[0]);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflictError('DUPLICATE_VENDOR_CODE', `Vendor code ${input.vendorCode} already exists`);
      }
      throw err;
    }
  }

  async update(
    id: string,
    input: Partial<Pick<VendorRecord, 'status' | 'paymentTermsDays' | 'name' | 'taxId' | 'bankAccountLast4'>>
  ) {
    const res = await this.client.query(
      `UPDATE vendors
       SET status = COALESCE($1, status),
           payment_terms_days = COALESCE($2, payment_terms_days),
           name = COALESCE($3, name),
           tax_id = COALESCE($4, tax_id),
           bank_account_last4 = COALESCE($5, bank_account_last4),
           updated_at = now()
       WHERE id = $6 RETURNING *`,
      [
        input.status ?? null,
        input.paymentTermsDays ?? null,
        input.name ?? null,
        input.taxId ?? null,
        input.bankAccountLast4 ?? null,
        id
      ]
    );
    return res.rowCount ? this.mapRow(res.rows[0]) : null;
  }
}

export class PgAuditLogRepository implements AuditLogRepository {
  constructor(private readonly client: PoolClient) {}

  private mapRow(r: Record<string, unknown>): AuditLogRecord {
    return {
      id: Number(r.id),
      entityType: String(r.entity_type),
      entityId: String(r.entity_id),
      action: String(r.action),
      fromStatus: r.from_status ? String(r.from_status) : null,
      toStatus: r.to_status ? String(r.to_status) : null,
      actorId: String(r.actor_id),
      actorRole: String(r.actor_role),
      metadata: (r.metadata ?? {}) as Record<string, unknown>,
      createdAt: toIso(r.created_at as Date)
    };
  }

  async append(input: {
    tenantId: string;
    entityType: string;
    entityId: string;
    action: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    actorId: string;
    actorRole: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.client.query(
      `INSERT INTO audit_logs
        (tenant_id, entity_type, entity_id, action, from_status, to_status, actor_id, actor_role, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        input.tenantId,
        input.entityType,
        input.entityId,
        input.action,
        input.fromStatus ?? null,
        input.toStatus ?? null,
        input.actorId,
        input.actorRole,
        JSON.stringify(input.metadata ?? {})
      ]
    );
  }

  async listByEntity(entityId: string): Promise<AuditLogRecord[]> {
    const res = await this.client.query(
      'SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY id ASC',
      [entityId]
    );
    return res.rows.map((r) => this.mapRow(r));
  }

  async listTenant(filters: {
    entityType?: string;
    action?: string;
    actorRole?: string;
  }): Promise<AuditLogRecord[]> {
    const res = await this.client.query(
      `SELECT * FROM audit_logs
       WHERE ($1::text IS NULL OR entity_type = $1)
         AND ($2::text IS NULL OR action = $2)
         AND ($3::text IS NULL OR actor_role = $3)
       ORDER BY id DESC
       LIMIT 500`,
      [filters.entityType ?? null, filters.action ?? null, filters.actorRole ?? null]
    );
    return res.rows.map((r) => this.mapRow(r));
  }
}

export class PgWebhookRepository implements WebhookRepository {
  constructor(private readonly client: PoolClient) {}

  async list(): Promise<WebhookRecord[]> {
    const res = await this.client.query(
      'SELECT id, url, events, is_active, created_at FROM webhooks ORDER BY created_at DESC'
    );
    return res.rows.map((r) => ({
      id: r.id,
      url: r.url,
      events: r.events,
      isActive: r.is_active,
      createdAt: toIso(r.created_at)
    }));
  }

  async create(input: {
    id: string;
    tenantId: string;
    url: string;
    secret: string;
    events: string[];
  }): Promise<WebhookRecord> {
    const res = await this.client.query(
      `INSERT INTO webhooks (id, tenant_id, url, secret, events)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, url, events, is_active, created_at`,
      [input.id, input.tenantId, input.url, input.secret, input.events]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      url: r.url,
      events: r.events,
      isActive: r.is_active,
      createdAt: toIso(r.created_at)
    };
  }

  async delete(id: string): Promise<boolean> {
    const res = await this.client.query('DELETE FROM webhooks WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async listDeliveries(): Promise<WebhookDeliveryRecord[]> {
    const res = await this.client.query(
      'SELECT * FROM webhook_deliveries ORDER BY id DESC LIMIT 100'
    );
    return res.rows.map((r) => ({
      id: Number(r.id),
      webhookId: r.webhook_id,
      eventType: r.event_type,
      payload: r.payload,
      status: r.status,
      responseStatus: r.response_status,
      errorMessage: r.error_message,
      attemptedAt: toIso(r.attempted_at)
    }));
  }
}
