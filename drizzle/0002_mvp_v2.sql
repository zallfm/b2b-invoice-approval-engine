-- v2.0 Commercial MVP Schema Migration (Users, Vendors, Attachments, Payout Batches, Webhooks)

CREATE TABLE users (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('TENANT_ADMIN', 'SUBMITTER', 'WAREHOUSE', 'FINANCE_L1', 'FINANCE_L2', 'CFO')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE TABLE vendors (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vendor_code TEXT NOT NULL,
  name TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  payment_terms_days INT NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0 AND payment_terms_days <= 365),
  bank_account_last4 CHAR(4) NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, vendor_code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE invoice_attachments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  invoice_id UUID NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes INT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  content_bytea BYTEA NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, invoice_id)
);

CREATE TABLE payment_batches (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  batch_number TEXT NOT NULL,
  invoice_count INT NOT NULL CHECK (invoice_count > 0),
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  csv_content TEXT NOT NULL,
  exported_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, batch_number),
  UNIQUE (tenant_id, id)
);

CREATE TABLE webhooks (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  events TEXT[] NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhook_deliveries (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  webhook_id UUID NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DELIVERED', 'FAILED')),
  response_status INT NULL,
  error_message TEXT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE purchase_orders
  ADD COLUMN vendor_id UUID NULL,
  ADD CONSTRAINT fk_purchase_orders_vendor
    FOREIGN KEY (tenant_id, vendor_id) REFERENCES vendors(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE invoices
  ADD COLUMN vendor_id UUID NULL,
  ADD COLUMN invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN due_date DATE NOT NULL DEFAULT (CURRENT_DATE + 30),
  ADD COLUMN payment_batch_id UUID NULL,
  ADD COLUMN payment_reference TEXT NULL,
  ADD COLUMN paid_at TIMESTAMPTZ NULL,
  ADD CONSTRAINT fk_invoices_vendor
    FOREIGN KEY (tenant_id, vendor_id) REFERENCES vendors(tenant_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_invoices_payment_batch
    FOREIGN KEY (tenant_id, payment_batch_id) REFERENCES payment_batches(tenant_id, id) ON DELETE SET NULL;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'invoices'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
      AND pg_get_constraintdef(oid) NOT LIKE '%match_status%'
  LOOP
    EXECUTE format('ALTER TABLE invoices DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE invoices
    ADD CONSTRAINT invoices_status_check
    CHECK (status IN ('SUBMITTED', 'PENDING_APPROVAL', 'DISCREPANCY_HOLD', 'ESCALATED', 'APPROVED', 'EXPORTED', 'PAID', 'REJECTED'));

  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'audit_logs'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%entity_type%'
  LOOP
    EXECUTE format('ALTER TABLE audit_logs DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_entity_type_check
    CHECK (entity_type IN ('INVOICE', 'APPROVAL_STEP', 'POLICY', 'USER', 'VENDOR', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'PAYMENT_BATCH', 'WEBHOOK'));
END $$;

CREATE INDEX idx_users_tenant_email ON users (tenant_id, email);
CREATE INDEX idx_vendors_tenant_code ON vendors (tenant_id, vendor_code);
CREATE INDEX idx_invoices_tenant_due ON invoices (tenant_id, due_date, status);
CREATE INDEX idx_webhook_deliveries_tenant ON webhook_deliveries (tenant_id, attempted_at DESC);

-- Row-Level Security on all 6 new tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users',
    'vendors',
    'invoice_attachments',
    'payment_batches',
    'webhooks',
    'webhook_deliveries'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;

-- Least-privilege runtime grants for invoice_app
GRANT INSERT ON tenants TO invoice_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users,
  vendors,
  invoice_attachments,
  payment_batches,
  webhooks,
  webhook_deliveries
TO invoice_app;
GRANT USAGE, SELECT ON SEQUENCE webhook_deliveries_id_seq TO invoice_app;
