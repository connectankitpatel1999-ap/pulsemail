import { AppEnv, env, isLocalSmtpConfig } from '../config/env';
import { getDeliveryPolicy } from '../services/deliveryPolicy';
import { getEffectiveAppEnv, onSystemSettingsInvalidated } from '../services/systemSettings';
import { RestEmailProvider } from './rest.provider';
import { SesEmailProvider } from './ses.provider';
import { SmtpEmailProvider } from './smtp.provider';
import { EmailProvider, ProviderError, SendEmailParams, SendResult } from './types';

/**
 * Wraps any EmailProvider to enforce hard sandbox isolation when EMAIL_MODE=sandbox.
 * - If SANDBOX_REDIRECT_EMAIL is configured, replaces the recipient address with it.
 * - On external providers without SANDBOX_REDIRECT_EMAIL, hard-fails with a non-retryable ProviderError.
 * - Always records original intended recipient in headers and subject prefix so
 *   developers can inspect who would have received the email in production.
 */
export class SandboxGuardProvider implements EmailProvider {
  public readonly name: string;

  constructor(
    private readonly inner: EmailProvider,
    private readonly modeOrGetter:
      | 'sandbox'
      | 'production'
      | (() => Promise<'sandbox' | 'production'>),
    private readonly redirectEmail?: string,
    private readonly allowLocalPassthrough = false
  ) {
    this.name = inner.name;
  }

  async verify(): Promise<void> {
    if (this.inner.verify) {
      await this.inner.verify();
    }
  }

  async send(params: SendEmailParams): Promise<SendResult> {
    const activeMode =
      typeof this.modeOrGetter === 'function' ? await this.modeOrGetter() : this.modeOrGetter;
    if (activeMode === 'production') {
      return this.inner.send(params);
    }

    if (!this.redirectEmail && !this.allowLocalPassthrough) {
      throw new ProviderError(
        this.inner.name,
        `Sandbox mode blocked for external provider "${this.inner.name}": SANDBOX_REDIRECT_EMAIL is not configured.`,
        { retryable: false, statusCode: 400 }
      );
    }

    const originalRecipient = params.to.email;
    const reroutedTo = this.redirectEmail || originalRecipient;
    const wasRedirected = Boolean(this.redirectEmail && this.redirectEmail !== originalRecipient);

    const sandboxParams: SendEmailParams = {
      ...params,
      to: {
        email: reroutedTo,
        name: wasRedirected ? `Sandbox (${originalRecipient})` : params.to.name,
      },
      subject: `[SANDBOX -> ${originalRecipient}] ${params.subject}`,
      headers: {
        ...(params.headers ?? {}),
        'X-Email-Mode': 'sandbox',
        'X-Original-To': originalRecipient,
      },
    };

    const result = await this.inner.send(sandboxParams);
    return {
      ...result,
      sandboxRerouted: true,
      sandboxTarget: reroutedTo,
    };
  }
}

export function buildInfobipNotifyUrl(config: AppEnv): string | undefined {
  const base = config.APP_BASE_URL?.replace(/\/+$/, '');
  if (!base) return undefined;
  try {
    const parsed = new URL(base);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname.endsWith('.local')
    ) {
      return undefined;
    }
    const url = new URL(`${base}/api/webhooks/email-events`);
    return url.toString();
  } catch {
    return undefined;
  }
}

export function createEmailProvider(
  config: AppEnv = env,
  modeResolver?: () => Promise<'sandbox' | 'production'>
): EmailProvider {
  let baseProvider: EmailProvider;

  switch (config.EMAIL_PROVIDER) {
    case 'smtp':
      baseProvider = new SmtpEmailProvider({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_SECURE,
        user: config.SMTP_USER,
        pass: config.SMTP_PASS,
        timeoutMs: config.EMAIL_TIMEOUT_MS,
      });
      break;
    case 'brevo':
    case 'resend':
    case 'infobip':
      baseProvider = new RestEmailProvider({
        vendor: config.EMAIL_PROVIDER,
        apiKey: config.REST_API_KEY,
        baseUrl: config.REST_API_BASE_URL,
        notifyUrl: config.EMAIL_PROVIDER === 'infobip' ? buildInfobipNotifyUrl(config) : undefined,
        timeoutMs: config.EMAIL_TIMEOUT_MS,
      });
      break;
    case 'ses':
      baseProvider = new SesEmailProvider({
        region: config.AWS_REGION,
        accessKeyId: config.AWS_ACCESS_KEY_ID,
        secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
        configurationSetName: config.SES_CONFIGURATION_SET,
        timeoutMs: config.EMAIL_TIMEOUT_MS,
      });
      break;
  }

  return new SandboxGuardProvider(
    baseProvider,
    modeResolver ?? config.EMAIL_MODE,
    config.SANDBOX_REDIRECT_EMAIL,
    isLocalSmtpConfig(config)
  );
}

let cachedProvider: EmailProvider | null = null;
let cachedRuntimeProvider: { key: string; provider: EmailProvider } | null = null;

export function invalidateEmailProviderCache(): void {
  cachedProvider = null;
  cachedRuntimeProvider = null;
}

onSystemSettingsInvalidated(() => {
  invalidateEmailProviderCache();
});

export function getEmailProvider(): EmailProvider {
  if (!cachedProvider) {
    cachedProvider = createEmailProvider(env, () =>
      getDeliveryPolicy().then((policy) => policy.emailMode)
    );
  }
  return cachedProvider;
}

export async function getRuntimeEmailProvider(): Promise<EmailProvider> {
  const effectiveEnv = await getEffectiveAppEnv();
  const key = JSON.stringify([
    effectiveEnv.EMAIL_PROVIDER,
    effectiveEnv.SANDBOX_REDIRECT_EMAIL || '',
    effectiveEnv.SMTP_HOST,
    effectiveEnv.SMTP_PORT,
    effectiveEnv.SMTP_SECURE,
    effectiveEnv.SMTP_USER,
    effectiveEnv.SMTP_PASS,
    effectiveEnv.REST_API_KEY,
    effectiveEnv.REST_API_BASE_URL || '',
    effectiveEnv.AWS_REGION,
    effectiveEnv.AWS_ACCESS_KEY_ID,
    effectiveEnv.AWS_SECRET_ACCESS_KEY,
    effectiveEnv.SES_CONFIGURATION_SET || '',
  ]);
  if (!cachedRuntimeProvider || cachedRuntimeProvider.key !== key) {
    cachedRuntimeProvider = {
      key,
      provider: createEmailProvider(effectiveEnv, () =>
        getDeliveryPolicy().then((policy) => policy.emailMode)
      ),
    };
  }
  return cachedRuntimeProvider.provider;
}
