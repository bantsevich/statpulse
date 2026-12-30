import { AppError } from '../../shared/errors/app-error';

export function normalizeIncidentStatus(value: unknown): 'open' | 'resolved' | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value !== 'open' && value !== 'resolved') {
    throw new AppError('status must be open or resolved');
  }

  return value;
}
