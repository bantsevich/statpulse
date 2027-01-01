import { normalizeResultsLimit } from '../monitors/monitor.validation';
import { listUserIncidents } from './incident.repository';
import { normalizeIncidentStatus } from './incident.validation';

export function listIncidents(input: { userId: string; status: unknown; limit: unknown }) {
  return listUserIncidents({
    userId: input.userId,
    status: normalizeIncidentStatus(input.status),
    limit: normalizeResultsLimit(input.limit),
  });
}
