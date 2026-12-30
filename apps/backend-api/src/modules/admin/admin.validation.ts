import { AppError } from '../../shared/errors/app-error';

const USER_STATUSES = ['PENDING', 'ACTIVE', 'REJECTED'] as const;

export type UserStatusValue = (typeof USER_STATUSES)[number];

export function normalizeUserStatusFilter(value: unknown): UserStatusValue {
  if (value === undefined) {
    return 'PENDING';
  }

  if (typeof value !== 'string' || !USER_STATUSES.includes(value as UserStatusValue)) {
    throw new AppError(`status must be one of ${USER_STATUSES.join(', ')}`);
  }

  return value as UserStatusValue;
}

export function normalizeStatusChange(value: unknown): 'ACTIVE' | 'REJECTED' {
  if (value !== 'ACTIVE' && value !== 'REJECTED') {
    throw new AppError('status must be ACTIVE or REJECTED');
  }

  return value;
}
