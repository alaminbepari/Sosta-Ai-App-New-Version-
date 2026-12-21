import crypto from 'node:crypto';
import type { ClaudeMotionArtifact, ClaudeMotionAspectRatio } from '../shared/claudeMotionArtifact';
import { db, getMotionVideoConfig } from './db';
import {
  buildFallbackClaudeMotionHtml,
  directScriptAndPlanWithGPT,
  generateClaudeMotionArtifact,
} from './claudeMotionArtifactService';
import { synthesizeMotionTtsClip } from './motionVideoService';
import { scheduleBackgroundAdminCloudSync } from './cloudPersistence';
import { deductCreditsAtomic, getUserCreditQuotaSnapshot } from './creditService';

export type MotionJobStatus =
  | 'queued'
  | 'planning'
  | 'voicing'
  | 'animating'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface MotionVideoJobResult {
  artifact: ClaudeMotionArtifact;
  audioUrl?: string;
  script: string;
  durationInSeconds: number;
  voiceWarning?: string;
  gptModelUsed?: string;
  claudeModelUsed?: string;
}

export interface MotionVideoJobSummary {
  id: string;
  sessionId: string;
  jobType: string;
  prompt: string;
  aspectRatio: ClaudeMotionAspectRatio;
  storyModelId: string;
  animationModelId: string;
  status: MotionJobStatus;
  progressPct: number;
  stageMessage: string;
  errorMessage?: string;
  hasResult: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface MotionVideoJobDetail extends MotionVideoJobSummary {
  result?: MotionVideoJobResult;
}

interface RawJobRow {
  id: string;
  user_id: string;
  session_id: string;
  job_type: string;
  prompt: string;
  aspect_ratio: string;
  story_model_id: string;
  animation_model_id: string;
  continuity_context: string | null;
  status: MotionJobStatus;
  progress_pct: number;
  stage_message: string;
  result_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

const ACTIVE_STATUSES: ReadonlySet<MotionJobStatus> = new Set([
  'queued',
  'planning',
  'voicing',
  'animating',
  'verifying',
]);

const MAX_ACTIVE_JOBS_PER_USER = 5;
const MAX_STORED_JOBS_PER_USER = 40;

const runningJobs = new Set<string>();
const jobAbortControllers = new Map<string, AbortController>();

function isJobCanceledInDb(jobId: string): boolean {
  const row = db
    .prepare('SELECT status FROM motion_video_jobs WHERE id = ? LIMIT 1')
    .get(jobId) as { status?: string } | undefined;
  return !row || row.status === 'canceled';
}

function sanitizeJobError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Video generation failed.');
  return raw
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [redacted]')
    .replace(/AIza[A-Za-z0-9_-]{12,}/g, '[redacted]')
    .slice(0, 320);
}

function mapSummary(row: RawJobRow): MotionVideoJobSummary {
  const aspectRatio: ClaudeMotionAspectRatio =
    row.aspect_ratio === '16:9' || row.aspect_ratio === '1:1' ? row.aspect_ratio : '9:16';
  return {
    id: row.id,
    sessionId: row.session_id,
    jobType: row.job_type || 'motion-video',
    prompt: row.prompt,
    aspectRatio,
    storyModelId: row.story_model_id || 'auto',
    animationModelId: row.animation_model_id || 'auto',
    status: row.status,
    progressPct: Number(row.progress_pct) || 0,
    stageMessage: row.stage_message || '',
    errorMessage: row.error_message || undefined,
    hasResult: Boolean(row.result_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || undefined,
  };
}

function updateJobProgress(
  jobId: string,
  status: MotionJobStatus,
  progressPct: number,
  stageMessage: string
) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE motion_video_jobs
     SET status = ?, progress_pct = ?, stage_message = ?, updated_at = ?
     WHERE id = ? AND status != 'canceled'`
  ).run(status, Math.max(0, Math.min(100, Math.round(progressPct))), stageMessage, now, jobId);
}

function completeJob(jobId: string, result: MotionVideoJobResult) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE motion_video_jobs
     SET status = 'completed',
         progress_pct = 100,
         stage_message = 'Video ready! Play or download MP4.',
         result_json = ?,
         error_message = NULL,
         updated_at = ?,
         completed_at = ?
     WHERE id = ? AND status != 'canceled'`
  ).run(JSON.stringify(result), now, now, jobId);
}

function failJob(jobId: string, errorMessage: string) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE motion_video_jobs
     SET status = 'failed',
         stage_message = 'Video generation paused with an error.',
         error_message = ?,
         updated_at = ?
     WHERE id = ? AND status != 'canceled'`
  ).run(errorMessage, now, jobId);
}

function logAutonomousUsage(params: {
  userId: string;
  modelId: string;
  providerSlug: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}) {
  try {
    const totalTokens = Math.max(0, params.inputTokens + params.outputTokens);
    const creditsToCharge =
      totalTokens > 0
        ? Math.max(5000, Math.min(45000, Math.round(params.inputTokens * 1.5 + params.outputTokens * 6)))
        : 0;
    const snap = getUserCreditQuotaSnapshot(params.userId);
    const preferTopup = Boolean(
      snap && (snap.dailyCreditsUsed >= snap.dailyCreditLimit || snap.weeklyCreditsUsed >= snap.weeklyCreditLimit)
    );
    const idempKey = 'motion-job-' + crypto.randomUUID();
    let actualCreditsUsed = 0;
    if (creditsToCharge > 0) {
      const deductRes = deductCreditsAtomic({
        userId: params.userId,
        amount: creditsToCharge,
        description: `Autonomous Motion Video (${params.modelId})`,
        idempotencyKey: idempKey,
        preferTopup,
      });
      if (deductRes.ok) {
        actualCreditsUsed = creditsToCharge;
      }
    }
    const estimatedUsd = Number((actualCreditsUsed / 500_000).toFixed(6));

    db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key,
        quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'motion-video', ?, ?, ?, ?, ?, 'success', NULL, ?, 1, 0, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      params.userId,
      params.modelId,
      params.providerSlug,
      params.inputTokens,
      params.outputTokens,
      actualCreditsUsed,
      estimatedUsd,
      params.latencyMs,
      idempKey,
      new Date().toISOString()
    );
    scheduleBackgroundAdminCloudSync(2500);
  } catch (err) {
    console.warn('[MotionJobRunner] Usage log skipped:', err instanceof Error ? err.message : String(err));
  }
}

function pruneOldUserJobs(userId: string) {
  try {
    db.prepare(
      `DELETE FROM motion_video_jobs
       WHERE user_id = ?
         AND status IN ('completed', 'failed', 'canceled')
         AND id NOT IN (
           SELECT id FROM motion_video_jobs
           WHERE user_id = ?
           ORDER BY created_at DESC
           LIMIT ?
         )`
    ).run(userId, userId, MAX_STORED_JOBS_PER_USER);
  } catch {
    // Non-critical retention cleanup
  }
}

/**
 * Runs a single Motion Video job end-to-end autonomously on the server.
 * Completely independent of client HTTP connections, tab visibility, or device sleep.
 */
async function executeMotionVideoJob(jobId: string): Promise<void> {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);

  const controller = new AbortController();
  jobAbortControllers.set(jobId, controller);
  const checkCanceled = () => controller.signal.aborted || isJobCanceledInDb(jobId);

  const startedAt = Date.now();
  try {
    const row = db
      .prepare('SELECT * FROM motion_video_jobs WHERE id = ? LIMIT 1')
      .get(jobId) as RawJobRow | undefined;
    if (!row) return;
    if (row.status === 'completed' || row.status === 'canceled') return;

    const aspectRatio: ClaudeMotionAspectRatio =
      row.aspect_ratio === '16:9' || row.aspect_ratio === '1:1' ? row.aspect_ratio : '9:16';
    const rawContinuity = row.continuity_context || '';
    const refMatch = rawContinuity.match(/\[REF_URL:([^\]]+)\]/);
    const referenceUrl = refMatch?.[1]?.trim() || undefined;
    const cleanContinuity = rawContinuity.replace(/\[REF_URL:[^\]]+\]/g, '').trim();
    const effectivePrompt = cleanContinuity
      ? `${row.prompt}\n${cleanContinuity}`
      : row.prompt;

    // ─── Stage 1: Autonomous Story & Scene Direction (GPT / Story AI) ───
    updateJobProgress(
      jobId,
      'planning',
      15,
      'Step 1/4 · Autonomous Agent is writing your story script & scene plan...'
    );

    let gptOut;
    try {
      gptOut = await directScriptAndPlanWithGPT({
        prompt: effectivePrompt,
        aspectRatio,
        style: 'auto',
        referenceUrl,
        modelId: row.story_model_id || 'auto',
        signal: controller.signal,
      });
    } catch (firstErr) {
      if (checkCanceled()) return;
      if (row.story_model_id && row.story_model_id !== 'auto') {
        updateJobProgress(
          jobId,
          'planning',
          24,
          'Step 1/4 · Switching to automatic Story AI backup...'
        );
        gptOut = await directScriptAndPlanWithGPT({
          prompt: effectivePrompt,
          aspectRatio,
          style: 'auto',
          referenceUrl,
          modelId: 'auto',
          signal: controller.signal,
        });
      } else {
        throw firstErr;
      }
    }

    if (checkCanceled()) return;

    const directorPlan = gptOut.plan;
    const finalScript = directorPlan.voiceoverScript;

    logAutonomousUsage({
      userId: row.user_id,
      modelId: row.story_model_id || 'gpt-director',
      providerSlug: 'openai',
      inputTokens: gptOut.inputTokens,
      outputTokens: gptOut.outputTokens,
      latencyMs: Date.now() - startedAt,
    });

    // ─── Stage 2: Autonomous Studio Voiceover (Admin-Controlled Voice Engine) ───
    let audioUrl: string | undefined;
    let voiceWarning: string | undefined;
    let durationInSeconds = Math.max(8, Math.round(finalScript.split(/\s+/).length / 2.2));

    const adminCfg = getMotionVideoConfig();
    if (adminCfg.voiceoverEnabled) {
      if (checkCanceled()) return;
      updateJobProgress(
        jobId,
        'voicing',
        45,
        'Step 2/4 · Recording synchronized studio voiceover...'
      );
      try {
        const ttsRes = await synthesizeMotionTtsClip({
          text: finalScript,
          voiceName: adminCfg.defaultVoiceName,
          emotion: 'auto',
        });
        audioUrl = ttsRes.audioDataUrl;
        durationInSeconds = Math.max(6, Number(ttsRes.audioDurationSec) || durationInSeconds);
      } catch (voiceErr) {
        if (checkCanceled()) return;
        // Automatic self-healing retry with trimmed script
        try {
          updateJobProgress(
            jobId,
            'voicing',
            56,
            'Step 2/4 · Retrying voiceover with smart voice failover...'
          );
          const retryRes = await synthesizeMotionTtsClip({
            text: finalScript.slice(0, 900),
            voiceName: adminCfg.defaultVoiceName,
            emotion: 'auto',
          });
          audioUrl = retryRes.audioDataUrl;
          durationInSeconds = Math.max(6, Number(retryRes.audioDurationSec) || durationInSeconds);
        } catch {
          voiceWarning = sanitizeJobError(voiceErr);
        }
      }
    }

    if (checkCanceled()) return;

    // ─── Stage 3: Autonomous Motion Animation Rendering (Claude / Animation AI) ───
    updateJobProgress(
      jobId,
      'animating',
      72,
      'Step 3/4 · Animation AI is crafting custom motion scenes & MP4 choreography...'
    );

    const animStart = Date.now();
    let claudeOut;
    try {
      claudeOut = await generateClaudeMotionArtifact({
        script: finalScript,
        durationInSeconds,
        aspectRatio,
        style: 'auto',
        directorPlan,
        referenceUrl,
        modelId: row.animation_model_id || 'auto',
        signal: controller.signal,
      });
    } catch (firstAnimErr) {
      if (checkCanceled()) return;
      if (row.animation_model_id && row.animation_model_id !== 'auto') {
        updateJobProgress(
          jobId,
          'animating',
          82,
          'Step 3/4 · Switching to automatic Animation AI backup...'
        );
        claudeOut = await generateClaudeMotionArtifact({
          script: finalScript,
          durationInSeconds,
          aspectRatio,
          style: 'auto',
          directorPlan,
          referenceUrl,
          modelId: 'auto',
          signal: controller.signal,
        });
      } else {
        throw firstAnimErr;
      }
    }

    if (checkCanceled()) return;

    logAutonomousUsage({
      userId: row.user_id,
      modelId: row.animation_model_id || 'claude-artifact',
      providerSlug: 'anthropic',
      inputTokens: claudeOut.inputTokens,
      outputTokens: claudeOut.outputTokens,
      latencyMs: Date.now() - animStart,
    });

    // ─── Stage 4: Autonomous Quality Verification & Self-Repair ───
    updateJobProgress(
      jobId,
      'verifying',
      94,
      'Step 4/4 · Verifying frames, subtitles & MP4 export readiness...'
    );

    let artifact: ClaudeMotionArtifact = {
      ...claudeOut.artifact,
      gptModelUsed: gptOut.gptModelUsed,
      claudeModelUsed: claudeOut.claudeModelUsed,
    };

    const html = artifact.htmlCode || '';
    const isHtmlHealthy =
      html.length > 400 &&
      /<!doctype\s+html|<html/i.test(html) &&
      /<\/html>/i.test(html) &&
      html.includes('__motionRender');

    if (!isHtmlHealthy) {
      const repairedHtml = buildFallbackClaudeMotionHtml({
        title: artifact.title || directorPlan.title || 'AI Motion Video',
        script: finalScript,
        durationInSeconds,
        aspectRatio,
        scenes: Array.isArray(artifact.scenes) ? artifact.scenes : [],
        subtitles: Array.isArray(artifact.subtitles) ? artifact.subtitles : [],
      });
      artifact = {
        ...artifact,
        htmlCode: repairedHtml,
      };
    }

    if (checkCanceled()) return;

    completeJob(jobId, {
      artifact,
      audioUrl,
      script: finalScript,
      durationInSeconds,
      voiceWarning,
      gptModelUsed: gptOut.gptModelUsed,
      claudeModelUsed: claudeOut.claudeModelUsed,
    });

    pruneOldUserJobs(row.user_id);
  } catch (err) {
    if (!checkCanceled()) {
      failJob(jobId, sanitizeJobError(err));
    }
  } finally {
    runningJobs.delete(jobId);
    jobAbortControllers.delete(jobId);
  }
}

export function enqueueMotionVideoJob(params: {
  userId: string;
  sessionId: string;
  prompt: string;
  aspectRatio: ClaudeMotionAspectRatio;
  storyModelId: string;
  animationModelId: string;
  continuityContext?: string;
}): MotionVideoJobSummary {
  const activeCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM motion_video_jobs
       WHERE user_id = ? AND status IN ('queued', 'planning', 'voicing', 'animating', 'verifying')`
    )
    .get(params.userId) as { cnt: number };

  if (Number(activeCountRow?.cnt || 0) >= MAX_ACTIVE_JOBS_PER_USER) {
    throw new Error(
      `You already have ${MAX_ACTIVE_JOBS_PER_USER} videos rendering in the background. Please wait for one to finish.`
    );
  }

  const id = `mvjob-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO motion_video_jobs (
      id, user_id, session_id, job_type, prompt, aspect_ratio,
      story_model_id, animation_model_id, continuity_context,
      status, progress_pct, stage_message, created_at, updated_at
    ) VALUES (?, ?, ?, 'motion-video', ?, ?, ?, ?, ?, 'queued', 5, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.sessionId,
    params.prompt,
    params.aspectRatio,
    params.storyModelId || 'auto',
    params.animationModelId || 'auto',
    params.continuityContext || null,
    'Queued for autonomous Duo AI Agent...',
    now,
    now
  );

  // Launch completely detached from HTTP lifecycle
  setImmediate(() => {
    void executeMotionVideoJob(id);
  });

  const created = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? LIMIT 1')
    .get(id) as RawJobRow;
  return mapSummary(created);
}

export function listUserMotionJobs(userId: string, limit = 30): MotionVideoJobSummary[] {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT id, user_id, session_id, job_type, prompt, aspect_ratio,
              story_model_id, animation_model_id, continuity_context,
              status, progress_pct, stage_message,
              CASE WHEN result_json IS NOT NULL THEN '1' ELSE NULL END AS result_json,
              error_message, created_at, updated_at, completed_at
       FROM motion_video_jobs
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, safeLimit) as RawJobRow[];
  return rows.map(mapSummary);
}

export function getUserMotionJob(userId: string, jobId: string): MotionVideoJobDetail | null {
  const row = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? AND user_id = ? LIMIT 1')
    .get(jobId, userId) as RawJobRow | undefined;
  if (!row) return null;

  const summary = mapSummary(row);
  let result: MotionVideoJobResult | undefined;
  if (row.result_json) {
    try {
      result = JSON.parse(row.result_json) as MotionVideoJobResult;
    } catch {
      result = undefined;
    }
  }
  return {
    ...summary,
    result,
  };
}

export function retryUserMotionJob(userId: string, jobId: string): MotionVideoJobSummary | null {
  const row = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? AND user_id = ? LIMIT 1')
    .get(jobId, userId) as RawJobRow | undefined;
  if (!row) return null;

  if (ACTIVE_STATUSES.has(row.status)) {
    // Ensure it's actively running
    if (!runningJobs.has(row.id)) {
      setImmediate(() => {
        void executeMotionVideoJob(row.id);
      });
    }
    return mapSummary(row);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE motion_video_jobs
     SET status = 'queued',
         progress_pct = 5,
         stage_message = 'Retrying autonomous Duo AI generation...',
         error_message = NULL,
         result_json = NULL,
         completed_at = NULL,
         updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(now, jobId, userId);

  setImmediate(() => {
    void executeMotionVideoJob(jobId);
  });

  const updated = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? AND user_id = ? LIMIT 1')
    .get(jobId, userId) as RawJobRow;
  return mapSummary(updated);
}

/**
 * Cancels an active autonomous Motion Video job owned by the requesting user
 * and aborts its live upstream AI request immediately.
 */
export function cancelUserMotionJob(userId: string, jobId: string): MotionVideoJobSummary | null {
  const row = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? AND user_id = ? LIMIT 1')
    .get(jobId, userId) as RawJobRow | undefined;
  if (!row) return null;

  if (row.status === 'completed' || row.status === 'canceled') {
    return mapSummary(row);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE motion_video_jobs
     SET status = 'canceled',
         stage_message = 'Generation stopped by user.',
         error_message = NULL,
         updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(now, jobId, userId);

  const controller = jobAbortControllers.get(jobId);
  if (controller) {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors
    }
    jobAbortControllers.delete(jobId);
  }

  const updated = db
    .prepare('SELECT * FROM motion_video_jobs WHERE id = ? AND user_id = ? LIMIT 1')
    .get(jobId, userId) as RawJobRow;
  return mapSummary(updated);
}

/**
 * Resumes any motion video jobs that were in-flight before a server restart
 * so users never lose videos even if the server reloads mid-generation.
 */
export function resumeInterruptedMotionJobs(): number {
  try {
    const staleRows = db
      .prepare(
        `SELECT id FROM motion_video_jobs
         WHERE status IN ('queued', 'planning', 'voicing', 'animating', 'verifying')
         ORDER BY created_at ASC
         LIMIT 20`
      )
      .all() as Array<{ id: string }>;

    for (const row of staleRows) {
      if (!runningJobs.has(row.id)) {
        setImmediate(() => {
          void executeMotionVideoJob(row.id);
        });
      }
    }
    if (staleRows.length > 0) {
      console.log(`[MotionJobRunner] Resumed ${staleRows.length} in-flight autonomous motion job(s).`);
    }
    return staleRows.length;
  } catch (err) {
    console.warn('[MotionJobRunner] Resume check skipped:', err instanceof Error ? err.message : String(err));
    return 0;
  }
}
