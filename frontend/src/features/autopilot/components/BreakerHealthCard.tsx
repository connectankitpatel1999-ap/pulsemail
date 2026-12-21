import React, { useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { computeClientHealthScore } from '../presets';
import {
  BreakerHealthDto,
  BreakerHistoryPoint,
  BreakerMetricsDto,
  BreakerStateDto,
} from '../types';
import { ContextualDocModal, InfoTooltip } from './HelpTooltip';

interface HealthScoreCardProps {
  breaker: BreakerStateDto | null;
  health?: BreakerHealthDto | null;
  expanded: boolean;
  onToggleExpand: () => void;
}

export const HealthScoreCard: React.FC<HealthScoreCardProps> = ({
  breaker,
  health,
  expanded,
  onToggleExpand,
}) => {
  const computed =
    health ??
    computeClientHealthScore({
      tripped: Boolean(breaker?.tripped),
      bounceRate: breaker?.bounceRate ?? 0,
      complaintRate: breaker?.complaintRate ?? 0,
      providerBalance: breaker?.providerBalance,
      bounceThreshold: breaker?.bounceThreshold ?? 0.02,
      complaintThreshold: breaker?.complaintThreshold ?? 0.001,
      minBalanceThreshold: breaker?.minBalanceThreshold ?? 100,
    });

  const tone = breaker?.tripped
    ? {
        ring: 'border-rose-200 bg-rose-50/85 text-rose-800',
        scoreBg: 'bg-rose-600 text-white',
        badge: 'bg-rose-100 text-rose-800 border-rose-200',
      }
    : computed.score >= 85
    ? {
        ring: 'border-emerald-200 bg-emerald-50/75 text-emerald-900',
        scoreBg: 'bg-emerald-600 text-white',
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      }
    : {
        ring: 'border-amber-200 bg-amber-50/80 text-amber-900',
        scoreBg: 'bg-amber-500 text-white',
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
      };

  return (
    <button
      type="button"
      data-tour="health-score-card"
      onClick={onToggleExpand}
      className={`flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left shadow-sm transition hover:-translate-y-0.5 ${tone.ring}`}
    >
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-sm ${tone.scoreBg}`}
      >
        {computed.score}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-900">Sending Health</span>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone.badge}`}
          >
            {breaker?.tripped ? (
              <ShieldAlert className="h-3 w-3" />
            ) : (
              <ShieldCheck className="h-3 w-3" />
            )}
            {computed.label}
          </span>
        </div>
        <p className="mt-0.5 text-[11px] text-slate-600">
          {breaker?.tripped
            ? 'Auto-paused to protect domain reputation'
            : 'All thresholds safe · Click for details'}
        </p>
      </div>
      {expanded ? (
        <ChevronUp className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
      ) : (
        <ChevronDown className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
      )}
    </button>
  );
};

interface MetricRowProps {
  label: string;
  value: string;
  threshold: string;
  status: 'safe' | 'warning' | 'tripped';
  tooltip: string;
  onLearnMore: () => void;
  sparklineValues?: number[];
}

const Sparkline: React.FC<{ values: number[]; stroke: string }> = ({ values, stroke }) => {
  if (values.length < 2) {
    return <span className="text-[10px] text-slate-400">No trend</span>;
  }
  const width = 84;
  const height = 22;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - 2 - ((v - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={width} height={height} className="overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};

export const MetricRow: React.FC<MetricRowProps> = ({
  label,
  value,
  threshold,
  status,
  tooltip,
  onLearnMore,
  sparklineValues,
}) => {
  const pillStyle =
    status === 'tripped'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : status === 'warning'
      ? 'bg-amber-100 text-amber-800 border-amber-200'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200';

  const sparkStroke =
    status === 'tripped' ? '#e11d48' : status === 'warning' ? '#d97706' : '#0d9488';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/90 px-3.5 py-2.5">
      <div className="min-w-[160px]">
        <div className="flex items-center text-xs font-semibold text-slate-800">
          <span>{label}</span>
          <InfoTooltip text={tooltip} />
        </div>
        <button
          type="button"
          onClick={onLearnMore}
          className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
        >
          What does this mean?
          <ExternalLink className="h-2.5 w-2.5" />
        </button>
      </div>

      <div className="flex items-center gap-4">
        {sparklineValues && <Sparkline values={sparklineValues} stroke={sparkStroke} />}
        <div className="text-right">
          <div className="text-sm font-bold text-slate-900">{value}</div>
          <div className="text-[11px] text-slate-500">Limit: {threshold}</div>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${pillStyle}`}
        >
          {status}
        </span>
      </div>
    </div>
  );
};

interface BreakerHealthCardProps {
  breaker: BreakerStateDto | null;
  health?: BreakerHealthDto | null;
  metrics: BreakerMetricsDto | null;
  isAdmin: boolean;
  busyAction: string | null;
  onEvaluate: () => void;
  onReset: () => void;
}

export const BreakerHealthCard: React.FC<BreakerHealthCardProps> = ({
  breaker,
  health,
  metrics,
  isAdmin,
  busyAction,
  onEvaluate,
  onReset,
}) => {
  const [range, setRange] = useState<'7d' | '30d'>('7d');
  const [history, setHistory] = useState<BreakerHistoryPoint[]>([]);
  const [activeDoc, setActiveDoc] = useState<{
    title: string;
    content: string;
    bullets: string[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ points: BreakerHistoryPoint[] }>(`/api/autopilot/breaker/history?range=${range}`)
      .then((res) => {
        if (active) setHistory(res.points ?? []);
      })
      .catch(() => {
        if (active) setHistory([]);
      });
    return () => {
      active = false;
    };
  }, [range, breaker?.bounceRate, breaker?.complaintRate, breaker?.tripped]);

  const bounceThreshold = breaker?.bounceThreshold ?? 0.02;
  const complaintThreshold = breaker?.complaintThreshold ?? 0.001;
  const minBalance = breaker?.minBalanceThreshold ?? 100;
  const bounceRate = breaker?.bounceRate ?? 0;
  const complaintRate = breaker?.complaintRate ?? 0;
  const balance = breaker?.providerBalance;

  const scoreObj =
    health ??
    computeClientHealthScore({
      tripped: Boolean(breaker?.tripped),
      bounceRate,
      complaintRate,
      providerBalance: balance,
      bounceThreshold,
      complaintThreshold,
      minBalanceThreshold: minBalance,
    });

  const bounceStatus: 'safe' | 'warning' | 'tripped' =
    bounceRate > bounceThreshold
      ? 'tripped'
      : bounceRate > bounceThreshold * 0.75
      ? 'warning'
      : 'safe';

  const complaintStatus: 'safe' | 'warning' | 'tripped' =
    complaintRate > complaintThreshold
      ? 'tripped'
      : complaintRate > complaintThreshold * 0.75
      ? 'warning'
      : 'safe';

  const balanceStatus: 'safe' | 'warning' | 'tripped' =
    balance == null
      ? 'safe'
      : balance < minBalance
      ? 'tripped'
      : balance < minBalance * 1.5
      ? 'warning'
      : 'safe';

  return (
    <section className="rounded-2xl border border-white/85 bg-white/85 p-5 shadow-sm backdrop-blur-md space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-14 w-14 flex-col items-center justify-center rounded-2xl font-bold shadow-sm ${
              breaker?.tripped
                ? 'bg-rose-600 text-white'
                : scoreObj.score >= 85
                ? 'bg-emerald-600 text-white'
                : 'bg-amber-500 text-white'
            }`}
          >
            <span className="text-xl leading-none">{scoreObj.score}</span>
            <span className="text-[10px] font-medium opacity-90">/ 100</span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Deliverability Protection — {scoreObj.label}
              </h2>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  breaker?.tripped
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                }`}
              >
                {breaker?.tripped ? 'Paused by Circuit Breaker' : 'Armed & Healthy'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Rolling {breaker?.windowHours ?? 24}h window · {metrics?.totalSent ?? 0} sends ·{' '}
              {metrics?.bouncedCount ?? 0} hard bounces · {metrics?.complaintCount ?? 0} complaints
              (needs {metrics?.minSample ?? 20}+ sends to trip on rates)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {(['7d', '30d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  range === r ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          {isAdmin && (
            <>
              <button
                type="button"
                disabled={busyAction === 'eval-breaker'}
                onClick={onEvaluate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Activity className="h-3.5 w-3.5" />
                Check Health Now
              </button>
              {breaker?.tripped && (
                <button
                  type="button"
                  disabled={busyAction === 'reset-breaker'}
                  onClick={onReset}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <Zap className="h-3.5 w-3.5" />
                  Approve Reset &amp; Resume
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
        <MetricRow
          label="Bounce Rate"
          value={`${(bounceRate * 100).toFixed(2)}%`}
          threshold={`< ${(bounceThreshold * 100).toFixed(1)}%`}
          status={bounceStatus}
          tooltip="Percentage of sent emails rejected permanently (hard bounces). High bounce rates hurt domain reputation."
          sparklineValues={history.map((p) => p.bounceRate * 100)}
          onLearnMore={() =>
            setActiveDoc({
              title: 'Why Bounce Rate Matters',
              content:
                'Hard bounces happen when an address does not exist or its mail server permanently rejects delivery. Inbox providers penalize senders above 2%.',
              bullets: [
                'Verify new CSV lists with Lead Verification before enrolling them.',
                'PulseMail automatically suppresses hard-bounced addresses.',
                'If bounce rate exceeds the threshold, warm-ups and sequences pause automatically.',
              ],
            })
          }
        />

        <MetricRow
          label="Complaint Rate"
          value={`${(complaintRate * 100).toFixed(3)}%`}
          threshold={`< ${(complaintThreshold * 100).toFixed(2)}%`}
          status={complaintStatus}
          tooltip="Percentage of recipients who clicked 'Report Spam'. Keep this below 0.1% to stay out of spam folders."
          sparklineValues={history.map((p) => p.complaintRate * 100)}
          onLearnMore={() =>
            setActiveDoc({
              title: 'Understanding Spam Complaints',
              content:
                'When a recipient marks your email as spam, your provider reports a complaint webhook. Even small spikes above 0.1% can trigger mailbox blocks.',
              bullets: [
                'Always include a clear one-click unsubscribe link (auto-included by PulseMail).',
                'Target relevant contacts and keep warm-up ramps gradual.',
                'Any complaint immediately adds the address to your global Suppression List.',
              ],
            })
          }
        />

        <MetricRow
          label="Provider Balance"
          value={
            balance != null
              ? `${balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${metrics?.currency ?? ''}`
              : 'Not metered'
          }
          threshold={`> ${minBalance.toFixed(0)} ${metrics?.currency ?? ''}`}
          status={balanceStatus}
          tooltip="Remaining credit balance on your configured mail provider. Sending pauses automatically before credits hit zero."
          sparklineValues={history.map((p) => p.healthScore)}
          onLearnMore={() =>
            setActiveDoc({
              title: 'Provider Credit Guardrail',
              content:
                'For metered API providers (such as Infobip or Infobip), PulseMail monitors your remaining account balance so campaigns do not fail mid-sequence.',
              bullets: [
                'If balance drops below the minimum reserve, new dispatches pause cleanly.',
                'SMTP and non-metered providers show "Not metered" and stay healthy.',
              ],
            })
          }
        />
      </div>

      <div
        className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${
          breaker?.tripped
            ? 'border-rose-200 bg-rose-50 text-rose-800'
            : 'border-teal-200/80 bg-teal-50/60 text-slate-700'
        }`}
      >
        {breaker?.tripped ? (
          <>
            <strong>Sending is paused for your protection:</strong>{' '}
            {breaker.reason || 'A deliverability safety limit was crossed.'} Clean your audience or
            top up credits, then click <strong>Approve Reset &amp; Resume</strong> to restart queued
            sequences and warm-ups.
          </>
        ) : (
          <>
            <strong>All metrics are within safe limits.</strong> Your sending reputation is healthy.
            The circuit breaker will automatically pause sending if bounce, complaint, or balance
            thresholds are crossed.
          </>
        )}
      </div>

      {activeDoc && (
        <ContextualDocModal
          title={activeDoc.title}
          content={activeDoc.content}
          bullets={activeDoc.bullets}
          onClose={() => setActiveDoc(null)}
        />
      )}
    </section>
  );
};
