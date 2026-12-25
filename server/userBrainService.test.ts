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

await initDatabase();

test('Unified User Brain learns language, domain, stack, and video habits across studios', async () => {
  const uid = `usr-brain-${crypto.randomUUID()}`;
  const plan = await db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string };
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, status, credits_balance, plan_id, billing_cycle, cycle_renews_at, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 'user', 'active', 1000, ?, 'monthly', ?, ?, ?)`
  ).run(uid, `${uid}@example.com`, 'Brain Tester', plan.id, now, now, now);

  try {
    await learnFromUserActivity({
      userId: uid,
      mode: 'chat',
      prompt: 'ami amar ecommerce store er jonno Next.js diye ekta dashboard banabo',
    });
    await learnFromUserActivity({
      userId: uid,
      mode: 'video',
      prompt: 'Make a product reel for my clothing brand',
      aspectRatio: '9:16',
      styleHint: 'Bold Neon',
    });

    const profile = await getUserBehaviorBrain(uid);
    assert.equal(profile.preferredLanguage, 'Banglish / Bangla-friendly');
    assert.equal(profile.workDomain, 'E-commerce & Digital Marketing');
    assert.equal(profile.codingStack, 'Next.js + Tailwind CSS');
    assert.equal(profile.videoStyle, 'Bold Neon · 9:16');
    assert.equal(profile.activityCounts.chat, 1);
    assert.equal(profile.activityCounts.video, 1);

    const promptBlock = await buildUnifiedUserBrainPrompt(uid, 'video');
    assert.match(promptBlock, /Unified User Brain/);
    assert.match(promptBlock, /Preferred Video Style\/Ratio: Bold Neon · 9:16/);

    await resetUserBehaviorBrain(uid);
    const cleared = await getUserBehaviorBrain(uid);
    assert.equal(cleared.preferredLanguage, '');
    assert.equal(cleared.recentTopics.length, 0);
  } finally {
    await db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }
});
