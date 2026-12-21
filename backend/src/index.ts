import { Worker } from 'bullmq';
import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './db/prisma';
import {
  registerRepeatableBackgroundJobs,
  startBackgroundWorker,
  startCampaignWorker,
} from './queue/campaignQueue';
import { attachAutopilotWebSocket } from './ws/autopilotWs';

const app = createApp();
let embeddedWorker: Worker | null = null;
let embeddedBgWorker: Worker | null = null;

const server = app.listen(env.PORT, () => {
  console.log(
    `[API] Email Sender listening on port ${env.PORT} (mode=${env.EMAIL_MODE}, provider=${env.EMAIL_PROVIDER})`
  );

  if (env.EMBEDDED_WORKER) {
    embeddedWorker = startCampaignWorker();
    embeddedBgWorker = startBackgroundWorker();
    void registerRepeatableBackgroundJobs().catch((err) => {
      console.error('[Worker] Failed to register repeatable background jobs:', err);
    });
    console.log(
      `[Worker] Embedded BullMQ workers started (concurrency=${env.WORKER_CONCURRENCY}, rate=${env.RATE_LIMIT_PER_SECOND}/s, ${env.RATE_LIMIT_PER_HOUR}/hr, ${env.RATE_LIMIT_PER_DAY}/day)`
    );
  }
});

attachAutopilotWebSocket(server);

async function shutdown(signal: string) {
  console.log(`[Server] Received ${signal}, shutting down gracefully...`);
  await Promise.all([
    embeddedWorker ? embeddedWorker.close() : Promise.resolve(),
    embeddedBgWorker ? embeddedBgWorker.close() : Promise.resolve(),
  ]);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
