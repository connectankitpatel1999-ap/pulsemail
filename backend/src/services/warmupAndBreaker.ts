import {
  CampaignStatus,
  SendStatus,
  SequenceStatus,
  WarmupStatus,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { getPersistedProviderTelemetry } from './providerSync';

export interface BreakerEvaluationInput {
  totalSent: number;
  bouncedCount: number;
  complaintCount: number;
  providerBalance: number | null;
  bounceThreshold: number;
  complaintThreshold: number;
  minBalanceThreshold: number;
  minSample: number;
}

export function getDailyWarmupLimit(schedule: number[], currentDay: number): number {
  if (!Array.isArray(schedule) || schedule.length === 0) return 50;
  const idx = Math.min(schedule.length - 1, Math.max(0, Math.floor(currentDay) - 1));
  return Math.max(1, schedule[idx]);
}

export function evaluateBreakerThresholds(input: BreakerEvaluationInput): {
  shouldTrip: boolean;
  bounceRate: number;
  complaintRate: number;
  reasons: string[];
} {
  const denom = Math.max(1, input.totalSent);
  const bounceRate = input.totalSent > 0 ? input.bouncedCount / denom : 0;
  const complaintRate = input.totalSent > 0 ? input.complaintCount / denom : 0;
  const reasons: string[] = [];

  if (input.totalSent >= input.minSample && bounceRate > input.bounceThreshold) {
    reasons.push(
      `Bounce rate ${(bounceRate * 100).toFixed(2)}% exceeded ${(input.bounceThreshold * 100).toFixed(2)}% threshold (${input.bouncedCount}/${input.totalSent})`
    );
  }

  if (input.totalSent >= input.minSample && complaintRate > input.complaintThreshold) {
    reasons.push(
      `Complaint rate ${(complaintRate * 100).toFixed(3)}% exceeded ${(input.complaintThreshold * 100).toFixed(3)}% threshold (${input.complaintCount}/${input.totalSent})`
    );
  }

  if (
    input.providerBalance !== null &&
    Number.isFinite(input.providerBalance) &&
    input.providerBalance < input.minBalanceThreshold
  ) {
    reasons.push(
      `Provider balance ${input.providerBalance.toFixed(2)} dropped below minimum threshold ${input.minBalanceThreshold}`
    );
  }

  return {
    shouldTrip: reasons.length > 0,
    bounceRate: Number(bounceRate.toFixed(6)),
    complaintRate: Number(complaintRate.toFixed(6)),
    reasons,
  };
}

export function computeBreakerHealthScore(params: {
  tripped: boolean;
  bounceRate: number;
  complaintRate: number;
  providerBalance: number | null;
  bounceThreshold: number;
  complaintThreshold: number;
  minBalanceThreshold: number;
}): { score: number; label: 'Excellent' | 'Good' | 'Watch' | 'Paused' } {
  if (params.tripped) {
    return { score: 25, label: 'Paused' };
  }

  let score = 100;
  const bounceRatio = params.bounceThreshold > 0 ? params.bounceRate / params.bounceThreshold : 0;
  const complaintRatio =
    params.complaintThreshold > 0 ? params.complaintRate / params.complaintThreshold : 0;

  score -= Math.min(40, Math.round(bounceRatio * 25));
  score -= Math.min(40, Math.round(complaintRatio * 25));

  if (
    params.providerBalance !== null &&
    Number.isFinite(params.providerBalance) &&
    params.minBalanceThreshold > 0
  ) {
    if (params.providerBalance < params.minBalanceThreshold) {
      score -= 30;
    } else if (params.providerBalance < params.minBalanceThreshold * 1.5) {
      score -= 10;
    }
  }

  const clamped = Math.max(0, Math.min(100, score));
  const label = clamped >= 85 ? 'Excellent' : clamped >= 65 ? 'Good' : 'Watch';
  return { score: clamped, label };
}

export async function getBreakerMetricHistory(rangeDays: 7 | 30 = 7) {
  const state = await getOrCreateBreakerState();
  const days = rangeDays === 30 ? 30 : 7;
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));

  const [sendLogs, webhookEvents] = await Promise.all([
    prisma.sendLog.findMany({
      where: {
        OR: [{ sentAt: { gte: start } }, { sentAt: null, createdAt: { gte: start } }],
        status: { in: [SendStatus.SENT, SendStatus.BOUNCED, SendStatus.COMPLAINED] },
      },
      select: { status: true, sentAt: true, createdAt: true },
      take: 10000,
    }),
    prisma.webhookEvent.findMany({
      where: {
        OR: [{ eventAt: { gte: start } }, { eventAt: null, createdAt: { gte: start } }],
        eventType: { in: ['delivered', 'hard_bounce', 'spam_complaint'] },
      },
      select: { eventType: true, eventAt: true, createdAt: true },
      take: 10000,
    }),
  ]);

  const buckets = new Map<
    string,
    { logSent: number; logBounce: number; logComplaint: number; whDelivered: number; whBounce: number; whComplaint: number }
  >();

  for (let i = 0; i < days; i += 1) {
    const d = new Date(start.getTime() + i * 86_400_000);
    buckets.set(d.toISOString().slice(0, 10), {
      logSent: 0,
      logBounce: 0,
      logComplaint: 0,
      whDelivered: 0,
      whBounce: 0,
      whComplaint: 0,
    });
  }

  for (const row of sendLogs) {
    const key = (row.sentAt ?? row.createdAt).toISOString().slice(0, 10);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.logSent += 1;
    if (row.status === SendStatus.BOUNCED) bucket.logBounce += 1;
    if (row.status === SendStatus.COMPLAINED) bucket.logComplaint += 1;
  }

  for (const ev of webhookEvents) {
    const key = (ev.eventAt ?? ev.createdAt).toISOString().slice(0, 10);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    if (ev.eventType === 'delivered') bucket.whDelivered += 1;
    if (ev.eventType === 'hard_bounce') bucket.whBounce += 1;
    if (ev.eventType === 'spam_complaint') bucket.whComplaint += 1;
  }

  const points = Array.from(buckets.entries()).map(([date, b]) => {
    const bouncedCount = Math.max(b.logBounce, b.whBounce);
    const complaintCount = Math.max(b.logComplaint, b.whComplaint);
    const totalSent = Math.max(b.logSent, b.whDelivered + b.whBounce + b.whComplaint);
    const denom = Math.max(1, totalSent);
    const bounceRate = totalSent > 0 ? Number((bouncedCount / denom).toFixed(6)) : 0;
    const complaintRate = totalSent > 0 ? Number((complaintCount / denom).toFixed(6)) : 0;
    const health = computeBreakerHealthScore({
      tripped: false,
      bounceRate,
      complaintRate,
      providerBalance: state.providerBalance,
      bounceThreshold: state.bounceThreshold,
      complaintThreshold: state.complaintThreshold,
      minBalanceThreshold: state.minBalanceThreshold,
    });

    return {
      date,
      totalSent,
      bouncedCount,
      complaintCount,
      bounceRate,
      complaintRate,
      healthScore: health.score,
    };
  });

  return { rangeDays: days, points };
}

export async function getOrCreateBreakerState() {
  return prisma.circuitBreakerState.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      bounceThreshold: env.BREAKER_BOUNCE_THRESHOLD,
      complaintThreshold: env.BREAKER_COMPLAINT_THRESHOLD,
      minBalanceThreshold: env.BREAKER_MIN_BALANCE,
    },
  });
}

export async function isCircuitBreakerTripped(): Promise<{
  tripped: boolean;
  reason: string | null;
}> {
  try {
    const state = await prisma.circuitBreakerState.findUnique({
      where: { id: 'default' },
      select: { tripped: true, reason: true },
    });
    return {
      tripped: Boolean(state?.tripped),
      reason: state?.reason ?? null,
    };
  } catch {
    return { tripped: false, reason: null };
  }
}

export async function collectBreakerWindowStats(windowHours: number) {
  const since = new Date(Date.now() - windowHours * 3600_000);
  const [sendRows, webhookRows, telemetry] = await Promise.all([
    prisma.sendLog.groupBy({
      by: ['status'],
      where: {
        OR: [
          { sentAt: { gte: since } },
          { sentAt: null, createdAt: { gte: since } },
        ],
        status: { in: [SendStatus.SENT, SendStatus.BOUNCED, SendStatus.COMPLAINED] },
      },
      _count: { _all: true },
    }),
    prisma.webhookEvent.groupBy({
      by: ['eventType'],
      where: {
        OR: [
          { eventAt: { gte: since } },
          { eventAt: null, createdAt: { gte: since } },
        ],
        eventType: { in: ['delivered', 'hard_bounce', 'spam_complaint'] },
      },
      _count: { _all: true },
    }),
    getPersistedProviderTelemetry(),
  ]);

  let logTotalSent = 0;
  let logBounces = 0;
  let logComplaints = 0;
  for (const row of sendRows) {
    logTotalSent += row._count._all;
    if (row.status === SendStatus.BOUNCED) logBounces = row._count._all;
    if (row.status === SendStatus.COMPLAINED) logComplaints = row._count._all;
  }

  let webhookDelivered = 0;
  let webhookBounces = 0;
  let webhookComplaints = 0;
  for (const row of webhookRows) {
    if (row.eventType === 'delivered') webhookDelivered = row._count._all;
    if (row.eventType === 'hard_bounce') webhookBounces = row._count._all;
    if (row.eventType === 'spam_complaint') webhookComplaints = row._count._all;
  }

  const bouncedCount = Math.max(logBounces, webhookBounces);
  const complaintCount = Math.max(logComplaints, webhookComplaints);
  const totalSent = Math.max(logTotalSent, webhookDelivered + webhookBounces + webhookComplaints);

  return {
    totalSent,
    bouncedCount,
    complaintCount,
    providerBalance: telemetry.accountBalance ? telemetry.accountBalance.balance : null,
    currency: telemetry.accountBalance?.currency ?? env.EMAIL_COST_CURRENCY,
    lastTelemetrySyncAt: telemetry.lastSyncAt,
  };
}

export async function evaluateCircuitBreaker(options?: {
  minSample?: number;
  pauseQueueFn?: () => Promise<void>;
}) {
  const state = await getOrCreateBreakerState();
  const minSample = options?.minSample ?? env.BREAKER_MIN_SAMPLE;

  const stats = await collectBreakerWindowStats(state.windowHours);
  const { totalSent, bouncedCount, complaintCount, providerBalance } = stats;

  const evaluation = evaluateBreakerThresholds({
    totalSent,
    bouncedCount,
    complaintCount,
    providerBalance,
    bounceThreshold: state.bounceThreshold,
    complaintThreshold: state.complaintThreshold,
    minBalanceThreshold: state.minBalanceThreshold,
    minSample,
  });

  if (evaluation.shouldTrip) {
    const reason = evaluation.reasons.join('; ');
    const updated = await prisma.circuitBreakerState.update({
      where: { id: 'default' },
      data: {
        tripped: true,
        reason,
        bounceRate: evaluation.bounceRate,
        complaintRate: evaluation.complaintRate,
        providerBalance,
        trippedAt: state.trippedAt ?? new Date(),
      },
    });

    if (options?.pauseQueueFn) {
      await options.pauseQueueFn();
    } else {
      const { getCampaignQueue } = await import('../queue/campaignQueue');
      await getCampaignQueue().pause().catch(() => undefined);
    }

    await Promise.all([
      prisma.warmupPlan.updateMany({
        where: { status: WarmupStatus.ACTIVE },
        data: {
          status: WarmupStatus.STOPPED_BY_BREAKER,
          pausedByBreaker: true,
          breakerReason: reason,
        },
      }),
      prisma.sequence.updateMany({
        where: { status: SequenceStatus.ACTIVE },
        data: {
          status: SequenceStatus.PAUSED,
          pausedReason: reason,
        },
      }),
    ]);

    return { state: updated, trippedNow: !state.tripped, evaluation, stats };
  }

  const updated = await prisma.circuitBreakerState.update({
    where: { id: 'default' },
    data: {
      bounceRate: evaluation.bounceRate,
      complaintRate: evaluation.complaintRate,
      providerBalance,
    },
  });

  return { state: updated, trippedNow: false, evaluation, stats };
}

export async function adminApproveBreakerReset(
  adminUserId: string,
  options?: { resumeQueueFn?: () => Promise<void> }
) {
  const state = await getOrCreateBreakerState();
  const updated = await prisma.circuitBreakerState.update({
    where: { id: state.id },
    data: {
      tripped: false,
      reason: null,
      resumedAt: new Date(),
      resumedById: adminUserId,
    },
  });

  if (options?.resumeQueueFn) {
    await options.resumeQueueFn();
  } else {
    const { getCampaignQueue } = await import('../queue/campaignQueue');
    await getCampaignQueue().resume().catch(() => undefined);
  }

  await Promise.all([
    prisma.warmupPlan.updateMany({
      where: { status: WarmupStatus.STOPPED_BY_BREAKER, pausedByBreaker: true },
      data: {
        status: WarmupStatus.ACTIVE,
        pausedByBreaker: false,
        breakerReason: null,
      },
    }),
    prisma.sequence.updateMany({
      where: { status: SequenceStatus.PAUSED, pausedReason: { not: null } },
      data: {
        status: SequenceStatus.ACTIVE,
        pausedReason: null,
      },
    }),
  ]);

  return updated;
}

/** Sorts candidate contacts by optional prioritized segment tags in customData */
export function prioritizeContactsBySegment<
  T extends { id: string; customData?: unknown }
>(contacts: T[], segmentOrder: string[]): T[] {
  if (!segmentOrder || segmentOrder.length === 0) return contacts;
  const rankMap = new Map(segmentOrder.map((seg, idx) => [seg.trim().toLowerCase(), idx]));
  return [...contacts].sort((a, b) => {
    const segA = getContactSegment(a.customData);
    const segB = getContactSegment(b.customData);
    const rankA = segA ? rankMap.get(segA) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    const rankB = segB ? rankMap.get(segB) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.id.localeCompare(b.id);
  });
}

function getContactSegment(customData: unknown): string | null {
  if (!customData || typeof customData !== 'object' || Array.isArray(customData)) return null;
  const obj = customData as Record<string, unknown>;
  const raw = obj.segment ?? obj.tier ?? obj.plan ?? obj.priority;
  return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : null;
}

export async function runWarmupDailySlices(options?: { now?: Date }) {
  const breaker = await evaluateCircuitBreaker();
  if (breaker.state.tripped) {
    return {
      skipped: true,
      reason: breaker.state.reason || 'Circuit breaker tripped',
      dispatched: 0,
      slicesDispatched: 0,
    };
  }

  const now = options?.now ?? new Date();
  const todayUtc = now.toISOString().slice(0, 10);

  const plans = await prisma.warmupPlan.findMany({
    where: { status: WarmupStatus.ACTIVE },
    include: { list: true, template: true },
  });

  const { enqueueSendJobsBulk } = await import('../queue/campaignQueue');
  const { buildSafeJobId } = await import('./campaignDispatcher');

  let totalDispatched = 0;

  for (const plan of plans) {
    const isNewDay = plan.lastSliceDate !== todayUtc;
    const effectiveDay =
      isNewDay && plan.lastSliceDate !== null ? plan.currentDay + 1 : plan.currentDay;
    const sentToday = isNewDay ? 0 : plan.dailySentToday;
    const dailyCap = getDailyWarmupLimit(plan.dailySchedule, effectiveDay);
    const remainingQuota = Math.max(0, dailyCap - sentToday);

    if (remainingQuota === 0) {
      if (isNewDay) {
        await prisma.warmupPlan.update({
          where: { id: plan.id },
          data: { currentDay: effectiveDay, dailySentToday: 0, lastSliceDate: todayUtc },
        });
      }
      continue;
    }

    const contacts = await prisma.contact.findMany({
      where: {
        listId: plan.listId,
        ...(plan.cursorContactId ? { id: { gt: plan.cursorContactId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: remainingQuota * 3,
      select: { id: true, email: true, customData: true },
    });

    if (contacts.length === 0) {
      await prisma.warmupPlan.update({
        where: { id: plan.id },
        data: { status: WarmupStatus.COMPLETED, lastSliceDate: todayUtc },
      });
      continue;
    }

    const prioritized = prioritizeContactsBySegment(contacts, plan.segmentOrder);
    const suppressions = await prisma.suppression.findMany({
      where: { email: { in: prioritized.map((c) => c.email.toLowerCase()) } },
      select: { email: true },
    });
    const suppressedSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
    const slice = prioritized
      .filter((c) => !suppressedSet.has(c.email.toLowerCase()))
      .slice(0, remainingQuota);

    if (slice.length > 0) {
      const campaignName = `Warm-Up · ${plan.name} · ${todayUtc}`;
      let campaign = await prisma.campaign.findFirst({
        where: { name: campaignName, listId: plan.listId, templateId: plan.templateId },
      });
      if (!campaign) {
        campaign = await prisma.campaign.create({
          data: {
            name: campaignName,
            templateId: plan.templateId,
            listId: plan.listId,
            status: CampaignStatus.SENDING,
            startedAt: now,
            totalRecipients: slice.length,
            createdById: plan.createdById,
          },
        });
      }

      await prisma.sendLog.createMany({
        data: slice.map((c) => ({
          campaignId: campaign!.id,
          contactId: c.id,
          recipientEmail: c.email.toLowerCase(),
          status: SendStatus.QUEUED,
        })),
        skipDuplicates: true,
      });

      await enqueueSendJobsBulk(
        slice.map((c) => ({
          data: {
            campaignId: campaign!.id,
            contactId: c.id,
            recipientEmail: c.email.toLowerCase(),
          },
          jobId: buildSafeJobId(campaign!.id, c.email),
        }))
      );

      totalDispatched += slice.length;
    }

    const lastProcessedId = contacts[contacts.length - 1].id;
    await prisma.warmupPlan.update({
      where: { id: plan.id },
      data: {
        currentDay: effectiveDay,
        dailySentToday: sentToday + slice.length,
        lastSliceDate: todayUtc,
        cursorContactId: lastProcessedId,
      },
    });
  }

  return { skipped: false, dispatched: totalDispatched, slicesDispatched: totalDispatched };
}
