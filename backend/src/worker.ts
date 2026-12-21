import { prisma } from './db/prisma';
import { env } from './config/env';
import {
  registerRepeatableBackgroundJobs,
  startBackgroundWorker,
  startCampaignWorker,
} from './queue/campaignQueue';

const sendWorker = startCampaignWorker();
const backgroundWorker = startBackgroundWorker();
void registerRepeatableBackgroundJobs().catch((err) => {
  console.error('[Worker] Failed to register repeatable background jobs:', err);
});

console.log(
  `[Worker] Standalone BullMQ worker running (mode=${env.EMAIL_MODE}, provider=${env.EMAIL_PROVIDER}, concurrency=${env.WORKER_CONCURRENCY})`
);

async function shutdown(signal: string) {
  console.log(`[Worker] Received ${signal}, closing workers...`);
  await Promise.all([sendWorker.close(), backgroundWorker.close()]);
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
