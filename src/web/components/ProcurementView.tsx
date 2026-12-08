import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiError,
  AuthSession,
  PurchaseOrder,
  Vendor,
  createPurchaseOrder,
  fetchPurchaseOrderDetail,
  fetchPurchaseOrders,
  fetchVendors,
  formatCents,
  formatDateTime,
  recordGoodsReceipt,
} from '../api';
import { DataTable, DataTableColumn, DataTableFilter } from './DataTable';

interface ProcurementViewProps {
  session: AuthSession;
  refreshTick?: number;
  onNotify: (tone: 'emerald' | 'amber', message: string) => void;
  openCreatePoTrigger?: number;
}

interface DraftPoLine {
  sku: string;
  description: string;
  orderedQty: number;
  unitPriceDollars: string;
}

const PO_STATUS_STYLES: Record<string, string> = {
  OPEN: 'border-slate-200 bg-slate-100 text-slate-700',
  PARTIALLY_RECEIVED: 'border-amber-200 bg-amber-50 text-amber-800',
  RECEIVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  CLOSED: 'border-slate-200 bg-slate-100 text-slate-500',
};

function getPoFulfillment(po: PurchaseOrder): {
  ordered: number;
  received: number;
  pct: number;
  remainingBillable: number;
} {
  let ordered = 0;
  let received = 0;
  let remainingBillable = 0;
  for (const l of po.lines) {
    ordered += l.orderedQty;
    received += l.receivedQty;
    remainingBillable +=
      l.remainingInvoicableQty ?? Math.max(0, l.receivedQty - (l.alreadyInvoicedQty ?? 0));
  }
  const pct = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
  return { ordered, received, pct, remainingBillable };
}

export function ProcurementView({
  session,
  refreshTick = 0,
  onNotify,
  openCreatePoTrigger,
}: ProcurementViewProps) {
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(() => new Set());
  const [poDetailsById, setPoDetailsById] = useState<Record<string, PurchaseOrder>>({});

  const [statusFilter, setStatusFilter] = useState('');
  const [receivingFilter, setReceivingFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create PO modal
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [poNumber, setPoNumber] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [draftLines, setDraftLines] = useState<DraftPoLine[]>([
    { sku: '', description: '', orderedQty: 10, unitPriceDollars: '50.00' },
  ]);
  const [poSubmitting, setPoSubmitting] = useState(false);
  const [poFormError, setPoFormError] = useState<string | null>(null);

  // Record GRN modal
  const [grnTargetPo, setGrnTargetPo] = useState<PurchaseOrder | null>(null);
  const [receiptNumber, setReceiptNumber] = useState('');
  const [grnQtys, setGrnQtys] = useState<Record<string, number>>({});
  const [grnSubmitting, setGrnSubmitting] = useState(false);
  const [grnError, setGrnError] = useState<string | null>(null);

  const canRecordGrn =
    session.user.role === 'WAREHOUSE' ||
    session.user.role === 'TENANT_ADMIN' ||
    session.user.role === 'CFO';
  const canCreatePo =
    session.user.role === 'WAREHOUSE' ||
    session.user.role === 'TENANT_ADMIN' ||
    session.user.role === 'FINANCE_L1' ||
    session.user.role === 'FINANCE_L2' ||
    session.user.role === 'CFO';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pos, vends] = await Promise.all([
        fetchPurchaseOrders(session),
        fetchVendors(session),
      ]);
      setPurchaseOrders(pos);
      setVendors(vends);
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load procurement data'
      );
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const openNewPoModal = useCallback(() => {
    const activeVendors = vendors.filter((v) => v.status === 'ACTIVE');
    setPoNumber(`PO-2026-${Math.floor(2000 + Math.random() * 7000)}`);
    setVendorId(activeVendors[0]?.id ?? '');
    setCurrency('USD');
    setDraftLines([
      {
        sku: 'PART-100',
        description: 'Industrial Component',
        orderedQty: 20,
        unitPriceDollars: '45.00',
      },
    ]);
    setPoFormError(null);
    setShowCreatePo(true);
  }, [vendors]);

  useEffect(() => {
    if (openCreatePoTrigger && openCreatePoTrigger > 0 && canCreatePo) {
      openNewPoModal();
    }
  }, [openCreatePoTrigger, canCreatePo, openNewPoModal]);

  const handleOpenGrnModal = (po: PurchaseOrder) => {
    const initial: Record<string, number> = {};
    for (const line of po.lines) {
      initial[line.sku] = Math.max(0, line.orderedQty - line.receivedQty);
    }
    setReceiptNumber(`GR-2026-${Math.floor(1000 + Math.random() * 8999)}`);
    setGrnQtys(initial);
    setGrnError(null);
    setGrnTargetPo(po);
  };

  const handleToggleExpand = useCallback(
    async (po: PurchaseOrder) => {
      const next = new Set(expandedRowIds);
      if (next.has(po.id)) {
        next.delete(po.id);
        setExpandedRowIds(next);
        return;
      }
      next.add(po.id);
      setExpandedRowIds(next);
      if (!poDetailsById[po.id]) {
        try {
          const detail = await fetchPurchaseOrderDetail(session, po.id);
          setPoDetailsById((prev) => ({ ...prev, [po.id]: detail }));
        } catch (err) {
          setError(
            err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load GR history'
          );
        }
      }
    },
    [expandedRowIds, poDetailsById, session]
  );

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorId) {
      setPoFormError('Select an active vendor.');
      return;
    }
    setPoSubmitting(true);
    setPoFormError(null);
    try {
      const created = await createPurchaseOrder(session, {
        poNumber: poNumber.trim(),
        vendorId,
        currency: currency.trim().toUpperCase(),
        lines: draftLines.map((l) => ({
          sku: l.sku.trim().toUpperCase(),
          description: l.description.trim(),
          orderedQty: Math.max(1, Number(l.orderedQty) || 1),
          unitPriceCents: Math.max(1, Math.round(parseFloat(l.unitPriceDollars || '0') * 100)),
        })),
      });
      setShowCreatePo(false);
      onNotify('emerald', `Created Purchase Order ${created.poNumber}.`);
      await loadData();
    } catch (err) {
      setPoFormError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to create PO'
      );
    } finally {
      setPoSubmitting(false);
    }
  };

  const handleSubmitGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnTargetPo) return;
    const lines = grnTargetPo.lines
      .map((l) => ({ sku: l.sku, receivedQty: Math.max(0, Number(grnQtys[l.sku] ?? 0)) }))
      .filter((l) => l.receivedQty > 0);

    if (lines.length === 0) {
      setGrnError('Enter a positive received quantity for at least one SKU.');
      return;
    }

    setGrnSubmitting(true);
    setGrnError(null);
    try {
      const submittedReceiptNumber = receiptNumber.trim();
      await recordGoodsReceipt(session, grnTargetPo.id, {
        receiptNumber: submittedReceiptNumber,
        lines,
      });
      const targetId = grnTargetPo.id;
      const targetPoNumber = grnTargetPo.poNumber;
      setGrnTargetPo(null);
      setPoDetailsById((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      onNotify(
        'emerald',
        `Recorded Goods Receipt ${submittedReceiptNumber} on ${targetPoNumber}. You can now Re-Match any held invoices.`
      );
      await loadData();
    } catch (err) {
      setGrnError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to record goods receipt'
      );
    } finally {
      setGrnSubmitting(false);
    }
  };

  const filteredPOs = useMemo(() => {
    return purchaseOrders.filter((po) => {
      if (statusFilter && po.status !== statusFilter) return false;
      if (receivingFilter) {
        const { ordered, received, remainingBillable } = getPoFulfillment(po);
        if (receivingFilter === 'NEEDS_RECEIVING' && received >= ordered) return false;
        if (receivingFilter === 'FULLY_RECEIVED' && received < ordered) return false;
        if (receivingFilter === 'HAS_BILLABLE' && remainingBillable <= 0) return false;
      }
      return true;
    });
  }, [purchaseOrders, statusFilter, receivingFilter]);

  const filters: DataTableFilter[] = [
    {
      id: 'po-status',
      label: 'Filter by PO status',
      value: statusFilter,
      onChange: setStatusFilter,
      options: [
        { label: 'All Statuses', value: '' },
        { label: 'OPEN', value: 'OPEN' },
        { label: 'PARTIALLY RECEIVED', value: 'PARTIALLY_RECEIVED' },
        { label: 'RECEIVED', value: 'RECEIVED' },
        { label: 'CLOSED', value: 'CLOSED' },
      ],
    },
    {
      id: 'po-receiving',
      label: 'Filter by receiving progress',
      value: receivingFilter,
      onChange: setReceivingFilter,
      options: [
        { label: 'All Receiving', value: '' },
        { label: 'Needs Receiving', value: 'NEEDS_RECEIVING' },
        { label: 'Fully Received', value: 'FULLY_RECEIVED' },
        { label: 'Has Billable Qty', value: 'HAS_BILLABLE' },
      ],
    },
  ];

  const columns: DataTableColumn<PurchaseOrder>[] = [
    {
      id: 'poNumber',
      header: 'PO #',
      sortAccessor: (po) => po.poNumber,
      render: (po) => (
        <div>
          <div className="whitespace-nowrap font-mono font-semibold text-slate-900">{po.poNumber}</div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {po.lines.length} {po.lines.length === 1 ? 'line' : 'lines'}
          </div>
        </div>
      ),
    },
    {
      id: 'vendorName',
      header: 'Vendor',
      sortAccessor: (po) => po.vendorName,
      render: (po) => <span className="font-medium text-slate-900">{po.vendorName}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      sortAccessor: (po) => po.status,
      render: (po) => (
        <span
          className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            PO_STATUS_STYLES[po.status] ?? PO_STATUS_STYLES.OPEN
          }`}
        >
          {po.status.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      id: 'fulfillment',
      header: 'Fulfillment',
      sortAccessor: (po) => getPoFulfillment(po).pct,
      render: (po) => {
        const { ordered, received, pct } = getPoFulfillment(po);
        return (
          <div className="min-w-[120px]">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className={received < ordered ? 'font-semibold text-amber-700' : 'text-emerald-700'}>
                {received} / {ordered}
              </span>
              <span className="text-slate-400">{pct}%</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all ${
                  pct >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      },
    },
    {
      id: 'remainingBillable',
      header: 'Rem Billable',
      align: 'right',
      sortAccessor: (po) => getPoFulfillment(po).remainingBillable,
      render: (po) => {
        const { remainingBillable } = getPoFulfillment(po);
        return (
          <span className="font-mono font-semibold tabular-nums text-slate-900">
            {remainingBillable}
          </span>
        );
      },
    },
    {
      id: 'totalCents',
      header: 'Total Amount',
      align: 'right',
      sortAccessor: (po) => po.totalCents,
      render: (po) => (
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {formatCents(po.totalCents, po.currency)}
        </span>
      ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortAccessor: (po) => po.createdAt ?? '',
      render: (po) => (
        <span className="font-mono text-[11px] text-slate-500">
          {formatDateTime(po.createdAt)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      render: (po) => {
        const hasUnreceived = po.lines.some((l) => l.receivedQty < l.orderedQty);
        return canRecordGrn ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenGrnModal(po);
            }}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            {hasUnreceived ? 'Receive Goods' : 'Add Receipt'}
          </button>
        ) : (
          <span className="text-[11px] text-slate-400">Warehouse role</span>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">
          Purchase Orders &amp; Warehouse Receiving (GRN)
        </h2>
        <p className="text-xs text-slate-500">
          Expand any PO row to inspect line-item fulfillment, remaining billable quantity, and GRN
          receipts.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <DataTable<PurchaseOrder>
        storageKey="po-table"
        data={filteredPOs}
        columns={columns}
        getRowId={(po) => po.id}
        loading={loading}
        defaultPageSize={10}
        defaultSortBy="poNumber"
        defaultSortDir="asc"
        searchPlaceholder="Search PO #, vendor, or SKU…"
        searchAccessor={(po) =>
          `${po.poNumber} ${po.vendorName} ${po.lines.map((l) => `${l.sku} ${l.description}`).join(' ')}`
        }
        filters={filters}
        onResetFilters={() => {
          setStatusFilter('');
          setReceivingFilter('');
        }}
        expandedRowIds={expandedRowIds}
        onToggleExpand={handleToggleExpand}
        onRowClick={handleToggleExpand}
        getRowAriaLabel={(po) => `Toggle details for ${po.poNumber}`}
        emptyIcon={<PackageCheck className="h-5 w-5" />}
        emptyTitle="No matching purchase orders"
        emptySubtitle="Adjust filters or click + New PO to issue a purchase order."
        renderExpandedRow={(po) => {
          const detail = poDetailsById[po.id];
          return (
            <div className="space-y-4">
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2">SKU &amp; Description</th>
                      <th className="px-3 py-2 text-right">Ordered</th>
                      <th className="px-3 py-2 text-right">GR Received</th>
                      <th className="px-3 py-2 text-right">Invoiced</th>
                      <th className="px-3 py-2 text-right">Remaining Billable</th>
                      <th className="px-4 py-2 text-right">Unit Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {po.lines.map((line) => {
                      const alreadyInvoiced = line.alreadyInvoicedQty ?? 0;
                      const remaining =
                        line.remainingInvoicableQty ??
                        Math.max(0, line.receivedQty - alreadyInvoiced);
                      const shortReceived = line.receivedQty < line.orderedQty;

                      return (
                        <tr key={line.id}>
                          <td className="px-4 py-2.5">
                            <span className="font-mono font-semibold text-slate-900">
                              {line.sku}
                            </span>
                            <span className="ml-2 text-slate-500">{line.description}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {line.orderedQty}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                              shortReceived ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {line.receivedQty}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {alreadyInvoiced}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                            {remaining}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatCents(line.unitPriceCents, po.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Goods Receipts Recorded (GRN)
                </div>
                {!detail ? (
                  <div className="mt-1.5 text-xs text-slate-500">Loading receipts…</div>
                ) : (detail.goodsReceipts ?? []).length === 0 ? (
                  <div className="mt-1.5 text-xs text-slate-500">
                    No goods receipts recorded yet.
                  </div>
                ) : (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {(detail.goodsReceipts ?? []).map((gr) => (
                      <div
                        key={gr.id}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between font-mono font-semibold text-slate-900">
                          <span>{gr.receiptNumber}</span>
                          <span className="text-[11px] font-normal text-slate-500">
                            {formatDateTime(gr.receivedAt)}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-600">
                          By {gr.receivedBy} ·{' '}
                          {gr.lines.map((gl) => `${gl.sku}: +${gl.receivedQty}`).join(', ')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        }}
      />

      {/* Create PO Modal */}
      {showCreatePo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !poSubmitting) setShowCreatePo(false);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">Create Purchase Order</h3>
              <button
                type="button"
                onClick={() => setShowCreatePo(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePo} className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {poFormError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{poFormError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    PO Number
                  </label>
                  <input
                    type="text"
                    required
                    value={poNumber}
                    onChange={(e) => setPoNumber(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Vendor
                  </label>
                  <select
                    value={vendorId}
                    onChange={(e) => setVendorId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-slate-900 focus:outline-none"
                  >
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Currency
                  </label>
                  <input
                    type="text"
                    maxLength={3}
                    required
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Line Items
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftLines((prev) => [
                        ...prev,
                        { sku: '', description: '', orderedQty: 1, unitPriceDollars: '10.00' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3 w-3" />
                    Add Line
                  </button>
                </div>
                {draftLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-2">
                    <input
                      type="text"
                      required
                      placeholder="SKU"
                      value={line.sku}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, sku: e.target.value } : l))
                        )
                      }
                      className="col-span-3 h-9 rounded border border-slate-200 bg-white px-2 font-mono text-xs uppercase"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Description"
                      value={line.description}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, description: e.target.value } : l
                          )
                        )
                      }
                      className="col-span-4 h-9 rounded border border-slate-200 bg-white px-2 text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      required
                      placeholder="Qty"
                      value={line.orderedQty}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? { ...l, orderedQty: parseInt(e.target.value || '1', 10) }
                              : l
                          )
                        )
                      }
                      className="col-span-2 h-9 rounded border border-slate-200 bg-white px-2 text-right font-mono text-xs"
                    />
                    <input
                      type="number"
                      min={0.01}
                      step="0.01"
                      required
                      placeholder="Price $"
                      value={line.unitPriceDollars}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, unitPriceDollars: e.target.value } : l
                          )
                        )
                      }
                      className="col-span-2 h-9 rounded border border-slate-200 bg-white px-2 text-right font-mono text-xs"
                    />
                    <button
                      type="button"
                      disabled={draftLines.length <= 1}
                      onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex h-9 items-center justify-center rounded text-slate-400 hover:text-rose-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setShowCreatePo(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={poSubmitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {poSubmitting ? 'Creating…' : 'Create PO'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Goods Receipt Modal */}
      {grnTargetPo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !grnSubmitting) setGrnTargetPo(null);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Record Goods Receipt — {grnTargetPo.poNumber}
                </h3>
                <p className="text-xs text-slate-500">{grnTargetPo.vendorName}</p>
              </div>
              <button
                type="button"
                onClick={() => setGrnTargetPo(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitGrn} className="space-y-4 px-6 py-5">
              {grnError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{grnError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                  Receipt Number (GRN)
                </label>
                <input
                  type="text"
                  required
                  value={receiptNumber}
                  onChange={(e) => setReceiptNumber(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2 text-right">Ordered</th>
                      <th className="px-3 py-2 text-right">Already Recv</th>
                      <th className="px-3 py-2 text-right">Receive Now</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {grnTargetPo.lines.map((line) => (
                      <tr key={line.id}>
                        <td className="px-3 py-2 font-mono font-medium text-slate-900">
                          {line.sku}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                          {line.orderedQty}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                          {line.receivedQty}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            value={grnQtys[line.sku] ?? 0}
                            onChange={(e) =>
                              setGrnQtys((prev) => ({
                                ...prev,
                                [line.sku]: Math.max(0, parseInt(e.target.value || '0', 10) || 0),
                              }))
                            }
                            className="w-20 rounded border border-slate-200 px-2 py-1 text-right font-mono tabular-nums"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setGrnTargetPo(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={grnSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {grnSubmitting ? 'Recording…' : 'Confirm Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
