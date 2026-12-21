import sanitizeHtml from 'sanitize-html';

const ALLOWED_EMAIL_TAGS = [
  'html',
  'head',
  'body',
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
  'sub',
  'sup',
  'small',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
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
];

const COMMON_EMAIL_ATTRS = [
  'style',
  'class',
  'id',
  'align',
  'valign',
  'width',
  'height',
  'bgcolor',
  'color',
  'role',
  'aria-label',
  'aria-hidden',
  'dir',
  'lang',
  'data-*',
];

const UNSAFE_CSS_RE = /(@import|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|behavior\s*:|-moz-binding)/gi;
const SAFE_TEMPLATE_TOKEN_HREF_RE = /^\{\{\s*[a-zA-Z0-9_.-]+(?:\s*\|\s*[^}]*)?\s*\}\}$|^\{\$[a-zA-Z0-9_.-]+\}$|^#$/;

function sanitizeCssBlock(css: string): string {
  return css
    .replace(/<\/style/gi, '')
    .replace(UNSAFE_CSS_RE, '/*blocked*/');
}

function sanitizeInlineStyleValue(style: string): string {
  return style.replace(UNSAFE_CSS_RE, '');
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (SAFE_TEMPLATE_TOKEN_HREF_RE.test(trimmed)) return true;
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (/^(?:javascript|vbscript|data):/i.test(normalized)) return false;
  return /^(https?:|mailto:|tel:)/i.test(trimmed);
}

function isSafeImgSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (/^\{\{\s*[a-zA-Z0-9_.-]+(?:\s*\|\s*[^}]*)?\s*\}\}$/.test(trimmed)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(trimmed)) return true;
  if (/^\/api\/media\/[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) return true;
  return /^https?:\/\//i.test(trimmed);
}

/**
 * Server-side email HTML sanitizer backed by sanitize-html.
 * Removes scripts, frames, forms, SVG/math XSS payloads, event handlers, and unsafe URL schemes while
 * preserving email table layouts, inline styles, safe <style> blocks, and {{variables}}.
 */
export function sanitizeEmailHtml(rawHtml: string): string {
  const input = String(rawHtml || '').trim();
  if (!input) return '';

  const doctypeMatch = input.match(/^\s*(<!DOCTYPE[^>]*>)/i);

  // Extract and clean <style> blocks separately so sanitize-html stays warning-free
  const extractedStyles: string[] = [];
  const withoutStyleTags = input.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, css: string) => {
    const cleanedCss = sanitizeCssBlock(css).trim();
    if (cleanedCss) {
      extractedStyles.push(`<style>${cleanedCss}</style>`);
    }
    return '';
  });

  const cleanBody = sanitizeHtml(withoutStyleTags, {
    allowedTags: ALLOWED_EMAIL_TAGS,
    allowedAttributes: {
      '*': COMMON_EMAIL_ATTRS,
      a: [...COMMON_EMAIL_ATTRS, 'href', 'title', 'target', 'rel', 'name'],
      img: [...COMMON_EMAIL_ATTRS, 'src', 'alt', 'title', 'border'],
      table: [...COMMON_EMAIL_ATTRS, 'border', 'cellpadding', 'cellspacing', 'summary'],
      td: [...COMMON_EMAIL_ATTRS, 'colspan', 'rowspan', 'nowrap'],
      th: [...COMMON_EMAIL_ATTRS, 'colspan', 'rowspan', 'scope', 'nowrap'],
      col: [...COMMON_EMAIL_ATTRS, 'span'],
      colgroup: [...COMMON_EMAIL_ATTRS, 'span'],
      font: [...COMMON_EMAIL_ATTRS, 'face', 'size'],
      html: ['xmlns', 'lang', 'dir'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'data'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: {
      '*': (tagName, attribs) => {
        const nextAttribs = { ...attribs };
        for (const key of Object.keys(nextAttribs)) {
          if (key.toLowerCase().startsWith('on')) {
            delete nextAttribs[key];
          }
        }
        if (typeof nextAttribs.style === 'string') {
          const cleanedStyle = sanitizeInlineStyleValue(nextAttribs.style);
          if (cleanedStyle.trim()) {
            nextAttribs.style = cleanedStyle;
          } else {
            delete nextAttribs.style;
          }
        }
        return { tagName, attribs: nextAttribs };
      },
      a: (_tagName, attribs) => {
        const nextAttribs = { ...attribs };
        if (!nextAttribs.href || !isSafeHref(nextAttribs.href)) {
          nextAttribs.href = '#';
        }
        return { tagName: 'a', attribs: nextAttribs };
      },
      img: (_tagName, attribs) => {
        const nextAttribs = { ...attribs };
        if (!nextAttribs.src || !isSafeImgSrc(nextAttribs.src)) {
          delete nextAttribs.src;
        }
        return { tagName: 'img', attribs: nextAttribs };
      },
    },
  });

  const combined =
    extractedStyles.length === 0
      ? cleanBody
      : /<body\b[^>]*>/i.test(cleanBody)
      ? cleanBody.replace(/<body\b([^>]*)>/i, `<body$1>\n${extractedStyles.join('\n')}`)
      : `${extractedStyles.join('\n')}\n${cleanBody}`;

  return doctypeMatch && !/<!DOCTYPE/i.test(combined)
    ? `${doctypeMatch[1]}\n${combined}`
    : combined;
}
