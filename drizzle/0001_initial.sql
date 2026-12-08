-- Initial schema for Multi-Tenant B2B Invoice Reconciliation & Approval Engine

CREATE TABLE IF NOT EXISTS _schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'invoice_app') THEN
    CREATE ROLE invoice_app LOGIN PASSWORD 'invoice_app_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  ELSE
    ALTER ROLE invoice_app WITH LOGIN PASSWORD 'invoice_app_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

CREATE TABLE tenants (
  id UUID PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_policies (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  price_tolerance_bps INT NOT NULL DEFAULT 200 CHECK (price_tolerance_bps >= 0 AND price_tolerance_bps <= 10000),
  qty_tolerance_bps INT NOT NULL DEFAULT 0 CHECK (qty_tolerance_bps >= 0 AND qty_tolerance_bps <= 10000),
  amount_tolerance_cents BIGINT NOT NULL DEFAULT 5000 CHECK (amount_tolerance_cents >= 0),
  l1_max_cents BIGINT NOT NULL DEFAULT 500000 CHECK (l1_max_cents > 0),
  l2_max_cents BIGINT NOT NULL DEFAULT 2500000 CHECK (l2_max_cents > l1_max_cents),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchase_orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  po_number TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, po_number),
  UNIQUE (tenant_id, id)
);

CREATE TABLE purchase_order_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL,
  sku TEXT NOT NULL,
  description TEXT NOT NULL,
  ordered_qty INT NOT NULL CHECK (ordered_qty > 0),
  unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, purchase_order_id, sku)
);

CREATE TABLE goods_receipts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL,
  receipt_number TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_by TEXT NOT NULL,
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, receipt_number),
  UNIQUE (tenant_id, id)
);

CREATE TABLE goods_receipt_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  goods_receipt_id UUID NOT NULL,
  sku TEXT NOT NULL,
  received_qty INT NOT NULL CHECK (received_qty >= 0),
  FOREIGN KEY (tenant_id, goods_receipt_id) REFERENCES goods_receipts(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, goods_receipt_id, sku)
);

CREATE TABLE invoices (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL,
  invoice_number TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'PENDING_APPROVAL', 'DISCREPANCY_HOLD', 'ESCALATED', 'APPROVED', 'REJECTED')),
  match_status TEXT NOT NULL CHECK (match_status IN ('MATCHED', 'VARIANCE_DETECTED')),
  match_summary JSONB NOT NULL,
  current_approval_level TEXT NULL CHECK (current_approval_level IN ('FINANCE_L1', 'FINANCE_L2', 'CFO')),
  submitted_by TEXT NOT NULL,
  rejection_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, invoice_number),
  UNIQUE (tenant_id, id)
);

CREATE TABLE invoice_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  invoice_id UUID NOT NULL,
  sku TEXT NOT NULL,
  description TEXT NOT NULL,
  invoiced_qty INT NOT NULL CHECK (invoiced_qty > 0),
  unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents BIGINT NOT NULL CHECK (line_total_cents >= 0),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, invoice_id, sku)
);

CREATE TABLE approval_steps (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  invoice_id UUID NOT NULL,
  step_order INT NOT NULL CHECK (step_order > 0),
  required_role TEXT NOT NULL CHECK (required_role IN ('FINANCE_L1', 'FINANCE_L2', 'CFO')),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SKIPPED')),
  acted_by TEXT NULL,
  comment TEXT NULL,
  acted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, invoice_id, step_order)
);

CREATE TABLE idempotency_keys (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  invoice_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, idempotency_key)
);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('INVOICE', 'APPROVAL_STEP', 'POLICY')),
  entity_id UUID NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT NULL,
  to_status TEXT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_invoices_tenant_status ON invoices (tenant_id, status, created_at DESC);
CREATE INDEX idx_approval_steps_invoice ON approval_steps (tenant_id, invoice_id, step_order);
CREATE INDEX idx_audit_logs_entity ON audit_logs (tenant_id, entity_id, created_at ASC);

-- Row-Level Security across all 10 tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'tenant_policies',
    'purchase_orders',
    'purchase_order_lines',
    'goods_receipts',
    'goods_receipt_lines',
    'invoices',
    'invoice_lines',
    'approval_steps',
    'idempotency_keys',
    'audit_logs'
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

-- Append-only immutability trigger on audit_logs
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are prohibited'
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- Least-privilege runtime grants for invoice_app
GRANT USAGE ON SCHEMA public TO invoice_app;
GRANT SELECT ON tenants TO invoice_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenant_policies,
  purchase_orders,
  purchase_order_lines,
  goods_receipts,
  goods_receipt_lines,
  invoices,
  invoice_lines,
  approval_steps,
  idempotency_keys
TO invoice_app;
GRANT SELECT, INSERT ON audit_logs TO invoice_app;
GRANT USAGE, SELECT ON SEQUENCE audit_logs_id_seq TO invoice_app;
