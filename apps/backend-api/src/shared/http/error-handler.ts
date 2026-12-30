import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/app-error';
import { logger } from '../logger';

export function errorHandler(error: Error, _req: Request, res: Response, _next: NextFunction) {
  void _next;

  if (error instanceof AppError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }

  // Unexpected errors are logged in full but never leak internal messages to clients.
  logger.error({ err: error }, 'Unhandled API error');
  res.status(500).json({ error: 'Unexpected API error' });
}
