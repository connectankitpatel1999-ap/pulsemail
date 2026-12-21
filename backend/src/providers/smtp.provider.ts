import nodemailer, { Transporter } from 'nodemailer';
import { EmailProvider, ProviderError, SendEmailParams, SendResult } from './types';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  timeoutMs: number;
}

const TRANSIENT_SMTP_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ESOCKET']);

export class SmtpEmailProvider implements EmailProvider {
  public readonly name = 'smtp';
  private readonly transporter: Transporter;

  constructor(config: SmtpConfig) {
    const hasAuth = Boolean(config.user && config.pass);
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: hasAuth ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: config.timeoutMs,
      greetingTimeout: config.timeoutMs,
      socketTimeout: config.timeoutMs,
    });
  }

  async verify(): Promise<void> {
    await this.transporter.verify();
  }

  async send(params: SendEmailParams): Promise<SendResult> {
    try {
      const info = await this.transporter.sendMail({
        from: params.from.name ? `"${params.from.name}" <${params.from.email}>` : params.from.email,
        to: params.to.name ? `"${params.to.name}" <${params.to.email}>` : params.to.email,
        replyTo: params.replyTo,
        subject: params.subject,
        html: params.html,
        text: params.text,
        headers: params.headers,
        attachments: params.attachments?.map((file) => ({
          filename: file.filename,
          content: file.content,
          contentType: file.contentType,
        })),
      });

      return {
        provider: this.name,
        messageId: info.messageId || `smtp-${Date.now()}`,
        sandboxRerouted: false,
        raw: { accepted: info.accepted, response: info.response },
      };
    } catch (err) {
      const error = err as Error & { code?: string; responseCode?: number };
      const responseCode = error.responseCode;
      const isTransientCode = Boolean(error.code && TRANSIENT_SMTP_CODES.has(error.code));
      const isTransientSmtpStatus =
        typeof responseCode === 'number' && (responseCode >= 400 && responseCode < 500 || responseCode === 421);

      throw new ProviderError(this.name, `SMTP delivery failed: ${error.message}`, {
        retryable: isTransientCode || isTransientSmtpStatus,
        statusCode: responseCode,
        cause: err,
      });
    }
  }
}
