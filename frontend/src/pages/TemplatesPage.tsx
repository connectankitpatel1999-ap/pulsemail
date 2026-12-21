import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Braces,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Grid2X2,
  Images,
  LayoutGrid,
  List,
  Mail,
  Monitor,
  Moon,
  Paperclip,
  Palette,
  Plus,
  Search,
  ShieldCheck,
  Signature,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  Trash2,
  Type,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { PageSizeOption, PaginationFooter, paginateArray } from '../components/PaginationFooter';
import {
  BrandSignatureModal,
  BrandSettingsRecord,
  injectSignatureIntoHtml,
} from '../components/BrandSignatureModal';
import { GeneratedDraft, TemplateCreatorModal } from '../components/TemplateCreatorModal';
import {
  CORE_VARIABLE_DEFS,
  TemplateVariablesModal,
  applyVariablesToText,
  buildVariableToken,
  extractTemplateVariablesWithFallbacks,
  normalizeVariableKey,
  resolvePreviewWithVariables,
} from '../components/TemplateVariablesModal';
import { ApiError, apiRequest } from '../lib/api';
import type { Template } from '../types';

/* -------------------------------------------------------------------------- */
/*  Constants & types                                                         */
/* -------------------------------------------------------------------------- */

type Category =
  | 'Newsletter'
  | 'Promo'
  | 'Welcome'
  | 'Event'
  | 'Product Launch'
  | 'Festival'
  | 'Transactional';

type Device = 'desktop' | 'tablet' | 'mobile';
type ThemeId = 'aurora' | 'daylight' | 'sunset';
type ToolTab = 'setup' | 'blocks' | 'media' | 'text';

const CATEGORIES: Category[] = [
  'Newsletter',
  'Promo',
  'Welcome',
  'Event',
  'Product Launch',
  'Festival',
  'Transactional',
];

const CORE_PERSONALIZATION_VARS: Array<{ tag: string; label: string }> = [
  ...CORE_VARIABLE_DEFS.map((c) => ({ tag: c.key, label: c.label })),
  { tag: 'email', label: 'Email' },
  { tag: 'unsubscribe_url', label: 'Unsubscribe link' },
];

const CORE_AND_SYSTEM_VAR_KEYS = new Set([
  ...CORE_PERSONALIZATION_VARS.map((v) => v.tag),
  'unsubscribe',
]);

const humanizeVariableKey = (key: string): string =>
  key
    .replace(/[_.-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const TOOL_TABS: Array<{ id: ToolTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'setup', label: 'Setup', Icon: Mail },
  { id: 'blocks', label: 'Blocks', Icon: LayoutGrid },
  { id: 'media', label: 'Media', Icon: Images },
  { id: 'text', label: 'Text', Icon: Type },
];

const THEMES: Array<{ id: ThemeId; label: string; swatch: string }> = [
  { id: 'aurora', label: 'Aurora', swatch: 'linear-gradient(135deg,#2dd4bf,#818cf8)' },
  { id: 'daylight', label: 'Daylight', swatch: 'linear-gradient(135deg,#ffffff,#7dd3c8)' },
  { id: 'sunset', label: 'Sunset', swatch: 'linear-gradient(135deg,#fb923c,#e11d74)' },
];

const THEME_KEY = 'pulsemail_studio_theme';
const META_KEY = 'pulsemail_studio';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const DOC_EXTS = ['pdf', 'doc', 'docx', 'csv', 'txt'];
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

const DEVICE_WIDTH: Record<Device, number> = { desktop: 680, tablet: 600, mobile: 375 };
const DEVICE_TYPE: Record<Device, { h1: number; h2: number; p: number; pad: number; bodyPad: number }> = {
  desktop: { h1: 27, h2: 21, p: 15, pad: 32, bodyPad: 12 },
  tablet: { h1: 23, h2: 19, p: 15, pad: 24, bodyPad: 12 },
  mobile: { h1: 20, h2: 17, p: 14, pad: 16, bodyPad: 8 },
};

const blankEmailHtml = (heading = 'Your email heading') =>
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:600px;margin:auto;font-family:Arial,sans-serif;color:#172033;overflow-wrap:anywhere;word-wrap:break-word">' +
  '<tr><td class="body-cell" style="box-sizing:border-box;width:100%;max-width:600px;padding:32px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow-wrap:anywhere;word-wrap:break-word">' +
  `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${heading}</h1>` +
  '<p style="margin:0 0 14px;line-height:1.6;">Hello,</p>' +
  '<p style="margin:0 0 16px;line-height:1.6;">Write your message here.</p>' +
  '</td></tr></table>';

interface AttachmentMeta {
  filename: string;
  url: string;
  contentType?: string;
}

interface TemplateListItem {
  id: string;
  name: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  preheader?: string | null;
  attachments?: AttachmentMeta[];
  starter: boolean;
  category: Category;
}

interface DraftState {
  id?: string;
  name: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
  category: Category;
  attachments: AttachmentMeta[];
}

interface MediaAsset {
  publicId: string;
  secureUrl: string;
  width?: number;
  height?: number;
  createdAt?: string;
  originalFilename?: string;
  format?: string;
  bytes?: number;
  resourceType?: 'image' | 'raw';
  contentType?: string;
}

type Meta = Record<string, { favorite?: boolean; category?: Category }>;

/* -------------------------------------------------------------------------- */
/*  HTML helpers                                                              */
/* -------------------------------------------------------------------------- */

const escapeAttr = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const decodeCssEscapes = (value: string): string =>
  value.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f])/g, (_, hex: string, ch: string) => {
    if (ch) return ch;
    const code = parseInt(hex, 16);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

const decodeCssEscapesOutsideQuotes = (css: string): string => {
  let out = '';
  let quote: string | null = null;
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < css.length) out += css[++i];
      else if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '\\') {
      const rest = css.slice(i);
      const m = rest.match(/^\\(?:([0-9a-fA-F]{1,6})\s?|([^\r\n\f]))/);
      if (m) {
        out += m[1] ? decodeCssEscapes(m[0]) : m[2];
        i += m[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
};

const stripControlAndSpace = (value: string): string =>
  value.replace(/[\s\u0000-\u001f\u007f]+/g, '');

const isUnsafeAttrUrl = (value: string): boolean => {
  const normalized = stripControlAndSpace(value).toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html') ||
    normalized.startsWith('data:application/xhtml+xml') ||
    normalized.startsWith('data:image/svg+xml')
  );
};

const stripCssAtImport = (css: string): string => {
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css.slice(i, i + 7).toLowerCase() === '@import' && (i === 0 || !/[a-z0-9_-]/i.test(css[i - 1]))) {
      let quote: string | null = null;
      let paren = 0;
      i += 7;
      while (i < css.length) {
        const ch = css[i];
        if (quote) {
          if (ch === '\\') i += 2;
          else if (ch === quote) { quote = null; i++; }
          else i++;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
          i++;
        } else if (ch === '(') {
          paren++;
          i++;
        } else if (ch === ')') {
          if (paren > 0) paren--;
          i++;
        } else if (ch === ';' && paren === 0) {
          i++;
          break;
        } else if (ch === '\n' && paren === 0) {
          break;
        } else {
          i++;
        }
      }
      continue;
    }
    out += css[i];
    i++;
  }
  return out;
};

const stripCssExpression = (css: string): string => {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const rest = css.slice(i);
    const match = rest.match(/^expression\s*\(/i);
    if (match && (i === 0 || !/[a-z0-9_-]/i.test(css[i - 1]))) {
      i += match[0].length;
      let depth = 1;
      let quote: string | null = null;
      while (i < css.length && depth > 0) {
        const ch = css[i];
        if (quote) {
          if (ch === '\\') i += 2;
          else if (ch === quote) { quote = null; i++; }
          else i++;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
          i++;
        } else if (ch === '(') {
          depth++;
          i++;
        } else if (ch === ')') {
          depth--;
          i++;
        } else {
          i++;
        }
      }
      continue;
    }
    out += css[i];
    i++;
  }
  return out;
};

const sanitizeCssUrls = (css: string): string =>
  css.replace(
    /url\s*\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi,
    (full, dq?: string, sq?: string, bare?: string) => {
      const raw = dq ?? sq ?? bare ?? '';
      const decoded = decodeCssEscapes(raw);
      if (isUnsafeAttrUrl(decoded) || /(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(stripControlAndSpace(decoded))) {
        return 'none';
      }
      return full;
    }
  );

const sanitizeCss = (css: string): string => {
  let cleaned = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<\/style/gi, '');
  cleaned = decodeCssEscapesOutsideQuotes(cleaned);
  cleaned = stripCssAtImport(cleaned);
  cleaned = stripCssExpression(cleaned);
  cleaned = sanitizeCssUrls(cleaned);
  return cleaned
    .replace(/behavior\s*:[^;}]*;?/gi, '')
    .replace(/-moz-binding\s*:[^;}]*;?/gi, '')
    .replace(/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/gi, '')
    .trim();
};

const VISUAL_EDITOR_SCOPE = '[data-tp-visual-editor="1"]';

const splitSelectors = (selectorList: string): string[] => {
  const result: string[] = [];
  let cur = '';
  let paren = 0;
  let bracket = 0;
  let quote: string | null = null;
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < selectorList.length) cur += selectorList[++i];
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '(') {
      paren++;
      cur += ch;
    } else if (ch === ')' && paren > 0) {
      paren--;
      cur += ch;
    } else if (ch === '[') {
      bracket++;
      cur += ch;
    } else if (ch === ']' && bracket > 0) {
      bracket--;
      cur += ch;
    } else if (ch === ',' && paren === 0 && bracket === 0) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur) result.push(cur);
  return result;
};

const scopeSingleSelector = (rawSelector: string, scopeSelector: string): string => {
  const sel = rawSelector.trim();
  if (!sel) return '';
  let rewritten = sel.replace(
    /^(?:(?:html|body|:root)(?=$|[\s>+~.#[:])(?:\s*[>\s]\s*(?:html|body|:root)(?=$|[\s>+~.#[:]))*)/i,
    scopeSelector
  );
  rewritten = rewritten.replace(/(^|[\s>+~])(?:html|body|:root)(?=$|[\s>+~.#[:])/gi, `$1${scopeSelector}`);
  if (
    rewritten === scopeSelector ||
    rewritten.startsWith(`${scopeSelector} `) ||
    rewritten.startsWith(`${scopeSelector}.`) ||
    rewritten.startsWith(`${scopeSelector}:`) ||
    rewritten.startsWith(`${scopeSelector}[`) ||
    rewritten.startsWith(`${scopeSelector}>`) ||
    rewritten.startsWith(`${scopeSelector}+`) ||
    rewritten.startsWith(`${scopeSelector}~`)
  ) {
    return rewritten;
  }
  return `${scopeSelector} ${rewritten}`;
};

const scopeCss = (css: string, scopeSelector: string): string => {
  const cleaned = sanitizeCss(css);
  if (!cleaned) return '';
  let out = '';
  let i = 0;
  while (i < cleaned.length) {
    while (i < cleaned.length && /\s/.test(cleaned[i])) i++;
    if (i >= cleaned.length) break;

    const start = i;
    let quote: string | null = null;
    let found = '';
    while (i < cleaned.length) {
      const ch = cleaned[i];
      if (quote) {
        if (ch === '\\') i += 2;
        else if (ch === quote) { quote = null; i++; }
        else i++;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
      } else if (ch === '{' || ch === ';') {
        found = ch;
        break;
      } else if (ch === '}') {
        found = '}';
        break;
      } else {
        i++;
      }
    }

    if (found === ';' || found === '}' || !found) {
      i++;
      continue;
    }

    const prelude = cleaned.slice(start, i).trim();
    i++;

    const bodyStart = i;
    let depth = 1;
    quote = null;
    while (i < cleaned.length && depth > 0) {
      const ch = cleaned[i];
      if (quote) {
        if (ch === '\\') i += 2;
        else if (ch === quote) { quote = null; i++; }
        else i++;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
      } else if (ch === '{') {
        depth++;
        i++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) break;
        i++;
      } else {
        i++;
      }
    }
    const body = cleaned.slice(bodyStart, i);
    if (i < cleaned.length && cleaned[i] === '}') i++;

    if (!prelude) continue;
    if (prelude.startsWith('@')) {
      const atName = prelude.slice(1).split(/[\s(]/)[0].toLowerCase();
      if (atName === 'media' || atName === 'supports' || atName === 'container' || atName === 'layer') {
        const scopedInner = scopeCss(body, scopeSelector);
        if (scopedInner) out += `${prelude}{${scopedInner}}`;
      }
      continue;
    }

    const scopedSelectors = splitSelectors(prelude)
      .map((s) => scopeSingleSelector(s, scopeSelector))
      .filter(Boolean);
    if (scopedSelectors.length > 0 && body.trim()) {
      out += `${scopedSelectors.join(',')}{${body}}`;
    }
  }
  return out.trim();
};

const resolveMediaUrl = (url: string, publicId?: string): string => {
  const trimmed = (url || '').trim();
  const match = trimmed.match(/^pulsemail:\/\/attachment\/([^/?#]+)/i);
  if (match) return `/api/media/${encodeURIComponent(match[1])}`;
  if (!trimmed && publicId) return `/api/media/${encodeURIComponent(publicId)}`;
  return trimmed;
};

/** Removes scripts, handlers and unsafe URLs. Safe <style> blocks are kept. */
const cleanHtml = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,form,meta,base,link,noscript,title,svg,math,template,textarea').forEach((node) => node.remove());

  const styles = Array.from(doc.querySelectorAll('style'))
    .map((node) => {
      const css = sanitizeCss(node.textContent || '');
      node.remove();
      return css ? `<style>${css}</style>` : '';
    })
    .join('');

  doc.querySelectorAll('*').forEach((node) => {
    Array.from(node.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (name.startsWith('on') || name === 'formaction' || name === 'srcdoc') {
        node.removeAttribute(attr.name);
        return;
      }
      if (name === 'style') {
        const cleanedStyle = sanitizeCss(value);
        if (!cleanedStyle) node.removeAttribute(attr.name);
        else if (cleanedStyle !== value) node.setAttribute(attr.name, cleanedStyle);
        return;
      }
      if (name === 'srcset') {
        const hasUnsafeCandidate = value
          .split(',')
          .some((candidate) => isUnsafeAttrUrl(candidate.trim().split(/\s+/)[0] || ''));
        if (hasUnsafeCandidate) node.removeAttribute(attr.name);
        return;
      }
      if (isUnsafeAttrUrl(value)) {
        node.removeAttribute(attr.name);
        return;
      }
      if (node.tagName === 'IMG' && name === 'src' && /^pulsemail:\/\/attachment\//i.test(value.trim())) {
        node.setAttribute(attr.name, resolveMediaUrl(value));
      }
    });
  });

  return styles + doc.body.innerHTML || '<p>Start designing your email…</p>';
};

/** Sanitizes HTML for the host-DOM visual editor by extracting and scoping <style> blocks. */
const sanitizeForVisualEditor = (html: string): { bodyHtml: string; scopedCss: string } => {
  const doc = new DOMParser().parseFromString(cleanHtml(html), 'text/html');
  const rawCss = Array.from(doc.querySelectorAll('style'))
    .map((node) => {
      const text = node.textContent || '';
      node.remove();
      return text;
    })
    .join('\n');
  return {
    bodyHtml: doc.body.innerHTML || '<p>Start designing your email…</p>',
    scopedCss: scopeCss(rawCss, VISUAL_EDITOR_SCOPE),
  };
};

const extractSanitizedStyleTags = (html: string): string => {
  if (!/<style/i.test(html)) return '';
  const doc = new DOMParser().parseFromString(cleanHtml(html), 'text/html');
  return Array.from(doc.querySelectorAll('style'))
    .map((node) => {
      const css = sanitizeCss(node.textContent || '');
      return css ? `<style>${css}</style>` : '';
    })
    .join('');
};

const PREHEADER_RE = /<div data-preheader="1"[^>]*>[\s\S]*?<\/div>/i;
const stripPreheader = (html: string): string => html.replace(PREHEADER_RE, '');

/** Final HTML saved with the template: sanitized, with the hidden preview text injected. */
const buildOutgoingHtml = (html: string, preheader: string): string => {
  const body = cleanHtml(stripPreheader(html));
  const text = preheader.trim();
  if (!text) return body;
  const filler = '&zwnj;&nbsp;'.repeat(40);
  return `<div data-preheader="1" style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeAttr(text)}${filler}</div>${body}`;
};

const HIDDEN_STYLE_RE = /(?:display\s*:\s*none|max-height\s*:\s*0)/i;
const isHiddenPreheaderEl = (el: Element | null): boolean =>
  Boolean(
    el &&
      (el.hasAttribute('data-preheader') ||
        (el.tagName === 'DIV' && HIDDEN_STYLE_RE.test(el.getAttribute('style') || '')))
  );

const extractEmbeddedPreheader = (html: string): { preheader: string; cleanedHtml: string } => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let preheader = '';
  doc.querySelectorAll('div[data-preheader], div[style]').forEach((div) => {
    if (isHiddenPreheaderEl(div)) {
      const txt = (div.textContent || '').replace(/[\u200c\u00a0\s]+/g, ' ').trim();
      if (txt && !preheader) preheader = txt;
      div.remove();
    }
  });
  return { preheader, cleanedHtml: doc.body.innerHTML };
};

const htmlToText = (html: string): string => {
  const doc = new DOMParser().parseFromString(cleanHtml(stripPreheader(html)), 'text/html');
  doc.querySelectorAll('style').forEach((n) => n.remove());
  doc.querySelectorAll('div[data-preheader], div[style]').forEach((div) => {
    if (isHiddenPreheaderEl(div)) div.remove();
  });
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const label = (a.textContent || '').trim();
    if (/^(https?:|mailto:|\{\{)/i.test(href) && label && label !== href) a.textContent = `${label} (${href})`;
  });
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  doc.querySelectorAll('h1,h2,h3,h4,p').forEach((el) => el.append('\n\n'));
  doc.querySelectorAll('div,tr,li,hr').forEach((el) => el.append('\n'));
  doc.querySelectorAll('td,th').forEach((el) => el.append(' '));
  return (doc.body.textContent || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const youtubeId = (url: string): string | null => {
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/);
  return m ? m[1] : null;
};

const buildVideoBlock = (url: string): string | null => {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const id = youtubeId(trimmed);
  const thumb = id
    ? `https://img.youtube.com/vi/${id}/hqdefault.jpg`
    : 'https://placehold.co/600x338/0f766e/ffffff?text=Watch+video';
  return (
    `<p style="margin:16px 0;"><a href="${escapeAttr(trimmed)}" style="display:block;text-decoration:none;color:inherit;">` +
    `<img src="${thumb}" alt="Watch the video" width="600" style="display:block;max-width:100%;height:auto;border-radius:8px;"/>` +
    '<span style="display:block;margin-top:8px;font-size:14px;font-weight:600;">▶ Watch the video</span></a></p>'
  );
};

const extOf = (name: string): string => (name.split('.').pop() || '').toLowerCase();

const validateUpload = (file: File): string | null => {
  const isImage = IMAGE_TYPES.includes(file.type) || IMAGE_EXTS.includes(extOf(file.name));
  const isDoc = DOC_EXTS.includes(extOf(file.name));
  if (!isImage && !isDoc) return `"${file.name}" isn't supported. Use PNG, JPG, GIF, WebP, PDF, DOC, DOCX, CSV or TXT.`;
  if (file.size > MAX_UPLOAD_BYTES) return `"${file.name}" is larger than 10 MB.`;
  return null;
};

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv',
  txt: 'text/plain',
};
const guessContentType = (ext: string): string | undefined => CONTENT_TYPES[ext.toLowerCase()];

/** Gives an attachment filename the extension mail apps need. */
const withExtension = (base: string, ext: string): string => (ext && extOf(base) !== ext ? `${base}.${ext}` : base);

/* ----------------------- deterministic insertion helpers ------------------- */

const BLOCK_ANCESTORS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'LI']);

/** The cell that holds the email body: td.body-cell, else the td with the most text (deepest on ties). */
const findMainContainer = (root: HTMLElement): HTMLElement => {
  const preferred = root.querySelector<HTMLElement>('td.body-cell');
  if (preferred) return preferred;
  let best: HTMLElement | null = null;
  let bestLen = -1;
  for (const td of Array.from(root.querySelectorAll<HTMLElement>('td'))) {
    const len = (td.textContent || '').trim().length;
    if (len >= bestLen) {
      best = td;
      bestLen = len;
    }
  }
  return best ?? root;
};

const INLINE_WRAP = (inner: string) => `<p style="margin:0 0 12px;line-height:1.6;">${inner}</p>`;

/** Appends a snippet inside the main content cell of an HTML string. */
const appendToMain = (html: string, snippet: string, kind: 'block' | 'inline'): string => {
  const root = document.createElement('div');
  root.innerHTML = cleanHtml(html);
  findMainContainer(root).insertAdjacentHTML('beforeend', kind === 'inline' ? INLINE_WRAP(snippet) : snippet);
  return cleanHtml(root.innerHTML);
};

/** If the caret sits inside a tag (between < and >), move it to just after that tag. */
const snapToTagBoundary = (value: string, pos: number): number => {
  const lt = value.lastIndexOf('<', pos - 1);
  const gt = value.lastIndexOf('>', pos - 1);
  if (lt > gt) {
    const next = value.indexOf('>', pos);
    return next === -1 ? pos : next + 1;
  }
  return pos;
};

/* --------------------------- editable text sections ------------------------ */

const ZWSP = '\u200b';

interface TextSection {
  index: number;
  label: string;
  value: string;
}

const collectTextNodes = (root: HTMLElement): Text[] => {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n = walker.nextNode();
  while (n) {
    const t = n as Text;
    const p = t.parentElement;
    if (
      p &&
      !['STYLE', 'SCRIPT', 'TITLE', 'TEXTAREA'].includes(p.tagName) &&
      !p.closest('[data-preheader]') &&
      !isHiddenPreheaderEl(p.closest('div[style]')) &&
      t.data.trim() !== ''
    ) {
      out.push(t);
    }
    n = walker.nextNode();
  }
  return out;
};

const sectionLabel = (t: Text): string => {
  const el = t.parentElement;
  if (!el) return 'Text';
  if (el.closest('a')) return 'Button or link';
  const h = el.closest('h1,h2,h3,h4,h5,h6');
  if (h) return h.tagName === 'H1' ? 'Heading' : 'Subheading';
  if (el.closest('li')) return 'List item';
  if (el.closest('p')) return 'Paragraph';
  return 'Text';
};

const extractSections = (html: string): TextSection[] => {
  const root = document.createElement('div');
  root.innerHTML = cleanHtml(html);
  return collectTextNodes(root).map((t, index) => ({ index, label: sectionLabel(t), value: t.data.split(ZWSP).join('') }));
};

const isImageAsset = (asset: MediaAsset): boolean => {
  const ct = (asset.contentType || '').toLowerCase();
  const fmt = (asset.format || '').toLowerCase();
  return ct.startsWith('image/') || IMAGE_EXTS.includes(fmt);
};

const isDocAsset = (asset: MediaAsset): boolean =>
  !isImageAsset(asset) && (asset.resourceType === 'raw' || DOC_EXTS.includes((asset.format || '').toLowerCase()));

/* -------------------------------------------------------------------------- */
/*  Personalization & preview                                                 */
/* -------------------------------------------------------------------------- */

const PREVIEW_RECIPIENTS: Array<Record<string, string>> = [
  {
    first_name: 'Alex',
    last_name: 'Morgan',
    name: 'Alex Morgan',
    full_name: 'Alex Morgan',
    company: 'Acme Studio',
    company_name: 'Acme Studio',
    'company name': 'Acme Studio',
    email: 'alex@example.com',
    city: 'New York',
    unsubscribe_url: '{{unsubscribe_url}}',
  },
  {
    first_name: 'Sam',
    last_name: 'Taylor',
    name: 'Sam Taylor',
    full_name: 'Sam Taylor',
    company: 'Brightside Co.',
    company_name: 'Brightside Co.',
    'company name': 'Brightside Co.',
    email: 'sam@example.com',
    city: 'London',
    unsubscribe_url: '{{unsubscribe_url}}',
  },
  {
    first_name: '',
    last_name: '',
    name: '',
    full_name: '',
    company: '',
    company_name: '',
    'company name': '',
    email: '',
    city: '',
    unsubscribe_url: '{{unsubscribe_url}}',
  },
];

const TOKEN_MATCH_RE =
  /\{\{\s*([a-zA-Z0-9_.-]+(?:\s+[a-zA-Z0-9_.-]+)*)\s*(?:\|([^}]*))?\s*\}\}|\{\$([a-zA-Z0-9_.-]+)\}/g;

const personalizePreviewHtml = (
  html: string,
  recipientIndex: number,
  keep: string[] = [],
  fallbacks: Record<string, string> = {},
  keepEmpty = false
): string => {
  if (!html) return '';
  const recipient = PREVIEW_RECIPIENTS[recipientIndex] ?? {};
  const effectiveFallbacks: Record<string, string> = {
    full_name: fallbacks.full_name ?? fallbacks.name ?? 'there',
    ...fallbacks,
  };
  const keepSet = new Set(keep.map((k) => normalizeVariableKey(k)));
  const placeholders: string[] = [];

  const prepared = html.replace(
    new RegExp(TOKEN_MATCH_RE.source, 'g'),
    (match, doubleKey?: string, _inlineFallback?: string, dollarKey?: string) => {
      const rawKey = (doubleKey || dollarKey || '').trim();
      const norm = normalizeVariableKey(rawKey);
      if (keepSet.has(norm)) {
        const idx = placeholders.length;
        placeholders.push(match);
        return `__TP_KEEP_${idx}__`;
      }
      if (keepEmpty) {
        const resolvedSingle = resolvePreviewWithVariables(match, recipient, effectiveFallbacks);
        if (!resolvedSingle) {
          const idx = placeholders.length;
          placeholders.push(match);
          return `__TP_KEEP_${idx}__`;
        }
      }
      return match;
    }
  );

  let resolved = resolvePreviewWithVariables(prepared, recipient, effectiveFallbacks);
  if (placeholders.length > 0) {
    resolved = resolved.replace(/__TP_KEEP_(\d+)__/g, (_, idx: string) => placeholders[Number(idx)] ?? '');
  }
  return resolved;
};

/** Turns sample values shown in the visual editor back into their original {{tags}}. */
const preservePersonalizationTags = (
  editedHtml: string,
  sourceHtml: string,
  recipientIndex: number,
  fallbacks: Record<string, string> = {}
): string => {
  const replacements = new Map<string, string>();
  const regex = new RegExp(TOKEN_MATCH_RE.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sourceHtml)) !== null) {
    const fullToken = match[0];
    const rawKey = (match[1] || match[3] || '').trim();
    const norm = normalizeVariableKey(rawKey);
    if (!norm || norm === 'unsubscribe_url' || norm === 'unsubscribe') continue;
    const rendered = personalizePreviewHtml(fullToken, recipientIndex, ['unsubscribe_url'], fallbacks);
    if (!rendered || rendered === fullToken || rendered.length < 3) continue;
    if (!replacements.has(rendered)) {
      replacements.set(rendered, fullToken);
    }
  }
  if (replacements.size === 0) return editedHtml;

  const sortedValues = Array.from(replacements.keys()).sort((a, b) => b.length - a.length);
  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const valueRegex = new RegExp(sortedValues.map(escapeRegExp).join('|'), 'g');

  return editedHtml.replace(
    /(\{\{[^}]*\}\}|\{\$[^}]*\})|([^\{]+|\{)/g,
    (seg, token?: string, text?: string) => {
      if (token) return token;
      if (!text) return seg;
      return text.replace(valueRegex, (hit) => replacements.get(hit) ?? hit);
    }
  );
};

const buildComplianceFooter = (
  brandSettings?: BrandSettingsRecord | null,
  fallbackCompany = 'PulseMail'
): string => {
  const brandName = brandSettings?.brandName?.trim() || fallbackCompany;
  const addressAttr = brandSettings?.attributes
    ?.find((attr) => /address|location/i.test(attr.label) && attr.value.trim())
    ?.value.trim();
  const secondary = addressAttr || brandSettings?.contactEmail?.trim() || brandSettings?.websiteUrl?.trim();
  const orgLine = secondary ? `${escapeAttr(brandName)} · ${escapeAttr(secondary)}` : escapeAttr(brandName);
  return `<div style="font:11px Arial;color:#64748b;text-align:center;padding:20px;overflow-wrap:anywhere">${orgLine}<br/><a href="{{unsubscribe_url}}">Unsubscribe</a></div>`;
};

const buildPreviewDoc = (
  html: string,
  dark: boolean,
  device: Device,
  recipientIndex: number,
  brandSettings?: BrandSettingsRecord | null,
  fallbacks: Record<string, string> = {}
): string => {
  const t = DEVICE_TYPE[device];
  const background = dark ? '#111827' : '#ffffff';
  const color = dark ? '#e5e7eb' : '#172033';
  const body = personalizePreviewHtml(
    cleanHtml(stripPreheader(html)),
    recipientIndex,
    ['unsubscribe_url'],
    fallbacks
  );
  const recipient = PREVIEW_RECIPIENTS[recipientIndex] ?? PREVIEW_RECIPIENTS[0];
  const css =
    '*,*::before,*::after{box-sizing:border-box}' +
    'html,body{width:100%;max-width:100%;margin:0;overflow-x:hidden}' +
    `body{padding:${t.bodyPad}px;font-family:Arial,Helvetica,sans-serif;background:${background};color:${color};overflow-wrap:anywhere;word-wrap:break-word}` +
    'img{max-width:100%;height:auto}' +
    'table{max-width:100%}' +
    'p,a,div,span,h1,h2,h3,li{max-width:100%;overflow-wrap:anywhere;word-wrap:break-word}' +
    'a{white-space:normal}' +
    `h1{font-size:${t.h1}px!important;line-height:1.25}` +
    `h2{font-size:${t.h2}px!important;line-height:1.3}` +
    `p{font-size:${t.p}px!important;line-height:1.55}` +
    `.header-cell,.body-cell{padding:${t.pad}px!important}`;
  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Email Preview</title><style>${css}</style></head><body>` +
    body +
    buildComplianceFooter(brandSettings, recipient.company || 'PulseMail') +
    '</body></html>'
  );
};

const downloadHtml = (item: TemplateListItem, brandSettings?: BrandSettingsRecord | null) => {
  const hasUnsubscribe = /\{\{\s*unsubscribe_url\s*\}\}/i.test(item.htmlBody);
  const footer = hasUnsubscribe ? '' : buildComplianceFooter(brandSettings);
  const doc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeAttr(item.subject || item.name || 'Email Template')}</title></head><body>${item.htmlBody}${footer}</body></html>`;
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([doc], { type: 'text/html' }));
  a.href = url;
  a.download = `${item.name || 'template'}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/* -------------------------------------------------------------------------- */
/*  Storage helpers                                                           */
/* -------------------------------------------------------------------------- */

const readMeta = (): Meta => {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || '{}') as Meta;
  } catch {
    return {};
  }
};

const readTheme = (): ThemeId => {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'aurora' || stored === 'daylight' || stored === 'sunset') return stored;
  } catch {
    /* ignore */
  }
  return 'aurora';
};

/* -------------------------------------------------------------------------- */
/*  Glass theme styles (scoped to .tp-studio)                                 */
/* -------------------------------------------------------------------------- */

const STUDIO_CSS = `
.tp-studio{background:var(--bg);color:var(--text);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.tp-studio[data-theme=aurora]{--bg:radial-gradient(60rem 40rem at 8% -10%,rgba(45,212,191,.24),transparent 60%),radial-gradient(50rem 40rem at 100% 0%,rgba(129,140,248,.26),transparent 55%),linear-gradient(160deg,#0a0f1f,#111a33);--panel:rgba(255,255,255,.07);--panel-strong:rgba(255,255,255,.13);--pop:rgba(15,23,48,.96);--border:rgba(255,255,255,.17);--text:#e9eefc;--muted:#a3b2d3;--accent:#2dd4bf;--accent-ink:#052e29;--field:rgba(8,12,26,.55);--opt-bg:#0f1730;--shadow:0 12px 40px rgba(0,0,0,.35)}
.tp-studio[data-theme=daylight]{--bg:radial-gradient(55rem 38rem at 5% -10%,rgba(94,234,212,.35),transparent 60%),radial-gradient(50rem 40rem at 100% 0%,rgba(165,180,252,.4),transparent 55%),linear-gradient(160deg,#f4f7fd,#e8f3f1);--panel:rgba(255,255,255,.66);--panel-strong:rgba(255,255,255,.92);--pop:rgba(255,255,255,.98);--border:rgba(15,23,42,.14);--text:#0f172a;--muted:#475569;--accent:#0f766e;--accent-ink:#ffffff;--field:rgba(255,255,255,.9);--opt-bg:#ffffff;--shadow:0 12px 32px rgba(15,23,42,.12)}
.tp-studio[data-theme=sunset]{--bg:radial-gradient(55rem 40rem at 0% 0%,rgba(251,146,60,.32),transparent 60%),radial-gradient(50rem 40rem at 100% 10%,rgba(225,29,116,.3),transparent 55%),linear-gradient(160deg,#2a1233,#4a1a3a 55%,#7c2d12);--panel:rgba(255,255,255,.1);--panel-strong:rgba(255,255,255,.17);--pop:rgba(52,18,48,.97);--border:rgba(255,255,255,.2);--text:#fff4ec;--muted:#f5c8b0;--accent:#fb923c;--accent-ink:#2b0f05;--field:rgba(30,8,30,.5);--opt-bg:#3a1434;--shadow:0 12px 40px rgba(20,0,20,.4)}
.tp-glass{background:var(--panel);-webkit-backdrop-filter:blur(18px) saturate(150%);backdrop-filter:blur(18px) saturate(150%)}
.tp-aside{border-color:var(--border)}
.tp-card{background:var(--panel);border:1px solid var(--border);border-radius:.9rem;padding:.75rem;box-shadow:var(--shadow)}
.tp-muted{color:var(--muted)}
.tp-title{color:var(--text)}
.tp-input{width:100%;background:var(--field);border:1px solid var(--border);color:var(--text);border-radius:.65rem;padding:.5rem .65rem;font-size:.75rem}
.tp-input::placeholder{color:var(--muted);opacity:.85}
.tp-input option,.tp-input optgroup{background:var(--opt-bg);color:var(--text)}
.tp-btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;border:1px solid var(--border);background:var(--panel-strong);color:var(--text);border-radius:.65rem;padding:.42rem .75rem;font-size:.75rem;font-weight:600;line-height:1.1;cursor:pointer;transition:filter .15s}
.tp-btn:hover{filter:brightness(1.12)}
.tp-btn:disabled{opacity:.5;cursor:not-allowed}
.tp-btn[aria-pressed=true],.tp-btn[aria-selected=true]{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.tp-btn-primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.tp-seg{display:inline-flex;gap:2px;padding:2px;border-radius:.85rem;border:1px solid var(--border);background:var(--panel)}
.tp-seg .tp-btn{border-color:transparent;background:transparent}
.tp-seg .tp-btn[aria-pressed=true],.tp-seg .tp-btn[aria-selected=true]{background:var(--accent);color:var(--accent-ink)}
.tp-tab{flex-direction:column;gap:.2rem;padding:.5rem .25rem;font-size:.6875rem}
.tp-tile{display:flex;align-items:center;gap:.5rem;text-align:left;border:1px solid var(--border);background:var(--panel-strong);color:var(--text);border-radius:.7rem;padding:.55rem .65rem;font-size:.75rem;font-weight:600;cursor:pointer;transition:filter .15s}
.tp-tile:hover{filter:brightness(1.12)}
.tp-chip{display:flex;min-width:0;align-items:center;gap:.5rem;border:1px solid var(--border);background:var(--panel-strong);border-radius:.6rem;padding:.4rem .5rem}
.tp-pop{position:absolute;right:0;top:calc(100% + .5rem);z-index:20;width:19rem;max-width:calc(100vw - 2rem);background:var(--pop);border:1px solid var(--border);border-radius:1rem;padding:.85rem;box-shadow:var(--shadow)}
.tp-code{background:rgba(2,6,23,.93);color:#e2e8f0;border:1px solid var(--border);border-radius:1rem;padding:1rem;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;resize:none;width:100%}
.tp-drop{position:absolute;inset:.5rem;z-index:15;display:flex;align-items:center;justify-content:center;border:2px dashed var(--accent);border-radius:1rem;background:var(--pop);color:var(--text);font-weight:600;font-size:.875rem;pointer-events:none}
.tp-studio :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.tp-btn,.tp-tile{transition:none}}
`;

/* -------------------------------------------------------------------------- */
/*  Memoized template card                                                    */
/* -------------------------------------------------------------------------- */

interface CardProps {
  item: TemplateListItem;
  view: 'grid' | 'list';
  favorite: boolean;
  selected: boolean;
  brandSettings: BrandSettingsRecord | null;
  onOpen: (item: TemplateListItem) => void;
  onDuplicate: (item: TemplateListItem) => void;
  onToggleFavorite: (id: string) => void;
  onToggleSelect: (id: string, checked: boolean) => void;
}

const TemplateCard = React.memo(function TemplateCard({
  item,
  view,
  favorite,
  selected,
  brandSettings,
  onOpen,
  onDuplicate,
  onToggleFavorite,
  onToggleSelect,
}: CardProps) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (inView) return;
    const node = previewRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView]);

  const thumb = useMemo(
    () => (inView ? buildPreviewDoc(item.htmlBody, false, 'desktop', 0, brandSettings) : ''),
    [inView, item.htmlBody, brandSettings]
  );
  return (
    <article
      className={`rounded-2xl border border-white/70 bg-white/70 p-4 shadow-sm backdrop-blur-xl ${
        view === 'list' ? 'flex items-center gap-4' : ''
      }`}
    >
      <div
        ref={previewRef}
        className={
          view === 'list'
            ? 'h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-slate-100 bg-slate-50'
            : 'h-40 overflow-hidden rounded-lg border border-slate-100 bg-slate-50'
        }
      >
        {inView ? (
          <iframe
            title={`${item.name} thumbnail`}
            sandbox=""
            loading="lazy"
            srcDoc={thumb}
            className="pointer-events-none h-[200%] w-[200%] origin-top-left scale-50"
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex h-full w-full items-center justify-center bg-slate-50 text-[11px] text-slate-400"
          >
            Preview
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className={view === 'list' ? 'flex justify-between gap-2' : 'mt-3 flex justify-between gap-2'}>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-slate-900">{item.name}</h2>
            <span className="inline-block rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-800">
              {item.category}
            </span>
          </div>
          <button
            type="button"
            aria-label={`Favorite ${item.name}`}
            aria-pressed={favorite}
            onClick={() => onToggleFavorite(item.id)}
            className={`rounded p-1 ${favorite ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}`}
          >
            <Star className="h-4 w-4" fill={favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
        <p className="mt-2 truncate text-xs text-slate-600">{item.subject}</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="rounded-md bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => onDuplicate(item)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Copy className="mr-1 inline h-3 w-3" />
            Duplicate
          </button>
          <button
            type="button"
            onClick={() => downloadHtml(item, brandSettings)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="mr-1 inline h-3 w-3" />
            HTML
          </button>
          <input
            type="checkbox"
            checked={selected}
            onChange={(e) => onToggleSelect(item.id, e.target.checked)}
            aria-label={`Select ${item.name}`}
            className="ml-auto"
          />
        </div>
      </div>
    </article>
  );
});

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

export const TemplatesPage: React.FC = () => {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [meta, setMeta] = useState<Meta>(readMeta);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'All'>('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showAutoCreator, setShowAutoCreator] = useState(false);
  const [brandSettings, setBrandSettings] = useState<BrandSettingsRecord | null>(null);
  const [showBrandSettings, setShowBrandSettings] = useState(false);
  const [showVariablesModal, setShowVariablesModal] = useState(false);
  const [variableFallbacks, setVariableFallbacks] = useState<Record<string, string>>({});
  const [customVariables, setCustomVariables] = useState<string[]>([]);

  const [draft, setDraft] = useState<DraftState | null>(null);
  const [codeMode, setCodeMode] = useState(false);
  const [device, setDevice] = useState<Device>('desktop');
  const [previewRecipient, setPreviewRecipient] = useState(0);
  const [dark, setDark] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(readTheme);
  const [tab, setTab] = useState<ToolTab>('setup');
  const [qcOpen, setQcOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [editorSyncKey, setEditorSyncKey] = useState(0);

  const [showGallery, setShowGallery] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryAssets, setGalleryAssets] = useState<MediaAsset[]>([]);
  const [galleryError, setGalleryError] = useState('');

  const [syncText, setSyncText] = useState(true);

  const editorRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const lastRange = useRef<Range | null>(null);
  const codeCaret = useRef<{ start: number; end: number } | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const syncTextRef = useRef(true);
  draftRef.current = draft;
  syncTextRef.current = syncText;

  const editorOpen = draft !== null;

  const load = useCallback(async () => {
    try {
      const [tplRes, brandRes] = await Promise.all([
        apiRequest<{ templates: Template[] }>('/api/templates?limit=200'),
        apiRequest<{ settings: BrandSettingsRecord }>('/api/brand-settings').catch(() => null),
      ]);
      setTemplates(Array.isArray(tplRes.templates) ? tplRes.templates : []);
      if (brandRes?.settings) setBrandSettings(brandRes.settings);
      setErrorMsg('');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not load templates');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Sync the visual contentEditable DOM only when opening a draft, switching from Code,
  // inserting blocks/images, or changing the sample recipient. Never on keystrokes.
  useEffect(() => {
    if (draft && !codeMode && editorRef.current) {
      const { bodyHtml } = sanitizeForVisualEditor(
        personalizePreviewHtml(stripPreheader(draft.html), previewRecipient, ['unsubscribe_url'], variableFallbacks, true)
      );
      editorRef.current.innerHTML = bodyHtml;
      lastRange.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorSyncKey, codeMode, editorOpen, previewRecipient]);

  // Remember the caret inside the visual editor so personalization tags insert at the cursor.
  useEffect(() => {
    if (!editorOpen || codeMode) return;
    const onSelection = () => {
      const sel = document.getSelection();
      const editor = editorRef.current;
      if (sel && sel.rangeCount > 0 && editor && sel.anchorNode && editor.contains(sel.anchorNode)) {
        lastRange.current = sel.getRangeAt(0).cloneRange();
      }
    };
    document.addEventListener('selectionchange', onSelection);
    return () => document.removeEventListener('selectionchange', onSelection);
  }, [editorOpen, codeMode]);

  const updateMeta = useCallback((fn: (m: Meta) => Meta) => {
    setMeta((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem(META_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const chooseTheme = (id: ThemeId) => {
    setTheme(id);
    try {
      localStorage.setItem(THEME_KEY, id);
    } catch {
      /* ignore */
    }
  };

  const savedItems: TemplateListItem[] = useMemo(
    () =>
      [...templates]
        .sort(
          (a, b) =>
            (Date.parse(b.updatedAt || b.createdAt) || 0) -
            (Date.parse(a.updatedAt || a.createdAt) || 0),
        )
        .map((t) => ({
          id: t.id,
          name: t.name,
          subject: t.subject,
          htmlBody: t.htmlBody,
          textBody: t.textBody,
          preheader: t.preheader,
          attachments: t.attachments || [],
          starter: false,
          category: meta[t.id]?.category || 'Newsletter',
        })),
    [templates, meta]
  );

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedItems
      .filter((t) => category === 'All' || t.category === category)
      .filter((t) => !favoritesOnly || meta[t.id]?.favorite)
      .filter((t) => `${t.name} ${t.subject}`.toLowerCase().includes(q));
  }, [savedItems, category, query, favoritesOnly, meta]);

  const paginatedTemplates = useMemo(
    () => paginateArray(items, page, pageSize),
    [items, page, pageSize],
  );

  const draftHtml = draft?.html ?? '';
  const draftPreheader = draft?.preheader ?? '';
  const draftSubject = draft?.subject ?? '';
  const draftText = draft?.text ?? '';

  const extractedVariables = useMemo(
    () =>
      editorOpen
        ? extractTemplateVariablesWithFallbacks(draftSubject, draftPreheader, draftHtml, draftText)
        : [],
    [editorOpen, draftSubject, draftPreheader, draftHtml, draftText]
  );

  const modalInitialFallbacks = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const core of CORE_VARIABLE_DEFS) {
      if (core.defaultFallback) merged[core.key] = core.defaultFallback;
    }
    for (const [k, v] of Object.entries(variableFallbacks)) {
      merged[k] = v;
    }
    for (const item of extractedVariables) {
      if (item.fallback) merged[item.key] = item.fallback;
    }
    for (const key of customVariables) {
      if (!(key in merged)) merged[key] = '';
    }
    return merged;
  }, [variableFallbacks, extractedVariables, customVariables]);

  const personalizationItems = useMemo(() => {
    const combinedText = `${draftSubject}\n${draftPreheader}\n${draftHtml}\n${draftText}`;
    const extractedMap = new Map(extractedVariables.map((item) => [item.key, item.fallback]));
    const activeSet = new Set(extractedVariables.map((item) => item.key));
    if (/\{\{\s*email(?:\|[^}]*)?\s*\}\}|\{\$email\}/i.test(combinedText)) activeSet.add('email');
    if (/\{\{\s*unsubscribe_url\s*\}\}/i.test(combinedText)) activeSet.add('unsubscribe_url');

    const seen = new Set<string>();
    const list: Array<{
      key: string;
      label: string;
      fallback: string;
      isCustom: boolean;
      isActive: boolean;
    }> = [];

    for (const core of CORE_PERSONALIZATION_VARS) {
      seen.add(core.tag);
      const assigned = variableFallbacks[core.tag] ?? extractedMap.get(core.tag) ?? '';
      list.push({
        key: core.tag,
        label: core.label,
        fallback: core.tag === 'unsubscribe_url' ? '' : assigned,
        isCustom: false,
        isActive: activeSet.has(core.tag),
      });
    }

    const customKeys = new Set<string>(customVariables);
    for (const item of extractedVariables) {
      if (!CORE_AND_SYSTEM_VAR_KEYS.has(item.key)) customKeys.add(item.key);
    }

    for (const rawKey of customKeys) {
      const key = normalizeVariableKey(rawKey);
      if (!key || seen.has(key) || CORE_AND_SYSTEM_VAR_KEYS.has(key)) continue;
      seen.add(key);
      list.push({
        key,
        label: humanizeVariableKey(key),
        fallback: variableFallbacks[key] ?? extractedMap.get(key) ?? '',
        isCustom: true,
        isActive: activeSet.has(key),
      });
    }

    return list;
  }, [draftSubject, draftPreheader, draftHtml, draftText, extractedVariables, variableFallbacks, customVariables]);

  const visualEditorCss = useMemo(() => {
    if (!editorOpen || codeMode) return '';
    return sanitizeForVisualEditor(stripPreheader(draftHtml)).scopedCss;
  }, [editorOpen, codeMode, draftHtml]);

  const sections = useMemo(
    () => (editorOpen && tab === 'text' ? extractSections(draftHtml) : []),
    [editorOpen, tab, draftHtml]
  );

  const checks = useMemo(() => {
    if (!editorOpen) return [];
    const out = buildOutgoingHtml(draftHtml, draftPreheader);
    const images = Array.from(new DOMParser().parseFromString(out, 'text/html').images);
    return [
      { label: 'Subject line added', ok: draftSubject.trim().length > 0, hint: 'Add one in the Setup tab.' },
      { label: 'Preview text added', ok: draftPreheader.trim().length > 0, hint: 'Add it in the Setup tab.' },
      { label: 'No scripts or unsafe code', ok: !/<script|\son[a-z]+\s*=\s*["']|\sformaction\s*=|(?:javascript|vbscript):|data:text\/html|expression\s*\(/i.test(draftHtml), hint: 'Unsafe code is removed on save.' },
      { label: 'Under 100 KB (Gmail limit)', ok: out.length <= 100000, hint: 'Gmail clips longer emails.' },
      { label: 'Images have alt text', ok: images.every((i) => i.alt.trim().length > 0), hint: 'Describe each image for screen readers.' },
      { label: 'Unsubscribe footer', ok: true, hint: 'Added automatically when you send.' },
    ];
  }, [editorOpen, draftHtml, draftPreheader, draftSubject]);

  /* ---------------------------- list actions ----------------------------- */

  const openEditor = useCallback((item?: TemplateListItem) => {
    setErrorMsg('');
    setNotice('');
    setCodeMode(false);
    setTab('setup');
    setQcOpen(false);
    setShowVariablesModal(false);
    lastRange.current = null;
    codeCaret.current = null;
    const baseHtml = item ? cleanHtml(stripPreheader(item.htmlBody)) : blankEmailHtml('Your update');
    const html =
      brandSettings && (!item || item.starter)
        ? injectSignatureIntoHtml(baseHtml, brandSettings)
        : baseHtml;
    const generated = htmlToText(html);
    const existing = item?.textBody || '';
    const sync = !item || item.starter || !existing.trim() || existing.trim() === generated;
    setSyncText(sync);
    const nextSubject = item ? item.subject : '';
    const nextPreheader = item ? item.preheader || '' : '';
    const nextText = item ? (sync ? generated : existing) : generated;

    const extracted = extractTemplateVariablesWithFallbacks(nextSubject, nextPreheader, html, nextText);
    const nextFallbacks: Record<string, string> = {};
    const nextCustom: string[] = [];
    for (const entry of extracted) {
      if (entry.fallback) nextFallbacks[entry.key] = entry.fallback;
      if (!CORE_AND_SYSTEM_VAR_KEYS.has(entry.key) && !nextCustom.includes(entry.key)) {
        nextCustom.push(entry.key);
      }
    }
    setVariableFallbacks(nextFallbacks);
    setCustomVariables(nextCustom);

    setDraft(
      item
        ? {
            id: item.starter ? undefined : item.id,
            name: item.name,
            subject: nextSubject,
            preheader: nextPreheader,
            html,
            text: nextText,
            category: item.category,
            attachments: item.attachments || [],
          }
        : {
            name: '',
            subject: '',
            preheader: '',
            html,
            text: generated,
            category: 'Newsletter',
            attachments: [],
          }
    );
    setEditorSyncKey((k) => k + 1);
  }, [brandSettings]);

  const duplicate = useCallback(
    async (item: TemplateListItem) => {
      try {
        await apiRequest('/api/templates', {
          method: 'POST',
          body: JSON.stringify({
            name: `${item.name} Copy`,
            subject: item.subject,
            htmlBody: item.htmlBody,
            textBody: item.textBody,
            preheader: item.preheader,
            attachments: item.attachments || [],
          }),
        });
        await load();
        setNotice(`Duplicated "${item.name}"`);
      } catch (e) {
        setErrorMsg(e instanceof ApiError ? e.message : 'Could not duplicate template');
      }
    },
    [load]
  );

  const toggleFavorite = useCallback(
    (id: string) => updateMeta((m) => ({ ...m, [id]: { ...m[id], favorite: !m[id]?.favorite } })),
    [updateMeta]
  );

  const toggleSelect = useCallback((id: string, checked: boolean) => {
    setSelected((current) => (checked ? [...current, id] : current.filter((x) => x !== id)));
  }, []);

  const removeSelected = async () => {
    if (!selected.length || !confirm(`Delete ${selected.length} selected template(s)?`)) return;
    setErrorMsg('');
    try {
      for (const id of selected) {
        await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
      }
      setSelected([]);
      await load();
      setNotice('Deleted selected template(s)');
    } catch (e) {
      setErrorMsg(e instanceof ApiError ? e.message : 'Could not delete selected template(s)');
    }
  };

  /* ---------------------------- editor actions --------------------------- */

  /** The one place the email HTML changes: keeps draft.html and draft.text in step. */
  const commitHtml = (nextHtml: string, refreshEditor = false) => {
    const generated = syncTextRef.current ? htmlToText(nextHtml) : null;
    if (draftRef.current) draftRef.current = { ...draftRef.current, html: nextHtml };
    setDraft((d) => (d ? { ...d, html: nextHtml, text: generated ?? d.text } : d));
    const editor = editorRef.current;
    if (refreshEditor && !codeMode && editor) {
      const { bodyHtml } = sanitizeForVisualEditor(
        personalizePreviewHtml(stripPreheader(nextHtml), previewRecipient, ['unsubscribe_url'], variableFallbacks, true)
      );
      editor.innerHTML = bodyHtml;
      lastRange.current = null;
    }
  };

  const syncCodeCaret = (ta: HTMLTextAreaElement) => {
    codeCaret.current = { start: ta.selectionStart, end: ta.selectionEnd };
  };

  /** Inserts pasted text or sanitized HTML at the active Selection/Range and notifies React via input event. */
  const insertPasteAtSelection = (editor: HTMLElement, content: { text: string } | { html: string }) => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editor.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        let node: Node;
        let after: Node | null;
        if ('text' in content) {
          node = document.createTextNode(content.text);
          after = node;
        } else {
          const fragment = range.createContextualFragment(content.html);
          after = fragment.lastChild;
          node = fragment;
        }
        range.insertNode(node);
        if (after) {
          range.setStartAfter(after);
          range.collapse(true);
        } else {
          range.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(range);
        lastRange.current = range.cloneRange();
      }
    }
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const insertIntoCode = (html: string, kind: 'block' | 'inline') => {
    const value = draftRef.current?.html ?? '';
    const caret = codeCaret.current;
    let next: string;
    let pos: number | null = null;
    if (caret && caret.start <= value.length) {
      const start = kind === 'block' ? snapToTagBoundary(value, caret.start) : caret.start;
      const end = kind === 'block' ? start : Math.max(start, Math.min(caret.end, value.length));
      const pad = kind === 'block' ? '\n' : '';
      next = value.slice(0, start) + pad + html + pad + value.slice(end);
      pos = start + pad.length + html.length + pad.length;
    } else {
      next = appendToMain(value, html, kind);
    }
    commitHtml(next);
    const ta = codeRef.current;
    if (ta && pos !== null) {
      const p = pos;
      codeCaret.current = { start: p, end: p };
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(p, p);
      });
    }
  };

  /**
   * Inserts HTML (blocks) or a {{tag}} (inline) into the email.
   * Visual: at the remembered caret, else inside the main content cell. Code: at the textarea caret, else appended.
   */
  const insertContent = (html: string, kind: 'block' | 'inline' = 'block') => {
    const cur = draftRef.current;
    if (!cur) return;
    if (codeMode) {
      insertIntoCode(html, kind);
      return;
    }
    const editor = editorRef.current;
    if (!editor) {
      commitHtml(appendToMain(cur.html, html, kind));
      return;
    }
    const { bodyHtml: shown } = sanitizeForVisualEditor(
      personalizePreviewHtml(html, previewRecipient, ['unsubscribe_url'], variableFallbacks, true)
    );
    const saved = lastRange.current;
    let range: Range;
    let fragment: DocumentFragment;
    if (saved && editor.contains(saved.commonAncestorContainer)) {
      range = saved.cloneRange();
      if (kind === 'block') {
        let node: Node | null = range.startContainer;
        let anchor: Element | null = null;
        while (node && node !== editor) {
          if (node instanceof Element && BLOCK_ANCESTORS.has(node.tagName)) {
            anchor = node.tagName === 'LI' ? node.closest('ul,ol') ?? node : node;
            break;
          }
          node = node.parentNode;
        }
        if (anchor) {
          range.setStartAfter(anchor);
          range.collapse(true);
        } else {
          range.collapse(false);
        }
      } else {
        range.deleteContents();
      }
      fragment = range.createContextualFragment(shown);
      const last = fragment.lastChild;
      range.insertNode(fragment);
      if (last) range.setStartAfter(last);
      range.collapse(true);
      if (last instanceof Element) last.scrollIntoView({ block: 'nearest' });
    } else {
      const container = findMainContainer(editor);
      range = document.createRange();
      range.selectNodeContents(container);
      range.collapse(false);
      fragment = range.createContextualFragment(kind === 'inline' ? INLINE_WRAP(shown) : shown);
      const last = fragment.lastChild;
      container.appendChild(fragment);
      if (last) range.setStartAfter(last);
      range.collapse(true);
      if (last instanceof Element) last.scrollIntoView({ block: 'nearest' });
    }
    editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    lastRange.current = range.cloneRange();
    const tagSource = html.includes('{{') ? ` ${html}` : '';
    const preservedStyles = extractSanitizedStyleTags(cur.html);
    commitHtml(
      preservedStyles +
        preservePersonalizationTags(editor.innerHTML, cur.html + tagSource, previewRecipient, variableFallbacks)
    );
  };

  const insertToken = (tag: string, fallback?: string) => {
    const token = tag === 'unsubscribe_url' ? '{{unsubscribe_url}}' : buildVariableToken(tag, fallback);
    insertContent(token, 'inline');
  };

  const removeCustomVariable = (key: string) => {
    const norm = normalizeVariableKey(key);
    if (!norm || CORE_AND_SYSTEM_VAR_KEYS.has(norm)) return;
    const nextFallbacks = { ...variableFallbacks };
    delete nextFallbacks[norm];
    setVariableFallbacks(nextFallbacks);
    setCustomVariables((prev) => prev.filter((k) => normalizeVariableKey(k) !== norm));
    const removedSet = new Set([norm]);
    setDraft((prev) => {
      if (!prev) return prev;
      const nextHtml = applyVariablesToText(prev.html, nextFallbacks, removedSet);
      return {
        ...prev,
        subject: applyVariablesToText(prev.subject, nextFallbacks, removedSet),
        preheader: applyVariablesToText(prev.preheader, nextFallbacks, removedSet),
        html: nextHtml,
        text: syncTextRef.current ? htmlToText(nextHtml) : applyVariablesToText(prev.text, nextFallbacks, removedSet),
      };
    });
    setEditorSyncKey((k) => k + 1);
    setNotice(`Removed {{${norm}}} from template.`);
  };

  const insertVideo = () => {
    const block = buildVideoBlock(videoUrl);
    if (!block) {
      setErrorMsg('Paste a full video link that starts with https://');
      return;
    }
    setErrorMsg('');
    insertContent(block, 'block');
    setVideoUrl('');
    setNotice('Video link added to your email.');
  };

  /** Text tab -> email: rewrite one text node in draft.html, keep every wrapper, style and {{tag}}. */
  const editSection = (index: number, value: string) => {
    const cur = draftRef.current;
    if (!cur) return;
    const root = document.createElement('div');
    root.innerHTML = cleanHtml(cur.html);
    const node = collectTextNodes(root)[index];
    if (!node) return;
    node.data = value.trim() === '' ? ZWSP : value;
    commitHtml(cleanHtml(root.innerHTML), true);
  };

  const toggleSync = (on: boolean) => {
    setSyncText(on);
    syncTextRef.current = on;
    if (on) setDraft((d) => (d ? { ...d, text: htmlToText(d.html) } : d));
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const body = {
        name: draft.name.trim() || 'Untitled template',
        subject: draft.subject.trim() || 'Untitled Email',
        htmlBody: buildOutgoingHtml(draft.html, draft.preheader),
        textBody: syncText ? htmlToText(draft.html) : draft.text,
        preheader: draft.preheader.trim() || null,
        attachments: draft.attachments,
      };
      if (draft.id) {
        const id = draft.id;
        await apiRequest(`/api/templates/${id}`, { method: 'PUT', body: JSON.stringify(body) });
        updateMeta((m) => ({ ...m, [id]: { ...m[id], category: draft.category } }));
      } else {
        const r = await apiRequest<{ template: Template }>('/api/templates', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        const newId = r.template.id;
        setDraft((d) => (d ? { ...d, id: newId } : d));
        updateMeta((m) => ({ ...m, [newId]: { category: draft.category } }));
      }
      await load();
      setNotice('Saved just now');
    } catch (e) {
      setErrorMsg(e instanceof ApiError ? e.message : 'Could not save template');
    } finally {
      setBusy(false);
    }
  };

  const importHtml = async (file: File, replaceInEditor = false) => {
    if (!/\.html?$/i.test(file.name)) {
      setErrorMsg('Please choose an .html or .htm file.');
      return;
    }
    if (file.size > MAX_HTML_BYTES) {
      setErrorMsg('That HTML file is larger than 2 MB.');
      return;
    }
    setErrorMsg('');
    const source = await file.text();
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    const extractedTitle = parsed.querySelector('title')?.textContent?.trim() || '';
    const { preheader: embeddedPreheader, cleanedHtml: strippedSource } = extractEmbeddedPreheader(
      cleanHtml(source)
    );
    const html = strippedSource || cleanHtml(source);
    const generated = htmlToText(html);
    if (!replaceInEditor) setSyncText(true);
    setDraft((d) =>
      replaceInEditor && d
        ? {
            ...d,
            html,
            preheader: d.preheader.trim() ? d.preheader : embeddedPreheader,
            subject: d.subject.trim() ? d.subject : extractedTitle,
            text: syncTextRef.current ? generated : d.text,
          }
        : {
            name: file.name.replace(/\.(html?)$/i, ''),
            subject: extractedTitle,
            preheader: embeddedPreheader,
            html,
            text: generated,
            category: 'Newsletter',
            attachments: [],
          }
    );
    const extracted = extractTemplateVariablesWithFallbacks(extractedTitle, embeddedPreheader, html, generated);
    if (!replaceInEditor) {
      const nextFallbacks: Record<string, string> = {};
      const nextCustom: string[] = [];
      for (const entry of extracted) {
        if (entry.fallback) nextFallbacks[entry.key] = entry.fallback;
        if (!CORE_AND_SYSTEM_VAR_KEYS.has(entry.key) && !nextCustom.includes(entry.key)) {
          nextCustom.push(entry.key);
        }
      }
      setVariableFallbacks(nextFallbacks);
      setCustomVariables(nextCustom);
    } else {
      setVariableFallbacks((prev) => {
        const merged = { ...prev };
        for (const entry of extracted) {
          if (entry.fallback && !merged[entry.key]) merged[entry.key] = entry.fallback;
        }
        return merged;
      });
      setCustomVariables((prev) => {
        const next = [...prev];
        for (const entry of extracted) {
          if (!CORE_AND_SYSTEM_VAR_KEYS.has(entry.key) && !next.includes(entry.key)) {
            next.push(entry.key);
          }
        }
        return next;
      });
    }
    lastRange.current = null;
    codeCaret.current = null;
    setCodeMode(true);
    setTab('setup');
    setEditorSyncKey((k) => k + 1);
    setNotice(
      source.length > 100000
        ? 'HTML imported and sanitized. Gmail may clip files over 100 KB.'
        : 'HTML imported and sanitized. Edit it here and watch the live preview.'
    );
  };

  const addAttachment = (attachment: AttachmentMeta) => {
    setDraft((d) =>
      d && !d.attachments.some((a) => a.url === attachment.url) ? { ...d, attachments: [...d.attachments, attachment] } : d
    );
  };

  /** Images insert directly into the email body; documents attach as files. */
  const uploadMedia = async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const isImage = IMAGE_TYPES.includes(file.type) || IMAGE_EXTS.includes(extOf(file.name));
    try {
      const r = await apiRequest<{ asset: MediaAsset }>('/api/media/upload', { method: 'POST', body: form });
      const ext = extOf(file.name);
      if (isImage) {
        const alt = (r.asset.originalFilename || file.name).replace(/\.[^.]+$/, '');
        const imageUrl = resolveMediaUrl(r.asset.secureUrl, r.asset.publicId);
        insertContent(
          `<img src="${escapeAttr(imageUrl)}" alt="${escapeAttr(alt)}" style="max-width:100%;height:auto;display:block;border-radius:10px;margin:12px 0;" />`,
          'block'
        );
        setNotice(`${file.name} inserted into email body.`);
      } else {
        addAttachment({
          filename: withExtension(r.asset.originalFilename || file.name, ext),
          url: r.asset.secureUrl,
          contentType: r.asset.contentType || file.type || guessContentType(ext),
        });
        setNotice(`${file.name} attached to this email.`);
      }
    } catch (e) {
      setErrorMsg(e instanceof ApiError ? e.message : 'File upload failed');
    }
  };

  const handleFiles = async (files: File[]) => {
    if (!files.length) return;
    setErrorMsg('');
    setUploading(true);
    try {
      for (const file of files) {
        const problem = validateUpload(file);
        if (problem) {
          setErrorMsg(problem);
          continue;
        }
        await uploadMedia(file);
      }
    } finally {
      setUploading(false);
    }
  };

  const openGallery = async () => {
    setShowGallery(true);
    setGalleryLoading(true);
    setGalleryError('');
    try {
      const r = await apiRequest<{ assets?: MediaAsset[] }>('/api/media');
      setGalleryAssets(Array.isArray(r?.assets) ? r.assets : []);
    } catch (e) {
      setGalleryAssets([]);
      setGalleryError(e instanceof ApiError ? e.message : 'Could not load your media library');
    } finally {
      setGalleryLoading(false);
    }
  };

  const pickAsset = (asset: MediaAsset) => {
    const resolvedUrl = resolveMediaUrl(asset.secureUrl, asset.publicId);
    const ext = (asset.format || extOf(resolvedUrl.split('?')[0])).toLowerCase();
    const base = asset.originalFilename || (asset.publicId || 'file').split('/').pop() || 'file';
    const filename = withExtension(base, ext);
    if (!isDocAsset(asset)) {
      const alt = base.replace(/\.[^.]+$/, '');
      insertContent(
        `<img src="${escapeAttr(resolvedUrl)}" alt="${escapeAttr(alt)}" style="max-width:100%;height:auto;display:block;border-radius:10px;margin:12px 0;" />`,
        'block'
      );
      setNotice(`${filename} inserted into email body.`);
    } else {
      addAttachment({ filename, url: asset.secureUrl, contentType: asset.contentType || guessContentType(ext) });
      setNotice(`${filename} attached to this email.`);
    }
    setShowGallery(false);
  };

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  /* ------------------------------ editor view ---------------------------- */

  const brandSignatureModal = showBrandSettings ? (
    <BrandSignatureModal
      initialSettings={brandSettings}
      onClose={() => setShowBrandSettings(false)}
      onSaved={(updated) => {
        setBrandSettings(updated);
        setDraft((prev) => {
          if (!prev) return prev;
          const updatedHtml = injectSignatureIntoHtml(prev.html, updated);
          return {
            ...prev,
            html: updatedHtml,
            text: syncText ? htmlToText(updatedHtml) : prev.text,
          };
        });
        setEditorSyncKey((k) => k + 1);
        setNotice('Brand signature settings updated.');
      }}
    />
  ) : null;

  const templateVariablesModal =
    showVariablesModal && draft ? (
      <TemplateVariablesModal
        subject={draft.subject}
        htmlBody={draft.html}
        initialFallbacks={modalInitialFallbacks}
        allowInsert
        onInsert={(token) => {
          insertContent(token, 'inline');
          setNotice(`Inserted ${token} into your email.`);
        }}
        onApply={({ fallbacks, removedKeys }) => {
          const removedSet = new Set(removedKeys.map((k) => normalizeVariableKey(k)).filter(Boolean));
          const cleanedFallbacks: Record<string, string> = {};
          for (const [k, v] of Object.entries(fallbacks)) {
            const norm = normalizeVariableKey(k);
            if (norm && !removedSet.has(norm)) {
              cleanedFallbacks[norm] = v;
            }
          }
          setVariableFallbacks(cleanedFallbacks);
          setCustomVariables(
            Object.keys(cleanedFallbacks).filter((k) => !CORE_AND_SYSTEM_VAR_KEYS.has(k))
          );
          setDraft((prev) => {
            if (!prev) return prev;
            const nextSubject = applyVariablesToText(prev.subject, cleanedFallbacks, removedSet);
            const nextPreheader = applyVariablesToText(prev.preheader, cleanedFallbacks, removedSet);
            const nextHtml = applyVariablesToText(prev.html, cleanedFallbacks, removedSet);
            const nextText = syncText
              ? htmlToText(nextHtml)
              : applyVariablesToText(prev.text, cleanedFallbacks, removedSet);
            return {
              ...prev,
              subject: nextSubject,
              preheader: nextPreheader,
              html: nextHtml,
              text: nextText,
            };
          });
          setEditorSyncKey((k) => k + 1);
          setNotice('Template variables and fallback values updated.');
        }}
        onClose={() => setShowVariablesModal(false)}
      />
    ) : null;

  if (draft) {
    const width = DEVICE_WIDTH[device];
    const failing = checks.filter((c) => !c.ok).length;
    const subjectLen = draft.subject.length;
    const previewSubject = personalizePreviewHtml(draft.subject, previewRecipient, [], variableFallbacks);
    const previewPreheader = personalizePreviewHtml(draft.preheader, previewRecipient, [], variableFallbacks);

    const editorOverlay = (
      <div data-theme={theme} className="tp-studio fixed inset-0 z-[100] flex min-h-0 flex-col">
        <style>{STUDIO_CSS}</style>

        <header className="tp-glass tp-aside relative z-30 flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
          <button type="button" onClick={() => setDraft(null)} title="Back to templates" className="tp-btn">
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>

          <input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="Template name"
            aria-label="Template name"
            className="tp-input !w-44 !text-sm !font-semibold"
          />

          <select
            aria-label="Template category"
            value={draft.category}
            onChange={(e) => setDraft({ ...draft, category: e.target.value as Category })}
            className="tp-input !w-auto"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <span className="tp-muted hidden min-w-0 max-w-[12rem] truncate text-xs lg:inline" role="status">
            <Check className="mr-1 inline h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            {notice || 'Draft'}
          </span>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="tp-seg" role="group" aria-label="Theme">
              <span className="tp-muted flex items-center px-1.5" aria-hidden="true">
                <Palette className="h-4 w-4" />
              </span>
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={`${t.label} theme`}
                  aria-label={`${t.label} theme`}
                  aria-pressed={theme === t.id}
                  onClick={() => chooseTheme(t.id)}
                  className="tp-btn !px-2"
                >
                  <span className="h-3.5 w-3.5 rounded-full border border-white/40" style={{ background: t.swatch }} />
                  <span className="hidden xl:inline">{t.label}</span>
                </button>
              ))}
            </div>

            <div className="tp-seg" role="group" aria-label="Device preview">
              <button type="button" title="Desktop preview" aria-label="Desktop preview" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')} className="tp-btn !px-2.5">
                <Monitor className="h-4 w-4" />
              </button>
              <button type="button" title="Tablet preview" aria-label="Tablet preview" aria-pressed={device === 'tablet'} onClick={() => setDevice('tablet')} className="tp-btn !px-2.5">
                <Tablet className="h-4 w-4" />
              </button>
              <button type="button" title="Mobile preview" aria-label="Mobile preview" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')} className="tp-btn !px-2.5">
                <Smartphone className="h-4 w-4" />
              </button>
            </div>

            <button type="button" aria-pressed={dark} onClick={() => setDark((v) => !v)} className="tp-btn">
              <Moon className="h-4 w-4" />
              Dark mail
            </button>

            <div className="relative">
              <button
                type="button"
                aria-expanded={qcOpen}
                aria-haspopup="dialog"
                onClick={() => setQcOpen((v) => !v)}
                className="tp-btn"
              >
                <ShieldCheck className="h-4 w-4" />
                Quality checks
                {failing > 0 && (
                  <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-amber-950">{failing}</span>
                )}
              </button>
              {qcOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close quality checks"
                    className="fixed inset-0 z-10 cursor-default bg-transparent"
                    onClick={() => setQcOpen(false)}
                  />
                  <div className="tp-pop max-w-[calc(100vw-2rem)]" role="dialog" aria-label="Quality checks">
                    <h2 className="tp-title mb-2 text-sm font-semibold">Quality checks</h2>
                    <ul className="space-y-1.5">
                      {checks.map((c) => (
                        <li key={c.label} className="tp-chip !items-start">
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                              c.ok ? 'bg-emerald-400 text-emerald-950' : 'bg-amber-400 text-amber-950'
                            }`}
                          >
                            {c.ok ? <Check className="h-3 w-3" /> : '!'}
                          </span>
                          <span className="min-w-0 text-xs">
                            <span className="tp-title block font-semibold">{c.label}</span>
                            {!c.ok && <span className="tp-muted block">{c.hint}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>

            <button type="button" disabled={busy} onClick={() => void save()} className="tp-btn tp-btn-primary">
              {busy ? 'Saving…' : 'Save template'}
            </button>
          </div>
        </header>

        {errorMsg && (
          <div role="alert" className="border-b border-rose-300/40 bg-rose-500/90 px-4 py-2 text-xs font-medium text-white">
            {errorMsg}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* ------------------------------ Tools ------------------------------ */}
          <aside className="tp-glass tp-aside max-h-[40vh] w-full shrink-0 overflow-y-auto border-b p-3 md:max-h-none md:w-72 md:border-b-0 md:border-r lg:w-80">
            <h2 className="tp-title mb-2 px-1 text-sm font-semibold">Tools</h2>
            <div className="tp-seg mb-3 grid w-full grid-cols-4" role="tablist" aria-label="Tools">
              {TOOL_TABS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  id={`tp-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls={`tp-panel-${id}`}
                  onClick={() => setTab(id)}
                  className="tp-btn tp-tab"
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>

            {tab === 'setup' && (
              <div id="tp-panel-setup" className="space-y-3" role="tabpanel" aria-labelledby="tp-tab-setup">
                <section className="tp-card">
                  <label htmlFor="tp-subject" className="tp-title mb-1 flex items-center justify-between text-xs font-semibold">
                    Subject line
                    <span className={`text-[11px] font-medium ${subjectLen > 60 ? 'text-amber-400' : 'tp-muted'}`}>{subjectLen}/60</span>
                  </label>
                  <input
                    id="tp-subject"
                    value={draft.subject}
                    onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                    placeholder="A clear subject for your email"
                    className="tp-input"
                  />
                  {subjectLen > 60 && <p className="mt-1 text-[11px] text-amber-400">Long subjects may be cut off on phones.</p>}
                  <label htmlFor="tp-preheader" className="tp-title mb-1 mt-3 block text-xs font-semibold">
                    Preview text
                  </label>
                  <input
                    id="tp-preheader"
                    value={draft.preheader}
                    onChange={(e) => setDraft({ ...draft, preheader: e.target.value })}
                    placeholder="A short summary shown next to the subject"
                    className="tp-input"
                  />
                  <p className="tp-muted mt-2 text-[11px] leading-4">
                    Hidden inside the email and shown by most inboxes next to the subject.
                  </p>
                </section>
                  <label className="tp-btn w-full cursor-pointer">
                    <Upload className="h-4 w-4" />
                    Replace with .html file
                    <input
                      type="file"
                      accept=".html,.htm"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void importHtml(file, true);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (!draft || !brandSettings) return;
                      const updatedHtml = injectSignatureIntoHtml(draft.html, brandSettings);
                      setDraft({
                        ...draft,
                        html: updatedHtml,
                        text: syncText ? htmlToText(updatedHtml) : draft.text,
                      });
                      setEditorSyncKey((k) => k + 1);
                      setNotice('Applied saved Brand Signature & WhatsApp block.');
                    }}
                    disabled={!brandSettings}
                    className="tp-btn w-full"
                  >
                    <Signature className="h-4 w-4" />
                    Sync Brand Signature
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBrandSettings(true)}
                    className="tp-btn w-full"
                  >
                    Edit Signature &amp; Attributes
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVariablesModal(true)}
                    className="tp-btn w-full"
                  >
                    <Braces className="h-4 w-4" />
                    Add / Manage Variables
                  </button>
                </div>
              )}

            {tab === 'blocks' && (
              <div id="tp-panel-blocks" className="space-y-3" role="tabpanel" aria-labelledby="tp-tab-blocks">
                <section className="tp-card">
                  <h3 className="tp-title mb-2 flex items-center gap-1.5 text-xs font-semibold">
                    <Video className="h-4 w-4" />
                    Video link
                  </h3>
                  <div className="flex gap-2">
                    <input
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') insertVideo();
                      }}
                      placeholder="https://youtube.com/watch?v=…"
                      aria-label="Video link"
                      className="tp-input"
                    />
                    <button type="button" onClick={insertVideo} className="tp-btn tp-btn-primary">
                      Add
                    </button>
                  </div>
                  <p className="tp-muted mt-2 text-[11px] leading-4">
                    Inboxes can’t play video, so this adds a clickable thumbnail that opens the video.
                  </p>
                </section>

                <section className="tp-card">
                  <h3 className="tp-title mb-2 flex items-center gap-1.5 text-xs font-semibold">
                    <Braces className="h-4 w-4" />
                    Personalization
                  </h3>
                  <div className="space-y-1.5">
                    {personalizationItems.map((v) => {
                      const token =
                        v.key === 'unsubscribe_url'
                          ? '{{unsubscribe_url}}'
                          : buildVariableToken(v.key, v.fallback);
                      return (
                        <div key={v.key} className="tp-chip justify-between">
                          <button
                            type="button"
                            title={`Insert ${token}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => insertToken(v.key, v.fallback)}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                          >
                            <span className="min-w-0">
                              <span className="tp-title block truncate text-xs font-semibold">
                                {v.label}
                              </span>
                              <span className="tp-muted block truncate font-mono text-[10px]">
                                {token}
                                {v.isActive ? ' · active' : ''}
                              </span>
                            </span>
                            {v.fallback && (
                              <span
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                style={{ background: 'var(--panel)', color: 'var(--muted)' }}
                              >
                                {v.fallback}
                              </span>
                            )}
                          </button>
                          {v.isCustom && (
                            <button
                              type="button"
                              aria-label={`Remove ${v.key} variable`}
                              title={`Remove {{${v.key}}}`}
                              onClick={() => removeCustomVariable(v.key)}
                              className="shrink-0 rounded p-1 text-rose-400 hover:bg-rose-500/15"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowVariablesModal(true)}
                    className="tp-btn mt-2.5 w-full"
                  >
                    <Braces className="h-4 w-4" />
                    Add / Manage Variables
                  </button>
                  <p className="tp-muted mt-2 text-[11px]">
                    Inserted at your cursor. Assign fallbacks so missing contact fields never send blank.
                  </p>
                </section>
              </div>
            )}

            {tab === 'media' && (
              <div id="tp-panel-media" className="space-y-3" role="tabpanel" aria-labelledby="tp-tab-media">
                <section className="tp-card">
                  <label className="tp-btn tp-btn-primary w-full cursor-pointer !py-2.5">
                    <Upload className="h-4 w-4" />
                    {uploading ? 'Uploading…' : 'Upload image or file'}
                    <input
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.doc,.docx,.csv,.txt"
                      disabled={uploading}
                      className="sr-only"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = '';
                        void handleFiles(files);
                      }}
                    />
                  </label>
                  <button type="button" disabled={galleryLoading} onClick={() => void openGallery()} className="tp-btn mt-2 w-full">
                    <Images className="h-4 w-4" />
                    Choose from library
                  </button>
                  <p className="tp-muted mt-2 text-[11px] leading-4">
                    Uploaded images are inserted directly into the email body; documents are attached as files (up to 10 MB each). You can also drag files onto the canvas or paste an image.
                  </p>
                </section>

                <section className="tp-card">
                  <h3 className="tp-title mb-2 flex items-center gap-1.5 text-xs font-semibold">
                    <Paperclip className="h-4 w-4" />
                    Attachments ({draft.attachments.length})
                  </h3>
                  {draft.attachments.length === 0 ? (
                    <p className="tp-muted text-[11px]">No attachments yet.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {draft.attachments.map((file, index) => (
                        <li key={`${file.url}-${index}`} className="tp-chip">
                          <FileText className="h-4 w-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate text-[11px]" title={file.filename}>
                            {file.filename}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${file.filename}`}
                            onClick={() => setDraft({ ...draft, attachments: draft.attachments.filter((_, i) => i !== index) })}
                            className="rounded p-1 hover:bg-rose-500/30"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {tab === 'text' && (
              <div id="tp-panel-text" className="space-y-3" role="tabpanel" aria-labelledby="tp-tab-text">
                <section className="tp-card">
                  <h3 className="tp-title mb-1 text-xs font-semibold">Edit email text</h3>
                  <p className="tp-muted mb-2 text-[11px] leading-4">
                    Change the words here and the email updates instantly. Styles, buttons and {'{{tags}}'} stay as they are.
                  </p>
                  {sections.length === 0 ? (
                    <p className="tp-muted text-[11px]">No text yet. Type directly in the email or switch to Code mode to add HTML.</p>
                  ) : (
                    <ul className="space-y-2">
                      {sections.map((sec) => (
                        <li key={sec.index}>
                          <label className="tp-muted mb-0.5 block text-[11px] font-medium" htmlFor={`tp-sec-${sec.index}`}>
                            {sec.label}
                          </label>
                          <textarea
                            id={`tp-sec-${sec.index}`}
                            value={sec.value}
                            rows={Math.min(6, Math.max(1, Math.ceil(sec.value.length / 34)))}
                            onChange={(e) => editSection(sec.index, e.target.value)}
                            className="tp-input !resize-none"
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="tp-card">
                  <label className="tp-title flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold">
                    Sync text with email
                    <input
                      type="checkbox"
                      checked={syncText}
                      onChange={(e) => toggleSync(e.target.checked)}
                      style={{ accentColor: 'var(--accent)' }}
                      className="h-4 w-4"
                    />
                  </label>
                  <p className="tp-muted mb-2 mt-1 text-[11px] leading-4">
                    {syncText
                      ? 'The plain-text version below is generated from your email and updates as you edit.'
                      : 'The plain-text version is separate now. Edit it freely; it will not change with the email.'}
                  </p>
                  <textarea
                    aria-label="Plain-text version"
                    value={draft.text}
                    readOnly={syncText}
                    onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                    rows={8}
                    placeholder="Shown by email apps that can’t display formatted emails."
                    className="tp-input !text-xs"
                  />
                  {!syncText && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft({ ...draft, text: htmlToText(draft.html) });
                        setNotice('Plain text regenerated from your email.');
                      }}
                      className="tp-btn mt-2 w-full"
                    >
                      <Sparkles className="h-4 w-4" />
                      Regenerate from email
                    </button>
                  )}
                </section>
              </div>
            )}
          </aside>

          {/* ------------------------------ Canvas ----------------------------- */}
          <main
            className="relative min-w-0 flex-1 overflow-y-auto p-4"
            onDragOver={(e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragActive(false);
            }}
            onDrop={(e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              setDragActive(false);
              void handleFiles(Array.from(e.dataTransfer.files));
            }}
          >
            {dragActive && <div className="tp-drop">Drop images or files to attach them</div>}

            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
              <div className="tp-seg" role="group" aria-label="Editor mode">
                <button
                  type="button"
                  aria-pressed={!codeMode}
                  onClick={() => {
                    setCodeMode(false);
                    setEditorSyncKey((k) => k + 1);
                  }}
                  className="tp-btn"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Visual
                </button>
                <button type="button" aria-pressed={codeMode} onClick={() => setCodeMode(true)} className="tp-btn">
                  <Code2 className="h-3.5 w-3.5" />
                  Code
                </button>
              </div>
              <div className="flex items-center gap-2">
                <label className="tp-muted text-xs" htmlFor="preview-recipient">
                  Preview as
                </label>
                <select
                  id="preview-recipient"
                  value={previewRecipient}
                  onChange={(e) => setPreviewRecipient(Number(e.target.value))}
                  className="tp-input !w-auto"
                >
                  <option value={0}>Alex · Acme Studio</option>
                  <option value={1}>Sam · Brightside Co.</option>
                  <option value={2}>Missing Contact Info (Fallback)</option>
                </select>
                <span className="tp-muted text-xs">{width}px</span>
              </div>
            </div>

            <div className="tp-card mx-auto mt-3 flex max-w-5xl items-center gap-3 !py-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}>
                <Mail className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="tp-muted text-[11px] font-medium">Inbox preview</p>
                <p className="tp-title truncate text-sm font-semibold">{previewSubject || 'Your subject line will appear here'}</p>
                <p className="tp-muted truncate text-xs">{previewPreheader || 'Your preview text will appear here'}</p>
              </div>
            </div>

            {codeMode ? (
              <div className="mx-auto mt-4 grid max-w-5xl gap-4 lg:grid-cols-2">
                <textarea
                  ref={codeRef}
                  value={draft.html}
                  spellCheck={false}
                  aria-label="Email HTML code"
                  onChange={(e) => commitHtml(e.target.value)}
                  onSelect={(e) => syncCodeCaret(e.currentTarget)}
                  onClick={(e) => syncCodeCaret(e.currentTarget)}
                  onKeyUp={(e) => syncCodeCaret(e.currentTarget)}
                  className="tp-code h-[calc(100dvh-15rem)] min-h-[380px]"
                />
                <iframe
                  title="Live preview"
                  sandbox=""
                  srcDoc={buildPreviewDoc(draft.html, dark, device, previewRecipient, brandSettings, variableFallbacks)}
                  style={{ maxWidth: width }}
                  className="mx-auto h-[calc(100dvh-15rem)] min-h-[380px] w-full rounded-2xl border border-white/30 bg-white shadow-lg"
                />
              </div>
            ) : (
              <div className="mx-auto mt-4 flex max-w-5xl justify-center rounded-2xl border p-4" style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}>
                <div
                  style={{ width, maxWidth: '100%' }}
                  className={`min-h-[480px] overflow-hidden rounded-lg shadow-2xl ${dark ? 'bg-gray-900 text-gray-100' : 'bg-white text-slate-900'}`}
                >
                  {visualEditorCss && <style>{visualEditorCss}</style>}
                  <div
                    ref={editorRef}
                    data-tp-visual-editor="1"
                    contentEditable
                    suppressContentEditableWarning
                    spellCheck
                    aria-label="Email content editor"
                    onInput={(e) => {
                      const currentHtml = draftRef.current?.html ?? '';
                      const preservedStyles = extractSanitizedStyleTags(currentHtml);
                      commitHtml(
                        preservedStyles +
                          preservePersonalizationTags(
                            e.currentTarget.innerHTML,
                            currentHtml,
                            previewRecipient,
                            variableFallbacks
                          )
                      );
                    }}
                    onPaste={(e) => {
                      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
                      if (files.length) {
                        e.preventDefault();
                        void handleFiles(files);
                        return;
                      }
                      const text = e.clipboardData?.getData('text/plain');
                      if (text) {
                        e.preventDefault();
                        insertPasteAtSelection(e.currentTarget, { text });
                        return;
                      }
                      const pastedHtml = e.clipboardData?.getData('text/html');
                      if (pastedHtml) {
                        e.preventDefault();
                        const { bodyHtml } = sanitizeForVisualEditor(pastedHtml);
                        insertPasteAtSelection(e.currentTarget, { html: bodyHtml });
                      }
                    }}
                    className="min-h-[480px] max-w-full overflow-x-hidden p-5 outline-none [overflow-wrap:anywhere] [word-wrap:break-word] [box-sizing:border-box] [&_img]:h-auto [&_img]:max-w-full [&_table]:max-w-full"
                  />
                </div>
              </div>
            )}

            <p className="tp-muted mx-auto mt-3 max-w-5xl text-xs leading-5">
              {codeMode
                ? 'Edit the HTML on the left and the preview updates as you type. Names shown are examples; {{tags}} are kept when you save.'
                : 'Click the email to edit it. Names shown are examples; {{tags}} stay in your template. Use the Tools to add videos, personalization and attachments.'}
            </p>
          </main>
        </div>

        {showGallery && (
          <Modal title="Your media library" onClose={() => setShowGallery(false)} wide>
            {galleryLoading ? (
              <div role="status" className="py-8 text-center text-xs text-slate-500">Loading your media…</div>
            ) : galleryError ? (
              <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">{galleryError}</div>
            ) : galleryAssets.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Nothing here yet. Upload an image or file from the Media tab and it will appear here.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {galleryAssets.map((asset) => (
                  <button
                    key={asset.publicId}
                    type="button"
                    onClick={() => pickAsset(asset)}
                    className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left hover:border-teal-600"
                  >
                    {isDocAsset(asset) ? (
                      <div className="flex h-28 items-center justify-center bg-indigo-50">
                        <FileText className="h-9 w-9 text-indigo-500" />
                      </div>
                    ) : (
                      <img
                        src={resolveMediaUrl(asset.secureUrl, asset.publicId)}
                        alt={asset.originalFilename || asset.publicId}
                        className="h-28 w-full object-cover transition group-hover:scale-105"
                      />
                    )}
                    <div className="truncate px-2 py-1.5 text-[11px] text-slate-600">
                      {asset.originalFilename || 'Attach to email'}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Modal>
        )}
        {brandSignatureModal}
        {templateVariablesModal}
      </div>
    );

    return typeof document === 'undefined' ? editorOverlay : createPortal(editorOverlay, document.body);
  }

  /* ------------------------------- list view ------------------------------ */

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-teal-700" />
            <h1 className="text-xl font-semibold text-slate-900">Email Template Studio</h1>
          </div>
          <p className="mt-1 text-sm text-slate-600">Build an email once, then reuse it for your campaigns. No HTML knowledge needed.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBrandSettings(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
          >
            <Signature className="h-4 w-4" />
            Brand Signature
          </button>

          <button
            type="button"
            onClick={() => setShowAutoCreator(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3 text-xs font-medium text-teal-900 hover:bg-teal-100"
          >
            <Sparkles className="h-4 w-4" />
            Auto-Create Template
          </button>

          <label className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-medium text-indigo-900 hover:bg-indigo-100 focus-within:outline focus-within:outline-2 focus-within:outline-indigo-500">
            <Upload className="mr-1.5 inline h-4 w-4" />
            Upload .html
            <input
              type="file"
              accept=".html,.htm"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importHtml(f);
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => openEditor()}
            className="inline-flex h-9 items-center rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            <Plus className="mr-1.5 inline h-4 w-4" />
            New template
          </button>
        </div>
      </header>

      {/* Reusable Brand Signature Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Signature className="h-4 w-4 text-teal-700" />
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Active Email Signature &amp; Brand Attributes
              </span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                Auto-embedded in generated emails
              </span>
            </div>
            <p className="text-xs text-slate-600">
              {brandSettings ? (
                <>
                  <strong>{brandSettings.signatureText.replace(/\r?\n/g, ' · ')}</strong> &nbsp;|&nbsp; WhatsApp:{' '}
                  <a
                    href={brandSettings.whatsappUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-emerald-700 underline"
                  >
                    {brandSettings.whatsappNumber}
                  </a>{' '}
                  &nbsp;|&nbsp; {brandSettings.contactEmail} &nbsp;|&nbsp; {brandSettings.contactPhone}
                </>
              ) : (
                'Loading saved signature attributes...'
              )}
            </p>
            {brandSettings && brandSettings.attributes.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {brandSettings.attributes.map((attr) => (
                  <span
                    key={attr.id}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                  >
                    <strong className="text-slate-900">{attr.label}:</strong> {attr.value}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowBrandSettings(true)}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Add / Edit Signature Attributes
          </button>
        </div>
      </div>

      <div className="grid gap-3 rounded-2xl border border-white/70 bg-gradient-to-r from-teal-50/80 to-indigo-50/80 p-4 backdrop-blur-xl sm:grid-cols-4">
        {[
          ['1', 'Create', 'Start with a blank email, upload HTML, or use AI.'],
          ['2', 'Edit', 'Click the message to customize copy and variables.'],
          ['3', 'Preview', 'Check desktop, tablet, and mobile.'],
          ['4', 'Save', 'Save it to reuse in a campaign.'],
        ].map(([number, title, description]) => (
          <div key={number} className="flex gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">{number}</span>
            <div>
              <p className="text-xs font-semibold text-slate-800">{title}</p>
              <p className="mt-0.5 text-xs leading-4 text-slate-600">{description}</p>
            </div>
          </div>
        ))}
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
          {notice}
        </div>
      )}

      <div className="relative z-20 flex flex-wrap items-center gap-2.5 overflow-visible rounded-2xl border border-white/70 bg-white/75 p-3 shadow-xs backdrop-blur-xl">
        <div className="flex h-9 min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/15">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search templates"
            aria-label="Search templates"
            className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
          />
        </div>

        <div className="relative inline-flex items-center">
          <select
            aria-label="Category filter"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as Category | 'All');
              setPage(1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.blur();
            }}
            className="h-9 min-w-[140px] appearance-none rounded-xl border border-slate-200 bg-white pl-3 pr-8 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          >
            <option value="All">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
        </div>

        <button
          type="button"
          aria-pressed={favoritesOnly}
          onClick={() => {
            setFavoritesOnly((v) => !v);
            setPage(1);
          }}
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition ${
            favoritesOnly ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Star className="h-3.5 w-3.5" fill={favoritesOnly ? 'currentColor' : 'none'} />
          Favorites
        </button>

        <button
          type="button"
          aria-label="Grid view"
          aria-pressed={view === 'grid'}
          onClick={() => setView('grid')}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${view === 'grid' ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          <Grid2X2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="List view"
          aria-pressed={view === 'list'}
          onClick={() => setView('list')}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${view === 'list' ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          <List className="h-4 w-4" />
        </button>

        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => void removeSelected()}
            className="h-9 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100"
          >
            Delete selected ({selected.length})
          </button>
        )}
      </div>

      <div className={view === 'grid' ? 'grid gap-4 sm:grid-cols-2 xl:grid-cols-4' : 'space-y-2'}>
        {paginatedTemplates.items.map((item) => (
          <TemplateCard
            key={item.id}
            item={item}
            view={view}
            favorite={Boolean(meta[item.id]?.favorite)}
            selected={selected.includes(item.id)}
            brandSettings={brandSettings}
            onOpen={openEditor}
            onDuplicate={duplicate}
            onToggleFavorite={toggleFavorite}
            onToggleSelect={toggleSelect}
          />
        ))}
      </div>

      {!paginatedTemplates.items.length && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center">
          <p className="text-sm font-medium text-slate-700">
            {templates.length === 0 ? 'No templates yet' : 'No templates match your filters.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {templates.length === 0
              ? 'Create your first email template from scratch, upload an HTML file, or generate one with Gemini.'
              : 'Try adjusting your search query, category filter, or favorites toggle.'}
          </p>
          {templates.length === 0 && (
            <button
              type="button"
              onClick={() => openEditor()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-teal-700"
            >
              <Plus className="h-4 w-4" />
              Create Template
            </button>
          )}
        </div>
      )}

      <PaginationFooter
        currentPage={paginatedTemplates.currentPage}
        pageSize={pageSize}
        totalItems={paginatedTemplates.totalItems}
        itemCountOnPage={paginatedTemplates.items.length}
        itemLabel="templates"
        onPageChange={(next) => setPage(next)}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setPage(1);
        }}
      />

      {brandSignatureModal}

      {showAutoCreator && (
        <TemplateCreatorModal
          onClose={() => setShowAutoCreator(false)}
          onSaved={load}
          onUseDraft={(generated: GeneratedDraft) => {
            setShowAutoCreator(false);
            openEditor({
              id: '',
              name: generated.name,
              subject: generated.subject,
              htmlBody: generated.htmlBody,
              textBody: generated.textBody,
              preheader: generated.preheader || '',
              attachments: generated.attachments || [],
              starter: true,
              category: 'Newsletter',
            });
          }}
        />
      )}
    </section>
  );
};