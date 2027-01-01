import { Router } from 'express';
import { asyncHandler } from '../../shared/http/async-handler';
import { requireAuth } from '../auth/auth.middleware';
import { requireAdmin } from '../auth/require-admin';
import { changeUserStatusController, listUsersController } from './admin.controller';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);
adminRouter.get('/users', asyncHandler(listUsersController));
adminRouter.patch('/users/:id', asyncHandler(changeUserStatusController));
