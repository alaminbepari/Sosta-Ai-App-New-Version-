import crypto from 'node:crypto';
import {
  getClaudeMotionDimensions,
  type ClaudeMotionAspectRatio,
  type ClaudeMotionBgmMood,
  type ClaudeMotionArtifact,
  type ClaudeMotionDirectorPlan,
  type ClaudeMotionSceneBeat,
  type ClaudeMotionStyle,
  type ClaudeMotionSubtitleCue,
} from '../shared/claudeMotionArtifact';
import type { ProviderSlug } from '../shared/types';
import { isProviderEnvConfigured, routeStreamingCompletion } from './aiRouter';
import { fetchReferenceVideoContext } from './claudeMotionDirector';
import { db } from './db';
import { getStudioBrainContext, recordBrainLearning } from './motionStudioBrain';
import {
  resolveMotionModelCandidatesForStage,
  type ResolvedMotionClaudeModel,
} from './motionVideoService';

const FREEMODEL_BASE_URL = 'https://freemodel.in/v1';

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
  errMsg: string
): void {
  const msg = errMsg.toLowerCase();
  if (msg.includes('402') || msg.includes('credits') || msg.includes('can only afford')) {
    skippedProviderUntil.set(model.providerSlug, Date.now() + 5 * 60 * 1000);
  }
  if (msg.includes('403') || msg.includes('paid model') || msg.includes('upgrade_required')) {
    skippedModelUntil.set(`${model.providerSlug}:${model.modelKey.toLowerCase()}`, Date.now() + 10 * 60 * 1000);
  }
}

function queryActiveModelsByPattern(pattern: RegExp, preferredModelId?: string): ResolvedMotionClaudeModel[] {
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
      maxOutputTokens: Math.min(8192, Math.max(2048, Number(r.max_output_tokens) || 6144)),
    });
  };

  try {
    const rows = db
      .prepare(
        `SELECT m.id, m.display_name, m.model_key, m.max_output_tokens,
                p.slug AS provider_slug, p.base_url, p.env_key_name
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.is_active = 1 AND p.is_active = 1`
      )
      .all() as Array<Record<string, unknown>>;

    if (preferredModelId && preferredModelId !== 'auto') {
      const exact = rows.find((r) => String(r.id) === preferredModelId);
      if (exact && pattern.test(`${exact.display_name} ${exact.model_key}`)) {
        pushRow(exact);
      }
    }

    const matching = rows.filter((r) =>
      pattern.test(`${String(r.display_name || '')} ${String(r.model_key || '')}`)
    );

    // Prefer fast, reliably-working models first (FreeModel free tier + direct keys + fast OpenRouter)
    matching.sort((a, b) => {
      const score = (row: Record<string, unknown>) => {
        const slug = String(row.provider_slug || '');
        const key = `${row.display_name} ${row.model_key}`.toLowerCase();
        let s = 0;
        if (slug === 'anthropic' || slug === 'openai') s += 45;
        else if (slug === 'freemodel') s += 40;
        else if (slug === 'openrouter') s += 25;
        if (/haiku|astra|claude-sonnet-5(?!\.5)/.test(key)) s += 20;
        if (/sonnet-5\.5|opus-5\.5/.test(key)) s -= 10;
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

export function resolveGptMotionCandidates(preferredModelId?: string): ResolvedMotionClaudeModel[] {
  const gpt = queryActiveModelsByPattern(/\b(gpt|openai|o1|o3|o4)\b/i, preferredModelId);
  // Ensure FreeModel's fast free GPT-6.2 Astra is available if FREEMODEL_API_KEY is set
  if (isProviderEnvConfigured('FREEMODEL_API_KEY')) {
    const fmAstra: ResolvedMotionClaudeModel = {
      id: 'fm-gpt-6.2-astra',
      displayName: 'GPT-6.2 Astra (FreeModel)',
      modelKey: 'gpt-6.2-astra',
      providerSlug: 'freemodel',
      baseUrl: FREEMODEL_BASE_URL,
      envKeyName: 'FREEMODEL_API_KEY',
      maxOutputTokens: 2048,
    };
    if (!gpt.some((c) => c.providerSlug === 'freemodel' && c.modelKey === 'gpt-6.2-astra')) {
      gpt.unshift(fmAstra);
    }
  }
  try {
    for (const fb of resolveMotionModelCandidatesForStage('script')) {
      if (!isSkipped(skippedProviderUntil, fb.providerSlug) && !gpt.some((c) => c.id === fb.id)) {
        gpt.push(fb);
      }
    }
  } catch {
    // Ignore if no fallback candidates
  }
  return gpt.slice(0, 3);
}

export function resolveClaudeMotionCandidates(preferredModelId?: string): ResolvedMotionClaudeModel[] {
  const claude = queryActiveModelsByPattern(/\b(claude|anthropic)\b/i, preferredModelId);
  // Ensure FreeModel's fast free Claude models (Claude Haiku 5.5 & Claude Sonnet 5) are prioritized when FREEMODEL_API_KEY is set
  if (isProviderEnvConfigured('FREEMODEL_API_KEY')) {
    const fmClaudeModels: ResolvedMotionClaudeModel[] = [
      {
        id: 'fm-claude-haiku-5.5',
        displayName: 'Claude Haiku 5.5 (FreeModel)',
        modelKey: 'claude-haiku-5.5',
        providerSlug: 'freemodel',
        baseUrl: FREEMODEL_BASE_URL,
        envKeyName: 'FREEMODEL_API_KEY',
        maxOutputTokens: 6144,
      },
      {
        id: 'fm-claude-sonnet-5',
        displayName: 'Claude Sonnet 5 (FreeModel)',
        modelKey: 'claude-sonnet-5',
        providerSlug: 'freemodel',
        baseUrl: FREEMODEL_BASE_URL,
        envKeyName: 'FREEMODEL_API_KEY',
        maxOutputTokens: 6144,
      },
    ];
    for (const fm of fmClaudeModels.reverse()) {
      const skipKey = `${fm.providerSlug}:${fm.modelKey.toLowerCase()}`;
      if (!isSkipped(skippedModelUntil, skipKey) && !claude.some((c) => c.providerSlug === 'freemodel' && c.modelKey === fm.modelKey)) {
        claude.unshift(fm);
      }
    }
  }
  try {
    for (const fb of resolveMotionModelCandidatesForStage('renderCode')) {
      if (!isSkipped(skippedProviderUntil, fb.providerSlug) && !claude.some((c) => c.id === fb.id)) {
        claude.push(fb);
      }
    }
  } catch {
    // Ignore if no fallback candidates
  }
  return claude.slice(0, 3);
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
  }
  const docIdx = text.search(/<!doctype\s+html/i);
  const htmlIdx = text.search(/<html[\s>]/i);
  const startIdx = docIdx !== -1 ? docIdx : htmlIdx;
  if (startIdx === -1) return null;
  const endIdx = text.search(/<\/html\s*>/i);
  if (endIdx === -1) return null;
  const extracted = text.slice(startIdx, endIdx + 7);
  if (extracted.length < 250 || !/<\/body\s*>/i.test(extracted)) return null;
  const openScripts = (extracted.match(/<script\b/gi) || []).length;
  const closeScripts = (extracted.match(/<\/script\s*>/gi) || []).length;
  if (openScripts !== closeScripts) return null;
  return extracted;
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
  if (Array.isArray(rawScenes) && rawScenes.length > 0) {
    const count = rawScenes.length;
    const slice = totalSec / count;
    return rawScenes.map((item, idx) => {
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
      };
    });
  }

  return subs.map((sub, idx) => ({
    id: `scene-${idx + 1}`,
    title: `Scene ${idx + 1}`,
    startSec: sub.startSec,
    endSec: sub.endSec,
    visualBeat: `Dynamic visual storytelling for: ${sub.text.slice(0, 80)}`,
    caption: sub.text,
  }));
}

/**
 * Stage 1 (GPT): Writes the expressive voiceover script and scene-by-scene director plan.
 */
export async function directScriptAndPlanWithGPT(params: {
  prompt: string;
  aspectRatio?: ClaudeMotionAspectRatio;
  style?: ClaudeMotionStyle;
  referenceUrl?: string;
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
  const candidates = resolveGptMotionCandidates(params.modelId);

  for (const model of candidates) {
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(4096, model.maxOutputTokens),
        maxRetries: 0,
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
      "visualBeat": string (detailed visual choreography: characters, SVG objects, motion, camera, lighting, charts),
      "caption": string (short 3-8 word on-screen headline/caption)
    }
  ],
  "directorNotes": string (brief cohesive art-direction summary for Claude)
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
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok) => {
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
      const msg = err instanceof Error ? err.message : String(err);
      markFailureForFastFailover(model, msg);
      console.warn(
        `[ClaudeMotionArtifact] GPT stage failed on ${model.displayName}:`,
        msg
      );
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
  const hasBridge =
    html.includes('__motionRender') && html.includes('motion-seek');
  if (hasBridge) return html;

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

  if (html.includes('</body>')) {
    return html.replace('</body>', `${bridgeScript}\n</body>`);
  }
  return `${html}\n${bridgeScript}`;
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
    font-family: 'Inter', 'Noto Sans Bengali', system-ui, -apple-system, sans-serif;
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
  #hero-svg {
    width: min(52vw, 320px); height: min(52vw, 320px);
    margin: 22px auto;
    filter: drop-shadow(0 20px 40px rgba(245,158,11,0.22));
  }
  .subtitle-bar {
    position: absolute; left: 6%; right: 6%; bottom: 7%;
    display: flex; justify-content: center; pointer-events: none;
  }
  .subtitle-pill {
    background: rgba(9, 13, 22, 0.82);
    backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.14);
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
    background: linear-gradient(90deg, #f59e0b, #fb7185);
  }
</style>
</head>
<body>
<div id="stage">
  <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
  <canvas id="particles"></canvas>
  <div class="scene-layer" id="scene-layer">
    <div class="badge" id="scene-badge">Scene 1</div>
    <svg id="hero-svg" viewBox="0 0 240 240">
      <defs>
        <linearGradient id="orbGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#f97316" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="120" r="84" fill="none" stroke="rgba(251,191,36,0.25)" stroke-width="2" stroke-dasharray="8 8" id="orbit-ring" />
      <circle cx="120" cy="120" r="56" fill="url(#orbGrad)" id="core-orb" />
      <circle cx="102" cy="108" r="7" fill="#0f172a" />
      <circle cx="138" cy="108" r="7" fill="#0f172a" />
      <path d="M98 134 Q120 152 142 134" fill="none" stroke="#0f172a" stroke-width="6" stroke-linecap="round" id="smile-path" />
    </svg>
    <h1 id="scene-title"></h1>
    <p id="scene-visual"></p>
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

  var canvas = document.getElementById('particles');
  var ctx = canvas.getContext('2d');
  var titleEl = document.getElementById('scene-title');
  var visualEl = document.getElementById('scene-visual');
  var badgeEl = document.getElementById('scene-badge');
  var subEl = document.getElementById('subtitle-pill');
  var fillEl = document.getElementById('progress-fill');
  var orbitEl = document.getElementById('orbit-ring');
  var heroEl = document.getElementById('hero-svg');

  function resize() {
    canvas.width = window.innerWidth || ${width};
    canvas.height = window.innerHeight || ${height};
  }
  resize();
  window.addEventListener('resize', resize);

  var dots = Array.from({ length: 28 }, function(_, i) {
    return {
      x: (i * 37) % 100,
      y: (i * 53) % 100,
      r: 1.5 + (i % 4),
      speed: 0.4 + (i % 5) * 0.2
    };
  });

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
    var scene = SCENES[activeIdx] || { title: TITLE, visualBeat: '', caption: '' };
    badgeEl.textContent = 'Scene ' + (activeIdx + 1) + ' / ' + Math.max(1, SCENES.length);
    titleEl.textContent = scene.title || TITLE;
    visualEl.textContent = scene.caption || scene.visualBeat || '';

    var activeSub = SUBS.find(function(s) { return t >= s.startSec && t <= s.endSec; });
    subEl.textContent = activeSub ? activeSub.text : (scene.caption || TITLE);
    subEl.style.display = subEl.textContent ? 'block' : 'none';

    var bob = Math.sin(t * 3.2) * 10;
    var scale = 0.96 + Math.sin(t * 2.1) * 0.05;
    heroEl.style.transform = 'translateY(' + bob.toFixed(1) + 'px) scale(' + scale.toFixed(3) + ')';
    orbitEl.setAttribute('transform', 'rotate(' + ((t * 45) % 360).toFixed(1) + ' 120 120)');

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
  modelId?: string;
  signal?: AbortSignal;
}): Promise<{
  artifact: ClaudeMotionArtifact;
  claudeModelUsed: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  const duration = Math.max(4, Math.min(180, Number(params.durationInSeconds) || 10));
  const { width, height } = getClaudeMotionDimensions(params.aspectRatio);
  const subtitles =
    params.directorPlan?.subtitles && params.directorPlan.subtitles.length > 0
      ? buildSubtitleCues(params.script, duration)
      : buildSubtitleCues(params.script, duration);
  const scenes = normalizeScenes(params.directorPlan?.scenes, params.script, duration);
  const title = params.directorPlan?.title || params.script.slice(0, 48) || 'Claude Motion Video';
  const bgmMood = params.directorPlan?.bgmMood || 'upbeat-cartoon';

  recordBrainLearning({
    referenceUrl: params.referenceUrl,
  });

  const candidates = resolveClaudeMotionCandidates(params.modelId);

  for (const model of candidates) {
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(6144, Math.max(4096, model.maxOutputTokens)),
        maxRetries: 0,
        systemInstruction: `You are Claude, the world's best Motion Graphics Designer, SVG Illustrator, and Creative Technologist.
Generate a COMPLETE, self-contained, single-file HTML5 motion video (<!DOCTYPE html> ... </html>) with ZERO external CDN dependencies.

TARGET SPECS:
- Canvas/Viewport: ${width}x${height} (${params.aspectRatio}) — must fill 100vw x 100vh responsively using clamp() and SVG viewBox!
- Total Duration: ${duration} seconds.
- Style: ${params.style || 'auto'}.

MANDATORY RUNTIME PLAYER CONTRACT (DO NOT SKIP):
1. Define \`window.__motionRender = function(timeSec) { ... }\` which deterministically renders EVERY visual element, SVG transform, opacity, character expression/mouth/limbs, chart bar, kinetic text, and particle canvas for any given \`timeSec\` (0 to ${duration}).
2. Listen for \`window.addEventListener('message', (e) => { if (e.data?.type === 'motion-seek') { currentT = Number(e.data.timeSec)||0; playing = Boolean(e.data.playing); window.__motionRender(currentT); } })\`.
3. Run a \`requestAnimationFrame\` loop that advances \`currentT\` only when \`playing === true\` (looping at ${duration}), and calls \`window.__motionRender(0)\` immediately on load.
4. Render crisp, high-contrast synchronized subtitles at the bottom (supporting Bangla Unicode & English cleanly with 'Noto Sans Bengali', 'Inter', system-ui).

VISUAL CRAFT STANDARDS (CLAUDE ARTIFACT QUALITY):
- Draw bespoke, rich, multi-layered SVG illustrations tailored specifically to the story/topic (characters, vehicles, products, icons, environments, animated data charts, glowing orbs, 3D-perspective cards).
- Use smooth easing functions (easeOutCubic, spring overshoot), staggered kinetic typography, subtle camera zoom/pan, atmospheric canvas particles, and clean scene crossfades across the ${scenes.length} scenes.
- NEVER use placeholder boxes or broken image URLs. Everything must be pure inline SVG + CSS + Canvas + JS.
- Return ONLY the raw HTML document starting with <!DOCTYPE html> and ending with </html>.`,
        messages: [
          {
            role: 'user',
            content: [
              `Title: ${title}`,
              `Duration: ${duration}s`,
              `Aspect Ratio: ${params.aspectRatio} (${width}x${height})`,
              params.directorPlan?.directorNotes
                ? `GPT Creative Direction: ${params.directorPlan.directorNotes}`
                : '',
              `Color Palette: ${JSON.stringify(
                params.directorPlan?.colorPalette || {
                  background: '#0B0F19',
                  surface: '#141B2D',
                  primary: '#F8FAFC',
                  accent: '#F59E0B',
                  text: '#FFFFFF',
                }
              )}`,
              `Scenes Choreography:\n${JSON.stringify(scenes, null, 2)}`,
              `Subtitles Timing:\n${JSON.stringify(subtitles, null, 2)}`,
              `Voiceover Script: "${params.script.trim()}"`,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
        ],
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok) => {
          raw += tok;
        },
      });

      const html = extractHtmlDocument(raw || res.fullText);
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
          },
          claudeModelUsed: model.displayName,
          inputTokens: res.inputTokens || 0,
          outputTokens: res.outputTokens || 0,
          usedFallback: false,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      markFailureForFastFailover(model, msg);
      console.warn(
        `[ClaudeMotionArtifact] Claude generation failed on ${model.displayName}:`,
        msg
      );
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

/**
 * Stage 3 (Claude): Iteratively edits an existing Motion Video Artifact HTML from a user instruction.
 */
export async function editClaudeMotionArtifact(params: {
  currentArtifact: ClaudeMotionArtifact;
  editInstruction: string;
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
  const candidates = resolveClaudeMotionCandidates(params.modelId);
  const { currentArtifact } = params;

  for (const model of candidates) {
    try {
      let raw = '';
      const res = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(6144, Math.max(4096, model.maxOutputTokens)),
        maxRetries: 0,
        systemInstruction: `You are Claude, editing an existing self-contained HTML5 Motion Video Artifact.
Apply the user's requested edit cleanly while preserving:
- Exact duration (${currentArtifact.durationInSeconds}s) and viewport (${currentArtifact.width}x${currentArtifact.height})
- The \`window.__motionRender(timeSec)\` deterministic render function and \`motion-seek\` postMessage listener
- Synchronized subtitles
Return ONLY the complete updated HTML document (<!DOCTYPE html> ... </html>).`,
        messages: [
          {
            role: 'user',
            content: `Edit Instruction: "${params.editInstruction.trim()}"\n\nCurrent HTML Artifact:\n${currentArtifact.htmlCode}`,
          },
        ],
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok) => {
          raw += tok;
        },
      });

      const html = extractHtmlDocument(raw || res.fullText);
      if (html) {
        const bridged = ensureMotionBridgeInHtml(
          html,
          currentArtifact.durationInSeconds,
          currentArtifact.width,
          currentArtifact.height
        );
        return {
          artifact: {
            ...currentArtifact,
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
      const msg = err instanceof Error ? err.message : String(err);
      markFailureForFastFailover(model, msg);
      console.warn(
        `[ClaudeMotionArtifact] Claude edit failed on ${model.displayName}:`,
        msg
      );
    }
  }

  return {
    artifact: currentArtifact,
    claudeModelUsed: currentArtifact.claudeModelUsed || 'Studio Motion Fallback',
    inputTokens: 0,
    outputTokens: 0,
    usedFallback: true,
  };
}
