import { Prisma, SendStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { getDeliveryPolicy } from './deliveryPolicy';
import {
  getPersistedProviderTelemetry,
  ProviderBalanceSnapshot,
} from './providerSync';

export type AnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'custom';
export type EngagementDenominatorSource =
  | 'delivered'
  | 'accepted_fallback'
  | 'sent_fallback'
  | 'none';

export interface KpiMetric {
  key:
    | 'totalAccepted'
    | 'totalSent'
    | 'deliveryRate'
    | 'openRate'
    | 'clickRate'
    | 'unsubscribeRate'
    | 'complaintRate';
  label: string;
  unit: 'count' | 'percent';
  value: number;
  previous: number | null;
  delta: number | null;
  deltaPercent: number | null;
  hasPreviousData: boolean;
  direction: 'up' | 'down' | 'flat' | null;
  sentiment: 'positive' | 'negative' | 'neutral' | null;
  higherIsBetter: boolean;
  numerator?: number;
  denominator?: number;
  formula?: string;
  denominatorSource?: 'sent' | EngagementDenominatorSource;
  usesFallbackDenominator?: boolean;
}

export interface DeliveryTimeBucket {
  bucket: string;
  label: string;
  sent: number;
  accepted: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  unsubscribed: number;
  complained: number;
}

export interface SenderDomainMetric {
  domain: string;
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  deliveryRate: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  openRate: number;
  uniqueClicks: number;
  totalClicks: number;
  clickRate: number;
  unsubscribes: number;
  spamComplaints: number;
  cost: number;
  currency: string;
  usesAcceptedFallback: boolean;
  rateDenominatorSource: EngagementDenominatorSource;
}

export interface PerformanceRow {
  id: string;
  name: string;
  status: string;
  isDirectApi: boolean;
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  uniqueClicks: number;
  totalClicks: number;
  unsubscribes: number;
  spamComplaints: number;
  cost: number;
  currency: string;
}

export interface AnalyzeDashboardPayload {
  range: AnalyticsRange;
  bucketUnit: 'hour' | 'day';
  campaignId: string | null;
  freshness: {
    computedAt: string;
    lastSyncedAt: string | null;
  };
  dataQuality: {
    deliveryWebhookAvailable: boolean;
    usesAcceptedFallback: boolean;
    engagementDenominator: EngagementDenominatorSource;
    fallbackReason: string | null;
  };
  window: {
    start: string;
    end: string;
    previousStart: string;
    previousEnd: string;
  };
  kpis: {
    totalAccepted: KpiMetric;
    totalSent: KpiMetric;
    deliveryRate: KpiMetric;
    openRate: KpiMetric;
    clickRate: KpiMetric;
    unsubscribeRate: KpiMetric;
    complaintRate: KpiMetric;
  };
  series: DeliveryTimeBucket[];
  senderDomains: SenderDomainMetric[];
  performanceTable: {
    rows: PerformanceRow[];
    totals: Omit<PerformanceRow, 'id' | 'name' | 'status' | 'isDirectApi'>;
  };
  summary: {
    totalContacts: number;
    globalSuppressed: number;
    campaignSuppressed: number;
    recentSuppressed: number;
    queued: number;
    failed: number;
    skipped: number;
    totalCost: number;
    costPerEmail: number;
    currency: string;
    syncedMessages: number;
    unmatchedProviderMessages: number;
    unmatchedProviderCost: number;
    accountBalance: ProviderBalanceSnapshot | null;
  };
}

export interface RawSendLogRow {
  id: string;
  campaignId: string;
  campaignName: string;
  campaignStatus: string;
  recipientEmail: string;
  fromEmail: string | null;
  status: SendStatus;
  providerMessageId: string | null;
  cost: number | null;
  currency: string | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
}

export interface RawProviderCostRow {
  messageId: string;
  recipientEmail: string;
  fromEmail: string | null;
  statusGroup: string | null;
  statusName: string | null;
  errorName: string | null;
  cost: number;
  currency: string;
  sentAt: Date | null;
  doneAt: Date | null;
  syncedAt: Date;
  campaignId: string | null;
}

export interface RawWebhookEventRow {
  eventType: string;
  campaignId: string | null;
  recipientEmail: string | null;
  providerMessageId: string | null;
  eventAt: Date | null;
  createdAt: Date;
}

export interface BuildAnalyticsInput {
  range: AnalyticsRange;
  from?: Date;
  to?: Date;
  campaignId?: string;
  now?: Date;
  defaultFromEmail: string;
  sendLogs: RawSendLogRow[];
  providerCostLogs: RawProviderCostRow[];
  webhookEvents: RawWebhookEventRow[];
  extras: {
    totalContacts: number;
    globalSuppressed: number;
    campaignSuppressed: number;
    recentSuppressed: number;
    accountBalance: ProviderBalanceSnapshot | null;
    lastSyncedAt?: string | null;
  };
}

const PRESET_RANGE_HOURS: Record<Exclude<AnalyticsRange, 'custom'>, number> = {
  '24h': 24,
  '7d': 7 * 24,
  '30d': 30 * 24,
  '90d': 90 * 24,
};

export function resolveAnalyticsWindow(params: {
  range: AnalyticsRange;
  from?: Date;
  to?: Date;
  now?: Date;
}): {
  windowStart: Date;
  windowEnd: Date;
  prevStart: Date;
  prevEnd: Date;
  bucketUnit: 'hour' | 'day';
  bucketCount: number;
} {
  const now = params.now ?? new Date();

  if (params.range === 'custom' || (params.from && params.to)) {
    const windowStart = params.from;
    const windowEnd = params.to;
    if (
      !windowStart ||
      !windowEnd ||
      Number.isNaN(windowStart.getTime()) ||
      Number.isNaN(windowEnd.getTime()) ||
      windowStart.getTime() >= windowEnd.getTime()
    ) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'Custom range requires valid "from" and "to" timestamps with "from" earlier than "to".'
      );
    }
    const spanMs = windowEnd.getTime() - windowStart.getTime();
    const bucketUnit: 'hour' | 'day' = spanMs <= 48 * 3600_000 ? 'hour' : 'day';
    const unitMs = bucketUnit === 'hour' ? 3600_000 : 86400_000;
    const bucketCount = Math.max(1, Math.min(366, Math.ceil(spanMs / unitMs) + 1));
    return {
      windowStart,
      windowEnd,
      prevEnd: windowStart,
      prevStart: new Date(windowStart.getTime() - spanMs),
      bucketUnit,
      bucketCount,
    };
  }

  const hours = PRESET_RANGE_HOURS[params.range];
  const bucketUnit: 'hour' | 'day' = params.range === '24h' ? 'hour' : 'day';
  const windowEnd = now;
  const windowStart = new Date(now.getTime() - hours * 3600_000);
  const bucketCount = bucketUnit === 'hour' ? 24 : Math.round(hours / 24);
  return {
    windowStart,
    windowEnd,
    prevEnd: windowStart,
    prevStart: new Date(windowStart.getTime() - hours * 3600_000),
    bucketUnit,
    bucketCount,
  };
}

export function computeStandardizedRates(counts: {
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  uniqueOpens: number;
  uniqueClicks: number;
  unsubscribes: number;
  spamComplaints: number;
}): {
  deliveryRate: number;
  deliveryDenominator: number;
  openRate: number;
  clickRate: number;
  unsubscribeRate: number;
  complaintRate: number;
  engagementDenominator: number;
  deliveryWebhookAvailable: boolean;
  usesAcceptedFallback: boolean;
  engagementDenominatorSource: EngagementDenominatorSource;
  fallbackReason: string | null;
} {
  // Standardized Delivery Rate = Delivered / Sent
  const deliveryDenominator = counts.totalSent;
  const deliveryRate =
    deliveryDenominator > 0
      ? Math.min(100, round2((counts.delivered / deliveryDenominator) * 100))
      : 0;

  // Standardized Open/Click/Unsub/Complaint Rates use Delivered; fall back explicitly only when webhook delivery tracking is 0
  const deliveryWebhookAvailable = counts.delivered > 0;
  let engagementDenominator = 0;
  let engagementDenominatorSource: EngagementDenominatorSource = 'none';
  let usesAcceptedFallback = false;
  let fallbackReason: string | null = null;

  if (counts.delivered > 0) {
    engagementDenominator = counts.delivered;
    engagementDenominatorSource = 'delivered';
  } else if (counts.totalAccepted > 0) {
    engagementDenominator = counts.totalAccepted;
    engagementDenominatorSource = 'accepted_fallback';
    usesAcceptedFallback = true;
    fallbackReason =
      'Delivery webhook tracking is unavailable in this window; engagement rates fall back to Accepted sends instead of Delivered.';
  } else if (counts.totalSent > 0) {
    engagementDenominator = counts.totalSent;
    engagementDenominatorSource = 'sent_fallback';
    usesAcceptedFallback = true;
    fallbackReason =
      'Delivery webhook tracking is unavailable in this window; engagement rates fall back to Sent sends instead of Delivered.';
  }

  return {
    deliveryRate,
    deliveryDenominator,
    openRate:
      engagementDenominator > 0
        ? round2((counts.uniqueOpens / engagementDenominator) * 100)
        : 0,
    clickRate:
      engagementDenominator > 0
        ? round2((counts.uniqueClicks / engagementDenominator) * 100)
        : 0,
    unsubscribeRate:
      engagementDenominator > 0
        ? round2((counts.unsubscribes / engagementDenominator) * 100)
        : 0,
    complaintRate:
      engagementDenominator > 0
        ? round2((counts.spamComplaints / engagementDenominator) * 100)
        : 0,
    engagementDenominator,
    deliveryWebhookAvailable,
    usesAcceptedFallback,
    engagementDenominatorSource,
    fallbackReason,
  };
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

export function extractEmailDomain(rawAddress: string | null | undefined, fallback: string): string {
  const source = (rawAddress && rawAddress.trim()) || fallback || '';
  const match = source.match(/<([^>]+)>/);
  const email = (match ? match[1] : source).trim().toLowerCase();
  const atIndex = email.lastIndexOf('@');
  if (atIndex === -1 || atIndex === email.length - 1) {
    return 'unknown';
  }
  return email.slice(atIndex + 1);
}

function formatBucketKey(date: Date, unit: 'hour' | 'day'): string {
  const iso = date.toISOString();
  return unit === 'hour' ? iso.slice(0, 13) : iso.slice(0, 10);
}

function formatBucketLabel(bucketKey: string, unit: 'hour' | 'day'): string {
  if (unit === 'hour') {
    const hour = bucketKey.slice(11, 13);
    const day = bucketKey.slice(5, 10);
    return `${day} ${hour}:00`;
  }
  const parsed = new Date(`${bucketKey}T00:00:00.000Z`);
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function isHardProviderFailure(row: RawProviderCostRow): boolean {
  const group = (row.statusGroup || '').toUpperCase();
  if (group !== 'REJECTED' && group !== 'UNDELIVERABLE' && group !== 'EXPIRED') return false;
  const statusName = (row.statusName || '').toUpperCase();
  const errorName = (row.errorName || '').toUpperCase();
  return (
    statusName.includes('BLOCKLIST') ||
    statusName.includes('INVALID') ||
    statusName.includes('NOT_EXIST') ||
    statusName.includes('BOUNCE') ||
    errorName.includes('BLOCKLIST') ||
    errorName.includes('HARD_BOUNCE') ||
    errorName.includes('PERMANENT') ||
    errorName.includes('UNKNOWN_USER')
  );
}

interface PeriodCounts {
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  uniqueClicks: number;
  totalClicks: number;
  unsubscribes: number;
  spamComplaints: number;
  queued: number;
  failed: number;
  skipped: number;
  totalCost: number;
  syncedMessages: number;
  unmatchedMessages: number;
  unmatchedCost: number;
}

function computeKpiMetric(params: {
  key: KpiMetric['key'];
  label: string;
  unit: 'count' | 'percent';
  value: number;
  previousValue: number;
  hasPreviousData: boolean;
  higherIsBetter: boolean;
  numerator?: number;
  denominator?: number;
  formula?: string;
  denominatorSource?: 'sent' | EngagementDenominatorSource;
  usesFallbackDenominator?: boolean;
}): KpiMetric {
  const {
    key,
    label,
    unit,
    value,
    previousValue,
    hasPreviousData,
    higherIsBetter,
    numerator,
    denominator,
    formula,
    denominatorSource,
    usesFallbackDenominator,
  } = params;

  if (!hasPreviousData) {
    return {
      key,
      label,
      unit,
      value,
      previous: null,
      delta: null,
      deltaPercent: null,
      hasPreviousData: false,
      direction: null,
      sentiment: null,
      higherIsBetter,
      numerator,
      denominator,
      formula,
      denominatorSource,
      usesFallbackDenominator,
    };
  }

  const delta = round2(value - previousValue);
  const deltaPercent =
    unit === 'percent'
      ? delta
      : previousValue > 0
      ? round2(((value - previousValue) / previousValue) * 100)
      : value > 0
      ? 100
      : 0;

  const direction: 'up' | 'down' | 'flat' = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const sentiment: 'positive' | 'negative' | 'neutral' =
    delta === 0
      ? 'neutral'
      : higherIsBetter
      ? delta > 0
        ? 'positive'
        : 'negative'
      : delta < 0
      ? 'positive'
      : 'negative';

  return {
    key,
    label,
    unit,
    value,
    previous: previousValue,
    delta,
    deltaPercent,
    hasPreviousData: true,
    direction,
    sentiment,
    higherIsBetter,
    numerator,
    denominator,
    formula,
    denominatorSource,
    usesFallbackDenominator,
  };
}

export function buildAnalyzeDashboardData(input: BuildAnalyticsInput): AnalyzeDashboardPayload {
  const now = input.now ?? new Date();
  const { windowStart, windowEnd, prevStart, prevEnd, bucketUnit, bucketCount } =
    resolveAnalyticsWindow({
      range: input.range,
      from: input.from,
      to: input.to,
      now,
    });

  const costByMessageId = new Map<string, RawProviderCostRow>();
  for (const p of input.providerCostLogs) {
    costByMessageId.set(p.messageId, p);
  }

  const sendLogByMessageId = new Map<string, RawSendLogRow>();
  for (const s of input.sendLogs) {
    if (s.providerMessageId && !sendLogByMessageId.has(s.providerMessageId)) {
      sendLogByMessageId.set(s.providerMessageId, s);
    }
  }

  // Contiguous timeline buckets for current window
  const unitMs = bucketUnit === 'hour' ? 3600_000 : 86400_000;
  const currentEndTick = Math.floor(windowEnd.getTime() / unitMs);
  const seriesMap = new Map<string, DeliveryTimeBucket>();
  const seriesList: DeliveryTimeBucket[] = [];

  for (let i = bucketCount - 1; i >= 0; i -= 1) {
    const bucketDate = new Date((currentEndTick - i) * unitMs);
    const key = formatBucketKey(bucketDate, bucketUnit);
    if (!seriesMap.has(key)) {
      const entry: DeliveryTimeBucket = {
        bucket: key,
        label: formatBucketLabel(key, bucketUnit),
        sent: 0,
        accepted: 0,
        delivered: 0,
        opened: 0,
        clicked: 0,
        bounced: 0,
        softBounced: 0,
        hardBounced: 0,
        unsubscribed: 0,
        complained: 0,
      };
      seriesMap.set(key, entry);
      seriesList.push(entry);
    }
  }

  // Filter helper
  const matchesCampaignFilter = (cid: string | null | undefined, messageId?: string | null): boolean => {
    if (!input.campaignId) return true;
    if (cid === input.campaignId) return true;
    if (messageId) {
      const matched = sendLogByMessageId.get(messageId);
      if (matched?.campaignId === input.campaignId) return true;
    }
    return false;
  };

  interface WindowCollector {
    totalSent: number;
    totalAccepted: number;
    queued: number;
    failed: number;
    skipped: number;
    totalCost: number;
    syncedMessages: number;
    unmatchedMessages: number;
    unmatchedCost: number;
    deliveredKeys: Set<string>;
    hardBounceKeys: Set<string>;
    softBounceKeys: Set<string>;
    openKeys: Set<string>;
    clickKeys: Set<string>;
    totalClicks: number;
    unsubKeys: Set<string>;
    complaintKeys: Set<string>;
    currencies: Map<string, number>;
  }

  const makeCollector = (): WindowCollector => ({
    totalSent: 0,
    totalAccepted: 0,
    queued: 0,
    failed: 0,
    skipped: 0,
    totalCost: 0,
    syncedMessages: 0,
    unmatchedMessages: 0,
    unmatchedCost: 0,
    deliveredKeys: new Set(),
    hardBounceKeys: new Set(),
    softBounceKeys: new Set(),
    openKeys: new Set(),
    clickKeys: new Set(),
    totalClicks: 0,
    unsubKeys: new Set(),
    complaintKeys: new Set(),
    currencies: new Map(),
  });

  const currentCol = makeCollector();
  const prevCol = makeCollector();

  const domainMap = new Map<
    string,
    {
      domain: string;
      totalSent: number;
      totalAccepted: number;
      deliveredKeys: Set<string>;
      hardBounceKeys: Set<string>;
      softBounceKeys: Set<string>;
      openKeys: Set<string>;
      clickKeys: Set<string>;
      totalClicks: number;
      unsubKeys: Set<string>;
      complaintKeys: Set<string>;
      cost: number;
      currency: string;
    }
  >();

  const ensureDomain = (domain: string, currency?: string | null) => {
    let entry = domainMap.get(domain);
    if (!entry) {
      entry = {
        domain,
        totalSent: 0,
        totalAccepted: 0,
        deliveredKeys: new Set(),
        hardBounceKeys: new Set(),
        softBounceKeys: new Set(),
        openKeys: new Set(),
        clickKeys: new Set(),
        totalClicks: 0,
        unsubKeys: new Set(),
        complaintKeys: new Set(),
        cost: 0,
        currency: currency || env.EMAIL_COST_CURRENCY,
      };
      domainMap.set(domain, entry);
    }
    return entry;
  };

  const perfMap = new Map<
    string,
    {
      id: string;
      name: string;
      status: string;
      isDirectApi: boolean;
      totalSent: number;
      totalAccepted: number;
      deliveredKeys: Set<string>;
      hardBounceKeys: Set<string>;
      softBounceKeys: Set<string>;
      openKeys: Set<string>;
      clickKeys: Set<string>;
      totalClicks: number;
      unsubKeys: Set<string>;
      complaintKeys: Set<string>;
      cost: number;
      currency: string;
    }
  >();

  const ensurePerfRow = (
    id: string,
    name: string,
    status: string,
    isDirectApi: boolean,
    currency?: string | null
  ) => {
    let row = perfMap.get(id);
    if (!row) {
      row = {
        id,
        name,
        status,
        isDirectApi,
        totalSent: 0,
        totalAccepted: 0,
        deliveredKeys: new Set(),
        hardBounceKeys: new Set(),
        softBounceKeys: new Set(),
        openKeys: new Set(),
        clickKeys: new Set(),
        totalClicks: 0,
        unsubKeys: new Set(),
        complaintKeys: new Set(),
        cost: 0,
        currency: currency || env.EMAIL_COST_CURRENCY,
      };
      perfMap.set(id, row);
    }
    return row;
  };

  // Track message -> { domain, campaignGroupId, campaignName, campaignStatus, isDirectApi } for event attribution
  const messageAttribution = new Map<
    string,
    {
      domain: string;
      groupId: string;
      groupName: string;
      groupStatus: string;
      isDirectApi: boolean;
      inCurrentWindow: boolean;
      inPrevWindow: boolean;
    }
  >();

  const inWindow = (d: Date, start: Date, end: Date) =>
    d.getTime() >= start.getTime() && d.getTime() <= end.getTime();
  const inPrevWindow = (d: Date) =>
    d.getTime() >= prevStart.getTime() && d.getTime() < prevEnd.getTime();

  // 1. Process campaign sendLogs
  for (const s of input.sendLogs) {
    if (!matchesCampaignFilter(s.campaignId, s.providerMessageId)) continue;
    const effectiveTs = s.sentAt ?? s.createdAt;
    const isCur = inWindow(effectiveTs, windowStart, windowEnd);
    const isPrev = !isCur && inPrevWindow(effectiveTs);
    if (!isCur && !isPrev) continue;

    const pCost = s.providerMessageId ? costByMessageId.get(s.providerMessageId) : undefined;
    const msgKey = s.providerMessageId || `sendlog:${s.id}`;
    const fromAddr = s.fromEmail || pCost?.fromEmail || input.defaultFromEmail;
    const domain = extractEmailDomain(fromAddr, input.defaultFromEmail);
    const col = isCur ? currentCol : prevCol;

    messageAttribution.set(msgKey, {
      domain,
      groupId: s.campaignId,
      groupName: s.campaignName,
      groupStatus: s.campaignStatus,
      isDirectApi: false,
      inCurrentWindow: isCur,
      inPrevWindow: isPrev,
    });

    if (s.status === SendStatus.QUEUED) {
      col.queued += 1;
      continue;
    }
    if (s.status === SendStatus.SKIPPED) {
      col.skipped += 1;
      continue;
    }

    const isRejectedByProvider = (pCost?.statusGroup || '').toUpperCase() === 'REJECTED';
    const isAccepted =
      (s.status === SendStatus.SENT ||
        s.status === SendStatus.BOUNCED ||
        s.status === SendStatus.COMPLAINED) &&
      !isRejectedByProvider;

    col.totalSent += 1;
    if (isAccepted) col.totalAccepted += 1;
    if (s.status === SendStatus.FAILED) col.failed += 1;

    const unitCost =
      s.cost !== null && s.cost !== undefined
        ? s.cost
        : pCost
        ? pCost.cost
        : s.status === SendStatus.SENT
        ? env.EMAIL_COST_PER_EMAIL
        : 0;
    const curCode = s.currency || pCost?.currency || env.EMAIL_COST_CURRENCY;
    col.totalCost += unitCost;
    if (s.cost !== null || pCost) col.syncedMessages += 1;
    col.currencies.set(curCode, (col.currencies.get(curCode) ?? 0) + 1);

    const isDelivered =
      s.deliveredAt !== null || (pCost?.statusGroup || '').toUpperCase() === 'DELIVERED';
    if (isDelivered) col.deliveredKeys.add(msgKey);
    if (s.status === SendStatus.BOUNCED) col.hardBounceKeys.add(msgKey);
    if (s.status === SendStatus.COMPLAINED) col.complaintKeys.add(msgKey);

    if (isCur) {
      const bKey = formatBucketKey(effectiveTs, bucketUnit);
      const bucket = seriesMap.get(bKey);
      if (bucket) {
        bucket.sent += 1;
        if (isAccepted) bucket.accepted += 1;
      }

      const dom = ensureDomain(domain, curCode);
      dom.totalSent += 1;
      if (isAccepted) dom.totalAccepted += 1;
      dom.cost += unitCost;
      if (isDelivered) dom.deliveredKeys.add(msgKey);
      if (s.status === SendStatus.BOUNCED) dom.hardBounceKeys.add(msgKey);
      if (s.status === SendStatus.COMPLAINED) dom.complaintKeys.add(msgKey);

      const perf = ensurePerfRow(s.campaignId, s.campaignName, s.campaignStatus, false, curCode);
      perf.totalSent += 1;
      if (isAccepted) perf.totalAccepted += 1;
      perf.cost += unitCost;
      if (isDelivered) perf.deliveredKeys.add(msgKey);
      if (s.status === SendStatus.BOUNCED) perf.hardBounceKeys.add(msgKey);
      if (s.status === SendStatus.COMPLAINED) perf.complaintKeys.add(msgKey);
    }
  }

  // 2. Process unmatched providerCostLogs when unfiltered by campaign (so 0 provider logs are skipped)
  if (!input.campaignId) {
    for (const p of input.providerCostLogs) {
      if (sendLogByMessageId.has(p.messageId)) continue;
      const effectiveTs = p.sentAt ?? p.doneAt ?? p.syncedAt;
      const isCur = inWindow(effectiveTs, windowStart, windowEnd);
      const isPrev = !isCur && inPrevWindow(effectiveTs);
      if (!isCur && !isPrev) continue;

      const msgKey = p.messageId;
      const domain = extractEmailDomain(p.fromEmail, input.defaultFromEmail);
      const col = isCur ? currentCol : prevCol;
      const statusGroup = (p.statusGroup || '').toUpperCase();
      const isAccepted = statusGroup !== 'REJECTED';
      const isDelivered = statusGroup === 'DELIVERED';
      const isBounceGroup =
        statusGroup === 'REJECTED' || statusGroup === 'UNDELIVERABLE' || statusGroup === 'EXPIRED';
      const isHard = isBounceGroup && isHardProviderFailure(p);
      const isSoft = isBounceGroup && !isHard;

      messageAttribution.set(msgKey, {
        domain,
        groupId: 'direct_api',
        groupName: 'Direct / Unmatched API Sends',
        groupStatus: 'EXTERNAL',
        isDirectApi: true,
        inCurrentWindow: isCur,
        inPrevWindow: isPrev,
      });

      col.totalSent += 1;
      if (isAccepted) col.totalAccepted += 1;
      col.totalCost += p.cost;
      col.syncedMessages += 1;
      col.unmatchedMessages += 1;
      col.unmatchedCost += p.cost;
      col.currencies.set(p.currency, (col.currencies.get(p.currency) ?? 0) + 1);
      if (isDelivered) col.deliveredKeys.add(msgKey);
      if (isHard) col.hardBounceKeys.add(msgKey);
      if (isSoft) col.softBounceKeys.add(msgKey);

      if (isCur) {
        const bKey = formatBucketKey(effectiveTs, bucketUnit);
        const bucket = seriesMap.get(bKey);
        if (bucket) {
          bucket.sent += 1;
          if (isAccepted) bucket.accepted += 1;
        }

        const dom = ensureDomain(domain, p.currency);
        dom.totalSent += 1;
        if (isAccepted) dom.totalAccepted += 1;
        dom.cost += p.cost;
        if (isDelivered) dom.deliveredKeys.add(msgKey);
        if (isHard) dom.hardBounceKeys.add(msgKey);
        if (isSoft) dom.softBounceKeys.add(msgKey);

        const perf = ensurePerfRow(
          'direct_api',
          'Direct / Unmatched API Sends',
          'API',
          true,
          p.currency
        );
        perf.totalSent += 1;
        if (isAccepted) perf.totalAccepted += 1;
        perf.cost += p.cost;
        if (isDelivered) perf.deliveredKeys.add(msgKey);
        if (isHard) perf.hardBounceKeys.add(msgKey);
        if (isSoft) perf.softBounceKeys.add(msgKey);
      }
    }
  }

  // Track which time bucket received a unique delivered/bounce mark so time-series doesn't double count
  const bucketDeliveredSeen = new Set<string>();
  const bucketHardBounceSeen = new Set<string>();
  const bucketSoftBounceSeen = new Set<string>();

  // Seed time-series delivered/bounced from SendLogs / ProviderCostLogs (for messages without a webhook event timestamp)
  const webhookDeliveredMsgIds = new Set(
    input.webhookEvents
      .filter((w) => w.eventType === 'delivered' && w.providerMessageId)
      .map((w) => w.providerMessageId as string)
  );

  for (const s of input.sendLogs) {
    if (!matchesCampaignFilter(s.campaignId, s.providerMessageId)) continue;
    const pCost = s.providerMessageId ? costByMessageId.get(s.providerMessageId) : undefined;
    const deliveredTs =
      s.deliveredAt ??
      (pCost?.statusGroup?.toUpperCase() === 'DELIVERED' ? pCost.doneAt ?? pCost.sentAt : null);
    if (deliveredTs && inWindow(deliveredTs, windowStart, windowEnd)) {
      const msgKey = s.providerMessageId || `sendlog:${s.id}`;
      if (!s.providerMessageId || !webhookDeliveredMsgIds.has(s.providerMessageId)) {
        const bKey = formatBucketKey(deliveredTs, bucketUnit);
        const bucket = seriesMap.get(bKey);
        if (bucket && !bucketDeliveredSeen.has(msgKey)) {
          bucket.delivered += 1;
          bucketDeliveredSeen.add(msgKey);
        }
      }
    }
  }

  // 3. Process webhook_events across both windows
  for (const w of input.webhookEvents) {
    if (!matchesCampaignFilter(w.campaignId, w.providerMessageId)) continue;
    const effectiveTs = w.eventAt ?? w.createdAt;
    const isCur = inWindow(effectiveTs, windowStart, windowEnd);
    const isPrev = !isCur && inPrevWindow(effectiveTs);
    if (!isCur && !isPrev) continue;

    const msgKey =
      w.providerMessageId ||
      (w.recipientEmail ? `email:${w.recipientEmail.toLowerCase()}` : `ev:${effectiveTs.getTime()}`);
    const col = isCur ? currentCol : prevCol;
    const attr = w.providerMessageId ? messageAttribution.get(w.providerMessageId) : undefined;
    const domain = attr?.domain ?? extractEmailDomain(null, input.defaultFromEmail);
    const sendMatch = w.providerMessageId ? sendLogByMessageId.get(w.providerMessageId) : undefined;
    const groupId = attr?.groupId ?? w.campaignId ?? sendMatch?.campaignId ?? 'direct_api';
    const groupName =
      attr?.groupName ??
      sendMatch?.campaignName ??
      (groupId === 'direct_api' ? 'Direct / Unmatched API Sends' : 'Campaign');
    const groupStatus = attr?.groupStatus ?? sendMatch?.campaignStatus ?? 'API';
    const isDirect = attr?.isDirectApi ?? groupId === 'direct_api';

    switch (w.eventType) {
      case 'delivered':
        col.deliveredKeys.add(msgKey);
        break;
      case 'hard_bounce':
        col.hardBounceKeys.add(msgKey);
        col.softBounceKeys.delete(msgKey);
        break;
      case 'soft_bounce':
        if (!col.hardBounceKeys.has(msgKey)) col.softBounceKeys.add(msgKey);
        break;
      case 'opened':
        col.openKeys.add(msgKey);
        break;
      case 'clicked':
        col.clickKeys.add(msgKey);
        col.totalClicks += 1;
        break;
      case 'unsubscribed':
        col.unsubKeys.add(msgKey);
        break;
      case 'spam_complaint':
        col.complaintKeys.add(msgKey);
        break;
      default:
        break;
    }

    if (isCur) {
      const bKey = formatBucketKey(effectiveTs, bucketUnit);
      const bucket = seriesMap.get(bKey);
      if (bucket) {
        if (w.eventType === 'delivered' && !bucketDeliveredSeen.has(msgKey)) {
          bucket.delivered += 1;
          bucketDeliveredSeen.add(msgKey);
        } else if (w.eventType === 'hard_bounce' && !bucketHardBounceSeen.has(msgKey)) {
          bucket.hardBounced += 1;
          bucket.bounced += 1;
          bucketHardBounceSeen.add(msgKey);
        } else if (
          w.eventType === 'soft_bounce' &&
          !bucketHardBounceSeen.has(msgKey) &&
          !bucketSoftBounceSeen.has(msgKey)
        ) {
          bucket.softBounced += 1;
          bucket.bounced += 1;
          bucketSoftBounceSeen.add(msgKey);
        } else if (w.eventType === 'opened') {
          bucket.opened += 1;
        } else if (w.eventType === 'clicked') {
          bucket.clicked += 1;
        } else if (w.eventType === 'unsubscribed') {
          bucket.unsubscribed += 1;
        } else if (w.eventType === 'spam_complaint') {
          bucket.complained += 1;
        }
      }

      if (attr || sendMatch || !input.campaignId) {
        const dom = ensureDomain(domain);
        const perf = ensurePerfRow(groupId, groupName, groupStatus, isDirect);
        if (w.eventType === 'delivered') {
          dom.deliveredKeys.add(msgKey);
          perf.deliveredKeys.add(msgKey);
        } else if (w.eventType === 'hard_bounce') {
          dom.hardBounceKeys.add(msgKey);
          dom.softBounceKeys.delete(msgKey);
          perf.hardBounceKeys.add(msgKey);
          perf.softBounceKeys.delete(msgKey);
        } else if (w.eventType === 'soft_bounce') {
          if (!dom.hardBounceKeys.has(msgKey)) dom.softBounceKeys.add(msgKey);
          if (!perf.hardBounceKeys.has(msgKey)) perf.softBounceKeys.add(msgKey);
        } else if (w.eventType === 'opened') {
          dom.openKeys.add(msgKey);
          perf.openKeys.add(msgKey);
        } else if (w.eventType === 'clicked') {
          dom.clickKeys.add(msgKey);
          dom.totalClicks += 1;
          perf.clickKeys.add(msgKey);
          perf.totalClicks += 1;
        } else if (w.eventType === 'unsubscribed') {
          dom.unsubKeys.add(msgKey);
          perf.unsubKeys.add(msgKey);
        } else if (w.eventType === 'spam_complaint') {
          dom.complaintKeys.add(msgKey);
          perf.complaintKeys.add(msgKey);
        }
      }
    }
  }

  const finalizeCounts = (col: WindowCollector): PeriodCounts => {
    const hardBounced = col.hardBounceKeys.size;
    const softBounced = col.softBounceKeys.size;
    return {
      totalSent: col.totalSent,
      totalAccepted: col.totalAccepted,
      delivered: col.deliveredKeys.size,
      hardBounced,
      softBounced,
      bounced: hardBounced + softBounced,
      uniqueOpens: col.openKeys.size,
      uniqueClicks: col.clickKeys.size,
      totalClicks: col.totalClicks,
      unsubscribes: col.unsubKeys.size,
      spamComplaints: col.complaintKeys.size,
      queued: col.queued,
      failed: col.failed,
      skipped: col.skipped,
      totalCost: round4(col.totalCost),
      syncedMessages: col.syncedMessages,
      unmatchedMessages: col.unmatchedMessages,
      unmatchedCost: round4(col.unmatchedCost),
    };
  };

  const cur = finalizeCounts(currentCol);
  const prev = finalizeCounts(prevCol);
  const hasPreviousData = prev.totalSent > 0 || prev.totalAccepted > 0 || prev.delivered > 0;

  const curRates = computeStandardizedRates(cur);
  const prevRates = computeStandardizedRates(prev);

  const dominantCurrency =
    Array.from(currentCol.currencies.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
    input.extras.accountBalance?.currency ||
    env.EMAIL_COST_CURRENCY;

  const senderDomains: SenderDomainMetric[] = Array.from(domainMap.values())
    .map((dom) => {
      const delivered = dom.deliveredKeys.size;
      const hardBounced = dom.hardBounceKeys.size;
      const softBounced = dom.softBounceKeys.size;
      const bounced = hardBounced + softBounced;
      const uniqueOpens = dom.openKeys.size;
      const uniqueClicks = dom.clickKeys.size;
      const domRates = computeStandardizedRates({
        totalSent: dom.totalSent,
        totalAccepted: dom.totalAccepted,
        delivered,
        uniqueOpens,
        uniqueClicks,
        unsubscribes: dom.unsubKeys.size,
        spamComplaints: dom.complaintKeys.size,
      });
      return {
        domain: dom.domain,
        totalSent: dom.totalSent,
        totalAccepted: dom.totalAccepted,
        delivered,
        deliveryRate: domRates.deliveryRate,
        bounced,
        softBounced,
        hardBounced,
        uniqueOpens,
        openRate: domRates.openRate,
        uniqueClicks,
        totalClicks: dom.totalClicks,
        clickRate: domRates.clickRate,
        unsubscribes: dom.unsubKeys.size,
        spamComplaints: dom.complaintKeys.size,
        cost: round4(dom.cost),
        currency: dom.currency,
        usesAcceptedFallback: domRates.usesAcceptedFallback,
        rateDenominatorSource: domRates.engagementDenominatorSource,
      };
    })
    .sort((a, b) => b.totalSent - a.totalSent || a.domain.localeCompare(b.domain));

  const performanceRows: PerformanceRow[] = Array.from(perfMap.values())
    .map((p) => {
      const hardBounced = p.hardBounceKeys.size;
      const softBounced = p.softBounceKeys.size;
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        isDirectApi: p.isDirectApi,
        totalSent: p.totalSent,
        totalAccepted: p.totalAccepted,
        delivered: p.deliveredKeys.size,
        bounced: hardBounced + softBounced,
        softBounced,
        hardBounced,
        uniqueOpens: p.openKeys.size,
        uniqueClicks: p.clickKeys.size,
        totalClicks: p.totalClicks,
        unsubscribes: p.unsubKeys.size,
        spamComplaints: p.complaintKeys.size,
        cost: round4(p.cost),
        currency: p.currency,
      };
    })
    .sort((a, b) => b.totalSent - a.totalSent || a.name.localeCompare(b.name));

  return {
    range: input.range,
    bucketUnit,
    campaignId: input.campaignId ?? null,
    freshness: {
      computedAt: now.toISOString(),
      lastSyncedAt: input.extras.lastSyncedAt ?? input.extras.accountBalance?.syncedAt ?? null,
    },
    dataQuality: {
      deliveryWebhookAvailable: curRates.deliveryWebhookAvailable,
      usesAcceptedFallback: curRates.usesAcceptedFallback,
      engagementDenominator: curRates.engagementDenominatorSource,
      fallbackReason: curRates.fallbackReason,
    },
    window: {
      start: windowStart.toISOString(),
      end: windowEnd.toISOString(),
      previousStart: prevStart.toISOString(),
      previousEnd: prevEnd.toISOString(),
    },
    kpis: {
      totalAccepted: computeKpiMetric({
        key: 'totalAccepted',
        label: 'Total Accepted',
        unit: 'count',
        value: cur.totalAccepted,
        previousValue: prev.totalAccepted,
        hasPreviousData,
        higherIsBetter: true,
        formula: 'Messages accepted by the provider (not rejected at submission)',
      }),
      totalSent: computeKpiMetric({
        key: 'totalSent',
        label: 'Total Sent',
        unit: 'count',
        value: cur.totalSent,
        previousValue: prev.totalSent,
        hasPreviousData,
        higherIsBetter: true,
        formula: 'Total attempted outbound sends (Sent + Bounced + Complained + Direct API)',
      }),
      deliveryRate: computeKpiMetric({
        key: 'deliveryRate',
        label: 'Delivery Rate',
        unit: 'percent',
        value: curRates.deliveryRate,
        previousValue: prevRates.deliveryRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.delivered,
        denominator: curRates.deliveryDenominator,
        formula: 'Delivered ÷ Sent',
        denominatorSource: 'sent',
        usesFallbackDenominator: false,
      }),
      openRate: computeKpiMetric({
        key: 'openRate',
        label: 'Open Rate',
        unit: 'percent',
        value: curRates.openRate,
        previousValue: prevRates.openRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.uniqueOpens,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unique Opens ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unique Opens ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      clickRate: computeKpiMetric({
        key: 'clickRate',
        label: 'Click Rate',
        unit: 'percent',
        value: curRates.clickRate,
        previousValue: prevRates.clickRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.uniqueClicks,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unique Clicks ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unique Clicks ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      unsubscribeRate: computeKpiMetric({
        key: 'unsubscribeRate',
        label: 'Unsubscribe Rate',
        unit: 'percent',
        value: curRates.unsubscribeRate,
        previousValue: prevRates.unsubscribeRate,
        hasPreviousData,
        higherIsBetter: false,
        numerator: cur.unsubscribes,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unsubscribes ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unsubscribes ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      complaintRate: computeKpiMetric({
        key: 'complaintRate',
        label: 'Complaint Rate',
        unit: 'percent',
        value: curRates.complaintRate,
        previousValue: prevRates.complaintRate,
        hasPreviousData,
        higherIsBetter: false,
        numerator: cur.spamComplaints,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Spam Complaints ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Spam Complaints ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
    },
    series: seriesList,
    senderDomains,
    performanceTable: {
      rows: performanceRows,
      totals: {
        totalSent: cur.totalSent,
        totalAccepted: cur.totalAccepted,
        delivered: cur.delivered,
        bounced: cur.bounced,
        softBounced: cur.softBounced,
        hardBounced: cur.hardBounced,
        uniqueOpens: cur.uniqueOpens,
        uniqueClicks: cur.uniqueClicks,
        totalClicks: cur.totalClicks,
        unsubscribes: cur.unsubscribes,
        spamComplaints: cur.spamComplaints,
        cost: cur.totalCost,
        currency: dominantCurrency,
      },
    },
    summary: {
      totalContacts: input.extras.totalContacts,
      globalSuppressed: input.extras.globalSuppressed,
      campaignSuppressed: input.extras.campaignSuppressed,
      recentSuppressed: input.extras.recentSuppressed,
      queued: cur.queued,
      failed: cur.failed,
      skipped: cur.skipped,
      totalCost: cur.totalCost,
      costPerEmail: cur.totalSent > 0 ? round4(cur.totalCost / cur.totalSent) : env.EMAIL_COST_PER_EMAIL,
      currency: dominantCurrency,
      syncedMessages: cur.syncedMessages,
      unmatchedProviderMessages: cur.unmatchedMessages,
      unmatchedProviderCost: cur.unmatchedCost,
      accountBalance: input.extras.accountBalance,
    },
  };
}

export async function getAnalyzeDashboard(params: {
  range?: AnalyticsRange;
  from?: Date;
  to?: Date;
  campaignId?: string;
} = {}): Promise<AnalyzeDashboardPayload> {
  const range: AnalyticsRange = params.range ?? '30d';
  const campaignId = params.campaignId;

  const now = new Date();
  const { windowStart, windowEnd, prevStart, prevEnd, bucketUnit, bucketCount } = resolveAnalyticsWindow({
    range,
    from: params.from,
    to: params.to,
    now,
  });
  const suppressedSince = new Date(now.getTime() - 30 * 86400_000);
  const bucketFormat = bucketUnit === 'hour' ? 'YYYY-MM-DD"T"HH24' : 'YYYY-MM-DD';

  const [policy, telemetryMeta] = await Promise.all([
    getDeliveryPolicy(),
    getPersistedProviderTelemetry(),
  ]);
  const defaultDomain = extractEmailDomain(policy.fromEmail || env.EMAIL_FROM_EMAIL, 'unknown');
  const fallbackCost = env.EMAIL_COST_PER_EMAIL;
  const fallbackCurrency = env.EMAIL_COST_CURRENCY;

  const sendCampaignSql = campaignId ? Prisma.sql`AND s.campaign_id = ${campaignId}` : Prisma.empty;
  const eventCampaignSql = campaignId
    ? Prisma.sql`AND (
        w.campaign_id = ${campaignId}
        OR (
          w.campaign_id IS NULL
          AND w.provider_message_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM send_logs sl
            WHERE sl.campaign_id = ${campaignId} AND sl.provider_message_id = w.provider_message_id
          )
        )
      )`
    : Prisma.empty;

  const [
    sendAggRows,
    webhookAggRows,
    unmatchedAggRows,
    sendSeriesRows,
    webhookSeriesRows,
    domainSendRows,
    domainEventRows,
    campaignPerfRows,
    campaignEventRows,
    totalContacts,
    globalSuppressed,
    recentSuppressed,
    selectedCampaign,
  ] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        period: string;
        totalSent: number;
        totalAccepted: number;
        queued: number;
        failed: number;
        skipped: number;
        deliveredDirect: number;
        bouncedDirect: number;
        complainedDirect: number;
        totalCost: number;
        syncedMessages: number;
        currency: string | null;
      }>
    >`
      SELECT
        CASE WHEN COALESCE(s.sent_at, s.created_at) >= ${windowStart} THEN 'cur' ELSE 'prev' END AS period,
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalSent",
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalAccepted",
        COUNT(*) FILTER (WHERE s.status = 'QUEUED')::int AS "queued",
        COUNT(*) FILTER (WHERE s.status = 'FAILED')::int AS "failed",
        COUNT(*) FILTER (WHERE s.status = 'SKIPPED')::int AS "skipped",
        COUNT(*) FILTER (WHERE s.delivered_at IS NOT NULL)::int AS "deliveredDirect",
        COUNT(*) FILTER (WHERE s.status = 'BOUNCED')::int AS "bouncedDirect",
        COUNT(*) FILTER (WHERE s.status = 'COMPLAINED')::int AS "complainedDirect",
        COALESCE(SUM(COALESCE(s.cost, CASE WHEN s.status = 'SENT' THEN ${fallbackCost} ELSE 0 END)), 0)::float8 AS "totalCost",
        COUNT(*) FILTER (WHERE s.cost IS NOT NULL)::int AS "syncedMessages",
        MAX(s.currency) AS "currency"
      FROM send_logs s
      WHERE COALESCE(s.sent_at, s.created_at) >= ${prevStart}
        AND COALESCE(s.sent_at, s.created_at) <= ${windowEnd}
        ${sendCampaignSql}
      GROUP BY 1
    `,
    prisma.$queryRaw<
      Array<{
        period: string;
        delivered: number;
        hardBounced: number;
        softBounced: number;
        uniqueOpens: number;
        uniqueClicks: number;
        totalClicks: number;
        unsubscribes: number;
        spamComplaints: number;
      }>
    >`
      SELECT
        CASE WHEN COALESCE(w.event_at, w.created_at) >= ${windowStart} THEN 'cur' ELSE 'prev' END AS period,
        COUNT(DISTINCT CASE WHEN w.event_type = 'delivered' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "delivered",
        COUNT(DISTINCT CASE WHEN w.event_type = 'hard_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "hardBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'soft_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "softBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'opened' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueOpens",
        COUNT(DISTINCT CASE WHEN w.event_type = 'clicked' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueClicks",
        COUNT(*) FILTER (WHERE w.event_type = 'clicked')::int AS "totalClicks",
        COUNT(DISTINCT CASE WHEN w.event_type = 'unsubscribed' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "unsubscribes",
        COUNT(DISTINCT CASE WHEN w.event_type = 'spam_complaint' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "spamComplaints"
      FROM webhook_events w
      WHERE COALESCE(w.event_at, w.created_at) >= ${prevStart}
        AND COALESCE(w.event_at, w.created_at) <= ${windowEnd}
        ${eventCampaignSql}
      GROUP BY 1
    `,
    campaignId
      ? Promise.resolve([] as Array<{ period: string; unmatchedMessages: number; unmatchedCost: number }>)
      : prisma.$queryRaw<Array<{ period: string; unmatchedMessages: number; unmatchedCost: number }>>`
          SELECT
            CASE WHEN COALESCE(p.sent_at, p.synced_at) >= ${windowStart} THEN 'cur' ELSE 'prev' END AS period,
            COUNT(*)::int AS "unmatchedMessages",
            COALESCE(SUM(p.cost), 0)::float8 AS "unmatchedCost"
          FROM provider_cost_logs p
          WHERE COALESCE(p.sent_at, p.synced_at) >= ${prevStart}
            AND COALESCE(p.sent_at, p.synced_at) <= ${windowEnd}
            AND NOT EXISTS (SELECT 1 FROM send_logs s WHERE s.provider_message_id = p.message_id)
          GROUP BY 1
        `,
    prisma.$queryRaw<Array<{ bucket: string; sent: number; accepted: number }>>`
      SELECT
        to_char(date_trunc(${bucketUnit}::text, COALESCE(s.sent_at, s.created_at) AT TIME ZONE 'UTC'), ${bucketFormat}) AS bucket,
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "sent",
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "accepted"
      FROM send_logs s
      WHERE COALESCE(s.sent_at, s.created_at) >= ${windowStart}
        AND COALESCE(s.sent_at, s.created_at) <= ${windowEnd}
        ${sendCampaignSql}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.$queryRaw<
      Array<{
        bucket: string;
        delivered: number;
        opened: number;
        clicked: number;
        hardBounced: number;
        softBounced: number;
        unsubscribed: number;
        complained: number;
      }>
    >`
      SELECT
        to_char(date_trunc(${bucketUnit}::text, COALESCE(w.event_at, w.created_at) AT TIME ZONE 'UTC'), ${bucketFormat}) AS bucket,
        COUNT(DISTINCT CASE WHEN w.event_type = 'delivered' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "delivered",
        COUNT(*) FILTER (WHERE w.event_type = 'opened')::int AS "opened",
        COUNT(*) FILTER (WHERE w.event_type = 'clicked')::int AS "clicked",
        COUNT(DISTINCT CASE WHEN w.event_type = 'hard_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "hardBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'soft_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "softBounced",
        COUNT(*) FILTER (WHERE w.event_type = 'unsubscribed')::int AS "unsubscribed",
        COUNT(*) FILTER (WHERE w.event_type = 'spam_complaint')::int AS "complained"
      FROM webhook_events w
      WHERE COALESCE(w.event_at, w.created_at) >= ${windowStart}
        AND COALESCE(w.event_at, w.created_at) <= ${windowEnd}
        ${eventCampaignSql}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.$queryRaw<
      Array<{
        domain: string;
        totalSent: number;
        totalAccepted: number;
        totalCost: number;
        currency: string | null;
      }>
    >`
      SELECT
        COALESCE(NULLIF(LOWER(SPLIT_PART(REGEXP_REPLACE(COALESCE(s.from_email, ''), '^.*<([^>]+)>.*$', '\\1'), '@', 2)), ''), ${defaultDomain}) AS domain,
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalSent",
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalAccepted",
        COALESCE(SUM(COALESCE(s.cost, CASE WHEN s.status = 'SENT' THEN ${fallbackCost} ELSE 0 END)), 0)::float8 AS "totalCost",
        MAX(s.currency) AS "currency"
      FROM send_logs s
      WHERE COALESCE(s.sent_at, s.created_at) >= ${windowStart}
        AND COALESCE(s.sent_at, s.created_at) <= ${windowEnd}
        ${sendCampaignSql}
      GROUP BY 1
      ORDER BY "totalSent" DESC, domain ASC
    `,
    prisma.$queryRaw<
      Array<{
        domain: string;
        delivered: number;
        hardBounced: number;
        softBounced: number;
        uniqueOpens: number;
        uniqueClicks: number;
        totalClicks: number;
        unsubscribes: number;
        spamComplaints: number;
      }>
    >`
      SELECT
        COALESCE(NULLIF(LOWER(SPLIT_PART(REGEXP_REPLACE(COALESCE(s.from_email, ''), '^.*<([^>]+)>.*$', '\\1'), '@', 2)), ''), ${defaultDomain}) AS domain,
        COUNT(DISTINCT CASE WHEN w.event_type = 'delivered' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "delivered",
        COUNT(DISTINCT CASE WHEN w.event_type = 'hard_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "hardBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'soft_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "softBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'opened' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueOpens",
        COUNT(DISTINCT CASE WHEN w.event_type = 'clicked' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueClicks",
        COUNT(*) FILTER (WHERE w.event_type = 'clicked')::int AS "totalClicks",
        COUNT(DISTINCT CASE WHEN w.event_type = 'unsubscribed' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "unsubscribes",
        COUNT(DISTINCT CASE WHEN w.event_type = 'spam_complaint' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "spamComplaints"
      FROM webhook_events w
      LEFT JOIN send_logs s ON s.provider_message_id = w.provider_message_id AND w.provider_message_id IS NOT NULL
      WHERE COALESCE(w.event_at, w.created_at) >= ${windowStart}
        AND COALESCE(w.event_at, w.created_at) <= ${windowEnd}
        ${eventCampaignSql}
      GROUP BY 1
    `,
    prisma.$queryRaw<
      Array<{
        id: string;
        name: string;
        status: string;
        totalSent: number;
        totalAccepted: number;
        totalCost: number;
        currency: string | null;
      }>
    >`
      SELECT
        c.id,
        c.name,
        c.status::text AS "status",
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalSent",
        COUNT(*) FILTER (WHERE s.status IN ('SENT', 'BOUNCED', 'COMPLAINED'))::int AS "totalAccepted",
        COALESCE(SUM(COALESCE(s.cost, CASE WHEN s.status = 'SENT' THEN ${fallbackCost} ELSE 0 END)), 0)::float8 AS "totalCost",
        MAX(s.currency) AS "currency"
      FROM send_logs s
      JOIN campaigns c ON c.id = s.campaign_id
      WHERE COALESCE(s.sent_at, s.created_at) >= ${windowStart}
        AND COALESCE(s.sent_at, s.created_at) <= ${windowEnd}
        ${sendCampaignSql}
      GROUP BY c.id, c.name, c.status
      ORDER BY "totalSent" DESC, c.name ASC
      LIMIT 50
    `,
    prisma.$queryRaw<
      Array<{
        campaignId: string;
        delivered: number;
        hardBounced: number;
        softBounced: number;
        uniqueOpens: number;
        uniqueClicks: number;
        totalClicks: number;
        unsubscribes: number;
        spamComplaints: number;
      }>
    >`
      SELECT
        COALESCE(w.campaign_id, s.campaign_id, 'direct_api') AS "campaignId",
        COUNT(DISTINCT CASE WHEN w.event_type = 'delivered' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "delivered",
        COUNT(DISTINCT CASE WHEN w.event_type = 'hard_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "hardBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'soft_bounce' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "softBounced",
        COUNT(DISTINCT CASE WHEN w.event_type = 'opened' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueOpens",
        COUNT(DISTINCT CASE WHEN w.event_type = 'clicked' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "uniqueClicks",
        COUNT(*) FILTER (WHERE w.event_type = 'clicked')::int AS "totalClicks",
        COUNT(DISTINCT CASE WHEN w.event_type = 'unsubscribed' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "unsubscribes",
        COUNT(DISTINCT CASE WHEN w.event_type = 'spam_complaint' THEN COALESCE(w.provider_message_id, LOWER(w.recipient_email), w.id) END)::int AS "spamComplaints"
      FROM webhook_events w
      LEFT JOIN send_logs s ON s.provider_message_id = w.provider_message_id AND w.provider_message_id IS NOT NULL
      WHERE COALESCE(w.event_at, w.created_at) >= ${windowStart}
        AND COALESCE(w.event_at, w.created_at) <= ${windowEnd}
        ${eventCampaignSql}
      GROUP BY 1
    `,
    prisma.contact.count(),
    prisma.suppression.count(),
    prisma.suppression.count({ where: { createdAt: { gte: suppressedSince } } }),
    campaignId
      ? prisma.campaign.findUnique({
          where: { id: campaignId },
          select: {
            suppressedCount: true,
            list: { select: { _count: { select: { contacts: true } } } },
          },
        })
      : Promise.resolve(null),
  ]);

  const toPeriodCounts = (period: 'cur' | 'prev'): PeriodCounts => {
    const sRow = sendAggRows.find((r) => r.period === period);
    const wRow = webhookAggRows.find((r) => r.period === period);
    const uRow = unmatchedAggRows.find((r) => r.period === period);

    const totalSent = sRow?.totalSent ?? 0;
    const totalAccepted = (sRow?.totalAccepted ?? 0) + (uRow?.unmatchedMessages ?? 0);
    const delivered = Math.max(sRow?.deliveredDirect ?? 0, wRow?.delivered ?? 0);
    const hardBounced = Math.max(sRow?.bouncedDirect ?? 0, wRow?.hardBounced ?? 0);
    const softBounced = wRow?.softBounced ?? 0;
    const spamComplaints = Math.max(sRow?.complainedDirect ?? 0, wRow?.spamComplaints ?? 0);
    const sendCost = sRow?.totalCost ?? 0;
    const unmatchedCost = uRow?.unmatchedCost ?? 0;
    const unmatchedMessages = uRow?.unmatchedMessages ?? 0;

    return {
      totalSent: totalSent + unmatchedMessages,
      totalAccepted,
      delivered,
      hardBounced,
      softBounced,
      bounced: hardBounced + softBounced,
      uniqueOpens: wRow?.uniqueOpens ?? 0,
      uniqueClicks: wRow?.uniqueClicks ?? 0,
      totalClicks: wRow?.totalClicks ?? 0,
      unsubscribes: wRow?.unsubscribes ?? 0,
      spamComplaints,
      queued: sRow?.queued ?? 0,
      failed: sRow?.failed ?? 0,
      skipped: sRow?.skipped ?? 0,
      totalCost: round4(sendCost + unmatchedCost),
      syncedMessages: (sRow?.syncedMessages ?? 0) + unmatchedMessages,
      unmatchedMessages,
      unmatchedCost: round4(unmatchedCost),
    };
  };

  const cur = toPeriodCounts('cur');
  const prev = toPeriodCounts('prev');
  const hasPreviousData = prev.totalSent > 0 || prev.totalAccepted > 0 || prev.delivered > 0;

  const curRates = computeStandardizedRates(cur);
  const prevRates = computeStandardizedRates(prev);

  const unitMs = bucketUnit === 'hour' ? 3600_000 : 86400_000;
  const currentEndTick = Math.floor(windowEnd.getTime() / unitMs);
  const seriesMap = new Map<string, DeliveryTimeBucket>();
  const seriesList: DeliveryTimeBucket[] = [];

  for (let i = bucketCount - 1; i >= 0; i -= 1) {
    const bucketDate = new Date((currentEndTick - i) * unitMs);
    const key = formatBucketKey(bucketDate, bucketUnit);
    if (!seriesMap.has(key)) {
      const entry: DeliveryTimeBucket = {
        bucket: key,
        label: formatBucketLabel(key, bucketUnit),
        sent: 0,
        accepted: 0,
        delivered: 0,
        opened: 0,
        clicked: 0,
        bounced: 0,
        softBounced: 0,
        hardBounced: 0,
        unsubscribed: 0,
        complained: 0,
      };
      seriesMap.set(key, entry);
      seriesList.push(entry);
    }
  }

  for (const row of sendSeriesRows) {
    const bucket = seriesMap.get(row.bucket);
    if (bucket) {
      bucket.sent += row.sent;
      bucket.accepted += row.accepted;
    }
  }
  for (const row of webhookSeriesRows) {
    const bucket = seriesMap.get(row.bucket);
    if (bucket) {
      bucket.delivered += row.delivered;
      bucket.opened += row.opened;
      bucket.clicked += row.clicked;
      bucket.hardBounced += row.hardBounced;
      bucket.softBounced += row.softBounced;
      bucket.bounced += row.hardBounced + row.softBounced;
      bucket.unsubscribed += row.unsubscribed;
      bucket.complained += row.complained;
    }
  }

  const dominantCurrency =
    sendAggRows.find((r) => r.period === 'cur')?.currency ||
    telemetryMeta.accountBalance?.currency ||
    fallbackCurrency;

  const domainEventByName = new Map(domainEventRows.map((row) => [row.domain, row]));
  const allDomainNames = new Set([
    ...domainSendRows.map((d) => d.domain),
    ...domainEventRows.map((d) => d.domain),
  ]);
  const senderDomains: SenderDomainMetric[] = Array.from(allDomainNames)
    .map((domain) => {
      const s = domainSendRows.find((r) => r.domain === domain);
      const ev = domainEventByName.get(domain);
      const totalSent = s?.totalSent ?? 0;
      const totalAccepted = s?.totalAccepted ?? 0;
      const delivered = ev?.delivered ?? 0;
      const hardBounced = ev?.hardBounced ?? 0;
      const softBounced = ev?.softBounced ?? 0;
      const bounced = hardBounced + softBounced;
      const uniqueOpens = ev?.uniqueOpens ?? 0;
      const uniqueClicks = ev?.uniqueClicks ?? 0;
      const domRates = computeStandardizedRates({
        totalSent,
        totalAccepted,
        delivered,
        uniqueOpens,
        uniqueClicks,
        unsubscribes: ev?.unsubscribes ?? 0,
        spamComplaints: ev?.spamComplaints ?? 0,
      });
      return {
        domain,
        totalSent,
        totalAccepted,
        delivered,
        deliveryRate: domRates.deliveryRate,
        bounced,
        softBounced,
        hardBounced,
        uniqueOpens,
        openRate: domRates.openRate,
        uniqueClicks,
        totalClicks: ev?.totalClicks ?? 0,
        clickRate: domRates.clickRate,
        unsubscribes: ev?.unsubscribes ?? 0,
        spamComplaints: ev?.spamComplaints ?? 0,
        cost: round4(s?.totalCost ?? 0),
        currency: s?.currency || dominantCurrency,
        usesAcceptedFallback: domRates.usesAcceptedFallback,
        rateDenominatorSource: domRates.engagementDenominatorSource,
      };
    })
    .sort((a, b) => b.totalSent - a.totalSent || a.domain.localeCompare(b.domain));

  const perfEventById = new Map(campaignEventRows.map((row) => [row.campaignId, row]));
  const performanceRows: PerformanceRow[] = campaignPerfRows.map((c) => {
    const ev = perfEventById.get(c.id);
    const hardBounced = ev?.hardBounced ?? 0;
    const softBounced = ev?.softBounced ?? 0;
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      isDirectApi: false,
      totalSent: c.totalSent,
      totalAccepted: c.totalAccepted,
      delivered: ev?.delivered ?? 0,
      bounced: hardBounced + softBounced,
      softBounced,
      hardBounced,
      uniqueOpens: ev?.uniqueOpens ?? 0,
      uniqueClicks: ev?.uniqueClicks ?? 0,
      totalClicks: ev?.totalClicks ?? 0,
      unsubscribes: ev?.unsubscribes ?? 0,
      spamComplaints: ev?.spamComplaints ?? 0,
      cost: round4(c.totalCost),
      currency: c.currency || dominantCurrency,
    };
  });

  return {
    range,
    bucketUnit,
    campaignId: campaignId ?? null,
    freshness: {
      computedAt: now.toISOString(),
      lastSyncedAt: telemetryMeta.lastSyncAt ?? telemetryMeta.accountBalance?.syncedAt ?? null,
    },
    dataQuality: {
      deliveryWebhookAvailable: curRates.deliveryWebhookAvailable,
      usesAcceptedFallback: curRates.usesAcceptedFallback,
      engagementDenominator: curRates.engagementDenominatorSource,
      fallbackReason: curRates.fallbackReason,
    },
    window: {
      start: windowStart.toISOString(),
      end: windowEnd.toISOString(),
      previousStart: prevStart.toISOString(),
      previousEnd: prevEnd.toISOString(),
    },
    kpis: {
      totalAccepted: computeKpiMetric({
        key: 'totalAccepted',
        label: 'Total Accepted',
        unit: 'count',
        value: cur.totalAccepted,
        previousValue: prev.totalAccepted,
        hasPreviousData,
        higherIsBetter: true,
        formula: 'Messages accepted by the provider (not rejected at submission)',
      }),
      totalSent: computeKpiMetric({
        key: 'totalSent',
        label: 'Total Sent',
        unit: 'count',
        value: cur.totalSent,
        previousValue: prev.totalSent,
        hasPreviousData,
        higherIsBetter: true,
        formula: 'Total attempted outbound sends (Sent + Bounced + Complained + Direct API)',
      }),
      deliveryRate: computeKpiMetric({
        key: 'deliveryRate',
        label: 'Delivery Rate',
        unit: 'percent',
        value: curRates.deliveryRate,
        previousValue: prevRates.deliveryRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.delivered,
        denominator: curRates.deliveryDenominator,
        formula: 'Delivered ÷ Sent',
        denominatorSource: 'sent',
        usesFallbackDenominator: false,
      }),
      openRate: computeKpiMetric({
        key: 'openRate',
        label: 'Open Rate',
        unit: 'percent',
        value: curRates.openRate,
        previousValue: prevRates.openRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.uniqueOpens,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unique Opens ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unique Opens ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      clickRate: computeKpiMetric({
        key: 'clickRate',
        label: 'Click Rate',
        unit: 'percent',
        value: curRates.clickRate,
        previousValue: prevRates.clickRate,
        hasPreviousData,
        higherIsBetter: true,
        numerator: cur.uniqueClicks,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unique Clicks ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unique Clicks ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      unsubscribeRate: computeKpiMetric({
        key: 'unsubscribeRate',
        label: 'Unsubscribe Rate',
        unit: 'percent',
        value: curRates.unsubscribeRate,
        previousValue: prevRates.unsubscribeRate,
        hasPreviousData,
        higherIsBetter: false,
        numerator: cur.unsubscribes,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Unsubscribes ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Unsubscribes ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
      complaintRate: computeKpiMetric({
        key: 'complaintRate',
        label: 'Complaint Rate',
        unit: 'percent',
        value: curRates.complaintRate,
        previousValue: prevRates.complaintRate,
        hasPreviousData,
        higherIsBetter: false,
        numerator: cur.spamComplaints,
        denominator: curRates.engagementDenominator,
        formula: curRates.usesAcceptedFallback
          ? 'Spam Complaints ÷ Accepted (Fallback — delivery webhook unavailable)'
          : 'Spam Complaints ÷ Delivered',
        denominatorSource: curRates.engagementDenominatorSource,
        usesFallbackDenominator: curRates.usesAcceptedFallback,
      }),
    },
    series: seriesList,
    senderDomains,
    performanceTable: {
      rows: performanceRows,
      totals: {
        totalSent: cur.totalSent,
        totalAccepted: cur.totalAccepted,
        delivered: cur.delivered,
        bounced: cur.bounced,
        softBounced: cur.softBounced,
        hardBounced: cur.hardBounced,
        uniqueOpens: cur.uniqueOpens,
        uniqueClicks: cur.uniqueClicks,
        totalClicks: cur.totalClicks,
        unsubscribes: cur.unsubscribes,
        spamComplaints: cur.spamComplaints,
        cost: cur.totalCost,
        currency: dominantCurrency,
      },
    },
    summary: {
      totalContacts: selectedCampaign?.list._count.contacts ?? totalContacts,
      globalSuppressed,
      campaignSuppressed: selectedCampaign ? selectedCampaign.suppressedCount : globalSuppressed,
      recentSuppressed,
      queued: cur.queued,
      failed: cur.failed,
      skipped: cur.skipped,
      totalCost: cur.totalCost,
      costPerEmail: cur.totalSent > 0 ? round4(cur.totalCost / cur.totalSent) : fallbackCost,
      currency: dominantCurrency,
      syncedMessages: cur.syncedMessages,
      unmatchedProviderMessages: cur.unmatchedMessages,
      unmatchedProviderCost: cur.unmatchedCost,
      accountBalance: telemetryMeta.accountBalance,
    },
  };
}
