import crypto from 'node:crypto';
import vm from 'node:vm';
import {
  getClaudeMotionDimensions,
  rebalanceMotionSceneTiming,
  type ClaudeMotionAspectRatio,
  type ClaudeMotionBgmMood,
  type ClaudeMotionArtifact,
  type ClaudeMotionDirectorPlan,
  type ClaudeMotionSceneBeat,
  type ClaudeMotionSfxCue,
  type ClaudeMotionStyle,
  type ClaudeMotionSubtitleCue,
} from '../shared/claudeMotionArtifact';
import { sanitizeSvgMarkup } from '../shared/svgSanitizer';
import type {
  FacetalkAspectRatio,
  RawFootageCallout,
  RawFootageFaceTalkPlan,
  RawFootageFaceTalkTheme,
  RawFootageZoomBeat,
} from '../shared/facetalk';
import type { ProviderSlug } from '../shared/types';
import { ProviderHttpError, isProviderEnvConfigured, routeStreamingCompletion } from './aiRouter';
import { fetchReferenceVideoContext } from './claudeMotionDirector';
import { db, getMotionVideoConfig } from './db';
import { getStudioBrainContext, recordBrainLearning } from './motionStudioBrain';
import {
  resolveMotionModelCandidatesForStage,
  type ResolvedMotionClaudeModel,
} from './motionVideoService';

const FREEMODEL_BASE_URL = 'https://freemodel.in/v1';
const FREEMODEL_PAID_MODEL_AUTO_SKIP_RE =
  /^(claude-sonnet-5|claude-sonnet-5-5|claude-opus-5-5|gpt-6-luna)$/i;

// Short-lived in-memory skip cache so exhausted/paid models aren't retried on every turn
const skippedProviderUntil = new Map<string, number>();
const skippedModelUntil = new Map<string, number>();

function isSkipped(map: Map<string, number>, key: string): boolean {
  const until = map.get(key);
  if (!until) return false;
  if (Date.now() > until) {
    map.delete(key);
    return false;
  }
  return true;
}

function markFailureForFastFailover(
  model: ResolvedMotionClaudeModel,
  errMsg: string,
  err?: unknown
): void {
  const httpStatus = err instanceof ProviderHttpError ? err.status : undefined;
  const rawBody = err instanceof ProviderHttpError ? err.rawBody.toLowerCase() : '';
  const msg = `${errMsg} ${rawBody}`.toLowerCase();
  if (httpStatus === 402 || msg.includes('402') || msg.includes('credits') || msg.includes('can only afford')) {
    skippedProviderUntil.set(model.providerSlug, Date.now() + 5 * 60 * 1000);
  }
  if (
    httpStatus === 403 ||
    msg.includes('403') ||
    msg.includes('paid model') ||
    msg.includes('permission_error') ||
    msg.includes('upgrade_required')
  ) {
    skippedModelUntil.set(`${model.providerSlug}:${model.modelKey.toLowerCase()}`, Date.now() + 90 * 1000);
  }
}

async function queryActiveModelsByPattern(pattern: RegExp, preferredModelId?: string): Promise<ResolvedMotionClaudeModel[]> {
  const candidates: ResolvedMotionClaudeModel[] = [];
  const seen = new Set<string>();

  const pushCandidate = (c: ResolvedMotionClaudeModel) => {
    if (!isProviderEnvConfigured(c.envKeyName)) return;
    if (isSkipped(skippedProviderUntil, c.providerSlug)) return;
    const modelSkipKey = `${c.providerSlug}:${c.modelKey.toLowerCase()}`;
    if (isSkipped(skippedModelUntil, modelSkipKey)) return;
    const key = `${c.providerSlug}:${c.baseUrl.toLowerCase()}:${c.modelKey.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  const pushRow = (r: Record<string, unknown>) => {
    pushCandidate({
      id: String(r.id),
      displayName: String(r.display_name),
      modelKey: String(r.model_key),
      providerSlug: String(r.provider_slug) as ProviderSlug,
      baseUrl: String(r.base_url),
      envKeyName: String(r.env_key_name || ''),
      maxOutputTokens: Math.min(24576, Math.max(16384, Number(r.max_output_tokens) || 16384)),
    });
  };

  try {
    const rows = await db
      .prepare(
        `SELECT m.id, m.display_name, m.model_key, m.max_output_tokens,
                p.slug AS provider_slug, p.base_url, p.env_key_name
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.is_active = 1 AND p.is_active = 1
           AND m.capabilities_json NOT IN ('["image"]', '["video"]')`
      )
      .all() as Array<Record<string, unknown>>;

    if (preferredModelId && preferredModelId !== 'auto') {
      const exact = rows.find((r) => String(r.id) === preferredModelId);
      if (exact) {
        pushRow(exact);
      }
    }

    const matching = rows.filter((r) =>
      pattern.test(`${String(r.display_name || '')} ${String(r.model_key || '')}`)
    );

    // Prioritize strongest/upgraded models first (Anthropic/OpenAI Direct > OpenRouter > FreeModel; Opus/Sonnet/Pro > Haiku)
    matching.sort((a, b) => {
      const score = (row: Record<string, unknown>) => {
        const slug = String(row.provider_slug || '');
        const key = `${row.display_name} ${row.model_key}`.toLowerCase();
        let s = 0;
        if (slug === 'anthropic' || slug === 'openai') s += 50;
        else if (slug === 'openrouter') s += 40;
        else if (slug === 'freemodel') s += 30;
        if (/opus|sonnet-5\.5|gpt-6\.2|sol-pro|terra-pro/.test(key)) s += 25;
        else if (/sonnet|gpt-6\.1|gpt-4o/.test(key)) s += 18;
        else if (/haiku|astra|mini/.test(key)) s += 5;
        return s;
      };
      return score(b) - score(a);
    });

    for (const row of matching) {
      pushRow(row);
    }
  } catch (err) {
    console.warn('[ClaudeMotionArtifact] Model query failed:', err instanceof Error ? err.message : String(err));
  }

  return candidates;
}

export async function resolveGptMotionCandidates(preferredModelId?: string): Promise<ResolvedMotionClaudeModel[]> {
  const adminCfg = await getMotionVideoConfig();
  const effectivePreferred =
    preferredModelId && preferredModelId !== 'auto'
      ? preferredModelId
      : adminCfg.scriptModelId !== 'auto'
      ? adminCfg.scriptModelId
      : undefined;

  const gpt = await queryActiveModelsByPattern(/\b(gpt|openai|o1|o3|o4)\b/i, effectivePreferred);


  try {
    for (const fb of await resolveMotionModelCandidatesForStage('script')) {
      if (!isSkipped(skippedProviderUntil, fb.providerSlug) && !gpt.some((c) => c.id === fb.id)) {
        gpt.push(fb);
      }
    }
  } catch {
    // Ignore if no fallback candidates
  }
  return gpt.slice(0, 4);
}

export async function resolveClaudeMotionCandidates(preferredModelId?: string): Promise<ResolvedMotionClaudeModel[]> {
  const adminCfg = await getMotionVideoConfig();
  const effectivePreferred =
    preferredModelId && preferredModelId !== 'auto'
      ? preferredModelId
      : adminCfg.renderCodeModelId !== 'auto'
      ? adminCfg.renderCodeModelId
      : adminCfg.storyboardModelId !== 'auto'
      ? adminCfg.storyboardModelId
      : undefined;

  const claude = await queryActiveModelsByPattern(/\b(claude|anthropic)\b/i, effectivePreferred);


  try {
    for (const fb of await resolveMotionModelCandidatesForStage('renderCode')) {
      if (!isSkipped(skippedProviderUntil, fb.providerSlug) && !claude.some((c) => c.id === fb.id)) {
        claude.push(fb);
      }
    }
  } catch {
    // Ignore if no fallback candidates
  }
  return claude.slice(0, 4);
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = (raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractHtmlDocument(raw: string): string | null {
  let text = (raw || '').trim();
  const fenceMatch = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  } else {
    text = text.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }
  const docIdx = text.search(/<!doctype\s+html/i);
  const htmlIdx = text.search(/<html[\s>]/i);
  const startIdx = docIdx !== -1 ? docIdx : htmlIdx;
  if (startIdx === -1) return null;
  let extracted = text.slice(startIdx);
  const endIdx = extracted.search(/<\/html\s*>/i);
  if (endIdx !== -1) {
    extracted = extracted.slice(0, endIdx + 7);
  } else if (extracted.length >= 600 && /__motionRender/.test(extracted)) {
    // Gracefully repair slightly truncated streaming HTML that already contains the motion engine
    if (!/<\/script\s*>/i.test(extracted.slice(-200)) && /<script\b/i.test(extracted)) {
      extracted += '\n</script>';
    }
    if (!/<\/body\s*>/i.test(extracted)) {
      extracted += '\n</body>';
    }
    extracted += '\n</html>';
  } else {
    return null;
  }
  if (extracted.length < 250 || !/<\/body\s*>/i.test(extracted)) return null;
  const repaired = repairAndValidateMotionScripts(extracted);
  return repaired;
}

function repairAndValidateMotionScripts(html: string): string | null {
  const scriptRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let repairedHtml = html;
  const matches = Array.from(html.matchAll(scriptRegex));
  for (const match of matches) {
    const fullTag = match[0];
    const body = match[1] || '';
    if (!body.trim()) continue;
    try {
      new vm.Script(body);
    } catch {
      // Auto-repair common AI quote/backtick mismatches like `${expr}' or `${expr}"
      const fixedBody = body
        .replace(/`(\$\{[^`\n'"]+\})['"]/g, '`$1`')
        .replace(/['"](\$\{[^`\n'"]+\})`/g, '`$1`');
      try {
        new vm.Script(fixedBody);
        repairedHtml = repairedHtml.replace(fullTag, fullTag.replace(body, fixedBody));
      } catch (err) {
        console.warn(
          '[ClaudeMotion] Rejected generated HTML due to inline <script> SyntaxError:',
          err instanceof Error ? err.message : String(err)
        );
        return null;
      }
    }
  }
  return repairedHtml;
}

function buildSubtitleCues(script: string, totalSec: number): ClaudeMotionSubtitleCue[] {
  const clean = (script || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const rawSentences = clean
    .split(/(?<=[।.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks =
    rawSentences.length > 0
      ? rawSentences
      : [clean];

  const totalChars = Math.max(1, chunks.reduce((acc, c) => acc + c.length, 0));
  let cursor = 0;
  return chunks.map((text, idx) => {
    const share = (text.length / totalChars) * totalSec;
    const startSec = Number(cursor.toFixed(2));
    const endSec =
      idx === chunks.length - 1
        ? Number(totalSec.toFixed(2))
        : Number(Math.min(totalSec, cursor + Math.max(1.2, share)).toFixed(2));
    cursor = endSec;
    return {
      id: `sub-${idx + 1}`,
      text,
      startSec,
      endSec,
    };
  });
}

function normalizeScenes(
  rawScenes: unknown,
  script: string,
  totalSec: number
): ClaudeMotionSceneBeat[] {
  const subs = buildSubtitleCues(script, totalSec);
  const targetMinScenes =
    totalSec >= 40 ? Math.min(36, Math.max(8, Math.round(totalSec / 6))) : 0;

  if (Array.isArray(rawScenes) && rawScenes.length > 0) {
    let sourceScenes = rawScenes;
    if (targetMinScenes > rawScenes.length) {
      // Subdivide coarse scenes so longer videos have rich 5-7s visual beats
      const expanded: Array<Record<string, unknown>> = [];
      const perSource = Math.ceil(targetMinScenes / rawScenes.length);
      for (let i = 0; i < rawScenes.length; i++) {
        const base = (rawScenes[i] || {}) as Record<string, unknown>;
        for (let k = 0; k < perSource && expanded.length < targetMinScenes; k++) {
          const idx = expanded.length;
          expanded.push({
            ...base,
            id: `scene-${idx + 1}`,
            title:
              k === 0 && typeof base.title === 'string' && base.title.trim()
                ? base.title.trim()
                : `${typeof base.title === 'string' && base.title.trim() ? base.title.trim() : `Scene ${i + 1}`} (${k + 1})`,
            caption: subs[idx]?.text || (k === 0 ? base.caption : ''),
            startSec: undefined,
            endSec: undefined,
          });
        }
      }
      sourceScenes = expanded;
    }

    const count = sourceScenes.length;
    const slice = totalSec / count;
    const mapped = sourceScenes.map((item, idx) => {
      const s = (item || {}) as Record<string, unknown>;
      const startSec =
        typeof s.startSec === 'number' && Number.isFinite(s.startSec)
          ? Math.max(0, Number(s.startSec.toFixed(2)))
          : Number((idx * slice).toFixed(2));
      const endSec =
        idx === count - 1
          ? Number(totalSec.toFixed(2))
          : typeof s.endSec === 'number' && Number.isFinite(s.endSec) && s.endSec > startSec
          ? Math.min(totalSec, Number(s.endSec.toFixed(2)))
          : Number(((idx + 1) * slice).toFixed(2));
      return {
        id: typeof s.id === 'string' && s.id ? s.id : `scene-${idx + 1}`,
        title: typeof s.title === 'string' && s.title.trim() ? s.title.trim().slice(0, 48) : `Scene ${idx + 1}`,
        startSec,
        endSec,
        visualBeat:
          typeof s.visualBeat === 'string' && s.visualBeat.trim()
            ? s.visualBeat.trim()
            : 'Animated illustration and kinetic typography',
        caption:
          typeof s.caption === 'string' && s.caption.trim()
            ? s.caption.trim()
            : subs[idx]?.text || '',
        sfxCue: (['whoosh', 'pop', 'impact', 'chime', 'riser', 'click', 'none'] as const).includes(
          String((s as { sfxCue?: string }).sfxCue) as ClaudeMotionSfxCue
        )
          ? ((s as { sfxCue?: ClaudeMotionSfxCue }).sfxCue)
          : undefined,
      };
    });
    return rebalanceMotionSceneTiming(mapped, totalSec);
  }

  return rebalanceMotionSceneTiming(
    subs.map((sub, idx) => ({
      id: `scene-${idx + 1}`,
      title: `Scene ${idx + 1}`,
      startSec: sub.startSec,
      endSec: sub.endSec,
      visualBeat: `Dynamic visual storytelling for: ${sub.text.slice(0, 80)}`,
      caption: sub.text,
    })),
    totalSec
  );
}

function createActivityAwareAbort(params: {
  parentSignal?: AbortSignal;
  initialTimeoutMs: number;
  idleTimeoutMs: number;
  hardTimeoutMs: number;
}) {
  const controller = new AbortController();
  let timedOut = false;

  const triggerTimeout = () => {
    timedOut = true;
    controller.abort();
  };

  let idleTimer: ReturnType<typeof setTimeout> = setTimeout(triggerTimeout, params.initialTimeoutMs);
  const hardTimer: ReturnType<typeof setTimeout> = setTimeout(triggerTimeout, params.hardTimeoutMs);

  const onParentAbort = () => controller.abort();
  if (params.parentSignal?.aborted) {
    controller.abort();
  } else {
    params.parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  }

  return {
    signal: controller.signal,
    touch() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(triggerTimeout, params.idleTimeoutMs);
    },
    wasTimedOut: () => timedOut && !params.parentSignal?.aborted,
    wasParentAborted: () => Boolean(params.parentSignal?.aborted),
    cleanup() {
      clearTimeout(idleTimer);
      clearTimeout(hardTimer);
      params.parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Stage 1 (GPT): Writes the expressive voiceover script and scene-by-scene director plan.
 */
export async function directScriptAndPlanWithGPT(params: {
  prompt: string;
  aspectRatio?: ClaudeMotionAspectRatio;
  style?: ClaudeMotionStyle;
  referenceUrl?: string;
  userBrainContext?: string;
  modelId?: string;
  signal?: AbortSignal;
}): Promise<{
  plan: ClaudeMotionDirectorPlan;
  gptModelUsed: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  const cleanPrompt = (params.prompt || '').trim();
  const hasBangla = /[\u0980-\u09FF]/.test(cleanPrompt);
  const refContext = await fetchReferenceVideoContext(params.referenceUrl).catch(() => '');
  const brainContext = getStudioBrainContext();
  const isExplicitModel = Boolean(params.modelId && params.modelId !== 'auto');
  const candidates = (await resolveGptMotionCandidates(params.modelId)).slice(0, isExplicitModel ? 1 : 3);

  for (const model of candidates) {
    if (params.signal?.aborted) {
      throw new Error('Motion video generation was canceled.');
    }
    const guard = createActivityAwareAbort({
      parentSignal: params.signal,
      initialTimeoutMs: 300_000,
      idleTimeoutMs: 180_000,
      hardTimeoutMs: 3_600_000,
    });
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(8192, Math.max(4096, model.maxOutputTokens || 8192)),
        maxRetries: 0,
        reasoningEffort: 'off',
        systemInstruction: `You are GPT, Lead Scriptwriter & Creative Motion Director.
Your job is to prepare the complete creative blueprint for Claude (the Motion Code Artist) to animate.
Return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "title": string (short punchy title),
  "voiceoverScript": string (expressive, natural narration in the EXACT language of the user's prompt — Bangla if Bangla, English if English! 50-120 words unless user specified a longer duration or pasted a full script. Use !, ?, — for natural human pacing),
  "bgmMood": "upbeat-cartoon" | "emotional-story" | "village-folk" | "tech-pulse" | "cinematic-epic",
  "colorPalette": {
    "background": "#0B0F19",
    "surface": "#141B2D",
    "primary": "#F8FAFC",
    "accent": "#F59E0B",
    "text": "#FFFFFF"
  },
  "scenes": [
    {
      "id": "scene-1",
      "title": string (2-5 punchy words),
      "visualBeat": string (detailed visual choreography + continuous mid-scene motion; Scene 1 must have an instant explosive hook at 0.0s; generate 1 distinct visual scene per 5-6 seconds of narration — e.g. 5-6 scenes for 20-30s, 10-14 scenes for 45-75s, 14-20 scenes for 75-120s, and 20-36 scenes for longer stories, or match the exact count requested by the user),
      "caption": string (short 3-8 word on-screen headline/caption)
    }
  ],
  "directorNotes": string (brief cohesive art-direction & snappy pacing summary for Claude)
}`,
        messages: [
          {
            role: 'user',
            content: [
              `Requested Style: ${params.style || 'auto'}`,
              `Aspect Ratio: ${params.aspectRatio || '9:16'}`,
              brainContext,
              refContext ? `Reference Context: ${refContext}` : '',
              `User Prompt: ${cleanPrompt}`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        signal: guard.signal,
        onReasoningChunk: () => {
          guard.touch();
        },
        onChunk: (tok) => {
          guard.touch();
          raw += tok;
        },
      });

      const parsed = extractJsonObject(raw || res.fullText);
      const voiceoverScript =
        typeof parsed?.voiceoverScript === 'string' && parsed.voiceoverScript.trim().length >= 8
          ? parsed.voiceoverScript.trim()
          : '';

      if (parsed && voiceoverScript) {
        const estDuration = Math.max(8, Math.round(voiceoverScript.split(/\s+/).length / 2.2));
        const palette = (parsed.colorPalette || {}) as Record<string, string>;
        const scenes = normalizeScenes(parsed.scenes, voiceoverScript, estDuration);
        return {
          plan: {
            title:
              typeof parsed.title === 'string' && parsed.title.trim()
                ? parsed.title.trim()
                : cleanPrompt.slice(0, 48),
            voiceoverScript,
            bgmMood: (parsed.bgmMood as ClaudeMotionBgmMood) || 'upbeat-cartoon',
            colorPalette: {
              background: palette.background || '#0B0F19',
              surface: palette.surface || '#141B2D',
              primary: palette.primary || '#F8FAFC',
              accent: palette.accent || '#F59E0B',
              text: palette.text || '#FFFFFF',
            },
            scenes,
            subtitles: buildSubtitleCues(voiceoverScript, estDuration),
            directorNotes:
              typeof parsed.directorNotes === 'string'
                ? parsed.directorNotes
                : 'Warm editorial motion graphics with smooth spring physics.',
          },
          gptModelUsed: model.displayName,
          inputTokens: res.inputTokens || 0,
          outputTokens: res.outputTokens || 0,
          usedFallback: false,
        };
      }
    } catch (err) {
      if (guard.wasParentAborted()) {
        throw new Error('Motion video generation was canceled.');
      }
      const msg = guard.wasTimedOut()
        ? 'Request timed out while waiting for story script stream'
        : err instanceof Error
        ? err.message
        : String(err);
      markFailureForFastFailover(model, msg, err);
      if (guard.wasTimedOut()) {
        console.info(
          `[ClaudeMotionArtifact] GPT stage timed out on ${model.displayName}; switching to next candidate.`
        );
      } else {
        console.warn(
          `[ClaudeMotionArtifact] GPT stage switching from ${model.displayName}:`,
          msg
        );
      }
    } finally {
      guard.cleanup();
    }
  }

  const fallbackScript =
    cleanPrompt.length > 35 && /[।.!?]/.test(cleanPrompt)
      ? cleanPrompt
      : hasBangla
      ? `আরে দারুণ! ${cleanPrompt} — চলুন একসাথে দেখে নিই কীভাবে এটি আপনার গল্পকে প্রাণবন্ত করে তোলে!`
      : `Let's bring this idea to life: ${cleanPrompt} — crafted with fluid motion and vibrant storytelling!`;

  const estDuration = Math.max(8, Math.round(fallbackScript.split(/\s+/).length / 2.2));
  return {
    plan: {
      title: cleanPrompt.slice(0, 48) || 'Motion Story',
      voiceoverScript: fallbackScript,
      bgmMood: 'upbeat-cartoon',
      colorPalette: {
        background: '#0B0F19',
        surface: '#141B2D',
        primary: '#F8FAFC',
        accent: '#F59E0B',
        text: '#FFFFFF',
      },
      scenes: normalizeScenes(null, fallbackScript, estDuration),
      subtitles: buildSubtitleCues(fallbackScript, estDuration),
      directorNotes: 'Clean kinetic motion fallback.',
    },
    gptModelUsed: 'Studio Script Fallback',
    inputTokens: 0,
    outputTokens: 0,
    usedFallback: true,
  };
}

function ensureMotionBridgeInHtml(
  html: string,
  durationInSeconds: number,
  width: number,
  height: number
): string {
  const subtitleGuardStyle = `
<style id="sosta-subtitle-guard">
html, body {
  width: 100% !important;
  height: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: hidden !important;
}
@keyframes sostaSubFade {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
[id*="sub" i]:not(svg):not(g),
[class*="sub" i]:not(svg):not(g),
[id*="caption" i]:not(svg):not(g),
[class*="caption" i]:not(svg):not(g) {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  color: #ffffff !important;
  font-size: 10px !important;
  line-height: 1.45 !important;
  font-weight: 600 !important;
  text-shadow: 0 2px 8px rgba(0,0,0,0.95), 0 0 3px rgba(0,0,0,0.95) !important;
  max-width: 88% !important;
  max-height: 3.1em !important;
  display: -webkit-box !important;
  -webkit-line-clamp: 2 !important;
  -webkit-box-orient: vertical !important;
  overflow: hidden !important;
  padding: 2px 8px !important;
  margin-left: auto !important;
  margin-right: auto !important;
  animation: sostaSubFade 0.25s ease-out !important;
}
</style>`;

  let out = html;
  if (!out.includes('sosta-subtitle-guard')) {
    out = out.includes('</head>')
      ? out.replace('</head>', `${subtitleGuardStyle}\n</head>`)
      : `${subtitleGuardStyle}\n${out}`;
  }

  const hasBridge =
    out.includes('__motionRender') && out.includes('motion-seek');
  if (hasBridge) return out;

  const bridgeScript = `
<script>
(function(){
  if (typeof window.__motionRender !== 'function') {
    window.__motionRender = function(t) {
      window.__motionTime = t;
    };
  }
  window.addEventListener('message', function(e) {
    if (!e || !e.data || e.data.type !== 'motion-seek') return;
    var t = Number(e.data.timeSec) || 0;
    window.__motionPlaying = Boolean(e.data.playing);
    try { window.__motionRender(t); } catch (_) {}
  });
  window.__motionMeta = { duration: ${durationInSeconds}, width: ${width}, height: ${height} };
})();
</script>`;

  if (out.includes('</body>')) {
    return out.replace('</body>', `${bridgeScript}\n</body>`);
  }
  return `${out}\n${bridgeScript}`;
}

export interface ClaudeSvgSceneSpec {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  caption: string;
  environment?: string;
  motion?: 'float' | 'zoom-in' | 'pan-slide' | 'pulse-pop' | 'orbit';
  svg?: string;
}

export function assembleClaudeMotionHtml(params: {
  title: string;
  durationInSeconds: number;
  aspectRatio: ClaudeMotionAspectRatio;
  palette?: { bg1?: string; bg2?: string; accent?: string; text?: string };
  scenes: ClaudeSvgSceneSpec[];
  subtitles: ClaudeMotionSubtitleCue[];
}): string {
  const { width, height } = getClaudeMotionDimensions(params.aspectRatio);
  const escapeScriptJson = (val: unknown) => JSON.stringify(val).replace(/</g, '\\u003c');
  const sanitizedScenes = params.scenes.map((scene) => ({
    ...scene,
    svg: scene.svg ? sanitizeSvgMarkup(scene.svg) : undefined,
  }));
  const safeScenes = escapeScriptJson(sanitizedScenes);
  const safeSubs = escapeScriptJson(params.subtitles);
  const safeTitle = escapeScriptJson(params.title || 'AI Motion Video');
  const safePalette = escapeScriptJson({
    bg1: params.palette?.bg1 || '#090d16',
    bg2: params.palette?.bg2 || '#172036',
    accent: params.palette?.accent || '#f59e0b',
    text: params.palette?.text || '#ffffff',
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${(params.title || 'Motion Video').replace(/</g, '&lt;')}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    background: #090d16;
    font-family: 'Inter', 'Noto Serif Bengali', system-ui, -apple-system, sans-serif;
    color: #f8fafc;
  }
  #stage {
    position: relative;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    transition: background 0.45s ease;
  }
  canvas#particles {
    position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1;
  }
  #env-backdrop {
    position: absolute; inset: 0; pointer-events: none; z-index: 0; opacity: 0.42;
  }
  .scene-layer {
    position: absolute; inset: 0; z-index: 2;
    display: flex; flex-direction: column; align-items: center; justify-content: space-between;
    padding: 8% 6% 18%;
    text-align: center;
  }
  h1#scene-title {
    font-size: clamp(24px, 4.8vw, 52px);
    font-weight: 800; line-height: 1.18;
    letter-spacing: -0.02em;
    color: #ffffff;
    text-shadow: 0 4px 28px rgba(0,0,0,0.55);
    max-width: 92%;
    margin-top: 2%;
  }
  #svg-stage {
    width: min(82vw, 480px);
    height: min(48vh, 380px);
    display: flex; align-items: center; justify-content: center;
    padding: 14px;
    border-radius: 28px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.09);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12);
    filter: drop-shadow(0 16px 36px rgba(0, 0, 0, 0.45));
    will-change: transform, opacity;
  }
  #svg-stage svg {
    width: 100%; height: 100%; max-width: 100%; max-height: 100%;
    overflow: visible;
  }
  .subtitle-bar {
    position: absolute; left: 5%; right: 5%; bottom: 4.5%; z-index: 4;
    display: flex; justify-content: center; pointer-events: none;
  }
  .subtitle-pill {
    background: rgba(8, 12, 22, 0.86);
    backdrop-filter: blur(14px);
    border: 1px solid rgba(255,255,255,0.16);
    border-radius: 14px;
    padding: 10px 18px;
    font-size: clamp(13px, 2.2vw, 20px);
    font-weight: 600; color: #ffffff;
    text-align: center; line-height: 1.42;
    box-shadow: 0 12px 32px rgba(0,0,0,0.55);
    max-width: 90%;
  }
  .progress-track {
    position: absolute; top: 0; left: 0; right: 0; height: 4px; z-index: 5;
    background: rgba(255,255,255,0.08);
  }
  .progress-fill {
    height: 100%; width: 0%;
    background: linear-gradient(90deg, #f59e0b, #fb7185);
  }
</style>
</head>
<body>
<div id="stage">
  <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
  <div id="env-backdrop"></div>
  <canvas id="particles"></canvas>
  <div class="scene-layer" id="scene-layer">
    <h1 id="scene-title"></h1>
    <div id="svg-stage"></div>
    <div></div>
  </div>
  <div class="subtitle-bar">
    <div class="subtitle-pill" id="subtitle-pill"></div>
  </div>
</div>
<script>
(function() {
  var DURATION = ${Math.max(2, Number(params.durationInSeconds) || 10)};
  var SCENES = ${safeScenes};
  var SUBS = ${safeSubs};
  var TITLE = ${safeTitle};
  var PALETTE = ${safePalette};

  var ENV_GRADIENTS = {
    'village-morning': 'radial-gradient(circle at 25% 20%, #f59e0b 0%, #451a03 48%, #0f172a 100%)',
    'city-street': 'radial-gradient(circle at 75% 20%, #38bdf8 0%, #1e293b 55%, #090d16 100%)',
    'night-sky': 'radial-gradient(circle at 50% 15%, #312e81 0%, #0f172a 55%, #020617 100%)',
    'cyber-neon': 'radial-gradient(circle at 30% 25%, #ec4899 0%, #3b0764 45%, #090d16 100%)',
    'forest-trail': 'radial-gradient(circle at 30% 20%, #10b981 0%, #064e3b 50%, #071310 100%)',
    'office-studio': 'radial-gradient(circle at 70% 25%, #6366f1 0%, #1e1b4b 55%, #090d16 100%)',
    'space-cosmos': 'radial-gradient(circle at 40% 20%, #7c3aed 0%, #1e1b4b 50%, #030712 100%)',
    'warm-editorial': 'radial-gradient(circle at 30% 20%, #d97706 0%, #29180d 55%, #0e0b09 100%)',
    'emerald-studio': 'radial-gradient(circle at 50% 20%, #059669 0%, #064e3b 55%, #071310 100%)',
    'crimson-promo': 'radial-gradient(circle at 60% 20%, #e11d48 0%, #4c0519 55%, #11060b 100%)',
  };

  var DEFAULT_SVG = '<svg viewBox="0 0 240 240"><defs><linearGradient id="g1" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#f97316"/></linearGradient></defs><circle cx="120" cy="120" r="82" fill="none" stroke="rgba(251,191,36,0.3)" stroke-width="3" stroke-dasharray="10 8"/><circle cx="120" cy="120" r="54" fill="url(#g1)"/><circle cx="102" cy="108" r="7" fill="#0f172a"/><circle cx="138" cy="108" r="7" fill="#0f172a"/><path d="M98 134 Q120 152 142 134" fill="none" stroke="#0f172a" stroke-width="6" stroke-linecap="round"/></svg>';

  var stageEl = document.getElementById('stage');
  var canvas = document.getElementById('particles');
  var ctx = canvas.getContext('2d');
  var svgStageEl = document.getElementById('svg-stage');
  var titleEl = document.getElementById('scene-title');
  var subEl = document.getElementById('subtitle-pill');
  var fillEl = document.getElementById('progress-fill');
  var lastSceneIdx = -1;
  var animParts = [];

  function resize() {
    canvas.width = window.innerWidth || ${width};
    canvas.height = window.innerHeight || ${height};
  }
  resize();
  window.addEventListener('resize', resize);

  var dots = Array.from({ length: 32 }, function(_, i) {
    return { x: (i * 37) % 100, y: (i * 53) % 100, r: 1.5 + (i % 4), speed: 0.4 + (i % 5) * 0.2 };
  });

  window.__motionRender = function(timeSec) {
    var t = Math.max(0, Math.min(DURATION, Number(timeSec) || 0));
    fillEl.style.width = ((t / DURATION) * 100).toFixed(2) + '%';

    var activeIdx = 0;
    for (var i = 0; i < SCENES.length; i++) {
      if (t >= SCENES[i].startSec && t <= SCENES[i].endSec) {
        activeIdx = i;
        break;
      }
    }
    var scene = SCENES[activeIdx] || { title: TITLE, caption: '', startSec: 0, endSec: DURATION };
    var sceneDur = Math.max(0.5, (scene.endSec || DURATION) - (scene.startSec || 0));
    var localP = Math.max(0, Math.min(1, (t - (scene.startSec || 0)) / sceneDur));

    if (activeIdx !== lastSceneIdx) {
      lastSceneIdx = activeIdx;
      svgStageEl.innerHTML = (scene.svg && scene.svg.indexOf('<svg') !== -1) ? scene.svg : DEFAULT_SVG;
      animParts = Array.from(svgStageEl.querySelectorAll('svg > g, svg > circle, svg > rect, svg > path, svg > polygon'));
      var envKey = (scene.environment || '').toLowerCase();
      stageEl.style.background = ENV_GRADIENTS[envKey] || ('radial-gradient(circle at 30% 20%, ' + PALETTE.bg2 + ' 0%, ' + PALETTE.bg1 + ' 75%)');
    }

    titleEl.textContent = scene.title || TITLE;

    var activeSub = SUBS.find(function(s) { return t >= s.startSec && t <= s.endSec; });
    subEl.textContent = activeSub ? activeSub.text : (scene.caption || TITLE);
    subEl.style.display = subEl.textContent ? 'block' : 'none';

    var enter = Math.min(1, localP / 0.16);
    var ease = 1 - Math.pow(1 - enter, 3);
    var motion = scene.motion || 'float';
    var tx = 0, ty = Math.sin(t * 2.8) * 7, sc = 0.88 + ease * 0.12, rot = 0;
    if (motion === 'zoom-in') { sc = 0.92 + localP * 0.16; ty = Math.sin(t * 2.1) * 4; }
    else if (motion === 'pan-slide') { tx = (localP - 0.5) * 24; }
    else if (motion === 'pulse-pop') { sc = 0.95 + Math.abs(Math.sin(t * 3.2)) * 0.1; }
    else if (motion === 'orbit') { rot = Math.sin(t * 1.5) * 4; ty = Math.cos(t * 2.4) * 8; }
    svgStageEl.style.transform = 'translate3d(' + tx.toFixed(1) + 'px,' + ty.toFixed(1) + 'px,0) scale(' + sc.toFixed(3) + ') rotate(' + rot.toFixed(1) + 'deg)';
    svgStageEl.style.opacity = ease.toFixed(2);
    titleEl.style.opacity = ease.toFixed(2);
    titleEl.style.transform = 'translateY(' + ((1 - ease) * 14).toFixed(1) + 'px)';

    // Animate individual SVG sub-layers smoothly for rich Claude-like motion
    for (var p = 0; p < animParts.length; p++) {
      var part = animParts[p];
      var dy = Math.sin(t * 2.6 + p * 1.1) * (3 + (p % 3) * 2);
      var dx = Math.cos(t * 1.9 + p * 0.9) * (p % 2 === 0 ? 2.5 : -2.5);
      part.style.transform = 'translate(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px)';
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (var d = 0; d < dots.length; d++) {
      var dot = dots[d];
      var px = ((dot.x + t * dot.speed * 4) % 100) / 100 * canvas.width;
      var py = ((dot.y - t * dot.speed * 3 + 100) % 100) / 100 * canvas.height;
      ctx.beginPath();
      ctx.arc(px, py, dot.r, 0, Math.PI * 2);
      ctx.fillStyle = d % 2 === 0 ? 'rgba(251,191,36,0.28)' : 'rgba(56,189,248,0.22)';
      ctx.fill();
    }
  };

  var playing = false;
  var currentT = 0;
  var lastTs = null;
  function tick(ts) {
    if (lastTs === null) lastTs = ts;
    var dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (playing) {
      currentT += dt;
      if (currentT > DURATION) currentT = 0;
      window.__motionRender(currentT);
    }
    requestAnimationFrame(tick);
  }
  window.addEventListener('message', function(e) {
    if (!e || !e.data || e.data.type !== 'motion-seek') return;
    currentT = Number(e.data.timeSec) || 0;
    playing = Boolean(e.data.playing);
    lastTs = null;
    window.__motionRender(currentT);
  });
  window.__motionRender(0);
  requestAnimationFrame(tick);
})();
</script>
</body>
</html>`;
}

export function buildFallbackClaudeMotionHtml(params: {
  title: string;
  script: string;
  durationInSeconds: number;
  aspectRatio: ClaudeMotionAspectRatio;
  scenes: ClaudeMotionSceneBeat[];
  subtitles: ClaudeMotionSubtitleCue[];
}): string {
  const { width, height } = getClaudeMotionDimensions(params.aspectRatio);
  const safeScenes = JSON.stringify(params.scenes);
  const safeSubs = JSON.stringify(params.subtitles);
  const safeTitle = JSON.stringify(params.title || 'AI Motion Video');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${params.title || 'Motion Video'}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    background: #090d16;
    font-family: 'Inter', 'Noto Serif Bengali', system-ui, -apple-system, sans-serif;
    color: #f8fafc;
  }
  #stage {
    position: relative;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: radial-gradient(circle at 25% 20%, #1e293b 0%, #090d16 70%);
  }
  canvas#particles {
    position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;
  }
  .scene-layer {
    position: absolute; inset: 0;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 8%;
    text-align: center;
    transition: opacity 0.25s ease;
  }
  .badge {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 8px 18px; border-radius: 999px;
    background: rgba(245, 158, 11, 0.16);
    border: 1px solid rgba(245, 158, 11, 0.45);
    color: #fbbf24; font-size: clamp(12px, 2.2vw, 18px); font-weight: 700;
    letter-spacing: 0.06em; text-transform: uppercase;
    margin-bottom: 20px;
  }
  h1#scene-title {
    font-size: clamp(28px, 5.4vw, 64px);
    font-weight: 800; line-height: 1.15;
    background: linear-gradient(135deg, #ffffff 0%, #fde68a 60%, #f59e0b 100%);
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    margin-bottom: 18px;
  }
  p#scene-visual {
    max-width: 82%;
    font-size: clamp(14px, 2.4vw, 24px);
    color: #cbd5e1; line-height: 1.5;
  }
  #hero-canvas {
    width: min(82vw, 440px); height: min(34vh, 260px);
    margin: 18px auto 20px;
    border-radius: 22px;
    background: rgba(15, 23, 42, 0.52);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 22px 48px rgba(0, 0, 0, 0.42);
  }
  .subtitle-bar {
    position: absolute; left: 6%; right: 6%; bottom: 6%;
    display: flex; justify-content: center; pointer-events: none;
  }
  .subtitle-pill {
    background: rgba(9, 13, 22, 0.86);
    backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.16);
    border-radius: 16px;
    padding: 12px 20px;
    font-size: clamp(14px, 2.5vw, 24px);
    font-weight: 600; color: #ffffff;
    text-align: center; line-height: 1.45;
    box-shadow: 0 12px 32px rgba(0,0,0,0.45);
  }
  .progress-track {
    position: absolute; top: 0; left: 0; right: 0; height: 4px;
    background: rgba(255,255,255,0.08);
  }
  .progress-fill {
    height: 100%; width: 0%;
    background: linear-gradient(90deg, #38bdf8, #f59e0b, #fb7185);
  }
</style>
</head>
<body>
<div id="stage">
  <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
  <canvas id="particles"></canvas>
  <div class="scene-layer" id="scene-layer">
    <h1 id="scene-title"></h1>
    <canvas id="hero-canvas" width="520" height="300"></canvas>
    <div></div>
  </div>
  <div class="subtitle-bar">
    <div class="subtitle-pill" id="subtitle-pill"></div>
  </div>
</div>
<script>
(function() {
  var DURATION = ${Math.max(2, Number(params.durationInSeconds) || 8)};
  var SCENES = ${safeScenes};
  var SUBS = ${safeSubs};
  var TITLE = ${safeTitle};

  var stageEl = document.getElementById('stage');
  var canvas = document.getElementById('particles');
  var ctx = canvas.getContext('2d');
  var heroCanvas = document.getElementById('hero-canvas');
  var hctx = heroCanvas.getContext('2d');
  var titleEl = document.getElementById('scene-title');
  var subEl = document.getElementById('subtitle-pill');
  var fillEl = document.getElementById('progress-fill');

  var THEMES = [
    { bg: 'radial-gradient(circle at 20% 18%, #1d4ed8 0%, #090d16 68%)', a: '#38bdf8', b: '#818cf8' },
    { bg: 'radial-gradient(circle at 80% 22%, #0f766e 0%, #071318 68%)', a: '#34d399', b: '#22d3ee' },
    { bg: 'radial-gradient(circle at 30% 75%, #9a3412 0%, #0f0a09 68%)', a: '#fbbf24', b: '#fb7185' },
    { bg: 'radial-gradient(circle at 75% 75%, #5b21b6 0%, #0b0716 68%)', a: '#c084fc', b: '#38bdf8' }
  ];

  function resize() {
    canvas.width = window.innerWidth || ${width};
    canvas.height = window.innerHeight || ${height};
  }
  resize();
  window.addEventListener('resize', resize);

  var dots = Array.from({ length: 32 }, function(_, i) {
    return {
      x: (i * 37) % 100,
      y: (i * 53) % 100,
      r: 1.5 + (i % 4),
      speed: 0.4 + (i % 5) * 0.22
    };
  });

  function drawSceneVisual(sceneIdx, localP, t, theme) {
    var w = heroCanvas.width;
    var h = heroCanvas.height;
    hctx.clearRect(0, 0, w, h);

    // Subtle animated grid backdrop
    hctx.strokeStyle = 'rgba(255,255,255,0.06)';
    hctx.lineWidth = 1;
    for (var gx = 0; gx < w; gx += 40) {
      hctx.beginPath(); hctx.moveTo(gx, 0); hctx.lineTo(gx, h); hctx.stroke();
    }
    for (var gy = 0; gy < h; gy += 40) {
      hctx.beginPath(); hctx.moveTo(0, gy); hctx.lineTo(w, gy); hctx.stroke();
    }

    var mode = sceneIdx % 4;
    var ease = 1 - Math.pow(1 - Math.min(1, localP * 1.4), 3);

    if (mode === 0) {
      // Animated kinetic bars & rising trend line
      var bars = [0.38, 0.56, 0.48, 0.78, 0.92, 0.68];
      var bw = 46;
      var gap = 22;
      var startX = (w - (bars.length * bw + (bars.length - 1) * gap)) / 2;
      for (var i = 0; i < bars.length; i++) {
        var val = bars[i] * ease * (0.92 + 0.08 * Math.sin(t * 3 + i));
        var bh = val * 185;
        var bx = startX + i * (bw + gap);
        var by = h - 42 - bh;
        var grad = hctx.createLinearGradient(bx, by, bx, h - 42);
        grad.addColorStop(0, theme.a);
        grad.addColorStop(1, theme.b);
        hctx.fillStyle = grad;
        hctx.beginPath();
        hctx.roundRect(bx, by, bw, bh, 10);
        hctx.fill();
      }
    } else if (mode === 1) {
      // Connected AI workflow node network with moving signal pulse
      var nodes = [
        { x: 95, y: 150 }, { x: 210, y: 78 }, { x: 210, y: 222 },
        { x: 330, y: 150 }, { x: 435, y: 150 }
      ];
      var edges = [[0,1],[0,2],[1,3],[2,3],[3,4]];
      hctx.strokeStyle = 'rgba(255,255,255,0.22)';
      hctx.lineWidth = 3;
      edges.forEach(function(e, idx) {
        var a = nodes[e[0]], b = nodes[e[1]];
        hctx.beginPath(); hctx.moveTo(a.x, a.y); hctx.lineTo(b.x, b.y); hctx.stroke();
        var p = (t * 0.9 + idx * 0.22) % 1;
        hctx.fillStyle = theme.a;
        hctx.beginPath();
        hctx.arc(a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p, 6, 0, Math.PI * 2);
        hctx.fill();
      });
      nodes.forEach(function(n, idx) {
        var r = (18 + Math.sin(t * 3 + idx) * 2.5) * ease;
        hctx.fillStyle = idx === 4 ? theme.a : '#0f172a';
        hctx.strokeStyle = theme.a;
        hctx.lineWidth = 3;
        hctx.beginPath(); hctx.arc(n.x, n.y, Math.max(4, r), 0, Math.PI * 2); hctx.fill(); hctx.stroke();
      });
    } else if (mode === 2) {
      // Radial speed / progress gauge
      var cx = w / 2, cy = h / 2, rad = 86;
      hctx.strokeStyle = 'rgba(255,255,255,0.14)';
      hctx.lineWidth = 14;
      hctx.beginPath(); hctx.arc(cx, cy, rad, 0, Math.PI * 2); hctx.stroke();
      var sweep = Math.PI * 2 * (0.25 + 0.68 * ease);
      hctx.strokeStyle = theme.a;
      hctx.lineCap = 'round';
      hctx.beginPath(); hctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + sweep); hctx.stroke();
      hctx.fillStyle = '#ffffff';
      hctx.font = '800 42px Inter, system-ui, sans-serif';
      hctx.textAlign = 'center';
      hctx.textBaseline = 'middle';
      hctx.fillText(Math.round(30 + 70 * ease) + '%', cx, cy);
    } else {
      // Staggered kinetic feature cards sliding in
      for (var c = 0; c < 3; c++) {
        var slide = Math.min(1, Math.max(0, ease * 1.4 - c * 0.2));
        var cx2 = 44 + c * 154;
        var cy2 = 74 + (1 - slide) * 44 + Math.sin(t * 2.6 + c) * 6;
        hctx.fillStyle = 'rgba(255,255,255,0.09)';
        hctx.strokeStyle = c === 1 ? theme.a : 'rgba(255,255,255,0.18)';
        hctx.lineWidth = 2;
        hctx.beginPath(); hctx.roundRect(cx2, cy2, 132, 152, 16); hctx.fill(); hctx.stroke();
        hctx.fillStyle = c % 2 === 0 ? theme.a : theme.b;
        hctx.beginPath(); hctx.roundRect(cx2 + 18, cy2 + 24, 44, 10, 5); hctx.fill();
        hctx.fillStyle = 'rgba(255,255,255,0.75)';
        hctx.beginPath(); hctx.roundRect(cx2 + 18, cy2 + 52, 92, 10, 5); hctx.fill();
        hctx.fillStyle = 'rgba(255,255,255,0.35)';
        hctx.beginPath(); hctx.roundRect(cx2 + 18, cy2 + 74, 76, 8, 4); hctx.fill();
        hctx.beginPath(); hctx.roundRect(cx2 + 18, cy2 + 94, 88, 8, 4); hctx.fill();
      }
    }
  }

  window.__motionRender = function(timeSec) {
    var t = Math.max(0, Math.min(DURATION, Number(timeSec) || 0));
    var pct = (t / DURATION) * 100;
    fillEl.style.width = pct.toFixed(2) + '%';

    var activeIdx = 0;
    for (var i = 0; i < SCENES.length; i++) {
      if (t >= SCENES[i].startSec && t <= SCENES[i].endSec) {
        activeIdx = i;
        break;
      }
    }
    var scene = SCENES[activeIdx] || { title: TITLE, visualBeat: '', caption: '', startSec: 0, endSec: DURATION };
    var sceneSpan = Math.max(0.5, (scene.endSec || DURATION) - (scene.startSec || 0));
    var localP = Math.max(0, Math.min(1, (t - (scene.startSec || 0)) / sceneSpan));
    var theme = THEMES[activeIdx % THEMES.length];

    stageEl.style.background = theme.bg;
    titleEl.textContent = scene.title || TITLE;

    var activeSub = SUBS.find(function(s) { return t >= s.startSec && t <= s.endSec; });
    subEl.textContent = activeSub ? activeSub.text : (scene.caption || TITLE);
    subEl.style.display = subEl.textContent ? 'block' : 'none';

    drawSceneVisual(activeIdx, localP, t, theme);

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (var d = 0; d < dots.length; d++) {
      var dot = dots[d];
      var px = ((dot.x + t * dot.speed * 4) % 100) / 100 * canvas.width;
      var py = ((dot.y - t * dot.speed * 3 + 100) % 100) / 100 * canvas.height;
      ctx.beginPath();
      ctx.arc(px, py, dot.r, 0, Math.PI * 2);
      ctx.fillStyle = d % 2 === 0 ? theme.a + '44' : theme.b + '33';
      ctx.fill();
    }
  };

  var playing = false;
  var currentT = 0;
  var lastTs = null;
  function tick(ts) {
    if (lastTs === null) lastTs = ts;
    var dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (playing) {
      currentT += dt;
      if (currentT > DURATION) currentT = 0;
      window.__motionRender(currentT);
    }
    requestAnimationFrame(tick);
  }
  window.addEventListener('message', function(e) {
    if (!e || !e.data || e.data.type !== 'motion-seek') return;
    currentT = Number(e.data.timeSec) || 0;
    playing = Boolean(e.data.playing);
    lastTs = null;
    window.__motionRender(currentT);
  });
  window.__motionRender(0);
  requestAnimationFrame(tick);
})();
</script>
</body>
</html>`;
}

/**
 * Stage 2 (Claude): Generates a bespoke, self-contained HTML5 + SVG + Canvas Motion Video Artifact.
 */
export async function generateClaudeMotionArtifact(params: {
  script: string;
  durationInSeconds: number;
  aspectRatio: ClaudeMotionAspectRatio;
  style?: ClaudeMotionStyle;
  directorPlan?: ClaudeMotionDirectorPlan;
  referenceUrl?: string;
  userBrainContext?: string;
  modelId?: string;
  signal?: AbortSignal;
}): Promise<{
  artifact: ClaudeMotionArtifact;
  claudeModelUsed: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  const duration = Math.max(4, Math.min(3600, Number(params.durationInSeconds) || 10));
  const { width, height } = getClaudeMotionDimensions(params.aspectRatio);
  const subtitles = buildSubtitleCues(params.script, duration);
  const scenes = normalizeScenes(params.directorPlan?.scenes, params.script, duration);
  const title = params.directorPlan?.title || params.script.slice(0, 48) || 'Claude Motion Video';
  const bgmMood = params.directorPlan?.bgmMood || 'upbeat-cartoon';

  const refContext = await fetchReferenceVideoContext(params.referenceUrl).catch(() => '');
  recordBrainLearning({
    referenceUrl: params.referenceUrl,
    referenceSummary: refContext || undefined,
  });

  const isExplicitModel = Boolean(params.modelId && params.modelId !== 'auto');
  const candidates = (await resolveClaudeMotionCandidates(params.modelId)).slice(0, isExplicitModel ? 1 : 2);

  for (const model of candidates) {
    if (params.signal?.aborted) {
      throw new Error('Motion video generation was canceled.');
    }
    const guard = createActivityAwareAbort({
      parentSignal: params.signal,
      initialTimeoutMs: 300_000,
      idleTimeoutMs: 180_000,
      hardTimeoutMs: 3_600_000,
    });
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(Math.max(8192, model.maxOutputTokens || 16384), 32768),
        maxRetries: 0,
        reasoningEffort: 'off',
        systemInstruction: `You are Claude, the world's best Motion Graphics Designer, SVG Illustrator, and Creative Technologist.
Read the user's script & topic and write a 100% BESPOKE, rich, modular self-contained HTML5 motion video (<!DOCTYPE html> ... </html>) tailored specifically to this script.
DO NOT use a generic repetitive template — design a unique, agency-grade visual layout matching the topic & style (${params.style || 'auto'}):
- Tech/AI/SaaS (or kinetic-explainer / 3d-motion): sleek Bento cards, glowing glassmorphic UI mockups, animated counters, kinetic typography, subtle 3D perspective tilts.
- Story/Cartoon (or 2d-cartoon / storytelling): full-viewport illustrated SVG scenes, expressive animated characters, speech/thought visuals, smooth multi-layer parallax.
- Data/Business/Facts (or infographic): animated SVG bar/line charts, split-screen stats, icon pipelines.
- Neon Cyberpunk (neon-cyber): deep #090D16 dark canvas, neon cyan/magenta (#00F5D4 / #FF2A85) glowing borders, HUD reticles, scanline grid & futuristic cyber typography.
- Apple Minimal (minimal-white): crisp #FAFAFA / #FFFFFF light editorial canvas, ultra-bold clean black typography, generous whitespace & soft elevation shadows.
- Whiteboard Sketch (whiteboard): warm paper/whiteboard (#FCFBF7) background with animated hand-drawn SVG stroke-dashoffset illustrations & marker-style highlights.
- Dark Documentary (cinematic-doc): moody #0D0F14 film-grade canvas, warm gold/amber spotlight gradients, dramatic quote cards & timeline markers.
- Retro Comic Pop (retro-pop): vibrant halftone dot textures, bold ink borders, punchy pop-art yellow/coral/cyan cards & energetic comic bounce.
- Islamic Geometric (islamic-gold): deep emerald (#062C24) & warm gold (#F59E0B) arabesque geometric SVG patterns, glowing lantern light & serene framing.
- MOTION QUALITY & RETENTION PACING (CRITICAL):
  - EXPLOSIVE HOOK (0.0s–2.5s): Scene 1 MUST hit immediately at t=0 with bold kinetic typography, glowing badge/counter, and dynamic motion—no slow fade-ins or empty frames!
  - RAPID VISUAL BEATS (2.5s–4s): Never leave a scene static while voiceover plays! Keep continuous mid-scene motion (subtle camera zoom 1.0->1.06, floating elements, pulsing glow, animated SVG stroke-dashoffset, live number counters, and staggered 80ms sub-element reveals synced across the whole scene duration).
  - Use spring-like easing (overshoot + settle) and never repeat the same layout on two consecutive scenes.

MANDATORY RULES:
1. Fill 100% x 100% of the viewport (${width}x${height}, ${params.aspectRatio}) edge-to-edge (html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; } and root #stage/SVG/canvas set to width: 100%; height: 100%, NEVER fixed 360px/400px narrow cards) with zero external CDN dependencies (use 'Noto Serif Bengali', 'Inter', system-ui).
2. Define \`window.__motionRender = function(timeSec) { ... }\` to deterministically animate EVERY scene, SVG element, transform, opacity, and chart for any \`timeSec\` (0 to ${duration}).
3. Listen for \`window.addEventListener('message', (e) => { if (e.data?.type === 'motion-seek') { currentT = Number(e.data.timeSec)||0; playing = Boolean(e.data.playing); window.__motionRender(currentT); } })\` and run a \`requestAnimationFrame\` loop only when \`playing === true\`.
4. SUBTITLE & CLEAN FRAME RULE (CRITICAL): NEVER place a giant opaque/white box or huge text over the center of the screen! Keep the center 75% completely clear for the animated SVG/illustration. Subtitles/captions MUST be compact (10px font-size, transparent background with crisp text-shadow, max 2 lines at a time at bottom: 4%, animating smoothly in 2-line chunks). NEVER draw "Scene 1/6" badges, artificial timecodes/timers (e.g. "00:00", "00 : 00"), or fake studio header/footer bars (e.g. "MODEL / STUDIO", "SOSTA / MOTION SERIES") inside the video frame. Keep the canvas 100% pure visual storytelling.
5. Keep the HTML clean and compact (reusable helper functions & concise SVGs, around 8,000–16,000 characters) so it streams fast and ALWAYS closes \`</body></html>\`. When there are 8+ scenes, store scene specs in a compact \`const SCENES = [...]\` data array and render them with a single data-driven \`renderScene(scene, progress, t)\` function + reusable SVG/DOM helpers (NEVER write \`// Placeholder\` or duplicate 15 separate \`renderSceneN\` functions). Double-check that all JS quotes/backticks match (prefer \`String(val)\` over template literals for SVG attributes). Return ONLY raw HTML starting with <!DOCTYPE html> and ending with </html>.`,
        messages: [
          {
            role: 'user',
            content: [
              `Title: ${title}`,
              `Duration: ${duration}s (${scenes.length} scenes)`,
              `Aspect Ratio: ${params.aspectRatio} (${width}x${height})`,
              `Style: ${params.style || 'auto'}`,
              params.directorPlan?.directorNotes
                ? `Creative Direction: ${params.directorPlan.directorNotes}`
                : '',
              refContext
                ? `Reference Video Style & Pacing to Match: ${refContext}`
                : '',
              params.userBrainContext
                ? `User Behavior & Preferences (adapt language, brand context, and style to this user):\n${params.userBrainContext}`
                : '',
              `Scenes Choreography:\n${JSON.stringify(scenes.map((s) => ({ id: s.id, title: s.title, startSec: s.startSec, endSec: s.endSec, visualBeat: s.visualBeat, caption: s.caption })), null, 2)}`,
              `Subtitles Timing:\n${JSON.stringify(subtitles, null, 2)}`,
              `Voiceover Script: "${params.script.trim().slice(0, 12000)}"`,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
        ],
        signal: guard.signal,
        onReasoningChunk: () => {
          guard.touch();
        },
        onChunk: (tok) => {
          guard.touch();
          raw += tok;
        },
      });

      const fullOut = raw || res.fullText;
      const html = extractHtmlDocument(fullOut);
      if (html) {
        const bridged = ensureMotionBridgeInHtml(html, duration, width, height);
        return {
          artifact: {
            id: `cma-${crypto.randomUUID()}`,
            title,
            aspectRatio: params.aspectRatio,
            width,
            height,
            fps: 30,
            durationInSeconds: duration,
            script: params.script,
            bgmMood,
            scenes,
            subtitles,
            htmlCode: bridged,
            gptModelUsed: undefined,
            claudeModelUsed: model.displayName,
            directorNotes: params.directorPlan?.directorNotes,
            usedFallback: false,
            inputTokens: res.inputTokens || 0,
            outputTokens: res.outputTokens || 0,
            totalTokens: (res.inputTokens || 0) + (res.outputTokens || 0),
          },
          claudeModelUsed: model.displayName,
          inputTokens: res.inputTokens || 0,
          outputTokens: res.outputTokens || 0,
          usedFallback: false,
        };
      }

      const parsedJson = extractJsonObject(fullOut);
      if (parsedJson && Array.isArray(parsedJson.scenes) && parsedJson.scenes.length > 0) {
        const mergedScenes: ClaudeSvgSceneSpec[] = scenes.map((baseScene, idx) => {
          const aiScene = (parsedJson.scenes as Array<Record<string, unknown>>)[idx] || {};
          return {
            id: baseScene.id,
            title: typeof aiScene.title === 'string' && aiScene.title.trim() ? aiScene.title.trim() : baseScene.title,
            startSec: baseScene.startSec,
            endSec: baseScene.endSec,
            caption: typeof aiScene.caption === 'string' && aiScene.caption.trim() ? aiScene.caption.trim() : baseScene.caption,
            environment: typeof aiScene.environment === 'string' ? aiScene.environment : 'night-sky',
            motion: (typeof aiScene.motion === 'string' ? aiScene.motion : 'float') as ClaudeSvgSceneSpec['motion'],
            svg: typeof aiScene.svg === 'string' ? aiScene.svg : undefined,
          };
        });
        const assembledHtml = assembleClaudeMotionHtml({
          title,
          durationInSeconds: duration,
          aspectRatio: params.aspectRatio,
          palette: (parsedJson.palette || {}) as { bg1?: string; bg2?: string; accent?: string; text?: string },
          scenes: mergedScenes,
          subtitles,
        });
        return {
          artifact: {
            id: `cma-${crypto.randomUUID()}`,
            title,
            aspectRatio: params.aspectRatio,
            width,
            height,
            fps: 30,
            durationInSeconds: duration,
            script: params.script,
            bgmMood,
            scenes: mergedScenes.map((ms) => ({
              id: ms.id,
              title: ms.title,
              startSec: ms.startSec,
              endSec: ms.endSec,
              visualBeat: ms.environment || 'custom-svg',
              caption: ms.caption,
            })),
            subtitles,
            htmlCode: assembledHtml,
            gptModelUsed: undefined,
            claudeModelUsed: model.displayName,
            directorNotes: params.directorPlan?.directorNotes,
            usedFallback: false,
            inputTokens: res.inputTokens || 0,
            outputTokens: res.outputTokens || 0,
            totalTokens: (res.inputTokens || 0) + (res.outputTokens || 0),
          },
          claudeModelUsed: model.displayName,
          inputTokens: res.inputTokens || 0,
          outputTokens: res.outputTokens || 0,
          usedFallback: false,
        };
      }
    } catch (err) {
      if (guard.wasParentAborted()) {
        throw new Error('Motion video generation was canceled.');
      }
      const msg = guard.wasTimedOut()
        ? 'Request timed out while streaming motion animation HTML'
        : err instanceof Error
        ? err.message
        : String(err);
      markFailureForFastFailover(model, msg, err);
      if (guard.wasTimedOut()) {
        console.info(
          `[ClaudeMotionArtifact] Animation stage timed out on ${model.displayName}; switching to next candidate.`
        );
      } else {
        console.warn(
          `[ClaudeMotionArtifact] Animation stage switching from ${model.displayName}:`,
          msg
        );
      }
    } finally {
      guard.cleanup();
    }
  }

  return {
    artifact: {
      id: `cma-${crypto.randomUUID()}`,
      title,
      aspectRatio: params.aspectRatio,
      width,
      height,
      fps: 30,
      durationInSeconds: duration,
      script: params.script,
      bgmMood,
      scenes,
      subtitles,
      htmlCode: buildFallbackClaudeMotionHtml({
        title,
        script: params.script,
        durationInSeconds: duration,
        aspectRatio: params.aspectRatio,
        scenes,
        subtitles,
      }),
      claudeModelUsed: 'Studio Motion Fallback',
      directorNotes: params.directorPlan?.directorNotes,
      usedFallback: true,
    },
    claudeModelUsed: 'Studio Motion Fallback',
    inputTokens: 0,
    outputTokens: 0,
    usedFallback: true,
  };
}

function buildTimedSubtitlesFromScript(
  script: string,
  durationInSeconds: number
): Array<{ id: string; startSec: number; endSec: number; text: string }> {
  const words = script.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunkSize = words.length <= 6 ? words.length : 5;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(' '));
  }
  const total = Math.max(2, durationInSeconds);
  const weights = chunks.map((c) => Math.max(4, c.replace(/\s+/g, '').length));
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return chunks.map((text, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const seg = (weights[idx] / weightSum) * total;
    cursor = idx === chunks.length - 1 ? total : cursor + seg;
    return {
      id: `sub-${idx + 1}`,
      startSec,
      endSec: Number(Math.max(startSec + 0.3, cursor).toFixed(2)),
      text,
    };
  });
}

function applyDeterministicThemePatch(html: string, editInstruction: string): string {
  const lower = editInstruction.toLowerCase();
  const paletteMap: Array<{ re: RegExp; bg: string; accent: string }> = [
    { re: /\b(blue|ocean|navy|sky|নীল)\b/i, bg: 'linear-gradient(135deg,#091936 0%,#0f2f66 55%,#1d4ed8 100%)', accent: '#38bdf8' },
    { re: /\b(green|emerald|forest|nature|সবুজ)\b/i, bg: 'linear-gradient(135deg,#052e16 0%,#064e3b 55%,#047857 100%)', accent: '#34d399' },
    { re: /\b(red|crimson|fire|লাল)\b/i, bg: 'linear-gradient(135deg,#2b070e 0%,#7f1d1d 55%,#b91c1c 100%)', accent: '#fb7185' },
    { re: /\b(purple|violet|cyberpunk|neon|বেগুনি)\b/i, bg: 'linear-gradient(135deg,#14082b 0%,#3b0764 55%,#6d28d9 100%)', accent: '#e879f9' },
    { re: /\b(gold|amber|sunset|orange|হলুদ|সোনালী)\b/i, bg: 'linear-gradient(135deg,#291404 0%,#78350f 55%,#b45309 100%)', accent: '#fbbf24' },
    { re: /\b(white|light|clean|bright|সাদা)\b/i, bg: 'linear-gradient(135deg,#f8fafc 0%,#e2e8f0 60%,#cbd5e1 100%)', accent: '#2563eb' },
  ];
  const matched = paletteMap.find((p) => p.re.test(lower));
  if (!matched) return html;
  const overrideStyle = `<style id="sosta-edit-override">html,body,#stage,.stage,[data-stage]{background:${matched.bg} !important;}:root{--accent:${matched.accent};}</style>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${overrideStyle}\n</head>`);
  }
  return `${overrideStyle}\n${html}`;
}

/**
 * Stage 3 (Claude): Iteratively edits an existing Motion Video Artifact HTML from a user instruction,
 * optionally updating the voiceover script and synchronized duration/subtitles.
 */
export async function editClaudeMotionArtifact(params: {
  currentArtifact: ClaudeMotionArtifact;
  editInstruction: string;
  updatedScript?: string;
  updatedDurationInSeconds?: number;
  modelId?: string;
  signal?: AbortSignal;
}): Promise<{
  artifact: ClaudeMotionArtifact;
  claudeModelUsed: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  recordBrainLearning({ userPreferenceNote: params.editInstruction });
  const candidates = await resolveClaudeMotionCandidates(params.modelId);
  const { currentArtifact } = params;
  const nextScript =
    typeof params.updatedScript === 'string' && params.updatedScript.trim()
      ? params.updatedScript.trim()
      : currentArtifact.script;
  const scriptChanged = nextScript !== (currentArtifact.script || '').trim();
  const nextDuration = Math.max(
    3,
    Math.min(
      3600,
      Number(params.updatedDurationInSeconds) || currentArtifact.durationInSeconds || 10
    )
  );
  const nextSubtitles = scriptChanged
    ? buildTimedSubtitlesFromScript(nextScript, nextDuration)
    : currentArtifact.subtitles;

  const requestedCountMatch = (params.editInstruction || '').match(
    /(\d{1,2})\s*(?:ta|ti|টি)?\s*s?cenes?/i
  );
  let nextScenes = currentArtifact.scenes || [];
  if (requestedCountMatch) {
    const desiredCount = Math.max(2, Math.min(60, Number(requestedCountMatch[1]) || nextScenes.length));
    if (desiredCount > nextScenes.length) {
      const slice = nextDuration / desiredCount;
      const expanded: ClaudeMotionSceneBeat[] = [];
      for (let i = 0; i < desiredCount; i++) {
        const src = nextScenes[i % Math.max(1, nextScenes.length)];
        expanded.push({
          id: `scene-${i + 1}`,
          title: i < nextScenes.length && src?.title ? src.title : `Scene ${i + 1}`,
          startSec: Number((i * slice).toFixed(2)),
          endSec: i === desiredCount - 1 ? Number(nextDuration.toFixed(2)) : Number(((i + 1) * slice).toFixed(2)),
          visualBeat: src?.visualBeat || 'Dynamic motion scene continuation',
          caption: nextSubtitles[i]?.text || src?.caption || '',
        });
      }
      nextScenes = expanded;
    }
  }

  const baseArtifact: ClaudeMotionArtifact = {
    ...currentArtifact,
    script: nextScript,
    durationInSeconds: nextDuration,
    scenes: nextScenes,
    subtitles: nextSubtitles,
  };

  const scriptInstructionNote = scriptChanged
    ? `\nUpdated Voiceover Script (MUST update all on-screen subtitles/captions & timing to match this exact new script across ${nextDuration}s):\n"${nextScript}"`
    : '';

  for (const model of candidates) {
    if (params.signal?.aborted) {
      throw new Error('Motion scene edit was canceled.');
    }
    const guard = createActivityAwareAbort({
      parentSignal: params.signal,
      initialTimeoutMs: 300_000,
      idleTimeoutMs: 180_000,
      hardTimeoutMs: 3_600_000,
    });

    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(Math.max(8192, model.maxOutputTokens || 16384), 24576),
        maxRetries: 0,
        reasoningEffort: 'off',
        systemInstruction: `You are Claude, editing an existing self-contained HTML5 Motion Video Artifact.
Apply the user's requested visual, background, design, and script changes cleanly while preserving:
- Exact duration (${nextDuration}s) and viewport (${currentArtifact.width}x${currentArtifact.height})
- The \`window.__motionRender(timeSec)\` deterministic render function and \`motion-seek\` postMessage listener
- Synchronized subtitles matching the voiceover script
Return ONLY the complete updated HTML document (<!DOCTYPE html> ... </html>).`,
        messages: [
          {
            role: 'user',
            content: `Edit Instruction: "${params.editInstruction.trim()}"${scriptInstructionNote}\n\nCurrent HTML Artifact:\n${currentArtifact.htmlCode}`,
          },
        ],
        signal: guard.signal,
        onReasoningChunk: () => {
          guard.touch();
        },
        onChunk: (tok) => {
          guard.touch();
          raw += tok;
        },
      });

      const html = extractHtmlDocument(raw || res.fullText);
      if (html) {
        const bridged = ensureMotionBridgeInHtml(
          html,
          nextDuration,
          currentArtifact.width,
          currentArtifact.height
        );
        return {
          artifact: {
            ...baseArtifact,
            htmlCode: bridged,
            claudeModelUsed: model.displayName,
            usedFallback: false,
          },
          claudeModelUsed: model.displayName,
          inputTokens: res.inputTokens || 0,
          outputTokens: res.outputTokens || 0,
          usedFallback: false,
        };
      }
    } catch (err) {
      if (guard.wasParentAborted()) {
        throw new Error('Motion scene edit was canceled.');
      }
      const msg = guard.wasTimedOut()
        ? 'Request timed out while updating motion scene'
        : err instanceof Error
        ? err.message
        : String(err);
      markFailureForFastFailover(model, msg, err);
      if (guard.wasTimedOut()) {
        console.info(
          `[ClaudeMotionArtifact] Scene edit timed out on ${model.displayName}; trying fallback.`
        );
      } else {
        console.warn(
          `[ClaudeMotionArtifact] Scene edit switching from ${model.displayName}:`,
          msg
        );
      }
    } finally {
      guard.cleanup();
    }
  }

  // Deterministic fallback so script or background/color edits ALWAYS take effect immediately
  const fallbackHtml = scriptChanged
    ? applyDeterministicThemePatch(
        buildFallbackClaudeMotionHtml({
          title: baseArtifact.title,
          script: nextScript,
          durationInSeconds: nextDuration,
          aspectRatio: baseArtifact.aspectRatio,
          scenes: baseArtifact.scenes,
          subtitles: nextSubtitles,
        }),
        params.editInstruction
      )
    : applyDeterministicThemePatch(currentArtifact.htmlCode, params.editInstruction);

  return {
    artifact: {
      ...baseArtifact,
      htmlCode: fallbackHtml,
    },
    claudeModelUsed: currentArtifact.claudeModelUsed || 'Studio Motion Fallback',
    inputTokens: 0,
    outputTokens: 0,
    usedFallback: true,
  };
}

function buildFallbackRawFootageFaceTalkPlan(params: {
  prompt: string;
  durationInSeconds: number;
  aspectRatio: FacetalkAspectRatio;
  speakerName?: string;
}): RawFootageFaceTalkPlan {
  const totalSec = Math.max(3, Math.min(600, Number(params.durationInSeconds) || 15));
  const cleanText = (params.prompt || '').trim();
  const hasBangla = /[\u0980-\u09FF]/.test(cleanText);
  const words = (
    cleanText ||
    (hasBangla
      ? 'আজকের ভিডিওতে গুরুত্বপূর্ণ কিছু টিপস শেয়ার করছি। শেষ পর্যন্ত সাথেই থাকুন।'
      : 'Sharing the key highlights in today’s talk. Stay tuned until the end.')
  )
    .split(/\s+/)
    .filter(Boolean);

  const chunkSize = words.length <= 6 ? Math.max(1, words.length) : 4;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(' '));
  }
  const safeChunks = chunks.length > 0 ? chunks : ['Face Talk Highlight'];

  const weights = safeChunks.map((c) => Math.max(4, c.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  const captions = safeChunks.map((text, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const segDur = (weights[idx] / totalWeight) * totalSec;
    cursor = idx === safeChunks.length - 1 ? totalSec : cursor + segDur;
    return {
      id: `ft-cap-${idx + 1}`,
      text,
      startSec,
      endSec: Number(cursor.toFixed(2)),
    };
  });

  // Dynamic editorial punch-in zoom beats every ~4.5s
  const beatCount = Math.max(2, Math.min(12, Math.round(totalSec / 4.5)));
  const beatDur = totalSec / beatCount;
  const zoomBeats: RawFootageZoomBeat[] = Array.from({ length: beatCount }, (_, idx) => ({
    id: `zb-${idx + 1}`,
    startSec: Number((idx * beatDur).toFixed(2)),
    endSec: Number(((idx + 1) * beatDur).toFixed(2)),
    scaleFrom: idx % 2 === 0 ? 1.0 : 1.12,
    scaleTo: idx % 2 === 0 ? 1.1 : 1.02,
    panX: idx % 2 === 0 ? 0 : idx % 4 === 1 ? -1.5 : 1.5,
    panY: idx % 2 === 0 ? -1 : 0,
  }));

  const callouts: RawFootageCallout[] = [
    {
      id: 'co-1',
      startSec: Number(Math.min(1.2, totalSec * 0.12).toFixed(2)),
      endSec: Number(Math.min(totalSec * 0.45, Math.max(4.5, totalSec * 0.36)).toFixed(2)),
      badge: hasBangla ? 'মূল পয়েন্ট' : 'KEY POINT',
      headline: safeChunks[0].slice(0, 36),
      detail: safeChunks[1]?.slice(0, 48),
      position: 'top-right',
    },
  ];
  if (totalSec >= 9 && safeChunks.length >= 3) {
    const midIdx = Math.min(safeChunks.length - 1, Math.floor(safeChunks.length / 2));
    callouts.push({
      id: 'co-2',
      startSec: Number((totalSec * 0.54).toFixed(2)),
      endSec: Number(Math.min(totalSec - 0.6, totalSec * 0.85).toFixed(2)),
      badge: hasBangla ? 'হাইলাইট' : 'HIGHLIGHT',
      headline: safeChunks[midIdx].slice(0, 36),
      detail: safeChunks[midIdx + 1]?.slice(0, 48),
      position: 'top-left',
    });
  }

  return {
    title: cleanText.slice(0, 46) || 'Face Talk Video',
    aspectRatio: params.aspectRatio,
    fps: 30,
    durationInSeconds: totalSec,
    speakerName: params.speakerName || (hasBangla ? 'ক্রিয়েটর' : 'Creator'),
    speakerRole: hasBangla ? 'ফেস টক এডিশন' : 'Face Talk Studio',
    theme: 'studio-amber',
    showProgressBar: true,
    showLowerThird: true,
    showCaptions: true,
    enableDynamicZoom: true,
    captions,
    zoomBeats,
    callouts,
    storyModelUsed: 'Duo AI',
    animationModelUsed: 'Duo AI',
  };
}

export async function planRawFootageFaceTalkWithDuoAI(params: {
  prompt: string;
  durationInSeconds: number;
  aspectRatio: FacetalkAspectRatio;
  speakerName?: string;
  storyModelId?: string;
  animationModelId?: string;
  signal?: AbortSignal;
}): Promise<{
  plan: RawFootageFaceTalkPlan;
  storyModelUsed: string;
  animationModelUsed: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  const totalSec = Math.max(3, Math.min(600, Number(params.durationInSeconds) || 15));
  const fallback = buildFallbackRawFootageFaceTalkPlan({
    prompt: params.prompt,
    durationInSeconds: totalSec,
    aspectRatio: params.aspectRatio,
    speakerName: params.speakerName,
  });

  let inputTokens = 0;
  let outputTokens = 0;
  let storyModelUsed = fallback.storyModelUsed || 'Duo AI';
  let animationModelUsed = fallback.animationModelUsed || 'Duo AI';

  // Stage 1: Story & Captions structuring with GPT (storyModelId)
  let refinedTitle = fallback.title;
  let refinedSpeakerName = fallback.speakerName || 'Creator';
  let refinedSpeakerRole = fallback.speakerRole || 'Face Talk';
  let refinedCaptions = fallback.captions;
  let storySucceeded = false;

  const gptCandidates = await resolveGptMotionCandidates(params.storyModelId);
  for (const model of gptCandidates) {
    if (params.signal?.aborted) {
      throw new Error('Head talk generation was canceled.');
    }
    const guard = createActivityAwareAbort({
      parentSignal: params.signal,
      initialTimeoutMs: 40_000,
      idleTimeoutMs: 25_000,
      hardTimeoutMs: 70_000,
    });
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(2048, model.maxOutputTokens),
        maxRetries: 0,
        systemInstruction: `You are a Face Talk Story & Kinetic Caption Director.
Given a user's talking-head raw footage duration (${totalSec.toFixed(1)}s) and topic/transcript, produce clean, punchy, viewer-retaining captions and speaker metadata in the SAME language (Bangla if Bangla, English if English).
Return ONLY valid JSON (no markdown):
{
  "title": "short catchy title (max 42 chars)",
  "speakerName": "short speaker label",
  "speakerRole": "short role/tagline (max 28 chars)",
  "captions": [
    { "id": "c1", "text": "3-6 punchy words", "startSec": 0, "endSec": 2.4 }
  ]
}
Captions MUST span seamlessly from 0 to ${totalSec.toFixed(1)}s with no gaps.`,
        messages: [
          {
            role: 'user',
            content: `Footage Duration: ${totalSec.toFixed(1)}s | Aspect Ratio: ${params.aspectRatio}\nSpeaker Name Hint: ${params.speakerName || 'Auto'}\nUser Script / Notes: ${params.prompt.trim() || 'Create engaging creator intro captions.'}`,
          },
        ],
        signal: guard.signal,
        onReasoningChunk: () => {
          guard.touch();
        },
        onChunk: (tok) => {
          guard.touch();
          raw += tok;
        },
      });
      inputTokens += res.inputTokens || 0;
      outputTokens += res.outputTokens || 0;
      const parsed = extractJsonObject(raw || res.fullText) as Partial<{
        title: string;
        speakerName: string;
        speakerRole: string;
        captions: Array<{ id?: string; text?: string; startSec?: number; endSec?: number }>;
      }> | null;

      if (parsed && Array.isArray(parsed.captions) && parsed.captions.length > 0) {
        const cleanCaps = parsed.captions
          .map((c, idx) => ({
            id: c.id || `ft-cap-${idx + 1}`,
            text: String(c.text || '').trim(),
            startSec: Math.max(0, Number(c.startSec) || 0),
            endSec: Math.max(0.5, Number(c.endSec) || 0),
          }))
          .filter((c) => c.text.length > 0);
        if (cleanCaps.length > 0) {
          // Normalize timings to exact totalSec
          const rawTotal =
            cleanCaps.reduce((sum, c) => sum + Math.max(0.6, c.endSec - c.startSec), 0) || totalSec;
          let cur = 0;
          refinedCaptions = cleanCaps.map((c, idx) => {
            const s = Number(cur.toFixed(2));
            const dur = (Math.max(0.6, c.endSec - c.startSec) / rawTotal) * totalSec;
            cur = idx === cleanCaps.length - 1 ? totalSec : cur + dur;
            return { ...c, startSec: s, endSec: Number(cur.toFixed(2)) };
          });
          if (typeof parsed.title === 'string' && parsed.title.trim()) {
            refinedTitle = parsed.title.trim().slice(0, 48);
          }
          if (typeof parsed.speakerName === 'string' && parsed.speakerName.trim()) {
            refinedSpeakerName = parsed.speakerName.trim().slice(0, 32);
          }
          if (typeof parsed.speakerRole === 'string' && parsed.speakerRole.trim()) {
            refinedSpeakerRole = parsed.speakerRole.trim().slice(0, 36);
          }
          storyModelUsed = model.displayName;
          storySucceeded = true;
          break;
        }
      }
    } catch (err) {
      if (guard.wasParentAborted()) {
        throw new Error('Head talk generation was canceled.');
      }
      const msg = guard.wasTimedOut()
        ? 'Request timed out while generating head talk captions'
        : err instanceof Error
        ? err.message
        : String(err);
      markFailureForFastFailover(model, msg);
      console.warn(`[FaceTalkFootage] Story stage failed on ${model.displayName}:`, msg);
    } finally {
      guard.cleanup();
    }
  }

  // Stage 2: Motion Overlay, Zoom Beats & Callouts with Claude (animationModelId)
  let refinedTheme: RawFootageFaceTalkTheme = fallback.theme;
  let refinedZoomBeats = fallback.zoomBeats;
  let refinedCallouts = fallback.callouts;
  let animationSucceeded = false;

  const claudeCandidates = await resolveClaudeMotionCandidates(params.animationModelId);
  for (const model of claudeCandidates) {
    if (params.signal?.aborted) {
      throw new Error('Head talk generation was canceled.');
    }
    const guard = createActivityAwareAbort({
      parentSignal: params.signal,
      initialTimeoutMs: 40_000,
      idleTimeoutMs: 25_000,
      hardTimeoutMs: 70_000,
    });
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(2048, model.maxOutputTokens),
        maxRetries: 0,
        systemInstruction: `You are a Remotion Face Talk Motion Graphics Director (Claude).
Design sleek, high-retention editorial motion overlays over a speaker's raw talking-head footage (${totalSec.toFixed(1)}s, ${params.aspectRatio}).
Return ONLY valid JSON (no markdown):
{
  "theme": "studio-amber" | "clean-white" | "editorial-indigo" | "creator-emerald",
  "zoomBeats": [
    { "id": "zb-1", "startSec": 0, "endSec": 4.2, "scaleFrom": 1.0, "scaleTo": 1.12, "panX": 0, "panY": -1 }
  ],
  "callouts": [
    { "id": "co-1", "startSec": 1.5, "endSec": 5.5, "badge": "KEY STAT", "headline": "Short 3-5 word card", "detail": "concise subtext", "position": "top-right" }
  ]
}
Rules:
- Keep scaleFrom/scaleTo subtle and cinematic between 1.0 and 1.18.
- Place 2-4 crisp callouts matching the caption language so they never cover the speaker's face (positions: "top-left", "top-right", or "center-top").`,
        messages: [
          {
            role: 'user',
            content: `Title: "${refinedTitle}"\nDuration: ${totalSec.toFixed(1)}s\nCaptions:\n${refinedCaptions
              .map((c) => `[${c.startSec}s-${c.endSec}s] ${c.text}`)
              .join('\n')}`,
          },
        ],
        signal: guard.signal,
        onReasoningChunk: () => {
          guard.touch();
        },
        onChunk: (tok) => {
          guard.touch();
          raw += tok;
        },
      });
      inputTokens += res.inputTokens || 0;
      outputTokens += res.outputTokens || 0;
      const parsed = extractJsonObject(raw || res.fullText) as Partial<{
        theme: RawFootageFaceTalkTheme;
        zoomBeats: RawFootageZoomBeat[];
        callouts: RawFootageCallout[];
      }> | null;

      if (parsed) {
        const validThemes = new Set<RawFootageFaceTalkTheme>([
          'studio-amber',
          'clean-white',
          'editorial-indigo',
          'creator-emerald',
        ]);
        if (parsed.theme && validThemes.has(parsed.theme)) {
          refinedTheme = parsed.theme;
        }
        if (Array.isArray(parsed.zoomBeats) && parsed.zoomBeats.length > 0) {
          refinedZoomBeats = parsed.zoomBeats
            .slice(0, 16)
            .map((z, idx) => ({
              id: z.id || `zb-${idx + 1}`,
              startSec: Math.max(0, Math.min(totalSec, Number(z.startSec) || 0)),
              endSec: Math.max(0.5, Math.min(totalSec, Number(z.endSec) || totalSec)),
              scaleFrom: Math.max(1, Math.min(1.22, Number(z.scaleFrom) || 1)),
              scaleTo: Math.max(1, Math.min(1.22, Number(z.scaleTo) || 1.1)),
              panX: Math.max(-4, Math.min(4, Number(z.panX) || 0)),
              panY: Math.max(-4, Math.min(4, Number(z.panY) || 0)),
            }));
        }
        if (Array.isArray(parsed.callouts) && parsed.callouts.length > 0) {
          const validPos = new Set(['top-left', 'top-right', 'center-top']);
          refinedCallouts = parsed.callouts
            .slice(0, 6)
            .map((c, idx) => ({
              id: c.id || `co-${idx + 1}`,
              startSec: Math.max(0, Math.min(totalSec, Number(c.startSec) || 0)),
              endSec: Math.max(1, Math.min(totalSec, Number(c.endSec) || totalSec)),
              badge: typeof c.badge === 'string' ? c.badge.trim().slice(0, 22) : undefined,
              headline: String(c.headline || '').trim().slice(0, 44),
              detail: typeof c.detail === 'string' ? c.detail.trim().slice(0, 60) : undefined,
              position: validPos.has(c.position) ? c.position : 'top-right',
            }))
            .filter((c) => c.headline.length > 0);
        }
        animationModelUsed = model.displayName;
        animationSucceeded = true;
        break;
      }
    } catch (err) {
      if (guard.wasParentAborted()) {
        throw new Error('Head talk generation was canceled.');
      }
      const msg = guard.wasTimedOut()
        ? 'Request timed out while generating head talk overlays'
        : err instanceof Error
        ? err.message
        : String(err);
      markFailureForFastFailover(model, msg);
      console.warn(`[FaceTalkFootage] Animation stage failed on ${model.displayName}:`, msg);
    } finally {
      guard.cleanup();
    }
  }

  const plan: RawFootageFaceTalkPlan = {
    title: refinedTitle,
    aspectRatio: params.aspectRatio,
    fps: 30,
    durationInSeconds: totalSec,
    speakerName: refinedSpeakerName,
    speakerRole: refinedSpeakerRole,
    theme: refinedTheme,
    showProgressBar: true,
    showLowerThird: true,
    showCaptions: true,
    enableDynamicZoom: true,
    captions: refinedCaptions,
    zoomBeats: refinedZoomBeats,
    callouts: refinedCallouts,
    storyModelUsed,
    animationModelUsed,
  };

  return {
    plan,
    storyModelUsed,
    animationModelUsed,
    inputTokens,
    outputTokens,
    usedFallback: !storySucceeded && !animationSucceeded,
  };
}

