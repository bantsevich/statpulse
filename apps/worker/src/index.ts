import 'dotenv/config';

import { Worker, Job } from 'bullmq';
import { prisma } from '@statpulse/database';
import { safeFetch } from '@statpulse/url-safety';
import { saveCheckResult } from './check-result';
import { startHealthServer } from './health-server';
import { logger } from './logger';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 10000);
const HEALTH_PORT = Number(process.env.WORKER_HEALTH_PORT || 3002);
const SHUTDOWN_TIMEOUT_MS = 30_000;

type MonitorJobData = {
  monitorId: string;
  url: string;
  method?: 'GET' | 'HEAD';
  expectedStatus?: number;
  timeoutMs?: number;
};

function isMonitorJobData(data: unknown): data is MonitorJobData {
  if (typeof data !== 'object' || data === null) {
    return false;
  }

  const payload = data as Record<string, unknown>;

  return (
    typeof payload.monitorId === 'string' &&
    typeof payload.url === 'string' &&
    (payload.method === undefined || payload.method === 'GET' || payload.method === 'HEAD') &&
    (payload.expectedStatus === undefined || typeof payload.expectedStatus === 'number') &&
    (payload.timeoutMs === undefined || typeof payload.timeoutMs === 'number')
  );
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.name === 'AbortError' ? 'Timeout' : error.message;
  }

  return 'Unknown error';
}

logger.info('StatPulse worker started');

// Initialize BullMQ Worker
const worker = new Worker(
  'monitor-tasks',
  async (job: Job) => {
    if (!isMonitorJobData(job.data)) {
      throw new Error('Invalid monitor job payload');
    }

    const { monitorId, url, method = 'GET', expectedStatus = 200, timeoutMs = REQUEST_TIMEOUT_MS } = job.data;

    logger.debug({ jobId: job.id, url }, 'Checking monitor');

    const startTime = performance.now();

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await safeFetch(url, {
          method,
          timeoutMs,
          signal: controller.signal,
          headers: { 'User-Agent': 'StatPulseMonitor/1.0' },
        });

        const responseTimeMs = Math.round(performance.now() - startTime);
        const isUp = response.status === expectedStatus;
        const errorMessage = isUp ? undefined : `Expected status ${expectedStatus}, got ${response.status}`;

        await saveCheckResult({
          monitorId,
          responseTimeMs,
          statusCode: response.status,
          isUp,
          errorMessage,
        });

        logger.info({ jobId: job.id, url, statusCode: response.status, responseTimeMs }, 'Check finished');
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error: unknown) {
      const responseTimeMs = Math.round(performance.now() - startTime);
      const errorMessage = getErrorMessage(error);

      await saveCheckResult({
        monitorId,
        responseTimeMs,
        isUp: false,
        errorMessage,
      });

      logger.warn({ jobId: job.id, url, errorMessage }, 'Check failed');
    }
  },
  {
    // Redis connection settings
    connection: {
      url: REDIS_URL,
    },
    concurrency: 5, // How many sites the worker can ping SIMULTANEOUSLY
  },
);

// BullMQ, if Redis is down
worker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, err }, 'Job failed');
});

const healthServer = startHealthServer(HEALTH_PORT, async () => {
  await prisma.$queryRaw`SELECT 1`;
  return worker.isRunning();
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down worker');

  setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  // worker.close() waits for in-flight checks to finish before resolving.
  await worker.close();
  healthServer.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
