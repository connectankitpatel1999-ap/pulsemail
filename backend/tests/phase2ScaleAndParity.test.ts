import test from 'node:test';
import assert from 'node:assert/strict';
import IORedis from 'ioredis';
import { CampaignStatus, SendStatus } from '@prisma/client';
import { prisma } from '../src/db/prisma';
import { markQueuePausedUntil, refundQuota } from '../src/queue/rateLimiter';
import { getAnalyzeDashboard } from '../src/services/analyticsService';
import { createAutomationRun } from '../src/services/automationEngine';
import {
  buildSafeJobId,
  materializeAndEnqueueCampaign,
  reconcileQueuedLogs,
} from '../src/services/campaignDispatcher';
import { persistProviderCostAndEvents } from '../src/services/providerSync';

test('materializeAndEnqueueCampaign paginates contacts and calls bulk enqueue in bounded chunks', async () => {
  const origCampaignFindUnique = prisma.campaign.findUnique;
  const origCampaignUpdate = prisma.campaign.update;
  const origContactFindMany = prisma.contact.findMany;
  const origSuppressionFindMany = prisma.suppression.findMany;
  const origSendLogFindMany = prisma.sendLog.findMany;
  const origSendLogCreateMany = prisma.sendLog.createMany;

  const bulkBatches: Array<Array<{ jobId: string; recipientEmail: string }>> = [];

  (prisma.campaign as unknown as Record<string, unknown>).findUnique = async () => ({
    id: 'camp-bulk-1',
    listId: 'list-1',
    status: CampaignStatus.SENDING,
    scheduledAt: null,
  });
  (prisma.campaign as unknown as Record<string, unknown>).update = async () => ({});

  const contacts = [
    { id: 'c1', email: 'a@example.com' },
    { id: 'c2', email: 'suppressed@example.com' },
    { id: 'c3', email: 'b@example.com' },
  ];
  (prisma.contact as unknown as Record<string, unknown>).findMany = async (args: {
    cursor?: { id: string };
    take?: number;
  }) => {
    const startIdx = args.cursor ? contacts.findIndex((c) => c.id === args.cursor!.id) + 1 : 0;
    return contacts.slice(startIdx, startIdx + (args.take ?? 500));
  };
  (prisma.suppression as unknown as Record<string, unknown>).findMany = async () => [
    { email: 'suppressed@example.com' },
  ];
  (prisma.sendLog as unknown as Record<string, unknown>).findMany = async () => [];
  (prisma.sendLog as unknown as Record<string, unknown>).createMany = async () => ({ count: 1 });

  try {
    const summary = await materializeAndEnqueueCampaign('camp-bulk-1', undefined, {
      chunkSize: 2,
      bulkEnqueuer: async (jobs) => {
        bulkBatches.push(
          jobs.map((j) => ({ jobId: j.jobId, recipientEmail: j.data.recipientEmail }))
        );
      },
    });

    assert.equal(summary.totalContacts, 3);
    assert.equal(summary.suppressedCount, 1);
    assert.equal(summary.queuedCount, 2);
    assert.equal(bulkBatches.length, 2);
    assert.equal(bulkBatches[0][0].jobId, buildSafeJobId('camp-bulk-1', 'a@example.com'));
    assert.equal(bulkBatches[1][0].jobId, buildSafeJobId('camp-bulk-1', 'b@example.com'));
  } finally {
    prisma.campaign.findUnique = origCampaignFindUnique;
    prisma.campaign.update = origCampaignUpdate;
    prisma.contact.findMany = origContactFindMany;
    prisma.suppression.findMany = origSuppressionFindMany;
    prisma.sendLog.findMany = origSendLogFindMany;
    prisma.sendLog.createMany = origSendLogCreateMany;
  }
});

test('reconcileQueuedLogs re-enqueues only orphaned QUEUED rows missing from BullMQ', async () => {
  const origSendLogFindMany = prisma.sendLog.findMany;
  const reQueued: string[] = [];

  (prisma.sendLog as unknown as Record<string, unknown>).findMany = async () => [
    { campaignId: 'camp-1', contactId: 'c1', recipientEmail: 'active@example.com' },
    { campaignId: 'camp-1', contactId: 'c2', recipientEmail: 'orphaned@example.com' },
  ];

  try {
    const res = await reconcileQueuedLogs({
      getJobFn: async (jobId) => {
        if (jobId === buildSafeJobId('camp-1', 'active@example.com')) {
          return { getState: async () => 'waiting' };
        }
        return null;
      },
      bulkEnqueuer: async (jobs) => {
        reQueued.push(...jobs.map((j) => j.data.recipientEmail));
      },
    });

    assert.equal(res.checked, 2);
    assert.equal(res.reEnqueued, 1);
    assert.deepEqual(reQueued, ['orphaned@example.com']);
  } finally {
    prisma.sendLog.findMany = origSendLogFindMany;
  }
});

test('refundQuota and markQueuePausedUntil coordinate atomic quota refunds and pause locks', async () => {
  const evalCalls: Array<{ keys: string[] }> = [];
  const setCalls: unknown[][] = [];

  const mockRedis = {
    eval: async (_script: string, numKeys: number, ...args: string[]) => {
      evalCalls.push({ keys: args.slice(0, numKeys) });
      return 1;
    },
    set: async (...args: unknown[]) => {
      setCalls.push(args);
      return setCalls.length === 1 ? 'OK' : null;
    },
  } as unknown as IORedis;

  await refundQuota(mockRedis, {
    hourKey: 'ratelimit:email:hour:2026-12-07T08',
    dayKey: 'ratelimit:email:day:2026-12-07',
  });
  assert.equal(evalCalls.length, 1);
  assert.deepEqual(evalCalls[0].keys, [
    'ratelimit:email:hour:2026-12-07T08',
    'ratelimit:email:day:2026-12-07',
  ]);

  const firstLock = await markQueuePausedUntil(mockRedis, Date.now() + 60_000);
  const secondLock = await markQueuePausedUntil(mockRedis, Date.now() + 60_000);
  assert.equal(firstLock, true);
  assert.equal(secondLock, false);
});

test('getAnalyzeDashboard aggregates via SQL $queryRaw without calling unbounded findMany on logs or events', async () => {
  const origQueryRaw = prisma.$queryRaw;
  const origSendLogFindMany = prisma.sendLog.findMany;
  const origCostFindMany = prisma.providerCostLog.findMany;
  const origWebhookFindMany = prisma.webhookEvent.findMany;
  const origContactCount = prisma.contact.count;
  const origSuppressionCount = prisma.suppression.count;

  let queryRawCount = 0;
  let forbiddenFindManyCalled = false;

  (prisma.sendLog as unknown as Record<string, unknown>).findMany = async () => {
    forbiddenFindManyCalled = true;
    return [];
  };
  (prisma.providerCostLog as unknown as Record<string, unknown>).findMany = async () => {
    forbiddenFindManyCalled = true;
    return [];
  };
  (prisma.webhookEvent as unknown as Record<string, unknown>).findMany = async () => {
    forbiddenFindManyCalled = true;
    return [];
  };
  (prisma.contact as unknown as Record<string, unknown>).count = async () => 120;
  (prisma.suppression as unknown as Record<string, unknown>).count = async () => 5;

  (prisma as unknown as Record<string, unknown>).$queryRaw = async () => {
    queryRawCount += 1;
    const callIdx = queryRawCount;
    if (callIdx === 1) {
      return [
        {
          period: 'cur',
          totalSent: 100,
          totalAccepted: 100,
          queued: 2,
          failed: 1,
          skipped: 3,
          deliveredDirect: 95,
          bouncedDirect: 2,
          complainedDirect: 0,
          totalCost: 7,
          syncedMessages: 100,
          currency: 'INR',
        },
      ];
    }
    if (callIdx === 2) {
      return [
        {
          period: 'cur',
          delivered: 96,
          hardBounced: 2,
          softBounced: 1,
          uniqueOpens: 48,
          uniqueClicks: 12,
          totalClicks: 15,
          unsubscribes: 1,
          spamComplaints: 0,
        },
      ];
    }
    return [];
  };

  try {
    const dashboard = await getAnalyzeDashboard({ range: '30d' });
    assert.equal(forbiddenFindManyCalled, false);
    assert.ok(queryRawCount >= 8);
    assert.equal(dashboard.kpis.totalSent.value, 100);
    assert.equal(dashboard.kpis.deliveryRate.value, 96);
    assert.equal(dashboard.summary.totalContacts, 120);
  } finally {
    prisma.$queryRaw = origQueryRaw;
    prisma.sendLog.findMany = origSendLogFindMany;
    prisma.providerCostLog.findMany = origCostFindMany;
    prisma.webhookEvent.findMany = origWebhookFindMany;
    prisma.contact.count = origContactCount;
    prisma.suppression.count = origSuppressionCount;
  }
});

test('persistProviderCostAndEvents chunks large SendLog lookups into <= 500 IDs per query', async () => {
  const origFindMany = prisma.sendLog.findMany;
  const origWebhookFindUnique = prisma.webhookEvent.findUnique;
  const origWebhookCreate = prisma.webhookEvent.create;
  const origWebhookUpdate = prisma.webhookEvent.update;

  const chunkLengths: number[] = [];

  (prisma.sendLog as unknown as Record<string, unknown>).findMany = async (args: {
    where?: { providerMessageId?: { in: string[] }; recipientEmail?: { in: string[] } };
  }) => {
    const len =
      args.where?.providerMessageId?.in.length ?? args.where?.recipientEmail?.in.length ?? 0;
    chunkLengths.push(len);
    return [];
  };
  (prisma.webhookEvent as unknown as Record<string, unknown>).findUnique = async () => null;
  (prisma.webhookEvent as unknown as Record<string, unknown>).create = async () => ({ id: 'we-chunk' });
  (prisma.webhookEvent as unknown as Record<string, unknown>).update = async () => ({});

  const events = Array.from({ length: 1200 }, (_, i) => ({
    provider: 'infobip',
    eventType: 'delivered' as const,
    messageId: `msg-${i}`,
    rawPayload: {},
  }));

  try {
    await persistProviderCostAndEvents(events, []);
    assert.deepEqual(chunkLengths, [500, 500, 200]);
  } finally {
    prisma.sendLog.findMany = origFindMany;
    prisma.webhookEvent.findUnique = origWebhookFindUnique;
    prisma.webhookEvent.create = origWebhookCreate;
    prisma.webhookEvent.update = origWebhookUpdate;
  }
});

test('createAutomationRun rejects mixing existingListId with csvContent or manualEmails', async () => {
  await assert.rejects(
    () =>
      createAutomationRun({
        runName: 'Mixed Run',
        existingListId: 'list-1',
        csvContent: 'email\na@b.com',
        templateSource: 'auto',
        autoPrompt: 'Product launch email',
      }),
    (err: unknown) => {
      assert.ok(err && typeof err === 'object' && 'code' in err);
      assert.equal((err as { code: string }).code, 'AMBIGUOUS_RECIPIENT_SOURCE');
      return true;
    }
  );
});
