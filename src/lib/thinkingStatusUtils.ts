import type { WorkspaceMode } from '../../shared/types';

export interface ThinkingStatusContext {
  mode: WorkspaceMode;
  prompt: string;
  hasAttachments?: boolean;
  isRegenerating?: boolean;
}

export interface ThinkingStage {
  label: string;
  icon: 'thinking' | 'searching' | 'working' | 'reading' | 'coding' | 'writing';
}

const SEARCH_INTENT_REGEX =
  /\b(search|find|latest|news|price|prices|compare|comparison|best|top\s+\d+|who\s+is|what\s+is|when\s+did|where\s+is|how\s+much|current|today|202\d|weather|stock|score|koto|khujo|khuje|update|details)\b/i;

const CODE_INTENT_REGEX =
  /\b(code|bug|error|fix|debug|function|component|react|typescript|javascript|python|sql|api|css|html|regex|algorithm|refactor|compile|build)\b/i;

/**
 * Returns an ordered, context-aware sequence of professional status labels
 * shown while the user waits for the AI to begin responding.
 */
export function getThinkingStages(ctx: ThinkingStatusContext): ThinkingStage[] {
  const prompt = (ctx.prompt || '').trim();

  if (ctx.isRegenerating) {
    return [
      { label: 'Rethinking your request...', icon: 'thinking' },
      { label: 'Refining a fresh response...', icon: 'working' },
      { label: 'Drafting improved answer...', icon: 'writing' },
    ];
  }

  if (ctx.hasAttachments || ctx.mode === 'file') {
    return [
      { label: 'Reading your attachment...', icon: 'reading' },
      { label: 'Analyzing document details...', icon: 'searching' },
      { label: 'Working on key insights...', icon: 'working' },
      { label: 'Preparing your response...', icon: 'writing' },
    ];
  }

  if (ctx.mode === 'coding') {
    return [
      { label: 'Analyzing requirements...', icon: 'thinking' },
      { label: 'Working on architecture...', icon: 'coding' },
      { label: 'Checking edge cases...', icon: 'searching' },
      { label: 'Writing clean code...', icon: 'coding' },
    ];
  }

  if (ctx.mode === 'writing') {
    return [
      { label: 'Reviewing your brief...', icon: 'thinking' },
      { label: 'Structuring key points...', icon: 'working' },
      { label: 'Crafting polished copy...', icon: 'writing' },
    ];
  }

  if (SEARCH_INTENT_REGEX.test(prompt)) {
    return [
      { label: 'Searching for context...', icon: 'searching' },
      { label: 'Gathering relevant details...', icon: 'working' },
      { label: 'Thinking through the answer...', icon: 'thinking' },
      { label: 'Composing response...', icon: 'writing' },
    ];
  }

  if (CODE_INTENT_REGEX.test(prompt)) {
    return [
      { label: 'Thinking through the logic...', icon: 'thinking' },
      { label: 'Working on the solution...', icon: 'coding' },
      { label: 'Drafting response...', icon: 'writing' },
    ];
  }

  return [
    { label: 'Thinking...', icon: 'thinking' },
    { label: 'Understanding your prompt...', icon: 'working' },
    { label: 'Synthesizing key details...', icon: 'searching' },
    { label: 'Generating response...', icon: 'writing' },
  ];
}

/**
 * Resolves the active stage for a given elapsed tick index.
 * Advances smoothly through the stages and holds cleanly on the final stage
 * instead of abruptly jumping back to the start.
 */
export function getThinkingStageAtStep(stages: readonly ThinkingStage[], step: number): ThinkingStage {
  if (stages.length === 0) {
    return { label: 'Thinking...', icon: 'thinking' };
  }
  const safeStep = Number.isFinite(step) && step >= 0 ? Math.floor(step) : 0;
  const idx = Math.min(safeStep, stages.length - 1);
  return stages[idx];
}
