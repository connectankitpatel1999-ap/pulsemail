import React, { useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  MailCheck,
  MousePointerClick,
  Send,
  X,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import type { EnrichedCampaignRow } from './campaignsTableHelpers';

function formatFullSentDate(iso: string | null): string {
  if (!iso) return 'Not sent yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRate(val: number): string {
  const rounded = Number(val.toFixed(1));
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export const CampaignDetailDrawer: React.FC<{
  campaign: EnrichedCampaignRow | null;
  usesAcceptedFallback: boolean;
  onClose: () => void;
  onViewSendLogs: (campaignId: string) => void;
}> = ({ campaign, usesAcceptedFallback, onClose, onViewSendLogs }) => {
  useEffect(() => {
    if (!campaign) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [campaign, onClose]);

  if (!campaign) return null;

  const isHealthy = campaign.unsubscribes === 0 && campaign.spamComplaints === 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Campaign breakdown for ${campaign.name}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl">
        {/* Drawer Header */}
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge value={campaign.status} />
              {campaign.isDirectApi && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  Direct API
                </span>
              )}
              <span className="text-[11px] text-slate-500">
                Sent: {formatFullSentDate(campaign.sentDate)}
              </span>
            </div>
            <h2 className="mt-1.5 truncate text-base font-bold text-slate-900">
              {campaign.name}
            </h2>
          </div>

          <button
            type="button"
            aria-label="Close campaign details"
            onClick={onClose}
            className="rounded-xl border border-slate-200 p-1.5 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
          {/* Volume & Cost */}
          <div className="grid grid-cols-3 gap-3 tabular-nums">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Send className="h-3.5 w-3.5 text-teal-700" />
                Total Sent
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {campaign.totalSent.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-[11px] text-slate-500">Accepted</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {campaign.totalAccepted.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="text-[11px] text-slate-500">Total Cost</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {campaign.currency} {campaign.cost.toFixed(2)}
              </div>
            </div>
          </div>

          {/* Delivery Section */}
          <section className="rounded-xl border border-slate-200/80 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <MailCheck className="h-4 w-4 text-teal-700" />
                Delivery Breakdown
              </div>
              <span className="font-bold text-teal-700 tabular-nums">
                {campaign.totalSent > 0
                  ? `${formatRate(campaign.deliveryPct)} (${campaign.delivered.toLocaleString()} delivered)`
                  : '—'}
              </span>
            </div>

            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-teal-600 transition-all"
                style={{ width: `${campaign.deliveryPct}%` }}
              />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 tabular-nums">
              <div>
                <span className="text-[11px] text-slate-500">Total Bounced</span>
                <div className="mt-0.5 font-semibold text-amber-700">
                  {campaign.bounced > 0
                    ? `${formatRate(campaign.bouncedPct)} (${campaign.bounced.toLocaleString()})`
                    : '—'}
                </div>
              </div>
              <div>
                <span className="text-[11px] text-slate-500">Hard Bounces</span>
                <div className="mt-0.5 font-semibold text-rose-700">
                  {campaign.hardBounced > 0 ? campaign.hardBounced.toLocaleString() : '—'}
                </div>
              </div>
              <div>
                <span className="text-[11px] text-slate-500">Soft Bounces</span>
                <div className="mt-0.5 font-semibold text-slate-700">
                  {campaign.softBounced > 0 ? campaign.softBounced.toLocaleString() : '—'}
                </div>
              </div>
            </div>
          </section>

          {/* Engagement Section */}
          <section className="rounded-xl border border-slate-200/80 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <MousePointerClick className="h-4 w-4 text-teal-700" />
                Engagement Breakdown
              </div>
              <span className="text-[11px] text-slate-500">
                Denominator: {usesAcceptedFallback ? 'Accepted (Fallback)' : 'Delivered'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-3 tabular-nums">
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-[11px] text-slate-500">Unique Opens</span>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  {campaign.uniqueOpens > 0
                    ? `${formatRate(campaign.openPct)} (${campaign.uniqueOpens.toLocaleString()})`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-[11px] text-slate-500">Unique Clicks</span>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  {campaign.uniqueClicks > 0
                    ? `${formatRate(campaign.clickPct)} (${campaign.uniqueClicks.toLocaleString()})`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-[11px] text-slate-500">Total Clicks</span>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  {campaign.totalClicks > 0 ? campaign.totalClicks.toLocaleString() : '—'}
                </div>
              </div>
            </div>
          </section>

          {/* Risk Signals Section */}
          <section
            className={`rounded-xl border p-4 ${
              isHealthy
                ? 'border-emerald-200/80 bg-emerald-50/50'
                : campaign.spamComplaints > 0
                  ? 'border-rose-200 bg-rose-50/60'
                  : 'border-amber-200 bg-amber-50/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                {isHealthy ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                )}
                Reputation &amp; Risk Signals
              </div>
              {isHealthy && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Healthy
                </span>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 tabular-nums">
              <div>
                <span className="text-[11px] text-slate-600">Unsubscribes</span>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  {campaign.unsubscribes.toLocaleString()}
                </div>
              </div>
              <div>
                <span className="text-[11px] text-slate-600">Spam Complaints</span>
                <div
                  className={`mt-0.5 text-sm font-bold ${
                    campaign.spamComplaints > 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {campaign.spamComplaints.toLocaleString()}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Drawer Footer */}
        <footer className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/80 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => onViewSendLogs(campaign.id)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-teal-700"
          >
            <FileText className="h-3.5 w-3.5" />
            View in Send Logs →
          </button>
        </footer>
      </aside>
    </div>
  );
};
