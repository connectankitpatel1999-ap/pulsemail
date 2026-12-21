import test from 'node:test';
import assert from 'node:assert/strict';
import { SendStatus } from '@prisma/client';
import {
  buildAnalyzeDashboardData,
  extractEmailDomain,
} from '../src/services/analyticsService';

test('extractEmailDomain parses display-name and plain email addresses cleanly', () => {
  assert.equal(extractEmailDomain('Northwind <contact@northwind-demo.com>', 'fallback@local.test'), 'northwind-demo.com');
  assert.equal(extractEmailDomain('alerts@mail.acme.io', 'fallback@local.test'), 'mail.acme.io');
  assert.equal(extractEmailDomain(null, 'hello@startup.local'), 'startup.local');
});

test('buildAnalyzeDashboardData marks previous comparison unavailable when prior window has zero sends', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const result = buildAnalyzeDashboardData({
    range: '7d',
    now,
    defaultFromEmail: 'contact@northwind-demo.com',
    sendLogs: [
      {
        id: 's1',
        campaignId: 'c1',
        campaignName: 'Launch',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'alice@example.com',
        fromEmail: 'contact@northwind-demo.com',
        status: SendStatus.SENT,
        providerMessageId: 'm1',
        cost: 0.07,
        currency: 'INR',
        sentAt: new Date('2026-12-07T08:00:00.000Z'),
        deliveredAt: new Date('2026-12-07T08:00:02.000Z'),
        createdAt: new Date('2026-12-07T08:00:00.000Z'),
      },
    ],
    providerCostLogs: [],
    webhookEvents: [
      {
        eventType: 'delivered',
        campaignId: 'c1',
        recipientEmail: 'alice@example.com',
        providerMessageId: 'm1',
        eventAt: new Date('2026-12-07T08:00:02.000Z'),
        createdAt: new Date('2026-12-07T08:00:02.000Z'),
      },
      {
        eventType: 'opened',
        campaignId: 'c1',
        recipientEmail: 'alice@example.com',
        providerMessageId: 'm1',
        eventAt: new Date('2026-12-07T08:05:00.000Z'),
        createdAt: new Date('2026-12-07T08:05:00.000Z'),
      },
      {
        eventType: 'clicked',
        campaignId: 'c1',
        recipientEmail: 'alice@example.com',
        providerMessageId: 'm1',
        eventAt: new Date('2026-12-07T08:06:00.000Z'),
        createdAt: new Date('2026-12-07T08:06:00.000Z'),
      },
      {
        eventType: 'clicked',
        campaignId: 'c1',
        recipientEmail: 'alice@example.com',
        providerMessageId: 'm1',
        eventAt: new Date('2026-12-07T08:07:00.000Z'),
        createdAt: new Date('2026-12-07T08:07:00.000Z'),
      },
    ],
    extras: {
      totalContacts: 10,
      globalSuppressed: 1,
      campaignSuppressed: 0,
      recentSuppressed: 1,
      accountBalance: { balance: 6991.66, currency: 'INR', syncedAt: now.toISOString() },
    },
  });

  assert.equal(result.kpis.totalSent.value, 1);
  assert.equal(result.kpis.totalAccepted.value, 1);
  assert.equal(result.kpis.deliveryRate.value, 100);
  assert.equal(result.kpis.openRate.value, 100);
  assert.equal(result.kpis.clickRate.value, 100);
  assert.equal(result.kpis.totalSent.hasPreviousData, false);
  assert.equal(result.kpis.totalSent.previous, null);
  assert.equal(result.kpis.deliveryRate.direction, null);
  assert.equal(result.performanceTable.totals.uniqueClicks, 1);
  assert.equal(result.performanceTable.totals.totalClicks, 2);
});

test('buildAnalyzeDashboardData computes previous-period trends, domain breakdown, bounce types, and campaign filters', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const curTs = new Date('2026-12-06T12:00:00.000Z');
  const prevTs = new Date('2026-11-25T12:00:00.000Z');

  const input = {
    range: '7d' as const,
    now,
    defaultFromEmail: 'contact@northwind-demo.com',
    sendLogs: [
      // Current window: Campaign 1 (northwind-demo.com) - 2 sent, 1 delivered, 1 soft bounce
      {
        id: 'cur-1',
        campaignId: 'c1',
        campaignName: 'December Promo',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'a@test.com',
        fromEmail: 'contact@northwind-demo.com',
        status: SendStatus.SENT,
        providerMessageId: 'mc-1',
        cost: 0.07,
        currency: 'INR',
        sentAt: curTs,
        deliveredAt: curTs,
        createdAt: curTs,
      },
      {
        id: 'cur-2',
        campaignId: 'c1',
        campaignName: 'December Promo',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'b@test.com',
        fromEmail: 'contact@northwind-demo.com',
        status: SendStatus.SENT,
        providerMessageId: 'mc-2',
        cost: 0.07,
        currency: 'INR',
        sentAt: curTs,
        deliveredAt: null,
        createdAt: curTs,
      },
      // Current window: Campaign 2 (mail.partner.io) - 1 sent & delivered + complained
      {
        id: 'cur-3',
        campaignId: 'c2',
        campaignName: 'Partner Digest',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'c@test.com',
        fromEmail: 'news@mail.partner.io',
        status: SendStatus.COMPLAINED,
        providerMessageId: 'mc-3',
        cost: 0.07,
        currency: 'INR',
        sentAt: curTs,
        deliveredAt: curTs,
        createdAt: curTs,
      },
      // Previous window (in [now-14d, now-7d)): 2 sent, 2 delivered, 1 unsub
      {
        id: 'prev-1',
        campaignId: 'c1',
        campaignName: 'December Promo',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'p1@test.com',
        fromEmail: 'contact@northwind-demo.com',
        status: SendStatus.SENT,
        providerMessageId: 'mp-1',
        cost: 0.07,
        currency: 'INR',
        sentAt: prevTs,
        deliveredAt: prevTs,
        createdAt: prevTs,
      },
      {
        id: 'prev-2',
        campaignId: 'c1',
        campaignName: 'December Promo',
        campaignStatus: 'COMPLETED',
        recipientEmail: 'p2@test.com',
        fromEmail: 'contact@northwind-demo.com',
        status: SendStatus.SENT,
        providerMessageId: 'mp-2',
        cost: 0.07,
        currency: 'INR',
        sentAt: prevTs,
        deliveredAt: prevTs,
        createdAt: prevTs,
      },
    ],
    providerCostLogs: [
      // Unmatched rejected direct API log (hard bounce)
      {
        messageId: 'direct-rej-1',
        recipientEmail: 'blocked@test.com',
        fromEmail: 'contact@northwind-demo.com',
        statusGroup: 'REJECTED',
        statusName: 'REJECTED_DESTINATION_BLOCKLISTED',
        errorName: 'EC_DESTINATION_BLOCKLISTED',
        cost: 0,
        currency: 'INR',
        sentAt: curTs,
        doneAt: curTs,
        syncedAt: curTs,
        campaignId: null,
      },
    ],
    webhookEvents: [
      {
        eventType: 'soft_bounce',
        campaignId: 'c1',
        recipientEmail: 'b@test.com',
        providerMessageId: 'mc-2',
        eventAt: curTs,
        createdAt: curTs,
      },
      {
        eventType: 'opened',
        campaignId: 'c1',
        recipientEmail: 'a@test.com',
        providerMessageId: 'mc-1',
        eventAt: curTs,
        createdAt: curTs,
      },
      {
        eventType: 'unsubscribed',
        campaignId: 'c1',
        recipientEmail: 'p2@test.com',
        providerMessageId: 'mp-2',
        eventAt: prevTs,
        createdAt: prevTs,
      },
    ],
    extras: {
      totalContacts: 50,
      globalSuppressed: 3,
      campaignSuppressed: 1,
      recentSuppressed: 2,
      accountBalance: null,
    },
  };

  const globalRes = buildAnalyzeDashboardData(input);
  // Global current: 3 campaign sent + 1 direct API sent = 4 totalSent; direct-rej-1 excluded from accepted -> 3 totalAccepted
  assert.equal(globalRes.kpis.totalSent.value, 4);
  assert.equal(globalRes.kpis.totalAccepted.value, 3);
  assert.equal(globalRes.kpis.totalSent.previous, 2);
  assert.equal(globalRes.kpis.totalSent.deltaPercent, 100);
  assert.equal(globalRes.kpis.totalSent.direction, 'up');
  assert.equal(globalRes.kpis.totalSent.sentiment, 'positive');

  // Standardized Delivery Rate: 2 delivered / 4 sent = 50% vs prev 2/2 = 100%
  assert.equal(globalRes.kpis.deliveryRate.value, 50);
  assert.equal(globalRes.kpis.deliveryRate.previous, 100);
  assert.equal(globalRes.kpis.deliveryRate.direction, 'down');
  assert.equal(globalRes.kpis.deliveryRate.sentiment, 'negative');

  // Unsubscribe Rate decreased from 50% (1/2) to 0% -> positive sentiment!
  assert.equal(globalRes.kpis.unsubscribeRate.value, 0);
  assert.equal(globalRes.kpis.unsubscribeRate.previous, 50);
  assert.equal(globalRes.kpis.unsubscribeRate.sentiment, 'positive');

  // Complaint Rate increased from 0% to 50% (1/2 delivered) -> negative sentiment!
  assert.equal(globalRes.kpis.complaintRate.value, 50);
  assert.equal(globalRes.kpis.complaintRate.previous, 0);
  assert.equal(globalRes.kpis.complaintRate.sentiment, 'negative');

  // Performance Table totals (all 10 metrics)
  assert.equal(globalRes.performanceTable.totals.totalSent, 4);
  assert.equal(globalRes.performanceTable.totals.delivered, 2);
  assert.equal(globalRes.performanceTable.totals.softBounced, 1);
  assert.equal(globalRes.performanceTable.totals.hardBounced, 1);
  assert.equal(globalRes.performanceTable.totals.bounced, 2);
  assert.equal(globalRes.performanceTable.totals.uniqueOpens, 1);
  assert.equal(globalRes.performanceTable.totals.spamComplaints, 1);

  // Sender Domains: northwind-demo.com & mail.partner.io
  assert.equal(globalRes.senderDomains.length, 2);
  assert.equal(globalRes.senderDomains[0].domain, 'northwind-demo.com');
  assert.equal(globalRes.senderDomains[0].totalSent, 3);
  assert.equal(globalRes.senderDomains[1].domain, 'mail.partner.io');
  assert.equal(globalRes.senderDomains[1].spamComplaints, 1);

  // Campaign-filtered view excludes c2 and excludes unmatched direct API logs
  const c1Res = buildAnalyzeDashboardData({ ...input, campaignId: 'c1' });
  assert.equal(c1Res.kpis.totalSent.value, 2);
  assert.equal(c1Res.performanceTable.rows.length, 1);
  assert.equal(c1Res.senderDomains.length, 1);
  assert.equal(c1Res.performanceTable.totals.spamComplaints, 0);
});
