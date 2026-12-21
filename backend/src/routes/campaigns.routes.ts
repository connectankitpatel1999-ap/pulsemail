import { pagination } from './pagination';
import { Router } from 'express';
import { CampaignStatus, Prisma, SendStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { dispatchCampaign } from '../services/campaignDispatcher';
import { isTrustedAttachmentUrl } from '../services/attachmentLoader';
import {
  buildContactTemplateVariables,
  extractTemplateVariables,
  renderTemplate,
} from '../services/templateRenderer';
import { buildUnsubscribeMetadata } from '../services/unsubscribe';
import {
  getCampaignCostSummaries,
  getCostAndEngagementSummary,
} from '../services/providerSync';
import { env } from '../config/env';

export const campaignsRouter = Router();

campaignsRouter.use(requireAuth);

const campaignAttachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  url: z.string().trim().url().refine(isTrustedAttachmentUrl, 'Attachment must be uploaded through PulseMail or stored on Cloudinary'),
  contentType: z.string().trim().max(150).optional(),
});

const createCampaignSchema = z.object({
  name: z.string().trim().min(1).max(160),
  templateId: z.string().trim().min(1),
  listId: z.string().trim().min(1),
  subjectOverride: z.string().trim().max(250).optional(),
  attachments: z.array(campaignAttachmentSchema).max(10).optional(),
});

const launchCampaignSchema = z.object({
  scheduledAt: z
    .string()
    .datetime()
    .refine((value) => new Date(value).getTime() > Date.now(), {
      message: 'scheduledAt must be in the future',
    })
    .optional(),
});

const previewCampaignSchema = z.object({
  sampleVariables: z.record(z.string()).optional(),
  variableValues: z.record(z.string().max(500)).optional(),
});

const dashboardQuerySchema = z.object({
  campaignId: z.string().trim().min(1).optional(),
});

async function getCampaignStatusCounts(campaignIds: string[]) {
  if (campaignIds.length === 0) return new Map<string, Record<SendStatus, number>>();

  const grouped = await prisma.sendLog.groupBy({
    by: ['campaignId', 'status'],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  });

  const map = new Map<string, Record<SendStatus, number>>();
  for (const id of campaignIds) {
    map.set(id, {
      QUEUED: 0,
      SENT: 0,
      FAILED: 0,
      BOUNCED: 0,
      COMPLAINED: 0,
      SKIPPED: 0,
    });
  }

  for (const row of grouped) {
    const entry = map.get(row.campaignId);
    if (entry) {
      entry[row.status] = row._count._all;
    }
  }
  return map;
}

campaignsRouter.get('/dashboard/stats', async (req, res, next) => {
  try {
    const { campaignId } = dashboardQuerySchema.parse(req.query);
    const since = new Date(Date.now() - 30 * 86400000);
    const [
      totalCampaigns,
      totalTemplates,
      totalLists,
      totalContacts,
      totalSuppressed,
      sendCounts,
      newContacts,
      newSuppressions,
      selectedCampaign,
      telemetrySummary,
    ] = await Promise.all([
      prisma.campaign.count(),
      prisma.template.count(),
      prisma.recipientList.count(),
      prisma.contact.count(),
      prisma.suppression.count(),
      prisma.sendLog.groupBy({
        by: ['status'],
        where: campaignId ? { campaignId } : undefined,
        _count: { _all: true },
      }),
      prisma.contact.count({ where: { createdAt: { gte: since } } }),
      prisma.suppression.count({ where: { createdAt: { gte: since } } }),
      campaignId
        ? prisma.campaign.findUnique({
            where: { id: campaignId },
            select: {
              totalRecipients: true,
              suppressedCount: true,
              list: { select: { _count: { select: { contacts: true } } } },
            },
          })
        : Promise.resolve(null),
      getCostAndEngagementSummary(campaignId),
    ]);

    const deliveryBreakdown: Record<SendStatus, number> = {
      QUEUED: 0,
      SENT: 0,
      FAILED: 0,
      BOUNCED: 0,
      COMPLAINED: 0,
      SKIPPED: 0,
    };

    for (const row of sendCounts) {
      deliveryBreakdown[row.status] = row._count._all;
    }

    res.json({
      campaignId: campaignId ?? null,
      recentAdditions: { contacts: newContacts, suppressed: newSuppressions },
      totals: {
        campaigns: totalCampaigns,
        templates: totalTemplates,
        lists: totalLists,
        contacts: selectedCampaign?.list._count.contacts ?? totalContacts,
        suppressed: selectedCampaign ? selectedCampaign.suppressedCount : totalSuppressed,
        globalSuppressed: totalSuppressed,
      },
      deliveryBreakdown,
      cost: telemetrySummary.cost,
      engagement: telemetrySummary.engagement,
      accountBalance: telemetrySummary.accountBalance,
    });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.delete('/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const campaign = await prisma.campaign.findUnique({ where: { id: String(req.params.id) }, select: { id: true, status: true } });
    if (!campaign) throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
    if (campaign.status !== CampaignStatus.DRAFT) {
      throw new AppError(409, 'CAMPAIGN_NOT_DRAFT', 'Only draft campaigns can be deleted');
    }
    await prisma.campaign.delete({ where: { id: campaign.id } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

campaignsRouter.get('/', async (req, res, next) => {
  try {
    const page = pagination(req.query);
    const campaigns = await prisma.campaign.findMany({
      ...page.args,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        template: { select: { id: true, name: true, subject: true } },
        list: {
          select: {
            id: true,
            name: true,
            _count: { select: { contacts: true } },
          },
        },
      },
    });

    const nextCursor = page.finish(campaigns);
    const campaignIds = campaigns.map((c) => c.id);
    const [statsMap, costMap] = await Promise.all([
      getCampaignStatusCounts(campaignIds),
      getCampaignCostSummaries(campaignIds),
    ]);

    res.json({
      nextCursor,
      campaigns: campaigns.map((c) => ({
        ...c,
        stats: {
          ...statsMap.get(c.id),
          ...(costMap.get(c.id) ?? {
            costPerEmail: env.EMAIL_COST_PER_EMAIL,
            currency: env.EMAIL_COST_CURRENCY,
            totalCost: 0,
            syncedMessages: 0,
          }),
        },
      })),
    });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.get('/:id', async (req, res, next) => {
  try {
    const campaign = await prisma.campaign.findUnique({
      where: { id: req.params.id },
      include: {
        template: true,
        list: { select: { id: true, name: true, _count: { select: { contacts: true } } } },
      },
    });

    if (!campaign) {
      throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
    }

    const statusFilter = req.query.status as SendStatus | undefined;
    const page = pagination(req.query, 300);
    const sendLogs = await prisma.sendLog.findMany({
      ...page.args,
      where: {
        campaignId: campaign.id,
        ...(statusFilter && Object.values(SendStatus).includes(statusFilter)
          ? { status: statusFilter }
          : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });

    const nextCursor = page.finish(sendLogs);
    const [statsMap, costMap] = await Promise.all([
      getCampaignStatusCounts([campaign.id]),
      getCampaignCostSummaries([campaign.id]),
    ]);

    res.json({
      campaign: {
        ...campaign,
        stats: {
          ...statsMap.get(campaign.id),
          ...(costMap.get(campaign.id) ?? {
            costPerEmail: env.EMAIL_COST_PER_EMAIL,
            currency: env.EMAIL_COST_CURRENCY,
            totalCost: 0,
            syncedMessages: 0,
          }),
        },
      },
      nextCursor,
      sendLogs,
    });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.post('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createCampaignSchema.parse(req.body);

    const [template, list] = await Promise.all([
      prisma.template.findUnique({ where: { id: data.templateId } }),
      prisma.recipientList.findUnique({
        where: { id: data.listId },
        include: { _count: { select: { contacts: true } } },
      }),
    ]);

    if (!template) {
      throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Selected template not found');
    }
    if (!list) {
      throw new AppError(404, 'LIST_NOT_FOUND', 'Selected recipient list not found');
    }

    const campaign = await prisma.campaign.create({
      data: {
        name: data.name.trim(),
        subjectOverride: data.subjectOverride?.trim() || null,
        attachments: data.attachments ?? (template.attachments as Prisma.InputJsonValue),
        templateId: template.id,
        listId: list.id,
        totalRecipients: list._count.contacts,
        createdById: req.user?.id,
      },
      include: {
        template: { select: { id: true, name: true, subject: true } },
        list: { select: { id: true, name: true, _count: { select: { contacts: true } } } },
      },
    });

    res.status(201).json({ campaign });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.post('/:id/preview', async (req, res, next) => {
  try {
    const data = previewCampaignSchema.parse(req.body ?? {});
    const campaign = await prisma.campaign.findUnique({
      where: { id: req.params.id },
      include: {
        template: true,
        list: {
          include: {
            contacts: { take: 1, orderBy: { createdAt: 'asc' } },
          },
        },
      },
    });

    if (!campaign) {
      throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
    }

    const sampleContact = campaign.list.contacts[0];
    const sampleEmail = sampleContact?.email || 'alex@example.com';
    const { unsubscribeUrl } = buildUnsubscribeMetadata(sampleEmail, campaign.id);

    const sampleVariablesUsed = buildContactTemplateVariables(
      sampleContact ?? { email: sampleEmail },
      {
        variableDefaults: data.variableValues,
        extraVariables: data.sampleVariables,
        unsubscribeUrl,
      }
    );

    const rendered = renderTemplate(
      {
        subject: campaign.subjectOverride || campaign.template.subject,
        htmlBody: campaign.template.htmlBody,
        textBody: campaign.template.textBody,
        preheader: campaign.template.preheader,
      },
      sampleVariablesUsed
    );

    const detectedVariables = extractTemplateVariables(
      campaign.subjectOverride || campaign.template.subject,
      campaign.template.htmlBody,
      campaign.template.textBody
    );

    res.json({
      sampleRecipient: sampleEmail,
      rendered,
      variables: detectedVariables,
      sampleVariables: sampleVariablesUsed,
    });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.post('/:id/launch', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const body = launchCampaignSchema.parse(req.body ?? {});
    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : undefined;
    const summary = await dispatchCampaign(String(req.params.id), scheduledAt);
    res.json({ summary });
  } catch (err) {
    next(err);
  }
});

campaignsRouter.post('/:id/cancel', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const campaign = await prisma.campaign.findUnique({ where: { id: String(req.params.id) } });
    if (!campaign) {
      throw new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');
    }

    if (campaign.status === CampaignStatus.COMPLETED || campaign.status === CampaignStatus.CANCELLED) {
      throw new AppError(409, 'INVALID_STATE', `Campaign is already ${campaign.status}`);
    }

    const updated = await prisma.campaign.update({
      where: { id: campaign.id },
      data: { status: CampaignStatus.CANCELLED },
    });

    await prisma.sendLog.updateMany({
      where: { campaignId: campaign.id, status: SendStatus.QUEUED },
      data: { status: SendStatus.SKIPPED, lastError: 'Campaign cancelled by user' },
    });

    res.json({ campaign: updated });
  } catch (err) {
    next(err);
  }
});
