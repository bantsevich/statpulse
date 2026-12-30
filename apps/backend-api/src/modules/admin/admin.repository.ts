import { prisma } from '@statpulse/database';
import { UserStatusValue } from './admin.validation';

const adminUserSelect = {
  id: true,
  email: true,
  reason: true,
  status: true,
  createdAt: true,
} as const;

export function listUsersByStatus(status: UserStatusValue) {
  return prisma.user.findMany({
    where: { status, isDemo: false },
    orderBy: { createdAt: 'desc' },
    select: adminUserSelect,
  });
}

export function findUserForAdmin(id: string) {
  return prisma.user.findUnique({ where: { id }, select: { id: true, isDemo: true } });
}

export function updateUserStatus(id: string, status: 'ACTIVE' | 'REJECTED') {
  return prisma.user.update({ where: { id }, data: { status }, select: adminUserSelect });
}
