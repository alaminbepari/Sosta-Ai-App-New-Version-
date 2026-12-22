import type { ReasoningEffortLevel, WorkspaceMode } from './types';

export type ActiveThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';
export type UserThinkingPreference = 'off' | ActiveThinkingLevel;

export const THINKING_STORAGE_KEY = 'sostaai_thinking_level_v2';

export const THINKING_LEVEL_OPTIONS: readonly {
  id: ActiveThinkingLevel;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'low',
    label: 'Fast',
    shortLabel: 'Fast',
    description: 'Quick reasoning for snappy replies',
  },
  {
    id: 'medium',
    label: 'Medium',
    shortLabel: 'Med',
    description: 'Balanced step-by-step reasoning',
  },
  {
    id: 'high',
    label: 'High',
    shortLabel: 'High',
    description: 'Deeper analysis for harder problems',
  },
  {
    id: 'xhigh',
    label: 'Max',
    shortLabel: 'Max',
    description: 'Maximum reasoning depth',
  },
] as const;

const CASUAL_GREETING_RE =
  /^(?:hi+|hello+|hey+|yo+|sup|hola|namaste|salam|assalamu\s*alaikum|wa\s*alaikum\s*salam|good\s*(?:morning|afternoon|evening|night)|how\s+are\s+you|how\s+r\s+u|what'?s\s+up|thanks?|thank\s+you|ok(?:ay)?|cool|nice|great|bye+|kmn\s*(?:aco|acho|achen|asis|aso)|kemon\s*(?:aco|acho|achen|asis)|ki\s*(?:obostha|khobor|korco|korcho|koro)|bh?alo\s*(?:aci|achi)|কেমন\s*(?:আছ|আছো|আছেন)|হ্যালো|হাই|সালাম|আসসালামু\s*আলাইকুম|ধন্যবাদ|ঠিক\s*আছে)[\s!?.।,]*$/i;

const COMPLEX_REASONING_SIGNAL_RE =
  /(?:\b(?:architect(?:ure)?|algorithm|time\s+complexity|space\s+complexity|big[\s-]?o|prove|proof|theorem|calculus|integral|derivative|differential\s+equation|linear\s+algebra|eigenvalue|matrix|probability|combinatorics|debug|race\s+condition|deadlock|memory\s+leak|concurrency|distributed\s+system|security\s+audit|vulnerability|sql\s+injection|refactor|system\s+design|trade[\s-]?offs?|step[\s-]by[\s-]step|think\s+(?:carefully|deeply|hard)|reason\s+through|logic\s+puzzle|riddle)\b|প্রমাণ\s*কর|ধাপে\s*ধাপে|বিশ্লেষণ\s*কর|সিস্টেম\s*ডিজাইন|ডিবাগ)/i;

const HEAVY_CODING_REASONING_RE =
  /(?:\b(?:full[\s-]?stack|multi[\s-]?file|authentication|oauth|database\s+schema|migration|websocket|real[\s-]?time|state\s+machine|compiler|parser|engine)\b)/i;

const ANALYTICAL_OR_BANGLISH_QUESTION_RE =
  /(?:\b(?:why|how\s+(?:does|do|can|to|is|are|should|would)|explain|difference|compare|troubleshoot|fix|error|issue|bug|keno|kno|kivabe|ki\s*vabe|kemon\s*kore|bujh(?:a|ao|iye|te)|bistarito|parthokko|tulona|somossa|somossar|somadhan|vul|bhul|karon|kno\s+ho[iy])\b|কেন|কিভাবে|কীভাবে|পার্থক্য|তুলনা|ব্যাখ্যা|বুঝি[য়য]ে|বিস্তারিত|সমস্যা|সমাধান|ভুল)/i;

const SIMPLE_TRANSLATION_RE = /^\s*(?:translate|অনুবাদ)\b/i;

export function normalizeUserThinkingPreference(raw: unknown): UserThinkingPreference {
  if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'xhigh') {
    return raw;
  }
  return 'off';
}

export function loadSavedThinkingPreference(): UserThinkingPreference {
  if (typeof window === 'undefined') return 'off';
  try {
    return normalizeUserThinkingPreference(window.localStorage.getItem(THINKING_STORAGE_KEY));
  } catch {
    return 'off';
  }
}

export function saveThinkingPreference(level: UserThinkingPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THINKING_STORAGE_KEY, level);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Smart Auto Reasoning resolver:
 * - When the user explicitly selects Medium, High, or Max, honors that choice directly.
 * - When Thinking is OFF (default), keeps casual chat, greetings ("Kmn aco"), translations,
 *   and trivial one-liners free of hidden reasoning overhead for instant responses,
 *   engages fast `'low'` reasoning for Banglish/Bangla analytical or multi-clause questions
 *   so the model comprehends intent accurately, and engages `'medium'` reasoning on complex
 *   logic, math proofs, debugging, or multi-constraint architecture prompts.
 */
export function resolveSmartReasoningEffort(params: {
  prompt: string;
  mode: WorkspaceMode;
  requestedEffort?: ReasoningEffortLevel;
  hasAttachments?: boolean;
  isVoiceMode?: boolean;
}): ReasoningEffortLevel {
  const trimmed = (params.prompt || '').trim();

  if (
    params.requestedEffort === 'medium' ||
    params.requestedEffort === 'high' ||
    params.requestedEffort === 'xhigh'
  ) {
    // Keep Thinking Mode fast on casual greetings / trivial pings
    if (!trimmed || CASUAL_GREETING_RE.test(trimmed)) {
      return 'low';
    }
    return params.requestedEffort;
  }

  if (params.requestedEffort === 'low') {
    return 'low';
  }

  // Default ('off') -> Smart Auto Reasoning
  if (params.isVoiceMode) {
    return 'off';
  }

  if (!trimmed || CASUAL_GREETING_RE.test(trimmed)) {
    return 'off';
  }

  if (COMPLEX_REASONING_SIGNAL_RE.test(trimmed)) {
    const complexMatches =
      trimmed.match(
        /\b(?:architect(?:ure)?|algorithm|prove|proof|theorem|calculus|differential\s+equation|debug|race\s+condition|deadlock|memory\s+leak|concurrency|distributed\s+system|security\s+audit|vulnerability|sql\s+injection|refactor|system\s+design|trade[\s-]?offs?|migration|oauth|authentication|database\s+schema|websocket|real[\s-]?time|state\s+machine|compiler|parser)\b/gi
      ) || [];
    const uniqueSignals = new Set(complexMatches.map((m) => m.toLowerCase()));
    const asksDeepThinking = /\b(?:think\s+(?:deeply|very\s+hard|exhaustively)|deep\s+analysis|comprehensive\s+(?:architecture|audit|design)|edge\s+cases?)\b/i.test(
      trimmed
    );
    if ((trimmed.length >= 180 && uniqueSignals.size >= 2) || (asksDeepThinking && trimmed.length >= 120)) {
      return 'high';
    }
    return 'medium';
  }

  if (params.mode === 'coding' && (HEAVY_CODING_REASONING_RE.test(trimmed) || trimmed.length >= 220)) {
    if (trimmed.length >= 500 && HEAVY_CODING_REASONING_RE.test(trimmed)) {
      return 'high';
    }
    return 'medium';
  }

  // Code blocks or multi-paragraph analytical prompts benefit from balanced reasoning
  const hasCodeFence = /```[\s\S]{30,}```/.test(trimmed);
  if (hasCodeFence && trimmed.length >= 160) {
    return 'medium';
  }

  if (params.hasAttachments && trimmed.length >= 160) {
    return 'medium';
  }

  if (SIMPLE_TRANSLATION_RE.test(trimmed)) {
    return 'off';
  }

  // Engage fast 'low' reasoning for Banglish/Bangla questions, debugging hints, or longer prompts
  if (ANALYTICAL_OR_BANGLISH_QUESTION_RE.test(trimmed) || trimmed.length >= 90) {
    return 'low';
  }

  return 'off';
}
