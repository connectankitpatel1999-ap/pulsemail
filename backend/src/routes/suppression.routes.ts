import { pagination } from './pagination';
import { Router } from 'express';
import { SuppressionReason, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

export const suppressionRouter = Router();

suppressionRouter.use(requireAuth);

const addSuppressionSchema = z.object({
  email: z.string().email(),
  reason: z.nativeEnum(SuppressionReason).default(SuppressionReason.MANUAL),
  notes: z.string().max(300).optional(),
});

suppressionRouter.get('/', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const reason = req.query.reason as SuppressionReason | undefined;

    const page = pagination(req.query, 500);
    const suppressions = await prisma.suppression.findMany({
      ...page.args,
      where: {
        ...(search ? { email: { contains: search, mode: 'insensitive' } } : {}),
        ...(reason && Object.values(SuppressionReason).includes(reason) ? { reason } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const nextCursor = page.finish(suppressions);
    res.json({ suppressions, nextCursor });
  } catch (err) {
    next(err);
  }
});

suppressionRouter.post('/', async (req, res, next) => {
  try {
    const data = addSuppressionSchema.parse(req.body);
    const normalizedEmail = data.email.trim().toLowerCase();

    const record = await prisma.suppression.upsert({
      where: { email: normalizedEmail },
      update: {
        reason: data.reason,
        source: 'dashboard',
        notes: data.notes?.trim() || null,
      },
      create: {
        email: normalizedEmail,
        reason: data.reason,
        source: 'dashboard',
        notes: data.notes?.trim() || null,
      },
    });

    res.status(201).json({ suppression: record });
  } catch (err) {
    next(err);
  }
});

suppressionRouter.delete('/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const suppressionId = String(req.params.id);
    const existing = await prisma.suppression.findUnique({ where: { id: suppressionId } });
    if (!existing) {
      throw new AppError(404, 'SUPPRESSION_NOT_FOUND', 'Suppression record not found');
    }
    await prisma.suppression.delete({ where: { id: suppressionId } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
