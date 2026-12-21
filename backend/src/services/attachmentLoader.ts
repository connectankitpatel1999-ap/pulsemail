import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';

export interface AttachmentMetadata {
  filename: string;
  url: string;
  contentType?: string;
}

export interface LoadedAttachment extends AttachmentMetadata {
  content: Buffer;
}

const STORED_ATTACHMENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const ATTACHMENT_CACHE_TTL_MS = 60 * 1000;
const ATTACHMENT_CACHE_MAX_ENTRIES = 50;
const ATTACHMENT_CACHE_MAX_BYTES = 100 * 1024 * 1024;

interface CachedAttachmentEntry {
  expiresAt: number;
  contentType: string;
  filename: string;
  content: Buffer;
}

const attachmentBytesCache = new Map<string, CachedAttachmentEntry>();
let attachmentCacheTotalBytes = 0;

export function sweepExpiredAttachmentCache(now: number = Date.now()): number {
  let removed = 0;
  for (const [key, entry] of attachmentBytesCache.entries()) {
    if (entry.expiresAt <= now) {
      attachmentBytesCache.delete(key);
      attachmentCacheTotalBytes = Math.max(0, attachmentCacheTotalBytes - entry.content.byteLength);
      removed += 1;
    }
  }
  return removed;
}

export function setCachedAttachment(
  url: string,
  entry: Omit<CachedAttachmentEntry, 'expiresAt'>,
  now: number = Date.now(),
  options?: { maxEntries?: number; maxBytes?: number; ttlMs?: number }
): void {
  const ttlMs = options?.ttlMs ?? ATTACHMENT_CACHE_TTL_MS;
  const maxEntries = options?.maxEntries ?? ATTACHMENT_CACHE_MAX_ENTRIES;
  const maxBytes = options?.maxBytes ?? ATTACHMENT_CACHE_MAX_BYTES;

  sweepExpiredAttachmentCache(now);

  const existing = attachmentBytesCache.get(url);
  if (existing) {
    attachmentBytesCache.delete(url);
    attachmentCacheTotalBytes = Math.max(0, attachmentCacheTotalBytes - existing.content.byteLength);
  }

  if (entry.content.byteLength > maxBytes) {
    return;
  }

  attachmentBytesCache.set(url, {
    ...entry,
    expiresAt: now + ttlMs,
  });
  attachmentCacheTotalBytes += entry.content.byteLength;

  while (
    attachmentBytesCache.size > maxEntries ||
    attachmentCacheTotalBytes > maxBytes
  ) {
    const oldestKey = attachmentBytesCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = attachmentBytesCache.get(oldestKey);
    attachmentBytesCache.delete(oldestKey);
    if (oldest) {
      attachmentCacheTotalBytes = Math.max(0, attachmentCacheTotalBytes - oldest.content.byteLength);
    }
  }
}

export function getCachedAttachment(url: string, now: number = Date.now()): CachedAttachmentEntry | null {
  const entry = attachmentBytesCache.get(url);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    attachmentBytesCache.delete(url);
    attachmentCacheTotalBytes = Math.max(0, attachmentCacheTotalBytes - entry.content.byteLength);
    return null;
  }
  // Refresh LRU order on hit
  attachmentBytesCache.delete(url);
  attachmentBytesCache.set(url, entry);
  return entry;
}

export function getAttachmentCacheStats() {
  return {
    entries: attachmentBytesCache.size,
    totalBytes: attachmentCacheTotalBytes,
  };
}

export function clearAttachmentCacheForTests(): void {
  attachmentBytesCache.clear();
  attachmentCacheTotalBytes = 0;
}

export function extractStoredAttachmentId(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'pulsemail:' || url.hostname !== 'attachment') {
      return null;
    }
    const id = url.pathname.replace(/^\/+/, '').trim();
    return STORED_ATTACHMENT_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function isTrustedAttachmentUrl(value: string): boolean {
  if (extractStoredAttachmentId(value)) {
    return true;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}

export function normalizeAttachmentArray(value: unknown): AttachmentMetadata[] {
  if (!Array.isArray(value)) return [];
  const out: AttachmentMetadata[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<AttachmentMetadata>;
    if (typeof raw.filename !== 'string' || typeof raw.url !== 'string') continue;
    const filename = raw.filename.trim();
    const url = raw.url.trim();
    if (!filename || !url) continue;
    out.push({
      filename,
      url,
      ...(typeof raw.contentType === 'string' && raw.contentType.trim()
        ? { contentType: raw.contentType.trim() }
        : {}),
    });
  }
  return out;
}

export function mergeAttachmentLists(...lists: unknown[]): AttachmentMetadata[] {
  const seen = new Set<string>();
  const merged: AttachmentMetadata[] = [];
  for (const list of lists) {
    for (const item of normalizeAttachmentArray(list)) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      merged.push(item);
      if (merged.length >= 10) return merged;
    }
  }
  return merged;
}

export async function loadEmailAttachments(value: unknown): Promise<LoadedAttachment[]> {
  if (!Array.isArray(value)) return [];
  if (value.length > 10) {
    throw new AppError(400, 'TOO_MANY_ATTACHMENTS', 'A campaign can include up to 10 attachments.');
  }

  return Promise.all(
    value.map(async (item) => {
      if (!item || typeof item !== 'object') {
        throw new AppError(400, 'INVALID_ATTACHMENT', 'Attachment metadata is invalid.');
      }
      const attachment = item as Partial<AttachmentMetadata>;
      if (typeof attachment.filename !== 'string' || typeof attachment.url !== 'string') {
        throw new AppError(400, 'INVALID_ATTACHMENT', 'Attachment filename and URL are required.');
      }

      const safeFilename = attachment.filename.replace(/[\\/\r\n]/g, '_');
      const cached = getCachedAttachment(attachment.url);
      if (cached) {
        return {
          filename: safeFilename || cached.filename,
          url: attachment.url,
          contentType: attachment.contentType || cached.contentType,
          content: cached.content,
        };
      }

      const storedId = extractStoredAttachmentId(attachment.url);

      if (storedId) {
        const stored = await prisma.storedAttachment.findUnique({ where: { id: storedId } });
        if (!stored) {
          throw new AppError(
            404,
            'ATTACHMENT_NOT_FOUND',
            `Attachment “${attachment.filename}” could not be found.`
          );
        }
        const bytes = Buffer.from(stored.content);
        const contentType =
          attachment.contentType || stored.contentType || 'application/octet-stream';
        setCachedAttachment(attachment.url, {
          contentType,
          filename: stored.filename,
          content: bytes,
        });
        return {
          filename: safeFilename || stored.filename,
          url: attachment.url,
          contentType,
          content: bytes,
        };
      }

      let url: URL;
      try {
        url = new URL(attachment.url);
      } catch {
        throw new AppError(400, 'INVALID_ATTACHMENT_URL', 'Attachment URL is invalid.');
      }

      if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') {
        throw new AppError(
          400,
          'INVALID_ATTACHMENT_URL',
          'Attachments must be uploaded through PulseMail or stored on the trusted Cloudinary media host.'
        );
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(url, { signal: controller.signal, redirect: 'error' });
        if (!response.ok) {
          throw new AppError(
            502,
            'ATTACHMENT_FETCH_FAILED',
            `Could not download attachment “${attachment.filename}”.`
          );
        }
        const declaredLength = Number(response.headers.get('content-length') || 0);
        if (declaredLength > 10 * 1024 * 1024) {
          throw new AppError(
            400,
            'ATTACHMENT_TOO_LARGE',
            `Attachment “${attachment.filename}” exceeds 10 MB.`
          );
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length > 10 * 1024 * 1024) {
          throw new AppError(
            400,
            'ATTACHMENT_TOO_LARGE',
            `Attachment “${attachment.filename}” exceeds 10 MB.`
          );
        }
        return {
          filename: safeFilename,
          url: url.toString(),
          contentType:
            attachment.contentType ||
            response.headers.get('content-type') ||
            'application/octet-stream',
          content: bytes,
        };
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          502,
          'ATTACHMENT_FETCH_FAILED',
          `Could not safely retrieve attachment “${attachment.filename}”.`
        );
      } finally {
        clearTimeout(timeout);
      }
    })
  );
}
