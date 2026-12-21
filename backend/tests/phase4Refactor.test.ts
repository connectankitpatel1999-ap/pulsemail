import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AutomationStatus, UserRole } from '@prisma/client';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { signAuthToken } from '../src/middleware/auth';
import * as factory from '../src/providers/factory';
import { SmtpEmailProvider } from '../src/providers/smtp.provider';
import { invalidateDeliveryPolicyCache, updateDeliveryPolicy } from '../src/services/deliveryPolicy';
import { invalidateSystemSettingsCache } from '../src/services/systemSettings';
import {
  AI_TEMPLATE_PRESETS,
  EMAIL_FORMATS,
  EMAIL_TONES,
  VISUAL_THEMES,
  WRITING_STYLES,
} from '../../frontend/src/lib/templateOptions';

test('Phase 4 Send Test HTTP Endpoint: sends single sandboxed test email and preserves template options', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const sentPayloads: Array<{ to: string; subject: string; html: string }> = [];
  const origSettingFindMany = prisma.systemSetting.findMany;
  const origTemplateFindUnique = prisma.template.findUnique;
  const origRunFindUnique = prisma.automationRun.findUnique;
  const origProviderGetter = factory.getRuntimeEmailProvider;

  (prisma.systemSetting as unknown as Record<string, unknown>).findMany = async () => [
    { key: 'EMAIL_PROVIDER', value: 'smtp', encrypted: false },
    { key: 'SMTP_HOST', value: 'localhost', encrypted: false },
    { key: 'SMTP_PORT', value: '1025', encrypted: false },
    { key: 'EMAIL_MODE', value: 'sandbox', encrypted: false },
    { key: 'SANDBOX_REDIRECT_EMAIL', value: 'qa-sandbox@northwind.local', encrypted: false },
    { key: 'EMAIL_FROM_EMAIL', value: 'noreply@northwind.local', encrypted: false },
    { key: 'EMAIL_FROM_NAME', value: 'Northwind Global', encrypted: false },
  ];

  (prisma.template as unknown as Record<string, unknown>).findUnique = async ({
    where,
  }: {
    where: { id: string };
  }) =>
    where.id === 'tpl-p4'
      ? {
          id: 'tpl-p4',
          name: 'Q4 Outreach',
          subject: 'Hi {{first_name}} at {{company}}',
          htmlBody: '<p>Hello {{first_name}}, welcome to {{company}}.</p>',
          textBody: 'Hello {{first_name}}, welcome to {{company}}.',
          preheader: 'Quick intro',
          attachments: [],
          variables: ['first_name', 'company'],
        }
      : null;

  (prisma.automationRun as unknown as Record<string, unknown>).findUnique = async ({
    where,
  }: {
    where: { id: string };
  }) =>
    where.id === 'run-p4'
      ? {
          id: 'run-p4',
          name: 'Prepared Run',
          status: AutomationStatus.AWAITING_APPROVAL,
          previewData: {
            rawSubject: 'Draft Subject for {{first_name}}',
            rawHtmlBody: '<p>Run draft HTML for {{first_name}}</p>',
            rawTextBody: 'Run draft text',
            attachments: [],
          },
        }
      : null;

  const origProviderSend = SmtpEmailProvider.prototype.send;
  (SmtpEmailProvider.prototype as unknown as Record<string, unknown>).send = async function (
    params: { to: { email: string }; subject: string; html: string }
  ) {
    sentPayloads.push({ to: params.to.email, subject: params.subject, html: params.html });
    return {
      provider: 'smtp',
      messageId: 'msg-test-123',
      sandboxRerouted: false,
    };
  };
  void origProviderSend;

  invalidateSystemSettingsCache();
  invalidateDeliveryPolicyCache();
  await updateDeliveryPolicy(
    {
      fromEmail: 'noreply@northwind.local',
      perSecond: 2,
      perHour: 50,
      perDay: 300,
      emailMode: 'sandbox',
    },
    {
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'localhost',
      SANDBOX_REDIRECT_EMAIL: 'qa-sandbox@northwind.local',
    }
  );

  const memberToken = signAuthToken({
    id: 'user-member-p4',
    email: 'member@northwind.local',
    name: 'Member User',
    role: UserRole.MEMBER,
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Send Test from Template (Member role allowed; routes safely via Sandbox)
    const res1 = await fetch(`${baseUrl}/api/automation/send-test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${memberToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        templateId: 'tpl-p4',
        recipientEmail: 'tester@example.com',
        variableValues: { first_name: 'Aria', company: 'DemoCo' },
      }),
    });
    if (res1.status !== 200) {
      throw new Error(`Expected 200, got ${res1.status}: ${await res1.text()}`);
    }
    const body1 = (await res1.json()) as {
      ok: boolean;
      sandboxRerouted: boolean;
      deliveredTo: string;
      messageId: string;
    };
    assert.equal(body1.ok, true);
    assert.equal(body1.sandboxRerouted, true);
    assert.equal(body1.deliveredTo, 'qa-sandbox@northwind.local');
    assert.equal(sentPayloads.length, 1);
    assert.match(sentPayloads[0].subject, /\[SANDBOX -> tester@example\.com\] \[TEST\]/);
    assert.match(sentPayloads[0].html, /Aria/);

    // 2. Send Test from Prepared AutomationRun
    const res2 = await fetch(`${baseUrl}/api/automation/send-test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${memberToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ runId: 'run-p4' }),
    });
    assert.equal(res2.status, 200);
    assert.equal(sentPayloads.length, 2);
    assert.match(sentPayloads[1].html, /Run draft HTML/);

    // 3. Reject incomplete template
    const res3 = await fetch(`${baseUrl}/api/automation/send-test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${memberToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ recipientEmail: 'tester@example.com' }),
    });
    assert.equal(res3.status, 400);

    // 4. Verify EMBEDDED_WORKER & legacy template options intact
    assert.equal(typeof env.EMBEDDED_WORKER, 'boolean');
    assert.equal(AI_TEMPLATE_PRESETS.length, 4);
    assert.equal(EMAIL_FORMATS.length, 12);
    assert.equal(EMAIL_TONES.length, 10);
    assert.equal(WRITING_STYLES.length, 6);
    assert.equal(VISUAL_THEMES.length, 6);
  } finally {
    (prisma.systemSetting as unknown as Record<string, unknown>).findMany = origSettingFindMany;
    (prisma.template as unknown as Record<string, unknown>).findUnique = origTemplateFindUnique;
    (prisma.automationRun as unknown as Record<string, unknown>).findUnique = origRunFindUnique;
    (SmtpEmailProvider.prototype as unknown as Record<string, unknown>).send = origProviderSend;
    void origProviderGetter;
    invalidateSystemSettingsCache();
    invalidateDeliveryPolicyCache();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
