import { convert } from 'html-to-text';
import { AppError } from '../middleware/errorHandler';

const VARIABLE_REGEX =
  /\{\{\s*([a-zA-Z0-9_.-]+(?:\s+[a-zA-Z0-9_.-]+)*)\s*(?:\|([^}]*))?\s*\}\}|\{\$([a-zA-Z0-9_.-]+)\}/g;
const RESERVED_VARIABLES = new Set(['unsubscribe_url', 'unsubscribe']);
export const UNSUBSCRIBE_PLACEHOLDER_RE =
  /\{\{\s*(?:unsubscribe_url|unsubscribe)\s*(?:\|[^}]*)?\}\}|\{\$(?:unsubscribe|unsubscribe_url)\}/i;
const HIDDEN_PREHEADER_DIV_RE =
  /<div\b[^>]*(?:data-preheader=["']?1["']?|style=["'][^"']*(?:display\s*:\s*none|max-height\s*:\s*0[^0-9]*opacity\s*:\s*0)[^"']*["'])[^>]*>[\s\S]*?<\/div>/gi;

const TIER4_FALLBACK_KEYS_SYMBOL = Symbol('TIER4_FALLBACK_KEYS');

export function normalizeVariableKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export const DEFAULT_MISSING_VAR_FALLBACKS: Record<string, string> = {
  first_name: 'there',
  firstname: 'there',
  name: 'there',
  full_name: 'there',
  fullname: 'there',
  recipient_name: 'there',
  company: 'your company',
  company_name: 'your company',
  companyname: 'your company',
};

const AUTO_UNSUB_FOOTER_HTML =
  '<div data-auto-unsubscribe="1" style="margin:28px auto 0;padding:16px 12px 0;border-top:1px solid #e2e8f0;text-align:center;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Arial,sans-serif;font-size:12px;line-height:1.5;color:#64748b;">Don\'t want to receive these emails? <a href="{{unsubscribe_url}}" style="color:#0f766e;text-decoration:underline;">Unsubscribe in one click</a>.</div>';
const AUTO_UNSUB_FOOTER_TEXT = '\n\n---\nUnsubscribe in one click: {{unsubscribe_url}}';

const REPLACE_WITH_RE = /\bREPLACE_WITH_[A-Z0-9_]+\b/g;
const PHRASE_BRACKET_RE = /\[(?:your|insert|enter|add|placeholder|replace|tbd|todo)\b[^\]]*\]/gi;
const CAPS_BRACKET_RE = /\[[A-Z][A-Z0-9_ -]{2,40}\]/g;
const GENERIC_BRACKET_RE = /\[[A-Za-z][A-Za-z0-9 _.'"-]{1,60}\]/g;
const URL_BRACKET_RE = /^\[(?:https?:\/\/|mailto:|tel:|\/\/)/i;

export function stripHiddenPreheaderHtml(html: string): string {
  return html.replace(HIDDEN_PREHEADER_DIV_RE, '');
}

export function extractTemplateVariables(...parts: string[]): string[] {
  const found = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    let match: RegExpExecArray | null;
    const regex = new RegExp(VARIABLE_REGEX.source, 'g');
    while ((match = regex.exec(part)) !== null) {
      const key = (match[1] || match[3] || '').trim();
      if (key && !RESERVED_VARIABLES.has(normalizeVariableKey(key))) {
        found.add(key);
      }
    }
  }
  return Array.from(found).sort();
}

export interface PlaceholderCheckInput {
  subject?: string | null;
  htmlBody?: string | null;
  textBody?: string | null;
  preheader?: string | null;
}

export function findUnresolvedPlaceholders(
  firstOrObj?: string | null | PlaceholderCheckInput,
  ...rest: Array<string | null | undefined>
): string[] {
  const found = new Set<string>();
  const collect = (value: string) => {
    for (const re of [REPLACE_WITH_RE, PHRASE_BRACKET_RE, CAPS_BRACKET_RE, GENERIC_BRACKET_RE]) {
      re.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(value)) !== null) {
        if (/^\[SANDBOX\s*->/i.test(match[0])) continue;
        if (URL_BRACKET_RE.test(match[0])) continue;
        found.add(match[0]);
      }
    }
  };

  const inspectHtml = (html: string) => {
    const stripped = html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
    const visibleText = convert(stripHiddenPreheaderHtml(stripped), {
      wordwrap: 80,
      selectors: [
        { selector: 'h1', options: { uppercase: false } },
        { selector: 'h2', options: { uppercase: false } },
        { selector: 'h3', options: { uppercase: false } },
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'img', format: 'skip' },
      ],
    }).trim();
    collect(visibleText);

    const attrRe = /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRe.exec(stripped)) !== null) {
      collect(attrMatch[1]);
    }
  };

  if (firstOrObj && typeof firstOrObj === 'object') {
    if (firstOrObj.subject) collect(firstOrObj.subject);
    if (firstOrObj.preheader) collect(firstOrObj.preheader);
    if (firstOrObj.textBody) collect(firstOrObj.textBody);
    if (firstOrObj.htmlBody) inspectHtml(firstOrObj.htmlBody);
  } else {
    const allParts = [firstOrObj, ...rest];
    for (const part of allParts) {
      if (!part) continue;
      if (/<[a-z][\s\S]*>/i.test(part)) {
        inspectHtml(part);
      } else {
        collect(part);
      }
    }
  }

  return Array.from(found);
}

export function assertNoUnresolvedPlaceholders(template: PlaceholderCheckInput): void {
  const unresolved = findUnresolvedPlaceholders(template);
  if (unresolved.length > 0) {
    throw new AppError(
      400,
      'UNRESOLVED_PLACEHOLDERS',
      `Template contains unresolved placeholder(s): ${unresolved.slice(0, 5).join(', ')}. Please replace them before dispatching.`
    );
  }
}

export function htmlToPlainText(html: string): string {
  return convert(stripHiddenPreheaderHtml(html), {
    wordwrap: 80,
    selectors: [
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
      { selector: 'img', format: 'skip' },
    ],
  }).trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeInterpolatedUrl(value: string, attrName: 'href' | 'src'): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (/^(?:javascript|vbscript):/i.test(compact)) {
    return attrName === 'href' ? '#' : '';
  }
  if (/^data:/i.test(compact)) {
    if (attrName === 'src' && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(compact)) {
      return trimmed;
    }
    return attrName === 'href' ? '#' : '';
  }
  return trimmed;
}

function sanitizeInterpolatedUrlAttributes(html: string): string {
  return html.replace(
    /\b(href|src)\s*=\s*(["'])([\s\S]*?)\2/gi,
    (_full, attrName: string, quote: string, val: string) => {
      const normalizedAttr = attrName.toLowerCase() === 'src' ? 'src' : 'href';
      const safeVal = sanitizeInterpolatedUrl(val, normalizedAttr);
      return `${attrName}=${quote}${safeVal}${quote}`;
    }
  );
}

export interface ContactTemplateInput {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  customData?: unknown;
}

export interface BuildContactTemplateVariablesOptions {
  variableDefaults?: Record<string, string>;
  unsubscribeUrl?: string;
  extraVariables?: Record<string, string>;
}

function firstNonEmpty(...values: Array<string | undefined | null>): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function lookupVariable(map: Record<string, string> | undefined, key: string): string | undefined {
  if (!map) return undefined;
  const direct = map[key];
  if (direct !== undefined && direct.trim().length > 0) return direct;
  const norm = map[normalizeVariableKey(key)];
  if (norm !== undefined && norm.trim().length > 0) return norm;
  return undefined;
}

export function buildContactTemplateVariables(
  contact: ContactTemplateInput,
  options?: BuildContactTemplateVariablesOptions
): Record<string, string> {
  const customVars: Record<string, string> = {};
  if (contact.customData && typeof contact.customData === 'object' && !Array.isArray(contact.customData)) {
    for (const [rawKey, rawVal] of Object.entries(contact.customData as Record<string, unknown>)) {
      const val = rawVal == null ? '' : String(rawVal).trim();
      if (!val) continue;
      customVars[rawKey] = val;
      const normKey = normalizeVariableKey(rawKey);
      if (normKey && !customVars[normKey]) {
        customVars[normKey] = val;
      }
    }
  }

  const firstName = firstNonEmpty(
    contact.firstName,
    customVars.first_name,
    customVars.firstname,
    customVars.name
  );
  const lastName = firstNonEmpty(contact.lastName, customVars.last_name, customVars.lastname);
  const fullName =
    firstName && lastName
      ? `${firstName} ${lastName}`
      : firstNonEmpty(customVars.full_name, customVars.name, firstName, lastName);
  const company = firstNonEmpty(
    contact.company,
    customVars.company,
    customVars.company_name,
    customVars.companyname,
    customVars.organization,
    customVars.org
  );

  const defaults: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(options?.variableDefaults ?? {})) {
    const val = typeof rawVal === 'string' ? rawVal.trim() : '';
    if (!val) continue;
    defaults[rawKey] = val;
    const normKey = normalizeVariableKey(rawKey);
    if (normKey && !defaults[normKey]) {
      defaults[normKey] = val;
    }
  }
  if (defaults.first_name && !defaults.name) defaults.name = defaults.first_name;
  if (defaults.name && !defaults.first_name) defaults.first_name = defaults.name;
  if (defaults.first_name && !defaults.firstname) defaults.firstname = defaults.first_name;
  if (defaults.company && !defaults.company_name) defaults.company_name = defaults.company;
  if (defaults.company_name && !defaults.company) defaults.company = defaults.company_name;
  if (defaults.company_name && !defaults.companyname) defaults.companyname = defaults.company_name;

  const vars: Record<string, string> = {};
  const tier4FallbackKeys = new Set<string>();

  for (const [k, v] of Object.entries(customVars)) {
    vars[k] = v;
  }
  for (const [k, v] of Object.entries(defaults)) {
    if (!vars[k] || !vars[k].trim()) {
      vars[k] = v;
    }
  }

  const assignField = (keys: string[], resolvedValue: string, defaultLookupKey?: string) => {
    if (resolvedValue) {
      for (const k of keys) {
        vars[k] = resolvedValue;
        tier4FallbackKeys.delete(k);
        tier4FallbackKeys.delete(normalizeVariableKey(k));
      }
      return;
    }
    const fallback = defaultLookupKey ? DEFAULT_MISSING_VAR_FALLBACKS[defaultLookupKey] : undefined;
    if (fallback) {
      for (const k of keys) {
        vars[k] = fallback;
        tier4FallbackKeys.add(k);
        tier4FallbackKeys.add(normalizeVariableKey(k));
      }
    } else {
      for (const k of keys) {
        vars[k] = '';
      }
    }
  };

  const normalizedEmail = (contact.email || '').trim().toLowerCase();
  vars.email = normalizedEmail;
  vars.recipient_email = normalizedEmail;

  const resolvedFirstName = firstNonEmpty(firstName, defaults.first_name, defaults.firstname);
  const resolvedLastName = firstNonEmpty(lastName, defaults.last_name, defaults.lastname);
  const resolvedFullName = firstNonEmpty(
    fullName,
    defaults.full_name,
    defaults.name,
    [resolvedFirstName, resolvedLastName].filter(Boolean).join(' ')
  );
  const resolvedName = firstNonEmpty(customVars.name, fullName, defaults.name, resolvedFirstName);
  const resolvedCompany = firstNonEmpty(
    company,
    defaults.company,
    defaults.company_name,
    defaults.companyname
  );

  assignField(['first_name', 'firstName', 'firstname'], resolvedFirstName, 'first_name');
  assignField(['last_name', 'lastName', 'lastname'], resolvedLastName);
  assignField(['name'], resolvedName, 'name');
  assignField(['full_name', 'fullName', 'fullname', 'recipient_name'], resolvedFullName, 'full_name');
  assignField(
    ['company', 'company_name', 'companyName', 'companyname', 'company name'],
    resolvedCompany,
    'company_name'
  );

  if (options?.extraVariables) {
    for (const [rawKey, rawVal] of Object.entries(options.extraVariables)) {
      const val = typeof rawVal === 'string' ? rawVal.trim() : '';
      if (!val) continue;
      const normKey = normalizeVariableKey(rawKey);
      vars[rawKey] = val;
      if (normKey) vars[normKey] = val;
      tier4FallbackKeys.delete(rawKey);
      if (normKey) tier4FallbackKeys.delete(normKey);
      if (normKey === 'first_name') {
        vars.firstName = val;
        vars.firstname = val;
        tier4FallbackKeys.delete('firstName');
        tier4FallbackKeys.delete('firstname');
      } else if (normKey === 'company' || normKey === 'company_name') {
        vars.company = val;
        vars.company_name = val;
        vars.companyName = val;
        vars['company name'] = val;
        tier4FallbackKeys.delete('company');
        tier4FallbackKeys.delete('company_name');
        tier4FallbackKeys.delete('companyName');
        tier4FallbackKeys.delete('company name');
      }
    }
  }

  if (options?.unsubscribeUrl && options.unsubscribeUrl.trim()) {
    vars.unsubscribe_url = options.unsubscribeUrl.trim();
  }

  Object.defineProperty(vars, TIER4_FALLBACK_KEYS_SYMBOL, {
    value: tier4FallbackKeys,
    enumerable: false,
    configurable: true,
  });

  return vars;
}

export interface RenderTemplateOptions {
  variableOverrides?: Record<string, string>;
  fallbackVariables?: Record<string, string>;
}

function interpolate(
  template: string,
  variables: Record<string, string>,
  escapeValues: boolean,
  options?: RenderTemplateOptions
): string {
  const tier4Set = (variables as Record<symbol, unknown>)[TIER4_FALLBACK_KEYS_SYMBOL] as
    | Set<string>
    | undefined;

  const replaced = template.replace(
    VARIABLE_REGEX,
    (_full, doubleKey?: string, fallbackRaw?: string, dollarKey?: string) => {
      const key = (doubleKey || dollarKey || '').trim();
      const normKey = normalizeVariableKey(key);
      const inlineFallback = fallbackRaw !== undefined ? fallbackRaw.trim() : '';

      if (normKey === 'unsubscribe' || normKey === 'unsubscribe_url') {
        const unsubVal =
          normKey === 'unsubscribe'
            ? variables.unsubscribe_url ?? variables.unsubscribe
            : variables.unsubscribe_url;
        const resolvedUnsub =
          unsubVal !== undefined && unsubVal.trim().length > 0 ? unsubVal : inlineFallback;
        return escapeValues ? escapeHtml(resolvedUnsub) : resolvedUnsub;
      }

      const isTier4 = Boolean(tier4Set && (tier4Set.has(key) || tier4Set.has(normKey)));
      const primaryVal = !isTier4 ? lookupVariable(variables, key) : undefined;
      const overrideVal = lookupVariable(options?.variableOverrides, key);
      const tier4Val =
        (isTier4 ? lookupVariable(variables, key) : undefined) ??
        lookupVariable(options?.fallbackVariables, key) ??
        DEFAULT_MISSING_VAR_FALLBACKS[normKey];

      const resolved =
        primaryVal ?? overrideVal ?? (inlineFallback || undefined) ?? tier4Val ?? '';
      return escapeValues ? escapeHtml(resolved) : resolved;
    }
  );
  return escapeValues ? sanitizeInterpolatedUrlAttributes(replaced) : replaced;
}

function injectVisibleUnsubscribeHtml(html: string): string {
  if (UNSUBSCRIBE_PLACEHOLDER_RE.test(html)) {
    return html;
  }
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${AUTO_UNSUB_FOOTER_HTML}</body>`);
  }
  return `${html}${AUTO_UNSUB_FOOTER_HTML}`;
}

export interface RenderTemplateInput {
  subject: string;
  htmlBody: string;
  textBody?: string;
  preheader?: string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderTemplate(
  template: RenderTemplateInput,
  variables: Record<string, string>,
  options?: RenderTemplateOptions
): RenderedEmail {
  const hasUnsubscribeUrl = Boolean(
    (variables.unsubscribe_url && variables.unsubscribe_url.trim()) ||
      (variables.unsubscribe && variables.unsubscribe.trim())
  );
  const rawHtmlWithFooter = hasUnsubscribeUrl
    ? injectVisibleUnsubscribeHtml(template.htmlBody)
    : template.htmlBody;

  const subject = interpolate(template.subject, variables, false, options)
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const bodyHtml = interpolate(rawHtmlWithFooter, variables, true, options);

  const preheader = template.preheader
    ? interpolate(template.preheader, variables, true, options)
    : '';
  const hiddenPreheader = preheader
    ? `<div data-preheader="1" style="display:none!important;visibility:hidden;mso-hide:all;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden">${preheader}${'&#847;&zwnj;&nbsp;'.repeat(30)}</div>`
    : '';
  const html = hiddenPreheader
    ? /<body\b[^>]*>/i.test(bodyHtml)
      ? bodyHtml.replace(/<body\b[^>]*>/i, (bodyOpenTag) => `${bodyOpenTag}${hiddenPreheader}`)
      : hiddenPreheader + bodyHtml
    : bodyHtml;

  const baseText =
    template.textBody && template.textBody.trim().length > 0
      ? template.textBody
      : htmlToPlainText(template.htmlBody);
  const rawTextWithFooter =
    hasUnsubscribeUrl && !UNSUBSCRIBE_PLACEHOLDER_RE.test(baseText)
      ? `${baseText}${AUTO_UNSUB_FOOTER_TEXT}`
      : baseText;
  const text = interpolate(rawTextWithFooter, variables, false, options);

  return { subject, html, text };
}
