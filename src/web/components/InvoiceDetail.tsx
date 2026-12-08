import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  AgingBucket,
  ApiError,
  ApprovalStepStatus,
  AuthSession,
  InvoiceDetailData,
  InvoiceStatus,
  PurchaseOrder,
  Role,
  approveInvoice,
  escalateInvoice,
  fileToBase64,
  fetchInvoiceAttachmentBlob,
  formatCents,
  formatDateOnly,
  formatDateTime,
  formatRoleLabel,
  markInvoicePaid,
  rejectInvoice,
  rematchInvoice,
  uploadInvoiceAttachment,
} from '../api';

interface InvoiceDetailProps {
  invoice: InvoiceDetailData | null;
  loading: boolean;
  error: string | null;
  session: AuthSession;
  purchaseOrders: PurchaseOrder[];
  onClose: () => void;
  onUpdated: (updated: InvoiceDetailData, actionLabel: string) => void;
  onRefreshRequested: (invoiceId: string) => Promise<void>;
}

const STATUS_PILL_STYLES: Record<InvoiceStatus, string> = {
  SUBMITTED: 'border-slate-200 bg-slate-100 text-slate-700',
  PENDING_APPROVAL: 'border-amber-200 bg-amber-50 text-amber-800',
  DISCREPANCY_HOLD: 'border-rose-200 bg-rose-50 text-rose-800',
  ESCALATED: 'border-amber-300 bg-amber-50 text-amber-900',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  EXPORTED: 'border-sky-200 bg-sky-50 text-sky-800',
  PAID: 'border-emerald-300 bg-emerald-100 text-emerald-900',
  REJECTED: 'border-rose-200 bg-rose-50 text-rose-800',
};

const STEP_BADGE_STYLES: Record<ApprovalStepStatus, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  REJECTED: 'border-rose-200 bg-rose-50 text-rose-800',
  SKIPPED: 'border-slate-200 bg-slate-100 text-slate-500',
};

const AGING_BADGE_STYLES: Record<AgingBucket, string> = {
  OVERDUE: 'border-rose-200 bg-rose-50 text-rose-700',
  DUE_SOON: 'border-amber-200 bg-amber-50 text-amber-800',
  ON_TRACK: 'border-slate-200 bg-slate-100 text-slate-700',
  SETTLED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
};

function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

export function InvoiceDetail({
  invoice,
  loading,
  error,
  session,
  purchaseOrders,
  onClose,
  onUpdated,
  onRefreshRequested,
}: InvoiceDetailProps) {
  const [note, setNote] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<
    'approve' | 'escalate' | 'reject' | 'rematch' | 'mark-paid' | 'upload' | null
  >(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isOpen = loading || invoice !== null || error !== null;

  useEffect(() => {
    setNote('');
    setPaymentReference('');
    setActionError(null);
    setSubmittingAction(null);
  }, [invoice?.id]);

  // Fetch attachment blob safely with auth headers when attachmentMeta is present
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!invoice || !invoice.attachmentMeta) {
      setPreviewUrl(null);
      setPreviewMime(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    setPreviewLoading(true);
    setPreviewError(null);

    (async () => {
      try {
        const { blob, mimeType } = await fetchInvoiceAttachmentBlob(session, invoice.id);
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setPreviewUrl(createdUrl);
        setPreviewMime(mimeType);
      } catch (err) {
        if (!active) return;
        setPreviewError(
          err instanceof ApiError ? `${err.code}: ${err.message}` : 'Unable to load attachment preview'
        );
      } finally {
        if (active) setPreviewLoading(false);
      }
    })();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [invoice?.id, invoice?.attachmentMeta?.id, session]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingAction) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submittingAction, onClose]);

  if (!isOpen) return null;

  const activeRole: Role = session.user.role;
  const linkedPo = invoice
    ? purchaseOrders.find((po) => po.id === invoice.purchaseOrder?.id) ?? null
    : null;

  const discrepancies = Array.isArray(invoice?.matchSummary?.discrepancies)
    ? invoice.matchSummary.discrepancies
    : [];

  const canRematch =
    invoice !== null &&
    invoice.status === 'DISCREPANCY_HOLD' &&
    (activeRole === 'SUBMITTER' ||
      activeRole === 'FINANCE_L1' ||
      activeRole === 'FINANCE_L2' ||
      activeRole === 'CFO');

  const canActOnPending =
    invoice !== null &&
    (invoice.status === 'PENDING_APPROVAL' || invoice.status === 'ESCALATED') &&
    invoice.currentApprovalLevel === activeRole;

  const canActOnHold =
    invoice !== null &&
    invoice.status === 'DISCREPANCY_HOLD' &&
    (activeRole === 'FINANCE_L1' || activeRole === 'FINANCE_L2' || activeRole === 'CFO');

  const canEscalateFromPending =
    canActOnPending && (activeRole === 'FINANCE_L1' || activeRole === 'FINANCE_L2');

  const canMarkPaid =
    invoice !== null &&
    invoice.status === 'EXPORTED' &&
    (activeRole === 'FINANCE_L2' || activeRole === 'CFO');

  const canUploadAttachment =
    invoice !== null &&
    activeRole !== 'WAREHOUSE';

  const hasAttachmentPane = Boolean(invoice?.attachmentMeta);

  const handleApprove = async () => {
    if (!invoice) return;
    setActionError(null);
    setSubmittingAction('approve');
    try {
      const updated = await approveInvoice(session, invoice.id, note.trim() || undefined);
      setNote('');
      onUpdated(updated, `Approved ${updated.invoiceNumber}`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Approval failed'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleEscalate = async () => {
    if (!invoice) return;
    const trimmed = note.trim();
    if (trimmed.length < 5) {
      setActionError('Enter a reason of at least 5 characters to escalate.');
      noteInputRef.current?.focus();
      return;
    }
    setActionError(null);
    setSubmittingAction('escalate');
    try {
      const updated = await escalateInvoice(session, invoice.id, trimmed);
      setNote('');
      onUpdated(updated, `Escalated ${updated.invoiceNumber}`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Escalation failed'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleReject = async () => {
    if (!invoice) return;
    const trimmed = note.trim();
    if (trimmed.length < 5) {
      setActionError('Enter a reason of at least 5 characters to reject.');
      noteInputRef.current?.focus();
      return;
    }
    setActionError(null);
    setSubmittingAction('reject');
    try {
      const updated = await rejectInvoice(session, invoice.id, trimmed);
      setNote('');
      onUpdated(updated, `Rejected ${updated.invoiceNumber}`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Rejection failed'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleRematch = async () => {
    if (!invoice) return;
    setActionError(null);
    setSubmittingAction('rematch');
    try {
      const updated = await rematchInvoice(session, invoice.id);
      onUpdated(
        updated,
        updated.status === 'PENDING_APPROVAL'
          ? `Re-Match passed for ${updated.invoiceNumber} — promoted to Pending Approval`
          : `Re-Matched ${updated.invoiceNumber} — variances remain`
      );
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Re-match failed'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    const ref = paymentReference.trim();
    if (ref.length < 3) {
      setActionError('Enter a payment reference (e.g. ACH-2026-9001).');
      return;
    }
    setActionError(null);
    setSubmittingAction('mark-paid');
    try {
      const updated = await markInvoicePaid(session, invoice.id, { paymentReference: ref });
      setPaymentReference('');
      onUpdated(updated, `Marked ${updated.invoiceNumber} Paid (${ref})`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to mark paid'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !invoice) return;
    const allowed = ['application/pdf', 'image/png', 'image/jpeg'];
    if (!allowed.includes(file.type)) {
      setActionError('Only PDF, PNG, or JPEG files are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setActionError('Attachment must be 5 MB or smaller.');
      return;
    }
    setActionError(null);
    setSubmittingAction('upload');
    try {
      const contentBase64 = await fileToBase64(file);
      await uploadInvoiceAttachment(session, invoice.id, {
        fileName: file.name,
        mimeType: file.type,
        contentBase64,
      });
      await onRefreshRequested(invoice.id);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Attachment upload failed'
      );
    } finally {
      setSubmittingAction(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-invoice-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submittingAction) onClose();
      }}
    >
      <div
        className={`flex h-full w-full flex-col border-l border-slate-200 bg-white shadow-2xl transition-all ${
          hasAttachmentPane ? 'max-w-6xl' : 'max-w-3xl'
        }`}
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          {invoice ? (
            <div className="min-w-0 flex-1 pr-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="drawer-invoice-title"
                  className="font-mono text-lg font-semibold text-slate-900"
                >
                  {invoice.invoiceNumber}
                </h2>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_PILL_STYLES[invoice.status]}`}
                >
                  {formatStatusLabel(invoice.status)}
                </span>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    invoice.matchStatus === 'MATCHED'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {invoice.matchStatus === 'MATCHED' ? '3-Way Matched' : 'Variance Detected'}
                </span>
                {invoice.aging && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      AGING_BADGE_STYLES[invoice.aging.agingBucket]
                    }`}
                  >
                    <CalendarClock className="h-3 w-3" />
                    {invoice.aging.agingBucket === 'OVERDUE'
                      ? `Overdue ${Math.abs(invoice.aging.daysUntilDue)}d`
                      : invoice.aging.agingBucket === 'DUE_SOON'
                        ? `Due in ${invoice.aging.daysUntilDue}d`
                        : invoice.aging.agingBucket === 'SETTLED'
                          ? 'Settled'
                          : `Due ${formatDateOnly(invoice.aging.dueDate)}`}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span className="font-medium text-slate-700">{invoice.vendorName}</span>
                <span className="font-mono">PO: {invoice.purchaseOrder?.poNumber ?? '—'}</span>
                <span>Submitted by {invoice.submittedBy}</span>
              </div>
            </div>
          ) : (
            <h2 id="drawer-invoice-title" className="text-base font-semibold text-slate-900">
              Invoice Reconciliation Detail
            </h2>
          )}

          <div className="flex items-center gap-3">
            {invoice && canUploadAttachment && (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={submittingAction !== null}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {invoice.attachmentMeta ? 'Replace PDF' : 'Upload PDF'}
                </button>
              </div>
            )}

            {invoice && (
              <div className="text-right">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Invoice Total
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums text-slate-900">
                  {formatCents(invoice.totalCents, invoice.currency)}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={submittingAction !== null}
              aria-label="Close invoice detail drawer"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Split Content */}
        <div
          className={`flex-1 overflow-hidden ${
            hasAttachmentPane ? 'grid grid-cols-1 lg:grid-cols-12' : 'flex flex-col'
          }`}
        >
          {/* Left Pane: Reconciliation, Approvals, Controls, Audit */}
          <div
            className={`space-y-6 overflow-y-auto px-6 py-5 ${
              hasAttachmentPane ? 'lg:col-span-7 lg:border-r lg:border-slate-200' : 'flex-1'
            }`}
          >
            {loading && !invoice && (
              <div className="space-y-4 py-8">
                <div className="h-6 w-1/3 animate-pulse rounded bg-slate-100" />
                <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
                <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {invoice && (
              <>
                {/* Terminal & Milestone Banners */}
                {invoice.status === 'APPROVED' && (
                  <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    <div>
                      <div className="font-semibold">Approved for Payment Export</div>
                      <p className="mt-0.5 text-xs text-emerald-800">
                        Approval chain completed {formatDateTime(invoice.updatedAt)}. Ready for ERP
                        CSV batch export.
                      </p>
                    </div>
                  </div>
                )}

                {invoice.status === 'EXPORTED' && (
                  <div className="flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
                    <Banknote className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" />
                    <div>
                      <div className="font-semibold">Exported to ERP Payment Batch</div>
                      <p className="mt-0.5 text-xs text-sky-800">
                        Awaiting payment settlement confirmation by Finance L2 or CFO.
                      </p>
                    </div>
                  </div>
                )}

                {invoice.status === 'PAID' && (
                  <div className="flex items-start gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                    <div>
                      <div className="font-semibold">Payment Settled</div>
                      <p className="mt-0.5 font-mono text-xs text-emerald-800">
                        Ref: {invoice.paymentReference || '—'} · Paid{' '}
                        {formatDateTime(invoice.paidAt ?? invoice.updatedAt)}
                      </p>
                    </div>
                  </div>
                )}

                {invoice.status === 'REJECTED' && (
                  <div className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                    <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    <div>
                      <div className="font-semibold">Invoice Rejected</div>
                      <p className="mt-0.5 text-xs text-rose-800">
                        Reason: {invoice.rejectionReason || 'No reason recorded.'}
                      </p>
                    </div>
                  </div>
                )}

                {/* Discrepancy Callout */}
                {discrepancies.length > 0 && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-800">
                      <AlertTriangle className="h-4 w-4 text-rose-600" />
                      3-Way &amp; Duplicate Discrepancies ({discrepancies.length})
                    </div>
                    <ul className="mt-2 space-y-1.5 text-xs text-rose-900">
                      {discrepancies.map((disc, idx) => (
                        <li
                          key={`${disc.code}-${disc.sku ?? idx}`}
                          className="flex items-start gap-2"
                        >
                          <span className="mt-0.5 rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-800">
                            {disc.code}
                          </span>
                          <span>
                            {disc.sku ? <strong className="font-mono">{disc.sku}: </strong> : null}
                            {disc.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 3-Way Match Comparison Table */}
                <section aria-labelledby="section-3way-match">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h3
                      id="section-3way-match"
                      className="text-xs font-semibold uppercase tracking-wider text-slate-500"
                    >
                      3-Way Match Comparison
                    </h3>
                    <span className="font-mono text-xs text-slate-500">
                      PO Total: {formatCents(invoice.purchaseOrder.totalCents, invoice.currency)}
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-3 py-2.5">SKU</th>
                          <th className="px-3 py-2.5 text-right">Ordered</th>
                          <th className="px-3 py-2.5 text-right">GR Recv</th>
                          <th className="px-3 py-2.5 text-right">Rem Billable</th>
                          <th className="px-3 py-2.5 text-right">Invoiced</th>
                          <th className="px-3 py-2.5 text-right">Unit Price (PO → Inv)</th>
                          <th className="px-3 py-2.5 text-right">Line Variance / Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {invoice.lines.map((line) => {
                          const poLine = linkedPo?.lines.find((pl) => pl.sku === line.sku);
                          const matchLine = invoice.matchSummary?.lines?.find(
                            (ml) => ml.sku === line.sku
                          );
                          const lineDiscrepancies = discrepancies.filter((d) => d.sku === line.sku);

                          const orderedQty = matchLine?.orderedQty ?? poLine?.orderedQty;
                          const receivedQty = matchLine?.receivedQty ?? poLine?.receivedQty;
                          const remainingBillable =
                            matchLine?.remainingInvoicableQty ?? poLine?.remainingInvoicableQty;
                          const poUnitPriceCents =
                            matchLine?.poUnitPriceCents ?? poLine?.unitPriceCents;
                          const matchLinePrice =
                            matchLine?.invoiceUnitPriceCents ?? matchLine?.invoicedUnitPriceCents;
                          const actualUnitPriceCents = matchLinePrice ?? line.unitPriceCents;

                          const qtyOver =
                            receivedQty !== undefined && line.invoicedQty > receivedQty;
                          const priceDiff =
                            poUnitPriceCents !== undefined &&
                            actualUnitPriceCents !== poUnitPriceCents;
                          const hasLineIssue =
                            lineDiscrepancies.length > 0 || qtyOver || priceDiff;

                          const qtyDelta =
                            receivedQty !== undefined ? line.invoicedQty - receivedQty : null;
                          const priceDeltaCents =
                            poUnitPriceCents !== undefined
                              ? actualUnitPriceCents - poUnitPriceCents
                              : null;

                          const varianceBadges: string[] = [];
                          if (qtyDelta !== null && qtyDelta > 0) {
                            varianceBadges.push(`+${qtyDelta} qty`);
                          }
                          if (priceDiff && priceDeltaCents !== null && priceDeltaCents !== 0) {
                            const sign = priceDeltaCents > 0 ? '+' : '-';
                            varianceBadges.push(
                              `${sign}${formatCents(Math.abs(priceDeltaCents), invoice.currency)} price`
                            );
                          }
                          for (const disc of lineDiscrepancies) {
                            if (
                              (disc.code === 'QUANTITY_VARIANCE' &&
                                qtyDelta !== null &&
                                qtyDelta > 0) ||
                              (disc.code === 'UNIT_PRICE_VARIANCE' && priceDiff)
                            ) {
                              continue;
                            }
                            if (!varianceBadges.includes(disc.code)) {
                              varianceBadges.push(disc.code);
                            }
                          }
                          if (hasLineIssue && varianceBadges.length === 0) {
                            varianceBadges.push('VARIANCE');
                          }

                          return (
                            <tr
                              key={line.id}
                              className={hasLineIssue ? 'bg-rose-50/40' : 'hover:bg-slate-50/60'}
                            >
                              <td className="px-3 py-2.5">
                                <div className="font-mono font-medium text-slate-900">
                                  {line.sku}
                                </div>
                                <div className="text-[11px] text-slate-500">{line.description}</div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                {orderedQty ?? '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                                {receivedQty ?? '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                {remainingBillable ?? '—'}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                                  qtyOver ? 'text-rose-700' : 'text-slate-900'
                                }`}
                              >
                                {line.invoicedQty}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                <span className="text-slate-500">
                                  {poUnitPriceCents !== undefined
                                    ? formatCents(poUnitPriceCents, invoice.currency)
                                    : '—'}
                                </span>
                                <span className="mx-1 text-slate-400">→</span>
                                <span
                                  className={
                                    priceDiff
                                      ? 'font-semibold text-rose-700'
                                      : 'font-medium text-slate-900'
                                  }
                                >
                                  {formatCents(line.unitPriceCents, invoice.currency)}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {hasLineIssue ? (
                                  <div className="flex flex-wrap justify-end gap-1">
                                    {varianceBadges.map((badge) => (
                                      <span
                                        key={badge}
                                        className="inline-flex items-center whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-700"
                                      >
                                        {badge}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                    MATCHED
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Approval Chain */}
                <section aria-labelledby="section-approval-chain">
                  <h3
                    id="section-approval-chain"
                    className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500"
                  >
                    Approval Chain
                  </h3>
                  {invoice.approvalSteps.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                      No approval steps assigned yet (awaiting Re-Match after GRN or escalation).
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      {invoice.approvalSteps.map((step) => {
                        const isCurrent =
                          (invoice.status === 'PENDING_APPROVAL' ||
                            invoice.status === 'ESCALATED') &&
                          invoice.currentApprovalLevel === step.requiredRole &&
                          step.status === 'PENDING';

                        return (
                          <div
                            key={step.id}
                            className={`rounded-lg border p-3 ${
                              isCurrent
                                ? 'border-amber-300 bg-amber-50/40 ring-1 ring-amber-200'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {step.stepOrder}. {formatRoleLabel(step.requiredRole)}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STEP_BADGE_STYLES[step.status]}`}
                              >
                                {step.status}
                              </span>
                            </div>
                            <div className="mt-2 space-y-0.5 text-[11px] text-slate-500">
                              <div>
                                {step.actedBy
                                  ? `By ${step.actedBy}`
                                  : isCurrent
                                    ? 'Action due now'
                                    : 'Waiting in queue'}
                              </div>
                              {step.actedAt && <div>{formatDateTime(step.actedAt)}</div>}
                              {step.comment && (
                                <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-slate-700">
                                  “{step.comment}”
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Role-Aware Decision Controls */}
                {invoice.status !== 'APPROVED' &&
                  invoice.status !== 'PAID' &&
                  invoice.status !== 'REJECTED' && (
                    <section
                      aria-labelledby="section-decision-controls"
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <h3
                          id="section-decision-controls"
                          className="text-xs font-semibold uppercase tracking-wider text-slate-700"
                        >
                          Decision Controls ({formatRoleLabel(activeRole)})
                        </h3>
                        {invoice.currentApprovalLevel && (
                          <span className="text-xs text-slate-500">
                            Active stage:{' '}
                            <strong>{formatRoleLabel(invoice.currentApprovalLevel)}</strong>
                          </span>
                        )}
                      </div>

                      {actionError && (
                        <div
                          role="alert"
                          className="mb-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                        >
                          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                          <span>{actionError}</span>
                        </div>
                      )}

                      {invoice.status === 'EXPORTED' ? (
                        canMarkPaid ? (
                          <form onSubmit={handleMarkPaid} className="space-y-3">
                            <div>
                              <label
                                htmlFor="payment-ref-input"
                                className="block text-xs font-medium text-slate-600"
                              >
                                Settlement Payment Reference (ACH / Wire ID)
                              </label>
                              <input
                                id="payment-ref-input"
                                type="text"
                                required
                                placeholder="e.g. ACH-2026-9901"
                                value={paymentReference}
                                onChange={(e) => setPaymentReference(e.target.value)}
                                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                              />
                            </div>
                            <button
                              type="submit"
                              disabled={submittingAction !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <Banknote className="h-3.5 w-3.5" />
                              {submittingAction === 'mark-paid' ? 'Recording…' : 'Mark Paid'}
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-600">
                            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                            <span>
                              Exported invoices can only be marked <strong>PAID</strong> by Finance
                              L2 or CFO.
                            </span>
                          </div>
                        )
                      ) : activeRole === 'WAREHOUSE' || activeRole === 'TENANT_ADMIN' ? (
                        <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-600">
                          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          <span>
                            <strong>Segregation of Duties:</strong> {formatRoleLabel(activeRole)}{' '}
                            cannot approve, escalate, or reject invoices. Switch to Finance L1,
                            Finance L2, or CFO to act.
                          </span>
                        </div>
                      ) : canActOnPending || canActOnHold || canRematch ? (
                        <div className="space-y-3">
                          {invoice.status === 'DISCREPANCY_HOLD' && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                              <div className="flex items-start gap-2">
                                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                                <span>
                                  On <strong>Discrepancy Hold</strong>. If missing goods were just
                                  received via GRN, click <strong>Re-Match Now</strong> to promote to
                                  approval.
                                </span>
                              </div>
                              {canRematch && (
                                <button
                                  type="button"
                                  onClick={handleRematch}
                                  disabled={submittingAction !== null}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${submittingAction === 'rematch' ? 'animate-spin' : ''}`}
                                  />
                                  {submittingAction === 'rematch' ? 'Re-Matching…' : 'Re-Match Now'}
                                </button>
                              )}
                            </div>
                          )}

                          {(canActOnPending || canActOnHold) ? (
                            <>
                              <div>
                                <label
                                  htmlFor="decision-note-input"
                                  className="block text-xs font-medium text-slate-600"
                                >
                                  {canActOnHold
                                    ? 'Escalation / Rejection Reason (required, min 5 characters)'
                                    : 'Comment (optional for approval) or Reason (required min 5 chars to escalate/reject)'}
                                </label>
                                <textarea
                                  ref={noteInputRef}
                                  id="decision-note-input"
                                  rows={2}
                                  value={note}
                                  onChange={(e) => {
                                    setNote(e.target.value);
                                    if (actionError) setActionError(null);
                                  }}
                                  placeholder={
                                    canActOnHold
                                      ? 'Explain why this variance should be escalated or rejected (min 5 chars)…'
                                      : 'Add approval note or variance justification…'
                                  }
                                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-2.5">
                                {canActOnPending && (
                                  <button
                                    type="button"
                                    onClick={handleApprove}
                                    disabled={submittingAction !== null}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {submittingAction === 'approve' ? 'Approving…' : 'Approve'}
                                  </button>
                                )}

                                {(canEscalateFromPending || canActOnHold) && (
                                  <button
                                    type="button"
                                    onClick={handleEscalate}
                                    disabled={submittingAction !== null}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    {submittingAction === 'escalate'
                                      ? 'Escalating…'
                                      : canActOnHold
                                        ? 'Escalate Variance'
                                        : 'Escalate'}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={handleReject}
                                  disabled={submittingAction !== null}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  {submittingAction === 'reject'
                                    ? 'Rejecting…'
                                    : canActOnHold
                                      ? 'Reject Invoice'
                                      : 'Reject'}
                                </button>
                              </div>
                            </>
                          ) : (
                            <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-600">
                              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                              <span>
                                Submitters can run <strong>Re-Match Now</strong> after receiving goods,
                                but only Finance reviewers can escalate or reject.
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-600">
                          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <span>
                            Awaiting <strong>{formatRoleLabel(invoice.currentApprovalLevel)}</strong>{' '}
                            action. Sequential approval enforcement prevents acting out of turn.
                          </span>
                        </div>
                      )}
                    </section>
                  )}

                {/* Immutable Audit Log Timeline */}
                <section aria-labelledby="section-audit-log">
                  <h3
                    id="section-audit-log"
                    className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500"
                  >
                    Immutable Audit Log
                  </h3>
                  <ol className="space-y-2 border-l border-slate-200 pl-4">
                    {invoice.auditLogs.map((log) => (
                      <li key={log.id} className="relative pb-2 last:pb-0">
                        <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full border border-white bg-slate-400" />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                            <span className="font-mono text-[11px] uppercase">{log.action}</span>
                            {log.fromStatus || log.toStatus ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-normal text-slate-500">
                                <span>{log.fromStatus ?? 'NONE'}</span>
                                <ArrowRight className="h-3 w-3" />
                                <span className="font-medium text-slate-700">
                                  {log.toStatus ?? 'NONE'}
                                </span>
                              </span>
                            ) : null}
                          </div>
                          <span className="font-mono text-[11px] text-slate-400">
                            {formatDateTime(log.createdAt)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {log.actorId} ({log.actorRole})
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            )}
          </div>

          {/* Right Pane: Side-by-Side PDF / Image Attachment Viewer */}
          {hasAttachmentPane && invoice?.attachmentMeta && (
            <aside className="flex flex-col bg-slate-100/80 lg:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate font-mono font-medium text-slate-800">
                    {invoice.attachmentMeta.fileName}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    ({Math.max(1, Math.round(invoice.attachmentMeta.sizeBytes / 1024))} KB)
                  </span>
                </div>
                {previewUrl && (
                  <a
                    href={previewUrl}
                    download={invoice.attachmentMeta.fileName}
                    className="shrink-0 text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                  >
                    Download
                  </a>
                )}
              </div>

              <div className="flex-1 overflow-auto p-3">
                {previewLoading ? (
                  <div className="flex h-full min-h-[320px] items-center justify-center text-xs text-slate-500">
                    Loading document preview…
                  </div>
                ) : previewError ? (
                  <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 text-center text-xs text-rose-700">
                    <FileText className="h-8 w-8 text-rose-300" />
                    <span>{previewError}</span>
                  </div>
                ) : previewUrl && previewMime?.startsWith('image/') ? (
                  <img
                    src={previewUrl}
                    alt={invoice.attachmentMeta.fileName}
                    className="mx-auto max-h-full rounded-lg border border-slate-200 bg-white object-contain shadow-xs"
                  />
                ) : previewUrl ? (
                  <iframe
                    title={`Attachment ${invoice.attachmentMeta.fileName}`}
                    src={`${previewUrl}#view=FitH`}
                    className="h-full min-h-[480px] w-full rounded-lg border border-slate-200 bg-white"
                  />
                ) : null}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
