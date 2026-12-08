export type Role =
  | 'TENANT_ADMIN'
  | 'SUBMITTER'
  | 'WAREHOUSE'
  | 'FINANCE_L1'
  | 'FINANCE_L2'
  | 'CFO';

export type ApprovalRole = 'FINANCE_L1' | 'FINANCE_L2' | 'CFO';

export type InvoiceStatus =
  | 'SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'DISCREPANCY_HOLD'
  | 'ESCALATED'
  | 'APPROVED'
  | 'EXPORTED'
  | 'PAID'
  | 'REJECTED';

export type MatchStatus = 'MATCHED' | 'VARIANCE_DETECTED';
export type ApprovalStepStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';
export type AgingBucket = 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK' | 'SETTLED';
export type VendorStatus = 'ACTIVE' | 'BLOCKED';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  createdAt?: string;
}

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  role: Role;
  tenantId: string;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
  expiresIn: string | number;
}

export interface TenantPolicy {
  tenantId: string;
  priceToleranceBps: number;
  qtyToleranceBps: number;
  amountToleranceCents: number;
  l1MaxCents: number;
  l2MaxCents: number;
  updatedAt?: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Vendor {
  id: string;
  tenantId: string;
  vendorCode: string;
  name: string;
  taxId: string;
  paymentTermsDays: number;
  bankAccountLast4: string;
  status: VendorStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderLine {
  id: string;
  sku: string;
  description: string;
  orderedQty: number;
  unitPriceCents: number;
  receivedQty: number;
  alreadyInvoicedQty?: number;
  remainingInvoicableQty?: number;
}

export interface GoodsReceiptSummary {
  id: string;
  receiptNumber: string;
  receivedAt: string;
  receivedBy: string;
  lines: Array<{ sku: string; receivedQty: number }>;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  vendorId?: string | null;
  vendorName: string;
  currency: string;
  totalCents: number;
  status: string;
  createdAt?: string;
  lines: PurchaseOrderLine[];
  goodsReceipts?: GoodsReceiptSummary[];
}

export interface MatchDiscrepancy {
  code: string;
  sku?: string | null;
  message: string;
  expected?: string | number | null;
  actual?: string | number | null;
}

export interface MatchLineComparison {
  sku: string;
  description?: string;
  orderedQty?: number;
  receivedQty?: number;
  alreadyInvoicedQty?: number;
  remainingInvoicableQty?: number;
  invoicedQty?: number;
  poUnitPriceCents?: number;
  invoiceUnitPriceCents?: number;
  invoicedUnitPriceCents?: number;
  lineTotalCents?: number;
  status?: string;
  discrepancies?: MatchDiscrepancy[];
}

export interface MatchSummary {
  matched?: boolean;
  matchStatus?: MatchStatus;
  poTotalCents?: number;
  invoiceTotalCents?: number;
  expectedTotalCents?: number;
  actualTotalCents?: number;
  varianceCents?: number;
  totalVarianceCents?: number;
  discrepancies?: MatchDiscrepancy[];
  lines?: MatchLineComparison[];
}

export interface AgingInfo {
  dueDate: string;
  daysUntilDue: number;
  agingBucket: AgingBucket;
}

export interface AttachmentMeta {
  id: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | string;
  sizeBytes: number;
  createdAt: string;
}

export interface ApprovalStep {
  id: string;
  stepOrder: number;
  requiredRole: ApprovalRole;
  status: ApprovalStepStatus;
  actedBy: string | null;
  comment: string | null;
  actedAt: string | null;
  createdAt?: string;
}

export interface InvoiceLine {
  id: string;
  sku: string;
  description: string;
  invoicedQty: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface AuditLogEntry {
  id: number | string;
  entityType: string;
  entityId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorId: string;
  actorRole: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface InvoiceListItem {
  id: string;
  invoiceNumber: string;
  purchaseOrderId?: string;
  poNumber?: string;
  purchaseOrder?: {
    id: string;
    poNumber: string;
    vendorName: string;
    totalCents: number;
  };
  vendorId?: string | null;
  vendorName: string;
  currency: string;
  totalCents: number;
  status: InvoiceStatus;
  matchStatus: MatchStatus;
  matchSummary?: MatchSummary | null;
  currentApprovalLevel: ApprovalRole | null;
  submittedBy: string;
  rejectionReason: string | null;
  invoiceDate?: string;
  dueDate?: string;
  aging?: AgingInfo;
  paymentBatchId?: string | null;
  paymentReference?: string | null;
  paidAt?: string | null;
  createdAt: string;
  updatedAt: string;
  approvalSteps?: ApprovalStep[];
}

export interface InvoiceDetailData extends InvoiceListItem {
  purchaseOrder: {
    id: string;
    poNumber: string;
    vendorName: string;
    totalCents: number;
  };
  aging: AgingInfo;
  attachmentMeta: AttachmentMeta | null;
  lines: InvoiceLine[];
  approvalSteps: ApprovalStep[];
  auditLogs: AuditLogEntry[];
}

export interface InvoiceSummary {
  totalCount: number;
  pendingApprovalCount: number;
  discrepancyHoldCount: number;
  escalatedCount: number;
  approvedCount: number;
  exportedCount: number;
  paidCount: number;
  rejectedCount: number;
  approvedTotalCents: number;
  overdueCount: number;
  actionRequiredForRoleCount: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface PaymentBatch {
  id: string;
  batchNumber: string;
  invoiceCount: number;
  totalCents: number;
  csvContent: string;
  exportedBy: string;
  createdAt: string;
}

export interface WebhookConfig {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
}

export interface WebhookDelivery {
  id: number | string;
  webhookId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: 'DELIVERED' | 'FAILED';
  responseStatus: number | null;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface CreateInvoicePayload {
  purchaseOrderId: string;
  invoiceNumber: string;
  vendorName: string;
  currency: string;
  invoiceDate?: string;
  dueDate?: string;
  lines: Array<{
    sku: string;
    description: string;
    invoicedQty: number;
    unitPriceCents: number;
  }>;
  attachment?: {
    fileName: string;
    mimeType: string;
    contentBase64: string;
  };
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const ROLES: Array<{ id: Role; label: string; shortLabel: string; emailPrefix: string }> = [
  { id: 'TENANT_ADMIN', label: 'Tenant Admin', shortLabel: 'Admin', emailPrefix: 'admin' },
  { id: 'SUBMITTER', label: 'Submitter', shortLabel: 'Submitter', emailPrefix: 'submitter' },
  { id: 'WAREHOUSE', label: 'Warehouse', shortLabel: 'Warehouse', emailPrefix: 'warehouse' },
  { id: 'FINANCE_L1', label: 'Finance L1', shortLabel: 'Fin L1', emailPrefix: 'finance_l1' },
  { id: 'FINANCE_L2', label: 'Finance L2', shortLabel: 'Fin L2', emailPrefix: 'finance_l2' },
  { id: 'CFO', label: 'CFO', shortLabel: 'CFO', emailPrefix: 'cfo' },
];

export const ALL_WEBHOOK_EVENTS = [
  'INVOICE_SUBMITTED',
  'INVOICE_MATCHED',
  'INVOICE_DISCREPANCY_HOLD',
  'INVOICE_REMATCHED',
  'INVOICE_APPROVED',
  'INVOICE_ESCALATED',
  'INVOICE_REJECTED',
  'INVOICE_EXPORTED',
  'INVOICE_PAID',
];

export function formatCents(cents: number, currency = 'USD'): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeCents / 100);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatRoleLabel(role: string | null | undefined): string {
  if (!role) return '—';
  const match = ROLES.find((r) => r.id === role);
  return match ? match.label : role;
}

export function triggerDownload(filename: string, content: BlobPart, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read attachment file'));
    reader.readAsDataURL(file);
  });
}

async function requestRaw(
  url: string,
  init: RequestInit = {},
  session?: AuthSession
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (session) {
    headers.set('X-Tenant-ID', session.user.tenantId);
    headers.set('Authorization', `Bearer ${session.token}`);
  }

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    const errObj =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? (parsed as { error?: { code?: string; message?: string; details?: unknown } }).error
        : undefined;
    throw new ApiError(
      res.status,
      errObj?.code ?? `HTTP_${res.status}`,
      errObj?.message ?? res.statusText ?? 'Request failed',
      errObj?.details
    );
  }
  return res;
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  session?: AuthSession
): Promise<{ body: T; headers: Headers }> {
  const res = await requestRaw(url, init, session);
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as T) : (null as T);
  return { body: parsed, headers: res.headers };
}

// Auth & Tenants
export async function fetchTenants(): Promise<Tenant[]> {
  const { body } = await requestJson<{ data: Tenant[] }>('/api/v1/tenants');
  return body.data;
}

export async function createTenant(payload: {
  slug: string;
  name: string;
  adminEmail: string;
  adminName: string;
  adminPassword: string;
}): Promise<Tenant> {
  const { body } = await requestJson<{ data: { tenant: Tenant } | Tenant }>('/api/v1/tenants', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return 'tenant' in body.data ? body.data.tenant : body.data;
}

export async function loginWithPassword(
  tenantId: string,
  email: string,
  password: string
): Promise<AuthSession> {
  const { body } = await requestJson<AuthSession>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ tenantId, email, password }),
  });
  return body;
}

export async function fetchMockToken(tenantId: string, role: Role): Promise<AuthSession> {
  const { body } = await requestJson<AuthSession>('/api/v1/auth/mock-token', {
    method: 'POST',
    body: JSON.stringify({ tenantId, role }),
  });
  return body;
}

export async function fetchCurrentUser(session: AuthSession): Promise<AuthUser> {
  const { body } = await requestJson<{ user?: AuthUser; data?: AuthUser }>(
    '/api/v1/auth/me',
    {},
    session
  );
  return (body.user ?? body.data)!;
}

// Policies & Admin
export async function fetchPolicy(session: AuthSession): Promise<TenantPolicy> {
  const { body } = await requestJson<{ data: TenantPolicy }>('/api/v1/policies', {}, session);
  return body.data;
}

export async function updatePolicy(
  session: AuthSession,
  payload: Omit<TenantPolicy, 'tenantId' | 'updatedAt'>
): Promise<TenantPolicy> {
  const { body } = await requestJson<{ data: TenantPolicy }>(
    '/api/v1/policies',
    { method: 'PUT', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function fetchUsers(session: AuthSession): Promise<UserRecord[]> {
  const { body } = await requestJson<{ data: UserRecord[] }>('/api/v1/users', {}, session);
  return body.data;
}

export async function createUser(
  session: AuthSession,
  payload: { email: string; name: string; role: Role; password: string }
): Promise<UserRecord> {
  const { body } = await requestJson<{ data: UserRecord }>(
    '/api/v1/users',
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function updateUser(
  session: AuthSession,
  id: string,
  payload: { role?: Role; isActive?: boolean; name?: string }
): Promise<UserRecord> {
  const { body } = await requestJson<{ data: UserRecord }>(
    `/api/v1/users/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

// Vendors
export async function fetchVendors(session: AuthSession): Promise<Vendor[]> {
  const { body } = await requestJson<{ data: Vendor[] }>('/api/v1/vendors', {}, session);
  return body.data;
}

export async function createVendor(
  session: AuthSession,
  payload: {
    vendorCode: string;
    name: string;
    taxId: string;
    paymentTermsDays: number;
    bankAccountLast4: string;
  }
): Promise<Vendor> {
  const { body } = await requestJson<{ data: Vendor }>(
    '/api/v1/vendors',
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function updateVendor(
  session: AuthSession,
  id: string,
  payload: {
    status?: VendorStatus;
    paymentTermsDays?: number;
    name?: string;
    taxId?: string;
    bankAccountLast4?: string;
  }
): Promise<Vendor> {
  const { body } = await requestJson<{ data: Vendor }>(
    `/api/v1/vendors/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

// Procurement (POs & GRNs)
export async function fetchPurchaseOrders(session: AuthSession): Promise<PurchaseOrder[]> {
  const { body } = await requestJson<{ data: PurchaseOrder[] }>(
    '/api/v1/purchase-orders',
    {},
    session
  );
  return body.data;
}

export async function fetchPurchaseOrderDetail(
  session: AuthSession,
  id: string
): Promise<PurchaseOrder> {
  const { body } = await requestJson<{ data: PurchaseOrder }>(
    `/api/v1/purchase-orders/${encodeURIComponent(id)}`,
    {},
    session
  );
  return body.data;
}

export async function createPurchaseOrder(
  session: AuthSession,
  payload: {
    poNumber: string;
    vendorId: string;
    currency?: string;
    lines: Array<{ sku: string; description: string; orderedQty: number; unitPriceCents: number }>;
  }
): Promise<PurchaseOrder> {
  const { body } = await requestJson<{ data: PurchaseOrder }>(
    '/api/v1/purchase-orders',
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function recordGoodsReceipt(
  session: AuthSession,
  poId: string,
  payload: { receiptNumber: string; lines: Array<{ sku: string; receivedQty: number }> }
): Promise<PurchaseOrder> {
  const { body } = await requestJson<{ data: PurchaseOrder }>(
    `/api/v1/purchase-orders/${encodeURIComponent(poId)}/goods-receipts`,
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

// Invoices & Payouts
export async function fetchInvoices(
  session: AuthSession,
  params?: {
    status?: string;
    matchStatus?: string;
    q?: string;
    overdueOnly?: boolean;
    sortBy?: 'createdAt' | 'dueDate' | 'totalCents' | 'invoiceNumber' | 'vendorName' | 'status';
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }
): Promise<{ data: InvoiceListItem[]; pagination: PaginationMeta; summary: InvoiceSummary }> {
  const search = new URLSearchParams();
  if (params?.status) search.set('status', params.status);
  if (params?.matchStatus) search.set('matchStatus', params.matchStatus);
  if (params?.q) search.set('q', params.q);
  if (params?.overdueOnly) search.set('overdueOnly', 'true');
  if (params?.sortBy) search.set('sortBy', params.sortBy);
  if (params?.sortDir) search.set('sortDir', params.sortDir);
  if (params?.page) search.set('page', String(params.page));
  if (params?.pageSize) search.set('pageSize', String(params.pageSize));
  const qs = search.toString();
  const { body } = await requestJson<{
    data: InvoiceListItem[];
    pagination: PaginationMeta;
    summary: InvoiceSummary;
  }>(`/api/v1/invoices${qs ? `?${qs}` : ''}`, {}, session);
  return body;
}

export async function fetchInvoiceDetail(
  session: AuthSession,
  id: string
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}`,
    {},
    session
  );
  return body.data;
}

export async function submitInvoice(
  session: AuthSession,
  idempotencyKey: string,
  payload: CreateInvoicePayload
): Promise<{ data: InvoiceDetailData; idempotentReplayed: boolean }> {
  const { body, headers } = await requestJson<{ data: InvoiceDetailData }>(
    '/api/v1/invoices',
    {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    },
    session
  );
  return {
    data: body.data,
    idempotentReplayed: headers.get('idempotent-replayed') === 'true',
  };
}

export async function uploadInvoiceAttachment(
  session: AuthSession,
  invoiceId: string,
  payload: { fileName: string; mimeType: string; contentBase64: string }
): Promise<AttachmentMeta> {
  const { body } = await requestJson<{ data: AttachmentMeta }>(
    `/api/v1/invoices/${encodeURIComponent(invoiceId)}/attachment`,
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function fetchInvoiceAttachmentBlob(
  session: AuthSession,
  invoiceId: string
): Promise<{ blob: Blob; mimeType: string }> {
  const res = await requestRaw(
    `/api/v1/invoices/${encodeURIComponent(invoiceId)}/attachment`,
    {},
    session
  );
  const blob = await res.blob();
  const mimeType = res.headers.get('content-type') || blob.type || 'application/pdf';
  return { blob, mimeType };
}

export async function rematchInvoice(
  session: AuthSession,
  id: string
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}/rematch`,
    { method: 'POST', body: JSON.stringify({}) },
    session
  );
  return body.data;
}

export async function approveInvoice(
  session: AuthSession,
  id: string,
  comment?: string
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}/approve`,
    { method: 'POST', body: JSON.stringify(comment ? { comment } : {}) },
    session
  );
  return body.data;
}

export async function rejectInvoice(
  session: AuthSession,
  id: string,
  reason: string
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: JSON.stringify({ reason }) },
    session
  );
  return body.data;
}

export async function escalateInvoice(
  session: AuthSession,
  id: string,
  reason: string
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}/escalate`,
    { method: 'POST', body: JSON.stringify({ reason }) },
    session
  );
  return body.data;
}

export async function exportPaymentBatch(
  session: AuthSession,
  invoiceIds?: string[]
): Promise<PaymentBatch> {
  const { body } = await requestJson<{ data: PaymentBatch }>(
    '/api/v1/invoices/export',
    {
      method: 'POST',
      body: JSON.stringify(invoiceIds && invoiceIds.length > 0 ? { invoiceIds } : {}),
    },
    session
  );
  return body.data;
}

export async function fetchPaymentBatches(session: AuthSession): Promise<PaymentBatch[]> {
  const { body } = await requestJson<{ data: PaymentBatch[] }>(
    '/api/v1/payment-batches',
    {},
    session
  );
  return body.data;
}

export async function markInvoicePaid(
  session: AuthSession,
  id: string,
  payload: { paymentReference: string; paidAt?: string }
): Promise<InvoiceDetailData> {
  const { body } = await requestJson<{ data: InvoiceDetailData }>(
    `/api/v1/invoices/${encodeURIComponent(id)}/mark-paid`,
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

// Audit Trail
export async function fetchAuditLogs(
  session: AuthSession,
  params?: { entityType?: string; action?: string; actorRole?: string }
): Promise<AuditLogEntry[]> {
  const search = new URLSearchParams();
  if (params?.entityType) search.set('entityType', params.entityType);
  if (params?.action) search.set('action', params.action);
  if (params?.actorRole) search.set('actorRole', params.actorRole);
  search.set('format', 'json');
  const { body } = await requestJson<{ data: AuditLogEntry[] }>(
    `/api/v1/audit-logs?${search.toString()}`,
    {},
    session
  );
  return body.data;
}

export async function downloadAuditLogsCsv(
  session: AuthSession,
  params?: { entityType?: string; action?: string; actorRole?: string }
): Promise<string> {
  const search = new URLSearchParams();
  if (params?.entityType) search.set('entityType', params.entityType);
  if (params?.action) search.set('action', params.action);
  if (params?.actorRole) search.set('actorRole', params.actorRole);
  search.set('format', 'csv');
  const res = await requestRaw(`/api/v1/audit-logs?${search.toString()}`, {}, session);
  return res.text();
}

// Webhooks
export async function fetchWebhooks(session: AuthSession): Promise<WebhookConfig[]> {
  const { body } = await requestJson<{ data: WebhookConfig[] }>('/api/v1/webhooks', {}, session);
  return body.data;
}

export async function createWebhook(
  session: AuthSession,
  payload: { url: string; secret: string; events: string[] }
): Promise<WebhookConfig> {
  const { body } = await requestJson<{ data: WebhookConfig }>(
    '/api/v1/webhooks',
    { method: 'POST', body: JSON.stringify(payload) },
    session
  );
  return body.data;
}

export async function deleteWebhook(session: AuthSession, id: string): Promise<void> {
  await requestRaw(`/api/v1/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }, session);
}

export async function fetchWebhookDeliveries(session: AuthSession): Promise<WebhookDelivery[]> {
  const { body } = await requestJson<{ data: WebhookDelivery[] }>(
    '/api/v1/webhooks/deliveries',
    {},
    session
  );
  return body.data;
}
