import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  db,
  formatActiveSkillsSystemBlock,
  initDatabase,
  loadOwnedActiveSkillsByIds,
} from './db';

await initDatabase();

async function createTempUser(label: string): Promise<string> {
  const id = `usr-skilltest-${label}-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO users (
      id, email, name, password_hash, role, status, credits_balance, plan_id,
      billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
    ) VALUES (?, ?, ?, 'hash', 'user', 'active', 1000, 'plan-free', 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?)`
  ).run(id, `${id}@example.com`, label, now, now, now);
  return id;
}

test('loadOwnedActiveSkillsByIds strictly enforces per-user ownership and enabled flag', async () => {
  const ownerId = await createTempUser('owner');
  const otherId = await createTempUser('other');
  const now = new Date().toISOString();
  const ownedActiveId = `skl-${crypto.randomUUID().slice(0, 8)}`;
  const ownedDisabledId = `skl-${crypto.randomUUID().slice(0, 8)}`;
  const foreignSkillId = `skl-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const insert = await db.prepare(
      `INSERT INTO user_skills (
        id, user_id, name, description, instructions, source_type, is_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insert.run(
      ownedActiveId,
      ownerId,
      'Bangla Summarizer',
      'Concise Bangla summaries',
      'Always summarize in crisp Bangla bullet points.',
      'custom',
      1,
      now,
      now
    );
    insert.run(
      ownedDisabledId,
      ownerId,
      'Disabled Skill',
      '',
      'Should not load when disabled.',
      'custom',
      0,
      now,
      now
    );
    insert.run(
      foreignSkillId,
      otherId,
      'Other User Secret Skill',
      '',
      'Secret instructions belonging to another tenant.',
      'claude_skill',
      1,
      now,
      now
    );

    const loaded = await loadOwnedActiveSkillsByIds(ownerId, [
      ownedActiveId,
      ownedDisabledId,
      foreignSkillId,
    ]);

    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, ownedActiveId);

    const block = formatActiveSkillsSystemBlock(loaded);
    assert.match(block, /### Active Skill: Bangla Summarizer/);
    assert.match(block, /Always summarize in crisp Bangla bullet points\./);
    assert.doesNotMatch(block, /Secret instructions belonging to another tenant/);
  } finally {
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(ownerId, otherId);
  }
});
