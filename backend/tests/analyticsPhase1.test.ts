import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyzeDashboardData,
  computeStandardizedRates,
  resolveAnalyticsWindow,
} from '../src/services/analyticsService';
import {
  buildAnalyticsPath,
  resolveAnalyticsRoute,
} from '../../frontend/src/features/analytics/analyticsRoutes';

test('computeStandardizedRates uses Delivered/Sent and Opened|Clicked/Delivered when webhook data exists', () => {
  const res = computeStandardizedRates({
    totalSent: 100,
    totalAccepted: 95,
    delivered: 80,
    uniqueOpens: 40,
    uniqueClicks: 10,
    unsubscribes: 2,
    spamComplaints: 1,
  });

  assert.equal(res.deliveryRate, 80); // 80 / 100
  assert.equal(res.deliveryDenominator, 100);
  assert.equal(res.openRate, 50); // 40 / 80
  assert.equal(res.clickRate, 12.5); // 10 / 80
  assert.equal(res.unsubscribeRate, 2.5); // 2 / 80
  assert.equal(res.complaintRate, 1.25); // 1 / 80
  assert.equal(res.engagementDenominator, 80);
  assert.equal(res.deliveryWebhookAvailable, true);
  assert.equal(res.usesAcceptedFallback, false);
  assert.equal(res.engagementDenominatorSource, 'delivered');
  assert.equal(res.fallbackReason, null);
});

test('computeStandardizedRates surfaces explicit fallback flags when delivery webhook tracking is unavailable', () => {
  const acceptedFallback = computeStandardizedRates({
    totalSent: 100,
    totalAccepted: 80,
    delivered: 0,
    uniqueOpens: 20,
    uniqueClicks: 4,
    unsubscribes: 1,
    spamComplaints: 0,
  });

  assert.equal(acceptedFallback.deliveryRate, 0);
  assert.equal(acceptedFallback.deliveryWebhookAvailable, false);
  assert.equal(acceptedFallback.usesAcceptedFallback, true);
  assert.equal(acceptedFallback.engagementDenominatorSource, 'accepted_fallback');
  assert.equal(acceptedFallback.engagementDenominator, 80);
  assert.equal(acceptedFallback.openRate, 25); // 20 / 80 accepted
  assert.equal(acceptedFallback.clickRate, 5); // 4 / 80 accepted
  assert.ok(acceptedFallback.fallbackReason?.includes('Accepted sends'));

  const sentFallback = computeStandardizedRates({
    totalSent: 50,
    totalAccepted: 0,
    delivered: 0,
    uniqueOpens: 10,
    uniqueClicks: 5,
    unsubscribes: 0,
    spamComplaints: 0,
  });

  assert.equal(sentFallback.usesAcceptedFallback, true);
  assert.equal(sentFallback.engagementDenominatorSource, 'sent_fallback');
  assert.equal(sentFallback.openRate, 20); // 10 / 50 sent
  assert.equal(sentFallback.clickRate, 10); // 5 / 50 sent
  assert.ok(sentFallback.fallbackReason?.includes('Sent sends'));
});

test('resolveAnalyticsWindow supports custom date range filtering and rejects inverted ranges', () => {
  const now = new Date('2026-04-10T12:00:00.000Z');
  const from = new Date('2026-04-01T00:00:00.000Z');
  const to = new Date('2026-04-06T00:00:00.000Z');

  const resolved = resolveAnalyticsWindow({
    range: 'custom',
    from,
    to,
    now,
  });

  assert.equal(resolved.windowStart.toISOString(), from.toISOString());
  assert.equal(resolved.windowEnd.toISOString(), to.toISOString());
  assert.equal(resolved.bucketUnit, 'day');
  assert.equal(resolved.prevEnd.toISOString(), from.toISOString());
  assert.equal(
    resolved.prevStart.toISOString(),
    new Date('2026-03-27T00:00:00.000Z').toISOString()
  );

  // Short custom range <= 48h switches to hourly buckets
  const hourly = resolveAnalyticsWindow({
    range: 'custom',
    from: new Date('2026-04-10T00:00:00.000Z'),
    to: new Date('2026-04-10T12:00:00.000Z'),
    now,
  });
  assert.equal(hourly.bucketUnit, 'hour');

  assert.throws(() => {
    resolveAnalyticsWindow({
      range: 'custom',
      from: to,
      to: from,
      now,
    });
  });
});

test('buildAnalyzeDashboardData exposes dataQuality fallback metadata, freshness, and formula annotations', () => {
  const now = new Date('2026-04-10T12:00:00.000Z');
  const lastSyncedAt = new Date('2026-04-10T11:45:00.000Z');

  const payload = buildAnalyzeDashboardData({
    range: 'custom',
    from: new Date('2026-04-08T00:00:00.000Z'),
    to: now,
    now,
    defaultFromEmail: 'hello@northwind.in',
    sendLogs: [
      {
        id: 'log-1',
        campaignId: 'camp-1',
        campaignName: 'Spring Launch',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'alice@example.com',
        fromEmail: 'hello@northwind.in',
        status: 'SENT', // Accepted, but no DELIVERED webhook yet
        providerMessageId: 'pm-1',
        cost: 0.05,
        currency: 'INR',
        sentAt: new Date('2026-04-09T10:00:00.000Z'),
        deliveredAt: null,
        createdAt: new Date('2026-04-09T10:00:00.000Z'),
      },
      {
        id: 'log-2',
        campaignId: 'camp-1',
        campaignName: 'Spring Launch',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'bob@example.com',
        fromEmail: 'hello@northwind.in',
        status: 'SENT',
        providerMessageId: 'pm-2',
        cost: 0.05,
        currency: 'INR',
        sentAt: new Date('2026-04-09T10:05:00.000Z'),
        deliveredAt: null,
        createdAt: new Date('2026-04-09T10:05:00.000Z'),
      },
    ],
    webhookEvents: [
      {
        eventType: 'opened',
        campaignId: 'camp-1',
        recipientEmail: 'alice@example.com',
        providerMessageId: 'pm-1',
        eventAt: new Date('2026-04-09T10:30:00.000Z'),
        createdAt: new Date('2026-04-09T10:30:00.000Z'),
      },
    ],
    providerCostLogs: [],
    extras: {
      totalContacts: 100,
      globalSuppressed: 2,
      campaignSuppressed: 0,
      recentSuppressed: 1,
      accountBalance: null,
      lastSyncedAt: lastSyncedAt.toISOString(),
    },
  });

  assert.equal(payload.range, 'custom');
  assert.equal(payload.freshness.lastSyncedAt, lastSyncedAt.toISOString());
  assert.ok(Date.parse(payload.freshness.computedAt) > 0);
  assert.equal(payload.dataQuality.deliveryWebhookAvailable, false);
  assert.equal(payload.dataQuality.usesAcceptedFallback, true);
  assert.equal(payload.dataQuality.engagementDenominator, 'accepted_fallback');
  assert.equal(payload.kpis.openRate.value, 50); // 1 open / 2 accepted fallback
  assert.equal(payload.kpis.openRate.usesFallbackDenominator, true);
  assert.ok(payload.kpis.deliveryRate.formula?.includes('Delivered ÷ Sent'));
  assert.equal(payload.senderDomains[0].usesAcceptedFallback, true);
  assert.equal(payload.performanceTable.rows[0].totalAccepted, 2);
});

test('legacy dashboard and analyze routes resolve cleanly to canonical analytics tabs', () => {
  assert.deepEqual(resolveAnalyticsRoute('/dashboard'), {
    tab: 'overview',
    wasLegacyPath: true,
    canonicalPath: '/analytics',
  });
  assert.deepEqual(resolveAnalyticsRoute('/analyze'), {
    tab: 'overview',
    wasLegacyPath: true,
    canonicalPath: '/analytics',
  });
  assert.deepEqual(resolveAnalyticsRoute('/analyze/campaigns'), {
    tab: 'campaigns',
    wasLegacyPath: true,
    canonicalPath: '/analytics?tab=campaigns',
  });
  assert.deepEqual(resolveAnalyticsRoute('/analyze/domains'), {
    tab: 'domains',
    wasLegacyPath: true,
    canonicalPath: '/analytics?tab=domains',
  });
  assert.deepEqual(resolveAnalyticsRoute('/analyze/logs', '?campaignId=abc'), {
    tab: 'logs',
    wasLegacyPath: true,
    canonicalPath: '/analytics?campaignId=abc&tab=logs',
  });
  assert.deepEqual(resolveAnalyticsRoute('/analytics', '?tab=domains'), {
    tab: 'domains',
    wasLegacyPath: false,
    canonicalPath: '/analytics?tab=domains',
  });
  assert.equal(buildAnalyticsPath('logs'), '/analytics?tab=logs');
  assert.equal(buildAnalyticsPath('overview', '?tab=logs'), '/analytics');
});
