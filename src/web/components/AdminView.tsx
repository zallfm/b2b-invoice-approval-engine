import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Layers,
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Webhook,
} from 'lucide-react';
import {
  ALL_WEBHOOK_EVENTS,
  ApiError,
  AuthSession,
  ROLES,
  Role,
  Tenant,
  TenantPolicy,
  UserRecord,
  WebhookConfig,
  WebhookDelivery,
  createUser,
  createWebhook,
  deleteWebhook,
  fetchPolicy,
  fetchUsers,
  fetchWebhookDeliveries,
  fetchWebhooks,
  formatCents,
  formatDateTime,
  formatRoleLabel,
  updatePolicy,
  updateUser,
} from '../api';
import { DataTable, DataTableColumn, DataTableFilter } from './DataTable';

export type AdminSection = 'policies' | 'members' | 'webhooks' | 'workspaces';

interface AdminViewProps {
  section: AdminSection;
  session: AuthSession;
  tenants: Tenant[];
  activeTenantId: string;
  refreshTick?: number;
  onPolicyUpdated: (policy: TenantPolicy) => void;
  onSwitchTenant: (tenantId: string) => void;
  onOpenCreateWorkspace: () => void;
  onNotify: (tone: 'emerald' | 'amber', message: string) => void;
}

export function AdminView({
  section,
  session,
  tenants,
  activeTenantId,
  refreshTick = 0,
  onPolicyUpdated,
  onSwitchTenant,
  onNotify,
}: AdminViewProps) {
  const [policyForm, setPolicyForm] = useState({
    priceToleranceBps: 200,
    qtyToleranceBps: 0,
    amountToleranceCents: 5000,
    l1MaxCents: 500000,
    l2MaxCents: 2500000,
  });
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookConfig[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);

  // Member filters
  const [memberRoleFilter, setMemberRoleFilter] = useState('');
  const [memberStatusFilter, setMemberStatusFilter] = useState('');

  // Webhook delivery filters
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('');
  const [deliveryEventFilter, setDeliveryEventFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Invite member collapsible state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<Role>('SUBMITTER');
  const [newUserPassword, setNewUserPassword] = useState('DemoPass123!');
  const [creatingUser, setCreatingUser] = useState(false);

  // Register webhook collapsible state
  const [webhookFormOpen, setWebhookFormOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('whsec_local_demo_secret_1234');
  const [webhookEvents, setWebhookEvents] = useState<string[]>([
    'INVOICE_APPROVED',
    'INVOICE_EXPORTED',
    'INVOICE_PAID',
  ]);
  const [creatingWebhook, setCreatingWebhook] = useState(false);

  const isAdmin = session.user.role === 'TENANT_ADMIN';
  const canEditPolicy = session.user.role === 'CFO' || session.user.role === 'TENANT_ADMIN';
  const canViewGovernance = canEditPolicy;

  const loadSectionData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'policies') {
        const pol = await fetchPolicy(session);
        setPolicyForm({
          priceToleranceBps: pol.priceToleranceBps,
          qtyToleranceBps: pol.qtyToleranceBps,
          amountToleranceCents: pol.amountToleranceCents,
          l1MaxCents: pol.l1MaxCents,
          l2MaxCents: pol.l2MaxCents,
        });
      } else if (section === 'members' && canViewGovernance) {
        const uList = await fetchUsers(session);
        setUsers(uList);
      } else if (section === 'webhooks' && canViewGovernance) {
        const [wList, dList] = await Promise.all([
          fetchWebhooks(session),
          fetchWebhookDeliveries(session),
        ]);
        setWebhooks(wList);
        setDeliveries(dList);
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load settings'
      );
    } finally {
      setLoading(false);
    }
  }, [section, session, canViewGovernance]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData, refreshTick]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError(null);
    try {
      const updated = await updatePolicy(session, policyForm);
      onPolicyUpdated(updated);
      onNotify('emerald', 'Approval policies & tolerances updated.');
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update policy'
      );
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    setError(null);
    try {
      const created = await createUser(session, {
        email: newUserEmail.trim(),
        name: newUserName.trim(),
        role: newUserRole,
        password: newUserPassword,
      });
      setNewUserEmail('');
      setNewUserName('');
      setInviteOpen(false);
      onNotify('emerald', `Invited ${created.email} as ${formatRoleLabel(created.role)}.`);
      await loadSectionData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to invite member'
      );
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleUserActive = async (user: UserRecord) => {
    setError(null);
    try {
      await updateUser(session, user.id, { isActive: !user.isActive });
      onNotify(
        user.isActive ? 'amber' : 'emerald',
        `${user.email} ${user.isActive ? 'deactivated' : 'reactivated'}.`
      );
      await loadSectionData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update member'
      );
    }
  };

  const handleChangeUserRole = async (user: UserRecord, nextRole: Role) => {
    setError(null);
    try {
      await updateUser(session, user.id, { role: nextRole });
      onNotify('emerald', `${user.email} role changed to ${formatRoleLabel(nextRole)}.`);
      await loadSectionData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update member role'
      );
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (webhookEvents.length === 0) {
      setError('Select at least one webhook event.');
      return;
    }
    setCreatingWebhook(true);
    setError(null);
    try {
      await createWebhook(session, {
        url: webhookUrl.trim(),
        secret: webhookSecret.trim(),
        events: webhookEvents,
      });
      setWebhookUrl('');
      setWebhookFormOpen(false);
      onNotify('emerald', 'Outbound webhook endpoint registered.');
      await loadSectionData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to register webhook'
      );
    } finally {
      setCreatingWebhook(false);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setError(null);
    try {
      await deleteWebhook(session, id);
      onNotify('amber', 'Webhook endpoint removed.');
      await loadSectionData();
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to delete webhook'
      );
    }
  };

  // Derived filtered slices & column definitions
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (memberRoleFilter && u.role !== memberRoleFilter) return false;
      if (memberStatusFilter === 'ACTIVE' && !u.isActive) return false;
      if (memberStatusFilter === 'DISABLED' && u.isActive) return false;
      return true;
    });
  }, [users, memberRoleFilter, memberStatusFilter]);

  const memberFilters: DataTableFilter[] = [
    {
      id: 'member-role',
      label: 'Filter by member role',
      value: memberRoleFilter,
      onChange: setMemberRoleFilter,
      options: [
        { label: 'All Roles', value: '' },
        ...ROLES.map((r) => ({ label: r.label, value: r.id })),
      ],
    },
    {
      id: 'member-status',
      label: 'Filter by member status',
      value: memberStatusFilter,
      onChange: setMemberStatusFilter,
      options: [
        { label: 'All Statuses', value: '' },
        { label: 'ACTIVE', value: 'ACTIVE' },
        { label: 'DISABLED', value: 'DISABLED' },
      ],
    },
  ];

  const memberColumns: DataTableColumn<UserRecord>[] = [
    {
      id: 'name',
      header: 'Member & Email',
      sortAccessor: (u) => u.name,
      render: (u) => {
        const isSelf = u.id === session.user.sub || u.email === session.user.email;
        return (
          <div>
            <div className="flex items-center gap-2 font-medium text-slate-900">
              <span>{u.name}</span>
              {isSelf && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                  You
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] text-slate-500">{u.email}</div>
          </div>
        );
      },
    },
    {
      id: 'role',
      header: 'Role',
      sortAccessor: (u) => u.role,
      render: (u) => {
        const isSelf = u.id === session.user.sub || u.email === session.user.email;
        return isAdmin ? (
          <select
            aria-label={`Role for ${u.email}`}
            disabled={isSelf}
            value={u.role}
            onChange={(e) => handleChangeUserRole(u, e.target.value as Role)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs disabled:bg-slate-50"
          >
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="font-medium text-slate-700">{formatRoleLabel(u.role)}</span>
        );
      },
    },
    {
      id: 'isActive',
      header: 'Status',
      sortAccessor: (u) => (u.isActive ? 1 : 0),
      render: (u) => (
        <span
          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
            u.isActive
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {u.isActive ? 'ACTIVE' : 'DISABLED'}
        </span>
      ),
    },
    {
      id: 'createdAt',
      header: 'Joined',
      sortAccessor: (u) => u.createdAt,
      render: (u) => (
        <span className="font-mono text-[11px] text-slate-500">{formatDateTime(u.createdAt)}</span>
      ),
    },
    {
      id: 'access',
      header: 'Access',
      align: 'right',
      render: (u) => {
        const isSelf = u.id === session.user.sub || u.email === session.user.email;
        return isAdmin ? (
          <button
            type="button"
            disabled={isSelf}
            onClick={() => handleToggleUserActive(u)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {u.isActive ? 'Deactivate' : 'Reactivate'}
          </button>
        ) : (
          <span className="text-[11px] text-slate-400">Admin only</span>
        );
      },
    },
  ];

  const webhookColumns: DataTableColumn<WebhookConfig>[] = [
    {
      id: 'url',
      header: 'Endpoint URL',
      sortAccessor: (w) => w.url,
      render: (w) => (
        <span className="font-mono font-semibold text-slate-900">{w.url}</span>
      ),
    },
    {
      id: 'events',
      header: 'Subscribed Events',
      render: (w) => (
        <div className="flex flex-wrap gap-1">
          {w.events.map((ev) => (
            <span
              key={ev}
              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
            >
              {ev}
            </span>
          ))}
        </div>
      ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortAccessor: (w) => w.createdAt,
      render: (w) => (
        <span className="font-mono text-[11px] text-slate-500">{formatDateTime(w.createdAt)}</span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      render: (w) => (
        <button
          type="button"
          onClick={() => handleDeleteWebhook(w.id)}
          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
        >
          <Trash2 className="h-3 w-3" />
          Delete
        </button>
      ),
    },
  ];

  const filteredDeliveries = useMemo(() => {
    return deliveries.filter((d) => {
      if (deliveryStatusFilter && d.status !== deliveryStatusFilter) return false;
      if (deliveryEventFilter && d.eventType !== deliveryEventFilter) return false;
      return true;
    });
  }, [deliveries, deliveryStatusFilter, deliveryEventFilter]);

  const deliveryFilters: DataTableFilter[] = [
    {
      id: 'delivery-status',
      label: 'Filter by delivery status',
      value: deliveryStatusFilter,
      onChange: setDeliveryStatusFilter,
      options: [
        { label: 'All Statuses', value: '' },
        { label: 'DELIVERED', value: 'DELIVERED' },
        { label: 'FAILED', value: 'FAILED' },
      ],
    },
    {
      id: 'delivery-event',
      label: 'Filter by event type',
      value: deliveryEventFilter,
      onChange: setDeliveryEventFilter,
      options: [
        { label: 'All Events', value: '' },
        ...ALL_WEBHOOK_EVENTS.map((ev) => ({ label: ev, value: ev })),
      ],
    },
  ];

  const deliveryColumns: DataTableColumn<WebhookDelivery>[] = [
    {
      id: 'attemptedAt',
      header: 'Timestamp',
      sortAccessor: (d) => d.attemptedAt,
      render: (d) => (
        <span className="font-mono text-[11px] text-slate-500">
          {formatDateTime(d.attemptedAt)}
        </span>
      ),
    },
    {
      id: 'eventType',
      header: 'Event',
      sortAccessor: (d) => d.eventType,
      render: (d) => <span className="font-mono font-medium text-slate-900">{d.eventType}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      sortAccessor: (d) => d.status,
      render: (d) => (
        <span
          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
            d.status === 'DELIVERED'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {d.status}
        </span>
      ),
    },
    {
      id: 'responseStatus',
      header: 'HTTP',
      align: 'right',
      sortAccessor: (d) => d.responseStatus ?? -1,
      render: (d) => (
        <span className="font-mono text-[11px] text-slate-700">{d.responseStatus ?? '—'}</span>
      ),
    },
    {
      id: 'errorMessage',
      header: 'Details',
      render: (d) => (
        <span className="font-mono text-[11px] text-slate-500">
          {d.errorMessage || 'Delivered'}
        </span>
      ),
    },
  ];

  if (section === 'policies') {
    return (
      <div className="space-y-5">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {/* Live 3-Tier Approval Routing Preview */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Live 3-Tier Approval Routing Preview
              </h2>
              <p className="text-xs text-slate-500">
                Updates dynamically from your L1 and L2 thresholds below.
              </p>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] text-slate-600">
              Integer Cents
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Tier 1 · Standard
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                &lt; {formatCents(policyForm.l1MaxCents)}
              </div>
              <div className="mt-2 inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                Finance L1
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Tier 2 · Mid-Market
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                {formatCents(policyForm.l1MaxCents)} – {formatCents(policyForm.l2MaxCents)}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[11px] font-semibold">
                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
                  Finance L1
                </span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
                  Finance L2
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Tier 3 · Executive
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                &gt; {formatCents(policyForm.l2MaxCents)}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[11px] font-semibold">
                <span className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800">
                  L1
                </span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
                <span className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800">
                  L2
                </span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
                <span className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800">
                  CFO
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Policy Form */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          {!canEditPolicy && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <Lock className="h-4 w-4 shrink-0 text-slate-400" />
              <span>
                Read-only view for <strong>{formatRoleLabel(session.user.role)}</strong>. Switch to{' '}
                <strong>CFO</strong> or <strong>Tenant Admin</strong> to update tolerances or
                thresholds.
              </span>
            </div>
          )}

          {loading ? (
            <div className="h-40 animate-pulse rounded-lg bg-slate-100" />
          ) : (
            <form onSubmit={handleSavePolicy} className="space-y-5">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    3-Way Match Tolerances
                  </h3>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="policy-price-bps"
                        className="text-xs font-medium text-slate-700"
                      >
                        Unit Price Tolerance (bps)
                      </label>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        ±{(policyForm.priceToleranceBps / 100).toFixed(2)}%
                      </span>
                    </div>
                    <input
                      id="policy-price-bps"
                      type="number"
                      min={0}
                      max={5000}
                      disabled={!canEditPolicy}
                      value={policyForm.priceToleranceBps}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          priceToleranceBps: Number(e.target.value) || 0,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="policy-qty-bps"
                        className="text-xs font-medium text-slate-700"
                      >
                        Quantity Tolerance (bps)
                      </label>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        ±{(policyForm.qtyToleranceBps / 100).toFixed(2)}%
                      </span>
                    </div>
                    <input
                      id="policy-qty-bps"
                      type="number"
                      min={0}
                      max={5000}
                      disabled={!canEditPolicy}
                      value={policyForm.qtyToleranceBps}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          qtyToleranceBps: Number(e.target.value) || 0,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="policy-amount-cents"
                        className="text-xs font-medium text-slate-700"
                      >
                        Total Amount Tolerance (cents)
                      </label>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {formatCents(policyForm.amountToleranceCents)}
                      </span>
                    </div>
                    <input
                      id="policy-amount-cents"
                      type="number"
                      min={0}
                      disabled={!canEditPolicy}
                      value={policyForm.amountToleranceCents}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          amountToleranceCents: Number(e.target.value) || 0,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Approval Thresholds
                  </h3>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="policy-l1-cents"
                        className="text-xs font-medium text-slate-700"
                      >
                        Finance L1 Exclusive Ceiling (cents)
                      </label>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        &lt; {formatCents(policyForm.l1MaxCents)}
                      </span>
                    </div>
                    <input
                      id="policy-l1-cents"
                      type="number"
                      min={1}
                      disabled={!canEditPolicy}
                      value={policyForm.l1MaxCents}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          l1MaxCents: Number(e.target.value) || 1,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="policy-l2-cents"
                        className="text-xs font-medium text-slate-700"
                      >
                        Finance L2 Inclusive Ceiling (cents)
                      </label>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        ≤ {formatCents(policyForm.l2MaxCents)}
                      </span>
                    </div>
                    <input
                      id="policy-l2-cents"
                      type="number"
                      min={2}
                      disabled={!canEditPolicy}
                      value={policyForm.l2MaxCents}
                      onChange={(e) =>
                        setPolicyForm((p) => ({
                          ...p,
                          l2MaxCents: Number(e.target.value) || 2,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>

              {canEditPolicy && (
                <div className="flex justify-end border-t border-slate-100 pt-4">
                  <button
                    type="submit"
                    disabled={savingPolicy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingPolicy ? 'Saving…' : 'Save Approval Policy'}
                  </button>
                </div>
              )}
            </form>
          )}
        </section>
      </div>
    );
  }

  if (section === 'members') {
    const activeCount = users.filter((u) => u.isActive).length;
    return (
      <div className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Workspace Members ({activeCount} active / {users.length} total)
          </h2>
          <p className="text-xs text-slate-500">
            Segregation of Duties enforces distinct Submitters, Warehouse receivers, and Finance
            approvers; admins cannot self-deactivate or self-demote.
          </p>
        </div>

        {!canViewGovernance ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <span>
              Member directory and RBAC management require <strong>Tenant Admin</strong> or{' '}
              <strong>CFO</strong>. Switch roles in the sidebar footer to inspect or manage members.
            </span>
          </div>
        ) : (
          <DataTable<UserRecord>
            storageKey="members-table"
            data={filteredUsers}
            columns={memberColumns}
            getRowId={(u) => u.id}
            loading={loading}
            defaultPageSize={10}
            defaultSortBy="name"
            defaultSortDir="asc"
            searchPlaceholder="Search member name or email…"
            searchAccessor={(u) => `${u.name} ${u.email} ${u.role}`}
            filters={memberFilters}
            onResetFilters={() => {
              setMemberRoleFilter('');
              setMemberStatusFilter('');
            }}
            toolbarActions={
              isAdmin ? (
                <button
                  type="button"
                  onClick={() => setInviteOpen((o) => !o)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {inviteOpen ? 'Close Invite' : 'Invite Member'}
                </button>
              ) : undefined
            }
            headerSlot={
              inviteOpen && isAdmin ? (
                <form
                  onSubmit={handleCreateUser}
                  className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4 sm:grid-cols-5"
                >
                  <input
                    type="email"
                    required
                    placeholder="Email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Full Name"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  />
                  <select
                    aria-label="New member role"
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as Role)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                  >
                    {ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="password"
                    required
                    minLength={8}
                    placeholder="Password (min 8 chars)"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creatingUser ? 'Inviting…' : 'Send Invite'}
                  </button>
                </form>
              ) : undefined
            }
            emptyIcon={<Users className="h-5 w-5" />}
            emptyTitle="No matching members"
            emptySubtitle="Adjust filters or invite a new member to this workspace."
          />
        )}
      </div>
    );
  }

  if (section === 'webhooks') {
    return (
      <div className="space-y-6">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {!canViewGovernance ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <span>
              Outbound HMAC webhooks and delivery logs require <strong>Tenant Admin</strong> or{' '}
              <strong>CFO</strong>.
            </span>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Active Webhook Endpoints ({webhooks.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Signed with <code className="font-mono">X-Webhook-Signature</code> HMAC-SHA256.
                </p>
              </div>

              <DataTable<WebhookConfig>
                storageKey="webhooks-table"
                data={webhooks}
                columns={webhookColumns}
                getRowId={(w) => w.id}
                loading={loading}
                defaultPageSize={5}
                defaultSortBy="createdAt"
                defaultSortDir="desc"
                searchPlaceholder="Search webhook URL or event…"
                searchAccessor={(w) => `${w.url} ${w.events.join(' ')}`}
                toolbarActions={
                  <button
                    type="button"
                    onClick={() => setWebhookFormOpen((o) => !o)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {webhookFormOpen ? 'Cancel' : 'Register Webhook'}
                  </button>
                }
                headerSlot={
                  webhookFormOpen ? (
                    <form
                      onSubmit={handleCreateWebhook}
                      className="space-y-3 border-b border-slate-200 bg-slate-50 px-5 py-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input
                          type="url"
                          required
                          placeholder="https://erp.example.com/webhooks/invoice-recon"
                          value={webhookUrl}
                          onChange={(e) => setWebhookUrl(e.target.value)}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs"
                        />
                        <input
                          type="text"
                          required
                          minLength={8}
                          placeholder="HMAC Signing Secret"
                          value={webhookSecret}
                          onChange={(e) => setWebhookSecret(e.target.value)}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {ALL_WEBHOOK_EVENTS.map((ev) => {
                          const checked = webhookEvents.includes(ev);
                          return (
                            <label
                              key={ev}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-700"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setWebhookEvents((prev) =>
                                    checked ? prev.filter((item) => item !== ev) : [...prev, ev]
                                  )
                                }
                              />
                              {ev}
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={creatingWebhook}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {creatingWebhook ? 'Saving…' : 'Save Endpoint'}
                        </button>
                      </div>
                    </form>
                  ) : undefined
                }
                emptyIcon={<Webhook className="h-5 w-5" />}
                emptyTitle="No webhook endpoints registered"
                emptySubtitle="Click Register Webhook to stream invoice and payout events to your ERP."
              />
            </div>

            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Recent Delivery Logs ({deliveries.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Non-blocking delivery telemetry for registered webhook endpoints.
                </p>
              </div>

              <DataTable<WebhookDelivery>
                storageKey="deliveries-table"
                data={filteredDeliveries}
                columns={deliveryColumns}
                getRowId={(d) => String(d.id)}
                loading={loading}
                defaultPageSize={10}
                defaultSortBy="attemptedAt"
                defaultSortDir="desc"
                searchPlaceholder="Search event, status, or error…"
                searchAccessor={(d) =>
                  `${d.eventType} ${d.status} ${d.responseStatus ?? ''} ${d.errorMessage ?? ''}`
                }
                filters={deliveryFilters}
                onResetFilters={() => {
                  setDeliveryStatusFilter('');
                  setDeliveryEventFilter('');
                }}
                emptyIcon={<Webhook className="h-5 w-5" />}
                emptyTitle="No delivery logs yet"
                emptySubtitle="Webhook delivery attempts will appear here once events fire."
              />
            </div>
          </>
        )}
      </div>
    );
  }

  // section === 'workspaces'
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">
          Multi-Tenant Workspaces ({tenants.length})
        </h2>
        <p className="text-xs text-slate-500">
          Every workspace is isolated with PostgreSQL Row-Level Security (
          <code className="font-mono">FORCE ROW LEVEL SECURITY</code>).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {tenants.map((tenant) => {
          const isCurrent = tenant.id === activeTenantId;
          return (
            <div
              key={tenant.id}
              className={`flex flex-col justify-between rounded-xl border bg-white p-5 shadow-2xs ${
                isCurrent ? 'border-slate-900 ring-1 ring-slate-900/10' : 'border-slate-200'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
                      <Layers className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{tenant.name}</h3>
                      <div className="font-mono text-xs text-slate-500">{tenant.slug}</div>
                    </div>
                  </div>
                  {isCurrent && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                      <ShieldCheck className="h-3 w-3" />
                      Active
                    </span>
                  )}
                </div>

                <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-500">
                  Tenant UUID: {tenant.id}
                </div>
              </div>

              <div className="mt-4 flex justify-end">
                {isCurrent ? (
                  <span className="text-xs font-medium text-slate-400">Currently selected</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSwitchTenant(tenant.id)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Switch Workspace
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
