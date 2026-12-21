export type EmailFormatOption =
  | 'auto'
  | 'colored_showcase'
  | 'editorial_digest'
  | 'human_letter'
  | 'offer_voucher'
  | 'campaign_poster'
  | 'announcement'
  | 'newsletter'
  | 'plain_letter'
  | 'promo_card'
  | 'event_invite'
  | 'minimal';

export type ToneOption =
  | ''
  | 'conversational'
  | 'executive'
  | 'bold_promo'
  | 'storytelling'
  | 'festive'
  | 'friendly'
  | 'professional'
  | 'urgent'
  | 'minimal';

export type WritingStyleOption =
  | 'auto'
  | 'short_direct'
  | 'storytelling'
  | 'question_hook'
  | 'scannable_digest'
  | 'visual_flyer';

export type VisualThemeOption =
  | 'northwind_brand'
  | 'northwind_full_color'
  | 'northwind_dark'
  | 'clean_light'
  | 'minimal_inbox'
  | 'custom';

export type GeminiModelOption =
  | 'gemini-4-hydrogen'
  | 'gemini-3.8-flash'
  | 'gemini-3.5-flash-lite';

export const GEMINI_MODELS: Array<{ value: GeminiModelOption; label: string; hint: string }> = [
  {
    value: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Free Tier · Default)',
    hint: 'Fast flagship Gemini 4 quality available on free tier',
  },
  {
    value: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Free Tier · Balanced)',
    hint: 'Strong structured HTML & copy reasoning on free tier',
  },
  {
    value: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Free Tier · Fastest)',
    hint: 'Lowest-latency lightweight generation on free tier',
  },
];

export const EMAIL_FORMATS: Array<{ value: EmailFormatOption; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto (Gemini Picks Best)', hint: 'Matches layout architecture to your goal & theme' },
  { value: 'colored_showcase', label: 'Northwind Colored Showcase', hint: 'Rich burnt-orange & ivory layered brand cards' },
  { value: 'editorial_digest', label: 'Editorial Digest (Groww Style)', hint: 'Crisp masthead, dashed hairline tables & insights' },
  { value: 'human_letter', label: 'Human 1-on-1 Note (AIBIZ Style)', hint: 'Concise founder/account email with zero fluff' },
  { value: 'offer_voucher', label: 'Offer / Voucher Card (Paytm Style)', hint: 'Prominent coupon/timeline box & clear steps' },
  { value: 'campaign_poster', label: 'Brand Story Poster (Comet / AJIO)', hint: 'High-contrast editorial hook & bold visual blocks' },
  { value: 'announcement', label: 'Modern Brand Card', hint: 'Structured header & clear product/programme story' },
  { value: 'newsletter', label: 'Newsletter Digest', hint: 'Scannable issue edition with highlights' },
  { value: 'plain_letter', label: 'Personal B2B Letter', hint: 'Inbox-native outreach without heavy graphics' },
  { value: 'promo_card', label: 'Promo Spotlight Card', hint: 'Centered hero banner + bold call to action' },
  { value: 'event_invite', label: 'Event / Webinar Invite', hint: 'Dark header contrast + schedule & RSVP details' },
  { value: 'minimal', label: 'Minimal Clean Note', hint: 'Light text-first update for operational notices' },
];

export const EMAIL_TONES: Array<{ value: ToneOption; label: string }> = [
  { value: '', label: 'Auto (Mix Across Variations)' },
  { value: 'conversational', label: 'Conversational & Warm' },
  { value: 'friendly', label: 'Warm & Friendly' },
  { value: 'executive', label: 'Executive & Direct' },
  { value: 'storytelling', label: 'Editorial Storytelling' },
  { value: 'bold_promo', label: 'Bold Promotional' },
  { value: 'festive', label: 'Warm Festive / Occasion' },
  { value: 'professional', label: 'Formal & Professional' },
  { value: 'urgent', label: 'Urgent / Time-Sensitive' },
  { value: 'minimal', label: 'Concise / Minimal' },
];

export const WRITING_STYLES: Array<{ value: WritingStyleOption; label: string }> = [
  { value: 'auto', label: 'Auto (Gemini Picks Rhythm)' },
  { value: 'short_direct', label: 'Short & Punchy (< 90 words)' },
  { value: 'question_hook', label: 'Question-Led Hook' },
  { value: 'storytelling', label: 'Storytelling / Narrative' },
  { value: 'scannable_digest', label: 'Scannable Tables & Highlights' },
  { value: 'visual_flyer', label: 'Visual Colored Web Campaign' },
];

export const VISUAL_THEMES: Array<{ value: VisualThemeOption; label: string; hint: string }> = [
  {
    value: 'northwind_brand',
    label: 'Northwind Brand Theme (Ivory & Burnt Orange)',
    hint: 'Warm ivory #FFFDF9, burnt orange #B84D0D/#F36F21 & charcoal accents',
  },
  {
    value: 'northwind_full_color',
    label: 'Northwind Full-Color Gradient Canvas',
    hint: 'Full-bleed colored Northwind backdrop with high-contrast ivory cards',
  },
  {
    value: 'northwind_dark',
    label: 'Northwind Dark Editorial (#111111 + Orange)',
    hint: 'High-contrast charcoal framing with bright tangerine highlights',
  },
  {
    value: 'clean_light',
    label: 'Clean Crisp Editorial Light',
    hint: 'Off-white canvas with refined 1px hairlines',
  },
  {
    value: 'minimal_inbox',
    label: 'Minimal Inbox Plain Look',
    hint: 'Looks like a genuine 1-on-1 email from your inbox',
  },
  {
    value: 'custom',
    label: 'Custom Accent Palette',
    hint: 'Applies your selected accent color across headers and buttons',
  },
];

export const ACCENT_PRESETS = [
  { label: 'Northwind Burnt Orange', value: '#B84D0D' },
  { label: 'Northwind Tangerine', value: '#F36F21' },
  { label: 'Northwind Charcoal', value: '#1A1A1A' },
  { label: 'Deep Teal', value: '#0f766e' },
  { label: 'Indigo', value: '#4338ca' },
];

export type AiPresetId = 'professional' | 'marketing' | 'personal' | 'announcement';

export interface AiTemplatePreset {
  id: AiPresetId;
  label: string;
  description: string;
  format: EmailFormatOption;
  tone: ToneOption;
  writingStyle: WritingStyleOption;
  visualTheme: VisualThemeOption;
  geminiModel: GeminiModelOption;
}

export const DEFAULT_GEMINI_MODEL: GeminiModelOption = 'gemini-4-hydrogen';

export const AI_TEMPLATE_PRESETS: AiTemplatePreset[] = [
  {
    id: 'professional',
    label: 'Professional',
    description: 'Executive editorial digest with clean light styling.',
    format: 'editorial_digest',
    tone: 'executive',
    writingStyle: 'scannable_digest',
    visualTheme: 'clean_light',
    geminiModel: DEFAULT_GEMINI_MODEL,
  },
  {
    id: 'marketing',
    label: 'Marketing',
    description: 'Bold promotional showcase styled in Northwind brand colors.',
    format: 'colored_showcase',
    tone: 'bold_promo',
    writingStyle: 'visual_flyer',
    visualTheme: 'northwind_brand',
    geminiModel: DEFAULT_GEMINI_MODEL,
  },
  {
    id: 'personal',
    label: 'Personal',
    description: 'Short, conversational 1-on-1 note with minimal inbox look.',
    format: 'human_letter',
    tone: 'conversational',
    writingStyle: 'short_direct',
    visualTheme: 'minimal_inbox',
    geminiModel: DEFAULT_GEMINI_MODEL,
  },
  {
    id: 'announcement',
    label: 'Announcement',
    description: 'Friendly storytelling card on a rich full-color canvas.',
    format: 'announcement',
    tone: 'friendly',
    writingStyle: 'storytelling',
    visualTheme: 'northwind_full_color',
    geminiModel: DEFAULT_GEMINI_MODEL,
  },
];

export function resolveAiPreset(presetId: AiPresetId): AiTemplatePreset {
  return AI_TEMPLATE_PRESETS.find((p) => p.id === presetId) ?? AI_TEMPLATE_PRESETS[0];
}
