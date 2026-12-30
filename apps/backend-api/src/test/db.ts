import { prisma } from '@statpulse/database';

export async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "AlertDeliveryLog", "AlertChannel", "Incident", "MonitorResult", "Monitor", "User" CASCADE',
  );
}
