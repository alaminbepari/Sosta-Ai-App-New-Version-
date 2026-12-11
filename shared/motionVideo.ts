export type MotionVisualStyle =
  | 'Kinetic Typography'
  | 'Tech Explainer'
  | 'Infographic'
  | 'Dark Neon';

export type MotionAspectRatio = '16:9' | '9:16' | '1:1';

export type MotionDurationSec = 15 | 30 | 45 | 60;

export type MotionSceneLayout =
  | 'hero-kinetic'
  | 'split-stat'
  | 'timeline-flow'
  | 'feature-grid'
  | 'callout-finale';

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
}

export interface MotionStoryboard {
  videoTitle: string;
  conceptSummary: string;
  visualStyle: MotionVisualStyle;
  aspectRatio: MotionAspectRatio;
  totalDurationSec: MotionDurationSec;
  colorTheme: MotionColorTheme;
  scenes: MotionStoryboardScene[];
}

export interface MotionRenderResult {
  renderCode: string;
  modelDisplayName: string;
  usedFallbackTemplate?: boolean;
}

export interface MotionVideoAdminConfig {
  enabled: boolean;
  storyboardModelId: string; // 'auto' or ai_models.id
  renderCodeModelId: string; // 'auto' or ai_models.id
  fallbackToAutoIfUnavailable: boolean;
  maxDurationSec: MotionDurationSec;
  allowedPlanSlugs: string[]; // empty array = all signed-in plans allowed
}

export const DEFAULT_MOTION_ALLOWED_PLAN_SLUGS = ['pro', 'business', 'agency'] as const;

export const MOTION_NO_PLANS_SENTINEL = '__none__';

export const DEFAULT_MOTION_VIDEO_CONFIG: MotionVideoAdminConfig = {
  enabled: true,
  storyboardModelId: 'auto',
  renderCodeModelId: 'auto',
  fallbackToAutoIfUnavailable: true,
  maxDurationSec: 60,
  allowedPlanSlugs: [...DEFAULT_MOTION_ALLOWED_PLAN_SLUGS],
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
    durRaw === 15 || durRaw === 30 || durRaw === 45 || durRaw === 60 ? durRaw : 60;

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

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_MOTION_VIDEO_CONFIG.enabled,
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
  };
}

export const MOTION_VISUAL_STYLES: ReadonlyArray<{
  id: MotionVisualStyle;
  tagline: string;
  defaultTheme: MotionColorTheme;
}> = [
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
  { id: '1:1', label: '1:1 Square', width: 1080, height: 1080 },
];

export const MOTION_DURATIONS: ReadonlyArray<MotionDurationSec> = [15, 30, 45, 60];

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
  targetDurationSec: MotionDurationSec
): MotionStoryboardScene[] {
  if (scenes.length === 0) return [];
  const rawTotal = scenes.reduce((sum, s) => sum + Math.max(1, Number(s.durationSec) || 1), 0);
  const scaled = scenes.map((scene) => {
    const raw = Math.max(1, Number(scene.durationSec) || 1);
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
    durationSec: scaled[index] ?? Math.max(2, Math.round(targetDurationSec / scenes.length)),
  }));
}
