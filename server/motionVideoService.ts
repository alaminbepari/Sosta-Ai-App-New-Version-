import { createHash } from 'node:crypto';
import {
  filterValidMotionFootageFrames,
  filterValidMotionReferenceImages,
  getDefaultThemeForStyle,
  getMotionCanvasDimensions,
  isValidMotionReferenceImageDataUrl,
  rebalanceSceneDurations,
  rebalanceScriptDurations,
  VALID_MOTION_CAMERAS,
  VALID_MOTION_TRANSITIONS,
  VALID_MOTION_VOICES,
  type MotionAspectRatio,
  type MotionCameraStyle,
  type MotionChartPoint,
  type MotionColorTheme,
  type MotionDimensionMode,
  type MotionDurationSec,
  type MotionProduceResult,
  type MotionSceneLayout,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionTransitionStyle,
  type MotionVisualStyle,
  type MotionVoiceEmotion,
  type MotionVoiceName,
  type MotionVoiceoverScene,
  type MotionVoiceoverScript,
} from '../shared/motionVideo';
import type { AttachmentPayload, ProviderSlug } from '../shared/types';
import { db, getMotionVideoConfig } from './db';
import {
  isProviderEnvConfigured,
  resolveProviderApiKey,
  routeStreamingCompletion,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
} from './aiRouter';

export type MotionPipelineStage = 'script' | 'storyboard' | 'renderCode';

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
 * Wraps raw 24kHz 16-bit mono PCM (returned by Gemini TTS) into a valid RIFF/WAV buffer,
 * or inspects an existing WAV header, and computes the exact audio duration in seconds.
 */
export function ensureWavBufferAndDuration(base64Audio: string): {
  wavBase64: string;
  durationSec: number;
} {
  const buf = Buffer.from((base64Audio || '').trim(), 'base64');
  if (buf.length < 16) {
    return { wavBase64: base64Audio, durationSec: 2.0 };
  }

  const isRiffWave =
    buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';

  if (isRiffWave) {
    let byteRate = 48000; // 24000 Hz * 1ch * 2 bytes fallback
    let dataSize = Math.max(0, buf.length - 44);
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString('ascii', offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      if (chunkId === 'fmt ' && offset + 8 + 12 <= buf.length) {
        const parsedRate = buf.readUInt32LE(offset + 16);
        if (parsedRate > 0) byteRate = parsedRate;
      } else if (chunkId === 'data') {
        dataSize = Math.min(chunkSize, buf.length - (offset + 8));
        break;
      }
      const next = offset + 8 + chunkSize + (chunkSize % 2);
      if (next <= offset) break;
      offset = next;
    }
    const durationSec = Math.max(0.6, Number((dataSize / Math.max(1, byteRate)).toFixed(2)));
    return { wavBase64: buf.toString('base64'), durationSec };
  }

  // Raw PCM 16-bit signed LE, 24kHz, mono -> prepend 44-byte RIFF/WAVE header
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = buf.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format = 1
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  const wavBuffer = Buffer.concat([header, buf]);
  const durationSec = Math.max(0.6, Number((dataSize / byteRate).toFixed(2)));
  return { wavBase64: wavBuffer.toString('base64'), durationSec };
}

function normalizeReferenceImagesInput(
  referenceImages?: string[],
  singleLegacy?: string
): string[] {
  const combined: string[] = [];
  if (Array.isArray(referenceImages)) {
    combined.push(...filterValidMotionReferenceImages(referenceImages));
  }
  if (combined.length === 0 && singleLegacy && isValidMotionReferenceImageDataUrl(singleLegacy)) {
    combined.push(singleLegacy);
  }
  return combined.slice(0, 5);
}

function parseFootageFrameAttachments(footageFrames?: string[]): AttachmentPayload[] {
  const validUrls = filterValidMotionFootageFrames(footageFrames);
  const attachments: AttachmentPayload[] = [];
  validUrls.forEach((dataUrl, idx) => {
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return;
    const mimeType = match[1];
    const dataBase64 = match[2];
    attachments.push({
      id: `motion-footage-frame-${idx + 1}`,
      name: `video-footage-frame-${idx + 1}.${mimeType.split('/')[1] || 'jpg'}`,
      kind: 'image',
      mimeType,
      sizeBytes: Math.floor((dataBase64.length * 3) / 4),
      dataBase64,
    });
  });
  return attachments;
}

function getSceneCountHint(durationSec: MotionDurationSec): string {
  if (durationSec <= 15) return '3 to 4';
  if (durationSec <= 30) return '4 to 6';
  if (durationSec <= 45) return '6 to 8';
  if (durationSec <= 60) return '8 to 10';
  if (durationSec <= 90) return '10 to 14';
  return '12 to 18';
}

function parseReferenceImageAttachments(
  referenceImages?: string[],
  singleLegacy?: string
): AttachmentPayload[] {
  const validUrls = normalizeReferenceImagesInput(referenceImages, singleLegacy);
  const attachments: AttachmentPayload[] = [];
  validUrls.forEach((dataUrl, idx) => {
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return;
    const mimeType = match[1];
    const dataBase64 = match[2];
    attachments.push({
      id: `motion-reference-image-${idx + 1}`,
      name: `reference-${idx + 1}.${mimeType.split('/')[1] || 'png'}`,
      kind: 'image',
      mimeType,
      sizeBytes: Math.floor((dataBase64.length * 3) / 4),
      dataBase64,
    });
  });
  return attachments;
}

const FREEMODEL_BASE_URL = 'https://freemodel.in/v1';

const NON_TEXT_MOTION_MODEL_RE =
  /\b(image|imagen|dall-?e|flux|midjourney|stable-diffusion|sdxl|video|veo|sora|kling|runway|luma|pika|tts|whisper|transcribe|embedding|embed|rerank|moderation|audio-only)\b/i;

function isMotionTextCapableModel(m: { modelKey: string; displayName: string }): boolean {
  return !NON_TEXT_MOTION_MODEL_RE.test(`${m.modelKey} ${m.displayName}`);
}

const FREEMODEL_FREE_TIER_ORDER = [
  'claude-haiku-5.5',
  'gpt-6.2-astra',
  'glm-5.3-flash',
  'deepseek-v4.1-flash-1017',
  'grok-4.7',
] as const;

const FREEMODEL_AUTO_SKIP_RE = /^(claude-sonnet-5|claude-sonnet-5-5|claude-opus-5-5|gpt-6-luna)$/i;

function buildDirectEnvMotionModels(stage: MotionPipelineStage): ResolvedMotionClaudeModel[] {
  const direct: ResolvedMotionClaudeModel[] = [];

  if (isProviderEnvConfigured('OPENROUTER_API_KEY')) {
    const orGpt: ResolvedMotionClaudeModel = {
      id: 'direct-openrouter-gpt',
      displayName: 'GPT-4o Mini (OpenRouter)',
      modelKey: 'openai/gpt-4o-mini',
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      maxOutputTokens: 4096,
    };
    const orClaude: ResolvedMotionClaudeModel = {
      id: 'direct-openrouter-claude',
      displayName: 'Claude Haiku 5.5 (OpenRouter)',
      modelKey: 'anthropic/claude-haiku-5.5',
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      maxOutputTokens: 6144,
    };
    if (stage === 'script') {
      direct.push(orGpt, orClaude);
    } else {
      direct.push(orClaude, orGpt);
    }
  }

  return direct;
}

function pickBestModelInGroup(
  group: ResolvedMotionClaudeModel[],
  stage: MotionPipelineStage
): ResolvedMotionClaudeModel | undefined {
  if (group.length === 0) return undefined;
  const isGpt = (m: ResolvedMotionClaudeModel) =>
    /openai|gpt-?4o|gpt-?4\.1|gpt-?5|gpt-?6|chatgpt/i.test(
      `${m.modelKey} ${m.displayName} ${m.providerSlug}`
    );
  const isClaude = (m: ResolvedMotionClaudeModel) =>
    /claude|anthropic/i.test(`${m.modelKey} ${m.displayName} ${m.providerSlug}`);

  // On FreeModel, prefer verified fast free-tier models (avoid paid-only 403 models and slow endpoints)
  if (group[0].providerSlug === 'freemodel') {
    for (const preferredKey of FREEMODEL_FREE_TIER_ORDER) {
      const match = group.find((m) => m.modelKey.toLowerCase() === preferredKey);
      if (match) return match;
    }
    return group.find((m) => !FREEMODEL_AUTO_SKIP_RE.test(m.modelKey)) || undefined;
  }

  if (stage === 'script') {
    const gpt = group.filter(isGpt);
    if (gpt.length > 0) {
      return (
        gpt.find(
          (m) =>
            /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`) &&
            !/mini|nano|pro/i.test(m.modelKey)
        ) ||
        gpt.find((m) => /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`)) ||
        gpt[0]
      );
    }
    const claude = group.filter(isClaude);
    if (claude.length > 0) {
      return claude.find((m) => /sonnet/i.test(m.modelKey + m.displayName)) || claude[0];
    }
    return group[0];
  }

  const claude = group.filter(isClaude);
  if (claude.length > 0) {
    return (
      claude.find((m) => /sonnet/i.test(m.modelKey + m.displayName)) ||
      claude.find((m) => /opus/i.test(m.modelKey + m.displayName)) ||
      claude[0]
    );
  }
  const gpt = group.filter(isGpt);
  if (gpt.length > 0) {
    return gpt.find((m) => /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`)) || gpt[0];
  }
  return group[0];
}

/**
 * Resolves a provider-diverse, ranked, deduplicated list of configured AI models for a Motion Video
 * stage so ANY configured provider (FreeModel, OpenRouter, OpenAI, Anthropic, Gemini,
 * or any custom OpenAI-compatible provider) works smoothly and
 * automatically fails over to another provider if one fails.
 */
export async function resolveMotionModelCandidatesForStage(
  stage: MotionPipelineStage = 'storyboard'
): Promise<ResolvedMotionClaudeModel[]> {
  const adminConfig = await getMotionVideoConfig();
  const preferredModelId =
    stage === 'script'
      ? adminConfig.scriptModelId
      : stage === 'renderCode'
      ? adminConfig.renderCodeModelId
      : adminConfig.storyboardModelId;

  const rows = await db
    .prepare(
      `SELECT m.id, m.display_name, m.model_key, m.max_output_tokens,
              p.slug AS provider_slug, p.base_url, p.env_key_name
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1`
    )
    .all() as Array<Record<string, unknown>>;

  const mapped = rows
    .map((r) => ({
      id: String(r.id),
      displayName: String(r.display_name),
      modelKey: String(r.model_key),
      providerSlug: String(r.provider_slug) as ProviderSlug,
      baseUrl: String(r.base_url),
      envKeyName: String(r.env_key_name || ''),
      maxOutputTokens: Math.min(8192, Math.max(2048, Number(r.max_output_tokens) || 4096)),
      configured: isProviderEnvConfigured(String(r.env_key_name || '')),
    }))
    .filter((m) => isMotionTextCapableModel(m));

  const candidates: ResolvedMotionClaudeModel[] = [];
  const seen = new Set<string>();
  const addCandidate = (m: ResolvedMotionClaudeModel | undefined) => {
    if (!m) return;
    const key = `${m.providerSlug}:${m.baseUrl.toLowerCase()}:${m.modelKey.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      id: m.id,
      displayName: m.displayName,
      modelKey: m.modelKey,
      providerSlug: m.providerSlug,
      baseUrl: m.baseUrl,
      envKeyName: m.envKeyName,
      maxOutputTokens: m.maxOutputTokens,
    });
  };

  // 1) Honor explicit Admin-configured model for this stage
  if (preferredModelId && preferredModelId !== 'auto') {
    const chosen = mapped.find((m) => m.id === preferredModelId);
    if (chosen && chosen.configured) {
      addCandidate(chosen);
      if (!adminConfig.fallbackToAutoIfUnavailable) {
        return candidates;
      }
    } else if (!adminConfig.fallbackToAutoIfUnavailable) {
      throw new Error(
        chosen
          ? `The Admin-assigned Motion Video model (${chosen.displayName}) is missing its provider API key (${chosen.envKeyName}).`
          : 'The Admin-assigned Motion Video model is inactive or no longer exists. Update it in Admin Console -> Motion Video.'
      );
    }
  }

  const configured = mapped.filter((m) => m.configured);

  // 2) Provider-diverse selection: group configured DB models by provider (slug + baseUrl)
  // and take the best 1 model from EACH distinct provider first so no single failing provider
  // can crowd out other working providers (e.g. OpenRouter vs FreeModel vs Gemini vs Custom).
  const byProvider = new Map<string, ResolvedMotionClaudeModel[]>();
  for (const m of configured) {
    const providerKey = `${m.providerSlug}:${m.baseUrl.toLowerCase()}`;
    const list = byProvider.get(providerKey) || [];
    list.push(m);
    byProvider.set(providerKey, list);
  }

  const providerGroups = Array.from(byProvider.values());
  const providerPriority = (slug: ProviderSlug): number => {
    if (slug === 'freemodel') return 1;
    if (slug === 'openrouter') return 2;
    if (slug === 'anthropic') return stage === 'script' ? 4 : 3;
    if (slug === 'openai') return stage === 'script' ? 3 : 4;
    if (slug === 'google') return 5;
    return 6; // custom & other third-party OpenAI-compatible providers
  };
  providerGroups.sort((a, b) => providerPriority(a[0].providerSlug) - providerPriority(b[0].providerSlug));

  // Round 1: top pick from EVERY active configured DB provider
  for (const group of providerGroups) {
    addCandidate(pickBestModelInGroup(group, stage));
  }

  // Round 2: direct env-configured provider fallbacks (covers FreeModel, OpenRouter, OpenAI,
  // Anthropic, Gemini even when not seeded in ai_models)
  const directEnvModels = buildDirectEnvMotionModels(stage);
  const directByProvider = new Map<string, ResolvedMotionClaudeModel[]>();
  for (const m of directEnvModels) {
    const pKey = `${m.providerSlug}:${m.baseUrl.toLowerCase()}`;
    const list = directByProvider.get(pKey) || [];
    list.push(m);
    directByProvider.set(pKey, list);
  }
  for (const group of directByProvider.values()) {
    addCandidate(group[0]);
  }

  // Round 3: secondary backup models from DB providers & direct env fallbacks
  for (const group of providerGroups) {
    const isFreeModelGroup = group[0]?.providerSlug === 'freemodel';
    let secondary: ResolvedMotionClaudeModel | undefined;
    if (isFreeModelGroup) {
      for (const preferredKey of FREEMODEL_FREE_TIER_ORDER) {
        const candidate = group.find(
          (m) =>
            m.modelKey.toLowerCase() === preferredKey &&
            !seen.has(`${m.providerSlug}:${m.baseUrl.toLowerCase()}:${m.modelKey.toLowerCase()}`)
        );
        if (candidate) {
          secondary = candidate;
          break;
        }
      }
    }
    if (!secondary) {
      secondary = group.find(
        (m) =>
          (!isFreeModelGroup || !FREEMODEL_AUTO_SKIP_RE.test(m.modelKey)) &&
          !seen.has(`${m.providerSlug}:${m.baseUrl.toLowerCase()}:${m.modelKey.toLowerCase()}`)
      );
    }
    addCandidate(secondary);
  }
  for (const m of directEnvModels) {
    addCandidate(m);
  }

  if (candidates.length === 0) {
    throw new Error(
      'OPENROUTER_API_KEY is not configured on the server. Add OPENROUTER_API_KEY in Settings -> Secrets.'
    );
  }

  return candidates.slice(0, 8);
}

/**
 * Resolves the active AI model for a given Motion Video stage:
 * - 'script': defaults to best configured GPT model (honoring Admin selection first)
 * - 'storyboard' | 'renderCode': defaults to best configured Claude model (honoring Admin selection first)
 */
export async function resolveMotionModelForStage(
  stage: MotionPipelineStage = 'storyboard'
): Promise<ResolvedMotionClaudeModel> {
  return (await resolveMotionModelCandidatesForStage(stage))[0];
}

/** Backward-compatible alias */
export async function resolveClaudeMotionModel(
  stage: MotionPipelineStage = 'storyboard'
): Promise<ResolvedMotionClaudeModel> {
  return await resolveMotionModelForStage(stage);
}

export function extractJsonObjectFromText(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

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

export function normalizeVoiceoverScriptPayload(params: {
  raw: Record<string, unknown> | null;
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  voiceName: MotionVoiceName;
  includeVoiceover: boolean;
}): MotionVoiceoverScript {
  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const parsedScenes: MotionVoiceoverScene[] = rawScenes.slice(0, 20).map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 40)
          : `scene-${idx + 1}`,
      sceneNumber: idx + 1,
      estimatedDurationSec: Math.max(
        2,
        Math.min(20, Math.round(Number(obj.estimatedDurationSec ?? obj.durationSec) || 5))
      ),
      voiceoverText:
        typeof obj.voiceoverText === 'string' && obj.voiceoverText.trim()
          ? obj.voiceoverText.trim().slice(0, 500)
          : `Scene ${idx + 1}: Highlight the core message clearly.`,
      visualCue:
        typeof obj.visualCue === 'string' && obj.visualCue.trim()
          ? obj.visualCue.trim().slice(0, 280)
          : 'Smooth kinetic typography entrance with clean geometric motion.',
    };
  });

  const safeScenes: MotionVoiceoverScene[] =
    parsedScenes.length >= 2
      ? parsedScenes
      : [
          {
            id: 'scene-1',
            sceneNumber: 1,
            estimatedDurationSec: Math.round(params.durationSec * 0.3),
            voiceoverText: `${params.topic.trim().slice(0, 120)} — let's explore what makes it stand out.`,
            visualCue: 'Bold opening title reveal with subtle accent line sweep and ambient glow.',
          },
          {
            id: 'scene-2',
            sceneNumber: 2,
            estimatedDurationSec: Math.round(params.durationSec * 0.4),
            voiceoverText:
              'Every detail is designed for speed, clarity, and effortless real-world impact.',
            visualCue: 'Dynamic split-screen motion card with animated metrics and visual emphasis.',
          },
          {
            id: 'scene-3',
            sceneNumber: 3,
            estimatedDurationSec: Math.round(params.durationSec * 0.3),
            voiceoverText: 'Start today and experience the difference for yourself.',
            visualCue: 'Clean finale lockup with expanding radial pulse and memorable callout.',
          },
        ];

  const balancedScenes = rebalanceScriptDurations(safeScenes, params.durationSec);
  const safeVoice: MotionVoiceName = VALID_MOTION_VOICES.has(params.voiceName)
    ? params.voiceName
    : 'Kore';

  return {
    videoTitle:
      typeof params.raw?.videoTitle === 'string' && params.raw.videoTitle.trim()
        ? params.raw.videoTitle.trim().slice(0, 100)
        : params.topic.trim().slice(0, 72) || 'AI Motion Video',
    conceptSummary:
      typeof params.raw?.conceptSummary === 'string' && params.raw.conceptSummary.trim()
        ? params.raw.conceptSummary.trim().slice(0, 280)
        : `${params.visualStyle} motion explainer (${params.aspectRatio}, ${params.durationSec}s).`,
    narrationLanguage:
      typeof params.raw?.narrationLanguage === 'string' && params.raw.narrationLanguage.trim()
        ? params.raw.narrationLanguage.trim().slice(0, 40)
        : 'Auto',
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    totalDurationSec: params.durationSec,
    voiceName: safeVoice,
    includeVoiceover: params.includeVoiceover,
    scenes: balancedScenes,
  };
}

export function normalizeStoryboardPayload(params: {
  raw: Record<string, unknown> | null;
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: number;
  preserveExactSceneDurations?: boolean;
  motionDimension?: MotionDimensionMode;
  showCaptions?: boolean;
  depthIntensity?: number;
  voiceName?: MotionVoiceName;
  includeVoiceover?: boolean;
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

  const rawDim = String(params.raw?.motionDimension || params.motionDimension || '').trim();
  const motionDimension: MotionDimensionMode =
    rawDim === '2D' || rawDim === '2.5D'
      ? rawDim
      : params.motionDimension ?? '2.5D';

  const depthIntensity =
    typeof params.depthIntensity === 'number' && Number.isFinite(params.depthIntensity)
      ? Math.max(0, Math.min(1, Number(params.depthIntensity.toFixed(2))))
      : motionDimension === '2.5D'
      ? 0.85
      : 0;

  const showCaptions =
    typeof params.showCaptions === 'boolean'
      ? params.showCaptions
      : typeof params.raw?.showCaptions === 'boolean'
      ? params.raw.showCaptions
      : true;

  const defaultCameras: MotionCameraStyle[] =
    motionDimension === '2.5D'
      ? ['orbit-tilt', 'zoom-in', 'pan-right', 'zoom-out', 'orbit-tilt']
      : ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-in'];
  const defaultTransitions: MotionTransitionStyle[] =
    motionDimension === '2.5D'
      ? ['zoom-blur', 'flip-3d', 'slide', 'wipe', 'zoom-blur']
      : ['fade', 'slide', 'wipe', 'fade', 'slide'];

  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const parsedScenes: MotionStoryboardScene[] = rawScenes.slice(0, 20).map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const layoutRaw = String(obj.layoutStyle || '').trim() as MotionSceneLayout;
    const layoutStyle: MotionSceneLayout = VALID_LAYOUTS.has(layoutRaw)
      ? layoutRaw
      : idx === 0
      ? 'hero-kinetic'
      : idx === rawScenes.length - 1
      ? 'callout-finale'
      : 'split-stat';

    const rawDur = Number(obj.durationSec);
    const cleanDur = Number.isFinite(rawDur)
      ? Math.max(1.5, Math.min(30, Number(rawDur.toFixed(2))))
      : 5;

    const camRaw = String(obj.cameraMotion || '').trim() as MotionCameraStyle;
    const cameraMotion: MotionCameraStyle = VALID_MOTION_CAMERAS.has(camRaw)
      ? camRaw
      : defaultCameras[idx % defaultCameras.length];

    const transRaw = String(obj.transitionStyle || '').trim() as MotionTransitionStyle;
    const transitionStyle: MotionTransitionStyle = VALID_MOTION_TRANSITIONS.has(transRaw)
      ? transRaw
      : defaultTransitions[idx % defaultTransitions.length];

    const bulletPoints = Array.isArray(obj.bulletPoints)
      ? (obj.bulletPoints as unknown[])
          .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
          .map((b) => b.trim().slice(0, 80))
          .slice(0, 4)
      : undefined;

    const chartValues: MotionChartPoint[] | undefined = Array.isArray(obj.chartValues)
      ? (obj.chartValues as unknown[])
          .map((pt) => {
            if (!pt || typeof pt !== 'object') return null;
            const rec = pt as Record<string, unknown>;
            const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 14) : '';
            const val = Number(rec.value);
            if (!label || !Number.isFinite(val)) return null;
            return { label, value: Math.max(1, Math.min(10000, Number(val.toFixed(1)))) };
          })
          .filter((x): x is MotionChartPoint => Boolean(x))
          .slice(0, 6)
      : undefined;

    return {
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 40)
          : `scene-${idx + 1}`,
      sceneNumber: idx + 1,
      durationSec: cleanDur,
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
      badgeLabel:
        typeof obj.badgeLabel === 'string' && obj.badgeLabel.trim()
          ? obj.badgeLabel.trim().slice(0, 42)
          : undefined,
      bulletPoints: bulletPoints && bulletPoints.length > 0 ? bulletPoints : undefined,
      chartValues: chartValues && chartValues.length >= 2 ? chartValues : undefined,
      cameraMotion,
      transitionStyle,
      depthIntensity:
        typeof obj.depthIntensity === 'number' && Number.isFinite(obj.depthIntensity)
          ? Math.max(0, Math.min(1, Number(obj.depthIntensity.toFixed(2))))
          : undefined,
      voiceoverText:
        typeof obj.voiceoverText === 'string' && obj.voiceoverText.trim()
          ? obj.voiceoverText.trim().slice(0, 500)
          : undefined,
    };
  });

  const safeScenes =
    parsedScenes.length >= 2
      ? parsedScenes
      : buildResilientScenesFromText({
          topic: params.topic,
          durationSec: params.durationSec,
          colorTheme,
          motionDimension,
        });

  const finalScenes = params.preserveExactSceneDurations
    ? safeScenes.map((s, idx) => ({ ...s, sceneNumber: idx + 1 }))
    : rebalanceSceneDurations(safeScenes, params.durationSec);

  const computedTotal = params.preserveExactSceneDurations
    ? Number(finalScenes.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2))
    : params.durationSec;

  const videoTitle =
    typeof params.raw?.videoTitle === 'string' && params.raw.videoTitle.trim()
      ? params.raw.videoTitle.trim().slice(0, 100)
      : params.topic.trim().slice(0, 72) || 'AI Motion Video';

  const conceptSummary =
    typeof params.raw?.conceptSummary === 'string' && params.raw.conceptSummary.trim()
      ? params.raw.conceptSummary.trim().slice(0, 280)
      : `${params.visualStyle} (${motionDimension}) motion graphics explainer (${params.aspectRatio}, ${computedTotal}s).`;

  return {
    videoTitle,
    conceptSummary,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    totalDurationSec: computedTotal,
    motionDimension,
    depthIntensity,
    showCaptions,
    voiceName: params.voiceName,
    includeVoiceover: params.includeVoiceover,
    colorTheme,
    scenes: finalScenes,
  };
}

export function extractMotionRenderCode(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '';

  const fenceMatch = trimmed.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  const candidate = (fenceMatch?.[1] || trimmed).trim();

  // Reject unsafe network/DOM escape patterns — fallback renderer will safely take over
  if (
    /\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie|window\.parent|window\.top|importScripts|eval)\b/.test(
      candidate
    )
  ) {
    return '';
  }
  if (!/function\s+renderFrame\s*\(/.test(candidate)) {
    return '';
  }
  return candidate.slice(0, 30_000);
}

function splitTextIntoMotionBeats(rawText: string, desiredCount: number): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  // Split cleanly on English punctuation (. ! ?), Bangla Dari (।), semicolons, em-dashes, or newlines
  const rawSegments = cleaned
    .split(/(?<=[.!?।])\s+|\s+[—–]\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  let beats = rawSegments;
  if (beats.length < 3) {
    const clauseSplit = cleaned
      .split(/(?<=[.!?।,;])\s+|\s+[—–]\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4);
    if (clauseSplit.length >= 2) {
      beats = clauseSplit;
    }
  }

  if (beats.length < 3) {
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length >= 9) {
      const target = Math.min(desiredCount, Math.max(3, Math.ceil(words.length / 8)));
      const chunkSize = Math.ceil(words.length / target);
      beats = [];
      for (let i = 0; i < words.length; i += chunkSize) {
        const chunk = words.slice(i, i + chunkSize).join(' ').trim();
        if (chunk) beats.push(chunk);
      }
    }
  }

  // Merge excess beats into desiredCount balanced segments
  while (beats.length > desiredCount) {
    let minIdx = 0;
    let minLen = Number.POSITIVE_INFINITY;
    for (let i = 0; i < beats.length - 1; i++) {
      const combined = beats[i].length + beats[i + 1].length;
      if (combined < minLen) {
        minLen = combined;
        minIdx = i;
      }
    }
    beats.splice(minIdx, 2, `${beats[minIdx]} ${beats[minIdx + 1]}`);
  }

  return beats;
}

function buildHeadlineFromBeat(beat: string, fallback: string): string {
  const cleaned = beat.replace(/^[—–\-•\s]+/, '').replace(/[.!?।,;]+$/, '').trim();
  if (!cleaned) return fallback;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 6) return cleaned.slice(0, 68);
  return words.slice(0, 6).join(' ').slice(0, 68);
}

function extractMetricFromBeat(beat: string): string | undefined {
  const match = beat.match(
    /\b(\d+(?:[.,]\d+)?\s?(?:%|x|X|K|M|B|\+|ms|s|hrs?|hours?|mins?)|three times|two times|ten times|তিন গুণ|দ্বিগুণ)\b/i
  );
  return match?.[1]?.trim().slice(0, 20);
}

function buildResilientScenesFromText(params: {
  topic: string;
  durationSec: number;
  colorTheme: MotionColorTheme;
  motionDimension?: MotionDimensionMode;
}): MotionStoryboardScene[] {
  const is25D = (params.motionDimension ?? '2.5D') === '2.5D';
  const targetCount = params.durationSec <= 15 ? 3 : params.durationSec <= 30 ? 4 : 6;
  const beats = splitTextIntoMotionBeats(params.topic, targetCount);

  if (beats.length < 2) {
    return [
      {
        id: 'scene-1',
        sceneNumber: 1,
        durationSec: Math.round(params.durationSec * 0.34),
        title: buildHeadlineFromBeat(params.topic, 'Introducing the Story'),
        subtitle: params.topic.trim().slice(0, 140) || 'Opening kinetic showcase.',
        voiceoverText: params.topic.trim().slice(0, 320) || 'Welcome to our story.',
        visualAnimation:
          '2.5D perspective headline mask reveal with glowing accent underline and depth parallax.',
        accentColor: params.colorTheme.accent,
        layoutStyle: 'hero-kinetic',
        metricHighlight: extractMetricFromBeat(params.topic),
        cameraMotion: is25D ? 'orbit-tilt' : 'zoom-in',
        transitionStyle: is25D ? 'zoom-blur' : 'fade',
      },
      {
        id: 'scene-2',
        sceneNumber: 2,
        durationSec: Math.round(params.durationSec * 0.36),
        title: 'Designed for Impact',
        subtitle: params.topic.trim().slice(0, 140) || 'Every detail built for clarity and momentum.',
        voiceoverText: params.topic.trim().slice(0, 320),
        visualAnimation:
          '2.5D tilted KPI card with animated rising bar chart and crisp kinetic caption sync.',
        accentColor: params.colorTheme.primary,
        layoutStyle: 'split-stat',
        metricHighlight: extractMetricFromBeat(params.topic) || '3x Faster',
        chartValues: [
          { label: 'Step 1', value: 38 },
          { label: 'Step 2', value: 62 },
          { label: 'Step 3', value: 84 },
          { label: 'Peak', value: 98 },
        ],
        cameraMotion: is25D ? 'zoom-in' : 'pan-right',
        transitionStyle: is25D ? 'flip-3d' : 'slide',
      },
      {
        id: 'scene-3',
        sceneNumber: 3,
        durationSec: Math.max(2, params.durationSec - Math.round(params.durationSec * 0.7)),
        title: 'Ready to Begin',
        subtitle: 'Bring your vision to life with studio-grade motion.',
        voiceoverText: params.topic.trim().slice(0, 200),
        visualAnimation:
          'Centered finale callout with expanding radial perspective rings and kinetic lockup.',
        accentColor: params.colorTheme.accent,
        layoutStyle: 'callout-finale',
        cameraMotion: 'zoom-in',
        transitionStyle: 'zoom-blur',
      },
    ];
  }

  const middleLayouts: MotionSceneLayout[] = ['split-stat', 'feature-grid', 'timeline-flow'];
  const cams: MotionCameraStyle[] = is25D
    ? ['orbit-tilt', 'zoom-in', 'pan-right', 'zoom-out']
    : ['zoom-in', 'pan-right', 'pan-left', 'zoom-out'];
  const trans: MotionTransitionStyle[] = is25D
    ? ['zoom-blur', 'flip-3d', 'slide', 'wipe']
    : ['fade', 'slide', 'wipe', 'fade'];
  const perSceneDur = Math.max(2, Number((params.durationSec / beats.length).toFixed(2)));

  return beats.map((beat, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === beats.length - 1;
    const layoutStyle: MotionSceneLayout = isFirst
      ? 'hero-kinetic'
      : isLast
      ? 'callout-finale'
      : middleLayouts[(idx - 1) % middleLayouts.length];

    return {
      id: `scene-${idx + 1}`,
      sceneNumber: idx + 1,
      durationSec: perSceneDur,
      title: buildHeadlineFromBeat(beat, `Scene ${idx + 1}`),
      subtitle: beat.slice(0, 160),
      voiceoverText: beat.slice(0, 400),
      visualAnimation: isFirst
        ? '2.5D kinetic headline sweep with glowing accent reveal.'
        : isLast
        ? 'Centered callout finale with expanding radial perspective rings.'
        : 'Staggered typography entrance with floating 2.5D geometric cards.',
      accentColor: idx % 2 === 0 ? params.colorTheme.accent : params.colorTheme.primary,
      layoutStyle,
      metricHighlight: extractMetricFromBeat(beat),
      cameraMotion: cams[idx % cams.length],
      transitionStyle: trans[idx % trans.length],
    };
  });
}

async function runStagePrompt(params: {
  stage: MotionPipelineStage;
  systemInstruction: string;
  userPrompt: string;
  attachments?: AttachmentPayload[];
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal: AbortSignal;
}): Promise<{ text: string; modelDisplayName: string }> {
  const candidates = await resolveMotionModelCandidatesForStage(params.stage);
  const deadlineAt =
    params.timeoutMs && params.timeoutMs > 0 ? Date.now() + params.timeoutMs : 0;
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    if (params.signal.aborted) {
      throw new Error('Request was cancelled.');
    }
    const remainingMs = deadlineAt ? deadlineAt - Date.now() : 0;
    if (deadlineAt && remainingMs < 2500) {
      lastError =
        lastError instanceof Error
          ? lastError
          : new Error(`Motion video ${params.stage} stage exceeded its time budget.`);
      break;
    }

    const remainingCandidates = candidates.length - i;
    // Prevent a single slow/hanging provider from starving backup providers
    const attemptTimeoutMs = deadlineAt
      ? remainingCandidates > 1
        ? Math.min(remainingMs, Math.max(12_000, Math.floor(remainingMs * 0.6)))
        : remainingMs
      : 0;

    const model = candidates[i];
    const hasAttachments = Boolean(params.attachments && params.attachments.length > 0);

    // If a provider/model is text-only and rejects image attachments, retry once without attachments
    const attachmentModes = hasAttachments ? [params.attachments, undefined] : [undefined];

    for (let modeIdx = 0; modeIdx < attachmentModes.length; modeIdx++) {
      if (params.signal.aborted) {
        throw new Error('Request was cancelled.');
      }
      const modeRemainingMs = deadlineAt ? deadlineAt - Date.now() : 0;
      if (deadlineAt && modeRemainingMs < 2000) break;

      const stageController = new AbortController();
      const onParentAbort = () => stageController.abort();
      params.signal.addEventListener('abort', onParentAbort, { once: true });

      let stageTimedOut = false;
      const effectiveTimerMs = attemptTimeoutMs
        ? Math.min(attemptTimeoutMs, modeRemainingMs)
        : 0;
      const stageTimer =
        effectiveTimerMs > 0
          ? setTimeout(() => {
              stageTimedOut = true;
              stageController.abort();
            }, effectiveTimerMs)
          : null;

      try {
        const result = await routeStreamingCompletion({
          providerSlug: model.providerSlug,
          baseUrl: model.baseUrl,
          envKeyName: model.envKeyName,
          modelKey: model.modelKey,
          messages: [
            {
              role: 'user',
              content: params.userPrompt,
              attachments: attachmentModes[modeIdx],
            },
          ],
          systemInstruction: params.systemInstruction,
          maxOutputTokens: Math.min(model.maxOutputTokens, params.maxOutputTokens ?? 4096),
          maxRetries: 0,
          signal: stageController.signal,
          onChunk: () => {
            // Buffered structured output
          },
        });
        if (result.fullText && result.fullText.trim().length > 0) {
          return {
            text: result.fullText,
            modelDisplayName: model.displayName,
          };
        }
        lastError = new Error(`Empty response from ${model.displayName}.`);
        break; // Empty response -> move to next provider candidate
      } catch (err) {
        if (params.signal.aborted) {
          throw err;
        }
        lastError = stageTimedOut
          ? new Error(`${model.displayName} timed out during ${params.stage} stage.`)
          : err;
        const errMsg = (lastError instanceof Error ? lastError.message : String(lastError))
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 260);
        console.warn(
          `[MotionVideo] Stage "${params.stage}" failed on ${model.providerSlug}/${model.modelKey}${
            modeIdx === 0 && hasAttachments ? ' (with attachments)' : ''
          }: ${errMsg}`
        );
        // Only retry without attachments if the first attempt had attachments and did NOT time out or fail auth
        const shouldRetryTextOnly =
          modeIdx === 0 &&
          hasAttachments &&
          !stageTimedOut &&
          !/(401|402|403|unauthorized|invalid api key|insufficient credits)/i.test(errMsg);
        if (!shouldRetryTextOnly) {
          break;
        }
      } finally {
        if (stageTimer) clearTimeout(stageTimer);
        params.signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Unable to complete motion video ${params.stage} stage.`);
}

// ============================================================================
// STEP 1: GPT VOICEOVER SCRIPT GENERATION & REVISION (Multi-Image Aware)
// ============================================================================

export async function generateVoiceoverScript(params: {
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  voiceName: MotionVoiceName;
  includeVoiceover: boolean;
  referenceImageDataUrl?: string;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
  footageDurationSec?: number;
  footageFrames?: string[];
  signal: AbortSignal;
}): Promise<{ script: MotionVoiceoverScript; modelDisplayName: string }> {
  const sceneCountHint = getSceneCountHint(params.durationSec);

  const refAttachments = parseReferenceImageAttachments(
    params.referenceImages,
    params.referenceImageDataUrl
  );
  const footageAttachments = params.hasVideoFootage
    ? parseFootageFrameAttachments(params.footageFrames)
    : [];
  const attachments = [...footageAttachments, ...refAttachments];
  const refCount = refAttachments.length;
  const hasFootage = Boolean(params.hasVideoFootage);

  const systemInstruction = `You are a senior Motion Video Scriptwriter & Voiceover Director.
Return ONLY valid JSON (no markdown commentary outside the JSON) matching this exact schema:
{
  "videoTitle": "Short punchy video title",
  "conceptSummary": "1-2 sentence overview of the video narrative and tone",
  "narrationLanguage": "e.g. English, Bangla, or Banglish",
  "scenes": [
    {
      "id": "scene-1",
      "sceneNumber": 1,
      "estimatedDurationSec": 5,
      "voiceoverText": "Natural, engaging spoken voiceover narration for this scene (clean spoken text only — NO stage directions, NO brackets, NO markdown, NO emojis)",
      "visualCue": "Brief note on what motion graphics overlay, lower-third, stat callout, or reference image pairs with this spoken line"
    }
  ]
}
RULES:
- Match the user's language naturally (Bangla, English, Hindi, Arabic, etc.) for voiceoverText and titles. When the user writes in Bangla or Banglish requesting Bangla narration, write voiceoverText in proper Bangla script (বাংলা) so text-to-speech pronounces every word naturally.
- If the user already wrote a direct voiceover narration script, preserve their voiceover wording closely while splitting it cleanly into ${sceneCountHint} timed scenes. If they provided a brief or topic, craft natural spoken narration.
- Create ${sceneCountHint} crisp scenes whose estimatedDurationSec values sum EXACTLY to ${params.durationSec} seconds.
- Pace each scene's voiceoverText realistically at ~2.2 words per second (~10-14 words for a 5-second scene).
- ${
    hasFootage
      ? `USER VIDEO FOOTAGE ATTACHED${params.footageDurationSec ? ` (~${Math.round(params.footageDurationSec)}s clip)` : ''}! Motion graphics overlays (lower-thirds, kinetic captions, floating KPI cards, PiP reference popups) will be composited directly over this real video footage. Study any attached video footage frames and plan visualCue notes for clean overlays that enhance the footage without blocking the main subject.`
      : 'Focus on crisp storytelling tailored to the chosen visual style.'
  }
- ${
    refCount > 0
      ? `${refCount} Reference Image${refCount > 1 ? 's are' : ' is'} attached! Study all attached reference visuals carefully and weave them naturally across the scenes.`
      : 'No extra reference images attached.'
  }`;

  const userPrompt = `Prepare a scene-by-scene voiceover script for this motion graphics video:
- User Voiceover / Brief: ${params.topic}
- Visual Style: ${params.visualStyle}
- Aspect Ratio: ${params.aspectRatio}
- Target Duration: ${params.durationSec} seconds
- User Video Footage: ${hasFootage ? `Yes (${params.footageDurationSec ? `${Math.round(params.footageDurationSec)}s` : 'attached'} clip — design motion graphics overlays over live footage)` : 'None (pure motion graphics)'}
- Reference Images Attached: ${refCount > 0 ? `${refCount} image(s) attached — incorporate them across scenes` : 'None'}`;

  let text = '';
  let modelDisplayName = 'Studio Script Engine';
  try {
    const out = await runStagePrompt({
      stage: 'script',
      systemInstruction,
      userPrompt,
      attachments,
      maxOutputTokens: params.durationSec >= 90 ? 4000 : 2800,
      timeoutMs: 30_000,
      signal: params.signal,
    });
    text = out.text;
    modelDisplayName = out.modelDisplayName;
  } catch (err) {
    if (params.signal.aborted) {
      throw err;
    }
    console.warn(
      '[MotionVideo] Script generation failed across configured providers; using built-in Studio Script Engine:',
      err instanceof Error ? err.message : String(err)
    );
  }

  const parsed = text ? extractJsonObjectFromText(text) : null;
  const fallbackBeats = !parsed ? splitTextIntoMotionBeats(params.topic, params.durationSec <= 15 ? 3 : 4) : [];
  const rawPayload =
    parsed ??
    (fallbackBeats.length >= 2
      ? {
          videoTitle: buildHeadlineFromBeat(fallbackBeats[0], params.topic.slice(0, 72)),
          conceptSummary: `${params.visualStyle} motion explainer (${params.aspectRatio}, ${params.durationSec}s).`,
          scenes: fallbackBeats.map((beat, idx) => ({
            id: `scene-${idx + 1}`,
            sceneNumber: idx + 1,
            estimatedDurationSec: Math.max(2, Math.round(params.durationSec / fallbackBeats.length)),
            voiceoverText: beat.slice(0, 400),
            visualCue: 'Kinetic motion typography and sleek geometric framing.',
          })),
        }
      : null);

  const script = normalizeVoiceoverScriptPayload({
    raw: rawPayload,
    topic: params.topic,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
    voiceName: params.voiceName,
    includeVoiceover: params.includeVoiceover,
  });

  return { script, modelDisplayName };
}

export async function reviseVoiceoverScript(params: {
  currentScript: MotionVoiceoverScript;
  revisionPrompt: string;
  referenceImageDataUrl?: string;
  referenceImages?: string[];
  signal: AbortSignal;
}): Promise<{ script: MotionVoiceoverScript; modelDisplayName: string }> {
  const attachments = parseReferenceImageAttachments(
    params.referenceImages,
    params.referenceImageDataUrl
  );

  const systemInstruction = `You are a Motion Video Scriptwriter revising an existing scene-by-scene voiceover script based on user feedback.
Return ONLY valid JSON matching the exact same schema (videoTitle, conceptSummary, narrationLanguage, scenes[{id, sceneNumber, estimatedDurationSec, voiceoverText, visualCue}]).
Keep voiceoverText clean and speakable (no brackets, stage directions, or markdown) and keep total estimatedDurationSec close to ${params.currentScript.totalDurationSec}s.`;

  const userPrompt = `Current Voiceover Script JSON:
${JSON.stringify(params.currentScript, null, 2)}

User Revision Request:
${params.revisionPrompt}

Apply the requested changes cleanly and return the updated full voiceover script JSON.`;

  const { text, modelDisplayName } = await runStagePrompt({
    stage: 'script',
    systemInstruction,
    userPrompt,
    attachments,
    maxOutputTokens: 2800,
    signal: params.signal,
  });

  const parsed = extractJsonObjectFromText(text);
  const script = normalizeVoiceoverScriptPayload({
    raw: parsed,
    topic: params.currentScript.videoTitle,
    visualStyle: params.currentScript.visualStyle,
    aspectRatio: params.currentScript.aspectRatio,
    durationSec: params.currentScript.totalDurationSec,
    voiceName: params.currentScript.voiceName,
    includeVoiceover: params.currentScript.includeVoiceover,
  });

  return { script, modelDisplayName };
}

// ============================================================================
// BACKGROUND GEMINI VOICEOVER TTS + CLAUDE SYNCED STORYBOARD & ANIMATION
// ============================================================================

export function isAnyServerTtsConfigured(): boolean {
  return (
    isProviderEnvConfigured('CARTESIA_API_KEY') ||
    isProviderEnvConfigured('ELEVENLABS_API_KEY') ||
    isProviderEnvConfigured('GEMINI_API_KEY') ||
    isProviderEnvConfigured('OPENAI_API_KEY')
  );
}

export function getVoiceProviderReadiness(): {
  cartesia: boolean;
  elevenlabs: boolean;
  gemini: boolean;
  openai: boolean;
} {
  return {
    cartesia: isProviderEnvConfigured('CARTESIA_API_KEY'),
    elevenlabs:
      isProviderEnvConfigured('ELEVENLABS_API_KEY') ||
      isProviderEnvConfigured('OPENROUTER_API_KEY'),
    gemini: isProviderEnvConfigured('GEMINI_API_KEY'),
    openai: isProviderEnvConfigured('OPENAI_API_KEY'),
  };
}

function mapMotionVoiceToOpenAi(voiceName: MotionVoiceName): string {
  switch (voiceName) {
    case 'Puck':
      return 'echo';
    case 'Charon':
      return 'onyx';
    case 'Fenrir':
      return 'fable';
    case 'Zephyr':
      return 'nova';
    case 'Kore':
    default:
      return 'alloy';
  }
}

function mapMotionVoiceToElevenLabsId(voiceName: MotionVoiceName): string {
  switch (voiceName) {
    case 'Puck':
      return 'TxGEqnHWrfWFTfGW9XjX'; // Josh
    case 'Charon':
      return 'VR6AewLTigWG4xSOukaG'; // Arnold
    case 'Fenrir':
      return 'ErXwobaYiN019PkySvjV'; // Antoni
    case 'Zephyr':
      return 'EXAVITQu4vr4xnSDxMaL'; // Bella
    case 'Kore':
    default:
      return '21m00Tcm4TlvDq8ikWAM'; // Rachel
  }
}

async function synthesizeClipWithOpenAiTts(params: {
  text: string;
  voiceName: MotionVoiceName;
  signal: AbortSignal;
}): Promise<{ audioDataUrl: string; audioDurationSec: number }> {
  const apiKey = resolveProviderApiKey('OPENAI_API_KEY');
  if (!apiKey) throw new Error('OPENAI_API_KEY not configured');
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: mapMotionVoiceToOpenAi(params.voiceName),
      input: params.text,
      response_format: 'wav',
    }),
    signal: params.signal,
  });
  if (!res.ok) {
    // Fallback to tts-1 if gpt-4o-mini-tts isn't enabled on account
    const fallbackRes = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'tts-1',
        voice: mapMotionVoiceToOpenAi(params.voiceName),
        input: params.text,
        response_format: 'wav',
      }),
      signal: params.signal,
    });
    if (!fallbackRes.ok) {
      throw new Error(`OpenAI TTS HTTP ${fallbackRes.status}`);
    }
    const arr = Buffer.from(await fallbackRes.arrayBuffer());
    const { wavBase64, durationSec } = ensureWavBufferAndDuration(arr.toString('base64'));
    return { audioDataUrl: `data:audio/wav;base64,${wavBase64}`, audioDurationSec: durationSec };
  }
  const arr = Buffer.from(await res.arrayBuffer());
  const { wavBase64, durationSec } = ensureWavBufferAndDuration(arr.toString('base64'));
  return { audioDataUrl: `data:audio/wav;base64,${wavBase64}`, audioDurationSec: durationSec };
}

const TTS_KEY_REJECTION_COOLDOWN_MS = 5 * 60_000;
const rejectedTtsKeys = new Map<string, number>();

function hashTtsKey(provider: string, apiKey: string): string {
  return `${provider}:${createHash('sha256').update(apiKey).digest('hex')}`;
}

export function clearRejectedTtsKeyCache(): void {
  rejectedTtsKeys.clear();
}

function markTtsKeyRejected(provider: string, apiKey: string): void {
  if (!apiKey) return;
  rejectedTtsKeys.set(hashTtsKey(provider, apiKey), Date.now() + TTS_KEY_REJECTION_COOLDOWN_MS);
}

function isTtsKeyRejected(provider: string, apiKey: string | undefined): boolean {
  if (!apiKey) return false;
  const cacheKey = hashTtsKey(provider, apiKey);
  const expiresAt = rejectedTtsKeys.get(cacheKey);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    rejectedTtsKeys.delete(cacheKey);
    return false;
  }
  return true;
}

async function synthesizeClipWithElevenLabsTts(params: {
  text: string;
  voiceName: MotionVoiceName;
  customVoiceId?: string;
  signal?: AbortSignal;
}): Promise<{ audioDataUrl: string; audioDurationSec: number }> {
  const apiKey = resolveProviderApiKey('ELEVENLABS_API_KEY');
  const openRouterKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  const voiceId =
    (params.customVoiceId || '').trim() ||
    resolveProviderApiKey('ELEVENLABS_VOICE_ID') ||
    (process.env.ELEVENLABS_VOICE_ID || '').trim() ||
    mapMotionVoiceToElevenLabsId(params.voiceName);

  if (!apiKey && openRouterKey) {
    const orModels = ['elevenlabs/eleven-v4-turbo', 'elevenlabs/eleven-v3'];
    let orRes: Response | null = null;
    for (const orModel of orModels) {
      orRes = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'SostaAI',
        },
        body: JSON.stringify({
          model: orModel,
          input: params.text,
          voice: voiceId,
        }),
        signal: params.signal,
      });
      if (orRes.ok) break;
    }
    if (!orRes || !orRes.ok) {
      throw new Error(`OpenRouter ElevenLabs TTS status ${orRes?.status ?? 'error'}`);
    }
    const contentType = (orRes.headers.get('content-type') || '').toLowerCase();
    const arr = Buffer.from(await orRes.arrayBuffer());
    if (contentType.includes('mpeg') || contentType.includes('mp3')) {
      const words = params.text.split(/\s+/).filter(Boolean).length;
      const estDuration = Math.max(1.8, Number((words / 2.4).toFixed(2)));
      return {
        audioDataUrl: `data:audio/mpeg;base64,${arr.toString('base64')}`,
        audioDurationSec: estDuration,
      };
    }
    const { wavBase64, durationSec } = ensureWavBufferAndDuration(arr.toString('base64'));
    return {
      audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
      audioDurationSec: durationSec,
    };
  }

  if (!apiKey) throw new Error('ELEVENLABS_API_KEY not configured');
  const hasBangla = /[\u0980-\u09FF]/.test(params.text);
  const candidateModels = hasBangla
    ? ['eleven_v3', 'eleven_multilingual_v2']
    : ['eleven_multilingual_v2', 'eleven_v3'];

  let res: Response | null = null;
  for (const modelId of candidateModels) {
    res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: params.text,
        model_id: modelId,
      }),
      signal: params.signal,
    });
    if (res.ok) break;
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      markTtsKeyRejected('elevenlabs', apiKey);
      throw new Error(`ElevenLabs TTS status ${res.status}`);
    }
  }
  if (!res || !res.ok) {
    throw new Error(`ElevenLabs TTS status ${res?.status ?? 'error'}`);
  }
  const arr = Buffer.from(await res.arrayBuffer());
  const words = params.text.split(/\s+/).filter(Boolean).length;
  const estDuration = Math.max(1.8, Number((words / 2.4).toFixed(2)));
  return {
    audioDataUrl: `data:audio/mpeg;base64,${arr.toString('base64')}`,
    audioDurationSec: estDuration,
  };
}

export function detectVoiceEmotionFromText(text: string): Exclude<MotionVoiceEmotion, 'auto'> {
  const raw = (text || '').trim();
  const lower = raw.toLowerCase();

  // Confused / Curious (questions, doubt)
  if (
    raw.includes('?') ||
    /কেন|কিভাবে|কোথায়|কীভাবে|বুঝলাম না|কী হলো|সত্যি|হয়তো|\b(why|how|what|confused|really|maybe|wonder|strange)\b/i.test(
      lower
    )
  ) {
    return 'confused';
  }

  // Angry / Intense / Warning
  if (
    /রাগ|বিরক্ত|ভুল|নষ্ট|সাবধান|বিপদ|ধ্বংস|সমস্যা|অসম্ভব|ক্ষতি|বন্ধ কর|\b(stop|angry|danger|warning|never|worst|broken|hate|urgent|error)\b/i.test(
      lower
    )
  ) {
    return 'angry';
  }

  // Sad / Empathetic
  if (
    /দুঃখ|কষ্ট|কান্না|হারিয়ে|একাকী|অভাব|মন খারাপ|\b(sad|sorry|lost|pain|miss|alone|cry|unfortunately)\b/i.test(
      lower
    )
  ) {
    return 'sad';
  }

  // Happy / Excited / Promo
  if (
    raw.includes('!') ||
    /বাহ|দারুণ|দারুন|অসাধারণ|সুপার|অফার|ফ্রি|বিস্ময়কর|খুশি|মজা|ধামাকা|পারফেক্ট|জিতে|\b(amazing|awesome|great|congrats|offer|wow|love|happy|best|fast|free)\b/i.test(
      lower
    )
  ) {
    return 'happy';
  }

  return 'calm';
}

const cachedCartesiaFallbackVoiceByLang = new Map<string, string>();

export function detectSpeechLanguageFromText(text: string): string {
  const sample = (text || '').trim();
  if (!sample) return 'en';
  if (/[\u0980-\u09FF]/.test(sample)) return 'bn';
  if (/[\u0900-\u097F]/.test(sample)) return 'hi';
  if (/[\u0600-\u06FF]/.test(sample)) {
    // Distinguish Urdu-specific Arabic script characters from standard Arabic
    if (/[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/.test(sample)) return 'ur';
    return 'ar';
  }
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh';
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru';
  return 'en';
}

async function resolveFallbackCartesiaVoiceId(
  apiKey: string,
  authMode: 'x-api-key' | 'bearer',
  apiVersion: string,
  language: string,
  signal?: AbortSignal
): Promise<string | null> {
  const cached = cachedCartesiaFallbackVoiceByLang.get(language);
  if (cached) return cached;
  try {
    const authHeaders: Record<string, string> =
      authMode === 'x-api-key'
        ? { 'X-API-Key': apiKey }
        : { Authorization: `Bearer ${apiKey}` };
    const res = await fetch('https://api.cartesia.ai/voices?limit=50', {
      method: 'GET',
      headers: {
        ...authHeaders,
        'Cartesia-Version': apiVersion,
      },
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as
      | Array<{ id?: string; language?: string }>
      | { data?: Array<{ id?: string; language?: string }> };
    const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    const targetPrefix = language.toLowerCase();
    const langMatch = list.find(
      (v) =>
        typeof v?.id === 'string' &&
        v.id.trim().length > 10 &&
        typeof v.language === 'string' &&
        v.language.toLowerCase().startsWith(targetPrefix)
    );
    const firstValid =
      langMatch || list.find((v) => typeof v?.id === 'string' && v.id.trim().length > 10);
    if (firstValid?.id) {
      const id = firstValid.id.trim();
      cachedCartesiaFallbackVoiceByLang.set(language, id);
      return id;
    }
  } catch {
    // Ignore discovery failure
  }
  return null;
}

export interface CartesiaVoiceSummary {
  id: string;
  name: string;
  language: string;
  description?: string;
}

export async function listCartesiaVoices(
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  configured: boolean;
  voices: CartesiaVoiceSummary[];
  error?: string;
}> {
  const apiKey = resolveProviderApiKey('CARTESIA_API_KEY');
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      voices: [],
      error: 'CARTESIA_API_KEY is not configured on this server.',
    };
  }
  const apiVersion = '2025-04-16';
  const fetchWithAuth = async (authMode: 'x-api-key' | 'bearer') => {
    const authHeaders: Record<string, string> =
      authMode === 'x-api-key'
        ? { 'X-API-Key': apiKey }
        : { Authorization: `Bearer ${apiKey}` };
    return fetch('https://api.cartesia.ai/voices?limit=100', {
      method: 'GET',
      headers: {
        ...authHeaders,
        'Cartesia-Version': apiVersion,
      },
      signal,
    });
  };

  try {
    let res = await fetchWithAuth('x-api-key');
    if (res.status === 401) {
      res = await fetchWithAuth('bearer');
    }
    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 200);
      return {
        ok: false,
        configured: true,
        voices: [],
        error: `Cartesia voices status ${res.status}${errText ? `: ${errText}` : ''}`,
      };
    }
    const raw = (await res.json()) as
      | Array<{ id?: string; name?: string; language?: string; description?: string }>
      | { data?: Array<{ id?: string; name?: string; language?: string; description?: string }> };
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
    const voices: CartesiaVoiceSummary[] = list
      .filter((v): v is { id: string; name?: string; language?: string; description?: string } =>
        Boolean(v && typeof v.id === 'string' && v.id.trim().length > 6)
      )
      .map((v) => ({
        id: v.id.trim(),
        name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : v.id.trim().slice(0, 8),
        language: typeof v.language === 'string' && v.language.trim() ? v.language.trim() : 'multi',
        description:
          typeof v.description === 'string' && v.description.trim()
            ? v.description.trim().slice(0, 120)
            : undefined,
      }));
    return {
      ok: true,
      configured: true,
      voices,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      voices: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function synthesizeClipWithCartesiaTts(params: {
  text: string;
  voiceIdOverride?: string;
  signal?: AbortSignal;
}): Promise<{ audioDataUrl: string; audioDurationSec: number; modelUsed: string }> {
  const apiKey = resolveProviderApiKey('CARTESIA_API_KEY');
  if (!apiKey) {
    throw new Error('CARTESIA_API_KEY not configured');
  }
  const detectedLang = detectSpeechLanguageFromText(params.text);
  const overrideId = (params.voiceIdOverride || '').trim();
  const configuredVoiceId =
    overrideId ||
    resolveProviderApiKey('CARTESIA_VOICE_ID') ||
    (process.env.CARTESIA_VOICE_ID || '').trim();
  let voiceId =
    configuredVoiceId ||
    cachedCartesiaFallbackVoiceByLang.get(detectedLang) ||
    'a0e99841-438c-4a64-b679-ae501e7d6091';

  const callCartesia = async (
    apiVersion: string,
    modelId: string,
    authMode: 'x-api-key' | 'bearer',
    vId: string,
    includeLanguage: boolean,
    sampleRate: 44100 | 24000 = 44100
  ) => {
    const authHeaders: Record<string, string> =
      authMode === 'x-api-key'
        ? { 'X-API-Key': apiKey }
        : { Authorization: `Bearer ${apiKey}` };
    const body: Record<string, unknown> = {
      model_id: modelId,
      transcript: params.text,
      voice: {
        mode: 'id',
        id: vId,
      },
      output_format: {
        container: 'wav',
        encoding: 'pcm_s16le',
        sample_rate: sampleRate,
      },
    };
    if (includeLanguage) {
      body.language = detectedLang;
    }
    return fetch('https://api.cartesia.ai/tts/bytes', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Cartesia-Version': apiVersion,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });
  };

  let authMode: 'x-api-key' | 'bearer' = 'x-api-key';
  let modelUsed = 'sonic-3';
  const apiVersion = '2025-04-16';
  let sampleRate: 44100 | 24000 = 44100;

  let res = await callCartesia(apiVersion, modelUsed, authMode, voiceId, true, sampleRate);

  if (res.status === 401) {
    authMode = 'bearer';
    res = await callCartesia(apiVersion, modelUsed, authMode, voiceId, true, sampleRate);
  }

  if (res.status === 400 || res.status === 404 || res.status === 422) {
    const errSnippet = (await res.text().catch(() => '')).slice(0, 260);
    // If 44.1 kHz was rejected, retry at 24 kHz
    if (/sample.?rate|44100/i.test(errSnippet)) {
      sampleRate = 24000;
      res = await callCartesia(apiVersion, modelUsed, authMode, voiceId, true, sampleRate);
    }
    // If the default voice ID was rejected or incompatible with the detected language, discover a matching voice from the account
    if (
      (res.status === 400 || res.status === 404 || res.status === 422) &&
      (!configuredVoiceId || /language/i.test(errSnippet)) &&
      /voice|not found|invalid|language/i.test(errSnippet)
    ) {
      const discovered = await resolveFallbackCartesiaVoiceId(
        apiKey,
        authMode,
        apiVersion,
        detectedLang,
        params.signal
      );
      if (discovered && discovered !== voiceId) {
        voiceId = discovered;
        res = await callCartesia(apiVersion, modelUsed, authMode, voiceId, true, sampleRate);
      }
    }
    // Retry without explicit language parameter if language code was rejected on this voice/model
    if (res.status === 400 || res.status === 422) {
      res = await callCartesia(apiVersion, modelUsed, authMode, voiceId, false, sampleRate);
    }
    // Fallback to sonic-2 if sonic-3 is unavailable on the account
    if (res.status === 400 || res.status === 404 || res.status === 422) {
      modelUsed = 'sonic-2';
      res = await callCartesia(
        apiVersion,
        modelUsed,
        authMode,
        voiceId,
        detectedLang !== 'bn',
        sampleRate
      );
    }
    if (!res.ok) {
      const finalDetail = (await res.text().catch(() => '')).slice(0, 240) || errSnippet;
      throw new Error(`Cartesia TTS status ${res.status}${finalDetail ? `: ${finalDetail}` : ''}`);
    }
  }

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 240);
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      markTtsKeyRejected('cartesia', apiKey);
    }
    throw new Error(`Cartesia TTS status ${res.status}${errText ? `: ${errText}` : ''}`);
  }

  const arr = Buffer.from(await res.arrayBuffer());
  const { wavBase64, durationSec } = ensureWavBufferAndDuration(arr.toString('base64'));
  return {
    audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
    audioDurationSec: durationSec,
    modelUsed,
  };
}

function resolveOrderedVoiceProviders(
  preferred: 'auto' | 'cartesia' | 'elevenlabs' | 'gemini' | 'openai' | undefined
): Array<'cartesia' | 'elevenlabs' | 'gemini' | 'openai'> {
  const defaultOrder: Array<'cartesia' | 'elevenlabs' | 'gemini' | 'openai'> = [
    'gemini',
    'cartesia',
    'elevenlabs',
    'openai',
  ];
  if (!preferred || preferred === 'auto') {
    return defaultOrder;
  }
  // When admin explicitly locks a specific studio provider, stick to it strictly
  return [preferred];
}

export async function testMotionVoiceProvider(params: {
  provider: 'auto' | 'cartesia' | 'elevenlabs' | 'gemini' | 'openai';
  text?: string;
  voiceName?: MotionVoiceName;
  cartesiaVoiceId?: string;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  provider: string;
  engineLabel?: string;
  audioDurationSec?: number;
  error?: string;
}> {
  const sampleText =
    (params.text || '').trim() || 'Hello! Voice engine connection verified.';
  const safeVoice: MotionVoiceName =
    params.voiceName && VALID_MOTION_VOICES.has(params.voiceName) ? params.voiceName : 'Kore';
  const adminCfg = await getMotionVideoConfig();
  const effectiveCartesiaVoiceId =
    params.cartesiaVoiceId !== undefined
      ? params.cartesiaVoiceId.trim()
      : (adminCfg.cartesiaVoiceId || '').trim();

  // Clear cached rejection so a fresh admin test always probes the live API
  clearRejectedTtsKeyCache();

  try {
    if (params.provider === 'cartesia') {
      const key = resolveProviderApiKey('CARTESIA_API_KEY');
      try {
        const out = await synthesizeClipWithCartesiaTts({
          text: sampleText,
          voiceIdOverride: effectiveCartesiaVoiceId || undefined,
          signal: params.signal,
        });
        return {
          ok: true,
          provider: 'cartesia',
          engineLabel: `Cartesia ${out.modelUsed}${effectiveCartesiaVoiceId ? ` (${effectiveCartesiaVoiceId.slice(0, 8)}…)` : ' (Auto Voice)'}`,
          audioDurationSec: out.audioDurationSec,
        };
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        let hint = '';
        if (key && /401|unauthorized|invalid api key/i.test(rawMsg)) {
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
            hint = ' (Looks like a Voice ID UUID instead of a Cartesia API key starting with sk_car_.)';
          } else if (key.includes('=')) {
            hint = ' (Value contains "=" — paste only the sk_car_... secret value without the variable name.)';
          } else if (!key.startsWith('sk_car_')) {
            hint = ' (Key does not start with sk_car_ — verify you copied a Cartesia API key from play.cartesia.ai/keys.)';
          } else {
            hint = ' (Key starts with sk_car_ but was rejected by Cartesia — it may be expired, revoked, or copied with missing characters.)';
          }
        }
        return {
          ok: false,
          provider: 'cartesia',
          error: `${rawMsg}${hint}`,
        };
      }
    }
    if (params.provider === 'elevenlabs') {
      const out = await synthesizeClipWithElevenLabsTts({
        text: sampleText,
        voiceName: safeVoice,
        signal: params.signal,
      });
      return {
        ok: true,
        provider: 'elevenlabs',
        engineLabel: `ElevenLabs Voice (${safeVoice})`,
        audioDurationSec: out.audioDurationSec,
      };
    }
    if (params.provider === 'gemini') {
      if (!isProviderEnvConfigured('GEMINI_API_KEY')) {
        return { ok: false, provider: 'gemini', error: 'GEMINI_API_KEY not configured' };
      }
      const tts = await synthesizeSpeechWithGemini({ text: sampleText, voiceName: safeVoice });
      const { durationSec } = ensureWavBufferAndDuration(tts.audioBase64);
      return {
        ok: true,
        provider: 'gemini',
        engineLabel: `Gemini Voice (${safeVoice})`,
        audioDurationSec: durationSec,
      };
    }
    if (params.provider === 'openai') {
      const ctrl = new AbortController();
      const out = await synthesizeClipWithOpenAiTts({
        text: sampleText,
        voiceName: safeVoice,
        signal: params.signal || ctrl.signal,
      });
      return {
        ok: true,
        provider: 'openai',
        engineLabel: `OpenAI Voice (${safeVoice})`,
        audioDurationSec: out.audioDurationSec,
      };
    }

    const autoOut = await synthesizeMotionTtsClip({
      text: sampleText,
      voiceName: safeVoice,
      signal: params.signal,
    });
    return {
      ok: true,
      provider: 'auto',
      engineLabel: autoOut.engineLabel,
      audioDurationSec: autoOut.audioDurationSec,
    };
  } catch (err) {
    return {
      ok: false,
      provider: params.provider,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function synthesizeMotionTtsClip(params: {
  text: string;
  voiceName?: MotionVoiceName;
  customVoiceId?: string;
  emotion?: MotionVoiceEmotion;
  preferredProvider?: 'auto' | 'cartesia' | 'elevenlabs' | 'gemini' | 'openai';
  signal?: AbortSignal;
}): Promise<{
  audioDataUrl: string;
  audioDurationSec: number;
  engineLabel: string;
  resolvedEmotion: Exclude<MotionVoiceEmotion, 'auto'>;
}> {
  const clean = (params.text || '')
    .replace(/[*_`#[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 5000);
  if (!clean) {
    throw new Error('Voiceover text is empty.');
  }
  const adminCfg = await getMotionVideoConfig();
  const safeVoice: MotionVoiceName =
    params.voiceName && VALID_MOTION_VOICES.has(params.voiceName) ? params.voiceName : 'Kore';
  const resolvedEmotion: Exclude<MotionVoiceEmotion, 'auto'> =
    params.emotion && params.emotion !== 'auto'
      ? params.emotion
      : detectVoiceEmotionFromText(clean);

  const orderedProviders = resolveOrderedVoiceProviders(
    params.preferredProvider && params.preferredProvider !== 'auto'
      ? params.preferredProvider
      : adminCfg.voiceProvider
  );
  let lastError: unknown = null;

  for (const provider of orderedProviders) {
    if (provider === 'cartesia') {
      const cartesiaKey = resolveProviderApiKey('CARTESIA_API_KEY');
      if (cartesiaKey && !isTtsKeyRejected('cartesia', cartesiaKey)) {
        try {
          const cartesia = await synthesizeClipWithCartesiaTts({
            text: clean,
            voiceIdOverride: (adminCfg.cartesiaVoiceId || '').trim() || undefined,
            signal: params.signal,
          });
          return {
            audioDataUrl: cartesia.audioDataUrl,
            audioDurationSec: cartesia.audioDurationSec,
            engineLabel: `Cartesia Sonic (${cartesia.modelUsed})`,
            resolvedEmotion,
          };
        } catch (err) {
          lastError = err;
          console.info(
            '[MotionVideo] Cartesia TTS unavailable; switching to next voice engine:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
      continue;
    }

    if (provider === 'elevenlabs') {
      const elevenLabsKey = resolveProviderApiKey('ELEVENLABS_API_KEY');
      const canUseElevenViaOr = !elevenLabsKey && isProviderEnvConfigured('OPENROUTER_API_KEY');
      if (
        (elevenLabsKey && !isTtsKeyRejected('elevenlabs', elevenLabsKey)) ||
        canUseElevenViaOr
      ) {
        try {
          const eleven = await synthesizeClipWithElevenLabsTts({
            text: clean,
            voiceName: safeVoice,
            customVoiceId: params.customVoiceId,
            signal: params.signal,
          });
          return {
            ...eleven,
            engineLabel: params.customVoiceId
              ? 'ElevenLabs Cloned Voice'
              : `ElevenLabs Voice (${safeVoice})`,
            resolvedEmotion,
          };
        } catch (err) {
          lastError = err;
          console.info(
            '[MotionVideo] ElevenLabs TTS unavailable; switching to next voice engine:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
      continue;
    }

    if (provider === 'gemini') {
      if (isProviderEnvConfigured('GEMINI_API_KEY')) {
        try {
          const tts = await synthesizeSpeechWithGemini({
            text: clean,
            voiceName: safeVoice,
            emotion: resolvedEmotion,
          });
          const { wavBase64, durationSec } = ensureWavBufferAndDuration(tts.audioBase64);
          return {
            audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
            audioDurationSec: durationSec,
            engineLabel: `Google AI Studio Voice (${safeVoice})`,
            resolvedEmotion,
          };
        } catch (err) {
          lastError = err;
        }
      }
      continue;
    }

    if (provider === 'openai') {
      if (isProviderEnvConfigured('OPENAI_API_KEY') && params.signal) {
        try {
          const openaiOut = await synthesizeClipWithOpenAiTts({
            text: clean,
            voiceName: safeVoice,
            signal: params.signal,
          });
          return {
            ...openaiOut,
            engineLabel: `OpenAI Voice (${safeVoice})`,
            resolvedEmotion,
          };
        } catch (err) {
          lastError = err;
        }
      }
      continue;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        'No studio voice provider is configured or available. Set CARTESIA_API_KEY, ELEVENLABS_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY.'
      );
}

async function synthesizeSceneVoiceoversMultiProvider(params: {
  scenes: MotionVoiceoverScene[];
  voiceName: MotionVoiceName;
  includeVoiceover: boolean;
  signal: AbortSignal;
}): Promise<{
  clips: Map<string, { audioDataUrl: string; audioDurationSec: number; sceneDurationSec: number }>;
  engineLabel: string;
  warning?: string;
}> {
  const clips = new Map<
    string,
    { audioDataUrl: string; audioDurationSec: number; sceneDurationSec: number }
  >();
  const adminCfg = await getMotionVideoConfig();

  if (!params.includeVoiceover || !adminCfg.voiceoverEnabled) {
    return {
      clips,
      engineLabel: !adminCfg.voiceoverEnabled ? 'Disabled' : 'Silent',
    };
  }

  const cartesiaKey = resolveProviderApiKey('CARTESIA_API_KEY');
  const elevenLabsKey = resolveProviderApiKey('ELEVENLABS_API_KEY');
  const hasGemini = isProviderEnvConfigured('GEMINI_API_KEY');
  const hasOpenAi = isProviderEnvConfigured('OPENAI_API_KEY');
  const orderedProviders = resolveOrderedVoiceProviders(adminCfg.voiceProvider);

  const safeVoice: MotionVoiceName = VALID_MOTION_VOICES.has(params.voiceName)
    ? params.voiceName
    : adminCfg.defaultVoiceName;

  let usedProviderName = 'Studio Voice';

  // Synthesize in batches of 2 for speed without hitting rate-limit spikes
  for (let i = 0; i < params.scenes.length; i += 2) {
    if (params.signal.aborted) break;
    const batch = params.scenes.slice(i, i + 2);
    await Promise.all(
      batch.map(async (scene) => {
        const cleanSpoken = scene.voiceoverText
          .replace(/[*_`#[\]()]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!cleanSpoken) return;
        const snippet = cleanSpoken.slice(0, 600);

        const tryProvider = async (
          label: string,
          runner: () => Promise<{ audioDataUrl: string; audioDurationSec: number }>
        ): Promise<boolean> => {
          let ttsTimer: ReturnType<typeof setTimeout> | null = null;
          try {
            const out = await Promise.race([
              runner(),
              new Promise<never>((_, reject) => {
                ttsTimer = setTimeout(() => reject(new Error(`${label} TTS timed out`)), 18_000);
              }),
            ]).finally(() => {
              if (ttsTimer) clearTimeout(ttsTimer);
            });
            const sceneDurationSec = Math.max(2, Number((out.audioDurationSec + 0.35).toFixed(2)));
            clips.set(scene.id, {
              audioDataUrl: out.audioDataUrl,
              audioDurationSec: out.audioDurationSec,
              sceneDurationSec,
            });
            usedProviderName = label;
            return true;
          } catch (err) {
            console.info(
              `[MotionVideo] ${label} unavailable for ${scene.id}; trying next engine:`,
              err instanceof Error ? err.message : String(err)
            );
            return false;
          }
        };

        for (const provider of orderedProviders) {
          if (provider === 'cartesia' && cartesiaKey && !isTtsKeyRejected('cartesia', cartesiaKey)) {
            const ok = await tryProvider('Cartesia Sonic', () =>
              synthesizeClipWithCartesiaTts({
                text: snippet,
                voiceIdOverride: (adminCfg.cartesiaVoiceId || '').trim() || undefined,
                signal: params.signal,
              })
            );
            if (ok) return;
          }

          if (provider === 'elevenlabs' && elevenLabsKey && !isTtsKeyRejected('elevenlabs', elevenLabsKey)) {
            const ok = await tryProvider('ElevenLabs Voice', () =>
              synthesizeClipWithElevenLabsTts({
                text: snippet,
                voiceName: safeVoice,
                signal: params.signal,
              })
            );
            if (ok) return;
          }

          if (provider === 'gemini' && hasGemini) {
            const ok = await tryProvider('Google AI Studio Voice', async () => {
              const tts = await synthesizeSpeechWithGemini({
                text: snippet,
                voiceName: safeVoice,
              });
              const { wavBase64, durationSec } = ensureWavBufferAndDuration(tts.audioBase64);
              return {
                audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
                audioDurationSec: durationSec,
              };
            });
            if (ok) return;
          }

          if (provider === 'openai' && hasOpenAi) {
            const ok = await tryProvider('OpenAI Voice', () =>
              synthesizeClipWithOpenAiTts({
                text: snippet,
                voiceName: safeVoice,
                signal: params.signal,
              })
            );
            if (ok) return;
          }
        }
      })
    );
  }

  return {
    clips,
    engineLabel:
      clips.size > 0
        ? `${usedProviderName} (${safeVoice})`
        : 'Voice Provider Unavailable',
    warning:
      clips.size === 0
        ? 'No studio voice engine produced audio. Verify CARTESIA_API_KEY (or another configured voice provider key) in Settings -> Secrets.'
        : undefined,
  };
}

export async function produceVoiceAndAnimation(params: {
  script: MotionVoiceoverScript;
  motionDimension?: MotionDimensionMode;
  showCaptions?: boolean;
  referenceImageDataUrl?: string;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
  footageDurationSec?: number;
  footageFrames?: string[];
  signal: AbortSignal;
}): Promise<MotionProduceResult> {
  const refAttachments = parseReferenceImageAttachments(
    params.referenceImages,
    params.referenceImageDataUrl
  );
  const footageAttachments = params.hasVideoFootage
    ? parseFootageFrameAttachments(params.footageFrames)
    : [];
  const attachments = [...footageAttachments, ...refAttachments];
  const refCount = refAttachments.length;
  const hasFootage = Boolean(params.hasVideoFootage);
  const motionDimension: MotionDimensionMode = params.motionDimension ?? '2.5D';
  const showCaptions = params.showCaptions ?? true;

  // 1) Synthesize per-scene background voiceover audio (Gemini / OpenAI / ElevenLabs) and measure exact durations
  const voiceResult = await synthesizeSceneVoiceoversMultiProvider({
    scenes: params.script.scenes,
    voiceName: params.script.voiceName,
    includeVoiceover: params.script.includeVoiceover,
    signal: params.signal,
  });

  const timedScenesBlueprint = params.script.scenes.map((scene, idx) => {
    const clip = voiceResult.clips.get(scene.id);
    const exactDuration = clip ? clip.sceneDurationSec : Math.max(2, scene.estimatedDurationSec);
    return {
      id: scene.id || `scene-${idx + 1}`,
      sceneNumber: idx + 1,
      durationSec: exactDuration,
      voiceoverText: scene.voiceoverText,
      visualCue: scene.visualCue,
    };
  });

  const exactTotalDuration = Number(
    timedScenesBlueprint.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2)
  );

  // 2) AI Director designs the synchronized 2D / 2.5D Remotion Storyboard matching each voiceover line
  const storyboardSystemInstruction = `You are a world-class 2D & 2.5D Remotion Motion Graphics Director.
The narration audio is already timed per scene.
Return ONLY valid JSON (no markdown outside JSON) matching this exact schema:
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
      "id": "MUST MATCH INPUT SCENE ID",
      "sceneNumber": 1,
      "durationSec": 5.2,
      "badgeLabel": "Short 2-3 word chapter tag",
      "title": "Crisp 3-7 word on-screen headline matching the spoken voiceover",
      "subtitle": "Concise 8-16 word supporting caption reinforcing the voiceover",
      "visualAnimation": "Detailed ${motionDimension} Remotion motion choreography synced to the voiceover",
      "accentColor": "#HEX",
      "layoutStyle": "hero-kinetic | split-stat | timeline-flow | feature-grid | callout-finale",
      "cameraMotion": "orbit-tilt | zoom-in | zoom-out | pan-left | pan-right | static",
      "transitionStyle": "zoom-blur | flip-3d | slide | wipe | fade",
      "metricHighlight": "Optional short stat like 98% or 3x",
      "bulletPoints": ["Optional 2-3 crisp feature/step labels for feature-grid or timeline-flow scenes"],
      "chartValues": [{"label": "Q1", "value": 35}, {"label": "Q2", "value": 64}, {"label": "Q3", "value": 92}]
    }
  ]
}
RULES:
- Output EXACTLY ${timedScenesBlueprint.length} scenes in the exact same order with the EXACT same \`id\` and \`durationSec\` values provided!
- Keep on-screen title, subtitle, and bulletPoints in the same language as the voiceoverText (Bangla, Banglish, or English).
- Vary \`layoutStyle\`, \`cameraMotion\`, and \`transitionStyle\` dynamically across scenes for studio pacing!
- ${
    hasFootage
      ? `LIVE VIDEO FOOTAGE MODE: This storyboard drives transparent broadcast motion-graphics OVERLAYS on top of the user's real video footage${params.footageDurationSec ? ` (~${Math.round(params.footageDurationSec)}s)` : ''}. Design high-contrast accent colors that pop cleanly over footage, concise lower-third titles/captions, floating KPI callout badges, and sleek picture-in-picture reference cards that NEVER cover the central subject of the video!`
      : `Tailor palette & ${motionDimension} depth choreography authentically to "${params.script.visualStyle}" and "${params.script.aspectRatio}".`
  }
- ${
    refCount > 0
      ? `${refCount} Reference Image${refCount > 1 ? 's are' : ' is'} attached! Harmonize colorTheme with the uploaded visuals and choreograph the scenes so every uploaded image is showcased cleanly.`
      : 'Keep typography crisp, punchy, and broadcast-grade.'
  }`;

  const storyboardPrompt = `Build a synchronized ${motionDimension} Remotion visual motion storyboard for this timed voiceover timeline:
- Video Title: ${params.script.videoTitle}
- Concept: ${params.script.conceptSummary}
- Engine Dimension: ${motionDimension}
- Visual Style: ${params.script.visualStyle}
- Aspect Ratio: ${params.script.aspectRatio}
- Total Synced Duration: ${exactTotalDuration} seconds
- Composition Mode: ${hasFootage ? 'Video Footage + Transparent Broadcast Motion Overlays' : `Pure ${motionDimension} Motion Graphics`}
- Reference Images Attached: ${refCount > 0 ? `${refCount} image(s) attached` : 'None'}
- Timed Voiceover Scenes:
${JSON.stringify(timedScenesBlueprint, null, 2)}`;

  let storyboardStageText = '';
  let storyboardModelName = 'Remotion Studio Engine';
  try {
    const storyboardStage = await runStagePrompt({
      stage: 'storyboard',
      systemInstruction: storyboardSystemInstruction,
      userPrompt: storyboardPrompt,
      attachments,
      maxOutputTokens: timedScenesBlueprint.length > 10 ? 4800 : 3400,
      timeoutMs: 34_000,
      signal: params.signal,
    });
    storyboardStageText = storyboardStage.text;
    storyboardModelName = storyboardStage.modelDisplayName;
  } catch (err) {
    if (params.signal.aborted) {
      throw err;
    }
    console.warn(
      '[MotionVideo] Storyboard generation failed across configured providers; using built-in Remotion Studio Engine:',
      err instanceof Error ? err.message : String(err)
    );
  }

  const parsedSb = storyboardStageText ? extractJsonObjectFromText(storyboardStageText) : null;
  const baseStoryboard = normalizeStoryboardPayload({
    raw: parsedSb,
    topic: params.script.videoTitle,
    visualStyle: params.script.visualStyle,
    aspectRatio: params.script.aspectRatio,
    durationSec: exactTotalDuration,
    preserveExactSceneDurations: true,
    motionDimension,
    showCaptions,
    voiceName: params.script.voiceName,
    includeVoiceover: params.script.includeVoiceover,
  });

  const syncedScenes: MotionStoryboardScene[] = timedScenesBlueprint.map((bp, idx) => {
    const matched =
      baseStoryboard.scenes.find((s) => s.id === bp.id) || baseStoryboard.scenes[idx];
    const clip = voiceResult.clips.get(bp.id);
    const fallbackLayout: MotionSceneLayout =
      idx === 0
        ? 'hero-kinetic'
        : idx === timedScenesBlueprint.length - 1
        ? 'callout-finale'
        : 'split-stat';

    return {
      ...matched,
      id: bp.id,
      sceneNumber: idx + 1,
      durationSec: bp.durationSec,
      title: matched?.title || buildHeadlineFromBeat(bp.voiceoverText, `Scene ${idx + 1}`),
      subtitle: matched?.subtitle || bp.voiceoverText.slice(0, 140),
      visualAnimation: matched?.visualAnimation || bp.visualCue,
      accentColor: matched?.accentColor || baseStoryboard.colorTheme.accent,
      layoutStyle: matched?.layoutStyle || fallbackLayout,
      metricHighlight: matched?.metricHighlight || extractMetricFromBeat(bp.voiceoverText),
      voiceoverText: bp.voiceoverText,
      audioDataUrl: clip?.audioDataUrl,
      audioDurationSec: clip?.audioDurationSec,
    };
  });

  const syncedStoryboard: MotionStoryboard = {
    ...baseStoryboard,
    totalDurationSec: exactTotalDuration,
    targetDurationSec: params.script.totalDurationSec,
    motionDimension,
    showCaptions,
    voiceName: params.script.voiceName,
    includeVoiceover: params.script.includeVoiceover && voiceResult.clips.size > 0,
    hasVideoFootage: hasFootage || undefined,
    footageDurationSec: hasFootage ? params.footageDurationSec : undefined,
    scenes: syncedScenes,
  };

  // Remotion Studio Engine renders natively in React + synchronized Canvas MP4 exporter
  return {
    storyboard: syncedStoryboard,
    renderCode: '',
    usedFallbackTemplate: false,
    modelsUsed: {
      voiceover: voiceResult.engineLabel,
      storyboard: storyboardModelName,
      renderCode: `Remotion ${motionDimension} Engine`,
    },
    voiceoverWarning: voiceResult.warning,
  };
}

/**
 * Direct fast pipeline starting straight from the user's Voiceover input:
 * 1) Builds 2D / 2.5D Remotion storyboard with multi-provider AI director (any configured provider)
 * 2) Synthesizes multi-provider voiceover audio (Gemini / OpenAI / ElevenLabs) when available
 * 3) Returns immediately ready for Remotion <Player> real-time studio editing & MP4 export
 */
export async function directProduceMotionVideo(params: {
  voiceoverInput: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  motionDimension?: MotionDimensionMode;
  voiceName?: MotionVoiceName;
  includeVoiceover?: boolean;
  showCaptions?: boolean;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
  footageDurationSec?: number;
  footageFrames?: string[];
  signal: AbortSignal;
}): Promise<MotionProduceResult> {
  const adminCfg = await getMotionVideoConfig();
  const motionDimension: MotionDimensionMode = params.motionDimension ?? '2.5D';
  const showCaptions = params.showCaptions ?? true;
  const chosenVoice: MotionVoiceName =
    params.voiceName && VALID_MOTION_VOICES.has(params.voiceName)
      ? params.voiceName
      : adminCfg.defaultVoiceName;
  const wantVoiceover = params.includeVoiceover ?? adminCfg.voiceoverEnabled;
  const canSynthesizeTts = wantVoiceover && adminCfg.voiceoverEnabled && isAnyServerTtsConfigured();

  // Fast single-pass storyboard generation when server TTS is disabled or unavailable:
  // Avoids 2 redundant sequential LLM calls so generation completes quickly & reliably.
  if (!canSynthesizeTts) {
    const refAttachments = parseReferenceImageAttachments(params.referenceImages);
    const footageAttachments = params.hasVideoFootage
      ? parseFootageFrameAttachments(params.footageFrames)
      : [];
    const attachments = [...footageAttachments, ...refAttachments];
    const refCount = refAttachments.length;
    const hasFootage = Boolean(params.hasVideoFootage);
    const sceneCountHint = getSceneCountHint(params.durationSec);

    const systemInstruction = `You are a world-class 2D & 2.5D Remotion Motion Graphics Director.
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
      "badgeLabel": "Short 2-3 word chapter label",
      "title": "Crisp 3-7 word on-screen headline in the user's language",
      "subtitle": "Concise 8-16 word supporting caption in the user's language",
      "voiceoverText": "Natural spoken narration beat for this scene",
      "visualAnimation": "Concrete ${motionDimension} motion graphics choreography",
      "accentColor": "#HEX",
      "layoutStyle": "hero-kinetic | split-stat | timeline-flow | feature-grid | callout-finale",
      "cameraMotion": "orbit-tilt | zoom-in | zoom-out | pan-left | pan-right | static",
      "transitionStyle": "zoom-blur | flip-3d | slide | wipe | fade",
      "metricHighlight": "Optional short stat like 98% or 3x",
      "bulletPoints": ["Optional 2-3 concise points for feature-grid or timeline-flow scenes"],
      "chartValues": [{"label": "Q1", "value": 35}, {"label": "Q2", "value": 64}, {"label": "Q3", "value": 92}]
    }
  ]
}
RULES:
- Match the user's language naturally (Bangla, Banglish, or English) for titles, subtitles, bulletPoints, and voiceoverText.
- Create ${sceneCountHint} cohesive scenes whose durationSec values sum EXACTLY to ${params.durationSec}.
- Vary layoutStyle (hero-kinetic -> split-stat / feature-grid / timeline-flow -> callout-finale), cameraMotion, and transitionStyle for dynamic studio pacing.
- ${
      hasFootage
        ? `LIVE VIDEO FOOTAGE MODE: Design high-contrast transparent broadcast motion overlays over the user's footage${params.footageDurationSec ? ` (~${Math.round(params.footageDurationSec)}s)` : ''}.`
        : `Tailor colorTheme and ${motionDimension} depth choreography authentically to "${params.visualStyle}" and "${params.aspectRatio}".`
    }
- ${
      refCount > 0
        ? `${refCount} Reference Image${refCount > 1 ? 's are' : ' is'} attached! Harmonize colorTheme and showcase them across scenes.`
        : 'Keep typography crisp, punchy, and broadcast-grade.'
    }`;

    const userPrompt = `Create a synchronized ${motionDimension} Remotion motion graphics storyboard directly from this voiceover script / topic:
- Voiceover / Brief: ${params.voiceoverInput}
- Engine Dimension: ${motionDimension}
- Visual Style: ${params.visualStyle}
- Aspect Ratio: ${params.aspectRatio}
- Total Duration: ${params.durationSec} seconds
- User Video Footage: ${hasFootage ? 'Attached (broadcast overlay mode)' : `None (pure ${motionDimension} motion graphics)`}
- Reference Images Attached: ${refCount > 0 ? `${refCount} image(s)` : 'None'}`;

    let storyboardStageText = '';
    let storyboardModelName = 'Remotion Studio Engine';
    try {
      const storyboardStage = await runStagePrompt({
        stage: 'storyboard',
        systemInstruction,
        userPrompt,
        attachments,
        maxOutputTokens: params.durationSec >= 90 ? 4600 : 3000,
        timeoutMs: 45_000,
        signal: params.signal,
      });
      storyboardStageText = storyboardStage.text;
      storyboardModelName = storyboardStage.modelDisplayName;
    } catch (err) {
      if (params.signal.aborted) {
        throw err;
      }
      console.warn(
        '[MotionVideo] All AI providers unavailable for storyboard; using built-in Remotion Studio Engine:',
        err instanceof Error ? err.message : String(err)
      );
    }

    const parsedSb = storyboardStageText ? extractJsonObjectFromText(storyboardStageText) : null;
    const normalized = normalizeStoryboardPayload({
      raw: parsedSb,
      topic: params.voiceoverInput,
      visualStyle: params.visualStyle,
      aspectRatio: params.aspectRatio,
      durationSec: params.durationSec,
      motionDimension,
      showCaptions,
      voiceName: chosenVoice,
      includeVoiceover: false,
    });

    const rawScenes = Array.isArray(parsedSb?.scenes) ? parsedSb.scenes : [];
    const finalStoryboard: MotionStoryboard = {
      ...normalized,
      hasVideoFootage: hasFootage || undefined,
      footageDurationSec: hasFootage ? params.footageDurationSec : undefined,
      scenes: normalized.scenes.map((scene, idx) => {
        const rawScene = rawScenes[idx] as Record<string, unknown> | undefined;
        const spoken =
          typeof rawScene?.voiceoverText === 'string' && rawScene.voiceoverText.trim()
            ? rawScene.voiceoverText.trim().slice(0, 400)
            : scene.voiceoverText || scene.subtitle;
        return {
          ...scene,
          voiceoverText: spoken,
        };
      }),
    };

    return {
      storyboard: finalStoryboard,
      renderCode: '',
      usedFallbackTemplate: false,
      modelsUsed: {
        voiceover: wantVoiceover ? 'Pending Voice Key' : 'Muted',
        storyboard: storyboardModelName,
        renderCode: `Remotion ${motionDimension} Engine`,
      },
    };
  }

  const scriptStage = await generateVoiceoverScript({
    topic: params.voiceoverInput,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
    voiceName: chosenVoice,
    includeVoiceover: wantVoiceover,
    referenceImages: params.referenceImages,
    hasVideoFootage: params.hasVideoFootage,
    footageDurationSec: params.footageDurationSec,
    footageFrames: params.footageFrames,
    signal: params.signal,
  });

  return produceVoiceAndAnimation({
    script: scriptStage.script,
    motionDimension,
    showCaptions,
    referenceImages: params.referenceImages,
    hasVideoFootage: params.hasVideoFootage,
    footageDurationSec: params.footageDurationSec,
    footageFrames: params.footageFrames,
    signal: params.signal,
  });
}

// ============================================================================
// STORYBOARD REVISION: CLAUDE REVISES STORYBOARD & REGENERATES SYNCED CANVAS CODE
// ============================================================================

export async function reviseStoryboardAndAnimation(params: {
  currentStoryboard: MotionStoryboard;
  revisionPrompt: string;
  referenceImageDataUrl?: string;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
  footageFrames?: string[];
  signal: AbortSignal;
}): Promise<{
  storyboard: MotionStoryboard;
  renderCode: string;
  usedFallbackTemplate: boolean;
  modelDisplayName: string;
}> {
  const hasFootage = Boolean(params.hasVideoFootage ?? params.currentStoryboard.hasVideoFootage);
  const refAttachments = parseReferenceImageAttachments(
    params.referenceImages,
    params.referenceImageDataUrl
  );
  const footageAttachments = hasFootage ? parseFootageFrameAttachments(params.footageFrames) : [];
  const attachments = [...footageAttachments, ...refAttachments];

  const lightweightCurrent = {
    ...params.currentStoryboard,
    scenes: params.currentStoryboard.scenes.map(({ audioDataUrl: _drop, ...rest }) => rest),
  };

  const hasAudioClips = params.currentStoryboard.scenes.some((s) => Boolean(s.audioDataUrl));

  const systemInstruction = `You are a Motion Graphics Director revising an existing storyboard based on user feedback.
Return ONLY valid JSON matching the exact same storyboard schema (videoTitle, conceptSummary, colorTheme, scenes[]).
${
    hasAudioClips
      ? 'IMPORTANT: Voiceover audio is already synced to each scene. Preserve the existing scene IDs, scene count, and exact durationSec values so the audio stays perfectly synchronized!'
      : `Keep totalDurationSec close to ${params.currentStoryboard.totalDurationSec}s.`
  }
${
    hasFootage
      ? 'LIVE VIDEO FOOTAGE MODE: All graphics act as transparent broadcast overlays over live video footage — keep headlines concise and unobtrusive.'
      : ''
  }
Keep aspectRatio "${params.currentStoryboard.aspectRatio}" and visualStyle "${params.currentStoryboard.visualStyle}" unless the user explicitly requests changes. Preserve the user's preferred language.`;

  const userPrompt = `Current Storyboard JSON:
${JSON.stringify(lightweightCurrent, null, 2)}

User Revision Request:
${params.revisionPrompt}

Apply the requested visual/text/color/animation changes cleanly and return the updated full storyboard JSON.`;

  const revisedStage = await runStagePrompt({
    stage: 'storyboard',
    systemInstruction,
    userPrompt,
    attachments,
    maxOutputTokens: params.currentStoryboard.scenes.length > 10 ? 4800 : 3400,
    signal: params.signal,
  });

  const parsed = extractJsonObjectFromText(revisedStage.text);
  const normalized = normalizeStoryboardPayload({
    raw: parsed,
    topic: params.currentStoryboard.videoTitle,
    visualStyle: params.currentStoryboard.visualStyle,
    aspectRatio: params.currentStoryboard.aspectRatio,
    durationSec: params.currentStoryboard.totalDurationSec,
    preserveExactSceneDurations: hasAudioClips,
    motionDimension: params.currentStoryboard.motionDimension ?? '2.5D',
    depthIntensity: params.currentStoryboard.depthIntensity,
    showCaptions: params.currentStoryboard.showCaptions,
    voiceName: params.currentStoryboard.voiceName,
    includeVoiceover: params.currentStoryboard.includeVoiceover,
  });

  const audioById = new Map<string, MotionStoryboardScene>();
  params.currentStoryboard.scenes.forEach((s) => audioById.set(s.id, s));

  const mergedScenes = normalized.scenes.map((scene, idx) => {
    const orig = audioById.get(scene.id) || params.currentStoryboard.scenes[idx];
    if (!orig) return scene;
    return {
      ...scene,
      durationSec: orig.audioDataUrl ? orig.durationSec : scene.durationSec,
      voiceoverText: orig.voiceoverText ?? scene.voiceoverText,
      audioDataUrl: orig.audioDataUrl,
      audioDurationSec: orig.audioDurationSec,
    };
  });

  const exactTotal = Number(
    mergedScenes.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2)
  );

  const finalStoryboard: MotionStoryboard = {
    ...normalized,
    totalDurationSec: exactTotal,
    targetDurationSec: params.currentStoryboard.targetDurationSec,
    motionDimension: normalized.motionDimension ?? params.currentStoryboard.motionDimension ?? '2.5D',
    depthIntensity:
      typeof normalized.depthIntensity === 'number'
        ? normalized.depthIntensity
        : params.currentStoryboard.depthIntensity,
    showCaptions: params.currentStoryboard.showCaptions ?? normalized.showCaptions ?? true,
    voiceName: params.currentStoryboard.voiceName,
    includeVoiceover: params.currentStoryboard.includeVoiceover,
    hasVideoFootage: hasFootage || undefined,
    footageDurationSec: params.currentStoryboard.footageDurationSec,
    scenes: mergedScenes,
  };

  return {
    storyboard: finalStoryboard,
    renderCode: '',
    usedFallbackTemplate: false,
    modelDisplayName: revisedStage.modelDisplayName,
  };
}

// ============================================================================
// LEGACY / DIRECT STORYBOARD + CANVAS CODE GENERATORS
// ============================================================================

export async function generateMotionStoryboard(params: {
  topic: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  signal: AbortSignal;
}): Promise<{ storyboard: MotionStoryboard; modelDisplayName: string }> {
  const sceneCountHint = getSceneCountHint(params.durationSec);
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
      "visualAnimation": "Concrete motion graphics choreography",
      "accentColor": "#HEX",
      "layoutStyle": "hero-kinetic | split-stat | timeline-flow | feature-grid | callout-finale",
      "metricHighlight": "Optional short metric like 98% or 3.5x"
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

  let text = '';
  let modelDisplayName = 'Studio Motion Engine';
  try {
    const out = await runStagePrompt({
      stage: 'storyboard',
      systemInstruction,
      userPrompt,
      maxOutputTokens: 3200,
      timeoutMs: 32_000,
      signal: params.signal,
    });
    text = out.text;
    modelDisplayName = out.modelDisplayName;
  } catch (err) {
    if (params.signal.aborted) {
      throw err;
    }
    console.warn(
      '[MotionVideo] Legacy storyboard generation failed across providers; using Studio Motion Engine:',
      err instanceof Error ? err.message : String(err)
    );
  }

  const parsed = text ? extractJsonObjectFromText(text) : null;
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
  const lightweight = {
    ...params.currentStoryboard,
    scenes: params.currentStoryboard.scenes.map(({ audioDataUrl: _drop, ...rest }) => rest),
  };

  const systemInstruction = `You are a Motion Graphics Director revising an existing storyboard based on user feedback.
Return ONLY valid JSON matching the exact same storyboard schema (videoTitle, conceptSummary, colorTheme, scenes[]).
Keep totalDurationSec equal to ${params.currentStoryboard.totalDurationSec}, aspectRatio "${params.currentStoryboard.aspectRatio}", and visualStyle "${params.currentStoryboard.visualStyle}" unless the user explicitly asks to change palette/mood. Preserve the user's preferred language.`;

  const userPrompt = `Current Storyboard JSON:
${JSON.stringify(lightweight, null, 2)}

User Revision Request:
${params.revisionPrompt}

Apply the requested changes cleanly and return the updated full storyboard JSON.`;

  const { text, modelDisplayName } = await runStagePrompt({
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
  hasReferenceImage?: boolean;
  referenceImageCount?: number;
  hasVideoFootage?: boolean;
  signal: AbortSignal;
}): Promise<{ renderCode: string; modelDisplayName: string; usedFallbackTemplate: boolean }> {
  const { width, height } = getMotionCanvasDimensions(params.storyboard.aspectRatio);
  const refCount = Math.max(
    params.referenceImageCount ?? 0,
    params.hasReferenceImage ? 1 : 0
  );
  const hasFootage = Boolean(params.hasVideoFootage ?? params.storyboard.hasVideoFootage);

  const promptStoryboard = {
    ...params.storyboard,
    scenes: params.storyboard.scenes.map(({ audioDataUrl: _drop, ...rest }) => rest),
  };

  const systemInstruction = `You are an elite Creative Coder specializing in broadcast-grade HTML5 Canvas 2D motion graphics (GSAP-style choreography).
Write ONLY a single JavaScript function named \`renderFrame(ctx, state)\` inside a \`\`\`javascript code block.

Runtime contract (already provided in scope):
- \`state\` contains:
  - \`time\` (seconds from 0..duration), \`duration\`, \`progress\` (0..1)
  - \`width\` (${width}), \`height\` (${height})
  - \`scene\` ({ sceneNumber, durationSec, title, subtitle, visualAnimation, accentColor, layoutStyle, metricHighlight, voiceoverText })
  - \`sceneIndex\`, \`sceneCount\`, \`localTime\`, \`localProgress\` (0..1 within current scene)
  - \`theme\` ({ background, surface, primary, accent, text, mutedText })
  - \`storyboard\` (full approved storyboard)
  - \`hasFootage\` (${hasFootage ? 'true — LIVE USER VIDEO FOOTAGE IS ACTIVE' : 'false'})
  - \`footageDuration\` (number of seconds of user footage, or 0)
  - \`referenceImage\` (${refCount > 0 ? 'Active scene HTMLImageElement automatically cycled from uploaded referenceImages, or null while loading' : 'null'})
  - \`referenceImages\` (${refCount > 0 ? `Array of ${refCount} loaded HTMLImageElement(s)` : 'empty array'})
  - \`helpers\`:
    - \`clamp(v, min, max)\`, \`lerp(a, b, t)\`, \`smoothstep(e0, e1, x)\`
    - \`ease.power2Out(t)\`, \`ease.power3Out(t)\`, \`ease.power3InOut(t)\`, \`ease.expoOut(t)\`, \`ease.backOut(t)\`, \`ease.elasticOut(t)\`
    - \`hexToRgba(hex, alpha)\`
    - \`drawRoundedRect(ctx, x, y, w, h, radius)\`
    - \`drawFootage(ctx, x, y, w, h, radius, zoom, scrimAlpha)\` (cover-crops and draws the current frame of the user's live video footage with optional zoom >= 1 and dark readability gradient scrimAlpha 0..0.7; returns true if footage is ready)
    - \`drawReferenceImage(ctx, x, y, w, h, radius, zoom, imageIndex)\` (cover-crops and draws \`referenceImages[imageIndex ?? (state.sceneIndex % referenceImages.length)]\` inside a rounded frame with Ken Burns \`zoom\` >= 1, returning true if drawn!)
    - \`wrapLines(ctx, text, maxWidth)\` -> string[]

CRITICAL QUALITY & SAFETY RULES:
1. Render EVERY frame deterministically from \`state\` (no timers, no requestAnimationFrame, no global mutation, no network calls, no DOM access).
2. Always render the EXACT \`state.scene.title\`, \`state.scene.subtitle\`, and \`state.scene.metricHighlight\` (when present) cleanly wrapped inside safe margins so text NEVER clips off-canvas on ${width}x${height} (${params.storyboard.aspectRatio}). NEVER draw artificial timecodes/timers (like "00:00"), fake studio labels (like "MODEL / STUDIO", "MOTION SERIES"), or unnecessary chrome bars inside the frame.
${
  hasFootage
    ? `3. CRITICAL LIVE VIDEO FOOTAGE OVERLAY MODE:
   - The user's real video footage is ALREADY drawn full-bleed onto \`ctx\` right before \`renderFrame\` runs (you can also re-frame it with \`state.helpers.drawFootage(ctx, 0, 0, state.width, state.height, 0, 1 + state.localProgress * 0.04, 0.35)\`).
   - NEVER fill the full canvas with an opaque solid background (\`ctx.fillRect(0, 0, state.width, state.height)\` with solid color) — doing so would hide the user's video!
   - Keep the central focal area open so the live footage stays visible and cinematic.
   - Choreograph sleek broadcast motion overlays in "${params.storyboard.visualStyle}" style:
     * Translucent dark frosted lower-third title & caption card (\`rgba(8, 12, 22, 0.72)\` + luminous accent left bar + crisp white typography)
     * Subtle animated top-left chapter/scene pill and subtle corner framing brackets
     * Floating top-right KPI / stat callout badge whenever \`state.scene.metricHighlight\` is present
     * ${
       refCount > 0
         ? 'Animated picture-in-picture Reference Image callout card on the right/upper-right edge using `state.helpers.drawReferenceImage(...)` with glowing accent border so reference images complement the video without hiding the subject!'
         : 'Subtle animated accent waveforms / geometric lines anchored near the edges.'
     }
     * Sleek bottom timeline progress bar and smooth entrance (localProgress 0..0.18) / exit (0.88..1.0).`
    : `3. Deliver genuine "${params.storyboard.visualStyle}" studio-level visual choreography synced to \`state.localProgress\`:
   - Smooth staggered typography reveals (translateY + opacity + accent line sweep)
   - Distinct animated vector graphics per scene \`layoutStyle\`
   - ${
     refCount > 0
       ? `Showcase the uploaded reference image(s) cleanly using \`state.helpers.drawReferenceImage(ctx, x, y, w, h, radius, 1 + state.localProgress * 0.08, state.sceneIndex)\` inside a sleek bordered showcase frame (with subtle glow) so every uploaded image shines across scenes without obscuring text!`
       : 'Use crisp geometric framing and subtle motion graphics accents.'
   }
   - Crisp scene entrance (localProgress 0..0.18) and exit (localProgress 0.88..1.0)
   - Subtle scene index label and bottom timeline progress bar.`
}
4. Keep code concise, bug-free, and under 250 lines.`;

  const userPrompt = `Generate the \`renderFrame(ctx, state)\` HTML5 Canvas ${
    hasFootage ? 'TRANSPARENT BROADCAST MOTION OVERLAY (over live user video footage)' : 'motion graphics animation'
  } code synced to this approved storyboard${
    refCount > 0 ? ` (featuring ${refCount} uploaded reference image(s) via state.helpers.drawReferenceImage)` : ''
  }:
${JSON.stringify(promptStoryboard, null, 2)}`;

  try {
    const { text, modelDisplayName } = await runStagePrompt({
      stage: 'renderCode',
      systemInstruction,
      userPrompt,
      maxOutputTokens: 2400,
      timeoutMs: 20_000,
      signal: params.signal,
    });

    const extracted = extractMotionRenderCode(text);
    return {
      renderCode: extracted,
      modelDisplayName,
      usedFallbackTemplate: !extracted,
    };
  } catch (err) {
    if (params.signal.aborted) {
      throw err;
    }
    console.warn(
      '[MotionVideo] Custom renderCode generation failed; falling back to built-in Studio Motion Engine:',
      err instanceof Error ? err.message : String(err)
    );
    return {
      renderCode: '',
      modelDisplayName: 'Studio Motion Engine',
      usedFallbackTemplate: true,
    };
  }
}

function decodeBase64AudioPayload(raw: string): { buffer: Buffer; mime: string } {
  const match = raw.match(/^data:([^;]+);base64,(.+)$/i);
  if (match) {
    return {
      mime: match[1].toLowerCase(),
      buffer: Buffer.from(match[2], 'base64'),
    };
  }
  return {
    mime: 'audio/mpeg',
    buffer: Buffer.from(raw, 'base64'),
  };
}

export async function cloneVoiceWithElevenLabs(params: {
  name: string;
  audioBase64: string;
  mimeType?: string;
  fileName?: string;
}): Promise<{ voiceId: string; name: string }> {
  const apiKey = resolveProviderApiKey('ELEVENLABS_API_KEY');
  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY is not configured on the server.');
  }
  const cleanName = (params.name || '').trim().slice(0, 60) || 'My Cloned Voice';
  const decoded = decodeBase64AudioPayload(params.audioBase64);
  const mime = params.mimeType || decoded.mime || 'audio/mpeg';
  const ext = mime.includes('wav')
    ? 'wav'
    : mime.includes('webm')
    ? 'webm'
    : mime.includes('ogg')
    ? 'ogg'
    : 'mp3';
  const safeName = (params.fileName || `sample.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');

  const form = new FormData();
  form.append('name', cleanName);
  form.append('description', 'Cloned via SostaAI Voice Studio');
  form.append('files', new Blob([new Uint8Array(decoded.buffer)], { type: mime }), safeName);

  const res = await fetch('https://api.elevenlabs.io/v1/voices/add', {
    method: 'POST',
    headers: { 'xi-api-key': apiKey },
    body: form,
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`ElevenLabs Voice Clone failed (${res.status}): ${bodyText.slice(0, 220)}`);
  }
  const parsed = JSON.parse(bodyText) as { voice_id?: string };
  if (!parsed.voice_id) {
    throw new Error('ElevenLabs did not return a voice_id.');
  }
  return { voiceId: parsed.voice_id, name: cleanName };
}

export async function transcribeAudioWithElevenLabs(params: {
  audioBase64: string;
  mimeType?: string;
  fileName?: string;
  languageCode?: string;
}): Promise<{ text: string; languageCode?: string; engineLabel: string }> {
  const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
  const apiKey = resolveProviderApiKey('ELEVENLABS_API_KEY');
  const openAiKey = resolveProviderApiKey('OPENAI_API_KEY');
  const decoded = decodeBase64AudioPayload(params.audioBase64);
  const mime = params.mimeType || decoded.mime || 'audio/mpeg';
  const ext = mime.includes('wav')
    ? 'wav'
    : mime.includes('webm')
    ? 'webm'
    : mime.includes('ogg')
    ? 'ogg'
    : 'mp3';
  const safeName = (params.fileName || `audio.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');

  if (geminiKey) {
    try {
      const out = await transcribeAudioWithGemini({
        audioBase64: decoded.buffer.toString('base64'),
        mimeType: mime,
      });
      if (out.transcript.trim()) {
        return {
          text: out.transcript.trim(),
          languageCode: params.languageCode,
          engineLabel: 'Google AI Studio Voice (Gemini 3.5 Transcribe)',
        };
      }
    } catch (geminiErr) {
      if (!apiKey && !openAiKey) {
        throw geminiErr instanceof Error ? geminiErr : new Error(String(geminiErr));
      }
    }
  }

  if (apiKey) {
    const form = new FormData();
    form.append('model_id', 'scribe_v1');
    form.append('file', new Blob([new Uint8Array(decoded.buffer)], { type: mime }), safeName);
    if (params.languageCode && params.languageCode !== 'auto') {
      form.append('language_code', params.languageCode);
    }
    const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    });
    if (res.ok) {
      const data = (await res.json()) as { text?: string; language_code?: string };
      if (typeof data.text === 'string' && data.text.trim()) {
        return {
          text: data.text.trim(),
          languageCode: data.language_code,
          engineLabel: 'ElevenLabs Scribe',
        };
      }
    } else if (!openAiKey) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`ElevenLabs Speech-to-Text failed (${res.status}): ${errBody.slice(0, 200)}`);
    }
  }

  if (openAiKey) {
    const form = new FormData();
    form.append('model', 'whisper-1');
    form.append('file', new Blob([new Uint8Array(decoded.buffer)], { type: mime }), safeName);
    if (params.languageCode && params.languageCode !== 'auto') {
      form.append('language', params.languageCode);
    }
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openAiKey}` },
      body: form,
    });
    if (res.ok) {
      const data = (await res.json()) as { text?: string };
      if (typeof data.text === 'string' && data.text.trim()) {
        return {
          text: data.text.trim(),
          languageCode: params.languageCode,
          engineLabel: 'OpenAI Whisper',
        };
      }
    }
  }

  throw new Error('Speech-to-Text engine unavailable. Check GEMINI_API_KEY configuration.');
}
