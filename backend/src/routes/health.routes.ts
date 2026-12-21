import { Router } from 'express';
import IORedis from 'ioredis';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { getDeliveryPolicy } from '../services/deliveryPolicy';
import { getEffectiveAppEnv, onSystemSettingsInvalidated } from '../services/systemSettings';

export const healthRouter = Router();

const HEALTH_OK_CACHE_TTL_MS = 10_000;
const HEALTH_DEGRADED_CACHE_TTL_MS = 2_000;
const CHECK_TIMEOUT_MS = 1500;

let sharedRedis: IORedis | null = null;
let cachedHealth: {
  expiresAt: number;
  statusCode: number;
  payload: Record<string, unknown>;
} | null = null;
let inFlightCheck: Promise<{ statusCode: number; payload: Record<string, unknown> }> | null = null;

export function invalidateHealthCache(): void {
  cachedHealth = null;
}

onSystemSettingsInvalidated(() => {
  invalidateHealthCache();
});

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Health check timeout')), ms);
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

function getHealthRedisClient(): IORedis {
  if (!sharedRedis || sharedRedis.status === 'end') {
    sharedRedis = new IORedis(env.REDIS_URL, {
      connectTimeout: CHECK_TIMEOUT_MS,
      commandTimeout: CHECK_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 250, 2000),
    });
    sharedRedis.on('error', () => {
      // Handled cleanly via try/catch below
    });
  }
  return sharedRedis;
}

async function checkDatabase(): Promise<boolean> {
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, CHECK_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
}

async function checkRedis(): Promise<boolean> {
  const redis = getHealthRedisClient();
  try {
    if (redis.status === 'wait') {
      await withTimeout(redis.connect(), CHECK_TIMEOUT_MS);
    }
    const pong = await withTimeout(redis.ping(), CHECK_TIMEOUT_MS);
    return pong === 'PONG';
  } catch {
    return false;
  }
}

async function computeHealth() {
  const [dbOk, redisOk, policy, effectiveEnv] = await Promise.all([
    checkDatabase(),
    checkRedis(),
    getDeliveryPolicy(),
    getEffectiveAppEnv(),
  ]);
  const status = dbOk && redisOk ? 'ok' : 'degraded';
  const statusCode = dbOk && redisOk ? 200 : 503;

  return {
    statusCode,
    payload: {
      status,
      timestamp: new Date().toISOString(),
      services: {
        database: dbOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
      },
      deliveryConfig: {
        emailMode: policy.emailMode,
        provider: effectiveEnv.EMAIL_PROVIDER,
        fromEmail: policy.fromEmail,
        sandboxRedirectConfigured: Boolean(effectiveEnv.SANDBOX_REDIRECT_EMAIL),
        sandboxRedirectEmail: effectiveEnv.SANDBOX_REDIRECT_EMAIL || null,
        costPerEmail: effectiveEnv.EMAIL_COST_PER_EMAIL,
        currency: effectiveEnv.EMAIL_COST_CURRENCY,
        rateLimits: {
          perSecond: policy.perSecond,
          perHour: policy.perHour,
          perDay: policy.perDay,
        },
      },
    },
  };
}

healthRouter.get('/health', async (_req, res) => {
  if (cachedHealth && cachedHealth.expiresAt > Date.now()) {
    res.status(cachedHealth.statusCode).json(cachedHealth.payload);
    return;
  }

  if (!inFlightCheck) {
    inFlightCheck = computeHealth()
      .then((result) => {
        const ttl =
          result.statusCode === 200 ? HEALTH_OK_CACHE_TTL_MS : HEALTH_DEGRADED_CACHE_TTL_MS;
        cachedHealth = {
          ...result,
          expiresAt: Date.now() + ttl,
        };
        return result;
      })
      .finally(() => {
        inFlightCheck = null;
      });
  }

  const result = await inFlightCheck;
  res.status(result.statusCode).json(result.payload);
});
