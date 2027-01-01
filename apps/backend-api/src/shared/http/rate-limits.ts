import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../../config/env';
import { getClientIp } from './client-ip';

function limiter(limit: number, windowMs: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // ipKeyGenerator groups IPv6 addresses by subnet so one client cannot rotate through its /64.
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req, env.proxySecret)),
    message: { error: 'Too many requests, try again later' },
  });
}

// Factories, so every app instance (and every test) starts with fresh counters.
export function createAuthRateLimits() {
  return {
    login: limiter(10, 15 * 60 * 1000),
    register: limiter(5, 60 * 60 * 1000),
    demo: limiter(30, 15 * 60 * 1000),
  };
}
