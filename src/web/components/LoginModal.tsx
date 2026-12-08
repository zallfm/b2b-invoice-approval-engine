import { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, LogIn, X } from 'lucide-react';
import { ApiError, AuthSession, ROLES, Role, Tenant, loginWithPassword } from '../api';

interface LoginModalProps {
  open: boolean;
  tenant: Tenant | null;
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

function getDemoEmail(tenantSlug: string | undefined, role: Role): string {
  const roleMeta = ROLES.find((r) => r.id === role);
  const prefix = roleMeta?.emailPrefix ?? 'submitter';
  const domain = tenantSlug ? `${tenantSlug}.com` : 'acme-mfg.com';
  return `${prefix}@${domain}`;
}

export function LoginModal({ open, tenant, onClose, onAuthenticated }: LoginModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('DemoPass123!');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setEmail(getDemoEmail(tenant?.slug, 'FINANCE_L1'));
    setPassword('DemoPass123!');
  }, [open, tenant?.slug]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open || !tenant) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const session = await loginWithPassword(tenant.id, email.trim(), password);
      onAuthenticated(session);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Authentication failed'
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
      aria-labelledby="login-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="login-modal-title" className="text-base font-semibold text-slate-900">
              Sign In to {tenant.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Real scrypt + HMAC-SHA256 JWT authentication.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close sign in modal"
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

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
              <span className="inline-flex items-center gap-1">
                <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                Quick-Fill Seeded Account
              </span>
              <span className="font-mono text-slate-500">Password: DemoPass123!</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ROLES.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => {
                    setEmail(getDemoEmail(tenant.slug, role.id));
                    setPassword('DemoPass123!');
                    setErrorMsg(null);
                  }}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
                >
                  {role.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-medium uppercase tracking-wider text-slate-500"
            >
              Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-medium uppercase tracking-wider text-slate-500"
            >
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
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
              <LogIn className="h-3.5 w-3.5" />
              {submitting ? 'Signing In…' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
