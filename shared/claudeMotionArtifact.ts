export type ClaudeMotionAspectRatio = '9:16' | '16:9' | '1:1';

export type ClaudeMotionStyle =
  | 'auto'
  | '2d-cartoon'
  | '3d-motion'
  | 'infographic'
  | 'kinetic-explainer'
  | 'storytelling';

export type ClaudeMotionBgmMood =
  | 'upbeat-cartoon'
  | 'emotional-story'
  | 'village-folk'
  | 'tech-pulse'
  | 'cinematic-epic';

export interface ClaudeMotionSceneBeat {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  visualBeat: string;
  caption: string;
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
}

export function getClaudeMotionDimensions(aspectRatio: ClaudeMotionAspectRatio): {
  width: number;
  height: number;
} {
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  return { width: 1280, height: 720 };
}
