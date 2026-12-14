import type {
  MotionCameraStyle,
  MotionCartoonAction,
  MotionCartoonCharacter,
  MotionColorTheme,
  MotionSceneLayout,
  MotionSfxStyle,
  MotionStoryboard,
  MotionTransitionStyle,
  MotionVisualEffect,
  MotionVisualStyle,
  MotionVoiceEmotion,
} from '../../shared/motionVideo';

export type MotionPresetCategory =
  | 'Kinetic Promo'
  | 'Tech / SaaS'
  | 'Retro & Editorial'
  | 'Story & Cinema';

export interface MotionStylePreset {
  id: string;
  name: string;
  category: MotionPresetCategory;
  tagline: string;
  visualStyle: MotionVisualStyle;
  colorTheme: MotionColorTheme;
  defaultCamera: MotionCameraStyle;
  defaultTransition: MotionTransitionStyle;
  defaultLayout: MotionSceneLayout;
  badgeText: string;
}

export const MOTION_PRESET_CATEGORIES: readonly MotionPresetCategory[] = [
  'Kinetic Promo',
  'Tech / SaaS',
  'Retro & Editorial',
  'Story & Cinema',
];

export const MOTION_STYLE_PRESETS: readonly MotionStylePreset[] = [
  // Kinetic Promo
  {
    id: 'keynote-stage',
    name: 'Keynote Stage',
    category: 'Kinetic Promo',
    tagline: 'Dramatic spotlight stage with crisp 2.5D depth',
    visualStyle: '2.5D Cinema',
    colorTheme: {
      themeName: 'Keynote Stage',
      background: '#090912',
      surface: '#16162A',
      primary: '#A855F7',
      accent: '#F59E0B',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
    defaultCamera: 'orbit-tilt',
    defaultTransition: 'zoom-blur',
    defaultLayout: 'hero-kinetic',
    badgeText: 'KEYNOTE',
  },
  {
    id: 'mega-sale',
    name: 'Mega Sale',
    category: 'Kinetic Promo',
    tagline: 'High-impact promo offer with bold amber & crimson contrast',
    visualStyle: 'Kinetic Typography',
    colorTheme: {
      themeName: 'Mega Sale',
      background: '#14080E',
      surface: '#26101B',
      primary: '#FBBF24',
      accent: '#F43F5E',
      text: '#FFFFFF',
      mutedText: '#FDA4AF',
    },
    defaultCamera: 'zoom-in',
    defaultTransition: 'slide',
    defaultLayout: 'callout-finale',
    badgeText: 'OFFER',
  },
  {
    id: 'ticker-tape',
    name: 'Ticker Tape',
    category: 'Kinetic Promo',
    tagline: 'Fast-paced news & announcement typography',
    visualStyle: 'Kinetic Typography',
    colorTheme: {
      themeName: 'Ticker Tape',
      background: '#0C0E14',
      surface: '#191D29',
      primary: '#FACC15',
      accent: '#38BDF8',
      text: '#FFFFFF',
      mutedText: '#9CA3AF',
    },
    defaultCamera: 'pan-left',
    defaultTransition: 'wipe',
    defaultLayout: 'timeline-flow',
    badgeText: 'LIVE',
  },
  {
    id: 'stomp-promo',
    name: 'Stomp Promo',
    category: 'Kinetic Promo',
    tagline: 'Punchy rhythmic text slams for reels & ads',
    visualStyle: 'Dark Neon',
    colorTheme: {
      themeName: 'Stomp Promo',
      background: '#050509',
      surface: '#12121F',
      primary: '#FF5A36',
      accent: '#22D3EE',
      text: '#FFFFFF',
      mutedText: '#A1A1AA',
    },
    defaultCamera: 'zoom-out',
    defaultTransition: 'flip-3d',
    defaultLayout: 'hero-kinetic',
    badgeText: 'STOMP',
  },

  // Tech / SaaS
  {
    id: 'liquid-glass',
    name: 'Liquid Glass',
    category: 'Tech / SaaS',
    tagline: 'Translucent glassmorphic panels & smooth studio glow',
    visualStyle: 'SaaS 3D Showcase',
    colorTheme: {
      themeName: 'Liquid Glass',
      background: '#070D19',
      surface: '#111C33',
      primary: '#38BDF8',
      accent: '#818CF8',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
    defaultCamera: 'orbit-tilt',
    defaultTransition: 'zoom-blur',
    defaultLayout: 'feature-grid',
    badgeText: 'SAAS',
  },
  {
    id: 'broadcast-lower-third',
    name: 'Broadcast Lower-Third',
    category: 'Tech / SaaS',
    tagline: 'Clean TV/news style stats & presenter cards',
    visualStyle: 'Tech Explainer',
    colorTheme: {
      themeName: 'Broadcast Blue',
      background: '#081226',
      surface: '#112244',
      primary: '#60A5FA',
      accent: '#F59E0B',
      text: '#F8FAFC',
      mutedText: '#CBD5E1',
    },
    defaultCamera: 'pan-right',
    defaultTransition: 'slide',
    defaultLayout: 'split-stat',
    badgeText: 'NEWS',
  },
  {
    id: 'tech-hud',
    name: 'Tech HUD',
    category: 'Tech / SaaS',
    tagline: 'Futuristic telemetry grid with emerald & cyan accents',
    visualStyle: 'Dark Neon',
    colorTheme: {
      themeName: 'Tech HUD',
      background: '#050A0E',
      surface: '#0C1821',
      primary: '#10B981',
      accent: '#22D3EE',
      text: '#ECFDF5',
      mutedText: '#6EE7B7',
    },
    defaultCamera: 'zoom-in',
    defaultTransition: 'wipe',
    defaultLayout: 'split-stat',
    badgeText: 'HUD',
  },
  {
    id: 'clean-white',
    name: 'Clean White',
    category: 'Tech / SaaS',
    tagline: 'Minimalist Apple-inspired light studio canvas',
    visualStyle: 'Infographic',
    colorTheme: {
      themeName: 'Clean White',
      background: '#F8FAFC',
      surface: '#FFFFFF',
      primary: '#0F172A',
      accent: '#2563EB',
      text: '#0F172A',
      mutedText: '#475569',
    },
    defaultCamera: 'zoom-in',
    defaultTransition: 'fade',
    defaultLayout: 'feature-grid',
    badgeText: 'CLEAN',
  },

  // Retro & Editorial
  {
    id: 'magazine-cover',
    name: 'Magazine Cover',
    category: 'Retro & Editorial',
    tagline: 'Bold editorial typography with warm print contrast',
    visualStyle: 'Kinetic Typography',
    colorTheme: {
      themeName: 'Magazine Cover',
      background: '#181412',
      surface: '#26201D',
      primary: '#F5EFE6',
      accent: '#E11D48',
      text: '#FAF7F2',
      mutedText: '#D6CFC7',
    },
    defaultCamera: 'zoom-out',
    defaultTransition: 'fade',
    defaultLayout: 'hero-kinetic',
    badgeText: 'ISSUE',
  },
  {
    id: 'stamp-badge',
    name: 'Stamp Badge',
    category: 'Retro & Editorial',
    tagline: 'Warm kraft paper aesthetic with vintage stamp accents',
    visualStyle: 'Infographic',
    colorTheme: {
      themeName: 'Stamp Badge',
      background: '#F4EDE2',
      surface: '#FFFBF5',
      primary: '#7C2D12',
      accent: '#D97706',
      text: '#292524',
      mutedText: '#78716C',
    },
    defaultCamera: 'static',
    defaultTransition: 'wipe',
    defaultLayout: 'callout-finale',
    badgeText: 'RETRO',
  },
  {
    id: 'paper-collage',
    name: 'Paper Collage',
    category: 'Retro & Editorial',
    tagline: 'Documentary newspaper & archival map storytelling',
    visualStyle: 'Tech Explainer',
    colorTheme: {
      themeName: 'Paper Collage',
      background: '#EDE6D8',
      surface: '#FAF6EE',
      primary: '#1E293B',
      accent: '#DC2626',
      text: '#111827',
      mutedText: '#57534E',
    },
    defaultCamera: 'pan-left',
    defaultTransition: 'slide',
    defaultLayout: 'timeline-flow',
    badgeText: 'DOCU',
  },
  {
    id: 'vaporwave',
    name: 'Vaporwave Neon',
    category: 'Retro & Editorial',
    tagline: '80s synthwave violet & magenta glow',
    visualStyle: 'Dark Neon',
    colorTheme: {
      themeName: 'Vaporwave',
      background: '#0F0721',
      surface: '#1D103D',
      primary: '#F472B6',
      accent: '#22D3EE',
      text: '#FDF4FF',
      mutedText: '#C4B5FD',
    },
    defaultCamera: 'orbit-tilt',
    defaultTransition: 'flip-3d',
    defaultLayout: 'hero-kinetic',
    badgeText: '80S',
  },

  // Story & Cinema
  {
    id: 'noir-spotlight',
    name: 'Noir Spotlight',
    category: 'Story & Cinema',
    tagline: 'Moody suspense & true-crime documentary atmosphere',
    visualStyle: '2.5D Cinema',
    colorTheme: {
      themeName: 'Noir Spotlight',
      background: '#060709',
      surface: '#12151C',
      primary: '#E2E8F0',
      accent: '#EF4444',
      text: '#F8FAFC',
      mutedText: '#94A3B8',
    },
    defaultCamera: 'zoom-in',
    defaultTransition: 'fade',
    defaultLayout: 'hero-kinetic',
    badgeText: 'NOIR',
  },
  {
    id: 'royal-velvet',
    name: 'Royal Velvet',
    category: 'Story & Cinema',
    tagline: 'Luxury gold & deep indigo cinematic storytelling',
    visualStyle: '2.5D Cinema',
    colorTheme: {
      themeName: 'Royal Velvet',
      background: '#0B091A',
      surface: '#171333',
      primary: '#FBBF24',
      accent: '#C084FC',
      text: '#FFFBEB',
      mutedText: '#CBD5E1',
    },
    defaultCamera: 'orbit-tilt',
    defaultTransition: 'zoom-blur',
    defaultLayout: 'callout-finale',
    badgeText: 'ROYAL',
  },
  {
    id: 'eco-nature',
    name: 'Eco Nature',
    category: 'Story & Cinema',
    tagline: 'Organic forest green & warm sunlight tones',
    visualStyle: '2.5D Cinema',
    colorTheme: {
      themeName: 'Eco Nature',
      background: '#071710',
      surface: '#102A1E',
      primary: '#34D399',
      accent: '#FCD34D',
      text: '#ECFDF5',
      mutedText: '#A7F3D0',
    },
    defaultCamera: 'pan-right',
    defaultTransition: 'fade',
    defaultLayout: 'timeline-flow',
    badgeText: 'STORY',
  },
];

export interface MotionSampleProject {
  id: string;
  title: string;
  tag: string;
  description: string;
  storyboard: MotionStoryboard;
}

export const MOTION_SAMPLE_PROJECTS: readonly MotionSampleProject[] = [
  {
    id: 'sample-smartwatch',
    title: 'নোভা এক্স ওয়ান স্মার্টওয়াচ',
    tag: '16:9 · Product Launch',
    description: 'Keynote-style product launch with 5 scenes & stats',
    storyboard: {
      videoTitle: 'নোভা এক্স ওয়ান স্মার্টওয়াচ',
      conceptSummary: 'Next-gen smartwatch launch promo in Bangla',
      visualStyle: '2.5D Cinema',
      aspectRatio: '16:9',
      totalDurationSec: 20,
      targetDurationSec: 30,
      motionDimension: '2.5D',
      depthIntensity: 75,
      showCaptions: true,
      voiceName: 'Kore',
      includeVoiceover: true,
      colorTheme: MOTION_STYLE_PRESETS[0].colorTheme,
      scenes: [
        {
          id: 's1',
          sceneNumber: 1,
          durationSec: 4,
          title: 'নোভা এক্স ওয়ান',
          subtitle: 'ভবিষ্যতের স্মার্টওয়াচ এখন আপনার হাতে',
          visualAnimation: '2.5D spotlight reveal',
          accentColor: '#A855F7',
          layoutStyle: 'hero-kinetic',
          badgeLabel: 'NEW LAUNCH',
          cameraMotion: 'orbit-tilt',
          transitionStyle: 'zoom-blur',
          depthIntensity: 80,
          voiceoverText: 'পরিচিত হোন নতুন নোভা এক্স ওয়ান স্মার্টওয়াচের সাথে।',
        },
        {
          id: 's2',
          sceneNumber: 2,
          durationSec: 4,
          title: '১৪ দিন ব্যাটারি ব্যাকআপ',
          subtitle: 'এক চার্জেই নিশ্চিন্ত ব্যবহার পুরো দুই সপ্তাহ',
          visualAnimation: 'KPI highlight with chart',
          accentColor: '#F59E0B',
          layoutStyle: 'split-stat',
          metricHighlight: '14 Days',
          badgeLabel: 'POWER',
          chartValues: [
            { label: 'Day 1', value: 100 },
            { label: 'Day 5', value: 78 },
            { label: 'Day 10', value: 42 },
            { label: 'Day 14', value: 15 },
          ],
          cameraMotion: 'zoom-in',
          transitionStyle: 'slide',
          depthIntensity: 70,
          voiceoverText: 'একবার চার্জ দিলেই চলবে টানা ১৪ দিন।',
        },
        {
          id: 's3',
          sceneNumber: 3,
          durationSec: 4,
          title: 'স্মার্ট হেলথ ট্র্যাকিং',
          subtitle: 'হার্ট রেট, অক্সিজেন ও ঘুমের নিখুঁত হিসাব',
          visualAnimation: 'Feature cards cascade',
          accentColor: '#38BDF8',
          layoutStyle: 'feature-grid',
          bulletPoints: ['24/7 Heart Rate', 'SpO2 Sensor', 'AMOLED 120Hz'],
          cameraMotion: 'pan-right',
          transitionStyle: 'flip-3d',
          depthIntensity: 75,
          voiceoverText: 'প্রতি মুহূর্তের স্বাস্থ্য তথ্য থাকছে আপনার কব্জিতেই।',
        },
        {
          id: 's4',
          sceneNumber: 4,
          durationSec: 4,
          title: 'অর্ডার করুন আজই',
          subtitle: 'লঞ্চ অফারে পাচ্ছেন বিশেষ মূল্যছাড়',
          visualAnimation: 'Finale callout',
          accentColor: '#F59E0B',
          layoutStyle: 'callout-finale',
          metricHighlight: '৳৪,৯৯৯',
          badgeLabel: 'LIMITED OFFER',
          cameraMotion: 'zoom-out',
          transitionStyle: 'zoom-blur',
          depthIntensity: 85,
          voiceoverText: 'সীমিত সময়ের অফারে আজই অর্ডার করুন।',
        },
      ],
    },
  },
  {
    id: 'sample-eid-offer',
    title: 'ঈদ মেগা সেল অফার',
    tag: '4:5 · Facebook Feed',
    description: 'High-contrast kinetic promo for Facebook & Instagram feed',
    storyboard: {
      videoTitle: 'ঈদ মেগা সেল অফার',
      conceptSummary: 'Eid discount campaign for social feed',
      visualStyle: 'Kinetic Typography',
      aspectRatio: '4:5',
      totalDurationSec: 16,
      targetDurationSec: 15,
      motionDimension: '2.5D',
      depthIntensity: 65,
      showCaptions: true,
      voiceName: 'Puck',
      includeVoiceover: true,
      colorTheme: MOTION_STYLE_PRESETS[1].colorTheme,
      scenes: [
        {
          id: 'e1',
          sceneNumber: 1,
          durationSec: 4,
          title: 'ঈদ মেগা সেল!',
          subtitle: 'সব কালেকশনে ৫০% পর্যন্ত বিশাল ছাড়',
          visualAnimation: 'Bold kinetic slam',
          accentColor: '#FBBF24',
          layoutStyle: 'hero-kinetic',
          badgeLabel: 'EID SPECIAL',
          cameraMotion: 'zoom-in',
          transitionStyle: 'slide',
          voiceoverText: 'চলে এলো বছরের সবচেয়ে বড় ঈদ মেগা সেল!',
        },
        {
          id: 'e2',
          sceneNumber: 2,
          durationSec: 4,
          title: 'মাত্র ৳৯৯৯ থেকে শুরু',
          subtitle: 'প্রিমিয়াম পাঞ্জাবি, শাড়ি ও গিফট আইটেম',
          visualAnimation: 'Feature showcase',
          accentColor: '#F43F5E',
          layoutStyle: 'feature-grid',
          bulletPoints: ['প্রিমিয়াম কটন', 'সারা দেশে ডেলিভারি', 'ক্যাশ অন ডেলিভারি'],
          cameraMotion: 'orbit-tilt',
          transitionStyle: 'flip-3d',
          voiceoverText: 'প্রিমিয়াম সব কালেকশন শুরু হচ্ছে মাত্র ৯৯৯ টাকা থেকে।',
        },
        {
          id: 'e3',
          sceneNumber: 3,
          durationSec: 4,
          title: 'অফার সীমিত সময়ের জন্য',
          subtitle: 'এখনই ইনবক্স বা ওয়েবসাইটে অর্ডার করুন',
          visualAnimation: 'Callout finale',
          accentColor: '#FBBF24',
          layoutStyle: 'callout-finale',
          metricHighlight: '50% OFF',
          badgeLabel: 'SHOP NOW',
          cameraMotion: 'zoom-out',
          transitionStyle: 'zoom-blur',
          voiceoverText: 'স্টক ফুরিয়ে যাওয়ার আগেই আজই অর্ডার করুন।',
        },
      ],
    },
  },
  {
    id: 'sample-saas-reel',
    title: 'AI Workflow SaaS Reel',
    tag: '9:16 · Reels / Shorts',
    description: 'Vertical SaaS explainer with KPI chart & clean glass UI',
    storyboard: {
      videoTitle: 'AI Workflow SaaS Reel',
      conceptSummary: 'Automate your team workflow 3x faster',
      visualStyle: 'SaaS 3D Showcase',
      aspectRatio: '9:16',
      totalDurationSec: 16,
      targetDurationSec: 15,
      motionDimension: '2.5D',
      depthIntensity: 80,
      showCaptions: true,
      voiceName: 'Zephyr',
      includeVoiceover: true,
      colorTheme: MOTION_STYLE_PRESETS[4].colorTheme,
      scenes: [
        {
          id: 'r1',
          sceneNumber: 1,
          durationSec: 4,
          title: 'Ship 3x Faster',
          subtitle: 'One AI workspace for docs, tasks, and code',
          visualAnimation: '2.5D floating UI',
          accentColor: '#38BDF8',
          layoutStyle: 'hero-kinetic',
          badgeLabel: 'AI WORKSPACE',
          cameraMotion: 'orbit-tilt',
          transitionStyle: 'zoom-blur',
          voiceoverText: 'Meet the AI workspace built for fast-moving teams.',
        },
        {
          id: 'r2',
          sceneNumber: 2,
          durationSec: 4,
          title: '78% Time Saved',
          subtitle: 'Automated reporting & instant summaries',
          visualAnimation: 'Chart growth',
          accentColor: '#818CF8',
          layoutStyle: 'split-stat',
          metricHighlight: '78%',
          chartValues: [
            { label: 'W1', value: 25 },
            { label: 'W2', value: 48 },
            { label: 'W3', value: 72 },
            { label: 'W4', value: 96 },
          ],
          cameraMotion: 'zoom-in',
          transitionStyle: 'slide',
          voiceoverText: 'Teams cut manual busywork by 78 percent in the first month.',
        },
        {
          id: 'r3',
          sceneNumber: 3,
          durationSec: 4,
          title: 'Start Free Today',
          subtitle: 'No credit card required · Setup in 60 seconds',
          visualAnimation: 'CTA finale',
          accentColor: '#38BDF8',
          layoutStyle: 'callout-finale',
          metricHighlight: 'FREE',
          badgeLabel: 'TRY NOW',
          cameraMotion: 'zoom-out',
          transitionStyle: 'fade',
          voiceoverText: 'Start your free workspace in under 60 seconds.',
        },
      ],
    },
  },
  {
    id: 'sample-cartoon-story',
    title: '২ডি কার্টুন গল্প: রহিমের দোকান',
    tag: '9:16 · 2D Cartoon Story',
    description: 'Animated 2D cartoon characters with Happy, Confused & Angry emotions',
    storyboard: {
      videoTitle: 'রহিমের ডিজিটাল দোকান',
      conceptSummary: '2D cartoon story about automating shop work with AI',
      visualStyle: '2.5D Cinema',
      aspectRatio: '9:16',
      totalDurationSec: 15,
      targetDurationSec: 15,
      motionDimension: '2.5D',
      depthIntensity: 70,
      showCaptions: true,
      voiceName: 'Puck',
      includeVoiceover: true,
      colorTheme: {
        themeName: 'Cartoon Sunset',
        background: '#131629',
        surface: '#1F2544',
        primary: '#FBBF24',
        accent: '#38BDF8',
        text: '#FFFFFF',
        mutedText: '#CBD5E1',
      },
      scenes: [
        {
          id: 'c1',
          sceneNumber: 1,
          durationSec: 5,
          title: 'হিসাব মেলে না কেন?!',
          subtitle: 'সারাদিন খাতায় লিখেও রহিমের মাথা ঘুরে যাচ্ছে',
          visualAnimation: '2D cartoon character confused',
          accentColor: '#38BDF8',
          layoutStyle: 'cartoon-story',
          badgeLabel: 'দৃশ্য ১ · গল্প',
          cartoonCharacter: 'boy',
          cartoonAction: 'thinking',
          voiceEmotion: 'confused',
          visualEffect: 'particles',
          sfxStyle: 'pop',
          cameraMotion: 'zoom-in',
          transitionStyle: 'slide',
          voiceoverText: 'আরে! সারাদিন খাতায় লিখেও আমার দোকানের হিসাব মিলছে না কেন?',
        },
        {
          id: 'c2',
          sceneNumber: 2,
          durationSec: 5,
          title: 'বিরক্তিকর পুরোনো পদ্ধতি!',
          subtitle: 'এভাবে আর সময় নষ্ট করা যাবে না',
          visualAnimation: '2D cartoon character angry',
          accentColor: '#F43F5E',
          layoutStyle: 'cartoon-story',
          badgeLabel: 'দৃশ্য ২ · সমস্যা',
          cartoonCharacter: 'founder',
          cartoonAction: 'pointing',
          voiceEmotion: 'angry',
          visualEffect: 'glitch-rgb',
          sfxStyle: 'impact',
          cameraMotion: 'pan-left',
          transitionStyle: 'flip-3d',
          voiceoverText: 'এভাবে আর নয়! প্রতিদিন ভুল হিসাবে আমার অনেক ক্ষতি হচ্ছে!',
        },
        {
          id: 'c3',
          sceneNumber: 3,
          durationSec: 5,
          title: 'বাহ! সব এখন অটোমেটিক!',
          subtitle: 'AI দিয়ে ১ ক্লিকেই দোকানের সব হিসাব রেডি',
          visualAnimation: '2D cartoon character celebrating',
          accentColor: '#34D399',
          layoutStyle: 'cartoon-story',
          badgeLabel: 'দৃশ্য ৩ · সমাধান',
          cartoonCharacter: 'girl',
          cartoonAction: 'celebrating',
          voiceEmotion: 'happy',
          visualEffect: 'confetti',
          sfxStyle: 'chime',
          cameraMotion: 'zoom-out',
          transitionStyle: 'zoom-blur',
          voiceoverText: 'বাহ! এখন AI দিয়ে মাত্র এক ক্লিকেই সব হিসাব একদম পারফেক্ট!',
        },
      ],
    },
  },
];

export const MOTION_VOICE_EMOTION_OPTIONS: ReadonlyArray<{
  id: MotionVoiceEmotion;
  label: string;
}> = [
  { id: 'auto', label: 'Auto (কথা বুঝে ইমোশন)' },
  { id: 'happy', label: 'Happy / Excited (খুশি)' },
  { id: 'angry', label: 'Angry / Intense (রাগী/জোরালো)' },
  { id: 'confused', label: 'Confused / Curious (অবাক/প্রশ্ন)' },
  { id: 'sad', label: 'Sad / Soft (দুঃখিত/নরম)' },
  { id: 'calm', label: 'Calm / Storyteller (স্বাভাবিক)' },
];

export const MOTION_CARTOON_CHARACTER_OPTIONS: ReadonlyArray<{
  id: MotionCartoonCharacter;
  label: string;
}> = [
  { id: 'none', label: 'No Character' },
  { id: 'boy', label: 'Rahim (Cartoon Boy)' },
  { id: 'girl', label: 'Nila (Cartoon Girl)' },
  { id: 'founder', label: 'Tech Founder' },
  { id: 'robot', label: 'AI Buddy Robot' },
];

export const MOTION_CARTOON_ACTION_OPTIONS: ReadonlyArray<{
  id: MotionCartoonAction;
  label: string;
}> = [
  { id: 'talking', label: 'Talking & Expressing' },
  { id: 'pointing', label: 'Pointing & Explaining' },
  { id: 'thinking', label: 'Thinking / Confused' },
  { id: 'celebrating', label: 'Celebrating / Happy' },
  { id: 'walking', label: 'Walking / Moving' },
];

export interface MotionBgMusicPreset {
  id: string;
  name: string;
  mood: string;
  bpm: number;
}

export const MOTION_BG_MUSIC_PRESETS: readonly MotionBgMusicPreset[] = [
  { id: 'ambient-pulse', name: 'Ambient Pulse', mood: 'Calm Tech', bpm: 95 },
  { id: 'upbeat-promo', name: 'Upbeat Promo', mood: 'Energetic Ad', bpm: 120 },
  { id: 'cinema-pad', name: 'Cinema Pad', mood: 'Deep Story', bpm: 78 },
];

/**
 * Synthesizes a clean, zero-dependency, offline-safe 6-second loopable WAV data URL
 * so background music works in both Remotion Player and exported videos without external URLs.
 */
export function generateSynthBgMusicDataUrl(presetId: string): string {
  const sampleRate = 16000;
  const durationSec = 6;
  const numSamples = sampleRate * durationSec;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // Chord frequencies per preset
  const chords =
    presetId === 'upbeat-promo'
      ? [
          [261.63, 329.63, 392.0],
          [293.66, 369.99, 440.0],
          [329.63, 415.3, 493.88],
          [261.63, 329.63, 392.0],
        ]
      : presetId === 'cinema-pad'
        ? [
            [130.81, 196.0, 233.08],
            [116.54, 174.61, 207.65],
            [103.83, 155.56, 196.0],
            [130.81, 196.0, 233.08],
          ]
        : [
            [220.0, 261.63, 329.63],
            [196.0, 246.94, 293.66],
            [174.61, 220.0, 261.63],
            [196.0, 246.94, 293.66],
          ];

  const chordLen = numSamples / chords.length;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.min(chords.length - 1, Math.floor(i / chordLen));
    const localT = (i % chordLen) / sampleRate;
    const chord = chords[chordIdx];

    // Smooth envelope for seamless loop & soft pad
    const loopFade =
      i < sampleRate * 0.1
        ? i / (sampleRate * 0.1)
        : i > numSamples - sampleRate * 0.1
          ? (numSamples - i) / (sampleRate * 0.1)
          : 1;

    const pulse =
      presetId === 'upbeat-promo'
        ? 0.55 + 0.45 * Math.abs(Math.sin(Math.PI * t * 4))
        : 0.75 + 0.25 * Math.sin(Math.PI * localT * 0.8);

    let sample = 0;
    for (const freq of chord) {
      sample += Math.sin(2 * Math.PI * freq * t) * 0.22;
    }
    sample = sample * pulse * loopFade;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 24000), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export const MOTION_SFX_OPTIONS: ReadonlyArray<{ id: MotionSfxStyle; label: string }> = [
  { id: 'whoosh', label: 'Whoosh Sweep' },
  { id: 'pop', label: 'Kinetic Pop' },
  { id: 'impact', label: 'Cinema Impact' },
  { id: 'chime', label: 'Sparkle Chime' },
  { id: 'none', label: 'No SFX' },
];

export const MOTION_VISUAL_EFFECT_OPTIONS: ReadonlyArray<{
  id: MotionVisualEffect;
  label: string;
}> = [
  { id: 'spotlight', label: 'Keynote Spotlight' },
  { id: 'particles', label: '2.5D Bokeh Particles' },
  { id: 'light-sweep', label: 'Glass Light Sweep' },
  { id: 'grid-pulse', label: 'Tech HUD Pulse' },
  { id: 'glitch-rgb', label: 'RGB Kinetic Glitch' },
  { id: 'confetti', label: 'Promo Confetti' },
  { id: 'none', label: 'Clean (No Effect)' },
];

const sfxCache = new Map<string, string>();

/**
 * Generates zero-cost, offline-safe WAV sound effects (whoosh, pop, impact, chime).
 */
export function generateSynthSfxDataUrl(sfx: MotionSfxStyle): string | null {
  if (!sfx || sfx === 'none') return null;
  const cached = sfxCache.get(sfx);
  if (cached) return cached;

  const sampleRate = 16000;
  const durationSec = sfx === 'pop' ? 0.25 : sfx === 'chime' ? 0.55 : 0.45;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let lp = 0;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const p = i / numSamples;
    let sample = 0;

    if (sfx === 'whoosh') {
      const noise = Math.sin(i * 12.9898) * 43758.5453;
      const white = (noise - Math.floor(noise)) * 2 - 1;
      const cutoff = 0.04 + 0.35 * Math.sin(Math.PI * p);
      lp = lp + cutoff * (white - lp);
      const env = Math.sin(Math.PI * p) ** 1.4;
      sample = lp * env * 0.75;
    } else if (sfx === 'pop') {
      const freq = 180 + 520 * (1 - p) ** 2;
      const env = Math.exp(-t * 18);
      sample = Math.sin(2 * Math.PI * freq * t) * env * 0.7;
    } else if (sfx === 'impact') {
      const freq = 140 * Math.exp(-t * 5) + 42;
      const env = Math.exp(-t * 6.5);
      sample = Math.sin(2 * Math.PI * freq * t) * env * 0.85;
    } else if (sfx === 'chime') {
      const env = Math.exp(-t * 6);
      sample =
        (Math.sin(2 * Math.PI * 880 * t) * 0.5 +
          Math.sin(2 * Math.PI * 1318.5 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1760 * t) * 0.25) *
        env;
    }

    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 24000), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const url = `data:audio/wav;base64,${btoa(binary)}`;
  sfxCache.set(sfx, url);
  return url;
}
