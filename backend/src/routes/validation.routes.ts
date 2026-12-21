import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../db/prisma';
import { requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { inferColumnMapping } from '../services/csvImport';
import { validateEmailList } from '../services/emailValidator';

export const validationRouter = Router();
validationRouter.use(requireAuth);

const ALLOWED_VALIDATION_FILE_TYPES: Record<string, string[]> = {
  '.csv': [
    'text/csv',
    'application/csv',
    'text/plain',
    'application/vnd.ms-excel',
    'application/octet-stream',
  ],
  '.txt': ['text/plain'],
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_VALIDATION_FILE_TYPES[ext]?.includes(mime)) {
      callback(new AppError(400, 'INVALID_FILE_TYPE', 'Choose a .csv or .txt file.'));
      return;
    }
    callback(null, true);
  },
});

function extractEmailsFromCsv(csvContent: string): string[] {
  let records: Record<string, string>[];
  try {
    records = parse(csvContent, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    }) as Record<string, string>[];
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Malformed CSV content';
    throw new AppError(400, 'INVALID_CSV', `Unable to parse CSV: ${detail}`);
  }

  if (records.length === 0) return [];
  const headers = Object.keys(records[0]);
  const mapping = inferColumnMapping(headers);
  return records
    .map((row) => (row[mapping.email] ?? '').trim())
    .filter((v) => v.length > 0);
}

validationRouter.post('/', upload.single('csvFile'), async (req, res, next) => {
  try {
    const rawBody = (req.body ?? {}) as {
      emailsText?: string;
      emails?: string[];
      checkDns?: string | boolean;
    };

    const emails: string[] = [];

    if (req.file) {
      emails.push(...extractEmailsFromCsv(req.file.buffer.toString('utf8')));
    }

    if (Array.isArray(rawBody.emails)) {
      emails.push(...rawBody.emails.map((s) => String(s).trim()).filter(Boolean));
    }

    if (typeof rawBody.emailsText === 'string' && rawBody.emailsText.trim()) {
      emails.push(
        ...rawBody.emailsText
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }

    if (emails.length === 0) {
      throw new AppError(
        400,
        'NO_EMAILS_PROVIDED',
        'Please paste one or more email addresses or upload a CSV file.'
      );
    }

    const checkDns =
      rawBody.checkDns === false || rawBody.checkDns === 'false' ? false : true;

    const normalizedCandidates = Array.from(
      new Set(
        emails
          .map((e) => {
            const match = e.match(/<([^>]+)>/);
            return (match ? match[1] : e).trim().toLowerCase();
          })
          .filter(Boolean)
      )
    );

    const suppressedRows = await prisma.suppression.findMany({
      where: { email: { in: normalizedCandidates } },
      select: { email: true },
    });
    const suppressedSet = new Set(suppressedRows.map((r) => r.email.toLowerCase()));

    const output = await validateEmailList(emails, {
      checkDns,
      suppressedEmails: suppressedSet,
    });

    res.json(output);
  } catch (err) {
    next(err);
  }
});
