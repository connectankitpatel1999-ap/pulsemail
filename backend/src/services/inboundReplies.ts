import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import {
  EnrollmentStatus,
  ReplyClassification,
  SuppressionReason,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { stopAllEnrollmentsForEmail } from './sequenceEngine';

export interface InboundReplyInput {
  provider: string;
  fromEmail: string;
  toEmail?: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  receivedAt?: Date;
}

const UNSUBSCRIBE_CUES = [
  /\bunsubscribe\b/i,
  /\bremove me\b/i,
  /\btake me off\b/i,
  /\bstop (?:emailing|sending|contacting|messages)\b/i,
  /\bopt[\s-]?out\b/i,
  /\bdo not (?:contact|email)\b/i,
  /\bcancel (?:my )?subscription\b/i,
];

const OOO_CUES = [
  /\bout of (?:the )?office\b/i,
  /\bauto[\s-]?reply\b/i,
  /\bautomatic reply\b/i,
  /\baway from (?:my )?(?:desk|office)\b/i,
  /\bon vacation\b/i,
  /\bon (?:annual |parental |medical )?leave\b/i,
  /\breturning on\b/i,
  /\blimited access to email\b/i,
];

const POSITIVE_CUES = [
  /\binterested\b/i,
  /\blet['’]?s (?:talk|chat|connect|meet)\b/i,
  /\bschedule a (?:call|demo|meeting)\b/i,
  /\bbook a (?:call|demo|time)\b/i,
  /\bsend (?:over )?(?:pricing|more info|details|deck)\b/i,
  /\bsounds (?:good|great)\b/i,
  /\blove to (?:learn|hear|chat)\b/i,
  /\btell me more\b/i,
  /\bavailable (?:on|this|next|tomorrow)\b/i,
  /\bworks for me\b/i,
  /\byes[, ]+please\b/i,
];

export function extractEmailAddress(raw: string): string {
  const angle = raw.match(/<([^>]+)>/);
  return (angle ? angle[1] : raw).trim().toLowerCase();
}

export function normalizeMessageIdList(values: Array<string | undefined | null>): string[] {
  const out: string[] = [];
  for (const val of values) {
    if (!val) continue;
    const tokens = val.match(/<[^>]+>|[^\s,]+/g) ?? [];
    for (const token of tokens) {
      const stripped = token.replace(/^<+|>+$/g, '').trim();
      if (stripped) {
        out.push(stripped);
        out.push(`<${stripped}>`);
      }
    }
  }
  return Array.from(new Set(out));
}

export function classifyReplyContent(
  subject: string,
  textBody: string
): {
  classification: ReplyClassification;
  confidence: number;
  matchedCue: string;
} {
  const combined = `${subject || ''}\n${textBody || ''}`;

  for (const pattern of UNSUBSCRIBE_CUES) {
    const m = combined.match(pattern);
    if (m) {
      return { classification: ReplyClassification.UNSUBSCRIBE, confidence: 0.95, matchedCue: m[0] };
    }
  }

  for (const pattern of OOO_CUES) {
    const m = combined.match(pattern);
    if (m) {
      return { classification: ReplyClassification.OOO, confidence: 0.9, matchedCue: m[0] };
    }
  }

  for (const pattern of POSITIVE_CUES) {
    const m = combined.match(pattern);
    if (m) {
      return { classification: ReplyClassification.POSITIVE, confidence: 0.85, matchedCue: m[0] };
    }
  }

  return { classification: ReplyClassification.NEUTRAL, confidence: 0.5, matchedCue: 'none' };
}

export function normalizeInboundReplyWebhook(body: Record<string, unknown>): InboundReplyInput | null {
  // Resend inbound / generic JSON
  const payload =
    body.data && typeof body.data === 'object' && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : body;

  const rawFrom =
    typeof payload.from === 'string'
      ? payload.from
      : typeof payload.fromEmail === 'string'
      ? payload.fromEmail
      : typeof payload.sender === 'string'
      ? payload.sender
      : '';
  const fromEmail = extractEmailAddress(rawFrom);
  if (!fromEmail || !fromEmail.includes('@')) {
    return null;
  }

  const rawTo = Array.isArray(payload.to)
    ? String(payload.to[0] ?? '')
    : typeof payload.to === 'string'
    ? payload.to
    : typeof payload.toEmail === 'string'
    ? payload.toEmail
    : undefined;

  const headersObj =
    payload.headers && typeof payload.headers === 'object' && !Array.isArray(payload.headers)
      ? (payload.headers as Record<string, unknown>)
      : {};

  const inReplyTo =
    (typeof payload.inReplyTo === 'string' ? payload.inReplyTo : undefined) ??
    (typeof payload['in-reply-to'] === 'string' ? payload['in-reply-to'] : undefined) ??
    (typeof headersObj['in-reply-to'] === 'string' ? headersObj['in-reply-to'] : undefined) ??
    (typeof headersObj['In-Reply-To'] === 'string' ? headersObj['In-Reply-To'] : undefined);

  const refsRaw =
    (typeof payload.references === 'string' ? payload.references : undefined) ??
    (typeof headersObj.references === 'string' ? headersObj.references : undefined) ??
    (typeof headersObj.References === 'string' ? headersObj.References : undefined);
  const references = Array.isArray(payload.references)
    ? payload.references.map(String)
    : refsRaw
    ? [refsRaw]
    : [];

  return {
    provider: typeof body.provider === 'string' ? body.provider : 'webhook',
    fromEmail,
    toEmail: rawTo ? extractEmailAddress(rawTo) : undefined,
    subject: typeof payload.subject === 'string' ? payload.subject : '(No Subject)',
    textBody:
      (typeof payload.text === 'string' ? payload.text : undefined) ??
      (typeof payload.textBody === 'string' ? payload.textBody : undefined) ??
      (typeof payload['stripped-text'] === 'string' ? payload['stripped-text'] : undefined) ??
      '',
    htmlBody:
      (typeof payload.html === 'string' ? payload.html : undefined) ??
      (typeof payload.htmlBody === 'string' ? payload.htmlBody : undefined),
    messageId:
      (typeof payload.messageId === 'string' ? payload.messageId : undefined) ??
      (typeof payload.message_id === 'string' ? payload.message_id : undefined) ??
      (typeof headersObj['message-id'] === 'string' ? headersObj['message-id'] : undefined),
    inReplyTo,
    references,
  };
}

export async function ingestInboundReply(input: InboundReplyInput) {
  const fromEmail = extractEmailAddress(input.fromEmail);
  const candidateRefIds = normalizeMessageIdList([input.inReplyTo, ...(input.references ?? [])]);
  const dedupeMessageId =
    input.messageId?.trim() ||
    `inbound-${crypto
      .createHash('sha1')
      .update(`${fromEmail}:${input.subject}:${input.textBody.slice(0, 200)}`)
      .digest('hex')}`;

  const existingReply = await prisma.inboundReply.findUnique({
    where: { messageId: dedupeMessageId },
  });
  if (existingReply) {
    return { reply: existingReply, deduplicated: true, stoppedEnrollments: 0 };
  }

  // Match In-Reply-To / References against SendLog.providerMessageId & SequenceEnrollment
  let matchedSendLog: { id: string; campaignId: string } | null = null;
  if (candidateRefIds.length > 0) {
    matchedSendLog = await prisma.sendLog.findFirst({
      where: { providerMessageId: { in: candidateRefIds } },
      select: { id: true, campaignId: true },
      orderBy: { sentAt: 'desc' },
    });
  }

  let matchedEnrollment =
    candidateRefIds.length > 0
      ? await prisma.sequenceEnrollment.findFirst({
          where: {
            OR: [
              { lastMessageId: { in: candidateRefIds } },
              { threadMessageIds: { hasSome: candidateRefIds } },
            ],
          },
          orderBy: { updatedAt: 'desc' },
        })
      : null;

  if (!matchedEnrollment) {
    matchedEnrollment = await prisma.sequenceEnrollment.findFirst({
      where: { recipientEmail: fromEmail, status: EnrollmentStatus.ACTIVE },
      orderBy: { updatedAt: 'desc' },
    });
  }

  const { classification, confidence } = classifyReplyContent(input.subject, input.textBody);

  let suppressed = false;
  if (classification === ReplyClassification.UNSUBSCRIBE) {
    await prisma.suppression.upsert({
      where: { email: fromEmail },
      update: {
        reason: SuppressionReason.UNSUBSCRIBE,
        source: `inbound_reply:${input.provider}`,
        notes: input.subject.slice(0, 200),
      },
      create: {
        email: fromEmail,
        reason: SuppressionReason.UNSUBSCRIBE,
        source: `inbound_reply:${input.provider}`,
        notes: input.subject.slice(0, 200),
      },
    });
    suppressed = true;
  }

  const stoppedEnrollments = await stopAllEnrollmentsForEmail(
    fromEmail,
    classification === ReplyClassification.UNSUBSCRIBE
      ? EnrollmentStatus.UNSUBSCRIBED
      : EnrollmentStatus.REPLIED,
    `Inbound ${classification} reply received`
  );

  const reply = await prisma.inboundReply.create({
    data: {
      provider: input.provider,
      fromEmail,
      toEmail: input.toEmail ? extractEmailAddress(input.toEmail) : null,
      subject: input.subject.slice(0, 300),
      textBody: input.textBody.slice(0, 20000),
      htmlBody: input.htmlBody ? input.htmlBody.slice(0, 50000) : null,
      messageId: dedupeMessageId,
      inReplyTo: input.inReplyTo ?? null,
      referencesIds: candidateRefIds,
      classification,
      confidence,
      matchedSendLogId: matchedSendLog?.id ?? null,
      matchedCampaignId: matchedSendLog?.campaignId ?? null,
      enrollmentId: matchedEnrollment?.id ?? null,
      suppressed,
      alerted: classification === ReplyClassification.POSITIVE,
      receivedAt: input.receivedAt ?? new Date(),
    },
  });

  return {
    reply,
    deduplicated: false,
    stoppedEnrollments,
  };
}

/** Parses RFC 2822 raw email text returned from IMAP FETCH into InboundReplyInput */
export function parseRawRfc822Message(raw: string): InboundReplyInput | null {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerBlock = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const body = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';

  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const headerMap = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    headerMap.set(name, val);
  }

  const fromRaw = headerMap.get('from');
  if (!fromRaw) return null;
  const fromEmail = extractEmailAddress(fromRaw);
  if (!fromEmail.includes('@')) return null;

  return {
    provider: 'imap',
    fromEmail,
    toEmail: headerMap.get('to') ? extractEmailAddress(headerMap.get('to')!) : undefined,
    subject: headerMap.get('subject') || '(No Subject)',
    textBody: body.trim(),
    messageId: headerMap.get('message-id'),
    inReplyTo: headerMap.get('in-reply-to'),
    references: headerMap.get('references') ? [headerMap.get('references')!] : [],
  };
}

async function runImapCommand(
  socket: net.Socket,
  tag: string,
  command: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`IMAP command timed out: ${command.split(' ')[0]}`));
    }, 10_000);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      if (
        buffer.includes(`\r\n${tag} OK`) ||
        buffer.includes(`\r\n${tag} NO`) ||
        buffer.includes(`\r\n${tag} BAD`) ||
        buffer.startsWith(`${tag} OK`) ||
        buffer.startsWith(`${tag} NO`) ||
        buffer.startsWith(`${tag} BAD`)
      ) {
        cleanup();
        if (buffer.includes(`${tag} NO`) || buffer.includes(`${tag} BAD`)) {
          reject(new Error(`IMAP rejected command ${command.split(' ')[0]}: ${buffer.slice(-200)}`));
        } else {
          resolve(buffer);
        }
      }
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timeout);
      socket.off('data', onData);
      socket.off('error', onError);
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.write(`${tag} ${command}\r\n`);
  });
}

function escapeImapString(val: string): string {
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function pollImapInbox(): Promise<{
  skipped: boolean;
  fetched: number;
  ingested: number;
}> {
  if (!env.IMAP_HOST || !env.IMAP_USER || !env.IMAP_PASS) {
    return { skipped: true, fetched: 0, ingested: 0 };
  }

  const socket = env.IMAP_SECURE
    ? tls.connect({ host: env.IMAP_HOST, port: env.IMAP_PORT, servername: env.IMAP_HOST })
    : net.connect({ host: env.IMAP_HOST, port: env.IMAP_PORT });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IMAP connect timeout')), 10_000);
    socket.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  let ingested = 0;
  let fetched = 0;
  try {
    await runImapCommand(
      socket,
      'A1',
      `LOGIN ${escapeImapString(env.IMAP_USER)} ${escapeImapString(env.IMAP_PASS)}`
    );
    await runImapCommand(socket, 'A2', `SELECT ${escapeImapString(env.IMAP_MAILBOX)}`);
    const searchResp = await runImapCommand(socket, 'A3', 'SEARCH UNSEEN');
    const searchLine = searchResp.split(/\r?\n/).find((l) => l.startsWith('* SEARCH')) || '';
    const seqIds = searchLine
      .replace('* SEARCH', '')
      .trim()
      .split(/\s+/)
      .filter((n) => /^\d+$/.test(n))
      .slice(-25);

    let tagNum = 4;
    for (const seqId of seqIds) {
      const tag = `A${tagNum++}`;
      const fetchResp = await runImapCommand(socket, tag, `FETCH ${seqId} BODY.PEEK[]`);
      const literalMatch = fetchResp.match(/\{(\d+)\}\r\n([\s\S]*)/);
      if (literalMatch) {
        const byteCount = Number(literalMatch[1]);
        const rawMsg = literalMatch[2].slice(0, byteCount);
        fetched += 1;
        const parsed = parseRawRfc822Message(rawMsg);
        if (parsed) {
          const res = await ingestInboundReply(parsed);
          if (!res.deduplicated) ingested += 1;
          await runImapCommand(socket, `A${tagNum++}`, `STORE ${seqId} +FLAGS (\\Seen)`).catch(
            () => undefined
          );
        }
      }
    }

    await runImapCommand(socket, `A${tagNum}`, 'LOGOUT').catch(() => undefined);
  } finally {
    socket.destroy();
  }

  return { skipped: false, fetched, ingested };
}

export interface ThreadMessageItem {
  id: string;
  direction: 'outbound' | 'inbound';
  timestamp: string;
  fromEmail: string;
  toEmail: string | null;
  subject: string;
  textBody: string;
  htmlBody?: string | null;
  classification?: ReplyClassification;
  confidence?: number;
  status?: string;
  sourceLabel?: string;
  reviewedAt?: string | null;
}

export async function getReplyThread(replyId: string) {
  const anchor = await prisma.inboundReply.findUnique({
    where: { id: replyId },
    include: {
      enrollment: {
        include: {
          contact: true,
          sequence: {
            include: {
              steps: {
                orderBy: { stepOrder: 'asc' },
                include: { template: true },
              },
            },
          },
        },
      },
    },
  });

  if (!anchor) {
    return null;
  }

  const [inboundMessages, outboundLogs] = await Promise.all([
    prisma.inboundReply.findMany({
      where: {
        OR: [
          { fromEmail: anchor.fromEmail },
          ...(anchor.enrollmentId ? [{ enrollmentId: anchor.enrollmentId }] : []),
        ],
      },
      orderBy: { receivedAt: 'asc' },
      take: 100,
    }),
    prisma.sendLog.findMany({
      where: { recipientEmail: anchor.fromEmail },
      include: {
        campaign: {
          include: {
            template: { select: { name: true, subject: true, textBody: true, htmlBody: true } },
          },
        },
      },
      orderBy: [{ sentAt: 'asc' }, { createdAt: 'asc' }],
      take: 50,
    }),
  ]);

  const messages: ThreadMessageItem[] = [];

  for (const log of outboundLogs) {
    const ts = (log.sentAt ?? log.createdAt).toISOString();
    messages.push({
      id: `send-${log.id}`,
      direction: 'outbound',
      timestamp: ts,
      fromEmail: log.fromEmail || env.EMAIL_FROM_EMAIL,
      toEmail: log.recipientEmail,
      subject: log.campaign?.subjectOverride || log.campaign?.template?.subject || '(Campaign Email)',
      textBody: log.campaign?.template?.textBody || 'Outbound campaign message delivered.',
      htmlBody: log.campaign?.template?.htmlBody ?? null,
      status: log.status,
      sourceLabel: log.campaign?.name || 'Campaign',
    });
  }

  if (anchor.enrollment?.sequence) {
    const seq = anchor.enrollment.sequence;
    const sentEmailSteps = seq.steps.filter((s) => s.type === 'EMAIL');
    const baseTime = anchor.enrollment.createdAt.getTime();
    sentEmailSteps.forEach((step, index) => {
      if (step.stepOrder > anchor.enrollment!.currentStepOrder && anchor.enrollment!.status === EnrollmentStatus.ACTIVE) {
        return;
      }
      if (index > 0 && anchor.enrollment!.threadMessageIds.length <= index) {
        return;
      }
      messages.push({
        id: `seq-${anchor.enrollment!.id}-step-${step.stepOrder}`,
        direction: 'outbound',
        timestamp: new Date(baseTime + index * 60_000).toISOString(),
        fromEmail: env.EMAIL_FROM_EMAIL,
        toEmail: anchor.fromEmail,
        subject:
          step.subjectOverride ||
          anchor.enrollment!.threadSubject ||
          step.template?.subject ||
          `Sequence Step #${step.stepOrder}`,
        textBody:
          step.template?.textBody ||
          `Sequence "${seq.name}" touch #${step.stepOrder} sent in thread.`,
        htmlBody: step.template?.htmlBody ?? null,
        status: 'SENT',
        sourceLabel: `${seq.name} · Step #${step.stepOrder}`,
      });
    });
  }

  for (const reply of inboundMessages) {
    messages.push({
      id: `reply-${reply.id}`,
      direction: 'inbound',
      timestamp: reply.receivedAt.toISOString(),
      fromEmail: reply.fromEmail,
      toEmail: reply.toEmail,
      subject: reply.subject,
      textBody: reply.textBody,
      htmlBody: reply.htmlBody,
      classification: reply.classification,
      confidence: reply.confidence,
      sourceLabel: reply.provider,
      reviewedAt: reply.reviewedAt ? reply.reviewedAt.toISOString() : null,
    });
  }

  messages.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  return {
    reply: anchor,
    enrollment: anchor.enrollment
      ? {
          id: anchor.enrollment.id,
          status: anchor.enrollment.status,
          sequenceName: anchor.enrollment.sequence.name,
          contactName:
            [anchor.enrollment.contact?.firstName, anchor.enrollment.contact?.lastName]
              .filter(Boolean)
              .join(' ') || null,
          company: anchor.enrollment.contact?.company || null,
        }
      : null,
    messages,
  };
}

export async function bulkReviewOooReplies(userId?: string) {
  const result = await prisma.inboundReply.updateMany({
    where: {
      classification: ReplyClassification.OOO,
      reviewedAt: null,
    },
    data: {
      reviewedAt: new Date(),
      reviewedById: userId ?? null,
    },
  });
  return { updatedCount: result.count };
}

export async function getWebhookAndInboxStatus() {
  const [totalReplies, unreviewedOooCount, positiveCount, latestWebhook, latestImap] =
    await Promise.all([
      prisma.inboundReply.count(),
      prisma.inboundReply.count({
        where: { classification: ReplyClassification.OOO, reviewedAt: null },
      }),
      prisma.inboundReply.count({
        where: { classification: ReplyClassification.POSITIVE },
      }),
      prisma.inboundReply.findFirst({
        where: { provider: { notIn: ['manual', 'imap'] } },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true, provider: true },
      }),
      prisma.inboundReply.findFirst({
        where: { provider: 'imap' },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      }),
    ]);

  return {
    webhookSecretConfigured: Boolean(env.WEBHOOK_SECRET || env.RESEND_WEBHOOK_SECRET),
    imapConfigured: Boolean(env.IMAP_HOST && env.IMAP_USER && env.IMAP_PASS),
    lastWebhookReplyAt: latestWebhook?.receivedAt.toISOString() ?? null,
    lastWebhookProvider: latestWebhook?.provider ?? null,
    lastImapReplyAt: latestImap?.receivedAt.toISOString() ?? null,
    totalReplies,
    unreviewedOooCount,
    positiveCount,
  };
}
