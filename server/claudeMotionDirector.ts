import {
  SceneGraphSchema,
  STYLE_PRESET_TOKENS,
  type SceneGraph,
  type SceneGraphStylePreset,
} from '../shared/sceneGraph';
import type {
  FacetalkAnimationPlan,
  FacetalkAspectRatio,
  FacetalkCharacterExpression,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkPropType,
  FacetalkSceneItem,
  FacetalkSubtitleCue,
  FacetalkThreeShape,
  FacetalkVfxOverlay,
  FacetalkVideoType,
} from '../shared/facetalk';
import type { ProviderSlug } from '../shared/types';
import { AE_3D_MOTION_SKILL_PROMPT } from './aeMotionSkill';
import { routeStreamingCompletion } from './aiRouter';
import { db, getMotionVideoConfig } from './db';
import {
  callExternalMcpIfConfigured,
  mcpEnrichScenesWithEntities,
  mcpExtractStoryEntities,
  mcpFetchTopicDocumentation,
  mcpSelect3DSubject,
  mcpSelectBackgroundMusic,
} from './directorMcpAgent';
import { getStudioBrainContext, recordBrainLearning } from './motionStudioBrain';
import {
  detectVoiceEmotionFromText,
  resolveMotionModelCandidatesForStage,
  resolveMotionModelForStage,
  type MotionPipelineStage,
  type ResolvedMotionClaudeModel,
} from './motionVideoService';

async function resolveModelCandidates(
  modelId?: string,
  stage: MotionPipelineStage = 'storyboard'
): Promise<ResolvedMotionClaudeModel[]> {
  const candidates: ResolvedMotionClaudeModel[] = [];
  let effectiveModelId = modelId;
  if (!effectiveModelId || effectiveModelId === 'auto') {
    try {
      const adminCfg = await getMotionVideoConfig();
      const stageModel =
        stage === 'script' ? adminCfg.scriptModelId : adminCfg.storyboardModelId;
      if (stageModel && stageModel !== 'auto') {
        effectiveModelId = stageModel;
      }
    } catch {
      // Ignore config read errors
    }
  }

  if (effectiveModelId && effectiveModelId !== 'auto') {
    try {
      const row = await db
        .prepare(
          `SELECT m.id, m.display_name, m.model_key, m.max_output_tokens, p.slug AS provider_slug, p.base_url, p.env_key_name
           FROM ai_models m
           JOIN ai_providers p ON p.id = m.provider_id
           WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1
           LIMIT 1`
        )
        .get(effectiveModelId) as
        | {
            id: string;
            display_name: string;
            model_key: string;
            max_output_tokens: number;
            provider_slug: ProviderSlug;
            base_url: string;
            env_key_name: string;
          }
        | undefined;

      if (row) {
        candidates.push({
          id: row.id,
          displayName: row.display_name,
          modelKey: row.model_key,
          providerSlug: row.provider_slug,
          baseUrl: row.base_url,
          envKeyName: row.env_key_name || '',
          maxOutputTokens: Math.min(8192, Math.max(2048, Number(row.max_output_tokens) || 4096)),
        });
      }
    } catch (err) {
      console.warn('[ClaudeMotionDirector] Model lookup failed:', err instanceof Error ? err.message : String(err));
    }
  }

  try {
    for (const fallbackModel of await resolveMotionModelCandidatesForStage(stage)) {
      if (!candidates.some((c) => c.id === fallbackModel.id)) {
        candidates.push(fallbackModel);
      }
    }
  } catch {
    // No configured provider API keys on server; return whatever candidates we have (or empty -> local fallback)
  }
  return candidates;
}

const CLAUDE_DIRECTOR_SYSTEM_PROMPT = `You are Claude, an editorial 2D & 2.5D Motion Cartoon Video Director.
Return ONLY valid JSON matching the SceneGraph schema (no markdown fences, no commentary).
Required structure:
{
  "projectMeta": {
    "title": string,
    "fps": 24,
    "width": 1920,
    "height": 1080,
    "stylePreset": "Storybook Editorial" | "Minimalist Tech Explainer" | "Warm 2.5D Paper Cutout",
    "colorPalette": { "background": "#FAF9F6", "surface": "#F4F1EA", "primary": "#191919", "accent": "#D97757", "secondary": "#6B7F6E" },
    "voiceName": "Kore" | "Puck" | "Charon" | "Fenrir" | "Zephyr",
    "ambientMusicEnabled": true,
    "ambientMusicVolume": 0.16
  },
  "scenes": [
    {
      "id": "scene-1",
      "title": string,
      "narrationScript": string,
      "durationInFrames": 96,
      "mode": "2.5d" | "2d",
      "parallaxDepth": 65,
      "windSway": true,
      "paperTexture": true,
      "paperTextureOpacity": 0.28,
      "cameraMove": { "panX": 20, "panY": 0, "zoomStart": 1.0, "zoomEnd": 1.08, "easing": "Soft Editorial Ease" },
      "layers": [
        { "id": "bg", "name": "Background", "role": "background", "zDepth": -0.8, "initialPos": { "x": 0, "y": 0, "scale": 1.1 }, "animationType": "static", "svgContent": "<svg viewBox='0 0 1920 1080' ...>...</svg>" },
        { "id": "char", "name": "Cartoon Character", "role": "midground", "zDepth": 0.05, "initialPos": { "x": 0, "y": 60, "scale": 1 }, "animationType": "character-rig", "svgContent": "<svg viewBox='0 0 420 520' ...><g id='limbs'>...</g><g id='body'>...</g><g id='head'><g id='eyes'>...</g><g id='mouth'>...</g></g></svg>" },
        { "id": "atmo", "name": "Atmosphere", "role": "atmosphere", "zDepth": 0.4, "initialPos": { "x": 0, "y": 0, "scale": 1 }, "animationType": "particles" }
      ],
      "sfxCues": [{ "id": "sfx-1", "label": "Soft Whoosh", "type": "soft_whoosh", "startFrame": 0, "volume": 0.4 }]
    }
  ]
}
CRITICAL SVG RIGGING RULES:
- For any cartoon character layer ("animationType": "character-rig"), you MUST structure the SVG with semantic <g> groups: id="head", id="eyes", id="mouth", id="body", and id="limbs" so Remotion can animate blinking, breathing, and lip-sync.
- Keep SVGs clean, warm, and editorial.`;

function extractJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return JSON.parse(cleaned.slice(first, last + 1));
  }
  return JSON.parse(cleaned);
}

function buildFallbackCartoonSvg(accent = '#D97757', secondary = '#6B7F6E'): string {
  return `<svg viewBox="0 0 420 520" xmlns="http://www.w3.org/2000/svg">
  <g id="limbs">
    <ellipse cx="210" cy="488" rx="85" ry="15" fill="rgba(25,25,25,0.12)" />
    <path d="M 155 320 C 120 350, 110 392, 132 414" stroke="${accent}" stroke-width="24" stroke-linecap="round" fill="none" />
    <circle cx="132" cy="414" r="13" fill="#F3C6A5" />
    <path d="M 265 320 C 302 342, 326 370, 344 344" stroke="${accent}" stroke-width="24" stroke-linecap="round" fill="none" />
    <circle cx="344" cy="344" r="13" fill="#F3C6A5" />
  </g>
  <g id="body">
    <path d="M 145 288 C 145 256, 275 256, 275 288 L 290 452 C 290 468, 130 468, 130 452 Z" fill="${accent}" />
    <path d="M 184 268 L 210 302 L 236 268 Z" fill="#FAF9F6" />
    <rect x="166" y="450" width="28" height="32" rx="10" fill="${secondary}" />
    <rect x="226" y="450" width="28" height="32" rx="10" fill="${secondary}" />
  </g>
  <g id="head">
    <rect x="148" y="138" width="124" height="124" rx="56" fill="#F3C6A5" />
    <path d="M 146 164 C 165 124, 255 124, 274 164 C 242 146, 178 146, 146 164 Z" fill="#2B2623" />
    <g id="eyes">
      <circle cx="184" cy="196" r="8" fill="#191919" />
      <circle cx="236" cy="196" r="8" fill="#191919" />
    </g>
    <g id="mouth">
      <path d="M 192 228 Q 210 242 228 228" stroke="#191919" stroke-width="4.5" stroke-linecap="round" fill="none" />
    </g>
  </g>
</svg>`;
}

function buildFallbackSceneGraph(prompt: string, stylePreset: SceneGraphStylePreset): SceneGraph {
  const tokens = STYLE_PRESET_TOKENS[stylePreset] || STYLE_PRESET_TOKENS['Storybook Editorial'];
  const cleanTopic = prompt.trim().slice(0, 72) || 'Animated Story';
  const charSvg = buildFallbackCartoonSvg(tokens.accent, tokens.secondary);
  const bgSvg = `<svg viewBox="0 0 1920 1080" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
    <rect width="1920" height="1080" fill="${tokens.background}" />
    <circle cx="1460" cy="240" r="120" fill="${tokens.accent}" opacity="0.16" />
    <path d="M 0 760 Q 480 580 960 720 T 1920 670 L 1920 1080 L 0 1080 Z" fill="${tokens.surface}" />
    <path d="M 0 850 Q 540 700 1120 820 T 1920 770 L 1920 1080 L 0 1080 Z" fill="${tokens.secondary}" opacity="0.28" />
  </svg>`;

  return {
    projectMeta: {
      title: cleanTopic,
      fps: 24,
      width: 1920,
      height: 1080,
      stylePreset,
      colorPalette: {
        background: tokens.background,
        surface: tokens.surface,
        primary: tokens.primary,
        accent: tokens.accent,
        secondary: tokens.secondary,
      },
      voiceName: 'Kore',
      ambientMusicEnabled: true,
      ambientMusicVolume: 0.16,
    },
    scenes: [
      {
        id: 'scene-1',
        title: `${cleanTopic} — Opening`,
        narrationScript: `Welcome to ${cleanTopic}. Watch how every layer comes alive in warm 2.5D motion.`,
        durationInFrames: 96,
        mode: '2.5d',
        parallaxDepth: 70,
        windSway: true,
        paperTexture: true,
        paperTextureOpacity: 0.28,
        cameraMove: { panX: 24, panY: 0, zoomStart: 1, zoomEnd: 1.07, easing: 'Soft Editorial Ease' },
        layers: [
          { id: 's1-bg', name: 'Horizon Backdrop', role: 'background', zDepth: -0.8, initialPos: { x: 0, y: 0, scale: 1.1 }, animationType: 'static', svgContent: bgSvg },
          { id: 's1-char', name: 'Main Character', role: 'midground', zDepth: 0.05, initialPos: { x: -120, y: 70, scale: 1 }, animationType: 'character-rig', svgContent: charSvg },
          { id: 's1-atmo', name: 'Floating Fireflies', role: 'atmosphere', zDepth: 0.4, initialPos: { x: 0, y: 0, scale: 1 }, animationType: 'particles' },
        ],
        sfxCues: [{ id: 'sfx-1', label: 'Soft Whoosh', type: 'soft_whoosh', startFrame: 0, volume: 0.4 }],
      },
      {
        id: 'scene-2',
        title: 'Key Story Moment',
        narrationScript: `Every detail in ${cleanTopic} moves with natural physics and expressive timing.`,
        durationInFrames: 96,
        mode: '2.5d',
        parallaxDepth: 75,
        windSway: true,
        paperTexture: true,
        paperTextureOpacity: 0.28,
        cameraMove: { panX: -20, panY: -8, zoomStart: 1.04, zoomEnd: 1.1, easing: 'Playful Spring' },
        layers: [
          { id: 's2-bg', name: 'Horizon Backdrop', role: 'background', zDepth: -0.8, initialPos: { x: 0, y: 0, scale: 1.1 }, animationType: 'static', svgContent: bgSvg },
          { id: 's2-char', name: 'Main Character', role: 'midground', zDepth: 0.08, initialPos: { x: 110, y: 65, scale: 1.05 }, animationType: 'character-rig', svgContent: charSvg },
          { id: 's2-atmo', name: 'Floating Fireflies', role: 'atmosphere', zDepth: 0.45, initialPos: { x: 0, y: 0, scale: 1 }, animationType: 'particles' },
        ],
        sfxCues: [{ id: 'sfx-2', label: 'Forest Chime', type: 'forest_chime', startFrame: 8, volume: 0.38 }],
      },
    ],
  };
}

export async function generateSceneGraphWithClaude(params: {
  prompt: string;
  stylePreset?: SceneGraphStylePreset;
  signal?: AbortSignal;
}): Promise<{ sceneGraph: SceneGraph; usedFallback: boolean }> {
  const stylePreset: SceneGraphStylePreset = params.stylePreset || 'Storybook Editorial';

  try {
    const model = await resolveMotionModelForStage('storyboard');
    let rawOutput = '';
    const result = await routeStreamingCompletion({
      modelKey: model.modelKey,
      providerSlug: model.providerSlug,
      baseUrl: model.baseUrl,
      envKeyName: model.envKeyName,
      maxOutputTokens: model.maxOutputTokens,
      maxRetries: 0,
      systemInstruction: CLAUDE_DIRECTOR_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Create a 3-scene ${stylePreset} 2.5D motion cartoon SceneGraph JSON for: "${params.prompt.trim()}". Include rigged SVG characters with id="head", id="eyes", id="mouth", id="body", id="limbs".`,
        },
      ],
      signal: params.signal ?? new AbortController().signal,
      onChunk: (tok: string) => {
        rawOutput += tok;
      },
    });
    const parsedJson = extractJsonObject(rawOutput || result.fullText);
    const validated = SceneGraphSchema.safeParse(parsedJson);
    if (validated.success) {
      return { sceneGraph: validated.data, usedFallback: false };
    }
  } catch (err) {
    console.warn(
      '[ClaudeMotionDirector] Falling back to built-in SceneGraph template:',
      err instanceof Error ? err.message : String(err)
    );
  }

  return {
    sceneGraph: buildFallbackSceneGraph(params.prompt, stylePreset),
    usedFallback: true,
  };
}

export async function editSceneGraphWithClaude(params: {
  sceneGraph: SceneGraph;
  instruction: string;
  activeSceneId?: string;
  signal?: AbortSignal;
}): Promise<{ sceneGraph: SceneGraph; usedFallback: boolean }> {
  try {
    const model = await resolveMotionModelForStage('storyboard');
    let rawOutput = '';
    const result = await routeStreamingCompletion({
      modelKey: model.modelKey,
      providerSlug: model.providerSlug,
      baseUrl: model.baseUrl,
      envKeyName: model.envKeyName,
      maxOutputTokens: model.maxOutputTokens,
      maxRetries: 0,
      systemInstruction: CLAUDE_DIRECTOR_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Apply this edit instruction to the existing SceneGraph JSON and return the FULL updated SceneGraph JSON.\nActive Scene ID: ${params.activeSceneId || params.sceneGraph.scenes[0]?.id}\nInstruction: "${params.instruction}"\nCurrent SceneGraph:\n${JSON.stringify(params.sceneGraph)}`,
        },
      ],
      signal: params.signal ?? new AbortController().signal,
      onChunk: (tok: string) => {
        rawOutput += tok;
      },
    });
    const parsedJson = extractJsonObject(rawOutput || result.fullText);
    const validated = SceneGraphSchema.safeParse(parsedJson);
    if (validated.success) {
      return { sceneGraph: validated.data, usedFallback: false };
    }
  } catch {
    // Deterministic local patch fallback below
  }

  const lower = params.instruction.toLowerCase();
  const next: SceneGraph = JSON.parse(JSON.stringify(params.sceneGraph));
  const targetIdx = Math.max(
    0,
    next.scenes.findIndex((s) => s.id === params.activeSceneId)
  );
  const target = next.scenes[targetIdx];
  if (target) {
    if (/zoom in|closer/.test(lower)) {
      target.cameraMove.zoomEnd = Math.min(1.5, Number((target.cameraMove.zoomEnd + 0.12).toFixed(2)));
    }
    if (/zoom out|wider/.test(lower)) {
      target.cameraMove.zoomEnd = Math.max(0.85, Number((target.cameraMove.zoomEnd - 0.1).toFixed(2)));
    }
    if (/firefl|particle|sparkle/.test(lower) && !target.layers.some((l) => l.role === 'atmosphere')) {
      target.layers.push({
        id: `${target.id}-atmo-${Date.now()}`,
        name: 'Floating Fireflies',
        role: 'atmosphere',
        zDepth: 0.4,
        initialPos: { x: 0, y: 0, scale: 1 },
        animationType: 'particles',
      });
    }
    if (/2d\s*flat|\b2d\b/.test(lower)) target.mode = '2d';
    if (/2\.5d|parallax/.test(lower)) target.mode = '2.5d';
  }
  return { sceneGraph: next, usedFallback: true };
}

function buildSubtitleCuesFromScript(script: string, totalDurationSec: number): FacetalkSubtitleCue[] {
  const words = (script || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunkSize = words.length <= 5 ? words.length : 4;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(' '));
  }

  // Weight each chunk duration by character length so subtitles stay synced to real speech pace
  const weights = chunks.map((c) => Math.max(4, c.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return chunks.map((text, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const segDur = (weights[idx] / totalWeight) * totalDurationSec;
    cursor = idx === chunks.length - 1 ? totalDurationSec : cursor + segDur;
    return {
      id: `sub-${idx + 1}`,
      text,
      startSec,
      endSec: Number(cursor.toFixed(2)),
    };
  });
}

function normalizeScenesToDuration(
  scenes: FacetalkSceneItem[],
  totalDurationSec: number
): FacetalkSceneItem[] {
  if (!scenes.length) return scenes;
  const rawDurs = scenes.map((s) => Math.max(0.8, (Number(s.endSec) || 0) - (Number(s.startSec) || 0)));
  const rawTotal = rawDurs.reduce((a, b) => a + b, 0) || totalDurationSec;
  let cursor = 0;
  return scenes.map((s, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const scaled = (rawDurs[idx] / rawTotal) * totalDurationSec;
    cursor = idx === scenes.length - 1 ? totalDurationSec : cursor + scaled;
    return {
      ...s,
      startSec,
      endSec: Number(cursor.toFixed(2)),
    };
  });
}

export async function fetchReferenceVideoContext(referenceUrl?: string): Promise<string> {
  const raw = (referenceUrl || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '0.0.0.0'
    ) {
      return '';
    }

    let ytTitle = '';
    let ytAuthor = '';
    const isYouTube = /youtube\.com|youtu\.be/i.test(host);
    const isShorts = /\/shorts\//i.test(raw);

    // Step 1: Fast YouTube oEmbed lookup (isolated try/catch so HTML fetch failures never erase oEmbed!)
    if (isYouTube) {
      const oembedCtrl = new AbortController();
      const oembedTimer = setTimeout(() => oembedCtrl.abort(), 4000);
      try {
        const ytRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(raw)}&format=json`,
          { signal: oembedCtrl.signal }
        );
        if (ytRes.ok) {
          const data = (await ytRes.json()) as { title?: string; author_name?: string };
          ytTitle = data.title || '';
          ytAuthor = data.author_name || '';
        }
      } catch {
        // Continue to HTML fetch fallback
      } finally {
        clearTimeout(oembedTimer);
      }
    }

    // Step 2: Webpage / YouTube metadata extraction (isolated try/catch)
    let htmlTitle = '';
    let desc = '';
    let keywords = '';
    const htmlCtrl = new AbortController();
    const htmlTimer = setTimeout(() => htmlCtrl.abort(), 5000);
    try {
      const res = await fetch(raw, {
        signal: htmlCtrl.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (res.ok) {
        const html = (await res.text()).slice(0, 140000);
        const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const descMatch =
          html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/"shortDescription":"([^"]{10,400})"/);
        const kwMatch =
          html.match(/<meta[^>]+name=["']keywords["'][^>]+content=["']([^"']+)["']/i) ||
          html.match(/"keywords":\[([^\]]{5,300})\]/);
        htmlTitle = titleMatch?.[1]?.trim() || '';
        desc = (descMatch?.[1] || '').replace(/\\n/g, ' ').trim();
        keywords = (kwMatch?.[1] || '').replace(/"/g, '').trim();
      }
    } catch {
      // Keep oEmbed results even if full HTML fetch times out
    } finally {
      clearTimeout(htmlTimer);
    }

    const title = ytTitle || htmlTitle;
    return [
      `Reference URL: ${raw}`,
      isShorts ? 'Format Hint: Fast-paced vertical Short (2.5-3.5s energetic cuts, strong hook)' : '',
      title ? `Reference Title: "${title}"` : '',
      ytAuthor ? `Creator: ${ytAuthor}` : '',
      keywords ? `Topics/Style Tags: ${keywords.slice(0, 180)}` : '',
      desc ? `Reference Summary: ${desc.slice(0, 280)}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
  } catch {
    return `Reference URL: ${raw}`;
  }
}

async function searchPublicMediaAsset(query: string): Promise<string | undefined> {
  const clean = (query || '').trim();
  if (clean.length < 2) return undefined;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
        clean
      )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=960&format=json&origin=*`;
      const res = await fetch(apiUrl, { signal: controller.signal });
      if (!res.ok) return undefined;
      const json = (await res.json()) as {
        query?: {
          pages?: Record<
            string,
            { title?: string; imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }> }
          >;
        };
      };
      const pages = Object.values(json.query?.pages || {});
      for (const page of pages) {
        const pageTitle = (page.title || '').toLowerCase();
        if (/mockup|screenshot|diagram|chart|logo|banner|poster|pdf|djvu/i.test(pageTitle)) {
          continue;
        }
        const info = page.imageinfo?.[0];
        if (info?.mime && /^image\/(jpeg|png|webp)$/i.test(info.mime)) {
          return info.thumburl || info.url;
        }
      }
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return undefined;
  }
}

async function hydrateSceneMediaAssets(scenes: FacetalkSceneItem[]): Promise<FacetalkSceneItem[]> {
  const out: FacetalkSceneItem[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const isCartoonScene =
      sc.sceneType === 'cartoon-story' ||
      sc.sceneType === 'cartoon-facetalk' ||
      (sc.environment && sc.environment !== 'none');
    if (!isCartoonScene && sc.mediaQuery && !sc.mediaUrl && i < 6) {
      const url = await searchPublicMediaAsset(sc.mediaQuery);
      out.push(url ? { ...sc, mediaUrl: url } : sc);
    } else {
      out.push(sc);
    }
  }
  return out;
}

function computeTargetSceneCount(totalSec: number): number {
  return Math.max(4, Math.min(45, Math.round(totalSec / 3.8)));
}

function splitScriptIntoScenePhrases(script: string, targetCount: number): string[] {
  const clean = (script || '').trim();
  const sentences = clean
    .split(/(?<=[।.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Break long sentences into clauses if we need more scenes
  let phrases: string[] = [];
  for (const sent of sentences) {
    const sub = sent
      .split(/(?<=[,;—–|])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    phrases.push(...sub);
  }

  // If still fewer phrases than targetCount, split longest phrases by word count
  while (phrases.length < targetCount) {
    let longestIdx = -1;
    let longestWords = 0;
    for (let i = 0; i < phrases.length; i++) {
      const wc = phrases[i].split(/\s+/).filter(Boolean).length;
      if (wc > longestWords && wc >= 6) {
        longestWords = wc;
        longestIdx = i;
      }
    }
    if (longestIdx === -1) break;
    const words = phrases[longestIdx].split(/\s+/).filter(Boolean);
    const mid = Math.ceil(words.length / 2);
    const left = words.slice(0, mid).join(' ');
    const right = words.slice(mid).join(' ');
    phrases.splice(longestIdx, 1, left, right);
  }

  // Merge excess phrases if more than targetCount
  while (phrases.length > targetCount && phrases.length > 1) {
    let minIdx = 0;
    let minLen = Infinity;
    for (let i = 0; i < phrases.length - 1; i++) {
      const combinedLen = phrases[i].length + phrases[i + 1].length;
      if (combinedLen < minLen) {
        minLen = combinedLen;
        minIdx = i;
      }
    }
    phrases.splice(minIdx, 2, `${phrases[minIdx]} ${phrases[minIdx + 1]}`);
  }

  return phrases.length > 0 ? phrases : [clean || 'AI Motion Studio'];
}

function buildFallbackFacetalkPlan(params: {
  script: string;
  durationInSeconds: number;
  aspectRatio: FacetalkAspectRatio;
  videoType?: FacetalkVideoType;
}): FacetalkAnimationPlan {
  const totalSec = Math.max(4, Number(params.durationInSeconds) || 8);
  const targetCount = computeTargetSceneCount(totalSec);
  const emotion = detectVoiceEmotionFromText(params.script);
  const expr: FacetalkCharacterExpression =
    emotion === 'angry'
      ? 'angry'
      : emotion === 'confused'
      ? 'confused'
      : emotion === 'happy'
      ? 'excited'
      : emotion === 'sad'
      ? 'calm'
      : 'happy';

  const phrases = splitScriptIntoScenePhrases(params.script, targetCount);
  const isCartoon =
    params.videoType === 'cartoon' ||
    /cartoon|story|golpo|গল্প|কার্টুন|2d|animation|অ্যানিমেশন|ছেলে|মেয়ে|বন্ধু/i.test(params.script);
  const is3D =
    !isCartoon &&
    (params.videoType === '3d-motion' || /\b3d\b|three\.?js|webgl|keynote/i.test(params.script));
  const isInfographic =
    !isCartoon &&
    (params.videoType === 'infographic' ||
      /infograph|chart|data|stats|percent|%|বাংলাদেশ|পরিসংখ্যান|তথ্য/i.test(params.script));
  const isPromo =
    !isCartoon &&
    (params.videoType === 'motion-promo' ||
      /অফার|ছাড়|সেল|দোকান|offer|sale|discount|buy/i.test(params.script));
  const isTech = /ai|app|software|code|tech|automation|স্মার্ট|এআই|সফটওয়্যার/i.test(params.script);
  const characterStyle: FacetalkCharacterRole = isTech
    ? 'robot'
    : isPromo
    ? 'girl'
    : emotion === 'confused'
    ? 'boy'
    : 'founder';

  const cartoonEnvs: FacetalkEnvironmentType[] = [
    'village-morning',
    'forest-trail',
    'classroom',
    'home-living',
    'market-bazaar',
    'night-sky',
  ];
  const cartoonProps: FacetalkPropType[] = [
    'book',
    'lightbulb',
    'laptop',
    'coffee-cup',
    'trophy',
    'gift-box',
    'clock',
  ];
  const castPairs: Array<[FacetalkCharacterRole, FacetalkCharacterRole]> = [
    ['boy', 'elder'],
    ['girl', 'teacher'],
    ['founder', 'robot'],
    ['kid', 'merchant'],
  ];

  const themes: FacetalkSceneItem['bgTheme'][] = isInfographic
    ? ['midnight-slate', 'emerald-studio', 'warm-amber', 'emerald-studio']
    : isPromo
    ? ['crimson-promo', 'warm-amber', 'midnight-slate', 'crimson-promo']
    : ['midnight-slate', 'warm-amber', 'emerald-studio', 'crimson-promo'];
  const transitions: NonNullable<FacetalkSceneItem['transitionStyle']>[] = [
    'zoom-reveal',
    'slide-up',
    'wipe-left',
    'fade',
  ];
  const sfxRotation: NonNullable<FacetalkSceneItem['sfxType']>[] = [
    'impact_boom',
    'soft_whoosh',
    'gentle_pop',
    'forest_chime',
    'sparkle_rise',
  ];
  const cameras: FacetalkSceneItem['cameraMove'][] = [
    'zoom-in',
    'pan-right',
    'pan-left',
    'zoom-out',
  ];

  const threeShapes: FacetalkThreeShape[] = [
    'crystal',
    'orbit-rings',
    'cyber-cube',
    'data-pillars',
    'nebula-sphere',
  ];
  const vfxList: FacetalkVfxOverlay[] = [
    'spotlight',
    'bokeh-particles',
    'light-sweep',
    'hud-rings',
    'confetti',
  ];

  // Weight each scene's duration by the exact spoken phrase's character length
  const weights = phrases.map((p) => Math.max(6, p.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;

  const rawScenes: FacetalkSceneItem[] = phrases.map((phrase, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const segDur = (weights[idx] / totalWeight) * totalSec;
    cursor = idx === phrases.length - 1 ? totalSec : cursor + segDur;
    const endSec = Number(cursor.toFixed(2));

    const phraseWords = phrase.split(/\s+/).filter(Boolean);
    const sceneType: FacetalkSceneItem['sceneType'] =
      isCartoon
        ? 'cartoon-story'
        : idx === 0
        ? is3D
          ? '3d-stage'
          : 'intro-kinetic'
        : idx === phrases.length - 1
        ? 'outro-cta'
        : is3D
        ? idx % 2 === 1
          ? '3d-stage'
          : 'split-stat'
        : isInfographic || params.videoType === 'motion-promo'
        ? idx % 2 === 1
          ? 'split-stat'
          : 'feature-cards'
        : idx % 3 === 1
        ? 'cartoon-story'
        : idx % 3 === 2
        ? 'feature-cards'
        : 'split-stat';

    const pair = castPairs[idx % castPairs.length];
    const isStoryScene = sceneType === 'cartoon-story';

    return {
      id: `ft-${idx + 1}`,
      sceneType,
      headline: phraseWords.slice(0, 6).join(' ').slice(0, 42) || phrase.slice(0, 42),
      subline:
        idx === 0
          ? isInfographic
            ? 'INFOGRAPHIC'
            : isCartoon
            ? 'STORY INTRO'
            : 'INTRO'
          : idx === phrases.length - 1
          ? 'SUMMARY'
          : `SCENE ${idx + 1} / ${phrases.length}`,
      environment: isStoryScene ? cartoonEnvs[idx % cartoonEnvs.length] : 'none',
      characters: isStoryScene
        ? [
            {
              id: `c-${idx}-1`,
              role: pair[0],
              expression: idx % 2 === 0 ? 'happy' : expr,
              pose: idx % 2 === 0 ? 'talking' : 'pointing',
              position: 'left',
              facing: 'right',
              isSpeaking: true,
            },
            {
              id: `c-${idx}-2`,
              role: pair[1],
              expression: idx === phrases.length - 1 ? 'excited' : 'calm',
              pose: idx === phrases.length - 1 ? 'celebrating' : 'thinking',
              position: 'right',
              facing: 'left',
              isSpeaking: false,
            },
          ]
        : undefined,
      props: isStoryScene
        ? [
            {
              type: cartoonProps[idx % cartoonProps.length],
              position: idx % 2 === 0 ? 'top-right' : 'top-left',
              motion: 'float',
            },
            {
              type: cartoonProps[(idx + 2) % cartoonProps.length],
              position: idx % 2 === 0 ? 'right' : 'left',
              motion: 'bounce',
            },
          ]
        : undefined,
      metricBadge:
        sceneType === 'split-stat'
          ? `${Math.min(99, 45 + idx * 7)}%`
          : sceneType === 'outro-cta'
          ? '100%'
          : undefined,
      chartData:
        sceneType === 'split-stat'
          ? [
              { label: 'Q1', value: 32 + ((idx * 11) % 30) },
              { label: 'Q2', value: 54 + ((idx * 9) % 25) },
              { label: 'Q3', value: 76 + ((idx * 7) % 20) },
              { label: 'Now', value: 96 },
            ]
          : undefined,
      bulletPoints:
        sceneType === 'feature-cards'
          ? [
              phraseWords.slice(0, 3).join(' ') || 'Point 1',
              phraseWords.slice(3, 6).join(' ') || 'Point 2',
              phraseWords.slice(6, 9).join(' ') || 'Point 3',
            ]
          : undefined,
      expression: idx % 4 === 1 ? expr : idx % 2 === 0 ? 'happy' : 'excited',
      cameraMove: cameras[idx % cameras.length],
      transitionStyle: transitions[idx % transitions.length],
      sfxType: sfxRotation[idx % sfxRotation.length],
      vfxOverlay: vfxList[idx % vfxList.length],
      threeShape: is3D
        ? mcpSelect3DSubject(phrase, params.script, idx, phrases.length)
        : threeShapes[idx % threeShapes.length],
      bgTheme: themes[idx % themes.length],
      startSec,
      endSec,
    };
  });

  return {
    title: phrases[0].slice(0, 48) || 'AI Motion Facetalk',
    aspectRatio: params.aspectRatio,
    fps: 30,
    durationInSeconds: totalSec,
    characterStyle,
    fontStyle: isCartoon ? 'cartoon-playful' : is3D || isTech ? 'modern-tech' : 'bold-kinetic',
    directorToolsUsed: ['2D Cast & Props Engine', 'VFX & SFX Director'],
    scenes: rawScenes,
    subtitles: buildSubtitleCuesFromScript(params.script, totalSec),
  };
}

export async function writeVoiceoverFromPrompt(params: {
  prompt: string;
  modelId?: string;
  referenceUrl?: string;
  videoType?: FacetalkVideoType;
  signal?: AbortSignal;
}): Promise<{
  voiceoverScript: string;
  modelDisplayName: string;
  modelId: string;
  providerSlug: string;
  inputTokens: number;
  outputTokens: number;
  usedFallback: boolean;
}> {
  const cleanPrompt = (params.prompt || '').trim();
  const hasBangla = /[\u0980-\u09FF]/.test(cleanPrompt);
  const [refContext, docsContext] = await Promise.all([
    fetchReferenceVideoContext(params.referenceUrl),
    mcpFetchTopicDocumentation(cleanPrompt),
  ]);
  const brainContext = getStudioBrainContext();
  const candidates = await resolveModelCandidates(params.modelId, 'script');

  for (const model of candidates) {
    try {
      let rawOutput = '';
      const result = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(4096, model.maxOutputTokens),
        maxRetries: 0,
        systemInstruction: `You are an expressive Motion & Cartoon Voiceover Scriptwriter.
Understand the user's prompt/idea and write a natural, emotional, engaging voiceover script in the SAME language as the user's prompt (Bangla if Bangla, English if English).
- Length rules:
  * If the user specifies a duration (e.g., "1 minute" -> ~130 words, "2 minutes" -> ~260 words, "3 minutes" -> ~390 words), write the FULL script matching that duration!
  * If the user already pasted a full story or dialogue, preserve its full length and emotional beats (do NOT shorten it).
  * Otherwise, write a complete, engaging 55-110 word narration (4-7 sentences).
Include natural punctuation (!, ?, —) so the voice engine sounds human and expressive.
Return ONLY the spoken voiceover text, no quotes, no labels, no stage directions.`,
        messages: [
          {
            role: 'user',
            content: [
              `Video Style: ${params.videoType || 'auto'}`,
              brainContext,
              docsContext ? `Online Documentation Knowledge: ${docsContext}` : '',
              refContext ? `Style/Topic Reference (ANALYZE & MATCH THIS): ${refContext}` : '',
              `Prompt: ${cleanPrompt}`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok: string) => {
          rawOutput += tok;
        },
      });
      const text = (rawOutput || result.fullText || '').trim().replace(/^["']|["']$/g, '');
      if (text.length >= 8) {
        return {
          voiceoverScript: text,
          modelDisplayName: model.displayName,
          modelId: model.id,
          providerSlug: model.providerSlug,
          inputTokens: result.inputTokens || 0,
          outputTokens: result.outputTokens || 0,
          usedFallback: false,
        };
      }
    } catch (err) {
      console.warn(
        `[ClaudeMotionDirector] writeVoiceover failed on ${model.displayName}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  // Smart fallback if no LLM key is configured
  const fallbackScript =
    cleanPrompt.length > 35 && /[।.!?]/.test(cleanPrompt)
      ? cleanPrompt
      : hasBangla
      ? `আরে দারুণ! ${cleanPrompt} — চলুন একসাথে দেখে নিই কীভাবে এটি আপনার কাজকে আরও সহজ ও আকর্ষণীয় করে তোলে!`
      : `Hey there! ${cleanPrompt} — let us bring this idea to life with vibrant motion and storytelling!`;

  return {
    voiceoverScript: fallbackScript,
    modelDisplayName: 'Studio Script Engine',
    modelId: params.modelId || 'auto',
    providerSlug: 'local',
    inputTokens: 0,
    outputTokens: 0,
    usedFallback: true,
  };
}

export async function generateFacetalkAnimationPlan(params: {
  script: string;
  durationInSeconds: number;
  aspectRatio: FacetalkAspectRatio;
  modelId?: string;
  referenceUrl?: string;
  videoType?: FacetalkVideoType;
  signal?: AbortSignal;
}): Promise<{
  plan: FacetalkAnimationPlan;
  usedFallback: boolean;
  modelDisplayName: string;
  modelId: string;
  providerSlug: string;
  inputTokens: number;
  outputTokens: number;
}> {
  const fallbackRaw = buildFallbackFacetalkPlan(params);
  const phrases = splitScriptIntoScenePhrases(params.script, computeTargetSceneCount(params.durationInSeconds));
  const storyBlueprint = mcpExtractStoryEntities(params.script, phrases);
  const defaultBgmMood = mcpSelectBackgroundMusic(params.script, params.videoType);
  const fallback: FacetalkAnimationPlan = {
    ...fallbackRaw,
    bgmMood: defaultBgmMood,
    scenes: mcpEnrichScenesWithEntities(fallbackRaw.scenes, storyBlueprint, params.script),
  };
  const [refContext, docsContext] = await Promise.all([
    fetchReferenceVideoContext(params.referenceUrl),
    mcpFetchTopicDocumentation(params.script),
  ]);
  const brainContext = getStudioBrainContext();
  recordBrainLearning({
    videoType: params.videoType,
    referenceUrl: params.referenceUrl,
    referenceSummary: refContext || undefined,
  });
  const extMcp = await callExternalMcpIfConfigured('analyze_story_context', {
    script: params.script,
    referenceUrl: params.referenceUrl,
    detectedVehicles: storyBlueprint.detectedVehicles,
  });
  const candidates = await resolveModelCandidates(params.modelId, 'storyboard');

  const targetSceneCount = computeTargetSceneCount(params.durationInSeconds);
  for (const model of candidates) {
    try {
      let rawOutput = '';
      const result = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(8192, model.maxOutputTokens),
        maxRetries: 0,
        systemInstruction: `You are an AI Motion, Infographic & 2D Cartoon Director.
Requested Video Style: "${params.videoType || 'auto'}".
CRITICAL PACING & SYNC RULE:
- Total duration is ${params.durationInSeconds}s. Generate EXACTLY ${targetSceneCount} scenes (~3.5-5 seconds each) mapped sequentially to the spoken sentences/phrases of the Voiceover Script!
- Each scene's "headline" MUST be a PUNCHY 2-5 word visual title (under 36 chars, NEVER a full paragraph!) summarizing the exact sentence being spoken during [startSec, endSec]. The full spoken sentence goes in "subtitles"!
- DIRECTOR TOOLKIT (use these tools richly):
  1. **2D Cartoon Storytelling ("cartoon-story")**: For stories, dialogues, or cartoon prompts, use "cartoon-story" with:
     - "environment": "village-morning" | "forest-trail" | "classroom" | "city-street" | "office-studio" | "home-living" | "night-sky" | "market-bazaar" | "space-cosmos" | "cyber-lab"
     - "characters": array of 1-3 characters interacting in the scene! Each with { "id", "name", "role": "boy"|"girl"|"founder"|"robot"|"elder"|"teacher"|"merchant"|"kid", "expression", "pose": "talking"|"walking"|"pointing"|"thinking"|"celebrating"|"working", "position": "left"|"center"|"right", "facing": "left"|"right", "isSpeaking": boolean }
     - "props": array of 1-3 animated objects/equipment/vehicles in the scene! Each with { "type": "rickshaw"|"van"|"bike"|"bicycle"|"car"|"bus"|"boat"|"market-stall"|"laptop"|"book"|"coffee-cup"|"phone"|"rocket"|"tree"|"money-bag"|"trophy"|"clock"|"megaphone"|"house"|"gift-box"|"camera"|"lightbulb"|"chart-board"|"backpack"|"desk", "label": string (optional), "position": "left"|"center"|"right"|"top-left"|"top-right", "motion": "drive-right"|"drive-left"|"float"|"bounce"|"pulse"|"spin-slow"|"static", "size": "hero"|"normal" }. IMPORTANT: Whenever the story mentions a rickshaw, van, bike, car, bus, boat, or market stall, ALWAYS set "size": "hero" and "motion": "drive-right" or "drive-left" so the user sees the vehicle practically in action alongside the full-body characters!
  2. **Reference Video Style Replication**: If Reference Video Context is provided, analyze its title, format (Shorts vs long), creator vibe, pacing, and topic — replicate that exact style, energy, and structure!
  3. **Internet Media Access (for non-cartoon scenes)**: On "3d-stage", "split-stat", or "feature-cards" scenes, you may include an English "mediaQuery" (2-3 words, NO mockups/screenshots, e.g. "mountain sunrise", "modern workspace", "golden trophy") so the server fetches clean stock visuals.
  4. **3D Storytelling & VFX ("3d-stage")**: On "3d-stage" scenes, NEVER add 2D cartoon "environment" or random 2D sticker "props"! Instead, pick the exact topic-matched "threeShape":
     - "workflow-pipeline" (3D connected workflow nodes + 3 concise "bulletPoints" for steps/automation/process!)
     - "3d-ui-showcase" (sleek 3D floating glass dashboard/platform UI)
     - "3d-character" (3D animated narrator/hero character)
     - "rocket" (speed, launch, growth) | "smartphone" (app/mobile) | "globe" (global/Bangladesh) | "trophy" (success/awards) | "data-pillars" (stats/charts)
     ${AE_3D_MOTION_SKILL_PROMPT}
     Vary "vfxOverlay" ("spotlight"|"bokeh-particles"|"light-sweep"|"hud-rings"|"confetti"), "transitionStyle", "sfxType", and "bgTheme" on every scene!
- If style is "3d-motion", use "3d-stage" (with metricBadge & chartData) mixed with "split-stat" and "outro-cta".
- If style is "infographic" or script is about facts/data/stats, use "intro-kinetic", "split-stat" (WITH chartData), "feature-cards" (WITH bulletPoints), and "outro-cta".
- If style is "cartoon" or story-driven, prioritize "cartoon-story" with rich environments, multi-character casts, and props across EVERY scene!
Return ONLY valid JSON (no markdown) matching:
{
  "title": string,
  "aspectRatio": "${params.aspectRatio}",
  "fps": 30,
  "durationInSeconds": ${params.durationInSeconds},
  "characterStyle": "boy" | "girl" | "founder" | "robot" | "elder" | "teacher" | "merchant" | "kid",
  "bgmMood": "upbeat-cartoon" | "emotional-story" | "village-folk" | "tech-pulse" | "cinematic-epic",
  "scenes": [
    {
      "id": "ft-1",
      "sceneType": "cartoon-story" | "intro-kinetic" | "cartoon-facetalk" | "split-stat" | "feature-cards" | "outro-cta" | "3d-stage",
      "headline": string,
      "subline": string,
      "environment": "none" | "village-morning" | "forest-trail" | "classroom" | "city-street" | "office-studio" | "home-living" | "night-sky" | "market-bazaar" | "space-cosmos" | "cyber-lab",
      "characters": [{ "id": "c1", "name": string, "role": "boy"|"girl"|"founder"|"robot"|"elder"|"teacher"|"merchant"|"kid", "expression": "happy"|"excited"|"confused"|"angry"|"calm"|"surprised", "pose": "talking"|"walking"|"pointing"|"thinking"|"celebrating"|"working", "position": "left"|"center"|"right", "facing": "left"|"right", "isSpeaking": boolean }],
      "props": [{ "type": "laptop"|"book"|"coffee-cup"|"phone"|"rocket"|"tree"|"car"|"bicycle"|"money-bag"|"trophy"|"clock"|"megaphone"|"house"|"gift-box"|"camera"|"lightbulb"|"chart-board"|"backpack"|"desk", "label": string, "position": "left"|"center"|"right"|"top-left"|"top-right", "motion": "float"|"bounce"|"pulse"|"spin-slow" }],
      "metricBadge": string,
      "bulletPoints": string[],
      "chartData": [{ "label": string, "value": number }],
      "expression": "happy" | "excited" | "confused" | "angry" | "calm" | "surprised",
      "cameraMove": "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "static",
      "transitionStyle": "fade" | "slide-up" | "zoom-reveal" | "wipe-left",
      "sfxType": "soft_whoosh" | "gentle_pop" | "forest_chime" | "impact_boom" | "sparkle_rise",
      "vfxOverlay": "spotlight" | "bokeh-particles" | "light-sweep" | "hud-rings" | "confetti",
      "threeShape": "workflow-pipeline" | "3d-ui-showcase" | "3d-character" | "rocket" | "smartphone" | "globe" | "trophy" | "crystal" | "orbit-rings" | "cyber-cube" | "data-pillars" | "nebula-sphere",
      "mediaQuery": string,
      "bgTheme": "warm-amber" | "midnight-slate" | "emerald-studio" | "crimson-promo",
      "startSec": number,
      "endSec": number
    }
  ],
  "subtitles": [{ "id": "sub-1", "text": string, "startSec": number, "endSec": number }]
}
Ensure scenes cover 0 to ${params.durationInSeconds} seamlessly.`,
        messages: [
          {
            role: 'user',
            content: [
              `Duration: ${params.durationInSeconds}s`,
              `Style: ${params.videoType || 'auto'}`,
              brainContext,
              docsContext ? `Online Documentation Knowledge: ${docsContext}` : '',
              `MCP Extracted Entities -> Domain: ${storyBlueprint.domain} | Vehicles: ${storyBlueprint.detectedVehicles.join(', ') || 'none'} | Props: ${storyBlueprint.detectedProps.join(', ') || 'none'} | Environment: ${storyBlueprint.suggestedEnvironment} | Cast: ${storyBlueprint.suggestedCast.join(', ')}`,
              extMcp.ok ? `External MCP Context: ${JSON.stringify(extMcp.result).slice(0, 400)}` : '',
              refContext ? `Reference Video Context: ${refContext}` : '',
              `Voiceover Script: "${params.script.trim()}"`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok: string) => {
          rawOutput += tok;
        },
      });
      const parsed = extractJsonObject(rawOutput || result.fullText) as Partial<FacetalkAnimationPlan>;
      if (parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        const normalized = normalizeScenesToDuration(parsed.scenes, params.durationInSeconds);
        const hydrated = await hydrateSceneMediaAssets(normalized);
        const enriched = mcpEnrichScenesWithEntities(hydrated, storyBlueprint, params.script);
        const toolsUsed = [
          'Motion Studio Brain',
          'MCP Agentic Director',
          ...(docsContext ? ['Online Docs Reader (MCP)'] : []),
          ...(extMcp.ok ? ['External MCP Connected'] : []),
          ...(refContext ? ['Reference Video Analyzer'] : []),
          ...(enriched.some((s) => s.sceneType === 'cartoon-story' || (s.characters && s.characters.length > 0))
            ? ['Full-Body 2D Cast & Vehicles']
            : []),
          ...(enriched.some((s) => Boolean(s.mediaUrl)) ? ['Wikimedia Media Search'] : []),
          ...(enriched.some((s) => s.sceneType === '3d-stage') ? ['WebGL/CSS3D Engine'] : []),
          `Story BGM (${parsed.bgmMood || defaultBgmMood})`,
          'VFX & SFX Director',
        ];
        return {
          plan: {
            ...fallback,
            ...parsed,
            bgmMood: parsed.bgmMood || defaultBgmMood,
            aspectRatio: params.aspectRatio,
            fps: 30,
            durationInSeconds: params.durationInSeconds,
            referenceSummary: refContext || undefined,
            directorToolsUsed: toolsUsed,
            scenes: enriched,
            subtitles: buildSubtitleCuesFromScript(params.script, params.durationInSeconds),
          },
          usedFallback: false,
          modelDisplayName: model.displayName,
          modelId: model.id,
          providerSlug: model.providerSlug,
          inputTokens: result.inputTokens || 0,
          outputTokens: result.outputTokens || 0,
        };
      }
    } catch (err) {
      console.warn(
        `[ClaudeMotionDirector] generateFacetalk failed on ${model.displayName}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return {
    plan: {
      ...fallback,
      referenceSummary: refContext || undefined,
      directorToolsUsed: [
        ...(refContext ? ['Reference Video Analyzer'] : []),
        ...(fallback.directorToolsUsed || []),
      ],
    },
    usedFallback: true,
    modelDisplayName: 'Studio Motion Engine',
    modelId: params.modelId || 'auto',
    providerSlug: 'local',
    inputTokens: 0,
    outputTokens: 0,
  };
}

export async function editFacetalkAnimationPlan(params: {
  currentPlan: FacetalkAnimationPlan;
  editInstruction: string;
  modelId?: string;
  signal?: AbortSignal;
}): Promise<{
  plan: FacetalkAnimationPlan;
  usedFallback: boolean;
  modelDisplayName: string;
  modelId: string;
  providerSlug: string;
  inputTokens: number;
  outputTokens: number;
}> {
  recordBrainLearning({ userPreferenceNote: params.editInstruction });
  const candidates = await resolveModelCandidates(params.modelId, 'storyboard');
  const totalSec = Math.max(4, Number(params.currentPlan.durationInSeconds) || 8);

  for (const model of candidates) {
    try {
      let rawOutput = '';
      const result = await routeStreamingCompletion({
        modelKey: model.modelKey,
        providerSlug: model.providerSlug,
        baseUrl: model.baseUrl,
        envKeyName: model.envKeyName,
        maxOutputTokens: Math.min(8192, model.maxOutputTokens),
        maxRetries: 0,
        systemInstruction: `You are an AI Motion & 2D Cartoon Video Editor.
Given the current FacetalkAnimationPlan JSON and the user's Edit Instruction, return an UPGRADED, richer FacetalkAnimationPlan JSON!
RULES:
- Preserve exact "durationInSeconds" (${totalSec}), "fps" (${params.currentPlan.fps || 30}), "aspectRatio" ("${params.currentPlan.aspectRatio}"), and "subtitles" so audio stays 100% in sync!
- Apply the user's edit instruction creatively across scenes: you may upgrade scenes to "cartoon-story" with multi-character "characters[]" (boy, girl, founder, robot, elder, teacher, merchant, kid), rich "environment" (village-morning, forest-trail, classroom, city-street, office-studio, home-living, night-sky, market-bazaar, space-cosmos, cyber-lab), "props[]" (laptop, book, coffee-cup, phone, rocket, tree, car, bicycle, money-bag, trophy, clock, megaphone, house, gift-box, camera, lightbulb, chart-board, backpack, desk), "3d-stage" with "threeShape", or upgrade "vfxOverlay" / "transitionStyle" / "bgTheme".
- Return ONLY valid JSON matching FacetalkAnimationPlan (no markdown).`,
        messages: [
          {
            role: 'user',
            content: `Edit Instruction: "${params.editInstruction.trim()}"\n\nCurrent Plan JSON:\n${JSON.stringify({
              title: params.currentPlan.title,
              aspectRatio: params.currentPlan.aspectRatio,
              durationInSeconds: totalSec,
              characterStyle: params.currentPlan.characterStyle,
              scenes: params.currentPlan.scenes,
            })}`,
          },
        ],
        signal: params.signal ?? new AbortController().signal,
        onChunk: (tok: string) => {
          rawOutput += tok;
        },
      });

      const parsed = extractJsonObject(rawOutput || result.fullText) as Partial<FacetalkAnimationPlan>;
      if (parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        const normalized = normalizeScenesToDuration(parsed.scenes, totalSec);
        const hydrated = await hydrateSceneMediaAssets(normalized);
        return {
          plan: {
            ...params.currentPlan,
            ...parsed,
            aspectRatio: params.currentPlan.aspectRatio,
            fps: params.currentPlan.fps || 30,
            durationInSeconds: totalSec,
            subtitles: params.currentPlan.subtitles,
            directorToolsUsed: Array.from(
              new Set([...(params.currentPlan.directorToolsUsed || []), 'AI Edit & Re-render'])
            ),
            scenes: hydrated,
          },
          usedFallback: false,
          modelDisplayName: model.displayName,
          modelId: model.id,
          providerSlug: model.providerSlug,
          inputTokens: result.inputTokens || 0,
          outputTokens: result.outputTokens || 0,
        };
      }
    } catch (err) {
      console.warn(
        `[ClaudeMotionDirector] editFacetalk failed on ${model.displayName}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return {
    plan: params.currentPlan,
    usedFallback: true,
    modelDisplayName: 'Studio Motion Engine',
    modelId: params.modelId || 'auto',
    providerSlug: 'local',
    inputTokens: 0,
    outputTokens: 0,
  };
}
