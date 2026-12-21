import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/db/prisma';
import {
  extractCampaignIdFromCallbackData,
  normalizeInfobipItem,
  parseProviderTimestamp,
  persistProviderCostAndEvents,
  resetSyncStateForTests,
  syncInfobipTelemetry,
} from '../src/services/providerSync';

test('parseProviderTimestamp parses Infobip +0000 offset and epoch timestamps', () => {
  const iso = parseProviderTimestamp('2026-12-07T01:35:37.306+0000');
  assert.ok(iso instanceof Date);
  assert.equal(iso.toISOString(), '2026-12-07T01:35:37.306Z');

  const epochMs = parseProviderTimestamp(1733535337306);
  assert.ok(epochMs instanceof Date);
  assert.equal(epochMs.getTime(), 1733535337306);
});

test('extractCampaignIdFromCallbackData reads JSON callbackData safely', () => {
  assert.equal(extractCampaignIdFromCallbackData('{"campaignId":"camp-123"}'), 'camp-123');
  assert.equal(extractCampaignIdFromCallbackData({ campaignId: 'camp-456' }), 'camp-456');
  assert.equal(extractCampaignIdFromCallbackData('not-json'), undefined);
});

test('normalizeInfobipItem maps delivered log cost, rejected blocklist bounce, and engagement webhooks', () => {
  const delivered = normalizeInfobipItem(
    {
      bulkId: 'bulk-9',
      messageId: 'msg-1',
      to: 'User@Example.com',
      from: 'contact@northwind-demo.com',
      sentAt: '2026-12-07T01:35:37.306+0000',
      doneAt: '2026-12-07T01:35:38.500+0000',
      messageCount: 2,
      price: { pricePerMessage: 0.07, currency: 'INR' },
      status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET', description: 'Delivered' },
      error: { name: 'NO_ERROR', permanent: false },
      callbackData: '{"campaignId":"camp-1"}',
    },
    'log'
  );

  assert.equal(delivered.event.eventType, 'delivered');
  assert.equal(delivered.event.email, 'user@example.com');
  assert.equal(delivered.event.campaignId, 'camp-1');
  assert.equal(delivered.event.cost, 0.14);
  assert.equal(delivered.event.currency, 'INR');
  assert.equal(delivered.costRecord?.cost, 0.14);
  assert.equal(delivered.costRecord?.messageCount, 2);

  const rejected = normalizeInfobipItem(
    {
      messageId: 'msg-2',
      to: 'blocked@example.com',
      price: { pricePerMessage: 0, currency: 'INR' },
      status: { groupName: 'REJECTED', name: 'REJECTED_DESTINATION_BLOCKLISTED' },
      error: { name: 'EC_DESTINATION_BLOCKLISTED', description: 'Destination is blocklisted', permanent: true },
    },
    'log'
  );

  assert.equal(rejected.event.eventType, 'hard_bounce');
  assert.equal(rejected.event.cost, 0);
  assert.match(rejected.event.reason ?? '', /EC_DESTINATION_BLOCKLISTED/);

  const opened = normalizeInfobipItem(
    {
      notificationType: 'OPENED',
      recipient: 'reader@example.com',
      messageId: 'msg-1',
      sendDateTime: 1733535500000,
    },
    'webhook'
  );
  assert.equal(opened.event.eventType, 'opened');
  assert.equal(opened.event.email, 'reader@example.com');
  assert.equal(opened.event.externalEventKey, 'infobip:opened:msg-1:1733535500000');

  const unsub = normalizeInfobipItem(
    {
      notificationType: 'UNSUBSCRIBED',
      recipient: 'optout@example.com',
      messageId: 'msg-1',
      sendDateTime: 1733535600000,
    },
    'webhook'
  );
  assert.equal(unsub.event.eventType, 'unsubscribed');
});

test('syncInfobipTelemetry paginates overlapping logs without skipping records, drains reports, and syncs balance', async () => {
  resetSyncStateForTests();

  const originalSendLogFindMany = prisma.sendLog.findMany;
  const originalSendLogUpdateMany = prisma.sendLog.updateMany;
  const originalCostUpsert = prisma.providerCostLog.upsert;
  const originalWebhookFindUnique = prisma.webhookEvent.findUnique;
  const originalWebhookCreate = prisma.webhookEvent.create;
  const originalWebhookUpdate = prisma.webhookEvent.update;
  const originalSuppressionUpsert = prisma.suppression.upsert;

  const upsertedCosts: Array<{ messageId: string; cost: number; statusName?: string | null }> = [];
  const createdEvents: Array<{ eventType: string; messageId?: string | null }> = [];
  const requestedUrls: string[] = [];
  let reportCalls = 0;

  (prisma.sendLog as unknown as Record<string, unknown>).findMany = async () => [
    {
      id: 'sl-1',
      campaignId: 'camp-1',
      recipientEmail: 'a@example.com',
      providerMessageId: 'msg-3',
      status: 'SENT',
      deliveredAt: null,
    },
  ];
  (prisma.sendLog as unknown as Record<string, unknown>).updateMany = async () => ({ count: 1 });
  (prisma.providerCostLog as unknown as Record<string, unknown>).upsert = async (args: {
    create: { messageId: string; cost: number; statusName?: string | null };
  }) => {
    upsertedCosts.push({
      messageId: args.create.messageId,
      cost: args.create.cost,
      statusName: args.create.statusName,
    });
    return args.create;
  };
  (prisma.webhookEvent as unknown as Record<string, unknown>).findUnique = async () => null;
  let seq = 0;
  (prisma.webhookEvent as unknown as Record<string, unknown>).create = async (args: {
    data: { eventType: string; providerMessageId?: string | null };
  }) => {
    seq += 1;
    createdEvents.push({
      eventType: args.data.eventType,
      messageId: args.data.providerMessageId,
    });
    return { id: `we-${seq}`, ...args.data };
  };
  (prisma.webhookEvent as unknown as Record<string, unknown>).update = async () => ({});
  (prisma.suppression as unknown as Record<string, unknown>).upsert = async () => ({});

  const mockFetch: typeof fetch = (async (input) => {
    const urlStr = String(input);
    requestedUrls.push(urlStr);
    const parsed = new URL(urlStr);

    if (parsed.pathname === '/email/1/logs') {
      const sentUntil = parsed.searchParams.get('sentUntil');
      if (!sentUntil) {
        return new Response(
          JSON.stringify({
            results: [
              {
                messageId: 'msg-3',
                to: 'a@example.com',
                sentAt: '2026-12-07T02:00:00.000+0000',
                doneAt: '2026-12-07T02:00:01.000+0000',
                price: { pricePerMessage: 0.07, currency: 'INR' },
                status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
              },
              {
                messageId: 'msg-2',
                to: 'b@example.com',
                sentAt: '2026-12-07T01:00:00.000+0000',
                doneAt: '2026-12-07T01:00:02.000+0000',
                price: { pricePerMessage: 0.07, currency: 'INR' },
                status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Page 2 repeats boundary item msg-2 and includes older msg-1
      return new Response(
        JSON.stringify({
          results: [
            {
              messageId: 'msg-2',
              to: 'b@example.com',
              sentAt: '2026-12-07T01:00:00.000+0000',
              doneAt: '2026-12-07T01:00:02.000+0000',
              price: { pricePerMessage: 0.07, currency: 'INR' },
              status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
            },
            {
              messageId: 'msg-1',
              to: 'blocked@example.com',
              sentAt: '2026-12-07T00:00:00.000+0000',
              price: { pricePerMessage: 0, currency: 'INR' },
              status: { groupName: 'REJECTED', name: 'REJECTED_DESTINATION_BLOCKLISTED' },
              error: { name: 'EC_DESTINATION_BLOCKLISTED', permanent: true },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (parsed.pathname === '/email/1/reports') {
      reportCalls += 1;
      if (reportCalls === 1) {
        return new Response(
          JSON.stringify({
            results: [
              {
                messageId: 'msg-4',
                to: 'c@example.com',
                sentAt: '2026-12-07T03:00:00.000+0000',
                doneAt: '2026-12-07T03:00:01.000+0000',
                price: { pricePerMessage: 0.07, currency: 'INR' },
                status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }

    if (parsed.pathname === '/account/1/balance') {
      return new Response(JSON.stringify({ balance: 6991.73, currency: 'INR' }), { status: 200 });
    }

    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await syncInfobipTelemetry({
      force: true,
      logPageLimit: 2,
      providerOverride: {
        provider: 'infobip',
        apiKey: 'test-key',
        baseUrl: 'https://your-subdomain.api.infobip.com',
      },
      fetchFn: mockFetch,
    });

    assert.equal(res.skipped, false);
    assert.equal(res.logsFetched, 3); // msg-3, msg-2, msg-1 (msg-2 boundary not duplicated)
    assert.equal(res.reportsFetched, 1); // msg-4
    assert.equal(res.upsertedCostLogs, 4);
    assert.equal(res.suppressedCount, 1); // blocked@example.com
    assert.equal(res.balance?.balance, 6991.73);
    assert.equal(res.balance?.currency, 'INR');
    assert.equal(upsertedCosts.length, 4);
    assert.ok(requestedUrls.some((u) => u.includes('sentUntil=2026-12-07T01%3A00%3A00.000Z')));
    assert.equal(createdEvents.filter((e) => e.eventType === 'delivered').length, 3);
    assert.equal(createdEvents.filter((e) => e.eventType === 'hard_bounce').length, 1);
  } finally {
    resetSyncStateForTests();
    prisma.sendLog.findMany = originalSendLogFindMany;
    prisma.sendLog.updateMany = originalSendLogUpdateMany;
    prisma.providerCostLog.upsert = originalCostUpsert;
    prisma.webhookEvent.findUnique = originalWebhookFindUnique;
    prisma.webhookEvent.create = originalWebhookCreate;
    prisma.webhookEvent.update = originalWebhookUpdate;
    prisma.suppression.upsert = originalSuppressionUpsert;
  }
});

test('P1-1: persistProviderCostAndEvents updates ONLY the single latest SENT/QUEUED SendLog when messageId is absent', async () => {
  const originalSendLogFindMany = prisma.sendLog.findMany;
  const originalSendLogFindFirst = prisma.sendLog.findFirst;
  const originalSendLogUpdate = prisma.sendLog.update;
  const originalSendLogUpdateMany = prisma.sendLog.updateMany;
  const originalWebhookFindUnique = prisma.webhookEvent.findUnique;
  const originalWebhookCreate = prisma.webhookEvent.create;
  const originalWebhookUpdate = prisma.webhookEvent.update;
  const originalSuppressionUpsert = prisma.suppression.upsert;
  const originalEnrollmentUpdateMany = prisma.sequenceEnrollment.updateMany;

  let updateManyCalls = 0;
  const findFirstCalls: unknown[] = [];
  const updateCalls: Array<{ id: string; status: string }> = [];

  (prisma.sendLog.findMany as unknown) = async () => [];
  (prisma.sendLog.findFirst as unknown) = async (args: unknown) => {
    findFirstCalls.push(args);
    return { id: 'log-latest-campaign-only' };
  };
  (prisma.sendLog.update as unknown) = async (args: { where: { id: string }; data: { status: string } }) => {
    updateCalls.push({ id: args.where.id, status: args.data.status });
    return {};
  };
  (prisma.sendLog.updateMany as unknown) = async () => {
    updateManyCalls += 1;
    return { count: 99 };
  };
  (prisma.webhookEvent.findUnique as unknown) = async () => null;
  (prisma.webhookEvent.create as unknown) = async () => ({ id: 'evt-p1-1' });
  (prisma.webhookEvent.update as unknown) = async () => ({});
  (prisma.suppression.upsert as unknown) = async () => ({});
  (prisma.sequenceEnrollment.updateMany as unknown) = async () => ({ count: 0 });

  try {
    const res = await persistProviderCostAndEvents([
      {
        provider: 'brevo',
        eventType: 'hard_bounce',
        email: 'repeat-recipient@example.com',
        messageId: undefined,
        reason: 'Mailbox full',
        externalEventKey: 'brevo:hard_bounce:no-msg-id',
        rawPayload: {},
      },
    ]);

    assert.equal(res.suppressedCount, 1);
    assert.equal(updateManyCalls, 0);
    assert.equal(findFirstCalls.length, 1);
    assert.deepEqual(updateCalls, [{ id: 'log-latest-campaign-only', status: 'BOUNCED' }]);
  } finally {
    prisma.sendLog.findMany = originalSendLogFindMany;
    prisma.sendLog.findFirst = originalSendLogFindFirst;
    prisma.sendLog.update = originalSendLogUpdate;
    prisma.sendLog.updateMany = originalSendLogUpdateMany;
    prisma.webhookEvent.findUnique = originalWebhookFindUnique;
    prisma.webhookEvent.create = originalWebhookCreate;
    prisma.webhookEvent.update = originalWebhookUpdate;
    prisma.suppression.upsert = originalSuppressionUpsert;
    prisma.sequenceEnrollment.updateMany = originalEnrollmentUpdateMany;
  }
});
