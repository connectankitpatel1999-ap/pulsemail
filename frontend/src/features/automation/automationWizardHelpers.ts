import {
  CORE_VARIABLE_DEFS,
  extractTemplateVariablesWithFallbacks,
  normalizeVariableKey,
} from '../../lib/templateVariables';
import { AutomationRun, AutomationStepState } from '../../types';

export type WizardStep = 1 | 2 | 3;
export type AudienceTab = 'csv' | 'manual' | 'list';
export type TemplateSource = 'existing' | 'auto' | 'upload';
export type ReportType = 'send_logs_csv' | 'campaign_summary_csv' | 'campaign_summary_html';

export const DEFAULT_VARIABLE_VALUES: Record<string, string> = {};

export interface VariableChip {
  key: string;
  label: string;
  fallback: string;
  sampleValue: string;
  isCore: boolean;
}

export interface AudiencePayloadResult {
  ok: boolean;
  error?: string;
  csvFile?: File;
  manualEmails?: string;
  existingListId?: string;
}

/**
 * Ensures only the currently active Audience tab is included in the automation payload,
 * preventing AMBIGUOUS_RECIPIENT_SOURCE errors.
 */
export function buildAudienceSubmission(
  tab: AudienceTab,
  input: {
    csvFile: File | null;
    manualEmails: string;
    existingListId: string;
  }
): AudiencePayloadResult {
  if (tab === 'csv') {
    if (!input.csvFile) {
      return { ok: false, error: 'Please select a CSV file to continue.' };
    }
    return { ok: true, csvFile: input.csvFile };
  }

  if (tab === 'manual') {
    if (!input.manualEmails.trim()) {
      return { ok: false, error: 'Please enter at least one email address.' };
    }
    return { ok: true, manualEmails: input.manualEmails.trim() };
  }

  if (!input.existingListId.trim()) {
    return { ok: false, error: 'Please pick a saved audience list.' };
  }
  return { ok: true, existingListId: input.existingListId.trim() };
}

export function canAdvanceFromAudience(
  tab: AudienceTab,
  input: { csvFile: File | null; manualEmails: string; existingListId: string }
): boolean {
  return buildAudienceSubmission(tab, input).ok;
}

export function canAdvanceFromContent(input: {
  templateSource: TemplateSource;
  existingTemplateId: string;
  autoPrompt: string;
  baseTemplateId: string;
  uploadedSubject: string;
  templateFile: File | null;
}): { ok: boolean; error?: string } {
  if (input.templateSource === 'existing') {
    if (!input.existingTemplateId.trim()) {
      return { ok: false, error: 'Select an existing email template to continue.' };
    }
    return { ok: true };
  }
  if (input.templateSource === 'auto') {
    if (!input.autoPrompt.trim() && !input.baseTemplateId.trim()) {
      return { ok: false, error: 'Describe the email you want Gemini AI to create.' };
    }
    return { ok: true };
  }
  if (!input.uploadedSubject.trim()) {
    return { ok: false, error: 'Enter an email subject line for your uploaded HTML template.' };
  }
  if (!input.templateFile) {
    return { ok: false, error: 'Choose an .html or .htm file to upload.' };
  }
  return { ok: true };
}

export function nextWizardStep(step: WizardStep): WizardStep {
  if (step === 1) return 2;
  if (step === 2) return 3;
  return 3;
}

export function prevWizardStep(step: WizardStep): WizardStep {
  if (step === 3) return 2;
  if (step === 2) return 1;
  return 1;
}

const BACKEND_ERROR_MAP: Record<string, string> = {
  AMBIGUOUS_RECIPIENT_SOURCE:
    'Please use only one audience source (CSV upload, manual emails, or a saved list).',
  RECIPIENTS_REQUIRED:
    'Add recipients by uploading a CSV, entering email addresses, or picking a saved list.',
  EMPTY_LIST:
    'The selected audience list has no contacts. Please add contacts or pick another list.',
  NO_VALID_RECIPIENTS:
    'No valid email addresses were found after validation. Check for typos or turn off the risky filter.',
  INVALID_ATTACHMENTS:
    'One or more attachments are invalid. Please re-upload the files and try again.',
  INVALID_VARIABLE_VALUES:
    'Variable fallback values could not be saved. Please review your variable defaults.',
  FORBIDDEN:
    'Administrator access is required to approve and dispatch live automation runs.',
  AUTOMATION_RUN_NOT_FOUND:
    'This automation run could not be found. Refreshing your recent runs list.',
};

export function mapAutomationErrorCode(code: string | undefined, rawMessage?: string): string {
  if (code && BACKEND_ERROR_MAP[code]) {
    return BACKEND_ERROR_MAP[code];
  }
  return rawMessage || 'Something went wrong with the automation request.';
}

export type PlainRunStatus =
  | 'Preparing…'
  | 'Ready to review'
  | 'Awaiting approval'
  | 'Pending admin approval'
  | 'Sending…'
  | 'Completed'
  | 'Needs attention'
  | 'Cancelled';

export function mapPipelineToPlainStatus(run: AutomationRun | null): {
  label: PlainRunStatus;
  detail: string;
  tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral';
} {
  if (!run) {
    return { label: 'Preparing…', detail: 'Waiting to start', tone: 'neutral' };
  }

  if (run.status === 'COMPLETED') {
    return {
      label: 'Completed',
      detail: 'All eligible messages have finished processing.',
      tone: 'success',
    };
  }
  if (run.status === 'FAILED') {
    return {
      label: 'Needs attention',
      detail: run.lastError || 'A pipeline step encountered an error.',
      tone: 'danger',
    };
  }
  if (run.status === 'CANCELLED') {
    return {
      label: 'Cancelled',
      detail: 'Run was cancelled before completion.',
      tone: 'neutral',
    };
  }
  if (run.status === 'DISPATCHING') {
    return {
      label: 'Sending…',
      detail: 'Delivering approved emails and tracking delivery status.',
      tone: 'info',
    };
  }
  if (run.status === 'PENDING_APPROVAL') {
    return {
      label: 'Pending admin approval',
      detail: run.approvalNote
        ? `Submitted for review (${run.approvalNote}). Waiting for Admin approval.`
        : 'Submitted by a team member and waiting for an Admin to approve & dispatch.',
      tone: 'warning',
    };
  }
  if (run.status === 'AWAITING_APPROVAL') {
    const previewReady = run.stepsState?.some(
      (s) => s.id === 'prepare_campaign_preview' && s.status === 'done'
    );
    return {
      label: previewReady ? 'Awaiting approval' : 'Ready to review',
      detail: run.rejectionReason
        ? `Returned by Admin: ${run.rejectionReason}`
        : 'Review the rendered email preview and approve to start sending.',
      tone: 'warning',
    };
  }

  // RUNNING
  const runningStep = run.stepsState?.find((s) => s.status === 'running');
  if (runningStep?.id === 'prepare_campaign_preview') {
    return {
      label: 'Ready to review',
      detail: 'Rendering recipient preview before approval…',
      tone: 'info',
    };
  }
  return {
    label: 'Preparing…',
    detail: runningStep?.label || 'Validating audience & preparing email template…',
    tone: 'info',
  };
}

export function getDisplaySteps(run: AutomationRun): AutomationStepState[] {
  if (run.status !== 'CANCELLED') return run.stepsState;
  return run.stepsState.map((step) => {
    if (['done', 'failed', 'skipped', 'cancelled'].includes(step.status)) return step;
    if (step.status === 'waiting_approval' || step.status === 'running') {
      return { ...step, status: 'cancelled', detail: step.detail || 'Cancelled by user' };
    }
    return { ...step, status: 'skipped' };
  });
}

export function mergeVariableFallbacks(
  existingValues: Record<string, string>,
  subject?: string | null,
  htmlBody?: string | null,
  extraCsvColumns: string[] = []
): Record<string, string> {
  const next: Record<string, string> = { ...DEFAULT_VARIABLE_VALUES };
  if (existingValues && typeof existingValues === 'object') {
    for (const [k, v] of Object.entries(existingValues)) {
      const norm = normalizeVariableKey(k);
      if (norm && typeof v === 'string') {
        next[norm] = v;
      }
    }
  }
  const extracted = extractTemplateVariablesWithFallbacks(subject, htmlBody);
  for (const item of extracted) {
    if (!(item.key in next) || (!next[item.key] && item.fallback)) {
      next[item.key] = item.fallback;
    }
  }
  for (const col of extraCsvColumns) {
    const norm = normalizeVariableKey(col);
    if (norm && !(norm in next)) {
      next[norm] = '';
    }
  }
  return next;
}

export function buildVariableChips(
  variableValues: Record<string, string>,
  subject?: string | null,
  htmlBody?: string | null,
  extraCsvColumns: string[] = []
): VariableChip[] {
  const extracted = extractTemplateVariablesWithFallbacks(subject, htmlBody);
  const merged = new Map<string, string>();
  for (const [k, v] of Object.entries(variableValues)) {
    const norm = normalizeVariableKey(k);
    if (norm) merged.set(norm, v);
  }
  for (const item of extracted) {
    if (!merged.has(item.key) || (!merged.get(item.key) && item.fallback)) {
      merged.set(item.key, item.fallback);
    }
  }
  for (const col of extraCsvColumns) {
    const norm = normalizeVariableKey(col);
    if (norm && !merged.has(norm)) {
      merged.set(norm, '');
    }
  }

  const coreKeys = new Set(CORE_VARIABLE_DEFS.map((c) => c.key));
  const chips: VariableChip[] = [];

  for (const core of CORE_VARIABLE_DEFS) {
    const hasVal = (merged.get(core.key) ?? '').trim().length > 0;
    const inTemplate = extracted.some((e) => e.key === core.key);
    if (core.key === 'last_name' && !hasVal && !inTemplate) continue;
    chips.push({
      key: core.key,
      label: core.label,
      fallback: merged.get(core.key) ?? core.defaultFallback,
      sampleValue: core.sampleValue,
      isCore: true,
    });
  }

  for (const [key, fallback] of merged.entries()) {
    if (coreKeys.has(key) || key === 'email') continue;
    chips.push({
      key,
      label: key.replace(/[_.-]+/g, ' '),
      fallback,
      sampleValue: fallback || key.replace(/[_.-]+/g, ' '),
      isCore: false,
    });
  }

  return chips;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

export function formatCurrencyAmount(amount: number, currency = 'INR'): string {
  const code = (currency || 'INR').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code] ?? `${code} `;
  return `${symbol}${amount.toFixed(2)}`;
}

export function computeEstimatedCost(params: {
  recipientCount: number;
  costPerEmail?: number;
  currency?: string;
  emailMode?: 'sandbox' | 'production';
}): {
  amount: number;
  currency: string;
  isSandbox: boolean;
  formatted: string;
} {
  const count = Math.max(0, Math.floor(params.recipientCount || 0));
  const unitCost = Math.max(0, Number(params.costPerEmail ?? 0));
  const currency = (params.currency || 'INR').toUpperCase();
  const isSandbox = (params.emailMode ?? 'sandbox') === 'sandbox';

  if (isSandbox) {
    return {
      amount: 0,
      currency,
      isSandbox: true,
      formatted: `${formatCurrencyAmount(0, currency)} (Sandbox)`,
    };
  }

  const amount = Number((count * unitCost).toFixed(4));
  return {
    amount,
    currency,
    isSandbox: false,
    formatted: formatCurrencyAmount(amount, currency),
  };
}
