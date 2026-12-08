import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import {
  AgingBucket,
  ApiError,
  ApprovalRole,
  AuthSession,
  InvoiceListItem,
  InvoiceStatus,
  InvoiceSummary,
  PaginationMeta,
  PaymentBatch,
  Role,
  TenantPolicy,
  exportPaymentBatch,
  fetchInvoices,
  fetchPaymentBatches,
  formatCents,
  formatDateOnly,
  formatDateTime,
  formatRoleLabel,
  triggerDownload,
} from '../api';
import { DataTable, DataTableColumn, DataTableFilter, SortDirection } from './DataTable';

type FilterTabId =
  | 'ALL'
  | 'NEEDS_MY_ACTION'
  | 'PENDING_APPROVAL'
  | 'DISCREPANCY_HOLD'
  | 'ESCALATED'
  | 'APPROVED'
  | 'EXPORTED'
  | 'PAID'
  | 'REJECTED';

type InvoiceSortField =
  | 'createdAt'
  | 'dueDate'
  | 'totalCents'
  | 'invoiceNumber'
  | 'vendorName'
  | 'status';

const FILTER_TABS: Array<{ id: FilterTabId; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'NEEDS_MY_ACTION', label: 'Needs My Action' },
  { id: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { id: 'DISCREPANCY_HOLD', label: 'Discrepancy Hold' },
  { id: 'ESCALATED', label: 'Escalated' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'EXPORTED', label: 'Exported' },
  { id: 'PAID', label: 'Paid' },
  { id: 'REJECTED', label: 'Rejected' },
];

const STATUS_STYLES: Record<InvoiceStatus, string> = {
  SUBMITTED: 'border-slate-200 bg-slate-100 text-slate-700',
  PENDING_APPROVAL: 'border-amber-200 bg-amber-50 text-amber-800',
  DISCREPANCY_HOLD: 'border-rose-200 bg-rose-50 text-rose-800',
  ESCALATED: 'border-amber-300 bg-amber-50 text-amber-900',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  EXPORTED: 'border-sky-200 bg-sky-50 text-sky-800',
  PAID: 'border-emerald-300 bg-emerald-100/70 text-emerald-900',
  REJECTED: 'border-rose-200 bg-rose-50 text-rose-800',
};

const AGING_STYLES: Record<AgingBucket, string> = {
  OVERDUE: 'border-rose-200 bg-rose-50 text-rose-700',
  DUE_SOON: 'border-amber-200 bg-amber-50 text-amber-800',
  ON_TRACK: 'border-slate-200 bg-slate-50 text-slate-600',
  SETTLED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

const EMPTY_SUMMARY: InvoiceSummary = {
  totalCount: 0,
  pendingApprovalCount: 0,
  discrepancyHoldCount: 0,
  escalatedCount: 0,
  approvedCount: 0,
  exportedCount: 0,
  paidCount: 0,
  rejectedCount: 0,
  approvedTotalCents: 0,
  overdueCount: 0,
  actionRequiredForRoleCount: 0,
};

interface InvoicesViewProps {
  session: AuthSession;
  policy: TenantPolicy | null;
  refreshTick: number;
  onSelectInvoice: (invoiceId: string) => void;
  onNotify: (tone: 'emerald' | 'amber', message: string) => void;
}

function formatStatusLabel(status: InvoiceStatus): string {
  return status.replace(/_/g, ' ');
}

function getPoNumber(inv: InvoiceListItem): string {
  return inv.purchaseOrder?.poNumber ?? inv.poNumber ?? '—';
}

function isActionableForRole(inv: InvoiceListItem, role: Role): boolean {
  if (role === 'SUBMITTER' || role === 'WAREHOUSE' || role === 'TENANT_ADMIN') return false;
  return (
    (inv.status === 'PENDING_APPROVAL' || inv.status === 'ESCALATED') &&
    inv.currentApprovalLevel === role
  );
}

function ChainIndicators({
  invoice,
  policy,
}: {
  invoice: InvoiceListItem;
  policy: TenantPolicy | null;
}) {
  const stepRoles: ApprovalRole[] = ['FINANCE_L1', 'FINANCE_L2', 'CFO'];
  const shortRole: Record<ApprovalRole, string> = {
    FINANCE_L1: 'L1',
    FINANCE_L2: 'L2',
    CFO: 'CFO',
  };

  if (invoice.approvalSteps && invoice.approvalSteps.length > 0) {
    return (
      <div className="flex items-center gap-1.5" aria-label="Approval chain progress">
        {invoice.approvalSteps.map((step, idx) => {
          const dotColor =
            step.status === 'APPROVED'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
              : step.status === 'REJECTED'
                ? 'border-rose-300 bg-rose-50 text-rose-700'
                : step.status === 'SKIPPED'
                  ? 'border-slate-200 bg-slate-100 text-slate-400'
                  : invoice.currentApprovalLevel === step.requiredRole &&
                      (invoice.status === 'PENDING_APPROVAL' || invoice.status === 'ESCALATED')
                    ? 'border-amber-300 bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                    : 'border-slate-200 bg-white text-slate-500';
          return (
            <span key={step.id} className="inline-flex items-center gap-1">
              {idx > 0 && <span className="text-slate-300">·</span>}
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${dotColor}`}
              >
                {shortRole[step.requiredRole]}
              </span>
            </span>
          );
        })}
      </div>
    );
  }

  const l1Max = policy?.l1MaxCents ?? 500000;
  const l2Max = policy?.l2MaxCents ?? 2500000;
  const requiredRoles: ApprovalRole[] =
    invoice.status === 'DISCREPANCY_HOLD'
      ? []
      : invoice.totalCents < l1Max
        ? ['FINANCE_L1']
        : invoice.totalCents <= l2Max
          ? ['FINANCE_L1', 'FINANCE_L2']
          : ['FINANCE_L1', 'FINANCE_L2', 'CFO'];

  if (requiredRoles.length === 0) {
    return <span className="text-xs text-rose-600">Hold</span>;
  }

  const isTerminalPaid =
    invoice.status === 'APPROVED' || invoice.status === 'EXPORTED' || invoice.status === 'PAID';
  const currentIdx = invoice.currentApprovalLevel
    ? stepRoles.indexOf(invoice.currentApprovalLevel)
    : -1;

  return (
    <div className="flex items-center gap-1.5" aria-label="Approval chain progress">
      {requiredRoles.map((role, idx) => {
        const roleIdx = stepRoles.indexOf(role);
        let style = 'border-slate-200 bg-white text-slate-500';
        if (isTerminalPaid) {
          style = 'border-emerald-300 bg-emerald-50 text-emerald-700';
        } else if (invoice.status === 'REJECTED') {
          style =
            roleIdx === currentIdx
              ? 'border-rose-300 bg-rose-50 text-rose-700'
              : roleIdx < currentIdx
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-100 text-slate-400';
        } else if (currentIdx >= 0) {
          if (roleIdx < currentIdx) {
            style = 'border-emerald-300 bg-emerald-50 text-emerald-700';
          } else if (roleIdx === currentIdx) {
            style = 'border-amber-300 bg-amber-50 text-amber-800 ring-1 ring-amber-200';
          }
        }
        return (
          <span key={role} className="inline-flex items-center gap-1">
            {idx > 0 && <span className="text-slate-300">·</span>}
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${style}`}
            >
              {shortRole[role]}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export function InvoicesView({
  session,
  policy,
  refreshTick,
  onSelectInvoice,
  onNotify,
}: InvoicesViewProps) {
  const [invoices, setInvoices] = useState<InvoiceListItem[]>([]);
  const [summary, setSummary] = useState<InvoiceSummary>(EMPTY_SUMMARY);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 10,
    totalItems: 0,
    totalPages: 1,
  });
  const [batches, setBatches] = useState<PaymentBatch[]>([]);
  const [batchesOpen, setBatchesOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<FilterTabId>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [matchStatusFilter, setMatchStatusFilter] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [sortBy, setSortBy] = useState<InvoiceSortField>('createdAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeRole = session.user.role;
  const canExportBatch =
    activeRole === 'FINANCE_L1' || activeRole === 'FINANCE_L2' || activeRole === 'CFO';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const isActionTab = activeTab === 'NEEDS_MY_ACTION';
      const statusParam =
        activeTab === 'ALL' || isActionTab ? undefined : activeTab;

      const [invRes, batchList] = await Promise.all([
        fetchInvoices(session, {
          status: statusParam,
          matchStatus: matchStatusFilter || undefined,
          q: searchQuery || undefined,
          overdueOnly: overdueOnly || undefined,
          sortBy,
          sortDir,
          page: isActionTab ? 1 : page,
          pageSize: isActionTab ? 100 : pageSize,
        }),
        fetchPaymentBatches(session),
      ]);
      setInvoices(invRes.data);
      setSummary(invRes.summary);
      setPagination(invRes.pagination);
      setBatches(batchList);
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load invoices'
      );
    } finally {
      setLoading(false);
    }
  }, [
    session,
    activeTab,
    matchStatusFilter,
    searchQuery,
    overdueOnly,
    sortBy,
    sortDir,
    page,
    pageSize,
  ]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const isActionTab = activeTab === 'NEEDS_MY_ACTION';
  const actionableInvoices = useMemo(
    () => (isActionTab ? invoices.filter((inv) => isActionableForRole(inv, activeRole)) : invoices),
    [invoices, isActionTab, activeRole]
  );

  const visibleInvoices = useMemo(() => {
    if (!isActionTab) return invoices;
    const start = (page - 1) * pageSize;
    return actionableInvoices.slice(start, start + pageSize);
  }, [isActionTab, invoices, actionableInvoices, page, pageSize]);

  const effectiveTotalItems = isActionTab
    ? actionableInvoices.length
    : pagination.totalItems;

  const tabCounts: Record<FilterTabId, number> = useMemo(
    () => ({
      ALL: summary.totalCount,
      NEEDS_MY_ACTION: summary.actionRequiredForRoleCount,
      PENDING_APPROVAL: summary.pendingApprovalCount,
      DISCREPANCY_HOLD: summary.discrepancyHoldCount,
      ESCALATED: summary.escalatedCount,
      APPROVED: summary.approvedCount,
      EXPORTED: summary.exportedCount,
      PAID: summary.paidCount,
      REJECTED: summary.rejectedCount,
    }),
    [summary]
  );

  const handleExportBatch = async () => {
    setExporting(true);
    setError(null);
    try {
      const batch = await exportPaymentBatch(session);
      triggerDownload(`${batch.batchNumber}.csv`, batch.csvContent, 'text/csv;charset=utf-8');
      onNotify(
        'emerald',
        `Exported ${batch.batchNumber} (${batch.invoiceCount} invoices, ${formatCents(batch.totalCents)}).`
      );
      setBatchesOpen(true);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to export CSV batch'
      );
    } finally {
      setExporting(false);
    }
  };

  const invoiceFilters: DataTableFilter[] = [
    {
      id: 'match-status',
      label: 'Filter by 3-way match status',
      value: matchStatusFilter,
      onChange: (val) => {
        setMatchStatusFilter(val);
        setPage(1);
      },
      options: [
        { label: 'All Match Outcomes', value: '' },
        { label: 'MATCHED', value: 'MATCHED' },
        { label: 'VARIANCE DETECTED', value: 'VARIANCE_DETECTED' },
      ],
    },
  ];

  const invoiceColumns: DataTableColumn<InvoiceListItem>[] = [
    {
      id: 'invoiceNumber',
      header: 'Invoice #',
      sortKey: 'invoiceNumber',
      render: (inv) => {
        const needsMyAction = isActionableForRole(inv, activeRole);
        return (
          <div>
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap font-mono font-semibold text-slate-900">
                {inv.invoiceNumber}
              </span>
              {needsMyAction && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  Your Turn
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {formatDateTime(inv.createdAt)}
            </div>
          </div>
        );
      },
    },
    {
      id: 'vendorName',
      header: 'Vendor & PO #',
      sortKey: 'vendorName',
      render: (inv) => (
        <div>
          <div className="font-medium text-slate-900">{inv.vendorName}</div>
          <div className="mt-0.5 whitespace-nowrap font-mono text-[11px] text-slate-500">
            {getPoNumber(inv)}
          </div>
        </div>
      ),
    },
    {
      id: 'dueDate',
      header: 'Due / Aging',
      sortKey: 'dueDate',
      render: (inv) => {
        const bucket = inv.aging?.agingBucket;
        if (!inv.aging) return <span className="text-slate-400">—</span>;
        return (
          <div className="flex flex-col items-start gap-0.5">
            <span
              className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                AGING_STYLES[bucket ?? 'ON_TRACK']
              }`}
            >
              {bucket === 'OVERDUE'
                ? `OVERDUE ${Math.abs(inv.aging.daysUntilDue)}d`
                : bucket === 'DUE_SOON'
                  ? `DUE IN ${inv.aging.daysUntilDue}d`
                  : bucket === 'SETTLED'
                    ? 'SETTLED'
                    : `${inv.aging.daysUntilDue}d left`}
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {formatDateOnly(inv.aging.dueDate)}
            </span>
          </div>
        );
      },
    },
    {
      id: 'totalCents',
      header: 'Amount',
      align: 'right',
      sortKey: 'totalCents',
      render: (inv) => (
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {formatCents(inv.totalCents, inv.currency)}
        </span>
      ),
    },
    {
      id: 'matchStatus',
      header: '3-Way Match',
      render: (inv) => {
        const discCount = inv.matchSummary?.discrepancies?.length ?? 0;
        return inv.matchStatus === 'MATCHED' ? (
          <span className="inline-flex whitespace-nowrap items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
            MATCHED
          </span>
        ) : (
          <span className="inline-flex whitespace-nowrap items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-800">
            VARIANCE{discCount > 0 ? ` (${discCount})` : ''}
          </span>
        );
      },
    },
    {
      id: 'chain',
      header: 'Approval Chain',
      render: (inv) => <ChainIndicators invoice={inv} policy={policy} />,
    },
    {
      id: 'status',
      header: 'Status',
      align: 'right',
      sortKey: 'status',
      render: (inv) => (
        <span
          className={`inline-flex whitespace-nowrap items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[inv.status]}`}
        >
          {formatStatusLabel(inv.status)}
        </span>
      ),
    },
  ];

  const batchColumns: DataTableColumn<PaymentBatch>[] = [
    {
      id: 'batchNumber',
      header: 'Batch #',
      sortAccessor: (b) => b.batchNumber,
      render: (b) => <span className="font-mono font-semibold text-slate-900">{b.batchNumber}</span>,
    },
    {
      id: 'invoiceCount',
      header: 'Invoices',
      align: 'right',
      sortAccessor: (b) => b.invoiceCount,
      render: (b) => <span className="font-mono tabular-nums text-slate-700">{b.invoiceCount}</span>,
    },
    {
      id: 'totalCents',
      header: 'Total Amount',
      align: 'right',
      sortAccessor: (b) => b.totalCents,
      render: (b) => (
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {formatCents(b.totalCents)}
        </span>
      ),
    },
    {
      id: 'exportedBy',
      header: 'Exported By',
      sortAccessor: (b) => b.exportedBy,
      render: (b) => <span className="text-slate-600">{b.exportedBy}</span>,
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortAccessor: (b) => b.createdAt,
      render: (b) => <span className="font-mono text-[11px] text-slate-500">{formatDateTime(b.createdAt)}</span>,
    },
    {
      id: 'csv',
      header: 'CSV',
      align: 'right',
      render: (b) => (
        <button
          type="button"
          onClick={() =>
            triggerDownload(`${b.batchNumber}.csv`, b.csvContent, 'text/csv;charset=utf-8')
          }
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3 w-3" />
          Download
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* 4 KPI Cards */}
      <section aria-label="Workspace metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div
          className={`rounded-xl border bg-white p-4 shadow-2xs ${
            summary.actionRequiredForRoleCount > 0
              ? 'border-amber-300 ring-1 ring-amber-200/70'
              : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Action Required</span>
            <FileCheck2
              className={`h-4 w-4 ${
                summary.actionRequiredForRoleCount > 0 ? 'text-amber-600' : 'text-slate-400'
              }`}
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {summary.actionRequiredForRoleCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {activeRole === 'SUBMITTER' ||
            activeRole === 'WAREHOUSE' ||
            activeRole === 'TENANT_ADMIN'
              ? `${formatRoleLabel(activeRole)} does not approve`
              : `Assigned to ${formatRoleLabel(activeRole)}`}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Discrepancy Holds</span>
            <AlertTriangle
              className={`h-4 w-4 ${
                summary.discrepancyHoldCount > 0 ? 'text-rose-600' : 'text-slate-400'
              }`}
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {summary.discrepancyHoldCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.discrepancyHoldCount > 0
              ? 'Blocked by 3-way or duplicate check'
              : 'Zero variance holds'}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setOverdueOnly((v) => !v);
            setPage(1);
          }}
          className={`rounded-xl border bg-white p-4 text-left shadow-2xs transition hover:border-slate-300 ${
            overdueOnly ? 'border-rose-300 ring-1 ring-rose-200' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Overdue Invoices</span>
            <CalendarClock
              className={`h-4 w-4 ${summary.overdueCount > 0 ? 'text-rose-600' : 'text-slate-400'}`}
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {summary.overdueCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {overdueOnly ? 'Filter active — click to show all' : 'Click to filter overdue'}
          </div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Ready to Export</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {summary.approvedCount}
            </span>
            <span className="font-mono text-xs font-medium tabular-nums text-emerald-700">
              {formatCents(summary.approvedTotalCents)}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {summary.paidCount} paid · {summary.exportedCount} exported
            </span>
            {canExportBatch && (
              <button
                type="button"
                onClick={handleExportBatch}
                disabled={exporting || summary.approvedCount === 0}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
                {exporting ? 'Exporting…' : 'Export CSV Batch'}
              </button>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Invoices DataTable */}
      <DataTable<InvoiceListItem>
        manual
        storageKey="invoices-table"
        data={visibleInvoices}
        columns={invoiceColumns}
        getRowId={(inv) => inv.id}
        loading={loading}
        searchValue={searchQuery}
        onSearchChange={(q) => {
          setSearchQuery(q);
          setPage(1);
        }}
        searchPlaceholder="Search invoice #, vendor, or PO #…"
        filters={invoiceFilters}
        extraActiveFilterCount={overdueOnly ? 1 : 0}
        onResetFilters={() => {
          setSearchQuery('');
          setMatchStatusFilter('');
          setOverdueOnly(false);
          setPage(1);
        }}
        toolbarActions={
          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => {
                setOverdueOnly(e.target.checked);
                setPage(1);
              }}
            />
            Overdue only
          </label>
        }
        headerSlot={
          <div className="border-b border-slate-200 px-4 pt-2 sm:px-5">
            <nav
              aria-label="Invoice status filters"
              className="-mb-px flex flex-wrap gap-x-1 gap-y-0.5"
            >
              {FILTER_TABS.map((tab) => {
                const active = activeTab === tab.id;
                const count = tabCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      setPage(1);
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-xs font-medium transition ${
                      active
                        ? 'border-slate-900 text-slate-900'
                        : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                        active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
        }
        sortBy={sortBy}
        sortDir={sortDir}
        onSortChange={(nextKey, nextDir) => {
          setSortBy(nextKey as InvoiceSortField);
          setSortDir(nextDir);
          setPage(1);
        }}
        page={page}
        pageSize={pageSize}
        defaultPageSize={10}
        totalItems={effectiveTotalItems}
        onPageChange={setPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setPage(1);
        }}
        onRowClick={(inv) => onSelectInvoice(inv.id)}
        getRowAriaLabel={(inv) => `Open invoice ${inv.invoiceNumber}`}
        getRowClassName={(inv) =>
          isActionableForRole(inv, activeRole) ? 'bg-amber-50/20' : 'bg-white'
        }
        emptyIcon={<FileText className="h-5 w-5" />}
        emptyTitle="No matching invoices found"
        emptySubtitle={
          isActionTab
            ? `No invoices currently awaiting ${formatRoleLabel(activeRole)} action.`
            : 'Adjust search or filters, or switch status tabs to inspect other workflow stages.'
        }
      />

      {/* Payment Batches History */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <button
          type="button"
          onClick={() => setBatchesOpen((o) => !o)}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-slate-500" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              ERP Payment Batches ({batches.length})
            </span>
          </div>
          {batchesOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {batchesOpen && (
          <div className="border-t border-slate-200 p-4">
            <DataTable<PaymentBatch>
              storageKey="batches-table"
              data={batches}
              columns={batchColumns}
              getRowId={(b) => b.id}
              defaultPageSize={5}
              defaultSortBy="createdAt"
              defaultSortDir="desc"
              searchPlaceholder="Search batch # or exporter…"
              searchAccessor={(b) => `${b.batchNumber} ${b.exportedBy}`}
              emptyIcon={<FileSpreadsheet className="h-5 w-5" />}
              emptyTitle="No payment batches exported yet"
              emptySubtitle="Approve an invoice and click Export CSV Batch to generate an ERP payout file."
            />
          </div>
        )}
      </section>
    </div>
  );
}
