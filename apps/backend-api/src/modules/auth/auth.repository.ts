import { prisma } from '@statpulse/database';

const publicUserSelect = {
  id: true,
  email: true,
  role: true,
  status: true,
  isDemo: true,
  createdAt: true,
} as const;

export function findUserByEmail(email: string) {
  return prisma.user.findUnique({
    where: { email },
  });
}

export function findUserById(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: publicUserSelect,
  });
}

export function countPendingUsers() {
  return prisma.user.count({ where: { status: 'PENDING' } });
}

export function createPendingUser(data: { email: string; passwordHash: string; reason?: string }) {
  return prisma.user.create({
    data: { ...data, status: 'PENDING' },
    select: publicUserSelect,
  });
}
