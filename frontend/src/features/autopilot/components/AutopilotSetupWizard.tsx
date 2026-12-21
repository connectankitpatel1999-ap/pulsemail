import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Flame,
  Loader2,
  Repeat,
  Rocket,
  ShieldCheck,
} from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { apiRequest, ApiError } from '../../../lib/api';
import { RecipientList, Template } from '../../../types';
import {
  SEQUENCE_PRESETS_FALLBACK,
  WARMUP_PRESETS_FALLBACK,
  computeStepTimeline,
  createDraftStepId,
  estimateWarmupCompletionDays,
  getTemplateValidationIssues,
} from '../presets';
import {
  DraftStep,
  SequenceTemplatePresetDto,
  VerificationBatchDto,
  WarmupTemplatePresetDto,
  WizardGoal,
} from '../types';
import { LeadVerificationUploader } from './LeadVerificationUploader';
import { SEQUENCE_DRAFT_STORAGE_KEY, SequenceBuilder } from './SequenceBuilder';
import { WarmupScheduleBuilder } from './WarmupScheduleBuilder';

interface AutopilotSetupWizardProps {
  initialGoal?: WizardGoal;
  startAtStep2?: boolean;
  isAdmin: boolean;
  lists: RecipientList[];
  templates: Template[];
  sequencePresets: SequenceTemplatePresetDto[];
  warmupPresets: WarmupTemplatePresetDto[];
  onClose: () => void;
  onLaunched: (notice: string, createdBatch?: VerificationBatchDto) => Promise<void> | void;
}

export const AutopilotSetupWizard: React.FC<AutopilotSetupWizardProps> = ({
  initialGoal = 'sequence',
  startAtStep2 = false,
  isAdmin,
  lists,
  templates,
  sequencePresets,
  warmupPresets,
  onClose,
  onLaunched,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(startAtStep2 ? 2 : 1);
  const [goal, setGoal] = useState<WizardGoal>(initialGoal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sequence state
  const [seqName, setSeqName] = useState('');
  const [seqListId, setSeqListId] = useState('');
  const [seqSteps, setSeqSteps] = useState<DraftStep[]>(() => {
    const preset = (sequencePresets.length > 0 ? sequencePresets : SEQUENCE_PRESETS_FALLBACK)[0];
    let tIdx = 0;
    return preset.steps.map((ps) => ({
      id: createDraftStepId(),
      type: ps.type,
      templateId:
        ps.type === 'EMAIL' && templates.length > 0
          ? templates[tIdx++ % templates.length].id
          : '',
      waitHours: ps.waitHours || 48,
      businessDaysOnly: ps.businessDaysOnly ?? true,
      replyInThread: ps.replyInThread ?? true,
      label: ps.label,
    }));
  });

  // Warm-up state
  const [warmupName, setWarmupName] = useState('');
  const [warmupListId, setWarmupListId] = useState('');
  const [warmupTemplateId, setWarmupTemplateId] = useState(templates[0]?.id ?? '');
  const [warmupSchedule, setWarmupSchedule] = useState<number[]>(() => [
    ...((warmupPresets.length > 0 ? warmupPresets : WARMUP_PRESETS_FALLBACK)[1]?.schedule ?? [
      50, 100, 200, 400, 800, 1200, 1500,
    ]),
  ]);
  const [segmentOrder, setSegmentOrder] = useState<string[]>(['vip', 'engaged']);

  // Verify state
  const [batchName, setBatchName] = useState('');
  const [eligibleListId, setEligibleListId] = useState('');
  const [quarantineListId, setQuarantineListId] = useState('');
  const [verifyLeads, setVerifyLeads] = useState<
    Array<{ email: string; firstName?: string; lastName?: string; company?: string }>
  >([]);

  const selectedSeqList = lists.find((l) => l.id === seqListId);
  const selectedWarmupList = lists.find((l) => l.id === warmupListId);

  const sequenceChecks = useMemo(() => {
    const emailSteps = seqSteps.filter((s) => s.type === 'EMAIL');
    const missingTemplates = emailSteps.filter((s) => !s.templateId);
    const variableWarnings: string[] = [];
    const blockingErrors: string[] = [];

    emailSteps.forEach((st, idx) => {
      const tpl = templates.find((t) => t.id === st.templateId);
      const issue = getTemplateValidationIssues(tpl, selectedSeqList);
      if (issue.blockingPlaceholders.length > 0) {
        blockingErrors.push(`Email #${idx + 1}: ${issue.message}`);
      } else if (issue.unresolvedVariables.length > 0 && issue.message) {
        variableWarnings.push(`Email #${idx + 1}: ${issue.message}`);
      }
    });

    const timeline = computeStepTimeline(seqSteps);
    const totalDays = timeline.length > 0 ? timeline[timeline.length - 1].dayOffset : 0;

    return {
      emailCount: emailSteps.length,
      missingTemplateCount: missingTemplates.length,
      variableWarnings,
      blockingErrors,
      totalDays,
    };
  }, [seqSteps, templates, selectedSeqList]);

  const warmupSummary = useMemo(
    () => estimateWarmupCompletionDays(warmupSchedule, selectedWarmupList?._count?.contacts ?? 0),
    [warmupSchedule, selectedWarmupList]
  );

  const validateBeforeReview = (): boolean => {
    setError(null);
    if (goal === 'sequence') {
      if (!seqName.trim()) {
        setError('Please enter a name for your sequence.');
        return false;
      }
      if (sequenceChecks.missingTemplateCount > 0) {
        setError('Every email step must have a template selected.');
        return false;
      }
      if (sequenceChecks.blockingErrors.length > 0) {
        setError(sequenceChecks.blockingErrors[0]);
        return false;
      }
      return true;
    }

    if (goal === 'warmup') {
      if (!warmupName.trim() || !warmupListId || !warmupTemplateId || warmupSchedule.length === 0) {
        setError('Please fill in the plan name, audience list, email template, and daily schedule.');
        return false;
      }
      return true;
    }

    if (verifyLeads.length === 0) {
      setError('Upload a CSV/Excel file or paste at least one email address to verify.');
      return false;
    }
    return true;
  };

  const handleLaunch = async () => {
    if (!isAdmin) {
      setError('Admin privileges are required to launch Autopilot workflows.');
      return;
    }
    setBusy(true);
    setError(null);

    try {
      if (goal === 'sequence') {
        const created = await apiRequest<{ sequence: { id: string; name: string } }>(
          '/api/autopilot/sequences',
          {
            method: 'POST',
            body: JSON.stringify({
              name: seqName.trim(),
              listId: seqListId || undefined,
              trackReplies: true,
              steps: seqSteps.map((s) =>
                s.type === 'EMAIL'
                  ? {
                      type: 'EMAIL',
                      templateId: s.templateId,
                      replyInThread: s.replyInThread,
                    }
                  : {
                      type: 'WAIT',
                      waitHours: Number(s.waitHours) || 24,
                      businessDaysOnly: s.businessDaysOnly,
                    }
              ),
            }),
          }
        );

        let enrollMsg = `Sequence "${created.sequence.name}" saved as Draft.`;
        if (seqListId) {
          const enrolled = await apiRequest<{
            result: { enrolledCount: number; suppressedSkipped: number };
          }>(`/api/autopilot/sequences/${created.sequence.id}/enroll`, {
            method: 'POST',
            body: JSON.stringify({ listId: seqListId }),
          });
          enrollMsg = `Sequence "${created.sequence.name}" launched! Enrolled ${enrolled.result.enrolledCount} lead(s) (${enrolled.result.suppressedSkipped} suppressed skipped).`;
        }

        try {
          window.localStorage.removeItem(SEQUENCE_DRAFT_STORAGE_KEY);
        } catch {
          // Ignore
        }
        await onLaunched(enrollMsg);
        return;
      }

      if (goal === 'warmup') {
        const created = await apiRequest<{ plan: { name: string } }>('/api/autopilot/warmup', {
          method: 'POST',
          body: JSON.stringify({
            name: warmupName.trim(),
            listId: warmupListId,
            templateId: warmupTemplateId,
            dailySchedule: warmupSchedule,
            segmentOrder,
          }),
        });
        await onLaunched(
          `Warm-up plan "${created.plan.name}" is active and ready for daily slicing.`
        );
        return;
      }

      const queued = await apiRequest<{ batch: VerificationBatchDto }>(
        '/api/autopilot/verify-batches/upload',
        {
          method: 'POST',
          body: JSON.stringify({
            name: batchName.trim() || `Lead Verification (${verifyLeads.length} leads)`,
            leads: verifyLeads,
            eligibleListId: eligibleListId || undefined,
            quarantineListId: quarantineListId || undefined,
          }),
        }
      );
      await onLaunched(
        `Lead verification batch "${queued.batch.name}" queued for ${queued.batch.totalCount} lead(s).`,
        queued.batch
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to launch workflow');
    } finally {
      setBusy(false);
    }
  };

  const goalCards: Array<{
    id: WizardGoal;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      id: 'sequence',
      title: 'Follow-up Sequence',
      subtitle:
        'Send multi-step automated follow-ups that stop the moment a prospect replies.',
      icon: <Repeat className="h-5 w-5" />,
      accent: 'from-teal-500 to-emerald-600',
    },
    {
      id: 'warmup',
      title: 'Daily Warm-up',
      subtitle:
        'Ramp sending volume gradually over 4–14 days to build rock-solid inbox placement.',
      icon: <Flame className="h-5 w-5" />,
      accent: 'from-amber-500 to-orange-600',
    },
    {
      id: 'verify',
      title: 'Verify Leads',
      subtitle:
        'Upload CSV or Excel leads to separate clean addresses from risky or invalid ones.',
      icon: <ShieldCheck className="h-5 w-5" />,
      accent: 'from-indigo-500 to-violet-600',
    },
  ];

  return (
    <Modal title="Autopilot Guided Setup Wizard" onClose={onClose} wide>
      <div className="space-y-5">
        {/* Stepper Header */}
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-1.5 text-xs">
          {[
            { num: 1 as const, label: '1. Choose Goal' },
            { num: 2 as const, label: '2. Configure' },
            { num: 3 as const, label: '3. Review & Launch' },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={() => {
                if (s.num < step) setStep(s.num);
              }}
              className={`rounded-xl px-3 py-2 text-center font-semibold transition ${
                step === s.num
                  ? 'bg-white text-teal-800 shadow-sm'
                  : step > s.num
                  ? 'text-emerald-700 hover:bg-white/60'
                  : 'text-slate-400'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1: Choose Goal */}
        {step === 1 && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Pick what you want Autopilot to handle. We&apos;ll guide you through presets,
              validation, and launch in under a minute.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {goalCards.map((card) => {
                const selected = goal === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setGoal(card.id)}
                    className={`rounded-2xl border p-4 text-left transition ${
                      selected
                        ? 'border-teal-500 bg-teal-50/50 ring-2 ring-teal-500/20'
                        : 'border-slate-200 bg-white hover:border-teal-300'
                    }`}
                  >
                    <div
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${card.accent}`}
                    >
                      {card.icon}
                    </div>
                    <h3 className="mt-3 text-sm font-semibold text-slate-900">{card.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">{card.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Step 2: Configure */}
        {step === 2 && (
          <div>
            {goal === 'sequence' && (
              <SequenceBuilder
                name={seqName}
                onNameChange={setSeqName}
                listId={seqListId}
                onListIdChange={setSeqListId}
                steps={seqSteps}
                onStepsChange={setSeqSteps}
                presets={sequencePresets}
                templates={templates}
                lists={lists}
              />
            )}

            {goal === 'warmup' && (
              <WarmupScheduleBuilder
                name={warmupName}
                onNameChange={setWarmupName}
                listId={warmupListId}
                onListIdChange={setWarmupListId}
                templateId={warmupTemplateId}
                onTemplateIdChange={setWarmupTemplateId}
                schedule={warmupSchedule}
                onScheduleChange={setWarmupSchedule}
                segmentOrder={segmentOrder}
                onSegmentOrderChange={setSegmentOrder}
                presets={warmupPresets}
                lists={lists}
                templates={templates}
              />
            )}

            {goal === 'verify' && (
              <LeadVerificationUploader
                batchName={batchName}
                onBatchNameChange={setBatchName}
                eligibleListId={eligibleListId}
                onEligibleListIdChange={setEligibleListId}
                quarantineListId={quarantineListId}
                onQuarantineListIdChange={setQuarantineListId}
                lists={lists}
                isAdmin={isAdmin}
                onMappedLeadsChange={setVerifyLeads}
              />
            )}
          </div>
        )}

        {/* Step 3: Review & Launch */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Plain-Language Summary
              </div>

              {goal === 'sequence' && (
                <div className="space-y-2 text-xs text-slate-700">
                  <p>
                    You are creating follow-up sequence <strong>&ldquo;{seqName}&rdquo;</strong>{' '}
                    with <strong>{sequenceChecks.emailCount} email touch(es)</strong> spanning{' '}
                    <strong>{sequenceChecks.totalDays} day(s)</strong>.
                  </p>
                  <p>
                    Audience:{' '}
                    {selectedSeqList ? (
                      <>
                        <strong>{selectedSeqList.name}</strong> (
                        {selectedSeqList._count?.contacts ?? 0} contacts — will enroll and start
                        immediately).
                      </>
                    ) : (
                      'No list chosen yet (will save as Draft for later enrollment).'
                    )}
                  </p>
                  <p>
                    Reply Protection: <strong>Enabled</strong> — any prospect who replies or
                    unsubscribes is automatically stopped from future touches.
                  </p>
                  {sequenceChecks.variableWarnings.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
                      <p className="font-semibold">Variable Check Notices:</p>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {sequenceChecks.variableWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {goal === 'warmup' && (
                <div className="space-y-2 text-xs text-slate-700">
                  <p>
                    You are launching warm-up plan <strong>&ldquo;{warmupName}&rdquo;</strong> on
                    list <strong>{selectedWarmupList?.name || 'Selected list'}</strong> (
                    {selectedWarmupList?._count?.contacts ?? 0} contacts).
                  </p>
                  <p>
                    Ramp Schedule: <strong>{warmupSchedule.length} days</strong> starting at{' '}
                    <strong>{warmupSchedule[0]} emails/day</strong> and scaling up to{' '}
                    <strong>{warmupSummary.finalDayCap.toLocaleString()} emails/day</strong> (est.{' '}
                    {warmupSummary.estimatedDays} day(s) to finish list).
                  </p>
                  <p>
                    Priority Segments:{' '}
                    {segmentOrder.length > 0 ? segmentOrder.join(' → ') : 'Default contact order'}.
                  </p>
                </div>
              )}

              {goal === 'verify' && (
                <div className="space-y-2 text-xs text-slate-700">
                  <p>
                    You are queuing verification batch{' '}
                    <strong>
                      &ldquo;{batchName.trim() || `Lead Verification (${verifyLeads.length} leads)`}
                      &rdquo;
                    </strong>{' '}
                    for <strong>{verifyLeads.length.toLocaleString()} lead(s)</strong>.
                  </p>
                  <p>
                    Estimated external API cost:{' '}
                    <strong>${(verifyLeads.length * 0.002).toFixed(2)}</strong> (DNS/MX-only runs
                    at $0.00).
                  </p>
                  <p>
                    Valid leads will be routed to{' '}
                    <strong>
                      {lists.find((l) => l.id === eligibleListId)?.name ||
                        'a new Verified Leads list'}
                    </strong>
                    , and risky/invalid addresses isolated to Quarantine.
                  </p>
                </div>
              )}
            </div>

            {!isAdmin && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                Administrator permissions are required to launch Autopilot workflows.
              </div>
            )}
          </div>
        )}

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={() => (step === 1 ? onClose() : setStep((s) => (s === 3 ? 2 : 1)))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {step === 1 ? 'Cancel' : 'Back'}
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                if (step === 1) {
                  setError(null);
                  setStep(2);
                } else if (validateBeforeReview()) {
                  setStep(3);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-sm"
            >
              Continue
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !isAdmin}
              onClick={() => void handleLaunch()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Rocket className="h-3.5 w-3.5" />
              )}
              {goal === 'sequence'
                ? seqListId
                  ? 'Launch & Enroll Sequence'
                  : 'Save Draft Sequence'
                : goal === 'warmup'
                ? 'Start Warm-up Plan'
                : 'Start Verification'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
