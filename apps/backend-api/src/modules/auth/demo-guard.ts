import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../shared/errors/app-error';
import { getAuthContext } from './auth.middleware';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Mount after requireAuth: the demo account may look at everything and change nothing.
export function rejectDemoWrites(req: Request, _res: Response, next: NextFunction) {
  if (getAuthContext(req).isDemo && !READ_METHODS.has(req.method)) {
    throw new AppError('The demo account is read-only', 403);
  }

  next();
}
