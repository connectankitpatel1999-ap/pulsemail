import { EmailProvider, ProviderError, SendEmailParams, SendResult } from './types';

export type RestVendor = 'brevo' | 'resend' | 'infobip';

export interface RestProviderConfig {
  vendor: RestVendor;
  apiKey: string;
  apiSecret?: string;
  baseUrl?: string;
  notifyUrl?: string;
  timeoutMs: number;
}

export class RestEmailProvider implements EmailProvider {
  public readonly name: string;
  private readonly vendor: RestVendor;
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly notifyUrl?: string;
  private readonly timeoutMs: number;

  constructor(config: RestProviderConfig) {
    if (!config.apiKey) {
      throw new Error(`REST_API_KEY is required when EMAIL_PROVIDER=${config.vendor}`);
    }
    this.vendor = config.vendor;
    this.name = config.vendor;
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs;
    if (config.notifyUrl && /^https?:\/\//i.test(config.notifyUrl)) {
      this.notifyUrl = config.notifyUrl;
    }

    if (config.vendor === 'infobip') {
      if (!config.baseUrl) {
        throw new Error(
          'REST_API_BASE_URL is required when EMAIL_PROVIDER=infobip (e.g. https://your-subdomain.api.infobip.com)'
        );
      }
      const trimmed = config.baseUrl.replace(/\/+$/, '');
      this.endpoint = trimmed.endsWith('/email/3/send') ? trimmed : `${trimmed}/email/3/send`;
    } else if (config.baseUrl) {
      this.endpoint = config.baseUrl;
    } else if (config.vendor === 'brevo') {
      this.endpoint = 'https://api.brevo.com/v3/smtp/email';
    } else {
      this.endpoint = 'https://api.resend.com/emails';
    }
  }

  async send(params: SendEmailParams): Promise<SendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const { headers, body } = this.buildRequest(params);
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });

      const responseText = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = responseText ? (JSON.parse(responseText) as Record<string, unknown>) : {};
      } catch {
        parsed = { raw: responseText };
      }

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        const detail = typeof parsed.message === 'string' ? parsed.message : responseText || response.statusText;
        throw new ProviderError(this.name, `${this.vendor.toUpperCase()} API ${response.status}: ${detail}`, {
          retryable,
          statusCode: response.status,
        });
      }

      const infobipMessages = Array.isArray(parsed.messages)
        ? (parsed.messages as Array<Record<string, unknown>>)
        : [];
      const messageId =
        this.vendor === 'brevo'
          ? String(parsed.messageId || '')
          : this.vendor === 'infobip'
          ? String(infobipMessages[0]?.messageId || parsed.bulkId || '')
          : String(parsed.id || '');

      return {
        provider: this.name,
        messageId: messageId || `${this.vendor}-${Date.now()}`,
        sandboxRerouted: false,
        raw: parsed,
      };
    } catch (err) {
      if (err instanceof ProviderError) {
        throw err;
      }
      const error = err as Error;
      const isAbort = error.name === 'AbortError';
      throw new ProviderError(
        this.name,
        isAbort
          ? `${this.vendor.toUpperCase()} request timed out after ${this.timeoutMs}ms`
          : `${this.vendor.toUpperCase()} network error: ${error.message}`,
        {
          retryable: true,
          cause: err,
        }
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async verify(): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      let checkUrl = '';
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.vendor === 'brevo') {
        checkUrl = 'https://api.brevo.com/v3/account';
        headers['api-key'] = this.apiKey;
      } else if (this.vendor === 'resend') {
        checkUrl = 'https://api.resend.com/domains';
        headers.Authorization = `Bearer ${this.apiKey}`;
      } else {
        const origin = new URL(this.endpoint).origin;
        checkUrl = `${origin}/email/1/reports?limit=1`;
        headers.Authorization = `App ${this.apiKey}`;
      }

      const response = await fetch(checkUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (!response.ok && response.status !== 404) {
        const text = await response.text().catch(() => '');
        throw new ProviderError(
          this.name,
          `${this.vendor.toUpperCase()} verification failed (${response.status}): ${text || response.statusText}`,
          { retryable: response.status >= 500, statusCode: response.status }
        );
      }
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProviderError(this.name, `${this.vendor.toUpperCase()} verify failed: ${msg}`, {
        retryable: true,
        cause: err,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private buildRequest(params: SendEmailParams): {
    headers: Record<string, string>;
    body: FormData | string;
  } {
    if (this.vendor === 'infobip') {
      const form = new FormData();
      form.set(
        'from',
        params.from.name ? `${params.from.name} <${params.from.email}>` : params.from.email
      );
      form.set('to', params.to.email);
      if (params.replyTo) {
        form.set('replyTo', params.replyTo);
      }
      form.set('subject', params.subject);
      form.set('html', params.html);
      form.set('text', params.text);
      params.attachments?.forEach((file) => {
        if (file.content) form.append('attachment', new Blob([file.content], { type: file.contentType || 'application/octet-stream' }), file.filename);
      });
      if (params.headers && Object.keys(params.headers).length > 0) {
        form.set('headers', JSON.stringify(params.headers));
      }
      form.set('track', 'true');
      form.set('trackOpens', 'true');
      form.set('trackClicks', 'true');
      form.set('intermediateReport', 'true');
      if (this.notifyUrl) {
        form.set('notifyUrl', this.notifyUrl);
        form.set('notifyContentType', 'application/json');
      }
      if (params.tags && Object.keys(params.tags).length > 0) {
        form.set('callbackData', JSON.stringify(params.tags));
      }
      return {
        headers: {
          Accept: 'application/json',
          Authorization: `App ${this.apiKey}`,
        },
        body: form,
      };
    }

    if (this.vendor === 'brevo') {
      return {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'api-key': this.apiKey,
        },
        body: JSON.stringify({
          sender: { name: params.from.name, email: params.from.email },
          to: [{ email: params.to.email, name: params.to.name }],
          ...(params.replyTo ? { replyTo: { email: params.replyTo } } : {}),
          subject: params.subject,
          htmlContent: params.html,
          textContent: params.text,
          ...(params.headers && Object.keys(params.headers).length > 0 ? { headers: params.headers } : {}),
          ...(params.attachments?.length ? { attachment: params.attachments.filter((f) => f.content).map((f) => ({ name: f.filename, content: f.content!.toString('base64') })) } : {}),
        }),
      };
    }

    return {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        from: params.from.name ? `${params.from.name} <${params.from.email}>` : params.from.email,
        to: [params.to.email],
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        subject: params.subject,
        html: params.html,
        text: params.text,
        ...(params.headers && Object.keys(params.headers).length > 0 ? { headers: params.headers } : {}),
        ...(params.attachments?.length ? { attachments: params.attachments.filter((f) => f.content).map((f) => ({ filename: f.filename, content: f.content!.toString('base64') })) } : {}),
      }),
    };
  }
}
