import crypto from 'node:crypto';
import { env } from '../config/env';

export const UNSUBSCRIBE_TOKEN_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface UnsubscribePayload {
  email: string;
  campaignId?: string;
  issuedAt: number;
}

export interface VerifyUnsubscribeTokenOptions {
  maxAgeMs?: number;
  nowMs?: number;
}

function sign(encodedPayload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createUnsubscribeToken(
  email: string,
  campaignId?: string,
  secret: string = env.UNSUBSCRIBE_SECRET
): string {
  const payload: UnsubscribePayload = {
    email: email.trim().toLowerCase(),
    ...(campaignId ? { campaignId } : {}),
    issuedAt: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign(encoded, secret);
  return `${encoded}.${signature}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string = env.UNSUBSCRIBE_SECRET,
  options?: VerifyUnsubscribeTokenOptions
): UnsubscribePayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) {
    return null;
  }

  const expectedSig = sign(encoded, secret);
  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);

  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as UnsubscribePayload;
    if (!decoded || typeof decoded.email !== 'string' || !decoded.email.includes('@')) {
      return null;
    }
    if (
      typeof decoded.issuedAt !== 'number' ||
      !Number.isFinite(decoded.issuedAt) ||
      decoded.issuedAt <= 0
    ) {
      return null;
    }

    const nowMs = options?.nowMs ?? Date.now();
    const maxAgeMs = options?.maxAgeMs ?? UNSUBSCRIBE_TOKEN_MAX_AGE_MS;
    if (!Number.isFinite(nowMs) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
      return null;
    }
    if (decoded.issuedAt > nowMs + MAX_FUTURE_SKEW_MS) {
      return null;
    }
    if (nowMs - decoded.issuedAt > maxAgeMs) {
      return null;
    }

    return {
      email: decoded.email.trim().toLowerCase(),
      campaignId: typeof decoded.campaignId === 'string' ? decoded.campaignId : undefined,
      issuedAt: decoded.issuedAt,
    };
  } catch {
    return null;
  }
}

export function buildUnsubscribeMetadata(
  email: string,
  campaignId: string,
  baseUrl: string = env.APP_BASE_URL
): {
  unsubscribeUrl: string;
  headers: Record<string, string>;
} {
  const token = createUnsubscribeToken(email, campaignId);
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const unsubscribeUrl = `${normalizedBase}/api/unsubscribe/${token}`;

  return {
    unsubscribeUrl,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
