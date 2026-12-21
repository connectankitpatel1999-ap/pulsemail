import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { AppEnv, env, isSafeSandboxConfig } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { FREE_TIER_GEMINI_MODELS, resolveGeminiModel } from './templateGenerator';

export const FORBIDDEN_ENV_ONLY_KEYS = new Set([
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'DATABASE_URL',
  'REDIS_URL',
  'EMBEDDED_WORKER',
  'UNSUBSCRIBE_SECRET',
  'SETTINGS_ENCRYPTION_KEY',
  'WEBHOOK_SECRET',
  'RESEND_WEBHOOK_SECRET',
]);

export type SettingSource = 'database' | 'env' | 'unset';

export interface SystemSettingRow {
  key: string;
  value: string;
  encrypted: boolean;
}

export interface SecretFieldMeta {
  configured: boolean;
  masked: string;
  source: SettingSource;
}

export interface BuiltinBrandThemeSeed {
  slug: string;
  name: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  isDark: boolean;
  isDefault: boolean;
  isBuiltIn: boolean;
}

export const BUILTIN_BRAND_THEMES: BuiltinBrandThemeSeed[] = [
  {
    slug: 'northwind_brand',
    name: 'Northwind Brand (Ivory & Burnt Orange)',
    description: 'Warm ivory #FFFDF9 canvas with burnt orange #B84D0D & tangerine #F36F21 accents.',
    primaryColor: '#B84D0D',
    accentColor: '#F36F21',
    backgroundColor: '#FFFDF9',
    surfaceColor: '#FFFFFF',
    textColor: '#1A1A1A',
    isDark: false,
    isDefault: true,
    isBuiltIn: true,
  },
  {
    slug: 'northwind_full_color',
    name: 'Northwind Full-Color Gradient',
    description: 'Warm sunset tint canvas with high-contrast ivory cards and vivid orange CTAs.',
    primaryColor: '#B84D0D',
    accentColor: '#F36F21',
    backgroundColor: '#FFF4EC',
    surfaceColor: '#FFFFFF',
    textColor: '#1A1A1A',
    isDark: false,
    isDefault: false,
    isBuiltIn: true,
  },
  {
    slug: 'northwind_dark',
    name: 'Northwind Dark Editorial',
    description: 'Charcoal #111111 backdrop with bright tangerine highlights for bold dark campaigns.',
    primaryColor: '#F36F21',
    accentColor: '#FF8A3D',
    backgroundColor: '#111111',
    surfaceColor: '#1C1C1E',
    textColor: '#F9FAFB',
    isDark: true,
    isDefault: false,
    isBuiltIn: true,
  },
];

const ENCRYPTED_PREFIX = 'enc:v1:';
const CACHE_TTL_MS = 5_000;

let cachedEffective: { expiresAt: number; appEnv: AppEnv; rows: SystemSettingRow[] } | null = null;
const settingsInvalidationListeners = new Set<() => void>();

export function onSystemSettingsInvalidated(listener: () => void): () => void {
  settingsInvalidationListeners.add(listener);
  return () => settingsInvalidationListeners.delete(listener);
}

export function invalidateSystemSettingsCache(): void {
  cachedEffective = null;
  for (const listener of settingsInvalidationListeners) {
    try {
      listener();
    } catch {
      // Ignore cache listener failures
    }
  }
}

export function resolveMasterKeyBuffer(masterKeyOverride?: string): Buffer {
  const source =
    (masterKeyOverride && masterKeyOverride.trim()) ||
    env.SETTINGS_ENCRYPTION_KEY ||
    env.JWT_SECRET;
  return crypto.createHash('sha256').update(source, 'utf8').digest();
}

export function encryptSecretValue(plaintext: string, masterKeyOverride?: string): string {
  if (!plaintext) return '';
  const key = resolveMasterKeyBuffer(masterKeyOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecretValue(stored: string, masterKeyOverride?: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENCRYPTED_PREFIX)) {
    throw new AppError(500, 'INVALID_ENCRYPTED_SETTING', 'Stored secret has invalid encryption envelope');
  }
  const rest = stored.slice(ENCRYPTED_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    throw new AppError(500, 'INVALID_ENCRYPTED_SETTING', 'Malformed encrypted setting payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(dataB64, 'base64');
  const key = resolveMasterKeyBuffer(masterKeyOverride);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecretValue(plaintext?: string | null): string {
  const trimmed = (plaintext || '').trim();
  if (!trimmed) return '';
  if (trimmed.length >= 8) {
    return `••••••••${trimmed.slice(-4)}`;
  }
  return '••••••••';
}

export function isMaskedSecretSentinel(value?: string | null): boolean {
  return Boolean(value && value.trim().startsWith('••••'));
}

function getRowValue(
  rowMap: Map<string, SystemSettingRow>,
  key: string,
  masterKeyOverride?: string
): { found: boolean; value: string } {
  const row = rowMap.get(key);
  if (!row) return { found: false, value: '' };
  if (row.encrypted) {
    if (!row.value) return { found: false, value: '' };
    return { found: true, value: decryptSecretValue(row.value, masterKeyOverride) };
  }
  return { found: true, value: row.value };
}

export function resolveOperationalEnvFromRows(
  rows: SystemSettingRow[],
  baseEnv: AppEnv = env,
  masterKeyOverride?: string
): {
  appEnv: AppEnv;
  sources: Record<string, SettingSource>;
  secretMeta: {
    smtpPass: SecretFieldMeta;
    restApiKey: SecretFieldMeta;
    awsSecretAccessKey: SecretFieldMeta;
    geminiApiKey: SecretFieldMeta;
  };
} {
  const rowMap = new Map(rows.map((r) => [r.key, r]));
  const sources: Record<string, SettingSource> = {};

  const pickString = (key: string, fallback: string | undefined): string => {
    const db = getRowValue(rowMap, key, masterKeyOverride);
    if (db.found && db.value.trim().length > 0) {
      sources[key] = 'database';
      return db.value.trim();
    }
    if (fallback && fallback.trim().length > 0) {
      sources[key] = 'env';
      return fallback.trim();
    }
    sources[key] = 'unset';
    return '';
  };

  const pickOptionalString = (key: string, fallback: string | undefined): string | undefined => {
    const db = getRowValue(rowMap, key, masterKeyOverride);
    if (db.found) {
      const trimmed = db.value.trim();
      if (trimmed.length > 0) {
        sources[key] = 'database';
        return trimmed;
      }
    }
    if (fallback && fallback.trim().length > 0) {
      sources[key] = 'env';
      return fallback.trim();
    }
    sources[key] = 'unset';
    return undefined;
  };

  const pickInt = (key: string, fallback: number, min: number, max: number): number => {
    const db = getRowValue(rowMap, key, masterKeyOverride);
    if (db.found && db.value.trim().length > 0) {
      const n = Number(db.value);
      if (Number.isInteger(n) && n >= min && n <= max) {
        sources[key] = 'database';
        return n;
      }
    }
    sources[key] = 'env';
    return fallback;
  };

  const pickFloat = (key: string, fallback: number, min: number): number => {
    const db = getRowValue(rowMap, key, masterKeyOverride);
    if (db.found && db.value.trim().length > 0) {
      const n = Number(db.value);
      if (Number.isFinite(n) && n >= min) {
        sources[key] = 'database';
        return n;
      }
    }
    sources[key] = 'env';
    return fallback;
  };

  const pickBool = (key: string, fallback: boolean): boolean => {
    const db = getRowValue(rowMap, key, masterKeyOverride);
    if (db.found && db.value.trim().length > 0) {
      sources[key] = 'database';
      return db.value.trim() === 'true';
    }
    sources[key] = 'env';
    return fallback;
  };

  const rawMode = pickString('EMAIL_MODE', baseEnv.EMAIL_MODE);
  const emailMode: 'sandbox' | 'production' =
    rawMode === 'production' || rawMode === 'sandbox' ? rawMode : baseEnv.EMAIL_MODE;

  const rawProvider = pickString('EMAIL_PROVIDER', baseEnv.EMAIL_PROVIDER);
  const provider: AppEnv['EMAIL_PROVIDER'] =
    rawProvider === 'smtp' ||
    rawProvider === 'brevo' ||
    rawProvider === 'resend' ||
    rawProvider === 'infobip' ||
    rawProvider === 'ses'
      ? rawProvider
      : baseEnv.EMAIL_PROVIDER;

  const smtpPass = pickString('SMTP_PASS', baseEnv.SMTP_PASS);
  const restApiKey = pickString('REST_API_KEY', baseEnv.REST_API_KEY);
  const awsSecretAccessKey = pickString('AWS_SECRET_ACCESS_KEY', baseEnv.AWS_SECRET_ACCESS_KEY);
  const geminiApiKey = pickString('GEMINI_API_KEY', baseEnv.GEMINI_API_KEY);
  const rawGeminiModel = pickOptionalString('GEMINI_MODEL', baseEnv.GEMINI_MODEL);
  const geminiModel = resolveGeminiModel(rawGeminiModel);

  const appEnv: AppEnv = {
    ...baseEnv,
    EMAIL_MODE: emailMode,
    SANDBOX_REDIRECT_EMAIL: pickOptionalString(
      'SANDBOX_REDIRECT_EMAIL',
      baseEnv.SANDBOX_REDIRECT_EMAIL
    ),
    EMAIL_FROM_EMAIL: pickString('EMAIL_FROM_EMAIL', baseEnv.EMAIL_FROM_EMAIL) || baseEnv.EMAIL_FROM_EMAIL,
    EMAIL_FROM_NAME: pickString('EMAIL_FROM_NAME', baseEnv.EMAIL_FROM_NAME) || baseEnv.EMAIL_FROM_NAME,
    RATE_LIMIT_PER_SECOND: pickInt('RATE_LIMIT_PER_SECOND', baseEnv.RATE_LIMIT_PER_SECOND, 1, 1000),
    RATE_LIMIT_PER_HOUR: pickInt('RATE_LIMIT_PER_HOUR', baseEnv.RATE_LIMIT_PER_HOUR, 0, 1_000_000),
    RATE_LIMIT_PER_DAY: pickInt('RATE_LIMIT_PER_DAY', baseEnv.RATE_LIMIT_PER_DAY, 0, 10_000_000),
    EMAIL_COST_PER_EMAIL: pickFloat('EMAIL_COST_PER_EMAIL', baseEnv.EMAIL_COST_PER_EMAIL, 0),
    EMAIL_COST_CURRENCY:
      pickString('EMAIL_COST_CURRENCY', baseEnv.EMAIL_COST_CURRENCY) || baseEnv.EMAIL_COST_CURRENCY,
    EMAIL_PROVIDER: provider,
    SMTP_HOST: pickString('SMTP_HOST', baseEnv.SMTP_HOST) || baseEnv.SMTP_HOST,
    SMTP_PORT: pickInt('SMTP_PORT', baseEnv.SMTP_PORT, 1, 65535),
    SMTP_SECURE: pickBool('SMTP_SECURE', baseEnv.SMTP_SECURE),
    SMTP_USER: pickString('SMTP_USER', baseEnv.SMTP_USER),
    SMTP_PASS: smtpPass,
    REST_API_KEY: restApiKey,
    REST_API_BASE_URL: pickOptionalString('REST_API_BASE_URL', baseEnv.REST_API_BASE_URL),
    AWS_REGION: pickString('AWS_REGION', baseEnv.AWS_REGION) || baseEnv.AWS_REGION,
    AWS_ACCESS_KEY_ID: pickString('AWS_ACCESS_KEY_ID', baseEnv.AWS_ACCESS_KEY_ID),
    AWS_SECRET_ACCESS_KEY: awsSecretAccessKey,
    SES_CONFIGURATION_SET: pickOptionalString(
      'SES_CONFIGURATION_SET',
      baseEnv.SES_CONFIGURATION_SET
    ),
    GEMINI_API_KEY: geminiApiKey,
    GEMINI_MODEL: geminiModel,
  };

  return {
    appEnv,
    sources,
    secretMeta: {
      smtpPass: {
        configured: Boolean(smtpPass),
        masked: maskSecretValue(smtpPass),
        source: sources.SMTP_PASS || 'unset',
      },
      restApiKey: {
        configured: Boolean(restApiKey),
        masked: maskSecretValue(restApiKey),
        source: sources.REST_API_KEY || 'unset',
      },
      awsSecretAccessKey: {
        configured: Boolean(awsSecretAccessKey),
        masked: maskSecretValue(awsSecretAccessKey),
        source: sources.AWS_SECRET_ACCESS_KEY || 'unset',
      },
      geminiApiKey: {
        configured: Boolean(geminiApiKey),
        masked: maskSecretValue(geminiApiKey),
        source: sources.GEMINI_API_KEY || 'unset',
      },
    },
  };
}

export async function getEffectiveAppEnv(): Promise<AppEnv> {
  if (cachedEffective && cachedEffective.expiresAt > Date.now()) {
    return cachedEffective.appEnv;
  }

  let rows: SystemSettingRow[] = [];
  try {
    rows = await prisma.systemSetting.findMany({
      select: { key: true, value: true, encrypted: true },
    });
  } catch {
    // Graceful .env fallback if DB is unreachable or unmigrated (e.g. unit tests)
    return env;
  }

  const resolved = resolveOperationalEnvFromRows(rows, env);
  cachedEffective = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    appEnv: resolved.appEnv,
    rows,
  };
  return resolved.appEnv;
}

export const DEFAULT_EXECUTIVE_THRESHOLDS = {
  maxComplaintRatePct: 0.1,
  maxBounceRatePct: 2.0,
  minDeliveryRatePct: 95.0,
  minVolumeForScore: 10,
} as const;

export interface AnalyticsExecutiveConfig {
  monthlyBudget: number | null;
  thresholds: {
    maxComplaintRatePct: number;
    maxBounceRatePct: number;
    minDeliveryRatePct: number;
    minVolumeForScore: number;
  };
}

export function resolveAnalyticsExecutiveConfigFromRows(
  rows: SystemSettingRow[]
): AnalyticsExecutiveConfig {
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parsePos = (key: string): number | null => {
    const raw = map.get(key);
    if (!raw || raw.trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    monthlyBudget: parsePos('MONTHLY_EMAIL_BUDGET'),
    thresholds: {
      maxComplaintRatePct:
        parsePos('ALERT_COMPLAINT_RATE_PCT') ?? DEFAULT_EXECUTIVE_THRESHOLDS.maxComplaintRatePct,
      maxBounceRatePct:
        parsePos('ALERT_BOUNCE_RATE_PCT') ?? DEFAULT_EXECUTIVE_THRESHOLDS.maxBounceRatePct,
      minDeliveryRatePct:
        parsePos('ALERT_DELIVERY_RATE_PCT') ?? DEFAULT_EXECUTIVE_THRESHOLDS.minDeliveryRatePct,
      minVolumeForScore: DEFAULT_EXECUTIVE_THRESHOLDS.minVolumeForScore,
    },
  };
}

export async function getAnalyticsExecutiveConfig(): Promise<AnalyticsExecutiveConfig> {
  try {
    const rows = await prisma.systemSetting.findMany({
      where: {
        key: {
          in: [
            'MONTHLY_EMAIL_BUDGET',
            'ALERT_COMPLAINT_RATE_PCT',
            'ALERT_BOUNCE_RATE_PCT',
            'ALERT_DELIVERY_RATE_PCT',
          ],
        },
      },
      select: { key: true, value: true, encrypted: true },
    });
    return resolveAnalyticsExecutiveConfigFromRows(rows);
  } catch {
    return resolveAnalyticsExecutiveConfigFromRows([]);
  }
}

export async function getAdminSettingsView() {
  let rows: SystemSettingRow[] = [];
  try {
    rows = await prisma.systemSetting.findMany({
      select: { key: true, value: true, encrypted: true },
    });
  } catch {
    rows = [];
  }

  const { appEnv, sources, secretMeta } = resolveOperationalEnvFromRows(rows, env);
  const analyticsConfig = resolveAnalyticsExecutiveConfigFromRows(rows);
  const brandThemes = await listBrandThemes();

  return {
    sandbox: {
      emailMode: appEnv.EMAIL_MODE,
      sandboxRedirectEmail: appEnv.SANDBOX_REDIRECT_EMAIL || '',
      sources: {
        emailMode: sources.EMAIL_MODE || 'env',
        sandboxRedirectEmail: sources.SANDBOX_REDIRECT_EMAIL || 'unset',
      },
    },
    senderAndLimits: {
      fromEmail: appEnv.EMAIL_FROM_EMAIL,
      fromName: appEnv.EMAIL_FROM_NAME,
      perSecond: appEnv.RATE_LIMIT_PER_SECOND,
      perHour: appEnv.RATE_LIMIT_PER_HOUR,
      perDay: appEnv.RATE_LIMIT_PER_DAY,
      costPerEmail: appEnv.EMAIL_COST_PER_EMAIL,
      costCurrency: appEnv.EMAIL_COST_CURRENCY,
    },
    provider: {
      activeProvider: appEnv.EMAIL_PROVIDER,
      smtpHost: appEnv.SMTP_HOST,
      smtpPort: appEnv.SMTP_PORT,
      smtpSecure: appEnv.SMTP_SECURE,
      smtpUser: appEnv.SMTP_USER,
      smtpPass: secretMeta.smtpPass,
      restApiKey: secretMeta.restApiKey,
      restApiBaseUrl: appEnv.REST_API_BASE_URL || '',
      awsRegion: appEnv.AWS_REGION,
      awsAccessKeyId: appEnv.AWS_ACCESS_KEY_ID,
      awsSecretAccessKey: secretMeta.awsSecretAccessKey,
      sesConfigurationSet: appEnv.SES_CONFIGURATION_SET || '',
      sources,
    },
    analytics: {
      monthlyBudget: analyticsConfig.monthlyBudget,
      maxComplaintRatePct: analyticsConfig.thresholds.maxComplaintRatePct,
      maxBounceRatePct: analyticsConfig.thresholds.maxBounceRatePct,
      minDeliveryRatePct: analyticsConfig.thresholds.minDeliveryRatePct,
    },
    gemini: {
      defaultModel: resolveGeminiModel(appEnv.GEMINI_MODEL),
      apiKey: secretMeta.geminiApiKey,
      availableModels: [...FREE_TIER_GEMINI_MODELS],
      sources: {
        geminiModel: sources.GEMINI_MODEL || 'unset',
        geminiApiKey: sources.GEMINI_API_KEY || 'unset',
      },
    },
    brandThemes,
    envOnlyKeys: Array.from(FORBIDDEN_ENV_ONLY_KEYS),
  };
}

export const adminSettingsUpdateSchema = z
  .object({
    emailMode: z.enum(['sandbox', 'production']).optional(),
    sandboxRedirectEmail: z
      .string()
      .trim()
      .refine((v) => v === '' || z.string().email().safeParse(v).success, {
        message: 'SANDBOX_REDIRECT_EMAIL must be a valid email address or empty',
      })
      .optional(),
    fromEmail: z.string().trim().email('Valid sender email required').optional(),
    fromName: z.string().trim().min(1).max(120).optional(),
    perSecond: z.coerce.number().int().min(1).max(1000).optional(),
    perHour: z.coerce.number().int().min(0).max(1_000_000).optional(),
    perDay: z.coerce.number().int().min(0).max(10_000_000).optional(),
    costPerEmail: z.coerce.number().min(0).max(10000).optional(),
    costCurrency: z.string().trim().min(1).max(8).optional(),
    activeProvider: z.enum(['smtp', 'brevo', 'resend', 'infobip', 'ses']).optional(),
    smtpHost: z.string().trim().min(1).max(255).optional(),
    smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().trim().max(255).optional(),
    smtpPass: z.string().max(1000).optional(),
    restApiKey: z.string().max(1000).optional(),
    restApiBaseUrl: z
      .string()
      .trim()
      .refine((v) => v === '' || /^https?:\/\//i.test(v), {
        message: 'REST API Base URL must start with http:// or https://',
      })
      .optional(),
    awsRegion: z.string().trim().min(1).max(64).optional(),
    awsAccessKeyId: z.string().trim().max(255).optional(),
    awsSecretAccessKey: z.string().max(1000).optional(),
    sesConfigurationSet: z.string().trim().max(255).optional(),
    monthlyBudget: z.union([z.coerce.number().min(0).max(100_000_000), z.null()]).optional(),
    maxComplaintRatePct: z.coerce.number().min(0.01).max(20).optional(),
    maxBounceRatePct: z.coerce.number().min(0.1).max(50).optional(),
    minDeliveryRatePct: z.coerce.number().min(50).max(100).optional(),
    geminiModel: z.enum(FREE_TIER_GEMINI_MODELS).optional(),
    geminiApiKey: z.string().max(1000).optional(),
  })
  .strict();

export function assertNoForbiddenSettingKeys(rawBody: unknown): void {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) return;
  for (const key of Object.keys(rawBody as Record<string, unknown>)) {
    if (FORBIDDEN_ENV_ONLY_KEYS.has(key.toUpperCase())) {
      throw new AppError(
        400,
        'ENV_ONLY_SECRET_FORBIDDEN',
        `"${key}" is security-critical and must remain strictly in .env.`
      );
    }
  }
}

export async function upsertSystemSettingValue(
  key: string,
  value: string,
  options: { encrypted?: boolean; category: string; userId?: string }
): Promise<void> {
  if (FORBIDDEN_ENV_ONLY_KEYS.has(key.toUpperCase())) {
    throw new AppError(
      400,
      'ENV_ONLY_SECRET_FORBIDDEN',
      `"${key}" must remain strictly in .env.`
    );
  }
  const storedValue = options.encrypted ? encryptSecretValue(value) : value;
  await prisma.systemSetting.upsert({
    where: { key },
    update: {
      value: storedValue,
      encrypted: Boolean(options.encrypted),
      category: options.category,
      updatedById: options.userId ?? null,
    },
    create: {
      key,
      value: storedValue,
      encrypted: Boolean(options.encrypted),
      category: options.category,
      updatedById: options.userId ?? null,
    },
  });
}

export async function updateAdminSettings(
  rawBody: unknown,
  userId?: string
) {
  assertNoForbiddenSettingKeys(rawBody);
  const input = adminSettingsUpdateSchema.parse(rawBody ?? {});

  const currentRows = await prisma.systemSetting.findMany({
    select: { key: true, value: true, encrypted: true },
  });
  const currentResolved = resolveOperationalEnvFromRows(currentRows, env).appEnv;

  const nextProvider = input.activeProvider ?? currentResolved.EMAIL_PROVIDER;
  const nextSmtpHost = input.smtpHost ?? currentResolved.SMTP_HOST;
  const nextRedirect =
    input.sandboxRedirectEmail !== undefined
      ? input.sandboxRedirectEmail || undefined
      : currentResolved.SANDBOX_REDIRECT_EMAIL;
  const nextEmailMode = input.emailMode ?? currentResolved.EMAIL_MODE;

  if (
    nextEmailMode === 'sandbox' &&
    !isSafeSandboxConfig({
      EMAIL_PROVIDER: nextProvider,
      SMTP_HOST: nextSmtpHost,
      SANDBOX_REDIRECT_EMAIL: nextRedirect,
    })
  ) {
    throw new AppError(
      400,
      'UNSAFE_SANDBOX_CONFIGURATION',
      'Sandbox mode requires a Sandbox Redirect Email when using external providers (or SMTP pointing to localhost/Mailpit).'
    );
  }

  const ops: Array<{
    key: string;
    value: string | undefined;
    category: string;
    encrypted?: boolean;
    deleteWhenEmpty?: boolean;
  }> = [
    { key: 'EMAIL_MODE', value: input.emailMode, category: 'sandbox' },
    {
      key: 'SANDBOX_REDIRECT_EMAIL',
      value:
        input.sandboxRedirectEmail !== undefined
          ? input.sandboxRedirectEmail.toLowerCase()
          : undefined,
      category: 'sandbox',
      deleteWhenEmpty: true,
    },
    { key: 'EMAIL_FROM_EMAIL', value: input.fromEmail, category: 'limits' },
    { key: 'EMAIL_FROM_NAME', value: input.fromName, category: 'limits' },
    {
      key: 'RATE_LIMIT_PER_SECOND',
      value: input.perSecond !== undefined ? String(input.perSecond) : undefined,
      category: 'limits',
    },
    {
      key: 'RATE_LIMIT_PER_HOUR',
      value: input.perHour !== undefined ? String(input.perHour) : undefined,
      category: 'limits',
    },
    {
      key: 'RATE_LIMIT_PER_DAY',
      value: input.perDay !== undefined ? String(input.perDay) : undefined,
      category: 'limits',
    },
    {
      key: 'EMAIL_COST_PER_EMAIL',
      value: input.costPerEmail !== undefined ? String(input.costPerEmail) : undefined,
      category: 'limits',
    },
    { key: 'EMAIL_COST_CURRENCY', value: input.costCurrency?.toUpperCase(), category: 'limits' },
    { key: 'EMAIL_PROVIDER', value: input.activeProvider, category: 'provider' },
    { key: 'SMTP_HOST', value: input.smtpHost, category: 'provider' },
    {
      key: 'SMTP_PORT',
      value: input.smtpPort !== undefined ? String(input.smtpPort) : undefined,
      category: 'provider',
    },
    {
      key: 'SMTP_SECURE',
      value: input.smtpSecure !== undefined ? String(input.smtpSecure) : undefined,
      category: 'provider',
    },
    { key: 'SMTP_USER', value: input.smtpUser, category: 'provider', deleteWhenEmpty: true },
    { key: 'REST_API_BASE_URL', value: input.restApiBaseUrl, category: 'provider', deleteWhenEmpty: true },
    { key: 'AWS_REGION', value: input.awsRegion, category: 'provider' },
    { key: 'AWS_ACCESS_KEY_ID', value: input.awsAccessKeyId, category: 'provider', deleteWhenEmpty: true },
    {
      key: 'SES_CONFIGURATION_SET',
      value: input.sesConfigurationSet,
      category: 'provider',
      deleteWhenEmpty: true,
    },
    {
      key: 'MONTHLY_EMAIL_BUDGET',
      value:
        input.monthlyBudget === undefined
          ? undefined
          : input.monthlyBudget === null || input.monthlyBudget <= 0
            ? ''
            : String(input.monthlyBudget),
      category: 'analytics',
      deleteWhenEmpty: true,
    },
    {
      key: 'ALERT_COMPLAINT_RATE_PCT',
      value:
        input.maxComplaintRatePct !== undefined ? String(input.maxComplaintRatePct) : undefined,
      category: 'analytics',
    },
    {
      key: 'ALERT_BOUNCE_RATE_PCT',
      value: input.maxBounceRatePct !== undefined ? String(input.maxBounceRatePct) : undefined,
      category: 'analytics',
    },
    {
      key: 'ALERT_DELIVERY_RATE_PCT',
      value:
        input.minDeliveryRatePct !== undefined ? String(input.minDeliveryRatePct) : undefined,
      category: 'analytics',
    },
    {
      key: 'GEMINI_MODEL',
      value: input.geminiModel,
      category: 'ai',
    },
  ];

  // Encrypted secret fields: ignore masked sentinels (••••...), delete if explicitly cleared "", encrypt otherwise.
  const secretOps: Array<{ key: string; value: string | undefined; category: string }> = [
    { key: 'SMTP_PASS', value: input.smtpPass, category: 'provider' },
    { key: 'REST_API_KEY', value: input.restApiKey, category: 'provider' },
    { key: 'AWS_SECRET_ACCESS_KEY', value: input.awsSecretAccessKey, category: 'provider' },
    { key: 'GEMINI_API_KEY', value: input.geminiApiKey, category: 'ai' },
  ];

  for (const op of ops) {
    if (op.value === undefined) continue;
    if (op.deleteWhenEmpty && op.value === '') {
      await prisma.systemSetting.deleteMany({ where: { key: op.key } });
      continue;
    }
    await upsertSystemSettingValue(op.key, op.value, {
      category: op.category,
      userId,
    });
  }

  for (const sec of secretOps) {
    if (sec.value === undefined || isMaskedSecretSentinel(sec.value)) {
      continue;
    }
    if (sec.value.trim() === '') {
      await prisma.systemSetting.deleteMany({ where: { key: sec.key } });
      continue;
    }
    await upsertSystemSettingValue(sec.key, sec.value.trim(), {
      category: sec.category,
      encrypted: true,
      userId,
    });
  }

  invalidateSystemSettingsCache();
  return getAdminSettingsView();
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const brandThemeUpsertSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i, 'Slug can only contain letters, numbers, underscores, and hyphens'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional().default(''),
  primaryColor: z.string().trim().regex(HEX_COLOR_RE, 'Primary color must be a 6-digit hex color'),
  accentColor: z.string().trim().regex(HEX_COLOR_RE, 'Accent color must be a 6-digit hex color'),
  backgroundColor: z
    .string()
    .trim()
    .regex(HEX_COLOR_RE, 'Background color must be a 6-digit hex color'),
  surfaceColor: z.string().trim().regex(HEX_COLOR_RE, 'Surface color must be a 6-digit hex color'),
  textColor: z.string().trim().regex(HEX_COLOR_RE, 'Text color must be a 6-digit hex color'),
  isDark: z.boolean().optional().default(false),
  isDefault: z.boolean().optional().default(false),
});

export async function ensureBuiltinBrandThemes(): Promise<void> {
  for (const theme of BUILTIN_BRAND_THEMES) {
    await prisma.brandTheme.upsert({
      where: { slug: theme.slug },
      update: {
        isBuiltIn: true,
      },
      create: theme,
    });
  }
}

export async function listBrandThemes() {
  try {
    const existing = await prisma.brandTheme.findMany({
      orderBy: [{ isBuiltIn: 'desc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (existing.length === 0) {
      await ensureBuiltinBrandThemes();
      return prisma.brandTheme.findMany({
        orderBy: [{ isBuiltIn: 'desc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
      });
    }
    return existing;
  } catch {
    return BUILTIN_BRAND_THEMES.map((t, i) => ({
      id: `builtin-${i + 1}`,
      ...t,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    }));
  }
}

export async function upsertBrandTheme(rawBody: unknown, existingId?: string) {
  const input = brandThemeUpsertSchema.parse(rawBody ?? {});
  if (input.isDefault) {
    await prisma.brandTheme.updateMany({
      data: { isDefault: false },
    });
  }

  if (existingId) {
    const current = await prisma.brandTheme.findUnique({ where: { id: existingId } });
    if (!current) {
      throw new AppError(404, 'BRAND_THEME_NOT_FOUND', 'Brand theme not found');
    }
    return prisma.brandTheme.update({
      where: { id: existingId },
      data: {
        name: input.name,
        description: input.description || null,
        primaryColor: input.primaryColor,
        accentColor: input.accentColor,
        backgroundColor: input.backgroundColor,
        surfaceColor: input.surfaceColor,
        textColor: input.textColor,
        isDark: input.isDark,
        isDefault: input.isDefault,
      },
    });
  }

  const normalizedSlug = input.slug.toLowerCase();
  return prisma.brandTheme.upsert({
    where: { slug: normalizedSlug },
    update: {
      name: input.name,
      description: input.description || null,
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      backgroundColor: input.backgroundColor,
      surfaceColor: input.surfaceColor,
      textColor: input.textColor,
      isDark: input.isDark,
      isDefault: input.isDefault,
    },
    create: {
      slug: normalizedSlug,
      name: input.name,
      description: input.description || null,
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      backgroundColor: input.backgroundColor,
      surfaceColor: input.surfaceColor,
      textColor: input.textColor,
      isDark: input.isDark,
      isDefault: input.isDefault,
      isBuiltIn: false,
    },
  });
}

export async function deleteBrandTheme(id: string) {
  const existing = await prisma.brandTheme.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, 'BRAND_THEME_NOT_FOUND', 'Brand theme not found');
  }
  if (existing.isBuiltIn) {
    throw new AppError(400, 'BUILTIN_THEME_PROTECTED', 'Built-in Northwind brand themes cannot be deleted.');
  }
  await prisma.brandTheme.delete({ where: { id } });
}

export async function testProviderConnection(rawOverrides?: unknown) {
  assertNoForbiddenSettingKeys(rawOverrides);
  const overrides = rawOverrides ? adminSettingsUpdateSchema.parse(rawOverrides) : {};
  const baseEnv = await getEffectiveAppEnv();

  const resolveOverrideSecret = (val: string | undefined, fallback: string) => {
    if (val === undefined || isMaskedSecretSentinel(val)) return fallback;
    return val.trim();
  };

  const candidateEnv: AppEnv = {
    ...baseEnv,
    EMAIL_PROVIDER: overrides.activeProvider ?? baseEnv.EMAIL_PROVIDER,
    EMAIL_MODE: overrides.emailMode ?? baseEnv.EMAIL_MODE,
    SANDBOX_REDIRECT_EMAIL:
      overrides.sandboxRedirectEmail !== undefined
        ? overrides.sandboxRedirectEmail || undefined
        : baseEnv.SANDBOX_REDIRECT_EMAIL,
    SMTP_HOST: overrides.smtpHost ?? baseEnv.SMTP_HOST,
    SMTP_PORT: overrides.smtpPort ?? baseEnv.SMTP_PORT,
    SMTP_SECURE: overrides.smtpSecure ?? baseEnv.SMTP_SECURE,
    SMTP_USER: overrides.smtpUser !== undefined ? overrides.smtpUser : baseEnv.SMTP_USER,
    SMTP_PASS: resolveOverrideSecret(overrides.smtpPass, baseEnv.SMTP_PASS),
    REST_API_KEY: resolveOverrideSecret(overrides.restApiKey, baseEnv.REST_API_KEY),
    REST_API_BASE_URL:
      overrides.restApiBaseUrl !== undefined
        ? overrides.restApiBaseUrl || undefined
        : baseEnv.REST_API_BASE_URL,
    AWS_REGION: overrides.awsRegion ?? baseEnv.AWS_REGION,
    AWS_ACCESS_KEY_ID:
      overrides.awsAccessKeyId !== undefined ? overrides.awsAccessKeyId : baseEnv.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: resolveOverrideSecret(
      overrides.awsSecretAccessKey,
      baseEnv.AWS_SECRET_ACCESS_KEY
    ),
    SES_CONFIGURATION_SET:
      overrides.sesConfigurationSet !== undefined
        ? overrides.sesConfigurationSet || undefined
        : baseEnv.SES_CONFIGURATION_SET,
  };

  const { createEmailProvider } = await import('../providers/factory');
  const provider = createEmailProvider(candidateEnv, async () => candidateEnv.EMAIL_MODE);
  if (provider.verify) {
    await provider.verify();
  }

  return {
    ok: true,
    provider: candidateEnv.EMAIL_PROVIDER,
    message: `Connection verified successfully with ${candidateEnv.EMAIL_PROVIDER.toUpperCase()}.`,
  };
}

export async function testGeminiConnection(
  rawOverrides?: unknown,
  deps?: {
    createAiClient?: (apiKey: string) => {
      interactions: {
        create: (params: Record<string, unknown>) => Promise<{ output_text?: string }>;
      };
    };
  }
) {
  assertNoForbiddenSettingKeys(rawOverrides);
  const overrides = rawOverrides ? adminSettingsUpdateSchema.parse(rawOverrides) : {};
  const baseEnv = await getEffectiveAppEnv();

  const resolveOverrideSecret = (val: string | undefined, fallback: string) => {
    if (val === undefined || isMaskedSecretSentinel(val)) return fallback;
    return val.trim();
  };

  const apiKey = resolveOverrideSecret(overrides.geminiApiKey, baseEnv.GEMINI_API_KEY);
  const model = resolveGeminiModel(overrides.geminiModel ?? baseEnv.GEMINI_MODEL);

  if (!apiKey) {
    throw new AppError(
      400,
      'GEMINI_KEY_MISSING',
      'No Gemini API key provided or saved. Enter an API key or set GEMINI_API_KEY in .env.'
    );
  }

  const aiClient = deps?.createAiClient
    ? deps.createAiClient(apiKey)
    : (new GoogleGenAI({ apiKey }) as unknown as {
        interactions: {
          create: (params: Record<string, unknown>) => Promise<{ output_text?: string }>;
        };
      });

  let timeoutHandle: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error(`GEMINI_TEST_TIMEOUT_${model}`)), 15_000);
    });
    await Promise.race([
      aiClient.interactions.create({
        model,
        input: 'Reply with OK.',
        store: false,
        generation_config: {
          temperature: 0,
          max_output_tokens: 16,
          ...(model !== 'gemini-3.5-flash-lite' ? { thinking_level: 'low' } : {}),
        },
      }),
      timeoutPromise,
    ]);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new AppError(
      502,
      'GEMINI_CONNECTION_FAILED',
      `Gemini API test failed for ${model}: ${detail}`
    );
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }

  return {
    ok: true,
    model,
    message: `Gemini API key verified successfully using ${model}.`,
  };
}
