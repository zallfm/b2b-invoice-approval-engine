import type { PoolClient } from 'pg';
import {
  ApprovalStepRecord,
  AttachmentBinaryRecord,
  AttachmentMetaRecord,
  InvoiceLineRecord,
  InvoiceRepository,
  InvoiceRowRecord,
  PaymentBatchRecord,
  PaymentBatchRepository
} from '../../application/ports/repositories.js';
import { conflictError } from '../../domain/errors.js';
import { ApprovalRole } from '../../domain/roles.js';
import { InvoiceStatus } from '../../domain/state-machine.js';
import { toIso } from './pg-core-repos.js';

const INVOICE_SELECT_COLS = `
  i.id, i.purchase_order_id, po.po_number, i.vendor_id, i.invoice_number, i.vendor_name,
  i.currency, i.total_cents, i.status, i.match_status, i.match_summary,
  i.current_approval_level, i.submitted_by, i.rejection_reason,
  i.invoice_date::text AS invoice_date, i.due_date::text AS due_date,
  i.payment_batch_id, i.payment_reference, i.paid_at, i.created_at, i.updated_at
`;

function mapInvoiceRow(r: Record<string, unknown>): InvoiceRowRecord {
  return {
    id: String(r.id),
    purchaseOrderId: String(r.purchase_order_id),
    poNumber: String(r.po_number),
    vendorId: r.vendor_id ? String(r.vendor_id) : null,
    invoiceNumber: String(r.invoice_number),
    vendorName: String(r.vendor_name),
    currency: String(r.currency).trim(),
    totalCents: Number(r.total_cents),
    status: r.status as InvoiceStatus,
    matchStatus: r.match_status as 'MATCHED' | 'VARIANCE_DETECTED',
    matchSummary: (r.match_summary ?? {}) as Record<string, unknown>,
    currentApprovalLevel: (r.current_approval_level ?? null) as ApprovalRole | null,
    submittedBy: String(r.submitted_by),
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
    invoiceDate: String(r.invoice_date),
    dueDate: String(r.due_date),
    paymentBatchId: r.payment_batch_id ? String(r.payment_batch_id) : null,
    paymentReference: r.payment_reference ? String(r.payment_reference) : null,
    paidAt: r.paid_at ? toIso(r.paid_at as Date) : null,
    createdAt: toIso(r.created_at as Date),
    updatedAt: toIso(r.updated_at as Date)
  };
}

function mapApprovalStep(r: Record<string, unknown>): ApprovalStepRecord {
  return {
    id: String(r.id),
    stepOrder: Number(r.step_order),
    requiredRole: r.required_role as ApprovalRole,
    status: r.status as ApprovalStepRecord['status'],
    actedBy: r.acted_by ? String(r.acted_by) : null,
    comment: r.comment ? String(r.comment) : null,
    actedAt: r.acted_at ? toIso(r.acted_at as Date) : null,
    createdAt: toIso(r.created_at as Date)
  };
}

export class PgInvoiceRepository implements InvoiceRepository {
  constructor(private readonly client: PoolClient) {}

  async findIdempotencyKey(key: string) {
    const res = await this.client.query<{
      request_hash: string;
      response_status: number;
      response_body: Record<string, unknown>;
    }>(
      'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE idempotency_key = $1',
      [key]
    );
    if (!res.rowCount) return null;
    const r = res.rows[0];
    return {
      requestHash: r.request_hash,
      responseStatus: r.response_status,
      responseBody: r.response_body
    };
  }

  async saveIdempotencyKey(input: {
    tenantId: string;
    idempotencyKey: string;
    requestHash: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
    invoiceId: string;
  }) {
    await this.client.query(
      `INSERT INTO idempotency_keys
        (tenant_id, idempotency_key, request_hash, response_status, response_body, invoice_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        input.tenantId,
        input.idempotencyKey,
        input.requestHash,
        input.responseStatus,
        JSON.stringify(input.responseBody),
        input.invoiceId
      ]
    );
  }

  async findActiveSignatures() {
    const res = await this.client.query<{
      invoice_number: string;
      vendor_name: string;
      total_cents: string | number;
      invoice_date: string;
    }>(
      `SELECT invoice_number, vendor_name, total_cents, invoice_date::text AS invoice_date
       FROM invoices
       WHERE status <> 'REJECTED'`
    );
    return res.rows.map((r) => ({
      invoiceNumber: r.invoice_number,
      vendorName: r.vendor_name,
      totalCents: Number(r.total_cents),
      invoiceDate: r.invoice_date
    }));
  }

  async findAlreadyInvoicedByPo(purchaseOrderId: string, excludeInvoiceId?: string) {
    const res = await this.client.query<{ sku: string; total_invoiced: number }>(
      `SELECT il.sku, COALESCE(SUM(il.invoiced_qty), 0)::int AS total_invoiced
       FROM invoice_lines il
       JOIN invoices i ON i.id = il.invoice_id AND i.tenant_id = il.tenant_id
       WHERE i.purchase_order_id = $1
         AND i.status <> 'REJECTED'
         AND ($2::uuid IS NULL OR i.id <> $2)
       GROUP BY il.sku`,
      [purchaseOrderId, excludeInvoiceId ?? null]
    );
    return Object.fromEntries(res.rows.map((r) => [r.sku, Number(r.total_invoiced)]));
  }

  async create(input: {
    id: string;
    tenantId: string;
    purchaseOrderId: string;
    vendorId: string | null;
    invoiceNumber: string;
    vendorName: string;
    currency: string;
    totalCents: number;
    status: InvoiceStatus;
    matchStatus: 'MATCHED' | 'VARIANCE_DETECTED';
    matchSummary: Record<string, unknown>;
    currentApprovalLevel: ApprovalRole | null;
    submittedBy: string;
    invoiceDate: string;
    dueDate: string;
    lines: Array<{
      id: string;
      sku: string;
      description: string;
      invoicedQty: number;
      unitPriceCents: number;
      lineTotalCents: number;
    }>;
    approvalSteps: Array<{ id: string; stepOrder: number; requiredRole: ApprovalRole }>;
  }) {
    try {
      await this.client.query(
        `INSERT INTO invoices
          (id, tenant_id, purchase_order_id, vendor_id, invoice_number, vendor_name, currency, total_cents,
           status, match_status, match_summary, current_approval_level, submitted_by, invoice_date, due_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::date, $15::date)`,
        [
          input.id,
          input.tenantId,
          input.purchaseOrderId,
          input.vendorId,
          input.invoiceNumber,
          input.vendorName,
          input.currency,
          input.totalCents,
          input.status,
          input.matchStatus,
          JSON.stringify(input.matchSummary),
          input.currentApprovalLevel,
          input.submittedBy,
          input.invoiceDate,
          input.dueDate
        ]
      );
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw conflictError(
          'DUPLICATE_INVOICE_NUMBER',
          `Invoice number ${input.invoiceNumber} already exists for this tenant`
        );
      }
      throw err;
    }

    for (const l of input.lines) {
      await this.client.query(
        `INSERT INTO invoice_lines
          (id, tenant_id, invoice_id, sku, description, invoiced_qty, unit_price_cents, line_total_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          l.id,
          input.tenantId,
          input.id,
          l.sku,
          l.description,
          l.invoicedQty,
          l.unitPriceCents,
          l.lineTotalCents
        ]
      );
    }

    await this.addApprovalSteps(input.tenantId, input.id, input.approvalSteps);
  }

  async listAllWithPo(): Promise<InvoiceRowRecord[]> {
    const res = await this.client.query(
      `SELECT ${INVOICE_SELECT_COLS}
       FROM invoices i
       JOIN purchase_orders po ON po.id = i.purchase_order_id AND po.tenant_id = i.tenant_id
       ORDER BY i.created_at DESC, i.invoice_number ASC`
    );
    return res.rows.map((r) => mapInvoiceRow(r));
  }

  async listAllApprovalSteps(): Promise<Map<string, ApprovalStepRecord[]>> {
    const res = await this.client.query('SELECT * FROM approval_steps ORDER BY step_order ASC');
    const map = new Map<string, ApprovalStepRecord[]>();
    for (const r of res.rows) {
      const invId = String(r.invoice_id);
      const list = map.get(invId) ?? [];
      list.push(mapApprovalStep(r));
      map.set(invId, list);
    }
    return map;
  }

  async findRowForUpdate(id: string): Promise<InvoiceRowRecord | null> {
    const res = await this.client.query(
      `SELECT ${INVOICE_SELECT_COLS}
       FROM invoices i
       JOIN purchase_orders po ON po.id = i.purchase_order_id AND po.tenant_id = i.tenant_id
       WHERE i.id = $1
       FOR UPDATE OF i`,
      [id]
    );
    return res.rowCount ? mapInvoiceRow(res.rows[0]) : null;
  }

  async findLines(invoiceId: string): Promise<InvoiceLineRecord[]> {
    const res = await this.client.query(
      'SELECT * FROM invoice_lines WHERE invoice_id = $1 ORDER BY sku ASC',
      [invoiceId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      sku: String(r.sku),
      description: String(r.description),
      invoicedQty: Number(r.invoiced_qty),
      unitPriceCents: Number(r.unit_price_cents),
      lineTotalCents: Number(r.line_total_cents)
    }));
  }

  async findApprovalSteps(invoiceId: string): Promise<ApprovalStepRecord[]> {
    const res = await this.client.query(
      'SELECT * FROM approval_steps WHERE invoice_id = $1 ORDER BY step_order ASC',
      [invoiceId]
    );
    return res.rows.map((r) => mapApprovalStep(r));
  }

  async findAttachmentMeta(invoiceId: string): Promise<AttachmentMetaRecord | null> {
    const res = await this.client.query(
      'SELECT id, file_name, mime_type, size_bytes, created_at FROM invoice_attachments WHERE invoice_id = $1',
      [invoiceId]
    );
    if (!res.rowCount) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      fileName: r.file_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes),
      createdAt: toIso(r.created_at)
    };
  }

  async findAttachmentBinary(invoiceId: string): Promise<AttachmentBinaryRecord | null> {
    const res = await this.client.query(
      'SELECT id, file_name, mime_type, size_bytes, content_bytea, created_at FROM invoice_attachments WHERE invoice_id = $1',
      [invoiceId]
    );
    if (!res.rowCount) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      fileName: r.file_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes),
      content: new Uint8Array(r.content_bytea as Buffer),
      createdAt: toIso(r.created_at)
    };
  }

  async upsertAttachment(input: {
    id: string;
    tenantId: string;
    invoiceId: string;
    fileName: string;
    mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
    sizeBytes: number;
    content: Uint8Array;
    uploadedBy: string;
  }): Promise<AttachmentMetaRecord> {
    const res = await this.client.query(
      `INSERT INTO invoice_attachments
        (id, tenant_id, invoice_id, file_name, mime_type, size_bytes, content_bytea, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, invoice_id) DO UPDATE SET
         file_name = EXCLUDED.file_name,
         mime_type = EXCLUDED.mime_type,
         size_bytes = EXCLUDED.size_bytes,
         content_bytea = EXCLUDED.content_bytea,
         uploaded_by = EXCLUDED.uploaded_by,
         created_at = now()
       RETURNING id, file_name, mime_type, size_bytes, created_at`,
      [
        input.id,
        input.tenantId,
        input.invoiceId,
        input.fileName,
        input.mimeType,
        input.sizeBytes,
        Buffer.from(input.content),
        input.uploadedBy
      ]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      fileName: r.file_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes),
      createdAt: toIso(r.created_at)
    };
  }

  async updateAfterMatch(
    id: string,
    input: {
      status: InvoiceStatus;
      matchStatus: 'MATCHED' | 'VARIANCE_DETECTED';
      matchSummary: Record<string, unknown>;
      currentApprovalLevel: ApprovalRole | null;
    }
  ): Promise<void> {
    await this.client.query(
      `UPDATE invoices
       SET status = $1, match_status = $2, match_summary = $3,
           current_approval_level = $4, updated_at = now()
       WHERE id = $5`,
      [
        input.status,
        input.matchStatus,
        JSON.stringify(input.matchSummary),
        input.currentApprovalLevel,
        id
      ]
    );
  }

  async updateWorkflowState(
    id: string,
    input: {
      status: InvoiceStatus;
      currentApprovalLevel: ApprovalRole | null;
      rejectionReason?: string | null;
    }
  ): Promise<void> {
    await this.client.query(
      `UPDATE invoices
       SET status = $1,
           current_approval_level = $2,
           rejection_reason = COALESCE($3, rejection_reason),
           updated_at = now()
       WHERE id = $4`,
      [input.status, input.currentApprovalLevel, input.rejectionReason ?? null, id]
    );
  }

  async updateApprovalStep(
    stepId: string,
    input: { status: 'APPROVED' | 'REJECTED'; actedBy: string; comment: string | null }
  ): Promise<void> {
    await this.client.query(
      `UPDATE approval_steps
       SET status = $1, acted_by = $2, comment = $3, acted_at = now()
       WHERE id = $4`,
      [input.status, input.actedBy, input.comment, stepId]
    );
  }

  async skipPendingApprovalSteps(invoiceId: string, exceptStepId?: string): Promise<void> {
    await this.client.query(
      `UPDATE approval_steps
       SET status = 'SKIPPED'
       WHERE invoice_id = $1 AND status = 'PENDING' AND ($2::uuid IS NULL OR id <> $2)`,
      [invoiceId, exceptStepId ?? null]
    );
  }

  async addApprovalSteps(
    tenantId: string,
    invoiceId: string,
    steps: Array<{ id: string; stepOrder: number; requiredRole: ApprovalRole }>
  ): Promise<void> {
    for (const s of steps) {
      await this.client.query(
        `INSERT INTO approval_steps (id, tenant_id, invoice_id, step_order, required_role, status)
         VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
        [s.id, tenantId, invoiceId, s.stepOrder, s.requiredRole]
      );
    }
  }

  async findApprovedForExport(invoiceIds?: string[]) {
    const hasFilter = Boolean(invoiceIds && invoiceIds.length > 0);
    const res = await this.client.query(
      `SELECT ${INVOICE_SELECT_COLS}, v.vendor_code, v.bank_account_last4
       FROM invoices i
       JOIN purchase_orders po ON po.id = i.purchase_order_id AND po.tenant_id = i.tenant_id
       LEFT JOIN vendors v ON v.id = i.vendor_id AND v.tenant_id = i.tenant_id
       WHERE i.status = 'APPROVED'
         AND ($1::boolean = false OR i.id = ANY($2::uuid[]))
       ORDER BY i.due_date ASC, i.invoice_number ASC
       FOR UPDATE OF i`,
      [hasFilter, invoiceIds ?? []]
    );
    return res.rows.map((r) => ({
      ...mapInvoiceRow(r),
      vendorCode: r.vendor_code ? String(r.vendor_code) : null,
      bankAccountLast4: r.bank_account_last4 ? String(r.bank_account_last4).trim() : null
    }));
  }

  async markExported(invoiceIds: string[], paymentBatchId: string): Promise<void> {
    await this.client.query(
      `UPDATE invoices
       SET status = 'EXPORTED', payment_batch_id = $1, updated_at = now()
       WHERE id = ANY($2::uuid[])`,
      [paymentBatchId, invoiceIds]
    );
  }

  async markPaid(invoiceId: string, paymentReference: string, paidAt: string): Promise<void> {
    await this.client.query(
      `UPDATE invoices
       SET status = 'PAID', payment_reference = $1, paid_at = $2::timestamptz, updated_at = now()
       WHERE id = $3`,
      [paymentReference, paidAt, invoiceId]
    );
  }
}

export class PgPaymentBatchRepository implements PaymentBatchRepository {
  constructor(private readonly client: PoolClient) {}

  private mapRow(r: Record<string, unknown>): PaymentBatchRecord {
    return {
      id: String(r.id),
      batchNumber: String(r.batch_number),
      invoiceCount: Number(r.invoice_count),
      totalCents: Number(r.total_cents),
      csvContent: String(r.csv_content),
      exportedBy: String(r.exported_by),
      createdAt: toIso(r.created_at as Date)
    };
  }

  async create(input: {
    id: string;
    tenantId: string;
    batchNumber: string;
    invoiceCount: number;
    totalCents: number;
    csvContent: string;
    exportedBy: string;
  }): Promise<PaymentBatchRecord> {
    const res = await this.client.query(
      `INSERT INTO payment_batches
        (id, tenant_id, batch_number, invoice_count, total_cents, csv_content, exported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        input.id,
        input.tenantId,
        input.batchNumber,
        input.invoiceCount,
        input.totalCents,
        input.csvContent,
        input.exportedBy
      ]
    );
    return this.mapRow(res.rows[0]);
  }

  async list(): Promise<PaymentBatchRecord[]> {
    const res = await this.client.query(
      'SELECT * FROM payment_batches ORDER BY created_at DESC LIMIT 50'
    );
    return res.rows.map((r) => this.mapRow(r));
  }
}
