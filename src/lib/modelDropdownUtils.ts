import type { AIModelRecord } from '../../shared/types';

export interface ModelDropdownOptionMeta {
  id: string;
  title: string;
  subtitle: string;
  creditLabel: string;
  speedCostBadge: string;
  requiresUpgrade: boolean;
}

/**
 * Computes next highlighted option index for keyboard navigation (wraps cleanly).
 */
export function getNextDropdownIndex(
  currentIndex: number,
  direction: 'next' | 'prev' | 'first' | 'last',
  total: number
): number {
  if (total <= 0) return -1;
  if (direction === 'first') return 0;
  if (direction === 'last') return total - 1;
  if (currentIndex < 0 || currentIndex >= total) {
    return direction === 'next' ? 0 : total - 1;
  }
  if (direction === 'next') {
    return (currentIndex + 1) % total;
  }
  return (currentIndex - 1 + total) % total;
}

/**
 * Formats a concise, readable trigger label for the top bar model switcher
 * without exposing internal provider suffixes.
 */
export function formatModelTriggerLabel(model: AIModelRecord | null, fallback = 'Select model'): string {
  if (!model) return fallback;
  const trimmed = model.displayName.trim();
  return trimmed || fallback;
}

function formatCompactCredits(amount: number): string {
  if (amount >= 1000) {
    const k = amount / 1000;
    return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}k`;
  }
  return String(Math.round(amount));
}

/**
 * Builds structured display metadata for each option in the animated model dropdown.
 */
export function buildModelOptionMeta(
  model: AIModelRecord,
  isGuest: boolean
): ModelDropdownOptionMeta {
  const requiresUpgrade = isGuest
    ? model.minPlanTier > 0 || model.accessibleOnCurrentPlan === false
    : model.accessibleOnCurrentPlan === false;
  let creditLabel = 'Free';
  if (model.creditCostBase > 0) {
    creditLabel = `${formatCompactCredits(model.creditCostBase)} cr`;
  } else if (model.creditCostPer1kTokens > 0) {
    creditLabel = `${formatCompactCredits(model.creditCostPer1kTokens)} cr/1k`;
  }

  const subtitle = model.description?.trim()
    ? model.description.trim()
    : model.providerName?.trim() || 'AI assistant model';

  const caps = model.capabilities || [];
  const lowerName = `${model.displayName} ${model.modelKey}`.toLowerCase();
  let speedCostBadge = '⚡ Fast';
  if (caps.includes('video') && !caps.includes('chat')) {
    speedCostBadge = '🎬 Video';
  } else if (caps.includes('image') && !caps.includes('chat')) {
    speedCostBadge = '🎨 Image';
  } else if (
    lowerName.includes('opus') ||
    lowerName.includes('astra') ||
    lowerName.includes('mythos') ||
    lowerName.includes('fable') ||
    lowerName.includes('carbon') ||
    model.minPlanTier >= 3
  ) {
    speedCostBadge = '✨ Flagship';
  } else if (
    lowerName.includes('sonnet') ||
    lowerName.includes('sol') ||
    lowerName.includes('neon') ||
    lowerName.includes('o3')
  ) {
    speedCostBadge = '💻 Coding & Pro';
  } else if (lowerName.includes('flash') || lowerName.includes('luna') || lowerName.includes('haiku') || model.minPlanTier === 0) {
    speedCostBadge = '⚡ Ultra Fast · Low Cost';
  } else if (caps.includes('reasoning')) {
    speedCostBadge = '🧠 Reasoning';
  }

  return {
    id: model.id,
    title: model.displayName.trim(),
    subtitle,
    creditLabel,
    speedCostBadge,
    requiresUpgrade,
  };
}
