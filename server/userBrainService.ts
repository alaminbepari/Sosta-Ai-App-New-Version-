import { db } from './db';
import {
  buildMemoryAndInstructionsPrompt,
  getUserCustomInstructions,
} from './powerFeaturesService';

export type BrainActivityMode = 'chat' | 'writing' | 'coding' | 'file' | 'image' | 'video';

export interface UserBehaviorBrainProfile {
  userId: string;
  preferredLanguage: string;
  responsePreference: string;
  workDomain: string;
  codingStack: string;
  imageStyle: string;
  videoStyle: string;
  recentTopics: string[];
  activityCounts: Record<string, number>;
  updatedAt: string;
}

const BANGLA_SCRIPT_RE = /[\u0980-\u09FF]/;
const BANGLISH_HINT_RE =
  /\b(ami|amr|amar|tmi|tumi|amk|amake|koro|korbo|korte|kivabe|kmn|kemon|bujhco|bujhte|acca|acha|thakbe|lagbe|dau|dao|bolo|kore|jonno|theke|hoyeche|hobe|ekta|akta|kicu|kichu|nai|parbo)\b/i;

function detectLanguageSignal(prompt: string): string | null {
  if (BANGLA_SCRIPT_RE.test(prompt)) return 'Bangla (বাংলা)';
  if (BANGLISH_HINT_RE.test(prompt)) return 'Banglish / Bangla-friendly';
  if (/[a-zA-Z]{4,}/.test(prompt)) return 'English';
  return null;
}

function detectResponsePreference(prompt: string): string | null {
  if (/\b(short|brief|concise|tl;dr|bullets|soto|choto|songkhipto)\b/i.test(prompt)) {
    return 'Concise & direct answers';
  }
  if (/\b(detail|explain|step by step|in depth|bistarito|bujhiye)\b/i.test(prompt)) {
    return 'Detailed step-by-step explanations';
  }
  return null;
}

function detectWorkDomain(prompt: string): string | null {
  if (/\b(ecommerce|e-commerce|shop|store|product|facebook ad|marketing|sales|bkash|nagad|order|customer)\b/i.test(prompt)) {
    return 'E-commerce & Digital Marketing';
  }
  if (/\b(react|next\.?js|typescript|tailwind|api|backend|database|sqlite|firebase|bug|deploy|app|website|saas)\b/i.test(prompt)) {
    return 'Software & Web Development';
  }
  if (/\b(reel|shorts|youtube|tiktok|video|script|voiceover|thumbnail|logo|poster|brand)\b/i.test(prompt)) {
    return 'Content Creation & Media';
  }
  if (/\b(ielts|exam|study|notes|assignment|homework|thesis|university|cv|resume)\b/i.test(prompt)) {
    return 'Study, Research & Career';
  }
  return null;
}

function detectCodingStack(prompt: string): string | null {
  if (/\bnext\.?js\b/i.test(prompt)) return 'Next.js + Tailwind CSS';
  if (/\breact\b/i.test(prompt)) return 'React + TypeScript + Tailwind';
  if (/\bhtml\b/i.test(prompt)) return 'Single-file HTML + Tailwind';
  if (/\bpython\b/i.test(prompt)) return 'Python';
  return null;
}

export async function getUserBehaviorBrain(userId: string): Promise<UserBehaviorBrainProfile> {
  const row = await db
    .prepare(
      `SELECT user_id, preferred_language, response_preference, work_domain, coding_stack,
              image_style, video_style, recent_topics_json, activity_counts_json, updated_at
       FROM user_behavior_brain
       WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        preferred_language: string;
        response_preference: string;
        work_domain: string;
        coding_stack: string;
        image_style: string;
        video_style: string;
        recent_topics_json: string;
        activity_counts_json: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      userId,
      preferredLanguage: '',
      responsePreference: '',
      workDomain: '',
      codingStack: '',
      imageStyle: '',
      videoStyle: '',
      recentTopics: [],
      activityCounts: {},
      updatedAt: new Date().toISOString(),
    };
  }

  let recentTopics: string[] = [];
  let activityCounts: Record<string, number> = {};
  try {
    const parsed = JSON.parse(row.recent_topics_json || '[]');
    if (Array.isArray(parsed)) recentTopics = parsed.filter((x) => typeof x === 'string');
  } catch {
    recentTopics = [];
  }
  try {
    const parsed = JSON.parse(row.activity_counts_json || '{}');
    if (parsed && typeof parsed === 'object') activityCounts = parsed as Record<string, number>;
  } catch {
    activityCounts = {};
  }

  return {
    userId: row.user_id,
    preferredLanguage: row.preferred_language || '',
    responsePreference: row.response_preference || '',
    workDomain: row.work_domain || '',
    codingStack: row.coding_stack || '',
    imageStyle: row.image_style || '',
    videoStyle: row.video_style || '',
    recentTopics,
    activityCounts,
    updatedAt: row.updated_at,
  };
}

export async function resetUserBehaviorBrain(userId: string): Promise<void> {
  await db.prepare('DELETE FROM user_behavior_brain WHERE user_id = ?').run(userId);
}

/**
 * Learns from every user interaction across Chat, Code Studio, Image Studio, Motion Video, and File Studio
 * with zero extra LLM calls.
 */
export async function learnFromUserActivity(params: {
  userId: string;
  mode: BrainActivityMode;
  prompt: string;
  aspectRatio?: string;
  styleHint?: string;
}): Promise<UserBehaviorBrainProfile | null> {
  if (!params.userId) return null;
  const prefs = await getUserCustomInstructions(params.userId);
  if (!prefs.autoMemoryEnabled) return null;

  const cleanPrompt = (params.prompt || '').trim();
  if (cleanPrompt.length < 3) return null;

  const current = await getUserBehaviorBrain(params.userId);
  const detectedLang =
    params.mode === 'image' || params.mode === 'video'
      ? null
      : detectLanguageSignal(cleanPrompt);
  const lang = detectedLang || current.preferredLanguage;
  const respPref = detectResponsePreference(cleanPrompt) || current.responsePreference;
  const domain = detectWorkDomain(cleanPrompt) || current.workDomain;
  const stack =
    params.mode === 'coding' || params.mode === 'chat'
      ? detectCodingStack(cleanPrompt) || current.codingStack
      : current.codingStack;

  let imageStyle = current.imageStyle;
  if (params.mode === 'image') {
    const parts = [params.styleHint, params.aspectRatio].filter(Boolean);
    if (parts.length > 0) imageStyle = parts.join(' · ');
  }

  let videoStyle = current.videoStyle;
  if (params.mode === 'video') {
    const parts = [params.styleHint, params.aspectRatio].filter(Boolean);
    if (parts.length > 0) videoStyle = parts.join(' · ');
  }

  const nextCounts = { ...current.activityCounts };
  nextCounts[params.mode] = (Number(nextCounts[params.mode]) || 0) + 1;

  const isTrivialPing =
    /^(?:hi+|hello+|hey+|yo+|ok(?:ay)?|thanks?|thank\s+you|bye+|kmn\s*(?:aco|acho|achen)|ki\s*(?:koro|bolo|khobor|obostha)|hmm+|acha|acca)[\s!?.।,]*$/i.test(
      cleanPrompt
    );
  const snippet = `[${params.mode}] ${cleanPrompt.replace(/\s+/g, ' ').slice(0, 90)}`;
  const nextTopics = isTrivialPing
    ? current.recentTopics
    : [snippet, ...current.recentTopics.filter((t) => t !== snippet)].slice(0, 6);

  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO user_behavior_brain (
      user_id, preferred_language, response_preference, work_domain, coding_stack,
      image_style, video_style, recent_topics_json, activity_counts_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      preferred_language = excluded.preferred_language,
      response_preference = excluded.response_preference,
      work_domain = excluded.work_domain,
      coding_stack = excluded.coding_stack,
      image_style = excluded.image_style,
      video_style = excluded.video_style,
      recent_topics_json = excluded.recent_topics_json,
      activity_counts_json = excluded.activity_counts_json,
      updated_at = excluded.updated_at`
  ).run(
    params.userId,
    lang,
    respPref,
    domain,
    stack,
    imageStyle,
    videoStyle,
    JSON.stringify(nextTopics),
    JSON.stringify(nextCounts),
    now
  );

  return {
    userId: params.userId,
    preferredLanguage: lang,
    responsePreference: respPref,
    workDomain: domain,
    codingStack: stack,
    imageStyle,
    videoStyle,
    recentTopics: nextTopics,
    activityCounts: nextCounts,
    updatedAt: now,
  };
}

/**
 * Builds the unified cross-studio Brain context injected into Chat, Code Studio, Image Studio, Motion Video, and File Studio.
 */
export async function buildUnifiedUserBrainPrompt(
  userId: string,
  activeMode: BrainActivityMode
): Promise<string> {
  const baseMemory = await buildMemoryAndInstructionsPrompt(userId);
  const brain = await getUserBehaviorBrain(userId);
  const lines: string[] = [];

  if (brain.preferredLanguage) lines.push(`- Preferred Language: ${brain.preferredLanguage}`);
  if (brain.responsePreference) lines.push(`- Response Style: ${brain.responsePreference}`);
  if (brain.workDomain) lines.push(`- Primary Work Domain: ${brain.workDomain}`);
  if (brain.codingStack && (activeMode === 'coding' || activeMode === 'chat')) {
    lines.push(`- Preferred Coding Stack: ${brain.codingStack}`);
  }
  if (brain.imageStyle && activeMode === 'image') {
    lines.push(`- Preferred Image Style/Ratio: ${brain.imageStyle}`);
  }
  if (brain.videoStyle && activeMode === 'video') {
    lines.push(`- Preferred Video Style/Ratio: ${brain.videoStyle}`);
  }
  if (brain.recentTopics.length > 0) {
    lines.push(`- Recent Workspace Activity:\n  ${brain.recentTopics.slice(0, 4).join('\n  ')}`);
  }

  const brainBlock =
    lines.length > 0
      ? `Unified User Brain (OPTIONAL background preference hints ONLY — ALWAYS prioritize the current conversation messages and the user's latest prompt; NEVER mix unrelated past topics into the current answer):\n${lines.join('\n')}`
      : '';

  return [baseMemory, brainBlock].filter(Boolean).join('\n\n');
}
