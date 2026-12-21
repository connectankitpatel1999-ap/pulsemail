import path from 'node:path';
import { SendStatus } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { getCampaignCostSummaries, syncInfobipTelemetry } from '../services/providerSync';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const ALLOWED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.txt',
  '.csv',
]);

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
};

export const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      callback(
        new AppError(
          400,
          'INVALID_ATTACHMENT_TYPE',
          'Unsupported file type. Upload PNG, JPG, GIF, WebP, PDF, DOC, DOCX, XLS, XLSX, TXT, or CSV.'
        )
      );
      return;
    }
    callback(null, true);
  },
});

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth);

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const reportRequestSchema = z.object({
  reportType: z.enum(['send_logs_csv', 'campaign_summary_csv', 'campaign_summary_html']),
  campaignId: z.string().min(1).optional(),
});

const REPORT_TELEMETRY_SYNC_COOLDOWN_MS = 60_000;
const REPORT_TELEMETRY_SYNC_TIMEOUT_MS = 1_500;
let lastReportSyncTriggerAt = 0;

function triggerBoundedTelemetrySync(campaignId?: string): Promise<void> {
  const now = Date.now();
  if (now - lastReportSyncTriggerAt < REPORT_TELEMETRY_SYNC_COOLDOWN_MS) {
    return Promise.resolve();
  }
  lastReportSyncTriggerAt = now;

  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    syncInfobipTelemetry({ campaignId }).then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, REPORT_TELEMETRY_SYNC_TIMEOUT_MS);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function generateReportFileBuffer(params: {
  reportType: 'send_logs_csv' | 'campaign_summary_csv' | 'campaign_summary_html';
  campaignId?: string;
}): Promise<{ filename: string; contentType: string; content: Buffer }> {
  const { reportType, campaignId } = params;
  const dateTag = new Date().toISOString().slice(0, 10);
  await triggerBoundedTelemetrySync(campaignId);

  if (reportType === 'send_logs_csv') {
    const rows = await prisma.sendLog.findMany({
      where: campaignId ? { campaignId } : undefined,
      include: { campaign: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 10000,
    });
    const header =
      'recipient_email,campaign,status,provider,attempts,last_error,sent_at,updated_at,cost_per_email,currency,total_cost';
    const lines = rows.map((row) => {
      const unitCost = row.cost ?? (row.status === 'SENT' ? env.EMAIL_COST_PER_EMAIL : 0);
      const currency = row.currency || env.EMAIL_COST_CURRENCY;
      return [
        row.recipientEmail,
        row.campaign.name,
        row.status,
        row.provider,
        row.attempts,
        row.lastError,
        row.sentAt?.toISOString(),
        row.updatedAt.toISOString(),
        unitCost,
        currency,
        unitCost,
      ]
        .map(csvCell)
        .join(',');
    });
    return {
      filename: `pulsemail-send-report-${dateTag}.csv`,
      contentType: 'text/csv',
      content: Buffer.from([header, ...lines].join('\r\n'), 'utf8'),
    };
  }

  const campaigns = await prisma.campaign.findMany({
    where: campaignId ? { id: campaignId } : { status: { not: 'DRAFT' } },
    include: {
      template: { select: { name: true, subject: true } },
      list: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const campaignIds = campaigns.map((c) => c.id);
  const grouped =
    campaignIds.length > 0
      ? await prisma.sendLog.groupBy({
          by: ['campaignId', 'status'],
          where: { campaignId: { in: campaignIds } },
          _count: { _all: true },
        })
      : [];

  const countsMap = new Map<string, Record<SendStatus, number>>();
  for (const id of campaignIds) {
    countsMap.set(id, {
      QUEUED: 0,
      SENT: 0,
      FAILED: 0,
      BOUNCED: 0,
      COMPLAINED: 0,
      SKIPPED: 0,
    });
  }
  for (const row of grouped) {
    const entry = countsMap.get(row.campaignId);
    if (entry) entry[row.status] = row._count._all;
  }

  const costMap = await getCampaignCostSummaries(campaignIds);

  if (reportType === 'campaign_summary_csv') {
    const header =
      'campaign_name,status,template_name,audience_list,total_recipients,sent,queued,failed,bounced,skipped,estimated_cost,currency,created_at';
    const lines = campaigns.map((c) => {
      const counts = countsMap.get(c.id)!;
      const costEntry = costMap.get(c.id);
      const cost = costEntry ? costEntry.totalCost : Number((counts.SENT * env.EMAIL_COST_PER_EMAIL).toFixed(4));
      return [
        c.name,
        c.status,
        c.template.name,
        c.list.name,
        c.totalRecipients,
        counts.SENT,
        counts.QUEUED,
        counts.FAILED,
        counts.BOUNCED,
        counts.SKIPPED,
        cost,
        costEntry?.currency ?? env.EMAIL_COST_CURRENCY,
        c.createdAt.toISOString(),
      ]
        .map(csvCell)
        .join(',');
    });
    return {
      filename: `pulsemail-campaign-summary-${dateTag}.csv`,
      contentType: 'text/csv',
      content: Buffer.from([header, ...lines].join('\r\n'), 'utf8'),
    };
  }

  // campaign_summary_html
  const tableRows = campaigns
    .map((c) => {
      const counts = countsMap.get(c.id)!;
      return `<tr>
        <td>${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.status)}</td>
        <td>${counts.SENT}</td>
        <td>${counts.QUEUED}</td>
        <td>${counts.FAILED}</td>
        <td>${counts.BOUNCED}</td>
        <td>${counts.SKIPPED}</td>
      </tr>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>PulseMail Campaign Report (${dateTag})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; margin: 32px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    p { margin: 0 0 20px; color: #475569; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
  </style>
</head>
<body>
  <h1>PulseMail Campaign Delivery Summary</h1>
  <p>Generated on ${new Date().toLocaleString()} · Campaigns included: ${campaigns.length}</p>
  <table>
    <thead>
      <tr>
        <th>Campaign</th>
        <th>Status</th>
        <th>Sent</th>
        <th>Queued</th>
        <th>Failed</th>
        <th>Bounced</th>
        <th>Skipped</th>
      </tr>
    </thead>
    <tbody>
      ${tableRows || '<tr><td colspan="7">No dispatched campaigns recorded yet.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;

  return {
    filename: `pulsemail-campaign-report-${dateTag}.html`,
    contentType: 'text/html',
    content: Buffer.from(html, 'utf8'),
  };
}

attachmentsRouter.get('/', async (_req, res, next) => {
  try {
    const items = await prisma.storedAttachment.findMany({
      select: {
        id: true,
        filename: true,
        contentType: true,
        sizeBytes: true,
        sourceType: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });

    res.json({
      attachments: items.map((item) => ({
        id: item.id,
        filename: item.filename,
        url: `pulsemail://attachment/${item.id}`,
        contentType: item.contentType,
        sizeBytes: item.sizeBytes,
        sourceType: item.sourceType,
        createdAt: item.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

attachmentsRouter.post(
  '/upload',
  attachmentUpload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'ATTACHMENT_FILE_REQUIRED', 'Please choose a file to attach.');
      }

      const ext = path.extname(req.file.originalname).toLowerCase();
      const safeName =
        path.basename(req.file.originalname).replace(/[\\/\r\n]/g, '_') || `attachment${ext}`;
      const contentType =
        CONTENT_TYPE_BY_EXT[ext] || req.file.mimetype || 'application/octet-stream';

      const created = await prisma.storedAttachment.create({
        data: {
          filename: safeName,
          contentType,
          sizeBytes: req.file.size,
          content: new Uint8Array(req.file.buffer),
          sourceType: 'upload',
          createdById: req.user?.id,
        },
        select: {
          id: true,
          filename: true,
          contentType: true,
          sizeBytes: true,
          sourceType: true,
          createdAt: true,
        },
      });

      res.status(201).json({
        attachment: {
          id: created.id,
          filename: created.filename,
          url: `pulsemail://attachment/${created.id}`,
          contentType: created.contentType,
          sizeBytes: created.sizeBytes,
          sourceType: created.sourceType,
          createdAt: created.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

attachmentsRouter.post('/report', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = reportRequestSchema.parse(req.body ?? {});
    const generated = await generateReportFileBuffer(data);

    const created = await prisma.storedAttachment.create({
      data: {
        filename: generated.filename,
        contentType: generated.contentType,
        sizeBytes: generated.content.length,
        content: new Uint8Array(generated.content),
        sourceType: 'report',
        createdById: req.user?.id,
      },
      select: {
        id: true,
        filename: true,
        contentType: true,
        sizeBytes: true,
        sourceType: true,
        createdAt: true,
      },
    });

    res.status(201).json({
      attachment: {
        id: created.id,
        filename: created.filename,
        url: `pulsemail://attachment/${created.id}`,
        contentType: created.contentType,
        sizeBytes: created.sizeBytes,
        sourceType: created.sourceType,
        createdAt: created.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

attachmentsRouter.get('/:id/download', async (req, res, next) => {
  try {
    const stored = await prisma.storedAttachment.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!stored) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
    }
    res.setHeader('Content-Type', stored.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${stored.filename.replace(/"/g, '')}"`
    );
    res.send(Buffer.from(stored.content));
  } catch (err) {
    next(err);
  }
});
