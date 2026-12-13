import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { db, initDatabase } from './db';
import {
  authenticateSessionToken,
  createSession,
  hashPassword,
  hashSessionToken,
  markTokenRevoked,
  revokeUserSessions,
  verifySignedSessionToken,
} from './security';

initDatabase();

function createTempTestUser(role: 'user' | 'admin' = 'user'): string {
  const userId = 'usr-sec-test-' + crypto.randomUUID().slice(0, 8);
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       id, email, name, password_hash, role, status, credits_balance, plan_id,
       billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'active', 1000, 'plan-free', 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?)`
  ).run(
    userId,
    `${userId}@example.test`,
    'Session Security Test',
    hashPassword('TestPass123456!'),
    role,
    nowIso,
    nowIso,
    nowIso
  );
  return userId;
}

function cleanupTempUser(userId: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

test('v2 HMAC signed sessions survive missing SQLite session row and block tampered or revoked tokens', () => {
  const userId = createTempTestUser('user');
  try {
    const session = createSession(userId, { role: 'user' });
    assert.ok(session.token.startsWith('v2.'));

    const verified = verifySignedSessionToken(session.token);
    assert.ok(verified);
    assert.equal(verified.uid, userId);
    assert.equal(verified.role, 'user');

    // Tampered token signature must be rejected
    const tampered = session.token.slice(0, -4) + (session.token.endsWith('0000') ? 'ffff' : '0000');
    assert.equal(verifySignedSessionToken(tampered), null);
    assert.equal(authenticateSessionToken(tampered).row, undefined);

    // Simulate container restart / ephemeral SQLite sessions row loss -> v2 HMAC fallback re-hydrates cleanly
    const tokenHash = hashSessionToken(session.token);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);

    const recovered = authenticateSessionToken(session.token);
    assert.ok(recovered.row);
    assert.equal(recovered.row.id, userId);
    assert.equal(recovered.expired, false);
    assert.equal(recovered.revoked, false);

    // Verify SQLite row was re-hydrated
    const rehydrated = db
      .prepare('SELECT user_id FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { user_id: string } | undefined;
    assert.equal(rehydrated?.user_id, userId);

    // Explicit logout revocation blocks the v2 token immediately
    markTokenRevoked(session.token);
    const afterLogout = authenticateSessionToken(session.token);
    assert.equal(afterLogout.row, undefined);
    assert.equal(afterLogout.revoked, true);

    // Revoking all user sessions blocks older v2 tokens for that user while allowing newly issued ones
    const session2 = createSession(userId, { role: 'user' });
    assert.ok(authenticateSessionToken(session2.token).row);
    revokeUserSessions(userId);
    const afterRevokeAll = authenticateSessionToken(session2.token);
    assert.equal(afterRevokeAll.row, undefined);
    assert.equal(afterRevokeAll.revoked, true);
  } finally {
    cleanupTempUser(userId);
  }
});
