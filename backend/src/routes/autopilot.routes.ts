import { ReplyClassification, SequenceStatus, SequenceStepType, UserRole, WarmupStatus } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import {
  DEFAULT_SEQUENCE_TEMPLATES,
  DEFAULT_WARMUP_TEMPLATES,
} from '../services/autopilotPresets';
import { parseAndValidateCsv } from '../services/csvImport';
import {
  bulkReviewOooReplies,
  getReplyThread,
  getWebhookAndInboxStatus,
  ingestInboundReply,
  pollImapInbox,
} from '../services/inboundReplies';
import {
  createVerificationBatchJob,
  parseVerificationUploadBuffer,
  populateBatchTargetList,
} from '../services/leadVerificationPipeline';
import { createSequenceWithSteps, enrollListInSequence } from '../services/sequenceEngine';
import {
  adminApproveBreakerReset,
  collectBreakerWindowStats,
  computeBreakerHealthScore,
  evaluateBreakerThresholds,
  evaluateCircuitBreaker,
  getBreakerMetricHistory,
  getOrCreateBreakerState,
  runWarmupDailySlices,
} from '../services/warmupAndBreaker';

export const autopilotRouter = Router();
autopilotRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const createSequenceSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(400).optional(),
  listId: z.string().min(1).optional(),
  trackReplies: z.boolean().optional(),
  steps: z
    .array(
      z.object({
        type: z.nativeEnum(SequenceStepType),
        templateId: z.string().min(1).optional(),
        waitHours: z.coerce.number().int().min(1).max(720).optional(),
        businessDaysOnly: z.boolean().optional(),
        subjectOverride: z.string().max(250).optional(),
        replyInThread: z.boolean().optional(),
      })
    )
    .min(1)
    .max(20),
});

const enrollSequenceSchema = z.object({
  listId: z.string().min(1).optional(),
});

const createWarmupSchema = z.object({
  name: z.string().trim().min(1).max(160),
  listId: z.string().min(1),
  templateId: z.string().min(1),
  dailySchedule: z.array(z.coerce.number().int().min(1).max(50000)).min(1).max(60).optional(),
  segmentOrder: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

const verifyBatchSchema = z.object({
  name: z.string().trim().min(1).max(160),
  csvContent: z.string().optional(),
  emails: z.array(z.string().email()).optional(),
  eligibleListId: z.string().min(1).optional(),
  quarantineListId: z.string().min(1).optional(),
});

const simulatedInboundSchema = z.object({
  fromEmail: z.string().email(),
  subject: z.string().min(1).max(300),
  textBody: z.string().min(1).max(20000),
  inReplyTo: z.string().optional(),
});

const createListFromBatchSchema = z.object({
  type: z.enum(['eligible', 'quarantine']),
  listName: z.string().trim().min(1).max(120).optional(),
});

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ---------------------------- Preset Templates ----------------------------

autopilotRouter.get('/presets', async (_req, res, next) => {
  try {
    let sequenceTemplates: Array<{
      id: string;
      slug: string;
      name: string;
      description: string | null;
      steps: unknown;
      isDefault: boolean;
    }> = [];
    let warmupTemplates: Array<{
      id: string;
      slug: string;
      name: string;
      description: string | null;
      schedule: unknown;
      isDefault: boolean;
    }> = [];

    try {
      [sequenceTemplates, warmupTemplates] = await Promise.all([
        prisma.sequenceTemplate.findMany({ orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }),
        prisma.warmupTemplate.findMany({ orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }),
      ]);
    } catch {
      // Fallback gracefully if migration hasn't been applied yet
    }

    if (sequenceTemplates.length === 0) {
      sequenceTemplates = DEFAULT_SEQUENCE_TEMPLATES.map((t) => ({
        id: `preset-${t.slug}`,
        slug: t.slug,
        name: t.name,
        description: t.description,
        steps: t.steps,
        isDefault: t.isDefault,
      }));
    }

    if (warmupTemplates.length === 0) {
      warmupTemplates = DEFAULT_WARMUP_TEMPLATES.map((t) => ({
        id: `preset-${t.slug}`,
        slug: t.slug,
        name: t.name,
        description: t.description,
        schedule: t.schedule,
        isDefault: t.isDefault,
      }));
    }

    res.json({ sequenceTemplates, warmupTemplates });
  } catch (err) {
    next(err);
  }
});

// ---------------------------- Multi-Step Sequences ----------------------------

autopilotRouter.get('/sequences', async (_req, res, next) => {
  try {
    const sequences = await prisma.sequence.findMany({
      orderBy: [{ createdAt: 'desc' }],
      take: 50,
      include: {
        list: { select: { id: true, name: true } },
        steps: {
          orderBy: { stepOrder: 'asc' },
          include: { template: { select: { id: true, name: true, subject: true } } },
        },
        _count: { select: { enrollments: true } },
      },
    });
    res.json({ sequences });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/sequences', requireRole(UserRole.ADMIN), async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createSequenceSchema.parse(req.body);
    const sequence = await createSequenceWithSteps({
      ...data,
      createdById: req.user?.id,
    });
    res.status(201).json({ sequence });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post(
  '/sequences/:id/enroll',
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const { listId } = enrollSequenceSchema.parse(req.body ?? {});
      const result = await enrollListInSequence(String(req.params.id), listId);
      res.json({ result });
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post(
  '/sequences/:id/pause',
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const sequence = await prisma.sequence.update({
        where: { id: String(req.params.id) },
        data: { status: SequenceStatus.PAUSED, pausedReason: 'Paused by admin' },
      });
      res.json({ sequence });
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post(
  '/sequences/:id/resume',
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const sequence = await prisma.sequence.update({
        where: { id: String(req.params.id) },
        data: { status: SequenceStatus.ACTIVE, pausedReason: null },
      });
      res.json({ sequence });
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.get('/sequences/:id/enrollments', async (req, res, next) => {
  try {
    const enrollments = await prisma.sequenceEnrollment.findMany({
      where: { sequenceId: String(req.params.id) },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    res.json({ enrollments });
  } catch (err) {
    next(err);
  }
});

// ---------------------------- Inbound Replies & Triage ----------------------------

autopilotRouter.get('/replies/webhook-status', async (_req, res, next) => {
  try {
    const status = await getWebhookAndInboxStatus();
    res.json(status);
  } catch (err) {
    next(err);
  }
});

autopilotRouter.get('/replies/export-positive', async (_req, res, next) => {
  try {
    const positives = await prisma.inboundReply.findMany({
      where: { classification: ReplyClassification.POSITIVE },
      orderBy: { receivedAt: 'desc' },
      take: 2000,
    });
    const header = 'from_email,subject,confidence,received_at,provider,matched_campaign_id,enrollment_id,text_body';
    const lines = positives.map((r) =>
      [
        r.fromEmail,
        r.subject,
        Math.round((r.confidence ?? 0.5) * 100) + '%',
        r.receivedAt.toISOString(),
        r.provider,
        r.matchedCampaignId ?? '',
        r.enrollmentId ?? '',
        r.textBody.replace(/\r?\n/g, ' ').slice(0, 500),
      ]
        .map(csvCell)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pulsemail-positive-leads.csv"');
    res.send([header, ...lines].join('\r\n'));
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post(
  '/replies/bulk-review-ooo',
  requireRole(UserRole.ADMIN),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await bulkReviewOooReplies(req.user?.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post(
  '/replies/:id/review',
  requireRole(UserRole.ADMIN),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const reply = await prisma.inboundReply.update({
        where: { id: String(req.params.id) },
        data: {
          reviewedAt: new Date(),
          reviewedById: req.user?.id ?? null,
        },
      });
      res.json({ reply });
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.get('/replies/:id/thread', async (req, res, next) => {
  try {
    const thread = await getReplyThread(String(req.params.id));
    if (!thread) {
      throw new AppError(404, 'REPLY_NOT_FOUND', 'Inbound reply not found');
    }
    res.json(thread);
  } catch (err) {
    next(err);
  }
});

autopilotRouter.get('/replies', async (_req, res, next) => {
  try {
    const replies = await prisma.inboundReply.findMany({
      orderBy: { receivedAt: 'desc' },
      take: 100,
    });
    res.json({ replies });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post(
  '/replies/poll-imap',
  requireRole(UserRole.ADMIN),
  async (_req, res, next) => {
    try {
      const result = await pollImapInbox();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post('/replies/triage', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const body = simulatedInboundSchema.parse(req.body);
    const result = await ingestInboundReply({
      provider: 'manual',
      fromEmail: body.fromEmail,
      subject: body.subject,
      textBody: body.textBody,
      inReplyTo: body.inReplyTo,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// ---------------------------- Warm-Up & Circuit Breaker ----------------------------

autopilotRouter.get('/warmup', async (_req, res, next) => {
  try {
    const plans = await prisma.warmupPlan.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        list: { select: { id: true, name: true, _count: { select: { contacts: true } } } },
        template: { select: { id: true, name: true, subject: true } },
      },
    });
    res.json({ plans });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/warmup', requireRole(UserRole.ADMIN), async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createWarmupSchema.parse(req.body);
    const plan = await prisma.warmupPlan.create({
      data: {
        name: data.name,
        status: WarmupStatus.ACTIVE,
        listId: data.listId,
        templateId: data.templateId,
        dailySchedule: data.dailySchedule ?? [50, 100, 200, 400],
        segmentOrder: data.segmentOrder ?? [],
        createdById: req.user?.id,
      },
      include: {
        list: { select: { id: true, name: true, _count: { select: { contacts: true } } } },
        template: { select: { id: true, name: true, subject: true } },
      },
    });
    res.status(201).json({ plan });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/warmup/run-slice', requireRole(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const result = await runWarmupDailySlices();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/warmup/:id/pause', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const plan = await prisma.warmupPlan.update({
      where: { id: String(req.params.id) },
      data: { status: WarmupStatus.PAUSED },
    });
    res.json({ plan });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/warmup/:id/resume', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const plan = await prisma.warmupPlan.update({
      where: { id: String(req.params.id) },
      data: { status: WarmupStatus.ACTIVE, pausedByBreaker: false, breakerReason: null },
    });
    res.json({ plan });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.get('/breaker', async (_req, res, next) => {
  try {
    const breaker = await getOrCreateBreakerState();
    const stats = await collectBreakerWindowStats(breaker.windowHours);
    const live = evaluateBreakerThresholds({
      totalSent: stats.totalSent,
      bouncedCount: stats.bouncedCount,
      complaintCount: stats.complaintCount,
      providerBalance: stats.providerBalance,
      bounceThreshold: breaker.bounceThreshold,
      complaintThreshold: breaker.complaintThreshold,
      minBalanceThreshold: breaker.minBalanceThreshold,
      minSample: env.BREAKER_MIN_SAMPLE,
    });
    const balance = stats.providerBalance ?? breaker.providerBalance;
    const health = computeBreakerHealthScore({
      tripped: breaker.tripped,
      bounceRate: live.bounceRate,
      complaintRate: live.complaintRate,
      providerBalance: balance,
      bounceThreshold: breaker.bounceThreshold,
      complaintThreshold: breaker.complaintThreshold,
      minBalanceThreshold: breaker.minBalanceThreshold,
    });
    res.json({
      breaker: {
        ...breaker,
        bounceRate: live.bounceRate,
        complaintRate: live.complaintRate,
        providerBalance: balance,
      },
      health,
      metrics: {
        totalSent: stats.totalSent,
        bouncedCount: stats.bouncedCount,
        complaintCount: stats.complaintCount,
        minSample: env.BREAKER_MIN_SAMPLE,
        currency: stats.currency,
        lastTelemetrySyncAt: stats.lastTelemetrySyncAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.get('/breaker/history', async (req, res, next) => {
  try {
    const rangeDays = req.query.range === '30d' ? 30 : 7;
    const history = await getBreakerMetricHistory(rangeDays);
    res.json(history);
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post('/breaker/evaluate', requireRole(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const result = await evaluateCircuitBreaker();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post(
  '/breaker/reset',
  requireRole(UserRole.ADMIN),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const breaker = await adminApproveBreakerReset(req.user!.id);
      res.json({ breaker });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------- Async Lead Verification Pipeline ----------------------------

autopilotRouter.get('/verify-batches', async (_req, res, next) => {
  try {
    const batches = await prisma.verificationBatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ batches });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.get('/verify-batches/:id', async (req, res, next) => {
  try {
    const batch = await prisma.verificationBatch.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Verification batch not found');
    }
    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

autopilotRouter.post(
  '/verify-batches/upload',
  requireRole(UserRole.ADMIN),
  upload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        throw new AppError(400, 'NAME_REQUIRED', 'Verification batch name is required');
      }

      let mapping: { email?: string; firstName?: string; lastName?: string; company?: string } | undefined;
      if (typeof req.body?.mapping === 'string' && req.body.mapping.trim()) {
        try {
          mapping = JSON.parse(req.body.mapping);
        } catch {
          throw new AppError(400, 'INVALID_MAPPING', 'mapping must be valid JSON');
        }
      } else if (req.body?.mapping && typeof req.body.mapping === 'object') {
        mapping = req.body.mapping;
      }

      let leads: Array<{
        email: string;
        firstName?: string | null;
        lastName?: string | null;
        company?: string | null;
        customData?: Record<string, string>;
      }> = [];

      if (req.file) {
        const parsed = parseVerificationUploadBuffer(req.file.buffer, req.file.originalname, mapping);
        leads = parsed.leads;
      } else if (Array.isArray(req.body?.leads)) {
        leads = req.body.leads
          .filter((item: unknown): item is { email: string; firstName?: string; lastName?: string; company?: string } =>
            Boolean(item && typeof item === 'object' && typeof (item as { email?: unknown }).email === 'string')
          )
          .map((item: { email: string; firstName?: string; lastName?: string; company?: string }) => ({
            email: item.email.trim(),
            firstName: item.firstName?.trim() || null,
            lastName: item.lastName?.trim() || null,
            company: item.company?.trim() || null,
          }));
      } else if (typeof req.body?.csvContent === 'string' && req.body.csvContent.trim()) {
        const parsed = parseAndValidateCsv(req.body.csvContent, mapping);
        leads = [
          ...parsed.validContacts,
          ...parsed.invalidRows.map((r) => ({ email: r.email || 'invalid' })),
        ].filter((l) => l.email);
      }

      if (leads.length === 0) {
        throw new AppError(400, 'NO_LEADS', 'Uploaded file or payload contains zero leads');
      }

      const batch = await createVerificationBatchJob({
        name,
        leads,
        eligibleListId: typeof req.body?.eligibleListId === 'string' && req.body.eligibleListId ? req.body.eligibleListId : undefined,
        quarantineListId: typeof req.body?.quarantineListId === 'string' && req.body.quarantineListId ? req.body.quarantineListId : undefined,
        createdById: req.user?.id,
      });

      res.status(202).json({ batch });
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post(
  '/verify-batches/:id/create-list',
  requireRole(UserRole.ADMIN),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = createListFromBatchSchema.parse(req.body ?? {});
      const result = await populateBatchTargetList(String(req.params.id), body.type, {
        listName: body.listName,
        userId: req.user?.id,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

autopilotRouter.post('/verify-batches', requireRole(UserRole.ADMIN), async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = verifyBatchSchema.parse(req.body);
    let leads: Array<{
      email: string;
      firstName?: string | null;
      lastName?: string | null;
      company?: string | null;
      customData?: Record<string, string>;
    }> = [];

    if (data.csvContent?.trim()) {
      const parsed = parseAndValidateCsv(data.csvContent);
      leads = [
        ...parsed.validContacts,
        ...parsed.invalidRows.map((r) => ({ email: r.email || 'invalid' })),
      ].filter((l) => l.email);
    } else if (data.emails?.length) {
      leads = data.emails.map((email) => ({ email }));
    }

    if (leads.length === 0) {
      throw new AppError(400, 'NO_LEADS', 'Provide csvContent or at least one email address');
    }

    const batch = await createVerificationBatchJob({
      name: data.name,
      leads,
      eligibleListId: data.eligibleListId,
      quarantineListId: data.quarantineListId,
      createdById: req.user?.id,
    });
    res.status(202).json({ batch });
  } catch (err) {
    next(err);
  }
});
