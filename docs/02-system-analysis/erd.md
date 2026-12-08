# Entity-Relationship Diagram & Data Integrity Specification (v2.0)

This document defines the PostgreSQL 16 relational schema for the **B2B Invoice Reconciliation & Multi-Level Approval Engine (Commercial MVP v2.0)**. Across **17 tables** (`0001_initial.sql` + `0002_mvp_v2.sql`), the schema enforces integer-cent monetary precision (`BIGINT`), composite tenant foreign keys, `FORCE ROW LEVEL SECURITY` on all **16 tenant-scoped tables**, and trigger-enforced append-only immutability on `audit_logs`.

## 1. Entity-Relationship Diagram (17 Tables)

```mermaid
erDiagram
    tenants ||--|| tenant_policies : "configures"
    tenants ||--o{ users : "authenticates"
    tenants ||--o{ vendors : "governs"
    tenants ||--o{ purchase_orders : "owns"
    tenants ||--o{ invoices : "owns"
    tenants ||--o{ payment_batches : "exports"
    tenants ||--o{ webhooks : "subscribes"
    tenants ||--o{ idempotency_keys : "scopes"
    tenants ||--o{ audit_logs : "records"

    vendors ||--o{ purchase_orders : "supplies"
    vendors ||--o{ invoices : "bills"

    purchase_orders ||--|{ purchase_order_lines : "contains"
    purchase_orders ||--o{ goods_receipts : "receives against"
    purchase_orders ||--o{ invoices : "billed by"

    goods_receipts ||--|{ goods_receipt_lines : "records"

    invoices ||--|{ invoice_lines : "itemizes"
    invoices ||--o{ approval_steps : "routed through"
    invoices ||--o| invoice_attachments : "attaches"
    invoices ||--o{ idempotency_keys : "created via"
    payment_batches ||--o{ invoices : "batches"

    webhooks ||--o{ webhook_deliveries : "logs"

    tenants {
        uuid id PK
        text slug UK "Unique workspace slug"
        text name
        timestamptz created_at
    }

    tenant_policies {
        uuid tenant_id PK,FK "FK -> tenants.id"
        int price_tolerance_bps "Default 200 (2.00%)"
        int qty_tolerance_bps "Default 0"
        bigint amount_tolerance_cents "Default 5000 ($50.00)"
        bigint l1_max_cents "Default 500000 ($5,000.00)"
        bigint l2_max_cents "Default 2500000 ($25,000.00)"
        timestamptz updated_at
    }

    users {
        uuid id PK
        uuid tenant_id FK "FK -> tenants.id"
        text email UK "Unique per tenant"
        text name
        text role "TENANT_ADMIN|SUBMITTER|WAREHOUSE|FINANCE_L1|FINANCE_L2|CFO"
        text password_hash "Node scrypt salt:hash"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    vendors {
        uuid id PK
        uuid tenant_id FK "Composite UK (tenant_id, id)"
        text vendor_code UK "Unique per tenant"
        text name
        text tax_id
        int payment_terms_days
        char4 bank_account_last4
        text status "ACTIVE|BLOCKED"
        timestamptz created_at
        timestamptz updated_at
    }

    purchase_orders {
        uuid id PK
        uuid tenant_id FK "Composite UK (tenant_id, id)"
        uuid vendor_id FK "Nullable composite FK -> vendors"
        text po_number UK "Unique per tenant"
        text vendor_name
        char3 currency
        bigint total_cents
        text status "OPEN|PARTIALLY_RECEIVED|RECEIVED|CLOSED"
        timestamptz created_at
    }

    purchase_order_lines {
        uuid id PK
        uuid tenant_id FK "Composite FK -> purchase_orders"
        uuid purchase_order_id FK
        text sku UK "Unique per (tenant_id, po_id, sku)"
        text description
        int ordered_qty
        bigint unit_price_cents
    }

    goods_receipts {
        uuid id PK
        uuid tenant_id FK "Composite FK -> purchase_orders"
        uuid purchase_order_id FK
        text receipt_number UK "Unique per tenant"
        timestamptz received_at
        text received_by
    }

    goods_receipt_lines {
        uuid id PK
        uuid tenant_id FK "Composite FK -> goods_receipts"
        uuid goods_receipt_id FK
        text sku UK "Unique per (tenant_id, gr_id, sku)"
        int received_qty
    }

    payment_batches {
        uuid id PK
        uuid tenant_id FK "Composite UK (tenant_id, id)"
        text batch_number UK "Unique per tenant"
        int invoice_count
        bigint total_cents
        text csv_content "RFC-4180 export"
        text exported_by
        timestamptz created_at
    }

    invoices {
        uuid id PK
        uuid tenant_id FK "Composite FK -> purchase_orders"
        uuid purchase_order_id FK
        uuid vendor_id FK "Nullable composite FK -> vendors"
        uuid payment_batch_id FK "Nullable composite FK -> payment_batches"
        text invoice_number UK "Unique per tenant"
        text vendor_name
        char3 currency
        bigint total_cents
        text status "SUBMITTED|PENDING_APPROVAL|DISCREPANCY_HOLD|ESCALATED|APPROVED|EXPORTED|PAID|REJECTED"
        text match_status "MATCHED|VARIANCE_DETECTED"
        jsonb match_summary
        text current_approval_level "NULL|FINANCE_L1|FINANCE_L2|CFO"
        text submitted_by
        text rejection_reason "Nullable"
        date invoice_date
        date due_date
        text payment_reference "Nullable"
        timestamptz paid_at "Nullable"
        timestamptz created_at
        timestamptz updated_at
    }

    invoice_lines {
        uuid id PK
        uuid tenant_id FK "Composite FK -> invoices"
        uuid invoice_id FK
        text sku UK "Unique per (tenant_id, invoice_id, sku)"
        text description
        int invoiced_qty
        bigint unit_price_cents
        bigint line_total_cents
    }

    invoice_attachments {
        uuid id PK
        uuid tenant_id FK "Composite FK -> invoices"
        uuid invoice_id UK "Unique per (tenant_id, invoice_id)"
        text file_name
        text mime_type "application/pdf|image/png|image/jpeg"
        int size_bytes
        bytea content_bytea "Magic-byte verified <= 5MB"
        text uploaded_by
        timestamptz created_at
    }

    approval_steps {
        uuid id PK
        uuid tenant_id FK "Composite FK -> invoices"
        uuid invoice_id FK
        int step_order UK "Unique per (tenant_id, invoice_id, step_order)"
        text required_role "FINANCE_L1|FINANCE_L2|CFO"
        text status "PENDING|APPROVED|REJECTED|SKIPPED"
        text acted_by "Nullable"
        text comment "Nullable"
        timestamptz acted_at "Nullable"
        timestamptz created_at
    }

    idempotency_keys {
        uuid tenant_id PK,FK "Composite PK (tenant_id, idempotency_key)"
        text idempotency_key PK
        char64 request_hash "SHA-256 canonical body digest"
        int response_status
        jsonb response_body
        uuid invoice_id "Nullable"
        timestamptz created_at
    }

    webhooks {
        uuid id PK
        uuid tenant_id FK "Composite UK (tenant_id, id)"
        text url
        text secret "HMAC-SHA256 signing key"
        text_arr events "Subscribed domain event names"
        boolean is_active
        timestamptz created_at
    }

    webhook_deliveries {
        bigserial id PK
        uuid tenant_id FK "Composite FK -> webhooks"
        uuid webhook_id FK
        text event_type
        jsonb payload
        text status "DELIVERED|FAILED"
        int response_status "Nullable"
        text error_message "Nullable"
        timestamptz attempted_at
    }

    audit_logs {
        bigserial id PK
        uuid tenant_id FK "FK -> tenants.id"
        text entity_type "INVOICE|APPROVAL_STEP|POLICY|USER|VENDOR|PURCHASE_ORDER|GOODS_RECEIPT|PAYMENT_BATCH|WEBHOOK"
        uuid entity_id
        text action
        text from_status "Nullable"
        text to_status "Nullable"
        text actor_id
        text actor_role
        jsonb metadata
        timestamptz created_at
    }
```

## 2. Composite Foreign Keys & Integer-Cent Precision

### Composite Tenant Foreign Keys
All tenant-owned child tables include `tenant_id` and bind to parent rows via composite foreign keys `(tenant_id, parent_id)`:

- `purchase_orders (tenant_id, vendor_id) -> vendors (tenant_id, id)`
- `purchase_order_lines (tenant_id, purchase_order_id) -> purchase_orders (tenant_id, id)`
- `goods_receipts (tenant_id, purchase_order_id) -> purchase_orders (tenant_id, id)`
- `goods_receipt_lines (tenant_id, goods_receipt_id) -> goods_receipts (tenant_id, id)`
- `invoices (tenant_id, purchase_order_id) -> purchase_orders (tenant_id, id)`
- `invoices (tenant_id, vendor_id) -> vendors (tenant_id, id)`
- `invoices (tenant_id, payment_batch_id) -> payment_batches (tenant_id, id)`
- `invoice_lines (tenant_id, invoice_id) -> invoices (tenant_id, id)`
- `invoice_attachments (tenant_id, invoice_id) -> invoices (tenant_id, id)`
- `approval_steps (tenant_id, invoice_id) -> invoices (tenant_id, id)`
- `webhook_deliveries (tenant_id, webhook_id) -> webhooks (tenant_id, id)`

This prevents cross-tenant relational attachment even if an application query supplies a valid UUID belonging to another tenant.

### Integer-Cent Monetary Representation
- All monetary columns (`total_cents`, `unit_price_cents`, `line_total_cents`, `amount_tolerance_cents`, `l1_max_cents`, `l2_max_cents`) use `BIGINT` integer cents.
- Tolerance percentages (`price_tolerance_bps`, `qty_tolerance_bps`) use `INT` basis points (`100 bps = 1.00%`).
- `tenant_policies` enforces `CHECK (l2_max_cents > l1_max_cents)` at the database layer.

## 3. Row-Level Security (RLS) Isolation Across All 16 Tenant Tables

Every tenant-scoped table—`tenant_policies`, `users`, `vendors`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`, `goods_receipt_lines`, `payment_batches`, `invoices`, `invoice_lines`, `invoice_attachments`, `approval_steps`, `idempotency_keys`, `webhooks`, `webhook_deliveries`, and `audit_logs`—enforces:

1. **RLS Activation**: `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` so policies apply even to table owners.
2. **Non-Superuser Runtime Role**: Application traffic runs as `invoice_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`). In v2.0, `invoice_app` also receives `INSERT ON tenants` to allow self-service workspace provisioning (`POST /api/v1/tenants`), plus `SELECT, INSERT, UPDATE, DELETE` on the 15 mutable tenant tables and `USAGE, SELECT` on sequences (`audit_logs_id_seq`, `webhook_deliveries_id_seq`).
3. **Transaction-Local Session Context**: `PgUnitOfWork` opens a transaction and executes:
   ```sql
   SELECT set_config('app.current_tenant_id', $1, true);
   ```
   guaranteeing automatic reset on `COMMIT` or `ROLLBACK`.
4. **Fail-Closed Policy Expression**:
   ```sql
   tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
   ```
   Without `app.current_tenant_id` set, `invoice_app` sees `0` rows on all 16 tables.

## 4. Append-Only Audit Trail Immutability

`audit_logs` covers all 9 auditable entity types (`INVOICE`, `APPROVAL_STEP`, `POLICY`, `USER`, `VENDOR`, `PURCHASE_ORDER`, `GOODS_RECEIPT`, `PAYMENT_BATCH`, `WEBHOOK`) and enforces immutability via two layers:

1. **Least-Privilege Grants**: `invoice_app` holds only `SELECT, INSERT ON audit_logs` and `USAGE, SELECT ON SEQUENCE audit_logs_id_seq`.
2. **Trigger Guard**: `prevent_audit_log_mutation()` (`BEFORE UPDATE OR DELETE`) raises `ERRCODE = '42501'` (`insufficient_privilege`), preventing any mutation or deletion even under administrative sessions.
