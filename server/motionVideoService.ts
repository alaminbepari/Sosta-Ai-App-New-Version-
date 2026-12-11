import {
  getDefaultThemeForStyle,
  getMotionCanvasDimensions,
  rebalanceSceneDurations,
  type MotionAspectRatio,
  type MotionColorTheme,
  type MotionDurationSec,
  type MotionSceneLayout,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionVisualStyle,
} from '../shared/motionVideo';
import type { ProviderSlug } from '../shared/types';
import { db, getMotionVideoConfig } from './db';
import { isProviderEnvConfigured, routeStreamingCompletion } from './aiRouter';

export interface ResolvedMotionClaudeModel {
  id: string;
  displayName: string;
  modelKey: string;
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  maxOutputTokens: number;
}

const VALID_LAYOUTS = new Set<MotionSceneLayout>([
  'hero-kinetic',
  'split-stat',
  'timeline-flow',
  'feature-grid',
  'callout-finale',
]);

function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val.trim());
}

/**
 * Resolves the active AI model for a given Motion Video stage ('storyboard' | 'renderCode'),
 * honoring the Admin Console selection first, then falling back cleanly to Claude / active models
 * when configured to 'auto' or when fallbackToAutoIfUnavailable is enabled.
 */
export function resolveClaudeMotionModel(
  stage: 'storyboard' | 'renderCode' = 'storyboard'
): ResolvedMotionClaudeModel {
  const adminConfig = getMotionVideoConfig();
  const preferredModelId =
    stage === 'renderCode' ? adminConfig.renderCodeModelId : adminConfig.storyboardModelId;

  const rows = db
    .prepare(
      `SELECT m.id, m.display_name, m.model_key, m.max_output_tokens,
              p.slug AS provider_slug, p.base_url, p.env_key_name
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1`
    )
    .all() as Array<Record<string, unknown>>;

  const mapped = rows.map((r) => ({
    id: String(r.id),
    displayName: String(r.display_name),
    modelKey: String(r.model_key),
    providerSlug: String(r.provider_slug) as ProviderSlug,
    baseUrl: String(r.base_url),
    envKeyName: String(r.env_key_name || ''),
    maxOutputTokens: Math.min(8192, Math.max(2048, Number(r.max_output_tokens) || 4096)),
    configured: isProviderEnvConfigured(String(r.env_key_name || '')),
  }));

  // 1) Honor explicit Admin-configured model for this stage
  if (preferredModelId && preferredModelId !== 'auto') {
    const chosen = mapped.find((m) => m.id === preferredModelId);
    if (chosen && chosen.configured) {
      return {
        id: chosen.id,
        displayName: chosen.displayName,
        modelKey: chosen.modelKey,
        providerSlug: chosen.providerSlug,
        baseUrl: chosen.baseUrl,
        envKeyName: chosen.envKeyName,
        maxOutputTokens: chosen.maxOutputTokens,
      };
    }
    if (!adminConfig.fallbackToAutoIfUnavailable) {
      throw new Error(
        chosen
          ? `The Admin-assigned Motion Video model (${chosen.displayName}) is missing its provider API key (${chosen.envKeyName}).`
          : 'The Admin-assigned Motion Video model is inactive or no longer exists. Update it in Admin Console -> Motion Video.'
      );
    }
  }

  // 2) Auto selection: prefer Claude Sonnet -> Claude Opus -> other Claude -> Gemini -> any configured
  const configured = mapped.filter((m) => m.configured);

  const isClaude = (m: ResolvedMotionClaudeModel) =>
    /claude|anthropic/i.test(`${m.modelKey} ${m.displayName} ${m.providerSlug}`);

  const claudeModels = configured.filter(isClaude);
  if (claudeModels.length > 0) {
    const preferred =
      claudeModels.find((m) => /sonnet/i.test(m.modelKey + m.displayName)) ||
      claudeModels.find((m) => /opus/i.test(m.modelKey + m.displayName)) ||
      claudeModels[0];
    return preferred;
  }

  const geminiFallback = configured.find((m) => m.providerSlug === 'google');
  if (geminiFallback) return geminiFallback;

  if (configured.length > 0) return configured[0];

  if (isProviderEnvConfigured('ANTHROPIC_API_KEY')) {
    return {
      id: 'direct-claude-sonnet',
      displayName: 'Claude Sonnet',
      modelKey: 'claude-3-7-sonnet-latest',
      providerSlug: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      envKeyName: 'ANTHROPIC_API_KEY',
      maxOutputTokens: 6144,
    };
  }

  if (isProviderEnvConfigured('GEMINI_API_KEY')) {
    return {
      id: 'direct-gemini-fallback',
      displayName: 'Gemini Motion Engine',
      modelKey: 'gemini-4-hydrogen',
      providerSlug: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com',
      envKeyName: 'GEMINI_API_KEY',
      maxOutputTokens: 6144,
    };
  }

  throw new Error(
    'No AI model API key is configured on the server. Add ANTHROPIC_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY in Settings -> Secrets.'
  );
}

export function extractJsonObjectFromText(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  // Try direct parse first
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Continue to fenced extraction
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Continue to brace scan
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeStoryboardPayload(params: {
  raw: Record<string, unknown> | null;
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
}): MotionStoryboard {
  const fallbackTheme = getDefaultThemeForStyle(params.visualStyle);
  const rawTheme =
    params.raw && typeof params.raw.colorTheme === 'object' && params.raw.colorTheme
      ? (params.raw.colorTheme as Record<string, unknown>)
      : {};

  const colorTheme: MotionColorTheme = {
    themeName:
      typeof rawTheme.themeName === 'string' && rawTheme.themeName.trim()
        ? rawTheme.themeName.trim().slice(0, 48)
        : fallbackTheme.themeName,
    background: isValidHexColor(rawTheme.background)
      ? rawTheme.background.trim()
      : fallbackTheme.background,
    surface: isValidHexColor(rawTheme.surface) ? rawTheme.surface.trim() : fallbackTheme.surface,
    primary: isValidHexColor(rawTheme.primary) ? rawTheme.primary.trim() : fallbackTheme.primary,
    accent: isValidHexColor(rawTheme.accent) ? rawTheme.accent.trim() : fallbackTheme.accent,
    text: isValidHexColor(rawTheme.text) ? rawTheme.text.trim() : fallbackTheme.text,
    mutedText: isValidHexColor(rawTheme.mutedText)
      ? rawTheme.mutedText.trim()
      : fallbackTheme.mutedText,
  };

  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const parsedScenes: MotionStoryboardScene[] = rawScenes
    .slice(0, 12)
    .map((item, idx) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const layoutRaw = String(obj.layoutStyle || '').trim() as MotionSceneLayout;
      const layoutStyle: MotionSceneLayout = VALID_LAYOUTS.has(layoutRaw)
        ? layoutRaw
        : idx === 0
        ? 'hero-kinetic'
        : idx === rawScenes.length - 1
        ? 'callout-finale'
        : 'split-stat';

      return {
        id:
          typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim().slice(0, 40)
            : `scene-${idx + 1}`,
        sceneNumber: idx + 1,
        durationSec: Math.max(2, Math.min(20, Math.round(Number(obj.durationSec) || 5))),
        title:
          typeof obj.title === 'string' && obj.title.trim()
            ? obj.title.trim().slice(0, 120)
            : `Scene ${idx + 1}`,
        subtitle:
          typeof obj.subtitle === 'string' && obj.subtitle.trim()
            ? obj.subtitle.trim().slice(0, 240)
            : 'Key visual takeaway and narrative focus.',
        visualAnimation:
          typeof obj.visualAnimation === 'string' && obj.visualAnimation.trim()
            ? obj.visualAnimation.trim().slice(0, 320)
            : 'Smooth kinetic typography entrance with subtle geometric accent motion.',
        accentColor: isValidHexColor(obj.accentColor) ? obj.accentColor.trim() : colorTheme.accent,
        layoutStyle,
        metricHighlight:
          typeof obj.metricHighlight === 'string' && obj.metricHighlight.trim()
            ? obj.metricHighlight.trim().slice(0, 28)
            : undefined,
      };
    });

  const safeScenes =
    parsedScenes.length >= 2
      ? parsedScenes
      : [
          {
            id: 'scene-1',
            sceneNumber: 1,
            durationSec: Math.round(params.durationSec * 0.3),
            title: params.topic.trim().slice(0, 68) || 'Introducing the Story',
            subtitle: 'Opening hook designed with clean kinetic typography and geometric energy.',
            visualAnimation: 'Bold title mask reveal with expanding accent underline and ambient glow.',
            accentColor: colorTheme.accent,
            layoutStyle: 'hero-kinetic' as const,
          },
          {
            id: 'scene-2',
            sceneNumber: 2,
            durationSec: Math.round(params.durationSec * 0.4),
            title: 'Core Insights & Impact',
            subtitle: 'Clear breakdown of the key ideas animated step-by-step on screen.',
            visualAnimation: 'Split-screen visual card with animated rising bar metrics and smooth slide transitions.',
            accentColor: colorTheme.primary,
            layoutStyle: 'split-stat' as const,
            metricHighlight: '3x Faster',
          },
          {
            id: 'scene-3',
            sceneNumber: 3,
            durationSec: Math.round(params.durationSec * 0.3),
            title: 'Ready to Take Action',
            subtitle: 'Memorable closing takeaway built for high viewer retention.',
            visualAnimation: 'Centered finale callout with expanding radial rings and clean fade-out.',
            accentColor: colorTheme.accent,
            layoutStyle: 'callout-finale' as const,
          },
        ];

  const balancedScenes = rebalanceSceneDurations(safeScenes, params.durationSec);

  const videoTitle =
    typeof params.raw?.videoTitle === 'string' && params.raw.videoTitle.trim()
      ? params.raw.videoTitle.trim().slice(0, 100)
      : params.topic.trim().slice(0, 72) || 'AI Motion Video';

  const conceptSummary =
    typeof params.raw?.conceptSummary === 'string' && params.raw.conceptSummary.trim()
      ? params.raw.conceptSummary.trim().slice(0, 280)
      : `${params.visualStyle} motion graphics explainer (${params.aspectRatio}, ${params.durationSec}s).`;

  return {
    videoTitle,
    conceptSummary,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    totalDurationSec: params.durationSec,
    colorTheme,
    scenes: balancedScenes,
  };
}

export function extractMotionRenderCode(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '';

  const fenceMatch = trimmed.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  const candidate = (fenceMatch?.[1] || trimmed).trim();

  // Reject unsafe network/DOM escape patterns — fallback renderer will safely take over
  if (/\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie|window\.parent|window\.top|importScripts|eval)\b/.test(candidate)) {
    return '';
  }
  if (!/function\s+renderFrame\s*\(/.test(candidate)) {
    return '';
  }
  return candidate.slice(0, 28_000);
}

async function runClaudeMotionPrompt(params: {
  stage: 'storyboard' | 'renderCode';
  systemInstruction: string;
  userPrompt: string;
  maxOutputTokens?: number;
  signal: AbortSignal;
}): Promise<{ text: string; modelDisplayName: string }> {
  const model = resolveClaudeMotionModel(params.stage);
  const result = await routeStreamingCompletion({
    providerSlug: model.providerSlug,
    baseUrl: model.baseUrl,
    envKeyName: model.envKeyName,
    modelKey: model.modelKey,
    messages: [{ role: 'user', content: params.userPrompt }],
    systemInstruction: params.systemInstruction,
    maxOutputTokens: Math.min(model.maxOutputTokens, params.maxOutputTokens ?? 4096),
    maxRetries: 1,
    signal: params.signal,
    onChunk: () => {
      // Buffered structured output
    },
  });
  return {
    text: result.fullText,
    modelDisplayName: model.displayName,
  };
}

export async function generateMotionStoryboard(params: {
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  signal: AbortSignal;
}): Promise<{ storyboard: MotionStoryboard; modelDisplayName: string }> {
  const sceneCountHint =
    params.durationSec === 15
      ? '3 to 4'
      : params.durationSec === 30
      ? '4 to 6'
      : params.durationSec === 45
      ? '6 to 8'
      : '8 to 10';
  const systemInstruction = `You are a world-class Motion Graphics Director & Creative Technologist.
Return ONLY valid JSON (no prose, no markdown outside JSON) matching this exact schema:
{
  "videoTitle": "Short punchy title",
  "conceptSummary": "1-2 sentence creative direction summary",
  "colorTheme": {
    "themeName": "Creative palette name",
    "background": "#HEX",
    "surface": "#HEX",
    "primary": "#HEX",
    "accent": "#HEX",
    "text": "#HEX",
    "mutedText": "#HEX"
  },
  "scenes": [
    {
      "id": "scene-1",
      "sceneNumber": 1,
      "durationSec": 5,
      "title": "Crisp 3-7 word headline in the user's language",
      "subtitle": "Concise 8-18 word supporting line in the user's language",
      "visualAnimation": "Concrete motion graphics choreography (kinetic typography, geometric transitions, icons, charts, particle sweeps)",
      "accentColor": "#HEX",
      "layoutStyle": "hero-kinetic | split-stat | timeline-flow | feature-grid | callout-finale",
      "metricHighlight": "Optional short metric like 98% or 3.5x (or omit if not relevant)"
    }
  ]
}
RULES:
- Match the user's input language naturally (e.g., Bangla, Banglish, or English) for titles and subtitles.
- Create ${sceneCountHint} cohesive scenes whose durationSec values sum EXACTLY to ${params.durationSec}.
- Tailor palette & visualAnimation authentically to the "${params.visualStyle}" style and "${params.aspectRatio}" frame.`;

  const userPrompt = `Create a professional scene-by-scene motion graphics storyboard:
- Topic / Information: ${params.topic}
- Visual Style: ${params.visualStyle}
- Aspect Ratio: ${params.aspectRatio}
- Total Duration: ${params.durationSec} seconds`;

  const { text, modelDisplayName } = await runClaudeMotionPrompt({
    stage: 'storyboard',
    systemInstruction,
    userPrompt,
    maxOutputTokens: 3200,
    signal: params.signal,
  });

  const parsed = extractJsonObjectFromText(text);
  const storyboard = normalizeStoryboardPayload({
    raw: parsed,
    topic: params.topic,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
  });

  return { storyboard, modelDisplayName };
}

export async function reviseMotionStoryboard(params: {
  currentStoryboard: MotionStoryboard;
  revisionPrompt: string;
  signal: AbortSignal;
}): Promise<{ storyboard: MotionStoryboard; modelDisplayName: string }> {
  const systemInstruction = `You are a Motion Graphics Director revising an existing storyboard based on user feedback.
Return ONLY valid JSON matching the exact same storyboard schema (videoTitle, conceptSummary, colorTheme, scenes[]).
Keep totalDurationSec equal to ${params.currentStoryboard.totalDurationSec}, aspectRatio "${params.currentStoryboard.aspectRatio}", and visualStyle "${params.currentStoryboard.visualStyle}" unless the user explicitly asks to change palette/mood. Preserve the user's preferred language.`;

  const userPrompt = `Current Storyboard JSON:
${JSON.stringify(params.currentStoryboard, null, 2)}

User Revision Request:
${params.revisionPrompt}

Apply the requested changes cleanly and return the updated full storyboard JSON.`;

  const { text, modelDisplayName } = await runClaudeMotionPrompt({
    stage: 'storyboard',
    systemInstruction,
    userPrompt,
    maxOutputTokens: 3200,
    signal: params.signal,
  });

  const parsed = extractJsonObjectFromText(text);
  const storyboard = normalizeStoryboardPayload({
    raw: parsed,
    topic: params.currentStoryboard.videoTitle,
    visualStyle: params.currentStoryboard.visualStyle,
    aspectRatio: params.currentStoryboard.aspectRatio,
    durationSec: params.currentStoryboard.totalDurationSec,
  });

  return { storyboard, modelDisplayName };
}

export async function generateMotionCanvasCode(params: {
  storyboard: MotionStoryboard;
  signal: AbortSignal;
}): Promise<{ renderCode: string; modelDisplayName: string; usedFallbackTemplate: boolean }> {
  const { width, height } = getMotionCanvasDimensions(params.storyboard.aspectRatio);

  const systemInstruction = `You are an elite Creative Coder specializing in broadcast-grade HTML5 Canvas 2D motion graphics (GSAP-style choreography).
Write ONLY a single JavaScript function named \`renderFrame(ctx, state)\` inside a \`\`\`javascript code block.

Runtime contract (already provided in scope):
- \`state\` contains:
  - \`time\` (seconds from 0..duration), \`duration\`, \`progress\` (0..1)
  - \`width\` (${width}), \`height\` (${height})
  - \`scene\` ({ sceneNumber, durationSec, title, subtitle, visualAnimation, accentColor, layoutStyle, metricHighlight })
  - \`sceneIndex\`, \`sceneCount\`, \`localTime\`, \`localProgress\` (0..1 within current scene)
  - \`theme\` ({ background, surface, primary, accent, text, mutedText })
  - \`storyboard\` (full approved storyboard)
  - \`helpers\`:
    - \`clamp(v, min, max)\`, \`lerp(a, b, t)\`, \`smoothstep(e0, e1, x)\`
    - \`ease.power2Out(t)\`, \`ease.power3Out(t)\`, \`ease.power3InOut(t)\`, \`ease.expoOut(t)\`, \`ease.backOut(t)\`, \`ease.elasticOut(t)\`
    - \`hexToRgba(hex, alpha)\`
    - \`drawRoundedRect(ctx, x, y, w, h, radius)\`
    - \`wrapLines(ctx, text, maxWidth)\` -> string[]

CRITICAL QUALITY & SAFETY RULES:
1. Render EVERY frame deterministically from \`state\` (no timers, no requestAnimationFrame, no global mutation, no network calls, no DOM access).
2. Always render the EXACT \`state.scene.title\`, \`state.scene.subtitle\`, and \`state.scene.metricHighlight\` (when present) cleanly wrapped inside safe margins so text NEVER clips off-canvas on ${width}x${height} (${params.storyboard.aspectRatio}).
3. Deliver genuine "${params.storyboard.visualStyle}" studio-level visual choreography:
   - Smooth staggered typography reveals (translateY + opacity + clip/mask)
   - Distinct animated vector graphics per scene \`layoutStyle\` (animated bar/ring charts for split-stat/Infographic, connected glowing nodes & grids for Tech Explainer, kinetic diagonal bands & bold headline splits for Kinetic Typography, luminous neon vector strokes & orbital particles for Dark Neon, dramatic radial burst for callout-finale)
   - Crisp scene crossfade/wipe transitions at start (localProgress 0..0.18) and exit (localProgress 0.86..1.0)
   - Subtle scene counter and bottom progress hairline.
4. Keep code concise, bug-free, and under 220 lines.`;

  const userPrompt = `Generate the \`renderFrame(ctx, state)\` HTML5 Canvas motion graphics animation code for this approved storyboard:
${JSON.stringify(params.storyboard, null, 2)}`;

  const { text, modelDisplayName } = await runClaudeMotionPrompt({
    stage: 'renderCode',
    systemInstruction,
    userPrompt,
    maxOutputTokens: 4200,
    signal: params.signal,
  });

  const extracted = extractMotionRenderCode(text);
  return {
    renderCode: extracted,
    modelDisplayName,
    usedFallbackTemplate: !extracted,
  };
}
