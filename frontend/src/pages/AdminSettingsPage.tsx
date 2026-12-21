import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  Palette,
  PlugZap,
  Plus,
  Save,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { AdminSettingsData, BrandThemeItem, HealthStatus, User } from '../types';

interface AdminSettingsPageProps {
  user: User;
  health: HealthStatus | null;
  onSettingsUpdated?: () => void;
}

const INPUT_CLS =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';

const EMPTY_THEME_FORM = {
  id: '' as string,
  slug: '',
  name: '',
  description: '',
  primaryColor: '#B84D0D',
  accentColor: '#F36F21',
  backgroundColor: '#FFFDF9',
  surfaceColor: '#FFFFFF',
  textColor: '#1A1A1A',
  isDark: false,
  isDefault: false,
  isBuiltIn: false,
};

export const AdminSettingsPage: React.FC<AdminSettingsPageProps> = ({
  user,
  onSettingsUpdated,
}) => {
  const isAdmin = user.role === 'ADMIN';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [geminiTestResult, setGeminiTestResult] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  /* ----- Operational settings form state ----- */
  const [emailMode, setEmailMode] = useState<'sandbox' | 'production'>('sandbox');
  const [sandboxRedirectEmail, setSandboxRedirectEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [perSecond, setPerSecond] = useState('2');
  const [perHour, setPerHour] = useState('50');
  const [perDay, setPerDay] = useState('300');
  const [costPerEmail, setCostPerEmail] = useState('0');
  const [costCurrency, setCostCurrency] = useState('INR');
  const [monthlyBudget, setMonthlyBudget] = useState('');
  const [maxComplaintRatePct, setMaxComplaintRatePct] = useState('0.1');
  const [maxBounceRatePct, setMaxBounceRatePct] = useState('2');
  const [minDeliveryRatePct, setMinDeliveryRatePct] = useState('95');

  const [activeProvider, setActiveProvider] = useState<
    'smtp' | 'brevo' | 'resend' | 'infobip' | 'ses'
  >('smtp');
  const [smtpHost, setSmtpHost] = useState('localhost');
  const [smtpPort, setSmtpPort] = useState('1025');
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [restApiKey, setRestApiKey] = useState('');
  const [restApiBaseUrl, setRestApiBaseUrl] = useState('');
  const [awsRegion, setAwsRegion] = useState('us-east-1');
  const [awsAccessKeyId, setAwsAccessKeyId] = useState('');
  const [awsSecretAccessKey, setAwsSecretAccessKey] = useState('');
  const [sesConfigurationSet, setSesConfigurationSet] = useState('');
  const [geminiModel, setGeminiModel] = useState<
    'gemini-4-hydrogen' | 'gemini-3.8-flash' | 'gemini-3.5-flash-lite'
  >('gemini-4-hydrogen');
  const [geminiApiKey, setGeminiApiKey] = useState('');

  const [sources, setSources] = useState<Record<string, string>>({});
  const [envOnlyKeys, setEnvOnlyKeys] = useState<string[]>([
    'JWT_SECRET',
    'DATABASE_URL',
    'REDIS_URL',
    'EMBEDDED_WORKER',
    'SETTINGS_ENCRYPTION_KEY',
  ]);

  /* ----- Brand Themes state ----- */
  const [brandThemes, setBrandThemes] = useState<BrandThemeItem[]>([]);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [themeForm, setThemeForm] = useState(EMPTY_THEME_FORM);
  const [savingTheme, setSavingTheme] = useState(false);

  const hydrateFromSettings = (s: AdminSettingsData) => {
    setEmailMode(s.sandbox.emailMode);
    setSandboxRedirectEmail(s.sandbox.sandboxRedirectEmail || '');
    setFromName(s.senderAndLimits.fromName);
    setFromEmail(s.senderAndLimits.fromEmail);
    setPerSecond(String(s.senderAndLimits.perSecond));
    setPerHour(String(s.senderAndLimits.perHour));
    setPerDay(String(s.senderAndLimits.perDay));
    setCostPerEmail(String(s.senderAndLimits.costPerEmail));
    setCostCurrency(s.senderAndLimits.costCurrency);
    if (s.analytics) {
      setMonthlyBudget(s.analytics.monthlyBudget !== null ? String(s.analytics.monthlyBudget) : '');
      setMaxComplaintRatePct(String(s.analytics.maxComplaintRatePct));
      setMaxBounceRatePct(String(s.analytics.maxBounceRatePct));
      setMinDeliveryRatePct(String(s.analytics.minDeliveryRatePct));
    }

    setActiveProvider(s.provider.activeProvider);
    setSmtpHost(s.provider.smtpHost);
    setSmtpPort(String(s.provider.smtpPort));
    setSmtpSecure(s.provider.smtpSecure);
    setSmtpUser(s.provider.smtpUser);
    setSmtpPass(s.provider.smtpPass.masked || '');
    setRestApiKey(s.provider.restApiKey.masked || '');
    setRestApiBaseUrl(s.provider.restApiBaseUrl);
    setAwsRegion(s.provider.awsRegion);
    setAwsAccessKeyId(s.provider.awsAccessKeyId);
    setAwsSecretAccessKey(s.provider.awsSecretAccessKey.masked || '');
    setSesConfigurationSet(s.provider.sesConfigurationSet);

    setSources({
      ...(s.provider.sources || {}),
      ...(s.gemini?.sources
        ? {
            GEMINI_MODEL: s.gemini.sources.geminiModel,
            GEMINI_API_KEY: s.gemini.sources.geminiApiKey,
          }
        : {}),
    });
    if (s.gemini) {
      setGeminiModel(s.gemini.defaultModel);
      setGeminiApiKey(s.gemini.apiKey.masked || '');
    }
    setBrandThemes(s.brandThemes || []);
    if (s.envOnlyKeys?.length) setEnvOnlyKeys(s.envOnlyKeys);
  };

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    apiRequest<{ settings: AdminSettingsData }>('/api/admin/settings')
      .then((res) => {
        if (active) {
          hydrateFromSettings(res.settings);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Failed to load admin settings');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <Lock className="mx-auto h-8 w-8 text-slate-400" />
        <h1 className="mt-3 text-lg font-semibold text-slate-900">Admin Settings</h1>
        <p className="mt-1 text-xs text-slate-500">
          Operational provider credentials, sandbox controls, rate limits, and brand themes can only
          be viewed and managed by Workspace Admins.
        </p>
      </div>
    );
  }

  const buildPayload = () => ({
    emailMode,
    sandboxRedirectEmail: sandboxRedirectEmail.trim(),
    fromName: fromName.trim(),
    fromEmail: fromEmail.trim(),
    perSecond: Number(perSecond),
    perHour: Number(perHour),
    perDay: Number(perDay),
    costPerEmail: Number(costPerEmail),
    costCurrency: costCurrency.trim().toUpperCase(),
    activeProvider,
    smtpHost: smtpHost.trim(),
    smtpPort: Number(smtpPort),
    smtpSecure,
    smtpUser: smtpUser.trim(),
    smtpPass,
    restApiKey,
    restApiBaseUrl: restApiBaseUrl.trim(),
    awsRegion: awsRegion.trim(),
    awsAccessKeyId: awsAccessKeyId.trim(),
    awsSecretAccessKey,
    sesConfigurationSet: sesConfigurationSet.trim(),
    monthlyBudget: monthlyBudget.trim() ? Number(monthlyBudget) : null,
    maxComplaintRatePct: Number(maxComplaintRatePct) || 0.1,
    maxBounceRatePct: Number(maxBounceRatePct) || 2,
    minDeliveryRatePct: Number(minDeliveryRatePct) || 95,
    geminiModel,
    geminiApiKey,
  });

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ settings: AdminSettingsData }>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(buildPayload()),
      });
      hydrateFromSettings(res.settings);
      setNotice('Operational settings saved. Credentials are encrypted with AES-256-GCM at rest.');
      window.dispatchEvent(
        new CustomEvent('pulsemail:email-mode-changed', {
          detail: { emailMode: res.settings.sandbox.emailMode, source: 'admin-settings' },
        })
      );
      onSettingsUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save admin settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; provider: string; message: string }>(
        '/api/admin/settings/test-connection',
        {
          method: 'POST',
          body: JSON.stringify(buildPayload()),
        }
      );
      setTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof ApiError ? err.message : 'Connection verification failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleTestGemini = async () => {
    if (testingGemini) return;
    setTestingGemini(true);
    setGeminiTestResult(null);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; model: string; message: string }>(
        '/api/admin/settings/test-gemini',
        {
          method: 'POST',
          body: JSON.stringify({
            geminiModel,
            geminiApiKey,
          }),
        }
      );
      setGeminiTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setGeminiTestResult({
        ok: false,
        message: err instanceof ApiError ? err.message : 'Gemini API key verification failed',
      });
    } finally {
      setTestingGemini(false);
    }
  };

  const handleSaveTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTheme) return;
    setSavingTheme(true);
    setError(null);
    try {
      const endpoint = themeForm.id
        ? `/api/admin/settings/themes/${themeForm.id}`
        : '/api/admin/settings/themes';
      const method = themeForm.id ? 'PUT' : 'POST';
      await apiRequest(endpoint, {
        method,
        body: JSON.stringify({
          slug: themeForm.slug.trim(),
          name: themeForm.name.trim(),
          description: themeForm.description.trim(),
          primaryColor: themeForm.primaryColor,
          accentColor: themeForm.accentColor,
          backgroundColor: themeForm.backgroundColor,
          surfaceColor: themeForm.surfaceColor,
          textColor: themeForm.textColor,
          isDark: themeForm.isDark,
          isDefault: themeForm.isDefault,
        }),
      });
      const listRes = await apiRequest<{ themes: BrandThemeItem[] }>('/api/admin/settings/themes');
      setBrandThemes(listRes.themes);
      setThemeModalOpen(false);
      setThemeForm(EMPTY_THEME_FORM);
      setNotice('Brand theme saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save brand theme');
    } finally {
      setSavingTheme(false);
    }
  };

  const handleDeleteTheme = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/admin/settings/themes/${id}`, { method: 'DELETE' });
      setBrandThemes((prev) => prev.filter((t) => t.id !== id));
      setNotice('Custom brand theme deleted.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete theme');
    }
  };

  const sourceBadge = (key: string) => {
    const src = sources[key] || 'env';
    return (
      <span
        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
          src === 'database'
            ? 'bg-teal-50 text-teal-800'
            : src === 'env'
            ? 'bg-slate-100 text-slate-600'
            : 'bg-amber-50 text-amber-700'
        }`}
      >
        {src === 'database' ? 'DB Override' : src === 'env' ? '.env Fallback' : 'Unset'}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <Settings2 className="h-6 w-6 text-teal-700" />
            Admin Settings &amp; Provider Config
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage operational sandbox isolation, rate limits, encrypted provider credentials, and
            brand themes without touching `.env` files.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          {notice}
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* 1. Sandbox Isolation */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              {emailMode === 'sandbox' ? (
                <ShieldCheck className="h-5 w-5 text-amber-600" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-emerald-700" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Sandbox Isolation</h2>
                <p className="text-xs text-slate-500">
                  Control whether outbound emails are rerouted for safe testing or sent live.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {sourceBadge('EMAIL_MODE')}
              <button
                type="button"
                disabled={loading || saving}
                onClick={() =>
                  setEmailMode((m) => (m === 'sandbox' ? 'production' : 'sandbox'))
                }
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  emailMode === 'sandbox'
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                }`}
              >
                {emailMode === 'sandbox' ? 'Sandbox: ON' : 'Live Production'}
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="sandbox-redirect" className="text-xs font-semibold text-slate-700">
                SANDBOX_REDIRECT_EMAIL
              </label>
              {sourceBadge('SANDBOX_REDIRECT_EMAIL')}
            </div>
            <input
              id="sandbox-redirect"
              type="email"
              value={sandboxRedirectEmail}
              onChange={(e) => setSandboxRedirectEmail(e.target.value)}
              placeholder="qa-inbox@yourcompany.com (leave empty for local Mailpit)"
              className={INPUT_CLS}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Required when using an external provider in Sandbox Mode. All outbound emails are
              rerouted here with `X-Original-To`.
            </p>
          </div>
        </section>

        {/* 2. Sender, Rate Limits & Cost */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Sender Identity, Rate Limits &amp; Cost Model
            </h2>
            <p className="text-xs text-slate-500">
              Overrides `.env` operational limits across API and worker queues. Leave blank/reset to
              fall back to `.env`.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Sender Name</label>
                {sourceBadge('EMAIL_FROM_NAME')}
              </div>
              <input
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Sender Email</label>
                {sourceBadge('EMAIL_FROM_EMAIL')}
              </div>
              <input
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">PER_SECOND</label>
                {sourceBadge('RATE_LIMIT_PER_SECOND')}
              </div>
              <input
                type="number"
                min={1}
                max={1000}
                value={perSecond}
                onChange={(e) => setPerSecond(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">PER_HOUR</label>
                {sourceBadge('RATE_LIMIT_PER_HOUR')}
              </div>
              <input
                type="number"
                min={0}
                max={1000000}
                value={perHour}
                onChange={(e) => setPerHour(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">PER_DAY</label>
                {sourceBadge('RATE_LIMIT_PER_DAY')}
              </div>
              <input
                type="number"
                min={0}
                max={10000000}
                value={perDay}
                onChange={(e) => setPerDay(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Cost / Email
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min={0}
                  value={costPerEmail}
                  onChange={(e) => setCostPerEmail(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Currency</label>
                <input
                  type="text"
                  maxLength={8}
                  value={costCurrency}
                  onChange={(e) => setCostCurrency(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Optional Monthly Email Budget ({costCurrency || 'INR'})
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="Unconfigured (hidden in Analytics)"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Max Complaint %
                </label>
                <input
                  type="number"
                  min={0.01}
                  max={20}
                  step="0.01"
                  value={maxComplaintRatePct}
                  onChange={(e) => setMaxComplaintRatePct(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Max Bounce %
                </label>
                <input
                  type="number"
                  min={0.1}
                  max={50}
                  step="0.1"
                  value={maxBounceRatePct}
                  onChange={(e) => setMaxBounceRatePct(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Min Delivery %
                </label>
                <input
                  type="number"
                  min={50}
                  max={100}
                  step="0.5"
                  value={minDeliveryRatePct}
                  onChange={(e) => setMinDeliveryRatePct(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
            </div>
          </div>
        </section>

        {/* 3. Active Provider & Encrypted Credentials */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <KeyRound className="h-4 w-4 text-teal-700" />
                Active Email Provider &amp; Encrypted Credentials
              </h2>
              <p className="text-xs text-slate-500">
                Secrets are encrypted with AES-256-GCM using your `.env` master key and masked on
                every API read.
              </p>
            </div>

            <button
              type="button"
              disabled={testing || loading}
              onClick={() => void handleTestConnection()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
            >
              <PlugZap className="h-3.5 w-3.5" />
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
          </div>

          {testResult && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {testResult.message}
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="active-provider" className="text-xs font-semibold text-slate-700">
                Active Provider
              </label>
              {sourceBadge('EMAIL_PROVIDER')}
            </div>
            <select
              id="active-provider"
              value={activeProvider}
              onChange={(e) =>
                setActiveProvider(
                  e.target.value as 'smtp' | 'brevo' | 'resend' | 'infobip' | 'ses'
                )
              }
              className={INPUT_CLS}
            >
              <option value="smtp">SMTP (Mailpit / Custom SMTP Relay)</option>
              <option value="brevo">Brevo REST API</option>
              <option value="resend">Resend REST API</option>
              <option value="infobip">Infobip / Infobip REST API</option>
              <option value="ses">AWS SES v2</option>
            </select>
          </div>

          {activeProvider === 'smtp' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">SMTP Host</label>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">SMTP Port</label>
                <input
                  type="number"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">SMTP User</label>
                <input
                  type="text"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">SMTP Password</label>
                  {sourceBadge('SMTP_PASS')}
                </div>
                <input
                  type="password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder="Enter new password or leave masked"
                  className={INPUT_CLS}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={smtpSecure}
                  onChange={(e) => setSmtpSecure(e.target.checked)}
                />
                Use TLS / Secure SMTP (port 465)
              </label>
            </div>
          )}

          {(activeProvider === 'brevo' ||
            activeProvider === 'resend' ||
            activeProvider === 'infobip') && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">REST API Key</label>
                  {sourceBadge('REST_API_KEY')}
                </div>
                <input
                  type="password"
                  value={restApiKey}
                  onChange={(e) => setRestApiKey(e.target.value)}
                  placeholder="Enter API key or leave masked"
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    REST API Base URL {activeProvider === 'infobip' ? '(Required)' : '(Optional)'}
                  </label>
                  {sourceBadge('REST_API_BASE_URL')}
                </div>
                <input
                  type="url"
                  value={restApiBaseUrl}
                  onChange={(e) => setRestApiBaseUrl(e.target.value)}
                  placeholder="https://your-subdomain.api.infobip.com"
                  className={INPUT_CLS}
                />
              </div>
            </div>
          )}

          {activeProvider === 'ses' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">AWS Region</label>
                <input
                  type="text"
                  value={awsRegion}
                  onChange={(e) => setAwsRegion(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  AWS Access Key ID
                </label>
                <input
                  type="text"
                  value={awsAccessKeyId}
                  onChange={(e) => setAwsAccessKeyId(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    AWS Secret Access Key
                  </label>
                  {sourceBadge('AWS_SECRET_ACCESS_KEY')}
                </div>
                <input
                  type="password"
                  value={awsSecretAccessKey}
                  onChange={(e) => setAwsSecretAccessKey(e.target.value)}
                  placeholder="Enter secret or leave masked"
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Configuration Set
                </label>
                <input
                  type="text"
                  value={sesConfigurationSet}
                  onChange={(e) => setSesConfigurationSet(e.target.value)}
                  placeholder="Optional"
                  className={INPUT_CLS}
                />
              </div>
            </div>
          )}

          <div className="border-t border-slate-100 pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-[#B84D0D]" />
                  Gemini AI Model &amp; Encrypted API Key
                </h3>
                <p className="text-xs text-slate-500">
                  Workspace default model and encrypted Gemini API key (users can still override the
                  model per campaign). Saved with AES-256-GCM encryption and falls back to `.env`.
                </p>
              </div>
              <button
                type="button"
                disabled={testingGemini || loading}
                onClick={() => void handleTestGemini()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-[#B84D0D] hover:bg-orange-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {testingGemini ? 'Testing Gemini...' : 'Test Gemini Key'}
              </button>
            </div>

            {geminiTestResult && (
              <div
                role="status"
                className={`mb-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                  geminiTestResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {geminiTestResult.message}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="admin-gemini-model"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Default Gemini Model
                  </label>
                  {sourceBadge('GEMINI_MODEL')}
                </div>
                <select
                  id="admin-gemini-model"
                  value={geminiModel}
                  onChange={(e) =>
                    setGeminiModel(
                      e.target.value as
                        | 'gemini-4-hydrogen'
                        | 'gemini-3.8-flash'
                        | 'gemini-3.5-flash-lite'
                    )
                  }
                  className={INPUT_CLS}
                >
                  <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Workspace Default)</option>
                  <option value="gemini-3.8-flash">Gemini 3.8 Flash</option>
                  <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="admin-gemini-api-key"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Gemini API Key
                  </label>
                  {sourceBadge('GEMINI_API_KEY')}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="admin-gemini-api-key"
                    type="password"
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIza... (enter new key or leave masked)"
                    className={INPUT_CLS}
                  />
                  {geminiApiKey && (
                    <button
                      type="button"
                      onClick={() => setGeminiApiKey('')}
                      title="Clear saved Gemini API key (reverts to .env or unset on Save)"
                      className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-slate-100 pt-3">
            <button
              type="submit"
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving Settings...' : 'Save Operational Settings'}
            </button>
          </div>
        </section>
      </form>

      {/* 4. Brand Themes Manager */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Palette className="h-4 w-4 text-teal-700" />
              Brand Themes
            </h2>
            <p className="text-xs text-slate-500">
              Built-in Northwind presets (`northwind_brand`, `northwind_full_color`, `northwind_dark`) plus
              custom themes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setThemeForm(EMPTY_THEME_FORM);
              setThemeModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Custom Theme
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {brandThemes.map((theme) => (
            <div
              key={theme.id || theme.slug}
              className="flex flex-col justify-between rounded-xl border border-slate-200 p-3.5 text-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{theme.name}</span>
                  <div className="flex items-center gap-1">
                    {theme.isDefault && (
                      <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                        Default
                      </span>
                    )}
                    {theme.isBuiltIn && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        Built-in
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">{theme.slug}</div>
                {theme.description && (
                  <p className="mt-1.5 text-[11px] text-slate-500">{theme.description}</p>
                )}
                <div className="mt-3 flex items-center gap-1.5">
                  {[
                    { label: 'Primary', hex: theme.primaryColor },
                    { label: 'Accent', hex: theme.accentColor },
                    { label: 'Canvas', hex: theme.backgroundColor },
                    { label: 'Surface', hex: theme.surfaceColor },
                    { label: 'Text', hex: theme.textColor },
                  ].map((sw) => (
                    <span
                      key={sw.label}
                      title={`${sw.label}: ${sw.hex}`}
                      className="h-5 w-5 rounded border border-slate-300 shadow-sm"
                      style={{ backgroundColor: sw.hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setThemeForm({
                      id: theme.id,
                      slug: theme.slug,
                      name: theme.name,
                      description: theme.description || '',
                      primaryColor: theme.primaryColor,
                      accentColor: theme.accentColor,
                      backgroundColor: theme.backgroundColor,
                      surfaceColor: theme.surfaceColor,
                      textColor: theme.textColor,
                      isDark: theme.isDark,
                      isDefault: theme.isDefault,
                      isBuiltIn: theme.isBuiltIn,
                    });
                    setThemeModalOpen(true);
                  }}
                  className="text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  Edit
                </button>
                {!theme.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteTheme(theme.id)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-rose-600 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {themeModalOpen && (
          <form
            onSubmit={handleSaveTheme}
            className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-semibold text-slate-900">
                <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                {themeForm.id ? `Edit Theme (${themeForm.slug})` : 'New Custom Brand Theme'}
              </h3>
              <button
                type="button"
                onClick={() => setThemeModalOpen(false)}
                className="text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Slug</label>
                <input
                  type="text"
                  required
                  disabled={Boolean(themeForm.id)}
                  value={themeForm.slug}
                  onChange={(e) => setThemeForm((p) => ({ ...p, slug: e.target.value }))}
                  placeholder="partner_sunrise"
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Display Name</label>
                <input
                  type="text"
                  required
                  value={themeForm.name}
                  onChange={(e) => setThemeForm((p) => ({ ...p, name: e.target.value }))}
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Description</label>
                <input
                  type="text"
                  value={themeForm.description}
                  onChange={(e) => setThemeForm((p) => ({ ...p, description: e.target.value }))}
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {(
                [
                  ['primaryColor', 'Primary'],
                  ['accentColor', 'Accent'],
                  ['backgroundColor', 'Background'],
                  ['surfaceColor', 'Surface'],
                  ['textColor', 'Text'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="mb-1 block font-semibold text-slate-700">{label}</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={themeForm[field]}
                      onChange={(e) => setThemeForm((p) => ({ ...p, [field]: e.target.value }))}
                      className="h-8 w-8 cursor-pointer rounded border border-slate-300"
                    />
                    <input
                      type="text"
                      value={themeForm[field]}
                      onChange={(e) => setThemeForm((p) => ({ ...p, [field]: e.target.value }))}
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={themeForm.isDark}
                    onChange={(e) => setThemeForm((p) => ({ ...p, isDark: e.target.checked }))}
                  />
                  Dark Theme
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={themeForm.isDefault}
                    onChange={(e) => setThemeForm((p) => ({ ...p, isDefault: e.target.checked }))}
                  />
                  Set as Default
                </label>
              </div>

              <button
                type="submit"
                disabled={savingTheme}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingTheme ? 'Saving...' : 'Save Theme'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 5. Infrastructure Secrets Reminder */}
      <section className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
          <Lock className="h-3.5 w-3.5 text-slate-500" />
          Infrastructure Secrets Remain Strictly in `.env`
        </div>
        <p className="mt-1 text-[11px]">
          For security, infrastructure and crypto keys ({envOnlyKeys.join(', ')}) are never stored
          in the database or exposed through the UI.
        </p>
      </section>
    </div>
  );
};
