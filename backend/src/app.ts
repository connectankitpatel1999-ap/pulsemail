import cors from 'cors';
import express, { Request } from 'express';
import helmet from 'helmet';
import { env, parseCorsOrigins } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import {
  authRateLimiter,
  emailValidationRateLimiter,
  unsubscribeRateLimiter,
  webhookRateLimiter,
} from './middleware/rateLimit';
import { authRouter } from './routes/auth.routes';
import { autopilotRouter } from './routes/autopilot.routes';
import { reportsRouter } from './routes/reports.routes';
import { peopleRouter } from './routes/people.routes';
import { notificationsRouter } from './routes/notifications.routes';
import { analyzeRouter } from './routes/analyze.routes';
import { automationRouter } from './routes/automation.routes';
import { campaignsRouter } from './routes/campaigns.routes';
import { healthRouter } from './routes/health.routes';
import { listsRouter } from './routes/lists.routes';
import { suppressionRouter } from './routes/suppression.routes';
import { templatesRouter } from './routes/templates.routes';
import { unsubscribeRouter } from './routes/unsubscribe.routes';
import { webhooksRouter } from './routes/webhooks.routes';
import { mediaRouter } from './routes/media.routes';
import { attachmentsRouter } from './routes/attachments.routes';
import { brandSettingsRouter } from './routes/brandSettings.routes';
import { adminSettingsRouter } from './routes/adminSettings.routes';
import { deliveryPolicyRouter } from './routes/deliveryPolicy.routes';
import { validationRouter } from './routes/validation.routes';

export function createApp() {
  const app = express();

  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  const isHttpsApp = env.APP_BASE_URL.startsWith('https://');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          ...(isHttpsApp ? {} : { 'upgrade-insecure-requests': null }),
        },
      },
    })
  );
  app.use(
    cors({
      origin: parseCorsOrigins(env.CORS_ORIGIN),
      credentials: true,
    })
  );
  const captureRawBody = (req: Request, _res: express.Response, buf: Buffer) => {
    (req as Request & { rawBody?: Buffer }).rawBody = buf;
  };
  app.use(express.json({ limit: '2mb', verify: captureRawBody }));
  app.use('/api/webhooks', express.text({ type: 'text/plain', limit: '2mb', verify: captureRawBody }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', healthRouter);
  app.use('/api/auth', authRateLimiter, authRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/people', peopleRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/analyze', analyzeRouter);
  app.use('/api/automation', automationRouter);
  app.use('/api/autopilot', autopilotRouter);
  app.use('/api/templates', templatesRouter);
  app.use('/api/lists', listsRouter);
  app.use('/api/campaigns', campaignsRouter);
  app.use('/api/suppressions', suppressionRouter);
  app.use(
    '/api/unsubscribe',
    express.text({ type: 'text/plain', limit: '64kb' }),
    unsubscribeRateLimiter,
    unsubscribeRouter
  );
  app.use('/api/webhooks', webhookRateLimiter, webhooksRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/brand-settings', brandSettingsRouter);
  app.use('/api/admin/settings', adminSettingsRouter);
  app.use('/api/delivery-policy', deliveryPolicyRouter);
  app.use('/api/validate-emails', emailValidationRateLimiter, validationRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Requested endpoint does not exist',
      },
    });
  });

  app.use(errorHandler);

  return app;
}
