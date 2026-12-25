import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { requireAuth } from '../security';

export const growthRouter = Router();

// Custom AI Assistants / Personas
const assistantSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(180).optional().default(''),
  systemPrompt: z.string().trim().min(5).max(3000),
  icon: z.string().trim().max(24).optional().default('bot'),
  modelId: z.string().trim().max(120).nullable().optional(),
});

growthRouter.get('/assistants', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(
      `SELECT id, name, description, system_prompt as systemPrompt, icon, model_id as modelId, created_at as createdAt, updated_at as updatedAt
       FROM user_assistants
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
    .all(req.authUser!.id);
  res.json({ assistants: rows });
});

growthRouter.post('/assistants', requireAuth, async (req, res) => {
  const parsed = assistantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid assistant data.' });
    return;
  }

  const countRow = await db
    .prepare('SELECT COUNT(*) as c FROM user_assistants WHERE user_id = ?')
    .get(req.authUser!.id) as { c: number } | undefined;
  if ((countRow?.c ?? 0) >= 20) {
    res.status(400).json({ error: 'Maximum 20 custom assistants allowed per account.' });
    return;
  }

  const id = 'ast-' + crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await db.prepare(
    `INSERT INTO user_assistants (id, user_id, name, description, system_prompt, icon, model_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.authUser!.id,
    parsed.data.name,
    parsed.data.description,
    parsed.data.systemPrompt,
    parsed.data.icon,
    parsed.data.modelId || null,
    nowIso,
    nowIso
  );

  res.status(201).json({
    assistant: {
      id,
      name: parsed.data.name,
      description: parsed.data.description,
      systemPrompt: parsed.data.systemPrompt,
      icon: parsed.data.icon,
      modelId: parsed.data.modelId || null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  });
});

growthRouter.delete('/assistants/:id', requireAuth, async (req, res) => {
  const result = await db
    .prepare('DELETE FROM user_assistants WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.authUser!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Assistant not found.' });
    return;
  }
  res.json({ ok: true });
});
