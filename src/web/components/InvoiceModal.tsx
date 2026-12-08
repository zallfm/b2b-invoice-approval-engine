import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Paperclip,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ApiError,
  AuthSession,
  CreateInvoicePayload,
  InvoiceDetailData,
  PurchaseOrder,
  fileToBase64,
  formatCents,
  submitInvoice,
} from '../api';

export interface LastSubmissionRecord {
  tenantId: string;
  idempotencyKey: string;
  payload: CreateInvoicePayload;
}

interface EditableLine {
  sku: string;
  description: string;
  orderedQty: number;
  receivedQty: number;
  alreadyInvoicedQty: number;
  remainingInvoicableQty: number;
  poUnitPriceCents: number;
  invoicedQty: number;
  unitPriceCents: number;
}

interface InvoiceModalProps {
  open: boolean;
  session: AuthSession;
  purchaseOrders: PurchaseOrder[];
  lastSubmission: LastSubmissionRecord | null;
  onClose: () => void;
  onCreated: (result: {
    invoice: InvoiceDetailData;
    idempotentReplayed: boolean;
    idempotencyKey: string;
    payload: CreateInvoicePayload;
  }) => void;
}

function generateInvoiceNumber(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `INV-2026-${suffix}`;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `key-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIsoDate(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function linesFromPo(po: PurchaseOrder): EditableLine[] {
  return po.lines.map((line) => {
    const alreadyInvoicedQty = line.alreadyInvoicedQty ?? 0;
    const remaining =
      line.remainingInvoicableQty ?? Math.max(0, line.receivedQty - alreadyInvoicedQty);
    const defaultInvoicedQty =
      remaining > 0 ? remaining : line.receivedQty > 0 ? line.receivedQty : line.orderedQty;

    return {
      sku: line.sku,
      description: line.description,
      orderedQty: line.orderedQty,
      receivedQty: line.receivedQty,
      alreadyInvoicedQty,
      remainingInvoicableQty: remaining,
      poUnitPriceCents: line.unitPriceCents,
      invoicedQty: defaultInvoicedQty,
      unitPriceCents: line.unitPriceCents,
    };
  });
}

export function InvoiceModal({
  open,
  session,
  purchaseOrders,
  lastSubmission,
  onClose,
  onCreated,
}: InvoiceModalProps) {
  const [selectedPoId, setSelectedPoId] = useState<string>('');
  const [invoiceNumber, setInvoiceNumber] = useState<string>(generateInvoiceNumber);
  const [vendorName, setVendorName] = useState<string>('');
  const [currency, setCurrency] = useState<string>('USD');
  const [invoiceDate, setInvoiceDate] = useState<string>(todayIsoDate);
  const [dueDate, setDueDate] = useState<string>(() => plusDaysIsoDate(30));
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [attachment, setAttachment] = useState<{
    fileName: string;
    mimeType: string;
    contentBase64: string;
  } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(generateUuid);
  const [varianceSimulated, setVarianceSimulated] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedPo = useMemo(
    () => purchaseOrders.find((po) => po.id === selectedPoId) ?? null,
    [purchaseOrders, selectedPoId]
  );

  const tenantLastSubmission =
    lastSubmission && lastSubmission.tenantId === session.user.tenantId ? lastSubmission : null;

  useEffect(() => {
    if (!open) return;
    const defaultPo =
      purchaseOrders.find((po) =>
        po.lines.some((l) => (l.remainingInvoicableQty ?? l.receivedQty) > 0)
      ) ??
      purchaseOrders.find((po) => po.lines.some((l) => l.receivedQty > 0)) ??
      purchaseOrders[0] ??
      null;

    setErrorMsg(null);
    setVarianceSimulated(false);
    setAttachment(null);
    setIdempotencyKey(generateUuid());
    setInvoiceNumber(generateInvoiceNumber());
    setInvoiceDate(todayIsoDate());
    setDueDate(plusDaysIsoDate(30));

    if (defaultPo) {
      setSelectedPoId(defaultPo.id);
      setVendorName(defaultPo.vendorName);
      setCurrency(defaultPo.currency);
      setLines(linesFromPo(defaultPo));
    } else {
      setSelectedPoId('');
      setVendorName('');
      setCurrency('USD');
      setLines([]);
    }
  }, [open, purchaseOrders]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handlePoChange = (poId: string) => {
    setSelectedPoId(poId);
    setErrorMsg(null);
    setVarianceSimulated(false);
    const po = purchaseOrders.find((p) => p.id === poId);
    if (po) {
      setVendorName(po.vendorName);
      setCurrency(po.currency);
      setLines(linesFromPo(po));
    }
  };

  const handleSimulateVariance = () => {
    if (!selectedPo || lines.length === 0) return;
    setErrorMsg(null);
    setVarianceSimulated(true);
    setLines((prev) =>
      prev.map((line, idx) => {
        if (idx !== 0) return line;
        const baseQty =
          line.remainingInvoicableQty > 0
            ? line.remainingInvoicableQty
            : line.receivedQty > 0
              ? line.receivedQty
              : line.orderedQty;
        const bumpedQty = baseQty + Math.max(5, Math.ceil(baseQty * 0.25));
        const bumpedPrice = Math.round(line.poUnitPriceCents * 1.12);
        return {
          ...line,
          invoicedQty: bumpedQty,
          unitPriceCents: bumpedPrice,
        };
      })
    );
  };

  const handleResetToPoMatch = () => {
    if (!selectedPo) return;
    setErrorMsg(null);
    setVarianceSimulated(false);
    setVendorName(selectedPo.vendorName);
    setCurrency(selectedPo.currency);
    setLines(linesFromPo(selectedPo));
  };

  const handleAttachmentChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      setAttachment(null);
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg'];
    if (!allowed.includes(file.type)) {
      setErrorMsg('Only PDF, PNG, or JPEG attachments are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Attachment must be 5 MB or smaller.');
      return;
    }
    try {
      const contentBase64 = await fileToBase64(file);
      setAttachment({ fileName: file.name, mimeType: file.type, contentBase64 });
      setErrorMsg(null);
    } catch {
      setErrorMsg('Unable to read selected file.');
    }
  };

  const handleReuseLastKey = (alsoLoadPayload: boolean) => {
    if (!tenantLastSubmission) return;
    setErrorMsg(null);
    setIdempotencyKey(tenantLastSubmission.idempotencyKey);
    if (alsoLoadPayload) {
      const { payload } = tenantLastSubmission;
      const matchedPo = purchaseOrders.find((p) => p.id === payload.purchaseOrderId);
      setSelectedPoId(payload.purchaseOrderId);
      setInvoiceNumber(payload.invoiceNumber);
      setVendorName(payload.vendorName);
      setCurrency(payload.currency);
      if (payload.invoiceDate) setInvoiceDate(payload.invoiceDate);
      if (payload.dueDate) setDueDate(payload.dueDate);
      setLines(
        payload.lines.map((line) => {
          const poLine = matchedPo?.lines.find((pl) => pl.sku === line.sku);
          const already = poLine?.alreadyInvoicedQty ?? 0;
          const recv = poLine?.receivedQty ?? 0;
          return {
            sku: line.sku,
            description: line.description,
            orderedQty: poLine?.orderedQty ?? line.invoicedQty,
            receivedQty: recv,
            alreadyInvoicedQty: already,
            remainingInvoicableQty:
              poLine?.remainingInvoicableQty ?? Math.max(0, recv - already),
            poUnitPriceCents: poLine?.unitPriceCents ?? line.unitPriceCents,
            invoicedQty: line.invoicedQty,
            unitPriceCents: line.unitPriceCents,
          };
        })
      );
    }
  };

  const invoiceTotalCents = lines.reduce(
    (sum, line) => sum + line.invoicedQty * line.unitPriceCents,
    0
  );

  const hasPotentialVariance = lines.some(
    (line) =>
      line.invoicedQty > line.remainingInvoicableQty ||
      line.unitPriceCents !== line.poUnitPriceCents
  );

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPoId) {
      setErrorMsg('Select a Purchase Order to reconcile against.');
      return;
    }
    if (!invoiceNumber.trim()) {
      setErrorMsg('Invoice number is required.');
      return;
    }
    if (idempotencyKey.trim().length < 8) {
      setErrorMsg('Idempotency-Key must be at least 8 characters.');
      return;
    }

    const payload: CreateInvoicePayload = {
      purchaseOrderId: selectedPoId,
      invoiceNumber: invoiceNumber.trim(),
      vendorName: vendorName.trim(),
      currency: currency.trim().toUpperCase(),
      invoiceDate: invoiceDate || undefined,
      dueDate: dueDate || undefined,
      lines: lines.map((line) => ({
        sku: line.sku,
        description: line.description,
        invoicedQty: line.invoicedQty,
        unitPriceCents: line.unitPriceCents,
      })),
      ...(attachment ? { attachment } : {}),
    };

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await submitInvoice(session, idempotencyKey.trim(), payload);
      onCreated({
        invoice: res.data,
        idempotentReplayed: res.idempotentReplayed,
        idempotencyKey: idempotencyKey.trim(),
        payload,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(`${err.code}: ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to submit invoice');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="submit-invoice-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="submit-invoice-title" className="text-base font-semibold text-slate-900">
              Submit Vendor Invoice
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Runs cumulative 3-way match, duplicate detection, and approval routing.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close submit invoice modal"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span className="font-medium">{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="po-select"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Purchase Order
              </label>
              <select
                id="po-select"
                value={selectedPoId}
                onChange={(e) => handlePoChange(e.target.value)}
                className="mt-1.5 h-10 w-full truncate rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              >
                {purchaseOrders.length === 0 ? (
                  <option value="">No Purchase Orders available</option>
                ) : (
                  purchaseOrders.map((po) => {
                    const remUnits = po.lines.reduce(
                      (s, l) => s + (l.remainingInvoicableQty ?? Math.max(0, l.receivedQty - (l.alreadyInvoicedQty ?? 0))),
                      0
                    );
                    return (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} — {po.vendorName} ({formatCents(po.totalCents, po.currency)} · {remUnits} billable)
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="invoice-number-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Invoice Number
              </label>
              <input
                id="invoice-number-input"
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                required
                className="mt-1.5 h-10 w-full truncate rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label
                htmlFor="vendor-name-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Vendor Name
              </label>
              <input
                id="vendor-name-input"
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                required
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="invoice-date-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Invoice Date
              </label>
              <input
                id="invoice-date-input"
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="due-date-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Due Date
              </label>
              <input
                id="due-date-input"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  3-Way Line Reconciliation Preview
                </h3>
                <p className="text-xs text-slate-500">
                  Pre-filled with remaining billable quantity (GR Received − Already Invoiced).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {varianceSimulated || hasPotentialVariance ? (
                  <button
                    type="button"
                    onClick={handleResetToPoMatch}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset to Clean Match
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleSimulateVariance}
                  disabled={lines.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Simulate Over-bill Variance
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2">SKU &amp; Item</th>
                    <th className="px-3 py-2 text-right">PO Qty</th>
                    <th className="px-3 py-2 text-right">GR Recv</th>
                    <th className="px-3 py-2 text-right">Rem Billable</th>
                    <th className="px-3 py-2 text-right">Inv Qty</th>
                    <th className="px-3 py-2 text-right">PO Price</th>
                    <th className="px-3 py-2 text-right">Inv Price ($)</th>
                    <th className="px-3 py-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((line, index) => {
                    const qtyMismatch = line.invoicedQty > line.remainingInvoicableQty;
                    const priceMismatch = line.unitPriceCents !== line.poUnitPriceCents;
                    const lineTotal = line.invoicedQty * line.unitPriceCents;

                    return (
                      <tr key={line.sku} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-medium text-slate-900">{line.sku}</div>
                          <div className="text-[11px] text-slate-500">{line.description}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {line.orderedQty}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {line.receivedQty}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-800">
                          {line.remainingInvoicableQty}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min={1}
                            aria-label={`Invoiced quantity for ${line.sku}`}
                            value={line.invoicedQty}
                            onChange={(e) => {
                              const nextQty = Math.max(1, parseInt(e.target.value || '1', 10) || 1);
                              setLines((prev) =>
                                prev.map((l, i) => (i === index ? { ...l, invoicedQty: nextQty } : l))
                              );
                            }}
                            className={`w-20 rounded border px-2 py-1 text-right font-mono tabular-nums text-xs focus:outline-none focus:ring-2 ${
                              qtyMismatch
                                ? 'border-rose-300 bg-rose-50 text-rose-800 focus:ring-rose-500/20'
                                : 'border-slate-200 bg-white text-slate-900 focus:ring-slate-900/10'
                            }`}
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {formatCents(line.poUnitPriceCents, currency)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min={0.01}
                            step="0.01"
                            aria-label={`Invoiced unit price for ${line.sku}`}
                            value={(line.unitPriceCents / 100).toFixed(2)}
                            onChange={(e) => {
                              const parsed = parseFloat(e.target.value);
                              const nextCents = Number.isFinite(parsed)
                                ? Math.max(1, Math.round(parsed * 100))
                                : line.unitPriceCents;
                              setLines((prev) =>
                                prev.map((l, i) =>
                                  i === index ? { ...l, unitPriceCents: nextCents } : l
                                )
                              );
                            }}
                            className={`w-24 rounded border px-2 py-1 text-right font-mono tabular-nums text-xs focus:outline-none focus:ring-2 ${
                              priceMismatch
                                ? 'border-rose-300 bg-rose-50 text-rose-800 focus:ring-rose-500/20'
                                : 'border-slate-200 bg-white text-slate-900 focus:ring-slate-900/10'
                            }`}
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                          {formatCents(lineTotal, currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                {hasPotentialVariance ? (
                  <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Variance preview: exceeds remaining billable qty or PO price — will route to
                    Discrepancy Hold
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Clean 3-way match preview
                  </span>
                )}
              </div>
              <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                Total: {formatCents(invoiceTotalCents, currency)}
              </div>
            </div>
          </div>

          {/* Optional Attachment Picker */}
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="invoice-attachment-input"
                className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                Vendor PDF / Image Attachment (Optional, ≤ 5 MB)
              </label>
              {attachment && (
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  className="text-xs font-medium text-rose-600 hover:underline"
                >
                  Remove {attachment.fileName}
                </button>
              )}
            </div>
            <input
              id="invoice-attachment-input"
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              onChange={handleAttachmentChange}
              className="mt-2 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
            />
          </div>

          {/* Idempotency Key */}
          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="idempotency-key-input"
                className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                Idempotency-Key
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {tenantLastSubmission && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleReuseLastKey(false)}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
                    >
                      Reuse Last Key
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReuseLastKey(true)}
                      className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100"
                    >
                      Replay Last Submission
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setIdempotencyKey(generateUuid())}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  New UUID
                </button>
              </div>
            </div>
            <input
              id="idempotency-key-input"
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              required
              minLength={8}
              maxLength={128}
              className="mt-2 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-700 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || lines.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Reconciling & Submitting…' : 'Submit Invoice'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
