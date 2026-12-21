import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../src/config/env';
import {
  clearMemoryFallbackInvites,
  getMemoryFallbackInviteCount,
  hasMemoryFallbackInvite,
  pruneExpiredMemoryInvites,
  setMemoryFallbackInviteForTest,
  signInviteToken,
  stopInviteCleanupTimer,
  verifyInviteToken,
  type PendingInvite,
} from '../src/services/teamInvites';

function makeInvite(overrides: Partial<PendingInvite> = {}): PendingInvite {
  const now = Date.now();
  return {
    id: 'invite-1',
    email: 'user@example.com',
    name: 'Test User',
    passwordHash: 'hashed',
    role: UserRole.MEMBER,
    invitedByName: 'Admin',
    invitedByEmail: 'admin@example.com',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString(),
    ...overrides,
  };
}

test('signInviteToken and verifyInviteToken round-trip cleanly', () => {
  const token = signInviteToken({
    id: 'invite-123',
    email: 'teammate@example.com',
  });

  const verified = verifyInviteToken(token);
  assert.deepEqual(verified, {
    inviteId: 'invite-123',
    email: 'teammate@example.com',
  });
});

test('verifyInviteToken rejects tampered or wrong-type tokens', () => {
  const token = signInviteToken({
    id: 'invite-123',
    email: 'teammate@example.com',
  });
  assert.equal(verifyInviteToken(`${token}tampered`), null);

  const authToken = jwt.sign(
    { sub: 'user-1', email: 'teammate@example.com', name: 'Test', role: 'MEMBER' },
    env.JWT_SECRET
  );
  assert.equal(verifyInviteToken(authToken), null);
});

test('pruneExpiredMemoryInvites removes expired and invalid entries while keeping active ones', () => {
  clearMemoryFallbackInvites();
  const nowMs = Date.UTC(2026, 0, 10, 12, 0, 0);

  setMemoryFallbackInviteForTest(
    makeInvite({
      id: 'inv-expired',
      email: 'expired@example.com',
      expiresAt: new Date(nowMs - 1_000).toISOString(),
    })
  );
  setMemoryFallbackInviteForTest(
    makeInvite({
      id: 'inv-boundary',
      email: 'boundary@example.com',
      expiresAt: new Date(nowMs).toISOString(),
    })
  );
  setMemoryFallbackInviteForTest(
    makeInvite({
      id: 'inv-invalid',
      email: 'invalid@example.com',
      expiresAt: 'not-a-valid-date',
    })
  );
  setMemoryFallbackInviteForTest(
    makeInvite({
      id: 'inv-active',
      email: 'active@example.com',
      expiresAt: new Date(nowMs + 60_000).toISOString(),
    })
  );

  assert.equal(getMemoryFallbackInviteCount(), 4);

  const removed = pruneExpiredMemoryInvites(nowMs);
  assert.equal(removed, 3);
  assert.equal(getMemoryFallbackInviteCount(), 1);
  assert.equal(hasMemoryFallbackInvite('expired@example.com'), false);
  assert.equal(hasMemoryFallbackInvite('boundary@example.com'), false);
  assert.equal(hasMemoryFallbackInvite('invalid@example.com'), false);
  assert.equal(hasMemoryFallbackInvite('active@example.com'), true);

  assert.equal(pruneExpiredMemoryInvites(nowMs), 0);
  clearMemoryFallbackInvites();
  stopInviteCleanupTimer();
});
