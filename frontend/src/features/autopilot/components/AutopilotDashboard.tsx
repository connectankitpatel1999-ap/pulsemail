import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  HelpCircle,
  Inbox,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { StatusBadge } from '../../../components/StatusBadge';
import { apiRequest, ApiError } from '../../../lib/api';
import { RecipientList, Template, User } from '../../../types';
import {
  SEQUENCE_PRESETS_FALLBACK,
  WARMUP_PRESETS_FALLBACK,
  estimateWarmupCompletionDays,
} from '../presets';
import {
  BreakerHealthDto,
  BreakerMetricsDto,
  BreakerStateDto,
  InboundReplyDto,
  SequenceDto,
  SequenceTemplatePresetDto,
  VerificationBatchDto,
  WarmupPlanDto,
  WarmupTemplatePresetDto,
  WizardGoal,
} from '../types';
import { AutopilotSetupWizard } from './AutopilotSetupWizard';
import { BreakerHealthCard, HealthScoreCard } from './BreakerHealthCard';
import { AUTOPILOT_TOUR_STORAGE_KEY, AutopilotTour } from './HelpTooltip';
import { LeadVerificationUploader } from './LeadVerificationUploader';

interface AutopilotDashboardProps {
  user: User;
  onNavigateInbox?: () => void;
}

export const AutopilotDashboard: React.FC<AutopilotDashboardProps> = ({
  user,
  onNavigateInbox,
}) => {
  const isAdmin = user.role === 'ADMIN';
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [breaker, setBreaker] = useState<BreakerStateDto | null>(null);
  const [breakerHealth, setBreakerHealth] = useState<BreakerHealthDto | null>(null);
  const [breakerMetrics, setBreakerMetrics] = useState<BreakerMetricsDto | null>(null);
  const [breakerExpanded, setBreakerExpanded] = useState(false);

  const [sequences, setSequences] = useState<SequenceDto[]>([]);
  const [plans, setPlans] = useState<WarmupPlanDto[]>([]);
  const [batches, setBatches] = useState<VerificationBatchDto[]>([]);
  const [replies, setReplies] = useState<InboundReplyDto[]>([]);
  const [lists, setLists] = useState<RecipientList[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [seqPresets, setSeqPresets] = useState<SequenceTemplatePresetDto[]>(
    SEQUENCE_PRESETS_FALLBACK
  );
  const [warmupPresets, setWarmupPresets] = useState<WarmupTemplatePresetDto[]>(
    WARMUP_PRESETS_FALLBACK
  );

  // Wizard & inspection modals
  const [wizardState, setWizardState] = useState<{
    open: boolean;
    goal: WizardGoal;
    startAtStep2: boolean;
  }>({ open: false, goal: 'sequence', startAtStep2: false });

  const [inspectedBatch, setInspectedBatch] = useState<VerificationBatchDto | null>(null);
  const [runTour, setRunTour] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(AUTOPILOT_TOUR_STORAGE_KEY) !== 'true';
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bRes, sRes, rRes, wRes, vRes, lRes, tRes, pRes] = await Promise.all([
        apiRequest<{
          breaker: BreakerStateDto;
          health?: BreakerHealthDto;
          metrics?: BreakerMetricsDto;
        }>('/api/autopilot/breaker'),
        apiRequest<{ sequences: SequenceDto[] }>('/api/autopilot/sequences'),
        apiRequest<{ replies: InboundReplyDto[] }>('/api/autopilot/replies'),
        apiRequest<{ plans: WarmupPlanDto[] }>('/api/autopilot/warmup'),
        apiRequest<{ batches: VerificationBatchDto[] }>('/api/autopilot/verify-batches'),
        apiRequest<{ lists: RecipientList[] }>('/api/lists'),
        apiRequest<{ templates: Template[] }>('/api/templates'),
        apiRequest<{
          sequenceTemplates: SequenceTemplatePresetDto[];
          warmupTemplates: WarmupTemplatePresetDto[];
        }>('/api/autopilot/presets').catch(() => ({
          sequenceTemplates: SEQUENCE_PRESETS_FALLBACK,
          warmupTemplates: WARMUP_PRESETS_FALLBACK,
        })),
      ]);
      setBreaker(bRes.breaker);
      setBreakerHealth(bRes.health ?? null);
      setBreakerMetrics(bRes.metrics ?? null);
      if (bRes.breaker.tripped) setBreakerExpanded(true);
      setSequences(sRes.sequences);
      setReplies(rRes.replies);
      setPlans(wRes.plans);
      setBatches(vRes.batches);
      setLists(lRes.lists);
      setTemplates(tRes.templates);
      if (pRes.sequenceTemplates?.length) setSeqPresets(pRes.sequenceTemplates);
      if (pRes.warmupTemplates?.length) setWarmupPresets(pRes.warmupTemplates);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load autopilot data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const openWizard = (goal: WizardGoal, startAtStep2 = true) => {
    setWizardState({ open: true, goal, startAtStep2 });
  };

  const classificationBadge = (reply: InboundReplyDto) => {
    const pct = Math.round((reply.confidence ?? 0.5) * 100);
    const styles: Record<InboundReplyDto['classification'], string> = {
      POSITIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      OOO: 'bg-amber-50 text-amber-700 border-amber-200',
      UNSUBSCRIBE: 'bg-rose-50 text-rose-700 border-rose-200',
      NEUTRAL: 'bg-slate-100 text-slate-700 border-slate-200',
    };
    const labelMap: Record<InboundReplyDto['classification'], string> = {
      POSITIVE: 'Positive',
      OOO: 'OOO',
      UNSUBSCRIBE: 'Unsubscribe',
      NEUTRAL: 'Neutral',
    };
    return (
      <span
        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles[reply.classification]}`}
      >
        {labelMap[reply.classification]} · {pct}%
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <AutopilotTour run={runTour} onFinish={() => setRunTour(false)} />

      {/* Header with HealthScoreCard & QuickActions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
              <Repeat className="h-5 w-5 text-teal-600" />
              Autopilot Engine
            </h1>
            <button
              type="button"
              onClick={() => setRunTour(true)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:text-teal-700"
            >
              <HelpCircle className="h-3 w-3" />
              Guided Tour
            </button>
          </div>
          <p className="text-sm text-slate-500">
            Launch follow-up sequences, warm up sending domains, and verify leads with automatic
            deliverability protection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <HealthScoreCard
            breaker={breaker}
            health={breakerHealth}
            expanded={breakerExpanded}
            onToggleExpand={() => setBreakerExpanded((v) => !v)}
          />

          <div data-tour="quick-actions" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openWizard('sequence', true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              New Sequence
            </button>
            <button
              type="button"
              onClick={() => openWizard('warmup', true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100"
            >
              <Flame className="h-3.5 w-3.5" />
              New Warm-up
            </button>
            <button
              type="button"
              onClick={() => openWizard('verify', true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Verify Leads
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              aria-label="Refresh autopilot dashboard"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {breakerExpanded && (
        <BreakerHealthCard
          breaker={breaker}
          health={breakerHealth}
          metrics={breakerMetrics}
          isAdmin={isAdmin}
          busyAction={busyAction}
          onEvaluate={() =>
            void runAction('eval-breaker', async () => {
              await apiRequest('/api/autopilot/breaker/evaluate', { method: 'POST' });
              setNotice('Deliverability health evaluated.');
            })
          }
          onReset={() =>
            void runAction('reset-breaker', async () => {
              await apiRequest('/api/autopilot/breaker/reset', { method: 'POST' });
              setNotice('Circuit breaker reset and paused workflows resumed.');
            })
          }
        />
      )}

      {/* Unified Dashboard Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* SequenceCardList */}
        <section
          data-tour="sequences-card"
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-6"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Repeat className="h-4 w-4 text-teal-600" />
                Follow-up Sequences ({sequences.length})
              </h2>
              <p className="text-xs text-slate-500">
                Automated cadences that stop on reply or unsubscribe
              </p>
            </div>
            <button
              type="button"
              onClick={() => openWizard('sequence', true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Create
            </button>
          </div>

          {sequences.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2.5">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-100 text-teal-700">
                <Sparkles className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold text-slate-800">
                No sequences yet? Create your first follow-up cadence
              </p>
              <p className="text-[11px] text-slate-500">
                Start with a 3-touch outbound preset and enroll a list in one guided flow.
              </p>
              <button
                type="button"
                onClick={() => openWizard('sequence', true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Launch Guided Wizard
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {sequences.map((seq) => (
                <div
                  key={seq.id}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-slate-900">{seq.name}</h3>
                        <StatusBadge value={seq.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Enrolled: <strong>{seq._count?.enrollments ?? 0}</strong>
                        {seq.list ? ` · List: ${seq.list.name}` : ' · No list selected yet'}
                      </p>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1.5">
                        {seq.status === 'DRAFT' && seq.listId && (
                          <button
                            type="button"
                            disabled={busyAction === `enroll-${seq.id}`}
                            onClick={() =>
                              void runAction(`enroll-${seq.id}`, async () => {
                                await apiRequest(`/api/autopilot/sequences/${seq.id}/enroll`, {
                                  method: 'POST',
                                  body: JSON.stringify({ listId: seq.listId }),
                                });
                                setNotice(`Sequence "${seq.name}" enrolled and active.`);
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            Enroll &amp; Start
                          </button>
                        )}
                        {seq.status === 'ACTIVE' && (
                          <button
                            type="button"
                            disabled={busyAction === `pause-${seq.id}`}
                            onClick={() =>
                              void runAction(`pause-${seq.id}`, async () => {
                                await apiRequest(`/api/autopilot/sequences/${seq.id}/pause`, {
                                  method: 'POST',
                                });
                                setNotice(`Sequence "${seq.name}" paused.`);
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pause className="h-3 w-3" />
                            Pause
                          </button>
                        )}
                        {seq.status === 'PAUSED' && (
                          <button
                            type="button"
                            disabled={busyAction === `resume-${seq.id}`}
                            onClick={() =>
                              void runAction(`resume-${seq.id}`, async () => {
                                await apiRequest(`/api/autopilot/sequences/${seq.id}/resume`, {
                                  method: 'POST',
                                });
                                setNotice(`Sequence "${seq.name}" resumed.`);
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-700"
                          >
                            <Play className="h-3 w-3" />
                            Resume
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {seq.steps.map((st) => (
                      <span
                        key={st.id}
                        className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                      >
                        #{st.stepOrder} {st.type === 'EMAIL' ? st.template?.name || 'Email' : `Wait ${st.waitHours ?? 24}h`}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* WarmupPlanCardList */}
        <section
          data-tour="warmup-card"
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Flame className="h-4 w-4 text-amber-500" />
                Daily Warm-up Plans ({plans.length})
              </h2>
              <p className="text-xs text-slate-500">
                Gradual daily volume ramps with segment priority
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {isAdmin && plans.some((p) => p.status === 'ACTIVE') && (
                <button
                  type="button"
                  disabled={busyAction === 'run-slice'}
                  onClick={() =>
                    void runAction('run-slice', async () => {
                      const res = await apiRequest<{
                        dispatched?: number;
                        slicesDispatched?: number;
                        skipped?: boolean;
                        reason?: string;
                      }>('/api/autopilot/warmup/run-slice', { method: 'POST' });
                      const count = res.dispatched ?? res.slicesDispatched ?? 0;
                      setNotice(
                        res.skipped
                          ? `Skipped: ${res.reason || 'Breaker active'}`
                          : `Dispatched ${count} daily warm-up send(s).`
                      );
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Play className="h-3 w-3" />
                  Run Today&apos;s Slice
                </button>
              )}
              <button
                type="button"
                onClick={() => openWizard('warmup', true)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Create
              </button>
            </div>
          </div>

          {plans.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2.5">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
                <Flame className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold text-slate-800">
                No warm-up plans running yet
              </p>
              <p className="text-[11px] text-slate-500">
                Use a Conservative 14-day or Standard 7-day preset to build domain trust safely.
              </p>
              <button
                type="button"
                onClick={() => openWizard('warmup', true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Build Warm-up Plan
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {plans.map((p) => {
                const totalDays = Math.max(1, p.dailySchedule.length);
                const capToday =
                  p.dailySchedule[Math.min(p.dailySchedule.length - 1, Math.max(0, p.currentDay - 1))] ??
                  50;
                const progressPct = Math.min(100, Math.round((p.currentDay / totalDays) * 100));
                const est = estimateWarmupCompletionDays(
                  p.dailySchedule,
                  p.list?._count?.contacts ?? 0
                );

                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                          <StatusBadge value={p.status} />
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Day {p.currentDay} of {totalDays} · Cap:{' '}
                          <strong>{capToday.toLocaleString()}/day</strong> · Est.{' '}
                          {est.estimatedDays}d total
                        </p>
                      </div>

                      {isAdmin && (
                        <div>
                          {p.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(`pause-warmup-${p.id}`, async () => {
                                  await apiRequest(`/api/autopilot/warmup/${p.id}/pause`, {
                                    method: 'POST',
                                  });
                                  setNotice(`Warm-up "${p.name}" paused.`);
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Pause className="h-3 w-3" />
                              Pause
                            </button>
                          )}
                          {p.status === 'PAUSED' && (
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(`resume-warmup-${p.id}`, async () => {
                                  await apiRequest(`/api/autopilot/warmup/${p.id}/resume`, {
                                    method: 'POST',
                                  });
                                  setNotice(`Warm-up "${p.name}" resumed.`);
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-700"
                            >
                              <Play className="h-3 w-3" />
                              Resume
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-teal-600 transition-all"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>List: {p.list?.name ?? 'Audience'}</span>
                        <span>{progressPct}% through ramp</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* VerificationBatchList */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                Lead Verification Batches ({batches.length})
              </h2>
              <p className="text-xs text-slate-500">
                CSV/Excel verification &amp; clean vs. quarantine routing
              </p>
            </div>
            <button
              type="button"
              onClick={() => openWizard('verify', true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Upload CSV
            </button>
          </div>

          {batches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2.5">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold text-slate-800">
                No lead verification batches yet
              </p>
              <p className="text-[11px] text-slate-500">
                Drop in a CSV or Excel sheet to filter out bounces before launching a sequence.
              </p>
              <button
                type="button"
                onClick={() => openWizard('verify', true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Verify Lead File
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {batches.slice(0, 5).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setInspectedBatch(b)}
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50/20"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-slate-900">{b.name}</span>
                    <StatusBadge value={b.status} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-slate-600">
                    <span>
                      Total: <strong>{b.totalCount}</strong>
                    </span>
                    <span className="text-emerald-700">
                      Verified: <strong>{b.verifiedValidCount}</strong>
                    </span>
                    <span className="text-amber-700">
                      Risky: <strong>{b.riskyCount}</strong>
                    </span>
                    <span className="text-rose-700">
                      Invalid: <strong>{b.invalidCount}</strong>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* RecentRepliesPreview */}
        <section
          data-tour="replies-preview"
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-6"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Inbox className="h-4 w-4 text-teal-600" />
                Recent Triaged Replies
              </h2>
              <p className="text-xs text-slate-500">
                Last 5 inbound responses classified automatically
              </p>
            </div>
            {onNavigateInbox && (
              <button
                type="button"
                onClick={onNavigateInbox}
                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                Open Inbox
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {replies.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2.5">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
                <Inbox className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold text-slate-800">No inbound replies yet</p>
              <p className="text-[11px] text-slate-500">
                Replies received via webhooks or IMAP appear in your dedicated Inbox with full
                thread history.
              </p>
              {onNavigateInbox && (
                <button
                  type="button"
                  onClick={onNavigateInbox}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Go to Inbox
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {replies.slice(0, 5).map((reply) => (
                <div
                  key={reply.id}
                  onClick={() => onNavigateInbox?.()}
                  className="cursor-pointer rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 transition hover:border-teal-300 hover:bg-teal-50/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {classificationBadge(reply)}
                      <span className="text-xs font-semibold text-slate-900">{reply.fromEmail}</span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {new Date(reply.receivedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs font-medium text-slate-800">{reply.subject}</p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">{reply.textBody}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Guided 3-Step Setup Wizard */}
      {wizardState.open && (
        <AutopilotSetupWizard
          initialGoal={wizardState.goal}
          startAtStep2={wizardState.startAtStep2}
          isAdmin={isAdmin}
          lists={lists}
          templates={templates}
          sequencePresets={seqPresets}
          warmupPresets={warmupPresets}
          onClose={() => setWizardState((prev) => ({ ...prev, open: false }))}
          onLaunched={async (msg, createdBatch) => {
            setWizardState((prev) => ({ ...prev, open: false }));
            setNotice(msg);
            await loadAll();
            if (createdBatch) {
              setInspectedBatch(createdBatch);
            }
          }}
        />
      )}

      {/* Verification Batch Inspector Modal (Live Progress + Results + Create Eligible/Quarantine List) */}
      {inspectedBatch && (
        <Modal
          title={`Verification Batch · ${inspectedBatch.name}`}
          onClose={() => setInspectedBatch(null)}
          wide
        >
          <LeadVerificationUploader
            batchName={inspectedBatch.name}
            onBatchNameChange={() => undefined}
            eligibleListId={inspectedBatch.eligibleListId ?? ''}
            onEligibleListIdChange={() => undefined}
            quarantineListId={inspectedBatch.quarantineListId ?? ''}
            onQuarantineListIdChange={() => undefined}
            lists={lists}
            activeBatch={inspectedBatch}
            isAdmin={isAdmin}
            onBatchUpdated={(updated) => {
              setInspectedBatch(updated);
              setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
            }}
            onCreateListSuccess={(msg) => {
              setNotice(msg);
              void loadAll();
            }}
          />
        </Modal>
      )}
    </div>
  );
};
