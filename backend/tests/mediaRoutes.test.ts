import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCloudinaryError } from '../src/routes/media.routes';

test('Cloudinary authentication failures are reported as actionable 503 responses', () => {
  assert.equal(parseCloudinaryError(401, 'Invalid API key').statusCode, 503);
  assert.equal(parseCloudinaryError(403, 'Invalid signature').code, 'CLOUDINARY_CREDENTIALS_INVALID');
  assert.equal(parseCloudinaryError(500).statusCode, 502);
});

test('Cloudinary error mapping distinguishes rejected credentials from service failures', () => {
  assert.equal(parseCloudinaryError(401).code, 'CLOUDINARY_CREDENTIALS_INVALID');
  assert.equal(parseCloudinaryError(403).statusCode, 503);
  assert.equal(parseCloudinaryError(429).statusCode, 502);
});
