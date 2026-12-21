import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';

export type BrandAttributeKind = 'text' | 'link';

export interface BrandAttribute {
  id: string;
  label: string;
  value: string;
  kind: BrandAttributeKind;
  url?: string;
}

export interface BrandSettingsData {
  id: string;
  brandName: string;
  signatureText: string;
  whatsappNumber: string;
  whatsappUrl: string;
  contactEmail: string;
  contactPhone: string;
  websiteUrl: string;
  attributes: BrandAttribute[];
  updatedAt?: string;
}

export const DEFAULT_BRAND_SETTINGS: BrandSettingsData = {
  id: 'default',
  brandName: 'Northwind Global',
  signatureText: 'Best Regards,\nTeam Northwind Global',
  whatsappNumber: '+91 70248 04838',
  whatsappUrl: 'https://wa.me/917024804838',
  contactEmail: 'contact@northwind-demo.com',
  contactPhone: '+91 70248 04838',
  websiteUrl: 'https://northwind-demo.com',
  attributes: [
    {
      id: 'desk-role',
      label: 'Global Trade Desk',
      value: 'Verified B2B Import & Export Support',
      kind: 'text',
    },
  ],
};

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (/^wa\.me\//i.test(trimmed)) return `https://${trimmed}`;
  return `https://${trimmed}`;
}

function isValidUrlOrContactLink(raw: string): boolean {
  const normalized = normalizeUrl(raw);
  if (!normalized) return false;
  if (/^(mailto:|tel:).+/i.test(normalized)) return true;
  try {
    const parsed = new URL(normalized);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function normalizeStoredAttributes(raw: unknown): BrandAttribute[] {
  if (!Array.isArray(raw)) return [];
  const out: BrandAttribute[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const value = typeof rec.value === 'string' ? rec.value.trim() : '';
    if (!label || !value) continue;
    const kind: BrandAttributeKind = rec.kind === 'link' ? 'link' : 'text';
    const rawUrl = typeof rec.url === 'string' ? rec.url.trim() : '';
    if (kind === 'link' && !rawUrl) continue;
    out.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `attr-${i + 1}`,
      label,
      value,
      kind,
      ...(kind === 'link' ? { url: normalizeUrl(rawUrl) } : {}),
    });
  }
  return out;
}

export interface BrandValidationResult {
  valid: boolean;
  errors: string[];
  normalized?: BrandSettingsData;
}

export function validateBrandSettingsInput(input: unknown): BrandValidationResult {
  const errors: string[] = [];
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  const requireField = (key: string, label: string): string => {
    const val = typeof body[key] === 'string' ? (body[key] as string).trim() : '';
    if (!val) {
      errors.push(`${label} is required and cannot be empty.`);
    }
    return val;
  };

  const brandName = requireField('brandName', 'Brand Name');
  const signatureText = requireField('signatureText', 'Signature Text');
  const whatsappNumber = requireField('whatsappNumber', 'WhatsApp Number');
  const rawWhatsappUrl = requireField('whatsappUrl', 'WhatsApp Link');
  const contactEmail = requireField('contactEmail', 'Contact Email');
  const contactPhone = requireField('contactPhone', 'Contact Phone');
  const rawWebsiteUrl = requireField('websiteUrl', 'Website URL');

  const whatsappUrl = rawWhatsappUrl ? normalizeUrl(rawWhatsappUrl) : '';
  const websiteUrl = rawWebsiteUrl ? normalizeUrl(rawWebsiteUrl) : '';

  if (rawWhatsappUrl && !isValidUrlOrContactLink(whatsappUrl)) {
    errors.push('WhatsApp Link must be a valid URL (e.g. https://wa.me/917024804838).');
  }
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    errors.push('Contact Email must be a valid email address.');
  }
  if (rawWebsiteUrl && !isValidUrlOrContactLink(websiteUrl)) {
    errors.push('Website URL must be a valid URL (e.g. https://northwind-demo.com).');
  }

  if (!Array.isArray(body.attributes)) {
    errors.push('Attributes list is required.');
  }

  const normalizedAttrs: BrandAttribute[] = [];
  if (Array.isArray(body.attributes)) {
    for (let i = 0; i < body.attributes.length; i += 1) {
      const row = body.attributes[i];
      if (!row || typeof row !== 'object') {
        errors.push(`Attribute #${i + 1} is invalid.`);
        continue;
      }
      const rec = row as Record<string, unknown>;
      const id =
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : `attr-${Date.now()}-${i + 1}`;
      const label = typeof rec.label === 'string' ? rec.label.trim() : '';
      const value = typeof rec.value === 'string' ? rec.value.trim() : '';
      const kind: BrandAttributeKind = rec.kind === 'link' ? 'link' : 'text';
      const rawUrl = typeof rec.url === 'string' ? rec.url.trim() : '';

      if (!label) {
        errors.push(`Attribute #${i + 1}: Label is required.`);
      }
      if (!value) {
        errors.push(`Attribute #${i + 1}: Value is required.`);
      }
      if (kind === 'link') {
        if (!rawUrl) {
          errors.push(`Attribute #${i + 1} ("${label || 'Link'}"): URL is required for link attributes.`);
        } else if (!isValidUrlOrContactLink(rawUrl)) {
          errors.push(`Attribute #${i + 1} ("${label || 'Link'}"): URL is not valid.`);
        }
      }

      if (label && value && (kind === 'text' || (rawUrl && isValidUrlOrContactLink(rawUrl)))) {
        normalizedAttrs.push({
          id,
          label,
          value,
          kind,
          ...(kind === 'link' ? { url: normalizeUrl(rawUrl) } : {}),
        });
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      id: 'default',
      brandName,
      signatureText,
      whatsappNumber,
      whatsappUrl,
      contactEmail,
      contactPhone,
      websiteUrl,
      attributes: normalizedAttrs,
    },
  };
}

export async function getBrandSettings(): Promise<BrandSettingsData> {
  try {
    let row = await prisma.brandSettings.findUnique({ where: { id: 'default' } });
    if (!row) {
      row = await prisma.brandSettings.create({
        data: {
          id: 'default',
          brandName: DEFAULT_BRAND_SETTINGS.brandName,
          signatureText: DEFAULT_BRAND_SETTINGS.signatureText,
          whatsappNumber: DEFAULT_BRAND_SETTINGS.whatsappNumber,
          whatsappUrl: DEFAULT_BRAND_SETTINGS.whatsappUrl,
          contactEmail: DEFAULT_BRAND_SETTINGS.contactEmail,
          contactPhone: DEFAULT_BRAND_SETTINGS.contactPhone,
          websiteUrl: DEFAULT_BRAND_SETTINGS.websiteUrl,
          attributes: DEFAULT_BRAND_SETTINGS.attributes as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return {
      id: row.id,
      brandName: row.brandName,
      signatureText: row.signatureText,
      whatsappNumber: row.whatsappNumber,
      whatsappUrl: row.whatsappUrl,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      websiteUrl: row.websiteUrl,
      attributes: normalizeStoredAttributes(row.attributes),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch {
    return { ...DEFAULT_BRAND_SETTINGS };
  }
}

export async function saveBrandSettings(input: unknown): Promise<{
  ok: boolean;
  errors?: string[];
  settings?: BrandSettingsData;
}> {
  const check = validateBrandSettingsInput(input);
  if (!check.valid || !check.normalized) {
    return { ok: false, errors: check.errors };
  }

  const data = check.normalized;
  const saved = await prisma.brandSettings.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      brandName: data.brandName,
      signatureText: data.signatureText,
      whatsappNumber: data.whatsappNumber,
      whatsappUrl: data.whatsappUrl,
      contactEmail: data.contactEmail,
      contactPhone: data.contactPhone,
      websiteUrl: data.websiteUrl,
      attributes: data.attributes as unknown as Prisma.InputJsonValue,
    },
    update: {
      brandName: data.brandName,
      signatureText: data.signatureText,
      whatsappNumber: data.whatsappNumber,
      whatsappUrl: data.whatsappUrl,
      contactEmail: data.contactEmail,
      contactPhone: data.contactPhone,
      websiteUrl: data.websiteUrl,
      attributes: data.attributes as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    ok: true,
    settings: {
      id: saved.id,
      brandName: saved.brandName,
      signatureText: saved.signatureText,
      whatsappNumber: saved.whatsappNumber,
      whatsappUrl: saved.whatsappUrl,
      contactEmail: saved.contactEmail,
      contactPhone: saved.contactPhone,
      websiteUrl: saved.websiteUrl,
      attributes: normalizeStoredAttributes(saved.attributes),
      updatedAt: saved.updatedAt.toISOString(),
    },
  };
}

export function buildBrandSignatureHtml(settings: BrandSettingsData = DEFAULT_BRAND_SETTINGS): string {
  const signOffHtml = escapeHtml(settings.signatureText).replace(/\r?\n/g, '<br/>');
  const safeBrand = escapeHtml(settings.brandName);
  const safeWaNum = escapeHtml(settings.whatsappNumber);
  const safeWaUrl = escapeHtml(normalizeUrl(settings.whatsappUrl));
  const safeEmail = escapeHtml(settings.contactEmail);
  const safePhone = escapeHtml(settings.contactPhone);
  const safeWebsite = escapeHtml(normalizeUrl(settings.websiteUrl));
  const displayWebsite = safeWebsite.replace(/^https?:\/\//i, '').replace(/\/$/, '');

  const customRowsHtml = (settings.attributes || [])
    .map((attr) => {
      const label = escapeHtml(attr.label);
      const value = escapeHtml(attr.value);
      if (attr.kind === 'link' && attr.url) {
        const href = escapeHtml(normalizeUrl(attr.url));
        return `<div style="margin:3px 0;font-size:13px;line-height:1.5;color:#334155;"><strong style="color:#0F172A;">${label}:</strong> <a href="${href}" target="_blank" rel="noopener noreferrer" style="color:#0F6B66;font-weight:600;text-decoration:underline;">${value}</a></div>`;
      }
      return `<div style="margin:3px 0;font-size:13px;line-height:1.5;color:#334155;"><strong style="color:#0F172A;">${label}:</strong> ${value}</div>`;
    })
    .join('');

  return `<div data-northwind-signature="true" style="margin:22px 0 8px;padding:16px 18px;border-top:2px solid #0F6B66;background-color:#F8FAFC;border-radius:10px;">
  <p style="margin:0 0 12px;font-size:15px;line-height:1.6;font-weight:600;color:#0F172A;">${signOffHtml}</p>
  <div style="margin:0 0 10px;">
    <a href="${safeWaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 14px;border-radius:8px;background-color:#16A34A;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;">WhatsApp Us: ${safeWaNum}</a>
  </div>
  <div style="font-size:13px;line-height:1.6;color:#334155;">
    <div style="margin:2px 0;"><strong style="color:#0F172A;">${safeBrand}:</strong> <a href="${safeWebsite}" target="_blank" rel="noopener noreferrer" style="color:#0F6B66;font-weight:600;text-decoration:none;">${displayWebsite}</a></div>
    <div style="margin:2px 0;"><strong style="color:#0F172A;">Email:</strong> <a href="mailto:${safeEmail}" style="color:#0F6B66;text-decoration:none;">${safeEmail}</a> &nbsp;|&nbsp; <strong style="color:#0F172A;">Phone:</strong> <a href="tel:${safePhone.replace(/[^+\d]/g, '')}" style="color:#0F6B66;text-decoration:none;">${safePhone}</a></div>
    ${customRowsHtml}
  </div>
</div>`;
}

export function buildBrandSignatureText(settings: BrandSettingsData = DEFAULT_BRAND_SETTINGS): string {
  const lines = [
    settings.signatureText,
    `WhatsApp (${settings.whatsappNumber}): ${normalizeUrl(settings.whatsappUrl)}`,
    `Email: ${settings.contactEmail} | Phone: ${settings.contactPhone}`,
    `Website: ${normalizeUrl(settings.websiteUrl)}`,
  ];
  for (const attr of settings.attributes || []) {
    if (attr.kind === 'link' && attr.url) {
      lines.push(`${attr.label}: ${attr.value} (${normalizeUrl(attr.url)})`);
    } else {
      lines.push(`${attr.label}: ${attr.value}`);
    }
  }
  return lines.join('\n');
}

function stripDuplicateSignOffBeforeSignature(html: string): string {
  // Remove simple redundant plain closing paragraphs just before our signature or unsubscribe footer
  return html
    .replace(
      /<p[^>]*>\s*(?:Best\s+Regards|Warm\s+Regards|Regards|Kind\s+Regards|Sincerely)[,!]?\s*(?:<br\s*\/?>|\n|\s)*(?:The\s+)?Northwind\s+Global(?:\s+Team)?\s*<\/p>/gi,
      ''
    )
    .replace(/<div\s+data-northwind-signature="true"[\s\S]*?<\/div>\s*(?:<\/div>\s*){0,2}/i, (match) => {
      // Properly handled by balanced tag removal below
      return match;
    });
}

function removeExistingSignatureBlocks(html: string): string {
  let result = html;
  const marker = '<div data-northwind-signature="true"';
  while (true) {
    const startIdx = result.toLowerCase().indexOf(marker.toLowerCase());
    if (startIdx === -1) break;
    // Walk matching <div> and </div> depth
    let depth = 0;
    let cursor = startIdx;
    let endIdx = -1;
    const tagRegex = /<\/?div\b[^>]*>/gi;
    tagRegex.lastIndex = startIdx;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(result)) !== null) {
      const tag = match[0].toLowerCase();
      if (tag.startsWith('</div')) {
        depth -= 1;
        if (depth <= 0) {
          endIdx = match.index + match[0].length;
          break;
        }
      } else {
        depth += 1;
      }
      cursor = tagRegex.lastIndex;
    }
    if (endIdx === -1) {
      result = result.slice(0, startIdx);
      break;
    }
    result = `${result.slice(0, startIdx)}${result.slice(endIdx)}`;
  }
  return result;
}

export function applyBrandSignatureToHtml(
  html: string,
  settings: BrandSettingsData = DEFAULT_BRAND_SETTINGS
): string {
  if (!html || !html.trim()) return html;
  const signatureHtml = buildBrandSignatureHtml(settings);

  // Strip any existing managed signature block so updates overwrite cleanly without duplication
  let cleaned = removeExistingSignatureBlocks(html);
  const escapedSigFirstLine = (settings.signatureText.split(/\r?\n/)[0] || 'Best Regards')
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  cleaned = cleaned
    .replace(
      /<(?:p|div)[^>]*>\s*(?:Best(?:\s+Regards)?|Warm\s+Regards|Regards|Kind\s+Regards|Sincerely|Thanks(?:\s+and\s+regards)?|Cheers|—)\s*[,!]?\s*(?:<br\s*\/?>|\n|\s)*(?:The\s+)?(?:Team\s+)?[A-Za-z0-9 &.,'-]{2,40}(?:\s+Team)?\s*<\/(?:p|div)>/gi,
      ''
    )
    .replace(
      new RegExp(`<p[^>]*>\\s*${escapedSigFirstLine}[\\s\\S]{0,120}?<\\/p>`, 'gi'),
      ''
    );
  void stripDuplicateSignOffBeforeSignature;

  // Insert right before unsubscribe divider/link if present so footer stays at bottom
  // Strictly match ONLY the paragraph/div/hr that itself contains {{unsubscribe_url}}, never spanning prior <p> blocks
  const unsubHrMatch =
    /<hr[^>]*>\s*(?:<p\b[^>]*>|<div\b[^>]*>)(?:(?!<\/p>|<\/div>)[\s\S])*?\{\{unsubscribe_url\}\}/i.exec(
      cleaned
    );
  if (unsubHrMatch && typeof unsubHrMatch.index === 'number') {
    return `${cleaned.slice(0, unsubHrMatch.index)}${signatureHtml}${cleaned.slice(unsubHrMatch.index)}`;
  }

  const unsubParaMatch =
    /(?:<p\b[^>]*>|<div\b[^>]*>)(?:(?!<\/p>|<\/div>)[\s\S])*?\{\{unsubscribe_url\}\}/i.exec(
      cleaned
    );
  if (unsubParaMatch && typeof unsubParaMatch.index === 'number') {
    return `${cleaned.slice(0, unsubParaMatch.index)}${signatureHtml}${cleaned.slice(unsubParaMatch.index)}`;
  }

  const unsubTrMatch = /<tr\b[^>]*>(?:(?!<\/tr>)[\s\S])*?\{\{unsubscribe_url\}\}/i.exec(cleaned);
  if (unsubTrMatch && typeof unsubTrMatch.index === 'number') {
    // Wrap in valid table row if inside a table body
    return `${cleaned.slice(0, unsubTrMatch.index)}<tr><td style="padding:0 16px;">${signatureHtml}</td></tr>${cleaned.slice(unsubTrMatch.index)}`;
  }

  // Otherwise insert before closing </body> or trailing main card close
  const bodyCloseMatch = /<\/body>/i.exec(cleaned);
  if (bodyCloseMatch && typeof bodyCloseMatch.index === 'number') {
    return `${cleaned.slice(0, bodyCloseMatch.index)}${signatureHtml}${cleaned.slice(bodyCloseMatch.index)}`;
  }

  return `${cleaned}\n${signatureHtml}`;
}

export function applyBrandSignatureToText(
  text: string,
  settings: BrandSettingsData = DEFAULT_BRAND_SETTINGS
): string {
  const sigText = buildBrandSignatureText(settings);
  let cleaned = String(text || '').trim();
  // Remove trailing duplicate standard signoff if already present
  cleaned = cleaned.replace(
    /\n*(?:Best\s+Regards|Warm\s+Regards|Regards|Kind\s+Regards)[,!]*\n(?:Team\s+Northwind\s+Global|The\s+Northwind\s+Global\s+Team)[\s\S]*?(?=\nUnsubscribe:|$)/i,
    ''
  ).trim();

  const unsubIdx = cleaned.search(/\n+Unsubscribe:\s*\{\{unsubscribe_url\}\}/i);
  if (unsubIdx !== -1) {
    return `${cleaned.slice(0, unsubIdx).trim()}\n\n${sigText}\n\n${cleaned.slice(unsubIdx).trim()}`;
  }
  return cleaned ? `${cleaned}\n\n${sigText}` : sigText;
}
