import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { prisma } from '@statpulse/database';
import { monitorQueue } from './infrastructure/queues/monitor-queue';
import { adminRouter } from './modules/admin/admin.routes';
import { alertChannelRouter } from './modules/alert-channels/alert-channel.routes';
import { incidentRouter } from './modules/incidents/incident.routes';
import { createAuthRouter } from './modules/auth/auth.routes';
import { monitorRouter } from './modules/monitors/monitor.routes';
import { errorHandler } from './shared/http/error-handler';
import { env } from './config/env';
import { checkReadiness } from './shared/http/readiness';
import { logger } from './shared/logger';

export function createApp() {
  const app = express();

  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins }));
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/ready', async (_req, res) => {
    const result = await checkReadiness({
      db: () => prisma.$queryRaw`SELECT 1`,
      redis: () => monitorQueue.getJobCounts('waiting'),
    });

    res.status(result.ready ? 200 : 503).json(result);
  });

  app.use('/auth', createAuthRouter());
  app.use('/admin', adminRouter);
  app.use('/alert-channels', alertChannelRouter);
  app.use('/incidents', incidentRouter);
  app.use('/monitors', monitorRouter);
  app.use(errorHandler);

  return app;
}
