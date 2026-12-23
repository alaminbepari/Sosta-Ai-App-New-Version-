import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { compactMessagesIfNeeded } from './aiRouter';
import { db, initDatabase } from './db';
import {
  addUserMemory,
  buildMemoryAndInstructionsPrompt,
  deleteProjectKnowledgeDoc,
  deleteUserMemory,
  executeSandboxedCode,
  extractAndSaveMemoriesFromTurn,
  getUserCustomInstructions,
  ingestProjectKnowledgeDoc,
  saveUserCustomInstructions,
  searchProjectKnowledgeChunks,
} from './powerFeaturesService';

initDatabase();

test('initDatabase is idempotent and keeps OpenRouter provider active', () => {
  initDatabase();
  const openrouterProvider = db
    .prepare("SELECT id, slug, env_key_name, is_active FROM ai_providers WHERE slug = 'openrouter'")
    .get() as { id: string; slug: string; env_key_name: string; is_active: number } | undefined;
  assert.ok(openrouterProvider);
  assert.equal(openrouterProvider.env_key_name, 'OPENROUTER_API_KEY');
  assert.equal(openrouterProvider.is_active, 1);
});

test('User custom instructions, persistent memories, and Project RAG work end-to-end', () => {
  const uid = `usr-test-${crypto.randomUUID()}`;
  const plan = db.prepare('SELECT id FROM subscription_plans LIMIT 1').get() as { id: string };
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, status, credits_balance, plan_id, billing_cycle, cycle_renews_at, created_at, updated_at)
     VALUES (?, ?, 'Test User', 'hash', 'user', 'active', 100, ?, 'monthly', ?, ?, ?)`
  ).run(uid, `${uid}@example.com`, plan.id, now, now, now);

  try {
    const prefs = saveUserCustomInstructions(uid, {
      aboutUser: 'Senior TypeScript engineer',
      responseStyle: 'Concise and direct',
      autoMemoryEnabled: true,
    });
    assert.equal(prefs.aboutUser, 'Senior TypeScript engineer');
    assert.equal(getUserCustomInstructions(uid).responseStyle, 'Concise and direct');

    const mem = addUserMemory({ userId: uid, content: 'Prefers Vitest and Tailwind v4', category: 'stack' });
    const extracted = extractAndSaveMemoriesFromTurn(uid, 'Remember that I deploy on Cloudflare Workers');
    assert.ok(extracted.length >= 1);

    const promptBlock = buildMemoryAndInstructionsPrompt(uid);
    assert.ok(promptBlock.includes('Senior TypeScript engineer'));
    assert.ok(promptBlock.includes('Prefers Vitest and Tailwind v4'));
    assert.equal(deleteUserMemory(uid, mem.id), true);

    const projId = `prj-test-${crypto.randomUUID()}`;
    db.prepare(`INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES (?, ?, 'Test Proj', ?, ?)`).run(
      projId,
      uid,
      now,
      now
    );
    const doc = ingestProjectKnowledgeDoc({
      userId: uid,
      projectId: projId,
      fileName: 'architecture.md',
      content: 'SostaAI uses better-sqlite3 with WAL mode and busy_timeout 5000 for merge-safe persistence.\n\nGroq LPU inference runs via OpenAI-compatible API.',
    });
    assert.ok(doc.chunkCount >= 1);

    const hits = searchProjectKnowledgeChunks({
      userId: uid,
      projectId: projId,
      query: 'How does sqlite persistence work?',
    });
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].fileName, 'architecture.md');
    assert.equal(deleteProjectKnowledgeDoc(uid, projId, doc.id), true);
  } finally {
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }
});

test('compactMessagesIfNeeded summarizes older turns while preserving recent messages', () => {
  const msgs = Array.from({ length: 66 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i + 1}: Discussing architecture details and benchmarks.`,
  }));
  const res = compactMessagesIfNeeded(msgs, 16000);
  assert.equal(res.wasCompacted, true);
  assert.equal(res.messages[0].role, 'system');
  assert.ok(res.messages.length < msgs.length);
});

test('executeSandboxedCode runs JavaScript in isolated temp dir', async () => {
  const res = await executeSandboxedCode({
    userId: 'sandbox-agent',
    language: 'javascript',
    code: 'console.log(6 * 7);',
  });
  assert.equal(res.exitCode, 0);
  assert.equal(res.stdout.trim(), '42');
});
