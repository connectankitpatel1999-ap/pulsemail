import crypto from 'node:crypto';
import IORedis from 'ioredis';
import { EnrollmentStatus, Prisma, SendStatus, SuppressionReason } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { stopAllEnrollmentsForEmail } from './sequenceEngine';

export type NormalizedEventType =
  | 'hard_bounce'
  | 'soft_bounce'
  | 'spam_complaint'
  | 'delivered'
  | 'opened'
  | 'clicked'
  | 'unsubscribed'
  | 'other';

export interface NormalizedProviderEvent {
  provider: string;
  eventType: NormalizedEventType;
  email?: string;
  messageId?: string;
  bulkId?: string;
  campaignId?: string;
  reason?: string;
  cost?: number | null;
  currency?: string | null;
  eventAt?: Date;
  externalEventKey?: string;
  rawPayload: unknown;
}

export interface ProviderCostInput {
  provider: string;
  messageId: string;
  bulkId?: string;
  recipientEmail: string;
  fromEmail?: string;
  statusGroup?: string;
  statusName?: string;
  errorName?: string;
  errorDescription?: string;
  cost: number;
  currency: string;
  messageCount: number;
  sentAt?: Date;
  doneAt?: Date;
  campaignId?: string;
  rawPayload: unknown;
}

export interface ProviderBalanceSnapshot {
  balance: number;
  currency: string;
  syncedAt: string;
}

export interface ProviderSyncResult {
  skipped: boolean;
  reason?: string;
  logsFetched: number;
  reportsFetched: number;
  upsertedCostLogs: number;
  updatedSendLogs: number;
  storedEvents: number;
  deduplicatedEvents: number;
  suppressedCount: number;
  balance: ProviderBalanceSnapshot | null;
  errors: string[];
}

const SYNC_COOLDOWN_MS = 15_000;
const MAX_LOG_PAGES = 50;
const MAX_REPORT_PAGES = 25;
const LOG_PAGE_LIMIT = 1000;
const MATCH_LOOKUP_CHUNK_SIZE = 500;
const TELEMETRY_BALANCE_KEY = 'pulsemail:telemetry:balance';
const TELEMETRY_LAST_SYNC_KEY = 'pulsemail:telemetry:last_sync_at';
const DB_LAST_SYNC_SETTING_KEY = 'TELEMETRY_LAST_SYNC_AT';
const DB_BALANCE_SETTING_KEY = 'TELEMETRY_BALANCE_SNAPSHOT';
const TELEMETRY_REDIS_TIMEOUT_MS = 800;

let lastSyncAtMs = 0;
let lastSyncAtIso: string | null = null;
let lastSyncResult: ProviderSyncResult | null = null;
let cachedBalance: ProviderBalanceSnapshot | null = null;
let inFlightSync: Promise<ProviderSyncResult> | null = null;
let telemetryRedis: IORedis | null = null;

function getTelemetryRedisClient(): IORedis {
  if (!telemetryRedis || telemetryRedis.status === 'end') {
    telemetryRedis = new IORedis(env.REDIS_URL, {
      connectTimeout: TELEMETRY_REDIS_TIMEOUT_MS,
      commandTimeout: TELEMETRY_REDIS_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    telemetryRedis.on('error', () => {
      // Non-fatal fallback to in-memory telemetry cache
    });
  }
  return telemetryRedis;
}

async function persistTelemetryMeta(
  syncedAtIso: string,
  balance: ProviderBalanceSnapshot | null
): Promise<void> {
  lastSyncAtIso = syncedAtIso;
  try {
    await prisma.systemSetting.upsert({
      where: { key: DB_LAST_SYNC_SETTING_KEY },
      update: { value: syncedAtIso, encrypted: false, category: 'telemetry' },
      create: {
        key: DB_LAST_SYNC_SETTING_KEY,
        value: syncedAtIso,
        encrypted: false,
        category: 'telemetry',
      },
    });
    if (balance) {
      await prisma.systemSetting.upsert({
        where: { key: DB_BALANCE_SETTING_KEY },
        update: { value: JSON.stringify(balance), encrypted: false, category: 'telemetry' },
        create: {
          key: DB_BALANCE_SETTING_KEY,
          value: JSON.stringify(balance),
          encrypted: false,
          category: 'telemetry',
        },
      });
    }
  } catch {
    // Non-fatal in test/DB-unavailable environments
  }
  try {
    const redis = getTelemetryRedisClient();
    if (redis.status === 'wait') {
      await redis.connect();
    }
    await redis.set(TELEMETRY_LAST_SYNC_KEY, syncedAtIso);
    if (balance) {
      await redis.set(TELEMETRY_BALANCE_KEY, JSON.stringify(balance));
    }
  } catch {
    // Non-fatal when Redis is unavailable (e.g. unit tests)
  }
}

export async function getPersistedProviderTelemetry(): Promise<{
  lastSyncAt: string | null;
  accountBalance: ProviderBalanceSnapshot | null;
}> {
  if (cachedBalance && lastSyncAtIso) {
    return { lastSyncAt: lastSyncAtIso, accountBalance: cachedBalance };
  }

  try {
    const redis = getTelemetryRedisClient();
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const [rawSync, rawBalance] = await Promise.all([
      redis.get(TELEMETRY_LAST_SYNC_KEY),
      redis.get(TELEMETRY_BALANCE_KEY),
    ]);
    const parsedBalance = rawBalance ? (JSON.parse(rawBalance) as ProviderBalanceSnapshot) : null;
    if (parsedBalance && typeof parsedBalance.balance === 'number') {
      cachedBalance = parsedBalance;
    }
    if (rawSync) {
      lastSyncAtIso = rawSync;
    }
  } catch {
    if (telemetryRedis && telemetryRedis.status !== 'ready') {
      telemetryRedis.disconnect(false);
    }
  }

  if (!lastSyncAtIso || !cachedBalance) {
    try {
      const dbRows = await prisma.systemSetting.findMany({
        where: { key: { in: [DB_LAST_SYNC_SETTING_KEY, DB_BALANCE_SETTING_KEY] } },
        select: { key: true, value: true },
      });
      for (const row of dbRows) {
        if (row.key === DB_LAST_SYNC_SETTING_KEY && row.value && !lastSyncAtIso) {
          lastSyncAtIso = row.value;
        } else if (row.key === DB_BALANCE_SETTING_KEY && row.value && !cachedBalance) {
          const parsed = JSON.parse(row.value) as ProviderBalanceSnapshot;
          if (parsed && typeof parsed.balance === 'number') {
            cachedBalance = parsed;
          }
        }
      }
    } catch {
      // Non-fatal when DB is unavailable
    }
  }

  return {
    lastSyncAt: lastSyncAtIso,
    accountBalance: cachedBalance,
  };
}

export function getCachedProviderBalance(): ProviderBalanceSnapshot | null {
  return cachedBalance;
}

export function resetSyncStateForTests(): void {
  lastSyncAtMs = 0;
  lastSyncAtIso = null;
  lastSyncResult = null;
  cachedBalance = null;
  inFlightSync = null;
}

export function parseProviderTimestamp(value: unknown): Date | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Values below 1e12 represent epoch seconds; otherwise epoch milliseconds
    const ms = value < 1_000_000_000_000 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    // Normalize Infobip "+0000" / "-0500" offset to ISO "+00:00"
    const normalized = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  return undefined;
}

export function extractCampaignIdFromCallbackData(callbackData: unknown): string | undefined {
  if (!callbackData) return undefined;
  if (typeof callbackData === 'object' && !Array.isArray(callbackData)) {
    const cid = (callbackData as Record<string, unknown>).campaignId;
    return typeof cid === 'string' && cid.trim().length > 0 ? cid.trim() : undefined;
  }
  if (typeof callbackData === 'string') {
    const trimmed = callbackData.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed.campaignId === 'string' && parsed.campaignId.trim().length > 0) {
        return parsed.campaignId.trim();
      }
    } catch {
      // Plain-text callbackData is not JSON; ignore safely
    }
  }
  return undefined;
}

function stablePayloadHash(payload: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(payload ?? {})).digest('hex').slice(0, 12);
}

function classifyInfobipDeliveryStatus(
  statusGroupRaw: unknown,
  statusNameRaw: unknown,
  errorObj: Record<string, unknown> | undefined
): NormalizedEventType {
  const group = typeof statusGroupRaw === 'string' ? statusGroupRaw.toUpperCase() : '';
  const name = typeof statusNameRaw === 'string' ? statusNameRaw.toUpperCase() : '';
  const errorName = typeof errorObj?.name === 'string' ? errorObj.name.toUpperCase() : '';
  const isPermanent = errorObj?.permanent === true;

  if (group === 'DELIVERED') {
    return 'delivered';
  }
  if (group === 'UNDELIVERABLE' || group === 'REJECTED' || group === 'EXPIRED') {
    if (
      isPermanent ||
      name.includes('BLOCKLIST') ||
      name.includes('INVALID') ||
      name.includes('NOT_EXIST') ||
      errorName.includes('BLOCKLIST') ||
      errorName.includes('HARD_BOUNCE') ||
      errorName.includes('PERMANENT') ||
      errorName.includes('UNKNOWN_USER')
    ) {
      return 'hard_bounce';
    }
    return 'soft_bounce';
  }
  return 'other';
}

export function normalizeInfobipItem(
  item: Record<string, unknown>,
  source: 'log' | 'report' | 'webhook' = 'log'
): { event: NormalizedProviderEvent; costRecord?: ProviderCostInput } {
  const messageId = typeof item.messageId === 'string' && item.messageId.trim() ? item.messageId.trim() : undefined;
  const bulkId = typeof item.bulkId === 'string' && item.bulkId.trim() ? item.bulkId.trim() : undefined;
  const rawEmail =
    typeof item.recipient === 'string'
      ? item.recipient
      : typeof item.to === 'string'
      ? item.to
      : undefined;
  const email = rawEmail ? rawEmail.trim().toLowerCase() : undefined;
  const fromEmail = typeof item.from === 'string' ? item.from.trim().toLowerCase() : undefined;
  const campaignId = extractCampaignIdFromCallbackData(item.callbackData);

  const notificationRaw =
    typeof item.notificationType === 'string'
      ? item.notificationType
      : typeof item.event === 'string'
      ? item.event
      : undefined;

  const statusObj =
    item.status && typeof item.status === 'object' ? (item.status as Record<string, unknown>) : undefined;
  const errorObj =
    item.error && typeof item.error === 'object' ? (item.error as Record<string, unknown>) : undefined;
  const priceObj =
    item.price && typeof item.price === 'object' ? (item.price as Record<string, unknown>) : undefined;

  const sentAt = parseProviderTimestamp(item.sentAt ?? item.sendDateTime);
  const doneAt = parseProviderTimestamp(item.doneAt ?? item.eventDate ?? item.receivedAt);
  const eventAt = doneAt ?? sentAt;

  const messageCount =
    typeof item.messageCount === 'number' && Number.isFinite(item.messageCount) && item.messageCount > 0
      ? Math.round(item.messageCount)
      : 1;
  const rawPrice = priceObj?.pricePerMessage;
  const parsedPrice =
    typeof rawPrice === 'number' && Number.isFinite(rawPrice)
      ? rawPrice
      : typeof rawPrice === 'string' && rawPrice.trim() !== '' && Number.isFinite(Number(rawPrice))
      ? Number(rawPrice)
      : null;
  const totalCost = parsedPrice !== null ? Number((parsedPrice * messageCount).toFixed(6)) : null;
  const currency =
    typeof priceObj?.currency === 'string' && priceObj.currency.trim()
      ? priceObj.currency.trim().toUpperCase()
      : env.EMAIL_COST_CURRENCY || 'INR';

  const statusGroup = typeof statusObj?.groupName === 'string' ? statusObj.groupName : undefined;
  const statusName = typeof statusObj?.name === 'string' ? statusObj.name : undefined;
  const errorName = typeof errorObj?.name === 'string' ? errorObj.name : undefined;
  const errorDescription =
    typeof errorObj?.description === 'string'
      ? errorObj.description
      : typeof statusObj?.description === 'string'
      ? statusObj.description
      : undefined;

  let eventType: NormalizedEventType = 'other';
  let reason: string | undefined;

  if (notificationRaw && !statusObj) {
    const nt = notificationRaw.trim().toUpperCase();
    if (nt === 'OPENED' || nt === 'OPEN') eventType = 'opened';
    else if (nt === 'CLICKED' || nt === 'CLICK') eventType = 'clicked';
    else if (nt === 'COMPLAINED' || nt === 'SPAM' || nt === 'SPAM_COMPLAINT') eventType = 'spam_complaint';
    else if (nt === 'LATE_BOUNCE' || nt === 'HARD_BOUNCE' || nt === 'BOUNCED') eventType = 'hard_bounce';
    else if (nt === 'SOFT_BOUNCE') eventType = 'soft_bounce';
    else if (nt === 'UNSUBSCRIBED' || nt === 'UNSUBSCRIBE') eventType = 'unsubscribed';
    else if (nt === 'DELIVERED') eventType = 'delivered';
    else eventType = 'other';
    reason =
      typeof item.url === 'string'
        ? `${nt}:${item.url}`
        : typeof item.reason === 'string'
        ? item.reason
        : nt;
  } else {
    eventType = classifyInfobipDeliveryStatus(statusGroup, statusName, errorObj);
    const reasonParts = [errorName, errorDescription].filter(
      (p) => p && p !== 'NO_ERROR' && p !== 'No Error'
    );
    reason = reasonParts.length > 0 ? reasonParts.join(': ') : statusName;
  }

  const isEngagementEvent =
    eventType === 'opened' ||
    eventType === 'clicked' ||
    eventType === 'unsubscribed' ||
    (source === 'webhook' && !statusObj);

  const externalEventKey = messageId
    ? isEngagementEvent
      ? `infobip:${eventType}:${messageId}:${eventAt ? eventAt.getTime() : stablePayloadHash(item)}`
      : `infobip:${eventType}:${messageId}`
    : `infobip:${eventType}:${email ?? 'unknown'}:${stablePayloadHash(item)}`;

  const costRecord: ProviderCostInput | undefined =
    messageId && email && (statusObj || parsedPrice !== null)
      ? {
          provider: 'infobip',
          messageId,
          bulkId,
          recipientEmail: email,
          fromEmail,
          statusGroup,
          statusName,
          errorName,
          errorDescription,
          cost: totalCost ?? 0,
          currency,
          messageCount,
          sentAt,
          doneAt,
          campaignId,
          rawPayload: item,
        }
      : undefined;

  return {
    event: {
      provider: 'infobip',
      eventType,
      email,
      messageId,
      bulkId,
      campaignId,
      reason,
      cost: totalCost,
      currency: totalCost !== null ? currency : null,
      eventAt,
      externalEventKey,
      rawPayload: item,
    },
    costRecord,
  };
}

export async function persistProviderCostAndEvents(
  events: NormalizedProviderEvent[],
  costRecords: ProviderCostInput[] = []
): Promise<{
  storedEvents: number;
  deduplicatedEvents: number;
  upsertedCostLogs: number;
  updatedSendLogs: number;
  suppressedCount: number;
}> {
  const msgIds = Array.from(
    new Set(
      [...events.map((e) => e.messageId), ...costRecords.map((c) => c.messageId)].filter(
        (id): id is string => Boolean(id)
      )
    )
  );
  const emails = Array.from(
    new Set(
      [...events.map((e) => e.email), ...costRecords.map((c) => c.recipientEmail)].filter(
        (email): email is string => Boolean(email)
      )
    )
  );

  const chunkArray = <T,>(items: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  };

  type MatchedLogRow = {
    id: string;
    campaignId: string;
    recipientEmail: string;
    providerMessageId: string | null;
    status: SendStatus;
    deliveredAt: Date | null;
  };
  const matchedSendLogs: MatchedLogRow[] = [];

  for (const idChunk of chunkArray(msgIds, MATCH_LOOKUP_CHUNK_SIZE)) {
    const rows = await prisma.sendLog.findMany({
      where: { providerMessageId: { in: idChunk } },
      select: {
        id: true,
        campaignId: true,
        recipientEmail: true,
        providerMessageId: true,
        status: true,
        deliveredAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    matchedSendLogs.push(...rows);
  }

  for (const emailChunk of chunkArray(emails, MATCH_LOOKUP_CHUNK_SIZE)) {
    const rows = await prisma.sendLog.findMany({
      where: { recipientEmail: { in: emailChunk } },
      select: {
        id: true,
        campaignId: true,
        recipientEmail: true,
        providerMessageId: true,
        status: true,
        deliveredAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    matchedSendLogs.push(...rows);
  }

  const campaignByMessageId = new Map<string, string>();
  const statusByMessageId = new Map<string, SendStatus>();
  const campaignByEmail = new Map<string, string>();

  for (const log of matchedSendLogs) {
    if (log.providerMessageId && !campaignByMessageId.has(log.providerMessageId)) {
      campaignByMessageId.set(log.providerMessageId, log.campaignId);
      statusByMessageId.set(log.providerMessageId, log.status);
    }
    const lower = log.recipientEmail.toLowerCase();
    if (!campaignByEmail.has(lower)) {
      campaignByEmail.set(lower, log.campaignId);
    }
  }

  let upsertedCostLogs = 0;
  let updatedSendLogs = 0;
  let storedEvents = 0;
  let deduplicatedEvents = 0;
  let suppressedCount = 0;

  for (const record of costRecords) {
    const resolvedCampaignId =
      record.campaignId ??
      campaignByMessageId.get(record.messageId) ??
      undefined;

    await prisma.providerCostLog.upsert({
      where: { messageId: record.messageId },
      update: {
        bulkId: record.bulkId ?? null,
        recipientEmail: record.recipientEmail,
        fromEmail: record.fromEmail ?? null,
        statusGroup: record.statusGroup ?? null,
        statusName: record.statusName ?? null,
        errorName: record.errorName ?? null,
        errorDescription: record.errorDescription ?? null,
        cost: record.cost,
        currency: record.currency,
        messageCount: record.messageCount,
        sentAt: record.sentAt ?? null,
        doneAt: record.doneAt ?? null,
        ...(resolvedCampaignId ? { campaignId: resolvedCampaignId } : {}),
        rawPayload: record.rawPayload as Prisma.InputJsonValue,
        syncedAt: new Date(),
      },
      create: {
        provider: record.provider,
        messageId: record.messageId,
        bulkId: record.bulkId ?? null,
        recipientEmail: record.recipientEmail,
        fromEmail: record.fromEmail ?? null,
        statusGroup: record.statusGroup ?? null,
        statusName: record.statusName ?? null,
        errorName: record.errorName ?? null,
        errorDescription: record.errorDescription ?? null,
        cost: record.cost,
        currency: record.currency,
        messageCount: record.messageCount,
        sentAt: record.sentAt ?? null,
        doneAt: record.doneAt ?? null,
        campaignId: resolvedCampaignId ?? null,
        rawPayload: record.rawPayload as Prisma.InputJsonValue,
      },
    });
    upsertedCostLogs += 1;

    const sendUpdateData: Prisma.SendLogUpdateManyMutationInput = {
      cost: record.cost,
      currency: record.currency,
      ...(record.fromEmail ? { fromEmail: record.fromEmail } : {}),
      ...(record.bulkId ? { providerBulkId: record.bulkId } : {}),
      ...(record.statusGroup?.toUpperCase() === 'DELIVERED' && record.doneAt
        ? { deliveredAt: record.doneAt }
        : {}),
    };

    const updated = await prisma.sendLog.updateMany({
      where: { providerMessageId: record.messageId },
      data: sendUpdateData,
    });
    updatedSendLogs += updated.count;
  }

  for (const ev of events) {
    if (ev.eventType === 'other' && ev.cost === null) {
      // Skip non-actionable pending logs that lack cost updates
      continue;
    }

    const resolvedCampaignId =
      ev.campaignId ??
      (ev.messageId ? campaignByMessageId.get(ev.messageId) : undefined);

    if (ev.externalEventKey) {
      const existing = await prisma.webhookEvent.findUnique({
        where: { externalEventKey: ev.externalEventKey },
        select: { id: true, campaignId: true, cost: true, currency: true, eventAt: true },
      });
      if (existing) {
        if (
          (!existing.campaignId && resolvedCampaignId) ||
          (existing.cost === null && ev.cost !== null && ev.cost !== undefined)
        ) {
          await prisma.webhookEvent.update({
            where: { id: existing.id },
            data: {
              ...(resolvedCampaignId && !existing.campaignId ? { campaignId: resolvedCampaignId } : {}),
              ...(ev.cost !== null && ev.cost !== undefined && existing.cost === null
                ? { cost: ev.cost, currency: ev.currency ?? null }
                : {}),
              ...(ev.eventAt && !existing.eventAt ? { eventAt: ev.eventAt } : {}),
            },
          });
        }
        deduplicatedEvents += 1;
        continue;
      }
    }

    let createdEventId: string;
    try {
      const created = await prisma.webhookEvent.create({
        data: {
          provider: ev.provider,
          eventType: ev.eventType,
          campaignId: resolvedCampaignId ?? null,
          recipientEmail: ev.email ?? null,
          providerMessageId: ev.messageId ?? null,
          externalEventKey: ev.externalEventKey ?? null,
          cost: ev.cost ?? null,
          currency: ev.currency ?? null,
          eventAt: ev.eventAt ?? null,
          payload: ev.rawPayload as Prisma.InputJsonValue,
          processed: false,
        },
      });
      createdEventId = created.id;
      storedEvents += 1;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        deduplicatedEvents += 1;
        continue;
      }
      throw err;
    }

    if (
      ev.email &&
      (ev.eventType === 'hard_bounce' ||
        ev.eventType === 'spam_complaint' ||
        ev.eventType === 'unsubscribed')
    ) {
      const suppressionReason =
        ev.eventType === 'hard_bounce'
          ? SuppressionReason.HARD_BOUNCE
          : ev.eventType === 'spam_complaint'
          ? SuppressionReason.SPAM_COMPLAINT
          : SuppressionReason.UNSUBSCRIBE;

      await prisma.suppression.upsert({
        where: { email: ev.email },
        update: {
          reason: suppressionReason,
          source: `webhook:${ev.provider}`,
          notes: ev.reason ?? null,
        },
        create: {
          email: ev.email,
          reason: suppressionReason,
          source: `webhook:${ev.provider}`,
          notes: ev.reason ?? null,
        },
      });
      suppressedCount += 1;

      const enrollmentStopStatus =
        ev.eventType === 'hard_bounce'
          ? EnrollmentStatus.BOUNCED
          : ev.eventType === 'spam_complaint'
          ? EnrollmentStatus.COMPLAINED
          : EnrollmentStatus.UNSUBSCRIBED;
      await stopAllEnrollmentsForEmail(
        ev.email,
        enrollmentStopStatus,
        ev.reason || `Provider ${ev.eventType}`
      ).catch(() => 0);

      if (ev.eventType === 'hard_bounce' || ev.eventType === 'spam_complaint') {
        const nextLogStatus =
          ev.eventType === 'hard_bounce' ? SendStatus.BOUNCED : SendStatus.COMPLAINED;

        if (ev.messageId) {
          await prisma.sendLog.updateMany({
            where: { providerMessageId: ev.messageId },
            data: {
              status: nextLogStatus,
              lastError: ev.reason || ev.eventType,
            },
          });
        } else {
          // Bound fallback updates strictly to the single most recent SENT/QUEUED log for that recipient
          const latestLog = await prisma.sendLog.findFirst({
            where: {
              recipientEmail: ev.email,
              status: { in: [SendStatus.SENT, SendStatus.QUEUED] },
            },
            orderBy: [{ sentAt: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
            select: { id: true },
          });
          if (latestLog) {
            await prisma.sendLog.update({
              where: { id: latestLog.id },
              data: {
                status: nextLogStatus,
                lastError: ev.reason || ev.eventType,
              },
            });
          }
        }
      }
    }

    await prisma.webhookEvent.update({
      where: { id: createdEventId },
      data: { processed: true },
    });
  }

  return {
    storedEvents,
    deduplicatedEvents,
    upsertedCostLogs,
    updatedSendLogs,
    suppressedCount,
  };
}

function getInfobipOrigin(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  return `${parsed.protocol}//${parsed.host}`;
}

export async function syncInfobipTelemetry(options: {
  force?: boolean;
  sentSince?: Date;
  campaignId?: string;
  fetchFn?: typeof fetch;
  logPageLimit?: number;
  providerOverride?: { provider: string; apiKey: string; baseUrl: string };
} = {}): Promise<ProviderSyncResult> {
  const activeProvider = options.providerOverride?.provider ?? env.EMAIL_PROVIDER;
  const activeApiKey = options.providerOverride?.apiKey ?? env.REST_API_KEY;
  const activeBaseUrl = options.providerOverride?.baseUrl ?? env.REST_API_BASE_URL;

  if (activeProvider !== 'infobip' || !activeApiKey || !activeBaseUrl) {
    return {
      skipped: true,
      reason: 'Infobip provider or API credentials not active',
      logsFetched: 0,
      reportsFetched: 0,
      upsertedCostLogs: 0,
      updatedSendLogs: 0,
      storedEvents: 0,
      deduplicatedEvents: 0,
      suppressedCount: 0,
      balance: cachedBalance,
      errors: [],
    };
  }

  if (!options.force && lastSyncResult && Date.now() - lastSyncAtMs < SYNC_COOLDOWN_MS) {
    return lastSyncResult;
  }

  if (inFlightSync) {
    return inFlightSync;
  }

  const pageLimit = Math.max(1, Math.min(LOG_PAGE_LIMIT, options.logPageLimit ?? LOG_PAGE_LIMIT));

  const run = async (): Promise<ProviderSyncResult> => {
    const fetchImpl = options.fetchFn ?? fetch;
    const origin = getInfobipOrigin(activeBaseUrl);
    const headers = {
      Accept: 'application/json',
      Authorization: `App ${activeApiKey}`,
    };
    const errors: string[] = [];
    const seenMessageIds = new Set<string>();
    const normalizedEvents: NormalizedProviderEvent[] = [];
    const costRecords: ProviderCostInput[] = [];
    let logsFetched = 0;
    let reportsFetched = 0;

    // 1. Paginate GET /email/1/logs until exhausted without dropping boundary timestamps
    let sentUntilIso: string | undefined;
    for (let page = 0; page < MAX_LOG_PAGES; page += 1) {
      const url = new URL(`${origin}/email/1/logs`);
      url.searchParams.set('limit', String(pageLimit));
      if (options.sentSince) {
        url.searchParams.set('sentSince', options.sentSince.toISOString());
      }
      if (sentUntilIso) {
        url.searchParams.set('sentUntil', sentUntilIso);
      }

      let resp: Response;
      try {
        resp = await fetchImpl(url.toString(), {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(env.EMAIL_TIMEOUT_MS),
        });
      } catch (err) {
        errors.push(`logs fetch error: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }

      if (!resp.ok) {
        errors.push(`logs HTTP ${resp.status}`);
        break;
      }

      const payload = (await resp.json()) as { results?: Array<Record<string, unknown>> };
      const results = Array.isArray(payload.results) ? payload.results : [];
      if (results.length === 0) break;

      let newInPage = 0;
      let oldestSentMs = Number.POSITIVE_INFINITY;

      for (const item of results) {
        const msgId = typeof item.messageId === 'string' ? item.messageId.trim() : '';
        const sentAt = parseProviderTimestamp(item.sentAt);
        if (sentAt && sentAt.getTime() < oldestSentMs) {
          oldestSentMs = sentAt.getTime();
        }
        if (msgId && seenMessageIds.has(msgId)) {
          continue;
        }
        if (msgId) seenMessageIds.add(msgId);
        newInPage += 1;
        logsFetched += 1;

        const normalized = normalizeInfobipItem(item, 'log');
        normalizedEvents.push(normalized.event);
        if (normalized.costRecord) {
          costRecords.push(normalized.costRecord);
        }
      }

      if (results.length < pageLimit || newInPage === 0 || !Number.isFinite(oldestSentMs)) {
        break;
      }

      const nextUntil = new Date(oldestSentMs).toISOString();
      if (sentUntilIso && nextUntil >= sentUntilIso) {
        sentUntilIso = new Date(oldestSentMs - 1).toISOString();
      } else {
        sentUntilIso = nextUntil;
      }
    }

    // 2. Drain unread GET /email/1/reports (Infobip removes unread reports once read)
    for (let page = 0; page < MAX_REPORT_PAGES; page += 1) {
      const url = new URL(`${origin}/email/1/reports`);
      url.searchParams.set('limit', String(LOG_PAGE_LIMIT));

      let resp: Response;
      try {
        resp = await fetchImpl(url.toString(), {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(env.EMAIL_TIMEOUT_MS),
        });
      } catch (err) {
        errors.push(`reports fetch error: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }

      if (!resp.ok) {
        errors.push(`reports HTTP ${resp.status}`);
        break;
      }

      const payload = (await resp.json()) as { results?: Array<Record<string, unknown>> };
      const results = Array.isArray(payload.results) ? payload.results : [];
      if (results.length === 0) break;

      reportsFetched += results.length;
      for (const item of results) {
        const normalized = normalizeInfobipItem(item, 'report');
        normalizedEvents.push(normalized.event);
        if (normalized.costRecord) {
          costRecords.push(normalized.costRecord);
        }
      }

      if (results.length < LOG_PAGE_LIMIT) {
        break;
      }
    }

    // 3. Persist fetched cost records and engagement/delivery events immediately
    const persisted = await persistProviderCostAndEvents(normalizedEvents, costRecords);

    // 4. Fetch current Infobip / Infobip account balance
    try {
      const balanceResp = await fetchImpl(`${origin}/account/1/balance`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(env.EMAIL_TIMEOUT_MS),
      });
      if (balanceResp.ok) {
        const bal = (await balanceResp.json()) as { balance?: number; currency?: string };
        if (typeof bal.balance === 'number' && Number.isFinite(bal.balance)) {
          cachedBalance = {
            balance: bal.balance,
            currency:
              typeof bal.currency === 'string' && bal.currency.trim()
                ? bal.currency.trim().toUpperCase()
                : env.EMAIL_COST_CURRENCY || 'INR',
            syncedAt: new Date().toISOString(),
          };
        }
      } else {
        errors.push(`balance HTTP ${balanceResp.status}`);
      }
    } catch (err) {
      errors.push(`balance fetch error: ${err instanceof Error ? err.message : String(err)}`);
    }

    await persistTelemetryMeta(new Date().toISOString(), cachedBalance);

    const result: ProviderSyncResult = {
      skipped: false,
      logsFetched,
      reportsFetched,
      upsertedCostLogs: persisted.upsertedCostLogs,
      updatedSendLogs: persisted.updatedSendLogs,
      storedEvents: persisted.storedEvents,
      deduplicatedEvents: persisted.deduplicatedEvents,
      suppressedCount: persisted.suppressedCount,
      balance: cachedBalance,
      errors,
    };

    lastSyncAtMs = Date.now();
    lastSyncResult = result;
    return result;
  };

  inFlightSync = run().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

export interface RealCostSummary {
  costPerEmail: number;
  currency: string;
  totalCost: number;
  syncedMessages: number;
  unmatchedProviderCost: number;
  unmatchedProviderMessages: number;
}

export interface EngagementSummary {
  delivered: number;
  opened: number;
  clicked: number;
  hard_bounce: number;
  soft_bounce: number;
  spam_complaint: number;
  unsubscribed: number;
}

export async function getCampaignCostSummaries(
  campaignIds: string[]
): Promise<Map<string, RealCostSummary>> {
  const map = new Map<string, RealCostSummary>();
  if (campaignIds.length === 0) return map;

  const fallbackCost = env.EMAIL_COST_PER_EMAIL;
  const rows = await prisma.$queryRaw<
    Array<{
      campaignId: string;
      totalCost: number;
      syncedCount: number;
      avgSyncedCost: number | null;
      currency: string | null;
    }>
  >`
    SELECT
      s.campaign_id AS "campaignId",
      COALESCE(SUM(COALESCE(s.cost, CASE WHEN s.status = 'SENT' THEN ${fallbackCost} ELSE 0 END)), 0)::float8 AS "totalCost",
      COUNT(*) FILTER (WHERE s.cost IS NOT NULL)::int AS "syncedCount",
      AVG(s.cost) FILTER (WHERE s.cost IS NOT NULL)::float8 AS "avgSyncedCost",
      MAX(s.currency) AS "currency"
    FROM send_logs s
    WHERE s.campaign_id = ANY(${campaignIds})
    GROUP BY s.campaign_id
  `;

  for (const id of campaignIds) {
    map.set(id, {
      costPerEmail: fallbackCost,
      currency: env.EMAIL_COST_CURRENCY,
      totalCost: 0,
      syncedMessages: 0,
      unmatchedProviderCost: 0,
      unmatchedProviderMessages: 0,
    });
  }

  for (const row of rows) {
    const avgCost =
      row.syncedCount > 0 && row.avgSyncedCost !== null
        ? Number(row.avgSyncedCost.toFixed(4))
        : fallbackCost;
    map.set(row.campaignId, {
      costPerEmail: avgCost,
      currency: row.currency || env.EMAIL_COST_CURRENCY,
      totalCost: Number(row.totalCost.toFixed(4)),
      syncedMessages: row.syncedCount,
      unmatchedProviderCost: 0,
      unmatchedProviderMessages: 0,
    });
  }

  return map;
}

export async function getCostAndEngagementSummary(campaignId?: string): Promise<{
  cost: RealCostSummary;
  engagement: EngagementSummary;
  accountBalance: ProviderBalanceSnapshot | null;
}> {
  const fallbackCost = env.EMAIL_COST_PER_EMAIL;
  const campaignClause = campaignId ? Prisma.sql`WHERE s.campaign_id = ${campaignId}` : Prisma.empty;

  const [sendAggRows, unmatchedRows, eventRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        sendLogCost: number;
        syncedSendLogCount: number;
        avgSendLogCost: number | null;
        currency: string | null;
      }>
    >`
      SELECT
        COALESCE(SUM(COALESCE(s.cost, CASE WHEN s.status = 'SENT' THEN ${fallbackCost} ELSE 0 END)), 0)::float8 AS "sendLogCost",
        COUNT(*) FILTER (WHERE s.cost IS NOT NULL)::int AS "syncedSendLogCount",
        AVG(s.cost) FILTER (WHERE s.cost IS NOT NULL)::float8 AS "avgSendLogCost",
        MAX(s.currency) AS "currency"
      FROM send_logs s
      ${campaignClause}
    `,
    campaignId
      ? Promise.resolve([])
      : prisma.$queryRaw<
          Array<{
            unmatchedCost: number;
            unmatchedCount: number;
            avgUnmatchedCost: number | null;
            currency: string | null;
          }>
        >`
          SELECT
            COALESCE(SUM(p.cost), 0)::float8 AS "unmatchedCost",
            COUNT(*)::int AS "unmatchedCount",
            AVG(p.cost)::float8 AS "avgUnmatchedCost",
            MAX(p.currency) AS "currency"
          FROM provider_cost_logs p
          WHERE NOT EXISTS (
            SELECT 1 FROM send_logs s WHERE s.provider_message_id = p.message_id
          )
        `,
    campaignId
      ? prisma.$queryRaw<Array<{ eventType: string; count: number }>>`
          SELECT w.event_type AS "eventType", COUNT(*)::int AS "count"
          FROM webhook_events w
          WHERE w.campaign_id = ${campaignId}
             OR (
               w.campaign_id IS NULL
               AND w.provider_message_id IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM send_logs s
                 WHERE s.campaign_id = ${campaignId} AND s.provider_message_id = w.provider_message_id
               )
             )
          GROUP BY w.event_type
        `
      : prisma.$queryRaw<Array<{ eventType: string; count: number }>>`
          SELECT w.event_type AS "eventType", COUNT(*)::int AS "count"
          FROM webhook_events w
          GROUP BY w.event_type
        `,
  ]);

  const sendAgg = sendAggRows[0];
  const unmatched = unmatchedRows[0];

  const sendLogCost = sendAgg?.sendLogCost ?? 0;
  const syncedSendLogCount = sendAgg?.syncedSendLogCount ?? 0;
  const unmatchedCost = unmatched?.unmatchedCost ?? 0;
  const unmatchedCount = unmatched?.unmatchedCount ?? 0;
  const totalSyncedMessages = syncedSendLogCount + unmatchedCount;
  const totalRealCost = Number((sendLogCost + unmatchedCost).toFixed(4));

  const effectiveRate =
    syncedSendLogCount > 0 && sendAgg?.avgSendLogCost !== null
      ? Number(sendAgg.avgSendLogCost.toFixed(4))
      : unmatchedCount > 0 && unmatched?.avgUnmatchedCost !== null
      ? Number(unmatched.avgUnmatchedCost.toFixed(4))
      : fallbackCost;

  const telemetryMeta = await getPersistedProviderTelemetry();
  const activeBalance = telemetryMeta.accountBalance;

  const currency =
    sendAgg?.currency || unmatched?.currency || activeBalance?.currency || env.EMAIL_COST_CURRENCY;

  const engagement: EngagementSummary = {
    delivered: 0,
    opened: 0,
    clicked: 0,
    hard_bounce: 0,
    soft_bounce: 0,
    spam_complaint: 0,
    unsubscribed: 0,
  };

  for (const row of eventRows) {
    if (row.eventType in engagement) {
      engagement[row.eventType as keyof EngagementSummary] = row.count;
    }
  }

  return {
    cost: {
      costPerEmail: effectiveRate,
      currency,
      totalCost: totalRealCost,
      syncedMessages: totalSyncedMessages,
      unmatchedProviderCost: Number(unmatchedCost.toFixed(4)),
      unmatchedProviderMessages: unmatchedCount,
    },
    engagement,
    accountBalance: activeBalance,
  };
}
