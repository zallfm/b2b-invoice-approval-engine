import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Menu, Plus, RefreshCw } from 'lucide-react';
import {
  ApiError,
  AuthSession,
  InvoiceDetailData,
  PurchaseOrder,
  Role,
  Tenant,
  TenantPolicy,
  fetchInvoiceDetail,
  fetchMockToken,
  fetchPolicy,
  fetchPurchaseOrders,
  fetchTenants,
  formatCents,
  formatRoleLabel,
} from './api';
import { AdminSection, AdminView } from './components/AdminView';
import { AuditExplorerView } from './components/AuditExplorerView';
import { CreateWorkspaceModal } from './components/CreateWorkspaceModal';
import { InvoiceDetail } from './components/InvoiceDetail';
import { InvoiceModal, LastSubmissionRecord } from './components/InvoiceModal';
import { InvoicesView } from './components/InvoicesView';
import { LoginModal } from './components/LoginModal';
import { ProcurementView } from './components/ProcurementView';
import { NavSection, Sidebar } from './components/Sidebar';
import { VendorsView } from './components/VendorsView';

const PAGE_META: Record<NavSection, { group: string; title: string }> = {
  invoices: { group: 'Operations', title: 'Invoices' },
  procurement: { group: 'Operations', title: 'POs & Receiving' },
  vendors: { group: 'Operations', title: 'Vendors' },
  audit: { group: 'Governance', title: 'Audit Trail' },
  policies: { group: 'Workspace Settings', title: 'Approval Policies' },
  members: { group: 'Workspace Settings', title: 'Members & Roles' },
  webhooks: { group: 'Workspace Settings', title: 'Webhooks & ERP' },
  workspaces: { group: 'Workspace Settings', title: 'Workspaces' },
};

function isAdminSection(nav: NavSection): nav is AdminSection {
  return (
    nav === 'policies' ||
    nav === 'members' ||
    nav === 'webhooks' ||
    nav === 'workspaces'
  );
}

export default function App() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [activeNav, setActiveNav] = useState<NavSection>('invoices');
  const [activeRole, setActiveRole] = useState<Role>('FINANCE_L1');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authMode, setAuthMode] = useState<'demo' | 'password'>('demo');
  const [policy, setPolicy] = useState<TenantPolicy | null>(null);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);

  const [bootstrapping, setBootstrapping] = useState<boolean>(true);
  const [loadingContext, setLoadingContext] = useState<boolean>(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState<boolean>(false);
  const [submitModalOpen, setSubmitModalOpen] = useState<boolean>(false);
  const [pendingOpenModalAfterSwitch, setPendingOpenModalAfterSwitch] = useState<boolean>(false);
  const [lastSubmission, setLastSubmission] = useState<LastSubmissionRecord | null>(null);

  const [createPoTrigger, setCreatePoTrigger] = useState<number>(0);
  const [createVendorTrigger, setCreateVendorTrigger] = useState<number>(0);

  const [detailInvoice, setDetailInvoice] = useState<InvoiceDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [bannerNotice, setBannerNotice] = useState<{
    tone: 'emerald' | 'amber';
    message: string;
  } | null>(null);

  const loadSeqRef = useRef<number>(0);

  const notify = useCallback((tone: 'emerald' | 'amber', message: string) => {
    setBannerNotice({ tone, message });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchTenants();
        if (cancelled) return;
        setTenants(list);
        if (list.length > 0) {
          setSelectedTenantId(list[0].id);
        } else {
          setBootstrapping(false);
          setGlobalError('No tenants found in database.');
        }
      } catch (err) {
        if (cancelled) return;
        setBootstrapping(false);
        setGlobalError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : 'Unable to connect to the Invoice Recon API.'
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hydrateSessionContext = useCallback(async (nextSession: AuthSession) => {
    const reqId = ++loadSeqRef.current;
    setLoadingContext(true);
    setGlobalError(null);
    setSession(nextSession);
    try {
      const [nextPolicy, nextPos] = await Promise.all([
        fetchPolicy(nextSession),
        fetchPurchaseOrders(nextSession),
      ]);
      if (reqId !== loadSeqRef.current) return;
      setPolicy(nextPolicy);
      setPurchaseOrders(nextPos);
    } catch (err) {
      if (reqId !== loadSeqRef.current) return;
      setGlobalError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load tenant context.'
      );
    } finally {
      if (reqId === loadSeqRef.current) {
        setBootstrapping(false);
        setLoadingContext(false);
      }
    }
  }, []);

  const switchViaDemoRole = useCallback(
    async (tenantId: string, role: Role) => {
      if (!tenantId) return;
      const reqId = ++loadSeqRef.current;
      setLoadingContext(true);
      setGlobalError(null);
      try {
        const nextSession = await fetchMockToken(tenantId, role);
        if (reqId !== loadSeqRef.current) return;
        setAuthMode('demo');
        await hydrateSessionContext(nextSession);
      } catch (err) {
        if (reqId !== loadSeqRef.current) return;
        setBootstrapping(false);
        setLoadingContext(false);
        setGlobalError(
          err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to authenticate.'
        );
      }
    },
    [hydrateSessionContext]
  );

  useEffect(() => {
    if (!selectedTenantId) return;
    setDetailInvoice(null);
    setDetailError(null);
    switchViaDemoRole(selectedTenantId, activeRole);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTenantId]);

  const handleSelectDemoRole = (role: Role) => {
    setActiveRole(role);
    if (selectedTenantId) {
      setDetailInvoice(null);
      setDetailError(null);
      switchViaDemoRole(selectedTenantId, role);
    }
  };

  useEffect(() => {
    if (
      pendingOpenModalAfterSwitch &&
      activeRole === 'SUBMITTER' &&
      session?.user.role === 'SUBMITTER' &&
      !loadingContext
    ) {
      setPendingOpenModalAfterSwitch(false);
      setSubmitModalOpen(true);
    }
  }, [pendingOpenModalAfterSwitch, activeRole, session, loadingContext]);

  const handleOpenDetail = async (invoiceId: string) => {
    if (!session) return;
    setDetailLoading(true);
    setDetailError(null);
    setDetailInvoice(null);
    try {
      const detail = await fetchInvoiceDetail(session, invoiceId);
      setDetailInvoice(detail);
    } catch (err) {
      setDetailError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load invoice details.'
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRefreshDetail = async (invoiceId: string) => {
    if (!session) return;
    const detail = await fetchInvoiceDetail(session, invoiceId);
    setDetailInvoice(detail);
    setRefreshTick((t) => t + 1);
  };

  const selectedTenant = tenants.find((t) => t.id === selectedTenantId) ?? null;
  const pageMeta = PAGE_META[activeNav];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <Sidebar
        tenants={tenants}
        activeTenant={selectedTenant}
        activeNav={activeNav}
        activeRole={activeRole}
        session={session}
        authMode={authMode}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectNav={setActiveNav}
        onSelectTenant={(tenantId) => {
          setBannerNotice(null);
          setSelectedTenantId(tenantId);
        }}
        onSelectDemoRole={handleSelectDemoRole}
        onOpenLogin={() => setLoginModalOpen(true)}
        onOpenCreateWorkspace={() => setCreateWorkspaceOpen(true)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Sticky Page Header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span className="hidden text-slate-400 sm:inline">{pageMeta.group}</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate text-sm font-semibold text-slate-900">{pageMeta.title}</h1>
            </div>

            {activeNav === 'invoices' && policy && (
              <div className="hidden items-center gap-1.5 xl:flex">
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                  Tol ±{(policy.priceToleranceBps / 100).toFixed(2)}%
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                  L1 &lt; {formatCents(policy.l1MaxCents)}
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                  L2 ≤ {formatCents(policy.l2MaxCents)}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (session) hydrateSessionContext(session);
                setRefreshTick((t) => t + 1);
              }}
              disabled={loadingContext || !session}
              aria-label="Refresh workspace data"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingContext ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {/* ONE Contextual Primary CTA */}
            {activeNav === 'invoices' &&
              (activeRole === 'SUBMITTER' ? (
                <button
                  type="button"
                  onClick={() => setSubmitModalOpen(true)}
                  disabled={!session || purchaseOrders.length === 0}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Submit Invoice
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPendingOpenModalAfterSwitch(true);
                    handleSelectDemoRole('SUBMITTER');
                  }}
                  disabled={!session}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5 text-slate-500" />
                  Submit as Submitter
                </button>
              ))}

            {activeNav === 'procurement' && activeRole !== 'SUBMITTER' && (
              <button
                type="button"
                onClick={() => setCreatePoTrigger((c) => c + 1)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                New PO
              </button>
            )}

            {activeNav === 'vendors' &&
              (activeRole === 'TENANT_ADMIN' ||
                activeRole === 'FINANCE_L1' ||
                activeRole === 'FINANCE_L2' ||
                activeRole === 'CFO') && (
                <button
                  type="button"
                  onClick={() => setCreateVendorTrigger((c) => c + 1)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Vendor
                </button>
              )}

            {activeNav === 'workspaces' && (
              <button
                type="button"
                onClick={() => setCreateWorkspaceOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                New Workspace
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-6 sm:px-6 lg:px-8">
          {globalError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{globalError}</span>
              </div>
              <button
                type="button"
                onClick={() => selectedTenantId && switchViaDemoRole(selectedTenantId, activeRole)}
                className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                Retry
              </button>
            </div>
          )}

          {bannerNotice && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
                bannerNotice.tone === 'emerald'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{bannerNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                className="rounded px-2 py-0.5 text-xs opacity-75 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {bootstrapping || !session ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="h-24 animate-pulse rounded-xl bg-white" />
                <div className="h-24 animate-pulse rounded-xl bg-white" />
                <div className="h-24 animate-pulse rounded-xl bg-white" />
                <div className="h-24 animate-pulse rounded-xl bg-white" />
              </div>
              <div className="h-64 animate-pulse rounded-xl bg-white" />
            </div>
          ) : (
            <>
              {activeNav === 'invoices' && (
                <InvoicesView
                  session={session}
                  policy={policy}
                  refreshTick={refreshTick}
                  onSelectInvoice={handleOpenDetail}
                  onNotify={notify}
                />
              )}

              {activeNav === 'procurement' && (
                <ProcurementView
                  session={session}
                  refreshTick={refreshTick}
                  onNotify={(tone, msg) => {
                    notify(tone, msg);
                    hydrateSessionContext(session);
                  }}
                  openCreatePoTrigger={createPoTrigger}
                />
              )}

              {activeNav === 'vendors' && (
                <VendorsView
                  session={session}
                  refreshTick={refreshTick}
                  onNotify={notify}
                  openCreateTrigger={createVendorTrigger}
                />
              )}

              {activeNav === 'audit' && (
                <AuditExplorerView session={session} refreshTick={refreshTick} />
              )}

              {isAdminSection(activeNav) && (
                <AdminView
                  section={activeNav}
                  session={session}
                  tenants={tenants}
                  activeTenantId={selectedTenantId}
                  refreshTick={refreshTick}
                  onPolicyUpdated={(nextPolicy) => setPolicy(nextPolicy)}
                  onSwitchTenant={(tenantId) => {
                    setBannerNotice(null);
                    setSelectedTenantId(tenantId);
                  }}
                  onOpenCreateWorkspace={() => setCreateWorkspaceOpen(true)}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Slide-Over Detail Drawer */}
      {session && (
        <InvoiceDetail
          invoice={detailInvoice}
          loading={detailLoading}
          error={detailError}
          session={session}
          purchaseOrders={purchaseOrders}
          onClose={() => {
            setDetailInvoice(null);
            setDetailError(null);
          }}
          onRefreshRequested={handleRefreshDetail}
          onUpdated={async (updated, actionLabel) => {
            setDetailInvoice(updated);
            notify(
              updated.status === 'REJECTED' ? 'amber' : 'emerald',
              `${actionLabel} — status is now ${updated.status.replace(/_/g, ' ')}.`
            );
            setRefreshTick((t) => t + 1);
            await hydrateSessionContext(session);
          }}
        />
      )}

      {/* Submit Invoice Modal */}
      {session && (
        <InvoiceModal
          open={submitModalOpen}
          session={session}
          purchaseOrders={purchaseOrders}
          lastSubmission={lastSubmission}
          onClose={() => setSubmitModalOpen(false)}
          onCreated={async ({ invoice, idempotentReplayed, idempotencyKey, payload }) => {
            setLastSubmission({
              tenantId: session.user.tenantId,
              idempotencyKey,
              payload,
            });
            setSubmitModalOpen(false);
            setDetailInvoice(invoice);
            notify(
              idempotentReplayed || invoice.status === 'DISCREPANCY_HOLD' ? 'amber' : 'emerald',
              idempotentReplayed
                ? `Idempotent replay detected (Idempotent-Replayed: true) — returned existing ${invoice.invoiceNumber}.`
                : `Submitted ${invoice.invoiceNumber} — 3-way match status: ${invoice.matchStatus} (${invoice.status.replace(/_/g, ' ')}).`
            );
            setRefreshTick((t) => t + 1);
            await hydrateSessionContext(session);
          }}
        />
      )}

      {/* Real Password Login Modal */}
      <LoginModal
        open={loginModalOpen}
        tenant={selectedTenant}
        onClose={() => setLoginModalOpen(false)}
        onAuthenticated={async (authedSession) => {
          setLoginModalOpen(false);
          setAuthMode('password');
          setActiveRole(authedSession.user.role);
          setDetailInvoice(null);
          setDetailError(null);
          notify(
            'emerald',
            `Signed in as ${authedSession.user.email} (${formatRoleLabel(authedSession.user.role)}).`
          );
          await hydrateSessionContext(authedSession);
          setRefreshTick((t) => t + 1);
        }}
      />

      {/* Create New Workspace Modal */}
      <CreateWorkspaceModal
        open={createWorkspaceOpen}
        onClose={() => setCreateWorkspaceOpen(false)}
        onCreated={(created) => {
          setCreateWorkspaceOpen(false);
          setTenants((prev) => [...prev, created]);
          setSelectedTenantId(created.id);
          notify('emerald', `Provisioned and switched to ${created.name} (${created.slug}).`);
        }}
      />
    </div>
  );
}
