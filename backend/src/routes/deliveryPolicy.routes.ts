import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import {
  deliveryPolicySchema,
  emailModeSchema,
  getDefaultDeliveryPolicy,
  getDeliveryPolicy,
  resetDeliveryPolicy,
  updateDeliveryPolicy,
  updateEmailMode,
} from '../services/deliveryPolicy';
import { invalidateHealthCache } from './health.routes';

export const deliveryPolicyRouter = Router();

deliveryPolicyRouter.use(requireAuth);

deliveryPolicyRouter.get('/', async (_req, res, next) => {
  try {
    const policy = await getDeliveryPolicy();
    res.json({
      policy,
      defaults: getDefaultDeliveryPolicy(),
    });
  } catch (err) {
    next(err);
  }
});

deliveryPolicyRouter.put('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can modify delivery policy settings');
    }
    const input = deliveryPolicySchema.parse(req.body);
    const policy = await updateDeliveryPolicy(input);
    invalidateHealthCache();
    res.json({
      policy,
      defaults: getDefaultDeliveryPolicy(),
    });
  } catch (err) {
    next(err);
  }
});

deliveryPolicyRouter.put('/mode', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can toggle Sandbox or Live delivery mode');
    }
    const { emailMode } = emailModeSchema.parse(req.body);
    const policy = await updateEmailMode(emailMode);
    invalidateHealthCache();
    res.json({
      policy,
      defaults: getDefaultDeliveryPolicy(),
    });
  } catch (err) {
    next(err);
  }
});

deliveryPolicyRouter.post('/reset', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can reset delivery policy defaults');
    }
    const policy = await resetDeliveryPolicy();
    invalidateHealthCache();
    res.json({
      policy,
      defaults: getDefaultDeliveryPolicy(),
    });
  } catch (err) {
    next(err);
  }
});
