import 'dotenv/config';
import { prisma } from '@statpulse/database';
import { createApp } from './app';
import { env } from './config/env';
import { monitorQueue } from './infrastructure/queues/monitor-queue';
import { syncActiveMonitorSchedulers } from './modules/monitors/monitor.service';
import { logger } from './shared/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = createApp();

const server = app.listen(env.port, async () => {
  logger.info({ port: env.port }, 'StatPulse API started');
  await syncActiveMonitorSchedulers();
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down API');

  setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  // Stop accepting connections and let in-flight requests finish first.
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await monitorQueue.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
