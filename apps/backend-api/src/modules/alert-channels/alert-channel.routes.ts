import { Router } from 'express';
import { asyncHandler } from '../../shared/http/async-handler';
import { requireAuth } from '../auth/auth.middleware';
import { rejectDemoWrites } from '../auth/demo-guard';
import {
  createAlertChannelController,
  deleteAlertChannelController,
  listAlertChannelsController,
  listAlertDeliveryLogsController,
  testAlertChannelController,
  updateAlertChannelController,
} from './alert-channel.controller';

export const alertChannelRouter = Router();

alertChannelRouter.use(requireAuth, rejectDemoWrites);
alertChannelRouter.get('/', asyncHandler(listAlertChannelsController));
alertChannelRouter.post('/', asyncHandler(createAlertChannelController));
alertChannelRouter.get('/deliveries', asyncHandler(listAlertDeliveryLogsController));
alertChannelRouter.post('/:id/test', asyncHandler(testAlertChannelController));
alertChannelRouter.patch('/:id', asyncHandler(updateAlertChannelController));
alertChannelRouter.delete('/:id', asyncHandler(deleteAlertChannelController));
