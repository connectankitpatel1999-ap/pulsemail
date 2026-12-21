import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  EnrollmentStatus,
  ReplyClassification,
  SendStatus,
  SequenceStatus,
  UserRole,
  VerificationJobStatus,
  WarmupStatus,
} from '@prisma/client';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { signAuthToken } from '../src/middleware/auth';
import {
  classifyReplyContent,
  ingestInboundReply,
  normalizeInboundReplyWebhook,
  parseRawRfc822Message,
} from '../src/services/inboundReplies';
import {
  processVerificationBatch,
  verifyWithExternalApi,
} from '../src/services/leadVerificationPipeline';
import {
  buildThreadHeaders,
  computeNextStepDate,
  formatReplySubject,
  stopAllEnrollmentsForEmail,
} from '../src/services/sequenceEngine';
import {
  adminApproveBreakerReset,
  computeBreakerHealthScore,
  evaluateBreakerThresholds,
  evaluateCircuitBreaker,
  getDailyWarmupLimit,
  prioritizeContactsBySegment,
} from '../src/services/warmupAndBreaker';
import { parseVerificationUploadBuffer } from '../src/services/leadVerificationPipeline';
import { resetSyncStateForTests } from '../src/services/providerSync';

test('sequenceEngine computes business-day waits skipping weekends and formats thread headers', () => {
  // Friday 2026-12-04 18:00:00Z + 24 business hours -> Monday 2026-12-07 18:00:00Z
  const friday = new Date('2026-12-04T18:00:00.000Z');
  const monday = computeNextStepDate(friday, 24, true);
  assert.equal(monday.getUTCDay(), 1);
  assert.equal(monday.toISOString(), '2026-12-07T18:00:00.000Z');

  // Non-business-days adds raw 24h -> Saturday
  const saturday = computeNextStepDate(friday, 24, false);
  assert.equal(saturday.getUTCDay(), 6);

  assert.equal(formatReplySubject('Quick intro', false), 'Quick intro');
  assert.equal(formatReplySubject('Quick intro', true), 'Re: Quick intro');
  assert.equal(formatReplySubject('Re: Quick intro', true), 'Re: Quick intro');

  const headers = buildThreadHeaders({
    generatedMessageId: '<step2@mail.pulsemail.test>',
    lastMessageId: 'step1@mail.pulsemail.test',
    threadMessageIds: ['<step0@mail.pulsemail.test>', '<step1@mail.pulsemail.test>'],
    replyInThread: true,
    unsubscribeHeaders: { 'List-Unsubscribe': '<https://example.com/unsub>' },
  });
  assert.equal(headers['Message-ID'], '<step2@mail.pulsemail.test>');
  assert.equal(headers['In-Reply-To'], '<step1@mail.pulsemail.test>');
  assert.equal(
    headers.References,
    '<step0@mail.pulsemail.test> <step1@mail.pulsemail.test>'
  );
  assert.equal(headers['List-Unsubscribe'], '<https://example.com/unsub>');
});

test('stopAllEnrollmentsForEmail halts active enrollments and removes pending follow-up jobs', async () => {
  const origFindMany = prisma.sequenceEnrollment.findMany;
  const origUpdateMany = prisma.sequenceEnrollment.updateMany;
  const removedJobs: string[] = [];
  let updatedWhereStatus: unknown = null;

  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findMany = async () => [
    { id: 'enr-1', pendingJobId: 'seq__enr-1__step__2' },
    { id: 'enr-2', pendingJobId: 'seq__enr-2__step__3' },
  ];
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).updateMany = async (args: {
    data: { status: EnrollmentStatus };
  }) => {
    updatedWhereStatus = args.data.status;
    return { count: 2 };
  };

  try {
    const count = await stopAllEnrollmentsForEmail(
      'Lead@Example.com',
      EnrollmentStatus.REPLIED,
      'Inbound POSITIVE reply received',
      async (jobId) => {
        removedJobs.push(jobId);
      }
    );

    assert.equal(count, 2);
    assert.equal(updatedWhereStatus, EnrollmentStatus.REPLIED);
    assert.deepEqual(removedJobs, ['seq__enr-1__step__2', 'seq__enr-2__step__3']);
  } finally {
    prisma.sequenceEnrollment.findMany = origFindMany;
    prisma.sequenceEnrollment.updateMany = origUpdateMany;
  }
});

test('inboundReplies classifies UNSUBSCRIBE/OOO/POSITIVE, parses RFC 2822 & auto-stops + suppresses', async () => {
  assert.equal(
    classifyReplyContent('Re: Intro', 'Please unsubscribe me from this list').classification,
    ReplyClassification.UNSUBSCRIBE
  );
  assert.equal(
    classifyReplyContent('Automatic reply', 'I am out of office returning on Monday').classification,
    ReplyClassification.OOO
  );
  assert.equal(
    classifyReplyContent('Re: Pricing', "Sounds great, let's schedule a call next week!").classification,
    ReplyClassification.POSITIVE
  );
  assert.equal(
    classifyReplyContent('Re: Hello', 'Thanks for reaching out, noted.').classification,
    ReplyClassification.NEUTRAL
  );

  const parsedRaw = parseRawRfc822Message(
    [
      'From: Alice <Alice@Prospect.io>',
      'To: sales@company.com',
      'Subject: Re: Quick question',
      'Message-ID: <reply-99@prospect.io>',
      'In-Reply-To: <sent-1@company.com>',
      'References: <root-0@company.com> <sent-1@company.com>',
      '',
      'Please remove me from future follow-ups.',
    ].join('\r\n')
  );
  assert.ok(parsedRaw);
  assert.equal(parsedRaw.fromEmail, 'alice@prospect.io');
  assert.equal(parsedRaw.inReplyTo, '<sent-1@company.com>');

  const normalizedWebhook = normalizeInboundReplyWebhook({
    provider: 'resend',
    data: {
      from: 'Bob <bob@acme.io>',
      subject: 'Re: Demo',
      text: 'Interested! Send over pricing.',
      headers: {
        'in-reply-to': '<sent-2@company.com>',
      },
    },
  });
  assert.ok(normalizedWebhook);
  assert.equal(normalizedWebhook.fromEmail, 'bob@acme.io');

  // Test ingestInboundReply end-to-end with mocked Prisma
  const origReplyFindUnique = prisma.inboundReply.findUnique;
  const origReplyCreate = prisma.inboundReply.create;
  const origSendLogFindFirst = prisma.sendLog.findFirst;
  const origEnrollmentFindFirst = prisma.sequenceEnrollment.findFirst;
  const origEnrollmentFindMany = prisma.sequenceEnrollment.findMany;
  const origEnrollmentUpdateMany = prisma.sequenceEnrollment.updateMany;
  const origSuppressionUpsert = prisma.suppression.upsert;

  let suppressedEmail: string | null = null;
  let createdReplyData: Record<string, unknown> | null = null;

  (prisma.inboundReply as unknown as Record<string, unknown>).findUnique = async () => null;
  (prisma.sendLog as unknown as Record<string, unknown>).findFirst = async () => ({
    id: 'slog-1',
    campaignId: 'camp-1',
  });
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findFirst = async () => ({
    id: 'enr-10',
  });
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findMany = async () => [];
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).updateMany = async () => ({
    count: 0,
  });
  (prisma.suppression as unknown as Record<string, unknown>).upsert = async (args: {
    where: { email: string };
  }) => {
    suppressedEmail = args.where.email;
    return { id: 'sup-1', email: suppressedEmail };
  };
  (prisma.inboundReply as unknown as Record<string, unknown>).create = async (args: {
    data: Record<string, unknown>;
  }) => {
    createdReplyData = args.data;
    return { id: 'rep-1', ...args.data };
  };

  try {
    const res = await ingestInboundReply(parsedRaw);
    assert.equal(suppressedEmail, 'alice@prospect.io');
    assert.equal(createdReplyData?.matchedSendLogId, 'slog-1');
    assert.equal(createdReplyData?.enrollmentId, 'enr-10');
    assert.equal(createdReplyData?.suppressed, true);
    assert.equal(createdReplyData?.classification, ReplyClassification.UNSUBSCRIBE);
    assert.equal(res.deduplicated, false);
  } finally {
    prisma.inboundReply.findUnique = origReplyFindUnique;
    prisma.inboundReply.create = origReplyCreate;
    prisma.sendLog.findFirst = origSendLogFindFirst;
    prisma.sequenceEnrollment.findFirst = origEnrollmentFindFirst;
    prisma.sequenceEnrollment.findMany = origEnrollmentFindMany;
    prisma.sequenceEnrollment.updateMany = origEnrollmentUpdateMany;
    prisma.suppression.upsert = origSuppressionUpsert;
  }
});

test('POST /api/webhooks/inbound-reply verifies secret and ingests authenticated reply', async () => {
  const origSecret = env.WEBHOOK_SECRET;
  const origReplyFindUnique = prisma.inboundReply.findUnique;
  const origReplyCreate = prisma.inboundReply.create;
  const origSendLogFindFirst = prisma.sendLog.findFirst;
  const origEnrollmentFindFirst = prisma.sequenceEnrollment.findFirst;
  const origEnrollmentFindMany = prisma.sequenceEnrollment.findMany;

  env.WEBHOOK_SECRET = 'phase3-webhook-secret';
  (prisma.inboundReply as unknown as Record<string, unknown>).findUnique = async () => null;
  (prisma.sendLog as unknown as Record<string, unknown>).findFirst = async () => null;
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findFirst = async () => null;
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findMany = async () => [];
  (prisma.inboundReply as unknown as Record<string, unknown>).create = async (args: {
    data: Record<string, unknown>;
  }) => ({ id: 'rep-web-1', ...args.data });

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const unauth = await fetch(`${baseUrl}/api/webhooks/inbound-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'lead@acme.com', subject: 'Re: Hi', text: 'Interested' }),
    });
    assert.equal(unauth.status, 401);

    const valid = await fetch(`${baseUrl}/api/webhooks/inbound-reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': 'phase3-webhook-secret',
      },
      body: JSON.stringify({
        from: 'lead@acme.com',
        subject: 'Re: Hi',
        text: "Let's schedule a demo tomorrow!",
        inReplyTo: '<orig-1@mail.test>',
      }),
    });
    assert.equal(valid.status, 200);
    const json = (await valid.json()) as {
      received: number;
      replies: Array<{ reply: { classification: string; alerted: boolean } }>;
    };
    assert.equal(json.received, 1);
    assert.equal(json.replies[0].reply.classification, ReplyClassification.POSITIVE);
    assert.equal(json.replies[0].reply.alerted, true);
  } finally {
    server.close();
    env.WEBHOOK_SECRET = origSecret;
    prisma.inboundReply.findUnique = origReplyFindUnique;
    prisma.inboundReply.create = origReplyCreate;
    prisma.sendLog.findFirst = origSendLogFindFirst;
    prisma.sequenceEnrollment.findFirst = origEnrollmentFindFirst;
    prisma.sequenceEnrollment.findMany = origEnrollmentFindMany;
  }
});

test('warmupAndBreaker enforces warmup limits, segment ordering, threshold tripping, and Admin-only reset', async () => {
  assert.equal(getDailyWarmupLimit([50, 100, 200], 1), 50);
  assert.equal(getDailyWarmupLimit([50, 100, 200], 2), 100);
  assert.equal(getDailyWarmupLimit([50, 100, 200], 99), 200);

  const sorted = prioritizeContactsBySegment(
    [
      { id: 'c1', customData: { segment: 'cold' } },
      { id: 'c2', customData: { segment: 'vip' } },
      { id: 'c3', customData: { segment: 'engaged' } },
    ],
    ['vip', 'engaged']
  );
  assert.deepEqual(
    sorted.map((c) => c.id),
    ['c2', 'c3', 'c1']
  );

  // Above 2% bounce triggers trip
  const bounceTrip = evaluateBreakerThresholds({
    totalSent: 100,
    bouncedCount: 3,
    complaintCount: 0,
    providerBalance: 500,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
    minSample: 50,
  });
  assert.equal(bounceTrip.shouldTrip, true);

  // Above 0.1% complaint triggers trip
  const complaintTrip = evaluateBreakerThresholds({
    totalSent: 1000,
    bouncedCount: 0,
    complaintCount: 2,
    providerBalance: 500,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
    minSample: 50,
  });
  assert.equal(complaintTrip.shouldTrip, true);

  // Low balance triggers trip immediately
  const balanceTrip = evaluateBreakerThresholds({
    totalSent: 10,
    bouncedCount: 0,
    complaintCount: 0,
    providerBalance: 25,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
    minSample: 50,
  });
  assert.equal(balanceTrip.shouldTrip, true);

  // Evaluate -> Trip -> Admin Reset flow with mocked Prisma
  resetSyncStateForTests();
  const origBreakerUpsert = prisma.circuitBreakerState.upsert;
  const origBreakerUpdate = prisma.circuitBreakerState.update;
  const origSendLogGroupBy = prisma.sendLog.groupBy;
  const origWebhookGroupBy = prisma.webhookEvent.groupBy;
  const origWarmupUpdateMany = prisma.warmupPlan.updateMany;
  const origSequenceUpdateMany = prisma.sequence.updateMany;
  const origUserFindUnique = prisma.user.findUnique;

  let queuePaused = false;
  let queueResumed = false;
  let warmupStatusSet: WarmupStatus | null = null;
  let seqStatusSet: SequenceStatus | null = null;

  (prisma.circuitBreakerState as unknown as Record<string, unknown>).upsert = async () => ({
    id: 'default',
    tripped: false,
    reason: null,
    bounceRate: 0,
    complaintRate: 0,
    providerBalance: null,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
    windowHours: 24,
    trippedAt: null,
  });
  (prisma.circuitBreakerState as unknown as Record<string, unknown>).update = async (args: {
    data: Record<string, unknown>;
  }) => ({ id: 'default', ...args.data });
  (prisma.sendLog as unknown as Record<string, unknown>).groupBy = async () => [
    { status: SendStatus.SENT, _count: { _all: 95 } },
    { status: SendStatus.BOUNCED, _count: { _all: 5 } },
  ];
  (prisma.webhookEvent as unknown as Record<string, unknown>).groupBy = async () => [];
  (prisma.warmupPlan as unknown as Record<string, unknown>).updateMany = async (args: {
    data: { status: WarmupStatus };
  }) => {
    warmupStatusSet = args.data.status;
    return { count: 1 };
  };
  (prisma.sequence as unknown as Record<string, unknown>).updateMany = async (args: {
    data: { status: SequenceStatus };
  }) => {
    seqStatusSet = args.data.status;
    return { count: 1 };
  };

  try {
    const evalResult = await evaluateCircuitBreaker({
      minSample: 50,
      pauseQueueFn: async () => {
        queuePaused = true;
      },
    });
    assert.equal(evalResult.trippedNow, true);
    assert.equal(queuePaused, true);
    assert.equal(warmupStatusSet, WarmupStatus.STOPPED_BY_BREAKER);
    assert.equal(seqStatusSet, SequenceStatus.PAUSED);

    const resetState = await adminApproveBreakerReset('admin-1', {
      resumeQueueFn: async () => {
        queueResumed = true;
      },
    });
    assert.equal(queueResumed, true);
    assert.equal(resetState.tripped, false);
    assert.equal(warmupStatusSet, WarmupStatus.ACTIVE);
    assert.equal(seqStatusSet, SequenceStatus.ACTIVE);

    // RBAC HTTP check: MEMBER cannot call POST /api/autopilot/breaker/reset
    (prisma.user as unknown as Record<string, unknown>).findUnique = async () => ({
      id: 'member-1',
      email: 'member@pulsemail.test',
      name: 'Member',
      role: UserRole.MEMBER,
      isActive: true,
    });
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const token = signAuthToken({
        userId: 'member-1',
        email: 'member@pulsemail.test',
        role: UserRole.MEMBER,
      });
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/autopilot/breaker/reset`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(resp.status, 403);
    } finally {
      server.close();
    }
  } finally {
    prisma.circuitBreakerState.upsert = origBreakerUpsert;
    prisma.circuitBreakerState.update = origBreakerUpdate;
    prisma.sendLog.groupBy = origSendLogGroupBy;
    prisma.webhookEvent.groupBy = origWebhookGroupBy;
    prisma.warmupPlan.updateMany = origWarmupUpdateMany;
    prisma.sequence.updateMany = origSequenceUpdateMany;
    prisma.user.findUnique = origUserFindUnique;
  }
});

test('leadVerificationPipeline integrates MillionVerifier/ZeroBounce APIs and routes eligible vs quarantine leads', async () => {
  const mvValid = await verifyWithExternalApi('good@example.com', {
    millionVerifierKey: 'mv-key',
    fetchFn: (async () =>
      new Response(JSON.stringify({ result: 'ok' }), { status: 200 })) as typeof fetch,
  });
  assert.equal(mvValid?.outcome, 'verified_valid');

  const zbRisky = await verifyWithExternalApi('risky@example.com', {
    millionVerifierKey: '',
    zeroBounceKey: 'zb-key',
    fetchFn: (async () =>
      new Response(JSON.stringify({ status: 'catch-all', sub_status: 'accept_all' }), {
        status: 200,
      })) as typeof fetch,
  });
  assert.equal(zbRisky?.outcome, 'risky');

  const origBatchFindUnique = prisma.verificationBatch.findUnique;
  const origBatchUpdate = prisma.verificationBatch.update;
  const origContactCreateMany = prisma.contact.createMany;

  const insertedByList = new Map<string, string[]>();
  let finalBatchUpdate: Record<string, unknown> | null = null;

  (prisma.verificationBatch as unknown as Record<string, unknown>).findUnique = async () => ({
    id: 'batch-1',
    name: 'Test Batch',
    eligibleListId: 'list-eligible',
    quarantineListId: 'list-quarantine',
    createdById: 'admin-1',
  });
  (prisma.verificationBatch as unknown as Record<string, unknown>).update = async (args: {
    data: Record<string, unknown>;
  }) => {
    finalBatchUpdate = args.data;
    return { id: 'batch-1', ...args.data };
  };
  (prisma.contact as unknown as Record<string, unknown>).createMany = async (args: {
    data: Array<{ listId: string; email: string }>;
  }) => {
    for (const row of args.data) {
      const existing = insertedByList.get(row.listId) ?? [];
      existing.push(row.email);
      insertedByList.set(row.listId, existing);
    }
    return { count: args.data.length };
  };

  try {
    await processVerificationBatch(
      'batch-1',
      [
        { email: 'alice@good.com', firstName: 'Alice' },
        { email: 'catchall@domain.com' },
        { email: 'bad-syntax-email' },
      ],
      {
        checkDns: false,
        millionVerifierKey: 'mv-key',
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url);
          if (u.includes('alice%40good.com')) {
            return new Response(JSON.stringify({ result: 'ok' }), { status: 200 });
          }
          return new Response(JSON.stringify({ result: 'catch_all' }), { status: 200 });
        }) as typeof fetch,
      }
    );

    assert.deepEqual(insertedByList.get('list-eligible'), ['alice@good.com']);
    assert.deepEqual(insertedByList.get('list-quarantine'), [
      'catchall@domain.com',
      'bad-syntax-email',
    ]);
    assert.equal(finalBatchUpdate?.status, VerificationJobStatus.COMPLETED);
    assert.equal(finalBatchUpdate?.verifiedValidCount, 1);
    assert.equal(finalBatchUpdate?.riskyCount, 1);
    assert.equal(finalBatchUpdate?.invalidCount, 1);
  } finally {
    prisma.verificationBatch.findUnique = origBatchFindUnique;
    prisma.verificationBatch.update = origBatchUpdate;
    prisma.contact.createMany = origContactCreateMany;
  }
});

test('autopilot presets, health score, CSV/XLSX upload parsing, and Inbox endpoints work cleanly', async () => {
  const healthyScore = computeBreakerHealthScore({
    tripped: false,
    bounceRate: 0.004,
    complaintRate: 0.0001,
    providerBalance: 500,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
  });
  assert.equal(healthyScore.label, 'Excellent');
  assert.ok(healthyScore.score >= 85);

  const pausedScore = computeBreakerHealthScore({
    tripped: true,
    bounceRate: 0.05,
    complaintRate: 0,
    providerBalance: 500,
    bounceThreshold: 0.02,
    complaintThreshold: 0.001,
    minBalanceThreshold: 100,
  });
  assert.equal(pausedScore.label, 'Paused');
  assert.equal(pausedScore.score, 25);

  const parsedCsv = parseVerificationUploadBuffer(
    Buffer.from('email,first_name,company\nalice@acme.io,Alice,Acme\nbad-email,Bob,Test\n', 'utf8'),
    'leads.csv'
  );
  assert.equal(parsedCsv.leads.length, 2);
  assert.equal(parsedCsv.leads[0].email, 'alice@acme.io');
  assert.equal(parsedCsv.leads[0].company, 'Acme');

  // HTTP tests for GET /api/autopilot/presets, POST /replies/bulk-review-ooo, GET /replies/export-positive
  const origSeqTplFindMany = prisma.sequenceTemplate.findMany;
  const origWarmupTplFindMany = prisma.warmupTemplate.findMany;
  const origReplyUpdateMany = prisma.inboundReply.updateMany;
  const origReplyFindMany = prisma.inboundReply.findMany;

  (prisma.sequenceTemplate as unknown as Record<string, unknown>).findMany = async () => [];
  (prisma.warmupTemplate as unknown as Record<string, unknown>).findMany = async () => [];
  (prisma.inboundReply as unknown as Record<string, unknown>).updateMany = async () => ({
    count: 3,
  });
  (prisma.inboundReply as unknown as Record<string, unknown>).findMany = async () => [
    {
      id: 'rep-pos-1',
      fromEmail: 'buyer@acme.io',
      subject: 'Re: Demo',
      confidence: 0.94,
      receivedAt: new Date('2026-12-08T10:00:00.000Z'),
      provider: 'webhook',
      matchedCampaignId: null,
      enrollmentId: 'enr-1',
      textBody: 'Interested! Let us talk.',
    },
  ];

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const adminToken = signAuthToken({
      id: 'admin-1',
      email: 'admin@pulsemail.test',
      name: 'Admin',
      role: UserRole.ADMIN,
    });

    const presetsRes = await fetch(`${baseUrl}/api/autopilot/presets`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(presetsRes.status, 200);
    const presetsBody = (await presetsRes.json()) as {
      sequenceTemplates: Array<{ slug: string }>;
      warmupTemplates: Array<{ slug: string }>;
    };
    assert.ok(presetsBody.sequenceTemplates.some((p) => p.slug === '3-touch-outbound'));
    assert.ok(presetsBody.warmupTemplates.some((p) => p.slug === 'conservative-14-day'));

    const bulkRes = await fetch(`${baseUrl}/api/autopilot/replies/bulk-review-ooo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as { updatedCount: number };
    assert.equal(bulkBody.updatedCount, 3);

    const exportRes = await fetch(`${baseUrl}/api/autopilot/replies/export-positive`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(exportRes.status, 200);
    const csvText = await exportRes.text();
    assert.ok(csvText.includes('buyer@acme.io'));
    assert.ok(csvText.includes('94%'));
  } finally {
    server.close();
    prisma.sequenceTemplate.findMany = origSeqTplFindMany;
    prisma.warmupTemplate.findMany = origWarmupTplFindMany;
    prisma.inboundReply.updateMany = origReplyUpdateMany;
    prisma.inboundReply.findMany = origReplyFindMany;
  }
});
