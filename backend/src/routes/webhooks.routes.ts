import crypto from 'node:crypto';
import net from 'node:net';
import { Request, Router } from 'express';
import { z } from 'zod';
import { AppEnv, env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import {
  NormalizedProviderEvent,
  ProviderCostInput,
  normalizeInfobipItem,
  persistProviderCostAndEvents,
} from '../services/providerSync';
import {
  ingestInboundReply,
  normalizeInboundReplyWebhook,
  parseRawRfc822Message,
} from '../services/inboundReplies';

export const webhooksRouter = Router();

export type RequestWithRawBody = Request & { rawBody?: Buffer };
export type RawBodyRequest = RequestWithRawBody;

const genericEventSchema = z.object({
  provider: z.string().optional(),
  event: z.string(),
  email: z.string().email().optional(),
  messageId: z.string().optional(),
  reason: z.string().optional(),
});

const SNS_CERT_CACHE = new Map<string, string>();
const SVIX_TOLERANCE_SECONDS = 300;
const SNS_HOST_RE = /^sns(?:\.[a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$/i;

export function normalizeWebhookPayload(body: Record<string, unknown>): {
  events: NormalizedProviderEvent[];
  costRecords: ProviderCostInput[];
} {
  // 0. Infobip / Infobip batch wrapper: { results: [...] }
  if (Array.isArray(body.results)) {
    const events: NormalizedProviderEvent[] = [];
    const costRecords: ProviderCostInput[] = [];
    for (const rawItem of body.results) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const { event, costRecord } = normalizeInfobipItem(
        rawItem as Record<string, unknown>,
        'webhook'
      );
      events.push(event);
      if (costRecord) costRecords.push(costRecord);
    }
    return { events, costRecords };
  }

  // Single Infobip / Infobip item (without { results } wrapper)
  if (
    !body.mail &&
    (typeof body.status === 'object' ||
      typeof body.price === 'object' ||
      (typeof body.notificationType === 'string' && !body.bounce && !body.complaint))
  ) {
    const { event, costRecord } = normalizeInfobipItem(body, 'webhook');
    return {
      events: [event],
      costRecords: costRecord ? [costRecord] : [],
    };
  }

  // 1. Brevo format: { event: "hard_bounce" | "spam", email, "message-id", reason }
  if (typeof body.event === 'string' && typeof body.email === 'string' && !body.type) {
    const ev = body.event.toLowerCase();
    let eventType: NormalizedProviderEvent['eventType'] = 'other';
    if (ev === 'hard_bounce' || ev === 'bounce' || ev === 'blocked') eventType = 'hard_bounce';
    else if (ev === 'soft_bounce') eventType = 'soft_bounce';
    else if (ev === 'spam' || ev === 'complaint' || ev === 'spam_complaint') eventType = 'spam_complaint';
    else if (['opened', 'unique_opened'].includes(ev)) eventType = 'opened';
    else if (ev === 'click' || ev === 'clicked') eventType = 'clicked';
    else if (ev === 'unsubscribed' || ev === 'unsubscribe') eventType = 'unsubscribed';
    else if (ev === 'delivered') eventType = 'delivered';

    return {
      events: [
        {
          provider: typeof body.provider === 'string' ? body.provider : 'brevo',
          eventType,
          email: body.email.trim().toLowerCase(),
          messageId:
            typeof body['message-id'] === 'string'
              ? body['message-id']
              : typeof body.messageId === 'string'
              ? body.messageId
              : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          rawPayload: body,
        },
      ],
      costRecords: [],
    };
  }

  // 2. Resend format: { type: "email.bounced" | "email.complained", data: { email_id, to: [...] } }
  if (typeof body.type === 'string' && body.data && typeof body.data === 'object') {
    const data = body.data as Record<string, unknown>;
    const ev = body.type.toLowerCase();
    const toList = Array.isArray(data.to) ? data.to : [];
    const email = typeof toList[0] === 'string' ? toList[0].trim().toLowerCase() : undefined;

    let eventType: NormalizedProviderEvent['eventType'] = 'other';
    if (ev === 'email.bounced') eventType = 'hard_bounce';
    else if (ev === 'email.complained') eventType = 'spam_complaint';
    else if (ev === 'email.opened') eventType = 'opened';
    else if (ev === 'email.clicked') eventType = 'clicked';
    else if (ev === 'email.delivered') eventType = 'delivered';

    return {
      events: [
        {
          provider: 'resend',
          eventType,
          email,
          messageId: typeof data.email_id === 'string' ? data.email_id : undefined,
          rawPayload: body,
        },
      ],
      costRecords: [],
    };
  }

  // 3. AWS SES SNS notification format: { notificationType: "Bounce" | "Complaint", mail: { messageId }, bounce/complaint }
  if (typeof body.notificationType === 'string') {
    const nt = body.notificationType.toLowerCase();
    const mail = (body.mail as Record<string, unknown> | undefined) ?? {};
    const messageId = typeof mail.messageId === 'string' ? mail.messageId : undefined;

    if (nt === 'bounce' && body.bounce && typeof body.bounce === 'object') {
      const bounce = body.bounce as Record<string, unknown>;
      const isPermanent = String(bounce.bounceType || '').toLowerCase() === 'permanent';
      const recipients = Array.isArray(bounce.bouncedRecipients) ? bounce.bouncedRecipients : [];
      return {
        events: recipients.map((r) => ({
          provider: 'ses',
          eventType: isPermanent ? 'hard_bounce' : 'soft_bounce',
          email:
            r && typeof r === 'object' && typeof (r as Record<string, unknown>).emailAddress === 'string'
              ? String((r as Record<string, unknown>).emailAddress).trim().toLowerCase()
              : undefined,
          messageId,
          reason: typeof bounce.bounceSubType === 'string' ? bounce.bounceSubType : undefined,
          rawPayload: body,
        })),
        costRecords: [],
      };
    }

    if (nt === 'complaint' && body.complaint && typeof body.complaint === 'object') {
      const complaint = body.complaint as Record<string, unknown>;
      const recipients = Array.isArray(complaint.complainedRecipients)
        ? complaint.complainedRecipients
        : [];
      return {
        events: recipients.map((r) => ({
          provider: 'ses',
          eventType: 'spam_complaint',
          email:
            r && typeof r === 'object' && typeof (r as Record<string, unknown>).emailAddress === 'string'
              ? String((r as Record<string, unknown>).emailAddress).trim().toLowerCase()
              : undefined,
          messageId,
          reason: typeof complaint.complaintFeedbackType === 'string' ? complaint.complaintFeedbackType : undefined,
          rawPayload: body,
        })),
        costRecords: [],
      };
    }
  }

  // 4. Fallback strict normalized schema validation
  const parsed = genericEventSchema.parse(body);
  const ev = parsed.event.toLowerCase();
  let eventType: NormalizedProviderEvent['eventType'] = 'other';
  if (ev === 'hard_bounce' || ev === 'bounced') eventType = 'hard_bounce';
  else if (ev === 'soft_bounce') eventType = 'soft_bounce';
  else if (ev === 'spam_complaint' || ev === 'complained') eventType = 'spam_complaint';
  else if (ev === 'delivered') eventType = 'delivered';
  else if (ev === 'opened' || ev === 'open') eventType = 'opened';
  else if (ev === 'clicked' || ev === 'click') eventType = 'clicked';
  else if (ev === 'unsubscribed' || ev === 'unsubscribe') eventType = 'unsubscribed';

  return {
    events: [
      {
        provider: parsed.provider || 'generic',
        eventType,
        email: parsed.email?.trim().toLowerCase(),
        messageId: parsed.messageId,
        reason: parsed.reason,
        rawPayload: body,
      },
    ],
    costRecords: [],
  };
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function normalizeIpAddress(rawIp: string | undefined): string {
  if (!rawIp) return '';
  const trimmed = rawIp.trim();
  if (trimmed.startsWith('::ffff:')) return trimmed.slice('::ffff:'.length);
  return trimmed;
}

export function extractClientIp(req: Pick<Request, 'ip' | 'socket'>): string {
  return normalizeIpAddress(req.ip || req.socket?.remoteAddress);
}

function ipv4ToInt(ip: string): number | null {
  if (net.isIPv4(ip) === false) return null;
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function isIpInAllowlist(ip: string | undefined, allowlistRaw: string): boolean {
  const entries = allowlistRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) return false;
  const normalized = normalizeIpAddress(ip);
  if (!normalized) return false;

  for (const rule of entries) {
    if (rule.includes('/')) {
      const [cidrIp, prefixStr] = rule.split('/');
      const prefix = Number(prefixStr);
      const clientInt = ipv4ToInt(normalized);
      const maskInt = ipv4ToInt(cidrIp.trim());
      if (clientInt !== null && maskInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
        if ((clientInt & mask) === (maskInt & mask)) return true;
      }
    } else if (rule.endsWith('.') || rule.endsWith(':')) {
      if (normalized.startsWith(rule)) return true;
    } else if (normalizeIpAddress(rule) === normalized) {
      return true;
    }
  }
  return false;
}

export function isIpAllowed(clientIp: string | undefined, allowListRaw: string): boolean {
  if (!allowListRaw.trim()) return true;
  return isIpInAllowlist(clientIp, allowListRaw);
}

export function verifyResendSvixSignature(params: {
  svixId?: string;
  svixTimestamp?: string;
  svixSignature?: string;
  rawBody: string;
  secret: string;
  nowSeconds?: number;
}): void {
  const { svixId, svixTimestamp, svixSignature, rawBody, secret, nowSeconds } = params;
  if (!secret) {
    throw new AppError(503, 'WEBHOOK_NOT_CONFIGURED', 'Resend webhook signing secret is not configured');
  }
  if (!svixId || !svixTimestamp || !svixSignature) {
    throw new AppError(401, 'MISSING_SVIX_HEADERS', 'Missing Svix webhook signature headers');
  }

  const ts = Number(svixTimestamp);
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > SVIX_TOLERANCE_SECONDS) {
    throw new AppError(401, 'EXPIRED_WEBHOOK_TIMESTAMP', 'Webhook timestamp outside tolerance window');
  }

  const keyBytes = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice('whsec_'.length), 'base64')
    : Buffer.from(secret, 'utf8');

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expectedSig = crypto.createHmac('sha256', keyBytes).update(signedContent).digest('base64');

  const candidates = svixSignature
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const matched = candidates.some((candidate) => {
    const [version, sig] = candidate.split(',', 2);
    return version === 'v1' && Boolean(sig) && timingSafeEqualString(sig, expectedSig);
  });

  if (!matched) {
    throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Resend Svix webhook signature');
  }
}

export function isTrustedSnsUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && SNS_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function buildSnsCanonicalString(payload: Record<string, unknown>): string {
  const type = String(payload.Type || '');
  const fields =
    type === 'Notification'
      ? payload.Subject !== undefined
        ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
        : ['Message', 'MessageId', 'Timestamp', 'TopicArn', 'Type']
      : type === 'SubscriptionConfirmation' || type === 'UnsubscribeConfirmation'
      ? ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type']
      : [];

  let canonical = '';
  for (const field of fields) {
    const value = payload[field];
    if (typeof value === 'string') {
      canonical += `${field}\n${value}\n`;
    }
  }
  return canonical;
}

export async function verifyAwsSnsSignature(
  payload: Record<string, unknown>,
  options: { fetchFn?: typeof fetch; skipCache?: boolean; topicArnAllowlist?: string } = {}
): Promise<void> {
  const certUrl =
    typeof payload.SigningCertURL === 'string'
      ? payload.SigningCertURL.trim()
      : typeof payload.SigningCertUrl === 'string'
      ? payload.SigningCertUrl.trim()
      : undefined;
  const signature = typeof payload.Signature === 'string' ? payload.Signature.trim() : undefined;
  const sigVersion = String(payload.SignatureVersion || '');
  const topicArn = typeof payload.TopicArn === 'string' ? payload.TopicArn : '';

  if (!isTrustedSnsUrl(certUrl)) {
    throw new AppError(401, 'UNTRUSTED_SNS_CERT_URL', 'AWS SNS SigningCertURL is missing or untrusted');
  }

  const allowedTopicsRaw =
    options.topicArnAllowlist !== undefined ? options.topicArnAllowlist : env.AWS_SNS_TOPIC_ARN;
  if (allowedTopicsRaw) {
    const allowedTopics = allowedTopicsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowedTopics.length > 0 && !allowedTopics.includes(topicArn)) {
      throw new AppError(403, 'FORBIDDEN_SNS_TOPIC', 'AWS SNS TopicArn is not allowlisted');
    }
  }

  if (!signature || (sigVersion !== '1' && sigVersion !== '2')) {
    throw new AppError(401, 'INVALID_SNS_SIGNATURE', 'Missing or unsupported AWS SNS signature');
  }

  const canonical = buildSnsCanonicalString(payload);
  if (!canonical) {
    throw new AppError(401, 'INVALID_SNS_PAYLOAD', 'Unsupported AWS SNS message type');
  }

  const fetchImpl = options.fetchFn ?? fetch;
  let certPem = options.skipCache ? undefined : SNS_CERT_CACHE.get(certUrl!);
  if (!certPem) {
    const resp = await fetchImpl(certUrl!);
    if (!resp.ok) {
      throw new AppError(401, 'SNS_CERT_FETCH_FAILED', 'Could not retrieve AWS SNS signing certificate');
    }
    certPem = await resp.text();
    if (!options.skipCache) {
      SNS_CERT_CACHE.set(certUrl!, certPem);
    }
  }

  const algorithm = sigVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1';
  const verifier = crypto.createVerify(algorithm);
  verifier.update(canonical, 'utf8');
  if (!verifier.verify(certPem, signature, 'base64')) {
    throw new AppError(401, 'INVALID_SNS_SIGNATURE', 'AWS SNS cryptographic signature mismatch');
  }
}

export function verifyWebhookSecret(
  req: Pick<Request, 'header' | 'query'> & { ip?: string; socket?: { remoteAddress?: string } },
  config: Pick<AppEnv, 'NODE_ENV' | 'WEBHOOK_SECRET' | 'WEBHOOK_ALLOWED_IPS'> = env
): void {
  if (config.WEBHOOK_ALLOWED_IPS && config.WEBHOOK_ALLOWED_IPS.trim().length > 0) {
    const clientIp = req.ip || req.socket?.remoteAddress;
    if (!isIpAllowed(clientIp, config.WEBHOOK_ALLOWED_IPS)) {
      throw new AppError(401, 'WEBHOOK_IP_NOT_ALLOWED', 'Webhook caller IP is not allowlisted');
    }
  }

  if (!config.WEBHOOK_SECRET) {
    if (config.NODE_ENV === 'production') {
      throw new AppError(
        503,
        'WEBHOOK_NOT_CONFIGURED',
        'Webhook verification failed: WEBHOOK_SECRET must be configured in production'
      );
    }
    return;
  }

  const headerToken = req.header('x-webhook-secret');
  const queryToken =
    config.NODE_ENV !== 'production' && typeof req.query?.secret === 'string'
      ? req.query.secret
      : undefined;
  const provided = headerToken || queryToken;

  if (!provided) {
    throw new AppError(
      401,
      'MISSING_WEBHOOK_SECRET',
      config.NODE_ENV === 'production'
        ? 'Missing x-webhook-secret header'
        : 'Missing x-webhook-secret header or secret query parameter'
    );
  }
  if (!timingSafeEqualString(provided, config.WEBHOOK_SECRET)) {
    throw new AppError(401, 'INVALID_WEBHOOK_SECRET', 'Invalid webhook secret');
  }
}

export async function verifyAndParseWebhookRequest(
  req: RequestWithRawBody,
  options: { config?: AppEnv; fetchFn?: typeof fetch; preParsedBody?: unknown } = {}
): Promise<{
  subscriptionConfirmed?: boolean;
  unsubscribed?: boolean;
  topicArn?: string;
  payloads: Record<string, unknown>[];
}> {
  const config = options.config ?? env;
  const fetchImpl = options.fetchFn ?? fetch;

  let body: unknown = options.preParsedBody !== undefined ? options.preParsedBody : req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      throw new AppError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Webhook body must be valid JSON');
    }
  }

  const rawBody =
    req.rawBody && Buffer.isBuffer(req.rawBody)
      ? req.rawBody.toString('utf8')
      : typeof req.body === 'string'
      ? req.body
      : JSON.stringify(body ?? {});

  const svixId = req.header('svix-id');
  const svixTimestamp = req.header('svix-timestamp');
  const svixSignature = req.header('svix-signature');

  if (svixId || svixTimestamp || svixSignature) {
    verifyResendSvixSignature({
      svixId,
      svixTimestamp,
      svixSignature,
      rawBody,
      secret: config.RESEND_WEBHOOK_SECRET || config.WEBHOOK_SECRET,
    });
  } else if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    typeof (body as Record<string, unknown>).Type === 'string' &&
    (typeof (body as Record<string, unknown>).SigningCertURL === 'string' ||
      typeof (body as Record<string, unknown>).SigningCertUrl === 'string' ||
      req.header('x-amz-sns-message-type'))
  ) {
    const snsBody = body as Record<string, unknown>;
    await verifyAwsSnsSignature(snsBody, {
      fetchFn: fetchImpl,
      topicArnAllowlist: config.AWS_SNS_TOPIC_ARN,
    });

    if (snsBody.Type === 'SubscriptionConfirmation') {
      const subscribeUrl = typeof snsBody.SubscribeURL === 'string' ? snsBody.SubscribeURL.trim() : '';
      if (!isTrustedSnsUrl(subscribeUrl)) {
        throw new AppError(400, 'INVALID_SNS_SUBSCRIBE_URL', 'Invalid AWS SNS SubscribeURL');
      }
      if (config.AWS_SNS_CONFIRM_SUBSCRIPTION) {
        const confirmRes = await fetchImpl(subscribeUrl);
        if (!confirmRes.ok) {
          throw new AppError(502, 'SNS_CONFIRM_FAILED', 'AWS SNS subscription confirmation failed');
        }
      }
      return {
        subscriptionConfirmed: true,
        topicArn: typeof snsBody.TopicArn === 'string' ? snsBody.TopicArn : undefined,
        payloads: [],
      };
    }

    if (snsBody.Type === 'UnsubscribeConfirmation') {
      return {
        unsubscribed: true,
        topicArn: typeof snsBody.TopicArn === 'string' ? snsBody.TopicArn : undefined,
        payloads: [],
      };
    }

    if (snsBody.Type === 'Notification' && typeof snsBody.Message === 'string') {
      const inner = JSON.parse(snsBody.Message);
      return {
        payloads: Array.isArray(inner) ? inner : [inner],
      };
    }
  } else {
    const headerSecret = req.header('x-webhook-secret');
    if (config.INFOBIP_WEBHOOK_ALLOWLIST && !headerSecret) {
      const clientIp = extractClientIp(req);
      if (isIpInAllowlist(clientIp, config.INFOBIP_WEBHOOK_ALLOWLIST)) {
        // Explicit Infobip source IP allowlist authenticated request
      } else {
        throw new AppError(403, 'FORBIDDEN_WEBHOOK_SOURCE', 'Webhook source IP is not in allowlist');
      }
    } else {
      verifyWebhookSecret(req, config);
    }
  }

  const items = Array.isArray(body) ? body : [body];
  const validItems: Record<string, unknown>[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      throw new AppError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'Webhook payload must be a JSON object or array'
      );
    }
    validItems.push(item as Record<string, unknown>);
  }

  return { payloads: validItems };
}

webhooksRouter.post('/email-events', async (req, res, next) => {
  try {
    const verified = await verifyAndParseWebhookRequest(req as RequestWithRawBody);

    if (verified.subscriptionConfirmed) {
      res.status(200).json({
        confirmed: true,
        topicArn: verified.topicArn ?? null,
      });
      return;
    }

    if (verified.unsubscribed) {
      res.status(200).json({
        unsubscribed: true,
        topicArn: verified.topicArn ?? null,
      });
      return;
    }

    const events: NormalizedProviderEvent[] = [];
    const costRecords: ProviderCostInput[] = [];

    for (const item of verified.payloads) {
      const normalized = normalizeWebhookPayload(item);
      events.push(...normalized.events);
      costRecords.push(...normalized.costRecords);
    }

    const result = await persistProviderCostAndEvents(events, costRecords);

    res.status(200).json({
      received: events.length,
      storedEvents: result.storedEvents,
      deduplicatedEvents: result.deduplicatedEvents,
      upsertedCostLogs: result.upsertedCostLogs,
      suppressedCount: result.suppressedCount,
    });
  } catch (err) {
    next(err);
  }
});

webhooksRouter.post('/inbound-reply', async (req, res, next) => {
  try {
    let payload: unknown = req.body;
    if (typeof payload === 'string') {
      const parsedRaw =
        payload.includes('\nFrom:') || payload.includes('\nSubject:')
          ? parseRawRfc822Message(payload)
          : null;
      if (parsedRaw) {
        await verifyAndParseWebhookRequest(req as RequestWithRawBody, { preParsedBody: parsedRaw });
        const ingested = await ingestInboundReply(parsedRaw);
        res.status(200).json({ received: 1, ...ingested });
        return;
      }
      try {
        payload = JSON.parse(payload);
      } catch {
        throw new AppError(
          400,
          'INVALID_INBOUND_PAYLOAD',
          'Inbound webhook body must be JSON or RFC 2822 email'
        );
      }
    }

    const verified = await verifyAndParseWebhookRequest(req as RequestWithRawBody, {
      preParsedBody: payload,
    });

    if (verified.subscriptionConfirmed) {
      res.status(200).json({ confirmed: true, topicArn: verified.topicArn ?? null });
      return;
    }
    if (verified.unsubscribed) {
      res.status(200).json({ unsubscribed: true, topicArn: verified.topicArn ?? null });
      return;
    }

    const items = verified.payloads;
    if (items.length === 0) {
      throw new AppError(400, 'EMPTY_INBOUND_PAYLOAD', 'Expected inbound reply object or array');
    }

    const results = [];
    for (const item of items) {
      const normalized =
        typeof item.raw === 'string'
          ? parseRawRfc822Message(item.raw)
          : normalizeInboundReplyWebhook(item);
      if (!normalized) continue;
      results.push(await ingestInboundReply(normalized));
    }

    if (results.length === 0) {
      throw new AppError(
        400,
        'INVALID_INBOUND_REPLY',
        'Could not extract sender email from inbound reply payload'
      );
    }

    res.status(200).json({
      received: results.length,
      replies: results,
    });
  } catch (err) {
    next(err);
  }
});
