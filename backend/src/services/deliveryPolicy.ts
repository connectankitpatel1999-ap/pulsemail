import IORedis from 'ioredis';
import { z } from 'zod';
import { AppEnv, env, isLocalSmtpConfig, isSafeSandboxConfig } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import {
  getEffectiveAppEnv,
  invalidateSystemSettingsCache,
  onSystemSettingsInvalidated,
  upsertSystemSettingValue,
} from './systemSettings';

export const isLocalSandboxTarget = isLocalSmtpConfig;

export function assertSafeEmailMode(
  emailMode: 'sandbox' | 'production',
  config: Pick<AppEnv, 'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SANDBOX_REDIRECT_EMAIL'> = env
): void {
  if (emailMode === 'sandbox' && !isSafeSandboxConfig(config)) {
    throw new AppError(
      400,
      'UNSAFE_SANDBOX_CONFIGURATION',
      'Cannot enable sandbox mode without SANDBOX_REDIRECT_EMAIL unless EMAIL_PROVIDER=smtp points to a local host.'
    );
  }
}

export interface DeliveryPolicy {
  fromEmail: string;
  perSecond: number;
  perHour: number;
  perDay: number;
  emailMode: 'sandbox' | 'production';
  updatedAt?: string;
}

export const deliveryPolicySchema = z.object({
  fromEmail: z.string().trim().email('Please enter a valid sender email address'),
  perSecond: z.coerce.number().int().min(1, 'Minimum 1 email/sec').max(1000, 'Maximum 1000 emails/sec'),
  perHour: z.coerce.number().int().min(0, 'Hourly cap cannot be negative').max(1_000_000),
  perDay: z.coerce.number().int().min(0, 'Daily cap cannot be negative').max(10_000_000),
  emailMode: z.enum(['sandbox', 'production']).optional(),
});

export const emailModeSchema = z.object({
  emailMode: z.enum(['sandbox', 'production']),
});

const POLICY_REDIS_KEY = 'pulsemail:delivery_policy';
const POLICY_CACHE_TTL_MS = 5_000;
const REDIS_OP_TIMEOUT_MS = 1_200;

let policyRedis: IORedis | null = null;
let cachedPolicy: { value: DeliveryPolicy; expiresAt: number } | null = null;
let fallbackPolicy: DeliveryPolicy | null = null;

export function getDefaultDeliveryPolicy(): DeliveryPolicy {
  return {
    fromEmail: env.EMAIL_FROM_EMAIL,
    perSecond: env.RATE_LIMIT_PER_SECOND,
    perHour: env.RATE_LIMIT_PER_HOUR,
    perDay: env.RATE_LIMIT_PER_DAY,
    emailMode: env.EMAIL_MODE,
  };
}

function getPolicyRedisClient(): IORedis {
  if (!policyRedis || policyRedis.status === 'end') {
    policyRedis = new IORedis(env.REDIS_URL, {
      connectTimeout: REDIS_OP_TIMEOUT_MS,
      commandTimeout: REDIS_OP_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    policyRedis.on('error', () => {
      // Handled gracefully with in-memory/env fallback
    });
  }
  return policyRedis;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Redis timeout')), ms);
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

function normalizePolicy(raw: unknown): DeliveryPolicy | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = deliveryPolicySchema.safeParse(raw);
  if (!parsed.success) return null;
  const obj = raw as { updatedAt?: unknown };
  return {
    fromEmail: parsed.data.fromEmail,
    perSecond: parsed.data.perSecond,
    perHour: parsed.data.perHour,
    perDay: parsed.data.perDay,
    emailMode: parsed.data.emailMode ?? env.EMAIL_MODE,
    ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
  };
}

export function invalidateDeliveryPolicyCache(): void {
  cachedPolicy = null;
}

onSystemSettingsInvalidated(() => {
  invalidateDeliveryPolicyCache();
  fallbackPolicy = null;
});

async function persistPolicyToDb(policy: DeliveryPolicy): Promise<void> {
  try {
    await Promise.all([
      upsertSystemSettingValue('EMAIL_MODE', policy.emailMode, { category: 'sandbox' }),
      upsertSystemSettingValue('EMAIL_FROM_EMAIL', policy.fromEmail, { category: 'limits' }),
      upsertSystemSettingValue('RATE_LIMIT_PER_SECOND', String(policy.perSecond), { category: 'limits' }),
      upsertSystemSettingValue('RATE_LIMIT_PER_HOUR', String(policy.perHour), { category: 'limits' }),
      upsertSystemSettingValue('RATE_LIMIT_PER_DAY', String(policy.perDay), { category: 'limits' }),
    ]);
    invalidateSystemSettingsCache();
  } catch {
    // Non-fatal in test/DB-unavailable environments
  }
}

export async function getDeliveryPolicy(): Promise<DeliveryPolicy> {
  if (cachedPolicy && cachedPolicy.expiresAt > Date.now()) {
    return cachedPolicy.value;
  }

  try {
    const redis = getPolicyRedisClient();
    if (redis.status === 'wait') {
      await withTimeout(redis.connect(), REDIS_OP_TIMEOUT_MS);
    }
    const raw = await withTimeout(redis.get(POLICY_REDIS_KEY), REDIS_OP_TIMEOUT_MS);
    if (raw) {
      const parsed = normalizePolicy(JSON.parse(raw));
      if (parsed) {
        fallbackPolicy = parsed;
        cachedPolicy = { value: parsed, expiresAt: Date.now() + POLICY_CACHE_TTL_MS };
        return parsed;
      }
    }
  } catch {
    // Disconnect failed client so background reconnect timers never leak or stall exit
    if (policyRedis && policyRedis.status !== 'ready') {
      policyRedis.disconnect(false);
    }
  }

  let resolved = fallbackPolicy;
  if (!resolved) {
    const effectiveEnv = await getEffectiveAppEnv();
    resolved = {
      fromEmail: effectiveEnv.EMAIL_FROM_EMAIL,
      perSecond: effectiveEnv.RATE_LIMIT_PER_SECOND,
      perHour: effectiveEnv.RATE_LIMIT_PER_HOUR,
      perDay: effectiveEnv.RATE_LIMIT_PER_DAY,
      emailMode: effectiveEnv.EMAIL_MODE,
    };
  }
  cachedPolicy = { value: resolved, expiresAt: Date.now() + POLICY_CACHE_TTL_MS };
  return resolved;
}

export async function updateDeliveryPolicy(
  input: z.infer<typeof deliveryPolicySchema>,
  config?: Pick<AppEnv, 'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SANDBOX_REDIRECT_EMAIL'>
): Promise<DeliveryPolicy> {
  const effectiveConfig = config ?? (await getEffectiveAppEnv());
  const validated = deliveryPolicySchema.parse(input);
  if (validated.emailMode === 'sandbox' && !isSafeSandboxConfig(effectiveConfig)) {
    throw new AppError(
      400,
      'UNSAFE_SANDBOX_CONFIGURATION',
      'Cannot enable sandbox mode without SANDBOX_REDIRECT_EMAIL unless EMAIL_PROVIDER=smtp on a local host.'
    );
  }
  const current = await getDeliveryPolicy();
  const nextEmailMode = validated.emailMode ?? current.emailMode;
  assertSafeEmailMode(nextEmailMode, effectiveConfig);

  const nextPolicy: DeliveryPolicy = {
    fromEmail: validated.fromEmail,
    perSecond: validated.perSecond,
    perHour: validated.perHour,
    perDay: validated.perDay,
    emailMode: nextEmailMode,
    updatedAt: new Date().toISOString(),
  };

  fallbackPolicy = nextPolicy;
  cachedPolicy = { value: nextPolicy, expiresAt: Date.now() + POLICY_CACHE_TTL_MS };

  await persistPolicyToDb(nextPolicy);

  try {
    const redis = getPolicyRedisClient();
    if (redis.status === 'wait') {
      await withTimeout(redis.connect(), REDIS_OP_TIMEOUT_MS);
    }
    await withTimeout(
      redis.set(POLICY_REDIS_KEY, JSON.stringify(nextPolicy)),
      REDIS_OP_TIMEOUT_MS
    );
  } catch {
    // Keep in-memory policy active even if Redis is momentarily unavailable
  }

  return nextPolicy;
}

export async function updateEmailMode(
  emailMode: 'sandbox' | 'production',
  config?: Pick<AppEnv, 'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SANDBOX_REDIRECT_EMAIL'>
): Promise<DeliveryPolicy> {
  const effectiveConfig = config ?? (await getEffectiveAppEnv());
  assertSafeEmailMode(emailMode, effectiveConfig);
  const current = await getDeliveryPolicy();
  return updateDeliveryPolicy(
    {
      fromEmail: current.fromEmail,
      perSecond: current.perSecond,
      perHour: current.perHour,
      perDay: current.perDay,
      emailMode,
    },
    effectiveConfig
  );
}

export async function resetDeliveryPolicy(): Promise<DeliveryPolicy> {
  fallbackPolicy = null;
  const defaults = getDefaultDeliveryPolicy();
  cachedPolicy = { value: defaults, expiresAt: Date.now() + POLICY_CACHE_TTL_MS };

  try {
    await prisma.systemSetting.deleteMany({
      where: {
        key: {
          in: [
            'EMAIL_MODE',
            'EMAIL_FROM_EMAIL',
            'RATE_LIMIT_PER_SECOND',
            'RATE_LIMIT_PER_HOUR',
            'RATE_LIMIT_PER_DAY',
          ],
        },
      },
    });
    invalidateSystemSettingsCache();
  } catch {
    // Non-fatal in test/DB-unavailable environments
  }

  try {
    const redis = getPolicyRedisClient();
    if (redis.status === 'wait') {
      await withTimeout(redis.connect(), REDIS_OP_TIMEOUT_MS);
    }
    await withTimeout(redis.del(POLICY_REDIS_KEY), REDIS_OP_TIMEOUT_MS);
  } catch {
    // Ignore Redis cleanup failure
  }

  return defaults;
}
