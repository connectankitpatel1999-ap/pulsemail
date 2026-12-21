import { CampaignStatus, SendStatus } from '@prisma/client';
import { DelayedError, Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { getEmailProvider, getRuntimeEmailProvider } from '../providers/factory';
import { ProviderError } from '../providers/types';
import {
  buildContactTemplateVariables,
  findUnresolvedPlaceholders,
  renderTemplate,
} from '../services/templateRenderer';
import { buildUnsubscribeMetadata } from '../services/unsubscribe';
import { loadEmailAttachments, mergeAttachmentLists } from '../services/attachmentLoader';
import { getDeliveryPolicy } from '../services/deliveryPolicy';
import { createRedisConnection } from './connection';
import {
  checkAndConsumeQuota,
  clearQueuePausedMarker,
  markQueuePausedUntil,
  refundQuota,
} from './rateLimiter';

export const CAMPAIGN_QUEUE_NAME = 'email-campaign-sends';
export const BACKGROUND_QUEUE_NAME = 'pulsemail-background-jobs';

export interface SendEmailJobData {
  campaignId: string;
  contactId: string;
  recipientEmail: string;
}

export type BackgroundJobData =
  | { type: 'campaign-dispatch'; campaignId: string; scheduledAtIso?: string | null }
  | { type: 'automation-prepare'; runId: string }
  | { type: 'reconcile-queued-logs' }
  | { type: 'sync-infobip-telemetry' }
  | { type: 'resume-send-queue' }
  | { type: 'sequence-step'; enrollmentId: string; stepOrder: number }
  | { type: 'warmup-daily-slice' }
  | { type: 'poll-imap-replies' }
  | { type: 'evaluate-circuit-breaker' }
  | {
      type: 'verify-lead-batch';
      batchId: string;
      leads: Array<{
        email: string;
        firstName?: string | null;
        lastName?: string | null;
        company?: string | null;
        customData?: Record<string, string>;
      }>;
    };

let queueInstance: Queue<SendEmailJobData> | null = null;
let backgroundQueueInstance: Queue<BackgroundJobData> | null = null;

export function getCampaignQueue(): Queue<SendEmailJobData> {
  if (!queueInstance) {
    queueInstance = new Queue<SendEmailJobData>(CAMPAIGN_QUEUE_NAME, {
      connection: createRedisConnection('queue'),
      defaultJobOptions: {
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: 1000,
        removeOnFail: 2000,
      },
    });
  }
  return queueInstance;
}

export function getBackgroundQueue(): Queue<BackgroundJobData> {
  if (!backgroundQueueInstance) {
    backgroundQueueInstance = new Queue<BackgroundJobData>(BACKGROUND_QUEUE_NAME, {
      connection: createRedisConnection('bg-queue'),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 3000,
        },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    });
  }
  return backgroundQueueInstance;
}

export async function enqueueSendJob(
  data: SendEmailJobData,
  options: { jobId: string; delayMs?: number }
): Promise<void> {
  const queue = getCampaignQueue();
  await queue.add('send-email', data, {
    jobId: options.jobId,
    ...(options.delayMs && options.delayMs > 0 ? { delay: options.delayMs } : {}),
  });
}

export async function enqueueSendJobsBulk(
  jobs: Array<{ data: SendEmailJobData; jobId: string; delayMs?: number }>
): Promise<void> {
  if (jobs.length === 0) return;
  const queue = getCampaignQueue();
  await queue.addBulk(
    jobs.map((item) => ({
      name: 'send-email',
      data: item.data,
      opts: {
        jobId: item.jobId,
        ...(item.delayMs && item.delayMs > 0 ? { delay: item.delayMs } : {}),
      },
    }))
  );
}

export async function enqueueCampaignDispatchJob(
  campaignId: string,
  scheduledAt?: Date
): Promise<void> {
  const bgQueue = getBackgroundQueue();
  await bgQueue.add(
    'campaign-dispatch',
    {
      type: 'campaign-dispatch',
      campaignId,
      scheduledAtIso: scheduledAt ? scheduledAt.toISOString() : null,
    },
    {
      jobId: `dispatch__${campaignId}__${Date.now()}`,
    }
  );
}

export async function enqueueAutomationPrepJob(runId: string): Promise<void> {
  const bgQueue = getBackgroundQueue();
  await bgQueue.add(
    'automation-prepare',
    { type: 'automation-prepare', runId },
    {
      jobId: `auto_prep__${runId}__${Date.now()}`,
    }
  );
}

export async function enqueueSequenceStepJob(
  enrollmentId: string,
  stepOrder: number,
  delayMs: number,
  jobId: string
): Promise<void> {
  const bgQueue = getBackgroundQueue();
  await bgQueue.add(
    'sequence-step',
    { type: 'sequence-step', enrollmentId, stepOrder },
    {
      jobId,
      ...(delayMs > 0 ? { delay: delayMs } : {}),
    }
  );
}

export async function enqueueLeadVerificationJob(
  batchId: string,
  leads: Array<{
    email: string;
    firstName?: string | null;
    lastName?: string | null;
    company?: string | null;
    customData?: Record<string, string>;
  }>
): Promise<void> {
  const bgQueue = getBackgroundQueue();
  await bgQueue.add(
    'verify-lead-batch',
    { type: 'verify-lead-batch', batchId, leads },
    {
      jobId: `verify__${batchId}`,
    }
  );
}

export async function registerRepeatableBackgroundJobs(): Promise<void> {
  const bgQueue = getBackgroundQueue();
  await Promise.all([
    bgQueue.add(
      'sync-infobip-telemetry',
      { type: 'sync-infobip-telemetry' },
      {
        repeat: { every: 3 * 60 * 1000 },
        jobId: 'repeat__sync-infobip-telemetry',
      }
    ),
    bgQueue.add(
      'reconcile-queued-logs',
      { type: 'reconcile-queued-logs' },
      {
        repeat: { every: 2 * 60 * 1000 },
        jobId: 'repeat__reconcile-queued-logs',
      }
    ),
    bgQueue.add(
      'warmup-daily-slice',
      { type: 'warmup-daily-slice' },
      {
        repeat: { every: 15 * 60 * 1000 },
        jobId: 'repeat__warmup-daily-slice',
      }
    ),
    bgQueue.add(
      'poll-imap-replies',
      { type: 'poll-imap-replies' },
      {
        repeat: { every: 3 * 60 * 1000 },
        jobId: 'repeat__poll-imap-replies',
      }
    ),
    bgQueue.add(
      'evaluate-circuit-breaker',
      { type: 'evaluate-circuit-breaker' },
      {
        repeat: { every: 2 * 60 * 1000 },
        jobId: 'repeat__evaluate-circuit-breaker',
      }
    ),
  ]);
}

export async function maybeFinalizeCampaign(campaignId: string): Promise<void> {
  const remaining = await prisma.sendLog.count({
    where: {
      campaignId,
      status: SendStatus.QUEUED,
    },
  });

  if (remaining === 0) {
    await prisma.campaign.updateMany({
      where: {
        id: campaignId,
        status: { in: [CampaignStatus.SENDING, CampaignStatus.SCHEDULED] },
      },
      data: {
        status: CampaignStatus.COMPLETED,
        completedAt: new Date(),
      },
    });

    const { finalizeAutomationRunsForCampaign } = await import('../services/automationEngine');
    await finalizeAutomationRunsForCampaign(campaignId).catch((err) => {
      console.error(`[Worker] Failed to finalize automation runs for campaign ${campaignId}:`, err);
    });
  }
}

export function startCampaignWorker(): Worker<SendEmailJobData> {
  const workerConnection = createRedisConnection('worker');
  const rateLimitRedis = createRedisConnection('rate-limiter');
  void getEmailProvider;

  const worker = new Worker<SendEmailJobData>(
    CAMPAIGN_QUEUE_NAME,
    async (job: Job<SendEmailJobData>, token?: string) => {
      const { campaignId, contactId } = job.data;
      const recipientEmail = job.data.recipientEmail.toLowerCase();

      // 1. Strict Idempotency Check: never re-send if already sent/skipped/bounced
      const existingLog = await prisma.sendLog.findUnique({
        where: {
          campaignId_recipientEmail: {
            campaignId,
            recipientEmail,
          },
        },
      });

      if (
        existingLog &&
        (existingLog.status === SendStatus.SENT ||
          existingLog.status === SendStatus.BOUNCED ||
          existingLog.status === SendStatus.COMPLAINED ||
          existingLog.status === SendStatus.SKIPPED)
      ) {
        return { skipped: true, reason: `Already in terminal status ${existingLog.status}` };
      }

      // 2. Load campaign + template + contact (+ optional automation run defaults)
      const [campaign, contact, suppressed, automationRun] = await Promise.all([
        prisma.campaign.findUnique({
          where: { id: campaignId },
          include: { template: true },
        }),
        prisma.contact.findUnique({
          where: { id: contactId },
        }),
        prisma.suppression.findUnique({
          where: { email: recipientEmail },
        }),
        prisma.automationRun
          .findFirst({
            where: { campaignId },
            orderBy: { createdAt: 'desc' },
            select: { inputPayload: true },
          })
          .catch(() => null),
      ]);

      if (!campaign || !contact) {
        throw new UnrecoverableError('Campaign or contact no longer exists');
      }

      if (campaign.status === CampaignStatus.CANCELLED) {
        await prisma.sendLog.updateMany({
          where: { campaignId, recipientEmail, status: SendStatus.QUEUED },
          data: { status: SendStatus.SKIPPED, lastError: 'Campaign cancelled' },
        });
        await maybeFinalizeCampaign(campaignId);
        return { skipped: true, reason: 'Campaign cancelled' };
      }

      if (campaign.status === CampaignStatus.SCHEDULED) {
        await prisma.campaign.update({
          where: { id: campaign.id },
          data: { status: CampaignStatus.SENDING, startedAt: campaign.startedAt ?? new Date() },
        });
      }

      // 3. Real-time suppression check before sending
      if (suppressed) {
        await prisma.sendLog.upsert({
          where: {
            campaignId_recipientEmail: { campaignId, recipientEmail },
          },
          update: {
            status: SendStatus.SKIPPED,
            lastError: `Suppressed (${suppressed.reason})`,
          },
          create: {
            campaignId,
            contactId,
            recipientEmail,
            status: SendStatus.SKIPPED,
            lastError: `Suppressed (${suppressed.reason})`,
          },
        });
        await maybeFinalizeCampaign(campaignId);
        return { skipped: true, reason: `Suppressed (${suppressed.reason})` };
      }

      const unresolved = findUnresolvedPlaceholders({
        subject: campaign.subjectOverride || campaign.template.subject,
        htmlBody: campaign.template.htmlBody,
        textBody: campaign.template.textBody,
        preheader: campaign.template.preheader,
      });
      if (unresolved.length > 0) {
        const message = `Template contains unresolved placeholder(s): ${unresolved.join(', ')}`;
        await prisma.sendLog.upsert({
          where: {
            campaignId_recipientEmail: { campaignId, recipientEmail },
          },
          update: {
            status: SendStatus.FAILED,
            lastError: message,
          },
          create: {
            campaignId,
            contactId,
            recipientEmail,
            status: SendStatus.FAILED,
            lastError: message,
          },
        });
        await maybeFinalizeCampaign(campaignId);
        throw new UnrecoverableError(message);
      }

      // 4. Render email & load attachments BEFORE consuming hourly/daily quota
      const { unsubscribeUrl, headers } = buildUnsubscribeMetadata(recipientEmail, campaignId);
      const runPayload =
        automationRun?.inputPayload &&
        typeof automationRun.inputPayload === 'object' &&
        !Array.isArray(automationRun.inputPayload)
          ? (automationRun.inputPayload as Record<string, unknown>)
          : null;
      const rawVarValues =
        runPayload?.variableValues &&
        typeof runPayload.variableValues === 'object' &&
        !Array.isArray(runPayload.variableValues)
          ? (runPayload.variableValues as Record<string, unknown>)
          : null;
      const variableDefaults = rawVarValues
        ? Object.fromEntries(
            Object.entries(rawVarValues).map(([k, v]) => [k, v == null ? '' : String(v)])
          )
        : undefined;

      const templateVariables = buildContactTemplateVariables(
        {
          email: recipientEmail,
          firstName: contact.firstName,
          lastName: contact.lastName,
          company: contact.company,
          customData: contact.customData,
        },
        {
          variableDefaults,
          unsubscribeUrl,
        }
      );

      const rendered = renderTemplate(
        {
          subject: campaign.subjectOverride || campaign.template.subject,
          htmlBody: campaign.template.htmlBody,
          textBody: campaign.template.textBody,
          preheader: campaign.template.preheader,
        },
        templateVariables
      );

      // Defense-in-depth check after variable interpolation as well
      const renderedUnresolved = findUnresolvedPlaceholders({
        subject: rendered.subject,
        htmlBody: rendered.html,
        textBody: rendered.text,
      });
      if (renderedUnresolved.length > 0) {
        const message = `Template contains unresolved placeholder(s): ${renderedUnresolved.join(', ')}`;
        await prisma.sendLog.upsert({
          where: {
            campaignId_recipientEmail: { campaignId, recipientEmail },
          },
          update: {
            status: SendStatus.FAILED,
            lastError: message,
          },
          create: {
            campaignId,
            contactId,
            recipientEmail,
            status: SendStatus.FAILED,
            lastError: message,
          },
        });
        await maybeFinalizeCampaign(campaignId);
        throw new UnrecoverableError(message);
      }

      const attachments = await loadEmailAttachments(
        mergeAttachmentLists(campaign.template.attachments, campaign.attachments)
      );

      // 5. Enforce live per-second, hourly & daily rate limits across workers
      const policy = await getDeliveryPolicy();
      const quota = await checkAndConsumeQuota(
        rateLimitRedis,
        policy.perHour,
        policy.perDay,
        policy.perSecond
      );

      if (!quota.allowed) {
        if (quota.blockedWindow === 'second') {
          const jitterMs = Math.floor(Math.random() * 250);
          await job.moveToDelayed(Date.now() + quota.retryAfterMs + jitterMs, token);
          throw new DelayedError();
        }

        // Hour/day quota exhausted: pause send queue until exact window reset boundary
        const boundaryDelayMs = quota.retryAfterMs + 1500;
        const resumeAtMs = Date.now() + boundaryDelayMs;
        const acquiredLock = await markQueuePausedUntil(rateLimitRedis, resumeAtMs);
        if (acquiredLock) {
          await getCampaignQueue().pause().catch(() => undefined);
          await getBackgroundQueue()
            .add(
              'resume-send-queue',
              { type: 'resume-send-queue' },
              {
                delay: boundaryDelayMs,
                jobId: `resume__${Math.floor(resumeAtMs / 60000)}`,
              }
            )
            .catch(() => undefined);
        }
        const spreadMs = Math.floor(Math.random() * 5000);
        await job.moveToDelayed(resumeAtMs + spreadMs, token);
        throw new DelayedError();
      }

      // 6. Deliver via active EmailProvider (wrapped in SandboxGuardProvider if EMAIL_MODE=sandbox)
      const emailProvider = await getRuntimeEmailProvider();
      const attemptNumber = job.attemptsMade + 1;
      const maxAttempts = job.opts.attempts ?? 1;
      try {
        const result = await emailProvider.send({
          from: {
            name: env.EMAIL_FROM_NAME,
            email: policy.fromEmail,
          },
          to: {
            email: recipientEmail,
            name: [contact.firstName, contact.lastName].filter(Boolean).join(' ') || undefined,
          },
          replyTo: env.EMAIL_REPLY_TO,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          attachments,
          headers: {
            ...headers,
            'X-Campaign-ID': campaignId,
          },
          tags: {
            campaignId,
          },
        });

        const providerBulkId =
          result.raw && typeof result.raw === 'object' && 'bulkId' in result.raw && typeof (result.raw as Record<string, unknown>).bulkId === 'string'
            ? ((result.raw as Record<string, unknown>).bulkId as string)
            : null;

        await prisma.sendLog.upsert({
          where: {
            campaignId_recipientEmail: { campaignId, recipientEmail },
          },
          update: {
            status: SendStatus.SENT,
            fromEmail: policy.fromEmail,
            provider: result.provider,
            providerMessageId: result.messageId,
            providerBulkId,
            attempts: attemptNumber,
            lastError: null,
            sandboxRerouted: result.sandboxRerouted,
            sandboxTarget: result.sandboxTarget ?? null,
            sentAt: new Date(),
          },
          create: {
            campaignId,
            contactId,
            recipientEmail,
            fromEmail: policy.fromEmail,
            status: SendStatus.SENT,
            provider: result.provider,
            providerMessageId: result.messageId,
            providerBulkId,
            attempts: attemptNumber,
            sandboxRerouted: result.sandboxRerouted,
            sandboxTarget: result.sandboxTarget ?? null,
            sentAt: new Date(),
          },
        });

        await maybeFinalizeCampaign(campaignId);
        return { messageId: result.messageId, provider: result.provider };
      } catch (err) {
        // Refund quota slot on non-dispatch failure
        await refundQuota(rateLimitRedis, quota.consumedKeys);

        const errorMessage = err instanceof Error ? err.message : 'Unknown send failure';
        const isNonRetryable = err instanceof ProviderError && !err.retryable;
        const isFinalAttempt = isNonRetryable || attemptNumber >= maxAttempts;

        // Persist terminal FAILED state inside processor catch before rethrowing (eliminates SIGTERM worker.on('failed') race)
        if (isFinalAttempt) {
          await prisma.sendLog.upsert({
            where: {
              campaignId_recipientEmail: { campaignId, recipientEmail },
            },
            update: {
              status: SendStatus.FAILED,
              ...(err instanceof ProviderError ? { provider: err.provider } : {}),
              attempts: attemptNumber,
              lastError: errorMessage,
            },
            create: {
              campaignId,
              contactId,
              recipientEmail,
              status: SendStatus.FAILED,
              ...(err instanceof ProviderError ? { provider: err.provider } : {}),
              attempts: attemptNumber,
              lastError: errorMessage,
            },
          });
          await maybeFinalizeCampaign(campaignId);

          if (isNonRetryable) {
            throw new UnrecoverableError(errorMessage);
          }
          throw err;
        }

        await prisma.sendLog.updateMany({
          where: { campaignId, recipientEmail },
          data: {
            attempts: attemptNumber,
            lastError: errorMessage,
          },
        });

        throw err;
      }
    },
    {
      connection: workerConnection,
      concurrency: env.WORKER_CONCURRENCY,
      limiter: {
        max: Math.max(1, env.RATE_LIMIT_PER_SECOND),
        duration: 1000,
      },
      drainDelay: 10,
      stalledInterval: 60000,
    }
  );

  worker.on('error', (err) => {
    console.error('[BullMQ Send Worker] Error:', err);
  });

  return worker;
}

export function startBackgroundWorker(): Worker<BackgroundJobData> {
  const bgWorkerConnection = createRedisConnection('bg-worker');
  const rateLimitRedis = createRedisConnection('bg-rate-limiter');

  const worker = new Worker<BackgroundJobData>(
    BACKGROUND_QUEUE_NAME,
    async (job: Job<BackgroundJobData>) => {
      switch (job.data.type) {
        case 'campaign-dispatch': {
          const { materializeAndEnqueueCampaign } = await import('../services/campaignDispatcher');
          const scheduledAt = job.data.scheduledAtIso
            ? new Date(job.data.scheduledAtIso)
            : undefined;
          return materializeAndEnqueueCampaign(job.data.campaignId, scheduledAt);
        }
        case 'automation-prepare': {
          const { executeAutomationPreparation } = await import('../services/automationEngine');
          return executeAutomationPreparation(job.data.runId);
        }
        case 'reconcile-queued-logs': {
          const { reconcileQueuedLogs } = await import('../services/campaignDispatcher');
          return reconcileQueuedLogs();
        }
        case 'sync-infobip-telemetry': {
          const { syncInfobipTelemetry } = await import('../services/providerSync');
          return syncInfobipTelemetry({ force: true });
        }
        case 'resume-send-queue': {
          await clearQueuePausedMarker(rateLimitRedis);
          await getCampaignQueue().resume();
          return { resumed: true };
        }
        case 'sequence-step': {
          const { processSequenceStep } = await import('../services/sequenceEngine');
          return processSequenceStep(job.data.enrollmentId, job.data.stepOrder);
        }
        case 'warmup-daily-slice': {
          const { runWarmupDailySlices } = await import('../services/warmupAndBreaker');
          return runWarmupDailySlices();
        }
        case 'poll-imap-replies': {
          const { pollImapInbox } = await import('../services/inboundReplies');
          return pollImapInbox();
        }
        case 'evaluate-circuit-breaker': {
          const { evaluateCircuitBreaker } = await import('../services/warmupAndBreaker');
          return evaluateCircuitBreaker();
        }
        case 'verify-lead-batch': {
          const { processVerificationBatch } = await import('../services/leadVerificationPipeline');
          return processVerificationBatch(job.data.batchId, job.data.leads);
        }
      }
    },
    {
      connection: bgWorkerConnection,
      concurrency: 2,
      drainDelay: 10,
      stalledInterval: 60000,
    }
  );

  worker.on('error', (err) => {
    console.error('[BullMQ Background Worker] Error:', err);
  });

  return worker;
}
