import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env'), override: false });

export const DEV_JWT_SECRET = 'dev-jwt-secret-change-in-prod';
export const DEV_UNSUBSCRIBE_SECRET = 'dev-unsub-secret-change-in-prod';

export function parseCorsOrigins(raw: string): string[] {
  if (raw.trim() === '') {
    throw new Error('CORS_ORIGIN must contain at least one valid http(s) origin');
  }

  const segments = raw.split(',').map((s) => s.trim());
  if (segments.some((segment) => segment.length === 0)) {
    throw new Error('CORS_ORIGIN must not contain empty origin entries');
  }

  return segments.map((entry) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(entry);
    } catch {
      throw new Error(`Invalid CORS origin "${entry}": must be a valid http:// or https:// URL`);
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Invalid CORS origin "${entry}": protocol must be http: or https:`);
    }

    if (parsedUrl.username !== '' || parsedUrl.password !== '') {
      throw new Error(`Invalid CORS origin "${entry}": must not include credentials`);
    }

    if (parsedUrl.pathname !== '/' || parsedUrl.search !== '' || parsedUrl.hash !== '') {
      throw new Error(
        `Invalid CORS origin "${entry}": must be an origin without a path, query string, or hash`
      );
    }

    return parsedUrl.origin;
  });
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_BASE_URL: z.string().url().default('http://localhost:4000'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .superRefine((val, ctx) => {
      try {
        parseCorsOrigins(val);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : 'Invalid CORS_ORIGIN',
        });
      }
    }),

  JWT_SECRET: z.string().trim().min(16, 'JWT_SECRET must be at least 16 characters').default(DEV_JWT_SECRET),
  JWT_EXPIRES_IN: z.string().default('7d'),
  UNSUBSCRIBE_SECRET: z
    .string()
    .trim()
    .min(16, 'UNSUBSCRIBE_SECRET must be at least 16 characters')
    .default(DEV_UNSUBSCRIBE_SECRET),
  SETTINGS_ENCRYPTION_KEY: z.string().trim().optional().default(''),
  WEBHOOK_SECRET: z.string().optional().default(''),
  RESEND_WEBHOOK_SECRET: z.string().optional().default(''),
  WEBHOOK_ALLOWED_IPS: z.string().optional().default(''),
  AWS_SNS_CONFIRM_SUBSCRIPTION: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  AWS_SNS_TOPIC_ARN: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  INFOBIP_WEBHOOK_ALLOWLIST: z.string().optional().default(''),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true'),

  DATABASE_URL: z.string().min(1).default('postgresql://postgres:postgres@localhost:5432/email_sender?schema=public'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  EMAIL_MODE: z.enum(['sandbox', 'production']).default('sandbox'),
  SANDBOX_REDIRECT_EMAIL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim().toLowerCase() : undefined)),

  EMAIL_FROM_NAME: z.string().min(1).default('Startup Team'),
  EMAIL_FROM_EMAIL: z.string().email().default('hello@startup.local'),
  EMAIL_REPLY_TO: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

  EMAIL_PROVIDER: z.enum(['smtp', 'brevo', 'resend', 'infobip', 'ses']).default('smtp'),
  EMAIL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(10000),
  EMAIL_COST_PER_EMAIL: z.coerce.number().min(0).default(0),
  EMAIL_COST_CURRENCY: z.string().min(1).max(8).default('INR'),

  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  CLOUDINARY_FOLDER: z.string().optional().default('pulsemail'),

  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),

  REST_API_KEY: z.string().optional().default(''),
  REST_API_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

  AWS_REGION: z.string().default('us-east-1'),
  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  SES_CONFIGURATION_SET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

  RATE_LIMIT_PER_SECOND: z.coerce.number().int().min(1).max(1000).default(2),
  RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(0).default(50),
  RATE_LIMIT_PER_DAY: z.coerce.number().int().min(0).default(300),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(3),
  EMBEDDED_WORKER: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),

  // Phase 3: Inbound IMAP reply polling, external email verifiers & deliverability breaker
  IMAP_HOST: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_SECURE: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  IMAP_USER: z.string().optional().default(''),
  IMAP_PASS: z.string().optional().default(''),
  IMAP_MAILBOX: z.string().default('INBOX'),

  MILLIONVERIFIER_API_KEY: z.string().optional().default(''),
  ZEROBOUNCE_API_KEY: z.string().optional().default(''),

  BREAKER_BOUNCE_THRESHOLD: z.coerce.number().min(0.001).max(1).default(0.02),
  BREAKER_COMPLAINT_THRESHOLD: z.coerce.number().min(0.0001).max(1).default(0.001),
  BREAKER_MIN_BALANCE: z.coerce.number().min(0).default(100),
  BREAKER_MIN_SAMPLE: z.coerce.number().int().min(1).default(20),
});

export type AppEnv = z.infer<typeof envSchema>;

export const LOCAL_SANDBOX_HOSTS = new Set(['localhost', '127.0.0.1', 'mailpit', '::1']);
const INSECURE_DEV_SECRETS = new Set([
  'dev-jwt-secret-change-in-prod',
  'dev-unsub-secret-change-in-prod',
  'change-this-to-a-long-random-secret-at-least-32-chars',
  'change-this-to-another-long-random-secret-32-chars',
  'change-this-webhook-secret',
]);

export function isLocalSmtpConfig(
  config: Pick<AppEnv, 'EMAIL_PROVIDER' | 'SMTP_HOST'>
): boolean {
  return (
    config.EMAIL_PROVIDER === 'smtp' &&
    LOCAL_SANDBOX_HOSTS.has(config.SMTP_HOST.trim().toLowerCase())
  );
}

export function isSafeSandboxConfig(
  config: Pick<AppEnv, 'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SANDBOX_REDIRECT_EMAIL'>
): boolean {
  return Boolean(config.SANDBOX_REDIRECT_EMAIL) || isLocalSmtpConfig(config);
}

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = envSchema.parse(source);

  if (parsed.NODE_ENV === 'production') {
    if (
      !parsed.JWT_SECRET ||
      INSECURE_DEV_SECRETS.has(parsed.JWT_SECRET) ||
      parsed.JWT_SECRET.length < 32
    ) {
      throw new Error(
        'Unsafe production configuration: JWT_SECRET must be explicitly configured (at least 32 characters and cannot use the development default).'
      );
    }

    if (
      !parsed.UNSUBSCRIBE_SECRET ||
      INSECURE_DEV_SECRETS.has(parsed.UNSUBSCRIBE_SECRET) ||
      parsed.UNSUBSCRIBE_SECRET.length < 32
    ) {
      throw new Error(
        'Unsafe production configuration: UNSUBSCRIBE_SECRET must be explicitly configured (at least 32 characters and cannot use the development default).'
      );
    }
  }

  if (parsed.EMAIL_MODE === 'sandbox' && !isSafeSandboxConfig(parsed)) {
    throw new Error(
      'Unsafe sandbox configuration: EMAIL_MODE=sandbox requires SANDBOX_REDIRECT_EMAIL unless EMAIL_PROVIDER=smtp with a local Mailpit host (localhost/127.0.0.1/mailpit).'
    );
  }

  return parsed;
}

export const env = loadEnv();
