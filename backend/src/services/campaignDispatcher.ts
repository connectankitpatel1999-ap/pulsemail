import { CampaignStatus, SendStatus } from '@prisma/client';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import {
  enqueueCampaignDispatchJob,
  enqueueSendJobsBulk,
  getCampaignQueue,
  maybeFinalizeCampaign,
} from '../queue/campaignQueue';
import { assertNoUnresolvedPlaceholders, findUnresolvedPlaceholders } from './templateRenderer';
import { isCircuitBreakerTripped } from './warmupAndBreaker';

export const DISPATCH_CHUNK_SIZE = 500;
const ORPHAN_QUEUED_THRESHOLD_MS = 2 * 60 * 1000;

export interface DispatchSummary {
  campaignId: string;
  status: CampaignStatus;
  totalContacts: number;
  suppressedCount: number;
  queuedCount: number;
  alreadyProcessedCount: number;
  delayMs: number;
  enqueuedAsync: boolean;
}

export function buildSafeJobId(campaignId: string, recipientEmail: string): string {
  // BullMQ forbids ':' in custom job IDs.
  const encodedEmail = Buffer.from(recipientEmail.toLowerCase(), 'utf8').toString('base64url');
  return `${campaignId}__${encodedEmail}`;
}

export async function dispatchCampaign(
  campaignId: string,
  scheduledAt?: Date,
  options?: { sync?: boolean }
): Promise<DispatchSummary> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      template: true,
      list: {
        select: {
          id: true,
          _count: { select: { contacts: true } },
        },
      },
    },
  });

  if (!campaign) {
    throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
  }

  const breaker = await isCircuitBreakerTripped();
  if (breaker.tripped) {
    throw new AppError(
      409,
      'CIRCUIT_BREAKER_TRIPPED',
      `Deliverability circuit breaker is tripped (${breaker.reason || 'threshold exceeded'}). Admin approval is required before launching campaigns.`
    );
  }

  assertNoUnresolvedPlaceholders({
    subject: campaign.subjectOverride || campaign.template.subject,
    htmlBody: campaign.template.htmlBody,
    textBody: campaign.template.textBody,
    preheader: campaign.template.preheader,
  });

  if (campaign.status === CampaignStatus.SENDING || campaign.status === CampaignStatus.COMPLETED) {
    throw new AppError(
      409,
      'CAMPAIGN_ALREADY_PROCESSED',
      `Campaign cannot be launched from status ${campaign.status}`
    );
  }

  const totalContacts = campaign.list._count.contacts;
  if (totalContacts === 0) {
    throw new AppError(
      400,
      'EMPTY_LIST',
      'Cannot launch a campaign with zero contacts in the recipient list'
    );
  }

  const unresolved = findUnresolvedPlaceholders({
    subject: campaign.subjectOverride || campaign.template.subject,
    htmlBody: campaign.template.htmlBody,
    textBody: campaign.template.textBody,
    preheader: campaign.template.preheader,
  });
  if (unresolved.length > 0) {
    throw new AppError(
      400,
      'UNRESOLVED_PLACEHOLDERS',
      `Template contains unresolved placeholder(s): ${unresolved.join(', ')}. Please replace them before dispatching.`
    );
  }

  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
    throw new AppError(400, 'INVALID_SCHEDULE_TIME', 'scheduledAt must be a valid timestamp');
  }

  const now = new Date();
  const delayMs =
    scheduledAt && scheduledAt.getTime() > now.getTime()
      ? scheduledAt.getTime() - now.getTime()
      : 0;
  const nextStatus = delayMs > 0 ? CampaignStatus.SCHEDULED : CampaignStatus.SENDING;

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: {
      status: nextStatus,
      scheduledAt: scheduledAt ?? null,
      startedAt: nextStatus === CampaignStatus.SENDING ? now : null,
      totalRecipients: totalContacts,
    },
  });

  if (options?.sync) {
    return materializeAndEnqueueCampaign(campaign.id, scheduledAt);
  }

  // Enqueue chunked materialization/bulk-enqueueing to background worker so HTTP returns immediately
  await enqueueCampaignDispatchJob(campaign.id, scheduledAt);

  return {
    campaignId: campaign.id,
    status: nextStatus,
    totalContacts,
    suppressedCount: 0,
    queuedCount: totalContacts,
    alreadyProcessedCount: 0,
    delayMs,
    enqueuedAsync: true,
  };
}

export async function materializeAndEnqueueCampaign(
  campaignId: string,
  scheduledAt?: Date,
  options?: {
    bulkEnqueuer?: typeof enqueueSendJobsBulk;
    chunkSize?: number;
  }
): Promise<DispatchSummary> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: {
      id: true,
      listId: true,
      status: true,
      scheduledAt: true,
    },
  });

  if (!campaign) {
    throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
  }

  const breaker = await isCircuitBreakerTripped();
  if (breaker.tripped) {
    throw new AppError(
      409,
      'CIRCUIT_BREAKER_TRIPPED',
      `Deliverability circuit breaker is tripped (${breaker.reason || 'threshold exceeded'}). Admin approval is required before launching campaigns.`
    );
  }

  if (campaign.status === CampaignStatus.CANCELLED) {
    return {
      campaignId: campaign.id,
      status: CampaignStatus.CANCELLED,
      totalContacts: 0,
      suppressedCount: 0,
      queuedCount: 0,
      alreadyProcessedCount: 0,
      delayMs: 0,
      enqueuedAsync: false,
    };
  }

  const chunkSize = options?.chunkSize ?? DISPATCH_CHUNK_SIZE;
  const bulkEnqueue = options?.bulkEnqueuer ?? enqueueSendJobsBulk;
  // Clamp delayMs to 0 if an already-scheduled job's target time arrived before worker execution.
  const effectiveSchedule = scheduledAt ?? campaign.scheduledAt ?? undefined;
  const now = new Date();
  const delayMs =
    effectiveSchedule && effectiveSchedule.getTime() > now.getTime()
      ? effectiveSchedule.getTime() - now.getTime()
      : 0;

  let cursorId: string | undefined;
  let totalContacts = 0;
  let suppressedCount = 0;
  let queuedCount = 0;
  let alreadyProcessedCount = 0;

  while (true) {
    const latestCampaign = await prisma.campaign.findUnique({
      where: { id: campaign.id },
      select: { status: true },
    });
    if (!latestCampaign || latestCampaign.status === CampaignStatus.CANCELLED) {
      return {
        campaignId: campaign.id,
        status: CampaignStatus.CANCELLED,
        totalContacts,
        suppressedCount,
        queuedCount,
        alreadyProcessedCount,
        delayMs,
        enqueuedAsync: false,
      };
    }

    const chunk = await prisma.contact.findMany({
      where: { listId: campaign.listId },
      orderBy: { id: 'asc' },
      take: chunkSize,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      select: { id: true, email: true },
    });

    if (chunk.length === 0) break;
    cursorId = chunk[chunk.length - 1].id;
    totalContacts += chunk.length;

    const chunkEmails = chunk.map((c) => c.email.toLowerCase());
    const [suppressions, existingLogs] = await Promise.all([
      prisma.suppression.findMany({
        where: { email: { in: chunkEmails } },
        select: { email: true },
      }),
      prisma.sendLog.findMany({
        where: { campaignId: campaign.id, recipientEmail: { in: chunkEmails } },
        select: { recipientEmail: true, status: true },
      }),
    ]);

    const suppressedSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
    const existingMap = new Map(existingLogs.map((l) => [l.recipientEmail.toLowerCase(), l.status]));

    const suppressedContacts = chunk.filter((c) => suppressedSet.has(c.email.toLowerCase()));
    const eligibleContacts = chunk.filter((c) => !suppressedSet.has(c.email.toLowerCase()));
    suppressedCount += suppressedContacts.length;

    if (suppressedContacts.length > 0) {
      await prisma.sendLog.createMany({
        data: suppressedContacts.map((c) => ({
          campaignId: campaign.id,
          contactId: c.id,
          recipientEmail: c.email.toLowerCase(),
          status: SendStatus.SKIPPED,
          lastError: 'Suppressed globally before queueing',
        })),
        skipDuplicates: true,
      });
    }

    const contactsToQueue = eligibleContacts.filter((c) => {
      const existingStatus = existingMap.get(c.email.toLowerCase());
      return !existingStatus || existingStatus === SendStatus.FAILED;
    });
    alreadyProcessedCount += eligibleContacts.length - contactsToQueue.length;

    if (contactsToQueue.length > 0) {
      await prisma.sendLog.createMany({
        data: contactsToQueue.map((c) => ({
          campaignId: campaign.id,
          contactId: c.id,
          recipientEmail: c.email.toLowerCase(),
          status: SendStatus.QUEUED,
        })),
        skipDuplicates: true,
      });

      await bulkEnqueue(
        contactsToQueue.map((c) => ({
          data: {
            campaignId: campaign.id,
            contactId: c.id,
            recipientEmail: c.email.toLowerCase(),
          },
          jobId: buildSafeJobId(campaign.id, c.email),
          delayMs,
        }))
      );
      queuedCount += contactsToQueue.length;
    }

    if (chunk.length < chunkSize) break;
  }

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: {
      totalRecipients: totalContacts,
      suppressedCount,
    },
  });

  if (queuedCount === 0) {
    await maybeFinalizeCampaign(campaign.id);
  }

  const finalCampaign = await prisma.campaign.findUnique({
    where: { id: campaign.id },
    select: { status: true },
  });

  return {
    campaignId: campaign.id,
    status: finalCampaign?.status ?? (delayMs > 0 ? CampaignStatus.SCHEDULED : CampaignStatus.SENDING),
    totalContacts,
    suppressedCount,
    queuedCount,
    alreadyProcessedCount,
    delayMs,
    enqueuedAsync: false,
  };
}

const RECONCILE_CONCURRENCY = 25;

interface RedisPipelineLike {
  exists(key: string): unknown;
  zscore(key: string, member: string): unknown;
  lpos(key: string, element: string): unknown;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

function isJobActiveOrWaiting(state: string): boolean {
  return (
    state === 'waiting' ||
    state === 'active' ||
    state === 'delayed' ||
    state === 'waiting-children' ||
    state === 'prioritized'
  );
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    await Promise.all(items.slice(i, i + concurrency).map(worker));
  }
}

/**
 * Idempotent sweeper that finds orphaned QUEUED SendLog rows whose BullMQ jobs
 * are missing (e.g. lost on Redis restart or crash mid-enqueue) and re-enqueues
 * them in bulk using deterministic jobIds.
 */
export async function reconcileQueuedLogs(options?: {
  now?: Date;
  batchSize?: number;
  getJobFn?: (jobId: string) => Promise<{ getState: () => Promise<string> } | undefined | null>;
  bulkEnqueuer?: typeof enqueueSendJobsBulk;
}): Promise<{ checked: number; reEnqueued: number }> {
  const now = options?.now ?? new Date();
  const cutoff = new Date(now.getTime() - ORPHAN_QUEUED_THRESHOLD_MS);
  const batchSize = options?.batchSize ?? DISPATCH_CHUNK_SIZE;
  const bulkEnqueue = options?.bulkEnqueuer ?? enqueueSendJobsBulk;

  const orphanedCandidates = await prisma.sendLog.findMany({
    where: {
      status: SendStatus.QUEUED,
      updatedAt: { lte: cutoff },
      contactId: { not: null },
      campaign: {
        OR: [
          { status: CampaignStatus.SENDING },
          { status: CampaignStatus.SCHEDULED, scheduledAt: { lte: now } },
        ],
      },
    },
    take: batchSize,
    orderBy: { updatedAt: 'asc' },
    select: {
      campaignId: true,
      contactId: true,
      recipientEmail: true,
    },
  });

  const candidates = orphanedCandidates
    .filter((row): row is { campaignId: string; contactId: string; recipientEmail: string } =>
      Boolean(row.contactId)
    )
    .map((row) => ({
      row,
      jobId: buildSafeJobId(row.campaignId, row.recipientEmail),
    }));

  if (candidates.length === 0) {
    return {
      checked: orphanedCandidates.length,
      reEnqueued: 0,
    };
  }

  const activeStatesByJobId = new Map<string, boolean>();

  if (options?.getJobFn) {
    const getJob = options.getJobFn;
    await runWithConcurrency(candidates, RECONCILE_CONCURRENCY, async ({ jobId }) => {
      const existingJob = await getJob(jobId);
      let activeOrWaiting = false;
      if (existingJob) {
        const state = await existingJob.getState().catch(() => 'unknown');
        activeOrWaiting = isJobActiveOrWaiting(state);
      }
      activeStatesByJobId.set(jobId, activeOrWaiting);
    });
  } else {
    const queue = getCampaignQueue();
    const client = await queue.client.catch(() => null);

    if (client && typeof client.pipeline === 'function' && typeof queue.toKey === 'function') {
      const existsPipeline = client.pipeline() as unknown as RedisPipelineLike;
      if (
        typeof existsPipeline.exists === 'function' &&
        typeof existsPipeline.zscore === 'function' &&
        typeof existsPipeline.lpos === 'function' &&
        typeof existsPipeline.exec === 'function'
      ) {
        for (const { jobId } of candidates) {
          existsPipeline.exists(queue.toKey(jobId));
        }
        const existsResults = await existsPipeline.exec();

        const existingJobIds: string[] = [];
        candidates.forEach(({ jobId }, idx) => {
          const [err, existsVal] = existsResults?.[idx] ?? [null, 0];
          if (err || Number(existsVal) === 0) {
            activeStatesByJobId.set(jobId, false);
          } else {
            existingJobIds.push(jobId);
          }
        });

        if (existingJobIds.length > 0) {
          try {
            const statePipeline = client.pipeline() as unknown as RedisPipelineLike;
            const completedKey = queue.toKey('completed');
            const failedKey = queue.toKey('failed');
            const delayedKey = queue.toKey('delayed');
            const prioritizedKey = queue.toKey('prioritized');
            const activeKey = queue.toKey('active');
            const waitKey = queue.toKey('wait');
            const pausedKey = queue.toKey('paused');
            const waitingChildrenKey = queue.toKey('waiting-children');

            for (const jobId of existingJobIds) {
              statePipeline.zscore(completedKey, jobId);
              statePipeline.zscore(failedKey, jobId);
              statePipeline.zscore(delayedKey, jobId);
              statePipeline.zscore(prioritizedKey, jobId);
              statePipeline.lpos(activeKey, jobId);
              statePipeline.lpos(waitKey, jobId);
              statePipeline.lpos(pausedKey, jobId);
              statePipeline.zscore(waitingChildrenKey, jobId);
            }

            const stateResults = await statePipeline.exec();
            if (!stateResults) {
              throw new Error('Empty pipeline response');
            }

            const CMDS_PER_JOB = 8;
            for (let i = 0; i < existingJobIds.length; i += 1) {
              const jobId = existingJobIds[i];
              const slice = stateResults.slice(i * CMDS_PER_JOB, (i + 1) * CMDS_PER_JOB);
              if (slice.some(([err]) => Boolean(err))) {
                throw new Error('Redis pipeline state check error');
              }
              const [, completedScore] = slice[0];
              const [, failedScore] = slice[1];
              if (completedScore !== null || failedScore !== null) {
                activeStatesByJobId.set(jobId, false);
                continue;
              }
              activeStatesByJobId.set(
                jobId,
                slice.slice(2).some(([, val]) => val !== null)
              );
            }
          } catch {
            await runWithConcurrency(existingJobIds, RECONCILE_CONCURRENCY, async (jobId) => {
              const state = await queue.getJobState(jobId).catch(() => 'unknown');
              activeStatesByJobId.set(jobId, isJobActiveOrWaiting(state));
            });
          }
        }
      } else {
        await runWithConcurrency(candidates, RECONCILE_CONCURRENCY, async ({ jobId }) => {
          const state = await queue.getJobState(jobId).catch(() => 'unknown');
          activeStatesByJobId.set(jobId, isJobActiveOrWaiting(state));
        });
      }
    } else {
      await runWithConcurrency(candidates, RECONCILE_CONCURRENCY, async ({ jobId }) => {
        const state = await queue.getJobState(jobId).catch(() => 'unknown');
        activeStatesByJobId.set(jobId, isJobActiveOrWaiting(state));
      });
    }
  }

  const missingJobs: Array<{
    data: { campaignId: string; contactId: string; recipientEmail: string };
    jobId: string;
  }> = [];

  for (const { row, jobId } of candidates) {
    if (!activeStatesByJobId.get(jobId)) {
      missingJobs.push({
        data: {
          campaignId: row.campaignId,
          contactId: row.contactId,
          recipientEmail: row.recipientEmail.toLowerCase(),
        },
        jobId,
      });
    }
  }

  if (missingJobs.length > 0) {
    await bulkEnqueue(missingJobs);
  }

  return {
    checked: orphanedCandidates.length,
    reEnqueued: missingJobs.length,
  };
}
