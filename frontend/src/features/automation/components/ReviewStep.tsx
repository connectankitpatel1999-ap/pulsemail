import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Code2,
  Edit3,
  Eye,
  Loader2,
  MailCheck,
  MessageSquareWarning,
  Paperclip,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { AttachmentManager, AttachmentMeta } from '../../../components/AttachmentManager';
import { AutomationRun, RecipientList, Template } from '../../../types';
import {
  AudienceTab,
  TemplateSource,
  VariableChip,
  computeEstimatedCost,
} from '../automationWizardHelpers';
import { AudienceValidationPreview } from '../useAutomationWizard';
import { VariableToolbar } from './VariableToolbar';

const FIELD_CLS =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';

interface ReviewStepProps {
  audienceTab: AudienceTab;
  csvFile: File | null;
  manualEmails: string;
  existingListId: string;
  lists: RecipientList[];
  skipRiskyEmails: boolean;
  audienceValidation: AudienceValidationPreview | null;
  templateSource: TemplateSource;
  templates: Template[];
  existingTemplateId: string;
  autoPrompt: string;
  uploadedSubject: string;
  templateFile: File | null;
  formAttachments: AttachmentMeta[];
  runName: string;
  busy: boolean;
  showPrelaunchSummary?: boolean;
  onBack: () => void;
  onLaunchRun: () => void;

  /* Live sandbox visibility, cost estimate & role-gated approval workflow */
  isAdmin?: boolean;
  emailMode?: 'sandbox' | 'production';
  modeBusy?: boolean;
  onToggleEmailMode?: (mode: 'sandbox' | 'production') => void;
  sandboxRedirectEmail?: string | null;
  providerName?: string;
  costPerEmail?: number;
  currency?: string;
  estimatedRecipientCount?: number;
  liveCostFormatted?: string;
  onRequestApproval?: (note?: string) => void;
  onRejectRun?: (runId: string, reason: string) => void;
  testEmail?: string;
  onTestEmailChange?: (val: string) => void;
  sendingTest?: boolean;
  testNotice?: string | null;
  onSendTest?: (recipient?: string) => void;

  /* Active run approval & editor props */
  activeRun: AutomationRun | null;
  approvalCardRef: React.RefObject<HTMLDivElement>;
  approvalView: 'preview' | 'edit';
  onApprovalViewChange: (v: 'preview' | 'edit') => void;
  previewTab: 'html' | 'text';
  onPreviewTabChange: (t: 'html' | 'text') => void;
  editCodeMode: boolean;
  onEditCodeModeChange: (code: boolean) => void;
  editSubject: string;
  onEditSubjectChange: (s: string) => void;
  editHtmlBody: string;
  onEditHtmlBodyChange: (h: string) => void;
  editAttachments: AttachmentMeta[];
  attachBusy: boolean;
  onUploadApprovalAttachments: (files: File[]) => void;
  onRemoveApprovalAttachment: (idx: number) => void;
  insertTarget: 'subject' | 'body';
  onInsertTargetChange: (t: 'subject' | 'body') => void;
  approvalVariableChips: VariableChip[];
  onInsertToken: (token: string) => void;
  onUpdateApprovalFallback: (key: string, nextFallback: string) => void;
  onOpenApprovalVariablesModal: () => void;
  editSubjectRef: React.RefObject<HTMLInputElement>;
  editCodeAreaRef: React.RefObject<HTMLTextAreaElement>;
  visualEditorRef: React.RefObject<HTMLDivElement>;
  onCaptureSelection: () => void;
  onMarkDirty: () => void;
  onSyncVisualKey: () => void;
  draftDirty: boolean;
  draftNotice: string | null;
  actionBusy: boolean;
  onSaveDraft: () => void;
  onApprove: () => void;
}

export const ReviewStep: React.FC<ReviewStepProps> = ({
  audienceTab,
  csvFile,
  manualEmails,
  existingListId,
  lists,
  skipRiskyEmails,
  audienceValidation,
  templateSource,
  templates,
  existingTemplateId,
  autoPrompt,
  uploadedSubject,
  templateFile,
  formAttachments,
  runName,
  busy,
  showPrelaunchSummary = true,
  onBack,
  onLaunchRun,
  isAdmin = false,
  emailMode = 'sandbox',
  modeBusy = false,
  onToggleEmailMode,
  sandboxRedirectEmail = null,
  providerName = 'smtp',
  costPerEmail = 0,
  currency = 'INR',
  estimatedRecipientCount = 0,
  liveCostFormatted,
  onRequestApproval,
  onRejectRun,
  testEmail = '',
  onTestEmailChange,
  sendingTest = false,
  testNotice = null,
  onSendTest,
  activeRun,
  approvalCardRef,
  approvalView,
  onApprovalViewChange,
  previewTab,
  onPreviewTabChange,
  editCodeMode,
  onEditCodeModeChange,
  editSubject,
  onEditSubjectChange,
  editHtmlBody,
  onEditHtmlBodyChange,
  editAttachments,
  attachBusy,
  onUploadApprovalAttachments,
  onRemoveApprovalAttachment,
  insertTarget,
  onInsertTargetChange,
  approvalVariableChips,
  onInsertToken,
  onUpdateApprovalFallback,
  onOpenApprovalVariablesModal,
  editSubjectRef,
  editCodeAreaRef,
  visualEditorRef,
  onCaptureSelection,
  onMarkDirty,
  onSyncVisualKey,
  draftDirty,
  draftNotice,
  actionBusy,
  onSaveDraft,
  onApprove,
}) => {
  const selectedList = lists.find((l) => l.id === existingListId);
  const selectedTemplate = templates.find((t) => t.id === existingTemplateId);

  const audienceSummary =
    audienceTab === 'csv'
      ? `CSV file "${csvFile?.name || 'uploaded'}"`
      : audienceTab === 'manual'
      ? `Manual email list (${manualEmails.split(/[\r\n,;]+/).filter((s) => s.trim()).length}+ entries)`
      : `Saved list "${selectedList?.name || existingListId}" (${selectedList?._count.contacts ?? 0} contacts)`;

  const contentSummary =
    templateSource === 'existing'
      ? `Saved template "${selectedTemplate?.name || existingTemplateId}"`
      : templateSource === 'auto'
      ? `Gemini AI generated from prompt: "${autoPrompt.slice(0, 70)}${autoPrompt.length > 70 ? '…' : ''}"`
      : `Uploaded HTML "${templateFile?.name || ''}" (Subject: ${uploadedSubject})`;

  const preview = activeRun?.previewData;
  const awaitingApproval =
    (activeRun?.status === 'AWAITING_APPROVAL' || activeRun?.status === 'PENDING_APPROVAL') &&
    preview;
  const isPendingAdminApproval = activeRun?.status === 'PENDING_APPROVAL';
  const approveLabel = actionBusy
    ? 'Sending...'
    : draftDirty
    ? 'Save & Approve Send'
    : 'Approve & Send Emails';

  const [approvalNoteInput, setApprovalNoteInput] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const visualModeBtnRef = useRef<HTMLButtonElement>(null);

  const renderSendTestBar = (idPrefix: string) =>
    onSendTest ? (
      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex flex-1 flex-col gap-1 sm:flex-row sm:items-center">
            <label
              htmlFor={`${idPrefix}-test-email`}
              className="shrink-0 font-semibold text-slate-700"
            >
              Send Test To:
            </label>
            <input
              id={`${idPrefix}-test-email`}
              type="email"
              value={testEmail}
              onChange={(e) => onTestEmailChange?.(e.target.value)}
              placeholder={effectiveTarget || 'you@company.com'}
              className={FIELD_CLS}
            />
          </div>
          <button
            type="button"
            disabled={sendingTest}
            onClick={() => onSendTest(testEmail)}
            className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-50 disabled:opacity-50 sm:w-auto"
          >
            {sendingTest ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <MailCheck className="h-3.5 w-3.5" />
            )}
            {sendingTest ? 'Sending Test...' : 'Send Test'}
          </button>
        </div>
        {testNotice && (
          <div
            role="status"
            className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800"
          >
            <Check className="h-3.5 w-3.5 shrink-0" />
            {testNotice}
          </div>
        )}
      </div>
    ) : null;

  const effectiveMode: 'sandbox' | 'production' = emailMode ?? preview?.emailMode ?? 'sandbox';
  const effectiveTarget = sandboxRedirectEmail || preview?.sandboxTarget || null;
  const computedPrelaunchCost =
    liveCostFormatted ||
    computeEstimatedCost({
      recipientCount: estimatedRecipientCount,
      costPerEmail,
      currency,
      emailMode: effectiveMode,
    }).formatted;

  const computedPreviewCost = preview
    ? computeEstimatedCost({
        recipientCount: preview.eligibleCount,
        costPerEmail:
          costPerEmail > 0
            ? costPerEmail
            : preview.eligibleCount > 0 && preview.estimatedCost > 0
            ? preview.estimatedCost / preview.eligibleCount
            : 0,
        currency: currency || preview.currency,
        emailMode: effectiveMode,
      }).formatted
    : computedPrelaunchCost;

  const renderSandboxCostBanner = (recipientCount: number, formattedCost: string) => (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
        effectiveMode === 'sandbox'
          ? 'border-amber-200 bg-amber-50/80 text-amber-950'
          : 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {effectiveMode === 'sandbox' ? (
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        ) : (
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        )}
        <div>
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>{effectiveMode === 'sandbox' ? 'Sandbox Mode Active' : 'Live Production Mode'}</span>
            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              Est. Cost: {formattedCost} ({recipientCount} recipient{recipientCount === 1 ? '' : 's'})
            </span>
          </div>
          <p className="mt-0.5 text-[11px] opacity-90">
            {effectiveMode === 'sandbox'
              ? effectiveTarget
                ? `Safe testing: all emails will be rerouted only to ${effectiveTarget} — real recipients will not receive emails.`
                : 'Safe testing: emails stay isolated in your local sandbox inbox (Mailpit) — no external recipients are contacted.'
              : `Production delivery via ${(preview?.provider || providerName).toUpperCase()}: emails will be sent directly to real recipient addresses.`}
          </p>
        </div>
      </div>

      {isAdmin && onToggleEmailMode ? (
        <button
          type="button"
          disabled={modeBusy}
          onClick={() =>
            onToggleEmailMode(effectiveMode === 'sandbox' ? 'production' : 'sandbox')
          }
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
            effectiveMode === 'sandbox'
              ? 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
              : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
          }`}
        >
          {effectiveMode === 'sandbox' ? 'Switch to Live' : 'Enable Sandbox'}
        </button>
      ) : (
        <span className="rounded-md bg-white/75 px-2.5 py-1 text-[11px] font-medium text-slate-600">
          Controlled by Admin
        </span>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Pre-launch Summary Card */}
      {showPrelaunchSummary && (
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Step 3: Review &amp; Prepare Send
          </h2>
          <p className="text-xs text-slate-500">
            Click <strong>Run All</strong> to validate recipients, prepare the template, and render a
            live preview. Nothing is sent until you approve.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Audience
            </div>
            <div className="mt-1 font-medium text-slate-900">{audienceSummary}</div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Risky emails: {skipRiskyEmails ? 'Auto-skipped' : 'Allowed'}
              {audienceValidation
                ? ` · ${audienceValidation.deliverable} deliverable`
                : estimatedRecipientCount > 0
                ? ` · ~${estimatedRecipientCount} recipients`
                : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Email Content
            </div>
            <div className="mt-1 font-medium text-slate-900">{contentSummary}</div>
            {runName.trim() && (
              <div className="mt-0.5 text-[11px] text-slate-500">Campaign: {runName}</div>
            )}
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Attachments
            </div>
            <div className="mt-1 font-medium text-slate-900">
              {formAttachments.length} file(s) attached
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Editable at approval gate before dispatch
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Estimated Cost
            </div>
            <div className="mt-1 text-sm font-bold text-slate-900">{computedPrelaunchCost}</div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {effectiveMode === 'sandbox'
                ? 'Zero cost while Sandbox is active'
                : `${estimatedRecipientCount} recipient(s) × ${currency} ${costPerEmail.toFixed(2)}`}
            </div>
          </div>
        </div>

        {renderSandboxCostBanner(estimatedRecipientCount, computedPrelaunchCost)}

        {renderSendTestBar('prelaunch')}

        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Content
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onLaunchRun}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {busy ? 'Running Automation...' : 'Run All'}
          </button>
        </div>
      </section>
      )}

      {/* Approval Gate Review & Inline Editor */}
      {awaitingApproval && preview && (
        <div
          ref={approvalCardRef}
          className="scroll-mt-20 space-y-4 rounded-xl border-2 border-amber-300 bg-amber-50/70 p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-950">
                <ShieldAlert className="h-4 w-4 text-amber-700" />
                {isPendingAdminApproval
                  ? 'Pending Admin Approval'
                  : isAdmin
                  ? 'Review, Edit & Approve Before Sending'
                  : 'Preview Ready — Request Admin Approval'}
              </h3>
              <p className="mt-1 text-xs text-amber-900">
                {effectiveMode === 'sandbox'
                  ? `Safe Sandbox Mode is ON — all ${preview.eligibleCount} email(s) will be rerouted only to ${
                      effectiveTarget || 'your sandbox inbox'
                    }.`
                  : `Production Mode is ON — ${preview.eligibleCount} real recipient(s) will be emailed via ${preview.provider}.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <div className="flex rounded-lg border border-amber-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => onApprovalViewChange('preview')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                      approvalView === 'preview'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onApprovalViewChange('edit');
                      onSyncVisualKey();
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                      approvalView === 'edit'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit Template &amp; Attachments
                  </button>
                </div>
              )}

              {isAdmin ? (
                <>
                  {isPendingAdminApproval && onRejectRun && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setRejectOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject with Note
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={onApprove}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {approveLabel}
                  </button>
                </>
              ) : isPendingAdminApproval ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  Submitted · Pending Admin Review
                </span>
              ) : (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => onRequestApproval?.(approvalNoteInput)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {actionBusy ? 'Submitting...' : 'Request Approval'}
                </button>
              )}
            </div>
          </div>

          {renderSandboxCostBanner(preview.eligibleCount, computedPreviewCost)}

          {renderSendTestBar('approval')}

          {activeRun?.rejectionReason && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900"
            >
              <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <div className="font-semibold">Returned by Admin</div>
                <div>{activeRun.rejectionReason}</div>
              </div>
            </div>
          )}

          {activeRun?.approvalNote && (
            <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
              <strong>Requester Note:</strong> {activeRun.approvalNote}
            </div>
          )}

          {!isAdmin && !isPendingAdminApproval && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-white/90 p-3">
              <input
                type="text"
                value={approvalNoteInput}
                onChange={(e) => setApprovalNoteInput(e.target.value)}
                placeholder="Optional note for your Workspace Admin (e.g. target launch window)..."
                className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
              />
              <span className="text-[11px] text-slate-500">
                Only Admins can approve &amp; send outbound emails.
              </span>
            </div>
          )}

          {isAdmin && rejectOpen && onRejectRun && activeRun && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-white p-3">
              <input
                type="text"
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                placeholder="Reason for returning this run to the team member..."
                className="min-w-[220px] flex-1 rounded-lg border border-rose-300 px-3 py-1.5 text-xs focus:border-rose-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={actionBusy || rejectReasonInput.trim().length < 2}
                onClick={() => {
                  onRejectRun(activeRun.id, rejectReasonInput);
                  setRejectOpen(false);
                  setRejectReasonInput('');
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Send Feedback &amp; Return
              </button>
            </div>
          )}

          {draftNotice && (
            <div
              role="status"
              className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
            >
              <Check className="h-3.5 w-3.5" />
              {draftNotice}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 rounded-lg bg-white/80 p-3 text-xs sm:grid-cols-4">
            <div>
              <div className="text-slate-500">Ready to Send</div>
              <div className="font-semibold text-emerald-700">{preview.eligibleCount}</div>
            </div>
            <div>
              <div className="text-slate-500">Suppressed Skipped</div>
              <div className="font-semibold text-slate-700">{preview.suppressedCount}</div>
            </div>
            <div>
              <div className="text-slate-500">Attachments</div>
              <div className="font-semibold text-slate-900">{editAttachments.length}</div>
            </div>
            <div>
              <div className="text-slate-500">Estimated Cost</div>
              <div className="font-semibold text-slate-900">{computedPreviewCost}</div>
            </div>
          </div>

          {approvalView === 'preview' ? (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  <strong>Sample ({preview.sampleRecipient}):</strong> {preview.renderedSubject}
                </span>
                <div className="flex gap-1">
                  {(['html', 'text'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => onPreviewTabChange(tab)}
                      className={`rounded px-2 py-1 text-xs ${
                        previewTab === tab
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {tab === 'html' ? 'HTML' : 'Plain Text'}
                    </button>
                  ))}
                </div>
              </div>

              {editAttachments.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                  <Paperclip className="h-3.5 w-3.5 text-teal-700" />
                  <span>Included attachments:</span>
                  {editAttachments.map((att, idx) => (
                    <span
                      key={`${att.url}-${idx}`}
                      className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-800"
                    >
                      {att.filename}
                    </span>
                  ))}
                </div>
              )}

              {previewTab === 'html' ? (
                <iframe
                  title="Approval email preview"
                  sandbox=""
                  srcDoc={preview.renderedHtml}
                  className="h-64 w-full rounded border border-slate-200"
                />
              ) : (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
                  {preview.renderedText}
                </pre>
              )}
            </div>
          ) : (
            <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
              <div>
                <label htmlFor="edit-subject" className="mb-1 block text-xs font-medium text-slate-700">
                  Subject Line
                </label>
                <input
                  id="edit-subject"
                  ref={editSubjectRef}
                  type="text"
                  value={editSubject}
                  onFocus={() => onInsertTargetChange('subject')}
                  onChange={(e) => {
                    onEditSubjectChange(e.target.value);
                    onMarkDirty();
                  }}
                  className={FIELD_CLS}
                />
              </div>

              {/* Inline Variable Toolbar directly above the editor */}
              <VariableToolbar
                chips={approvalVariableChips}
                allowInsert
                insertTarget={insertTarget}
                onInsertTargetChange={onInsertTargetChange}
                onInsert={onInsertToken}
                onUpdateFallback={onUpdateApprovalFallback}
                onOpenFullModal={onOpenApprovalVariablesModal}
              />

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">Email Content</span>
                  <div className="flex gap-1">
                    <button
                      ref={visualModeBtnRef}
                      type="button"
                      onClick={() => {
                        onEditCodeModeChange(false);
                        onSyncVisualKey();
                      }}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${
                        !editCodeMode ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      Visual
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditCodeModeChange(true)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${
                        editCodeMode ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      <Code2 className="h-3 w-3" />
                      HTML Code
                    </button>
                  </div>
                </div>

                {editCodeMode ? (
                  <textarea
                    ref={editCodeAreaRef}
                    rows={10}
                    aria-label="Email HTML code (press Escape to leave editor)"
                    aria-keyshortcuts="Escape"
                    value={editHtmlBody}
                    onFocus={() => onInsertTargetChange('body')}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        visualModeBtnRef.current?.focus();
                      }
                    }}
                    onChange={(e) => {
                      onEditHtmlBodyChange(e.target.value);
                      onMarkDirty();
                    }}
                    className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                  />
                ) : (
                  <div
                    ref={visualEditorRef}
                    contentEditable
                    suppressContentEditableWarning
                    role="textbox"
                    aria-multiline="true"
                    aria-label="Email content editor (press Escape to leave editor)"
                    aria-keyshortcuts="Escape"
                    onFocus={() => onInsertTargetChange('body')}
                    onBlur={onCaptureSelection}
                    onKeyUp={onCaptureSelection}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        visualModeBtnRef.current?.focus();
                      }
                    }}
                    onMouseUp={onCaptureSelection}
                    onInput={(e) => {
                      onCaptureSelection();
                      onEditHtmlBodyChange(e.currentTarget.innerHTML);
                      onMarkDirty();
                    }}
                    className="max-h-72 min-h-[220px] overflow-y-auto rounded-lg border border-slate-300 p-3 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
                  />
                )}
              </div>

              <AttachmentManager
                title={`Attachments (${editAttachments.length})`}
                tone="solid"
                attachments={editAttachments}
                busy={attachBusy}
                onUpload={onUploadApprovalAttachments}
                onRemove={onRemoveApprovalAttachment}
              />

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={actionBusy || !draftDirty}
                  onClick={onSaveDraft}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Save Draft Changes
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={onApprove}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Save &amp; Approve Send
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
