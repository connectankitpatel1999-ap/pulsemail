import { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, PieChart } from 'lucide-react';
import { apiRequest, prefetchPath } from '../lib/api';

type ChartData = {
  series: { bucket: string; status: string; count: number }[];
  campaigns: { id: string; name: string; total: number; sent: number }[];
  events: { eventType: string; _count: number }[];
};

const STATUS_META: Record<string, { color: string; pill: string; label: string }> = {
  SENT: { color: '#0d9488', pill: 'bg-teal-500/15 text-teal-800 border-teal-300/60', label: 'Sent' },
  QUEUED: { color: '#6366f1', pill: 'bg-indigo-500/15 text-indigo-800 border-indigo-300/60', label: 'Queued' },
  BOUNCED: { color: '#d97706', pill: 'bg-amber-500/15 text-amber-800 border-amber-300/60', label: 'Bounced' },
  FAILED: { color: '#e11d48', pill: 'bg-rose-500/15 text-rose-800 border-rose-300/60', label: 'Failed' },
  SKIPPED: { color: '#64748b', pill: 'bg-slate-500/15 text-slate-700 border-slate-300/60', label: 'Skipped' },
  COMPLAINED: { color: '#9333ea', pill: 'bg-purple-500/15 text-purple-800 border-purple-300/60', label: 'Complained' },
  delivered: { color: '#0891b2', pill: 'bg-cyan-500/15 text-cyan-800 border-cyan-300/60', label: 'Delivered' },
  opened: { color: '#4f46e5', pill: 'bg-indigo-500/15 text-indigo-800 border-indigo-300/60', label: 'Opened' },
  clicked: { color: '#c026d3', pill: 'bg-fuchsia-500/15 text-fuchsia-800 border-fuchsia-300/60', label: 'Clicked' },
  hard_bounce: { color: '#d97706', pill: 'bg-amber-500/15 text-amber-800 border-amber-300/60', label: 'Hard Bounce' },
  soft_bounce: { color: '#f59e0b', pill: 'bg-yellow-500/15 text-yellow-800 border-yellow-300/60', label: 'Soft Bounce' },
  spam_complaint: { color: '#9333ea', pill: 'bg-purple-500/15 text-purple-800 border-purple-300/60', label: 'Spam Complaint' },
  unsubscribed: { color: '#64748b', pill: 'bg-slate-500/15 text-slate-700 border-slate-300/60', label: 'Unsubscribed' },
};

const pathFor = (bucket: 'day' | 'hour', campaignId?: string) => {
  const params = new URLSearchParams();
  if (bucket === 'hour') params.set('bucket', 'hour');
  if (campaignId) params.set('campaignId', campaignId);
  const qs = params.toString();
  return '/api/reports/charts' + (qs ? `?${qs}` : '');
};

function normalizeBucketKey(rawBucket: string, bucket: 'day' | 'hour'): string {
  return bucket === 'hour' ? rawBucket.slice(0, 13) : rawBucket.slice(0, 10);
}

export function DeliveryCharts({ revision = 0, campaignId }: { revision?: number; campaignId?: string }) {
  const [bucket, setBucket] = useState<'day' | 'hour'>('day');
  const [data, setData] = useState<ChartData>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showEvents, setShowEvents] = useState(false);
  const [hint, setHint] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    setHint('');
    apiRequest<ChartData>(pathFor(bucket, campaignId))
      .then((result) => {
        if (live) setData(result);
      })
      .catch(() => {
        if (live) setError('Could not load delivery charts.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [bucket, revision, campaignId]);

  const { totals, bins, eventTotals, maximum, maxCampaignTotal, timelineKeys } = useMemo(() => {
    const nextTotals: Record<string, number> = {};
    const nextBins = new Map<string, Record<string, number>>();

    for (const row of data?.series ?? []) {
      nextTotals[row.status] = (nextTotals[row.status] ?? 0) + row.count;
      const key = normalizeBucketKey(row.bucket, bucket);
      const bin = nextBins.get(key) ?? {};
      bin[row.status] = (bin[row.status] ?? 0) + row.count;
      nextBins.set(key, bin);
    }

    const nextEventTotals = Object.fromEntries((data?.events ?? []).map((e) => [e.eventType, e._count]));
    const binSums = Array.from(nextBins.values(), (b) => Object.values(b).reduce((a, c) => a + c, 0));
    const unit = bucket === 'day' ? 86400000 : 3600000;
    const count = bucket === 'day' ? 31 : 25;
    const base = Math.floor(Date.now() / unit) - (count - 1);
    const keys = Array.from({ length: count }, (_, i) => {
      const iso = new Date((base + i) * unit).toISOString();
      return bucket === 'hour' ? iso.slice(0, 13) : iso.slice(0, 10);
    });

    return {
      totals: nextTotals,
      bins: nextBins,
      eventTotals: nextEventTotals,
      maximum: Math.max(1, ...binSums),
      maxCampaignTotal: Math.max(1, ...(data?.campaigns ?? []).map((c) => c.total)),
      timelineKeys: keys,
    };
  }, [data, bucket]);

  const slices = showEvents ? eventTotals : totals;
  const totalSlices = Object.values(slices).reduce((a, b) => a + b, 0);
  const safeTotal = Math.max(1, totalSlices);
  const sliceSummary = Object.entries(slices)
    .filter(([, n]) => n > 0)
    .map(([status, n]) => `${STATUS_META[status]?.label ?? status}: ${n}`)
    .join(', ');
  const donutLabel =
    totalSlices > 0
      ? `${showEvents ? 'Engagement events' : 'Send outcomes'} distribution chart, ${totalSlices.toLocaleString()} total (${sliceSummary})`
      : `${showEvents ? 'Engagement events' : 'Send outcomes'} distribution chart, no records in this period`;
  let offset = 0;

  const tooltip = (message: string) => ({
    tabIndex: 0,
    'aria-label': message,
    onMouseEnter: () => setHint(message),
    onFocus: () => setHint(message),
    onMouseLeave: () => setHint(''),
    onBlur: () => setHint(''),
  });

  return (
    <section className="rounded-2xl border border-white/80 bg-white/75 p-5 shadow-lg shadow-slate-900/5 backdrop-blur-xl transition-all duration-200">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500/20 to-indigo-500/20 text-teal-700 ring-1 ring-teal-500/25">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Delivery Analytics</h2>
            <p className="text-[11px] text-slate-500">Interactive breakdown, time-series volume &amp; campaign reach</p>
          </div>
          {loading && data && (
            <span className="ml-2 rounded-full border border-teal-200 bg-teal-50/80 px-2.5 py-0.5 text-[11px] font-medium text-teal-800 backdrop-blur-sm">
              Updating…
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-white/80 bg-white/60 p-1 shadow-inner backdrop-blur-md">
          {(['day', 'hour'] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={bucket === key}
              onMouseEnter={() => prefetchPath(pathFor(key, campaignId))}
              onClick={() => setBucket(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 hover:-translate-y-0.5 active:scale-95 ${
                bucket === key
                  ? 'bg-gradient-to-r from-teal-600 to-indigo-600 text-white shadow-md shadow-teal-900/15'
                  : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              {key === 'day' ? 'Last 30 days' : 'Last 24 hours'}
            </button>
          ))}
        </div>
      </header>

      {error ? (
        <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
          {error}
        </p>
      ) : !data ? (
        <div aria-label="Loading charts" className="mt-5 grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl bg-white/60" />
          ))}
        </div>
      ) : (
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          {/* Card 1: Donut Chart + Legend */}
          <figure className="rounded-xl border border-white/80 bg-white/60 p-4 shadow-sm backdrop-blur-md">
            <figcaption className="mb-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <PieChart className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                Distribution
              </span>
              <select
                aria-label="Delivery breakdown metric"
                value={showEvents ? 'events' : 'sends'}
                onChange={(e) => setShowEvents(e.target.value === 'events')}
                className="rounded-lg border border-slate-200/80 bg-white/80 px-2.5 py-1 text-xs font-medium text-slate-700 backdrop-blur-sm transition hover:border-teal-400"
              >
                <option value="sends">Send outcomes</option>
                <option value="events">Engagement events</option>
              </select>
            </figcaption>

            <div className="flex flex-wrap items-center gap-4">
              <div className="relative h-28 w-28 shrink-0">
                <svg viewBox="0 0 100 100" className="h-28 w-28" role="img" aria-label={donutLabel}>
                  <circle cx="50" cy="50" r="38" fill="none" stroke="#e2e8f0" strokeWidth="15" aria-hidden="true" />
                  {Object.entries(slices).map(([status, n]) => {
                    if (n <= 0) return null;
                    const share = (100 * n) / safeTotal;
                    const start = offset;
                    offset += share;
                    const meta = STATUS_META[status];
                    return (
                      <circle
                        key={status}
                        cx="50"
                        cy="50"
                        r="38"
                        fill="none"
                        pathLength="100"
                        strokeWidth="15"
                        stroke={meta?.color || '#64748b'}
                        strokeDasharray={`${share} ${100 - share}`}
                        strokeDashoffset={-start}
                        transform="rotate(-90 50 50)"
                        className="cursor-pointer transition-opacity duration-150 hover:opacity-80"
                        {...tooltip(
                          `${meta?.label ?? status} · ${n} ${showEvents ? 'events' : 'sends'} (${share.toFixed(1)}%)`
                        )}
                      />
                    );
                  })}
                </svg>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-sm font-bold text-slate-900">{totalSlices.toLocaleString()}</span>
                  <span className="text-[10px] text-slate-500">{showEvents ? 'events' : 'total'}</span>
                </div>
              </div>

              <div className="flex min-w-[min(100%,140px)] flex-1 flex-wrap gap-1.5">
                {Object.entries(slices).length > 0 ? (
                  Object.entries(slices).map(([s, n]) => {
                    const meta = STATUS_META[s];
                    return (
                      <span
                        key={s}
                        {...tooltip(`${meta?.label ?? s}: ${n} (${((100 * n) / safeTotal).toFixed(1)}%)`)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium backdrop-blur-sm transition hover:-translate-y-0.5 ${
                          meta?.pill || 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ background: meta?.color || '#64748b' }}
                        />
                        {meta?.label ?? s}: {n}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-xs text-slate-400">No records in this period</span>
                )}
              </div>
            </div>
          </figure>

          {/* Card 2: Time-Series Stacked Volume */}
          <figure className="rounded-xl border border-white/80 bg-white/60 p-4 shadow-sm backdrop-blur-md">
            <figcaption className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <BarChart3 className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                Volume by {bucket} (UTC)
              </span>
              <span className="text-[11px] font-normal text-slate-500">Peak: {maximum}</span>
            </figcaption>
            <div className="mt-3 flex h-28 items-end gap-1 border-b border-slate-200/80 pb-0.5">
              {timelineKeys.map((key) => {
                const bin = bins.get(key) ?? {};
                const binTotal = Object.values(bin).reduce((a, b) => a + b, 0);
                return (
                  <div
                    key={key}
                    className="flex flex-1 flex-col-reverse overflow-hidden rounded-t transition-transform duration-150 hover:scale-y-105"
                    style={{
                      height: `${(100 * binTotal) / maximum}%`,
                      minHeight: binTotal > 0 ? '4px' : '0px',
                    }}
                  >
                    {Object.entries(bin).map(([s, n]) => (
                      <div
                        key={s}
                        style={{ flex: n, background: STATUS_META[s]?.color || '#64748b' }}
                        className="cursor-pointer transition-opacity hover:opacity-85"
                        {...tooltip(`${key} UTC · ${s} ${n} of ${binTotal}`)}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-slate-500">
              <span>{bucket === 'day' ? '30 days ago' : '24 hours ago'}</span>
              <span>Now</span>
            </div>
          </figure>

          {/* Card 3: Top Campaigns */}
          <figure className="rounded-xl border border-white/80 bg-white/60 p-4 shadow-sm backdrop-blur-md">
            <figcaption className="mb-3 text-xs font-semibold text-slate-700">
              Top Campaigns by Volume
            </figcaption>
            <div className="space-y-2.5">
              {data.campaigns.slice(0, 5).map((c) => {
                const safeCampaignTotal = Math.max(1, c.total);
                return (
                  <div
                    key={c.id}
                    className="cursor-pointer rounded-lg p-1.5 text-xs transition hover:bg-white/80"
                    {...tooltip(`${c.name} · ${c.sent} sent of ${c.total} attempts`)}
                  >
                    <div className="flex items-center justify-between gap-2 text-slate-700">
                      <span className="truncate font-medium">{c.name}</span>
                      <span className="shrink-0 tabular-nums text-[11px] text-slate-500">
                        {c.sent}/{c.total}
                      </span>
                    </div>
                    <div
                      className="mt-1 h-2 overflow-hidden rounded-full bg-indigo-100"
                      style={{ width: c.total > 0 ? `${Math.max(8, (100 * c.total) / maxCampaignTotal)}%` : '0%' }}
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-teal-500 to-indigo-600 transition-all duration-300"
                        style={{ width: `${(100 * c.sent) / safeCampaignTotal}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              {!data.campaigns.length && (
                <p className="py-6 text-center text-xs text-slate-400">No campaign activity yet</p>
              )}
            </div>
          </figure>
        </div>
      )}

      <div
        role="status"
        className="mt-3 flex min-h-6 items-center rounded-lg bg-gradient-to-r from-teal-50/70 to-indigo-50/70 px-3 text-xs font-medium text-teal-900"
      >
        {hint || 'Hover over any chart slice, bar, or campaign to inspect details.'}
      </div>
    </section>
  );
}