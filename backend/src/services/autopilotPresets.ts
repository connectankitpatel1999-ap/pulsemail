export interface SequenceTemplateStepPreset {
  type: 'EMAIL' | 'WAIT';
  templateRole?: string;
  waitHours: number;
  businessDaysOnly: boolean;
  replyInThread: boolean;
  label?: string;
}

export interface SequenceTemplatePreset {
  slug: string;
  name: string;
  description: string;
  isDefault: boolean;
  steps: SequenceTemplateStepPreset[];
}

export interface WarmupTemplatePreset {
  slug: string;
  name: string;
  description: string;
  isDefault: boolean;
  schedule: number[];
}

export const DEFAULT_SEQUENCE_TEMPLATES: SequenceTemplatePreset[] = [
  {
    slug: '3-touch-outbound',
    name: 'SaaS Cold Outbound (3-touch)',
    description:
      'Classic B2B outbound cadence: intro email, 3 business-day wait, follow-up, 5 business-day wait, and breakup note.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Initial Intro' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Follow-up #1' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Breakup Email' },
    ],
  },
  {
    slug: 'event-followup',
    name: 'Event Follow-up (2-touch)',
    description:
      'Fast two-step follow-up for webinar attendees or conference leads with a 2 business-day pause.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Thank-You & Recap' },
      { type: 'WAIT', waitHours: 48, businessDaysOnly: true, replyInThread: true, label: 'Wait 2 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Resource & Call Invite' },
    ],
  },
  {
    slug: 're-engagement',
    name: 'Re-engagement (4-touch)',
    description:
      'Gentle 4-touch win-back sequence spaced across business weeks to re-activate quiet prospects.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'What Changed Intro' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Case Study Proof' },
      { type: 'WAIT', waitHours: 96, businessDaysOnly: true, replyInThread: true, label: 'Wait 4 business days' },
      { type: 'EMAIL', templateRole: 'followup-2', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Quick Question' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Close the Loop' },
    ],
  },
  {
    slug: '5-touch-nurture',
    name: '5-Touch Nurture',
    description:
      'High-value relationship cadence blending value check-ins and gentle nudges over 3 weeks.',
    isDefault: true,
    steps: [
      { type: 'EMAIL', templateRole: 'initial', waitHours: 0, businessDaysOnly: true, replyInThread: false, label: 'Welcome & Value Hook' },
      { type: 'WAIT', waitHours: 48, businessDaysOnly: true, replyInThread: true, label: 'Wait 2 business days' },
      { type: 'EMAIL', templateRole: 'followup-1', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Playbook / Insight' },
      { type: 'WAIT', waitHours: 72, businessDaysOnly: true, replyInThread: true, label: 'Wait 3 business days' },
      { type: 'EMAIL', templateRole: 'followup-2', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Customer Story' },
      { type: 'WAIT', waitHours: 96, businessDaysOnly: true, replyInThread: true, label: 'Wait 4 business days' },
      { type: 'EMAIL', templateRole: 'followup-3', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Direct Offer' },
      { type: 'WAIT', waitHours: 120, businessDaysOnly: true, replyInThread: true, label: 'Wait 5 business days' },
      { type: 'EMAIL', templateRole: 'breakup', waitHours: 0, businessDaysOnly: true, replyInThread: true, label: 'Final Check-in' },
    ],
  },
];

export const DEFAULT_WARMUP_TEMPLATES: WarmupTemplatePreset[] = [
  {
    slug: 'conservative-14-day',
    name: 'Conservative (14-day)',
    description: 'Safest ramp for brand-new sending domains and fresh IPs starting at 10 emails/day.',
    isDefault: true,
    schedule: [10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 600, 700, 800],
  },
  {
    slug: 'standard-7-day',
    name: 'Standard (7-day)',
    description: 'Balanced 1-week ramp for warmed domains migrating to a new workspace or list.',
    isDefault: true,
    schedule: [50, 100, 200, 400, 800, 1200, 1500],
  },
  {
    slug: 'aggressive-4-day',
    name: 'Aggressive (4-day)',
    description: 'Fast ramp for established domains with existing positive sender reputation.',
    isDefault: true,
    schedule: [100, 300, 800, 1500],
  },
];
