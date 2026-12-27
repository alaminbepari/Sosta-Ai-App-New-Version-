import type { WorkspaceMode } from './types';

export interface ClarifyQuestionItem {
  id: string;
  question: string;
  options: string[];
  multiSelect?: boolean;
}

export interface ClarifyPayload {
  kind: 'questions' | 'plan_confirm';
  questions: ClarifyQuestionItem[];
  allowCustom: boolean;
  allowSkip: boolean;
}

export interface ParsedClarifyResult {
  prose: string;
  clarify: ClarifyPayload | null;
  hasOpenClarifyFence: boolean;
}

const SKIP_OR_ASSUME_RE =
  /(?:\b(?:tomar\s+moto(?:\s+kore)?|tumar\s+moto|nije\s+theke(?:\s+kore)?|skip(?:\s+kore)?(?:\s+banao|\s+banau|\s+koro)?|use\s+your\s+(?:own\s+)?judg?ment|surprise\s+me|decide\s+yourself|make\s+it\s+your\s+way|whatever\s+you\s+think|up\s+to\s+you|dhore\s+nao|dhore\s+niye)\b|তোমার\s*মতো|স্কিপ\s*করে|নিজে\s*থেকে|নিজের\s*মতো|ধরে\s*নাও|ধরে\s*নিয়ে)/i;

const PLAN_APPROVAL_RE =
  /(?:\b(?:hy?a+|haa+|yes|yeah|yep|ok(?:ay)?|sure|go\s+ahead|proceed|approved?|start\s+building|build\s+it|make\s+it|confirmed?|thik\s+ache|shuru\s+koro|shuru\s+kor|banao|banau|koro|raji)\b|হ্যাঁ|ঠিক\s*আছে|শুরু\s*করো|শুরু\s*করুন|বানানো\s*শুরু|বানাও|রাজি)/i;

const SMALL_SNIPPET_RE =
  /(?:\b(?:function|snippet|regex|regular\s+expression|one[\s-]?liner|example\s+of|syntax\s+error|typo|console\.log|sort\s+(?:an?\s+)?array|fibonacci|palindrome|factorial|sql\s+query|css\s+(?:snippet|trick|class)|debug|fix\s+(?:this|the)\s+(?:bug|error|typo))\b)/i;

const BIG_BUILD_NOUN_RE =
  /(?:\b(?:landing\s*page|website|web\s*site|webpage|web\s*app|webapp|app|application|portal|platform|dashboard|admin\s*panel|e-?commerce|online\s+store|marketplace|portfolio|saas|crm|erp|lms|pos|booking\s+(?:site|app|system)|redesign)\b|ল্যা?ন্ডিং\s*পেজ|ওয়েবসাইট|ওয়েবসাইট|অ্যাপ|সফটওয়্যার|সফটওয়্যার|ড্যাশবোর্ড|পোর্টফোলিও|ই-কমার্স)/i;

const CLARIFY_BLOCK_RE = /```clarify\s*\r?\n([\s\S]*?)```/i;
const OPEN_CLARIFY_FENCE_RE = /```clarify[^\r\n]*(?:\r?\n[\s\S]*)?$/i;

function sanitizeQuestionList(rawQuestions: unknown[]): ClarifyQuestionItem[] {
  const result: ClarifyQuestionItem[] = [];
  for (let i = 0; i < rawQuestions.length && result.length < 4; i++) {
    const item = rawQuestions[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const question = typeof obj.question === 'string' ? obj.question.trim() : '';
    const rawOpts = Array.isArray(obj.options) ? obj.options : [];
    const options = Array.from(
      new Set(
        rawOpts
          .map((o) => (typeof o === 'string' ? o.trim() : ''))
          .filter((o) => o.length > 0 && o.length <= 90)
      )
    ).slice(0, 6);
    if (!question || options.length === 0) continue;
    result.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `q${result.length + 1}`,
      question,
      options,
      multiSelect: Boolean(obj.multiSelect),
    });
  }
  return result;
}

/**
 * Fallback extractor for models that write plain Markdown numbered questions with bullet options
 * instead of a structured ```clarify block (only triggers when there is no code/table deliverable).
 */
function extractFallbackMarkdownQuestions(markdown: string): ClarifyPayload | null {
  const trimmed = (markdown || '').trim();
  if (!trimmed || /```/.test(trimmed) || /\|[^|\n]+\|/.test(trimmed)) {
    return null;
  }

  const lines = trimmed.split(/\r?\n/);
  const questions: ClarifyQuestionItem[] = [];
  let current: ClarifyQuestionItem | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const qMatch = /^(?:\d+[.)]\s+|\*\*|\-\s+)?([^\n]{6,180}\?)\*{0,2}$/.exec(line);
    if (qMatch && !/^[-*•]\s+[^\n?]+$/.test(line)) {
      if (current && current.options.length >= 2 && questions.length < 4) {
        questions.push(current);
      }
      const cleanedQ = qMatch[1].replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
      current = {
        id: `q${questions.length + 1}`,
        question: cleanedQ,
        options: [],
      };
      continue;
    }

    if (current) {
      const optMatch = /^(?:[-*•]|[a-dA-D][.)])\s+(.{1,80})$/.exec(line);
      if (optMatch) {
        const cleanedOpt = optMatch[1].replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
        if (cleanedOpt && !current.options.includes(cleanedOpt) && current.options.length < 6) {
          current.options.push(cleanedOpt);
        }
      }
    }
  }

  if (current && current.options.length >= 2 && questions.length < 4) {
    questions.push(current);
  }

  if (questions.length === 0) {
    return null;
  }

  return {
    kind: 'questions',
    questions: questions.slice(0, 4),
    allowCustom: true,
    allowSkip: true,
  };
}

export function parseClarifyResponse(rawMarkdown: string, isStreaming = false): ParsedClarifyResult {
  const input = typeof rawMarkdown === 'string' ? rawMarkdown : '';
  const match = CLARIFY_BLOCK_RE.exec(input);

  if (match) {
    const prose = input.replace(CLARIFY_BLOCK_RE, '').replace(/\n{3,}/g, '\n\n').trim();
    try {
      const parsed = JSON.parse(match[1].trim()) as Record<string, unknown>;
      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const questions = sanitizeQuestionList(rawQuestions);
      if (questions.length > 0) {
        const kind = parsed.kind === 'plan_confirm' ? 'plan_confirm' : 'questions';
        return {
          prose,
          clarify: {
            kind,
            questions,
            allowCustom: parsed.allowCustom !== false,
            allowSkip: parsed.allowSkip !== false,
          },
          hasOpenClarifyFence: false,
        };
      }
    } catch {
      // Fall through to prose without broken raw block
    }
    return { prose, clarify: null, hasOpenClarifyFence: false };
  }

  if (isStreaming && OPEN_CLARIFY_FENCE_RE.test(input)) {
    const prose = input.replace(OPEN_CLARIFY_FENCE_RE, '').trimEnd();
    return {
      prose,
      clarify: null,
      hasOpenClarifyFence: true,
    };
  }

  if (!isStreaming) {
    const fallback = extractFallbackMarkdownQuestions(input);
    if (fallback) {
      return {
        prose: input,
        clarify: fallback,
        hasOpenClarifyFence: false,
      };
    }
  }

  return {
    prose: input,
    clarify: null,
    hasOpenClarifyFence: false,
  };
}

export function isSkipOrAssumePrompt(prompt: string): boolean {
  return SKIP_OR_ASSUME_RE.test((prompt || '').trim());
}

/**
 * Determines whether a heavy/new website, landing page, or app build request
 * lacks detailed specs and should first gather requirements / confirm a 3-4 line plan
 * before triggering immediate code-generation pipelines (such as 3-AI Trio).
 */
export function needsPreBuildClarification(params: {
  prompt: string;
  mode: WorkspaceMode;
  history: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  hasExistingCodingArtifacts?: boolean;
}): boolean {
  if (params.hasExistingCodingArtifacts) {
    return false;
  }

  const prompt = (params.prompt || '').trim();
  if (!prompt) return false;

  if (isSkipOrAssumePrompt(prompt)) {
    return false;
  }

  if (SMALL_SNIPPET_RE.test(prompt) && !BIG_BUILD_NOUN_RE.test(prompt)) {
    return false;
  }

  const hasClarifyHistory = params.history.some(
    (m) =>
      m.role === 'assistant' &&
      (/```clarify/i.test(m.content) || /\?\s*(?:\n|$)/.test(m.content))
  );

  // If the user is confirming an already-proposed plan, proceed directly to building
  if (hasClarifyHistory && PLAN_APPROVAL_RE.test(prompt)) {
    return false;
  }

  // If the user already answered prior clarifying questions and we haven't shown a plan yet,
  // hold Trio so the model presents its 3-4 line plan first before generating full code.
  if (hasClarifyHistory) {
    const lastAssistant = [...params.history].reverse().find((m) => m.role === 'assistant');
    if (lastAssistant && /plan_confirm/i.test(lastAssistant.content)) {
      // User was replying to plan confirmation; if it wasn't pure rejection, let coding handle it
      const isModifyPlan = /\b(?:change|edit|modify|bodla|bodlabo|poriborton)\b|পরিবর্তন|বদলা/i.test(
        prompt
      );
      return isModifyPlan;
    }
    return true;
  }

  // Fresh underspecified big project build request (e.g. "Amar ekta landing page lagbe")
  if (BIG_BUILD_NOUN_RE.test(prompt)) {
    const detailSignals = [
      /(?:color|colour|theme|dark|light|style|রং|থিম)/i,
      /(?:section|hero|pricing|testimonial|faq|footer|contact|CTA|দাম|ফর্ম|সেকশন)/i,
      /(?:audience|for\s+\w+|customer|visitor|কাদের\s+জন্য|ক্রেতা)/i,
      /(?:logo|image|photo|লোগো|ছবি)/i,
    ].filter((re) => re.test(prompt)).length;

    if (prompt.length < 220 && detailSignals < 3) {
      return true;
    }
  }

  return false;
}
