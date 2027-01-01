import { Prisma } from '@statpulse/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors/app-error';
import { notifyAdmin } from './admin-notifier';
import { countPendingUsers, createPendingUser, findUserByEmail, findUserById } from './auth.repository';
import { normalizeEmail, normalizePassword, normalizeReason } from './auth.validation';
import { hashPassword, verifyPassword } from './password.service';
import { issueAuthToken } from './token.service';

const STATUS_LOGIN_ERRORS = {
  PENDING: 'Your access request is awaiting approval',
  REJECTED: 'Your access request was declined',
} as const;

export async function registerUser(input: { email: unknown; password: unknown; reason: unknown }) {
  const email = normalizeEmail(input.email);
  const password = normalizePassword(input.password);
  const reason = normalizeReason(input.reason);

  if (await findUserByEmail(email)) {
    throw new AppError('email is already registered', 409);
  }

  if ((await countPendingUsers()) >= env.maxPendingRegistrations) {
    throw new AppError('Registration requests are temporarily closed', 503);
  }

  try {
    await createPendingUser({ email, passwordHash: await hashPassword(password), reason });
  } catch (error) {
    // Two simultaneous requests can both pass the lookup above; the unique index decides.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('email is already registered', 409);
    }
    throw error;
  }
  void notifyAdmin(`New StatPulse access request: ${email}${reason ? `\n${reason}` : ''}`);

  return { status: 'PENDING' as const };
}

export async function loginUser(input: { email: unknown; password: unknown }) {
  const email = normalizeEmail(input.email);
  const password = normalizePassword(input.password);
  const user = await findUserByEmail(email);

  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw new AppError('Invalid email or password', 401);
  }

  if (user.status !== 'ACTIVE') {
    throw new AppError(STATUS_LOGIN_ERRORS[user.status], 403);
  }

  return {
    user: { id: user.id, email: user.email, role: user.role, isDemo: user.isDemo, createdAt: user.createdAt },
    token: issueAuthToken(user),
  };
}

export async function loginDemo() {
  const user = await findUserByEmail(env.demoUserEmail);

  if (!user || !user.isDemo || user.status !== 'ACTIVE') {
    throw new AppError('Demo is not available', 404);
  }

  return {
    user: { id: user.id, email: user.email, role: user.role, isDemo: user.isDemo, createdAt: user.createdAt },
    token: issueAuthToken(user),
  };
}

export async function getCurrentUser(userId: string) {
  const user = await findUserById(userId);

  if (!user) {
    throw new AppError('User not found', 401);
  }

  return { id: user.id, email: user.email, role: user.role, isDemo: user.isDemo, createdAt: user.createdAt };
}
