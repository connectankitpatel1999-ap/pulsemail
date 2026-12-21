import React, { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import type { AnalyzeDashboardPayload } from '../../components/AnalyzeBentoWidgets';
import type { ExecutiveSummaryPayload } from './ExecutiveOverviewWidgets';

export const ExecutiveSnapshotPrintModal: React.FC<{
  open: boolean;
  onClose: () => void;
  dashboard: AnalyzeDashboardPayload;
  executive: ExecutiveSummaryPayload;
  campaignScopeLabel: string;
}> = ({ open, onClose, dashboard, executive, campaignScopeLabel }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const { kpis } = dashboard;
  const { healthScore, domainHighlights, campaignHighlights, alerts } = executive;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Executive Snapshot Export"
    >
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #executive-snapshot-sheet,
          #executive-snapshot-sheet * {
            visibility: visible !important;
          }
          #executive-snapshot-sheet {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            padding: 24px !important;
            margin: 0 !important;
            box-shadow: none !important;
            border: none !important;
            background: #ffffff !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      <div className="my-4 w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Toolbar (hidden when printing) */}
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Executive Snapshot Preview</h2>
            <p className="text-xs text-slate-500">
              Print-ready executive brief (choose &ldquo;Save as PDF&rdquo; in print dialog)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save as PDF
            </button>
            <button
              type="button"
              aria-label="Close Executive Snapshot"
              onClick={onClose}
              className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Document */}
        <div id="executive-snapshot-sheet" className="space-y-6 p-6 text-slate-900 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
                PulseMail · Executive Deliverability Snapshot
              </span>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
                {campaignScopeLabel}
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Window: {new Date(executive.window.start).toLocaleDateString()} –{' '}
                {new Date(executive.window.end).toLocaleDateString()} · Generated{' '}
                {new Date(executive.freshness.computedAt).toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-right">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                Deliverability Health
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {healthScore.score === null ? 'Insufficient data' : `${healthScore.score} / 100`}
              </div>
              <div className="text-[11px] font-medium text-slate-600">{healthScore.label}</div>
            </div>
          </div>

          {/* Delivery Funnel Summary */}
          <div>
            <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              1. Funnel &amp; Cost Overview
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: 'Sent', value: kpis.totalSent.value.toLocaleString() },
                { label: 'Delivery Rate', value: `${kpis.deliveryRate.value.toFixed(1)}%` },
                { label: 'Open Rate', value: `${kpis.openRate.value.toFixed(1)}%` },
                { label: 'Click Rate', value: `${kpis.clickRate.value.toFixed(1)}%` },
                {
                  label: 'Total Spend',
                  value: `${dashboard.summary.currency} ${dashboard.summary.totalCost.toFixed(2)}`,
                },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">{stat.label}</div>
                  <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Domain Health */}
          <div>
            <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              2. Sender Domain Health
            </h2>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5">Domain</th>
                  <th className="py-1.5 text-right">Sent</th>
                  <th className="py-1.5 text-right">Delivery %</th>
                  <th className="py-1.5 text-right">Open %</th>
                  <th className="py-1.5 text-right">Complaints</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {domainHighlights.topDomains.map((dom) => (
                  <tr key={dom.domain}>
                    <td className="py-1.5 font-mono font-medium">{dom.domain}</td>
                    <td className="py-1.5 text-right">{dom.totalSent.toLocaleString()}</td>
                    <td className="py-1.5 text-right">{dom.deliveryRate.toFixed(1)}%</td>
                    <td className="py-1.5 text-right">{dom.openRate.toFixed(1)}%</td>
                    <td className="py-1.5 text-right">{dom.spamComplaints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Top Campaigns */}
          <div>
            <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              3. Top Performing Campaigns
            </h2>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5">Campaign</th>
                  <th className="py-1.5 text-right">Sent</th>
                  <th className="py-1.5 text-right">Delivery %</th>
                  <th className="py-1.5 text-right">Open %</th>
                  <th className="py-1.5 text-right">Click %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {campaignHighlights.topCampaigns.slice(0, 5).map((camp) => (
                  <tr key={camp.id}>
                    <td className="py-1.5 font-medium">{camp.name}</td>
                    <td className="py-1.5 text-right">{camp.totalSent.toLocaleString()}</td>
                    <td className="py-1.5 text-right">{camp.deliveryRate.toFixed(1)}%</td>
                    <td className="py-1.5 text-right">{camp.openRate.toFixed(1)}%</td>
                    <td className="py-1.5 text-right">{camp.clickRate.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Risks & Opportunities */}
          <div>
            <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              4. Risks &amp; Opportunities
            </h2>
            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500">No threshold alerts triggered in this period.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {alerts.map((alert) => (
                  <li key={alert.id} className="rounded-xl border border-slate-200 p-2.5">
                    <div className="font-semibold">
                      [{alert.kind.toUpperCase()}] {alert.title} ({alert.metricLabel})
                    </div>
                    <div className="mt-0.5 text-slate-600">{alert.detail}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
