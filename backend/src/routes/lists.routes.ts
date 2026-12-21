import { pagination } from './pagination';
import { UserRole } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { ColumnMapping, isValidEmail, parseAndValidateCsv } from '../services/csvImport';

export const listsRouter = Router();

listsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB CSV limit
});

const CONTACT_IMPORT_CHUNK_SIZE = 500;

const createListSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
});

const mappingSchema = z
  .object({
    email: z.string().trim().min(1),
    firstName: z.string().trim().optional(),
    lastName: z.string().trim().optional(),
    company: z.string().trim().optional(),
  })
  .optional();

const singleContactSchema = z.object({
  email: z.string().trim().email(),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  company: z.string().trim().max(150).optional(),
});

function parseCsvOrThrow(csvContent: string, mapping?: Partial<ColumnMapping>) {
  try {
    return parseAndValidateCsv(csvContent, mapping);
  } catch (err) {
    if (err instanceof AppError) throw err;
    const detail = err instanceof Error ? err.message : 'Malformed CSV content';
    throw new AppError(400, 'INVALID_CSV', `Unable to parse CSV: ${detail}`);
  }
}

function extractCsvInput(req: AuthenticatedRequest): {
  csvContent: string;
  mapping?: Partial<ColumnMapping>;
} {
  let csvContent = '';
  if (req.file) {
    csvContent = req.file.buffer.toString('utf8');
  } else if (typeof req.body?.csvContent === 'string') {
    csvContent = req.body.csvContent;
  }

  if (!csvContent.trim()) {
    throw new AppError(400, 'EMPTY_CSV', 'CSV file or csvContent is required');
  }

  let rawMapping = req.body?.mapping;
  if (typeof rawMapping === 'string' && rawMapping.trim()) {
    try {
      rawMapping = JSON.parse(rawMapping);
    } catch {
      throw new AppError(400, 'INVALID_MAPPING', 'mapping must be valid JSON');
    }
  }

  const parsedMapping = mappingSchema.parse(rawMapping);
  return { csvContent, mapping: parsedMapping };
}

listsRouter.get('/', async (req, res, next) => {
  try {
    const page = pagination(req.query);
    const lists = await prisma.recipientList.findMany({
      ...page.args,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: {
        _count: { select: { contacts: true, campaigns: true } },
      },
    });
    const nextCursor = page.finish(lists);
    res.json({ lists, nextCursor });
  } catch (err) {
    next(err);
  }
});

listsRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createListSchema.parse(req.body);
    const list = await prisma.recipientList.create({
      data: {
        name: data.name.trim(),
        description: data.description?.trim() || null,
        createdById: req.user?.id,
      },
      include: { _count: { select: { contacts: true, campaigns: true } } },
    });
    res.status(201).json({ list });
  } catch (err) {
    next(err);
  }
});

listsRouter.get('/:id', async (req, res, next) => {
  try {
    const list = await prisma.recipientList.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { contacts: true } } },
    });
    if (!list) {
      throw new AppError(404, 'LIST_NOT_FOUND', 'Recipient list not found');
    }

    const page = pagination(req.query, 500);
    const contacts = await prisma.contact.findMany({
      ...page.args,
      where: { listId: list.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const nextCursor = page.finish(contacts);
    const emails = contacts.map((c) => c.email.toLowerCase());
    const suppressed = await prisma.suppression.findMany({
      where: { email: { in: emails } },
      select: { email: true, reason: true },
    });
    const suppressedMap = new Map(suppressed.map((s) => [s.email.toLowerCase(), s.reason]));

    res.json({
      list,
      nextCursor,
      contacts: contacts.map((c) => ({
        ...c,
        suppressedReason: suppressedMap.get(c.email.toLowerCase()) ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

listsRouter.delete('/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const listId = String(req.params.id);
    const usedBy = await prisma.campaign.count({ where: { listId } });
    if (usedBy > 0) {
      throw new AppError(
        409,
        'LIST_IN_USE',
        'Recipient list cannot be deleted because it is linked to existing campaigns'
      );
    }

    await prisma.recipientList.delete({ where: { id: listId } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

listsRouter.post('/preview-csv', upload.single('file'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { csvContent, mapping } = extractCsvInput(req);
    const parsed = parseCsvOrThrow(csvContent, mapping);

    res.json({
      headers: parsed.headers,
      suggestedMapping: parsed.suggestedMapping,
      summary: {
        totalRows: parsed.totalRows,
        validCount: parsed.validContacts.length,
        duplicateCount: parsed.duplicateCount,
        invalidCount: parsed.invalidRows.length,
      },
      previewContacts: parsed.validContacts.slice(0, 20),
      invalidRows: parsed.invalidRows.slice(0, 20),
    });
  } catch (err) {
    next(err);
  }
});

listsRouter.post(
  '/:id/import-csv',
  upload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const listId = String(req.params.id);
      const list = await prisma.recipientList.findUnique({ where: { id: listId } });
      if (!list) {
        throw new AppError(404, 'LIST_NOT_FOUND', 'Recipient list not found');
      }

      const { csvContent, mapping } = extractCsvInput(req);
      const parsed = parseCsvOrThrow(csvContent, mapping);

      if (parsed.validContacts.length === 0) {
        throw new AppError(400, 'NO_VALID_CONTACTS', 'No valid email addresses found in CSV', {
          invalidRows: parsed.invalidRows.slice(0, 10),
        });
      }

      let insertedCount = 0;
      for (let i = 0; i < parsed.validContacts.length; i += CONTACT_IMPORT_CHUNK_SIZE) {
        const chunk = parsed.validContacts.slice(i, i + CONTACT_IMPORT_CHUNK_SIZE);
        const batchResult = await prisma.contact.createMany({
          data: chunk.map((c) => ({
            listId: list.id,
            email: c.email,
            firstName: c.firstName,
            lastName: c.lastName,
            company: c.company,
            customData: c.customData,
          })),
          skipDuplicates: true,
        });
        insertedCount += batchResult.count;
      }

      res.status(201).json({
        listId: list.id,
        summary: {
          totalRows: parsed.totalRows,
          validInCsv: parsed.validContacts.length,
          insertedCount,
          existingSkippedCount: parsed.validContacts.length - insertedCount,
          duplicateInCsvCount: parsed.duplicateCount,
          invalidCount: parsed.invalidRows.length,
        },
        invalidRows: parsed.invalidRows.slice(0, 20),
      });
    } catch (err) {
      next(err);
    }
  }
);

listsRouter.post('/:id/contacts', async (req, res, next) => {
  try {
    const list = await prisma.recipientList.findUnique({ where: { id: req.params.id } });
    if (!list) {
      throw new AppError(404, 'LIST_NOT_FOUND', 'Recipient list not found');
    }

    const data = singleContactSchema.parse(req.body);
    const normalizedEmail = data.email.trim().toLowerCase();
    if (!isValidEmail(normalizedEmail)) {
      throw new AppError(400, 'INVALID_EMAIL', 'Invalid email address format');
    }

    const contact = await prisma.contact.create({
      data: {
        listId: list.id,
        email: normalizedEmail,
        firstName: data.firstName?.trim() || null,
        lastName: data.lastName?.trim() || null,
        company: data.company?.trim() || null,
      },
    });

    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
});
