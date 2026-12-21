import { UserRole } from '@prisma/client';
import { pagination } from './pagination';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { templateGenerateRateLimiter } from '../middleware/rateLimit';
import { env } from '../config/env';
import { getEffectiveAppEnv } from '../services/systemSettings';
import { sanitizeEmailHtml } from '../services/htmlSanitizer';
import {
  extractTemplateVariables,
  htmlToPlainText,
  renderTemplate,
} from '../services/templateRenderer';
import {
  EmailFormat,
  FREE_TIER_GEMINI_MODELS,
  generateTemplateVariationsWithReport,
  resolveGeminiModel,
  TemplateTone,
  VisualTheme,
  WritingStyle,
} from '../services/templateGenerator';
import { isTrustedAttachmentUrl } from '../services/attachmentLoader';

export const templatesRouter = Router();

templatesRouter.use(requireAuth);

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

const templatePayloadSchema = z.object({
  name: z.string().min(1).max(120),
  subject: z.string().min(1).max(250),
  htmlBody: z.string().min(1),
  textBody: z.string().optional(),
  preheader: z.string().max(250).optional().nullable(),
  attachments: z.array(attachmentSchema).max(10).default([]),
});

const previewSchema = z.object({
  subject: z.string().min(1),
  htmlBody: z.string().min(1),
  textBody: z.string().optional(),
  preheader: z.string().max(250).optional(),
  variables: z.record(z.string()).optional(),
});

const generateSchema = z.object({
  mode: z.enum(['prompt', 'wizard']).default('prompt'),
  prompt: z.string().max(3000).optional(),
  format: z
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
    .default('auto'),
  category: z
    .enum([
      'product_launch',
      'newsletter',
      'promotional_offer',
      'welcome_onboarding',
      'event_webinar',
      'outreach_pitch',
      'operational_notice',
      'thank_you',
      'reengagement',
      'feedback_survey',
    ])
    .optional(),
  tone: z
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
  writingStyle: z
    .enum(['auto', 'short_direct', 'storytelling', 'question_hook', 'scannable_digest', 'visual_flyer'])
    .optional(),
  visualTheme: z
    .enum(['northwind_brand', 'northwind_full_color', 'northwind_dark', 'clean_light', 'minimal_inbox', 'custom'])
    .optional(),
  brandName: z.string().max(100).optional(),
  brandContext: z.string().max(1500).optional(),
  recipientContext: z.string().max(800).optional(),
  accentColor: z.string().max(20).optional(),
  templateName: z.string().max(120).optional(),
  subject: z.string().max(250).optional(),
  preheader: z.string().max(250).optional(),
  headline: z.string().max(200).optional(),
  bodyText: z.string().max(4000).optional(),
  bulletPoints: z.array(z.string().max(300)).max(8).optional(),
  ctaLabel: z.string().max(80).optional(),
  ctaUrl: z.string().max(500).optional(),
  imageUrl: z.string().max(500).optional(),
  signOff: z.string().max(200).optional(),
  includePersonalization: z.boolean().optional(),
  geminiModel: z.enum(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']).optional(),
  variationsCount: z.coerce.number().int().min(1).max(3).default(1),
  variationHint: z.string().max(400).optional(),
  baseTemplateId: z.string().min(1).optional(),
  attachments: z.array(attachmentSchema).max(10).default([]),
  save: z.boolean().optional(),
});

templatesRouter.get('/', async (req, res, next) => {
  try {
    const page = pagination(req.query, 50);
    const templates = await prisma.template.findMany({
      ...page.args,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    const nextCursor = page.finish(templates);
    res.json({ templates, nextCursor });
  } catch (err) {
    next(err);
  }
});

templatesRouter.get('/:id', async (req, res, next) => {
  try {
    const template = await prisma.template.findUnique({ where: { id: req.params.id } });
    if (!template) {
      throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
    }
    res.json({ template });
  } catch (err) {
    next(err);
  }
});

templatesRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = templatePayloadSchema.parse(req.body);
    const sanitizedHtml = sanitizeEmailHtml(data.htmlBody);
    const resolvedText =
      data.textBody && data.textBody.trim().length > 0
        ? data.textBody.trim()
        : htmlToPlainText(sanitizedHtml);

    const variables = extractTemplateVariables(data.subject, sanitizedHtml, resolvedText);

    const template = await prisma.template.create({
      data: {
        name: data.name.trim(),
        subject: data.subject.trim(),
        htmlBody: sanitizedHtml,
        textBody: resolvedText,
        preheader: data.preheader || null,
        attachments: data.attachments,
        variables,
        createdById: req.user?.id,
      },
    });

    res.status(201).json({ template });
  } catch (err) {
    next(err);
  }
});

templatesRouter.put('/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const data = templatePayloadSchema.parse(req.body);
    const sanitizedHtml = sanitizeEmailHtml(data.htmlBody);
    const resolvedText =
      data.textBody && data.textBody.trim().length > 0
        ? data.textBody.trim()
        : htmlToPlainText(sanitizedHtml);

    const variables = extractTemplateVariables(data.subject, sanitizedHtml, resolvedText);

    const template = await prisma.template.update({
      where: { id: String(req.params.id) },
      data: {
        name: data.name.trim(),
        subject: data.subject.trim(),
        htmlBody: sanitizedHtml,
        textBody: resolvedText,
        preheader: data.preheader || null,
        attachments: data.attachments,
        variables,
      },
    });

    res.json({ template });
  } catch (err) {
    next(err);
  }
});

templatesRouter.delete('/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const templateId = String(req.params.id);
    const usedBy = await prisma.campaign.count({ where: { templateId } });
    if (usedBy > 0) {
      throw new AppError(
        409,
        'TEMPLATE_IN_USE',
        'Template cannot be deleted because it is used by existing campaigns'
      );
    }

    await prisma.template.delete({ where: { id: templateId } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

templatesRouter.post('/preview', async (req, res, next) => {
  try {
    const data = previewSchema.parse(req.body);
    const sanitizedHtml = sanitizeEmailHtml(data.htmlBody);
    const rendered = renderTemplate(
      {
        subject: data.subject,
        htmlBody: sanitizedHtml,
        textBody: data.textBody,
        preheader: data.preheader,
      },
      {
        first_name: 'Alex',
        last_name: 'Rivera',
        company: 'Acme Inc',
        email: 'alex@acme.example',
        ...(data.variables ?? {}),
        unsubscribe_url: 'https://example.local/api/unsubscribe/sample-preview-token',
      }
    );

    res.json({
      rendered,
      variables: extractTemplateVariables(
        data.subject,
        data.preheader || '',
        data.htmlBody,
        rendered.text
      ),
    });
  } catch (err) {
    next(err);
  }
});

templatesRouter.get('/ai-config', async (_req, res, next) => {
  try {
    const effectiveEnv = await getEffectiveAppEnv();
    res.json({
      defaultModel: resolveGeminiModel(effectiveEnv.GEMINI_MODEL),
      apiKeyConfigured: Boolean(effectiveEnv.GEMINI_API_KEY?.trim()),
      availableModels: [...FREE_TIER_GEMINI_MODELS],
    });
  } catch (err) {
    next(err);
  }
});

templatesRouter.post('/generate', templateGenerateRateLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = generateSchema.parse(req.body ?? {});
    if (data.mode === 'prompt' && !data.baseTemplateId && (!data.prompt || data.prompt.trim().length < 6)) {
      throw new AppError(
        400,
        'PROMPT_TOO_SHORT',
        'Please describe the email you want (at least a few words about the topic or goal).'
      );
    }

    let baseTemplate: { name: string; subject: string; htmlBody: string } | undefined;
    if (data.baseTemplateId) {
      const existing = await prisma.template.findUnique({
        where: { id: data.baseTemplateId },
        select: { name: true, subject: true, htmlBody: true },
      });
      if (!existing) {
        throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Base template to adapt was not found.');
      }
      baseTemplate = existing;
    }

    const effectiveEnv = await getEffectiveAppEnv();
    const report = await generateTemplateVariationsWithReport(
      {
        ...data,
        format: data.format as EmailFormat,
        tone: data.tone as TemplateTone | undefined,
        writingStyle: data.writingStyle as WritingStyle | undefined,
        visualTheme: data.visualTheme as VisualTheme | undefined,
        geminiModel: data.geminiModel || resolveGeminiModel(effectiveEnv.GEMINI_MODEL),
        baseTemplate,
      },
      effectiveEnv.GEMINI_API_KEY || env.GEMINI_API_KEY
    );
    const variations = report.variations.map((item) => ({
      ...item,
      htmlBody: sanitizeEmailHtml(item.htmlBody),
    }));
    const draft = variations[0];

    if (data.save) {
      const template = await prisma.template.create({
        data: {
          name: draft.name,
          subject: draft.subject,
          preheader: draft.preheader || null,
          attachments: data.attachments,
          htmlBody: sanitizeEmailHtml(draft.htmlBody),
          textBody: draft.textBody,
          variables: draft.variables,
          createdById: req.user?.id,
        },
      });
      res.status(201).json({
        draft,
        variations,
        template,
        usedFallback: report.usedFallback,
        fallbackReason: report.fallbackReason,
        modelsTried: report.modelsTried,
        catalogSource: report.catalogSource,
      });
      return;
    }

    res.json({
      draft,
      variations,
      usedFallback: report.usedFallback,
      fallbackReason: report.fallbackReason,
      modelsTried: report.modelsTried,
      catalogSource: report.catalogSource,
    });
  } catch (err) {
    next(err);
  }
});
