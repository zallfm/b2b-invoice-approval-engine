import { conflictError, forbiddenError, notFoundError } from '../../domain/errors.js';
import { sumCents } from '../../domain/money.js';
import { isFinanceRole } from '../../domain/roles.js';
import { validateInvoiceAction } from '../../domain/state-machine.js';
import { IdGenerator, JwtClaims, WebhookDispatcher } from '../ports/security.js';
import { TenantUnitOfWork } from '../ports/unit-of-work.js';
import { loadInvoiceDetail } from './invoice.use-case.js';

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildPaymentBatchCsv(
  batchNumber: string,
  rows: Array<{
    invoiceNumber: string;
    vendorCode: string | null;
    vendorName: string;
    bankAccountLast4: string | null;
    currency: string;
    totalCents: number;
    invoiceDate: string;
    dueDate: string;
    poNumber: string;
  }>
): string {
  const header = [
    'batchNumber',
    'invoiceNumber',
    'vendorCode',
    'vendorName',
    'bankAccountLast4',
    'currency',
    'amountDollars',
    'invoiceDate',
    'dueDate',
    'poNumber'
  ].join(',');

  const lines = rows.map((r) =>
    [
      batchNumber,
      r.invoiceNumber,
      r.vendorCode ?? '',
      r.vendorName,
      r.bankAccountLast4 ?? '',
      r.currency,
      (r.totalCents / 100).toFixed(2),
      r.invoiceDate,
      r.dueDate,
      r.poNumber
    ]
      .map((cell) => escapeCsvCell(String(cell)))
      .join(',')
  );

  return [header, ...lines].join('\r\n');
}

export class PayoutUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly idGen: IdGenerator,
    private readonly webhooks: WebhookDispatcher
  ) {}

  async exportPaymentBatch(tenantId: string, actor: JwtClaims, invoiceIds?: string[]) {
    if (!isFinanceRole(actor.role)) {
      throw forbiddenError('FORBIDDEN_SOD', `${actor.role} cannot export payment batches`);
    }

    const batch = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const candidates = await repos.invoices.findApprovedForExport(invoiceIds);
      if (candidates.length === 0) {
        throw conflictError('NO_EXPORTABLE_INVOICES', 'No APPROVED invoices available to export');
      }
      if (invoiceIds && invoiceIds.length > 0 && candidates.length !== invoiceIds.length) {
        throw conflictError(
          'INVALID_STATE_TRANSITION',
          'All requested invoices must exist and be in APPROVED status'
        );
      }

      for (const inv of candidates) {
        validateInvoiceAction({
          status: inv.status,
          currentApprovalLevel: inv.currentApprovalLevel,
          action: 'EXPORT',
          actorRole: actor.role
        });
      }

      const batchId = this.idGen.newId();
      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const batchNumber = `BATCH-${dateTag}-${batchId.slice(0, 6).toUpperCase()}`;
      const totalCents = sumCents(candidates.map((c) => c.totalCents));
      const csvContent = buildPaymentBatchCsv(batchNumber, candidates);

      const createdBatch = await repos.paymentBatches.create({
        id: batchId,
        tenantId,
        batchNumber,
        invoiceCount: candidates.length,
        totalCents,
        csvContent,
        exportedBy: actor.sub
      });

      await repos.invoices.markExported(
        candidates.map((c) => c.id),
        batchId
      );

      await repos.auditLogs.append({
        tenantId,
        entityType: 'PAYMENT_BATCH',
        entityId: batchId,
        action: 'PAYMENT_BATCH_EXPORTED',
        toStatus: 'EXPORTED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { batchNumber, invoiceCount: candidates.length, totalCents }
      });

      for (const inv of candidates) {
        await repos.auditLogs.append({
          tenantId,
          entityType: 'INVOICE',
          entityId: inv.id,
          action: 'EXPORTED',
          fromStatus: inv.status,
          toStatus: 'EXPORTED',
          actorId: actor.sub,
          actorRole: actor.role,
          metadata: { paymentBatchId: batchId, batchNumber }
        });
      }

      return createdBatch;
    });

    void this.webhooks.dispatchForTenant(tenantId, 'payment_batch.exported', {
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      invoiceCount: batch.invoiceCount,
      totalCents: batch.totalCents
    });

    return { data: batch };
  }

  async listPaymentBatches(tenantId: string) {
    const batches = await this.uow.runInTenantTx(tenantId, (repos) =>
      repos.paymentBatches.list()
    );
    return { data: batches };
  }

  async markInvoicePaid(
    tenantId: string,
    invoiceId: string,
    actor: JwtClaims,
    input: { paymentReference: string; paidAt?: string }
  ) {
    const detail = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) {
        throw notFoundError('Invoice not found');
      }

      validateInvoiceAction({
        status: inv.status,
        currentApprovalLevel: inv.currentApprovalLevel,
        action: 'MARK_PAID',
        actorRole: actor.role
      });

      const paidAt = input.paidAt ?? new Date().toISOString();
      await repos.invoices.markPaid(invoiceId, input.paymentReference, paidAt);

      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: 'PAID',
        fromStatus: inv.status,
        toStatus: 'PAID',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { paymentReference: input.paymentReference, paidAt }
      });

      return loadInvoiceDetail(repos, invoiceId);
    });

    void this.webhooks.dispatchForTenant(tenantId, 'invoice.paid', {
      invoiceId,
      invoiceNumber: detail.invoiceNumber,
      paymentReference: input.paymentReference
    });

    return { data: detail };
  }
}
