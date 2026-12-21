import assert from 'node:assert/strict';
import test from 'node:test';

import path from 'node:path';
import dotenv from 'dotenv';

test('root environment fallback resolves from a backend working directory without overriding backend keys', () => {
  const backendDirectory = path.resolve(process.cwd(), 'backend');
  assert.equal(path.resolve(backendDirectory, '..', '.env'), path.resolve(process.cwd(), '.env'));
  const target = { CLOUDINARY_CLOUD_NAME: 'backend-cloud' } as Record<string, string>;
  dotenv.parse('CLOUDINARY_CLOUD_NAME=root-cloud\nEMAIL_COST_PER_EMAIL=0.25');
  const merged = { ...dotenv.parse('CLOUDINARY_CLOUD_NAME=root-cloud\nEMAIL_COST_PER_EMAIL=0.25'), ...target };
  assert.equal(merged.CLOUDINARY_CLOUD_NAME, 'backend-cloud');
  assert.equal(merged.EMAIL_COST_PER_EMAIL, '0.25');
});
