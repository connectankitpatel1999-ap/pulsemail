import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { invalidateHealthCache } from './health.routes';
import {
  deleteBrandTheme,
  getAdminSettingsView,
  listBrandThemes,
  testGeminiConnection,
  testProviderConnection,
  updateAdminSettings,
  upsertBrandTheme,
} from '../services/systemSettings';

export const adminSettingsRouter = Router();
adminSettingsRouter.use(requireAuth);

// Brand themes are readable by any authenticated workspace user for template styling
adminSettingsRouter.get('/themes', async (_req, res, next) => {
  try {
    const themes = await listBrandThemes();
    res.json({ themes });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.post('/themes', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const theme = await upsertBrandTheme(req.body);
    res.status(201).json({ theme });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.put('/themes/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    const theme = await upsertBrandTheme(req.body, String(req.params.id));
    res.json({ theme });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.delete('/themes/:id', requireRole(UserRole.ADMIN), async (req, res, next) => {
  try {
    await deleteBrandTheme(String(req.params.id));
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.get('/', requireRole(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const settings = await getAdminSettingsView();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.put('/', requireRole(UserRole.ADMIN), async (req: AuthenticatedRequest, res, next) => {
  try {
    const settings = await updateAdminSettings(req.body, req.user?.id);
    invalidateHealthCache();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

adminSettingsRouter.post(
  '/test-connection',
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const result = await testProviderConnection(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

adminSettingsRouter.post(
  '/test-gemini',
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const result = await testGeminiConnection(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);
