import crypto from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const allowedTypes: Record<string, string[]> = {
  '.png': ['image/png'], '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'], '.gif': ['image/gif'],
  '.webp': ['image/webp'], '.pdf': ['application/pdf'], '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.txt': ['text/plain'], '.csv': ['text/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream'],
};

export const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowedTypes[ext]?.includes(file.mimetype)) {
      callback(new AppError(400, 'INVALID_MEDIA_TYPE', 'Choose an image, PDF, Word document, TXT, or CSV file.'));
      return;
    }
    callback(null, true);
  },
});

const STORED_MEDIA_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const PUBLIC_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

function isLocalAppBaseUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname === '::1' ||
      parsed.hostname.endsWith('.local')
    );
  } catch {
    return true;
  }
}

export function buildStoredMediaUrl(id: string, contentType: string): string {
  if (!contentType.toLowerCase().startsWith('image/')) {
    return `pulsemail://attachment/${id}`;
  }
  const base = env.APP_BASE_URL.replace(/\/+$/, '');
  if (base && !isLocalAppBaseUrl(base)) {
    return `${base}/api/media/${id}`;
  }
  return `/api/media/${id}`;
}

export const mediaRouter = Router();

// Public media serving route for DB-stored inline images referenced in templates and emails
mediaRouter.get('/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!STORED_MEDIA_ID_RE.test(id)) {
      throw new AppError(404, 'MEDIA_NOT_FOUND', 'Media asset not found');
    }

    const stored = await prisma.storedAttachment.findUnique({
      where: { id },
      select: {
        filename: true,
        contentType: true,
        sourceType: true,
        content: true,
      },
    });

    const normalizedType = stored?.contentType.toLowerCase() ?? '';
    if (!stored || stored.sourceType !== 'upload' || !PUBLIC_IMAGE_MIME_TYPES.has(normalizedType)) {
      throw new AppError(404, 'MEDIA_NOT_FOUND', 'Media asset not found');
    }

    const safeFilename = path.basename(stored.filename).replace(/["\r\n\\]/g, '_') || 'image';
    res.setHeader('Content-Type', normalizedType);
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(Buffer.from(stored.content));
  } catch (err) {
    next(err);
  }
});

mediaRouter.use(requireAuth);

function hasCloudinaryConfig() {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function cloudinarySignature(params: Record<string, string>) {
  const serialized = Object.keys(params).sort().map(key => key + '=' + params[key]).join('&');
  return crypto.createHash('sha1').update(serialized + env.CLOUDINARY_API_SECRET).digest('hex');
}

export function parseCloudinaryError(status: number, message?: string) {
  if (status === 401 || status === 403) return new AppError(503, 'CLOUDINARY_CREDENTIALS_INVALID', 'Cloudinary rejected the configured credentials. Check CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.');
  return new AppError(502, 'MEDIA_REQUEST_FAILED', message || 'Cloudinary media request failed');
}

mediaRouter.post('/upload', mediaUpload.single('file'), async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.file) throw new AppError(400, 'MEDIA_FILE_REQUIRED', 'Choose a file to upload');
    if (!hasCloudinaryConfig()) {
      const safeName = path.basename(req.file.originalname).replace(/[\\/\r\n]/g, '_') || 'attachment';
      const created = await prisma.storedAttachment.create({
        data: {
          filename: safeName,
          contentType: req.file.mimetype || 'application/octet-stream',
          sizeBytes: req.file.size,
          content: new Uint8Array(req.file.buffer),
          sourceType: 'upload',
          createdById: req.user?.id,
        },
        select: { id: true, filename: true, contentType: true, sizeBytes: true, createdAt: true },
      });
      const resourceType = created.contentType.startsWith('image/') ? 'image' : 'raw';
      res.status(201).json({
        asset: {
          publicId: created.id,
          secureUrl: buildStoredMediaUrl(created.id, created.contentType),
          originalFilename: created.filename,
          format: path.extname(created.filename).slice(1),
          resourceType,
          bytes: created.sizeBytes,
          contentType: created.contentType,
        },
      });
      return;
    }
    const timestamp = String(Math.floor(Date.now() / 1000));
    const folder = env.CLOUDINARY_FOLDER || 'pulsemail';
    const params = { folder, timestamp };
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);
    form.append('api_key', env.CLOUDINARY_API_KEY);
    form.append('timestamp', timestamp);
    form.append('folder', folder);
    form.append('signature', cloudinarySignature(params));
    const response = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/auto/upload`, { method: 'POST', body: form });
    const result = await response.json() as { secure_url?: string; public_id?: string; width?: number; height?: number; format?: string; resource_type?: string; bytes?: number; original_filename?: string; error?: { message?: string } };
    if (!response.ok || !result.secure_url) throw parseCloudinaryError(response.status, result.error?.message || 'Cloudinary upload failed');
    const resourceType = result.resource_type || (req.file.mimetype.startsWith('image/') ? 'image' : 'raw');
    res.status(201).json({ asset: {
      publicId: result.public_id, secureUrl: result.secure_url,
      originalFilename: `${result.original_filename || path.parse(req.file.originalname).name}.${result.format || path.extname(req.file.originalname).slice(1)}`,
      format: result.format || path.extname(req.file.originalname).slice(1), resourceType, bytes: result.bytes || req.file.size,
      contentType: req.file.mimetype, ...(result.width ? { width: result.width } : {}), ...(result.height ? { height: result.height } : {}),
    } });
  } catch (err) { next(err); }
});

mediaRouter.get('/', async (_req, res, next) => {
  try {
    if (!hasCloudinaryConfig()) {
      const items = await prisma.storedAttachment.findMany({
        select: { id: true, filename: true, contentType: true, sizeBytes: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      res.json({
        configured: true,
        storage: 'database',
        assets: items.map((item) => ({
          publicId: item.id,
          secureUrl: buildStoredMediaUrl(item.id, item.contentType),
          createdAt: item.createdAt.toISOString(),
          format: path.extname(item.filename).slice(1),
          bytes: item.sizeBytes,
          originalFilename: item.filename,
          resourceType: item.contentType.startsWith('image/') ? 'image' : 'raw',
          contentType: item.contentType,
        })),
      });
      return;
    }
    const credentials = Buffer.from(env.CLOUDINARY_API_KEY + ':' + env.CLOUDINARY_API_SECRET).toString('base64');
    const prefix = encodeURIComponent((env.CLOUDINARY_FOLDER || 'pulsemail') + '/');
    const list = async (resourceType: 'image' | 'raw') => {
      const response = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/resources/${resourceType}/upload?prefix=${prefix}&max_results=100`, { headers: { Authorization: `Basic ${credentials}` } });
      const result = await response.json() as { resources?: Array<{ public_id: string; secure_url: string; width?: number; height?: number; created_at: string; format?: string; bytes?: number; original_filename?: string }>; error?: { message?: string } };
      if (!response.ok) throw parseCloudinaryError(response.status, result.error?.message || 'Cloudinary library could not be loaded');
      const documentTypes: Record<string, string> = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', csv: 'text/csv' };
      return (result.resources || []).map(asset => ({
        publicId: asset.public_id, secureUrl: asset.secure_url, width: asset.width, height: asset.height,
        createdAt: asset.created_at, format: asset.format, bytes: asset.bytes, originalFilename: asset.original_filename,
        resourceType, contentType: documentTypes[(asset.format || '').toLowerCase()] || (resourceType === 'image' ? `image/${asset.format || 'unknown'}` : 'application/octet-stream'),
      }));
    };
    const [images, files] = await Promise.all([list('image'), list('raw')]);
    res.json({ assets: [...images, ...files].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) });
  } catch (err) { next(err); }
});
