import { randomUUID } from 'crypto';
import { prisma } from '@statpulse/database';
import { issueAuthToken } from '../modules/auth/token.service';

export async function createActiveUser(email = `user-${randomUUID()}@example.com`) {
  const user = await prisma.user.create({
    data: { email, passwordHash: 'unusable', status: 'ACTIVE' },
  });

  return { id: user.id, token: issueAuthToken(user) };
}
