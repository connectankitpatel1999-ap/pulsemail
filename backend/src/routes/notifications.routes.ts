import { Router } from 'express';
import { AutomationStatus, ReplyClassification, SendStatus, UserRole } from '@prisma/client';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const isAdmin = req.user?.role === UserRole.ADMIN;
    const [failed, webhooks, positiveReplies, breaker, pendingApprovals] = await Promise.all([
      prisma.sendLog.findMany({
        where: { status: { in: [SendStatus.FAILED, SendStatus.BOUNCED, SendStatus.COMPLAINED] } },
        select: {
          id: true,
          recipientEmail: true,
          status: true,
          lastError: true,
          updatedAt: true,
          campaign: { select: { name: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
      prisma.webhookEvent.findMany({
        select: {
          id: true,
          provider: true,
          eventType: true,
          recipientEmail: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.inboundReply.findMany({
        where: { classification: ReplyClassification.POSITIVE },
        select: { id: true, fromEmail: true, subject: true, receivedAt: true },
        orderBy: { receivedAt: 'desc' },
        take: 15,
      }),
      prisma.circuitBreakerState.findUnique({ where: { id: 'default' } }),
      isAdmin
        ? prisma.automationRun.findMany({
            where: { status: AutomationStatus.PENDING_APPROVAL },
            select: {
              id: true,
              name: true,
              approvalNote: true,
              approvalRequestedAt: true,
              createdAt: true,
              createdBy: { select: { name: true, email: true } },
            },
            orderBy: [{ approvalRequestedAt: 'desc' }, { createdAt: 'desc' }],
            take: 15,
          })
        : Promise.resolve([]),
    ]);

    const approvalNotifications = pendingApprovals.map((run) => ({
      id: `approval-${run.id}`,
      type: 'pending_approval',
      title: `Approval requested: ${run.name}`,
      detail:
        run.approvalNote ||
        `Submitted by ${run.createdBy?.name || run.createdBy?.email || 'team member'}`,
      createdAt: run.approvalRequestedAt || run.createdAt,
    }));

    const breakerNotifications = breaker?.tripped
      ? [
          {
            id: `breaker-${breaker.updatedAt.getTime()}`,
            type: 'circuit_breaker',
            title: 'Deliverability Circuit Breaker Tripped',
            detail: breaker.reason || 'Outbound sends paused pending Admin approval',
            createdAt: breaker.trippedAt || breaker.updatedAt,
          },
        ]
      : [];

    const notifications = [
      ...approvalNotifications,
      ...breakerNotifications,
      ...positiveReplies.map((row) => ({
        id: `reply-${row.id}`,
        type: 'positive_lead',
        title: `Positive reply from ${row.fromEmail}`,
        detail: row.subject,
        createdAt: row.receivedAt,
      })),
      ...failed.map((row) => ({
        id: `send-${row.id}`,
        type: row.status.toLowerCase(),
        title: `${row.status} for ${row.recipientEmail}`,
        detail: row.lastError || row.campaign.name,
        createdAt: row.updatedAt,
      })),
      ...webhooks.map((row) => ({
        id: `webhook-${row.id}`,
        type: row.eventType,
        title: `${row.provider} event received`,
        detail: row.recipientEmail || 'No recipient address',
        createdAt: row.createdAt,
      })),
    ]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 40);

    res.json({ notifications });
  } catch (err) {
    next(err);
  }
});
