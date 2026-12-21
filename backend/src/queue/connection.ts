import IORedis from 'ioredis';
import { env } from '../config/env';

export function createRedisConnection(name = 'default'): IORedis {
  const client = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  client.on('error', (err) => {
    console.error(`[Redis:${name}] connection error:`, err.message);
  });

  return client;
}
