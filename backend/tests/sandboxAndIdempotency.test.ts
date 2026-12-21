import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from '../src/config/env';
import { buildInfobipNotifyUrl, SandboxGuardProvider } from '../src/providers/factory';
import { EmailProvider, ProviderError, SendEmailParams } from '../src/providers/types';
import { buildSafeJobId } from '../src/services/campaignDispatcher';
import {
  assertSafeEmailMode,
  updateDeliveryPolicy,
  updateEmailMode,
} from '../src/services/deliveryPolicy';

test('SandboxGuardProvider reroutes all outbound mail to SANDBOX_REDIRECT_EMAIL in sandbox mode', async () => {
  const captured: SendEmailParams[] = [];
  const fakeProvider: EmailProvider = {
    name: 'mock',
    async send(params) {
      captured.push(params);
      return { provider: 'mock', messageId: 'msg-1', sandboxRerouted: false };
    },
  };

  const guarded = new SandboxGuardProvider(fakeProvider, 'sandbox', 'qa-inbox@startup.local');
  const res = await guarded.send({
    from: { email: 'hello@startup.local', name: 'Startup' },
    to: { email: 'real-customer@gmail.com', name: 'Real Customer' },
    subject: 'Product Launch',
    html: '<p>Hi</p>',
    text: 'Hi',
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].to.email, 'qa-inbox@startup.local');
  assert.equal(captured[0].headers?.['X-Original-To'], 'real-customer@gmail.com');
  assert.equal(captured[0].headers?.['X-Email-Mode'], 'sandbox');
  assert.match(captured[0].subject, /^\[SANDBOX -> real-customer@gmail\.com\] Product Launch$/);
  assert.equal(res.sandboxRerouted, true);
  assert.equal(res.sandboxTarget, 'qa-inbox@startup.local');
});

test('loadEnv blocks unsafe sandbox configuration with external provider and no redirect inbox', () => {
  assert.throws(
    () =>
      loadEnv({
        EMAIL_MODE: 'sandbox',
        EMAIL_PROVIDER: 'brevo',
        REST_API_KEY: 'xkeysib-123',
      }),
    /Unsafe sandbox configuration/
  );
});

test('buildSafeJobId produces deterministic BullMQ-safe job IDs without colons', () => {
  const id1 = buildSafeJobId('camp_1', 'Alice@Example.com');
  const id2 = buildSafeJobId('camp_1', 'alice@example.com');
  assert.equal(id1, id2);
  assert.equal(id1.includes(':'), false);
});

test('P0-1: SandboxGuardProvider hard-fails non-retryably when sandbox mode lacks redirectEmail on external provider', async () => {
  let called = false;
  const externalProvider: EmailProvider = {
    name: 'resend',
    async send() {
      called = true;
      return { provider: 'resend', messageId: 'm-1', sandboxRerouted: false };
    },
  };

  const guarded = new SandboxGuardProvider(externalProvider, async () => 'sandbox', undefined, false);
  await assert.rejects(
    () =>
      guarded.send({
        from: { email: 'hello@startup.local', name: 'Startup' },
        to: { email: 'customer@example.com' },
        subject: 'Live check',
        html: '<p>Hi</p>',
        text: 'Hi',
      }),
    (err: unknown) => {
      assert.ok(err instanceof ProviderError);
      assert.equal(err.retryable, false);
      return true;
    }
  );
  assert.equal(called, false);
});

test('P0-1: assertSafeEmailMode, updateEmailMode & updateDeliveryPolicy reject runtime sandbox toggle without SANDBOX_REDIRECT_EMAIL', async () => {
  const unsafeConfig = {
    EMAIL_PROVIDER: 'resend' as const,
    SMTP_HOST: 'localhost',
    SANDBOX_REDIRECT_EMAIL: undefined,
  };

  assert.throws(() => assertSafeEmailMode('sandbox', unsafeConfig), /Cannot enable sandbox mode/);

  await assert.rejects(
    () => updateEmailMode('sandbox', unsafeConfig),
    /Cannot enable sandbox mode/
  );

  await assert.rejects(
    () =>
      updateDeliveryPolicy(
        {
          fromEmail: 'hello@example.com',
          perSecond: 2,
          perHour: 50,
          perDay: 300,
          emailMode: 'sandbox',
        },
        unsafeConfig
      ),
    /Cannot enable sandbox mode/
  );
});

test('P0-2: buildInfobipNotifyUrl omits ?secret= query parameter to prevent credential leakage', () => {
  const envWithSecret = loadEnv({
    APP_BASE_URL: 'https://mail.example.com',
    WEBHOOK_SECRET: 'super-secret-webhook-token',
    EMAIL_MODE: 'production',
    EMAIL_PROVIDER: 'infobip',
    REST_API_KEY: 'test-key',
    REST_API_BASE_URL: 'https://example.api.infobip.com',
  });
  const notifyUrl = buildInfobipNotifyUrl(envWithSecret);
  assert.equal(notifyUrl, 'https://mail.example.com/api/webhooks/email-events');
  assert.equal(notifyUrl?.includes('secret='), false);
});
