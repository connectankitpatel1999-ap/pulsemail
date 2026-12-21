import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AutomationStatus, UserRole } from '@prisma/client';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { signAuthToken } from '../src/middleware/auth';
import {
  assertNoForbiddenSettingKeys,
  BUILTIN_BRAND_THEMES,
  decryptSecretValue,
  encryptSecretValue,
  invalidateSystemSettingsCache,
  maskSecretValue,
  resolveOperationalEnvFromRows,
} from '../src/services/systemSettings';
import { canApproveRunStatus } from '../src/services/automationEngine';
import {
  computeEstimatedCost,
  mapPipelineToPlainStatus,
} from '../../frontend/src/features/automation/automationWizardHelpers';
import type { AutomationRun } from '../../frontend/src/types';

test('Phase 3 Encryption & Masking: provider secrets use AES-256-GCM at rest and mask on read', () => {
  const masterKey = 'super-secret-master-key-for-testing-32ch';
  const plaintext = 'xkeysib-live-9876543210-secret-token-xyz9';

  const encrypted = encryptSecretValue(plaintext, masterKey);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.equal(encrypted.includes(plaintext), false);

  const decrypted = decryptSecretValue(encrypted, masterKey);
  assert.equal(decrypted, plaintext);

  // Wrong master key must fail authentication tag check
  assert.throws(() => decryptSecretValue(encrypted, 'different-wrong-master-key-1234567'));

  assert.equal(maskSecretValue(plaintext), '••••••••xyz9');
  assert.equal(maskSecretValue('short'), '••••••••');
  assert.equal(maskSecretValue(''), '');
});

test('Phase 3 .env Fallback & DB Override: empty DB settings cleanly fall back to .env values', () => {
  const baseEnv = loadEnv({
    NODE_ENV: 'test',
    EMAIL_MODE: 'sandbox',
    SANDBOX_REDIRECT_EMAIL: 'qa@northwind-demo.com',
    EMAIL_PROVIDER: 'smtp',
    SMTP_HOST: 'mail.env-fallback.local',
    SMTP_PORT: '2525',
    SMTP_PASS: 'env-smtp-secret-9999',
    RATE_LIMIT_PER_SECOND: '4',
    RATE_LIMIT_PER_HOUR: '120',
    RATE_LIMIT_PER_DAY: '900',
    EMAIL_COST_PER_EMAIL: '0.25',
    EMAIL_COST_CURRENCY: 'INR',
  });

  // 1. Empty DB -> pure .env fallback
  const fromEnv = resolveOperationalEnvFromRows([], baseEnv);
  assert.equal(fromEnv.appEnv.EMAIL_PROVIDER, 'smtp');
  assert.equal(fromEnv.appEnv.SMTP_HOST, 'mail.env-fallback.local');
  assert.equal(fromEnv.appEnv.SMTP_PORT, 2525);
  assert.equal(fromEnv.appEnv.SMTP_PASS, 'env-smtp-secret-9999');
  assert.equal(fromEnv.appEnv.RATE_LIMIT_PER_SECOND, 4);
  assert.equal(fromEnv.appEnv.RATE_LIMIT_PER_HOUR, 120);
  assert.equal(fromEnv.appEnv.RATE_LIMIT_PER_DAY, 900);
  assert.equal(fromEnv.sources.SMTP_HOST, 'env');
  assert.equal(fromEnv.secretMeta.smtpPass.source, 'env');
  assert.equal(fromEnv.secretMeta.smtpPass.masked, '••••••••9999');

  // 2. DB override on provider + encrypted REST API key preserves unset .env rate limits
  const masterKey = 'phase3-master-key-0123456789abcdef';
  const dbRows = [
    { key: 'EMAIL_PROVIDER', value: 'brevo', encrypted: false },
    {
      key: 'REST_API_KEY',
      value: encryptSecretValue('brevo-db-secret-key-5555', masterKey),
      encrypted: true,
    },
    { key: 'RATE_LIMIT_PER_HOUR', value: '250', encrypted: false },
  ];
  const merged = resolveOperationalEnvFromRows(dbRows, baseEnv, masterKey);
  assert.equal(merged.appEnv.EMAIL_PROVIDER, 'brevo');
  assert.equal(merged.appEnv.REST_API_KEY, 'brevo-db-secret-key-5555');
  assert.equal(merged.appEnv.RATE_LIMIT_PER_HOUR, 250);
  assert.equal(merged.appEnv.RATE_LIMIT_PER_DAY, 900); // still falls back to .env
  assert.equal(merged.sources.EMAIL_PROVIDER, 'database');
  assert.equal(merged.sources.RATE_LIMIT_PER_DAY, 'env');
  assert.equal(merged.secretMeta.restApiKey.masked, '••••••••5555');
  assert.equal(merged.secretMeta.restApiKey.source, 'database');

  // 3. Built-in Northwind Brand Themes always present
  assert.deepEqual(
    BUILTIN_BRAND_THEMES.map((t) => t.slug),
    ['northwind_brand', 'northwind_full_color', 'northwind_dark']
  );

  // 4. Reject .env-only security keys
  for (const forbidden of [
    'JWT_SECRET',
    'DATABASE_URL',
    'REDIS_URL',
    'EMBEDDED_WORKER',
    'SETTINGS_ENCRYPTION_KEY',
  ]) {
    assert.throws(() => assertNoForbiddenSettingKeys({ [forbidden]: 'bad' }));
  }
});

test('Phase 3 Cost Estimator & Pending Approval UI status helper', () => {
  const sandboxCost = computeEstimatedCost({
    recipientCount: 500,
    costPerEmail: 0.5,
    currency: 'INR',
    emailMode: 'sandbox',
  });
  assert.equal(sandboxCost.amount, 0);
  assert.equal(sandboxCost.isSandbox, true);
  assert.equal(sandboxCost.formatted, '₹0.00 (Sandbox)');

  const liveCost = computeEstimatedCost({
    recipientCount: 50,
    costPerEmail: 0.25,
    currency: 'USD',
    emailMode: 'production',
  });
  assert.equal(liveCost.amount, 12.5);
  assert.equal(liveCost.isSandbox, false);
  assert.equal(liveCost.formatted, '$12.50');

  assert.equal(canApproveRunStatus(AutomationStatus.AWAITING_APPROVAL), true);
  assert.equal(canApproveRunStatus(AutomationStatus.PENDING_APPROVAL), true);
  assert.equal(canApproveRunStatus(AutomationStatus.COMPLETED), false);

  const pendingRun = {
    status: 'PENDING_APPROVAL',
    approvalNote: 'Ready for Tuesday send',
    stepsState: [],
  } as unknown as AutomationRun;
  assert.equal(mapPipelineToPlainStatus(pendingRun).label, 'Pending admin approval');
});

test('Phase 3 HTTP Integration: Member Request Approval, 403 Enforcement, Admin Approve/Reject, & Masked DB Settings', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  // In-memory store backing mocked Prisma delegates for deterministic integration test
  const runStore = new Map<string, Record<string, unknown>>([
    [
      'run-p3-1',
      {
        id: 'run-p3-1',
        name: 'Member Outreach Batch',
        status: AutomationStatus.AWAITING_APPROVAL,
        currentStep: 'approval_gate',
        completedSteps: ['validate_recipients', 'prepare_list', 'prepare_template', 'prepare_campaign_preview'],
        inputPayload: { templateSource: 'existing' },
        stepsState: [
          {
            id: 'approval_gate',
            label: 'Approval Gate',
            status: 'waiting_approval',
            detail: 'Waiting',
            attempts: 1,
            updatedAt: new Date().toISOString(),
          },
        ],
        listId: 'list-1',
        templateId: 'tpl-1',
        campaignId: null, // tests clean state transition check before campaign dispatch
        previewData: { eligibleCount: 2, emailMode: 'sandbox', currency: 'INR', estimatedCost: 0 },
        summaryData: null,
        lastError: null,
        approvalRequestedAt: null,
        approvalRequestedById: null,
        approvalNote: null,
        rejectedAt: null,
        rejectedById: null,
        rejectionReason: null,
        approvedAt: null,
        completedAt: null,
        createdById: 'user-member-1',
        createdBy: { id: 'user-member-1', name: 'Member One', email: 'member@northwind.com', role: UserRole.MEMBER },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  ]);

  const settingStore = new Map<string, { key: string; value: string; encrypted: boolean; category: string }>();

  // Save originals to restore cleanly
  const origRunFindUnique = prisma.automationRun.findUnique;
  const origRunFindMany = prisma.automationRun.findMany;
  const origRunUpdate = prisma.automationRun.update;
  const origSettingFindMany = prisma.systemSetting.findMany;
  const origSettingUpsert = prisma.systemSetting.upsert;
  const origSettingDeleteMany = prisma.systemSetting.deleteMany;
  const origThemeFindMany = prisma.brandTheme.findMany;

  (prisma.automationRun as unknown as Record<string, unknown>).findUnique = async ({
    where,
  }: {
    where: { id: string };
  }) => runStore.get(where.id) ?? null;

  (prisma.automationRun as unknown as Record<string, unknown>).findMany = async ({
    where,
  }: {
    where?: { status?: AutomationStatus };
  }) =>
    Array.from(runStore.values()).filter((r) => !where?.status || r.status === where.status);

  (prisma.automationRun as unknown as Record<string, unknown>).update = async ({
    where,
    data,
  }: {
    where: { id: string };
    data: Record<string, unknown>;
  }) => {
    const existing = runStore.get(where.id)!;
    const updated = { ...existing, ...data, updatedAt: new Date() };
    runStore.set(where.id, updated);
    return updated;
  };

  (prisma.systemSetting as unknown as Record<string, unknown>).findMany = async () =>
    Array.from(settingStore.values());

  (prisma.systemSetting as unknown as Record<string, unknown>).upsert = async ({
    where,
    update,
    create,
  }: {
    where: { key: string };
    update: { value: string; encrypted: boolean; category: string };
    create: { key: string; value: string; encrypted: boolean; category: string };
  }) => {
    const row = settingStore.has(where.key)
      ? { key: where.key, ...update }
      : { key: create.key, value: create.value, encrypted: create.encrypted, category: create.category };
    settingStore.set(where.key, row);
    return row;
  };

  (prisma.systemSetting as unknown as Record<string, unknown>).deleteMany = async ({
    where,
  }: {
    where: { key: string | { in: string[] } };
  }) => {
    if (typeof where.key === 'string') {
      settingStore.delete(where.key);
    } else if (where.key?.in) {
      for (const k of where.key.in) settingStore.delete(k);
    }
    return { count: 1 };
  };

  (prisma.brandTheme as unknown as Record<string, unknown>).findMany = async () =>
    BUILTIN_BRAND_THEMES.map((t, i) => ({
      id: `theme-${i}`,
      ...t,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

  invalidateSystemSettingsCache();

  const memberToken = signAuthToken({
    id: 'user-member-1',
    email: 'member@northwind.com',
    name: 'Member One',
    role: UserRole.MEMBER,
  });

  const adminToken = signAuthToken({
    id: 'user-admin-1',
    email: 'admin@northwind.com',
    name: 'Admin One',
    role: UserRole.ADMIN,
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Member requests approval -> 200 PENDING_APPROVAL
    const reqRes = await fetch(`${baseUrl}/api/automation/runs/run-p3-1/request-approval`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Please review Q4 attachment' }),
    });
    assert.equal(reqRes.status, 200);
    const reqBody = (await reqRes.json()) as { run: { status: string; approvalNote: string } };
    assert.equal(reqBody.run.status, 'PENDING_APPROVAL');
    assert.equal(reqBody.run.approvalNote, 'Please review Q4 attachment');

    // 2. Member blocked (403) from approve, reject, pending-approvals, and admin settings
    for (const check of [
      { method: 'POST', path: '/api/automation/runs/run-p3-1/approve' },
      { method: 'POST', path: '/api/automation/runs/run-p3-1/reject', body: { reason: 'no' } },
      { method: 'GET', path: '/api/automation/pending-approvals' },
      { method: 'GET', path: '/api/admin/settings' },
      { method: 'PUT', path: '/api/admin/settings', body: { perSecond: 5 } },
    ]) {
      const r = await fetch(`${baseUrl}${check.path}`, {
        method: check.method,
        headers: {
          Authorization: `Bearer ${memberToken}`,
          ...(check.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(check.body ? { body: JSON.stringify(check.body) } : {}),
      });
      assert.equal(r.status, 403, `Expected 403 for MEMBER on ${check.method} ${check.path}`);
    }

    // 3. Admin sees run in pending-approvals queue
    const pendingRes = await fetch(`${baseUrl}/api/automation/pending-approvals`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(pendingRes.status, 200);
    const pendingData = (await pendingRes.json()) as { runs: Array<{ id: string }>; count: number };
    assert.equal(pendingData.count, 1);
    assert.equal(pendingData.runs[0].id, 'run-p3-1');

    // 4. Admin can reject with feedback note -> moves back to AWAITING_APPROVAL cleanly
    const rejectRes = await fetch(`${baseUrl}/api/automation/runs/run-p3-1/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Fix typo in pricing footer' }),
    });
    assert.equal(rejectRes.status, 200);
    const rejectBody = (await rejectRes.json()) as {
      run: { status: string; rejectionReason: string };
    };
    assert.equal(rejectBody.run.status, 'AWAITING_APPROVAL');
    assert.equal(rejectBody.run.rejectionReason, 'Fix typo in pricing footer');

    // 5. Member re-requests approval, and Admin approve route reaches dispatch logic (passes RBAC + PENDING_APPROVAL check; only stops at null campaignId in stub)
    await fetch(`${baseUrl}/api/automation/runs/run-p3-1/request-approval`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Fixed typo' }),
    });
    const approveAttempt = await fetch(`${baseUrl}/api/automation/runs/run-p3-1/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    // Stub run has campaignId: null so approveAndDispatchRun passes RBAC + PENDING_APPROVAL check and throws 400 MISSING_CAMPAIGN (not 403 or 409!)
    assert.equal(approveAttempt.status, 400);
    const approveErr = (await approveAttempt.json()) as { error: { code: string } };
    assert.equal(approveErr.error.code, 'MISSING_CAMPAIGN');

    // 6. Admin saves provider secret -> stored encrypted in DB, returned masked in GET/PUT
    const putSettingsRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        activeProvider: 'brevo',
        sandboxRedirectEmail: 'sandbox@northwind-demo.com',
        emailMode: 'sandbox',
        restApiKey: 'brevo-super-secret-value-7788',
        perSecond: 6,
      }),
    });
    assert.equal(putSettingsRes.status, 200);

    const dbSecretRow = settingStore.get('REST_API_KEY');
    assert.ok(dbSecretRow?.encrypted);
    assert.ok(dbSecretRow?.value.startsWith('enc:v1:'));
    assert.equal(dbSecretRow?.value.includes('brevo-super-secret-value-7788'), false);

    const getSettingsRes = await fetch(`${baseUrl}/api/admin/settings`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(getSettingsRes.status, 200);
    const getBody = (await getSettingsRes.json()) as {
      settings: {
        provider: {
          activeProvider: string;
          restApiKey: { configured: boolean; masked: string; source: string };
        };
      };
    };
    assert.equal(getBody.settings.provider.activeProvider, 'brevo');
    assert.equal(getBody.settings.provider.restApiKey.configured, true);
    assert.equal(getBody.settings.provider.restApiKey.masked, '••••••••7788');
    assert.equal(getBody.settings.provider.restApiKey.source, 'database');
    assert.equal(JSON.stringify(getBody).includes('brevo-super-secret-value-7788'), false);

    // 7. Forbidden .env-only keys rejected with 400
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ JWT_SECRET: 'hacked' }),
    });
    assert.equal(forbiddenRes.status, 400);
  } finally {
    (prisma.automationRun as unknown as Record<string, unknown>).findUnique = origRunFindUnique;
    (prisma.automationRun as unknown as Record<string, unknown>).findMany = origRunFindMany;
    (prisma.automationRun as unknown as Record<string, unknown>).update = origRunUpdate;
    (prisma.systemSetting as unknown as Record<string, unknown>).findMany = origSettingFindMany;
    (prisma.systemSetting as unknown as Record<string, unknown>).upsert = origSettingUpsert;
    (prisma.systemSetting as unknown as Record<string, unknown>).deleteMany = origSettingDeleteMany;
    (prisma.brandTheme as unknown as Record<string, unknown>).findMany = origThemeFindMany;
    invalidateSystemSettingsCache();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
