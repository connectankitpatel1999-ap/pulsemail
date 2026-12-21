import { UserRole } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import {
  approveAndDispatchRun,
  cancelAutomationRun,
  createAutomationRun,
  rejectAutomationRun,
  requestAutomationApproval,
  retryAutomationRun,
  sendAutomationTestEmail,
  syncAutomationProgress,
  updateAutomationDraft,
} from '../services/automationEngine';
import { AttachmentMetadata, isTrustedAttachmentUrl } from '../services/attachmentLoader';

export const automationRouter = Router();
automationRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const attachmentSchema = z.object({
  filename: z.string().min(1).max(255),
  url: z
    .string()
    .url()
    .refine(
      isTrustedAttachmentUrl,
      'Attachment must be uploaded through PulseMail or stored on Cloudinary'
    ),
  contentType: z.string().max(150).optional(),
});

const startSchema = z.object({
  runName: z.string().trim().min(1).max(150).optional(),
  csvContent: z.string().optional(),
  manualEmails: z.string().optional(),
  existingListId: z.string().optional(),
  templateSource: z.enum(['existing', 'auto', 'upload']),
  existingTemplateId: z.string().optional(),
  autoPrompt: z.string().max(3000).optional(),
  autoFormat: z
    .enum([
      'auto',
      'announcement',
      'newsletter',
      'plain_letter',
      'promo_card',
      'event_invite',
      'minimal',
      'colored_showcase',
      'editorial_digest',
      'human_letter',
      'offer_voucher',
      'campaign_poster',
    ])
    .optional(),
  autoTone: z
    .enum([
      'friendly',
      'professional',
      'urgent',
      'minimal',
      'conversational',
      'executive',
      'bold_promo',
      'festive',
      'storytelling',
    ])
    .optional(),
  autoWritingStyle: z
    .enum(['auto', 'short_direct', 'storytelling', 'question_hook', 'scannable_digest', 'visual_flyer'])
    .optional(),
  visualTheme: z
    .enum(['northwind_brand', 'northwind_full_color', 'northwind_dark', 'clean_light', 'minimal_inbox', 'custom'])
    .optional(),
  brandName: z.string().max(100).optional(),
  brandContext: z.string().max(1500).optional(),
  ctaUrl: z.string().max(500).optional(),
  accentColor: z.string().max(20).optional(),
  includePersonalization: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === true || v === 'true')),
  uploadedName: z.string().max(120).optional(),
  uploadedSubject: z.string().max(250).optional(),
  uploadedHtml: z.string().optional(),
  subjectOverride: z.string().max(250).optional(),
  attachmentsJson: z.string().optional(),
  skipRiskyEmails: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  scheduledAt: z.string().datetime().optional(),
  variableValues: z.record(z.string().max(500)).optional(),
  variableValuesJson: z.string().optional(),
});

const draftPatchSchema = z.object({
  subject: z.string().min(1).max(250).optional(),
  htmlBody: z.string().min(1).optional(),
  textBody: z.string().optional(),
  attachments: z.array(attachmentSchema).max(10).optional(),
  variableValues: z.record(z.string().max(500)).optional(),
});

const requestApprovalSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

const rejectRunSchema = z.object({
  reason: z.string().trim().min(2, 'Please provide a brief rejection reason').max(500),
});

const sendTestSchema = z.object({
  runId: z.string().trim().min(1).optional(),
  templateId: z.string().trim().min(1).optional(),
  subject: z.string().max(250).optional(),
  htmlBody: z.string().optional(),
  recipientEmail: z.string().trim().email('Valid test recipient email required').optional(),
  attachments: z.array(attachmentSchema).max(10).optional(),
  variableValues: z.record(z.string().max(500)).optional(),
});

automationRouter.post('/send-test', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = sendTestSchema.parse(req.body ?? {});
    const result = await sendAutomationTestEmail({
      ...body,
      userEmail: req.user?.email,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

automationRouter.get('/pending-approvals', requireRole(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const runs = await prisma.automationRun.findMany({
      where: { status: 'PENDING_APPROVAL' },
      orderBy: [{ approvalRequestedAt: 'asc' }, { createdAt: 'asc' }],
      include: {
        createdBy: { select: { id: true, name: true, email: true, role: true } },
      },
      take: 50,
    });
    res.json({ runs, count: runs.length });
  } catch (err) {
    next(err);
  }
});

automationRouter.get('/runs', async (_req, res, next) => {
  try {
    const runs = await prisma.automationRun.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        createdBy: { select: { id: true, name: true, email: true, role: true } },
      },
      take: 25,
    });
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});

automationRouter.get('/runs/:id', async (req, res, next) => {
  try {
    const run = await syncAutomationProgress(String(req.params.id));
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post(
  '/runs',
  upload.fields([
    { name: 'csvFile', maxCount: 1 },
    { name: 'templateFile', maxCount: 1 },
  ]),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const csvFile = files?.csvFile?.[0];
      const templateFile = files?.templateFile?.[0];

      const raw = startSchema.parse(req.body ?? {});
      const csvContent = csvFile ? csvFile.buffer.toString('utf8') : raw.csvContent;
      const uploadedHtml = templateFile
        ? templateFile.buffer.toString('utf8')
        : raw.uploadedHtml;

      const hasExistingList = Boolean(raw.existingListId?.trim());
      const hasUploadedRecipients = Boolean(csvContent?.trim() || raw.manualEmails?.trim());
      const hasRecipients = hasExistingList || hasUploadedRecipients;

      if (!hasRecipients) {
        throw new AppError(
          400,
          'RECIPIENTS_REQUIRED',
          'Please upload a CSV file, enter recipient email addresses, or choose an existing audience list.'
        );
      }

      if (hasExistingList && hasUploadedRecipients) {
        throw new AppError(
          400,
          'AMBIGUOUS_RECIPIENT_SOURCE',
          'Choose either an existing audience list or provide CSV/manual email addresses, not both.'
        );
      }

      const defaultName = `Automation Run — ${new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })}`;

      const { attachmentsJson, variableValuesJson, ...restRaw } = raw;
      let attachments: AttachmentMetadata[] = [];
      if (attachmentsJson) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(attachmentsJson);
        } catch {
          throw new AppError(400, 'INVALID_ATTACHMENTS', 'Invalid attachments payload.');
        }
        attachments = z.array(attachmentSchema).max(10).parse(parsedJson);
      }

      let parsedVariableValues: Record<string, string> | undefined;
      if (variableValuesJson) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(variableValuesJson);
        } catch {
          throw new AppError(400, 'INVALID_VARIABLE_VALUES', 'Invalid variable values payload.');
        }
        parsedVariableValues = z.record(z.string().max(500)).parse(parsedJson);
      }

      const run = await createAutomationRun(
        {
          ...restRaw,
          runName: restRaw.runName || defaultName,
          csvContent,
          uploadedHtml,
          attachments,
          variableValues: parsedVariableValues ?? restRaw.variableValues,
        },
        req.user?.id
      );

      res.status(202).json({ run });
    } catch (err) {
      next(err);
    }
  }
);

automationRouter.patch('/runs/:id/draft', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const patch = draftPatchSchema.parse(req.body ?? {});
    const run = await updateAutomationDraft(String(req.params.id), patch);
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post('/runs/:id/request-approval', async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = requestApprovalSchema.parse(req.body ?? {});
    const run = await requestAutomationApproval(String(req.params.id), req.user?.id, body.note);
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post('/runs/:id/reject', requireRole(UserRole.ADMIN), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = rejectRunSchema.parse(req.body ?? {});
    const run = await rejectAutomationRun(String(req.params.id), req.user?.id, body.reason);
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post('/runs/:id/approve', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const run = await approveAndDispatchRun(String(req.params.id));
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post('/runs/:id/retry', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const run = await retryAutomationRun(String(req.params.id));
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

automationRouter.post('/runs/:id/cancel', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const run = await cancelAutomationRun(String(req.params.id));
    res.json({ run });
  } catch (err) {
    next(err);
  }
});
