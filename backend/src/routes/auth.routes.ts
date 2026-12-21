import { pagination } from './pagination';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth, signAuthToken } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { authSensitiveRateLimiter } from '../middleware/rateLimit';
import {
  getPasswordVersion,
  sendPasswordResetEmail,
  verifyPasswordResetToken,
} from '../services/passwordReset';
import {
  createPendingInviteRecord,
  deletePendingInviteByEmail,
  getPendingInviteByEmail,
  getPendingInviteById,
  listPendingInvites,
  savePendingInvite,
  sendInviteConfirmationEmail,
  toPublicInvite,
  verifyInviteToken,
} from '../services/teamInvites';

export const authRouter = Router();

const BCRYPT_ROUNDS = 10;
const STATUS_CACHE_TTL_MS = 60_000;
let initializedCacheExpiresAt = 0;

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const registerSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(128),
  role: z.nativeEnum(UserRole).optional(),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(1),
  password: z.string().min(8).max(128),
});

authRouter.get('/status', async (_req, res, next) => {
  try {
    if (initializedCacheExpiresAt > Date.now()) {
      res.json({ initialized: true });
      return;
    }

    const existingUser = await prisma.user.findFirst({ select: { id: true } });
    const initialized = Boolean(existingUser);
    if (initialized) {
      initializedCacheExpiresAt = Date.now() + STATUS_CACHE_TTL_MS;
    }
    res.json({ initialized });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', authSensitiveRateLimiter, async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const normalizedEmail = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      const pendingInvite = await getPendingInviteByEmail(normalizedEmail);
      if (pendingInvite) {
        throw new AppError(
          403,
          'INVITE_PENDING',
          'Your invitation is awaiting confirmation. Please open your confirmation email and click Approve to activate your account.'
        );
      }
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    // Upgrade legacy cost-12 hashes to cost-10 in background for faster subsequent logins
    try {
      if (bcrypt.getRounds(user.passwordHash) > BCRYPT_ROUNDS) {
        void bcrypt
          .hash(password, BCRYPT_ROUNDS)
          .then((passwordHash) =>
            prisma.user.update({
              where: { id: user.id },
              data: { passwordHash },
            })
          )
          .catch(() => undefined);
      }
    } catch {
      // Ignore malformed hash round inspection
    }

    const token = signAuthToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Initial bootstrap registration when no users exist yet
authRouter.post('/register', authSensitiveRateLimiter, async (req, res, next) => {
  try {
    const existingUser = await prisma.user.findFirst({ select: { id: true } });
    if (existingUser) {
      initializedCacheExpiresAt = Date.now() + STATUS_CACHE_TTL_MS;
      throw new AppError(
        403,
        'REGISTRATION_CLOSED',
        'Workspace already initialized. Ask an admin to create your team account.'
      );
    }

    const data = registerSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    const user = await prisma.user.create({
      data: {
        email: data.email.trim().toLowerCase(),
        name: data.name.trim(),
        passwordHash,
        role: UserRole.ADMIN,
      },
    });
    initializedCacheExpiresAt = Date.now() + STATUS_CACHE_TTL_MS;

    const token = signAuthToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

const FORGOT_PASSWORD_GENERIC_MESSAGE =
  'If an account matches that email, a password reset link has been sent.';

authRouter.post('/forgot-password', authSensitiveRateLimiter, async (req, res, next) => {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (user) {
      try {
        await sendPasswordResetEmail({
          userId: user.id,
          email: user.email,
          name: user.name,
          passwordHash: user.passwordHash,
        });
      } catch (sendErr) {
        console.error(
          '[auth/forgot-password] Failed to send password reset email:',
          sendErr instanceof Error ? sendErr.message : sendErr
        );
      }
    }

    res.json({
      sent: true,
      message: FORGOT_PASSWORD_GENERIC_MESSAGE,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', authSensitiveRateLimiter, async (req, res, next) => {
  try {
    const { token, password } = resetPasswordSchema.parse(req.body);
    const verified = verifyPasswordResetToken(token);
    if (!verified) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Reset link is invalid or expired.');
    }

    const user = await prisma.user.findUnique({ where: { id: verified.userId } });
    if (!user || getPasswordVersion(user.passwordHash) !== verified.pwVersion) {
      throw new AppError(
        400,
        'INVALID_RESET_TOKEN',
        'This reset link has already been used or expired.'
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    res.json({
      reset: true,
      message: 'Password updated successfully. Sign in with your new password.',
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInvitePage(params: {
  title: string;
  heading: string;
  message: string;
  bodyHtml?: string;
}): string {
  const loginUrl = env.FRONTEND_URL.replace(/\/+$/, '');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(params.title)}</title>
  </head>
  <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(ellipse at 18% 0%,#c9f2ec,transparent 52%),radial-gradient(ellipse at 98% 10%,#dad5ff,transparent 55%),#edf4fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="width:100%;max-width:460px;background:rgba(255,255,255,0.88);border:1px solid #ffffff;border-radius:20px;padding:32px;box-shadow:0 16px 40px rgba(30,58,95,0.12);backdrop-filter:blur(16px);">
      <div style="display:inline-block;background:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;font-weight:700;font-size:12px;padding:5px 12px;border-radius:999px;margin-bottom:16px;">PulseMail</div>
      <h1 style="margin:0 0 10px;font-size:22px;color:#0f172a;">${escapeHtml(params.heading)}</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">${escapeHtml(params.message)}</p>
      ${params.bodyHtml ?? `<a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:10px;">Go to PulseMail</a>`}
    </div>
  </body>
</html>`;
}

authRouter.get('/accept-invite', async (req, res, next) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const verified = token ? verifyInviteToken(token) : null;
    if (!verified) {
      res.status(400).type('html').send(
        renderInvitePage({
          title: 'Invalid Invitation',
          heading: 'Invalid or expired invitation link',
          message: 'Please ask your Workspace Admin to send a fresh invitation.',
        })
      );
      return;
    }

    const existingUser = await prisma.user.findUnique({ where: { email: verified.email } });
    if (existingUser) {
      await deletePendingInviteByEmail(verified.email);
      res.status(200).type('html').send(
        renderInvitePage({
          title: 'Already Active',
          heading: 'Account already approved',
          message: `${verified.email} is already active in PulseMail. You can sign in directly.`,
        })
      );
      return;
    }

    const invite = await getPendingInviteByEmail(verified.email);
    if (!invite || invite.id !== verified.inviteId) {
      res.status(400).type('html').send(
        renderInvitePage({
          title: 'Invitation Expired or Revoked',
          heading: 'Invitation no longer active',
          message: 'This invitation has expired or was replaced/cancelled by your admin.',
        })
      );
      return;
    }

    res.status(200).type('html').send(
      renderInvitePage({
        title: 'Approve PulseMail Invitation',
        heading: 'Approve your team access',
        message: `${invite.invitedByName} invited ${invite.email} to join PulseMail as ${invite.role}. Click Approve below to activate your login authorization.`,
        bodyHtml: `<form method="POST" action="/api/auth/accept-invite" style="display:flex;gap:10px;flex-wrap:wrap;">
          <input type="hidden" name="token" value="${escapeHtml(token)}" />
          <button type="submit" name="decision" value="approve" style="cursor:pointer;border:0;background:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px;">Approve &amp; Activate</button>
          <button type="submit" name="decision" value="decline" style="cursor:pointer;border:1px solid #cbd5e1;background:#ffffff;color:#475569;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;">Decline</button>
        </form>`,
      })
    );
  } catch (err) {
    next(err);
  }
});

authRouter.post('/accept-invite', authSensitiveRateLimiter, async (req, res, next) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const decision = req.body?.decision === 'decline' ? 'decline' : 'approve';
    const verified = token ? verifyInviteToken(token) : null;
    if (!verified) {
      res.status(400).type('html').send(
        renderInvitePage({
          title: 'Invalid Invitation',
          heading: 'Invalid or expired invitation token',
          message: 'Ask your Workspace Admin to resend your team invitation.',
        })
      );
      return;
    }

    const invite = await getPendingInviteByEmail(verified.email);
    if (!invite || invite.id !== verified.inviteId) {
      const existing = await prisma.user.findUnique({ where: { email: verified.email } });
      if (existing) {
        res.status(200).type('html').send(
          renderInvitePage({
            title: 'Already Active',
            heading: 'Account already approved',
            message: `${verified.email} is already active in PulseMail.`,
          })
        );
        return;
      }
      res.status(400).type('html').send(
        renderInvitePage({
          title: 'Invitation Unavailable',
          heading: 'Invitation expired or revoked',
          message: 'Please ask your Workspace Admin for a new invitation.',
        })
      );
      return;
    }

    if (decision === 'decline') {
      await deletePendingInviteByEmail(invite.email);
      res.status(200).type('html').send(
        renderInvitePage({
          title: 'Invitation Declined',
          heading: 'Invitation declined',
          message: `No account or authorization was created for ${invite.email}.`,
        })
      );
      return;
    }

    await prisma.user.upsert({
      where: { email: invite.email },
      update: {},
      create: {
        email: invite.email,
        name: invite.name,
        passwordHash: invite.passwordHash,
        role: invite.role,
      },
    });
    initializedCacheExpiresAt = Date.now() + STATUS_CACHE_TTL_MS;
    await deletePendingInviteByEmail(invite.email);

    res.status(200).type('html').send(
      renderInvitePage({
        title: 'Access Approved',
        heading: 'Invitation approved!',
        message: `${invite.email} is now activated with ${invite.role} access. You can sign in to PulseMail now.`,
      })
    );
  } catch (err) {
    next(err);
  }
});

authRouter.post('/users', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can invite team members');
    }

    const data = registerSchema.parse(req.body);
    const normalizedEmail = data.email.trim().toLowerCase();

    const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existingUser) {
      throw new AppError(409, 'EMAIL_EXISTS', 'A team member with this email is already active');
    }

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
    const invite = createPendingInviteRecord({
      email: normalizedEmail,
      name: data.name,
      passwordHash,
      role: data.role ?? UserRole.MEMBER,
      invitedByName: req.user.name,
      invitedByEmail: req.user.email,
    });

    await savePendingInvite(invite);

    try {
      const delivery = await sendInviteConfirmationEmail(invite);
      res.status(201).json({
        pendingInvite: toPublicInvite(invite),
        delivery: {
          sandboxRerouted: delivery.sandboxRerouted,
          sandboxTarget: delivery.sandboxTarget ?? null,
        },
      });
    } catch (sendErr) {
      await deletePendingInviteByEmail(normalizedEmail);
      const detail = sendErr instanceof Error ? sendErr.message : 'Email provider failed';
      throw new AppError(
        502,
        'INVITE_EMAIL_FAILED',
        `Could not send confirmation email: ${detail}`
      );
    }
  } catch (err) {
    next(err);
  }
});

authRouter.post('/invites/:id/resend', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can resend invitations');
    }
    const existing = await getPendingInviteById(String(req.params.id));
    if (!existing) {
      throw new AppError(404, 'INVITE_NOT_FOUND', 'Pending invitation not found or expired');
    }

    const refreshed = {
      ...existing,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
    await savePendingInvite(refreshed);
    const delivery = await sendInviteConfirmationEmail(refreshed);
    res.json({
      pendingInvite: toPublicInvite(refreshed),
      delivery: {
        sandboxRerouted: delivery.sandboxRerouted,
        sandboxTarget: delivery.sandboxTarget ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.delete('/invites/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can revoke invitations');
    }
    const existing = await getPendingInviteById(String(req.params.id));
    if (!existing) {
      throw new AppError(404, 'INVITE_NOT_FOUND', 'Pending invitation not found');
    }
    await deletePendingInviteByEmail(existing.email);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/users/:id/role', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can change team member roles');
    }
    const targetId = String(req.params.id);
    if (targetId === req.user.id) {
      throw new AppError(400, 'CANNOT_MODIFY_SELF', 'You cannot change your own role');
    }
    const { role } = z.object({ role: z.nativeEnum(UserRole) }).parse(req.body);

    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Team member not found');
    }
    if (existing.role === UserRole.ADMIN && role !== UserRole.ADMIN) {
      const adminCount = await prisma.user.count({ where: { role: UserRole.ADMIN } });
      if (adminCount <= 1) {
        throw new AppError(400, 'LAST_ADMIN_REQUIRED', 'At least one admin must remain in the workspace');
      }
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data: { role },
      select: { id: true, email: true, name: true, role: true, createdAt: true, updatedAt: true },
    });
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

authRouter.delete('/users/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.role !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only admins can remove team members');
    }
    const targetId = String(req.params.id);
    if (targetId === req.user.id) {
      throw new AppError(400, 'CANNOT_DELETE_SELF', 'You cannot remove your own account');
    }
    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Team member not found');
    }
    if (existing.role === UserRole.ADMIN) {
      const adminCount = await prisma.user.count({ where: { role: UserRole.ADMIN } });
      if (adminCount <= 1) {
        throw new AppError(400, 'LAST_ADMIN_REQUIRED', 'Cannot remove the last remaining admin');
      }
    }
    await prisma.user.delete({ where: { id: targetId } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.get('/users', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const isAdmin = req.user?.role === UserRole.ADMIN;
    const page = pagination(req.query);
    const [users, pendingInvites] = await Promise.all([
      prisma.user.findMany({
        ...page.args,
        select: { id: true, email: true, name: true, role: true, createdAt: true, updatedAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      isAdmin ? listPendingInvites() : Promise.resolve([]),
    ]);
    const nextCursor = page.finish(users);
    res.json({ users, ...(isAdmin ? { pendingInvites } : {}), nextCursor });
  } catch (err) {
    next(err);
  }
});
