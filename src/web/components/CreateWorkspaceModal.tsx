import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Layers, X } from 'lucide-react';
import { ApiError, Tenant, createTenant } from '../api';

interface CreateWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (tenant: Tenant) => void;
}

function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function CreateWorkspaceModal({ open, onClose, onCreated }: CreateWorkspaceModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('DemoPass123!');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setSlug('');
    setSlugEdited(false);
    setAdminName('');
    setAdminEmail('');
    setAdminPassword('DemoPass123!');
    setErrorMsg(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handleNameChange = (value: string) => {
    setName(value);
    if (!slugEdited) {
      setSlug(slugifyName(value));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(cleanSlug)) {
      setErrorMsg('Slug must be 3–48 lowercase alphanumeric characters or hyphens.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createTenant({
        slug: cleanSlug,
        name: name.trim(),
        adminEmail: adminEmail.trim().toLowerCase(),
        adminName: adminName.trim(),
        adminPassword,
      });
      onCreated(created);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to create workspace'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-workspace-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 id="create-workspace-title" className="text-base font-semibold text-slate-900">
                Create New Workspace
              </h2>
              <p className="text-xs text-slate-500">
                Provisions an isolated RLS tenant with default matching policies &amp; admin user.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close create workspace modal"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ws-name-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Workspace Name
              </label>
              <input
                id="ws-name-input"
                type="text"
                required
                placeholder="Stark Industrial Supply"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>

            <div>
              <label
                htmlFor="ws-slug-input"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Workspace Slug
              </label>
              <input
                id="ws-slug-input"
                type="text"
                required
                placeholder="stark-industrial"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ws-admin-name"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Initial Admin Name
              </label>
              <input
                id="ws-admin-name"
                type="text"
                required
                placeholder="Elena Rostova"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>

            <div>
              <label
                htmlFor="ws-admin-email"
                className="block text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Initial Admin Email
              </label>
              <input
                id="ws-admin-email"
                type="email"
                required
                placeholder={slug ? `admin@${slug}.com` : 'admin@company.com'}
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="ws-admin-password"
              className="block text-xs font-medium uppercase tracking-wider text-slate-500"
            >
              Initial Admin Password
            </label>
            <input
              id="ws-admin-password"
              type="password"
              required
              minLength={8}
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {submitting ? 'Provisioning…' : 'Create Workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
