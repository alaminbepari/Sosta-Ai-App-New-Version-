import { z } from 'zod';

export const SceneGraphStylePresetSchema = z.enum([
  'Storybook Editorial',
  'Minimalist Tech Explainer',
  'Warm 2.5D Paper Cutout',
]);
export type SceneGraphStylePreset = z.infer<typeof SceneGraphStylePresetSchema>;

export const SceneGraphModeSchema = z.enum(['2d', '2.5d']);
export type SceneGraphMode = z.infer<typeof SceneGraphModeSchema>;

export const SceneGraphEasingSchema = z.enum([
  'Soft Editorial Ease',
  'Playful Spring',
  'Cinematic Linear',
]);
export type SceneGraphEasing = z.infer<typeof SceneGraphEasingSchema>;

export const SceneGraphLayerRoleSchema = z.enum([
  'background',
  'midBackground',
  'midground',
  'foreground',
  'atmosphere',
]);
export type SceneGraphLayerRole = z.infer<typeof SceneGraphLayerRoleSchema>;

export const SceneGraphLayerAnimationSchema = z.enum([
  'static',
  'float',
  'sway',
  'character-rig',
  'particles',
  'slide-in',
]);
export type SceneGraphLayerAnimation = z.infer<typeof SceneGraphLayerAnimationSchema>;

export const SceneGraphLayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: SceneGraphLayerRoleSchema,
  zDepth: z.number().min(-1).max(1), // -1 = far background, 0 = focal plane, +1 = foreground
  initialPos: z.object({
    x: z.number().default(0),
    y: z.number().default(0),
    scale: z.number().min(0.1).max(4).default(1),
  }),
  animationType: SceneGraphLayerAnimationSchema.default('static'),
  svgContent: z.string().optional(),
  assetRef: z.string().optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
});
export type SceneGraphLayer = z.infer<typeof SceneGraphLayerSchema>;

export const SceneGraphCameraMoveSchema = z.object({
  panX: z.number().min(-400).max(400).default(0),
  panY: z.number().min(-400).max(400).default(0),
  zoomStart: z.number().min(0.5).max(2.5).default(1),
  zoomEnd: z.number().min(0.5).max(2.5).default(1.06),
  easing: SceneGraphEasingSchema.default('Soft Editorial Ease'),
});
export type SceneGraphCameraMove = z.infer<typeof SceneGraphCameraMoveSchema>;

export const SceneGraphSfxCueSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['soft_whoosh', 'forest_chime', 'gentle_pop', 'warm_pad']),
  startFrame: z.number().int().min(0),
  volume: z.number().min(0).max(1).default(0.45),
});
export type SceneGraphSfxCue = z.infer<typeof SceneGraphSfxCueSchema>;

export const SceneGraphSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  narrationScript: z.string().default(''),
  durationInFrames: z.number().int().min(24).max(1800).default(96),
  mode: SceneGraphModeSchema.default('2.5d'),
  parallaxDepth: z.number().min(0).max(100).default(65),
  windSway: z.boolean().default(true),
  paperTexture: z.boolean().default(true),
  paperTextureOpacity: z.number().min(0).max(1).default(0.28),
  cameraMove: SceneGraphCameraMoveSchema.default({
    panX: 0,
    panY: 0,
    zoomStart: 1,
    zoomEnd: 1.06,
    easing: 'Soft Editorial Ease',
  }),
  layers: z.array(SceneGraphLayerSchema).min(1),
  sfxCues: z.array(SceneGraphSfxCueSchema).default([]),
  audioDataUrl: z.string().optional(),
  audioDurationSec: z.number().optional(),
  waveformPeaks: z.array(z.number()).optional(),
});
export type SceneGraphScene = z.infer<typeof SceneGraphSceneSchema>;

export const SceneGraphProjectMetaSchema = z.object({
  title: z.string().min(1).default('The Quiet Forest Lantern'),
  fps: z.number().int().min(12).max(60).default(24),
  width: z.number().int().min(360).max(3840).default(1920),
  height: z.number().int().min(360).max(3840).default(1080),
  stylePreset: SceneGraphStylePresetSchema.default('Storybook Editorial'),
  colorPalette: z
    .object({
      background: z.string().default('#FAF9F6'),
      surface: z.string().default('#F4F1EA'),
      primary: z.string().default('#191919'),
      accent: z.string().default('#D97757'),
      secondary: z.string().default('#6B7F6E'),
    })
    .default({
      background: '#FAF9F6',
      surface: '#F4F1EA',
      primary: '#191919',
      accent: '#D97757',
      secondary: '#6B7F6E',
    }),
  voiceName: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).default('Kore'),
  ambientMusicEnabled: z.boolean().default(true),
  ambientMusicVolume: z.number().min(0).max(1).default(0.18),
});
export type SceneGraphProjectMeta = z.infer<typeof SceneGraphProjectMetaSchema>;

export const SceneGraphSchema = z.object({
  projectMeta: SceneGraphProjectMetaSchema,
  scenes: z.array(SceneGraphSceneSchema).min(1),
});
export type SceneGraph = z.infer<typeof SceneGraphSchema>;

export const STYLE_PRESET_TOKENS: Record<
  SceneGraphStylePreset,
  {
    background: string;
    surface: string;
    primary: string;
    accent: string;
    secondary: string;
    filterCss: string;
  }
> = {
  'Storybook Editorial': {
    background: '#FAF9F6',
    surface: '#F4F1EA',
    primary: '#191919',
    accent: '#D97757',
    secondary: '#6B7F6E',
    filterCss: 'contrast(1.02) saturate(1.05)',
  },
  'Minimalist Tech Explainer': {
    background: '#F7F7F5',
    surface: '#EFECE6',
    primary: '#141413',
    accent: '#D97757',
    secondary: '#3B6E8C',
    filterCss: 'contrast(1.04) saturate(0.92)',
  },
  'Warm 2.5D Paper Cutout': {
    background: '#FBF6EE',
    surface: '#F3E9DC',
    primary: '#231F1D',
    accent: '#D97757',
    secondary: '#B4834E',
    filterCss: 'sepia(0.08) contrast(1.04) saturate(1.12)',
  },
};

export function computeSceneGraphTimeline(graph: SceneGraph): {
  fps: number;
  totalFrames: number;
  totalDurationSec: number;
  segments: Array<{
    scene: SceneGraphScene;
    index: number;
    fromFrame: number;
    durationInFrames: number;
    startSec: number;
    endSec: number;
  }>;
} {
  const fps = graph.projectMeta.fps || 24;
  let cursorFrame = 0;
  const segments = graph.scenes.map((scene, index) => {
    const durationInFrames = Math.max(24, Math.round(scene.durationInFrames || 96));
    const fromFrame = cursorFrame;
    cursorFrame += durationInFrames;
    return {
      scene,
      index,
      fromFrame,
      durationInFrames,
      startSec: Number((fromFrame / fps).toFixed(2)),
      endSec: Number((cursorFrame / fps).toFixed(2)),
    };
  });
  const totalFrames = Math.max(24, cursorFrame);
  return {
    fps,
    totalFrames,
    totalDurationSec: Number((totalFrames / fps).toFixed(2)),
    segments,
  };
}
