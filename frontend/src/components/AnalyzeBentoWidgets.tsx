import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart2,
  CheckCircle2,
  Globe,
  Info,
  MailCheck,
  Minus,
  MousePointerClick,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  TrendingUp,
  UserMinus,
  Wallet,
} from 'lucide-react';
import { StatusBadge } from './StatusBadge';

export type AnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'custom';
export type EngagementDenominatorSource =
  | 'delivered'
  | 'accepted_fallback'
  | 'sent_fallback'
  | 'none';

export interface KpiMetric {
  key:
    | 'totalAccepted'
    | 'totalSent'
    | 'deliveryRate'
    | 'openRate'
    | 'clickRate'
    | 'unsubscribeRate'
    | 'complaintRate';
  label: string;
  unit: 'count' | 'percent';
  value: number;
  previous: number | null;
  delta: number | null;
  deltaPercent: number | null;
  hasPreviousData: boolean;
  direction: 'up' | 'down' | 'flat' | null;
  sentiment: 'positive' | 'negative' | 'neutral' | null;
  higherIsBetter: boolean;
  numerator?: number;
  denominator?: number;
  formula?: string;
  denominatorSource?: 'sent' | EngagementDenominatorSource;
  usesFallbackDenominator?: boolean;
}

export interface DeliveryTimeBucket {
  bucket: string;
  label: string;
  sent: number;
  accepted: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  unsubscribed: number;
  complained: number;
}

export interface SenderDomainMetric {
  domain: string;
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  deliveryRate: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  openRate: number;
  uniqueClicks: number;
  totalClicks: number;
  clickRate: number;
  unsubscribes: number;
  spamComplaints: number;
  cost: number;
  currency: string;
  usesAcceptedFallback: boolean;
  rateDenominatorSource: EngagementDenominatorSource;
}

export interface PerformanceRow {
  id: string;
  name: string;
  status: string;
  isDirectApi: boolean;
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  uniqueClicks: number;
  totalClicks: number;
  unsubscribes: number;
  spamComplaints: number;
  cost: number;
  currency: string;
}

export interface AnalyzeDashboardPayload {
  range: AnalyticsRange;
  bucketUnit: 'hour' | 'day';
  campaignId: string | null;
  freshness: {
    computedAt: string;
    lastSyncedAt: string | null;
  };
  dataQuality: {
    deliveryWebhookAvailable: boolean;
    usesAcceptedFallback: boolean;
    engagementDenominator: EngagementDenominatorSource;
    fallbackReason: string | null;
  };
  window: {
    start: string;
    end: string;
    previousStart: string;
    previousEnd: string;
  };
  kpis: {
    totalAccepted: KpiMetric;
    totalSent: KpiMetric;
    deliveryRate: KpiMetric;
    openRate: KpiMetric;
    clickRate: KpiMetric;
    unsubscribeRate: KpiMetric;
    complaintRate: KpiMetric;
  };
  series: DeliveryTimeBucket[];
  senderDomains: SenderDomainMetric[];
  performanceTable: {
    rows: PerformanceRow[];
    totals: Omit<PerformanceRow, 'id' | 'name' | 'status' | 'isDirectApi'>;
  };
  summary: {
    totalContacts: number;
    globalSuppressed: number;
    campaignSuppressed: number;
    recentSuppressed: number;
    queued: number;
    failed: number;
    skipped: number;
    totalCost: number;
    costPerEmail: number;
    currency: string;
    syncedMessages: number;
    unmatchedProviderMessages: number;
    unmatchedProviderCost: number;
    accountBalance: {
      balance: number;
      currency: string;
      syncedAt: string;
    } | null;
  };
}

const KPI_STYLE: Record<
  KpiMetric['key'],
  {
    icon: React.ComponentType<{ className?: string }>;
    accentBg: string;
    accentBar: string;
    ring: string;
  }
> = {
  totalAccepted: {
    icon: CheckCircle2,
    accentBg: 'from-teal-500/15 to-emerald-500/15 text-teal-700',
    accentBar: 'from-teal-500 to-emerald-500',
    ring: 'ring-teal-500/20',
  },
  totalSent: {
    icon: Send,
    accentBg: 'from-indigo-500/15 to-sky-500/15 text-indigo-700',
    accentBar: 'from-indigo-500 to-sky-500',
    ring: 'ring-indigo-500/20',
  },
  deliveryRate: {
    icon: MailCheck,
    accentBg: 'from-cyan-500/15 to-teal-500/15 text-cyan-700',
    accentBar: 'from-cyan-500 to-teal-500',
    ring: 'ring-cyan-500/20',
  },
  openRate: {
    icon: Activity,
    accentBg: 'from-violet-500/15 to-indigo-500/15 text-violet-700',
    accentBar: 'from-violet-500 to-indigo-500',
    ring: 'ring-violet-500/20',
  },
  clickRate: {
    icon: MousePointerClick,
    accentBg: 'from-fuchsia-500/15 to-purple-500/15 text-fuchsia-700',
    accentBar: 'from-fuchsia-500 to-purple-500',
    ring: 'ring-fuchsia-500/20',
  },
  unsubscribeRate: {
    icon: UserMinus,
    accentBg: 'from-amber-500/15 to-orange-500/15 text-amber-700',
    accentBar: 'from-amber-500 to-orange-500',
    ring: 'ring-amber-500/20',
  },
  complaintRate: {
    icon: ShieldAlert,
    accentBg: 'from-rose-500/15 to-red-500/15 text-rose-700',
    accentBar: 'from-rose-500 to-red-500',
    ring: 'ring-rose-500/20',
  },
};

function formatKpiValue(metric: KpiMetric): string {
  if (metric.unit === 'percent') {
    return `${metric.value.toFixed(1)}%`;
  }
  return metric.value.toLocaleString();
}

function formatPreviousValue(metric: KpiMetric): string {
  if (metric.previous === null) return 'No prior period data';
  if (metric.unit === 'percent') {
    return `Prev: ${metric.previous.toFixed(1)}%`;
  }
  return `Prev: ${metric.previous.toLocaleString()}`;
}

function formatDeltaLabel(metric: KpiMetric): string {
  if (!metric.hasPreviousData || metric.deltaPercent === null) return 'Baseline';
  const sign = metric.deltaPercent > 0 ? '+' : '';
  if (metric.unit === 'percent') {
    return `${sign}${metric.deltaPercent.toFixed(1)} pp`;
  }
  return `${sign}${metric.deltaPercent.toFixed(1)}%`;
}

const TrendBadge: React.FC<{ metric: KpiMetric }> = ({ metric }) => {
  if (!metric.hasPreviousData || metric.direction === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-slate-100/80 px-2 py-0.5 text-[11px] font-medium text-slate-600">
        Baseline
      </span>
    );
  }

  const tone =
    metric.sentiment === 'positive'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : metric.sentiment === 'negative'
      ? 'border-rose-200 bg-rose-50 text-rose-700'
      : 'border-slate-200 bg-slate-100 text-slate-600';

  const Icon =
    metric.direction === 'up'
      ? ArrowUpRight
      : metric.direction === 'down'
      ? ArrowDownRight
      : Minus;

  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${tone}`}
    >
      <Icon className="h-3 w-3" />
      {formatDeltaLabel(metric)}
    </span>
  );
};

export const KpiBentoGrid: React.FC<{ kpis: AnalyzeDashboardPayload['kpis'] }> = ({ kpis }) => {
  const volumeKpis: KpiMetric[] = [kpis.totalAccepted, kpis.totalSent, kpis.deliveryRate];
  const engagementKpis: KpiMetric[] = [
    kpis.openRate,
    kpis.clickRate,
    kpis.unsubscribeRate,
    kpis.complaintRate,
  ];

  const renderCard = (metric: KpiMetric, colSpanClass: string, featured = false) => {
    const style = KPI_STYLE[metric.key];
    const Icon = style.icon;
    return (
      <article
        key={metric.key}
        className={`${colSpanClass} group relative overflow-hidden rounded-2xl border border-white/85 bg-white/75 p-4 shadow-sm shadow-slate-900/5 backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br ${style.accentBg} ring-1 ${style.ring}`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-600">{metric.label}</span>
                {metric.formula && (
                  <span
                    className="group/tip relative inline-flex cursor-help items-center text-slate-400 hover:text-slate-600"
                    title={metric.formula}
                    aria-label={`${metric.label} formula: ${metric.formula}`}
                  >
                    <Info className="h-3.5 w-3.5" />
                    <span className="pointer-events-none invisible absolute left-0 top-full z-20 mt-1.5 w-52 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal text-white opacity-0 shadow-lg transition group-hover/tip:visible group-hover/tip:opacity-100">
                      {metric.formula}
                    </span>
                  </span>
                )}
              </div>
              {metric.usesFallbackDenominator && (
                <span
                  className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200"
                  title="Delivery webhook tracking unavailable; denominator uses Accepted/Sent fallback."
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  {metric.denominatorSource === 'accepted_fallback'
                    ? 'Fallback: Accepted'
                    : 'Fallback: Sent'}
                </span>
              )}
            </div>
          </div>
          <TrendBadge metric={metric} />
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div
            className={`${
              featured ? 'text-3xl' : 'text-2xl'
            } font-bold tracking-tight text-slate-900 tabular-nums`}
          >
            {formatKpiValue(metric)}
          </div>
          {metric.numerator !== undefined && metric.denominator !== undefined && (
            <span className="text-[11px] font-medium text-slate-500 tabular-nums">
              {metric.numerator.toLocaleString()} / {metric.denominator.toLocaleString()}
            </span>
          )}
        </div>

        {metric.unit === 'percent' && (
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${style.accentBar} transition-all duration-500`}
              style={{ width: `${Math.min(100, Math.max(metric.value > 0 ? 4 : 0, metric.value))}%` }}
            />
          </div>
        )}

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
          <span>{formatPreviousValue(metric)}</span>
          {metric.hasPreviousData && metric.delta !== null && (
            <span className="tabular-nums font-medium text-slate-600">
              {metric.delta > 0 ? '+' : ''}
              {metric.unit === 'percent' ? `${metric.delta.toFixed(1)}pp` : metric.delta.toLocaleString()}
            </span>
          )}
        </div>
      </article>
    );
  };

  return (
    <section aria-label="Key performance indicators" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-12">
      {volumeKpis.map((kpi) => renderCard(kpi, 'lg:col-span-4', true))}
      {engagementKpis.map((kpi) => renderCard(kpi, 'lg:col-span-3', false))}
    </section>
  );
};

type SeriesKey =
  | 'sent'
  | 'delivered'
  | 'opened'
  | 'clicked'
  | 'accepted'
  | 'softBounced'
  | 'hardBounced'
  | 'unsubscribed'
  | 'complained';

const DEFAULT_FUNNEL_SERIES: SeriesKey[] = ['sent', 'delivered', 'opened', 'clicked'];

const SERIES_META: Record<SeriesKey, { label: string; color: string; stroke: string }> = {
  sent: { label: 'Sent', color: '#6366f1', stroke: '#4f46e5' },
  delivered: { label: 'Delivered', color: '#06b6d4', stroke: '#0891b2' },
  opened: { label: 'Opened', color: '#8b5cf6', stroke: '#7c3aed' },
  clicked: { label: 'Clicked', color: '#d946ef', stroke: '#c026d3' },
  accepted: { label: 'Accepted', color: '#14b8a6', stroke: '#0d9488' },
  softBounced: { label: 'Soft Bounced', color: '#f59e0b', stroke: '#d97706' },
  hardBounced: { label: 'Hard Bounced', color: '#ea580c', stroke: '#c2410c' },
  unsubscribed: { label: 'Unsubscribed', color: '#64748b', stroke: '#475569' },
  complained: { label: 'Complaints', color: '#f43f5e', stroke: '#e11d48' },
};

export const DeliveryOverTimeChart: React.FC<{
  series: DeliveryTimeBucket[];
  bucketUnit: 'hour' | 'day';
  range: AnalyticsRange;
}> = ({ series, bucketUnit, range }) => {
  const [chartMode, setChartMode] = useState<'bars' | 'line'>('line');
  const [activeSeries, setActiveSeries] = useState<SeriesKey[]>(DEFAULT_FUNNEL_SERIES);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const customizeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!customizeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCustomizeOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (customizeRef.current && !customizeRef.current.contains(e.target as Node)) {
        setCustomizeOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [customizeOpen]);

  const toggleSeries = (key: SeriesKey) => {
    setActiveSeries((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((item) => item !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const maxY = useMemo(() => {
    let peak = 1;
    for (const point of series) {
      for (const key of activeSeries) {
        if (point[key] > peak) peak = point[key];
      }
    }
    return peak;
  }, [series, activeSeries]);

  const activePoint =
    hoveredIdx !== null && series[hoveredIdx]
      ? series[hoveredIdx]
      : [...series].reverse().find((p) =>
          activeSeries.some((key) => p[key] > 0)
        ) ?? series[series.length - 1];

  const chartWidth = 720;
  const chartHeight = 220;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const innerW = chartWidth - padLeft - padRight;
  const innerH = chartHeight - padTop - padBottom;

  const yTicks = useMemo(() => {
    const step = Math.max(1, Math.ceil(maxY / 4));
    const top = step * 4;
    return { top, ticks: [0, step, step * 2, step * 3, top] };
  }, [maxY]);

  const stepEvery =
    series.length > 45 ? 14 : series.length > 16 ? 5 : series.length > 10 ? 2 : 1;

  return (
    <section
      className={`relative flex flex-col justify-between overflow-visible rounded-2xl border border-white/85 bg-white/75 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl lg:col-span-8 ${
        customizeOpen ? 'z-30' : 'z-0'
      }`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500/20 to-indigo-500/20 text-teal-700 ring-1 ring-teal-500/20">
            <TrendingUp className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Delivery Funnel Over Time</h2>
            <p className="text-[11px] text-slate-500">
              {range === '24h' ? 'Hourly' : 'Daily'} progression ({bucketUnit === 'hour' ? 'UTC hours' : 'UTC days'})
            </p>
          </div>
        </div>

        <div className="relative flex items-center gap-2" ref={customizeRef}>
          <button
            type="button"
            aria-expanded={customizeOpen}
            onClick={() => setCustomizeOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
            Customize chart
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
              {activeSeries.length}/9
            </span>
          </button>

          {customizeOpen && (
            <div
              role="dialog"
              aria-label="Customize chart series and display mode"
              className="absolute right-0 top-full z-30 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl shadow-slate-900/10"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Display mode</span>
                <button
                  type="button"
                  onClick={() => {
                    setChartMode('line');
                    setActiveSeries(DEFAULT_FUNNEL_SERIES);
                  }}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
                >
                  Reset to funnel
                </button>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl border border-slate-200/80 bg-slate-50 p-1">
                {(['line', 'bars'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setChartMode(mode)}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      chartMode === mode
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    <BarChart2 className="h-3 w-3" />
                    {mode === 'bars' ? 'Bars' : 'Trend Line'}
                  </button>
                ))}
              </div>

              <div className="mt-3 border-t border-slate-100 pt-3">
                <span className="text-xs font-semibold text-slate-900">Series (all 9 available)</span>
                <div className="mt-2 grid grid-cols-1 gap-1.5">
                  {(Object.keys(SERIES_META) as SeriesKey[]).map((key) => {
                    const active = activeSeries.includes(key);
                    const meta = SERIES_META[key];
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-xs transition hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2 text-slate-700">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: meta.color }}
                          />
                          {meta.label}
                        </span>
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleSeries(key)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Active Series Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {activeSeries.map((key) => {
          const meta = SERIES_META[key];
          return (
            <span
              key={key}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: meta.color }}
              />
              {meta.label}
            </span>
          );
        })}
      </div>

      {/* Interactive SVG Canvas */}
      <div className="relative mt-4 w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="h-56 w-full min-w-[480px] select-none"
          role="img"
          aria-label="Delivery over time interactive chart"
        >
          {/* Horizontal gridlines */}
          {yTicks.ticks.map((tick) => {
            const y = padTop + innerH - (tick / yTicks.top) * innerH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={chartWidth - padRight}
                  y1={y}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px]"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Hover vertical guide */}
          {hoveredIdx !== null && series.length > 0 && (
            <line
              x1={padLeft + ((hoveredIdx + 0.5) / Math.max(1, series.length)) * innerW}
              x2={padLeft + ((hoveredIdx + 0.5) / Math.max(1, series.length)) * innerW}
              y1={padTop}
              y2={padTop + innerH}
              stroke="#94a3b8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {/* Plot geometry */}
          {chartMode === 'bars' ? (
            series.map((point, idx) => {
              const slotW = innerW / Math.max(1, series.length);
              const groupW = Math.min(28, slotW * 0.72);
              const barW = Math.max(2, groupW / Math.max(1, activeSeries.length));
              const slotLeft = padLeft + idx * slotW + (slotW - groupW) / 2;
              return (
                <g key={point.bucket}>
                  {activeSeries.map((key, sIdx) => {
                    const val = point[key];
                    const h = val > 0 ? Math.max(3, (val / yTicks.top) * innerH) : 0;
                    const x = slotLeft + sIdx * barW;
                    const y = padTop + innerH - h;
                    return (
                      <rect
                        key={key}
                        x={x}
                        y={y}
                        width={Math.max(1.5, barW - 0.8)}
                        height={h}
                        rx={1.5}
                        fill={SERIES_META[key].color}
                        opacity={hoveredIdx === null || hoveredIdx === idx ? 0.92 : 0.45}
                      />
                    );
                  })}
                </g>
              );
            })
          ) : (
            activeSeries.map((key) => {
              const coords = series.map((point, idx) => {
                const x =
                  series.length <= 1
                    ? padLeft + innerW / 2
                    : padLeft + ((idx + 0.5) / series.length) * innerW;
                const y = padTop + innerH - (point[key] / yTicks.top) * innerH;
                return { x, y, val: point[key], bucket: point.bucket };
              });
              const pathD = coords
                .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
                .join(' ');
              return (
                <g key={key}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={SERIES_META[key].stroke}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {coords.map((c, idx) =>
                    c.val > 0 || hoveredIdx === idx ? (
                      <circle
                        key={c.bucket}
                        cx={c.x}
                        cy={c.y}
                        r={hoveredIdx === idx ? 4.2 : 2.6}
                        fill={SERIES_META[key].color}
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    ) : null
                  )}
                </g>
              );
            })
          )}

          {/* X-axis labels */}
          {series.map((point, idx) => {
            if (idx % stepEvery !== 0 && idx !== series.length - 1) return null;
            const x = padLeft + ((idx + 0.5) / Math.max(1, series.length)) * innerW;
            return (
              <text
                key={point.bucket}
                x={x}
                y={chartHeight - 6}
                textAnchor="middle"
                className="fill-slate-400 text-[10px]"
              >
                {point.label}
              </text>
            );
          })}

          {/* Invisible interactive hover zones */}
          {series.map((point, idx) => {
            const slotW = innerW / Math.max(1, series.length);
            return (
              <rect
                key={`hit-${point.bucket}`}
                x={padLeft + idx * slotW}
                y={padTop}
                width={slotW}
                height={innerH}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            );
          })}
        </svg>
      </div>

      {/* Live readout strip */}
      {activePoint && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-slate-50/80 px-3.5 py-2 text-xs">
          <span className="font-semibold text-slate-700">
            {hoveredIdx !== null ? 'Bucket: ' : 'Latest active: '}
            {activePoint.label} ({activePoint.bucket} UTC)
          </span>
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            {activeSeries.map((key) => (
              <span key={key} className="inline-flex items-center gap-1 text-slate-600">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: SERIES_META[key].color }}
                />
                {SERIES_META[key].label}:{' '}
                <strong className="text-slate-900">{activePoint[key].toLocaleString()}</strong>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

export const SenderDomainBentoCard: React.FC<{
  domains: SenderDomainMetric[];
  onViewAll?: () => void;
}> = ({ domains, onViewAll }) => {
  return (
    <section className="rounded-2xl border border-white/85 bg-white/75 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/20 text-indigo-700 ring-1 ring-indigo-500/20">
            <Globe className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sender Domain</h2>
            <p className="text-[11px] text-slate-500">Performance breakdown by sending domain</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
            {domains.length} {domains.length === 1 ? 'domain' : 'domains'}
          </span>
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              View all →
            </button>
          )}
        </div>
      </header>

      {domains.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
          No outbound sends recorded in this timeframe.
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {domains.map((dom) => (
            <div
              key={dom.domain}
              className="rounded-xl border border-slate-200/80 bg-white/80 p-3.5 transition hover:border-teal-300/80"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 truncate font-mono text-xs font-semibold text-slate-900">
                  {dom.domain}
                </span>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
                  {dom.deliveryRate.toFixed(1)}% delivered
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-teal-500 to-cyan-500"
                  style={{ width: `${Math.min(100, Math.max(dom.deliveryRate > 0 ? 4 : 0, dom.deliveryRate))}%` }}
                />
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px] tabular-nums sm:grid-cols-4">
                <div className="min-w-0">
                  <span className="block text-slate-400">Sent</span>
                  <strong className="text-slate-800">{dom.totalSent}</strong>
                </div>
                <div className="min-w-0">
                  <span className="block text-slate-400">Delivered</span>
                  <strong className="text-cyan-700">{dom.delivered}</strong>
                </div>
                <div className="min-w-0">
                  <span className="block text-slate-400">Opens</span>
                  <strong className="text-indigo-700">{dom.openRate.toFixed(1)}%</strong>
                </div>
                <div className="min-w-0">
                  <span className="block text-slate-400">Cost</span>
                  <strong className="text-slate-800">
                    {dom.currency} {dom.cost.toFixed(2)}
                  </strong>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export const CostAndHealthBentoCard: React.FC<{
  summary: AnalyzeDashboardPayload['summary'];
  filteredByCampaign: boolean;
}> = ({ summary, filteredByCampaign }) => {
  return (
    <section className="rounded-2xl border border-white/85 bg-white/75 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 text-emerald-700 ring-1 ring-emerald-500/20">
            <Wallet className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Cost &amp; List Health</h2>
            <p className="text-[11px] text-slate-500">Live spend, credits &amp; protection</p>
          </div>
        </div>
        {summary.accountBalance && (
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums">
            Bal: {summary.accountBalance.currency} {summary.accountBalance.balance.toFixed(2)}
          </span>
        )}
      </header>

      <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-3">
          <span className="text-[11px] text-slate-500">Delivery Cost</span>
          <div className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
            {summary.currency} {summary.totalCost.toFixed(2)}
          </div>
          <span className="text-[10px] text-slate-400">
            {summary.syncedMessages} rated · {summary.currency} {summary.costPerEmail.toFixed(4)}/msg
          </span>
        </div>

        <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-3">
          <span className="text-[11px] text-slate-500">
            {filteredByCampaign ? 'Campaign Suppressed' : 'Global Suppressed'}
          </span>
          <div className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
            {(filteredByCampaign ? summary.campaignSuppressed : summary.globalSuppressed).toLocaleString()}
          </div>
          <span className="text-[10px] text-slate-400">
            +{summary.recentSuppressed} added in 30d
          </span>
        </div>

        <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-3">
          <span className="text-[11px] text-slate-500">Audience Contacts</span>
          <div className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
            {summary.totalContacts.toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-3">
          <span className="text-[11px] text-slate-500">Queued / Failed / Skipped</span>
          <div className="mt-0.5 text-sm font-semibold text-slate-800 tabular-nums">
            {summary.queued} / <span className="text-rose-700">{summary.failed}</span> / {summary.skipped}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
            <span>Unmatched sends: {summary.unmatchedProviderMessages.toLocaleString()}</span>
            <span
              className="group/unmatched relative inline-flex cursor-help items-center text-slate-400 hover:text-slate-600"
              title="Provider-reported sends from direct API calls or external integrations that were not matched to a campaign send log in PulseMail."
              aria-label="What are unmatched provider sends?"
            >
              <Info className="h-3 w-3" />
              <span className="pointer-events-none invisible absolute bottom-full right-0 z-20 mb-1.5 w-60 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal text-white opacity-0 shadow-lg transition group-hover/unmatched:visible group-hover/unmatched:opacity-100">
                Provider-reported sends from direct API calls or external tools that did not match a local campaign send log ({summary.currency} {summary.unmatchedProviderCost.toFixed(2)}).
              </span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};

export type CampaignMetricKey =
  | 'delivered'
  | 'bounced'
  | 'uniqueOpens'
  | 'uniqueClicks'
  | 'totalClicks'
  | 'unsubscribes'
  | 'spamComplaints';

interface MetricSpec {
  key: CampaignMetricKey;
  label: string;
  shortLabel: string;
  barColor: string;
  pillBg: string;
  pillText: string;
  ringColor: string;
  group: 'delivery' | 'engagement' | 'risk';
  denominatorKey?: 'totalSent' | 'delivered';
  rateLabel: string;
}

const CAMPAIGN_METRICS: MetricSpec[] = [
  {
    key: 'delivered',
    label: 'Delivered',
    shortLabel: 'Delivered',
    barColor: '#0891b2',
    pillBg: 'bg-cyan-50',
    pillText: 'text-cyan-800',
    ringColor: 'ring-cyan-500/30',
    group: 'delivery',
    denominatorKey: 'totalSent',
    rateLabel: 'delivery rate',
  },
  {
    key: 'bounced',
    label: 'Bounced',
    shortLabel: 'Bounced',
    barColor: '#d97706',
    pillBg: 'bg-amber-50',
    pillText: 'text-amber-800',
    ringColor: 'ring-amber-500/30',
    group: 'delivery',
    denominatorKey: 'totalSent',
    rateLabel: 'bounce rate',
  },
  {
    key: 'uniqueOpens',
    label: 'Unique Opens',
    shortLabel: 'Unique Opens',
    barColor: '#4f46e5',
    pillBg: 'bg-indigo-50',
    pillText: 'text-indigo-800',
    ringColor: 'ring-indigo-500/30',
    group: 'engagement',
    denominatorKey: 'delivered',
    rateLabel: 'of delivered',
  },
  {
    key: 'uniqueClicks',
    label: 'Unique Clicks',
    shortLabel: 'Unique Clicks',
    barColor: '#c026d3',
    pillBg: 'bg-fuchsia-50',
    pillText: 'text-fuchsia-800',
    ringColor: 'ring-fuchsia-500/30',
    group: 'engagement',
    denominatorKey: 'delivered',
    rateLabel: 'of delivered',
  },
  {
    key: 'totalClicks',
    label: 'Total Clicks',
    shortLabel: 'Total Clicks',
    barColor: '#7c3aed',
    pillBg: 'bg-violet-50',
    pillText: 'text-violet-800',
    ringColor: 'ring-violet-500/30',
    group: 'engagement',
    denominatorKey: 'delivered',
    rateLabel: 'clicks / delivered',
  },
  {
    key: 'unsubscribes',
    label: 'Unsubscribes',
    shortLabel: 'Unsubscribes',
    barColor: '#ea580c',
    pillBg: 'bg-orange-50',
    pillText: 'text-orange-800',
    ringColor: 'ring-orange-500/30',
    group: 'risk',
    denominatorKey: 'delivered',
    rateLabel: 'of delivered',
  },
  {
    key: 'spamComplaints',
    label: 'Spam Complaints',
    shortLabel: 'Spam Complaints',
    barColor: '#e11d48',
    pillBg: 'bg-rose-50',
    pillText: 'text-rose-800',
    ringColor: 'ring-rose-500/30',
    group: 'risk',
    denominatorKey: 'delivered',
    rateLabel: 'of delivered',
  },
];

const METRIC_GROUPS: Array<{
  id: 'delivery' | 'engagement' | 'risk';
  title: string;
  subtitle: string;
  metrics: CampaignMetricKey[];
}> = [
  {
    id: 'delivery',
    title: 'Delivery & Bounces',
    subtitle: 'Delivered vs Bounced on shared send volume scale',
    metrics: ['delivered', 'bounced'],
  },
  {
    id: 'engagement',
    title: 'Opens & Clicks',
    subtitle: 'Unique Opens, Unique Clicks & Total Clicks compared fairly',
    metrics: ['uniqueOpens', 'uniqueClicks', 'totalClicks'],
  },
  {
    id: 'risk',
    title: 'Unsubscribes & Spam Complaints',
    subtitle: 'Isolated low-volume risk scale so small counts stand out clearly',
    metrics: ['unsubscribes', 'spamComplaints'],
  },
];

function computeMetricPct(row: PerformanceRow, spec: MetricSpec): number {
  const denom =
    spec.denominatorKey === 'delivered'
      ? row.delivered > 0
        ? row.delivered
        : row.totalSent
      : row.totalSent;
  if (!denom || denom <= 0) return 0;
  return (row[spec.key] / denom) * 100;
}

const HorizontalMetricBarCard: React.FC<{
  title: string;
  subtitle: string;
  rows: PerformanceRow[];
  metrics: MetricSpec[];
  selectedCampaignId: string;
  onSelectCampaign: (campaignId: string) => void;
  compact?: boolean;
}> = ({
  title,
  subtitle,
  rows,
  metrics,
  selectedCampaignId,
  onSelectCampaign,
  compact = false,
}) => {
  const [hovered, setHovered] = useState<{ rowId: string; metricKey: CampaignMetricKey } | null>(
    null
  );

  const sortedRows = useMemo(() => {
    const primaryKey = metrics[0]?.key || 'delivered';
    return [...rows].sort((a, b) => b[primaryKey] - a[primaryKey] || b.totalSent - a.totalSent);
  }, [rows, metrics]);

  const rawMax = useMemo(() => {
    let m = 0;
    for (const row of sortedRows) {
      for (const spec of metrics) {
        if (row[spec.key] > m) m = row[spec.key];
      }
    }
    return Math.max(m, 1);
  }, [sortedRows, metrics]);

  const axisTicks = useMemo(() => {
    if (rawMax <= 4) return [0, 1, 2, 3, 4];
    const step = Math.ceil(rawMax / 4);
    return [0, step, step * 2, step * 3, step * 4];
  }, [rawMax]);

  const axisMax = axisTicks[axisTicks.length - 1] || 1;

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
          <p className="text-[11px] text-slate-500">{subtitle}</p>
        </div>
        {metrics.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            {metrics.map((m) => (
              <span
                key={m.key}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.barColor }} />
                {m.shortLabel}
              </span>
            ))}
          </div>
        )}
      </div>

      {sortedRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-8 text-center text-xs text-slate-500">
          No campaigns available for comparison.
        </div>
      ) : (
        <div className="space-y-3">
          {sortedRows.map((row) => {
            const isClickable = !row.isDirectApi;
            const isSelected = selectedCampaignId === row.id;
            const activeTooltipSpec =
              hovered && hovered.rowId === row.id
                ? metrics.find((m) => m.key === hovered.metricKey)
                : null;

            return (
              <div
                key={row.id}
                onClick={() => {
                  if (isClickable) onSelectCampaign(isSelected ? '' : row.id);
                }}
                className={`relative rounded-xl border p-2.5 transition ${
                  isSelected
                    ? 'border-teal-400 bg-teal-50/50'
                    : isClickable
                    ? 'cursor-pointer border-slate-100 bg-slate-50/40 hover:border-slate-300 hover:bg-white'
                    : 'border-slate-100 bg-slate-50/30'
                }`}
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                  {/* Y-axis Campaign Label */}
                  <div className={`${compact ? 'sm:col-span-5' : 'sm:col-span-4 lg:col-span-3'} min-w-0`}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 truncate text-xs font-semibold text-slate-900" title={row.name}>
                        {row.name}
                      </span>
                      <StatusBadge value={row.status} />
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                      {row.totalSent.toLocaleString()} sent · {row.currency} {row.cost.toFixed(2)}
                    </div>
                  </div>

                  {/* X-axis Horizontal Bars */}
                  <div className={`${compact ? 'sm:col-span-7' : 'sm:col-span-8 lg:col-span-9'} min-w-0 space-y-1.5`}>
                    {metrics.map((spec) => {
                      const count = row[spec.key];
                      const pct = computeMetricPct(row, spec);
                      const widthPct = count > 0 ? Math.max(2.5, (count / axisMax) * 100) : 0;
                      const isHoveredBar =
                        hovered?.rowId === row.id && hovered?.metricKey === spec.key;

                      return (
                        <div
                          key={spec.key}
                          onMouseEnter={() => setHovered({ rowId: row.id, metricKey: spec.key })}
                          onMouseLeave={() => setHovered(null)}
                          onFocus={() => setHovered({ rowId: row.id, metricKey: spec.key })}
                          onBlur={() => setHovered(null)}
                          tabIndex={0}
                          className="group relative flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md focus:outline-none sm:flex-nowrap"
                        >
                          {metrics.length > 1 && (
                            <span className="order-1 min-w-0 flex-1 truncate text-[10px] font-medium text-slate-600 sm:w-24 sm:flex-none">
                              {spec.shortLabel}
                            </span>
                          )}
                          <div
                            className={`relative h-5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100 ${
                              metrics.length > 1 ? 'order-3 basis-full sm:order-2 sm:basis-0' : 'min-w-[120px]'
                            }`}
                          >
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isHoveredBar ? 'brightness-110' : ''
                              }`}
                              style={{
                                width: `${Math.min(100, widthPct)}%`,
                                backgroundColor: spec.barColor,
                              }}
                            />
                          </div>
                          <div
                            className={`shrink-0 text-right text-[11px] font-semibold text-slate-800 tabular-nums sm:w-24 ${
                              metrics.length > 1 ? 'order-2 sm:order-3' : ''
                            }`}
                          >
                            {count.toLocaleString()}{' '}
                            <span className="font-normal text-slate-500">
                              ({pct.toFixed(1)}%)
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Exact Value + Percentage Interactive Tooltip */}
                {activeTooltipSpec && (
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute right-3 -top-2 z-20 -translate-y-full rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-[11px] text-white shadow-lg"
                  >
                    <div className="font-semibold text-white">{row.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-slate-200 tabular-nums">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: activeTooltipSpec.barColor }}
                      />
                      <span>{activeTooltipSpec.label}:</span>
                      <strong className="text-white">
                        {row[activeTooltipSpec.key].toLocaleString()}
                      </strong>
                      <span className="text-teal-300">
                        ({computeMetricPct(row, activeTooltipSpec).toFixed(1)}%{' '}
                        {activeTooltipSpec.rateLabel})
                      </span>
                    </div>
                    {activeTooltipSpec.key === 'bounced' && (
                      <div className="mt-0.5 text-[10px] text-slate-300 tabular-nums">
                        Soft Bounced: {row.softBounced.toLocaleString()} · Hard Bounced:{' '}
                        {row.hardBounced.toLocaleString()}
                      </div>
                    )}
                    <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                      Sent: {row.totalSent.toLocaleString()} · Delivered: {row.delivered.toLocaleString()}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* X-axis Scale Footer */}
          <div className="grid grid-cols-1 pt-1 sm:grid-cols-12">
            <div className={compact ? 'hidden sm:block sm:col-span-5' : 'hidden sm:block sm:col-span-4 lg:col-span-3'} />
            <div className={`${compact ? 'sm:col-span-7' : 'sm:col-span-8 lg:col-span-9'} flex min-w-0 items-center gap-2`}>
              {metrics.length > 1 && <span className="hidden shrink-0 sm:inline-block sm:w-24" />}
              <div className="flex min-w-0 flex-1 justify-between border-t border-slate-200 pt-1 text-[10px] text-slate-400 tabular-nums">
                {axisTicks.map((tick) => (
                  <span key={tick}>{tick.toLocaleString()}</span>
                ))}
              </div>
              <span
                className={`shrink-0 text-right text-[10px] text-slate-400 sm:w-24 ${
                  metrics.length > 1 ? 'hidden sm:inline-block' : ''
                }`}
              >
                Count (%)
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const CampaignComparisonCharts: React.FC<{
  rows: PerformanceRow[];
  totals: AnalyzeDashboardPayload['performanceTable']['totals'];
  selectedCampaignId: string;
  onSelectCampaign: (campaignId: string) => void;
  onViewAll?: () => void;
}> = ({ rows, totals, selectedCampaignId, onSelectCampaign, onViewAll }) => {
  const [viewMode, setViewMode] = useState<'grouped' | 'single'>('single');
  const [selectedMetric, setSelectedMetric] = useState<CampaignMetricKey>('delivered');

  const activeMetricSpec =
    CAMPAIGN_METRICS.find((m) => m.key === selectedMetric) || CAMPAIGN_METRICS[0];

  const getMetricTotalPct = (spec: MetricSpec) => {
    const denom =
      spec.denominatorKey === 'delivered'
        ? totals.delivered > 0
          ? totals.delivered
          : totals.totalSent
        : totals.totalSent;
    return denom > 0 ? ((totals[spec.key] / denom) * 100).toFixed(1) : '0.0';
  };

  return (
    <section className="rounded-2xl border border-white/85 bg-white/75 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <header className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500/20 to-indigo-500/20 text-teal-700 ring-1 ring-teal-500/20">
            <BarChart2 className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Campaign Performance Comparison
            </h2>
            <p className="text-[11px] text-slate-500">
              Campaigns on Y-axis · Select individual metrics or view scale-grouped horizontal charts
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            >
              View all table →
            </button>
          )}
          {selectedCampaignId && (
            <button
              type="button"
              onClick={() => onSelectCampaign('')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Show all campaigns
            </button>
          )}
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('single')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'single'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Metric Selector
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grouped')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                viewMode === 'grouped'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Scale-Grouped Panels
            </button>
          </div>
        </div>
      </header>

      {/* Metric Selector Pills (all 7 required metrics with live totals) */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {CAMPAIGN_METRICS.map((spec) => {
          const isActive = viewMode === 'single' && selectedMetric === spec.key;
          return (
            <button
              key={spec.key}
              type="button"
              onClick={() => {
                setSelectedMetric(spec.key);
                setViewMode('single');
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                isActive
                  ? `border-slate-900 bg-slate-900 text-white shadow-sm`
                  : `border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50`
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: spec.barColor }}
              />
              <span>{spec.label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] tabular-nums ${
                  isActive ? 'bg-white/15 text-white' : `${spec.pillBg} ${spec.pillText}`
                }`}
              >
                {totals[spec.key].toLocaleString()} ({getMetricTotalPct(spec)}%)
              </span>
            </button>
          );
        })}
      </div>

      {viewMode === 'single' ? (
        <HorizontalMetricBarCard
          title={`${activeMetricSpec.label} by Campaign`}
          subtitle={`Total ${activeMetricSpec.label}: ${totals[activeMetricSpec.key].toLocaleString()} (${getMetricTotalPct(activeMetricSpec)}% ${activeMetricSpec.rateLabel}). Hover any bar for exact count & percentages.`}
          rows={rows}
          metrics={[activeMetricSpec]}
          selectedCampaignId={selectedCampaignId}
          onSelectCampaign={onSelectCampaign}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {METRIC_GROUPS.map((group, idx) => (
            <div key={group.id} className={idx === 2 ? 'xl:col-span-2' : ''}>
              <HorizontalMetricBarCard
                title={group.title}
                subtitle={group.subtitle}
                rows={rows}
                metrics={group.metrics.map(
                  (k) => CAMPAIGN_METRICS.find((m) => m.key === k)!
                )}
                selectedCampaignId={selectedCampaignId}
                onSelectCampaign={onSelectCampaign}
                compact
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export const FullCampaignsTable: React.FC<{
  rows: PerformanceRow[];
  totals: AnalyzeDashboardPayload['performanceTable']['totals'];
  usesAcceptedFallback: boolean;
  selectedCampaignId: string | null;
  onSelectCampaign?: (campaignId: string | null) => void;
}> = ({ rows, totals, usesAcceptedFallback, selectedCampaignId, onSelectCampaign }) => {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<
    'totalSent' | 'delivered' | 'uniqueOpens' | 'uniqueClicks' | 'bounced' | 'cost'
  >('totalSent');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      return sortDir === 'desc' ? bv - av : av - bv;
    });
  }, [rows, search, sortKey, sortDir]);

  const calcRate = (num: number, row: Pick<PerformanceRow, 'delivered' | 'totalAccepted' | 'totalSent'>, kind: 'delivery' | 'engagement') => {
    const denom =
      kind === 'delivery'
        ? row.totalSent
        : row.delivered > 0
          ? row.delivered
          : row.totalAccepted > 0
            ? row.totalAccepted
            : row.totalSent;
    return denom > 0 ? ((num / denom) * 100).toFixed(1) : '0.0';
  };

  return (
    <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">All Campaigns (15-Metric Breakdown)</h2>
          <p className="text-xs text-slate-500">
            Delivery % = Delivered / Sent · Engagement % = Opens or Clicks /{' '}
            {usesAcceptedFallback ? 'Accepted (Fallback)' : 'Delivered'}
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter campaigns…"
            className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200/80">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50/90 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="sticky left-0 bg-slate-50/95 px-3 py-2.5">Campaign</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('totalSent')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Sent <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Accepted</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('delivered')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Delivered <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Delivery %</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('bounced')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Bounced <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Soft B.</th>
              <th className="px-3 py-2.5 text-right">Hard B.</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('uniqueOpens')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Uniq Opens <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Open %</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('uniqueClicks')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Uniq Clicks <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Tot Clicks</th>
              <th className="px-3 py-2.5 text-right">Click %</th>
              <th className="px-3 py-2.5 text-right">Unsubs</th>
              <th className="px-3 py-2.5 text-right">Complaints</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('cost')} className="inline-flex items-center gap-1 hover:text-slate-900">
                  Cost <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={17} className="px-4 py-8 text-center text-xs text-slate-500">
                  No campaigns match your current timeframe or filter.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const isSelected = selectedCampaignId === row.id;
                return (
                  <tr
                    key={row.id}
                    onClick={() => onSelectCampaign?.(isSelected ? null : row.id)}
                    className={`cursor-pointer transition hover:bg-slate-50/90 ${
                      isSelected ? 'bg-indigo-50/60' : ''
                    }`}
                  >
                    <td className="sticky left-0 bg-inherit px-3 py-2.5 font-medium text-slate-900">
                      <div className="flex items-center gap-1.5">
                        <span className="max-w-[200px] truncate">{row.name}</span>
                        {row.isDirectApi && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            API
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge value={row.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right">{row.totalSent.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{row.totalAccepted.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right font-medium text-cyan-700">{row.delivered.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{calcRate(row.delivered, row, 'delivery')}%</td>
                    <td className="px-3 py-2.5 text-right text-amber-700">{row.bounced.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{row.softBounced.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right text-rose-700">{row.hardBounced.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right text-violet-700">{row.uniqueOpens.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{calcRate(row.uniqueOpens, row, 'engagement')}%</td>
                    <td className="px-3 py-2.5 text-right text-fuchsia-700">{row.uniqueClicks.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{row.totalClicks.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right">{calcRate(row.uniqueClicks, row, 'engagement')}%</td>
                    <td className="px-3 py-2.5 text-right">{row.unsubscribes.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right text-rose-700">{row.spamComplaints.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right font-medium">
                      {row.currency} {row.cost.toFixed(2)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot className="bg-slate-50/90 font-semibold text-slate-900 tabular-nums">
            <tr>
              <td className="sticky left-0 bg-slate-50/95 px-3 py-2.5" colSpan={2}>
                Totals ({filteredRows.length} campaigns)
              </td>
              <td className="px-3 py-2.5 text-right">{totals.totalSent.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.totalAccepted.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right text-cyan-700">{totals.delivered.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{calcRate(totals.delivered, totals, 'delivery')}%</td>
              <td className="px-3 py-2.5 text-right">{totals.bounced.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.softBounced.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.hardBounced.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.uniqueOpens.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{calcRate(totals.uniqueOpens, totals, 'engagement')}%</td>
              <td className="px-3 py-2.5 text-right">{totals.uniqueClicks.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.totalClicks.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{calcRate(totals.uniqueClicks, totals, 'engagement')}%</td>
              <td className="px-3 py-2.5 text-right">{totals.unsubscribes.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">{totals.spamComplaints.toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">
                {totals.currency} {totals.cost.toFixed(2)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
};

export const FullDomainsTable: React.FC<{
  domains: SenderDomainMetric[];
}> = ({ domains }) => {
  return (
    <section className="rounded-2xl border border-white/85 bg-white/80 p-5 shadow-sm shadow-slate-900/5 backdrop-blur-xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Sender Domains (15-Metric Breakdown)</h2>
          <p className="text-xs text-slate-500">
            Reputation, delivery funnel, bounces, complaints &amp; spend grouped by sending domain
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
          {domains.length} {domains.length === 1 ? 'domain' : 'domains'}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200/80">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50/90 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="sticky left-0 bg-slate-50/95 px-3 py-2.5">Sender Domain</th>
              <th className="px-3 py-2.5 text-right">Sent</th>
              <th className="px-3 py-2.5 text-right">Accepted</th>
              <th className="px-3 py-2.5 text-right">Delivered</th>
              <th className="px-3 py-2.5 text-right">Delivery %</th>
              <th className="px-3 py-2.5 text-right">Bounced</th>
              <th className="px-3 py-2.5 text-right">Soft B.</th>
              <th className="px-3 py-2.5 text-right">Hard B.</th>
              <th className="px-3 py-2.5 text-right">Uniq Opens</th>
              <th className="px-3 py-2.5 text-right">Open %</th>
              <th className="px-3 py-2.5 text-right">Uniq Clicks</th>
              <th className="px-3 py-2.5 text-right">Tot Clicks</th>
              <th className="px-3 py-2.5 text-right">Click %</th>
              <th className="px-3 py-2.5 text-right">Unsubs</th>
              <th className="px-3 py-2.5 text-right">Complaints</th>
              <th className="px-3 py-2.5 text-right">Cost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
            {domains.length === 0 ? (
              <tr>
                <td colSpan={16} className="px-4 py-8 text-center text-xs text-slate-500">
                  No sender domain traffic recorded in this timeframe.
                </td>
              </tr>
            ) : (
              domains.map((dom) => (
                <tr key={dom.domain} className="transition hover:bg-slate-50/90">
                  <td className="sticky left-0 bg-inherit px-3 py-2.5 font-mono font-semibold text-slate-900">
                    <div className="flex items-center gap-1.5">
                      <span>{dom.domain}</span>
                      {dom.usesAcceptedFallback && (
                        <span
                          className="rounded bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-800 ring-1 ring-amber-200"
                          title="Engagement rates use Accepted/Sent fallback because Delivered=0."
                        >
                          Fallback
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right">{dom.totalSent.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.totalAccepted.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right font-medium text-cyan-700">{dom.delivered.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.deliveryRate.toFixed(2)}%</td>
                  <td className="px-3 py-2.5 text-right text-amber-700">{dom.bounced.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.softBounced.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right text-rose-700">{dom.hardBounced.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right text-violet-700">{dom.uniqueOpens.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.openRate.toFixed(2)}%</td>
                  <td className="px-3 py-2.5 text-right text-fuchsia-700">{dom.uniqueClicks.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.totalClicks.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{dom.clickRate.toFixed(2)}%</td>
                  <td className="px-3 py-2.5 text-right">{dom.unsubscribes.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right text-rose-700">{dom.spamComplaints.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right font-medium">
                    {dom.currency} {dom.cost.toFixed(2)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
