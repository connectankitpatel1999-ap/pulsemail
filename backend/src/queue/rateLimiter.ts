import IORedis from 'ioredis';

export interface ConsumedQuotaKeys {
  hourKey?: string;
  dayKey?: string;
  secKey?: string;
}

export interface QuotaCheckResult {
  allowed: boolean;
  retryAfterMs: number;
  blockedWindow?: 'second' | 'hour' | 'day';
  consumedKeys?: ConsumedQuotaKeys;
}

const PAUSED_UNTIL_KEY = 'ratelimit:email:paused_until';

const CONSUME_QUOTA_LUA = `
local hourKey = KEYS[1]
local dayKey = KEYS[2]
local secKey = KEYS[3]
local hourLimit = tonumber(ARGV[1])
local dayLimit = tonumber(ARGV[2])
local secLimit = tonumber(ARGV[3])
local hourTtl = tonumber(ARGV[4])
local dayTtl = tonumber(ARGV[5])
local secTtlMs = tonumber(ARGV[6])

local secCount = tonumber(redis.call('GET', secKey) or '0')
if secLimit > 0 and secCount >= secLimit then
  local ttl = redis.call('PTTL', secKey)
  if ttl < 0 then ttl = secTtlMs end
  return {0, ttl, 3}
end

local hourCount = tonumber(redis.call('GET', hourKey) or '0')
if hourLimit > 0 and hourCount >= hourLimit then
  local ttl = redis.call('PTTL', hourKey)
  if ttl < 0 then ttl = hourTtl * 1000 end
  return {0, ttl, 1}
end

local dayCount = tonumber(redis.call('GET', dayKey) or '0')
if dayLimit > 0 and dayCount >= dayLimit then
  local ttl = redis.call('PTTL', dayKey)
  if ttl < 0 then ttl = dayTtl * 1000 end
  return {0, ttl, 2}
end

if secLimit > 0 then
  local nextSec = redis.call('INCR', secKey)
  if nextSec == 1 then
    redis.call('PEXPIRE', secKey, math.max(1000, secTtlMs))
  end
end

if hourLimit > 0 then
  local nextHour = redis.call('INCR', hourKey)
  if nextHour == 1 then
    redis.call('EXPIRE', hourKey, hourTtl)
  end
end

if dayLimit > 0 then
  local nextDay = redis.call('INCR', dayKey)
  if nextDay == 1 then
    redis.call('EXPIRE', dayKey, dayTtl)
  end
end

return {1, 0, 0}
`;

const REFUND_QUOTA_LUA = `
for i = 1, #KEYS do
  local k = KEYS[i]
  if k ~= '' then
    local val = tonumber(redis.call('GET', k) or '0')
    if val > 0 then
      redis.call('DECR', k)
    end
  end
end
return 1
`;

export function getWindowKeys(now: Date = new Date()): {
  hourKey: string;
  dayKey: string;
  hourTtlSec: number;
  dayTtlSec: number;
} {
  const iso = now.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dayBucket = iso.slice(0, 10);
  const hourBucket = iso.slice(0, 13);

  const secondsPastHour = now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const hourTtlSec = Math.max(60, 3600 - secondsPastHour);

  const secondsPastDay =
    now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const dayTtlSec = Math.max(60, 86400 - secondsPastDay);

  return {
    hourKey: `ratelimit:email:hour:${hourBucket}`,
    dayKey: `ratelimit:email:day:${dayBucket}`,
    hourTtlSec,
    dayTtlSec,
  };
}

export async function checkAndConsumeQuota(
  redis: IORedis,
  hourlyLimit: number,
  dailyLimit: number,
  perSecondLimit = 0
): Promise<QuotaCheckResult> {
  if (hourlyLimit <= 0 && dailyLimit <= 0 && perSecondLimit <= 0) {
    return { allowed: true, retryAfterMs: 0 };
  }

  const now = new Date();
  const { hourKey, dayKey, hourTtlSec, dayTtlSec } = getWindowKeys(now);
  const secBucket = Math.floor(now.getTime() / 1000);
  const secKey = `ratelimit:email:sec:${secBucket}`;
  const secTtlMs = Math.max(250, 1000 - (now.getTime() % 1000));

  const res = (await redis.eval(
    CONSUME_QUOTA_LUA,
    3,
    hourKey,
    dayKey,
    secKey,
    String(hourlyLimit),
    String(dailyLimit),
    String(perSecondLimit),
    String(hourTtlSec),
    String(dayTtlSec),
    String(secTtlMs)
  )) as [number, number, number];

  const [allowedFlag, ttlMs, windowFlag] = res;
  if (allowedFlag === 1) {
    return {
      allowed: true,
      retryAfterMs: 0,
      consumedKeys: {
        ...(hourlyLimit > 0 ? { hourKey } : {}),
        ...(dailyLimit > 0 ? { dayKey } : {}),
        ...(perSecondLimit > 0 ? { secKey } : {}),
      },
    };
  }

  if (windowFlag === 3) {
    return {
      allowed: false,
      retryAfterMs: Math.max(250, Number(ttlMs) || 1000),
      blockedWindow: 'second',
    };
  }

  return {
    allowed: false,
    retryAfterMs: Math.max(1000, Number(ttlMs) || 60000),
    blockedWindow: windowFlag === 1 ? 'hour' : 'day',
  };
}

export async function refundQuota(
  redis: IORedis,
  consumedKeys?: ConsumedQuotaKeys
): Promise<void> {
  if (!consumedKeys) return;
  const keys = [consumedKeys.hourKey, consumedKeys.dayKey, consumedKeys.secKey].filter(
    (k): k is string => Boolean(k)
  );
  if (keys.length === 0) return;
  await redis.eval(REFUND_QUOTA_LUA, keys.length, ...keys).catch(() => undefined);
}

export async function markQueuePausedUntil(
  redis: IORedis,
  pausedUntilMs: number
): Promise<boolean> {
  const ttlMs = Math.max(1000, pausedUntilMs - Date.now());
  const res = await redis.set(PAUSED_UNTIL_KEY, String(pausedUntilMs), 'PX', ttlMs, 'NX');
  return res === 'OK';
}

export async function clearQueuePausedMarker(redis: IORedis): Promise<void> {
  await redis.del(PAUSED_UNTIL_KEY).catch(() => undefined);
}
