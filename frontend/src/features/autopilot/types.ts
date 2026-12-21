export type WizardGoal = 'sequence' | 'warmup' | 'verify';

export interface SequenceStepDto {
  id: string;
  stepOrder: number;
  type: 'EMAIL' | 'WAIT';
  templateId?: string | null;
  waitHours?: number | null;
  businessDaysOnly?: boolean;
  subjectOverride?: string | null;
  replyInThread?: boolean;
  template?: { id: string; name: string; subject: string } | null;
}

export interface SequenceDto {
  id: string;
  name: string;
  description?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'ARCHIVED';
  pausedReason?: string | null;
  listId?: string | null;
  list?: { id: string; name: string } | null;
  steps: SequenceStepDto[];
  _count?: { enrollments: number };
  createdAt?: string;
}

export interface DraftStep {
  id: string;
  type: 'EMAIL' | 'WAIT';
  templateId: string;
  waitHours: number;
  businessDaysOnly: boolean;
  replyInThread: boolean;
  label?: string;
}

export interface SequenceTemplateStepPreset {
  type: 'EMAIL' | 'WAIT';
  templateRole?: string;
  waitHours: number;
  businessDaysOnly: boolean;
  replyInThread: boolean;
  label?: string;
}

export interface SequenceTemplatePresetDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  steps: SequenceTemplateStepPreset[];
}

export interface WarmupPlanDto {
  id: string;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'STOPPED_BY_BREAKER' | 'COMPLETED';
  currentDay: number;
  dailySentToday?: number;
  dailySchedule: number[];
  segmentOrder: string[];
  lastSliceDate?: string | null;
  pausedByBreaker?: boolean;
  breakerReason?: string | null;
  listId?: string;
  templateId?: string;
  list?: { id: string; name: string; _count?: { contacts: number } };
  template?: { id: string; name: string; subject: string };
}

export interface WarmupTemplatePresetDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  schedule: number[];
}

export interface BreakerStateDto {
  id: string;
  tripped: boolean;
  trippedAt?: string | null;
  reason?: string | null;
  bounceRate: number;
  complaintRate: number;
  providerBalance?: number | null;
  bounceThreshold?: number;
  complaintThreshold?: number;
  minBalanceThreshold?: number;
  windowHours?: number;
  resumedAt?: string | null;
}

export interface BreakerHealthDto {
  score: number;
  label: 'Excellent' | 'Good' | 'Watch' | 'Paused';
}

export interface BreakerMetricsDto {
  totalSent: number;
  bouncedCount: number;
  complaintCount: number;
  minSample: number;
  currency: string;
  lastTelemetrySyncAt?: string | null;
}

export interface BreakerHistoryPoint {
  date: string;
  totalSent: number;
  bouncedCount: number;
  complaintCount: number;
  bounceRate: number;
  complaintRate: number;
  healthScore: number;
}

export interface VerificationResultItem {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  outcome: 'verified_valid' | 'risky' | 'invalid';
  reason: string;
  provider: string;
}

export interface VerificationBatchDto {
  id: string;
  name: string;
  status: 'PENDING' | 'RUNNING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  eligibleListId?: string | null;
  quarantineListId?: string | null;
  totalCount: number;
  verifiedValidCount: number;
  riskyCount: number;
  invalidCount: number;
  externalProvider?: string | null;
  results?: VerificationResultItem[];
  lastError?: string | null;
  createdAt: string;
}

export interface InboundReplyDto {
  id: string;
  provider: string;
  fromEmail: string;
  toEmail?: string | null;
  subject: string;
  textBody: string;
  htmlBody?: string | null;
  classification: 'POSITIVE' | 'OOO' | 'UNSUBSCRIBE' | 'NEUTRAL';
  confidence?: number | null;
  suppressed: boolean;
  alerted: boolean;
  reviewedAt?: string | null;
  enrollmentId?: string | null;
  matchedCampaignId?: string | null;
  receivedAt: string;
}

export interface ThreadMessageItem {
  id: string;
  direction: 'outbound' | 'inbound';
  timestamp: string;
  fromEmail: string;
  toEmail: string | null;
  subject: string;
  textBody: string;
  htmlBody?: string | null;
  classification?: 'POSITIVE' | 'OOO' | 'UNSUBSCRIBE' | 'NEUTRAL';
  confidence?: number;
  status?: string;
  sourceLabel?: string;
  reviewedAt?: string | null;
}

export interface ReplyThreadResponse {
  reply: InboundReplyDto;
  enrollment: {
    id: string;
    status: string;
    sequenceName: string;
    contactName: string | null;
    company: string | null;
  } | null;
  messages: ThreadMessageItem[];
}

export interface WebhookInboxStatusDto {
  webhookSecretConfigured: boolean;
  imapConfigured: boolean;
  lastWebhookReplyAt: string | null;
  lastWebhookProvider: string | null;
  lastImapReplyAt: string | null;
  totalReplies: number;
  unreviewedOooCount: number;
  positiveCount: number;
}
