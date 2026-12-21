import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { db, initDatabase } from './db';
import {
  buildUnifiedUserBrainPrompt,
  getUserBehaviorBrain,
  learnFromUserActivity,
  resetUserBehaviorBrain,
} from './userBrainService';

initDatabase();

test('Unified User Brain learns language, domain, stack, and video habits across studios', () => {
  const uid = `usr-brain-${crypto.randomUUID()}`;
  const plan = db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string };
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, status, credits_balance, plan_id, billing_cycle, cycle_renews_at, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 'user', 'active', 1000, ?, 'monthly', ?, ?, ?)`
  ).run(uid, `${uid}@example.com`, 'Brain Tester', plan.id, now, now, now);

  try {
    learnFromUserActivity({
      userId: uid,
      mode: 'chat',
      prompt: 'ami amar ecommerce store er jonno Next.js diye ekta dashboard banabo',
    });
    learnFromUserActivity({
      userId: uid,
      mode: 'video',
      prompt: 'Make a product reel for my clothing brand',
      aspectRatio: '9:16',
      styleHint: 'Bold Neon',
    });

    const profile = getUserBehaviorBrain(uid);
    assert.equal(profile.preferredLanguage, 'Banglish / Bangla-friendly');
    assert.equal(profile.workDomain, 'E-commerce & Digital Marketing');
    assert.equal(profile.codingStack, 'Next.js + Tailwind CSS');
    assert.equal(profile.videoStyle, 'Bold Neon · 9:16');
    assert.equal(profile.activityCounts.chat, 1);
    assert.equal(profile.activityCounts.video, 1);

    const promptBlock = buildUnifiedUserBrainPrompt(uid, 'video');
    assert.match(promptBlock, /Unified User Brain/);
    assert.match(promptBlock, /Preferred Video Style\/Ratio: Bold Neon · 9:16/);

    resetUserBehaviorBrain(uid);
    const cleared = getUserBehaviorBrain(uid);
    assert.equal(cleared.preferredLanguage, '');
    assert.equal(cleared.recentTopics.length, 0);
  } finally {
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }
});
