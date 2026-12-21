import DOMPurify, { Config } from 'dompurify';

export const EMAIL_SAFE_ALLOWED_TAGS = [
  'div',
  'span',
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'ins',
  'mark',
  'small',
  'sub',
  'sup',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'a',
  'img',
  'table',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'center',
  'font',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'address',
  'figure',
  'figcaption',
  'abbr',
  'cite',
  'q',
];

export const EMAIL_SAFE_ALLOWED_ATTRS = [
  'style',
  'class',
  'align',
  'valign',
  'width',
  'height',
  'bgcolor',
  'color',
  'role',
  'dir',
  'lang',
  'title',
  'aria-label',
  'aria-hidden',
  'data-preheader',
  'href',
  'target',
  'rel',
  'src',
  'alt',
  'border',
  'cellpadding',
  'cellspacing',
  'summary',
  'colspan',
  'rowspan',
  'nowrap',
  'scope',
  'span',
  'face',
  'size',
];

const SAFE_TEMPLATE_TOKEN_RE =
  /^\{\{\s*[a-zA-Z0-9_.-]+(?:\s*\|\s*[^}]*)?\s*\}\}$|^\{\$[a-zA-Z0-9_.-]+\}$/;
const SAFE_RASTER_DATA_IMG_RE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i;
const BLOCKED_URI_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob):/i;
const UNSAFE_CSS_RE =
  /(@import|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|behavior\s*:|-moz-binding)/i;

export function isSafeEmailHref(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') || SAFE_TEMPLATE_TOKEN_RE.test(trimmed)) return true;
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (BLOCKED_URI_SCHEME_RE.test(compact) || compact.startsWith('//')) return false;
  if (compact.startsWith('/')) return true;
  return /^(?:https?:|mailto:|tel:)/i.test(compact);
}

export function isSafeEmailImgSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (SAFE_TEMPLATE_TOKEN_RE.test(trimmed)) return true;
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (SAFE_RASTER_DATA_IMG_RE.test(compact)) return true;
  if (BLOCKED_URI_SCHEME_RE.test(compact) || compact.startsWith('//')) return false;
  if (compact.startsWith('/')) return true;
  return /^https?:\/\//i.test(compact);
}

export function sanitizeEmailInlineStyle(raw: string): string {
  const normalized = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\[\da-fA-F]{1,6}\s?|\\/g, '')
    .replace(/[\u0000-\u0020]+/g, ' ');
  if (UNSAFE_CSS_RE.test(normalized)) {
    return '';
  }
  const urlMatches = normalized.matchAll(/url\(([^)]*)\)/gi);
  for (const match of urlMatches) {
    const inner = match[1].trim().replace(/^['"]|['"]$/g, '');
    if (!inner) continue;
    if (!/^https?:\/\//i.test(inner) && !SAFE_RASTER_DATA_IMG_RE.test(inner)) {
      return '';
    }
  }
  return raw;
}

export const EMAIL_SAFE_DOMPURIFY_CONFIG: Config = {
  ALLOWED_TAGS: EMAIL_SAFE_ALLOWED_TAGS,
  ALLOWED_ATTR: EMAIL_SAFE_ALLOWED_ATTRS,
  ALLOW_DATA_ATTR: false,
  FORBID_TAGS: ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'svg', 'math', 'form'],
  FORBID_ATTR: ['formaction', 'srcdoc', 'action', 'xlink:href'],
  ALLOW_UNKNOWN_PROTOCOLS: false,
};

let hooksInstalled = false;

function ensureDomPurifyHooks() {
  if (hooksInstalled || typeof DOMPurify.addHook !== 'function') return;
  hooksInstalled = true;

  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    const attrName = data.attrName.toLowerCase();
    const tagName = node.nodeName.toLowerCase();

    if (attrName === 'href') {
      if (!isSafeEmailHref(data.attrValue)) {
        data.keepAttr = false;
      }
      return;
    }

    if (attrName === 'src') {
      if (tagName !== 'img' || !isSafeEmailImgSrc(data.attrValue)) {
        data.keepAttr = false;
      }
      return;
    }

    if (attrName === 'style') {
      const cleaned = sanitizeEmailInlineStyle(data.attrValue);
      if (!cleaned.trim()) {
        data.keepAttr = false;
      } else {
        data.attrValue = cleaned;
      }
    }
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName.toLowerCase() === 'a' && node.getAttribute('target')) {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

/**
 * Sanitizes email HTML before injection into the host contentEditable editor using DOMPurify
 * with an email-safe allowlist preserving tables, inline styles, img dimensions, and {{variables}}.
 */
export function sanitizeEmailHtmlForEditor(html: string): string {
  if (!html) return '';
  if (typeof window === 'undefined') return '';
  ensureDomPurifyHooks();
  return DOMPurify.sanitize(html, EMAIL_SAFE_DOMPURIFY_CONFIG) as string;
}
