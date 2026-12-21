import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Calendar,
  ChevronDown,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  MoreHorizontal,
  Printer,
  RefreshCw,
} from 'lucide-react';
import {
  AnalyticsRange,
  AnalyzeDashboardPayload,
  CostAndHealthBentoCard,
  DeliveryOverTimeChart,
  FullDomainsTable,
} from '../components/AnalyzeBentoWidgets';
import { PageSizeOption, PaginationFooter } from '../components/PaginationFooter';
import { StatusBadge } from '../components/StatusBadge';
import {
  AnalyticsTab,
  buildAnalyticsPath,
} from '../features/analytics/analyticsRoutes';
import { CampaignDetailDrawer } from '../features/analytics/CampaignDetailDrawer';
import { CampaignsPerformanceTab } from '../features/analytics/CampaignsPerformanceTab';
import type { EnrichedCampaignRow } from '../features/analytics/campaignsTableHelpers';
import {
  DomainHealthOverviewCard,
  ExecutiveAlert,
  ExecutiveBreakerAndBudgetRow,
  ExecutiveSummaryCards,
  ExecutiveSummaryPayload,
  ListGrowthTrendCard,
  RisksAndOpportunitiesCard,
} from '../features/analytics/ExecutiveOverviewWidgets';
import { ExecutiveSnapshotPrintModal } from '../features/analytics/ExecutiveSnapshotPrintModal';
import { ApiError, apiRequest, downloadCsv } from '../lib/api';
import type { Campaign, SendLog, SendStatus } from '../types';

const PRESET_RANGES: Array<{ value: Exclude<AnalyticsRange, 'custom'>; label: string }> = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
];

const LOG_OUTCOMES: Array<{ status: SendStatus; label: string; detail: string }> = [
  { status: 'SENT', label: 'Sent', detail: 'Accepted by the email provider' },
  { status: 'BOUNCED', label: 'Bounced', detail: 'Provider reported a bounce' },
  { status: 'COMPLAINED', label: 'Complained', detail: 'Recipient marked as spam' },
  { status: 'FAILED', label: 'Failed', detail: 'Delivery error recorded' },
  { status: 'QUEUED', label: 'Queued', detail: 'Waiting for send worker' },
  { status: 'SKIPPED', label: 'Skipped', detail: 'Suppressed before sending' },
];

const TABS: Array<{ id: AnalyticsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'campaigns', label: 'Campaigns', icon: Activity },
  { id: 'domains', label: 'Domains', icon: Globe },
  { id: 'logs', label: 'Send Logs', icon: FileText },
];

function toDateInputValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function defaultCustomDates(): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86400_000);
  return {
    from: toDateInputValue(from),
    to: toDateInputValue(to),
  };
}

function formatFreshnessTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never synced';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function resolveTimeBoundsForQuery(
  range: AnalyticsRange,
  customFrom: string,
  customTo: string,
): { fromIso: string; toIso: string } | null {
  if (range === 'custom') {
    if (!customFrom || !customTo) return null;
    const fromDate = new Date(`${customFrom}T00:00:00.000Z`);
    const toDate = new Date(`${customTo}T23:59:59.999Z`);
    if (
      Number.isNaN(fromDate.getTime()) ||
      Number.isNaN(toDate.getTime()) ||
      fromDate.getTime() >= toDate.getTime()
    ) {
      return null;
    }
    return { fromIso: fromDate.toISOString(), toIso: toDate.toISOString() };
  }

  const now = new Date();
  const hoursMap: Record<Exclude<AnalyticsRange, 'custom'>, number> = {
    '24h': 24,
    '7d': 7 * 24,
    '30d': 30 * 24,
    '90d': 90 * 24,
  };
  const start = new Date(now.getTime() - hoursMap[range] * 3600_000);
  return { fromIso: start.toISOString(), toIso: now.toISOString() };
}

export const AnalyticsPage: React.FC<{
  initialTab?: AnalyticsTab;
  onNavigateAutopilot?: () => void;
}> = ({ initialTab = 'overview', onNavigateAutopilot }) => {
  const defaults = useMemo(() => defaultCustomDates(), []);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>(initialTab);
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [customFrom, setCustomFrom] = useState(defaults.from);
  const [customTo, setCustomTo] = useState(defaults.to);
  const [campaignId, setCampaignId] = useState('');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [payload, setPayload] = useState<AnalyzeDashboardPayload | null>(null);
  const [executive, setExecutive] = useState<ExecutiveSummaryPayload | null>(null);
  const [executiveNotice, setExecutiveNotice] = useState<string | null>(null);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [inspectedCampaign, setInspectedCampaign] = useState<EnrichedCampaignRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);

  // Send Logs tab state
  const [logsPage, setLogsPage] = useState(1);
  const [logsPageSize, setLogsPageSize] = useState<PageSizeOption>(10);
  const [logStatus, setLogStatus] = useState<string>('');
  const [logSearch, setLogSearch] = useState('');
  const [debouncedLogSearch, setDebouncedLogSearch] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsData, setLogsData] = useState<{
    sendLogs: SendLog[];
    hasMore: boolean;
    total?: number;
  } | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedLogSearch(logSearch.trim());
      setLogsPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [logSearch]);

  useEffect(() => {
    if (!actionsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActionsOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setActionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [actionsOpen]);

  const switchTab = useCallback((tab: AnalyticsTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const nextUrl = buildAnalyticsPath(tab, window.location.search);
      window.history.replaceState(null, '', nextUrl);
    }
  }, []);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      const bounds = resolveTimeBoundsForQuery(range, customFrom, customTo);
      if (range === 'custom' && !bounds) {
        setError('Custom range requires a valid start date earlier than the end date.');
        return;
      }

      const id = ++requestIdRef.current;
      if (!silent) setLoading(true);
      setError(null);
      setExecutiveNotice(null);

      try {
        const params = new URLSearchParams({ range });
        if (range === 'custom' && bounds) {
          params.set('from', bounds.fromIso);
          params.set('to', bounds.toIso);
        }
        if (campaignId) params.set('campaignId', campaignId);

        const [analytics, campaignResponse, executiveResult] = await Promise.all([
          apiRequest<AnalyzeDashboardPayload>(`/api/reports/analytics?${params.toString()}`),
          apiRequest<{ campaigns: Campaign[] }>('/api/campaigns'),
          apiRequest<ExecutiveSummaryPayload>(`/api/reports/executive-summary?${params.toString()}`)
            .then((data) => ({ data, unavailable: false as const }))
            .catch((err) => {
              if (err instanceof ApiError && err.status === 404) {
                return { data: null, unavailable: true as const };
              }
              return { data: null, unavailable: false as const };
            }),
        ]);

        if (id !== requestIdRef.current) return;
        setPayload(analytics);
        setCampaigns(campaignResponse.campaigns);
        setExecutive(executiveResult.data);
        if (executiveResult.unavailable) {
          setExecutiveNotice(
            'Executive Summary endpoint (/api/reports/executive-summary) is not active on the connected backend yet. Core analytics remain available—restart or redeploy the backend server to enable Executive Summary cards.',
          );
        }
      } catch (err) {
        if (id !== requestIdRef.current) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load analytics.');
      } finally {
        if (id === requestIdRef.current) setLoading(false);
      }
    },
    [range, customFrom, customTo, campaignId],
  );

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const loadLogs = useCallback(async () => {
    if (activeTab !== 'logs') return;
    const bounds = resolveTimeBoundsForQuery(range, customFrom, customTo);
    if (range === 'custom' && !bounds) return;

    setLogsLoading(true);
    setLogsError(null);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        limit: String(logsPageSize),
      });
      if (campaignId) params.set('campaignId', campaignId);
      if (logStatus) params.set('status', logStatus);
      if (debouncedLogSearch) params.set('search', debouncedLogSearch);
      if (bounds) {
        params.set('from', bounds.fromIso);
        params.set('to', bounds.toIso);
      }
      const res = await apiRequest<{
        sendLogs: SendLog[];
        hasMore: boolean;
        total?: number;
      }>(`/api/analyze/logs?${params.toString()}`);
      setLogsData(res);
    } catch (err) {
      setLogsError(err instanceof ApiError ? err.message : 'Unable to load send logs.');
    } finally {
      setLogsLoading(false);
    }
  }, [activeTab, range, customFrom, customTo, logsPage, logsPageSize, campaignId, logStatus, debouncedLogSearch]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleSync = async () => {
    setActionsOpen(false);
    setSyncing(true);
    setStatusMessage(null);
    setError(null);
    try {
      const result = await apiRequest<{
        synced: number;
        created?: number;
        updated: number;
        totalCost: number;
        currency: string;
        errors?: string[];
        accountBalance?: {
          balance: number;
          currency: string;
        };
      }>('/api/reports/sync', {
        method: 'POST',
        body: JSON.stringify(campaignId ? { campaignId } : {}),
      });

      const balanceText = result.accountBalance
        ? ` Account balance: ${result.accountBalance.currency} ${result.accountBalance.balance.toFixed(2)}.`
        : '';
      const warningText =
        result.errors && result.errors.length > 0 ? ` (${result.errors[0]})` : '';
      setStatusMessage(
        `Synced ${result.synced} provider records (${result.currency} ${result.totalCost.toFixed(2)}).${balanceText}${warningText}`,
      );
      await loadAnalytics(true);
      if (activeTab === 'logs') await loadLogs();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Provider sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    setActionsOpen(false);
    setExporting(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (campaignId) params.set('campaignId', campaignId);
      const qs = params.toString();
      await downloadCsv('/api/reports/export' + (qs ? `?${qs}` : ''));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not export CSV report.');
    } finally {
      setExporting(false);
    }
  };

  const selectedCampaignLabel = useMemo(() => {
    if (!campaignId) return 'All Campaigns + Direct API';
    return campaigns.find((c) => c.id === campaignId)?.name ?? 'Selected Campaign';
  }, [campaignId, campaigns]);

  return (
    <div className="space-y-5">
      {/* Unified Header */}
      <header className="relative z-30 flex flex-col gap-3 overflow-visible rounded-2xl border border-white/85 bg-white/80 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Analytics
            </h1>
            <span className="max-w-full truncate rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200/80">
              {selectedCampaignLabel}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1" title="When this analytics view was computed">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              Last updated: <strong className="font-medium text-slate-700">{formatFreshnessTimestamp(payload?.freshness?.computedAt)}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span title="Last provider cost & delivery sync timestamp">
              Provider synced: <strong className="font-medium text-slate-700">{formatFreshnessTimestamp(payload?.freshness?.lastSyncedAt)}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Shared Timeframe Picker */}
          <div
            className="inline-flex min-h-9 flex-wrap items-center rounded-xl border border-slate-200/90 bg-white/95 px-1 py-0.5 shadow-xs"
            role="group"
            aria-label="Analytics timeframe"
          >
            <Calendar className="ml-2 mr-1 h-3.5 w-3.5 shrink-0 text-slate-400" />
            {PRESET_RANGES.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setRange(opt.value);
                  setLogsPage(1);
                }}
                className={`h-7 rounded-lg px-2.5 text-xs font-medium transition ${
                  range === opt.value
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setRange('custom');
                setLogsPage(1);
              }}
              className={`h-7 rounded-lg px-2.5 text-xs font-medium transition ${
                range === 'custom'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Custom
            </button>
          </div>

          {/* Shared Campaign Scope Filter */}
          <div className="relative inline-flex items-center">
            <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <select
              aria-label="Filter by campaign"
              value={campaignId}
              onChange={(e) => {
                setCampaignId(e.target.value);
                setLogsPage(1);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.blur();
              }}
              className="h-9 min-w-[180px] max-w-[230px] appearance-none rounded-xl border border-slate-200/90 bg-white/95 pl-8 pr-8 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <option value="">All Campaigns + API</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
          </div>

          {/* Overflow Actions Menu */}
          <div className="relative" ref={actionsRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              aria-label="Analytics actions"
              onClick={() => setActionsOpen((prev) => !prev)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 text-xs font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <MoreHorizontal className="h-4 w-4" />
              <span>Actions</span>
              <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${actionsOpen ? 'rotate-180' : ''}`} />
            </button>

            {actionsOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/15"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={syncing}
                  onClick={handleSync}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-teal-600 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing Cost & Events…' : 'Sync Cost & Events'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={exporting}
                  onClick={handleExport}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-indigo-600" />
                  {exporting ? 'Exporting CSV…' : 'Export CSV Report'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!payload || !executive}
                  onClick={() => {
                    setActionsOpen(false);
                    setSnapshotOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5 text-slate-700" />
                  Export Executive Snapshot
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActionsOpen(false);
                    void loadAnalytics();
                    if (activeTab === 'logs') void loadLogs();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-slate-500" />
                  Refresh View
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Custom Date Range Controls (when Custom is active) */}
      {range === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white/80 px-4 py-2.5 text-xs shadow-xs">
          <span className="font-semibold text-slate-700">Custom Range (UTC):</span>
          <label className="flex items-center gap-1.5 text-slate-600">
            From
            <input
              type="date"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => {
                setCustomFrom(e.target.value);
                setLogsPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-600">
            To
            <input
              type="date"
              value={customTo}
              min={customFrom || undefined}
              onChange={(e) => {
                setCustomTo(e.target.value);
                setLogsPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800"
            />
          </label>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav aria-label="Analytics sections" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-white/70 text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Banners */}
      {statusMessage && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {statusMessage}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-2.5 text-xs font-medium text-rose-900">
          {error}
        </div>
      )}
      {executiveNotice && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>{executiveNotice}</div>
        </div>
      )}
      {payload?.dataQuality?.usesAcceptedFallback && payload.dataQuality.fallbackReason && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <strong>Delivery Webhook Tracking Fallback Active:</strong>{' '}
            {payload.dataQuality.fallbackReason}
          </div>
        </div>
      )}

      {/* Main Content by Tab */}
      {activeTab === 'logs' ? (
        <section className="space-y-4 rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs font-medium text-slate-600">
                Status
                <div className="relative inline-flex items-center">
                  <select
                    value={logStatus}
                    onChange={(e) => {
                      setLogStatus(e.target.value);
                      setLogsPage(1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') e.currentTarget.blur();
                    }}
                    className="h-9 min-w-[140px] appearance-none rounded-xl border border-slate-200 bg-white pl-3 pr-8 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  >
                    <option value="">All statuses</option>
                    {LOG_OUTCOMES.map((o) => (
                      <option key={o.status} value={o.status}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
                </div>
              </label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">
                Recipient Email
                <input
                  type="search"
                  maxLength={254}
                  placeholder="Search recipient email…"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  className="h-9 w-full min-w-[210px] sm:w-64 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-indigo-600" />
                {exporting ? 'Exporting…' : 'Export CSV'}
              </button>
              <button
                type="button"
                onClick={() => void loadLogs()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {logsError && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {logsError}
            </p>
          )}

          {logsLoading && !logsData ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading send logs…</div>
          ) : logsData?.sendLogs?.length ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-xs">
                <caption className="px-4 py-2.5 text-left text-[11px] text-slate-500">
                  Page {logsPage} · Filtered to selected timeframe &amp; campaign · Newest first
                </caption>
                <thead className="border-y border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Recipient</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5">Provider</th>
                    <th scope="col" className="px-4 py-2.5">Attempts</th>
                    <th scope="col" className="px-4 py-2.5">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logsData.sendLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{log.recipientEmail}</div>
                        {log.campaign?.name && (
                          <div className="text-[11px] text-slate-500">{log.campaign.name}</div>
                        )}
                        {log.sandboxRerouted && (
                          <span className="mt-0.5 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            Sandbox
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge value={log.status} />
                        {log.lastError && (
                          <p className="mt-1 max-w-md break-words text-[11px] text-slate-600">
                            {log.lastError}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{log.provider ?? '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-700">{log.attempts}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                        {new Date(log.updatedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-xs text-slate-500">
              No send logs match the selected timeframe and filters.
            </div>
          )}

          {logsData && (
            <PaginationFooter
              currentPage={logsPage}
              pageSize={logsPageSize}
              totalItems={
                logsData.total ??
                (logsPage - 1) * logsPageSize + logsData.sendLogs.length + (logsData.hasMore ? 1 : 0)
              }
              itemCountOnPage={logsData.sendLogs.length}
              itemLabel="logs"
              onPageChange={(next) => setLogsPage(next)}
              onPageSizeChange={(nextSize) => {
                setLogsPageSize(nextSize);
                setLogsPage(1);
              }}
            />
          )}
        </section>
      ) : loading && !payload ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-white/80 bg-white/60"
            />
          ))}
        </div>
      ) : !payload ? null : activeTab === 'overview' ? (
        <div className="space-y-5">
          {executive && (
            <>
              <ExecutiveSummaryCards
                summary={executive}
                onAlertAction={(alert: ExecutiveAlert) => {
                  if (alert.campaignId) {
                    setCampaignId(alert.campaignId);
                    setLogsPage(1);
                  }
                  if (alert.actionTab === 'autopilot') {
                    onNavigateAutopilot?.();
                  } else if (alert.actionTab) {
                    switchTab(alert.actionTab);
                  }
                }}
              />

              <ExecutiveBreakerAndBudgetRow
                breakerHealth={executive.breakerHealth}
                budgetPace={executive.budgetPace}
                onNavigateAutopilot={onNavigateAutopilot}
              />
            </>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <DeliveryOverTimeChart
              series={payload.series}
              bucketUnit={payload.bucketUnit}
              range={payload.range}
            />
            <div className="flex flex-col gap-4 lg:col-span-4">
              <DomainHealthOverviewCard
                domains={payload.senderDomains}
                flaggedDomains={executive?.domainHighlights.flaggedDomains}
                onViewAll={() => switchTab('domains')}
              />
              <CostAndHealthBentoCard
                summary={payload.summary}
                filteredByCampaign={Boolean(campaignId)}
              />
            </div>
          </div>

          {executive && (
            <>
              <RisksAndOpportunitiesCard
                alerts={executive.alerts}
                onAlertAction={(alert: ExecutiveAlert) => {
                  if (alert.campaignId) {
                    setCampaignId(alert.campaignId);
                    setLogsPage(1);
                  }
                  if (alert.actionTab === 'autopilot') {
                    onNavigateAutopilot?.();
                  } else if (alert.actionTab) {
                    switchTab(alert.actionTab);
                  }
                }}
              />

              <ListGrowthTrendCard listGrowth={executive.listGrowth} />
            </>
          )}
        </div>
      ) : activeTab === 'campaigns' ? (
        <CampaignsPerformanceTab
          rows={payload.performanceTable.rows}
          campaigns={campaigns}
          currency={payload.summary.currency}
          usesAcceptedFallback={payload.dataQuality.usesAcceptedFallback}
          selectedCampaignId={inspectedCampaign?.id ?? (campaignId || null)}
          onInspectCampaign={(row) => setInspectedCampaign(row)}
        />
      ) : (
        <FullDomainsTable domains={payload.senderDomains} />
      )}

      <CampaignDetailDrawer
        campaign={inspectedCampaign}
        usesAcceptedFallback={payload?.dataQuality.usesAcceptedFallback ?? false}
        onClose={() => setInspectedCampaign(null)}
        onViewSendLogs={(id) => {
          setInspectedCampaign(null);
          setCampaignId(id);
          setLogsPage(1);
          switchTab('logs');
        }}
      />

      {payload && executive && (
        <ExecutiveSnapshotPrintModal
          open={snapshotOpen}
          onClose={() => setSnapshotOpen(false)}
          dashboard={payload}
          executive={executive}
          campaignScopeLabel={selectedCampaignLabel}
        />
      )}
    </div>
  );
};
