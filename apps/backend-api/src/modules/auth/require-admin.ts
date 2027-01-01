import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error';
import { getAuthContext } from './auth.middleware';

// Mount after requireAuth.
export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (getAuthContext(req).role !== 'ADMIN') {
    throw new AppError('Admin access required', 403);
  }

  next();
}
