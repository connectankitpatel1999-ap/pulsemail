import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileBarChart2,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';
import { StatusBadge } from '../../../components/StatusBadge';
import { AutomationRun, AutomationStepState } from '../../../types';
import {
  ReportType,
  getDisplaySteps,
  mapPipelineToPlainStatus,
} from '../automationWizardHelpers';

const REPORT_TYPES: Array<{ type: ReportType; label: string }> = [
  { type: 'send_logs_csv', label: 'Send Logs CSV' },
  { type: 'campaign_summary_csv', label: 'Campaign Summary CSV' },
  { type: 'campaign_summary_html', label: 'Campaign Report HTML' },
];

function StepIcon({ status }: { status: AutomationStepState['status'] }) {
  if (status === 'done') return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
  if (status === 'running') return <Loader2 className="h-4 w-4 animate-spin text-teal-700" />;
  if (status === 'waiting_approval') return <ShieldAlert className="h-4 w-4 text-amber-600" />;
  if (status === 'failed') return <XCircle className="h-4 w-4 text-rose-600" />;
  if (status === 'cancelled') return <XCircle className="h-4 w-4 text-slate-500" />;
  return <Clock className="h-4 w-4 text-slate-400" />;
}

interface ProgressTrackerProps {
  activeRun: AutomationRun;
  summaryRef: React.RefObject<HTMLDivElement>;
  actionBusy: boolean;
  cancelling: boolean;
  exportingReport: boolean;
  onExportReport: (type: ReportType) => void;
  onReplayCelebration: () => void;
  onRetry: () => void;
  onCancel: () => void;
  onGoToApproval?: () => void;
}

export const ProgressTracker: React.FC<ProgressTrackerProps> = ({
  activeRun,
  summaryRef,
  actionBusy,
  cancelling,
  exportingReport,
  onExportReport,
  onReplayCelebration,
  onRetry,
  onCancel,
  onGoToApproval,
}) => {
  const [reportMenuOpen, setReportMenuOpen] = useState(false);
  const [showTechLog, setShowTechLog] = useState(false);
  const reportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!reportMenuOpen) return;
    const onOutsideClick = (event: PointerEvent) => {
      if (reportMenuRef.current && !reportMenuRef.current.contains(event.target as Node)) {
        setReportMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onOutsideClick);
    return () => document.removeEventListener('pointerdown', onOutsideClick);
  }, [reportMenuOpen]);

  const plainStatus = mapPipelineToPlainStatus(activeRun);
  const summary = activeRun.summaryData;
  const delivery = summary?.delivery;
  const canRetry =
    activeRun.status === 'FAILED' ||
    (activeRun.status === 'COMPLETED' && (delivery?.FAILED ?? 0) > 0);
  const steps = getDisplaySteps(activeRun);
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const progressPct = Math.round((doneCount / Math.max(1, steps.length)) * 100);

  const toneStyle =
    plainStatus.tone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : plainStatus.tone === 'warning'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : plainStatus.tone === 'danger'
      ? 'border-rose-200 bg-rose-50 text-rose-900'
      : plainStatus.tone === 'info'
      ? 'border-teal-200 bg-teal-50 text-teal-950'
      : 'border-slate-200 bg-slate-50 text-slate-700';

  return (
    <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      {/* Run Header + Export Reports Dropdown */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-900">{activeRun.name}</h2>
            <StatusBadge value={activeRun.status} />
            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${toneStyle}`}>
              {plainStatus.label}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Started {new Date(activeRun.createdAt).toLocaleString()} · {plainStatus.detail}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div ref={reportMenuRef} className="relative">
            <button
              type="button"
              disabled={exportingReport}
              aria-expanded={reportMenuOpen}
              onClick={() => setReportMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
            >
              {exportingReport ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileBarChart2 className="h-3.5 w-3.5" />
              )}
              Export Reports
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {reportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-30 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
              >
                {REPORT_TYPES.map((rep) => (
                  <button
                    key={rep.type}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setReportMenuOpen(false);
                      onExportReport(rep.type);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-900"
                  >
                    <Download className="h-3.5 w-3.5 text-indigo-600" />
                    {rep.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeRun.status === 'AWAITING_APPROVAL' && onGoToApproval && (
            <button
              type="button"
              onClick={onGoToApproval}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Open Approval Review
            </button>
          )}

          {activeRun.status === 'COMPLETED' && (
            <button
              type="button"
              onClick={onReplayCelebration}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Replay Celebration
            </button>
          )}

          {canRetry && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {activeRun.status === 'FAILED' ? 'Resume From Failed Step' : 'Retry Failed Emails'}
            </button>
          )}

          {(activeRun.status === 'RUNNING' ||
            activeRun.status === 'AWAITING_APPROVAL' ||
            activeRun.status === 'DISPATCHING') && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {cancelling ? 'Cancelling...' : 'Cancel Run'}
            </button>
          )}
        </div>
      </div>

      {/* Plain-Language Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800">{plainStatus.label}</span>
          <span className="text-[11px] text-slate-500">
            {doneCount} of {steps.length} backend stages complete ({progressPct}%)
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              activeRun.status === 'FAILED'
                ? 'bg-rose-500'
                : activeRun.status === 'COMPLETED'
                ? 'bg-emerald-500'
                : activeRun.status === 'AWAITING_APPROVAL'
                ? 'bg-amber-500'
                : 'bg-teal-600'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Delivery Summary (Celebration Landing Ref) */}
      {delivery && (
        <div ref={summaryRef} className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            {activeRun.status === 'COMPLETED' ? 'Final Automation Summary' : 'Live Send Progress'}
          </h3>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: 'Sent', value: delivery.SENT, tone: 'text-emerald-700' },
              { label: 'Queued', value: delivery.QUEUED, tone: 'text-sky-700' },
              { label: 'Skipped / Suppressed', value: delivery.SKIPPED, tone: 'text-slate-700' },
              { label: 'Failed', value: delivery.FAILED, tone: 'text-rose-700' },
              { label: 'Bounced', value: delivery.BOUNCED, tone: 'text-orange-700' },
            ].map((tile) => (
              <div key={tile.label} className="rounded-lg bg-white p-3 text-xs">
                <div className="text-slate-500">{tile.label}</div>
                <div className={`text-lg font-semibold ${tile.tone}`}>{tile.value}</div>
              </div>
            ))}
          </div>

          {summary?.manualAttention && summary.manualAttention.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Items Requiring Manual Attention
              </div>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                {summary.manualAttention.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>

              {summary.failedItems && summary.failedItems.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-amber-200 pt-2">
                  {summary.failedItems.map((f) => (
                    <div key={f.recipientEmail} className="break-all font-mono text-[11px]">
                      {f.recipientEmail} ({f.status}): {f.lastError || 'Unknown error'}
                    </div>
                  ))}
                </div>
              )}

              {summary.validation?.invalidSamples && summary.validation.invalidSamples.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-amber-200 pt-2">
                  {summary.validation.invalidSamples.map((inv, idx) => (
                    <div key={idx} className="break-all font-mono text-[11px]">
                      {inv.source}: &quot;{inv.value}&quot; — {inv.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {summary?.sentSamples && summary.sentSamples.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
              <div className="mb-1.5 font-semibold text-slate-800">Delivered Message IDs</div>
              <div className="space-y-1 font-mono text-[11px] text-slate-600">
                {summary.sentSamples.map((s) => (
                  <div key={s.recipientEmail} className="break-all">
                    {s.recipientEmail} → {s.providerMessageId || 'accepted'}
                    {s.sandboxTarget ? ` (sandbox: ${s.sandboxTarget})` : ''}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Expandable Technical Pipeline Log Drawer */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/60">
        <button
          type="button"
          aria-expanded={showTechLog}
          onClick={() => setShowTechLog((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-slate-700 hover:text-slate-900"
        >
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-slate-500" />
            Technical Pipeline Log (6 Backend Stages)
          </span>
          {showTechLog ? (
            <ChevronUp className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          )}
        </button>

        {showTechLog && (
          <div className="space-y-2 border-t border-slate-200 p-4">
            {steps.map((step) => (
              <div
                key={step.id}
                className="flex items-start gap-3 rounded-lg border border-slate-200/80 bg-white px-3.5 py-2.5"
              >
                <div className="mt-0.5">
                  <StepIcon status={step.status} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      <code className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-700">
                        {step.id}
                      </code>
                      {step.label}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-slate-400">
                      {step.status}
                      {step.attempts > 1 ? ` · ${step.attempts} tries` : ''}
                      {step.updatedAt ? ` · ${new Date(step.updatedAt).toLocaleTimeString()}` : ''}
                    </span>
                  </div>
                  {step.detail && <p className="mt-0.5 text-xs text-slate-600">{step.detail}</p>}
                  {step.error && <p className="mt-1 text-xs font-medium text-rose-700">{step.error}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
