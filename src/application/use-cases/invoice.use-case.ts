import { computeInvoiceAging } from '../../domain/aging.js';
import { resolveApprovalChain } from '../../domain/approval-router.js';
import { conflictError, forbiddenError, notFoundError, validationError } from '../../domain/errors.js';
import { evaluateThreeWayMatch } from '../../domain/matching-engine.js';
import { isFinanceRole } from '../../domain/roles.js';
import { InvoiceStatus, validateInvoiceAction } from '../../domain/state-machine.js';
import {
  AttachmentBinaryRecord,
  InvoiceRowRecord
} from '../ports/repositories.js';
import {
  BinaryCodec,
  IdGenerator,
  JwtClaims,
  PayloadHasher,
  WebhookDispatcher
} from '../ports/security.js';
import { TenantRepositories, TenantUnitOfWork } from '../ports/unit-of-work.js';

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
type AllowedMime = 'application/pdf' | 'image/png' | 'image/jpeg';

export interface AttachmentInput {
  fileName: string;
  mimeType: AllowedMime;
  contentBase64: string;
}

export interface CreateInvoiceInput {
  purchaseOrderId: string;
  invoiceNumber: string;
  vendorName: string;
  currency: string;
  invoiceDate?: string;
  dueDate?: string;
  lines: Array<{
    sku: string;
    description?: string;
    invoicedQty: number;
    unitPriceCents: number;
  }>;
  attachment?: AttachmentInput;
}

export interface ListInvoicesQuery {
  status?: InvoiceStatus;
  matchStatus?: 'MATCHED' | 'VARIANCE_DETECTED';
  q?: string;
  overdueOnly?: boolean;
  sortBy?: 'createdAt' | 'totalCents' | 'dueDate' | 'invoiceNumber' | 'vendorName' | 'status';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function hasMagicBytes(bytes: Uint8Array, mimeType: AllowedMime): boolean {
  if (mimeType === 'application/pdf') {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    );
  }
  if (mimeType === 'image/png') {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function decodeValidatedAttachment(codec: BinaryCodec, input: AttachmentInput): Uint8Array {
  const bytes = codec.decodeBase64(input.contentBase64);
  if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
    throw validationError('Attachment must be between 1 byte and 5 MB');
  }
  if (!hasMagicBytes(bytes, input.mimeType)) {
    throw validationError(`Attachment content does not match declared MIME type ${input.mimeType}`);
  }
  return bytes;
}

export async function loadInvoiceDetail(repos: TenantRepositories, invoiceId: string) {
  const inv = await repos.invoices.findRowForUpdate(invoiceId);
  if (!inv) {
    throw notFoundError('Invoice not found');
  }
  const [po, lines, approvalSteps, auditLogs, attachmentMeta] = await Promise.all([
    repos.purchaseOrders.findDetailById(inv.purchaseOrderId),
    repos.invoices.findLines(invoiceId),
    repos.invoices.findApprovalSteps(invoiceId),
    repos.auditLogs.listByEntity(invoiceId),
    repos.invoices.findAttachmentMeta(invoiceId)
  ]);
  return {
    ...inv,
    aging: computeInvoiceAging(inv.dueDate, inv.status),
    attachmentMeta,
    purchaseOrder: {
      id: po!.id,
      poNumber: po!.poNumber,
      vendorName: po!.vendorName,
      totalCents: po!.totalCents,
      lines: po!.lines
    },
    lines,
    approvalSteps,
    auditLogs
  };
}

function buildInvoiceSummary(rows: InvoiceRowRecord[], role: JwtClaims['role']) {
  const summary = {
    totalCount: rows.length,
    pendingApprovalCount: 0,
    discrepancyHoldCount: 0,
    escalatedCount: 0,
    approvedCount: 0,
    exportedCount: 0,
    paidCount: 0,
    rejectedCount: 0,
    approvedTotalCents: 0,
    overdueCount: 0,
    actionRequiredForRoleCount: 0
  };
  for (const row of rows) {
    if (row.status === 'PENDING_APPROVAL') summary.pendingApprovalCount += 1;
    if (row.status === 'DISCREPANCY_HOLD') summary.discrepancyHoldCount += 1;
    if (row.status === 'ESCALATED') summary.escalatedCount += 1;
    if (row.status === 'APPROVED') {
      summary.approvedCount += 1;
      summary.approvedTotalCents += row.totalCents;
    }
    if (row.status === 'EXPORTED') summary.exportedCount += 1;
    if (row.status === 'PAID') summary.paidCount += 1;
    if (row.status === 'REJECTED') summary.rejectedCount += 1;
    if (computeInvoiceAging(row.dueDate, row.status).agingBucket === 'OVERDUE') {
      summary.overdueCount += 1;
    }
    if (
      role !== 'SUBMITTER' &&
      (row.status === 'PENDING_APPROVAL' || row.status === 'ESCALATED') &&
      row.currentApprovalLevel === role
    ) {
      summary.actionRequiredForRoleCount += 1;
    }
  }
  return summary;
}

function filterAndSortInvoices(
  rows: InvoiceRowRecord[],
  query: ListInvoicesQuery
): InvoiceRowRecord[] {
  const q = query.q?.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (query.status && row.status !== query.status) return false;
    if (query.matchStatus && row.matchStatus !== query.matchStatus) return false;
    if (query.overdueOnly && computeInvoiceAging(row.dueDate, row.status).agingBucket !== 'OVERDUE') {
      return false;
    }
    if (
      q &&
      !row.invoiceNumber.toLowerCase().includes(q) &&
      !row.vendorName.toLowerCase().includes(q) &&
      !row.poNumber.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  const dir = query.sortDir === 'asc' ? 1 : -1;
  const sortBy = query.sortBy ?? 'createdAt';
  return filtered.sort((a, b) => {
    if (sortBy === 'totalCents') return (a.totalCents - b.totalCents) * dir;
    if (sortBy === 'dueDate') return a.dueDate.localeCompare(b.dueDate) * dir;
    if (sortBy === 'invoiceNumber') return a.invoiceNumber.localeCompare(b.invoiceNumber) * dir;
    if (sortBy === 'vendorName') return a.vendorName.localeCompare(b.vendorName) * dir;
    if (sortBy === 'status') return a.status.localeCompare(b.status) * dir;
    return a.createdAt.localeCompare(b.createdAt) * dir;
  });
}

export class InvoiceUseCase {
  constructor(
    private readonly uow: TenantUnitOfWork,
    private readonly idGen: IdGenerator,
    private readonly hasher: PayloadHasher,
    private readonly codec: BinaryCodec,
    private readonly webhooks: WebhookDispatcher
  ) {}

  async createInvoice(
    tenantId: string,
    idempotencyKey: string,
    input: CreateInvoiceInput,
    actor: JwtClaims
  ) {
    if (actor.role !== 'SUBMITTER') {
      throw forbiddenError('FORBIDDEN_SOD', 'Only SUBMITTER role can submit invoices');
    }

    const attachmentBytes = input.attachment
      ? decodeValidatedAttachment(this.codec, input.attachment)
      : null;
    const requestHash = this.hasher.canonicalSha256(input);

    const outcome = await this.uow.runInTenantTx(
      tenantId,
      async (repos) => {
        const cached = await repos.invoices.findIdempotencyKey(idempotencyKey);
        if (cached) {
          if (cached.requestHash !== requestHash) {
            throw conflictError(
              'IDEMPOTENCY_KEY_MISMATCH',
              'Idempotency-Key was already used with a different request payload'
            );
          }
          return { statusCode: cached.responseStatus, body: cached.responseBody, replayed: true };
        }

        const po = await repos.purchaseOrders.findDetailById(input.purchaseOrderId);
        if (!po) throw notFoundError('Purchase order not found');

        const vendor = po.vendorId
          ? await repos.vendors.findById(po.vendorId)
          : await repos.vendors.findByName(input.vendorName);
        if (vendor?.status === 'BLOCKED') {
          throw conflictError('VENDOR_BLOCKED', `Vendor "${vendor.name}" is BLOCKED`);
        }

        const [policyRow, alreadyInvoicedBySku, signatures] = await Promise.all([
          repos.policies.findByTenantId(tenantId),
          repos.invoices.findAlreadyInvoicedByPo(po.id),
          repos.invoices.findActiveSignatures()
        ]);
        const policy = policyRow ?? {
          priceToleranceBps: 200,
          qtyToleranceBps: 0,
          amountToleranceCents: 5000,
          l1MaxCents: 500000,
          l2MaxCents: 2500000
        };

        const totalReceivedBySku = Object.fromEntries(po.lines.map((l) => [l.sku, l.receivedQty]));
        const invoiceDate = input.invoiceDate ?? new Date().toISOString().slice(0, 10);
        const dueDate = input.dueDate ?? addDaysIso(invoiceDate, vendor?.paymentTermsDays ?? 30);

        const match = evaluateThreeWayMatch({
          po: { vendorName: po.vendorName, currency: po.currency, totalCents: po.totalCents },
          poLines: po.lines,
          totalReceivedBySku,
          alreadyInvoicedBySku,
          existingActiveSignatures: signatures,
          invoice: {
            invoiceNumber: input.invoiceNumber,
            vendorName: input.vendorName,
            currency: input.currency,
            invoiceDate
          },
          invoiceLines: input.lines,
          policy
        });

        const isMatched = match.matchStatus === 'MATCHED';
        const chain = isMatched ? resolveApprovalChain(match.actualTotalCents, policy) : [];
        const status: InvoiceStatus = isMatched ? 'PENDING_APPROVAL' : 'DISCREPANCY_HOLD';
        const invoiceId = this.idGen.newId();

        await repos.invoices.create({
          id: invoiceId,
          tenantId,
          purchaseOrderId: po.id,
          vendorId: vendor?.id ?? po.vendorId,
          invoiceNumber: input.invoiceNumber,
          vendorName: input.vendorName,
          currency: input.currency.toUpperCase(),
          totalCents: match.actualTotalCents,
          status,
          matchStatus: match.matchStatus,
          matchSummary: {
            matched: isMatched,
            checkedAt: new Date().toISOString(),
            poTotalCents: po.totalCents,
            invoiceTotalCents: match.actualTotalCents,
            expectedTotalCents: match.expectedTotalCents,
            varianceCents: match.varianceCents,
            discrepancies: match.discrepancies,
            lines: match.lines
          },
          currentApprovalLevel: isMatched ? chain[0] : null,
          submittedBy: actor.sub,
          invoiceDate,
          dueDate,
          lines: match.lines.map((l) => ({
            id: this.idGen.newId(),
            sku: l.sku,
            description: l.description,
            invoicedQty: l.invoicedQty,
            unitPriceCents: l.invoiceUnitPriceCents,
            lineTotalCents: l.lineTotalCents
          })),
          approvalSteps: chain.map((role, idx) => ({
            id: this.idGen.newId(),
            stepOrder: idx + 1,
            requiredRole: role
          }))
        });

        if (input.attachment && attachmentBytes) {
          await repos.invoices.upsertAttachment({
            id: this.idGen.newId(),
            tenantId,
            invoiceId,
            fileName: input.attachment.fileName,
            mimeType: input.attachment.mimeType,
            sizeBytes: attachmentBytes.length,
            content: attachmentBytes,
            uploadedBy: actor.sub
          });
        }

        await repos.auditLogs.append({
          tenantId,
          entityType: 'INVOICE',
          entityId: invoiceId,
          action: isMatched ? 'SUBMITTED' : 'DISCREPANCY_HOLD',
          toStatus: status,
          actorId: actor.sub,
          actorRole: actor.role,
          metadata: { matchStatus: match.matchStatus, chain, discrepancies: match.discrepancies }
        });

        const detail = await loadInvoiceDetail(repos, invoiceId);
        const responseBody = { data: detail } as unknown as Record<string, unknown>;
        await repos.invoices.saveIdempotencyKey({
          tenantId,
          idempotencyKey,
          requestHash,
          responseStatus: 201,
          responseBody,
          invoiceId
        });

        return { statusCode: 201, body: responseBody, replayed: false, eventStatus: status, invoiceId };
      },
      `${tenantId}:${idempotencyKey}`
    );

    if (!outcome.replayed) {
      const event =
        outcome.eventStatus === 'DISCREPANCY_HOLD' ? 'invoice.discrepancy_hold' : 'invoice.submitted';
      void this.webhooks.dispatchForTenant(tenantId, event, {
        invoiceId: outcome.invoiceId,
        invoiceNumber: input.invoiceNumber,
        status: outcome.eventStatus
      });
    }
    return outcome;
  }

  async listInvoices(tenantId: string, role: JwtClaims['role'], query: ListInvoicesQuery) {
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const [rows, stepsMap] = await Promise.all([
        repos.invoices.listAllWithPo(),
        repos.invoices.listAllApprovalSteps()
      ]);
      const summary = buildInvoiceSummary(rows, role);
      const filtered = filterAndSortInvoices(rows, query);
      const page = Math.max(1, query.page ?? 1);
      const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
      const totalItems = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
      const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

      return {
        data: paged.map((row) => ({
          ...row,
          approvalSteps: stepsMap.get(row.id) ?? [],
          aging: computeInvoiceAging(row.dueDate, row.status)
        })),
        pagination: { page, pageSize, totalItems, totalPages },
        summary
      };
    });
  }

  async getInvoice(tenantId: string, invoiceId: string) {
    return this.uow.runInTenantTx(tenantId, async (repos) => ({
      data: await loadInvoiceDetail(repos, invoiceId)
    }));
  }

  async rematchInvoice(tenantId: string, invoiceId: string, actor: JwtClaims) {
    const result = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) throw notFoundError('Invoice not found');

      validateInvoiceAction({
        status: inv.status,
        currentApprovalLevel: inv.currentApprovalLevel,
        action: 'REMATCH',
        actorRole: actor.role
      });

      const [po, lines, policyRow, alreadyInvoicedBySku, signatures] = await Promise.all([
        repos.purchaseOrders.findDetailById(inv.purchaseOrderId),
        repos.invoices.findLines(invoiceId),
        repos.policies.findByTenantId(tenantId),
        repos.invoices.findAlreadyInvoicedByPo(inv.purchaseOrderId, invoiceId),
        repos.invoices.findActiveSignatures()
      ]);
      const policy = policyRow ?? {
        priceToleranceBps: 200,
        qtyToleranceBps: 0,
        amountToleranceCents: 5000,
        l1MaxCents: 500000,
        l2MaxCents: 2500000
      };
      const totalReceivedBySku = Object.fromEntries(po!.lines.map((l) => [l.sku, l.receivedQty]));
      const match = evaluateThreeWayMatch({
        po: { vendorName: po!.vendorName, currency: po!.currency, totalCents: po!.totalCents },
        poLines: po!.lines,
        totalReceivedBySku,
        alreadyInvoicedBySku,
        existingActiveSignatures: signatures,
        invoice: {
          invoiceNumber: inv.invoiceNumber,
          vendorName: inv.vendorName,
          currency: inv.currency,
          totalCents: inv.totalCents,
          invoiceDate: inv.invoiceDate
        },
        invoiceLines: lines,
        policy
      });

      const isMatched = match.matchStatus === 'MATCHED';
      const chain = isMatched ? resolveApprovalChain(inv.totalCents, policy) : [];
      const nextStatus: InvoiceStatus = isMatched ? 'PENDING_APPROVAL' : 'DISCREPANCY_HOLD';

      await repos.invoices.updateAfterMatch(invoiceId, {
        status: nextStatus,
        matchStatus: match.matchStatus,
        matchSummary: {
          matched: isMatched,
          checkedAt: new Date().toISOString(),
          poTotalCents: po!.totalCents,
          invoiceTotalCents: inv.totalCents,
          expectedTotalCents: match.expectedTotalCents,
          varianceCents: match.varianceCents,
          discrepancies: match.discrepancies,
          lines: match.lines
        },
        currentApprovalLevel: isMatched ? chain[0] : null
      });

      if (isMatched) {
        await repos.invoices.skipPendingApprovalSteps(invoiceId);
        const existingSteps = await repos.invoices.findApprovalSteps(invoiceId);
        const startOrder =
          existingSteps.reduce((max, s) => Math.max(max, s.stepOrder), 0) + 1;
        await repos.invoices.addApprovalSteps(
          tenantId,
          invoiceId,
          chain.map((role, idx) => ({
            id: this.idGen.newId(),
            stepOrder: startOrder + idx,
            requiredRole: role
          }))
        );
      }

      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: isMatched ? 'REMATCHED_PROMOTED' : 'REMATCHED_STILL_HOLD',
        fromStatus: inv.status,
        toStatus: nextStatus,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { matchStatus: match.matchStatus, discrepancies: match.discrepancies }
      });

      return { data: await loadInvoiceDetail(repos, invoiceId), promoted: isMatched };
    });

    if (result.promoted) {
      void this.webhooks.dispatchForTenant(tenantId, 'invoice.rematched', {
        invoiceId,
        status: result.data.status
      });
    }
    return { data: result.data };
  }

  async approveInvoice(tenantId: string, invoiceId: string, actor: JwtClaims, comment?: string) {
    const detail = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) throw notFoundError('Invoice not found');

      const steps = await repos.invoices.findApprovalSteps(invoiceId);
      const pending = steps.filter((s) => s.status === 'PENDING');
      const validation = validateInvoiceAction({
        status: inv.status,
        currentApprovalLevel: inv.currentApprovalLevel,
        action: 'APPROVE',
        actorRole: actor.role,
        hasNextApprovalStep: pending.length > 1
      });
      if (pending.length === 0) {
        throw conflictError('INVALID_STATE_TRANSITION', 'No pending approval step found');
      }

      await repos.invoices.updateApprovalStep(pending[0].id, {
        status: 'APPROVED',
        actedBy: actor.sub,
        comment: comment ?? null
      });
      const nextLevel = pending.length > 1 ? pending[1].requiredRole : null;
      await repos.invoices.updateWorkflowState(invoiceId, {
        status: validation.nextStatus,
        currentApprovalLevel: nextLevel
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: validation.nextStatus === 'APPROVED' ? 'APPROVED' : 'STEP_APPROVED',
        fromStatus: inv.status,
        toStatus: validation.nextStatus,
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { step: actor.role, nextApprovalLevel: nextLevel, comment: comment ?? null }
      });
      return loadInvoiceDetail(repos, invoiceId);
    });

    if (detail.status === 'APPROVED') {
      void this.webhooks.dispatchForTenant(tenantId, 'invoice.approved', {
        invoiceId,
        invoiceNumber: detail.invoiceNumber,
        totalCents: detail.totalCents
      });
    }
    return { data: detail };
  }

  async rejectInvoice(tenantId: string, invoiceId: string, actor: JwtClaims, reason: string) {
    const detail = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) throw notFoundError('Invoice not found');

      validateInvoiceAction({
        status: inv.status,
        currentApprovalLevel: inv.currentApprovalLevel,
        action: 'REJECT',
        actorRole: actor.role
      });
      const steps = await repos.invoices.findApprovalSteps(invoiceId);
      const pending = steps.filter((s) => s.status === 'PENDING');
      if (pending.length > 0) {
        await repos.invoices.updateApprovalStep(pending[0].id, {
          status: 'REJECTED',
          actedBy: actor.sub,
          comment: reason
        });
        await repos.invoices.skipPendingApprovalSteps(invoiceId, pending[0].id);
      }

      await repos.invoices.updateWorkflowState(invoiceId, {
        status: 'REJECTED',
        currentApprovalLevel: null,
        rejectionReason: reason
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: 'REJECTED',
        fromStatus: inv.status,
        toStatus: 'REJECTED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { reason }
      });
      return loadInvoiceDetail(repos, invoiceId);
    });

    void this.webhooks.dispatchForTenant(tenantId, 'invoice.rejected', {
      invoiceId,
      invoiceNumber: detail.invoiceNumber,
      reason
    });
    return { data: detail };
  }

  async escalateInvoice(tenantId: string, invoiceId: string, actor: JwtClaims, reason: string) {
    const detail = await this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) throw notFoundError('Invoice not found');

      const validation = validateInvoiceAction({
        status: inv.status,
        currentApprovalLevel: inv.currentApprovalLevel,
        action: 'ESCALATE',
        actorRole: actor.role
      });
      const existingSteps = await repos.invoices.findApprovalSteps(invoiceId);
      await repos.invoices.skipPendingApprovalSteps(invoiceId);
      const nextOrder = existingSteps.reduce((max, s) => Math.max(max, s.stepOrder), 0) + 1;
      const chain = validation.escalationChain ?? ['CFO'];

      await repos.invoices.addApprovalSteps(
        tenantId,
        invoiceId,
        chain.map((role, idx) => ({
          id: this.idGen.newId(),
          stepOrder: nextOrder + idx,
          requiredRole: role
        }))
      );
      await repos.invoices.updateWorkflowState(invoiceId, {
        status: 'ESCALATED',
        currentApprovalLevel: chain[0]
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: 'ESCALATED',
        fromStatus: inv.status,
        toStatus: 'ESCALATED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { reason, escalationChain: chain }
      });
      return loadInvoiceDetail(repos, invoiceId);
    });

    void this.webhooks.dispatchForTenant(tenantId, 'invoice.escalated', {
      invoiceId,
      invoiceNumber: detail.invoiceNumber,
      reason
    });
    return { data: detail };
  }

  async uploadAttachment(
    tenantId: string,
    invoiceId: string,
    actor: JwtClaims,
    input: AttachmentInput
  ) {
    if (actor.role !== 'SUBMITTER' && !isFinanceRole(actor.role) && actor.role !== 'TENANT_ADMIN') {
      throw forbiddenError('FORBIDDEN', `${actor.role} cannot upload invoice attachments`);
    }
    const content = decodeValidatedAttachment(this.codec, input);
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const inv = await repos.invoices.findRowForUpdate(invoiceId);
      if (!inv) throw notFoundError('Invoice not found');

      const meta = await repos.invoices.upsertAttachment({
        id: this.idGen.newId(),
        tenantId,
        invoiceId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: content.length,
        content,
        uploadedBy: actor.sub
      });
      await repos.auditLogs.append({
        tenantId,
        entityType: 'INVOICE',
        entityId: invoiceId,
        action: 'ATTACHMENT_UPLOADED',
        actorId: actor.sub,
        actorRole: actor.role,
        metadata: { fileName: meta.fileName, mimeType: meta.mimeType, sizeBytes: meta.sizeBytes }
      });
      return { data: meta };
    });
  }

  async getAttachment(tenantId: string, invoiceId: string): Promise<AttachmentBinaryRecord> {
    return this.uow.runInTenantTx(tenantId, async (repos) => {
      const attachment = await repos.invoices.findAttachmentBinary(invoiceId);
      if (!attachment) {
        throw notFoundError('Invoice attachment not found');
      }
      return attachment;
    });
  }
}
