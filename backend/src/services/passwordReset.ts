import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { getEmailProvider } from '../providers/factory';
import { getDeliveryPolicy } from './deliveryPolicy';

export interface ResetTokenPayload {
  userId: string;
  email: string;
  pwVersion: string;
}

export function getPasswordVersion(passwordHash: string): string {
  return passwordHash.slice(-12);
}

export function signPasswordResetToken(params: {
  userId: string;
  email: string;
  passwordHash: string;
}): string {
  return jwt.sign(
    {
      typ: 'password_reset',
      sub: params.userId,
      email: params.email.trim().toLowerCase(),
      pwv: getPasswordVersion(params.passwordHash),
    },
    env.JWT_SECRET,
    { expiresIn: '30m' }
  );
}

export function verifyPasswordResetToken(token: string): ResetTokenPayload | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload & {
      typ?: string;
      sub?: string;
      email?: string;
      pwv?: string;
    };
    if (
      payload.typ !== 'password_reset' ||
      !payload.sub ||
      !payload.email ||
      !payload.pwv
    ) {
      return null;
    }
    return {
      userId: payload.sub,
      email: payload.email.trim().toLowerCase(),
      pwVersion: payload.pwv,
    };
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendPasswordResetEmail(params: {
  userId: string;
  email: string;
  name: string;
  passwordHash: string;
}) {
  const token = signPasswordResetToken({
    userId: params.userId,
    email: params.email,
    passwordHash: params.passwordHash,
  });
  const frontendBase = env.FRONTEND_URL.replace(/\/+$/, '');
  const resetUrl = `${frontendBase}/?resetToken=${encodeURIComponent(token)}`;
  const policy = await getDeliveryPolicy();
  const provider = getEmailProvider();

  const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;padding:32px;box-shadow:0 10px 30px rgba(15,23,42,0.06);">
      <div style="display:inline-block;background:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;font-weight:700;font-size:13px;padding:6px 12px;border-radius:999px;margin-bottom:18px;">
        PulseMail Password Reset
      </div>
      <h1 style="margin:0 0 12px;font-size:22px;color:#0f172a;">Reset your password</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
        Hi <strong>${escapeHtml(params.name)}</strong>,<br/><br/>
        We received a request to reset the password for your PulseMail account (<strong>${escapeHtml(params.email)}</strong>). Click the button below within 30 minutes to set a new password.
      </p>
      <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#0f172a;background-image:linear-gradient(115deg,#146c70,#4c438b);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;">
        Reset Password
      </a>
      <p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:#64748b;">
        If you did not request this, you can safely ignore this email.<br/>
        Direct link: <span style="word-break:break-all;color:#0f766e;">${escapeHtml(resetUrl)}</span>
      </p>
    </div>
  </body>
</html>`;

  const text = `Hi ${params.name},

We received a request to reset your PulseMail password (${params.email}).
Open this link within 30 minutes to set a new password:

${resetUrl}

If you did not request this, ignore this email.`;

  return provider.send({
    from: {
      name: env.EMAIL_FROM_NAME,
      email: policy.fromEmail,
    },
    to: {
      email: params.email,
      name: params.name,
    },
    replyTo: env.EMAIL_REPLY_TO,
    subject: 'Reset your PulseMail password',
    html,
    text,
  });
}
