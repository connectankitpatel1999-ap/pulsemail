import { Router } from 'express';
import { SendStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { requireAuth } from '../middleware/auth';

export const analyzeRouter = Router();
analyzeRouter.use(requireAuth);

const logQuery = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  campaignId: z.string().min(1).max(128).optional(),
  status: z.nativeEnum(SendStatus).optional(),
  search: z.string().trim().max(254).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});

analyzeRouter.get('/logs', async (req, res, next) => {
  try {
    const { campaignId, status, search, from, to, page, cursor, limit } = logQuery.parse(req.query);
    const pageSize = limit;
    const dateFilter =
      from || to
        ? {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(to) } : {}),
          }
        : undefined;
    const where = {
      campaignId,
      status,
      ...(dateFilter ? { OR: [{ sentAt: dateFilter }, { sentAt: null, createdAt: dateFilter }] } : {}),
      ...(search && { recipientEmail: { contains: search, mode: 'insensitive' as const } }),
    };
    const [rows, total] = await Promise.all([
      prisma.sendLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { campaign: { select: { id: true, name: true } } },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : { skip: (page - 1) * pageSize }),
        take: pageSize + 1,
      }),
      prisma.sendLog.count({ where }),
    ]);
    res.json({
      sendLogs: rows.slice(0, pageSize),
      nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
      hasMore: rows.length > pageSize,
      total,
    });
  } catch (err) { next(err); }
});

analyzeRouter.get('/deliverability', async (_req, res, next) => {
  try {
    const [groups, suppressed] = await Promise.all([
      prisma.sendLog.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.suppression.count(),
    ]);
    const deliveryBreakdown = Object.fromEntries(Object.values(SendStatus).map(status => [status, 0]));
    for (const group of groups) deliveryBreakdown[group.status] = group._count._all;
    res.json({ deliveryBreakdown, totals: { suppressed } });
  } catch (err) { next(err); }
});
