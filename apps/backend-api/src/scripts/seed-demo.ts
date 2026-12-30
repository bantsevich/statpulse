import { randomBytes } from 'crypto';
import { prisma } from '@statpulse/database';
import { env } from '../config/env';
import { hashPassword } from '../modules/auth/password.service';
import { logger } from '../shared/logger';

const DEMO_MONITORS = [
  { name: 'GitHub', url: 'https://github.com', expectedStatus: 200 },
  { name: 'Wikipedia', url: 'https://www.wikipedia.org', expectedStatus: 200 },
  { name: 'Cloudflare', url: 'https://www.cloudflare.com', expectedStatus: 200 },
  { name: 'Example', url: 'https://example.com', expectedStatus: 200 },
  // Always answers 404, so the demo shows a DOWN monitor, incidents and alert deliveries.
  { name: 'Broken page', url: 'https://example.com/statpulse-demo-404', expectedStatus: 200 },
];

const DEMO_CHANNEL_NAME = 'Demo inbox';

// Idempotent: safe to run on every deploy. Monitors are scheduled by the API on start.
export async function seedDemo() {
  const user = await prisma.user.upsert({
    where: { email: env.demoUserEmail },
    update: { status: 'ACTIVE', isDemo: true },
    create: {
      email: env.demoUserEmail,
      passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
      status: 'ACTIVE',
      isDemo: true,
    },
  });

  for (const monitor of DEMO_MONITORS) {
    const existing = await prisma.monitor.findFirst({ where: { userId: user.id, url: monitor.url } });

    if (!existing) {
      await prisma.monitor.create({
        data: { ...monitor, userId: user.id, method: 'GET', intervalSeconds: 60, timeoutMs: 10000, isActive: true },
      });
    }
  }

  const channel = await prisma.alertChannel.findFirst({ where: { userId: user.id, name: DEMO_CHANNEL_NAME } });

  if (!channel) {
    await prisma.alertChannel.create({
      data: { userId: user.id, type: 'EMAIL', name: DEMO_CHANNEL_NAME, config: { email: env.demoUserEmail } },
    });
  }

  return user;
}

if (require.main === module) {
  seedDemo()
    .then((user) => logger.info({ email: user.email }, 'Demo account seeded'))
    .catch((error) => {
      logger.error({ err: error }, 'Demo seed failed');
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
