import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app';
import {
  buildDomainHighlights,
  buildListGrowthTrend,
  buildRankedCampaigns,
  computeDeliverabilityHealthScore,
  computeMonthlyBudgetPace,
  evaluateRisksAndOpportunities,
} from '../src/services/executiveAnalyticsService';
import {
  DEFAULT_EXECUTIVE_THRESHOLDS,
  resolveAnalyticsExecutiveConfigFromRows,
} from '../src/services/systemSettings';
import { buildAnalyzeDashboardData } from '../src/services/analyticsService';
import { SendStatus } from '@prisma/client';

test('computeDeliverabilityHealthScore returns null for zero-send and low-volume samples', () => {
  const zero = computeDeliverabilityHealthScore({
    totalSent: 0,
    bounced: 0,
    deliveryRate: 0,
    complaintRate: 0,
    openRate: 0,
    clickRate: 0,
    deliveryWebhookAvailable: false,
  });
  assert.equal(zero.score, null);
  assert.equal(zero.status, 'insufficient_data');
  assert.equal(zero.label, 'Insufficient data');

  const low = computeDeliverabilityHealthScore({
    totalSent: 5,
    bounced: 0,
    deliveryRate: 100,
    complaintRate: 0,
    openRate: 40,
    clickRate: 5,
    deliveryWebhookAvailable: true,
  });
  assert.equal(low.score, null);
  assert.equal(low.status, 'insufficient_data');
  assert.equal(low.sampleSize, 5);
});

test('computeDeliverabilityHealthScore applies exact 40/30/20/10 weights transparently', () => {
  const perfect = computeDeliverabilityHealthScore({
    totalSent: 100,
    bounced: 0,
    deliveryRate: 100,
    complaintRate: 0,
    openRate: 35,
    clickRate: 5,
    deliveryWebhookAvailable: true,
  });
  assert.equal(perfect.score, 100);
  assert.equal(perfect.status, 'excellent');
  assert.deepEqual(
    perfect.components.map((c) => c.weightPct),
    [40, 30, 20, 10]
  );
  assert.equal(perfect.components[0].weightedContribution, 40);
  assert.equal(perfect.components[1].weightedContribution, 30);
  assert.equal(perfect.components[2].weightedContribution, 20);
  assert.equal(perfect.components[3].weightedContribution, 10);

  // Degraded sample: delivery 80% (32), complaint 0.1% at threshold -> sub 50 (15), bounce 2% at threshold -> sub 50 (10), engagement 0 -> (0) => 57 ('watch')
  const watch = computeDeliverabilityHealthScore({
    totalSent: 100,
    bounced: 2,
    deliveryRate: 80,
    complaintRate: 0.1,
    openRate: 0,
    clickRate: 0,
    deliveryWebhookAvailable: true,
  });
  assert.equal(watch.score, 57);
  assert.equal(watch.status, 'watch');
});

test('evaluateRisksAndOpportunities generates deterministic risk & opportunity alerts from thresholds', () => {
  const now = new Date('2026-04-10T12:00:00.000Z');
  const sendLogs = [
    // Winning campaign c-win: 20 delivered, 12 opens (60%), 4 clicks (20%)
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `w-${i}`,
      campaignId: 'c-win',
      campaignName: 'VIP Launch',
      campaignStatus: 'COMPLETED',
      recipientEmail: `vip${i}@example.com`,
      fromEmail: 'hello@northwind.in',
      status: SendStatus.SENT,
      providerMessageId: `pw-${i}`,
      cost: 0.05,
      currency: 'INR',
      sentAt: new Date('2026-04-09T10:00:00.000Z'),
      deliveredAt: new Date('2026-04-09T10:00:05.000Z'),
      createdAt: new Date('2026-04-09T10:00:00.000Z'),
    })),
    // Flagged bounce campaign c-bad on domain bad.northwind.in: 10 sent, 4 bounced (40%)
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `b-${i}`,
      campaignId: 'c-bad',
      campaignName: 'Cold List',
      campaignStatus: 'COMPLETED',
      recipientEmail: `cold${i}@example.com`,
      fromEmail: 'sales@bad.northwind.in',
      status: i < 4 ? SendStatus.BOUNCED : SendStatus.SENT,
      providerMessageId: `pb-${i}`,
      cost: 0.05,
      currency: 'INR',
      sentAt: new Date('2026-04-09T11:00:00.000Z'),
      deliveredAt: i < 4 ? null : new Date('2026-04-09T11:00:05.000Z'),
      createdAt: new Date('2026-04-09T11:00:00.000Z'),
    })),
  ];

  const webhookEvents = [
    ...Array.from({ length: 20 }, (_, i) => ({
      eventType: 'delivered',
      campaignId: 'c-win',
      recipientEmail: `vip${i}@example.com`,
      providerMessageId: `pw-${i}`,
      eventAt: new Date('2026-04-09T10:00:05.000Z'),
      createdAt: new Date('2026-04-09T10:00:05.000Z'),
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      eventType: 'delivered',
      campaignId: 'c-bad',
      recipientEmail: `cold${i + 4}@example.com`,
      providerMessageId: `pb-${i + 4}`,
      eventAt: new Date('2026-04-09T11:00:05.000Z'),
      createdAt: new Date('2026-04-09T11:00:05.000Z'),
    })),
    ...Array.from({ length: 12 }, (_, i) => ({
      eventType: 'opened',
      campaignId: 'c-win',
      recipientEmail: `vip${i}@example.com`,
      providerMessageId: `pw-${i}`,
      eventAt: new Date('2026-04-09T10:15:00.000Z'),
      createdAt: new Date('2026-04-09T10:15:00.000Z'),
    })),
    // 1 spam complaint on c-bad => 1 / 26 = 3.85% > 0.1%
    {
      eventType: 'spam_complaint',
      campaignId: 'c-bad',
      recipientEmail: 'cold5@example.com',
      providerMessageId: 'pb-5',
      eventAt: new Date('2026-04-09T11:30:00.000Z'),
      createdAt: new Date('2026-04-09T11:30:00.000Z'),
    },
  ];

  const dashboard = buildAnalyzeDashboardData({
    range: '7d',
    now,
    defaultFromEmail: 'hello@northwind.in',
    sendLogs,
    providerCostLogs: [],
    webhookEvents,
    extras: {
      totalContacts: 100,
      globalSuppressed: 2,
      campaignSuppressed: 0,
      recentSuppressed: 1,
      accountBalance: null,
    },
  });

  const domains = buildDomainHighlights(dashboard.senderDomains, DEFAULT_EXECUTIVE_THRESHOLDS);
  const campaigns = buildRankedCampaigns(dashboard.performanceTable.rows);
  const alerts = evaluateRisksAndOpportunities({
    dashboard,
    rankedCampaigns: campaigns.topCampaigns,
    flaggedDomains: domains.flaggedDomains,
    breakerHealth: null,
    thresholds: DEFAULT_EXECUTIVE_THRESHOLDS,
  });

  assert.equal(domains.flaggedDomains.length, 1);
  assert.equal(domains.flaggedDomains[0].domain, 'bad.northwind.in');
  assert.equal(campaigns.topCampaigns[0].id, 'c-win');
  assert.equal(campaigns.bottomCampaigns[0].id, 'c-bad');

  assert.ok(alerts.some((a) => a.id === 'risk-complaint-rate'));
  assert.ok(alerts.some((a) => a.id === 'risk-bounce-rate'));
  assert.ok(alerts.some((a) => a.id === 'risk-delivery-rate'));
  assert.ok(alerts.some((a) => a.id === 'risk-domain-bad.northwind.in'));
  assert.ok(alerts.some((a) => a.id === 'opp-campaign-c-win'));
});

test('buildListGrowthTrend deduplicates cross-list contact emails and computes net growth', () => {
  const windowStart = new Date('2026-04-01T00:00:00.000Z');
  const windowEnd = new Date('2026-04-14T23:59:59.999Z');

  const growth = buildListGrowthTrend({
    windowStart,
    windowEnd,
    contacts: [
      { email: 'alice@example.com', createdAt: new Date('2026-04-02T10:00:00.000Z') },
      // Same email added to another list later should be deduplicated
      { email: 'ALICE@example.com', createdAt: new Date('2026-04-09T10:00:00.000Z') },
      { email: 'bob@example.com', createdAt: new Date('2026-04-09T11:00:00.000Z') },
    ],
    suppressions: [{ createdAt: new Date('2026-04-09T12:00:00.000Z') }],
  });

  assert.equal(growth.available, true);
  assert.equal(growth.totals.newContacts, 2);
  assert.equal(growth.totals.newSuppressions, 1);
  assert.equal(growth.totals.netGrowth, 1);
  assert.ok(growth.weeklySeries.length >= 2);
});

test('computeMonthlyBudgetPace omits budget when unconfigured and computes pace when configured', () => {
  const omitted = computeMonthlyBudgetPace({
    monthlyBudget: null,
    currentMonthSpend: 250,
    currency: 'INR',
    now: new Date('2026-04-15T12:00:00.000Z'),
  });
  assert.equal(omitted, null);

  const configured = computeMonthlyBudgetPace({
    monthlyBudget: 1000,
    currentMonthSpend: 450,
    currency: 'INR',
    now: new Date('2026-04-15T12:00:00.000Z'),
  });
  assert.ok(configured);
  assert.equal(configured.monthlyBudget, 1000);
  assert.equal(configured.pacePct, 45);
  assert.equal(configured.daysElapsed, 15);
  assert.equal(configured.daysInMonth, 30);
  assert.equal(configured.projectedMonthSpend, 900);
  assert.equal(configured.status, 'on_track');

  const config = resolveAnalyticsExecutiveConfigFromRows([
    { key: 'MONTHLY_EMAIL_BUDGET', value: '5000', encrypted: false },
    { key: 'ALERT_COMPLAINT_RATE_PCT', value: '0.2', encrypted: false },
  ]);
  assert.equal(config.monthlyBudget, 5000);
  assert.equal(config.thresholds.maxComplaintRatePct, 0.2);
  assert.equal(config.thresholds.maxBounceRatePct, 2);
});

test('Express app mounts /api/reports/executive-summary and /api/reports/analytics without 404', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Both routes use requireAuth, so unauthenticated calls return 401 (never 404 ROUTE_NOT_FOUND)
    const [execRes, analyticsRes] = await Promise.all([
      fetch(`${baseUrl}/api/reports/executive-summary?range=30d`),
      fetch(`${baseUrl}/api/reports/analytics?range=30d`),
    ]);
    assert.equal(execRes.status, 401);
    assert.equal(analyticsRes.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
