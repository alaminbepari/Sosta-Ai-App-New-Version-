export type FacetalkAspectRatio = '9:16' | '16:9' | '1:1';

export type FacetalkModelId = 'Claude 3.7 Sonnet' | 'Gemini 2.5 Pro' | 'GPT-4o';

export type FacetalkVideoType = 'auto' | 'cartoon' | 'infographic' | 'motion-promo' | '3d-motion';

export type FacetalkFontStyle =
  | 'modern-tech'
  | 'cartoon-playful'
  | 'editorial-serif'
  | 'bold-kinetic';

export type FacetalkBgmMood =
  | 'upbeat-cartoon'
  | 'emotional-story'
  | 'village-folk'
  | 'tech-pulse'
  | 'cinematic-epic';

export type FacetalkCharacterRole =
  | 'boy'
  | 'girl'
  | 'founder'
  | 'robot'
  | 'elder'
  | 'teacher'
  | 'merchant'
  | 'kid';

export type FacetalkCharacterPose =
  | 'talking'
  | 'walking'
  | 'pointing'
  | 'thinking'
  | 'celebrating'
  | 'working';

export type FacetalkCharacterExpression =
  | 'happy'
  | 'excited'
  | 'confused'
  | 'angry'
  | 'calm'
  | 'surprised';

export type FacetalkEnvironmentType =
  | 'none'
  | 'village-morning'
  | 'forest-trail'
  | 'classroom'
  | 'city-street'
  | 'office-studio'
  | 'home-living'
  | 'night-sky'
  | 'market-bazaar'
  | 'space-cosmos'
  | 'cyber-lab';

export type FacetalkPropType =
  | 'rickshaw'
  | 'van'
  | 'bike'
  | 'bicycle'
  | 'car'
  | 'bus'
  | 'boat'
  | 'market-stall'
  | 'laptop'
  | 'book'
  | 'coffee-cup'
  | 'phone'
  | 'rocket'
  | 'tree'
  | 'money-bag'
  | 'trophy'
  | 'clock'
  | 'megaphone'
  | 'house'
  | 'gift-box'
  | 'camera'
  | 'lightbulb'
  | 'chart-board'
  | 'backpack'
  | 'desk';

export interface FacetalkSceneCharacter {
  id: string;
  name?: string;
  role: FacetalkCharacterRole;
  expression: FacetalkCharacterExpression;
  pose: FacetalkCharacterPose;
  position: 'left' | 'center' | 'right';
  facing?: 'left' | 'right';
  isSpeaking?: boolean;
}

export interface FacetalkSceneProp {
  type: FacetalkPropType;
  label?: string;
  position: 'left' | 'center' | 'right' | 'top-left' | 'top-right';
  motion?: 'float' | 'bounce' | 'pulse' | 'spin-slow' | 'drive-right' | 'drive-left' | 'static';
  size?: 'normal' | 'hero';
}

export type FacetalkSceneType =
  | 'intro-kinetic'
  | 'cartoon-facetalk'
  | 'cartoon-story'
  | 'split-stat'
  | 'feature-cards'
  | 'outro-cta'
  | '3d-stage';

export type FacetalkTransitionType = 'fade' | 'slide-up' | 'zoom-reveal' | 'wipe-left';

export type FacetalkSfxType =
  | 'soft_whoosh'
  | 'forest_chime'
  | 'gentle_pop'
  | 'impact_boom'
  | 'sparkle_rise'
  | 'warm_pad';

export type FacetalkVfxOverlay =
  | 'none'
  | 'spotlight'
  | 'bokeh-particles'
  | 'light-sweep'
  | 'hud-rings'
  | 'confetti';

export type FacetalkThreeShape =
  | 'workflow-pipeline'
  | '3d-ui-showcase'
  | '3d-character'
  | 'rocket'
  | 'smartphone'
  | 'globe'
  | 'trophy'
  | 'crystal'
  | 'orbit-rings'
  | 'cyber-cube'
  | 'data-pillars'
  | 'nebula-sphere';

export interface FacetalkSubtitleCue {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
}

export interface FacetalkSceneItem {
  id: string;
  sceneType: FacetalkSceneType;
  headline: string;
  subline?: string;
  metricBadge?: string;
  bulletPoints?: string[];
  chartData?: Array<{ label: string; value: number }>;
  expression: FacetalkCharacterExpression;
  environment?: FacetalkEnvironmentType;
  characters?: FacetalkSceneCharacter[];
  props?: FacetalkSceneProp[];
  cameraMove: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'static';
  transitionStyle?: FacetalkTransitionType;
  sfxType?: FacetalkSfxType;
  vfxOverlay?: FacetalkVfxOverlay;
  threeShape?: FacetalkThreeShape;
  mediaQuery?: string;
  mediaUrl?: string;
  bgTheme: 'warm-amber' | 'midnight-slate' | 'emerald-studio' | 'crimson-promo';
  startSec: number;
  endSec: number;
}

export interface FacetalkAnimationPlan {
  title: string;
  aspectRatio: FacetalkAspectRatio;
  fps: number;
  durationInSeconds: number;
  characterStyle: FacetalkCharacterRole;
  fontStyle?: FacetalkFontStyle;
  bgmMood?: FacetalkBgmMood;
  referenceSummary?: string;
  directorToolsUsed?: string[];
  scenes: FacetalkSceneItem[];
  subtitles: FacetalkSubtitleCue[];
}

export type RawFootageFaceTalkTheme =
  | 'studio-amber'
  | 'clean-white'
  | 'editorial-indigo'
  | 'creator-emerald';

export interface RawFootageZoomBeat {
  id: string;
  startSec: number;
  endSec: number;
  scaleFrom: number;
  scaleTo: number;
  panX?: number;
  panY?: number;
}

export interface RawFootageCallout {
  id: string;
  startSec: number;
  endSec: number;
  badge?: string;
  headline: string;
  detail?: string;
  position: 'top-left' | 'top-right' | 'center-top';
}

export interface RawFootageFaceTalkPlan {
  title: string;
  aspectRatio: FacetalkAspectRatio;
  fps: number;
  durationInSeconds: number;
  speakerName?: string;
  speakerRole?: string;
  theme: RawFootageFaceTalkTheme;
  showProgressBar: boolean;
  showLowerThird: boolean;
  showCaptions: boolean;
  enableDynamicZoom: boolean;
  captions: FacetalkSubtitleCue[];
  zoomBeats: RawFootageZoomBeat[];
  callouts: RawFootageCallout[];
  storyModelUsed?: string;
  animationModelUsed?: string;
}

