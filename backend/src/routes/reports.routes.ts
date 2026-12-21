import { Router } from 'express';
import { Prisma, SendStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { requireAuth } from '../middleware/auth';
import { env } from '../config/env';
import { AnalyticsRange, getAnalyzeDashboard } from '../services/analyticsService';
import { getExecutiveSummary } from '../services/executiveAnalyticsService';
import { getCostAndEngagementSummary, syncInfobipTelemetry } from '../services/providerSync';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const querySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  status: z.nativeEnum(SendStatus).optional(),
  campaignId: z.string().min(1).optional(),
});

const syncRequestSchema = z.object({
  campaignId: z.string().min(1).optional(),
  sentSince: z.string().datetime().optional(),
});

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildWhere(query: z.infer<typeof querySchema>): Prisma.SendLogWhereInput {
  const dateFilter =
    query.from || query.to
      ? {
          ...(query.from ? { gte: new Date(query.from) } : {}),
          ...(query.to ? { lte: new Date(query.to) } : {}),
        }
      : undefined;

  return {
    ...(query.status ? { status: query.status } : {}),
    ...(query.campaignId ? { campaignId: query.campaignId } : {}),
    ...(dateFilter
      ? {
          OR: [{ sentAt: dateFilter }, { sentAt: null, createdAt: dateFilter }],
        }
      : {}),
  };
}

const analyticsQuerySchema = z.object({
  range: z.enum(['24h', '7d', '30d', '90d', 'custom']).default('30d'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  campaignId: z.string().min(1).optional(),
});

reportsRouter.get('/analytics', async (req, res, next) => {
  try {
    const query = analyticsQuerySchema.parse(req.query);
    const data = await getAnalyzeDashboard({
      range: query.range as AnalyticsRange,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      campaignId: query.campaignId,
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/executive-summary', async (req, res, next) => {
  try {
    const query = analyticsQuerySchema.parse(req.query);
    const summary = await getExecutiveSummary({
      range: query.range as AnalyticsRange,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      campaignId: query.campaignId,
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

reportsRouter.post('/sync', async (req, res, next) => {
  try {
    const body = syncRequestSchema.parse(req.body ?? {});
    const sync = await syncInfobipTelemetry({
      force: true,
      campaignId: body.campaignId,
      sentSince: body.sentSince ? new Date(body.sentSince) : undefined,
    });
    const summary = await getCostAndEngagementSummary(body.campaignId);
    res.json({ sync, ...summary });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/overview', async (req, res, next) => {
  try {
    const query = querySchema.parse(req.query);
    const [groups, campaigns, telemetry] = await Promise.all([
      prisma.sendLog.groupBy({ by: ['status'], where: buildWhere(query), _count: { _all: true } }),
      prisma.campaign.findMany({
        where: { status: { not: 'DRAFT' } },
        select: { id: true, name: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      getCostAndEngagementSummary(query.campaignId),
    ]);
    const breakdown = Object.fromEntries(Object.values(SendStatus).map(status => [status, 0])) as Record<SendStatus, number>;
    for (const group of groups) breakdown[group.status] = group._count._all;
    res.json({
      breakdown,
      total: Object.values(breakdown).reduce((sum, count) => sum + count, 0),
      campaigns,
      cost: telemetry.cost,
      engagement: telemetry.engagement,
      accountBalance: telemetry.accountBalance,
    });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/export', async (req, res, next) => {
  try {
    const query = querySchema.parse(req.query);
    const rows = await prisma.sendLog.findMany({
      where: buildWhere(query),
      include: { campaign: { select: { name: true } } },
      orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }],
      take: 10000,
    });
    const header = 'recipient_email,campaign,status,provider,provider_message_id,provider_bulk_id,attempts,last_error,sent_at,delivered_at,updated_at,cost_per_email,currency,total_cost';
    const lines = rows.map((row) => {
      const unitCost = row.cost ?? (row.status === 'SENT' ? env.EMAIL_COST_PER_EMAIL : 0);
      const currency = row.currency || env.EMAIL_COST_CURRENCY;
      return [
        row.recipientEmail,
        row.campaign.name,
        row.status,
        row.provider,
        row.providerMessageId,
        row.providerBulkId,
        row.attempts,
        row.lastError,
        row.sentAt?.toISOString(),
        row.deliveredAt?.toISOString(),
        row.updatedAt.toISOString(),
        unitCost,
        currency,
        unitCost,
      ]
        .map(csvCell)
        .join(',');
    });
    res.type('text/csv').attachment('pulsemail-send-report.csv').send([header, ...lines].join('\r\n'));
  } catch (err) {
    next(err);
  }
});

const chartsQuerySchema = z.object({
  bucket: z.enum(['day', 'hour']).default('day'),
  campaignId: z.string().min(1).optional(),
});

reportsRouter.get('/charts', async (req, res, next) => {
  try {
    const { bucket, campaignId } = chartsQuerySchema.parse(req.query);
    const since = new Date(Date.now() - (bucket === 'hour' ? 24 : 30 * 24) * 3600000);
    const campaignFilter = campaignId
      ? Prisma.sql`AND s.campaign_id = ${campaignId}`
      : Prisma.empty;
    const eventCampaignFilter = campaignId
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

    const [series, campaigns, events, telemetry] = await Promise.all([
      prisma.$queryRaw`SELECT to_char(date_trunc(${bucket}::text, COALESCE(s.sent_at, s.created_at)), 'YYYY-MM-DD"T"HH24') AS bucket, s.status::text, count(*)::int AS count
        FROM send_logs s WHERE COALESCE(s.sent_at, s.created_at) >= ${since} ${campaignFilter} GROUP BY 1, 2 ORDER BY 1, 2`,
      prisma.$queryRaw`SELECT c.id, c.name, count(*)::int AS total,
        count(*) FILTER (WHERE s.status = 'SENT')::int AS sent
        FROM send_logs s JOIN campaigns c ON c.id = s.campaign_id
        WHERE COALESCE(s.sent_at, s.created_at) >= ${since} ${campaignFilter} GROUP BY c.id, c.name ORDER BY total DESC, c.id LIMIT 10`,
      prisma.$queryRaw<Array<{ eventType: string; _count: number }>>`
        SELECT w.event_type AS "eventType", COUNT(*)::int AS "_count"
        FROM webhook_events w
        WHERE COALESCE(w.event_at, w.created_at) >= ${since}
          AND w.event_type IN ('delivered', 'opened', 'clicked', 'hard_bounce', 'soft_bounce', 'spam_complaint', 'unsubscribed')
          ${eventCampaignFilter}
        GROUP BY w.event_type
        ORDER BY "_count" DESC`,
      getCostAndEngagementSummary(campaignId),
    ]);
    res.json({
      series,
      campaigns,
      events,
      cost: telemetry.cost,
      engagement: telemetry.engagement,
      accountBalance: telemetry.accountBalance,
    });
  } catch (error) { next(error); }
});


