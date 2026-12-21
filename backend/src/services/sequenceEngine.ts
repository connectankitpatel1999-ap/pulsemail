import crypto from 'node:crypto';
import {
  EnrollmentStatus,
  SequenceStatus,
  SequenceStepType,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { getRuntimeEmailProvider } from '../providers/factory';
import { loadEmailAttachments } from './attachmentLoader';
import { getDeliveryPolicy } from './deliveryPolicy';
import { extractEmailDomain } from './analyticsService';
import { findUnresolvedPlaceholders, renderTemplate } from './templateRenderer';
import { buildUnsubscribeMetadata } from './unsubscribe';

export function buildSequenceJobId(enrollmentId: string, stepOrder: number): string {
  return `seq__${enrollmentId}__step__${stepOrder}`;
}

export function normalizeMessageId(rawId?: string | null): string | null {
  if (!rawId) return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return trimmed;
  return `<${trimmed.replace(/^<+|>+$/g, '')}>`;
}

export function formatReplySubject(baseSubject: string, isFollowUp: boolean): string {
  const clean = baseSubject.trim();
  if (!isFollowUp) return clean;
  if (/^re:/i.test(clean)) return clean;
  return `Re: ${clean}`;
}

export function buildThreadHeaders(params: {
  generatedMessageId: string;
  lastMessageId?: string | null;
  threadMessageIds?: string[];
  replyInThread?: boolean;
  unsubscribeHeaders?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {
    ...(params.unsubscribeHeaders ?? {}),
    'Message-ID': params.generatedMessageId,
  };

  if (params.replyInThread !== false && params.lastMessageId) {
    const normalizedLast = normalizeMessageId(params.lastMessageId);
    if (normalizedLast) {
      headers['In-Reply-To'] = normalizedLast;
      const refs = Array.from(
        new Set(
          [...(params.threadMessageIds ?? []), normalizedLast]
            .map((r) => normalizeMessageId(r))
            .filter((r): r is string => Boolean(r))
        )
      );
      if (refs.length > 0) {
        headers.References = refs.join(' ');
      }
    }
  }

  return headers;
}

/**
 * Computes next execution timestamp given waitHours and businessDaysOnly.
 * When businessDaysOnly is true, weekend hours (Sat/Sun UTC) do not count toward waitHours
 * and the resulting timestamp always falls on Mon–Fri UTC.
 */
export function computeNextStepDate(
  fromDate: Date,
  waitHours: number,
  businessDaysOnly: boolean
): Date {
  const hours = Math.max(0, Math.round(waitHours));
  if (!businessDaysOnly) {
    return new Date(fromDate.getTime() + hours * 3600_000);
  }

  let cursor = new Date(fromDate.getTime());
  // Snap forward off weekend if started on Sat (6) or Sun (0)
  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
    cursor = new Date(cursor.getTime() + 24 * 3600_000);
    cursor.setUTCHours(9, 0, 0, 0);
  }

  let remainingHours = hours;
  while (remainingHours > 0) {
    cursor = new Date(cursor.getTime() + 3600_000);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      remainingHours -= 1;
    }
  }

  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
    cursor = new Date(cursor.getTime() + 24 * 3600_000);
    cursor.setUTCHours(9, 0, 0, 0);
  }

  return cursor;
}

export async function removeSequenceJobIfPresent(jobId: string): Promise<void> {
  const { getBackgroundQueue } = await import('../queue/campaignQueue');
  const queue = getBackgroundQueue();
  const job = await queue.getJob(jobId).catch(() => null);
  if (job) {
    await job.remove().catch(() => undefined);
  }
}

export async function scheduleSequenceStepJob(
  enrollmentId: string,
  stepOrder: number,
  runAt: Date
): Promise<string> {
  const { enqueueSequenceStepJob } = await import('../queue/campaignQueue');
  const delayMs = Math.max(0, runAt.getTime() - Date.now());
  const jobId = buildSequenceJobId(enrollmentId, stepOrder);
  await enqueueSequenceStepJob(enrollmentId, stepOrder, delayMs, jobId);
  return jobId;
}

export async function stopAllEnrollmentsForEmail(
  recipientEmail: string,
  status: EnrollmentStatus,
  reason: string,
  jobRemover: (jobId: string) => Promise<void> = removeSequenceJobIfPresent
): Promise<number> {
  const normalized = recipientEmail.trim().toLowerCase();
  if (!normalized) return 0;

  const activeEnrollments = await prisma.sequenceEnrollment.findMany({
    where: {
      recipientEmail: normalized,
      status: EnrollmentStatus.ACTIVE,
    },
    select: { id: true, pendingJobId: true },
  });

  if (activeEnrollments.length === 0) return 0;

  const now = new Date();
  await prisma.sequenceEnrollment.updateMany({
    where: {
      id: { in: activeEnrollments.map((e) => e.id) },
      status: EnrollmentStatus.ACTIVE,
    },
    data: {
      status,
      stopReason: reason.slice(0, 300),
      stoppedAt: now,
      nextRunAt: null,
      pendingJobId: null,
    },
  });

  for (const enrollment of activeEnrollments) {
    if (enrollment.pendingJobId) {
      await jobRemover(enrollment.pendingJobId);
    }
  }

  return activeEnrollments.length;
}

export async function createSequenceWithSteps(params: {
  name: string;
  description?: string;
  listId?: string;
  trackReplies?: boolean;
  createdById?: string;
  steps: Array<{
    type: SequenceStepType;
    templateId?: string;
    waitHours?: number;
    businessDaysOnly?: boolean;
    subjectOverride?: string;
    replyInThread?: boolean;
  }>;
}) {
  if (params.steps.length === 0) {
    throw new AppError(400, 'SEQUENCE_STEPS_REQUIRED', 'A sequence requires at least one step');
  }

  for (let i = 0; i < params.steps.length; i += 1) {
    const s = params.steps[i];
    if (s.type === SequenceStepType.EMAIL && !s.templateId) {
      throw new AppError(400, 'TEMPLATE_REQUIRED', `Email step #${i + 1} requires a templateId`);
    }
  }

  return prisma.sequence.create({
    data: {
      name: params.name.trim(),
      description: params.description?.trim() || null,
      listId: params.listId || null,
      trackReplies: params.trackReplies ?? true,
      status: SequenceStatus.DRAFT,
      createdById: params.createdById,
      steps: {
        create: params.steps.map((s, idx) => ({
          stepOrder: idx + 1,
          type: s.type,
          templateId: s.type === SequenceStepType.EMAIL ? s.templateId || null : null,
          waitHours: s.type === SequenceStepType.WAIT ? s.waitHours ?? 24 : 0,
          businessDaysOnly: s.businessDaysOnly ?? true,
          subjectOverride: s.subjectOverride?.trim() || null,
          replyInThread: s.replyInThread ?? true,
        })),
      },
    },
    include: {
      steps: {
        orderBy: { stepOrder: 'asc' },
        include: { template: { select: { id: true, name: true, subject: true } } },
      },
      _count: { select: { enrollments: true } },
    },
  });
}

export async function enrollListInSequence(
  sequenceId: string,
  listId?: string,
  options?: { syncFirstStep?: boolean }
) {
  const sequence = await prisma.sequence.findUnique({
    where: { id: sequenceId },
    include: { steps: { orderBy: { stepOrder: 'asc' } } },
  });
  if (!sequence) {
    throw new AppError(404, 'SEQUENCE_NOT_FOUND', 'Sequence not found');
  }
  if (sequence.steps.length === 0) {
    throw new AppError(400, 'EMPTY_SEQUENCE', 'Sequence has no steps configured');
  }

  const targetListId = listId || sequence.listId;
  if (!targetListId) {
    throw new AppError(400, 'LIST_REQUIRED', 'Please choose a recipient list to enroll');
  }

  const contacts = await prisma.contact.findMany({
    where: { listId: targetListId },
    select: { id: true, email: true },
  });
  if (contacts.length === 0) {
    throw new AppError(400, 'EMPTY_LIST', 'Target recipient list has zero contacts');
  }

  const suppressions = await prisma.suppression.findMany({
    where: { email: { in: contacts.map((c) => c.email.toLowerCase()) } },
    select: { email: true },
  });
  const suppressedSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
  const eligible = contacts.filter((c) => !suppressedSet.has(c.email.toLowerCase()));

  const now = new Date();
  let enrolledCount = 0;

  await prisma.sequence.update({
    where: { id: sequence.id },
    data: { status: SequenceStatus.ACTIVE, listId: targetListId, pausedReason: null },
  });

  for (const contact of eligible) {
    const email = contact.email.toLowerCase();
    const existing = await prisma.sequenceEnrollment.findUnique({
      where: {
        sequenceId_recipientEmail: { sequenceId: sequence.id, recipientEmail: email },
      },
    });
    if (existing) continue;

    const created = await prisma.sequenceEnrollment.create({
      data: {
        sequenceId: sequence.id,
        contactId: contact.id,
        recipientEmail: email,
        currentStepOrder: 1,
        status: EnrollmentStatus.ACTIVE,
        nextRunAt: now,
      },
    });

    if (options?.syncFirstStep) {
      await processSequenceStep(created.id, 1);
    } else {
      const jobId = await scheduleSequenceStepJob(created.id, 1, now);
      await prisma.sequenceEnrollment.update({
        where: { id: created.id },
        data: { pendingJobId: jobId },
      });
    }
    enrolledCount += 1;
  }

  return {
    sequenceId: sequence.id,
    totalContacts: contacts.length,
    suppressedSkipped: contacts.length - eligible.length,
    enrolledCount,
  };
}

export async function processSequenceStep(
  enrollmentId: string,
  expectedStepOrder: number
): Promise<{ action: string }> {
  const enrollment = await prisma.sequenceEnrollment.findUnique({
    where: { id: enrollmentId },
    include: {
      contact: true,
      sequence: {
        include: {
          steps: {
            orderBy: { stepOrder: 'asc' },
            include: { template: true },
          },
        },
      },
    },
  });

  if (!enrollment) return { action: 'missing_enrollment' };
  if (enrollment.status !== EnrollmentStatus.ACTIVE) {
    return { action: `ignored_status_${enrollment.status}` };
  }
  if (enrollment.sequence.status !== SequenceStatus.ACTIVE) {
    return { action: `sequence_${enrollment.sequence.status}` };
  }
  if (enrollment.currentStepOrder !== expectedStepOrder) {
    return { action: 'stale_step_order' };
  }

  // Check deliverability circuit breaker & global suppression before any email send
  const suppressed = await prisma.suppression.findUnique({
    where: { email: enrollment.recipientEmail.toLowerCase() },
  });
  if (suppressed) {
    await prisma.sequenceEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status:
          suppressed.reason === 'HARD_BOUNCE'
            ? EnrollmentStatus.BOUNCED
            : suppressed.reason === 'SPAM_COMPLAINT'
            ? EnrollmentStatus.COMPLAINED
            : EnrollmentStatus.UNSUBSCRIBED,
        stopReason: `Suppressed (${suppressed.reason})`,
        stoppedAt: new Date(),
        pendingJobId: null,
        nextRunAt: null,
      },
    });
    return { action: 'stopped_suppressed' };
  }

  const step = enrollment.sequence.steps.find((s) => s.stepOrder === expectedStepOrder);
  if (!step) {
    await prisma.sequenceEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: EnrollmentStatus.COMPLETED,
        completedAt: new Date(),
        pendingJobId: null,
        nextRunAt: null,
      },
    });
    return { action: 'completed' };
  }

  const nextStep = enrollment.sequence.steps.find((s) => s.stepOrder > step.stepOrder);

  if (step.type === SequenceStepType.WAIT) {
    if (!nextStep) {
      await prisma.sequenceEnrollment.update({
        where: { id: enrollment.id },
        data: {
          status: EnrollmentStatus.COMPLETED,
          completedAt: new Date(),
          pendingJobId: null,
          nextRunAt: null,
        },
      });
      return { action: 'completed_after_wait' };
    }
    const nextRunAt = computeNextStepDate(new Date(), step.waitHours, step.businessDaysOnly);
    const jobId = await scheduleSequenceStepJob(enrollment.id, nextStep.stepOrder, nextRunAt);
    await prisma.sequenceEnrollment.update({
      where: { id: enrollment.id },
      data: {
        currentStepOrder: nextStep.stepOrder,
        nextRunAt,
        pendingJobId: jobId,
      },
    });
    return { action: 'scheduled_after_wait' };
  }

  // EMAIL step: check breaker first
  const { isCircuitBreakerTripped } = await import('./warmupAndBreaker');
  const breaker = await isCircuitBreakerTripped();
  if (breaker.tripped) {
    await prisma.sequence.update({
      where: { id: enrollment.sequenceId },
      data: {
        status: SequenceStatus.PAUSED,
        pausedReason: breaker.reason || 'Deliverability circuit breaker tripped',
      },
    });
    return { action: 'paused_by_breaker' };
  }

  const template = step.template;
  if (!template) {
    throw new AppError(400, 'MISSING_STEP_TEMPLATE', `Step ${step.stepOrder} has no template`);
  }

  const baseSubject = step.subjectOverride || enrollment.threadSubject || template.subject;
  const unresolved = findUnresolvedPlaceholders({
    subject: baseSubject,
    htmlBody: template.htmlBody,
    textBody: template.textBody,
    preheader: template.preheader,
  });
  if (unresolved.length > 0) {
    throw new AppError(
      400,
      'UNRESOLVED_PLACEHOLDERS',
      `Sequence template has unresolved placeholders: ${unresolved.join(', ')}`
    );
  }

  const policy = await getDeliveryPolicy();
  const { unsubscribeUrl, headers: unsubHeaders } = buildUnsubscribeMetadata(
    enrollment.recipientEmail,
    enrollment.sequenceId
  );

  const customVars =
    enrollment.contact?.customData &&
    typeof enrollment.contact.customData === 'object' &&
    !Array.isArray(enrollment.contact.customData)
      ? Object.fromEntries(
          Object.entries(enrollment.contact.customData as Record<string, unknown>).map(([k, v]) => [
            k,
            v == null ? '' : String(v),
          ])
        )
      : {};

  const isFollowUp = enrollment.threadMessageIds.length > 0;
  const subjectRaw = formatReplySubject(baseSubject, step.replyInThread && isFollowUp);

  const rendered = renderTemplate(
    {
      subject: subjectRaw,
      htmlBody: template.htmlBody,
      textBody: template.textBody,
      preheader: template.preheader,
    },
    {
      ...customVars,
      email: enrollment.recipientEmail,
      first_name: enrollment.contact?.firstName ?? '',
      last_name: enrollment.contact?.lastName ?? '',
      company: enrollment.contact?.company ?? '',
      unsubscribe_url: unsubscribeUrl,
    }
  );

  const fromDomain = extractEmailDomain(policy.fromEmail || env.EMAIL_FROM_EMAIL, 'pulsemail.local');
  const generatedMessageId = `<seq-${enrollment.id}-s${step.stepOrder}-${crypto.randomUUID().slice(0, 8)}@${fromDomain}>`;
  const headers = buildThreadHeaders({
    generatedMessageId,
    lastMessageId: enrollment.lastMessageId,
    threadMessageIds: enrollment.threadMessageIds,
    replyInThread: step.replyInThread,
    unsubscribeHeaders: {
      ...unsubHeaders,
      'X-Sequence-ID': enrollment.sequenceId,
      'X-Sequence-Enrollment-ID': enrollment.id,
    },
  });

  const attachments = await loadEmailAttachments(template.attachments);
  const emailProvider = await getRuntimeEmailProvider();
  const result = await emailProvider.send({
    from: { name: env.EMAIL_FROM_NAME, email: policy.fromEmail },
    to: {
      email: enrollment.recipientEmail,
      name:
        [enrollment.contact?.firstName, enrollment.contact?.lastName].filter(Boolean).join(' ') ||
        undefined,
    },
    replyTo: env.EMAIL_REPLY_TO,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    attachments,
    headers,
    tags: {
      sequenceId: enrollment.sequenceId,
      enrollmentId: enrollment.id,
    },
  });

  const recordedMessageId = normalizeMessageId(result.messageId) ?? generatedMessageId;
  const updatedThread = Array.from(
    new Set([...enrollment.threadMessageIds, generatedMessageId, recordedMessageId])
  );

  if (!nextStep) {
    await prisma.sequenceEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: EnrollmentStatus.COMPLETED,
        lastMessageId: recordedMessageId,
        threadMessageIds: updatedThread,
        threadSubject: enrollment.threadSubject ?? rendered.subject.replace(/^re:\s*/i, ''),
        completedAt: new Date(),
        nextRunAt: null,
        pendingJobId: null,
      },
    });
    return { action: 'sent_and_completed' };
  }

  const nextRunAt =
    nextStep.type === SequenceStepType.WAIT
      ? computeNextStepDate(new Date(), nextStep.waitHours, nextStep.businessDaysOnly)
      : new Date();
  const targetStepOrder =
    nextStep.type === SequenceStepType.WAIT
      ? (enrollment.sequence.steps.find((s) => s.stepOrder > nextStep.stepOrder)?.stepOrder ??
        nextStep.stepOrder)
      : nextStep.stepOrder;

  const jobId = await scheduleSequenceStepJob(enrollment.id, targetStepOrder, nextRunAt);
  await prisma.sequenceEnrollment.update({
    where: { id: enrollment.id },
    data: {
      currentStepOrder: targetStepOrder,
      lastMessageId: recordedMessageId,
      threadMessageIds: updatedThread,
      threadSubject: enrollment.threadSubject ?? rendered.subject.replace(/^re:\s*/i, ''),
      nextRunAt,
      pendingJobId: jobId,
    },
  });

  return { action: 'sent_and_scheduled_next' };
}
