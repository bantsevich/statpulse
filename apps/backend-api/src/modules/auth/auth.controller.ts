import { Request, Response } from 'express';
import { getAuthContext } from './auth.middleware';
import { getCurrentUser, loginDemo, loginUser, registerUser } from './auth.service';

export async function registerController(req: Request, res: Response) {
  const result = await registerUser({
    email: req.body.email,
    password: req.body.password,
    reason: req.body.reason,
  });

  res.status(202).json({ data: result });
}

export async function loginController(req: Request, res: Response) {
  const result = await loginUser({
    email: req.body.email,
    password: req.body.password,
  });

  res.json({ data: result });
}

export async function demoController(_req: Request, res: Response) {
  res.json({ data: await loginDemo() });
}

export async function meController(req: Request, res: Response) {
  const auth = getAuthContext(req);
  const user = await getCurrentUser(auth.userId);

  res.json({ data: user });
}
