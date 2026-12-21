import { pagination } from './pagination';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { requireAuth } from '../middleware/auth';

export const peopleRouter = Router();
peopleRouter.use(requireAuth);

peopleRouter.get('/companies', async (req, res, next) => {
  try {
    const search = z.string().trim().max(150).optional().parse(req.query.search);
    const { cursor, limit } = z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query);
    const size = limit ?? (cursor ? 100 : undefined);
    const groups = await prisma.contact.groupBy({
      by: ['company'],
      where: { company: { not: null, ...(cursor && { gt: cursor }), ...(search ? { contains: search, mode: 'insensitive' } : {}) } },
      ...(size && { take: size + 1 }),
      _count: { _all: true },
      orderBy: { company: 'asc' },
    });
    const hasMore = size && groups.length > size;
    if (hasMore) groups.pop();
    res.json({ nextCursor: hasMore ? groups[groups.length-1].company : null, companies: groups.filter(group => group.company).map(group => ({ name: group.company, contacts: group._count._all })) });
  } catch (err) {
    next(err);
  }
});

peopleRouter.get('/companies/:name/contacts', async (req, res, next) => {
  try {
    const page = pagination(req.query, 500);
    const contacts = await prisma.contact.findMany({
      ...page.args,
      where: { company: { equals: req.params.name, mode: 'insensitive' } },
      select: { id: true, email: true, firstName: true, lastName: true, company: true, listId: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const nextCursor = page.finish(contacts);
    res.json({ contacts, nextCursor });
  } catch (err) {
    next(err);
  }
});
