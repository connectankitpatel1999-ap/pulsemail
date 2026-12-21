import { RecipientList, Template } from '../../types';
import {
  BreakerHealthDto,
  DraftStep,
  SequenceTemplatePresetDto,
  WarmupTemplatePresetDto,
} from './types';

export const SEQUENCE_PRESETS_FALLBACK: SequenceTemplatePresetDto[] = [
  {
    id: 'preset-3-touch-outbound',
    slug: '3-touch-outbound',
    name: 'SaaS Cold Outbound (3-touch)',
    description:
      'Intro email → 3 business days → follow-up → 5 business days → breakup.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Initial Intro' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Follow-up #1' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Breakup Email' },
    ],
  },
  {
    id: 'preset-5-touch-nurture',
    slug: '5-touch-nurture',
    name: '5-Touch Nurture',
    description:
      'Value-first 5-touch relationship cadence spaced across 3 business weeks.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Welcome & Hook' },
      { type: 'WAIT', waitHours: 48, businessDaysOnly: true, replyInThread: true, label: 'Wait 2 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Playbook Insight' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-2', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Customer Story' },
      { type: 'WAIT', waitHours: 96, businessDaysOnly: true, replyInThread: true, label: 'Wait 4 business days' },
      { type: 'EMAIL', templateRole: 'followup-3', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Direct Offer' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Final Check-in' },
    ],
  },
  {
    id: 'preset-event-followup',
    slug: 'event-followup',
    name: 'Event Follow-up (2-touch)',
    description: 'Fast 2-touch follow-up for webinar and event registrants.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Thank-You & Recap' },
      { type: 'WAIT', waitHours: 48, businessDaysOnly: true, replyInThread: true, label: 'Wait 2 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Resource & Call Invite' },
    ],
  },
  {
    id: 'preset-re-engagement',
    slug: 're-engagement',
    name: 'Re-engagement (4-touch)',
    description: 'Gentle 4-touch win-back sequence to re-activate dormant leads.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'What Changed Intro' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Case Study Proof' },
      { type: 'WAIT', waitHours: 96, businessDaysOnly: true, replyInThread: true, label: 'Wait 4 business days' },
      { type: 'EMAIL', templateRole: 'followup-2', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Quick Question' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Close the Loop' },
    ],
  },
];

export const WARMUP_PRESETS_FALLBACK: WarmupTemplatePresetDto[] = [
  {
    id: 'preset-conservative-14-day',
    slug: 'conservative-14-day',
    name: 'Conservative (14-day)',
    description: 'Safest ramp for fresh sending domains starting at 10 emails/day.',
    isDefault: true,
    schedule: [10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 600, 700, 800],
  },
  {
    id: 'preset-standard-7-day',
    slug: 'standard-7-day',
    name: 'Standard (7-day)',
    description: 'Balanced 1-week ramp from 50 to 1,500 emails/day.',
    isDefault: true,
    schedule: [50, 100, 200, 400, 800, 1200, 1500],
  },
  {
    id: 'preset-aggressive-4-day',
    slug: 'aggressive-4-day',
    name: 'Aggressive (4-day)',
    description: 'Fast ramp for established domains with strong sender reputation.',
    isDefault: true,
    schedule: [100, 300, 800, 1500],
  },
];

export function createDraftStepId(): string {
  return `step-${Math.random().toString(36).slice(2, 10)}`;
}

/** Matches backend computeNextStepDate so timeline previews reflect businessDaysOnly accurately */
export function advanceTimelineDate(
  fromDate: Date,
  waitHours: number,
  businessDaysOnly: boolean
): Date {
  const hours = Math.max(0, Math.round(waitHours));
  if (!businessDaysOnly) {
    return new Date(fromDate.getTime() + hours * 3600_000);
  }

  let cursor = new Date(fromDate.getTime());
  while (cursor.getDay() === 0 || cursor.getDay() === 6) {
    cursor = new Date(cursor.getTime() + 24 * 3600_000);
    cursor.setHours(9, 0, 0, 0);
  }

  let remaining = hours;
  while (remaining > 0) {
    cursor = new Date(cursor.getTime() + 3600_000);
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }

  while (cursor.getDay() === 0 || cursor.getDay() === 6) {
    cursor = new Date(cursor.getTime() + 24 * 3600_000);
    cursor.setHours(9, 0, 0, 0);
  }

  return cursor;
}

export function computeStepTimeline(
  steps: DraftStep[],
  startDate: Date = new Date()
): Array<{ stepId: string; date: Date; dayOffset: number }> {
  let cursor = new Date(startDate.getTime());
  const startDayMs = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate()
  ).getTime();

  return steps.map((step) => {
    if (step.type === 'WAIT') {
      cursor = advanceTimelineDate(cursor, step.waitHours || 24, step.businessDaysOnly);
    }
    const cursorDayMs = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate()
    ).getTime();
    const dayOffset = Math.max(0, Math.round((cursorDayMs - startDayMs) / 86_400_000));
    return {
      stepId: step.id,
      date: new Date(cursor.getTime()),
      dayOffset,
    };
  });
}

const KNOWN_STANDARD_VARS = new Set([
  'email',
  'recipient_email',
  'first_name',
  'firstname',
  'last_name',
  'lastname',
  'name',
  'full_name',
  'fullname',
  'unsubscribe_url',
  'unsubscribe',
]);

const BRACKET_PLACEHOLDER_RE = /\[(?:your|insert|enter|add|placeholder|replace|tbd|todo)\b[^\]]*\]|REPLACE_WITH_[A-Z0-9_]+/gi;

/**
 * Surfaces unresolved placeholders or contact variables that may be missing/unfilled.
 * Explicitly highlights custom variables and {{company}} when list contacts may omit them.
 */
export function getTemplateValidationIssues(
  template: Template | undefined,
  selectedList?: RecipientList
): {
  blockingPlaceholders: string[];
  unresolvedVariables: string[];
  message: string | null;
} {
  if (!template) {
    return {
      blockingPlaceholders: [],
      unresolvedVariables: [],
      message: 'Select an email template for this step.',
    };
  }

  const combined = `${template.subject || ''}\n${template.textBody || ''}\n${template.htmlBody || ''}`;
  const blocking = Array.from(new Set(combined.match(BRACKET_PLACEHOLDER_RE) ?? []));

  const varMatches = Array.from(combined.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)).map(
    (m) => m[1].trim()
  );
  const allVars = Array.from(new Set([...(template.variables ?? []), ...varMatches]));

  const unresolved = allVars.filter((v) => {
    const norm = v.toLowerCase().replace(/[\s-]+/g, '_');
    return !KNOWN_STANDARD_VARS.has(norm);
  });

  if (blocking.length > 0) {
    return {
      blockingPlaceholders: blocking,
      unresolvedVariables: unresolved,
      message: `Template has placeholder text that must be replaced: ${blocking.slice(0, 3).join(', ')}`,
    };
  }

  if (unresolved.length > 0) {
    const formatted = unresolved.map((v) => `{{${v}}}`).join(', ');
    const listHint = selectedList
      ? ` — verify contacts in "${selectedList.name}" include these fields`
      : '';
    return {
      blockingPlaceholders: [],
      unresolvedVariables: unresolved,
      message: `Template has unresolved variables: ${formatted}${listHint}`,
    };
  }

  return { blockingPlaceholders: [], unresolvedVariables: [], message: null };
}

export function computeClientHealthScore(params: {
  tripped: boolean;
  bounceRate: number;
  complaintRate: number;
  providerBalance: number | null | undefined;
  bounceThreshold: number;
  complaintThreshold: number;
  minBalanceThreshold: number;
}): BreakerHealthDto {
  if (params.tripped) return { score: 25, label: 'Paused' };
  let score = 100;
  const bounceRatio = params.bounceThreshold > 0 ? params.bounceRate / params.bounceThreshold : 0;
  const complaintRatio =
    params.complaintThreshold > 0 ? params.complaintRate / params.complaintThreshold : 0;

  score -= Math.min(40, Math.round(bounceRatio * 25));
  score -= Math.min(40, Math.round(complaintRatio * 25));

  if (
    params.providerBalance != null &&
    Number.isFinite(params.providerBalance) &&
    params.minBalanceThreshold > 0
  ) {
    if (params.providerBalance < params.minBalanceThreshold) score -= 30;
    else if (params.providerBalance < params.minBalanceThreshold * 1.5) score -= 10;
  }

  const clamped = Math.max(0, Math.min(100, score));
  const label = clamped >= 85 ? 'Excellent' : clamped >= 65 ? 'Good' : 'Watch';
  return { score: clamped, label };
}

export function estimateWarmupCompletionDays(schedule: number[], totalLeads: number): {
  scheduleDays: number;
  estimatedDays: number;
  finalDayCap: number;
  totalScheduleCapacity: number;
} {
  const safeSchedule = schedule.length > 0 ? schedule : [50];
  const finalDayCap = safeSchedule[safeSchedule.length - 1];
  const totalScheduleCapacity = safeSchedule.reduce((acc, n) => acc + Math.max(1, n), 0);

  if (totalLeads <= 0) {
    return {
      scheduleDays: safeSchedule.length,
      estimatedDays: safeSchedule.length,
      finalDayCap,
      totalScheduleCapacity,
    };
  }

  let sent = 0;
  let day = 0;
  while (sent < totalLeads && day < 365) {
    const cap = safeSchedule[Math.min(day, safeSchedule.length - 1)];
    sent += Math.max(1, cap);
    day += 1;
  }

  return {
    scheduleDays: safeSchedule.length,
    estimatedDays: day,
    finalDayCap,
    totalScheduleCapacity,
  };
}
