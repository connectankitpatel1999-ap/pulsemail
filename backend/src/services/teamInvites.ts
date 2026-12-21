import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import IORedis from 'ioredis';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { getEmailProvider } from '../providers/factory';
import { getDeliveryPolicy } from './deliveryPolicy';

export interface PendingInvite {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  invitedByName: string;
  invitedByEmail: string;
  createdAt: string;
  expiresAt: string;
}

export type PublicPendingInvite = Omit<PendingInvite, 'passwordHash'> & {
  status: 'PENDING';
};

const INVITES_HASH_KEY = 'pulsemail:pending_team_invites';
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const INVITE_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const REDIS_TIMEOUT_MS = 1_500;

let inviteRedis: IORedis | null = null;
const memoryFallbackInvites = new Map<string, PendingInvite>();
let inviteCleanupTimer: ReturnType<typeof setInterval> | null = null;

function getInviteRedis(): IORedis {
  if (!inviteRedis || inviteRedis.status === 'end') {
    inviteRedis = new IORedis(env.REDIS_URL, {
      connectTimeout: REDIS_TIMEOUT_MS,
      commandTimeout: REDIS_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 250, 2000),
    });
    inviteRedis.on('error', (err) => {
      console.error('[TeamInvites] Redis client error:', err instanceof Error ? err.message : err);
    });
  }
  return inviteRedis;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Redis invite timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function connectInviteRedis(): Promise<IORedis> {
  const redis = getInviteRedis();
  if (redis.status === 'wait') {
    await withTimeout(redis.connect(), REDIS_TIMEOUT_MS);
  }
  return redis;
}

function isExpired(invite: PendingInvite, nowMs: number = Date.now()): boolean {
  const expiresAtMs = new Date(invite.expiresAt).getTime();
  return !Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs;
}

export function pruneExpiredMemoryInvites(nowMs: number = Date.now()): number {
  let removed = 0;
  for (const [key, invite] of memoryFallbackInvites.entries()) {
    if (isExpired(invite, nowMs)) {
      memoryFallbackInvites.delete(key);
      removed += 1;
    }
  }
  return removed;
}

export function startInviteCleanupTimer(): ReturnType<typeof setInterval> {
  if (!inviteCleanupTimer) {
    inviteCleanupTimer = setInterval(() => {
      pruneExpiredMemoryInvites();
    }, INVITE_CLEANUP_INTERVAL_MS);
    inviteCleanupTimer.unref();
  }
  return inviteCleanupTimer;
}

export function stopInviteCleanupTimer(): void {
  if (inviteCleanupTimer) {
    clearInterval(inviteCleanupTimer);
    inviteCleanupTimer = null;
  }
}

startInviteCleanupTimer();

export function getMemoryFallbackInviteCount(): number {
  return memoryFallbackInvites.size;
}

export function hasMemoryFallbackInvite(email: string): boolean {
  return memoryFallbackInvites.has(email.trim().toLowerCase());
}

export function setMemoryFallbackInviteForTest(invite: PendingInvite): void {
  memoryFallbackInvites.set(invite.email.trim().toLowerCase(), invite);
}

export function clearMemoryFallbackInvites(): void {
  memoryFallbackInvites.clear();
}

export function toPublicInvite(invite: PendingInvite): PublicPendingInvite {
  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    role: invite.role,
    invitedByName: invite.invitedByName,
    invitedByEmail: invite.invitedByEmail,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    status: 'PENDING',
  };
}

export function createPendingInviteRecord(params: {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  invitedByName: string;
  invitedByEmail: string;
}): PendingInvite {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    email: params.email.trim().toLowerCase(),
    name: params.name.trim(),
    passwordHash: params.passwordHash,
    role: params.role,
    invitedByName: params.invitedByName,
    invitedByEmail: params.invitedByEmail,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + INVITE_TTL_MS).toISOString(),
  };
}

export async function savePendingInvite(invite: PendingInvite): Promise<void> {
  pruneExpiredMemoryInvites();
  const key = invite.email.toLowerCase();
  memoryFallbackInvites.set(key, invite);

  try {
    const redis = await connectInviteRedis();
    await withTimeout(redis.hset(INVITES_HASH_KEY, key, JSON.stringify(invite)), REDIS_TIMEOUT_MS);
  } catch (err) {
    console.warn(
      '[TeamInvites] Redis savePendingInvite failed, using in-memory fallback:',
      err instanceof Error ? err.message : err
    );
  }
}

export async function getPendingInviteByEmail(email: string): Promise<PendingInvite | null> {
  const key = email.trim().toLowerCase();

  try {
    const redis = await connectInviteRedis();
    const raw = await withTimeout(redis.hget(INVITES_HASH_KEY, key), REDIS_TIMEOUT_MS);
    if (raw) {
      const parsed = JSON.parse(raw) as PendingInvite;
      if (isExpired(parsed)) {
        await deletePendingInviteByEmail(key);
        return null;
      }
      memoryFallbackInvites.set(key, parsed);
      return parsed;
    }
  } catch (err) {
    console.warn(
      '[TeamInvites] Redis getPendingInviteByEmail failed, using in-memory fallback:',
      err instanceof Error ? err.message : err
    );
  }

  const local = memoryFallbackInvites.get(key) ?? null;
  if (local && isExpired(local)) {
    memoryFallbackInvites.delete(key);
    return null;
  }
  return local;
}

export async function listPendingInvites(): Promise<PublicPendingInvite[]> {
  const collected = new Map<string, PendingInvite>();

  try {
    const redis = await connectInviteRedis();
    const all = await withTimeout(redis.hgetall(INVITES_HASH_KEY), REDIS_TIMEOUT_MS);
    for (const [email, raw] of Object.entries(all)) {
      try {
        const parsed = JSON.parse(raw) as PendingInvite;
        if (isExpired(parsed)) {
          void deletePendingInviteByEmail(email);
          continue;
        }
        collected.set(email, parsed);
        memoryFallbackInvites.set(email, parsed);
      } catch {
        // Ignore malformed invite entry
      }
    }
  } catch (err) {
    console.warn(
      '[TeamInvites] Redis listPendingInvites failed, using in-memory fallback:',
      err instanceof Error ? err.message : err
    );
    const nowMs = Date.now();
    for (const [email, invite] of memoryFallbackInvites.entries()) {
      if (isExpired(invite, nowMs)) {
        memoryFallbackInvites.delete(email);
        continue;
      }
      collected.set(email, invite);
    }
  }

  return Array.from(collected.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(toPublicInvite);
}

export async function getPendingInviteById(id: string): Promise<PendingInvite | null> {
  const all = await listPendingInvites();
  const match = all.find((item) => item.id === id);
  if (!match) return null;
  return getPendingInviteByEmail(match.email);
}

export async function deletePendingInviteByEmail(email: string): Promise<void> {
  const key = email.trim().toLowerCase();
  memoryFallbackInvites.delete(key);

  try {
    const redis = await connectInviteRedis();
    await withTimeout(redis.hdel(INVITES_HASH_KEY, key), REDIS_TIMEOUT_MS);
  } catch (err) {
    console.warn(
      '[TeamInvites] Redis deletePendingInviteByEmail failed, using in-memory fallback:',
      err instanceof Error ? err.message : err
    );
  }
}

export function signInviteToken(invite: Pick<PendingInvite, 'id' | 'email'>): string {
  return jwt.sign(
    {
      typ: 'team_invite',
      jti: invite.id,
      email: invite.email,
    },
    env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

export function verifyInviteToken(token: string): { inviteId: string; email: string } | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload & {
      typ?: string;
      jti?: string;
      email?: string;
    };
    if (payload.typ !== 'team_invite' || !payload.jti || !payload.email) {
      return null;
    }
    return {
      inviteId: payload.jti,
      email: payload.email.trim().toLowerCase(),
    };
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendInviteConfirmationEmail(invite: PendingInvite) {
  const token = signInviteToken(invite);
  const baseUrl = env.APP_BASE_URL.replace(/\/+$/, '');
  const approvalUrl = `${baseUrl}/api/auth/accept-invite?token=${encodeURIComponent(token)}`;
  const policy = await getDeliveryPolicy();
  const provider = getEmailProvider();

  const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:540px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;padding:32px;box-shadow:0 10px 30px rgba(15,23,42,0.06);">
      <div style="display:inline-block;background:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;font-weight:700;font-size:13px;padding:6px 12px;border-radius:999px;margin-bottom:18px;">
        PulseMail Workspace Invitation
      </div>
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#0f172a;">Confirm your team invitation</h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#475569;">
        Hi <strong>${escapeHtml(invite.name)}</strong>,<br/><br/>
        <strong>${escapeHtml(invite.invitedByName)}</strong> (${escapeHtml(invite.invitedByEmail)}) invited you to join <strong>PulseMail</strong> with the role <strong>${escapeHtml(invite.role)}</strong>.
      </p>
      <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;">
        Your account authorization stays disabled until you review and approve this invitation below.
      </p>
      <a href="${escapeHtml(approvalUrl)}" style="display:inline-block;background:#0f172a;background-image:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;">
        Review &amp; Approve Invitation
      </a>
      <p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:#64748b;">
        Or open this link in your browser:<br/>
        <span style="word-break:break-all;color:#0f766e;">${escapeHtml(approvalUrl)}</span>
      </p>
    </div>
  </body>
</html>`;

  const text = `Hi ${invite.name},

${invite.invitedByName} (${invite.invitedByEmail}) invited you to join PulseMail as ${invite.role}.
Your login authorization will remain inactive until you approve this invitation:

${approvalUrl}

If you were not expecting this invite, you can decline it from the same link.`;

  return provider.send({
    from: {
      name: env.EMAIL_FROM_NAME,
      email: policy.fromEmail,
    },
    to: {
      email: invite.email,
      name: invite.name,
    },
    replyTo: env.EMAIL_REPLY_TO,
    subject: `Confirm your PulseMail workspace invitation (${invite.role})`,
    html,
    text,
  });
}
