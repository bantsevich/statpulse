import { prisma } from '@statpulse/database';
import { logger } from '../shared/logger';

// Usage: npm run user:make-admin -- <email>
async function makeAdmin(email: string | undefined) {
  if (!email) {
    throw new Error('Usage: npm run user:make-admin -- <email>');
  }

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });

  if (!user) {
    throw new Error(`No user with email ${email}; register first`);
  }

  await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN', status: 'ACTIVE' } });
  logger.info({ email: user.email }, 'User is now an active admin');
}

makeAdmin(process.argv[2])
  .catch((error: Error) => {
    logger.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
