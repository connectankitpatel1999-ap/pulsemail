import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
} from 'lucide-react';
import { ApiError, apiRequest, prefetchPath, prefetchTab, setAuthToken } from '../lib/api';
import { User } from '../types';

interface LoginPageProps {
  onSuccess: (user: User) => void;
}

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

const REMEMBER_EMAIL_KEY = 'pulsemail_remembered_email';

function scrubResetTokenFromUrl(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('resetToken')) return;
  params.delete('resetToken');
  const remaining = params.toString();
  const nextUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
  window.history.replaceState(window.history.state, '', nextUrl);
}

export const LoginPage: React.FC<LoginPageProps> = ({ onSuccess }) => {
  const [initialized, setInitialized] = useState(true);
  const [mode, setMode] = useState<AuthMode>(() => {
    if (typeof window !== 'undefined') {
      const token = new URLSearchParams(window.location.search).get('resetToken');
      if (token) return 'reset';
    }
    return 'login';
  });
  const [resetToken, setResetToken] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('resetToken') || '';
    }
    return '';
  });
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_EMAIL_KEY) || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(() =>
    Boolean(localStorage.getItem(REMEMBER_EMAIL_KEY))
  );
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    scrubResetTokenFromUrl();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ initialized: boolean }>('/api/auth/status', { signal: controller.signal })
      .then((res) => {
        setInitialized(res.initialized);
        if (!res.initialized && mode === 'login') {
          setMode('register');
        }
      })
      .catch(() => {
        // Fallback to login form if status check fails or aborts
      });
    return () => controller.abort();
  }, [mode]);

  const switchMode = (next: AuthMode) => {
    setError(null);
    setNotice(null);
    setPassword('');
    setConfirmPassword('');
    setMode(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    try {
      if (mode === 'forgot') {
        const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
        });
        setNotice(res.message);
        return;
      }

      if (mode === 'reset') {
        if (password !== confirmPassword) {
          setError('Passwords do not match');
          return;
        }
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, password }),
        });
        scrubResetTokenFromUrl();
        setResetToken('');
        setPassword('');
        setConfirmPassword('');
        setMode('login');
        setNotice(res.message);
        return;
      }

      const normalizedEmail = email.trim();
      if (rememberEmail && normalizedEmail) {
        localStorage.setItem(REMEMBER_EMAIL_KEY, normalizedEmail);
      } else {
        localStorage.removeItem(REMEMBER_EMAIL_KEY);
      }

      const isRegister = mode === 'register';
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const payload = isRegister
        ? { name: name.trim(), email: normalizedEmail, password }
        : { email: normalizedEmail, password };
      const res = await apiRequest<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      prefetchPath('/api/health');
      prefetchTab('home');
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState('CapsLock'));
  };

  const heading =
    mode === 'register'
      ? 'Create Admin Account'
      : mode === 'forgot'
        ? 'Forgot Password'
        : mode === 'reset'
          ? 'Reset Password'
          : 'Sign In';

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-[#0b132b] via-[#0f3d4c] to-[#2e1065] px-4 py-10">
      {/* Rich aurora background */}
      <div className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-teal-400/30 blur-3xl" />
      <div className="pointer-events-none absolute right-[-6rem] top-1/4 h-96 w-96 rounded-full bg-indigo-500/30 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 left-1/3 h-96 w-96 rounded-full bg-cyan-400/25 blur-3xl" />
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.35) 1px, transparent 1px)',
          backgroundSize: '26px 26px',
        }}
      />

      {/* Centered colorful frosted box */}
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-white/40 bg-gradient-to-br from-white/95 via-[#ecfeff]/92 to-[#eef2ff]/95 shadow-[0_28px_80px_rgba(2,6,23,0.55)] backdrop-blur-2xl">
        <div className="h-1.5 w-full bg-gradient-to-r from-teal-400 via-cyan-400 to-indigo-500" />

        <div className="p-7 sm:p-8">
          <div className="mb-6 flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-500 via-cyan-600 to-indigo-600 text-white shadow-lg shadow-teal-900/25">
              {mode === 'forgot' || mode === 'reset' ? (
                <KeyRound className="h-5 w-5" />
              ) : (
                <Mail className="h-5 w-5" />
              )}
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
                PulseMail
              </span>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">{heading}</h1>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/95 px-3.5 py-2.5 text-xs text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/95 px-3.5 py-2.5 text-xs text-emerald-800"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-xl border border-teal-200/80 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  autoFocus={mode === 'forgot' || (mode === 'login' && !email)}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-xl border border-teal-200/80 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'reset') && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    {mode === 'reset' ? 'New Password' : 'Password'}
                  </label>
                  <div className="flex items-center gap-3">
                    {capsLockOn && (
                      <span className="text-[11px] font-medium text-amber-700">Caps Lock ON</span>
                    )}
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus={(mode === 'login' && Boolean(email)) || mode === 'reset'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    minLength={mode === 'login' ? 1 : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={handleKeyEvent}
                    onKeyDown={handleKeyEvent}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-teal-200/80 bg-white/90 py-2.5 pl-3.5 pr-10 text-sm text-slate-900 shadow-sm transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:bg-teal-50 hover:text-teal-700"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Confirm New Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-teal-200/80 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>
            )}

            {mode === 'login' && (
              <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={rememberEmail}
                  onChange={(e) => setRememberEmail(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Remember my email
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl border border-white/40 bg-gradient-to-r from-teal-600 via-cyan-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(15,118,110,0.35)] transition hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(79,70,229,0.4)] active:scale-[0.98] disabled:cursor-wait disabled:opacity-65 disabled:hover:translate-y-0"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {mode === 'register'
                    ? 'Creating account...'
                    : mode === 'forgot'
                      ? 'Sending link...'
                      : mode === 'reset'
                        ? 'Updating...'
                        : 'Signing in...'}
                </>
              ) : mode === 'register' ? (
                'Create Account'
              ) : mode === 'forgot' ? (
                'Send Reset Link'
              ) : mode === 'reset' ? (
                'Update Password'
              ) : (
                'Sign In'
              )}
            </button>
          </form>

          {(mode === 'forgot' || mode === 'reset') && (
            <button
              type="button"
              onClick={() => {
                scrubResetTokenFromUrl();
                switchMode('login');
              }}
              className="mt-5 inline-flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-teal-800 hover:text-teal-950"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </button>
          )}

          {!initialized && (mode === 'login' || mode === 'register') && (
            <button
              type="button"
              onClick={() => switchMode(mode === 'register' ? 'login' : 'register')}
              className="mt-5 w-full text-center text-xs font-medium text-teal-800 hover:text-teal-950"
            >
              {mode === 'register'
                ? 'Already initialized? Sign in'
                : 'First time setup? Create admin account'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
