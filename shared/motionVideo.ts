export type MotionVisualStyle =
  | '2.5D Cinema'
  | 'SaaS 3D Showcase'
  | 'Kinetic Typography'
  | 'Tech Explainer'
  | 'Infographic'
  | 'Dark Neon';

export type MotionAspectRatio = '16:9' | '9:16' | '4:5' | '1:1';

export type MotionDurationSec = 15 | 30 | 45 | 60 | 90 | 120;

export type MotionVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type MotionDimensionMode = '2D' | '2.5D';

export type MotionCameraStyle =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'orbit-tilt'
  | 'static';

export type MotionTransitionStyle = 'fade' | 'slide' | 'zoom-blur' | 'flip-3d' | 'wipe';

export type MotionSfxStyle = 'none' | 'whoosh' | 'pop' | 'impact' | 'chime';

export type MotionVisualEffect =
  | 'none'
  | 'spotlight'
  | 'particles'
  | 'light-sweep'
  | 'grid-pulse'
  | 'glitch-rgb'
  | 'confetti';

export interface MotionChartPoint {
  label: string;
  value: number;
}

export type MotionSceneLayout =
  | 'hero-kinetic'
  | 'split-stat'
  | 'timeline-flow'
  | 'feature-grid'
  | 'callout-finale'
  | 'cartoon-story';

export type MotionVoiceEmotion = 'auto' | 'happy' | 'angry' | 'confused' | 'sad' | 'calm';

export type MotionCartoonCharacter = 'none' | 'boy' | 'girl' | 'founder' | 'robot';

export type MotionCartoonAction =
  | 'talking'
  | 'pointing'
  | 'thinking'
  | 'celebrating'
  | 'walking';

export const MOTION_CAMERA_OPTIONS: ReadonlyArray<{
  id: MotionCameraStyle;
  label: string;
}> = [
  { id: 'orbit-tilt', label: '2.5D Orbit Tilt' },
  { id: 'zoom-in', label: 'Smooth Zoom In' },
  { id: 'zoom-out', label: 'Pull Back Zoom' },
  { id: 'pan-left', label: 'Cinematic Pan Left' },
  { id: 'pan-right', label: 'Cinematic Pan Right' },
  { id: 'static', label: 'Locked Studio' },
];

export const MOTION_TRANSITION_OPTIONS: ReadonlyArray<{
  id: MotionTransitionStyle;
  label: string;
}> = [
  { id: 'zoom-blur', label: 'Zoom Dissolve' },
  { id: 'flip-3d', label: '2.5D Card Flip' },
  { id: 'slide', label: 'Kinetic Slide' },
  { id: 'wipe', label: 'Mask Wipe' },
  { id: 'fade', label: 'Clean Fade' },
];

export const MOTION_LAYOUT_OPTIONS: ReadonlyArray<{
  id: MotionSceneLayout;
  label: string;
}> = [
  { id: 'hero-kinetic', label: 'Hero Kinetic' },
  { id: 'split-stat', label: 'KPI & Chart' },
  { id: 'feature-grid', label: '2.5D Feature Cards' },
  { id: 'timeline-flow', label: 'Timeline Steps' },
  { id: 'callout-finale', label: 'Finale Callout' },
  { id: 'cartoon-story', label: '2D Cartoon Story' },
];

export const VALID_MOTION_CAMERAS: ReadonlySet<MotionCameraStyle> = new Set([
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
  'orbit-tilt',
  'static',
]);

export const VALID_MOTION_TRANSITIONS: ReadonlySet<MotionTransitionStyle> = new Set([
  'fade',
  'slide',
  'zoom-blur',
  'flip-3d',
  'wipe',
]);

export const MOTION_VOICE_OPTIONS: ReadonlyArray<{
  id: MotionVoiceName;
  label: string;
  tone: string;
}> = [
  { id: 'Kore', label: 'Kore', tone: 'Warm & Clear Presenter' },
  { id: 'Puck', label: 'Puck', tone: 'Energetic & Upbeat' },
  { id: 'Charon', label: 'Charon', tone: 'Deep Documentary' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'Bold Commercial' },
  { id: 'Zephyr', label: 'Zephyr', tone: 'Bright Studio' },
];

export const VALID_MOTION_VOICES: ReadonlySet<MotionVoiceName> = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
]);

export interface MotionVoiceoverScene {
  id: string;
  sceneNumber: number;
  estimatedDurationSec: number;
  voiceoverText: string;
  visualCue: string;
}

export interface MotionVoiceoverScript {
  videoTitle: string;
  conceptSummary: string;
  narrationLanguage: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  totalDurationSec: MotionDurationSec;
  voiceName: MotionVoiceName;
  includeVoiceover: boolean;
  scenes: MotionVoiceoverScene[];
}

export interface MotionColorTheme {
  themeName: string;
  background: string;
  surface: string;
  primary: string;
  accent: string;
  text: string;
  mutedText: string;
}

export interface MotionStoryboardScene {
  id: string;
  sceneNumber: number;
  durationSec: number;
  title: string;
  subtitle: string;
  visualAnimation: string;
  accentColor: string;
  layoutStyle: MotionSceneLayout;
  metricHighlight?: string;
  badgeLabel?: string;
  bulletPoints?: string[];
  chartValues?: MotionChartPoint[];
  cameraMotion?: MotionCameraStyle;
  transitionStyle?: MotionTransitionStyle;
  depthIntensity?: number;
  fontScale?: number;
  sfxStyle?: MotionSfxStyle;
  visualEffect?: MotionVisualEffect;
  voiceEmotion?: MotionVoiceEmotion;
  cartoonCharacter?: MotionCartoonCharacter;
  cartoonAction?: MotionCartoonAction;
  voiceoverText?: string;
  audioDataUrl?: string;
  audioDurationSec?: number;
}

export interface MotionStoryboard {
  videoTitle: string;
  conceptSummary: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  totalDurationSec: number;
  targetDurationSec?: MotionDurationSec;
  motionDimension?: MotionDimensionMode;
  depthIntensity?: number;
  showCaptions?: boolean;
  voiceName?: MotionVoiceName;
  includeVoiceover?: boolean;
  hasVideoFootage?: boolean;
  footageDurationSec?: number;
  brandLogoUrl?: string;
  brandLogoPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  bgMusicDataUrl?: string;
  bgMusicName?: string;
  bgMusicVolume?: number;
  colorTheme: MotionColorTheme;
  scenes: MotionStoryboardScene[];
}

export interface MotionRenderResult {
  renderCode: string;
  modelDisplayName: string;
  usedFallbackTemplate?: boolean;
}

export interface MotionProduceResult {
  storyboard: MotionStoryboard;
  renderCode: string;
  usedFallbackTemplate?: boolean;
  modelsUsed: {
    voiceover: string;
    storyboard: string;
    renderCode: string;
  };
  voiceoverWarning?: string;
}

export type MotionVoiceProvider =
  | 'auto'
  | 'cartesia'
  | 'elevenlabs'
  | 'gemini'
  | 'openai';

export const MOTION_VOICE_PROVIDER_OPTIONS: ReadonlyArray<{
  id: MotionVoiceProvider;
  label: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto Smart Failover (Recommended)',
    description: 'Google AI Studio Voice → Cartesia Sonic → ElevenLabs → OpenAI',
  },
  {
    id: 'cartesia',
    label: 'Cartesia Sonic',
    description: 'Ultra-low-latency expressive multilingual voice',
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs Voice',
    description: 'Studio-grade natural human narration',
  },
  {
    id: 'gemini',
    label: 'Google AI Studio Voice (Gemini)',
    description: 'Native Gemini 3.8 TTS & 3.5 Transcribe speech engine',
  },
  {
    id: 'openai',
    label: 'OpenAI TTS',
    description: 'Crisp studio narration via OpenAI audio',
  },
];

export interface MotionVideoAdminConfig {
  enabled: boolean;
  scriptModelId: string; // 'auto' (prefers GPT) or ai_models.id
  voiceoverEnabled: boolean; // Voiceover master switch (Admin-only control)
  voiceProvider?: MotionVoiceProvider; // Admin-selected voice engine ('auto' | specific provider)
  cartesiaVoiceId?: string; // Optional locked Cartesia Voice ID ('' = auto match language / CARTESIA_VOICE_ID env)
  defaultVoiceName: MotionVoiceName;
  storyboardModelId: string; // 'auto' (prefers Claude) or ai_models.id
  renderCodeModelId: string; // 'auto' (prefers Claude) or ai_models.id
  fallbackToAutoIfUnavailable: boolean;
  maxDurationSec: MotionDurationSec;
  allowedPlanSlugs: string[]; // empty array = all signed-in plans allowed
  enabledModelIds?: string[]; // empty/undefined = default active GPT/Claude models; ['__none__'] = none enabled; non-empty = exact site model IDs visible in User Studio
  planModelIds?: Record<string, string[]>; // optional per-package override: planSlug -> exact model IDs enabled for that subscription package
}

export const DEFAULT_MOTION_ALLOWED_PLAN_SLUGS = ['pro', 'business', 'agency'] as const;

export const MOTION_NO_PLANS_SENTINEL = '__none__';
export const MOTION_NO_MODELS_SENTINEL = '__none__';

export const DEFAULT_MOTION_VIDEO_CONFIG: MotionVideoAdminConfig = {
  enabled: true,
  scriptModelId: 'auto',
  voiceoverEnabled: true,
  voiceProvider: 'auto',
  cartesiaVoiceId: '',
  defaultVoiceName: 'Kore',
  storyboardModelId: 'auto',
  renderCodeModelId: 'auto',
  fallbackToAutoIfUnavailable: true,
  maxDurationSec: 120,
  allowedPlanSlugs: [...DEFAULT_MOTION_ALLOWED_PLAN_SLUGS],
  enabledModelIds: [],
  planModelIds: {},
};

function canonicalMotionPlanSlug(slug: string): string {
  const s = slug.trim().toLowerCase();
  if (s === 'student-lite') return 'starter';
  if (s === 'student-pro') return 'pro';
  if (s === 'developer-pro') return 'business';
  if (s === 'business-ultra' || s === 'ultra') return 'agency';
  return s;
}

export function isPlanAllowedForMotionVideo(
  planSlug: string | null | undefined,
  allowedPlanSlugs: string[] | null | undefined,
  isAdmin = false
): boolean {
  if (isAdmin) return true;
  if (!Array.isArray(allowedPlanSlugs) || allowedPlanSlugs.length === 0) {
    return true;
  }
  if (allowedPlanSlugs.includes(MOTION_NO_PLANS_SENTINEL)) {
    return false;
  }
  const normalizedUserSlug = canonicalMotionPlanSlug(planSlug || 'free');
  return allowedPlanSlugs.some((allowed) => canonicalMotionPlanSlug(allowed) === normalizedUserSlug);
}

/**
 * Resolves the effective list of Admin-enabled model IDs for a given user's subscription package.
 * If Admin configured a package-specific override for this plan, that list takes precedence;
 * otherwise falls back to the global `enabledModelIds`.
 */
export function resolveEffectiveEnabledMotionModelIds(
  cfg: MotionVideoAdminConfig,
  planSlug: string | null | undefined
): string[] {
  const map = cfg.planModelIds;
  if (map && typeof map === 'object') {
    const rawSlug = (planSlug || 'free').trim().toLowerCase();
    const canonical = canonicalMotionPlanSlug(rawSlug);
    const direct = map[rawSlug];
    if (Array.isArray(direct) && direct.length > 0) {
      return direct;
    }
    const byCanonical = map[canonical];
    if (Array.isArray(byCanonical) && byCanonical.length > 0) {
      return byCanonical;
    }
    for (const [key, list] of Object.entries(map)) {
      if (canonicalMotionPlanSlug(key) === canonical && Array.isArray(list) && list.length > 0) {
        return list;
      }
    }
  }
  return Array.isArray(cfg.enabledModelIds) ? cfg.enabledModelIds : [];
}

export const MOTION_REFERENCE_IMAGE_MAX_DATAURL_CHARS = 5_500_000;
export const MOTION_MAX_REFERENCE_IMAGES = 5;
export const MOTION_MAX_FOOTAGE_FRAMES = 3;
export const MOTION_MAX_FOOTAGE_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB local browser compositing (never uploaded to server)

export function isValidMotionReferenceImageDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < 32 || value.length > MOTION_REFERENCE_IMAGE_MAX_DATAURL_CHARS) return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export function filterValidMotionReferenceImages(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is string => isValidMotionReferenceImageDataUrl(item))
    .slice(0, MOTION_MAX_REFERENCE_IMAGES);
}

export function filterValidMotionFootageFrames(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is string => isValidMotionReferenceImageDataUrl(item))
    .slice(0, MOTION_MAX_FOOTAGE_FRAMES);
}

export function normalizeMotionVideoConfig(input: unknown): MotionVideoAdminConfig {
  let raw: Record<string, unknown> = {};
  if (typeof input === 'string' && input.trim()) {
    try {
      const parsed = JSON.parse(input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>;
      }
    } catch {
      raw = {};
    }
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    raw = input as Record<string, unknown>;
  }

  const durRaw = Number(raw.maxDurationSec);
  const maxDurationSec: MotionDurationSec =
    durRaw === 15 ||
    durRaw === 30 ||
    durRaw === 45 ||
    durRaw === 60 ||
    durRaw === 90 ||
    durRaw === 120
      ? durRaw
      : 120;

  const voiceRaw = String(raw.defaultVoiceName || '').trim() as MotionVoiceName;
  const defaultVoiceName: MotionVoiceName = VALID_MOTION_VOICES.has(voiceRaw)
    ? voiceRaw
    : DEFAULT_MOTION_VIDEO_CONFIG.defaultVoiceName;

  const validVoiceProviders = new Set<MotionVoiceProvider>([
    'auto',
    'cartesia',
    'elevenlabs',
    'gemini',
    'openai',
  ]);
  const voiceProvRaw = String(raw.voiceProvider || '').trim().toLowerCase() as MotionVoiceProvider;
  const voiceProvider: MotionVoiceProvider = validVoiceProviders.has(voiceProvRaw)
    ? voiceProvRaw
    : 'auto';

  const hasExplicitPlans = Array.isArray(raw.allowedPlanSlugs);
  const allowedPlanSlugs = hasExplicitPlans
    ? Array.from(
        new Set(
          (raw.allowedPlanSlugs as unknown[])
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        )
      ).slice(0, 20)
    : [...DEFAULT_MOTION_ALLOWED_PLAN_SLUGS];

  const enabledModelIds = Array.isArray(raw.enabledModelIds)
    ? Array.from(
        new Set(
          (raw.enabledModelIds as unknown[])
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) => s.slice(0, 100))
        )
      ).slice(0, 200)
    : [];

  const planModelIds: Record<string, string[]> = {};
  if (raw.planModelIds && typeof raw.planModelIds === 'object' && !Array.isArray(raw.planModelIds)) {
    const entries = Object.entries(raw.planModelIds as Record<string, unknown>).slice(0, 20);
    for (const [rawSlug, rawList] of entries) {
      const slug = rawSlug.trim().toLowerCase().slice(0, 60);
      if (!slug || !Array.isArray(rawList)) continue;
      const cleaned = Array.from(
        new Set(
          rawList
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) => s.slice(0, 100))
        )
      ).slice(0, 200);
      if (cleaned.length > 0) {
        planModelIds[slug] = cleaned;
      }
    }
  }

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_MOTION_VIDEO_CONFIG.enabled,
    scriptModelId:
      typeof raw.scriptModelId === 'string' && raw.scriptModelId.trim()
        ? raw.scriptModelId.trim().slice(0, 100)
        : 'auto',
    voiceoverEnabled:
      typeof raw.voiceoverEnabled === 'boolean'
        ? raw.voiceoverEnabled
        : DEFAULT_MOTION_VIDEO_CONFIG.voiceoverEnabled,
    voiceProvider,
    cartesiaVoiceId:
      typeof raw.cartesiaVoiceId === 'string'
        ? raw.cartesiaVoiceId.trim().slice(0, 100)
        : '',
    defaultVoiceName,
    storyboardModelId:
      typeof raw.storyboardModelId === 'string' && raw.storyboardModelId.trim()
        ? raw.storyboardModelId.trim().slice(0, 100)
        : 'auto',
    renderCodeModelId:
      typeof raw.renderCodeModelId === 'string' && raw.renderCodeModelId.trim()
        ? raw.renderCodeModelId.trim().slice(0, 100)
        : 'auto',
    fallbackToAutoIfUnavailable:
      typeof raw.fallbackToAutoIfUnavailable === 'boolean'
        ? raw.fallbackToAutoIfUnavailable
        : true,
    maxDurationSec,
    allowedPlanSlugs,
    enabledModelIds,
    planModelIds,
  };
}

export const MOTION_VISUAL_STYLES: ReadonlyArray<{
  id: MotionVisualStyle;
  tagline: string;
  defaultTheme: MotionColorTheme;
}> = [
  {
    id: '2.5D Cinema',
    tagline: 'Multi-layer 2.5D perspective cards, parallax depth stages, and cinematic light sweeps',
    defaultTheme: {
      themeName: 'Obsidian Depth',
      background: '#080B14',
      surface: '#11182A',
      primary: '#60A5FA',
      accent: '#F59E0B',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
  },
  {
    id: 'SaaS 3D Showcase',
    tagline: 'Isometric floating UI panels, crisp product telemetry cards, and studio gradients',
    defaultTheme: {
      themeName: 'Cobalt Studio',
      background: '#0A0F1D',
      surface: '#141E35',
      primary: '#34D399',
      accent: '#3B82F6',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
  },
  {
    id: 'Kinetic Typography',
    tagline: 'Bold editorial type reveals, staggered sweeps, and crisp rhythmic transitions',
    defaultTheme: {
      themeName: 'Editorial Ink',
      background: '#0D0E12',
      surface: '#171923',
      primary: '#F8FAFC',
      accent: '#FF5A36',
      text: '#FFFFFF',
      mutedText: '#94A3B8',
    },
  },
  {
    id: 'Tech Explainer',
    tagline: 'Clean product geometry, grid diagrams, glowing nodes, and structured callouts',
    defaultTheme: {
      themeName: 'Precision Slate',
      background: '#090D16',
      surface: '#131B2E',
      primary: '#38BDF8',
      accent: '#6366F1',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
  },
  {
    id: 'Infographic',
    tagline: 'Animated charts, KPI counters, clean light/editorial cards, and structured data',
    defaultTheme: {
      themeName: 'Crisp Studio',
      background: '#F8FAFC',
      surface: '#FFFFFF',
      primary: '#0F172A',
      accent: '#2563EB',
      text: '#0F172A',
      mutedText: '#475569',
    },
  },
  {
    id: 'Dark Neon',
    tagline: 'High-contrast midnight canvas, luminous vector strokes, and kinetic energy',
    defaultTheme: {
      themeName: 'Midnight Pulse',
      background: '#07070D',
      surface: '#121224',
      primary: '#22D3EE',
      accent: '#F43F5E',
      text: '#F8FAFC',
      mutedText: '#A1A1AA',
    },
  },
];

export const MOTION_ASPECT_RATIOS: ReadonlyArray<{
  id: MotionAspectRatio;
  label: string;
  width: number;
  height: number;
}> = [
  { id: '16:9', label: '16:9 Landscape', width: 1280, height: 720 },
  { id: '9:16', label: '9:16 Vertical', width: 720, height: 1280 },
  { id: '4:5', label: '4:5 Social Feed', width: 1080, height: 1350 },
  { id: '1:1', label: '1:1 Square', width: 1080, height: 1080 },
];

export const MOTION_DURATIONS: ReadonlyArray<MotionDurationSec> = [15, 30, 45, 60, 90, 120];

export function getMotionCanvasDimensions(aspectRatio: MotionAspectRatio): {
  width: number;
  height: number;
} {
  const found = MOTION_ASPECT_RATIOS.find((item) => item.id === aspectRatio);
  return found ? { width: found.width, height: found.height } : { width: 1280, height: 720 };
}

export function getDefaultThemeForStyle(style: MotionVisualStyle): MotionColorTheme {
  const found = MOTION_VISUAL_STYLES.find((item) => item.id === style);
  return found ? { ...found.defaultTheme } : { ...MOTION_VISUAL_STYLES[0].defaultTheme };
}

export function rebalanceSceneDurations(
  scenes: MotionStoryboardScene[],
  targetDurationSec: number
): MotionStoryboardScene[] {
  if (scenes.length === 0) return [];
  const cleanTarget = Math.max(3, Math.round(targetDurationSec));
  const rawTotal = scenes.reduce((sum, s) => sum + Math.max(1, Number(s.durationSec) || 1), 0);
  const scaled = scenes.map((scene) => {
    const raw = Math.max(1, Number(scene.durationSec) || 1);
    return Math.max(2, Math.round((raw / rawTotal) * cleanTarget));
  });
  let diff = cleanTarget - scaled.reduce((a, b) => a + b, 0);
  let idx = scaled.length - 1;
  while (diff !== 0 && scaled.length > 0) {
    if (diff > 0) {
      scaled[idx] += 1;
      diff -= 1;
    } else if (scaled[idx] > 2) {
      scaled[idx] -= 1;
      diff += 1;
    } else {
      let adjusted = false;
      for (let i = 0; i < scaled.length; i++) {
        if (scaled[i] > 2) {
          scaled[i] -= 1;
          diff += 1;
          adjusted = true;
          break;
        }
      }
      if (!adjusted) break;
    }
    idx = (idx - 1 + scaled.length) % scaled.length;
  }

  return scenes.map((scene, index) => ({
    ...scene,
    sceneNumber: index + 1,
    durationSec: scaled[index] ?? Math.max(2, Math.round(cleanTarget / scenes.length)),
  }));
}

export function rebalanceScriptDurations(
  scenes: MotionVoiceoverScene[],
  targetDurationSec: MotionDurationSec
): MotionVoiceoverScene[] {
  if (scenes.length === 0) return [];
  const rawTotal = scenes.reduce(
    (sum, s) => sum + Math.max(1, Number(s.estimatedDurationSec) || 1),
    0
  );
  const scaled = scenes.map((scene) => {
    const raw = Math.max(1, Number(scene.estimatedDurationSec) || 1);
    return Math.max(2, Math.round((raw / rawTotal) * targetDurationSec));
  });
  let diff = targetDurationSec - scaled.reduce((a, b) => a + b, 0);
  let idx = scaled.length - 1;
  while (diff !== 0 && scaled.length > 0) {
    if (diff > 0) {
      scaled[idx] += 1;
      diff -= 1;
    } else if (scaled[idx] > 2) {
      scaled[idx] -= 1;
      diff += 1;
    } else {
      let adjusted = false;
      for (let i = 0; i < scaled.length; i++) {
        if (scaled[i] > 2) {
          scaled[i] -= 1;
          diff += 1;
          adjusted = true;
          break;
        }
      }
      if (!adjusted) break;
    }
    idx = (idx - 1 + scaled.length) % scaled.length;
  }

  return scenes.map((scene, index) => ({
    ...scene,
    sceneNumber: index + 1,
    estimatedDurationSec:
      scaled[index] ?? Math.max(2, Math.round(targetDurationSec / scenes.length)),
  }));
}

export interface MotionTimelineSegment {
  scene: MotionStoryboardScene;
  index: number;
  startSec: number;
  endSec: number;
  fromFrame: number;
  durationInFrames: number;
}

/**
 * Computes exact, gap-free frame segments for Remotion <Player> and Canvas export.
 */
export function computeMotionTimelineFrames(
  storyboard: Pick<MotionStoryboard, 'scenes' | 'totalDurationSec'>,
  fps = 30
): {
  fps: number;
  totalDurationSec: number;
  totalFrames: number;
  segments: MotionTimelineSegment[];
} {
  const safeFps = Math.max(15, Math.min(60, Math.round(fps || 30)));
  const scenes = Array.isArray(storyboard.scenes) ? storyboard.scenes : [];
  let cursorSec = 0;
  let cursorFrame = 0;

  const segments: MotionTimelineSegment[] = scenes.map((scene, index) => {
    const durSec = Math.max(1, Number(scene.durationSec) || 4);
    const durationInFrames = Math.max(safeFps, Math.round(durSec * safeFps));
    const seg: MotionTimelineSegment = {
      scene,
      index,
      startSec: Number(cursorSec.toFixed(3)),
      endSec: Number((cursorSec + durSec).toFixed(3)),
      fromFrame: cursorFrame,
      durationInFrames,
    };
    cursorSec += durSec;
    cursorFrame += durationInFrames;
    return seg;
  });

  const totalDurationSec = Number(
    Math.max(1, cursorSec || Number(storyboard.totalDurationSec) || 15).toFixed(3)
  );
  const totalFrames = Math.max(safeFps, cursorFrame || Math.round(totalDurationSec * safeFps));

  return {
    fps: safeFps,
    totalDurationSec,
    totalFrames,
    segments,
  };
}

