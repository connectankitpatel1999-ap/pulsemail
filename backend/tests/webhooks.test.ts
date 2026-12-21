import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv, env } from '../src/config/env';
import {
  buildSnsCanonicalString,
  isIpInAllowlist,
  normalizeWebhookPayload,
  RequestWithRawBody,
  verifyAndParseWebhookRequest,
  verifyResendSvixSignature,
  verifyWebhookSecret,
} from '../src/routes/webhooks.routes';

test('normalizeWebhookPayload parses Infobip batch engagement and delivery report payloads', () => {
  const { events, costRecords } = normalizeWebhookPayload({
    results: [
      {
        notificationType: 'OPENED',
        recipient: 'Alice@Example.com',
        messageId: 'ib-1',
        sendDateTime: 1733535500000,
        callbackData: '{"campaignId":"camp-77"}',
      },
      {
        notificationType: 'CLICKED',
        recipient: 'Alice@Example.com',
        messageId: 'ib-1',
        url: 'https://northwind-demo.com/offer',
        sendDateTime: 1733535510000,
      },
      {
        messageId: 'ib-2',
        to: 'Bob@Example.com',
        bulkId: 'bulk-5',
        sentAt: '2026-12-07T01:00:00.000+0000',
        doneAt: '2026-12-07T01:00:01.000+0000',
        price: { pricePerMessage: 0.07, currency: 'INR' },
        status: { groupName: 'DELIVERED', name: 'DELIVERED_TO_HANDSET' },
      },
    ],
  });

  assert.equal(events.length, 3);
  assert.equal(events[0].eventType, 'opened');
  assert.equal(events[0].campaignId, 'camp-77');
  assert.equal(events[1].eventType, 'clicked');
  assert.equal(events[2].eventType, 'delivered');
  assert.equal(events[2].cost, 0.07);
  assert.equal(events[2].currency, 'INR');
  assert.equal(costRecords.length, 1);
  assert.equal(costRecords[0].bulkId, 'bulk-5');
});

test('normalizeWebhookPayload preserves Brevo, Resend, and SES formats', () => {
  const brevo = normalizeWebhookPayload({
    event: 'unique_opened',
    email: 'test@example.com',
    'message-id': 'br-1',
  });
  assert.equal(brevo.events[0].provider, 'brevo');
  assert.equal(brevo.events[0].eventType, 'opened');

  const resend = normalizeWebhookPayload({
    type: 'email.clicked',
    data: { email_id: 'rs-1', to: ['Test@Example.com'] },
  });
  assert.equal(resend.events[0].provider, 'resend');
  assert.equal(resend.events[0].eventType, 'clicked');
  assert.equal(resend.events[0].email, 'test@example.com');

  const ses = normalizeWebhookPayload({
    notificationType: 'Bounce',
    mail: { messageId: 'ses-1' },
    bounce: {
      bounceType: 'Permanent',
      bounceSubType: 'General',
      bouncedRecipients: [{ emailAddress: 'bad@example.com' }],
    },
  });
  assert.equal(ses.events[0].provider, 'ses');
  assert.equal(ses.events[0].eventType, 'hard_bounce');
});

test('verifyWebhookSecret accepts x-webhook-secret header or secret query token in non-prod and rejects mismatches', () => {
  const originalSecret = env.WEBHOOK_SECRET;
  (env as Record<string, unknown>).WEBHOOK_SECRET = 'super-secret-token';

  try {
    assert.doesNotThrow(() =>
      verifyWebhookSecret({
        header: () => 'super-secret-token',
        query: {},
      })
    );

    assert.doesNotThrow(() =>
      verifyWebhookSecret({
        header: () => undefined,
        query: { secret: 'super-secret-token' },
      })
    );

    assert.throws(
      () =>
        verifyWebhookSecret({
          header: () => undefined,
          query: {},
        }),
      /Missing x-webhook-secret/
    );

    assert.throws(
      () =>
        verifyWebhookSecret({
          header: () => undefined,
          query: { secret: 'wrong' },
        }),
      /Invalid webhook secret/
    );
  } finally {
    (env as Record<string, unknown>).WEBHOOK_SECRET = originalSecret;
  }
});

test('P0-2: fail-closed in NODE_ENV=production if WEBHOOK_SECRET is unset and reject ?secret= query param in prod', () => {
  const prodNoSecret = loadEnv({
    NODE_ENV: 'production',
    EMAIL_MODE: 'production',
    JWT_SECRET: 'prod-jwt-secret-long-enough-12345',
    UNSUBSCRIBE_SECRET: 'prod-unsub-secret-long-enough-1234',
    WEBHOOK_SECRET: '',
  });
  assert.throws(
    () => verifyWebhookSecret({ header: () => undefined, query: {} }, prodNoSecret),
    /WEBHOOK_SECRET must be configured in production/
  );

  const prodWithSecret = loadEnv({
    NODE_ENV: 'production',
    EMAIL_MODE: 'production',
    JWT_SECRET: 'prod-jwt-secret-long-enough-12345',
    UNSUBSCRIBE_SECRET: 'prod-unsub-secret-long-enough-1234',
    WEBHOOK_SECRET: 'prod-webhook-secret-999',
  });
  assert.throws(
    () =>
      verifyWebhookSecret(
        { header: () => undefined, query: { secret: 'prod-webhook-secret-999' } },
        prodWithSecret
      ),
    /Missing x-webhook-secret header/
  );
  assert.doesNotThrow(() =>
    verifyWebhookSecret(
      {
        header: (k) => (k.toLowerCase() === 'x-webhook-secret' ? 'prod-webhook-secret-999' : undefined),
        query: {},
      },
      prodWithSecret
    )
  );
});

test('P0-2: verifyResendSvixSignature validates Svix HMAC-SHA256 over raw body and rejects tampering/stale timestamps', () => {
  const rawSecretBytes = Buffer.from('test-svix-hmac-key-32-bytes-long');
  const svixSecret = `whsec_${rawSecretBytes.toString('base64')}`;
  const rawBody = JSON.stringify({ type: 'email.delivered', data: { email_id: 'rs-1', to: ['a@example.com'] } });
  const svixId = 'msg_2abc123';
  const nowSec = 1_750_000_000;
  const svixTimestamp = String(nowSec);
  const sig = crypto
    .createHmac('sha256', rawSecretBytes)
    .update(`${svixId}.${svixTimestamp}.${rawBody}`)
    .digest('base64');

  assert.doesNotThrow(() =>
    verifyResendSvixSignature({
      svixId,
      svixTimestamp,
      svixSignature: `v1,${sig}`,
      rawBody,
      secret: svixSecret,
      nowSeconds: nowSec,
    })
  );

  assert.throws(
    () =>
      verifyResendSvixSignature({
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        rawBody: rawBody.replace('a@example.com', 'evil@example.com'),
        secret: svixSecret,
        nowSeconds: nowSec,
      }),
    /Invalid Resend Svix webhook signature/
  );

  assert.throws(
    () =>
      verifyResendSvixSignature({
        svixId,
        svixTimestamp: String(nowSec - 1000),
        svixSignature: `v1,${sig}`,
        rawBody,
        secret: svixSecret,
        nowSeconds: nowSec,
      }),
    /outside tolerance window/
  );
});

test('P0-2: AWS SNS cryptographic signature verification, topic allowlist, and SubscriptionConfirmation handshake', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const certPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const subscribeUrl =
    'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=arn:aws:sns:us-east-1:123:ses&Token=tok123';
  const topicArn = 'arn:aws:sns:us-east-1:123:ses';
  const snsPayload: Record<string, unknown> = {
    Type: 'SubscriptionConfirmation',
    MessageId: 'sns-msg-1',
    Token: 'tok123',
    TopicArn: topicArn,
    Message: 'You have chosen to subscribe to the topic.',
    SubscribeURL: subscribeUrl,
    Timestamp: '2026-12-07T08:00:00.000Z',
    SignatureVersion: '2',
    SigningCertURL: 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test1.pem',
  };
  const canonical = buildSnsCanonicalString(snsPayload);
  snsPayload.Signature = crypto
    .createSign('RSA-SHA256')
    .update(canonical, 'utf8')
    .sign(privateKey, 'base64');

  const calledUrls: string[] = [];
  const fakeFetch = (async (url: string) => {
    calledUrls.push(url);
    if (url.endsWith('.pem')) {
      return { ok: true, text: async () => certPem } as Response;
    }
    return { ok: true, text: async () => '<ConfirmSubscriptionResponse/>' } as Response;
  }) as typeof fetch;

  const prodConfig = loadEnv({
    NODE_ENV: 'production',
    EMAIL_MODE: 'production',
    JWT_SECRET: 'prod-jwt-secret-long-enough-12345',
    UNSUBSCRIBE_SECRET: 'prod-unsub-secret-long-enough-1234',
    WEBHOOK_SECRET: 'prod-webhook-secret-999',
    AWS_SNS_TOPIC_ARN: topicArn,
  });

  const mockReq = {
    body: snsPayload,
    rawBody: Buffer.from(JSON.stringify(snsPayload)),
    header: (k: string) =>
      k.toLowerCase() === 'x-amz-sns-message-type' ? 'SubscriptionConfirmation' : undefined,
    query: {},
  } as unknown as RequestWithRawBody;

  const result = await verifyAndParseWebhookRequest(mockReq, {
    config: prodConfig,
    fetchFn: fakeFetch,
  });

  assert.equal(result.subscriptionConfirmed, true);
  assert.ok(calledUrls.includes(subscribeUrl));

  // SSRF guard: non-AWS SigningCertURL must be rejected before fetching
  const evilReq = {
    body: { ...snsPayload, SigningCertURL: 'https://evil.example.com/fake.pem' },
    header: () => undefined,
    query: {},
  } as unknown as RequestWithRawBody;

  await assert.rejects(
    () => verifyAndParseWebhookRequest(evilReq, { config: prodConfig, fetchFn: fakeFetch }),
    /SigningCertURL is missing or untrusted/
  );
});

test('P0-2: verifyWebhookSecret & isIpInAllowlist enforce exact, prefix, and CIDR IP allowlisting', () => {
  assert.equal(isIpInAllowlist('193.105.74.50', '193.105.74.50, 10.0.0.'), true);
  assert.equal(isIpInAllowlist('10.0.0.42', '193.105.74.50, 10.0.0.'), true);
  assert.equal(isIpInAllowlist('203.0.113.9', '193.105.74.50, 10.0.0.'), false);

  const ipConfig = loadEnv({
    NODE_ENV: 'production',
    EMAIL_MODE: 'production',
    JWT_SECRET: 'prod-jwt-secret-long-enough-12345',
    UNSUBSCRIBE_SECRET: 'prod-unsub-secret-long-enough-1234',
    WEBHOOK_SECRET: 'secret-ip-test',
    WEBHOOK_ALLOWED_IPS: '198.51.100.0/24',
  });

  assert.doesNotThrow(() =>
    verifyWebhookSecret(
      {
        header: (k) => (k.toLowerCase() === 'x-webhook-secret' ? 'secret-ip-test' : undefined),
        query: {},
        ip: '::ffff:198.51.100.42',
      },
      ipConfig
    )
  );

  assert.throws(
    () =>
      verifyWebhookSecret(
        {
          header: (k) => (k.toLowerCase() === 'x-webhook-secret' ? 'secret-ip-test' : undefined),
          query: {},
          ip: '203.0.113.9',
        },
        ipConfig
      ),
    /IP is not allowlisted/
  );
});
