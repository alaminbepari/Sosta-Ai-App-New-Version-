import crypto from 'node:crypto';
import type {
  FacetalkAnimationPlan,
  FacetalkAspectRatio,
  FacetalkBgmMood,
  FacetalkCharacterExpression,
  FacetalkCharacterPose,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkPropType,
  FacetalkSceneCharacter,
  FacetalkSceneItem,
  FacetalkSceneProp,
  FacetalkSceneType,
  FacetalkSfxType,
  FacetalkSubtitleCue,
  FacetalkTransitionType,
  FacetalkVfxOverlay,
} from '../shared/facetalk';
import type { ProviderSlug } from '../shared/types';
import { generateStructuredJson, routeImageGeneration } from './aiRouter';
import { db } from './db';

export interface CartoonBeatCharacter {
  name: string;
  role: FacetalkCharacterRole;
  expression?: FacetalkCharacterExpression;
  pose?: FacetalkCharacterPose;
  position?: 'left' | 'center' | 'right';
  facing?: 'left' | 'right';
  isSpeaking?: boolean;
}

export interface CartoonBeatProp {
  type: FacetalkPropType;
  label?: string;
  position?: 'left' | 'center' | 'right' | 'top-left' | 'top-right';
  motion?: 'float' | 'bounce' | 'pulse' | 'spin-slow' | 'drive-right' | 'drive-left' | 'static';
  size?: 'normal' | 'hero';
}

export interface CartoonDialogueBeat {
  id: string;
  sceneType?: FacetalkSceneType;
  speakerName: string;
  speakerRole: FacetalkCharacterRole;
  line: string;
  headline: string;
  environment: FacetalkEnvironmentType;
  expression: FacetalkCharacterExpression;
  pose: FacetalkCharacterPose;
  cameraMove: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'static';
  bgTheme: 'warm-amber' | 'midnight-slate' | 'emerald-studio' | 'crimson-promo';
  transitionStyle?: FacetalkTransitionType;
  sfxType?: FacetalkSfxType;
  vfxOverlay?: FacetalkVfxOverlay;
  characters?: CartoonBeatCharacter[];
  props?: CartoonBeatProp[];
  visualScenePrompt?: string;
}

const VALID_PROPS: FacetalkPropType[] = [
  'rickshaw',
  'van',
  'bike',
  'bicycle',
  'car',
  'bus',
  'boat',
  'market-stall',
  'laptop',
  'book',
  'coffee-cup',
  'phone',
  'rocket',
  'tree',
  'money-bag',
  'trophy',
  'clock',
  'megaphone',
  'house',
  'gift-box',
  'camera',
  'lightbulb',
  'chart-board',
  'backpack',
  'desk',
];

function buildPromptAwareFallbackBeats(prompt: string): CartoonDialogueBeat[] {
  const lower = prompt.toLowerCase();
  const shortPrompt = prompt.trim().slice(0, 85) || 'Let us explore something amazing today!';

  if (/(space|planet|rocket|star|moon|alien|galaxy|মহাকাশ|রকেট|চাঁদ)/.test(lower)) {
    return [
      {
        id: 'fb-1',
        sceneType: 'cartoon-facetalk',
        speakerName: 'Tariq',
        speakerRole: 'kid',
        line: shortPrompt,
        headline: 'Launch Countdown',
        environment: 'space-cosmos',
        expression: 'excited',
        pose: 'pointing',
        cameraMove: 'zoom-in',
        bgTheme: 'midnight-slate',
        transitionStyle: 'zoom-reveal',
        sfxType: 'impact_boom',
        vfxOverlay: 'hud-rings',
        props: [{ type: 'rocket', position: 'right', motion: 'float', size: 'hero' }],
      },
      {
        id: 'fb-2',
        sceneType: 'cartoon-story',
        speakerName: 'Nova',
        speakerRole: 'robot',
        line: 'Sensors locked! Ready to discover a whole new world together.',
        headline: 'Into The Orbit',
        environment: 'cyber-lab',
        expression: 'surprised',
        pose: 'working',
        cameraMove: 'pan-right',
        bgTheme: 'emerald-studio',
        transitionStyle: 'wipe-left',
        sfxType: 'soft_whoosh',
        vfxOverlay: 'light-sweep',
        props: [{ type: 'laptop', position: 'left', motion: 'pulse', size: 'normal' }],
      },
      {
        id: 'fb-3',
        sceneType: 'cartoon-story',
        speakerName: 'Tariq',
        speakerRole: 'kid',
        line: 'Mission accomplished — curiosity always leads to big discoveries!',
        headline: 'Mission Complete',
        environment: 'night-sky',
        expression: 'happy',
        pose: 'celebrating',
        cameraMove: 'zoom-out',
        bgTheme: 'warm-amber',
        transitionStyle: 'fade',
        sfxType: 'sparkle_rise',
        vfxOverlay: 'confetti',
        props: [{ type: 'trophy', position: 'center', motion: 'bounce', size: 'normal' }],
      },
    ];
  }

  if (/(school|study|exam|book|class|teacher|student|পড়া|স্কুল|বই|পরীক্ষা)/.test(lower)) {
    return [
      {
        id: 'fb-1',
        sceneType: 'cartoon-story',
        speakerName: 'Sadia',
        speakerRole: 'girl',
        line: shortPrompt,
        headline: 'A Tough Question',
        environment: 'classroom',
        expression: 'confused',
        pose: 'thinking',
        cameraMove: 'zoom-in',
        bgTheme: 'warm-amber',
        transitionStyle: 'slide-up',
        sfxType: 'gentle_pop',
        vfxOverlay: 'none',
        props: [
          { type: 'book', position: 'left', motion: 'float', size: 'normal' },
          { type: 'clock', position: 'top-right', motion: 'pulse', size: 'normal' },
        ],
      },
      {
        id: 'fb-2',
        sceneType: 'cartoon-story',
        speakerName: 'Sir Karim',
        speakerRole: 'teacher',
        line: 'Break the problem into small steps and everything becomes clear!',
        headline: 'The Smart Trick',
        environment: 'classroom',
        expression: 'happy',
        pose: 'pointing',
        cameraMove: 'pan-left',
        bgTheme: 'emerald-studio',
        transitionStyle: 'wipe-left',
        sfxType: 'soft_whoosh',
        vfxOverlay: 'spotlight',
        props: [{ type: 'lightbulb', position: 'top-left', motion: 'pulse', size: 'normal' }],
      },
      {
        id: 'fb-3',
        sceneType: 'cartoon-story',
        speakerName: 'Sadia',
        speakerRole: 'girl',
        line: 'Aha! Now it all makes sense — learning can actually be fun!',
        headline: 'Problem Solved',
        environment: 'home-living',
        expression: 'excited',
        pose: 'celebrating',
        cameraMove: 'zoom-out',
        bgTheme: 'crimson-promo',
        transitionStyle: 'zoom-reveal',
        sfxType: 'sparkle_rise',
        vfxOverlay: 'confetti',
        props: [{ type: 'trophy', position: 'right', motion: 'bounce', size: 'normal' }],
      },
    ];
  }

  return [
    {
      id: 'fb-1',
      sceneType: 'cartoon-facetalk',
      speakerName: 'Nabil',
      speakerRole: 'boy',
      line: shortPrompt,
      headline: 'The Story Begins',
      environment: 'city-street',
      expression: 'excited',
      pose: 'walking',
      cameraMove: 'zoom-in',
      bgTheme: 'warm-amber',
      transitionStyle: 'slide-up',
      sfxType: 'gentle_pop',
      vfxOverlay: 'bokeh-particles',
      props: [{ type: 'rickshaw', position: 'right', motion: 'drive-left', size: 'hero' }],
    },
    {
      id: 'fb-2',
      sceneType: 'cartoon-story',
      speakerName: 'Tania',
      speakerRole: 'girl',
      line: 'Wait — look closer! Every challenge has a clever way forward.',
      headline: 'A Clever Twist',
      environment: 'market-bazaar',
      expression: 'surprised',
      pose: 'pointing',
      cameraMove: 'pan-right',
      bgTheme: 'emerald-studio',
      transitionStyle: 'wipe-left',
      sfxType: 'soft_whoosh',
      vfxOverlay: 'spotlight',
      props: [{ type: 'lightbulb', position: 'top-right', motion: 'pulse', size: 'normal' }],
    },
    {
      id: 'fb-3',
      sceneType: 'cartoon-story',
      speakerName: 'Nabil',
      speakerRole: 'boy',
      line: 'Together we turned an ordinary day into a winning story!',
      headline: 'Happy Ending',
      environment: 'village-morning',
      expression: 'happy',
      pose: 'celebrating',
      cameraMove: 'zoom-out',
      bgTheme: 'midnight-slate',
      transitionStyle: 'zoom-reveal',
      sfxType: 'sparkle_rise',
      vfxOverlay: 'confetti',
      props: [{ type: 'gift-box', position: 'center', motion: 'bounce', size: 'normal' }],
    },
  ];
}

interface ActiveImageModelRow {
  model_key: string;
  provider_slug: string;
  base_url: string;
}

async function findActiveCartoonImageModel(): Promise<ActiveImageModelRow | undefined> {
  return await db
    .prepare(
      `SELECT m.model_key, p.slug as provider_slug, p.base_url
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1 AND m.capabilities_json LIKE '%"image"%'
       ORDER BY m.min_plan_tier ASC, m.display_name ASC
       LIMIT 1`
    )
    .get() as ActiveImageModelRow | undefined;
}

export async function generateCartoonStoryPlan(params: {
  prompt: string;
  aspectRatio?: FacetalkAspectRatio;
  durationInSeconds?: number;
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  signal?: AbortSignal;
}): Promise<{
  plan: FacetalkAnimationPlan;
  voiceoverScript: string;
  castSummary: Array<{ name: string; role: FacetalkCharacterRole }>;
}> {
  const aspectRatio: FacetalkAspectRatio = params.aspectRatio || '9:16';
  const durationInSeconds = Math.max(8, Math.min(45, Math.round(params.durationInSeconds || 16)));

  let title = params.prompt.trim().slice(0, 48) || 'Cartoon Story';
  let bgmMood: FacetalkBgmMood = 'upbeat-cartoon';
  let characterDesignNote = '';
  let beats: CartoonDialogueBeat[] = [];

  try {
    const res = await generateStructuredJson<{
      title: string;
      bgmMood: FacetalkBgmMood;
      characterDesignNote: string;
      beats: CartoonDialogueBeat[];
    }>({
      providerSlug: params.providerSlug,
      baseUrl: params.baseUrl,
      envKeyName: params.envKeyName,
      modelKey: params.modelKey,
      systemInstruction:
        'You are a creative 2D Cartoon Story Director. Create a 4 to 5 scene animated cartoon story in the exact language of the user prompt (Bangla, Banglish, or English). Make every story visually distinct: vary `sceneType` (`cartoon-facetalk` for solo close-up focus, `cartoon-story` for multi-character action/dialogue), vary `characters` (1, 2, or 3 characters with distinct positions, poses, and expressions), and include 1 to 2 animated `props` per scene from the allowed list (using `drive-right`/`drive-left` for vehicles like rickshaw/car/bus/bike/van/boat, `float`/`bounce`/`pulse` for objects like rocket/lightbulb/book/laptop/trophy). Vary `environment`, `bgTheme`, `transitionStyle`, `sfxType`, and `vfxOverlay` so each scene feels alive and unique.',
      prompt: `Story Idea: ${params.prompt}\nTarget Duration: ${durationInSeconds}s`,
      structuredOutput: {
        name: 'cartoon_story_plan',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            characterDesignNote: { type: 'string' },
            bgmMood: {
              type: 'string',
              enum: ['upbeat-cartoon', 'emotional-story', 'village-folk', 'tech-pulse', 'cinematic-epic'],
            },
            beats: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  sceneType: {
                    type: 'string',
                    enum: ['cartoon-story', 'cartoon-facetalk'],
                  },
                  speakerName: { type: 'string' },
                  speakerRole: {
                    type: 'string',
                    enum: ['boy', 'girl', 'founder', 'robot', 'elder', 'teacher', 'merchant', 'kid'],
                  },
                  line: { type: 'string' },
                  headline: { type: 'string' },
                  visualScenePrompt: { type: 'string' },
                  environment: {
                    type: 'string',
                    enum: [
                      'village-morning',
                      'forest-trail',
                      'classroom',
                      'city-street',
                      'office-studio',
                      'home-living',
                      'night-sky',
                      'market-bazaar',
                      'space-cosmos',
                      'cyber-lab',
                    ],
                  },
                  expression: {
                    type: 'string',
                    enum: ['happy', 'excited', 'confused', 'angry', 'calm', 'surprised'],
                  },
                  pose: {
                    type: 'string',
                    enum: ['talking', 'walking', 'pointing', 'thinking', 'celebrating', 'working'],
                  },
                  cameraMove: {
                    type: 'string',
                    enum: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'],
                  },
                  bgTheme: {
                    type: 'string',
                    enum: ['warm-amber', 'midnight-slate', 'emerald-studio', 'crimson-promo'],
                  },
                  transitionStyle: {
                    type: 'string',
                    enum: ['fade', 'slide-up', 'zoom-reveal', 'wipe-left'],
                  },
                  sfxType: {
                    type: 'string',
                    enum: ['soft_whoosh', 'forest_chime', 'gentle_pop', 'impact_boom', 'sparkle_rise', 'warm_pad'],
                  },
                  vfxOverlay: {
                    type: 'string',
                    enum: ['none', 'spotlight', 'bokeh-particles', 'light-sweep', 'hud-rings', 'confetti'],
                  },
                  characters: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        role: {
                          type: 'string',
                          enum: ['boy', 'girl', 'founder', 'robot', 'elder', 'teacher', 'merchant', 'kid'],
                        },
                        expression: {
                          type: 'string',
                          enum: ['happy', 'excited', 'confused', 'angry', 'calm', 'surprised'],
                        },
                        pose: {
                          type: 'string',
                          enum: ['talking', 'walking', 'pointing', 'thinking', 'celebrating', 'working'],
                        },
                        position: { type: 'string', enum: ['left', 'center', 'right'] },
                        facing: { type: 'string', enum: ['left', 'right'] },
                        isSpeaking: { type: 'boolean' },
                      },
                      required: ['name', 'role'],
                    },
                  },
                  props: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        type: { type: 'string', enum: VALID_PROPS },
                        label: { type: 'string' },
                        position: { type: 'string', enum: ['left', 'center', 'right', 'top-left', 'top-right'] },
                        motion: {
                          type: 'string',
                          enum: ['float', 'bounce', 'pulse', 'spin-slow', 'drive-right', 'drive-left', 'static'],
                        },
                        size: { type: 'string', enum: ['normal', 'hero'] },
                      },
                      required: ['type'],
                    },
                  },
                },
                required: ['speakerName', 'speakerRole', 'line', 'headline', 'environment'],
              },
            },
          },
          required: ['title', 'beats'],
        },
      },
      signal: params.signal,
    });

    if (res.data?.title) title = res.data.title;
    if (res.data?.bgmMood) bgmMood = res.data.bgmMood;
    if (res.data?.characterDesignNote) characterDesignNote = res.data.characterDesignNote;
    if (Array.isArray(res.data?.beats) && res.data.beats.length > 0) {
      beats = res.data.beats.slice(0, 5);
    }
  } catch {
    // Prompt-aware fallback below
  }

  if (beats.length === 0) {
    beats = buildPromptAwareFallbackBeats(params.prompt);
  }

  const slice = durationInSeconds / beats.length;
  const castMap = new Map<string, { name: string; role: FacetalkCharacterRole }>();
  for (const b of beats) {
    if (!castMap.has(b.speakerName)) {
      castMap.set(b.speakerName, { name: b.speakerName, role: b.speakerRole || 'boy' });
    }
    if (Array.isArray(b.characters)) {
      for (const ch of b.characters) {
        if (ch?.name && !castMap.has(ch.name)) {
          castMap.set(ch.name, { name: ch.name, role: ch.role || 'boy' });
        }
      }
    }
  }
  const castSummary = Array.from(castMap.values());
  const secondaryCast = castSummary[1] || { name: 'Tania', role: 'girl' as FacetalkCharacterRole };

  const imageModel = await findActiveCartoonImageModel();
  const sceneImageUrls: Array<string | undefined> = imageModel
    ? await Promise.all(
        beats.map(async (b) => {
          const sceneDesc =
            b.visualScenePrompt ||
            `${b.speakerName} (${b.speakerRole}) in ${b.environment}, ${b.expression} expression, ${b.pose}`;
          const imgPrompt = [
            '3D Pixar animated movie still, vibrant cinematic lighting, rich expressive characters, detailed storybook environment, no text or watermarks.',
            characterDesignNote ? `Consistent Characters: ${characterDesignNote}.` : '',
            `Scene Action: ${sceneDesc}`,
          ]
            .filter(Boolean)
            .join(' ');
          try {
            const imgRes = await routeImageGeneration({
              providerSlug: imageModel.provider_slug as ProviderSlug,
              baseUrl: imageModel.base_url,
              modelKey: imageModel.model_key,
              prompt: imgPrompt,
              aspectRatio,
            });
            return imgRes.imageDataUrl;
          } catch {
            return undefined;
          }
        })
      )
    : beats.map(() => undefined);

  const fallbackTransitions: FacetalkTransitionType[] = ['slide-up', 'wipe-left', 'zoom-reveal', 'fade'];
  const fallbackSfx: FacetalkSfxType[] = ['impact_boom', 'gentle_pop', 'soft_whoosh', 'sparkle_rise'];

  const scenes: FacetalkSceneItem[] = beats.map((b, idx) => {
    const startSec = Number((idx * slice).toFixed(2));
    const endSec = idx === beats.length - 1 ? durationInSeconds : Number(((idx + 1) * slice).toFixed(2));
    const partner =
      b.speakerName === secondaryCast.name
        ? castSummary[0] || { name: 'Nabil', role: 'boy' as FacetalkCharacterRole }
        : secondaryCast;

    const sceneType: FacetalkSceneType =
      b.sceneType === 'cartoon-facetalk' || b.sceneType === 'cartoon-story'
        ? b.sceneType
        : idx === 0 && beats.length > 2
          ? 'cartoon-facetalk'
          : 'cartoon-story';

    let sceneCharacters: FacetalkSceneCharacter[];
    if (Array.isArray(b.characters) && b.characters.length > 0) {
      sceneCharacters = b.characters.slice(0, 3).map((ch, cIdx) => ({
        id: `char-${idx}-${cIdx}`,
        name: ch.name || b.speakerName,
        role: ch.role || b.speakerRole || 'boy',
        expression: ch.expression || b.expression || 'happy',
        pose: ch.pose || b.pose || 'talking',
        position: ch.position || (b.characters!.length === 1 ? 'center' : cIdx === 0 ? 'left' : 'right'),
        facing: ch.facing || (cIdx % 2 === 0 ? 'right' : 'left'),
        isSpeaking: ch.isSpeaking ?? cIdx === 0,
      }));
    } else if (sceneType === 'cartoon-facetalk') {
      sceneCharacters = [
        {
          id: `char-solo-${idx}`,
          name: b.speakerName,
          role: b.speakerRole || 'boy',
          expression: b.expression || 'happy',
          pose: b.pose || 'talking',
          position: 'center',
          facing: 'right',
          isSpeaking: true,
        },
      ];
    } else {
      sceneCharacters = [
        {
          id: `char-main-${idx}`,
          name: b.speakerName,
          role: b.speakerRole || 'boy',
          expression: b.expression || 'happy',
          pose: b.pose || 'talking',
          position: 'left',
          facing: 'right',
          isSpeaking: true,
        },
        {
          id: `char-partner-${idx}`,
          name: partner.name,
          role: partner.role,
          expression: idx % 2 === 0 ? 'surprised' : 'happy',
          pose: idx % 2 === 0 ? 'thinking' : 'pointing',
          position: 'right',
          facing: 'left',
          isSpeaking: false,
        },
      ];
    }

    const sceneProps: FacetalkSceneProp[] | undefined = Array.isArray(b.props)
      ? b.props
          .filter((p) => p && VALID_PROPS.includes(p.type))
          .slice(0, 3)
          .map((p, pIdx) => ({
            type: p.type,
            label: p.label,
            position: p.position || (pIdx === 0 ? 'right' : 'top-left'),
            motion: p.motion || 'float',
            size: p.size || 'normal',
          }))
      : undefined;

    return {
      id: b.id || `cs-${idx + 1}-${crypto.randomUUID().slice(0, 4)}`,
      sceneType,
      headline: b.headline || `Scene ${idx + 1}`,
      subline: b.line,
      mediaUrl: sceneImageUrls[idx],
      environment: sceneImageUrls[idx] ? 'none' : b.environment || 'village-morning',
      characters: sceneCharacters,
      props: sceneProps,
      characterRole: b.speakerRole || 'boy',
      expression: b.expression || 'happy',
      cameraMove: b.cameraMove || 'zoom-in',
      transitionStyle: b.transitionStyle || fallbackTransitions[idx % fallbackTransitions.length],
      sfxType: b.sfxType || fallbackSfx[idx % fallbackSfx.length],
      vfxOverlay: b.vfxOverlay || (idx === beats.length - 1 ? 'confetti' : 'bokeh-particles'),
      bgTheme: b.bgTheme || 'warm-amber',
      startSec,
      endSec,
    };
  });

  const subtitles: FacetalkSubtitleCue[] = beats.map((b, idx) => ({
    id: `sub-${idx + 1}`,
    text: `${b.speakerName}: ${b.line}`,
    startSec: scenes[idx].startSec,
    endSec: scenes[idx].endSec,
  }));

  const voiceoverScript = beats.map((b) => b.line).join(' ');

  return {
    plan: {
      title,
      aspectRatio,
      fps: 30,
      durationInSeconds,
      characterStyle: beats[0]?.speakerRole || 'boy',
      bgmMood,
      scenes,
      subtitles,
    },
    voiceoverScript,
    castSummary,
  };
}
