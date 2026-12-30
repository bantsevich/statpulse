import { AppError } from '../../shared/errors/app-error';
import { findUserForAdmin, listUsersByStatus, updateUserStatus } from './admin.repository';
import { normalizeStatusChange, normalizeUserStatusFilter } from './admin.validation';

export function listUsers(input: { status: unknown }) {
  return listUsersByStatus(normalizeUserStatusFilter(input.status));
}

export async function changeUserStatus(userId: string, input: { status: unknown }) {
  const status = normalizeStatusChange(input.status);
  const user = await findUserForAdmin(userId);

  if (!user) {
    throw new AppError('User not found', 404);
  }

  if (user.isDemo) {
    throw new AppError('The demo account cannot be changed', 409);
  }

  return updateUserStatus(userId, status);
}
