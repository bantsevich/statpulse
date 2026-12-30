import { prisma } from '@statpulse/database';

export function listUserIncidents(input: { userId: string; status?: 'open' | 'resolved'; limit: number }) {
  return prisma.incident.findMany({
    where: {
      monitor: { userId: input.userId },
      ...(input.status === 'open' && { resolvedAt: null }),
      ...(input.status === 'resolved' && { resolvedAt: { not: null } }),
    },
    orderBy: { startedAt: 'desc' },
    take: input.limit,
    select: {
      id: true,
      reason: true,
      startedAt: true,
      resolvedAt: true,
      monitor: { select: { id: true, name: true, url: true } },
    },
  });
}
