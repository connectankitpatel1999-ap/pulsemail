import { GetAccountCommand, SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { EmailProvider, ProviderError, SendEmailParams, SendResult } from './types';

export interface SesProviderConfig {
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  configurationSetName?: string;
  timeoutMs: number;
}

export class SesEmailProvider implements EmailProvider {
  public readonly name = 'ses';
  private readonly client: SESv2Client;
  private readonly configurationSetName?: string;
  private readonly timeoutMs: number;

  constructor(config: SesProviderConfig) {
    this.client = new SESv2Client({
      region: config.region,
      ...(config.accessKeyId && config.secretAccessKey
        ? {
            credentials: {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            },
          }
        : {}),
      maxAttempts: 1, // Retries are managed centrally by BullMQ exponential backoff
    });
    this.configurationSetName = config.configurationSetName;
    this.timeoutMs = config.timeoutMs;
  }

  async send(params: SendEmailParams): Promise<SendResult> {
    const customHeaders = Object.entries(params.headers ?? {}).map(([Name, Value]) => ({
      Name,
      Value,
    }));

    const common = {
      FromEmailAddress: params.from.name
        ? `"${params.from.name}" <${params.from.email}>`
        : params.from.email,
      Destination: {
        ToAddresses: [params.to.email],
      },
      ...(params.replyTo ? { ReplyToAddresses: [params.replyTo] } : {}),
      ...(this.configurationSetName ? { ConfigurationSetName: this.configurationSetName } : {}),
    };
    const content = params.attachments?.length
      ? { Raw: { Data: Buffer.from(buildMimeMessage(params)) } }
      : { Simple: {
          Subject: { Data: params.subject, Charset: 'UTF-8' },
          Body: {
            Html: { Data: params.html, Charset: 'UTF-8' },
            Text: { Data: params.text, Charset: 'UTF-8' },
          },
          ...(customHeaders.length > 0 ? { Headers: customHeaders } : {}),
        } };
    const command = new SendEmailCommand({ ...common, Content: content });

    try {
      const result = await this.client.send(command, {
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      });

      return {
        provider: this.name,
        messageId: result.MessageId || `ses-${Date.now()}`,
        sandboxRerouted: false,
        raw: { messageId: result.MessageId },
      };
    } catch (err) {
      const error = err as Error & { $metadata?: { httpStatusCode?: number }; name?: string };
      const statusCode = error.$metadata?.httpStatusCode;
      const retryable =
        error.name === 'TimeoutError' ||
        error.name === 'AbortError' ||
        error.name === 'TooManyRequestsException' ||
        statusCode === 429 ||
        (typeof statusCode === 'number' && statusCode >= 500);

      throw new ProviderError(this.name, `AWS SES error: ${error.message}`, {
        retryable,
        statusCode,
        cause: err,
      });
    }
  }

  async verify(): Promise<void> {
    try {
      await this.client.send(new GetAccountCommand({}), {
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const error = err as Error & { $metadata?: { httpStatusCode?: number } };
      throw new ProviderError(this.name, `AWS SES verify failed: ${error.message}`, {
        retryable: false,
        statusCode: error.$metadata?.httpStatusCode,
        cause: err,
      });
    }
  }
}

export function buildMimeMessage(params: SendEmailParams): string {
  const boundary = `pulsemail_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const from = params.from.name ? `"${params.from.name}" <${params.from.email}>` : params.from.email;
  const lines = [
    `From: ${from}`, `To: ${params.to.email}`, `Subject: ${params.subject}`, 'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ...(params.replyTo ? [`Reply-To: ${params.replyTo}`] : []),
    ...Object.entries(params.headers ?? {}).map(([key, value]) => `${key}: ${value}`),
    '', `--${boundary}`, 'Content-Type: multipart/alternative; boundary="alt_' + boundary + '"', '',
    `--alt_${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', params.text,
    `--alt_${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', params.html,
    `--alt_${boundary}--`,
  ];
  for (const attachment of params.attachments ?? []) {
    if (!attachment.content) continue;
    const safeName = attachment.filename.replace(/[\r\n"\\]/g, '_');
    const encoded = attachment.content.toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
    lines.push(`--${boundary}`, `Content-Type: ${attachment.contentType || 'application/octet-stream'}; name="${safeName}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${safeName}"`, '', encoded);
  }
  lines.push(`--${boundary}--`, '');
  return lines.join('\r\n');
}
