import { ApprovalRole, Role } from '../../domain/roles.js';
import { InvoiceStatus } from '../../domain/state-machine.js';

export interface TenantRecord {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
}

export interface PolicyRecord {
  tenantId: string;
  priceToleranceBps: number;
  qtyToleranceBps: number;
  amountToleranceCents: number;
  l1MaxCents: number;
  l2MaxCents: number;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  passwordHash: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VendorRecord {
  id: string;
  tenantId: string;
  vendorCode: string;
  name: string;
  taxId: string;
  paymentTermsDays: number;
  bankAccountLast4: string;
  status: 'ACTIVE' | 'BLOCKED';
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderLineRecord {
  id: string;
  sku: string;
  description: string;
  orderedQty: number;
  unitPriceCents: number;
  receivedQty: number;
  alreadyInvoicedQty: number;
  remainingInvoicableQty: number;
}

export interface GoodsReceiptSummaryRecord {
  id: string;
  receiptNumber: string;
  receivedAt: string;
  receivedBy: string;
  lines: Array<{ sku: string; receivedQty: number }>;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  vendorId: string | null;
  vendorName: string;
  currency: string;
  totalCents: number;
  status: string;
  createdAt: string;
  lines: PurchaseOrderLineRecord[];
}

export interface PurchaseOrderDetailRecord extends PurchaseOrderRecord {
  goodsReceipts: GoodsReceiptSummaryRecord[];
}

export interface ApprovalStepRecord {
  id: string;
  stepOrder: number;
  requiredRole: ApprovalRole;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';
  actedBy: string | null;
  comment: string | null;
  actedAt: string | null;
  createdAt: string;
}

export interface InvoiceLineRecord {
  id: string;
  sku: string;
  description: string;
  invoicedQty: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface AuditLogRecord {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorId: string;
  actorRole: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AttachmentMetaRecord {
  id: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  sizeBytes: number;
  createdAt: string;
}

export interface AttachmentBinaryRecord extends AttachmentMetaRecord {
  content: Uint8Array;
}

export interface InvoiceRowRecord {
  id: string;
  purchaseOrderId: string;
  poNumber: string;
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
  rejectionReason: string | null;
  invoiceDate: string;
  dueDate: string;
  paymentBatchId: string | null;
  paymentReference: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentBatchRecord {
  id: string;
  batchNumber: string;
  invoiceCount: number;
  totalCents: number;
  csvContent: string;
  exportedBy: string;
  createdAt: string;
}

export interface WebhookRecord {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
}

export interface WebhookDeliveryRecord {
  id: number;
  webhookId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: 'DELIVERED' | 'FAILED';
  responseStatus: number | null;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface TenantRepository {
  list(): Promise<TenantRecord[]>;
  findById(id: string): Promise<TenantRecord | null>;
  create(input: { id: string; slug: string; name: string }): Promise<TenantRecord>;
}

export interface PolicyRepository {
  findByTenantId(tenantId: string): Promise<PolicyRecord | null>;
  insertDefault(tenantId: string): Promise<PolicyRecord>;
  update(
    tenantId: string,
    input: Omit<PolicyRecord, 'tenantId' | 'updatedAt'>
  ): Promise<PolicyRecord | null>;
}

export interface UserRepository {
  list(): Promise<Omit<UserRecord, 'passwordHash'>[]>;
  findById(id: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  create(input: {
    id: string;
    tenantId: string;
    email: string;
    name: string;
    role: Role;
    passwordHash: string;
  }): Promise<Omit<UserRecord, 'passwordHash'>>;
  update(
    id: string,
    input: Partial<Pick<UserRecord, 'role' | 'isActive' | 'name'>>
  ): Promise<Omit<UserRecord, 'passwordHash'> | null>;
}

export interface VendorRepository {
  list(): Promise<VendorRecord[]>;
  findById(id: string): Promise<VendorRecord | null>;
  findByName(name: string): Promise<VendorRecord | null>;
  create(input: {
    id: string;
    tenantId: string;
    vendorCode: string;
    name: string;
    taxId: string;
    paymentTermsDays: number;
    bankAccountLast4: string;
  }): Promise<VendorRecord>;
  update(
    id: string,
    input: Partial<Pick<VendorRecord, 'status' | 'paymentTermsDays' | 'name' | 'taxId' | 'bankAccountLast4'>>
  ): Promise<VendorRecord | null>;
}

export interface PurchaseOrderRepository {
  list(): Promise<PurchaseOrderRecord[]>;
  findDetailById(id: string): Promise<PurchaseOrderDetailRecord | null>;
  create(input: {
    id: string;
    tenantId: string;
    poNumber: string;
    vendorId: string;
    vendorName: string;
    currency: string;
    totalCents: number;
    lines: Array<{
      id: string;
      sku: string;
      description: string;
      orderedQty: number;
      unitPriceCents: number;
    }>;
  }): Promise<PurchaseOrderDetailRecord>;
  createGoodsReceipt(input: {
    id: string;
    tenantId: string;
    purchaseOrderId: string;
    receiptNumber: string;
    receivedBy: string;
    lines: Array<{ id: string; sku: string; receivedQty: number }>;
  }): Promise<void>;
  updateStatus(id: string, status: string): Promise<void>;
}

export interface InvoiceRepository {
  findIdempotencyKey(key: string): Promise<{
    requestHash: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
  } | null>;
  saveIdempotencyKey(input: {
    tenantId: string;
    idempotencyKey: string;
    requestHash: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
    invoiceId: string;
  }): Promise<void>;
  findActiveSignatures(): Promise<
    Array<{ invoiceNumber: string; vendorName: string; totalCents: number; invoiceDate: string }>
  >;
  findAlreadyInvoicedByPo(
    purchaseOrderId: string,
    excludeInvoiceId?: string
  ): Promise<Record<string, number>>;
  create(input: {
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
  }): Promise<void>;
  listAllWithPo(): Promise<InvoiceRowRecord[]>;
  listAllApprovalSteps(): Promise<Map<string, ApprovalStepRecord[]>>;
  findRowForUpdate(id: string): Promise<InvoiceRowRecord | null>;
  findLines(invoiceId: string): Promise<InvoiceLineRecord[]>;
  findApprovalSteps(invoiceId: string): Promise<ApprovalStepRecord[]>;
  findAttachmentMeta(invoiceId: string): Promise<AttachmentMetaRecord | null>;
  findAttachmentBinary(invoiceId: string): Promise<AttachmentBinaryRecord | null>;
  upsertAttachment(input: {
    id: string;
    tenantId: string;
    invoiceId: string;
    fileName: string;
    mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
    sizeBytes: number;
    content: Uint8Array;
    uploadedBy: string;
  }): Promise<AttachmentMetaRecord>;
  updateAfterMatch(
    id: string,
    input: {
      status: InvoiceStatus;
      matchStatus: 'MATCHED' | 'VARIANCE_DETECTED';
      matchSummary: Record<string, unknown>;
      currentApprovalLevel: ApprovalRole | null;
    }
  ): Promise<void>;
  updateWorkflowState(
    id: string,
    input: {
      status: InvoiceStatus;
      currentApprovalLevel: ApprovalRole | null;
      rejectionReason?: string | null;
    }
  ): Promise<void>;
  updateApprovalStep(
    stepId: string,
    input: { status: 'APPROVED' | 'REJECTED'; actedBy: string; comment: string | null }
  ): Promise<void>;
  skipPendingApprovalSteps(invoiceId: string, exceptStepId?: string): Promise<void>;
  addApprovalSteps(
    tenantId: string,
    invoiceId: string,
    steps: Array<{ id: string; stepOrder: number; requiredRole: ApprovalRole }>
  ): Promise<void>;
  findApprovedForExport(invoiceIds?: string[]): Promise<
    Array<
      InvoiceRowRecord & {
        vendorCode: string | null;
        bankAccountLast4: string | null;
      }
    >
  >;
  markExported(invoiceIds: string[], paymentBatchId: string): Promise<void>;
  markPaid(invoiceId: string, paymentReference: string, paidAt: string): Promise<void>;
}

export interface PaymentBatchRepository {
  create(input: {
    id: string;
    tenantId: string;
    batchNumber: string;
    invoiceCount: number;
    totalCents: number;
    csvContent: string;
    exportedBy: string;
  }): Promise<PaymentBatchRecord>;
  list(): Promise<PaymentBatchRecord[]>;
}

export interface AuditLogRepository {
  append(input: {
    tenantId: string;
    entityType: string;
    entityId: string;
    action: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    actorId: string;
    actorRole: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  listByEntity(entityId: string): Promise<AuditLogRecord[]>;
  listTenant(filters: {
    entityType?: string;
    action?: string;
    actorRole?: string;
  }): Promise<AuditLogRecord[]>;
}

export interface WebhookRepository {
  list(): Promise<WebhookRecord[]>;
  create(input: {
    id: string;
    tenantId: string;
    url: string;
    secret: string;
    events: string[];
  }): Promise<WebhookRecord>;
  delete(id: string): Promise<boolean>;
  listDeliveries(): Promise<WebhookDeliveryRecord[]>;
}
