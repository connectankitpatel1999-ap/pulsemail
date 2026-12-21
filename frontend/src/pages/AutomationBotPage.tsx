import React, { useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Clock,
  Edit3,
  Eye,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { AutomationVariationsView } from '../components/AutomationVariationsView';
import { CompletionAirplaneOverlay } from '../components/CompletionAirplaneOverlay';
import { TemplateVariablesModal } from '../components/TemplateVariablesModal';
import { applyVariablesToText } from '../lib/templateVariables';
import type { HealthStatus, User } from '../types';
import {
  WizardStep,
  canAdvanceFromAudience,
  canAdvanceFromContent,
} from '../features/automation/automationWizardHelpers';
import { AudienceStep } from '../features/automation/components/AudienceStep';
import { ContentStep } from '../features/automation/components/ContentStep';
import { ProgressTracker } from '../features/automation/components/ProgressTracker';
import { ReviewStep } from '../features/automation/components/ReviewStep';
import { useAutomationWizard } from '../features/automation/useAutomationWizard';

const WIZARD_STEPS: Array<{ step: WizardStep; title: string; subtitle: string }> = [
  { step: 1, title: 'Audience', subtitle: 'Choose & validate recipients' },
  { step: 2, title: 'Content', subtitle: 'Template, variables & files' },
  { step: 3, title: 'Review & Send', subtitle: 'Preview, edit & approve' },
];

interface AutomationBotPageProps {
  user?: User | null;
  health?: HealthStatus | null;
  onRefreshHealth?: () => void;
}

export const AutomationBotPage: React.FC<AutomationBotPageProps> = ({
  user = null,
  health = null,
  onRefreshHealth,
}) => {
  const w = useAutomationWizard({ user, health, onRefreshHealth });
  const [queueRejectId, setQueueRejectId] = useState<string | null>(null);
  const [queueRejectReason, setQueueRejectReason] = useState('');

  const audienceReady = canAdvanceFromAudience(w.audienceTab, {
    csvFile: w.csvFile,
    manualEmails: w.manualEmails,
    existingListId: w.existingListId,
  });

  const contentReady = canAdvanceFromContent({
    templateSource: w.templateSource,
    existingTemplateId: w.existingTemplateId,
    autoPrompt: w.autoPrompt,
    baseTemplateId: w.baseTemplateId,
    uploadedSubject: w.uploadedSubject,
    templateFile: w.templateFile,
  }).ok;

  const awaitingApproval = Boolean(
    w.activeRun &&
      (w.activeRun.status === 'AWAITING_APPROVAL' || w.activeRun.status === 'PENDING_APPROVAL') &&
      w.activeRun.previewData
  );

  const reviewStepSharedProps = {
    audienceTab: w.audienceTab,
    csvFile: w.csvFile,
    manualEmails: w.manualEmails,
    existingListId: w.existingListId,
    lists: w.lists,
    skipRiskyEmails: w.skipRiskyEmails,
    audienceValidation: w.audienceValidation,
    templateSource: w.templateSource,
    templates: w.templates,
    existingTemplateId: w.existingTemplateId,
    autoPrompt: w.autoPrompt,
    uploadedSubject: w.uploadedSubject,
    templateFile: w.templateFile,
    formAttachments: w.formAttachments,
    runName: w.runName,
    busy: w.busy,
    onBack: w.goPrevStep,
    onLaunchRun: w.handleRunAll,
    isAdmin: w.isAdmin,
    emailMode: w.currentEmailMode,
    modeBusy: w.modeBusy,
    onToggleEmailMode: w.handleToggleEmailMode,
    sandboxRedirectEmail: health?.deliveryConfig.sandboxRedirectEmail ?? null,
    providerName: health?.deliveryConfig.provider ?? 'smtp',
    costPerEmail: w.currentCostPerEmail,
    currency: w.currentCurrency,
    estimatedRecipientCount: w.estimatedRecipientCount,
    liveCostFormatted: w.liveCostEstimate.formatted,
    onRequestApproval: w.handleRequestApproval,
    onRejectRun: w.handleRejectRun,
    testEmail: w.testEmail,
    onTestEmailChange: w.setTestEmail,
    sendingTest: w.sendingTest,
    testNotice: w.testNotice,
    onSendTest: w.handleSendTest,
    activeRun: w.activeRun,
    approvalCardRef: w.approvalCardRef,
    approvalView: w.approvalView,
    onApprovalViewChange: w.setApprovalView,
    previewTab: w.previewTab,
    onPreviewTabChange: w.setPreviewTab,
    editCodeMode: w.editCodeMode,
    onEditCodeModeChange: w.setEditCodeMode,
    editSubject: w.editSubject,
    onEditSubjectChange: w.setEditSubject,
    editHtmlBody: w.editHtmlBody,
    onEditHtmlBodyChange: w.setEditHtmlBody,
    editAttachments: w.editAttachments,
    attachBusy: w.attachBusy,
    onUploadApprovalAttachments: (files: File[]) => w.uploadAttachments(files, 'approval'),
    onRemoveApprovalAttachment: (idx: number) => w.removeAttachment('approval', idx),
    insertTarget: w.insertTarget,
    onInsertTargetChange: w.setInsertTarget,
    approvalVariableChips: w.approvalVariableChips,
    onInsertToken: w.insertTokenIntoDraft,
    onUpdateApprovalFallback: (key: string, val: string) => w.updateInlineFallback(key, val, 'approval'),
    onOpenApprovalVariablesModal: () => w.setShowVariablesModal('approval'),
    editSubjectRef: w.editSubjectRef,
    editCodeAreaRef: w.editCodeAreaRef,
    visualEditorRef: w.visualEditorRef,
    onCaptureSelection: w.captureEditorSelection,
    onMarkDirty: w.markDirty,
    onSyncVisualKey: () => w.setEditSyncKey((k) => k + 1),
    draftDirty: w.draftDirty,
    draftNotice: w.draftNotice,
    actionBusy: w.actionBusy,
    onSaveDraft: w.handleSaveDraft,
    onApprove: w.handleApprove,
  };

  const handleApplyVariablesModal = ({
    fallbacks,
    removedKeys,
  }: {
    fallbacks: Record<string, string>;
    removedKeys: string[];
  }) => {
    w.setVariableValues(fallbacks);

    const stripRemoved = (text: string) => {
      let out = applyVariablesToText(text, fallbacks);
      for (const k of removedKeys) {
        const safeKey = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(`{{\\s*${safeKey}(?:\\|[^}]*)?\\s*}}`, 'g'), '');
      }
      return out;
    };

    if (w.showVariablesModal === 'approval') {
      w.setEditSubject((prev) => stripRemoved(prev));
      w.setEditHtmlBody((prev) => stripRemoved(prev));
      w.setEditSyncKey((k) => k + 1);
      w.markDirty();
      w.setDraftNotice(
        removedKeys.length > 0
          ? `Removed ${removedKeys.length} variable(s) & updated fallbacks. Click Save Draft Changes to apply.`
          : 'Updated variable fallbacks in draft. Click Save Draft Changes to apply.'
      );
    } else if (w.templateSource === 'upload') {
      w.setUploadedSubject((prev) => stripRemoved(prev));
      w.setUploadedFileHtml((prev) => stripRemoved(prev));
    }

    w.setShowVariablesModal(null);
  };

  const handleSelectStep = (target: WizardStep) => {
    w.setError(null);
    if (target === 1) {
      w.setWizardStep(1);
      return;
    }
    if (target === 2 && audienceReady) {
      w.setWizardStep(2);
      return;
    }
    if (target === 3 && audienceReady && contentReady) {
      w.setWizardStep(3);
    }
  };

  return (
    <div className="space-y-6">
      {w.showCelebration && w.activeRun?.summaryData && (
        <CompletionAirplaneOverlay
          sentCount={w.activeRun.summaryData.delivery?.SENT ?? 0}
          targetRef={w.summaryRef}
          onDone={() => w.setShowCelebration(false)}
        />
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <Bot className="h-6 w-6 text-teal-700" />
            AI Automation Bot
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Guided 3-step launch over our 6-stage verification, preview, approval, and delivery engine.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!w.showSetupWizard && (
            <button
              type="button"
              onClick={() => {
                w.setShowSetupWizard(true);
                w.setWizardStep(1);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              New Automation Run
            </button>
          )}

          {w.runs.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="recent-runs-select" className="text-xs font-medium text-slate-500">
                Recent Runs:
              </label>
              <select
                id="recent-runs-select"
                value={w.activeRun?.id || ''}
                onChange={(e) => {
                  const found = w.runs.find((r) => r.id === e.target.value);
                  if (found) {
                    w.prevStatusRef.current = { id: found.id, status: found.status };
                    w.setActiveRun(found);
                    w.setShowSetupWizard(false);
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {w.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.status})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {w.error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{w.error}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => w.setError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {w.notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <Check className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{w.notice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => w.setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* First-time Onboarding Empty State when no automation runs exist yet */}
      {w.runs.length === 0 && !w.activeRun && (
        <section
          aria-label="Create your first campaign"
          className="rounded-xl border border-teal-200 bg-gradient-to-br from-teal-50/80 via-white to-orange-50/70 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Create your first campaign
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Pick a quick-start workflow below or follow Steps 1 → 3 to validate contacts, build
                content, and send a test email.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => w.applyQuickStartPreset('ai_outreach')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#B84D0D] hover:bg-orange-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI Product Outreach
              </button>
              <button
                type="button"
                onClick={() => w.applyQuickStartPreset('csv_import')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50"
              >
                Import Lead CSV
              </button>
              <button
                type="button"
                onClick={() => w.applyQuickStartPreset('saved_combo')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Use Saved List &amp; Template
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Admin Pending Approvals Queue */}
      {w.isAdmin && w.pendingApprovals.length > 0 && (
        <section
          aria-label="Pending Approvals Queue"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/60 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 min-w-[24px] items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-bold text-white">
                {w.pendingApprovals.length}
              </span>
              <div>
                <h2 className="text-sm font-semibold text-amber-950">Pending Approval Queue</h2>
                <p className="text-xs text-amber-900">
                  Team-submitted runs awaiting Admin review of attachments, copy, and launch.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {w.pendingApprovals.map((run) => {
              const p = run.previewData;
              const isRejecting = queueRejectId === run.id;
              return (
                <div
                  key={run.id}
                  className="rounded-lg border border-amber-200 bg-white p-3 text-xs shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">{run.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Submitted by{' '}
                        <strong>{run.createdBy?.name || run.createdBy?.email || 'Team member'}</strong>
                        {p ? ` · ${p.eligibleCount} recipients · ${p.attachments?.length ?? 0} attachment(s)` : ''}
                        {run.approvalNote ? ` · Note: "${run.approvalNote}"` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          w.prevStatusRef.current = { id: run.id, status: run.status };
                          w.setActiveRun(run);
                          w.setShowSetupWizard(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </button>
                      <button
                        type="button"
                        disabled={w.actionBusy}
                        onClick={() => {
                          setQueueRejectId(isRejecting ? null : run.id);
                          setQueueRejectReason('');
                        }}
                        className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={w.actionBusy}
                        onClick={() => {
                          w.prevStatusRef.current = { id: run.id, status: run.status };
                          w.setActiveRun(run);
                          void w.handleApprove();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Approve &amp; Send
                      </button>
                    </div>
                  </div>
                  {isRejecting && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                      <input
                        type="text"
                        value={queueRejectReason}
                        onChange={(e) => setQueueRejectReason(e.target.value)}
                        placeholder="Rejection note for requester..."
                        className="min-w-[200px] flex-1 rounded-lg border border-rose-300 px-2.5 py-1 text-xs focus:border-rose-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={w.actionBusy || queueRejectReason.trim().length < 2}
                        onClick={() => {
                          void w.handleRejectRun(run.id, queueRejectReason);
                          setQueueRejectId(null);
                          setQueueRejectReason('');
                        }}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Return with Note
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Prominent AWAITING_APPROVAL / PENDING_APPROVAL Action Banner */}
      {awaitingApproval && w.activeRun?.previewData && (
        <div
          role="region"
          aria-label="Approval Required"
          className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-amber-50/95 px-4 py-3 shadow-md backdrop-blur"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white">
              {w.activeRun.status === 'PENDING_APPROVAL' ? (
                <Clock className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5" />
              )}
            </div>
            <div>
              <p className="text-sm font-bold text-amber-950">
                {w.activeRun.status === 'PENDING_APPROVAL'
                  ? 'Pending Admin Approval Before Sending'
                  : w.isAdmin
                  ? 'Action Required: Approve or Edit Template Before Sending'
                  : 'Preview Ready: Request Admin Approval Before Sending'}
              </p>
              <p className="text-xs text-amber-900">
                {w.activeRun.previewData.eligibleCount} email(s) are prepared and paused at the approval gate.
                {w.draftDirty ? ' (You have unsaved draft changes.)' : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {w.isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={w.openEditor}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Review &amp; Edit Template
                </button>
                <button
                  type="button"
                  disabled={w.actionBusy}
                  onClick={w.handleApprove}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {w.actionBusy ? 'Sending...' : w.draftDirty ? 'Save & Approve Send' : 'Approve & Send Now'}
                </button>
              </>
            ) : w.activeRun.status === 'PENDING_APPROVAL' ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900">
                <Clock className="h-3.5 w-3.5 text-amber-600" />
                Waiting for Admin Review
              </span>
            ) : (
              <button
                type="button"
                disabled={w.actionBusy}
                onClick={() => void w.handleRequestApproval()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {w.actionBusy ? 'Submitting...' : 'Request Admin Approval'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3-Step Setup Wizard */}
      {w.showSetupWizard && (
        <div className="space-y-4">
          <nav
            aria-label="Automation Setup Steps"
            className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3"
          >
            {WIZARD_STEPS.map(({ step, title, subtitle }) => {
              const isCurrent = w.wizardStep === step;
              const isDone =
                (step === 1 && w.wizardStep > 1 && audienceReady) ||
                (step === 2 && w.wizardStep > 2 && contentReady);
              const clickable =
                step === 1 ||
                (step === 2 && audienceReady) ||
                (step === 3 && audienceReady && contentReady);

              return (
                <button
                  key={step}
                  type="button"
                  disabled={!clickable}
                  onClick={() => handleSelectStep(step)}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                    isCurrent
                      ? 'border-teal-600 bg-teal-50/70'
                      : isDone
                      ? 'border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50'
                      : clickable
                      ? 'border-slate-200 hover:bg-slate-50'
                      : 'cursor-not-allowed border-slate-100 bg-slate-50/50 opacity-60'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isCurrent
                        ? 'bg-teal-700 text-white'
                        : isDone
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isDone ? <Check className="h-3.5 w-3.5" /> : step}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">{title}</div>
                    <div className="truncate text-[11px] text-slate-500">{subtitle}</div>
                  </div>
                </button>
              );
            })}
          </nav>

          {w.wizardStep === 1 && (
            <AudienceStep
              audienceTab={w.audienceTab}
              onTabChange={w.setAudienceTab}
              csvFile={w.csvFile}
              onCsvFileChange={w.setCsvFile}
              csvHeaders={w.csvHeaders}
              manualEmails={w.manualEmails}
              onManualEmailsChange={w.setManualEmails}
              existingListId={w.existingListId}
              onExistingListIdChange={w.setExistingListId}
              lists={w.lists}
              skipRiskyEmails={w.skipRiskyEmails}
              onSkipRiskyChange={w.setSkipRiskyEmails}
              validating={w.validatingAudience}
              validationPreview={w.audienceValidation}
              onClearValidation={() => w.setAudienceValidation(null)}
              onValidate={w.validateAudienceNow}
              onNext={w.goNextStep}
            />
          )}

          {w.wizardStep === 2 && (
            <ContentStep
              templateSource={w.templateSource}
              onTemplateSourceChange={w.setTemplateSource}
              templates={w.templates}
              existingTemplateId={w.existingTemplateId}
              onExistingTemplateIdChange={w.setExistingTemplateId}
              baseTemplateId={w.baseTemplateId}
              onAdaptTemplate={(id) => {
                w.setBaseTemplateId(id);
                w.setTemplateSource('auto');
              }}
              onClearBaseTemplate={() => w.setBaseTemplateId('')}
              autoPrompt={w.autoPrompt}
              onAutoPromptChange={w.setAutoPrompt}
              selectedAiPreset={w.selectedAiPreset}
              onApplyAiPreset={w.applyAiPreset}
              showAdvancedAi={w.showAdvancedAi}
              onToggleAdvancedAi={() => w.setShowAdvancedAi((prev) => !prev)}
              autoFormat={w.autoFormat}
              onAutoFormatChange={w.setAutoFormat}
              visualTheme={w.visualTheme}
              onVisualThemeChange={w.setVisualTheme}
              autoTone={w.autoTone}
              onAutoToneChange={w.setAutoTone}
              autoWritingStyle={w.autoWritingStyle}
              onAutoWritingStyleChange={w.setAutoWritingStyle}
              geminiModel={w.geminiModel}
              onGeminiModelChange={w.setGeminiModel}
              includePersonalization={w.includePersonalization}
              onIncludePersonalizationChange={w.setIncludePersonalization}
              brandName={w.brandName}
              onBrandNameChange={w.setBrandName}
              ctaUrl={w.ctaUrl}
              onCtaUrlChange={w.setCtaUrl}
              accentColor={w.accentColor}
              onAccentColorChange={w.setAccentColor}
              generatingAi={w.generatingAi}
              aiVariations={w.aiVariations}
              onPreviewAiVariations={w.handlePreviewAiVariations}
              onOpenVariationsModal={() => w.setShowVariationsModal(true)}
              uploadedName={w.uploadedName}
              onUploadedNameChange={w.setUploadedName}
              uploadedSubject={w.uploadedSubject}
              onUploadedSubjectChange={w.setUploadedSubject}
              setupSubjectOverride={w.setupSubjectOverride}
              onSetupSubjectOverrideChange={w.setSetupSubjectOverride}
              templateFile={w.templateFile}
              onTemplateFileChange={w.setTemplateFile}
              uploadedFileHtml={w.uploadedFileHtml}
              onUploadedFileHtmlChange={w.setUploadedFileHtml}
              previewSubject={w.setupTemplateSubject}
              previewHtmlBody={w.setupTemplateHtmlBody}
              setupVariableChips={w.setupVariableChips}
              onUpdateFallback={(key, val) => w.updateInlineFallback(key, val, 'setup')}
              onOpenVariablesModal={() => w.setShowVariablesModal('setup')}
              formAttachments={w.formAttachments}
              attachBusy={w.attachBusy}
              onUploadAttachments={(files) => w.uploadAttachments(files, 'form')}
              onRemoveAttachment={(idx) => w.removeAttachment('form', idx)}
              runName={w.runName}
              onRunNameChange={w.setRunName}
              onBack={w.goPrevStep}
              onNext={w.goNextStep}
            />
          )}

          {w.wizardStep === 3 && <ReviewStep {...reviewStepSharedProps} showPrelaunchSummary />}
        </div>
      )}

      {/* Standalone Approval Gate Workspace when wizard is collapsed */}
      {!w.showSetupWizard && awaitingApproval && (
        <ReviewStep {...reviewStepSharedProps} showPrelaunchSummary={false} />
      )}

      {/* Progress Tracker & Technical Pipeline Log */}
      {w.activeRun && (
        <ProgressTracker
          activeRun={w.activeRun}
          summaryRef={w.summaryRef}
          actionBusy={w.actionBusy}
          cancelling={w.cancelling}
          exportingReport={w.exportingReport}
          onExportReport={w.exportRunReport}
          onReplayCelebration={w.startCelebration}
          onRetry={w.handleRetry}
          onCancel={w.handleCancel}
          onGoToApproval={awaitingApproval ? w.openEditor : undefined}
        />
      )}

      {/* AI Variations Drawer */}
      {w.showVariationsModal && (
        <AutomationVariationsView
          variations={w.aiVariations}
          selectedIdx={w.selectedAiIdx}
          onSelectIdx={w.setSelectedAiIdx}
          onUpdateVariation={w.handleUpdateVariation}
          onUseVariation={w.handleUseAiVariation}
          onSaveAsTemplate={w.handleSaveVariationAsTemplate}
          onBack={() => w.setShowVariationsModal(false)}
          onRegenerate={w.handlePreviewAiVariations}
          busy={w.generatingAi}
          savingTemplate={w.savingVariationTemplate}
          promptSummary={w.autoPrompt}
          fallbackReason={w.aiFallbackReason}
        />
      )}

      {/* Full Variable Fallback Manager Modal */}
      {w.showVariablesModal && (
        <TemplateVariablesModal
          title={
            w.showVariablesModal === 'approval'
              ? 'Campaign Draft Variables & Fallbacks'
              : 'Email Variables & Default Fallbacks'
          }
          subject={
            w.showVariablesModal === 'approval' ? w.editSubject : w.setupTemplateSubject
          }
          htmlBody={
            w.showVariablesModal === 'approval' ? w.editHtmlBody : w.setupTemplateHtmlBody
          }
          initialFallbacks={w.variableValues}
          allowInsert={w.showVariablesModal === 'approval'}
          onInsert={
            w.showVariablesModal === 'approval' ? (tok) => w.insertTokenIntoDraft(tok) : undefined
          }
          onApply={handleApplyVariablesModal}
          onClose={() => w.setShowVariablesModal(null)}
        />
      )}
    </div>
  );
};
