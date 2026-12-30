import { Request, Response } from 'express';
import { getAuthContext } from '../auth/auth.middleware';
import { listIncidents } from './incident.service';

export async function listIncidentsController(req: Request, res: Response) {
  const auth = getAuthContext(req);
  res.json({ data: await listIncidents({ userId: auth.userId, status: req.query.status, limit: req.query.limit }) });
}
