import { Router } from 'express';
import { asyncHandler } from '../../shared/http/async-handler';
import { requireAuth } from '../auth/auth.middleware';
import { listIncidentsController } from './incident.controller';

export const incidentRouter = Router();

incidentRouter.use(requireAuth);
incidentRouter.get('/', asyncHandler(listIncidentsController));
