import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isPlanAllowedForMotionVideo } from '../../shared/motionVideo';
import type { ProviderSlug } from '../../shared/types';
import { routeStreamingCompletion, resolveProviderApiKey } from '../aiRouter';
import { generateCartoonStoryPlan } from '../cartoonStoryService';
import { deductCreditsAtomic, getUserCreditQuotaSnapshot } from '../creditService';
import { db, getMotionVideoConfig, getRuntimeConfig } from '../db';
import {
  addUserMemory,
  createSharedConversation,
  deleteProjectKnowledgeDoc,
  deleteUserMemory,
  embedProjectKnowledgeDocAsync,
  executeSandboxedCode,
  getSharedConversationByToken,
  getUserCustomInstructions,
  ingestProjectKnowledgeDoc,
  listProjectKnowledgeDocs,
  listUserMemories,
  runDeepResearch,
  saveUserCustomInstructions,
  togglePinUserMemory,
} from '../powerFeaturesService';
import { createRateLimiter, requireAuth } from '../security';
import {
  getUserBehaviorBrain,
  resetUserBehaviorBrain,
} from '../userBrainService';

export const powerRouter = Router();

const powerAiRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'power-ai',
});

interface ModelJoinRow {
  id: string;
  model_key: string;
  display_name: string;
  max_output_tokens: number;
  min_plan_tier: number;
  credit_cost_base: number;
  credit_cost_per_1k_tokens: number;
  max_retries: number;
  provider_slug: string;
  base_url: string;
  env_key_name: string;
}

async function loadActiveModelRow(modelId?: string): Promise<ModelJoinRow | undefined> {
  if (modelId) {
    const exact = await db
      .prepare(
        `SELECT m.id, m.model_key, m.display_name, m.max_output_tokens, m.min_plan_tier,
                m.credit_cost_base, m.credit_cost_per_1k_tokens,
                p.max_retries, p.slug as provider_slug, p.base_url, p.env_key_name
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1`
      )
      .get(modelId) as ModelJoinRow | undefined;
    if (exact) return exact;
    return undefined;
  }
  return await db
    .prepare(
      `SELECT m.id, m.model_key, m.display_name, m.max_output_tokens, m.min_plan_tier,
              m.credit_cost_base, m.credit_cost_per_1k_tokens,
              p.max_retries, p.slug as provider_slug, p.base_url, p.env_key_name
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
       ORDER BY m.min_plan_tier ASC, m.display_name ASC
       LIMIT 1`
    )
    .get() as ModelJoinRow | undefined;
}

async function enforcePowerMaintenanceGate(req: Request, res: Response): Promise<boolean> {
  const runtime = await getRuntimeConfig();
  if (runtime.maintenanceMode && req.authUser?.role !== 'admin') {
    res.status(503).json({
      error: runtime.maintenanceMessage || 'Service is temporarily under maintenance. Please try again soon.',
    });
    return true;
  }
  return false;
}

async function getUserPlanMeta(userId: string): Promise<{ tierLevel: number; slug: string }> {
  const row = await db
    .prepare(
      `SELECT COALESCE(p.tier_level, 0) as tier_level, COALESCE(p.slug, 'free') as slug
       FROM users u
       LEFT JOIN subscription_plans p ON p.id = u.plan_id
       WHERE u.id = ?`
    )
    .get(userId) as { tier_level: number; slug: string } | undefined;
  return {
    tierLevel: Number(row?.tier_level ?? 0),
    slug: String(row?.slug || 'free').trim().toLowerCase(),
  };
}

async function hasEnoughPowerCredits(userId: string, requiredCredits: number): Promise<boolean> {
  if (requiredCredits <= 0) return true;
  const snap = await getUserCreditQuotaSnapshot(userId);
  if (!snap) return false;
  return snap.creditsBalance + snap.topupCredits >= requiredCredits;
}

async function chargePowerUsage(params: {
  userId: string;
  modelId: string;
  providerSlug: string;
  mode: 'chat' | 'writing' | 'motion-video';
  inputTokens: number;
  outputTokens: number;
  credits: number;
  description: string;
  latencyMs: number;
}): Promise<void> {
  if (params.credits <= 0) return;
  try {
    const snap = await getUserCreditQuotaSnapshot(params.userId);
    const preferTopup = Boolean(
      snap && (snap.dailyCreditsUsed >= snap.dailyCreditLimit || snap.weeklyCreditsUsed >= snap.weeklyCreditLimit)
    );
    const idempKey = `power-${params.mode}-${crypto.randomUUID()}`;
    const deductRes = await deductCreditsAtomic({
      userId: params.userId,
      amount: params.credits,
      description: params.description,
      idempotencyKey: idempKey,
      preferTopup,
    });
    const actualCredits = deductRes.ok ? params.credits : 0;
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key,
        quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'success', NULL, ?, 1, 0, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      params.userId,
      params.modelId,
      params.providerSlug,
      params.mode,
      Math.max(0, Math.round(params.inputTokens)),
      Math.max(0, Math.round(params.outputTokens)),
      actualCredits,
      Number((actualCredits / 500_000 / 2).toFixed(6)),
      Math.max(0, Math.round(params.latencyMs)),
      idempKey,
      new Date().toISOString()
    );
  } catch {
    // Non-fatal usage logging error
  }
}

function estimateModelCredits(row: ModelJoinRow, inputTokens: number, outputTokens: number, minCredits = 1000): number {
  const base = Number(row.credit_cost_base || 0);
  const per1k = Number(row.credit_cost_per_1k_tokens || 200);
  const totalTokens = Math.max(0, inputTokens + outputTokens);
  return Math.max(minCredits, Math.round(base + (totalTokens / 1000) * per1k));
}

// ============================================================================
// 1. Custom Instructions & Persistent Memory
// ============================================================================

powerRouter.get('/memory/instructions', requireAuth, async (req: Request, res: Response) => {
  const userId = req.authUser!.id;
  res.json({ instructions: await getUserCustomInstructions(userId) });
});

powerRouter.put('/memory/instructions', requireAuth, async (req: Request, res: Response) => {
  const schema = z.object({
    aboutUser: z.string().max(4000).optional(),
    responseStyle: z.string().max(4000).optional(),
    autoMemoryEnabled: z.boolean().optional(),
    autoCompactionEnabled: z.boolean().optional(),
    promptCachingEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid custom instructions payload.' });
    return;
  }
  const updated = await saveUserCustomInstructions(req.authUser!.id, parsed.data);
  res.json({ instructions: updated });
});

powerRouter.get('/memory/items', requireAuth, async (req: Request, res: Response) => {
  res.json({ memories: await listUserMemories(req.authUser!.id, 100) });
});

powerRouter.post('/memory/items', requireAuth, async (req: Request, res: Response) => {
  const schema = z.object({
    content: z.string().min(2).max(600),
    category: z.string().max(40).optional(),
    isPinned: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Memory content must be 2–600 characters.' });
    return;
  }
  const memory = await addUserMemory({
    userId: req.authUser!.id,
    content: parsed.data.content,
    category: parsed.data.category,
    isPinned: parsed.data.isPinned,
  });
  res.status(201).json({ memory });
});

powerRouter.patch('/memory/items/:id', requireAuth, async (req: Request, res: Response) => {
  const schema = z.object({ isPinned: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pin state.' });
    return;
  }
  const ok = await togglePinUserMemory(req.authUser!.id, String(req.params.id), parsed.data.isPinned);
  if (!ok) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ ok: true });
});

powerRouter.delete('/memory/items/:id', requireAuth, async (req: Request, res: Response) => {
  const ok = await deleteUserMemory(req.authUser!.id, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ ok: true });
});

powerRouter.get('/memory/brain', requireAuth, async (req: Request, res: Response) => {
  const brain = await getUserBehaviorBrain(req.authUser!.id);
  res.json({ brain });
});

powerRouter.delete('/memory/brain', requireAuth, async (req: Request, res: Response) => {
  await resetUserBehaviorBrain(req.authUser!.id);
  res.json({ ok: true, brain: await getUserBehaviorBrain(req.authUser!.id) });
});

// ============================================================================
// 2. Project Knowledge Base (RAG)
// ============================================================================

powerRouter.get('/projects/:projectId/knowledge', requireAuth, async (req: Request, res: Response) => {
  const docs = await listProjectKnowledgeDocs(req.authUser!.id, String(req.params.projectId));
  res.json({ docs });
});

powerRouter.post('/projects/:projectId/knowledge', requireAuth, async (req: Request, res: Response) => {
  const schema = z.object({
    fileName: z.string().min(1).max(180),
    mimeType: z.string().max(100).optional(),
    content: z.string().min(1).max(1_500_000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid knowledge document payload.' });
    return;
  }
  try {
    const doc = await ingestProjectKnowledgeDoc({
      userId: req.authUser!.id,
      projectId: String(req.params.projectId),
      fileName: parsed.data.fileName,
      mimeType: parsed.data.mimeType,
      content: parsed.data.content,
    });
    void embedProjectKnowledgeDocAsync(doc.id).catch(() => {});
    res.status(201).json({ doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to ingest document.' });
  }
});

powerRouter.delete('/projects/:projectId/knowledge/:docId', requireAuth, async (req: Request, res: Response) => {
  const ok = await deleteProjectKnowledgeDoc(
    req.authUser!.id,
    String(req.params.projectId),
    String(req.params.docId)
  );
  if (!ok) {
    res.status(404).json({ error: 'Knowledge document not found.' });
    return;
  }
  res.json({ ok: true });
});

// ============================================================================
// 3. Sandboxed Code Interpreter
// ============================================================================

powerRouter.post('/code/execute', requireAuth, powerAiRateLimit, async (req: Request, res: Response) => {
  if (await enforcePowerMaintenanceGate(req, res)) return;
  const isAdmin = req.authUser?.role === 'admin';
  const hostExecEnabled = process.env.ENABLE_HOST_CODE_EXECUTION === 'true';
  if (!isAdmin && !hostExecEnabled) {
    res.status(403).json({
      error: 'Server-side code execution is currently restricted to administrators until an isolated sandbox runner is enabled.',
    });
    return;
  }
  const schema = z.object({
    language: z.enum(['python', 'javascript', 'typescript']),
    code: z.string().min(1).max(40000),
    conversationId: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid code execution request.' });
    return;
  }
  try {
    const result = await executeSandboxedCode({
      userId: req.authUser!.id,
      conversationId: parsed.data.conversationId ?? null,
      language: parsed.data.language,
      code: parsed.data.code,
    });
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Execution failed.' });
  }
});

// ============================================================================
// 4. Dedicated Deep Research Agent (SSE)
// ============================================================================

powerRouter.post('/research/stream', requireAuth, powerAiRateLimit, async (req: Request, res: Response) => {
  if (await enforcePowerMaintenanceGate(req, res)) return;
  const schema = z.object({
    query: z.string().min(3).max(4000),
    modelId: z.string().optional(),
    conversationId: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid research query.' });
    return;
  }

  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const modelRow = await loadActiveModelRow(parsed.data.modelId);
  if (!modelRow) {
    res.status(400).json({ error: 'Selected AI model is unavailable or its provider is inactive.' });
    return;
  }
  const userPlan = await getUserPlanMeta(userId);
  if (!isAdmin && userPlan.tierLevel < Number(modelRow.min_plan_tier || 0)) {
    res.status(403).json({ error: 'Please upgrade your plan to use this model for Deep Research.' });
    return;
  }
  const minCredits = isAdmin ? 0 : Math.max(5000, estimateModelCredits(modelRow, 1000, 1500, 5000));
  if (!isAdmin && !await hasEnoughPowerCredits(userId, minCredits)) {
    res.status(402).json({ error: 'Insufficient credits for Deep Research. Please top up or upgrade your plan.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortController.abort();
  });

  const startedAt = Date.now();
  try {
    const run = await runDeepResearch({
      userId,
      conversationId: parsed.data.conversationId ?? null,
      query: parsed.data.query,
      providerSlug: modelRow.provider_slug as ProviderSlug,
      baseUrl: modelRow.base_url,
      envKeyName: modelRow.env_key_name,
      modelKey: modelRow.model_key,
      modelId: modelRow.id,
      signal: abortController.signal,
      onProgress: (ev) => sendEvent('progress', ev),
      onChunk: (delta) => sendEvent('chunk', { text: delta }),
    });
    if (!isAdmin) {
      const creditsCharged = Math.max(minCredits, estimateModelCredits(modelRow, 1500, 2000, 5000));
      await chargePowerUsage({
        userId,
        modelId: modelRow.id,
        providerSlug: modelRow.provider_slug,
        mode: 'chat',
        inputTokens: 1500,
        outputTokens: 2000,
        credits: creditsCharged,
        description: `Deep Research (${modelRow.display_name})`,
        latencyMs: Date.now() - startedAt,
      });
    }
    sendEvent('done', { run });
    res.end();
  } catch (err) {
    sendEvent('error', { error: err instanceof Error ? err.message : 'Deep Research failed.' });
    res.end();
  }
});

// ============================================================================
// 5. Multi-Model Side-by-Side Compare & AI Council Synthesis
// ============================================================================

powerRouter.post('/chat/compare', requireAuth, powerAiRateLimit, async (req: Request, res: Response) => {
  if (await enforcePowerMaintenanceGate(req, res)) return;
  const schema = z.object({
    prompt: z.string().min(1).max(16000),
    modelIds: z.array(z.string().min(1)).min(2).max(4),
    synthesize: z.boolean().optional(),
    systemInstruction: z.string().max(4000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select 2 to 4 models and provide a prompt.' });
    return;
  }

  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const userPlan = await getUserPlanMeta(userId);
  const resolvedRows = await Promise.all(
    parsed.data.modelIds.map(async (id) => ({ id, row: await loadActiveModelRow(id) }))
  );

  if (!isAdmin) {
    for (const item of resolvedRows) {
      if (item.row && userPlan.tierLevel < Number(item.row.min_plan_tier || 0)) {
        res.status(403).json({
          error: `Your current plan does not include ${item.row.display_name}. Please upgrade or select another model.`,
        });
        return;
      }
    }
    const activeCount = resolvedRows.filter((item) => Boolean(item.row)).length;
    const estCredits = activeCount * 2000 + (parsed.data.synthesize ? 2000 : 0);
    if (estCredits > 0 && !await hasEnoughPowerCredits(userId, estCredits)) {
      res.status(402).json({
        error: 'Insufficient credits for Multi-Model Compare. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  const results = await Promise.all(
    resolvedRows.map(async ({ id: modelId, row }) => {
      if (!row) {
        return {
          modelId,
          displayName: modelId,
          providerSlug: 'unknown',
          text: '',
          error: 'Model not found or provider inactive.',
          latencyMs: 0,
        };
      }
      const started = Date.now();
      try {
        const completion = await routeStreamingCompletion({
          providerSlug: row.provider_slug as ProviderSlug,
          baseUrl: row.base_url,
          envKeyName: row.env_key_name,
          modelKey: row.model_key,
          messages: [{ role: 'user', content: parsed.data.prompt }],
          systemInstruction:
            parsed.data.systemInstruction ||
            'You are a helpful, accurate AI assistant. Provide your best possible response.',
          maxOutputTokens: Math.min(4096, row.max_output_tokens || 4096),
          maxRetries: Number(row.max_retries ?? 1),
          signal: controller.signal,
          onChunk: () => {},
        });
        const latencyMs = Date.now() - started;
        if (!isAdmin) {
          const credits = estimateModelCredits(row, completion.inputTokens, completion.outputTokens, 1000);
          await chargePowerUsage({
            userId,
            modelId: row.id,
            providerSlug: row.provider_slug,
            mode: 'chat',
            inputTokens: completion.inputTokens,
            outputTokens: completion.outputTokens,
            credits,
            description: `Model Compare (${row.display_name})`,
            latencyMs,
          });
        }
        return {
          modelId: row.id,
          displayName: row.display_name,
          providerSlug: row.provider_slug,
          text: completion.fullText,
          error: null,
          latencyMs,
        };
      } catch (err) {
        return {
          modelId: row.id,
          displayName: row.display_name,
          providerSlug: row.provider_slug,
          text: '',
          error: err instanceof Error ? err.message : 'Generation failed.',
          latencyMs: Date.now() - started,
        };
      }
    })
  );

  let synthesis: string | null = null;
  if (parsed.data.synthesize) {
    const successful = results.filter((r) => r.text && !r.error);
    const judgeRow = await loadActiveModelRow(parsed.data.modelIds[0]);
    if (successful.length >= 2 && judgeRow) {
      const judgeStart = Date.now();
      try {
        const synthRes = await routeStreamingCompletion({
          providerSlug: judgeRow.provider_slug as ProviderSlug,
          baseUrl: judgeRow.base_url,
          envKeyName: judgeRow.env_key_name,
          modelKey: judgeRow.model_key,
          messages: [
            {
              role: 'user',
              content:
                `Original Prompt:\n${parsed.data.prompt}\n\n` +
                successful
                  .map((r, i) => `### Candidate ${i + 1} (${r.displayName}):\n${r.text}`)
                  .join('\n\n---\n\n'),
            },
          ],
          systemInstruction:
            'You are an AI Council Synthesizer. Compare the candidate answers, resolve contradictions, combine the strongest insights, and produce one definitive, superior answer.',
          maxOutputTokens: 4096,
          maxRetries: 1,
          signal: controller.signal,
          onChunk: () => {},
        });
        synthesis = synthRes.fullText;
        if (!isAdmin) {
          const credits = estimateModelCredits(judgeRow, synthRes.inputTokens, synthRes.outputTokens, 1000);
          await chargePowerUsage({
            userId,
            modelId: judgeRow.id,
            providerSlug: judgeRow.provider_slug,
            mode: 'chat',
            inputTokens: synthRes.inputTokens,
            outputTokens: synthRes.outputTokens,
            credits,
            description: `Model Compare Synthesis (${judgeRow.display_name})`,
            latencyMs: Date.now() - judgeStart,
          });
        }
      } catch {
        synthesis = null;
      }
    }
  }

  res.json({ results, synthesis });
});

// ============================================================================
// 6. Writing Canvas Inline Edit
// ============================================================================

powerRouter.post('/writing/inline-edit', requireAuth, powerAiRateLimit, async (req: Request, res: Response) => {
  if (await enforcePowerMaintenanceGate(req, res)) return;
  const schema = z.object({
    fullDocument: z.string().min(1).max(100000),
    selectedText: z.string().min(1).max(20000),
    instruction: z.string().min(2).max(1000),
    modelId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid writing edit request.' });
    return;
  }

  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const row = await loadActiveModelRow(parsed.data.modelId);
  if (!row) {
    res.status(400).json({ error: 'Selected AI model is unavailable or its provider is inactive.' });
    return;
  }
  const userPlan = await getUserPlanMeta(userId);
  if (!isAdmin && userPlan.tierLevel < Number(row.min_plan_tier || 0)) {
    res.status(403).json({ error: 'Please upgrade your plan to use this model for inline editing.' });
    return;
  }
  if (!isAdmin && !await hasEnoughPowerCredits(userId, 1000)) {
    res.status(402).json({ error: 'Insufficient credits for inline editing. Please top up or upgrade your plan.' });
    return;
  }

  const controller = new AbortController();
  req.on('close', () => controller.abort());
  const startedAt = Date.now();

  try {
    const completion = await routeStreamingCompletion({
      providerSlug: row.provider_slug as ProviderSlug,
      baseUrl: row.base_url,
      envKeyName: row.env_key_name,
      modelKey: row.model_key,
      messages: [
        {
          role: 'user',
          content: `Document Context (for tone & continuity):\n${parsed.data.fullDocument.slice(0, 8000)}\n\nSelected Text to Revise:\n"""\n${parsed.data.selectedText}\n"""\n\nEdit Instruction: ${parsed.data.instruction}`,
        },
      ],
      systemInstruction:
        'You are a precision inline writing editor. Output ONLY the revised replacement text for the selected passage, preserving markdown formatting where appropriate, with no preamble or quotes.',
      maxOutputTokens: Math.min(4096, row.max_output_tokens || 4096),
      maxRetries: 1,
      signal: controller.signal,
      onChunk: () => {},
    });
    if (!isAdmin) {
      const credits = estimateModelCredits(row, completion.inputTokens, completion.outputTokens, 1000);
      await chargePowerUsage({
        userId,
        modelId: row.id,
        providerSlug: row.provider_slug,
        mode: 'writing',
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        credits,
        description: `Writing Inline Edit (${row.display_name})`,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json({ revisedText: completion.fullText.trim() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Inline edit failed.' });
  }
});

// ============================================================================
// 7. Realtime Voice / Live Session Status
// ============================================================================

powerRouter.post('/voice/realtime-session', requireAuth, async (_req: Request, res: Response) => {
  const hasGeminiVoice = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  res.json({
    mode: 'low_latency_stream',
    hasGeminiVoice,
    hasOpenRouter: Boolean(resolveProviderApiKey('OPENROUTER_API_KEY')),
    sttEngine: hasGeminiVoice ? 'gemini-3.5-transcribe' : 'openrouter',
    ttsEngine: hasGeminiVoice ? 'gemini-3.8-flash-lite-tts' : 'browser',
  });
});

// ============================================================================
// 8. Public Shareable Conversation Links
// ============================================================================

powerRouter.post('/conversations/:id/share', requireAuth, async (req: Request, res: Response) => {
  try {
    const shared = await createSharedConversation({
      userId: req.authUser!.id,
      conversationId: String(req.params.id),
    });
    res.status(201).json({
      token: shared.token,
      shareUrl: `/share/${shared.token}`,
      title: shared.title,
      createdAt: shared.createdAt,
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Conversation not found.' });
  }
});

powerRouter.get('/public/share/:token', async (req: Request, res: Response) => {
  const shared = await getSharedConversationByToken(String(req.params.token));
  if (!shared) {
    res.status(404).json({ error: 'Shared conversation not found.' });
    return;
  }
  res.json({ shared });
});

// ============================================================================
// 9. Multi-Character Cartoon Story Generator
// ============================================================================

powerRouter.post('/motion-video/cartoon-story', requireAuth, powerAiRateLimit, async (req: Request, res: Response) => {
  if (await enforcePowerMaintenanceGate(req, res)) return;
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const motionCfg = await getMotionVideoConfig();
  if (!motionCfg.enabled && !isAdmin) {
    res.status(403).json({ error: 'AI Motion Video Studio is currently disabled by the administrator.' });
    return;
  }
  const userPlan = await getUserPlanMeta(userId);
  if (!isPlanAllowedForMotionVideo(userPlan.slug, motionCfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({
      code: 'MOTION_VIDEO_UPGRADE_REQUIRED',
      error: 'AI Motion Video Studio is not included in your current plan. Upgrade to Pro or higher to unlock it.',
    });
    return;
  }

  const schema = z.object({
    prompt: z.string().min(3).max(4000),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
    durationInSeconds: z.number().min(8).max(45).optional(),
    modelId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cartoon story request.' });
    return;
  }

  const row = await loadActiveModelRow(parsed.data.modelId);
  if (!row) {
    res.status(400).json({ error: 'Selected AI model is unavailable or its provider is inactive.' });
    return;
  }
  if (!isAdmin && userPlan.tierLevel < Number(row.min_plan_tier || 0)) {
    res.status(403).json({ error: 'Please upgrade your plan to use this model for cartoon story generation.' });
    return;
  }
  const minCredits = isAdmin ? 0 : 5000;
  if (!isAdmin && !await hasEnoughPowerCredits(userId, minCredits)) {
    res.status(402).json({
      error: 'Insufficient credits for Cartoon Story generation. Please top up credits or upgrade your plan.',
    });
    return;
  }

  const controller = new AbortController();
  req.on('close', () => controller.abort());
  const startedAt = Date.now();

  try {
    const out = await generateCartoonStoryPlan({
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
      durationInSeconds: parsed.data.durationInSeconds,
      providerSlug: row.provider_slug as ProviderSlug,
      baseUrl: row.base_url,
      envKeyName: row.env_key_name,
      modelKey: row.model_key,
      signal: controller.signal,
    });
    if (!isAdmin) {
      await chargePowerUsage({
        userId,
        modelId: row.id,
        providerSlug: row.provider_slug,
        mode: 'motion-video',
        inputTokens: 1200,
        outputTokens: 1500,
        credits: minCredits,
        description: `Cartoon Story Plan (${row.display_name})`,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Cartoon story generation failed.' });
  }
});
