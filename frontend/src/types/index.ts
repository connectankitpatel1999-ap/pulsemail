export type UserRole = 'ADMIN' | 'MEMBER';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface HealthStatus {
  status: 'ok' | 'degraded';
  services: { database: string; redis: string };
  deliveryConfig: {
    emailMode: 'sandbox' | 'production';
    provider: 'smtp' | 'brevo' | 'resend' | 'infobip' | 'ses';
    fromEmail: string;
    sandboxRedirectConfigured: boolean;
    sandboxRedirectEmail?: string | null;
    costPerEmail?: number;
    currency?: string;
    rateLimits: {
      perSecond: number;
      perHour: number;
      perDay: number;
    };
  };
}

export interface Template {
  id: string;
  name: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  preheader?: string | null;
  attachments?: Array<{ filename: string; url: string; contentType?: string }>;
  variables: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RecipientList {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { contacts: number; campaigns?: number };
}

export interface Contact {
  id: string;
  listId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  customData: Record<string, string>;
  suppressedReason?: string | null;
  createdAt: string;
}

export type CampaignStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'SENDING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type SendStatus =
  | 'QUEUED'
  | 'SENT'
  | 'FAILED'
  | 'BOUNCED'
  | 'COMPLAINED'
  | 'SKIPPED';

export interface CampaignStats {
  QUEUED: number;
  SENT: number;
  FAILED: number;
  BOUNCED: number;
  COMPLAINED: number;
  SKIPPED: number;
  costPerEmail?: number;
  currency?: string;
  totalCost?: number;
  syncedMessages?: number;
}

export interface Campaign {
  id: string;
  name: string;
  subjectOverride: string | null;
  templateId: string;
  listId: string;
  status: CampaignStatus;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  totalRecipients: number;
  suppressedCount: number;
  createdAt: string;
  template: { id: string; name: string; subject: string };
  list: { id: string; name: string; _count: { contacts: number } };
  stats?: CampaignStats;
}

export interface SendLog {
  id: string;
  campaignId: string;
  recipientEmail: string;
  status: SendStatus;
  provider: string | null;
  providerMessageId: string | null;
  attempts: number;
  lastError: string | null;
  sandboxRerouted: boolean;
  sandboxTarget: string | null;
  sentAt: string | null;
  updatedAt: string;
  campaign?: { id: string; name: string };
}

export type SuppressionReason = 'HARD_BOUNCE' | 'SPAM_COMPLAINT' | 'UNSUBSCRIBE' | 'MANUAL';

export interface Suppression {
  id: string;
  email: string;
  reason: SuppressionReason;
  source: string | null;
  notes: string | null;
  createdAt: string;
}

export interface CsvPreviewResponse {
  headers: string[];
  suggestedMapping: {
    email: string;
    firstName?: string;
    lastName?: string;
    company?: string;
  };
  summary: {
    totalRows: number;
    validCount: number;
    duplicateCount: number;
    invalidCount: number;
  };
  previewContacts: Array<{
    email: string;
    firstName: string | null;
    lastName: string | null;
    company: string | null;
    customData: Record<string, string>;
  }>;
  invalidRows: Array<{ rowNumber: number; email: string; reason: string }>;
}

export type AutomationStatus =
  | 'RUNNING'
  | 'AWAITING_APPROVAL'
  | 'PENDING_APPROVAL'
  | 'DISPATCHING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface AutomationStepState {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'waiting_approval' | 'skipped' | 'cancelled';
  detail?: string;
  error?: string;
  attempts: number;
  updatedAt: string;
}

export interface AutomationRun {
  id: string;
  name: string;
  status: AutomationStatus;
  currentStep: string;
  completedSteps: string[];
  stepsState: AutomationStepState[];
  listId: string | null;
  templateId: string | null;
  campaignId: string | null;
  previewData?: {
    campaignName: string;
    templateName: string;
    sampleRecipient: string;
    rawSubject?: string;
    rawHtmlBody?: string;
    rawTextBody?: string;
    attachments?: Array<{ filename: string; url: string; contentType?: string }>;
    renderedSubject: string;
    renderedHtml: string;
    renderedText: string;
    totalContacts: number;
    suppressedCount: number;
    eligibleCount: number;
    emailMode: 'sandbox' | 'production';
    provider: string;
    sandboxTarget: string | null;
    estimatedCost: number;
    currency: string;
  } | null;
  summaryData?: {
    validation?: {
      totalRaw: number;
      validCount: number;
      duplicateCount: number;
      invalidCount: number;
      invalidSamples?: Array<{ source: string; value: string; reason: string }>;
      riskyCount?: number;
      disposableCount?: number;
      typoCount?: number;
      alreadySuppressedCount: number;
    };
    delivery?: Record<SendStatus, number>;
    failedItems?: Array<{ recipientEmail: string; status: string; lastError: string | null }>;
    sentSamples?: Array<{
      recipientEmail: string;
      providerMessageId: string | null;
      sandboxTarget: string | null;
      sentAt: string | null;
    }>;
    manualAttention?: string[];
  } | null;
  lastError: string | null;
  approvalRequestedAt?: string | null;
  approvalRequestedById?: string | null;
  approvalNote?: string | null;
  rejectedAt?: string | null;
  rejectedById?: string | null;
  rejectionReason?: string | null;
  approvedAt?: string | null;
  createdBy?: { id: string; name: string; email: string; role: UserRole } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SecretFieldMeta {
  configured: boolean;
  masked: string;
  source: 'database' | 'env' | 'unset';
}

export interface BrandThemeItem {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  isDark: boolean;
  isDefault: boolean;
  isBuiltIn: boolean;
}

export interface AdminSettingsData {
  sandbox: {
    emailMode: 'sandbox' | 'production';
    sandboxRedirectEmail: string;
    sources: {
      emailMode: string;
      sandboxRedirectEmail: string;
    };
  };
  senderAndLimits: {
    fromEmail: string;
    fromName: string;
    perSecond: number;
    perHour: number;
    perDay: number;
    costPerEmail: number;
    costCurrency: string;
  };
  provider: {
    activeProvider: 'smtp' | 'brevo' | 'resend' | 'infobip' | 'ses';
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPass: SecretFieldMeta;
    restApiKey: SecretFieldMeta;
    restApiBaseUrl: string;
    awsRegion: string;
    awsAccessKeyId: string;
    awsSecretAccessKey: SecretFieldMeta;
    sesConfigurationSet: string;
    sources: Record<string, string>;
  };
  brandThemes: BrandThemeItem[];
  analytics?: {
    monthlyBudget: number | null;
    maxComplaintRatePct: number;
    maxBounceRatePct: number;
    minDeliveryRatePct: number;
  };
  gemini?: {
    defaultModel: 'gemini-4-hydrogen' | 'gemini-3.8-flash' | 'gemini-3.5-flash-lite';
    apiKey: SecretFieldMeta;
    availableModels: string[];
    sources: {
      geminiModel: string;
      geminiApiKey: string;
    };
  };
  envOnlyKeys: string[];
}
