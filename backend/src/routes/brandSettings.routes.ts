import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth';
import { getBrandSettings, saveBrandSettings } from '../services/brandSettings';

export const brandSettingsRouter = Router();

brandSettingsRouter.use(requireAuth);

brandSettingsRouter.get('/', async (_req, res) => {
  try {
    const settings = await getBrandSettings();
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

brandSettingsRouter.put('/', requireRole(UserRole.ADMIN), async (req, res) => {
  try {
    const result = await saveBrandSettings(req.body);
    if (!result.ok || !result.settings) {
      res.status(400).json({
        error: result.errors?.[0] || 'Invalid brand signature attributes',
        errors: result.errors || [],
      });
      return;
    }
    res.json({ settings: result.settings });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
