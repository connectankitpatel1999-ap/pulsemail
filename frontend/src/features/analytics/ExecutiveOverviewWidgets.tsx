import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  Globe,
  HeartPulse,
  Info,
  MailCheck,
  MousePointerClick,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AnalyticsRange,
  AnalyzeDashboardPayload,
  KpiMetric,
  PerformanceRow,
  SenderDomainMetric,
} from '../../components/AnalyzeBentoWidgets';

export interface HealthScoreComponent {
  key: 'delivery' | 'complaint' | 'bounce' | 'engagement';
  label: string;
  weightPct: number;
  rawValue: number;
  rawDisplay: string;
  subScore: number;
  weightedContribution: number;
}

export interface ExecutiveHealthScore {
  score: number | null;
  status: 'excellent' | 'good' | 'watch' | 'critical' | 'insufficient_data';
  label: string;
  sampleSize: number;
  minSampleRequired: number;
  deliveryWebhookAvailable: boolean;
  explanation: string;
  components: HealthScoreComponent[];
}

export interface ExecutiveAlert {
  id: string;
  kind: 'risk' | 'opportunity';
  severity: 'critical' | 'warning' | 'positive';
  title: string;
  detail: string;
  metricLabel: string;
  actionTab?: 'campaigns' | 'domains' | 'logs' | 'autopilot';
  campaignId?: string;
}

export interface FlaggedDomainSummary extends SenderDomainMetric {
  flagReasons: string[];
}

export interface RankedCampaignSummary extends PerformanceRow {
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
  complaintRate: number;
  score: number;
}

export interface ExecutiveBreakerHealth {
  score: number;
  label: 'Excellent' | 'Good' | 'Watch' | 'Paused';
  tripped: boolean;
  reason: string | null;
  bounceRate: number;
  complaintRate: number;
  bounceThreshold: number;
  complaintThreshold: number;
  providerBalance: number | null;
  minBalanceThreshold: number;
  currency: string;
  totalSentInWindow: number;
  minSample: number;
  plainExplanation: string;
}

export interface ListGrowthSummary {
  available: boolean;
  auditNote: string;
  weeklySeries: Array<{
    weekStart: string;
    label: string;
    newContacts: number;
    newSuppressions: number;
    netGrowth: number;
  }>;
  totals: {
    newContacts: number;
    newSuppressions: number;
    netGrowth: number;
  };
}

export interface MonthlyBudgetPace {
  monthlyBudget: number;
  currentMonthSpend: number;
  projectedMonthSpend: number;
  pacePct: number;
  daysElapsed: number;
  daysInMonth: number;
  currency: string;
  status: 'on_track' | 'elevated' | 'over_budget';
}

export interface ExecutiveSummaryPayload {
  range: AnalyticsRange;
  campaignId: string | null;
  freshness: AnalyzeDashboardPayload['freshness'];
  dataQuality: AnalyzeDashboardPayload['dataQuality'];
  window: AnalyzeDashboardPayload['window'];
  thresholds: {
    maxComplaintRatePct: number;
    maxBounceRatePct: number;
    minDeliveryRatePct: number;
    minVolumeForScore: number;
  };
  healthScore: ExecutiveHealthScore;
  headlineKpis: {
    deliveryRate: KpiMetric;
    engagement: {
      openRate: KpiMetric;
      clickRate: KpiMetric;
    };
    volumeAndCost: {
      totalSent: KpiMetric;
      totalCost: number;
      costPerEmail: number;
      currency: string;
    };
  };
  topRisk: ExecutiveAlert | null;
  alerts: ExecutiveAlert[];
  domainHighlights: {
    topDomains: SenderDomainMetric[];
    flaggedDomains: FlaggedDomainSummary[];
    totalDomains: number;
  };
  campaignHighlights: {
    topCampaigns: RankedCampaignSummary[];
    bottomCampaigns: RankedCampaignSummary[];
    totalCampaigns: number;
  };
  breakerHealth: ExecutiveBreakerHealth | null;
  listGrowth: ListGrowthSummary;
  budgetPace: MonthlyBudgetPace | null;
}

const SCORE_TONE = {
  excellent: {
    badge: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    ring: 'text-emerald-600',
    bar: 'bg-emerald-500',
  },
  good: {
    badge: 'bg-teal-50 text-teal-800 ring-teal-200',
    ring: 'text-teal-600',
    bar: 'bg-teal-500',
  },
  watch: {
    badge: 'bg-amber-50 text-amber-800 ring-amber-200',
    ring: 'text-amber-600',
    bar: 'bg-amber-500',
  },
  critical: {
    badge: 'bg-rose-50 text-rose-800 ring-rose-200',
    ring: 'text-rose-600',
    bar: 'bg-rose-500',
  },
  insufficient_data: {
    badge: 'bg-slate-100 text-slate-600 ring-slate-200',
    ring: 'text-slate-400',
    bar: 'bg-slate-300',
  },
} as const;

function renderDeltaPill(metric: KpiMetric) {
  if (!metric.hasPreviousData || metric.delta === null) {
    return (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
        No prior data
      </span>
    );
  }
  const positive = metric.sentiment === 'positive';
  const negative = metric.sentiment === 'negative';
  const tone = positive
    ? 'bg-emerald-50 text-emerald-700'
    : negative
      ? 'bg-rose-50 text-rose-700'
      : 'bg-slate-100 text-slate-600';
  const Icon = metric.direction === 'down' ? ArrowDownRight : ArrowUpRight;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${tone}`}>
      <Icon className="h-3 w-3" />
      {metric.delta > 0 ? '+' : ''}
      {metric.unit === 'percent' ? `${metric.delta.toFixed(1)}pp` : metric.delta.toLocaleString()}
    </span>
  );
}

export const ExecutiveSummaryCards: React.FC<{
  summary: ExecutiveSummaryPayload;
  onAlertAction?: (alert: ExecutiveAlert) => void;
}> = ({ summary, onAlertAction }) => {
  const [showBreakdown, setShowBreakdown] = useState(false);
  const { healthScore, headlineKpis, topRisk } = summary;
  const tone = SCORE_TONE[healthScore.status];

  return (
    <section aria-label="Executive Summary" className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
      {/* 1. Deliverability Health Score */}
      <article className="relative flex flex-col justify-between rounded-2xl border border-white/85 bg-white/85 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
              <HeartPulse className="h-4 w-4" />
            </span>
            <div>
              <span className="text-xs font-semibold text-slate-700">Deliverability Health</span>
              <span className="block text-[10px] text-slate-400">
                Weighted 40/30/20/10 score
              </span>
            </div>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${tone.badge}`}>
            {healthScore.label}
          </span>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          {healthScore.score === null ? (
            <div className="text-lg font-bold text-slate-500">Insufficient data</div>
          ) : (
            <div className={`text-3xl font-bold tracking-tight tabular-nums ${tone.ring}`}>
              {healthScore.score}
              <span className="text-sm font-medium text-slate-400"> / 100</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowBreakdown((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
          >
            <Info className="h-3 w-3" />
            {showBreakdown ? 'Hide formula' : 'Breakdown'}
          </button>
        </div>

        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          {healthScore.explanation}
        </p>

        {showBreakdown && (
          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5 text-[11px]">
            {healthScore.components.map((comp) => (
              <div key={comp.key} className="flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  {comp.label} ({comp.weightPct}%)
                </span>
                <span className="font-medium text-slate-800 tabular-nums">
                  {comp.rawDisplay} → +{comp.weightedContribution.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        )}
      </article>

      {/* 2. Headline Delivery Rate + Volume */}
      <article className="flex flex-col justify-between rounded-2xl border border-white/85 bg-white/85 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200/70">
              <MailCheck className="h-4 w-4" />
            </span>
            <div>
              <span className="text-xs font-semibold text-slate-700">Delivery Rate</span>
              <span className="block text-[10px] text-slate-400">Delivered ÷ Sent</span>
            </div>
          </div>
          {renderDeltaPill(headlineKpis.deliveryRate)}
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {headlineKpis.deliveryRate.value.toFixed(1)}%
          </div>
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            {(headlineKpis.deliveryRate.numerator ?? 0).toLocaleString()} /{' '}
            {(headlineKpis.deliveryRate.denominator ?? 0).toLocaleString()} sent
          </span>
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-600 tabular-nums">
          <span>
            Volume: <strong>{headlineKpis.volumeAndCost.totalSent.value.toLocaleString()}</strong>
          </span>
          <span>
            Spend:{' '}
            <strong>
              {headlineKpis.volumeAndCost.currency} {headlineKpis.volumeAndCost.totalCost.toFixed(2)}
            </strong>
          </span>
        </div>
      </article>

      {/* 3. Headline Engagement */}
      <article className="flex flex-col justify-between rounded-2xl border border-white/85 bg-white/85 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-50 text-violet-700 ring-1 ring-violet-200/70">
              <MousePointerClick className="h-4 w-4" />
            </span>
            <div>
              <span className="text-xs font-semibold text-slate-700">Engagement</span>
              <span className="block text-[10px] text-slate-400">
                {headlineKpis.engagement.openRate.usesFallbackDenominator
                  ? 'Fallback: Accepted denominator'
                  : 'Opens & Clicks ÷ Delivered'}
              </span>
            </div>
          </div>
          {renderDeltaPill(headlineKpis.engagement.openRate)}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 tabular-nums">
          <div>
            <span className="text-[11px] text-slate-500">Open Rate</span>
            <div className="text-2xl font-bold text-slate-900">
              {headlineKpis.engagement.openRate.value.toFixed(1)}%
            </div>
          </div>
          <div>
            <span className="text-[11px] text-slate-500">Click Rate</span>
            <div className="text-2xl font-bold text-slate-900">
              {headlineKpis.engagement.clickRate.value.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
          <span>Click delta:</span>
          {renderDeltaPill(headlineKpis.engagement.clickRate)}
        </div>
      </article>

      {/* 4. Top Risk Alert */}
      <article
        className={`flex flex-col justify-between rounded-2xl border p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl ${
          topRisk
            ? topRisk.severity === 'critical'
              ? 'border-rose-200 bg-rose-50/75'
              : 'border-amber-200 bg-amber-50/75'
            : 'border-emerald-200 bg-emerald-50/70'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                topRisk
                  ? topRisk.severity === 'critical'
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {topRisk ? <ShieldAlert className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            </span>
            <span className="text-xs font-semibold text-slate-800">Top Alert</span>
          </div>
          {topRisk && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                topRisk.severity === 'critical'
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {topRisk.metricLabel}
            </span>
          )}
        </div>

        {topRisk ? (
          <>
            <div className="mt-2.5">
              <div className="text-xs font-bold text-slate-900">{topRisk.title}</div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-700">
                {topRisk.detail}
              </p>
            </div>
            {topRisk.actionTab && onAlertAction && (
              <button
                type="button"
                onClick={() => onAlertAction(topRisk)}
                className="mt-2 self-start text-[11px] font-semibold text-slate-900 underline decoration-slate-400 underline-offset-2 hover:text-indigo-700"
              >
                Inspect issue →
              </button>
            )}
          </>
        ) : (
          <div className="mt-2.5">
            <div className="text-sm font-bold text-emerald-900">All Thresholds Safe</div>
            <p className="mt-1 text-[11px] leading-relaxed text-emerald-800">
              Complaints ≤ {summary.thresholds.maxComplaintRatePct}% and bounces ≤{' '}
              {summary.thresholds.maxBounceRatePct}%. No deliverability risks flagged.
            </p>
          </div>
        )}
      </article>
    </section>
  );
};

export const ExecutiveBreakerAndBudgetRow: React.FC<{
  breakerHealth: ExecutiveBreakerHealth | null;
  budgetPace: MonthlyBudgetPace | null;
  onNavigateAutopilot?: () => void;
}> = ({ breakerHealth, budgetPace, onNavigateAutopilot }) => {
  if (!breakerHealth && !budgetPace) return null;

  return (
    <div className={`grid grid-cols-1 gap-4 ${breakerHealth && budgetPace ? 'lg:grid-cols-12' : ''}`}>
      {breakerHealth && (
        <section
          className={`${budgetPace ? 'lg:col-span-7' : ''} rounded-2xl border p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl ${
            breakerHealth.tripped
              ? 'border-rose-200 bg-rose-50/70'
              : 'border-white/85 bg-white/80'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                  breakerHealth.tripped
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                }`}
              >
                {breakerHealth.tripped ? (
                  <ShieldAlert className="h-4 w-4" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Autopilot Circuit Breaker
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      breakerHealth.tripped
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {breakerHealth.label} · {breakerHealth.score}/100
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{breakerHealth.plainExplanation}</p>
              </div>
            </div>

            {onNavigateAutopilot && (
              <button
                type="button"
                onClick={onNavigateAutopilot}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Autopilot Settings →
              </button>
            )}
          </div>
        </section>
      )}

      {/* Optional Monthly Budget Pace — rendered ONLY when configured in Admin Settings */}
      {budgetPace && (
        <section
          className={`${breakerHealth ? 'lg:col-span-5' : ''} rounded-2xl border border-white/85 bg-white/80 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/70">
                <Wallet className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Monthly Budget Pace</h2>
                <p className="text-[11px] text-slate-500">
                  Day {budgetPace.daysElapsed} of {budgetPace.daysInMonth} · Configured in Admin Settings
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                budgetPace.status === 'over_budget'
                  ? 'bg-rose-100 text-rose-800'
                  : budgetPace.status === 'elevated'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {budgetPace.pacePct.toFixed(1)}% used
            </span>
          </div>

          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full ${
                budgetPace.status === 'over_budget'
                  ? 'bg-rose-500'
                  : budgetPace.status === 'elevated'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(3, budgetPace.pacePct))}%` }}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
            <span>
              Spent:{' '}
              <strong>
                {budgetPace.currency} {budgetPace.currentMonthSpend.toFixed(2)}
              </strong>{' '}
              / {budgetPace.currency} {budgetPace.monthlyBudget.toFixed(2)}
            </span>
            <span>
              Projected month:{' '}
              <strong>
                {budgetPace.currency} {budgetPace.projectedMonthSpend.toFixed(2)}
              </strong>
            </span>
          </div>
        </section>
      )}
    </div>
  );
};

export const DomainHealthOverviewCard: React.FC<{
  domains: SenderDomainMetric[];
  flaggedDomains?: FlaggedDomainSummary[];
  onViewAll: () => void;
}> = ({ domains, flaggedDomains = [], onViewAll }) => {
  const topDomains = domains.slice(0, 3);
  const flaggedMap = new Map(flaggedDomains.map((f) => [f.domain, f.flagReasons]));

  return (
    <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
            <Globe className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Domain Health</h2>
            <p className="text-[11px] text-slate-500">
              {flaggedDomains.length > 0
                ? `${flaggedDomains.length} domain(s) flagged · Top ${topDomains.length} by volume`
                : 'Performance & reputation by sending domain'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
            {domains.length} {domains.length === 1 ? 'domain' : 'domains'}
          </span>
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-semibold text-teal-700 hover:text-teal-800"
          >
            View all →
          </button>
        </div>
      </header>

      {flaggedDomains.length > 0 && (
        <div className="mt-3 space-y-1.5 rounded-xl border border-rose-200/80 bg-rose-50/60 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-700">
            Flagged Domains
          </div>
          {flaggedDomains.slice(0, 2).map((dom) => (
            <div key={`flag-${dom.domain}`} className="flex items-start justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-mono font-semibold text-slate-900">{dom.domain}</div>
                <div className="text-[11px] text-rose-700">{dom.flagReasons.join(' · ')}</div>
              </div>
              <span className="shrink-0 tabular-nums text-[11px] font-medium text-slate-600">
                {dom.totalSent.toLocaleString()} sent
              </span>
            </div>
          ))}
        </div>
      )}

      {topDomains.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
          No outbound sends recorded in this timeframe.
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {topDomains.map((dom) => {
            const flags = flaggedMap.get(dom.domain);
            const widthPct = dom.totalSent > 0 ? Math.min(100, Math.max(0, dom.deliveryRate)) : 0;
            return (
              <div
                key={dom.domain}
                className="rounded-xl border border-slate-200/80 bg-white/85 p-3 transition hover:border-teal-300/80"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-semibold text-slate-900">
                      {dom.domain}
                    </span>
                    {flags && flags.length > 0 && (
                      <span
                        title={flags.join(' · ')}
                        className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200"
                      >
                        Flagged
                      </span>
                    )}
                  </div>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 tabular-nums">
                    {dom.deliveryRate.toFixed(1)}% delivered
                  </span>
                </div>

                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-teal-600 transition-all"
                    style={{ width: `${widthPct}%` }}
                  />
                </div>

                <div className="mt-2 grid grid-cols-4 gap-2 text-[11px] tabular-nums">
                  <div className="min-w-0">
                    <span className="block text-slate-400">Sent</span>
                    <strong className="text-slate-800">{dom.totalSent.toLocaleString()}</strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-slate-400">Delivered</span>
                    <strong className="text-teal-700">{dom.delivered.toLocaleString()}</strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-slate-400">Opens</span>
                    <strong className="text-slate-800">{dom.openRate.toFixed(1)}%</strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-slate-400">Cost</span>
                    <strong className="text-slate-800">
                      {dom.currency} {dom.cost.toFixed(2)}
                    </strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const DomainAndCampaignHighlightsRow: React.FC<{
  domainHighlights: ExecutiveSummaryPayload['domainHighlights'];
  campaignHighlights: ExecutiveSummaryPayload['campaignHighlights'];
  onViewAllDomains: () => void;
  onViewAllCampaigns: () => void;
  onSelectCampaign?: (campaignId: string) => void;
}> = ({
  domainHighlights,
  campaignHighlights,
  onViewAllDomains,
  onViewAllCampaigns,
  onSelectCampaign,
}) => {
  const [campaignMode, setCampaignMode] = useState<'top' | 'bottom'>('top');
  const shownCampaigns =
    campaignMode === 'top'
      ? campaignHighlights.topCampaigns
      : campaignHighlights.bottomCampaigns;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Top 3 + Flagged Domains */}
      <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl lg:col-span-5">
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/70">
              <Globe className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Top 3 &amp; Flagged Domains</h2>
              <p className="text-[11px] text-slate-500">
                {domainHighlights.flaggedDomains.length > 0
                  ? `${domainHighlights.flaggedDomains.length} flagged domain(s) need attention`
                  : 'All active sender domains healthy'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onViewAllDomains}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            View all ({domainHighlights.totalDomains}) →
          </button>
        </header>

        <div className="mt-4 space-y-2.5">
          {domainHighlights.flaggedDomains.length > 0 && (
            <div className="space-y-2 rounded-xl border border-rose-200/80 bg-rose-50/50 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">
                Flagged Domains
              </div>
              {domainHighlights.flaggedDomains.slice(0, 3).map((dom) => (
                <div key={`flag-${dom.domain}`} className="flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-mono font-semibold text-slate-900">{dom.domain}</div>
                    <div className="text-[11px] text-rose-700">{dom.flagReasons.join(' · ')}</div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[11px] font-medium text-slate-600">
                    {dom.totalSent.toLocaleString()} sent
                  </span>
                </div>
              ))}
            </div>
          )}

          {domainHighlights.topDomains.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
              No outbound domains recorded in this timeframe.
            </div>
          ) : (
            domainHighlights.topDomains.map((dom) => (
              <div
                key={dom.domain}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono font-semibold text-slate-900">{dom.domain}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                    {dom.totalSent.toLocaleString()} sent · {dom.openRate.toFixed(1)}% open
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
                  {dom.deliveryRate.toFixed(1)}% deliv.
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Top 5 / Bottom 5 Campaigns */}
      <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl lg:col-span-7">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
              <Flame className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Campaign Leaders &amp; Laggards</h2>
              <p className="text-[11px] text-slate-500">
                Top 5 vs Bottom 5 ranked by delivery, open, click, bounce &amp; complaint balance
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setCampaignMode('top')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  campaignMode === 'top' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Top 5
              </button>
              <button
                type="button"
                onClick={() => setCampaignMode('bottom')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  campaignMode === 'bottom' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Bottom 5
              </button>
            </div>
            <button
              type="button"
              onClick={onViewAllCampaigns}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              View all ({campaignHighlights.totalCampaigns}) →
            </button>
          </div>
        </header>

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/80">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-2">Campaign</th>
                <th className="px-3 py-2 text-right">Sent</th>
                <th className="px-3 py-2 text-right">Deliv %</th>
                <th className="px-3 py-2 text-right">Open %</th>
                <th className="px-3 py-2 text-right">Click %</th>
                <th className="px-3 py-2 text-right">Bounce %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
              {shownCampaigns.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-slate-500">
                    No campaign traffic recorded in this timeframe.
                  </td>
                </tr>
              ) : (
                shownCampaigns.map((camp) => (
                  <tr
                    key={`${campaignMode}-${camp.id}`}
                    onClick={() => onSelectCampaign?.(camp.id)}
                    className="cursor-pointer transition hover:bg-slate-50"
                  >
                    <td className="max-w-[200px] truncate px-3 py-2 font-medium text-slate-900">
                      {camp.name}
                    </td>
                    <td className="px-3 py-2 text-right">{camp.totalSent.toLocaleString()}</td>
                    <td className="px-3 py-2 text-right font-medium text-cyan-700">
                      {camp.deliveryRate.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-violet-700">
                      {camp.openRate.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-fuchsia-700">
                      {camp.clickRate.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-amber-700">
                      {camp.bounceRate.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export const RisksAndOpportunitiesCard: React.FC<{
  alerts: ExecutiveAlert[];
  onAlertAction?: (alert: ExecutiveAlert) => void;
}> = ({ alerts, onAlertAction }) => {
  return (
    <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/70">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Risks &amp; Opportunities</h2>
            <p className="text-[11px] text-slate-500">
              Deterministic threshold checks &amp; above-average campaign callouts
            </p>
          </div>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
          {alerts.length} {alerts.length === 1 ? 'insight' : 'insights'}
        </span>
      </header>

      {alerts.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
          No threshold alerts or campaign outliers triggered for this timeframe.
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {alerts.map((alert) => {
            const isRisk = alert.kind === 'risk';
            const cardStyle =
              alert.severity === 'critical'
                ? 'border-rose-200 bg-rose-50/60'
                : isRisk
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-emerald-200 bg-emerald-50/60';
            const pillStyle =
              alert.severity === 'critical'
                ? 'bg-rose-100 text-rose-800'
                : isRisk
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-800';
            return (
              <div key={alert.id} className={`flex flex-col justify-between rounded-xl border p-3.5 ${cardStyle}`}>
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      {isRisk ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                      ) : (
                        <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      )}
                      <span>{alert.title}</span>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${pillStyle}`}>
                      {alert.metricLabel}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{alert.detail}</p>
                </div>
                {alert.actionTab && onAlertAction && (
                  <button
                    type="button"
                    onClick={() => onAlertAction(alert)}
                    className="mt-2.5 self-start text-[11px] font-semibold text-slate-900 underline decoration-slate-400 underline-offset-2 hover:text-indigo-700"
                  >
                    Open {alert.actionTab} →
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const ListGrowthTrendCard: React.FC<{
  listGrowth: ListGrowthSummary;
}> = ({ listGrowth }) => {
  if (!listGrowth.available) return null;

  const series = listGrowth.weeklySeries;
  const maxVal = Math.max(
    1,
    ...series.map((w) => Math.max(w.newContacts, w.newSuppressions))
  );

  return (
    <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
            <Users className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold text-slate-900">List Growth &amp; Suppression Trend</h2>
              <span
                className="cursor-help text-slate-400 hover:text-slate-600"
                title={listGrowth.auditNote}
                aria-label="List growth audit note"
              >
                <Info className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Weekly unique contact additions vs new suppressions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 font-semibold text-teal-800">
            +{listGrowth.totals.newContacts.toLocaleString()} contacts
          </span>
          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700">
            -{listGrowth.totals.newSuppressions.toLocaleString()} suppressed
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-800">
            Net: {listGrowth.totals.netGrowth >= 0 ? '+' : ''}
            {listGrowth.totals.netGrowth.toLocaleString()}
          </span>
        </div>
      </header>

      {series.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
          No new contacts or suppressions recorded in this window.
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <div className="flex min-w-[420px] items-end gap-2 pt-4">
            {series.map((w) => {
              const cHeight = Math.round((w.newContacts / maxVal) * 84);
              const sHeight = Math.round((w.newSuppressions / maxVal) * 84);
              return (
                <div key={w.weekStart} className="flex flex-1 flex-col items-center gap-1">
                  <div className="flex h-24 items-end gap-1">
                    <div
                      title={`${w.label}: +${w.newContacts} new contacts`}
                      className="w-3 rounded-t bg-teal-500 transition-all"
                      style={{ height: `${w.newContacts > 0 ? Math.max(4, cHeight) : 0}px` }}
                    />
                    <div
                      title={`${w.label}: -${w.newSuppressions} suppressions`}
                      className="w-3 rounded-t bg-rose-400 transition-all"
                      style={{ height: `${w.newSuppressions > 0 ? Math.max(4, sHeight) : 0}px` }}
                    />
                  </div>
                  <span className="text-[10px] font-medium text-slate-500">{w.label}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-500" />
              New Contacts (deduplicated)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-rose-400" />
              New Suppressions
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
