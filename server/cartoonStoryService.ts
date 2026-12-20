import crypto from 'node:crypto';
import type {
  FacetalkAnimationPlan,
  FacetalkAspectRatio,
  FacetalkBgmMood,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkSceneItem,
  FacetalkSubtitleCue,
} from '../shared/facetalk';
import type { ProviderSlug } from '../shared/types';
import { generateStructuredJson, routeImageGeneration } from './aiRouter';
import { db } from './db';

export interface CartoonDialogueBeat {
  id: string;
  speakerName: string;
  speakerRole: FacetalkCharacterRole;
  line: string;
  headline: string;
  environment: FacetalkEnvironmentType;
  expression: 'happy' | 'excited' | 'confused' | 'angry' | 'calm' | 'surprised';
  pose: 'talking' | 'walking' | 'pointing' | 'thinking' | 'celebrating' | 'working';
  cameraMove: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'static';
  bgTheme: 'warm-amber' | 'midnight-slate' | 'emerald-studio' | 'crimson-promo';
  visualScenePrompt?: string;
}

interface ActiveImageModelRow {
  model_key: string;
  provider_slug: string;
  base_url: string;
}

function findActiveCartoonImageModel(): ActiveImageModelRow | undefined {
  return db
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
        'You are a Pixar-grade Cartoon Story Director. Create a 4 scene multi-character animated cartoon story in the exact language of the user prompt (Bangla, Banglish, or English). Include a consistent `characterDesignNote` describing exact appearance & clothes of every character, and for each beat include `visualScenePrompt` in English describing the 3D Pixar animated movie scene clearly (no text in image).',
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
      beats = res.data.beats.slice(0, 4);
    }
  } catch {
    // Deterministic fallback below
  }

  if (beats.length === 0) {
    beats = [
      {
        id: 'b1',
        speakerName: 'Rafi',
        speakerRole: 'boy',
        line: params.prompt.slice(0, 90) || 'Let us start a brand new adventure today!',
        headline: 'The Adventure Begins',
        environment: 'village-morning',
        expression: 'excited',
        pose: 'walking',
        cameraMove: 'zoom-in',
        bgTheme: 'warm-amber',
      },
      {
        id: 'b2',
        speakerName: 'Mina',
        speakerRole: 'girl',
        line: 'Look what we discovered along the trail!',
        headline: 'A Surprising Discovery',
        environment: 'forest-trail',
        expression: 'surprised',
        pose: 'pointing',
        cameraMove: 'pan-right',
        bgTheme: 'emerald-studio',
      },
      {
        id: 'b3',
        speakerName: 'Robo',
        speakerRole: 'robot',
        line: 'Calculating the smartest solution together!',
        headline: 'Teamwork Wins',
        environment: 'cyber-lab',
        expression: 'happy',
        pose: 'celebrating',
        cameraMove: 'zoom-out',
        bgTheme: 'midnight-slate',
      },
    ];
  }

  const slice = durationInSeconds / beats.length;
  const castMap = new Map<string, { name: string; role: FacetalkCharacterRole }>();
  for (const b of beats) {
    if (!castMap.has(b.speakerName)) {
      castMap.set(b.speakerName, { name: b.speakerName, role: b.speakerRole || 'boy' });
    }
  }
  const castSummary = Array.from(castMap.values());
  const secondaryCast = castSummary[1] || { name: 'Mina', role: 'girl' as FacetalkCharacterRole };

  const imageModel = findActiveCartoonImageModel();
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

  const scenes: FacetalkSceneItem[] = beats.map((b, idx) => {
    const startSec = Number((idx * slice).toFixed(2));
    const endSec = idx === beats.length - 1 ? durationInSeconds : Number(((idx + 1) * slice).toFixed(2));
    const partner =
      b.speakerName === secondaryCast.name
        ? castSummary[0] || { name: 'Rafi', role: 'boy' as FacetalkCharacterRole }
        : secondaryCast;

    return {
      id: b.id || `cs-${idx + 1}-${crypto.randomUUID().slice(0, 4)}`,
      sceneType: 'cartoon-story',
      headline: b.headline || `Scene ${idx + 1}`,
      subline: b.line,
      mediaUrl: sceneImageUrls[idx],
      environment: sceneImageUrls[idx] ? 'none' : b.environment || 'village-morning',
      characters: [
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
          expression: 'happy',
          pose: idx % 2 === 0 ? 'thinking' : 'talking',
          position: 'right',
          facing: 'left',
          isSpeaking: false,
        },
      ],
      expression: b.expression || 'happy',
      cameraMove: b.cameraMove || 'zoom-in',
      transitionStyle: idx % 2 === 0 ? 'slide-up' : 'zoom-reveal',
      sfxType: idx === 0 ? 'impact_boom' : idx % 2 === 0 ? 'gentle_pop' : 'soft_whoosh',
      vfxOverlay: idx === beats.length - 1 ? 'confetti' : 'bokeh-particles',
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
