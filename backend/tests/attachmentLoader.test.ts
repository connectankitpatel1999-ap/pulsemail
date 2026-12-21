import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearAttachmentCacheForTests,
  getAttachmentCacheStats,
  getCachedAttachment,
  isTrustedAttachmentUrl,
  loadEmailAttachments,
  mergeAttachmentLists,
  setCachedAttachment,
  sweepExpiredAttachmentCache,
} from '../src/services/attachmentLoader';

test('attachment loader rejects non-Cloudinary URLs before fetching', async () => {
  await assert.rejects(
    loadEmailAttachments([{ filename: 'private.pdf', url: 'http://127.0.0.1/admin' }]),
    (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'INVALID_ATTACHMENT_URL')
  );
});

test('attachment loader enforces the per-message attachment count', async () => {
  const attachments = Array.from({ length: 11 }, (_, index) => ({ filename: `${index}.pdf`, url: 'https://res.cloudinary.com/demo/raw/upload/file.pdf' }));
  await assert.rejects(loadEmailAttachments(attachments), (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'TOO_MANY_ATTACHMENTS'));
});

test('isTrustedAttachmentUrl allows internal stored attachments and Cloudinary HTTPS only', () => {
  assert.equal(isTrustedAttachmentUrl('pulsemail://attachment/cm12345678abcd'), true);
  assert.equal(isTrustedAttachmentUrl('https://res.cloudinary.com/demo/raw/upload/report.csv'), true);
  assert.equal(isTrustedAttachmentUrl('http://res.cloudinary.com/demo/raw/upload/report.csv'), false);
  assert.equal(isTrustedAttachmentUrl('https://evil.example/file.pdf'), false);
  assert.equal(isTrustedAttachmentUrl('pulsemail://attachment/..'), false);
});

test('mergeAttachmentLists deduplicates by url and caps at 10', () => {
  const merged = mergeAttachmentLists(
    [{ filename: 'a.pdf', url: 'pulsemail://attachment/cuid000001' }],
    [
      { filename: 'a-dup.pdf', url: 'pulsemail://attachment/cuid000001' },
      { filename: 'b.csv', url: 'pulsemail://attachment/cuid000002' },
    ]
  );
  assert.equal(merged.length, 2);
  assert.deepEqual(
    merged.map((m) => m.filename),
    ['a.pdf', 'b.csv']
  );
});

test('attachment cache enforces LRU eviction by count and bytes and sweeps expired entries', () => {
  clearAttachmentCacheForTests();
  try {
    setCachedAttachment(
      'https://res.cloudinary.com/demo/a.pdf',
      { filename: 'a.pdf', contentType: 'application/pdf', content: Buffer.alloc(10) },
      1000,
      { maxEntries: 2, maxBytes: 25, ttlMs: 5000 }
    );
    setCachedAttachment(
      'https://res.cloudinary.com/demo/b.pdf',
      { filename: 'b.pdf', contentType: 'application/pdf', content: Buffer.alloc(10) },
      1001,
      { maxEntries: 2, maxBytes: 25, ttlMs: 5000 }
    );

    // Touch a.pdf so b.pdf becomes least recently used
    assert.ok(getCachedAttachment('https://res.cloudinary.com/demo/a.pdf', 1002));

    setCachedAttachment(
      'https://res.cloudinary.com/demo/c.pdf',
      { filename: 'c.pdf', contentType: 'application/pdf', content: Buffer.alloc(10) },
      1003,
      { maxEntries: 2, maxBytes: 25, ttlMs: 5000 }
    );

    assert.equal(getCachedAttachment('https://res.cloudinary.com/demo/b.pdf', 1004), null);
    assert.ok(getCachedAttachment('https://res.cloudinary.com/demo/a.pdf', 1004));
    assert.ok(getCachedAttachment('https://res.cloudinary.com/demo/c.pdf', 1004));
    assert.equal(getAttachmentCacheStats().entries, 2);
    assert.equal(getAttachmentCacheStats().totalBytes, 20);

    // Sweep expired entries after TTL
    const swept = sweepExpiredAttachmentCache(7000);
    assert.equal(swept, 2);
    assert.deepEqual(getAttachmentCacheStats(), { entries: 0, totalBytes: 0 });
  } finally {
    clearAttachmentCacheForTests();
  }
});
