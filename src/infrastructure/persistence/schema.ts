import {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  }
});

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const tenantPolicies = pgTable('tenant_policies', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  priceToleranceBps: integer('price_tolerance_bps').notNull().default(200),
  qtyToleranceBps: integer('qty_tolerance_bps').notNull().default(0),
  amountToleranceCents: bigint('amount_tolerance_cents', { mode: 'number' }).notNull().default(5000),
  l1MaxCents: bigint('l1_max_cents', { mode: 'number' }).notNull().default(500000),
  l2MaxCents: bigint('l2_max_cents', { mode: 'number' }).notNull().default(2500000),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  passwordHash: text('password_hash').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const vendors = pgTable('vendors', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  vendorCode: text('vendor_code').notNull(),
  name: text('name').notNull(),
  taxId: text('tax_id').notNull(),
  paymentTermsDays: integer('payment_terms_days').notNull().default(30),
  bankAccountLast4: char('bank_account_last4', { length: 4 }).notNull(),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  poNumber: text('po_number').notNull(),
  vendorId: uuid('vendor_id'),
  vendorName: text('vendor_name').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const purchaseOrderLines = pgTable('purchase_order_lines', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  purchaseOrderId: uuid('purchase_order_id').notNull(),
  sku: text('sku').notNull(),
  description: text('description').notNull(),
  orderedQty: integer('ordered_qty').notNull(),
  unitPriceCents: bigint('unit_price_cents', { mode: 'number' }).notNull()
});

export const goodsReceipts = pgTable('goods_receipts', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  purchaseOrderId: uuid('purchase_order_id').notNull(),
  receiptNumber: text('receipt_number').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  receivedBy: text('received_by').notNull()
});

export const goodsReceiptLines = pgTable('goods_receipt_lines', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  goodsReceiptId: uuid('goods_receipt_id').notNull(),
  sku: text('sku').notNull(),
  receivedQty: integer('received_qty').notNull()
});

export const paymentBatches = pgTable('payment_batches', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  batchNumber: text('batch_number').notNull(),
  invoiceCount: integer('invoice_count').notNull(),
  totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
  csvContent: text('csv_content').notNull(),
  exportedBy: text('exported_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  purchaseOrderId: uuid('purchase_order_id').notNull(),
  vendorId: uuid('vendor_id'),
  invoiceNumber: text('invoice_number').notNull(),
  vendorName: text('vendor_name').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
  status: text('status').notNull(),
  matchStatus: text('match_status').notNull(),
  matchSummary: jsonb('match_summary').notNull().$type<Record<string, unknown>>(),
  currentApprovalLevel: text('current_approval_level'),
  submittedBy: text('submitted_by').notNull(),
  rejectionReason: text('rejection_reason'),
  invoiceDate: date('invoice_date').notNull(),
  dueDate: date('due_date').notNull(),
  paymentBatchId: uuid('payment_batch_id'),
  paymentReference: text('payment_reference'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const invoiceLines = pgTable('invoice_lines', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  sku: text('sku').notNull(),
  description: text('description').notNull(),
  invoicedQty: integer('invoiced_qty').notNull(),
  unitPriceCents: bigint('unit_price_cents', { mode: 'number' }).notNull(),
  lineTotalCents: bigint('line_total_cents', { mode: 'number' }).notNull()
});

export const invoiceAttachments = pgTable('invoice_attachments', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  contentBytea: bytea('content_bytea').notNull(),
  uploadedBy: text('uploaded_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const approvalSteps = pgTable('approval_steps', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  stepOrder: integer('step_order').notNull(),
  requiredRole: text('required_role').notNull(),
  status: text('status').notNull(),
  actedBy: text('acted_by'),
  comment: text('comment'),
  actedAt: timestamp('acted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: char('request_hash', { length: 64 }).notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull().$type<Record<string, unknown>>(),
    invoiceId: uuid('invoice_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.idempotencyKey] })]
);

export const auditLogs = pgTable('audit_logs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  action: text('action').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  actorId: text('actor_id').notNull(),
  actorRole: text('actor_role').notNull(),
  metadata: jsonb('metadata').notNull().$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  secret: text('secret').notNull(),
  events: text('events').array().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  webhookId: uuid('webhook_id')
    .notNull()
    .references(() => webhooks.id, { onDelete: 'cascade' }),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  status: text('status').notNull(),
  responseStatus: integer('response_status'),
  errorMessage: text('error_message'),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow()
});
