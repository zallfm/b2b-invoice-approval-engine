import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronsUpDown,
  ExternalLink,
  FileText,
  Layers,
  LogIn,
  PackageCheck,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { AuthSession, ROLES, Role, Tenant, formatRoleLabel } from '../api';

export type NavSection =
  | 'invoices'
  | 'procurement'
  | 'vendors'
  | 'audit'
  | 'policies'
  | 'members'
  | 'webhooks'
  | 'workspaces';

interface SidebarProps {
  tenants: Tenant[];
  activeTenant: Tenant | null;
  activeNav: NavSection;
  activeRole: Role;
  session: AuthSession | null;
  authMode: 'demo' | 'password';
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectNav: (nav: NavSection) => void;
  onSelectTenant: (tenantId: string) => void;
  onSelectDemoRole: (role: Role) => void;
  onOpenLogin: () => void;
  onOpenCreateWorkspace: () => void;
}

const NAV_GROUPS: Array<{
  heading: string;
  items: Array<{ id: NavSection; label: string; icon: typeof FileText }>;
}> = [
  {
    heading: 'Operations',
    items: [
      { id: 'invoices', label: 'Invoices', icon: FileText },
      { id: 'procurement', label: 'POs & Receiving', icon: PackageCheck },
      { id: 'vendors', label: 'Vendors', icon: Building2 },
    ],
  },
  {
    heading: 'Governance',
    items: [{ id: 'audit', label: 'Audit Trail', icon: ShieldCheck }],
  },
  {
    heading: 'Workspace Settings',
    items: [
      { id: 'policies', label: 'Approval Policies', icon: SlidersHorizontal },
      { id: 'members', label: 'Members & Roles', icon: Users },
      { id: 'webhooks', label: 'Webhooks & ERP', icon: Webhook },
      { id: 'workspaces', label: 'Workspaces', icon: Layers },
    ],
  },
];

function getInitials(name: string | undefined): string {
  if (!name) return 'IR';
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function Sidebar({
  tenants,
  activeTenant,
  activeNav,
  activeRole,
  session,
  authMode,
  mobileOpen,
  onCloseMobile,
  onSelectNav,
  onSelectTenant,
  onSelectDemoRole,
  onOpenLogin,
  onOpenCreateWorkspace,
}: SidebarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [popoverOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [mobileOpen, onCloseMobile]);

  const sidebarContent = (
    <div className="flex h-full w-[272px] flex-col bg-white">
      {/* Workspace Switcher Header */}
      <div className="relative border-b border-slate-200 p-3" ref={popoverRef}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={popoverOpen}
            aria-label="Switch workspace"
            onClick={() => setPopoverOpen((o) => !o)}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 font-mono text-[11px] font-semibold text-white">
                {getInitials(activeTenant?.name)}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-900">
                  {activeTenant?.name ?? 'Select Workspace'}
                </div>
                <div className="truncate font-mono text-[10px] text-slate-500">
                  {activeTenant?.slug ?? '—'}
                </div>
              </div>
            </div>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>

          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation drawer"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {popoverOpen && (
          <div
            role="listbox"
            aria-label="Workspaces"
            className="absolute left-3 right-3 top-[calc(100%-4px)] z-40 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Workspaces
            </div>
            <div className="max-h-56 overflow-y-auto px-1.5 pb-1.5">
              {tenants.map((tenant) => {
                const isSelected = tenant.id === activeTenant?.id;
                return (
                  <button
                    key={tenant.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setPopoverOpen(false);
                      onSelectTenant(tenant.id);
                      onCloseMobile();
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                      isSelected
                        ? 'bg-slate-100 font-semibold text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-200 font-mono text-[9px] font-semibold text-slate-700">
                        {getInitials(tenant.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate">{tenant.name}</div>
                        <div className="truncate font-mono text-[10px] text-slate-400">
                          {tenant.slug}
                        </div>
                      </div>
                    </div>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-slate-900" />}
                  </button>
                );
              })}
            </div>
            <div className="border-t border-slate-100 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenCreateWorkspace();
                  onCloseMobile();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <Plus className="h-3.5 w-3.5 text-slate-500" />
                Create New Workspace
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Grouped Vertical Navigation */}
      <nav aria-label="Sidebar navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading}>
            <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {group.heading}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectNav(item.id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-white' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Sidebar Footer */}
      <div className="space-y-2.5 border-t border-slate-200 p-3">
        <a
          href="/docs"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
        >
          <span>API Docs (OpenAPI 3.1)</span>
          <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
        </a>

        {/* Account & Demo Role Switcher Card */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-900">
                {formatRoleLabel(session?.user.role ?? activeRole)}
              </div>
              <div className="truncate font-mono text-[10px] text-slate-500">
                {session?.user.email ?? '—'}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenLogin}
              disabled={!activeTenant}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 shadow-2xs hover:bg-slate-100 disabled:opacity-50"
            >
              <LogIn className="h-3 w-3 text-slate-500" />
              Sign In
            </button>
          </div>

          <div className="mt-2 flex items-center justify-between text-[10px]">
            <span className="font-semibold uppercase tracking-wider text-slate-400">
              {authMode === 'password' ? 'Signed-In Session' : 'Demo Role'}
            </span>
          </div>

          <div
            role="group"
            aria-label="Demo role switcher"
            className="mt-1.5 grid grid-cols-3 gap-1"
          >
            {ROLES.map((role) => {
              const isActive = activeRole === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectDemoRole(role.id)}
                  className={`rounded-md border px-1 py-1 text-[11px] font-medium transition ${
                    isActive
                      ? 'border-slate-900 bg-slate-900 text-white shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                >
                  {role.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/40 backdrop-blur-[1px] lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <div className="h-full border-r border-slate-200 bg-white shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
