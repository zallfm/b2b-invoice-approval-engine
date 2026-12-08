import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Ban, Building2, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import {
  ApiError,
  AuthSession,
  Vendor,
  VendorStatus,
  createVendor,
  fetchVendors,
  formatDateTime,
  updateVendor,
} from '../api';
import { DataTable, DataTableColumn, DataTableFilter } from './DataTable';

interface VendorsViewProps {
  session: AuthSession;
  refreshTick?: number;
  onNotify: (tone: 'emerald' | 'amber', message: string) => void;
  openCreateTrigger?: number;
}

export function VendorsView({
  session,
  refreshTick = 0,
  onNotify,
  openCreateTrigger,
}: VendorsViewProps) {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('');
  const [termsFilter, setTermsFilter] = useState('');

  // Create form state
  const [vendorCode, setVendorCode] = useState('');
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [paymentTermsDays, setPaymentTermsDays] = useState(30);
  const [bankAccountLast4, setBankAccountLast4] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canManageVendors =
    session.user.role === 'TENANT_ADMIN' ||
    session.user.role === 'FINANCE_L1' ||
    session.user.role === 'FINANCE_L2' ||
    session.user.role === 'CFO';

  const loadVendors = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchVendors(session);
      setVendors(list);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load vendors');
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    loadVendors();
  }, [loadVendors, refreshTick]);

  useEffect(() => {
    if (openCreateTrigger && openCreateTrigger > 0 && canManageVendors) {
      setFormError(null);
      setShowCreate(true);
    }
  }, [openCreateTrigger, canManageVendors]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await createVendor(session, {
        vendorCode: vendorCode.trim().toUpperCase(),
        name: name.trim(),
        taxId: taxId.trim(),
        paymentTermsDays: Number(paymentTermsDays) || 30,
        bankAccountLast4: bankAccountLast4.trim(),
      });
      setShowCreate(false);
      setVendorCode('');
      setName('');
      setTaxId('');
      setPaymentTermsDays(30);
      setBankAccountLast4('');
      onNotify('emerald', `Vendor ${created.name} (${created.vendorCode}) added.`);
      await loadVendors();
    } catch (err) {
      setFormError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to create vendor'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (vendor: Vendor) => {
    const nextStatus: VendorStatus = vendor.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE';
    setBusyId(vendor.id);
    setError(null);
    try {
      await updateVendor(session, vendor.id, { status: nextStatus });
      onNotify(
        nextStatus === 'BLOCKED' ? 'amber' : 'emerald',
        `${vendor.name} marked ${nextStatus}.`
      );
      await loadVendors();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update vendor status'
      );
    } finally {
      setBusyId(null);
    }
  };

  const filteredVendors = useMemo(() => {
    return vendors.filter((v) => {
      if (statusFilter && v.status !== statusFilter) return false;
      if (termsFilter === 'LE_30' && v.paymentTermsDays > 30) return false;
      if (termsFilter === 'GT_30' && v.paymentTermsDays <= 30) return false;
      return true;
    });
  }, [vendors, statusFilter, termsFilter]);

  const filters: DataTableFilter[] = [
    {
      id: 'vendor-status',
      label: 'Filter by vendor status',
      value: statusFilter,
      onChange: setStatusFilter,
      options: [
        { label: 'All Statuses', value: '' },
        { label: 'ACTIVE', value: 'ACTIVE' },
        { label: 'BLOCKED', value: 'BLOCKED' },
      ],
    },
    {
      id: 'vendor-terms',
      label: 'Filter by payment terms',
      value: termsFilter,
      onChange: setTermsFilter,
      options: [
        { label: 'All Terms', value: '' },
        { label: 'Net ≤ 30d', value: 'LE_30' },
        { label: 'Net > 30d', value: 'GT_30' },
      ],
    },
  ];

  const columns: DataTableColumn<Vendor>[] = [
    {
      id: 'vendorCode',
      header: 'Code',
      sortAccessor: (v) => v.vendorCode,
      render: (v) => (
        <span className="whitespace-nowrap font-mono font-semibold text-slate-900">
          {v.vendorCode}
        </span>
      ),
    },
    {
      id: 'name',
      header: 'Vendor Name',
      sortAccessor: (v) => v.name,
      render: (v) => <span className="font-medium text-slate-900">{v.name}</span>,
    },
    {
      id: 'taxId',
      header: 'Tax ID',
      render: (v) => (
        <span className="whitespace-nowrap font-mono text-slate-600">{v.taxId}</span>
      ),
    },
    {
      id: 'paymentTermsDays',
      header: 'Terms',
      align: 'right',
      sortAccessor: (v) => v.paymentTermsDays,
      render: (v) => (
        <span className="font-mono tabular-nums text-slate-700">Net {v.paymentTermsDays}</span>
      ),
    },
    {
      id: 'bankAccountLast4',
      header: 'Bank Last 4',
      render: (v) => <span className="font-mono text-slate-600">•••• {v.bankAccountLast4}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      sortAccessor: (v) => v.status,
      render: (v) =>
        v.status === 'ACTIVE' ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
            <CheckCircle2 className="h-3 w-3" />
            ACTIVE
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-800">
            <Ban className="h-3 w-3" />
            BLOCKED
          </span>
        ),
    },
    {
      id: 'updatedAt',
      header: 'Updated',
      sortAccessor: (v) => v.updatedAt,
      render: (v) => (
        <span className="font-mono text-[11px] text-slate-500">{formatDateTime(v.updatedAt)}</span>
      ),
    },
    ...(canManageVendors
      ? [
          {
            id: 'control',
            header: 'Control',
            align: 'right' as const,
            render: (v: Vendor) => (
              <button
                type="button"
                disabled={busyId === v.id}
                onClick={() => handleToggleStatus(v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                  v.status === 'ACTIVE'
                    ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                {v.status === 'ACTIVE' ? (
                  <>
                    <Ban className="h-3 w-3" />
                    Block
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3 w-3" />
                    Activate
                  </>
                )}
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Approved Vendor Master</h2>
        <p className="text-xs text-slate-500">
          Blocked vendors cannot be used on new Purchase Orders or Invoices.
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

      <DataTable<Vendor>
        storageKey="vendors-table"
        data={filteredVendors}
        columns={columns}
        getRowId={(v) => v.id}
        loading={loading}
        defaultPageSize={10}
        defaultSortBy="vendorCode"
        defaultSortDir="asc"
        searchPlaceholder="Search vendor code, name, or tax ID…"
        searchAccessor={(v) => `${v.vendorCode} ${v.name} ${v.taxId}`}
        filters={filters}
        onResetFilters={() => {
          setStatusFilter('');
          setTermsFilter('');
        }}
        emptyIcon={<Building2 className="h-5 w-5" />}
        emptyTitle="No matching vendors"
        emptySubtitle="Adjust filters or add a vendor to begin issuing purchase orders."
      />

      {/* Add Vendor Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-vendor-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setShowCreate(false);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 id="add-vendor-title" className="text-base font-semibold text-slate-900">
                Add Approved Vendor
              </h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4 px-6 py-5">
              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Vendor Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="VND-ACME-10"
                    value={vendorCode}
                    onChange={(e) => setVendorCode(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm uppercase focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Tax ID
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="US-94-1234567"
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                  Legal Vendor Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Acme Precision Alloys LLC"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Payment Terms (Days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    required
                    value={paymentTermsDays}
                    onChange={(e) => setPaymentTermsDays(parseInt(e.target.value || '30', 10))}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
                    Bank Account Last 4
                  </label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    maxLength={4}
                    pattern="\d{4}"
                    placeholder="4821"
                    value={bankAccountLast4}
                    onChange={(e) => setBankAccountLast4(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? 'Saving…' : 'Save Vendor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
