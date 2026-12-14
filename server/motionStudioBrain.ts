import fs from 'node:fs';
import path from 'node:path';
import type { FacetalkVideoType } from '../shared/facetalk';

export interface StudioBrainMemory {
  updatedAt: string;
  totalVideosDirected: number;
  preferredVideoTypes: Record<string, number>;
  learnedUserPreferences: string[];
  trendingFormats: string[];
  referenceInsights: Array<{
    url: string;
    title: string;
    styleNote: string;
    savedAt: string;
  }>;
}

const BRAIN_FILE = path.resolve(process.cwd(), 'server', '.motion-brain-memory.json');

const DEFAULT_TRENDING_FORMATS = [
  '3-Second Pattern-Interrupt Hook + Immediate Visual Action',
  'Fast 2.5s–3.8s Scene Cuts with Bold 2–5 Word Punchy Captions',
  '2D Full-Body Storytelling with Relatable Local Vehicles/Props (Rickshaw, Van, Bike, Shop)',
  'Emotional Voice Pacing + Story-Matched Harmonic BGM + Transition SFX',
  '3D Studio Pedestal Hero Object + Clean Glassmorphic Metric Callout',
];

function loadBrainMemory(): StudioBrainMemory {
  try {
    if (fs.existsSync(BRAIN_FILE)) {
      const raw = fs.readFileSync(BRAIN_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StudioBrainMemory>;
      return {
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        totalVideosDirected: Number(parsed.totalVideosDirected) || 0,
        preferredVideoTypes: parsed.preferredVideoTypes || {},
        learnedUserPreferences: Array.isArray(parsed.learnedUserPreferences)
          ? parsed.learnedUserPreferences.slice(-12)
          : [],
        trendingFormats:
          Array.isArray(parsed.trendingFormats) && parsed.trendingFormats.length > 0
            ? parsed.trendingFormats
            : DEFAULT_TRENDING_FORMATS,
        referenceInsights: Array.isArray(parsed.referenceInsights)
          ? parsed.referenceInsights.slice(-8)
          : [],
      };
    }
  } catch {
    // Ignore read/parse errors and use fresh memory
  }
  return {
    updatedAt: new Date().toISOString(),
    totalVideosDirected: 0,
    preferredVideoTypes: {},
    learnedUserPreferences: [],
    trendingFormats: DEFAULT_TRENDING_FORMATS,
    referenceInsights: [],
  };
}

function saveBrainMemory(mem: StudioBrainMemory): void {
  try {
    mem.updatedAt = new Date().toISOString();
    fs.writeFileSync(BRAIN_FILE, JSON.stringify(mem, null, 2), 'utf8');
  } catch {
    // Ignore write errors on read-only hosts
  }
}

/**
 * Returns the Motion Studio Brain's current creative & trending knowledge
 * to guide scriptwriting and scene direction.
 */
export function getStudioBrainContext(): string {
  const mem = loadBrainMemory();
  const topTypes = Object.entries(mem.preferredVideoTypes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}(${v})`)
    .join(', ');

  return [
    `STUDIO BRAIN MEMORY (${mem.totalVideosDirected} videos directed):`,
    `- Trending Playbook: ${mem.trendingFormats.slice(0, 4).join(' | ')}`,
    topTypes ? `- User Favorite Styles: ${topTypes}` : '',
    mem.learnedUserPreferences.length > 0
      ? `- Learned User Preferences (ALWAYS apply): ${mem.learnedUserPreferences.slice(-5).join(' ; ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Self-updates the Studio Brain whenever a video is generated, edited, or referenced.
 */
export function recordBrainLearning(event: {
  videoType?: FacetalkVideoType;
  userPreferenceNote?: string;
  referenceUrl?: string;
  referenceSummary?: string;
}): void {
  const mem = loadBrainMemory();
  if (event.videoType) {
    mem.totalVideosDirected += 1;
    mem.preferredVideoTypes[event.videoType] =
      (mem.preferredVideoTypes[event.videoType] || 0) + 1;
  }
  if (event.userPreferenceNote && event.userPreferenceNote.trim().length >= 4) {
    const clean = event.userPreferenceNote.trim().slice(0, 140);
    if (!mem.learnedUserPreferences.includes(clean)) {
      mem.learnedUserPreferences = [...mem.learnedUserPreferences.slice(-11), clean];
    }
  }
  if (event.referenceUrl && event.referenceSummary) {
    const titleMatch = event.referenceSummary.match(/Reference Title:\s*"([^"]+)"/);
    const title = titleMatch?.[1] || event.referenceUrl;
    const exists = mem.referenceInsights.some((r) => r.url === event.referenceUrl);
    if (!exists) {
      mem.referenceInsights = [
        ...mem.referenceInsights.slice(-7),
        {
          url: event.referenceUrl,
          title: title.slice(0, 80),
          styleNote: event.referenceSummary.slice(0, 160),
          savedAt: new Date().toISOString(),
        },
      ];
    }
  }
  saveBrainMemory(mem);
}
