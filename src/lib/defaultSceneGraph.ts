import type { SceneGraph } from '../../shared/sceneGraph';

const RIGGED_STORYTELLER_SVG = `<svg viewBox="0 0 420 520" xmlns="http://www.w3.org/2000/svg">
  <g id="limbs">
    <ellipse cx="210" cy="488" rx="88" ry="16" fill="rgba(25,25,25,0.12)" />
    <path d="M 155 320 C 120 350, 108 395, 130 418" stroke="#D97757" stroke-width="26" stroke-linecap="round" fill="none" />
    <circle cx="130" cy="418" r="14" fill="#F3C6A5" />
    <path d="M 265 320 C 305 340, 326 378, 345 348" stroke="#D97757" stroke-width="26" stroke-linecap="round" fill="none" />
    <circle cx="346" cy="346" r="14" fill="#F3C6A5" />
    <!-- Lantern in hand -->
    <line x1="346" y1="348" x2="346" y2="386" stroke="#191919" stroke-width="3" />
    <rect x="330" y="386" width="32" height="44" rx="8" fill="#FBE6B2" stroke="#191919" stroke-width="3" />
    <circle cx="346" cy="408" r="12" fill="#F59E0B" opacity="0.7" />
  </g>
  <g id="body">
    <path d="M 145 288 C 145 256, 275 256, 275 288 L 292 455 C 292 470, 128 470, 128 455 Z" fill="#D97757" />
    <path d="M 184 268 L 210 302 L 236 268 Z" fill="#FAF9F6" />
    <rect x="166" y="452" width="28" height="32" rx="10" fill="#2C302E" />
    <rect x="226" y="452" width="28" height="32" rx="10" fill="#2C302E" />
  </g>
  <g id="head">
    <path d="M 136 176 C 132 102, 288 102, 284 176 C 272 138, 148 138, 136 176 Z" fill="#2B2623" />
    <rect x="148" y="138" width="124" height="124" rx="56" fill="#F3C6A5" />
    <path d="M 148 164 C 165 130, 255 130, 272 164 C 242 148, 178 148, 148 164 Z" fill="#2B2623" />
    <g id="eyes">
      <circle cx="184" cy="196" r="8" fill="#191919" />
      <circle cx="187" cy="193" r="2.6" fill="#FAF9F6" />
      <circle cx="236" cy="196" r="8" fill="#191919" />
      <circle cx="239" cy="193" r="2.6" fill="#FAF9F6" />
      <path d="M 170 178 Q 184 170 198 178" stroke="#2B2623" stroke-width="4" stroke-linecap="round" fill="none" />
      <path d="M 222 178 Q 236 170 250 178" stroke="#2B2623" stroke-width="4" stroke-linecap="round" fill="none" />
    </g>
    <g id="mouth">
      <path d="M 192 228 Q 210 242 228 228" stroke="#191919" stroke-width="4.5" stroke-linecap="round" fill="none" />
    </g>
  </g>
</svg>`;

const HILLS_BG_SVG = `<svg viewBox="0 0 1920 1080" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
  <defs>
    <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F4EFE4" />
      <stop offset="100%" stop-color="#FAF9F6" />
    </linearGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#skyGrad)" />
  <circle cx="1480" cy="240" r="110" fill="#F2D7B6" opacity="0.7" />
  <path d="M 0 760 Q 420 560 920 710 T 1920 650 L 1920 1080 L 0 1080 Z" fill="#DCE3D8" />
  <path d="M 0 840 Q 520 680 1080 810 T 1920 760 L 1920 1080 L 0 1080 Z" fill="#B6C6B4" />
</svg>`;

const TREES_MID_SVG = `<svg viewBox="0 0 1920 1080" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
  <g opacity="0.88">
    <rect x="210" y="540" width="28" height="400" rx="10" fill="#6F5E53" />
    <circle cx="224" cy="510" r="120" fill="#6B7F6E" />
    <circle cx="150" cy="560" r="85" fill="#7D9380" />
    <rect x="1620" y="500" width="32" height="440" rx="10" fill="#6F5E53" />
    <circle cx="1636" cy="460" r="135" fill="#6B7F6E" />
    <circle cx="1715" cy="520" r="90" fill="#5A6E5D" />
  </g>
</svg>`;

const FOREGROUND_FOLIAGE_SVG = `<svg viewBox="0 0 1920 1080" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
  <path d="M -40 1080 Q 140 890 360 1080 Z" fill="#465749" />
  <path d="M 1520 1080 Q 1740 860 1960 1080 Z" fill="#465749" />
  <ellipse cx="960" cy="1055" rx="980" ry="52" fill="#566859" opacity="0.5" />
</svg>`;

export const DEFAULT_CARTOON_SCENE_GRAPH: SceneGraph = {
  projectMeta: {
    title: 'The Quiet Forest Lantern',
    fps: 24,
    width: 1920,
    height: 1080,
    stylePreset: 'Storybook Editorial',
    colorPalette: {
      background: '#FAF9F6',
      surface: '#F4F1EA',
      primary: '#191919',
      accent: '#D97757',
      secondary: '#6B7F6E',
    },
    voiceName: 'Kore',
    ambientMusicEnabled: true,
    ambientMusicVolume: 0.16,
  },
  scenes: [
    {
      id: 'scene-1',
      title: 'Dawn in the Quiet Woods',
      narrationScript:
        'At the edge of the quiet woods, a small paper lantern glows softly against the morning mist.',
      durationInFrames: 96,
      mode: '2.5d',
      parallaxDepth: 72,
      windSway: true,
      paperTexture: true,
      paperTextureOpacity: 0.28,
      cameraMove: {
        panX: 28,
        panY: -8,
        zoomStart: 1.0,
        zoomEnd: 1.08,
        easing: 'Soft Editorial Ease',
      },
      layers: [
        {
          id: 's1-bg',
          name: 'Distant Morning Hills',
          role: 'background',
          zDepth: -0.8,
          initialPos: { x: 0, y: 0, scale: 1.1 },
          animationType: 'static',
          svgContent: HILLS_BG_SVG,
        },
        {
          id: 's1-midbg',
          name: 'Pine & Birch Grove',
          role: 'midBackground',
          zDepth: -0.35,
          initialPos: { x: 0, y: 0, scale: 1.04 },
          animationType: 'sway',
          svgContent: TREES_MID_SVG,
        },
        {
          id: 's1-char',
          name: 'Lantern Keeper (Rigged)',
          role: 'midground',
          zDepth: 0.05,
          initialPos: { x: -160, y: 80, scale: 1.0 },
          animationType: 'character-rig',
          svgContent: RIGGED_STORYTELLER_SVG,
        },
        {
          id: 's1-fg',
          name: 'Foreground Foliage',
          role: 'foreground',
          zDepth: 0.75,
          initialPos: { x: 0, y: 0, scale: 1.08 },
          animationType: 'sway',
          svgContent: FOREGROUND_FOLIAGE_SVG,
        },
        {
          id: 's1-atmo',
          name: 'Floating Fireflies',
          role: 'atmosphere',
          zDepth: 0.35,
          initialPos: { x: 0, y: 0, scale: 1 },
          animationType: 'particles',
        },
      ],
      sfxCues: [
        {
          id: 'sfx-1',
          label: 'Soft Whoosh',
          type: 'soft_whoosh',
          startFrame: 0,
          volume: 0.4,
        },
        {
          id: 'sfx-2',
          label: 'Forest Chime',
          type: 'forest_chime',
          startFrame: 22,
          volume: 0.38,
        },
      ],
    },
    {
      id: 'scene-2',
      title: 'A Curious Discovery',
      narrationScript:
        'Why do the fireflies gather around this old oak tree every single autumn?',
      durationInFrames: 96,
      mode: '2.5d',
      parallaxDepth: 80,
      windSway: true,
      paperTexture: true,
      paperTextureOpacity: 0.28,
      cameraMove: {
        panX: -24,
        panY: 0,
        zoomStart: 1.04,
        zoomEnd: 1.12,
        easing: 'Playful Spring',
      },
      layers: [
        {
          id: 's2-bg',
          name: 'Distant Morning Hills',
          role: 'background',
          zDepth: -0.85,
          initialPos: { x: 0, y: 0, scale: 1.1 },
          animationType: 'static',
          svgContent: HILLS_BG_SVG,
        },
        {
          id: 's2-midbg',
          name: 'Pine & Birch Grove',
          role: 'midBackground',
          zDepth: -0.4,
          initialPos: { x: 0, y: 0, scale: 1.05 },
          animationType: 'sway',
          svgContent: TREES_MID_SVG,
        },
        {
          id: 's2-char',
          name: 'Lantern Keeper (Rigged)',
          role: 'midground',
          zDepth: 0.1,
          initialPos: { x: 140, y: 75, scale: 1.06 },
          animationType: 'character-rig',
          svgContent: RIGGED_STORYTELLER_SVG,
        },
        {
          id: 's2-fg',
          name: 'Foreground Foliage',
          role: 'foreground',
          zDepth: 0.8,
          initialPos: { x: 0, y: 0, scale: 1.08 },
          animationType: 'sway',
          svgContent: FOREGROUND_FOLIAGE_SVG,
        },
        {
          id: 's2-atmo',
          name: 'Floating Fireflies',
          role: 'atmosphere',
          zDepth: 0.45,
          initialPos: { x: 0, y: 0, scale: 1 },
          animationType: 'particles',
        },
      ],
      sfxCues: [
        {
          id: 'sfx-3',
          label: 'Gentle Pop',
          type: 'gentle_pop',
          startFrame: 6,
          volume: 0.45,
        },
      ],
    },
    {
      id: 'scene-3',
      title: 'Stories Carried by Light',
      narrationScript:
        'Because every tiny spark holds a story waiting to be told with warmth and wonder.',
      durationInFrames: 96,
      mode: '2.5d',
      parallaxDepth: 65,
      windSway: true,
      paperTexture: true,
      paperTextureOpacity: 0.3,
      cameraMove: {
        panX: 0,
        panY: -12,
        zoomStart: 1.08,
        zoomEnd: 1.0,
        easing: 'Soft Editorial Ease',
      },
      layers: [
        {
          id: 's3-bg',
          name: 'Distant Morning Hills',
          role: 'background',
          zDepth: -0.8,
          initialPos: { x: 0, y: 0, scale: 1.1 },
          animationType: 'static',
          svgContent: HILLS_BG_SVG,
        },
        {
          id: 's3-midbg',
          name: 'Pine & Birch Grove',
          role: 'midBackground',
          zDepth: -0.35,
          initialPos: { x: 0, y: 0, scale: 1.04 },
          animationType: 'sway',
          svgContent: TREES_MID_SVG,
        },
        {
          id: 's3-char',
          name: 'Lantern Keeper (Rigged)',
          role: 'midground',
          zDepth: 0.05,
          initialPos: { x: 0, y: 70, scale: 1.08 },
          animationType: 'character-rig',
          svgContent: RIGGED_STORYTELLER_SVG,
        },
        {
          id: 's3-fg',
          name: 'Foreground Foliage',
          role: 'foreground',
          zDepth: 0.75,
          initialPos: { x: 0, y: 0, scale: 1.08 },
          animationType: 'sway',
          svgContent: FOREGROUND_FOLIAGE_SVG,
        },
        {
          id: 's3-atmo',
          name: 'Floating Fireflies',
          role: 'atmosphere',
          zDepth: 0.4,
          initialPos: { x: 0, y: 0, scale: 1 },
          animationType: 'particles',
        },
      ],
      sfxCues: [
        {
          id: 'sfx-4',
          label: 'Forest Chime',
          type: 'forest_chime',
          startFrame: 10,
          volume: 0.42,
        },
      ],
    },
  ],
};
