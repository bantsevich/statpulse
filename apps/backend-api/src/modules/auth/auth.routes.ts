import { Router } from 'express';
import { asyncHandler } from '../../shared/http/async-handler';
import { createAuthRateLimits } from '../../shared/http/rate-limits';
import { requireAuth } from './auth.middleware';
import { loginController, meController, registerController } from './auth.controller';

export function createAuthRouter() {
  const router = Router();
  const limits = createAuthRateLimits();

  router.post('/register', limits.register, asyncHandler(registerController));
  router.post('/login', limits.login, asyncHandler(loginController));
  router.get('/me', requireAuth, asyncHandler(meController));

  return router;
}
