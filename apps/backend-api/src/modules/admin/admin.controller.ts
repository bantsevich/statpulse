import { Request, Response } from 'express';
import { changeUserStatus, listUsers } from './admin.service';

export async function listUsersController(req: Request, res: Response) {
  res.json({ data: await listUsers({ status: req.query.status }) });
}

export async function changeUserStatusController(req: Request, res: Response) {
  res.json({ data: await changeUserStatus(req.params.id, { status: req.body.status }) });
}
