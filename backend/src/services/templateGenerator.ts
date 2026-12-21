import { GoogleGenAI } from '@google/genai';
import {
  extractTemplateVariables,
  htmlToPlainText,
  UNSUBSCRIBE_PLACEHOLDER_RE,
} from './templateRenderer';
import {
  applyBrandSignatureToHtml,
  BrandSettingsData,
  DEFAULT_BRAND_SETTINGS,
  getBrandSettings,
} from './brandSettings';
import { sanitizeEmailHtml } from './htmlSanitizer';

export type TemplateCategory =
  | 'product_launch'
  | 'newsletter'
  | 'promotional_offer'
  | 'welcome_onboarding'
  | 'event_webinar'
  | 'outreach_pitch'
  | 'operational_notice'
  | 'thank_you'
  | 'reengagement'
  | 'feedback_survey';

export type TemplateTone =
  | 'friendly'
  | 'professional'
  | 'urgent'
  | 'minimal'
  | 'conversational'
  | 'executive'
  | 'bold_promo'
  | 'festive'
  | 'storytelling';

export type WritingStyle =
  | 'auto'
  | 'short_direct'
  | 'storytelling'
  | 'question_hook'
  | 'scannable_digest'
  | 'visual_flyer';

export type VisualTheme =
  | 'northwind_brand'
  | 'northwind_full_color'
  | 'northwind_dark'
  | 'clean_light'
  | 'minimal_inbox'
  | 'custom';

export type ConcreteEmailFormat =
  | 'announcement'
  | 'newsletter'
  | 'plain_letter'
  | 'promo_card'
  | 'event_invite'
  | 'minimal'
  | 'colored_showcase'
  | 'editorial_digest'
  | 'human_letter'
  | 'offer_voucher'
  | 'campaign_poster';

export type EmailFormat = 'auto' | ConcreteEmailFormat;

export const FREE_TIER_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
] as const;

export type FreeTierGeminiModel = (typeof FREE_TIER_GEMINI_MODELS)[number];

export const DEFAULT_FREE_TIER_GEMINI_MODEL: FreeTierGeminiModel = 'gemini-4-hydrogen';

const VALID_TEMPLATE_TONES = new Set<TemplateTone>([
  'friendly',
  'professional',
  'urgent',
  'minimal',
  'conversational',
  'executive',
  'bold_promo',
  'festive',
  'storytelling',
]);

export function resolveGeminiModel(requested?: string, envOverride?: string): string {
  const candidate = requested?.trim();
  if (candidate && /^[a-z0-9][a-z0-9._-]{1,64}$/i.test(candidate)) {
    return candidate;
  }
  const configured = (envOverride ?? process.env.GEMINI_MODEL)?.trim();
  if (configured && /^[a-z0-9][a-z0-9._-]{1,64}$/i.test(configured)) {
    return configured;
  }
  return DEFAULT_FREE_TIER_GEMINI_MODEL;
}

export interface GenerateTemplateInput {
  mode?: 'prompt' | 'wizard';
  prompt?: string;
  format?: EmailFormat;
  category?: TemplateCategory;
  tone?: TemplateTone;
  writingStyle?: WritingStyle;
  visualTheme?: VisualTheme;
  geminiModel?: string;
  brandName?: string;
  brandContext?: string;
  recipientContext?: string;
  accentColor?: string;
  templateName?: string;
  subject?: string;
  preheader?: string;
  headline?: string;
  bodyText?: string;
  bulletPoints?: string[];
  ctaLabel?: string;
  ctaUrl?: string;
  imageUrl?: string;
  signOff?: string;
  includePersonalization?: boolean;
  brandSettings?: BrandSettingsData;
  variationsCount?: number;
  variationHint?: string;
  liveProducts?: NorthwindProductItem[];
  baseTemplate?: {
    name: string;
    subject: string;
    htmlBody: string;
  };
}

export interface SemanticExtraction {
  audience?: string;
  topic: string;
  offer?: string;
  promoCode?: string;
  dateTime?: string;
  deadline?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  points: string[];
  paragraphs: string[];
}

export interface StyleDirectives {
  wantsColoredCanvas: boolean;
  wantsWebFormat: boolean;
  wantsShort: boolean;
  cleanedTopicPrompt: string;
  extractedHints: string[];
}

export interface NorthwindProductItem {
  title: string;
  url: string;
  description?: string;
}

const NORTHWIND_PRODUCTS_PAGE_URL = 'https://northwind-demo.com/products';
const NORTHWIND_CATALOG_CACHE_TTL_MS = 15 * 60 * 1000;

export const NORTHWIND_FALLBACK_CATALOG: NorthwindProductItem[] = [
  {
    title: 'Apparel & Wearables',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Custom-branded polo shirts, hoodies, and team jerseys with embroidery or screen printing.',
  },
  {
    title: 'Curated Welcome & Festive Kits',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Ready-to-ship employee onboarding kits, desk bundles, and festive corporate hampers.',
  },
  {
    title: 'Drinkware & Vacuum Flasks',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Logo-engraved stainless bottles, insulated travel tumblers, and ceramic office mugs.',
  },
  {
    title: 'Tech & Desk Accessories',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Custom power banks, wireless chargers, cable organizers, and laptop stands.',
  },
  {
    title: 'Bags & Travel Gear',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Corporate laptop backpacks, tech sleeves, duffel bags, and sustainable totes.',
  },
  {
    title: 'Stationery & Eco Packaging',
    url: NORTHWIND_PRODUCTS_PAGE_URL,
    description: 'Hardbound journals, metal pens, sticky notes, and FSC-certified custom gift boxes.',
  },
];

let cachedNorthwindCatalog: {
  expiresAt: number;
  products: NorthwindProductItem[];
  source: 'live' | 'fallback';
} | null = null;

export function resetNorthwindProductCacheForTests(): void {
  cachedNorthwindCatalog = null;
}

export function shouldFetchNorthwindCatalog(prompt: string, brandName: string): boolean {
  const combined = `${prompt} ${brandName}`.toLowerCase();
  if (/northwind-demo\.com/.test(combined)) return true;
  if (
    /\bnorthwind\b/.test(combined) &&
    /(?:products?|catalog|catalogue|merch|hamper|gifting|web\s*page|webpage|website|site|showcase|offering)/i.test(
      prompt
    )
  ) {
    return true;
  }
  return false;
}

function decodeHtmlEntitiesSimple(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractProductsFromNorthwindHtml(html: string): NorthwindProductItem[] {
  if (!html || html.trim().length < 40) return [];
  const ignored = new Set([
    'home',
    'about',
    'about us',
    'contact',
    'contact us',
    'products',
    'all products',
    'menu',
    'login',
    'sign in',
    'cart',
    'search',
    'privacy policy',
    'terms',
    'terms & conditions',
    'northwind',
    'northwind global',
  ]);
  const results: NorthwindProductItem[] = [];
  const seen = new Set<string>();

  const pushTitle = (rawTitle: string, url = NORTHWIND_PRODUCTS_PAGE_URL) => {
    const cleaned = decodeHtmlEntitiesSimple(rawTitle.replace(/<[^>]+>/g, ' '))
      .replace(/^[•\-|\s]+|[•\-|\s]+$/g, '')
      .trim();
    if (cleaned.length < 3 || cleaned.length > 72) return;
    if (/^(skip to|view all|load more|shop now|know more|read more|get a quote)/i.test(cleaned)) {
      return;
    }
    const key = cleaned.toLowerCase();
    if (ignored.has(key) || seen.has(key)) return;
    seen.add(key);
    results.push({ title: cleaned, url });
  };

  // Look for linked product cards first (<a href=".../product...">...</a>)
  const linkMatches = html.matchAll(
    /<a\b[^>]*href=["']([^"']*(?:product|catalog|categor|kit|gift|apparel|drinkware|tech|bag)[^"']*)["'][^>]*>([\s\S]{3,350}?)<\/a>/gi
  );
  for (const m of linkMatches) {
    const href = m[1].startsWith('http')
      ? m[1]
      : m[1].startsWith('/')
      ? `https://northwind-demo.com${m[1]}`
      : NORTHWIND_PRODUCTS_PAGE_URL;
    const inner = m[2];
    const headingMatch = inner.match(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>/i);
    pushTitle(headingMatch ? headingMatch[1] : inner, sanitizeHttpUrl(href) || NORTHWIND_PRODUCTS_PAGE_URL);
    if (results.length >= 8) break;
  }

  // Fallback to section / product card headings if link matches were sparse
  if (results.length < 4) {
    const headingMatches = html.matchAll(/<h[2-4]\b[^>]*>([\s\S]{3,160}?)<\/h[2-4]>/gi);
    for (const m of headingMatches) {
      pushTitle(m[1], NORTHWIND_PRODUCTS_PAGE_URL);
      if (results.length >= 8) break;
    }
  }

  return results;
}

export async function fetchNorthwindLiveProducts(
  fetchImpl?: typeof fetch
): Promise<{ products: NorthwindProductItem[]; source: 'live' | 'fallback' }> {
  if (cachedNorthwindCatalog && cachedNorthwindCatalog.expiresAt > Date.now()) {
    return { products: cachedNorthwindCatalog.products, source: cachedNorthwindCatalog.source };
  }

  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await doFetch(NORTHWIND_PRODUCTS_PAGE_URL, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'PulseMailTemplateAssistant/1.0 (+https://northwind-demo.com)',
        },
        signal: controller.signal,
      });
      if (response.ok) {
        const html = await response.text();
        const extracted = extractProductsFromNorthwindHtml(html);
        if (extracted.length >= 2) {
          cachedNorthwindCatalog = {
            expiresAt: Date.now() + NORTHWIND_CATALOG_CACHE_TTL_MS,
            products: extracted,
            source: 'live',
          };
          return { products: extracted, source: 'live' };
        }
      }
    } catch {
      // Fall back gracefully to verified Northwind catalog categories
    } finally {
      clearTimeout(timer);
    }
  }

  cachedNorthwindCatalog = {
    expiresAt: Date.now() + 5 * 60 * 1000,
    products: NORTHWIND_FALLBACK_CATALOG,
    source: 'fallback',
  };
  return { products: NORTHWIND_FALLBACK_CATALOG, source: 'fallback' };
}

function cleanUserPromptText(text: string): string {
  return text
    .replace(/\bcompnies\b/gi, 'companies')
    .replace(/\bcompnay\b/gi, 'company')
    .replace(/\bcompaines\b/gi, 'companies')
    .replace(/\bprodcuts\b/gi, 'products')
    .replace(/\bprodcut\b/gi, 'product')
    .replace(/\bprodcucts\b/gi, 'products')
    .replace(/\bofffering\b/gi, 'offering')
    .replace(/\bofferring\b/gi, 'offering')
    .replace(/\brecieve\b/gi, 'receive')
    .replace(/\s+,/g, ',')
    .replace(/\s+\./g, '.')
    .replace(/,\s*(?=[.!?\n]|$)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface GeneratedTemplateDraft {
  label?: string;
  angle?: string;
  name: string;
  subject: string;
  preheader?: string;
  htmlBody: string;
  textBody: string;
  variables: string[];
  detectedCategory: TemplateCategory;
  tone: TemplateTone;
  format: ConcreteEmailFormat;
  visualTheme?: VisualTheme;
  generatorMode: 'smart-semantic' | 'gemini-ai';
  modelUsed?: string;
  extracted?: {
    audience?: string;
    topic: string;
    offer?: string;
    promoCode?: string;
    dateTime?: string;
    ctaUrl?: string;
  };
}

export const NORTHWIND_DEFAULT_ACCENT = '#B84D0D';

export const NORTHWIND_BRAND_IDENTITY = `
Verified Brand Profile — Northwind Global LLP (https://northwind-demo.com/):
- Positioning: End-to-end B2B corporate gifting & custom merchandise partner across India ("Corporate gifting, executed end to end." / "We run the gifting. You take the credit.").
- Ethos: High-trust accountability ("We'd rather lose an order than your trust" / "You manage one relationship. We manage everything behind it.").
- Core Categories: Apparel & Wearables, Bags & Travel, Curated Kits, Drinkware, Gourmet & Packaging, Stationery & Desk, Tech & Accessories, Welcome Kits.
- Gifting Programmes: Employee Onboarding, Festive Gifting, Rewards & Recognition, Events & Conferences, Client & Partner Gifting, Institutional Programmes.
- Process: 01 Understand -> 02 Curate (first shortlist in 1 working day) -> 03 Customise -> 04 Execute -> 05 QC & Pack -> 06 Deliver.
- Proof Points (use only when genuinely relevant to corporate gifting): 30,000+ kits shipped in last 12 months, 12,000+ PIN codes reached, 22 delivery hubs across India, same-day dispatch in 40+ cities, 12+ enterprise & institutional clients.
- Real Northwind Visual Theme:
  * Backgrounds: Warm Ivory (#FFFDF9), Warm Cream (#FAF9F6), Soft Peach highlight fill (#FEF1E9), High-contrast Charcoal (#1A1A1A) / Near-Black (#111111).
  * Brand Accents: Burnt Orange (#B84D0D primary CTA), Bright Tangerine (#F36F21 editorial highlights/borders), Warm Copper Gradient (linear-gradient(115deg, #C9681E, #A94B0D, #C15D13)).
  * Typography: Display headings in 'Fraunces', Georgia, 'Times New Roman', serif (with italic burnt-orange #B84D0D or #F36F21 accent spans); body & UI in 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif.
  * Real Links: https://northwind-demo.com/products (Catalog), https://northwind-demo.com/ (Website), contact@northwind-demo.com.
`.trim();

const BRAND_EMAIL_ARCHETYPES = `
Real High-Performing Brand Email Design & Copy Patterns (structural inspiration — do NOT copy competitor names):
1. Visual Colored Theme / Editorial Showcase (AJIO Luxe / Snitch / Northwind Web Theme):
   - Full-width warm ivory (#FFFDF9) or rich burnt-orange gradient (#C9681E -> #A94B0D) / charcoal (#1A1A1A) containers built using email-safe <table> cells + inline CSS.
   - Confident 2-7 word subject line + intriguing 40-80 char inbox preheader. Zero generic "Hi {{first_name}}, Building high-converting..." intros.
   - Alternating full-color hero band, high-contrast typographic quote/stat strip, or 2-column capability cards via nested <table> grids.
2. Storytelling & Culture Lookbook (Comet Style):
   - Opens with a sharp philosophical/human 1-sentence hook. Short micro-sections with real voice, italicized quote or insight block, and clean inline discovery text links (no bulky boxes).
3. Scannable Data / Editorial Digest (Groww Digest Style):
   - Crisp masthead + date/edition label, zero greeting bloat, structured multi-row <table> metrics/highlights separated by 1px dashed borders (#d6d6d6 / #E6E2DC), concise 💡 insight callout, short factual paragraphs, clean footer without oversized buttons.
4. Offer / Voucher Spotlight Card (Paytm / Myntra / The Souled Store Style):
   - Punchy headline, centered/prominent dashed monospace voucher or key date box (#FEF1E9 / burnt-orange dashed border), and numbered 1-2-3 action steps or 2-column benefit comparison.
5. Concise 1-on-1 B2B Executive Note (Air India AIBIZ / Founder Note Style):
   - Looks like a real human email sent directly from an account lead: 45-95 words, opens with a sharp 3-6 word question or specific observation for {{company}}, zero decorative banners, zero bullet lists, zero heavy CTA buttons — just a natural inline link or direct reply question and a realistic human signature.
`.trim();

const BANNED_AI_CLICHES = [
  'shouldn\'t slow down',
  'building high-converting',
  'ultimate flexibility',
  'seamless',
  'elevate your',
  'game-changer',
  'in today\'s fast-paced world',
  'look no further',
  'delighted to announce',
  'we hope this email finds you well',
  'creation time: under 2 mins',
  'ai engine: powered by gemini',
  'built natively on northwind',
  'ensuring your brand always looks its absolute best',
];

const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  product_launch: 'Product Update & Launch',
  newsletter: 'Newsletter / Digest',
  promotional_offer: 'Promotional Offer',
  welcome_onboarding: 'Welcome & Onboarding',
  event_webinar: 'Event & Webinar Invite',
  outreach_pitch: 'Outreach & Pitch',
  operational_notice: 'Service & Account Notice',
  thank_you: 'Thank You Note',
  reengagement: 'Follow-Up & Check-In',
  feedback_survey: 'Feedback & Survey',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function sanitizeColor(color: string | undefined): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return NORTHWIND_DEFAULT_ACCENT;
}

function isNorthwindBrand(brandName: string): boolean {
  return /\bnorthwind\b/i.test(brandName);
}

function titleCaseFirst(str: string): string {
  const trimmed = str.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function ensureSentence(str: string): string {
  const trimmed = str.trim();
  if (!trimmed) return '';
  const capitalized = titleCaseFirst(trimmed);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

/**
 * Separates design/layout/theme meta-instructions ("whole email on coloured theme", "pick format from web")
 * from the actual message topic so styling instructions control HTML design instead of leaking into email copy.
 */
export function extractStyleDirectives(rawPrompt: string): StyleDirectives {
  const lines = rawPrompt
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const hints: string[] = [];
  const wantsColoredCanvas =
    /\b(?:colou?red\s+(?:image|theme|background|card|layout)|full[- ]?colou?r|northwind'?s?\s+theme|on\s+northwind\s+theme|vibrant\s+theme)\b/i.test(
      rawPrompt
    );
  const wantsWebFormat =
    /\b(?:pick\s+format\s+from\s+web|web\s+format|from\s+web|modern\s+web\s+layout)\b/i.test(
      rawPrompt
    );
  const wantsShort = /\b(?:ultra[- ]?short|very\s+short|brief\s+note|2\s*lines?|concise\s+note)\b/i.test(
    rawPrompt
  );
  const wantsWebProducts =
    /(?:pick|choose|pull|select|get|fetch)\s+(?:the\s+)?(?:products?|items?|catalog|catalogue)\s+from\s+(?:the\s+)?(?:northwind(?:\s+global)?\s+)?(?:web\s*page|website|site|northwind-demo\.com)/i.test(
      rawPrompt
    );

  if (wantsColoredCanvas) {
    hints.push('Use a rich colored full-bleed canvas/gradient theme with high-contrast text (pure HTML/CSS, zero raster image tags).');
  }
  if (wantsWebFormat || wantsWebProducts) {
    hints.push('Adopt real modern web promotional/editorial layouts (tables, hairline dividers, asymmetric hero, or product cards).');
  }
  if (wantsShort) {
    hints.push('Keep body concise and punchy (under 85 words).');
  }

  const keptLines: string[] = [];
  for (const line of lines) {
    const isPureDesignDirective =
      /^(?:whole\s+email\s+(?:should|must)\s+|pick\s+format\s+from\s+web|use\s+northwind'?s?\s+theme|colou?red\s+theme\s+only)/i.test(
        line
      );
    if (isPureDesignDirective) {
      hints.push(line);
      continue;
    }

    const stripped = cleanUserPromptText(
      line
        .replace(/\bwhole\s+email\s+(?:should|must)\s+(?:be\s+)?made\s+on\s+colou?red\s+(?:image|theme)[^.!?\n]*/gi, '')
        .replace(/\bpick\s+format\s+from\s+web\b/gi, '')
        .replace(/\bon\s+northwind'?s?\s+theme\b/gi, '')
        .replace(
          /,?\s*(?:\band\s+)?(?:pick|choose|pull|select|get|fetch)\s+(?:the\s+)?(?:products?|items?|catalog|catalogue)\s+from\s+(?:the\s+)?(?:northwind(?:\s+global)?\s+)?(?:web\s*page|website|site|northwind-demo\.com)\b[^.!?\n]*/gi,
          ''
        )
    );

    if (stripped.length >= 4) {
      keptLines.push(stripped);
    }
  }

  return {
    wantsColoredCanvas,
    wantsWebFormat: wantsWebFormat || wantsWebProducts,
    wantsShort,
    cleanedTopicPrompt: cleanUserPromptText(keptLines.join('\n').trim() || rawPrompt.trim()),
    extractedHints: Array.from(new Set(hints)),
  };
}

export function resolveVisualTheme(
  requested: VisualTheme | undefined,
  prompt: string,
  brandName: string
): VisualTheme {
  if (requested) return requested;
  const dir = extractStyleDirectives(prompt);
  if (dir.wantsColoredCanvas) return 'northwind_full_color';
  if (/\bdark\s+(?:mode|theme|background)\b/i.test(prompt)) return 'northwind_dark';
  if (/\b(?:minimal|plain\s+text|founder\s+note)\b/i.test(prompt)) return 'minimal_inbox';
  return isNorthwindBrand(brandName) ? 'northwind_brand' : 'clean_light';
}

/**
 * Sanitizes Gemini-generated HTML for XSS safety while keeping rich inline CSS,
 * tables, gradients, and brand styling intact. Enforces an unsubscribe link and
 * avoids broken invented <img> URLs when no image URL was explicitly supplied.
 */
export function sanitizeGeneratedEmailHtml(
  rawHtml: string,
  options: {
    brandName: string;
    accentColor: string;
    allowedImageUrl?: string;
    includePersonalization: boolean;
    footerBg?: string;
    footerTextColor?: string;
  }
): string {
  // Sanitize with sanitize-html (removes script/svg/math/iframe/form/on*/unsafe CSS & schemes)
  let html = sanitizeEmailHtml(rawHtml || '');

  // Remove any invented <img> tags unless they match an explicitly supplied imageUrl
  html = html.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    const srcMatch = String(attrs).match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const src = srcMatch?.[1]?.trim();
    if (options.allowedImageUrl && src === options.allowedImageUrl) {
      return full;
    }
    return '';
  });

  if (!options.includePersonalization) {
    html = html
      .replace(/\{\{\s*first_name\s*\}\}/gi, 'there')
      .replace(/\{\{\s*name\s*\}\}/gi, 'there')
      .replace(/\{\{\s*last_name\s*\}\}/gi, '')
      .replace(/\{\{\s*company(?:_name)?\s*\}\}/gi, 'your team');
  }

  if (!UNSUBSCRIBE_PLACEHOLDER_RE.test(html)) {
    const footerColor = options.footerTextColor || '#64748b';
    const footerSnippet = `<div style="max-width:600px;margin:20px auto 0;padding:14px 20px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;line-height:1.5;color:${footerColor};">Sent by ${escapeHtml(
      options.brandName
    )}. Prefer not to receive these emails? <a href="{{unsubscribe_url}}" style="color:${options.accentColor};text-decoration:underline;">Unsubscribe in one click</a>.</div>`;

    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${footerSnippet}\n</body>`);
    } else {
      html = `${html}\n${footerSnippet}`;
    }
  }

  if (!/<html[\s>]/i.test(html)) {
    html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#FFFDF9;">${html}</body></html>`;
  }

  return html;
}

export function inferCategoryFromPrompt(prompt: string): TemplateCategory {
  const text = prompt.toLowerCase();
  if (/(maintenance|downtime|outage|incident|scheduled server|policy update|terms update|service notice|security alert|password reset)/.test(text)) {
    return 'operational_notice';
  }
  if (/(thank you|thanks for|thank-you|post-demo|after demo|appreciate your time)/.test(text)) {
    return 'thank_you';
  }
  if (/(webinar|workshop|live session|meetup|conference|rsvp|register for|join our live)/.test(text)) {
    return 'event_webinar';
  }
  if (/(cold outreach|outreach|marketing email|sales email|pitch|pitching|walkthrough|book a demo|book a call|corporate.*gifting|to hr\b|for hr\b|for [a-z\s]+ owners|to [a-z\s]+ directors|to [a-z\s]+ managers)/.test(text)) {
    return 'outreach_pitch';
  }
  if (/(discount|%\s*off|coupon|promo code|special offer|limited-time offer|sale|deal|save\s+\d|code\s+[a-z0-9]+|trial expires|upgrade)/.test(text)) {
    return 'promotional_offer';
  }
  if (/(welcome|onboard|getting started|new user|signed up|account created)/.test(text)) {
    return 'welcome_onboarding';
  }
  if (/(newsletter|digest|roundup|weekly|monthly|recap)/.test(text)) {
    return 'newsletter';
  }
  if (/(feedback|survey|review|rating|nps|testimonial)/.test(text)) {
    return 'feedback_survey';
  }
  if (/(follow up|follow-up|check in|check-in|re-engage|haven't heard|inactive|remind )/.test(text)) {
    return 'reengagement';
  }
  return 'product_launch';
}

export function inferToneFromPrompt(prompt: string, category?: TemplateCategory): TemplateTone {
  const text = prompt.toLowerCase();
  if (/(urgent|last chance|ending soon|hurry|deadline|expires in|today only|48 hours|24 hours|final hours)/.test(text)) {
    return 'urgent';
  }
  if (category === 'operational_notice' || /(formal|executive|enterprise|professional|compliance|maintenance|notice|policy)/.test(text)) {
    return 'professional';
  }
  if (/(minimal|short|simple|clean|brief|plain text|no fluff)/.test(text)) {
    return 'minimal';
  }
  return 'friendly';
}

export function extractSemanticFacts(
  prompt: string,
  category: TemplateCategory,
  personalized = true
): SemanticExtraction {
  const raw = cleanUserPromptText(extractStyleDirectives(prompt).cleanedTopicPrompt || prompt.trim());

  // 1. Extract URL
  const urlMatch = raw.match(/https?:\/\/[^\s),;]+/i);
  const ctaUrl = urlMatch?.[0];

  // 2. Extract offer / pricing / free trial
  const offerMatches = raw.match(
    /(?:\b\d{1,3}%\s*(?:off|discount)?\b|\bfree\s+\d+[- ]day\s+[a-z]+\b|\b(?:₹|\$|€)\s?\d+(?:[.,]\d+)?(?:\s*\/\s*(?:mo|month|year|yr))?\b|\bfree\s+(?:demo|trial|walkthrough|audit|consultation)\b)/gi
  );
  const offer = offerMatches ? Array.from(new Set(offerMatches.map((m) => m.trim()))).join(' · ') : undefined;

  // 3. Extract promo / coupon code
  const codeMatch = raw.match(/(?:code|promo|coupon)\s*(?::|is)?\s*([A-Z0-9_-]{3,20})\b/i);
  const promoCode = codeMatch?.[1]?.toUpperCase();

  // 4. Extract date/time or deadline window
  const dateTimeMatch = raw.match(
    /(?:on\s+)?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?:,?\s+[A-Z][a-z]{2,8}\s+\d{1,2})?(?:\s+(?:from|at)\s+[\d:]+\s*(?:AM|PM)(?:\s*(?:to|-|–)\s*[\d:]+\s*(?:AM|PM))?(?:\s+[A-Z]{2,5})?)?|\b(?:in\s+\d+\s+(?:hours?|days?)|ending\s+(?:this\s+)?[A-Za-z]+|tomorrow\s+at\s+[\d:]+\s*(?:AM|PM)(?:\s+[A-Z]{2,5})?)\b/i
  );
  const dateTime = dateTimeMatch?.[0]?.trim();

  // 5. Extract target audience
  const audienceMatch = raw.match(
    /(?:(?:write|send|create|draft|make|compose)(?:\s+an?)?(?:\s+[a-z-]+){0,3}\s+(?:email|outreach|invite|note)\s+)?\b(?:to|for|aimed at|targeting)\s+([a-zA-Z][a-zA-Z0-9\s,&/-]{1,55}?)(?=\s+(?:about|pitching|for|on|covering|sharing|regarding|with|offering|that|who)\b|[.,;\n]|$)/i
  );
  let audience = audienceMatch?.[1]?.trim();
  if (
    audience &&
    (/(?:\b(?:am|pm|utc|ist|est|pst|gmt)\b|\d+\s*(?:hours?|days?|minutes?))/i.test(audience) ||
      /^(?:get|keep|start|save|upgrade|claim|learn|read|book|schedule|christmas|diwali|holiday|corporate|subject)\b/i.test(audience))
  ) {
    audience = undefined;
  }
  if (audience && /^(all customers|everyone|users|customers|subscribers)$/i.test(audience)) {
    audience = audience.toLowerCase();
  }

  // 6. Extract numbered or bulleted items explicitly written by the user
  const cleanedNoUrl = raw.replace(/https?:\/\/[^\s),;]+/gi, '').replace(/\b(?:link|url)\s*:\s*/gi, '').trim();

  const numberedItems = Array.from(
    cleanedNoUrl.matchAll(/(?:^|\s)(?:\d+[).]|[-*•])\s+([^\n\d*•]+?)(?=(?:\s+\d+[).]\s+|\n[-*•]\s+|$))/g)
  )
    .map((m) => m[1].trim().replace(/[.;]+$/, ''))
    .filter((s) => s.length >= 4);

  const proseBeforeList =
    numberedItems.length >= 2
      ? cleanedNoUrl.replace(/[:\s]+(?:\d+[).]|[-*•])\s+[\s\S]*$/, '').trim()
      : cleanedNoUrl;

  // 7. Extract topic by stripping leading command phrasing
  const firstClause = proseBeforeList.split(/[\n.!?;]+/)[0]?.trim() || proseBeforeList;
  let topic = firstClause
    .replace(
      /^(?:please\s+)?(?:write|create|generate|draft|make|send|compose)\s+(?:an?\s+)?(?:[a-z0-9-]+\s+){0,3}?(?:email|newsletter|invite|invitation|notice|reminder|message|template)\s*(?:to|for|about|on|regarding|subject)?\s*/i,
      ''
    )
    .replace(
      /^(?:cold\s+outreach|outreach|follow[- ]?up|thank[- ]?you|welcome|newsletter|announcement|invite|invitation|reminder)\s+(?:email\s+)?(?:to|for|about|on|regarding)?\s*/i,
      ''
    )
    .replace(/^(?:invite|notify|remind|welcome|thank|pitch)\s+(?:all\s+)?(?:[a-zA-Z0-9\s,-]{2,45}?\s+)?(?:about|on|for|that|to)\s+/i, '')
    .trim();

  if (audience && topic.toLowerCase().startsWith(audience.toLowerCase())) {
    topic = topic
      .slice(audience.length)
      .replace(/^\s*(?:about|pitching|for|covering|introducing|promoting|announcing|on|regarding|with|to)\s+/i, '')
      .trim();
  }
  topic = topic
    .replace(/^(?:pitching|covering|introducing|promoting|announcing|sharing|that|subject)\s+/i, '')
    .replace(/^(?:our|the|a|an)\s+/i, '')
    .replace(/\btheir\b/gi, 'your')
    .replace(/\bthey\s+will\b/gi, 'you will')
    .replace(/\bthey\b/gi, 'you')
    .trim();

  if (dateTime && topic.toLowerCase().includes(dateTime.toLowerCase())) {
    const idx = topic.toLowerCase().indexOf(dateTime.toLowerCase());
    const withoutDate = (topic.slice(0, idx) + topic.slice(idx + dateTime.length))
      .replace(/\s+(?:on|at|in|from)\s*$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (withoutDate.length >= 6) {
      topic = withoutDate;
    }
  }

  if (!topic || topic.length < 4) {
    topic = proseBeforeList.slice(0, 64);
  }
  if (topic.length > 60) {
    const clauseBreak = topic.slice(0, 60).replace(/\s+(?:and|unless|so|while|because)\b.*$/i, '').trim();
    topic = clauseBreak.length >= 16 ? clauseBreak : topic.slice(0, 60).replace(/\s+\S*$/, '');
  }

  // 8. Extract meaningful sentences & secondary highlight clauses
  const rawSentences = proseBeforeList
    .split(/(?:\r?\n|[.!?]+)+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  let points: string[] = [];
  if (numberedItems.length >= 2) {
    points = numberedItems.slice(0, 6);
  } else {
    const detailClauseMatch = cleanedNoUrl.match(
      /\b(?:highlight(?:ing)?|covering|includ(?:e|ing)|mention(?:ing)?|expect(?:ing)?|featuring|with)\s+([^.!?\n]+)/i
    );
    if (detailClauseMatch?.[1]) {
      const splitClauses = detailClauseMatch[1]
        .split(/,|;|\band\b/i)
        .map((c) => c.trim())
        .filter((c) => c.length >= 4 && !/^code\s+/i.test(c));
      if (splitClauses.length >= 2) {
        points = splitClauses.slice(0, 5).map(titleCaseFirst);
      }
    }
    if (points.length === 0 && rawSentences.length >= 3) {
      points = rawSentences.slice(1, 5).map(titleCaseFirst);
    }
  }

  const paragraphs: string[] = [];
  if (rawSentences.length > 0) {
    const lead = rewriteCommandSentence(rawSentences[0], category, audience, topic, personalized);
    if (lead) paragraphs.push(lead);
    for (const extra of rawSentences.slice(1)) {
      if (numberedItems.length >= 2 && /^\d+[).]/.test(extra)) continue;
      const rewritten = rewriteCommandSentence(extra, category, audience, topic, personalized);
      if (rewritten && !paragraphs.includes(rewritten)) {
        paragraphs.push(rewritten);
      }
    }
  }

  if (paragraphs.length === 1 && category === 'outreach_pitch' && /(gift|christmas|diwali|holiday|festive|swag|hamper|merch)/i.test(raw)) {
    paragraphs.push(
      'From custom branding and curation to QC, packing, and pan-India doorstep delivery across 12,000+ PIN codes, Northwind manages everything behind one relationship.'
    );
    if (points.length === 0) {
      points = [
        'Curated festive gift hampers shortlisted within 1 working day',
        'Custom company branding, artwork & packaging QC',
        'Multi-address doorstep delivery across 22 hubs nationwide',
      ];
    }
  }

  // 9. Infer accurate CTA label
  let ctaLabel: string | undefined;
  const lower = raw.toLowerCase();
  if (/walkthrough/.test(lower)) {
    const minMatch = lower.match(/\b(\d+[- ]min(?:ute)?)\s+walkthrough\b/);
    ctaLabel = minMatch ? `Book a ${titleCaseFirst(minMatch[1])} Walkthrough` : 'Book a Walkthrough';
  } else if (/(gift|hamper|swag|merch|christmas|festive)/.test(lower)) {
    ctaLabel = 'Explore Gifting Options';
  } else if (/(book|schedule)\s+(?:a\s+)?(?:demo|call|meeting)/.test(lower)) {
    ctaLabel = 'Schedule a Quick Call';
  } else if (/(webinar|register|rsvp|reserve|seat)/.test(lower)) {
    ctaLabel = 'Reserve Your Spot';
  } else if (/(upgrade|renew)/.test(lower)) {
    ctaLabel = promoCode ? `Upgrade with Code ${promoCode}` : 'Upgrade Now';
  } else if (/(\bclaim\b|\bdiscount\b|\bspecial\s+offer\b|\blimited[- ]time\s+offer\b|\bpromo\s*code\b|\b\d+%\s*off\b|%\s*off)/.test(lower)) {
    ctaLabel = promoCode ? `Claim Offer (${promoCode})` : 'Claim Offer Now';
  } else if (/(product|catalog|catalogue|collection|showcase|northwind)/.test(lower)) {
    ctaLabel = 'Browse Product Catalog';
  } else if (/(feedback|survey|rating|review)/.test(lower)) {
    ctaLabel = 'Share Quick Feedback';
  } else if (/(try|start|get started|onboard|import)/.test(lower)) {
    ctaLabel = 'Get Started';
  } else if (ctaUrl) {
    ctaLabel = 'Learn More';
  } else if (category !== 'operational_notice' && category !== 'thank_you') {
    ctaLabel = category === 'outreach_pitch' ? 'Request a Proposal' : 'Learn More';
  }

  return {
    audience,
    topic,
    offer,
    promoCode,
    dateTime,
    ctaLabel,
    ctaUrl,
    points,
    paragraphs,
  };
}

function rewriteCommandSentence(
  sentence: string,
  category: TemplateCategory,
  audience?: string,
  extractedTopic?: string,
  personalized = true
): string {
  let text = cleanUserPromptText(sentence);
  const audiencePhrase = audience
    ? personalized
      ? `${audience} teams at {{company}}`
      : `${audience}`
    : personalized
    ? 'teams like {{company}}'
    : 'your team';

  text = text
    .replace(
      /^(?:(?:please\s+)?(?:write|create|generate|draft|make|send|compose)\s+(?:an?\s+)?)?(?:[a-z0-9-]+\s+){0,3}?(?:email|newsletter|invite|invitation|notice|reminder|message|template|outreach)\s+(?:to|for)\s+[^.!?,]+?(?:\s+(?:about|pitching|for|covering|on|regarding|introducing)\s+)/i,
      () => {
        if (category === 'outreach_pitch') return `We work with ${audiencePhrase} on `;
        if (category === 'operational_notice') return 'Please note an upcoming update regarding ';
        if (category === 'promotional_offer') return `Here is a focused offer for ${audiencePhrase} on `;
        return 'Sharing a quick update on ';
      }
    )
    .replace(
      /^(?:please\s+)?(?:write|create|generate|draft|make|send|compose)\s+(?:an?\s+)?(?:[a-z0-9-]+\s+){0,3}?(?:email|newsletter|invite|invitation|notice|reminder|message|template)\s*(?:about|on|for|regarding|subject)?\s*/i,
      () =>
        category === 'outreach_pitch'
          ? `Here is how we support ${audiencePhrase} with `
          : 'Here is a closer look at '
    )
    .replace(/^notify\s+(?:all\s+)?(?:customers|users|everyone|teams?)\s+(?:about|of|regarding)\s+/i, 'We are writing to let you know about ')
    .replace(/^invite\s+(?:[a-zA-Z0-9\s,-]{2,40}?)\s+to\s+/i, 'You are invited to ')
    .replace(/^remind\s+(?:[a-zA-Z0-9\s,-]{2,40}?)\s+that\s+/i, 'Quick reminder: ')
    .replace(/^welcome\s+(?:new\s+)?(?:users|customers|members)\s*(?:and\s+guide\s+them\s+to)?\s*/i, 'Welcome aboard — here is how to ')
    .replace(/^offer\s+(?:a\s+)?/i, 'We have put together ')
    .replace(/\band\s+mention\s+/i, '— including ')
    .replace(/\bhighlight(?:ing)?\s+/i, 'Highlights: ')
    .replace(/\btheir\b/gi, 'your')
    .replace(/\bthey\s+will\b/gi, 'you will')
    .replace(/\bthey\b/gi, 'you')
    .trim();

  if (/^(?:write|create|generate|draft|make|compose)\s+/i.test(text) && extractedTopic) {
    text = `We wanted to connect with ${audiencePhrase} about ${extractedTopic}`;
  }

  if (audience && personalized && !text.toLowerCase().includes('{{company}}') && category === 'outreach_pitch' && !text.startsWith('We ')) {
    text = `Built for ${audience}: ${text}`;
  }

  return ensureSentence(cleanUserPromptText(text));
}

function buildSmartSubject(
  category: TemplateCategory,
  facts: SemanticExtraction,
  personalized: boolean,
  brandName: string
): string {
  const topicCap = titleCaseFirst(facts.topic);
  const companyTag = personalized ? ' for {{company}}' : '';

  switch (category) {
    case 'operational_notice':
      return facts.dateTime
        ? `${topicCap}: ${facts.dateTime}`
        : `Important notice: ${topicCap}`;
    case 'thank_you':
      return personalized
        ? `Thank you, {{first_name}} — following up on ${facts.topic}`
        : `Thank you from ${brandName}`;
    case 'event_webinar':
      return facts.dateTime
        ? `Invitation: ${topicCap} (${facts.dateTime})`
        : `You’re invited: ${topicCap}`;
    case 'promotional_offer': {
      const prefix = facts.offer ? `${facts.offer.toUpperCase()} — ` : '';
      const code = facts.promoCode ? ` (Code: ${facts.promoCode})` : '';
      return `${prefix}${topicCap}${code}`;
    }
    case 'outreach_pitch':
      return personalized
        ? `${facts.topic} for {{company}}?`
        : `${topicCap}${companyTag}`;
    case 'welcome_onboarding':
      return personalized
        ? `Welcome to ${brandName}, {{first_name}}`
        : `Welcome to ${brandName} — ${topicCap}`;
    case 'newsletter':
      return `${topicCap}${personalized ? ' — {{company}} edition' : ''}`;
    case 'feedback_survey':
      return personalized
        ? `{{first_name}}, quick question on ${facts.topic}`
        : `Quick feedback: ${topicCap}`;
    case 'reengagement':
      return facts.dateTime
        ? `Reminder: ${topicCap} (${facts.dateTime})`
        : `Following up on ${facts.topic}${companyTag}`;
    case 'product_launch':
    default:
      return `${topicCap}${companyTag}`;
  }
}

function buildSmartHeadline(
  category: TemplateCategory,
  facts: SemanticExtraction,
  personalized: boolean,
  brandName: string
): string {
  const topicCap = titleCaseFirst(facts.topic);
  switch (category) {
    case 'operational_notice':
      return topicCap;
    case 'thank_you':
      return personalized ? 'Thank you for your time, {{first_name}}' : 'Thank you for connecting with us';
    case 'event_webinar':
      return facts.audience
        ? `Live session for ${facts.audience}`
        : `Join us live: ${topicCap}`;
    case 'promotional_offer':
      return facts.offer ? `${facts.offer} — ${topicCap}` : topicCap;
    case 'welcome_onboarding':
      return personalized ? `Welcome to ${brandName}, {{first_name}}` : `Welcome to ${brandName}`;
    case 'outreach_pitch':
      return facts.audience
        ? `${topicCap} for ${facts.audience}`
        : personalized
        ? `${topicCap} for {{company}}`
        : topicCap;
    default:
      return topicCap;
  }
}

export function resolveEmailFormat(
  requested: EmailFormat | undefined,
  category: TemplateCategory,
  tone: TemplateTone,
  visualTheme?: VisualTheme
): ConcreteEmailFormat {
  if (requested && requested !== 'auto') {
    return requested;
  }
  if (visualTheme === 'northwind_full_color' || visualTheme === 'northwind_dark') {
    return 'colored_showcase';
  }
  if (tone === 'minimal' || category === 'thank_you') return 'minimal';
  switch (category) {
    case 'newsletter':
      return 'newsletter';
    case 'promotional_offer':
      return 'promo_card';
    case 'event_webinar':
      return 'event_invite';
    case 'outreach_pitch':
    case 'reengagement':
      return 'plain_letter';
    default:
      return 'announcement';
  }
}

function renderHtmlEnvelope(params: {
  brandName: string;
  accentColor: string;
  tone: TemplateTone;
  format: ConcreteEmailFormat;
  visualTheme: VisualTheme;
  headline: string;
  greeting: string;
  paragraphs: string[];
  bullets: string[];
  highlightCards: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  imageUrl?: string;
  signOff: string;
}): string {
  const {
    brandName,
    accentColor,
    format,
    visualTheme,
    headline,
    greeting,
    paragraphs,
    bullets,
    highlightCards,
    ctaLabel,
    ctaUrl,
    imageUrl,
    signOff,
  } = params;

  const isColoredCanvas =
    format === 'colored_showcase' ||
    format === 'campaign_poster' ||
    visualTheme === 'northwind_full_color';
  const isDarkTheme = visualTheme === 'northwind_dark';

  const imageHtml = imageUrl
    ? `<div style="margin: 0 0 20px;"><img src="${escapeHtml(
        imageUrl
      )}" alt="${escapeHtml(brandName)}" style="width: 100%; max-width: 552px; border-radius: 10px; display: block;" /></div>`
    : '';

  const highlightsHtml =
    highlightCards.length > 0
      ? `<div style="margin: 18px 0; padding: 14px 16px; background: #FEF1E9; border-left: 4px solid ${accentColor}; border-radius: 6px;">
          ${highlightCards
            .map(
              (item) =>
                `<div style="font-size: 13px; color: #334155; margin-bottom: 4px;"><strong style="color: #111111;">${escapeHtml(
                  item.label
                )}:</strong> ${escapeHtml(item.value)}</div>`
            )
            .join('')}
        </div>`
      : '';

  const paragraphsHtml = paragraphs
    .map(
      (p) =>
        `<p style="margin: 0 0 14px; font-size: 15px; line-height: 1.65; color: #334155;">${escapeHtml(p)}</p>`
    )
    .join('\n        ');

  const bulletsHtml =
    bullets.length > 0
      ? `<ul style="margin: 14px 0 18px; padding-left: 20px; color: #334155;">${bullets
          .map((item) => `<li style="margin-bottom: 8px;">${escapeHtml(item)}</li>`)
          .join('')}</ul>`
      : '';

  const signOffHtml = signOff.trim() ? escapeHtml(signOff.trim()).replace(/\r?\n/g, '<br/>') : '';
  const signOffBlock = (color: string) =>
    signOffHtml ? `<p style="margin: 22px 0 0; font-size: 14px; color: ${color};">${signOffHtml}</p>` : '';

  const unsubscribeFooter = `<hr style="border: none; border-top: 1px solid #E6E2DC; margin: 28px 0 16px;" />
        <p style="margin: 0; font-size: 12px; color: #707070;">
          Sent by ${escapeHtml(
            brandName
          )}. Prefer not to receive these emails? <a href="{{unsubscribe_url}}" style="color: ${accentColor};">Unsubscribe in one click</a>.
        </p>`;

  const ctaButton = (style: string) =>
    ctaLabel && ctaUrl
      ? `<div style="margin: 22px 0 18px;">
          <a href="${escapeHtml(ctaUrl)}" style="${style}">${escapeHtml(ctaLabel)}</a>
        </div>`
      : '';

  if (format === 'plain_letter' || format === 'human_letter') {
    const ctaHtml = ctaButton(
      `display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 18px; border-radius: 6px;`
    );
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 16px; background-color: #FFFDF9; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1e293b; line-height: 1.65;">
    <div style="max-width: 580px; margin: 0 auto; border-top: 3px solid ${accentColor}; padding-top: 20px;">
      <p style="margin: 0 0 6px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: ${accentColor}; font-weight: 700;">${escapeHtml(
        brandName
      )}</p>
      <h1 style="margin: 0 0 16px; font-family: 'Fraunces', Georgia, 'Times New Roman', serif; font-size: 22px; line-height: 1.35; color: #111111;">${escapeHtml(
        headline
      )}</h1>
      ${imageHtml}
      <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
      ${paragraphsHtml}
      ${highlightsHtml}
      ${bulletsHtml}
      ${ctaHtml}
      ${signOffBlock('#334155')}
      ${unsubscribeFooter}
    </div>
  </body>
</html>`;
  }

  if (format === 'newsletter' || format === 'editorial_digest') {
    const ctaHtml = ctaButton(
      `display: inline-block; border: 2px solid ${accentColor}; color: ${accentColor}; background: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 10px 20px; border-radius: 8px;`
    );
    const newsletterBullets =
      bullets.length > 0
        ? `<div style="margin: 18px 0; padding: 16px 18px; background: #FAF9F6; border: 1px dashed #D9D2C9; border-radius: 10px;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: ${accentColor}; margin-bottom: 10px;">Key Highlights</div>
            <ul style="margin: 0; padding-left: 18px; color: #334155;">${bullets
              .map((item) => `<li style="margin-bottom: 8px;">${escapeHtml(item)}</li>`)
              .join('')}</ul>
          </div>`
        : '';
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 12px; background-color: #FAF9F6; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.6;">
    <div style="max-width: 620px; margin: 0 auto; background: #FFFDF9; border: 1px solid #E6E2DC; border-radius: 14px; overflow: hidden;">
      <div style="padding: 20px 28px; border-bottom: 3px solid ${accentColor}; background: #1A1A1A; color: #FFFFFF;">
        <span style="font-size: 14px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase;">${escapeHtml(
          brandName
        )}</span>
        <span style="float: right; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #F36F21;">Newsletter Digest</span>
      </div>
      <div style="padding: 28px;">
        ${imageHtml}
        <h1 style="margin: 0 0 12px; font-family: 'Fraunces', Georgia, serif; font-size: 25px; line-height: 1.25; color: #111111;">${escapeHtml(
          headline
        )}</h1>
        <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
        ${paragraphsHtml}
        ${highlightsHtml}
        ${newsletterBullets}
        ${ctaHtml}
        ${signOffBlock('#555555')}
        ${unsubscribeFooter}
      </div>
    </div>
  </body>
</html>`;
  }

  if (format === 'promo_card' || format === 'offer_voucher') {
    const ctaHtml = ctaLabel && ctaUrl
      ? `<div style="margin: 24px 0 18px; text-align: center;">
          <a href="${escapeHtml(
            ctaUrl
          )}" style="display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 15px; padding: 14px 28px; border-radius: 999px;">${escapeHtml(
          ctaLabel
        )}</a>
        </div>`
      : '';
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 12px; background-color: #FAF9F6; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.6;">
    <div style="max-width: 600px; margin: 0 auto; background: #FFFDF9; border: 1px solid #E6E2DC; border-radius: 16px; overflow: hidden;">
      <div style="background: linear-gradient(110deg, #C9681E, ${accentColor}, #963D0A); padding: 28px 24px; text-align: center; color: #ffffff;">
        <div style="display: inline-block; background: rgba(255,255,255,0.2); padding: 4px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 10px;">${escapeHtml(
          brandName
        )} Special</div>
        <h1 style="margin: 0; font-family: 'Fraunces', Georgia, serif; font-size: 25px; line-height: 1.25; color: #ffffff;">${escapeHtml(
          headline
        )}</h1>
      </div>
      <div style="padding: 28px 24px;">
        ${imageHtml}
        <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
        ${paragraphsHtml}
        ${highlightsHtml}
        ${bulletsHtml}
        ${ctaHtml}
        ${signOffBlock('#555555')}
        ${unsubscribeFooter}
      </div>
    </div>
  </body>
</html>`;
  }

  if (format === 'event_invite') {
    const ctaHtml = ctaButton(
      `display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 13px 24px; border-radius: 8px;`
    );
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 12px; background-color: #FAF9F6; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.6;">
    <div style="max-width: 600px; margin: 0 auto; background: #FFFDF9; border: 1px solid #E6E2DC; border-radius: 14px; overflow: hidden;">
      <div style="background: #1A1A1A; padding: 22px 24px; border-bottom: 4px solid #F36F21;">
        <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #F36F21; margin-bottom: 6px;">${escapeHtml(
          brandName
        )} · Event Invitation</div>
        <h1 style="margin: 0; font-family: 'Fraunces', Georgia, serif; font-size: 22px; line-height: 1.3; color: #ffffff;">${escapeHtml(
          headline
        )}</h1>
      </div>
      <div style="padding: 26px 24px;">
        ${imageHtml}
        <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
        ${highlightsHtml}
        ${paragraphsHtml}
        ${bulletsHtml}
        ${ctaHtml}
        ${signOffBlock('#555555')}
        ${unsubscribeFooter}
      </div>
    </div>
  </body>
</html>`;
  }

  if (isColoredCanvas || isDarkTheme) {
    const outerBg = isDarkTheme ? '#111111' : accentColor;
    const heroBg = isDarkTheme
      ? 'linear-gradient(125deg, #1A1A1A, #2A1E17)'
      : `linear-gradient(115deg, #C9681E, ${accentColor}, #A94B0D)`;
    const ctaHtml = ctaLabel && ctaUrl
      ? `<div style="margin: 24px 0 18px;">
          <a href="${escapeHtml(
            ctaUrl
          )}" style="display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 13px 26px; border-radius: 8px;">${escapeHtml(
          ctaLabel
        )}</a>
        </div>`
      : '';
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 28px 14px; background: ${outerBg}; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.65;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 600px; margin: 0 auto; border-collapse: collapse; border-radius: 16px; overflow: hidden; box-shadow: 0 18px 40px rgba(0,0,0,0.18);">
      <tr>
        <td style="background: ${heroBg}; padding: 30px 28px; color: #FFFFFF;">
          <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #FEF1E9; margin-bottom: 10px;">${escapeHtml(
            brandName
          )}</div>
          <h1 style="margin: 0; font-family: 'Fraunces', Georgia, serif; font-size: 26px; line-height: 1.25; color: #FFFFFF;">${escapeHtml(
            headline
          )}</h1>
        </td>
      </tr>
      <tr>
        <td style="background: #FFFDF9; padding: 28px;">
          ${imageHtml}
          <p style="margin: 0 0 14px; font-size: 15px; color: #222222;">${escapeHtml(greeting)}</p>
          ${paragraphsHtml}
          ${highlightsHtml}
          ${bulletsHtml}
          ${ctaHtml}
          ${signOffBlock('#555555')}
          ${unsubscribeFooter}
        </td>
      </tr>
    </table>
  </body>
</html>`;
  }

  if (format === 'minimal') {
    const ctaHtml = ctaButton(
      `display: inline-block; background: #111111; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 11px 20px; border-radius: 8px;`
    );
    return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 12px; background-color: #FFFDF9; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.6;">
    <div style="max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #E6E2DC; border-radius: 12px; padding: 28px 24px;">
      ${imageHtml}
      <h1 style="margin: 0 0 14px; font-family: 'Fraunces', Georgia, serif; font-size: 21px; line-height: 1.3; color: #111111;">${escapeHtml(
        headline
      )}</h1>
      <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
      ${paragraphsHtml}
      ${highlightsHtml}
      ${bulletsHtml}
      ${ctaHtml}
      ${signOffBlock('#555555')}
      ${unsubscribeFooter}
    </div>
  </body>
</html>`;
  }

  // Modern Brand Card ('announcement' default)
  const ctaHtml = ctaButton(
    `display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 22px; border-radius: 8px;`
  );
  return `<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px 12px; background-color: #FAF9F6; font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111111; line-height: 1.6;">
    <div style="max-width: 600px; margin: 0 auto;">
      <div style="background: ${accentColor}; padding: 18px 24px; border-radius: 12px 12px 0 0;">
        <div style="font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #ffffff;">${escapeHtml(
          brandName
        )}</div>
      </div>
      <div style="background: #FFFDF9; border: 1px solid #E6E2DC; border-radius: 0 0 12px 12px; padding: 28px 24px;">
        ${imageHtml}
        <h1 style="margin: 0 0 14px; font-family: 'Fraunces', Georgia, serif; font-size: 23px; line-height: 1.3; color: #111111;">${escapeHtml(
          headline
        )}</h1>
        <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${escapeHtml(greeting)}</p>
        ${paragraphsHtml}
        ${highlightsHtml}
        ${bulletsHtml}
        ${ctaHtml}
        ${signOffBlock('#555555')}
        ${unsubscribeFooter}
      </div>
    </div>
  </body>
</html>`;
}

export function generateTemplateDraft(input: GenerateTemplateInput): GeneratedTemplateDraft {
  const promptText = (input.prompt || '').trim();
  const directives = extractStyleDirectives(promptText);
  const topicPrompt = directives.cleanedTopicPrompt;
  const brandSettings = input.brandSettings || DEFAULT_BRAND_SETTINGS;
  const brandName = (input.brandName || brandSettings.brandName || 'Northwind Global').trim();
  const accentColor = sanitizeColor(input.accentColor);
  const visualTheme = resolveVisualTheme(input.visualTheme, promptText, brandName);

  const detectedCategory =
    input.category ?? (topicPrompt ? inferCategoryFromPrompt(topicPrompt) : 'product_launch');
  const tone: TemplateTone =
    input.tone ?? (topicPrompt ? inferToneFromPrompt(topicPrompt, detectedCategory) : 'friendly');
  const format = resolveEmailFormat(input.format, detectedCategory, tone, visualTheme);

  const personalized = input.includePersonalization !== false;
  const facts = extractSemanticFacts(topicPrompt, detectedCategory, personalized);

  const templateName =
    (input.templateName || '').trim() ||
    `${CATEGORY_LABELS[detectedCategory]}: ${titleCaseFirst(facts.topic).slice(0, 46)}`;

  const subject =
    (input.subject || '').trim() ||
    buildSmartSubject(detectedCategory, facts, personalized, brandName);

  const headline =
    (input.headline || '').trim() ||
    buildSmartHeadline(detectedCategory, facts, personalized, brandName);

  const greeting =
    tone === 'professional' || tone === 'executive'
      ? personalized
        ? 'Hello {{first_name}},'
        : 'Hello,'
      : tone === 'urgent'
      ? personalized
        ? 'Hi {{first_name}},'
        : 'Quick heads up,'
      : personalized
      ? 'Hi {{first_name}},'
      : 'Hi there,';

  const paragraphs =
    input.bodyText && input.bodyText.trim().length > 0
      ? input.bodyText
          .trim()
          .split(/\r?\n\r?\n+/)
          .map((p) => p.trim())
          .filter(Boolean)
      : facts.paragraphs.length > 0
      ? facts.paragraphs
      : [`We wanted to share an update from ${brandName} on ${facts.topic}.`];

  const liveProductBullets =
    input.liveProducts && input.liveProducts.length > 0
      ? input.liveProducts
          .slice(0, 6)
          .map((p) => (p.description ? `${p.title} — ${p.description}` : p.title))
      : [];

  const bullets =
    input.bulletPoints && input.bulletPoints.length > 0
      ? input.bulletPoints.map((b) => b.trim()).filter(Boolean)
      : facts.points.length > 0
      ? facts.points
      : liveProductBullets;

  const highlightCards: Array<{ label: string; value: string }> = [];
  if (facts.dateTime) highlightCards.push({ label: 'Schedule / Timing', value: facts.dateTime });
  if (facts.offer) highlightCards.push({ label: 'Offer', value: facts.offer });
  if (facts.promoCode) highlightCards.push({ label: 'Promo Code', value: facts.promoCode });

  const ctaLabel = (input.ctaLabel || '').trim() || facts.ctaLabel;
  const defaultBrandUrl = isNorthwindBrand(brandName)
    ? 'https://northwind-demo.com/products'
    : 'https://example.com';
  const ctaUrl =
    sanitizeHttpUrl(input.ctaUrl) ||
    facts.ctaUrl ||
    (ctaLabel ? defaultBrandUrl : undefined);
  const safeImageUrl = sanitizeHttpUrl(input.imageUrl);
  // Omit inline <p> sign-off when applyBrandSignatureToHtml() renders the same brandSettings signature below
  const explicitSignOff = (input.signOff || '').trim();
  const signOff =
    explicitSignOff && explicitSignOff !== brandSettings.signatureText.trim()
      ? explicitSignOff
      : '';

  const rawHtml = renderHtmlEnvelope({
    brandName,
    accentColor,
    tone,
    format,
    visualTheme,
    headline,
    greeting,
    paragraphs,
    bullets,
    highlightCards,
    ctaLabel,
    ctaUrl,
    imageUrl: safeImageUrl,
    signOff,
  });

  const htmlBody = applyBrandSignatureToHtml(rawHtml, brandSettings);
  const textBody = htmlToPlainText(htmlBody);
  const variables = extractTemplateVariables(
    subject,
    input.preheader || '',
    htmlBody,
    textBody
  );

  return {
    label: 'Smart Draft',
    angle: 'Focused single layout',
    name: templateName,
    subject,
    preheader: input.preheader?.trim() || undefined,
    htmlBody,
    textBody,
    variables,
    detectedCategory,
    tone,
    format,
    visualTheme,
    generatorMode: 'smart-semantic',
    extracted: {
      audience: facts.audience,
      topic: facts.topic,
      offer: facts.offer,
      promoCode: facts.promoCode,
      dateTime: facts.dateTime,
      ctaUrl: facts.ctaUrl,
    },
  };
}

const VALID_CONCRETE_FORMATS: ConcreteEmailFormat[] = [
  'announcement',
  'newsletter',
  'plain_letter',
  'promo_card',
  'event_invite',
  'minimal',
  'colored_showcase',
  'editorial_digest',
  'human_letter',
  'offer_voucher',
  'campaign_poster',
];

function buildThemeGuide(theme: VisualTheme, brandName: string, accentColor: string): string {
  const northwindActive = isNorthwindBrand(brandName);
  switch (theme) {
    case 'northwind_full_color':
      return `Full-Bleed Colored Canvas Theme: outer email canvas in rich ${accentColor} / gradient (#C9681E -> ${accentColor} -> #963D0A) with crisp white headlines, warm ivory (#FFFDF9) inner content sections, soft peach (#FEF1E9) callouts, and ink-black (#111111) contrast.`;
    case 'northwind_dark':
      return `Dark Editorial Contrast Theme: deep charcoal (#111111 / #1A1A1A) outer & hero containers paired with burnt-orange (#F36F21 / ${accentColor}) highlights, italic serif accent phrases, and warm cream (#FAF9F6) reading blocks.`;
    case 'minimal_inbox':
      return `Human Inbox-Native Minimal Theme: clean warm-ivory (#FFFDF9) or white (#FFFFFF) canvas, no heavy header banner, single crisp accent rule (${accentColor}), conversational typography, subtle inline link instead of huge buttons.`;
    case 'clean_light':
      return `Clean Crisp Editorial Theme: soft off-white (#FAF9F6 / #F8FAFC) backdrop, white card container, subtle 1px border (#E6E2DC), crisp ${accentColor} accent headers and hairline dividers.`;
    case 'northwind_brand':
    default:
      return northwindActive
        ? `Real Northwind Global Theme: warm ivory (#FFFDF9) & cream (#FAF9F6) surfaces, bold burnt-orange (${accentColor} / #F36F21) accents & soft peach (#FEF1E9) highlight blocks, charcoal (#1A1A1A) framing, Fraunces serif display headings (with italic orange phrases) + Manrope sans body.`
        : `Branded Theme using primary color ${accentColor} on crisp light surfaces (#FFFDF9 / #FAF9F6) with dark charcoal (#111111) typography.`;
  }
}

function buildGeminiVariationPrompt(params: {
  input: GenerateTemplateInput;
  directives: StyleDirectives;
  resolvedTheme: VisualTheme;
  accentColor: string;
  brandName: string;
  count: number;
  personalized: boolean;
  liveProducts?: NorthwindProductItem[];
}): string {
  const {
    input,
    directives,
    resolvedTheme,
    accentColor,
    brandName,
    count,
    personalized,
    liveProducts,
  } = params;

  const northwindActive = isNorthwindBrand(brandName);
  const effectiveBrandContext =
    input.brandContext?.trim() || (northwindActive ? NORTHWIND_BRAND_IDENTITY : `Sender brand: ${brandName}`);

  const promptExtractedUrl = sanitizeHttpUrl(
    directives.cleanedTopicPrompt.match(/https?:\/\/[^\s<>"')\]]+/i)?.[0]
  );
  const ctaUrlHint =
    sanitizeHttpUrl(input.ctaUrl) ||
    promptExtractedUrl ||
    (northwindActive ? 'https://northwind-demo.com/products' : undefined);

  const requestedFormatText =
    input.format && input.format !== 'auto'
      ? `Primary requested layout format: "${input.format}". Vary secondary copy, section rhythm, and accent styling across the ${count} variations while respecting "${input.format}".`
      : count > 1
      ? `Choose ${count} GENUINELY DIFFERENT layout architectures from [colored_showcase, editorial_digest, human_letter, offer_voucher, campaign_poster, announcement, newsletter, promo_card, event_invite] so each variation looks, reads, and is structured completely differently.`
      : `Choose the single most natural format for the prompt and purpose.`;

  const variationAnglesInstruction =
    count === 1
      ? 'Return exactly 1 bespoke variation in `variations`.'
      : count === 2
      ? `Return exactly 2 DISTINCT variations in \`variations\`:
- Variation 1 ("Northwind Signature Visual"): Designed in the requested visual theme (${resolvedTheme}) — bold colored container/hero table, structured multi-section cards or highlights, and clear CTA.
- Variation 2 ("Editorial / Direct Pattern"): A genuinely different layout and voice (either an editorial web digest/spotlight or a crisp 1-on-1 human email) matched to the user's goal.`
      : `Return exactly ${count} DISTINCT variations in \`variations\`:
- Variation 1 ("Northwind Signature Visual"): Designed in the requested visual theme (${resolvedTheme}) — e.g. bold colored container/hero table, structured multi-section cards or process highlights, confident CTA.
- Variation 2 ("Editorial / Web Pattern"): Inspired by real high-performing brand newsletters/promos (Comet storytelling hook, Groww hairline dashed comparison table, AJIO edit grid, or Paytm coupon spotlight) matched to the prompt's real purpose.
- Variation 3 ("Direct Human Note"): Short, natural 1-on-1 personal email (45-95 words, zero bulky banners, zero bullet lists, question-led hook, real human sign-off like "— Team ${brandName}" or personal contact) that avoids sounding like a marketing blast.`;

  const wizardFields = [
    input.category ? `Category: ${input.category}` : '',
    input.templateName?.trim() ? `Template Name: ${input.templateName.trim()}` : '',
    input.subject?.trim() ? `Preferred Subject: ${input.subject.trim()}` : '',
    input.preheader?.trim() ? `Preferred Preheader: ${input.preheader.trim()}` : '',
    input.headline?.trim() ? `Preferred Headline: ${input.headline.trim()}` : '',
    input.bodyText?.trim() ? `Body Outline / Copy:\n${input.bodyText.trim()}` : '',
    input.bulletPoints && input.bulletPoints.length > 0
      ? `Key Bullet Points:\n${input.bulletPoints.map((b) => `- ${b.trim()}`).filter(Boolean).join('\n')}`
      : '',
    input.ctaLabel?.trim() ? `Preferred CTA Button Label: ${input.ctaLabel.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const wizardBlock = wizardFields ? `STRUCTURED EMAIL DETAILS (incorporate faithfully):\n${wizardFields}` : '';

  const liveCatalogBlock =
    liveProducts && liveProducts.length > 0
      ? `LIVE CATALOG ITEMS FROM ${NORTHWIND_PRODUCTS_PAGE_URL} (use real product/category names and link back to ${NORTHWIND_PRODUCTS_PAGE_URL}):\n${liveProducts
          .map((p) => `- ${p.title}${p.description ? `: ${p.description}` : ''} (${p.url})`)
          .join('\n')}`
      : '';

  const adaptTemplateBlock = input.baseTemplate
    ? `\nEXISTING TEMPLATE TO ADAPT / REWRITE:\nName: ${input.baseTemplate.name}\nSubject: ${input.baseTemplate.subject}\nHTML excerpt:\n${input.baseTemplate.htmlBody.slice(0, 3000)}\nRewrite and elevate this template for the user's goal & audience rather than repeating stale wording.\n`
    : '';

  return [
    `USER GOAL / TOPIC: ${directives.cleanedTopicPrompt}`,
    directives.extractedHints.length > 0
      ? `STYLING & DESIGN DIRECTIVES (apply to HTML/CSS design ONLY — NEVER mention these directives inside the email body or bullets): ${directives.extractedHints.join(' ')}`
      : '',
    wizardBlock,
    `SENDER BRAND: ${brandName}`,
    effectiveBrandContext,
    liveCatalogBlock,
    `VISUAL THEME DIRECTIVE: ${buildThemeGuide(resolvedTheme, brandName, accentColor)}`,
    input.tone ? `REQUESTED TONE: ${input.tone}` : 'TONE: Adapt tone naturally per variation so they do not sound alike.',
    input.writingStyle && input.writingStyle !== 'auto'
      ? `WRITING STYLE: ${input.writingStyle}`
      : 'WRITING STYLE: Vary rhythm and length intentionally across variations.',
    input.recipientContext ? `RECIPIENT / LIST CONTEXT: ${input.recipientContext}` : '',
    ctaUrlHint ? `PREFERRED CTA URL: ${ctaUrlHint}` : '',
    input.imageUrl ? `EXPLICIT IMAGE URL TO INCLUDE: ${input.imageUrl}` : 'IMAGES: Do NOT output any <img> tags, stock URLs, or generated image URLs — build visual richness purely with HTML <table> structure, inline CSS colors/gradients, badges, hairline borders, and typography.',
    personalized
      ? 'PERSONALIZATION: Use {{first_name}} and {{company}} (plus any custom recipient fields from RECIPIENT CONTEXT) ONLY where natural — e.g. editorial digests may skip greeting tokens altogether.'
      : 'PERSONALIZATION: Do not use {{first_name}} or {{company}} tokens.',
    requestedFormatText,
    variationAnglesInstruction,
    input.variationHint ? `EXTRA REMIX INSTRUCTION: ${input.variationHint}` : '',
    `SIGNATURE NOTE: A consistent verified "${input.brandSettings?.signatureText || 'Best Regards, Team Northwind Global'}" signature block with WhatsApp and contact links will be injected automatically above the unsubscribe footer. Do NOT invent fake phone numbers, fake email addresses, or duplicate sign-offs at the end of htmlBody.`,
    adaptTemplateBlock,
  ]
    .filter(Boolean)
    .join('\n\n');
}

const GEMINI_SYSTEM_INSTRUCTION = `
You write authentic, high-craft emails and complete responsive HTML email layouts (email-client-safe <table> + inline CSS).

STRICT RULES:
1. ZERO HARDCODED FILLER OR AI SLOP:
   - Never use clichés like: ${BANNED_AI_CLICHES.map((p) => `"${p}"`).join(', ')}.
   - Never invent fake stats or badges like "Creation Time: Under 2 Mins" or "AI Engine: Powered by Gemini".
   - Never leak styling instructions ("colored theme", "pick format from web", "write an email") into the email copy, subject, or bullets.
2. LANGUAGE MATCHING:
   - Write in the exact language requested or used by the user (e.g., English, Hindi, or Hinglish) across subject, preheader, headings, body copy, and CTA text.
3. COMPLETE BESPOKE HTML & NORTHWIND THEME FIDELITY:
   - Write full valid <!DOCTYPE html> email HTML using nested <table> layout + inline CSS so it renders cleanly in Gmail/Outlook/browsers.
   - Use genuinely distinct HTML structures across variations (never repeat one fixed paragraph->callout->bullets->pill-button skeleton).
   - Keep Northwind's visual palette coherent when branded for Northwind (#FFFDF9 warm ivory, #FAF9F6 cream, #FEF1E9 soft peach, #B84D0D burnt orange, #F36F21 bright tangerine, #1A1A1A charcoal).
   - Only include bullet lists, metric tables, coupon boxes, or buttons when they genuinely serve the message.
   - NEVER add fake <img> tags unless an explicit image URL was provided in the prompt. Use colored table bands, subtle gradients, dashed/solid hairline borders, badges, quote callouts, and Fraunces/Manrope typography for visual polish.
   - Include a tasteful footer link with href="{{unsubscribe_url}}" matching the variation's color theme.
4. NATURAL HUMAN COPY & SUBJECT LINES:
   - Subject lines should be 2-8 crisp words inspired by Comet, Groww Digest, Air India, Snitch, and AJIO (specific, intriguing, zero robotic "Quick question for {{first_name}} about...").
   - Preheaders must be 35-85 characters adding real intrigue rather than repeating the subject line.
   - Return ONLY valid JSON matching the requested schema (no markdown code fences).

${BRAND_EMAIL_ARCHETYPES}
`.trim();

function stripJsonCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/i, '')
    .trim();
}

/**
 * Uses @google/genai Interactions API directly with a single free-tier-compatible Gemini model
 * to generate 1–3 truly diverse HTML email variations tailored to Northwind's real identity/theme,
 * brand archetypes, and recipient context. Falls back cleanly only if Gemini is unavailable.
 */
export interface GeminiInteractionsClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<{ output_text?: string | null }>;
  };
}

export interface GenerateTemplateVariationsReport {
  variations: GeneratedTemplateDraft[];
  usedFallback: boolean;
  fallbackReason?: string;
  modelAttempted?: string;
  modelsTried: string[];
  catalogSource?: 'live' | 'fallback' | 'none';
}

function buildOfflineVariations(
  enrichedInput: GenerateTemplateInput,
  desiredCount: number
): GeneratedTemplateDraft[] {
  const primary = generateTemplateDraft(enrichedInput);
  if (desiredCount <= 1) {
    return [primary];
  }

  const brandName = (
    enrichedInput.brandName ||
    enrichedInput.brandSettings?.brandName ||
    'Northwind Global'
  ).trim();
  const topicCap = titleCaseFirst(primary.extracted?.topic || 'Product Showcase');

  const first: GeneratedTemplateDraft = {
    ...primary,
    label: 'Visual Brand Showcase',
    angle: 'Structured showcase with highlight cards',
  };

  const digestDraft = generateTemplateDraft({
    ...enrichedInput,
    format: 'newsletter',
    tone: 'professional',
    headline: enrichedInput.headline?.trim() || `${brandName}: ${topicCap} Digest`,
    subject: enrichedInput.subject?.trim() || `${topicCap} — ${brandName} Highlights`,
    preheader:
      enrichedInput.preheader?.trim() ||
      `Explore curated highlights and capabilities from ${brandName}`,
  });
  const second: GeneratedTemplateDraft = {
    ...digestDraft,
    label: 'Editorial Digest',
    angle: 'Scannable overview with structured items',
  };

  if (desiredCount === 2) {
    return [first, second];
  }

  const noteDraft = generateTemplateDraft({
    ...enrichedInput,
    format: 'plain_letter',
    tone: 'conversational',
    headline: enrichedInput.headline?.trim() || `Quick note regarding ${topicCap}`,
    subject: enrichedInput.subject?.trim() || `Quick note: ${topicCap}`,
    preheader:
      enrichedInput.preheader?.trim() ||
      `A brief overview of ${brandName} offerings`,
    bulletPoints: undefined,
  });
  const third: GeneratedTemplateDraft = {
    ...noteDraft,
    label: 'Direct Outreach Note',
    angle: 'Concise 1-on-1 message without heavy boxes',
  };

  return [first, second, third].slice(0, desiredCount);
}

export async function generateTemplateVariationsWithReport(
  input: GenerateTemplateInput,
  geminiApiKey?: string,
  deps?: {
    createAiClient?: (apiKey: string) => GeminiInteractionsClientLike;
    fetchImpl?: typeof fetch;
  }
): Promise<GenerateTemplateVariationsReport> {
  let brandSettings = input.brandSettings;
  if (!brandSettings) {
    try {
      brandSettings = await getBrandSettings();
    } catch {
      brandSettings = { ...DEFAULT_BRAND_SETTINGS };
    }
  }

  const desiredCount = Math.max(1, Math.min(3, input.variationsCount ?? 1));
  const brandName = (input.brandName || brandSettings.brandName || 'Northwind Global').trim();
  let liveProducts = input.liveProducts;
  let catalogSource: 'live' | 'fallback' | 'none' = liveProducts?.length ? 'live' : 'none';

  if (
    !liveProducts &&
    shouldFetchNorthwindCatalog(input.prompt || input.headline || '', brandName)
  ) {
    const catalog = await fetchNorthwindLiveProducts(deps?.fetchImpl);
    liveProducts = catalog.products;
    catalogSource = catalog.source;
  }

  const enrichedInput: GenerateTemplateInput = {
    ...input,
    brandSettings,
    brandName,
    liveProducts,
  };

  let cachedFallbacks: GeneratedTemplateDraft[] | undefined;
  const getOfflineFallbacks = (): GeneratedTemplateDraft[] => {
    if (!cachedFallbacks) {
      cachedFallbacks = buildOfflineVariations(enrichedInput, desiredCount);
    }
    return cachedFallbacks;
  };

  if (!geminiApiKey?.trim()) {
    return {
      variations: getOfflineFallbacks(),
      usedFallback: true,
      fallbackReason:
        'GEMINI_API_KEY is not configured in Admin Settings or server environment (.env). Showing offline smart drafts instead.',
      modelsTried: [],
      catalogSource,
    };
  }

  if (
    !enrichedInput.prompt?.trim() &&
    !enrichedInput.bodyText?.trim() &&
    !enrichedInput.baseTemplate
  ) {
    return {
      variations: getOfflineFallbacks(),
      usedFallback: true,
      fallbackReason: 'No prompt text provided for Gemini generation; showing offline smart draft.',
      modelsTried: [],
      catalogSource,
    };
  }

  const accentColor = sanitizeColor(enrichedInput.accentColor);
  const personalized = enrichedInput.includePersonalization !== false;
  const directives = extractStyleDirectives(
    enrichedInput.prompt || enrichedInput.headline || enrichedInput.baseTemplate?.subject || ''
  );
  const resolvedTheme = resolveVisualTheme(
    enrichedInput.visualTheme,
    enrichedInput.prompt || '',
    brandName
  );
  const safeImageUrl = sanitizeHttpUrl(enrichedInput.imageUrl);
  const primaryModel = resolveGeminiModel(enrichedInput.geminiModel);
  const candidateModels = [
    primaryModel,
    ...FREE_TIER_GEMINI_MODELS.filter((m) => m !== primaryModel),
  ];

  const userPrompt = buildGeminiVariationPrompt({
    input: enrichedInput,
    directives,
    resolvedTheme,
    accentColor,
    brandName,
    count: desiredCount,
    personalized,
    liveProducts,
  });

  const schema = {
    type: 'object',
    properties: {
      variations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            angle: { type: 'string' },
            name: { type: 'string' },
            format: { type: 'string' },
            tone: { type: 'string' },
            subject: { type: 'string' },
            preheader: { type: 'string' },
            htmlBody: { type: 'string' },
          },
          required: ['label', 'angle', 'name', 'format', 'tone', 'subject', 'preheader', 'htmlBody'],
        },
      },
    },
    required: ['variations'],
  };

  const aiClient: GeminiInteractionsClientLike = deps?.createAiClient
    ? deps.createAiClient(geminiApiKey.trim())
    : (new GoogleGenAI({ apiKey: geminiApiKey.trim() }) as unknown as GeminiInteractionsClientLike);

  const modelsTried: string[] = [];
  let lastError = 'Gemini returned no valid HTML variations.';
  const fallbackMeta = getOfflineFallbacks()[0];

  for (const attemptModel of candidateModels) {
    modelsTried.push(attemptModel);
    let rawJson: string | undefined;
    let timeoutHandle: NodeJS.Timeout | undefined;

    try {
      const timeoutMs = attemptModel === 'gemini-3.5-flash-lite' ? 30_000 : 45_000;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error(`GEMINI_TIMEOUT_${attemptModel}`)), timeoutMs);
      });
      const interaction = await Promise.race([
        aiClient.interactions.create({
          model: attemptModel,
          system_instruction: GEMINI_SYSTEM_INSTRUCTION,
          input: userPrompt,
          store: false,
          generation_config: {
            temperature: 0.9,
            max_output_tokens: 16384,
            ...(attemptModel !== 'gemini-3.5-flash-lite' ? { thinking_level: 'low' } : {}),
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
        }),
        timeoutPromise,
      ]);
      if (interaction.output_text) {
        rawJson = interaction.output_text;
      }

      if (!rawJson) {
        lastError = `Empty response from ${attemptModel}`;
        continue;
      }

      const parsed = JSON.parse(stripJsonCodeFences(rawJson)) as {
        variations?: Array<{
          label?: string;
          angle?: string;
          name?: string;
          format?: string;
          tone?: string;
          subject?: string;
          preheader?: string;
          htmlBody?: string;
        }>;
      };

      const items = Array.isArray(parsed.variations) ? parsed.variations : [];
      const results: GeneratedTemplateDraft[] = [];

      for (const item of items.slice(0, desiredCount)) {
        if (!item.subject?.trim() || !item.htmlBody?.trim()) continue;

        const sanitizedRaw = sanitizeGeneratedEmailHtml(item.htmlBody, {
          brandName,
          accentColor,
          allowedImageUrl: safeImageUrl,
          includePersonalization: personalized,
        });
        const sanitizedHtml = applyBrandSignatureToHtml(sanitizedRaw, brandSettings);

        const textBody = htmlToPlainText(sanitizedHtml);
        if (textBody.trim().length < 20) continue;

        const chosenFormat =
          input.format && input.format !== 'auto'
            ? (input.format as ConcreteEmailFormat)
            : item.format && VALID_CONCRETE_FORMATS.includes(item.format as ConcreteEmailFormat)
            ? (item.format as ConcreteEmailFormat)
            : fallbackMeta.format;

        const normalizedTone = item.tone?.trim() as TemplateTone | undefined;
        const chosenTone =
          normalizedTone && VALID_TEMPLATE_TONES.has(normalizedTone)
            ? normalizedTone
            : fallbackMeta.tone;
        const rawSubject = item.subject.trim().slice(0, 250);
        const subject = personalized
          ? rawSubject
          : rawSubject
              .replace(/\{\{\s*first_name\s*\}\}/gi, 'there')
              .replace(/\{\{\s*name\s*\}\}/gi, 'there')
              .replace(/\{\{\s*last_name\s*\}\}/gi, '')
              .replace(/\{\{\s*company(?:_name)?\s*\}\}/gi, brandName);
        const rawPreheader = item.preheader?.trim().slice(0, 250) || fallbackMeta.preheader || '';
        const preheader = personalized
          ? rawPreheader
          : rawPreheader
              .replace(/\{\{\s*first_name\s*\}\}/gi, 'there')
              .replace(/\{\{\s*name\s*\}\}/gi, 'there')
              .replace(/\{\{\s*last_name\s*\}\}/gi, '')
              .replace(/\{\{\s*company(?:_name)?\s*\}\}/gi, brandName);
        const variables = extractTemplateVariables(subject, preheader, sanitizedHtml, textBody);

        results.push({
          label: item.label?.trim().slice(0, 80) || `Option ${results.length + 1}`,
          angle: item.angle?.trim().slice(0, 160),
          name: (item.name || fallbackMeta.name).trim().slice(0, 120),
          subject,
          preheader: preheader || undefined,
          htmlBody: sanitizedHtml,
          textBody,
          variables,
          detectedCategory: fallbackMeta.detectedCategory,
          tone: chosenTone,
          format: chosenFormat,
          visualTheme: resolvedTheme,
          generatorMode: 'gemini-ai',
          modelUsed: attemptModel,
          extracted: fallbackMeta.extracted,
        });
      }

      if (results.length > 0) {
        return {
          variations: results,
          usedFallback: false,
          modelAttempted: primaryModel,
          modelsTried,
          catalogSource,
        };
      }
      lastError = `${attemptModel} returned no usable HTML variations`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[TemplateGenerator] Gemini attempt failed (${attemptModel}):`, lastError);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  return {
    variations: getOfflineFallbacks(),
    usedFallback: true,
    fallbackReason: `Gemini AI failed after trying ${modelsTried.join(', ')}: ${lastError}. Showing offline smart drafts.`,
    modelAttempted: primaryModel,
    modelsTried,
    catalogSource,
  };
}

export async function generateTemplateVariationsSmart(
  input: GenerateTemplateInput,
  geminiApiKey?: string,
  deps?: {
    createAiClient?: (apiKey: string) => GeminiInteractionsClientLike;
    fetchImpl?: typeof fetch;
  }
): Promise<GeneratedTemplateDraft[]> {
  const report = await generateTemplateVariationsWithReport(input, geminiApiKey, deps);
  return report.variations;
}

export async function generateTemplateDraftSmart(
  input: GenerateTemplateInput,
  geminiApiKey?: string
): Promise<GeneratedTemplateDraft> {
  const report = await generateTemplateVariationsWithReport(
    { ...input, variationsCount: 1 },
    geminiApiKey
  );
  return report.variations[0];
}
