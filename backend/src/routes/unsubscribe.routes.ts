import { Router } from 'express';
import { EnrollmentStatus, SuppressionReason } from '@prisma/client';
import { prisma } from '../db/prisma';
import { stopAllEnrollmentsForEmail } from '../services/sequenceEngine';
import { verifyUnsubscribeToken } from '../services/unsubscribe';

export const unsubscribeRouter = Router();

async function recordUnsubscribe(token: string): Promise<{ email: string } | null> {
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    return null;
  }

  await prisma.suppression.upsert({
    where: { email: payload.email },
    update: {
      reason: SuppressionReason.UNSUBSCRIBE,
      source: payload.campaignId ? `campaign:${payload.campaignId}` : 'one-click-unsubscribe',
    },
    create: {
      email: payload.email,
      reason: SuppressionReason.UNSUBSCRIBE,
      source: payload.campaignId ? `campaign:${payload.campaignId}` : 'one-click-unsubscribe',
    },
  });

  await stopAllEnrollmentsForEmail(
    payload.email,
    EnrollmentStatus.UNSUBSCRIBED,
    'One-click unsubscribe'
  ).catch((err) => {
    console.warn('[Unsubscribe] Failed to stop sequence enrollments:', err);
    return 0;
  });

  return { email: payload.email };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInvalidTokenHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Invalid Unsubscribe Link</title></head>
  <body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 64px auto; padding: 24px; color: #18181b;">
    <h1 style="font-size: 20px;">Invalid or expired unsubscribe link</h1>
    <p style="color: #52525b;">We could not verify this unsubscribe token.</p>
  </body>
</html>`;
}

function renderUnsubscribedHtml(email: string): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Unsubscribed</title></head>
  <body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 64px auto; padding: 24px; color: #18181b;">
    <h1 style="font-size: 20px;">You have been unsubscribed</h1>
    <p style="color: #52525b;"><strong>${escapeHtml(email)}</strong> has been added to our global suppression list and will no longer receive campaign emails.</p>
  </body>
</html>`;
}

// Browser click on unsubscribe link -> render confirmation form without mutating (prevents email link prefetcher unsubscribes)
unsubscribeRouter.get('/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const payload = verifyUnsubscribeToken(token);
    if (!payload) {
      res.status(400).type('html').send(renderInvalidTokenHtml());
      return;
    }

    const actionUrl = `/api/unsubscribe/${escapeHtml(encodeURIComponent(token))}`;
    res.status(200).type('html').send(`<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Confirm Unsubscribe</title></head>
  <body style="font-family: system-ui, sans-serif; max-width: 480px; margin: 64px auto; padding: 24px; color: #18181b;">
    <h1 style="font-size: 20px;">Confirm unsubscribe</h1>
    <p style="color: #52525b;">Click the button below to unsubscribe <strong>${escapeHtml(payload.email)}</strong> from future campaign emails.</p>
    <form method="POST" action="${actionUrl}">
      <button type="submit" style="background: #18181b; color: #ffffff; border: 0; border-radius: 6px; padding: 10px 16px; font-size: 14px; cursor: pointer;">Confirm Unsubscribe</button>
    </form>
  </body>
</html>`);
  } catch (err) {
    next(err);
  }
});

function isOneClickUnsubscribeBody(rawBody: unknown): boolean {
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (!trimmed) return false;
    return new URLSearchParams(trimmed).get('List-Unsubscribe') === 'One-Click';
  }
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return (rawBody as Record<string, unknown>)['List-Unsubscribe'] === 'One-Click';
  }
  return false;
}

// RFC 8058 One-Click Unsubscribe (POST from Gmail / Yahoo / Apple Mail) and confirmation form POST
unsubscribeRouter.post('/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const isOneClick = isOneClickUnsubscribeBody(req.body);
    const isFormPost = Boolean(req.is('application/x-www-form-urlencoded'));
    const wantsHtml = !isOneClick && (isFormPost || req.accepts(['html', 'json']) === 'html');

    const result = await recordUnsubscribe(token);
    if (!result) {
      if (wantsHtml) {
        res.status(400).type('html').send(renderInvalidTokenHtml());
        return;
      }
      res.status(400).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid unsubscribe token' } });
      return;
    }

    if (wantsHtml) {
      res.status(200).type('html').send(renderUnsubscribedHtml(result.email));
      return;
    }

    res.status(200).json({ unsubscribed: true, email: result.email });
  } catch (err) {
    next(err);
  }
});
