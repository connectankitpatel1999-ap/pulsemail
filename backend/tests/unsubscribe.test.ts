import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SuppressionReason } from '@prisma/client';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import {
  buildUnsubscribeMetadata,
  createUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_MAX_AGE_MS,
  verifyUnsubscribeToken,
} from '../src/services/unsubscribe';

const TEST_SECRET = 'test-unsubscribe-secret-at-least-32-chars';

function signRawPayload(payload: Record<string, unknown>, secret: string = TEST_SECRET): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

test('createUnsubscribeToken and verifyUnsubscribeToken round-trip cleanly', () => {
  const token = createUnsubscribeToken('Alice@Example.COM', 'camp_123', TEST_SECRET);
  const verified = verifyUnsubscribeToken(token, TEST_SECRET);

  assert.ok(verified);
  assert.equal(verified.email, 'alice@example.com');
  assert.equal(verified.campaignId, 'camp_123');
});

test('verifyUnsubscribeToken rejects tampered tokens', () => {
  const token = createUnsubscribeToken('alice@example.com', 'camp_123', TEST_SECRET);
  const [payload, sig] = token.split('.');
  const tampered = `${payload}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;

  assert.equal(verifyUnsubscribeToken(tampered, TEST_SECRET), null);
  assert.equal(verifyUnsubscribeToken('not-a-valid-token', TEST_SECRET), null);
});

test('verifyUnsubscribeToken accepts tokens within 90 days and rejects tokens older than 90 days', () => {
  assert.equal(UNSUBSCRIBE_TOKEN_MAX_AGE_MS, 90 * 24 * 60 * 60 * 1000);

  const issuedAt = Date.UTC(2026, 0, 1, 0, 0, 0);
  const token = signRawPayload({ email: 'alice@example.com', campaignId: 'camp_1', issuedAt });

  const withinLimit = verifyUnsubscribeToken(token, TEST_SECRET, {
    nowMs: issuedAt + UNSUBSCRIBE_TOKEN_MAX_AGE_MS - 1_000,
  });
  assert.ok(withinLimit);
  assert.equal(withinLimit.email, 'alice@example.com');
  assert.equal(withinLimit.issuedAt, issuedAt);

  const exactBoundary = verifyUnsubscribeToken(token, TEST_SECRET, {
    nowMs: issuedAt + UNSUBSCRIBE_TOKEN_MAX_AGE_MS,
  });
  assert.ok(exactBoundary);

  const expired = verifyUnsubscribeToken(token, TEST_SECRET, {
    nowMs: issuedAt + UNSUBSCRIBE_TOKEN_MAX_AGE_MS + 1_000,
  });
  assert.equal(expired, null);
});

test('verifyUnsubscribeToken rejects missing, zero, NaN, or unreasonably future issuedAt', () => {
  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);

  const missingIssuedAt = signRawPayload({ email: 'alice@example.com' });
  const zeroIssuedAt = signRawPayload({ email: 'alice@example.com', issuedAt: 0 });
  const negativeIssuedAt = signRawPayload({ email: 'alice@example.com', issuedAt: -100 });
  const stringIssuedAt = signRawPayload({ email: 'alice@example.com', issuedAt: String(nowMs) });
  // JSON.stringify turns NaN into null, which tests non-number issuedAt too
  const nullIssuedAt = signRawPayload({ email: 'alice@example.com', issuedAt: Number.NaN });

  assert.equal(verifyUnsubscribeToken(missingIssuedAt, TEST_SECRET, { nowMs }), null);
  assert.equal(verifyUnsubscribeToken(zeroIssuedAt, TEST_SECRET, { nowMs }), null);
  assert.equal(verifyUnsubscribeToken(negativeIssuedAt, TEST_SECRET, { nowMs }), null);
  assert.equal(verifyUnsubscribeToken(stringIssuedAt, TEST_SECRET, { nowMs }), null);
  assert.equal(verifyUnsubscribeToken(nullIssuedAt, TEST_SECRET, { nowMs }), null);

  const slightFuture = signRawPayload({ email: 'alice@example.com', issuedAt: nowMs + 60_000 });
  assert.ok(verifyUnsubscribeToken(slightFuture, TEST_SECRET, { nowMs }));

  const farFuture = signRawPayload({
    email: 'alice@example.com',
    issuedAt: nowMs + 5 * 60 * 1000 + 1_000,
  });
  assert.equal(verifyUnsubscribeToken(farFuture, TEST_SECRET, { nowMs }), null);
});

test('buildUnsubscribeMetadata emits RFC 8058 headers', () => {
  const meta = buildUnsubscribeMetadata('bob@example.com', 'camp_999', 'https://mail.startup.io/');
  assert.match(meta.unsubscribeUrl, /^https:\/\/mail\.startup\.io\/api\/unsubscribe\//);
  assert.equal(meta.headers['List-Unsubscribe'], `<${meta.unsubscribeUrl}>`);
  assert.equal(meta.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

async function withUnsubscribeTestServer(
  run: (
    baseUrl: string,
    calls: {
      upserts: Array<Record<string, unknown>>;
      enrollmentUpdates: number;
    }
  ) => Promise<void>
) {
  const origAppBaseUrl = env.APP_BASE_URL;
  (env as Record<string, unknown>).APP_BASE_URL = 'http://localhost:4000';

  const origSuppressionUpsert = prisma.suppression.upsert;
  const origEnrollmentFindMany = prisma.sequenceEnrollment.findMany;
  const origEnrollmentUpdateMany = prisma.sequenceEnrollment.updateMany;

  const calls = {
    upserts: [] as Array<Record<string, unknown>>,
    enrollmentUpdates: 0,
  };

  (prisma.suppression as unknown as Record<string, unknown>).upsert = async (
    args: Record<string, unknown>
  ) => {
    calls.upserts.push(args);
    return {};
  };
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).findMany = async () => [
    { id: 'enr_1', pendingJobId: null },
  ];
  (prisma.sequenceEnrollment as unknown as Record<string, unknown>).updateMany = async () => {
    calls.enrollmentUpdates += 1;
    return { count: 1 };
  };

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await run(baseUrl, calls);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    (env as Record<string, unknown>).APP_BASE_URL = origAppBaseUrl;
    prisma.suppression.upsert = origSuppressionUpsert;
    prisma.sequenceEnrollment.findMany = origEnrollmentFindMany;
    prisma.sequenceEnrollment.updateMany = origEnrollmentUpdateMany;
  }
}

test('GET /api/unsubscribe/:token returns 200 HTML form without upgrade-insecure-requests on HTTP localhost and 400 on invalid token', async () => {
  await withUnsubscribeTestServer(async (baseUrl, calls) => {
    const token = createUnsubscribeToken('Alice@Example.com', 'camp_123');
    const validRes = await fetch(`${baseUrl}/api/unsubscribe/${encodeURIComponent(token)}`);
    const validHtml = await validRes.text();

    assert.equal(validRes.status, 200);
    assert.match(validRes.headers.get('content-type') || '', /text\/html/);
    const csp = validRes.headers.get('content-security-policy') || '';
    assert.equal(csp.includes('upgrade-insecure-requests'), false);
    assert.match(validHtml, /<form method="POST" action="\/api\/unsubscribe\//);
    assert.match(validHtml, /alice@example\.com/);
    assert.equal(calls.upserts.length, 0);

    const invalidRes = await fetch(`${baseUrl}/api/unsubscribe/invalid-token-value`);
    const invalidHtml = await invalidRes.text();
    assert.equal(invalidRes.status, 400);
    assert.match(invalidRes.headers.get('content-type') || '', /text\/html/);
    assert.match(invalidHtml, /Invalid or expired unsubscribe link/);
  });
});

test('POST /api/unsubscribe/:token supports browser form POST (HTML) and RFC 8058 One-Click POST (urlencoded & text/plain JSON)', async () => {
  await withUnsubscribeTestServer(async (baseUrl, calls) => {
    const token = createUnsubscribeToken('Alice@Example.com', 'camp_123');
    const endpoint = `${baseUrl}/api/unsubscribe/${encodeURIComponent(token)}`;

    // 1. Browser <form method="POST"> with urlencoded body and generic Accept header -> MUST return HTML
    const formRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: '*/*',
      },
      body: '',
    });
    const formHtml = await formRes.text();
    assert.equal(formRes.status, 200);
    assert.match(formRes.headers.get('content-type') || '', /text\/html/);
    assert.match(formHtml, /You have been unsubscribed/);
    assert.match(formHtml, /alice@example\.com/);

    // 2. RFC 8058 One-Click POST (application/x-www-form-urlencoded) -> JSON
    const oneClickFormRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    const oneClickFormJson = (await oneClickFormRes.json()) as { unsubscribed: boolean; email: string };
    assert.equal(oneClickFormRes.status, 200);
    assert.deepEqual(oneClickFormJson, { unsubscribed: true, email: 'alice@example.com' });

    // 3. RFC 8058 One-Click POST (text/plain) -> JSON
    const oneClickTextRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'List-Unsubscribe=One-Click',
    });
    const oneClickTextJson = (await oneClickTextRes.json()) as { unsubscribed: boolean; email: string };
    assert.equal(oneClickTextRes.status, 200);
    assert.deepEqual(oneClickTextJson, { unsubscribed: true, email: 'alice@example.com' });

    assert.equal(calls.upserts.length, 3);
    assert.equal(calls.enrollmentUpdates, 3);
    const firstUpsert = calls.upserts[0] as {
      where: { email: string };
      create: { reason: SuppressionReason; source: string };
    };
    assert.equal(firstUpsert.where.email, 'alice@example.com');
    assert.equal(firstUpsert.create.reason, SuppressionReason.UNSUBSCRIBE);
    assert.equal(firstUpsert.create.source, 'campaign:camp_123');

    // 4. Invalid token on API POST -> 400 JSON
    const invalidJsonRes = await fetch(`${baseUrl}/api/unsubscribe/bad-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(invalidJsonRes.status, 400);
    const invalidBody = (await invalidJsonRes.json()) as { error: { code: string } };
    assert.equal(invalidBody.error.code, 'INVALID_TOKEN');
  });
});
