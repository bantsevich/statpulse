import { Request } from 'express';
import { AppError } from '../../shared/errors/app-error';
import { asyncHandler } from '../../shared/http/async-handler';
import { findUserById } from './auth.repository';
import { verifyAuthToken } from './token.service';

export type AuthContext = {
  userId: string;
  email: string;
  role: 'USER' | 'ADMIN';
  isDemo: boolean;
};

export type AuthenticatedRequest = Request & {
  auth: AuthContext;
};

// Loads the user on every request so approval, rejection and role changes apply immediately, not at token expiry.
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const authorization = req.header('authorization');
  const [scheme, token] = authorization?.split(' ') ?? [];

  if (scheme !== 'Bearer' || !token) {
    throw new AppError('Authorization token is required', 401);
  }

  const payload = verifyAuthToken(token);
  const user = await findUserById(payload.sub);

  if (!user) {
    throw new AppError('Invalid authorization token', 401);
  }

  if (user.status !== 'ACTIVE') {
    throw new AppError('Account is not active', 403);
  }

  (req as AuthenticatedRequest).auth = {
    userId: user.id,
    email: user.email,
    role: user.role,
    isDemo: user.isDemo,
  };

  next();
});

export function getAuthContext(req: Request) {
  const auth = (req as Partial<AuthenticatedRequest>).auth;

  if (!auth) {
    throw new AppError('Authorization token is required', 401);
  }

  return auth;
}
