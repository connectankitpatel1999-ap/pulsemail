import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Mail, RotateCcw, Save, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { HealthStatus, User } from '../types';

interface DeliveryPolicy {
  fromEmail: string;
  perSecond: number;
  perHour: number;
  perDay: number;
  emailMode?: 'sandbox' | 'production';
  updatedAt?: string;
}

interface DeliveryPolicyResponse {
  policy: DeliveryPolicy;
  defaults: DeliveryPolicy;
}

interface DeliveryPolicyPageProps {
  user: User;
  health: HealthStatus | null;
  onPolicyUpdated?: () => void;
}

export const DeliveryPolicyPage: React.FC<DeliveryPolicyPageProps> = ({
  user,
  health,
  onPolicyUpdated,
}) => {
  const isAdmin = user.role === 'ADMIN';
  const [policy, setPolicy] = useState<DeliveryPolicy | null>(null);
  const [defaults, setDefaults] = useState<DeliveryPolicy | null>(null);
  const [fromEmail, setFromEmail] = useState('');
  const [perSecond, setPerSecond] = useState('2');
  const [perHour, setPerHour] = useState('50');
  const [perDay, setPerDay] = useState('300');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const applyPolicy = (next: DeliveryPolicy) => {
    setPolicy(next);
    setFromEmail(next.fromEmail);
    setPerSecond(String(next.perSecond));
    setPerHour(String(next.perHour));
    setPerDay(String(next.perDay));
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<DeliveryPolicyResponse>('/api/delivery-policy')
      .then((res) => {
        if (!active) return;
        applyPolicy(res.policy);
        setDefaults(res.defaults);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Failed to load delivery policy');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const healthMode = health?.deliveryConfig.emailMode;
  useEffect(() => {
    if (!healthMode) return;
    setPolicy((prev) =>
      prev && prev.emailMode !== healthMode ? { ...prev, emailMode: healthMode } : prev
    );
  }, [healthMode]);

  useEffect(() => {
    let active = true;
    const onModeChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{ emailMode?: 'sandbox' | 'production'; source?: string }>
      ).detail;
      if (detail?.source === 'policy-page') return;
      const nextMode = detail?.emailMode;
      if (nextMode === 'sandbox' || nextMode === 'production') {
        setPolicy((prev) => (prev ? { ...prev, emailMode: nextMode } : prev));
      }
      apiRequest<DeliveryPolicyResponse>('/api/delivery-policy')
        .then((res) => {
          if (!active) return;
          setPolicy(res.policy);
          setDefaults(res.defaults);
        })
        .catch(() => {
          // Keep synced mode if background refresh fails
        });
    };
    window.addEventListener('pulsemail:email-mode-changed', onModeChanged);
    return () => {
      active = false;
      window.removeEventListener('pulsemail:email-mode-changed', onModeChanged);
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSavedNotice(null);
    setSaving(true);

    try {
      const res = await apiRequest<DeliveryPolicyResponse>('/api/delivery-policy', {
        method: 'PUT',
        body: JSON.stringify({
          fromEmail: fromEmail.trim(),
          perSecond: Number(perSecond),
          perHour: Number(perHour),
          perDay: Number(perDay),
        }),
      });
      applyPolicy(res.policy);
      setDefaults(res.defaults);
      setSavedNotice('Delivery policy saved and active for outbound sends.');
      onPolicyUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update delivery policy');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (saving) return;
    setError(null);
    setSavedNotice(null);
    setSaving(true);

    try {
      const res = await apiRequest<DeliveryPolicyResponse>('/api/delivery-policy/reset', {
        method: 'POST',
      });
      applyPolicy(res.policy);
      setDefaults(res.defaults);
      setSavedNotice('Delivery policy reset to backend environment defaults.');
      if (res.policy.emailMode) {
        window.dispatchEvent(
          new CustomEvent('pulsemail:email-mode-changed', {
            detail: { emailMode: res.policy.emailMode, source: 'policy-page' },
          })
        );
      }
      onPolicyUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to reset delivery policy');
    } finally {
      setSaving(false);
    }
  };

  const handleModeToggle = async (nextMode: 'sandbox' | 'production') => {
    if (!isAdmin || saving) return;
    setError(null);
    setSavedNotice(null);
    setSaving(true);
    try {
      const res = await apiRequest<DeliveryPolicyResponse>('/api/delivery-policy/mode', {
        method: 'PUT',
        body: JSON.stringify({ emailMode: nextMode }),
      });
      applyPolicy(res.policy);
      setDefaults(res.defaults);
      setSavedNotice(
        nextMode === 'sandbox'
          ? 'Sandbox Mode enabled. Outbound emails are safely isolated.'
          : 'Live Delivery enabled. Outbound emails go directly to real recipients.'
      );
      window.dispatchEvent(
        new CustomEvent('pulsemail:email-mode-changed', {
          detail: { emailMode: res.policy.emailMode ?? nextMode, source: 'policy-page' },
        })
      );
      onPolicyUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to toggle delivery mode');
    } finally {
      setSaving(false);
    }
  };

  const activeMode = policy?.emailMode ?? health?.deliveryConfig.emailMode ?? 'sandbox';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Delivery Policy &amp; Rate Limits</h1>
          <p className="text-sm text-slate-500">
            Configure sender identity and throughput caps enforced before any outbound email is
            dispatched.
          </p>
        </div>
        {health && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700">
              <ShieldCheck className="h-3.5 w-3.5 text-teal-700" />
              Mode: {activeMode}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700">
              <Mail className="h-3.5 w-3.5 text-indigo-600" />
              Provider: {health.deliveryConfig.provider.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      {/* Admin-only Sandbox / Live Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Delivery Mode (Sandbox Control)</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                activeMode === 'sandbox'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {activeMode === 'sandbox' ? 'Sandbox ON' : 'Live Production'}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeMode === 'sandbox'
              ? 'Emails are isolated/rerouted to your sandbox inbox for safe testing.'
              : 'Emails are dispatched directly to real end-user email addresses.'}
          </p>
        </div>

        {isAdmin ? (
          <button
            type="button"
            disabled={loading || saving}
            onClick={() =>
              void handleModeToggle(activeMode === 'sandbox' ? 'production' : 'sandbox')
            }
            className={`inline-flex items-center gap-2.5 rounded-xl border px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
              activeMode === 'sandbox'
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
            }`}
          >
            <span>
              {activeMode === 'sandbox' ? 'Switch to Live Delivery' : 'Turn Sandbox ON'}
            </span>
            <span
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                activeMode === 'sandbox' ? 'bg-amber-500' : 'bg-emerald-600'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                  activeMode === 'sandbox' ? 'translate-x-1' : 'translate-x-4'
                }`}
              />
            </span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-500">
            <Lock className="h-3.5 w-3.5" />
            Admin-only toggle
          </span>
        )}
      </div>

      {/* Live Policy Overview Card (moved from Dashboard) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Active Delivery Policy</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Live sender identity and safety throughput caps enforced across all workers.
            </p>
          </div>
          {policy?.updatedAt && (
            <span className="text-[11px] text-slate-400">
              Updated {new Date(policy.updatedAt).toLocaleString()}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-slate-500">Sender Identity</div>
            <div className="mt-1 truncate font-semibold text-slate-900">
              {loading && !policy ? 'Loading...' : policy?.fromEmail || '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-slate-500">Per-Second Cap</div>
            <div className="mt-1 font-semibold text-slate-900">
              {loading && !policy ? '—' : `${policy?.perSecond ?? 0} emails/sec`}
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-slate-500">Hourly Cap</div>
            <div className="mt-1 font-semibold text-slate-900">
              {loading && !policy ? '—' : `${policy?.perHour || 'Unlimited'} / hr`}
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
            <div className="text-slate-500">Daily Cap</div>
            <div className="mt-1 font-semibold text-slate-900">
              {loading && !policy ? '—' : `${policy?.perDay || 'Unlimited'} / day`}
            </div>
          </div>
        </div>
      </div>

      {/* Manual Policy Editor (Admin only) */}
      {isAdmin ? (
      <form onSubmit={handleSave} className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#146c70] to-[#4c438b] text-white shadow-sm">
            <SlidersHorizontal className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Edit Delivery Policy Manually</h2>
            <p className="text-xs text-slate-500">
              Update sender email and sending caps immediately without restarting the server.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
          >
            {error}
          </div>
        )}

        {savedNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {savedNotice}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Sender Identity
            </label>
            <input
              type="email"
              required
              disabled={loading || saving}
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="contact@northwind-demo.com"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Default: {defaults?.fromEmail ?? '—'}
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Per-Second Cap (emails/sec)
            </label>
            <input
              type="number"
              required
              min={1}
              max={1000}
              disabled={loading || saving}
              value={perSecond}
              onChange={(e) => setPerSecond(e.target.value)}
              placeholder="2"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Minimum 1 email/sec (default: {defaults?.perSecond ?? 2})
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Hourly Cap (/ hr)
            </label>
            <input
              type="number"
              required
              min={0}
              max={1000000}
              disabled={loading || saving}
              value={perHour}
              onChange={(e) => setPerHour(e.target.value)}
              placeholder="50"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Use 0 for unlimited (default: {defaults?.perHour ?? 50})
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Daily Cap (/ day)
            </label>
            <input
              type="number"
              required
              min={0}
              max={10000000}
              disabled={loading || saving}
              value={perDay}
              onChange={(e) => setPerDay(e.target.value)}
              placeholder="300"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Use 0 for unlimited (default: {defaults?.perDay ?? 300})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Defaults
          </button>
          <button
            type="submit"
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Policy'}
          </button>
        </div>
      </form>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <Lock className="h-4 w-4 shrink-0 text-slate-500" />
          <span>
            Delivery policy and rate limits are read-only for Members. Only Workspace Admins can
            modify these settings.
          </span>
        </div>
      )}
    </div>
  );
};
