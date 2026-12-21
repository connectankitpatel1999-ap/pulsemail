import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPasswordVersion,
  signPasswordResetToken,
  verifyPasswordResetToken,
} from '../src/services/passwordReset';

test('signPasswordResetToken and verifyPasswordResetToken round-trip cleanly', () => {
  const hash = '$2a$10$abcdefghijklmnopqrstuv1234567890';
  const token = signPasswordResetToken({
    userId: 'user-1',
    email: 'Admin@Startup.Local ',
    passwordHash: hash,
  });

  const verified = verifyPasswordResetToken(token);
  assert.deepEqual(verified, {
    userId: 'user-1',
    email: 'admin@startup.local',
    pwVersion: getPasswordVersion(hash),
  });
});

test('verifyPasswordResetToken rejects tampered tokens and detects password version change', () => {
  const oldHash = '$2a$10$abcdefghijklmnopqrstuv1234567890';
  const newHash = '$2a$10$zzzzzzzzzzzzzzzzzzzzzz0987654321';
  const token = signPasswordResetToken({
    userId: 'user-1',
    email: 'user@example.com',
    passwordHash: oldHash,
  });

  assert.equal(verifyPasswordResetToken(`${token}bad`), null);
  const verified = verifyPasswordResetToken(token);
  assert.ok(verified);
  assert.notEqual(verified.pwVersion, getPasswordVersion(newHash));
});
