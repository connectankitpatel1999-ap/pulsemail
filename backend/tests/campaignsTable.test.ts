import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enrichCampaignRows,
  filterAndSortCampaignRows,
  paginateCampaignRows,
} from '../../frontend/src/features/analytics/campaignsTableHelpers';

test('campaignsTableHelpers enriches dates, scales 0-100%, defaults to most recent, filters, and paginates 10/25/50', () => {
  const perfRows = Array.from({ length: 12 }, (_, idx) => ({
    id: `c-${idx + 1}`,
    name: idx === 0 ? 'December VIP Promo' : `Campaign ${idx + 1}`,
    status: 'COMPLETED',
    isDirectApi: false,
    totalSent: idx === 0 ? 10 : 20,
    totalAccepted: idx === 0 ? 10 : 20,
    delivered: idx === 0 ? 10 : 18,
    bounced: idx === 1 ? 2 : 0,
    softBounced: idx === 1 ? 1 : 0,
    hardBounced: idx === 1 ? 1 : 0,
    uniqueOpens: idx === 0 ? 5 : 0,
    uniqueClicks: idx === 0 ? 2 : 0,
    totalClicks: idx === 0 ? 3 : 0,
    unsubscribes: idx === 2 ? 1 : 0,
    spamComplaints: idx === 1 ? 1 : 0,
    cost: 1.25,
    currency: 'INR',
  }));

  const campaignsMeta = Array.from({ length: 13 }, (_, idx) => ({
    id: `c-${idx + 1}`,
    name: idx === 0 ? 'December VIP Promo' : idx === 12 ? 'Upcoming Draft' : `Campaign ${idx + 1}`,
    status: idx === 12 ? 'DRAFT' : 'COMPLETED',
    completedAt: idx === 12 ? null : new Date(Date.UTC(2026, 11, idx + 1)).toISOString(),
    createdAt: new Date(Date.UTC(2026, 11, idx + 1)).toISOString(),
  }));

  const enriched = enrichCampaignRows(perfRows, campaignsMeta, 'INR');
  assert.equal(enriched.length, 13); // 12 completed + 1 Draft included

  const c1 = enriched.find((r) => r.id === 'c-1')!;
  assert.equal(c1.deliveryPct, 100);
  assert.equal(c1.openPct, 50);
  assert.equal(c1.clickPct, 20);
  assert.equal(c1.needsAttention, false);

  const c2 = enriched.find((r) => r.id === 'c-2')!;
  assert.equal(c2.needsAttention, true);
  assert.equal(c2.bouncedPct, 10);

  // Default sort: date desc (most recent first => c-13 Draft Dec 13, c-12 Dec 12, ...)
  const sortedDefault = filterAndSortCampaignRows(enriched, {
    search: '',
    filter: 'all',
    sortKey: 'date',
    sortDir: 'desc',
  });
  assert.equal(sortedDefault[0].id, 'c-13');
  assert.equal(sortedDefault[1].id, 'c-12');

  const page1 = paginateCampaignRows(sortedDefault, 1, 10);
  assert.equal(page1.items.length, 10);
  assert.equal(page1.totalItems, 13);
  assert.equal(page1.totalPages, 2);
  assert.equal(page1.startIndex, 1);
  assert.equal(page1.endIndex, 10);

  const page2 = paginateCampaignRows(sortedDefault, 2, 10);
  assert.equal(page2.items.length, 3);
  assert.equal(page2.startIndex, 11);
  assert.equal(page2.endIndex, 13);

  // Needs attention filter
  const attention = filterAndSortCampaignRows(enriched, {
    search: '',
    filter: 'needs_attention',
    sortKey: 'date',
    sortDir: 'desc',
  });
  assert.deepEqual(
    attention.map((r) => r.id),
    ['c-3', 'c-2'],
  );

  // Search filter
  const searched = filterAndSortCampaignRows(enriched, {
    search: 'vip',
    filter: 'all',
    sortKey: 'date',
    sortDir: 'desc',
  });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'c-1');
});
