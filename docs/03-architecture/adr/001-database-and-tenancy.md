# ADR-001: Multi-Tenant Database Isolation & Integer-Cent Financial Precision

- **Status**: Accepted (Updated for v2.0 Commercial MVP)
- **Date**: 2026-12-08
- **Deciders**: Platform Architecture & Backend Engineering

## Context

The B2B Invoice Reconciliation & Multi-Level Approval Engine hosts multiple independent corporate tenants (seeded `Acme Manufacturing Corp` and `Globex Logistics Group`, plus dynamically provisioned workspaces via `POST /api/v1/tenants`) within a single PostgreSQL 16 database. Across **17 tables** in v2.0—covering users, vendors, purchase orders, goods receipts, invoices, binary attachments, approval chains, payment batches, webhooks, idempotency keys, and audit logs—any cross-tenant data leak constitutes a critical security breach.

Simultaneously, the platform evaluates financial tolerances (`price_tolerance_bps`, `qty_tolerance_bps`, `amount_tolerance_cents`) and aggregates payment batches (`BIGINT` cents), where IEEE-754 floating-point drift (`0.1 + 0.2 !== 0.3`) would produce false discrepancy holds or payout reconciliation errors.

## Decision

We enforce a **Shared-Schema PostgreSQL 16 architecture hardened with `FORCE ROW LEVEL SECURITY` (RLS) across all 16 tenant-scoped tables, composite tenant foreign keys, a non-superuser runtime role (`invoice_app`), and `BIGINT` integer-cent monetary columns**.

1. **Row-Level Security Across All 16 Tenant Tables**:
   - Every tenant-owned table (`tenant_policies`, `users`, `vendors`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`, `goods_receipt_lines`, `payment_batches`, `invoices`, `invoice_lines`, `invoice_attachments`, `approval_steps`, `idempotency_keys`, `webhooks`, `webhook_deliveries`, `audit_logs`) enables both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
   - Policies enforce:
     ```sql
     tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
     ```
   - When `app.current_tenant_id` is unset or empty, `NULLIF(..., '')::uuid` evaluates to `NULL`, failing closed with zero visible rows and rejected writes.

2. **Non-Superuser Runtime Role (`invoice_app`) & 6-Role RBAC**:
   - Application traffic connects exclusively as `invoice_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`), preventing RLS bypass at runtime.
   - In v2.0, `invoice_app` holds `SELECT, INSERT ON tenants` (supporting self-service workspace creation) and `SELECT, INSERT, UPDATE, DELETE` on the 15 mutable tenant tables (`audit_logs` remains `SELECT, INSERT` only).
   - Above the database layer, application users authenticate against `users` (`scrypt` hashes) across **6 RBAC roles** (`TENANT_ADMIN`, `SUBMITTER`, `WAREHOUSE`, `FINANCE_L1`, `FINANCE_L2`, `CFO`) with strict Segregation of Duties (SoD).

3. **Transaction-Local Tenant Context (`PgUnitOfWork`)**:
   - `PgUnitOfWork.withTenant(tenantId, fn)` opens an ACID transaction and executes `SELECT set_config('app.current_tenant_id', $1, true)` so the setting resets automatically on `COMMIT` or `ROLLBACK` before returning connections to the pool.

4. **Composite Tenant Foreign Keys**:
   - Child tables reference `(tenant_id, parent_id)` instead of `parent_id` alone (including v2.0 `vendors`, `invoice_attachments`, `payment_batches`, and `webhook_deliveries`), making cross-tenant relational attachment impossible.

5. **Integer-Cent (`BIGINT`) & Basis-Point (`INT`) Math**:
   - All monetary fields use `BIGINT` integer cents and tolerance ratios use `INT` basis points (`100 bps = 1%`).

## Alternatives Considered

| Option | Operational Simplicity | Cross-Tenant Blast Radius | Connection Pooling Efficiency | Schema Migration Cost |
| --- | --- | --- | --- | --- |
| **Database-per-tenant** | Low (N pools, N backup schedules) | Lowest (physical DB separation) | Poor at scale | High (migrate N DBs) |
| **Schema-per-tenant** | Medium (`search_path` management) | Medium (`search_path` drift risk) | Medium (catalog/cache bloat) | High (DDL across N schemas) |
| **Shared-schema + `FORCE RLS` (Chosen)** | **High (1 pool, 2 deterministic migrations)** | **Low (fail-closed RLS + composite FKs)** | **High (single shared `pg` pool)** | **Low (`0001_initial` + `0002_mvp_v2`)** |

## Consequences

### Positive
- **Fail-closed defense-in-depth**: Querying any of the 16 tenant-scoped tables as `invoice_app` without `app.current_tenant_id` returns `0` rows.
- **Deterministic financial math**: Integer cents and basis points prevent rounding errors in 3-way matching, cumulative invoicing checks, and CSV batch totals.
- **Self-service onboarding without superuser app credentials**: Granting `INSERT ON tenants` while keeping `FORCE RLS` on all tenant data allows `POST /api/v1/tenants` to run through `invoice_app`.

### Negative & Mitigations
- **Mandatory UnitOfWork transaction boundary**: Tenant queries cannot run outside `PgUnitOfWork.withTenant`; enforced cleanly via the application `TenantUnitOfWork` port.
- **Separate migration credential**: `MIGRATION_DATABASE_URL` remains isolated from runtime `DATABASE_URL` (`invoice_app`) so DDL ownership and runtime least-privilege never mix.
