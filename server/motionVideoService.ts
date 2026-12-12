import {
  filterValidMotionFootageFrames,
  filterValidMotionReferenceImages,
  getDefaultThemeForStyle,
  getMotionCanvasDimensions,
  isValidMotionReferenceImageDataUrl,
  rebalanceSceneDurations,
  rebalanceScriptDurations,
  VALID_MOTION_VOICES,
  type MotionAspectRatio,
  type MotionColorTheme,
  type MotionDurationSec,
  type MotionProduceResult,
  type MotionSceneLayout,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionVisualStyle,
  type MotionVoiceName,
  type MotionVoiceoverScene,
  type MotionVoiceoverScript,
} from '../shared/motionVideo';
import type { AttachmentPayload, ProviderSlug } from '../shared/types';
import { db, getMotionVideoConfig } from './db';
import {
  isProviderEnvConfigured,
  routeStreamingCompletion,
  synthesizeSpeechWithGemini,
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

/**
 * Resolves the active AI model for a given Motion Video stage:
 * - 'script': defaults to best configured GPT model (honoring Admin selection first)
 * - 'storyboard' | 'renderCode': defaults to best configured Claude model (honoring Admin selection first)
 */
export function resolveMotionModelForStage(
  stage: MotionPipelineStage = 'storyboard'
): ResolvedMotionClaudeModel {
  const adminConfig = getMotionVideoConfig();
  const preferredModelId =
    stage === 'script'
      ? adminConfig.scriptModelId
      : stage === 'renderCode'
      ? adminConfig.renderCodeModelId
      : adminConfig.storyboardModelId;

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

  const configured = mapped.filter((m) => m.configured);

  const isGpt = (m: ResolvedMotionClaudeModel) =>
    /openai|gpt-?4o|gpt-?4\.1|gpt-?5|gpt-?6|chatgpt/i.test(
      `${m.modelKey} ${m.displayName} ${m.providerSlug}`
    ) && !/image|tts|whisper|embedding/i.test(m.modelKey);

  const isClaude = (m: ResolvedMotionClaudeModel) =>
    /claude|anthropic/i.test(`${m.modelKey} ${m.displayName} ${m.providerSlug}`);

  // 2A) Script stage Auto: prefer GPT -> Claude -> Gemini -> any configured
  if (stage === 'script') {
    const gptModels = configured.filter(isGpt);
    if (gptModels.length > 0) {
      const preferred =
        gptModels.find((m) => /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`) && !/mini|nano/i.test(m.modelKey)) ||
        gptModels.find((m) => /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`)) ||
        gptModels[0];
      return preferred;
    }

    const claudeFallback = configured.filter(isClaude);
    if (claudeFallback.length > 0) {
      return (
        claudeFallback.find((m) => /sonnet/i.test(m.modelKey + m.displayName)) || claudeFallback[0]
      );
    }

    const geminiFallback = configured.find((m) => m.providerSlug === 'google');
    if (geminiFallback) return geminiFallback;

    if (configured.length > 0) return configured[0];

    if (isProviderEnvConfigured('OPENAI_API_KEY')) {
      return {
        id: 'direct-gpt-4o',
        displayName: 'GPT-4o',
        modelKey: 'gpt-4o',
        providerSlug: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        envKeyName: 'OPENAI_API_KEY',
        maxOutputTokens: 4096,
      };
    }
  }

  // 2B) Storyboard & Animation Code Auto: prefer Claude Sonnet -> Claude Opus -> other Claude -> Gemini -> GPT -> any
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

  if (isProviderEnvConfigured('OPENAI_API_KEY')) {
    return {
      id: 'direct-gpt-4o',
      displayName: 'GPT-4o',
      modelKey: 'gpt-4o',
      providerSlug: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      envKeyName: 'OPENAI_API_KEY',
      maxOutputTokens: 4096,
    };
  }

  throw new Error(
    'No AI model API key is configured on the server. Add OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY in Settings -> Secrets.'
  );
}

/** Backward-compatible alias */
export function resolveClaudeMotionModel(
  stage: MotionPipelineStage = 'storyboard'
): ResolvedMotionClaudeModel {
  return resolveMotionModelForStage(stage);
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
      voiceoverText:
        typeof obj.voiceoverText === 'string' && obj.voiceoverText.trim()
          ? obj.voiceoverText.trim().slice(0, 500)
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
            visualAnimation:
              'Bold title mask reveal with expanding accent underline and ambient glow.',
            accentColor: colorTheme.accent,
            layoutStyle: 'hero-kinetic' as const,
          },
          {
            id: 'scene-2',
            sceneNumber: 2,
            durationSec: Math.round(params.durationSec * 0.4),
            title: 'Core Insights & Impact',
            subtitle: 'Clear breakdown of the key ideas animated step-by-step on screen.',
            visualAnimation:
              'Split-screen visual card with animated rising bar metrics and smooth slide transitions.',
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
            visualAnimation:
              'Centered finale callout with expanding radial rings and clean fade-out.',
            accentColor: colorTheme.accent,
            layoutStyle: 'callout-finale' as const,
          },
        ];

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
      : `${params.visualStyle} motion graphics explainer (${params.aspectRatio}, ${computedTotal}s).`;

  return {
    videoTitle,
    conceptSummary,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    totalDurationSec: computedTotal,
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

async function runStagePrompt(params: {
  stage: MotionPipelineStage;
  systemInstruction: string;
  userPrompt: string;
  attachments?: AttachmentPayload[];
  maxOutputTokens?: number;
  signal: AbortSignal;
}): Promise<{ text: string; modelDisplayName: string }> {
  const model = resolveMotionModelForStage(params.stage);
  const result = await routeStreamingCompletion({
    providerSlug: model.providerSlug,
    baseUrl: model.baseUrl,
    envKeyName: model.envKeyName,
    modelKey: model.modelKey,
    messages: [
      {
        role: 'user',
        content: params.userPrompt,
        attachments: params.attachments && params.attachments.length > 0 ? params.attachments : undefined,
      },
    ],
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
- Match the user's language naturally (Bangla, Banglish, or English) for voiceoverText and titles.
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

  const { text, modelDisplayName } = await runStagePrompt({
    stage: 'script',
    systemInstruction,
    userPrompt,
    attachments,
    maxOutputTokens: params.durationSec >= 90 ? 4000 : 2800,
    signal: params.signal,
  });

  const parsed = extractJsonObjectFromText(text);
  const script = normalizeVoiceoverScriptPayload({
    raw: parsed,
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

async function synthesizeSceneVoiceoversWithGemini(params: {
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
  const adminCfg = getMotionVideoConfig();

  if (!params.includeVoiceover || !adminCfg.voiceoverEnabled) {
    return {
      clips,
      engineLabel: !adminCfg.voiceoverEnabled ? 'Disabled' : 'Silent',
    };
  }

  if (!isProviderEnvConfigured('GEMINI_API_KEY')) {
    return {
      clips,
      engineLabel: 'Silent Fallback',
    };
  }

  const safeVoice: MotionVoiceName = VALID_MOTION_VOICES.has(params.voiceName)
    ? params.voiceName
    : adminCfg.defaultVoiceName;

  // Synthesize in batches of 2 for speed without hitting rate-limit spikes
  for (let i = 0; i < params.scenes.length; i += 2) {
    if (params.signal.aborted) break;
    const batch = params.scenes.slice(i, i + 2);
    await Promise.all(
      batch.map(async (scene) => {
        const cleanSpoken = scene.voiceoverText.replace(/[*_`#[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!cleanSpoken) return;
        try {
          const tts = await synthesizeSpeechWithGemini({
            text: cleanSpoken.slice(0, 600),
            voiceName: safeVoice,
          });
          const { wavBase64, durationSec } = ensureWavBufferAndDuration(tts.audioBase64);
          const sceneDurationSec = Math.max(2, Number((durationSec + 0.35).toFixed(2)));
          clips.set(scene.id, {
            audioDataUrl: `data:audio/wav;base64,${wavBase64}`,
            audioDurationSec: durationSec,
            sceneDurationSec,
          });
        } catch (err) {
          console.warn(
            `[MotionVideo] Background TTS failed for ${scene.id}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      })
    );
  }

  return {
    clips,
    engineLabel: clips.size > 0 ? `Studio Voice (${safeVoice})` : 'Silent',
  };
}

export async function produceVoiceAndAnimation(params: {
  script: MotionVoiceoverScript;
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

  // 1) Synthesize per-scene background voiceover audio and measure exact durations
  const voiceResult = await synthesizeSceneVoiceoversWithGemini({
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

  // 2) Claude designs the full synchronized Visual Storyboard matching each voiceover line
  const storyboardSystemInstruction = `You are a world-class Motion Graphics Director.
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
      "title": "Crisp 3-7 word on-screen headline matching the spoken voiceover",
      "subtitle": "Concise 8-16 word supporting caption reinforcing the voiceover",
      "visualAnimation": "Detailed motion graphics choreography synced step-by-step with the voiceover beat",
      "accentColor": "#HEX",
      "layoutStyle": "hero-kinetic | split-stat | timeline-flow | feature-grid | callout-finale",
      "metricHighlight": "Optional short stat like 98% or 3x"
    }
  ]
}
RULES:
- Output EXACTLY ${timedScenesBlueprint.length} scenes in the exact same order with the EXACT same \`id\` and \`durationSec\` values provided!
- Keep on-screen title & subtitle in the same language as the voiceoverText (Bangla, Banglish, or English).
- ${
    hasFootage
      ? `LIVE VIDEO FOOTAGE MODE: This storyboard drives transparent broadcast motion-graphics OVERLAYS on top of the user's real video footage${params.footageDurationSec ? ` (~${Math.round(params.footageDurationSec)}s)` : ''}. Design high-contrast accent colors that pop cleanly over footage, concise lower-third titles/captions, floating KPI callout badges, and sleek picture-in-picture reference cards that NEVER cover the central subject of the video!`
      : `Tailor palette & visualAnimation authentically to "${params.script.visualStyle}" and "${params.script.aspectRatio}".`
  }
- ${
    refCount > 0
      ? `${refCount} Reference Image${refCount > 1 ? 's are' : ' is'} attached! Harmonize colorTheme with the uploaded visuals and choreograph the scenes so every uploaded image is showcased cleanly.`
      : 'Keep typography crisp, punchy, and broadcast-grade.'
  }`;

  const storyboardPrompt = `Build a synchronized visual motion storyboard for this timed voiceover timeline:
- Video Title: ${params.script.videoTitle}
- Concept: ${params.script.conceptSummary}
- Visual Style: ${params.script.visualStyle}
- Aspect Ratio: ${params.script.aspectRatio}
- Total Synced Duration: ${exactTotalDuration} seconds
- Composition Mode: ${hasFootage ? 'Video Footage + Transparent Broadcast Motion Overlays' : 'Pure Motion Graphics'}
- Reference Images Attached: ${refCount > 0 ? `${refCount} image(s) attached` : 'None'}
- Timed Voiceover Scenes:
${JSON.stringify(timedScenesBlueprint, null, 2)}`;

  const storyboardStage = await runStagePrompt({
    stage: 'storyboard',
    systemInstruction: storyboardSystemInstruction,
    userPrompt: storyboardPrompt,
    attachments,
    maxOutputTokens: timedScenesBlueprint.length > 10 ? 4800 : 3400,
    signal: params.signal,
  });

  const parsedSb = extractJsonObjectFromText(storyboardStage.text);
  const baseStoryboard = normalizeStoryboardPayload({
    raw: parsedSb,
    topic: params.script.videoTitle,
    visualStyle: params.script.visualStyle,
    aspectRatio: params.script.aspectRatio,
    durationSec: exactTotalDuration,
    preserveExactSceneDurations: true,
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
      id: bp.id,
      sceneNumber: idx + 1,
      durationSec: bp.durationSec,
      title: matched?.title || `Scene ${idx + 1}`,
      subtitle: matched?.subtitle || bp.voiceoverText.slice(0, 140),
      visualAnimation: matched?.visualAnimation || bp.visualCue,
      accentColor: matched?.accentColor || baseStoryboard.colorTheme.accent,
      layoutStyle: matched?.layoutStyle || fallbackLayout,
      metricHighlight: matched?.metricHighlight,
      voiceoverText: bp.voiceoverText,
      audioDataUrl: clip?.audioDataUrl,
      audioDurationSec: clip?.audioDurationSec,
    };
  });

  const syncedStoryboard: MotionStoryboard = {
    ...baseStoryboard,
    totalDurationSec: exactTotalDuration,
    targetDurationSec: params.script.totalDurationSec,
    voiceName: params.script.voiceName,
    includeVoiceover: params.script.includeVoiceover && voiceResult.clips.size > 0,
    hasVideoFootage: hasFootage || undefined,
    footageDurationSec: hasFootage ? params.footageDurationSec : undefined,
    scenes: syncedScenes,
  };

  // 3) Claude generates synced HTML5 Canvas 2D motion animation code
  const codeStage = await generateMotionCanvasCode({
    storyboard: syncedStoryboard,
    referenceImageCount: refCount,
    hasVideoFootage: hasFootage,
    signal: params.signal,
  });

  return {
    storyboard: syncedStoryboard,
    renderCode: codeStage.renderCode,
    usedFallbackTemplate: codeStage.usedFallbackTemplate,
    modelsUsed: {
      voiceover: voiceResult.engineLabel,
      storyboard: storyboardStage.modelDisplayName,
      renderCode: codeStage.modelDisplayName,
    },
    voiceoverWarning: voiceResult.warning,
  };
}

/**
 * Direct fast pipeline starting straight from the user's Voiceover input:
 * 1) Structures/polishes voiceover into timed scenes (GPT)
 * 2) Synthesizes silent background voiceover audio (Gemini TTS using Admin default voice)
 * 3) Builds synced Storyboard + HTML5 Canvas 2D Animation (Claude) using optional video footage & reference images
 */
export async function directProduceMotionVideo(params: {
  voiceoverInput: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
  footageDurationSec?: number;
  footageFrames?: string[];
  signal: AbortSignal;
}): Promise<MotionProduceResult> {
  const adminCfg = getMotionVideoConfig();
  const scriptStage = await generateVoiceoverScript({
    topic: params.voiceoverInput,
    visualStyle: params.visualStyle,
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
    voiceName: adminCfg.defaultVoiceName,
    includeVoiceover: adminCfg.voiceoverEnabled,
    referenceImages: params.referenceImages,
    hasVideoFootage: params.hasVideoFootage,
    footageDurationSec: params.footageDurationSec,
    footageFrames: params.footageFrames,
    signal: params.signal,
  });

  return produceVoiceAndAnimation({
    script: scriptStage.script,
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
  const refCount = refAttachments.length;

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
    voiceName: params.currentStoryboard.voiceName,
    includeVoiceover: params.currentStoryboard.includeVoiceover,
    hasVideoFootage: hasFootage || undefined,
    footageDurationSec: params.currentStoryboard.footageDurationSec,
    scenes: mergedScenes,
  };

  const codeStage = await generateMotionCanvasCode({
    storyboard: finalStoryboard,
    referenceImageCount: refCount,
    hasVideoFootage: hasFootage,
    signal: params.signal,
  });

  return {
    storyboard: finalStoryboard,
    renderCode: codeStage.renderCode,
    usedFallbackTemplate: codeStage.usedFallbackTemplate,
    modelDisplayName: codeStage.modelDisplayName,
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
2. Always render the EXACT \`state.scene.title\`, \`state.scene.subtitle\`, and \`state.scene.metricHighlight\` (when present) cleanly wrapped inside safe margins so text NEVER clips off-canvas on ${width}x${height} (${params.storyboard.aspectRatio}).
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

  const { text, modelDisplayName } = await runStagePrompt({
    stage: 'renderCode',
    systemInstruction,
    userPrompt,
    maxOutputTokens: 4600,
    signal: params.signal,
  });

  const extracted = extractMotionRenderCode(text);
  return {
    renderCode: extracted,
    modelDisplayName,
    usedFallbackTemplate: !extracted,
  };
}
