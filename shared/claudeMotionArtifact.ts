export type ClaudeMotionAspectRatio = '9:16' | '16:9' | '1:1';

export type ClaudeMotionStyle =
  | 'auto'
  | '2d-cartoon'
  | '3d-motion'
  | 'infographic'
  | 'kinetic-explainer'
  | 'storytelling'
  | 'neon-cyber'
  | 'minimal-white'
  | 'whiteboard'
  | 'cinematic-doc'
  | 'retro-pop'
  | 'islamic-gold';

export type ClaudeMotionBgmMood =
  | 'upbeat-cartoon'
  | 'emotional-story'
  | 'village-folk'
  | 'tech-pulse'
  | 'cinematic-epic';

export type ClaudeMotionSfxCue =
  | 'whoosh'
  | 'pop'
  | 'impact'
  | 'chime'
  | 'riser'
  | 'click'
  | 'none';

export interface ClaudeMotionSceneBeat {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  visualBeat: string;
  caption: string;
  sfxCue?: ClaudeMotionSfxCue;
}

export interface ClaudeMotionSubtitleCue {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
}

export interface ClaudeMotionDirectorPlan {
  title: string;
  voiceoverScript: string;
  bgmMood: ClaudeMotionBgmMood;
  colorPalette: {
    background: string;
    surface: string;
    primary: string;
    accent: string;
    text: string;
  };
  scenes: ClaudeMotionSceneBeat[];
  subtitles: ClaudeMotionSubtitleCue[];
  directorNotes: string;
}

export interface ClaudeMotionArtifact {
  id: string;
  title: string;
  aspectRatio: ClaudeMotionAspectRatio;
  width: number;
  height: number;
  fps: number;
  durationInSeconds: number;
  script: string;
  bgmMood: ClaudeMotionBgmMood;
  scenes: ClaudeMotionSceneBeat[];
  subtitles: ClaudeMotionSubtitleCue[];
  htmlCode: string;
  gptModelUsed?: string;
  claudeModelUsed?: string;
  directorNotes?: string;
  usedFallback?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export function getClaudeMotionDimensions(aspectRatio: ClaudeMotionAspectRatio): {
  width: number;
  height: number;
} {
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  return { width: 1280, height: 720 };
}

const DEFAULT_SFX_SEQUENCE: readonly ClaudeMotionSfxCue[] = [
  'impact',
  'whoosh',
  'pop',
  'chime',
  'riser',
  'click',
];

/**
 * Normalizes scene timing to match the target/voiceover duration seamlessly,
 * assigns default SFX cues if missing, and prevents micro-scenes (< 2s) or overlaps.
 */
export function rebalanceMotionSceneTiming(
  scenes: ClaudeMotionSceneBeat[],
  totalDurationSec: number
): ClaudeMotionSceneBeat[] {
  if (!scenes.length) return [];
  const safeTotal = Math.max(4, totalDurationSec);
  const rawDurations = scenes.map((s) => Math.max(2.0, (s.endSec || 0) - (s.startSec || 0) || safeTotal / scenes.length));
  const rawSum = rawDurations.reduce((a, b) => a + b, 0) || safeTotal;
  let cursor = 0;

  return scenes.map((scene, idx) => {
    const dur = idx === scenes.length - 1 ? Math.max(1.5, safeTotal - cursor) : (rawDurations[idx] / rawSum) * safeTotal;
    const startSec = Number(cursor.toFixed(2));
    cursor += dur;
    const endSec = idx === scenes.length - 1 ? Number(safeTotal.toFixed(2)) : Number(cursor.toFixed(2));
    return {
      ...scene,
      startSec,
      endSec,
      sfxCue: scene.sfxCue ?? DEFAULT_SFX_SEQUENCE[idx % DEFAULT_SFX_SEQUENCE.length],
    };
  });
}
