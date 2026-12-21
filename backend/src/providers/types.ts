export interface EmailAddress {
  email: string;
  name?: string;
}

export interface SendEmailParams {
  from: EmailAddress;
  to: EmailAddress;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; url: string; contentType?: string; content?: Buffer }>;
  headers?: Record<string, string>;
  tags?: Record<string, string>;
}

export interface SendResult {
  provider: string;
  messageId: string;
  sandboxRerouted: boolean;
  sandboxTarget?: string;
  raw?: unknown;
}

export class ProviderError extends Error {
  public readonly provider: string;
  public readonly retryable: boolean;
  public readonly statusCode?: number;

  constructor(
    provider: string,
    message: string,
    options: { retryable: boolean; statusCode?: number; cause?: unknown }
  ) {
    super(message, { cause: options.cause });
    this.name = 'ProviderError';
    this.provider = provider;
    this.retryable = options.retryable;
    this.statusCode = options.statusCode;
  }
}

export interface EmailProvider {
  readonly name: string;
  send(params: SendEmailParams): Promise<SendResult>;
  verify?(): Promise<void>;
}
