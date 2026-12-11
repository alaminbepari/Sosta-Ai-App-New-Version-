/**
 * Persistent MCP connector selection helpers.
 * Ensures Web Search & Fetch ('mcp-builtin-web') and Context7 Live Docs ('mcp-builtin-context7')
 * are enabled by default in Auto mode until the user explicitly changes their connector toggles.
 */

export const DEFAULT_AUTO_MCP_IDS = ['mcp-builtin-web', 'mcp-builtin-context7'] as const;

export function getDefaultMcpIdsForPlan(planSlug?: string | null): string[] {
  const normalized = (planSlug || '').trim().toLowerCase();
  if (normalized === 'free') {
    return [];
  }
  return [...DEFAULT_AUTO_MCP_IDS];
}

export function getMcpSelectionStorageKey(userId: string): string {
  return `sostaai_mcp_selected_${userId}`;
}

function getMcpInitFlagKey(userId: string): string {
  return `sostaai_mcp_auto_init_v1_${userId}`;
}

function getMcpContext7InitFlagKey(userId: string): string {
  return `sostaai_mcp_auto_init_v2_${userId}`;
}

function getMcpFreeDefaultOffFlagKey(userId: string): string {
  return `sostaai_mcp_free_default_off_v1_${userId}`;
}

export function loadUserMcpSelection(userId: string, planSlug?: string | null): string[] {
  const planDefaults = getDefaultMcpIdsForPlan(planSlug);
  const isFreePlan = (planSlug || '').trim().toLowerCase() === 'free';
  if (typeof window === 'undefined') return planDefaults;

  const storageKey = getMcpSelectionStorageKey(userId);
  const initKey = getMcpInitFlagKey(userId);
  const context7InitKey = getMcpContext7InitFlagKey(userId);
  const freeOffKey = getMcpFreeDefaultOffFlagKey(userId);

  try {
    const raw = window.localStorage.getItem(storageKey);
    const hasInitializedV1 = window.localStorage.getItem(initKey) === '1';
    const hasInitializedContext7 = window.localStorage.getItem(context7InitKey) === '1';
    const hasFreeDefaultOff = window.localStorage.getItem(freeOffKey) === '1';

    if (raw === null) {
      window.localStorage.setItem(storageKey, JSON.stringify(planDefaults));
      window.localStorage.setItem(initKey, '1');
      window.localStorage.setItem(context7InitKey, '1');
      if (isFreePlan) window.localStorage.setItem(freeOffKey, '1');
      return planDefaults;
    }

    const parsed = JSON.parse(raw);
    const cleaned = Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string')))
      : [];

    // Free plan: never keep auto-seeded MCP connectors ON by default
    if (isFreePlan) {
      if (!hasFreeDefaultOff) {
        window.localStorage.setItem(storageKey, JSON.stringify([]));
        window.localStorage.setItem(initKey, '1');
        window.localStorage.setItem(context7InitKey, '1');
        window.localStorage.setItem(freeOffKey, '1');
        return [];
      }
      return cleaned;
    }

    // Existing paid/admin users who had an untouched empty array before Auto defaults were introduced
    if (!hasInitializedV1 && cleaned.length === 0) {
      window.localStorage.setItem(storageKey, JSON.stringify(planDefaults));
      window.localStorage.setItem(initKey, '1');
      window.localStorage.setItem(context7InitKey, '1');
      return planDefaults;
    }

    // One-time v2 rollout: enable Context7 Live Docs by default for paid/admin users
    if (!hasInitializedContext7) {
      const next = cleaned.includes('mcp-builtin-context7')
        ? cleaned
        : [...cleaned, 'mcp-builtin-context7'];
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      window.localStorage.setItem(initKey, '1');
      window.localStorage.setItem(context7InitKey, '1');
      return next;
    }

    if (!hasInitializedV1) {
      window.localStorage.setItem(initKey, '1');
    }

    return cleaned;
  } catch {
    return planDefaults;
  }
}

export function saveUserMcpSelection(
  userId: string,
  selectedIds: string[],
  broadcast = true
): void {
  if (typeof window === 'undefined') return;
  const storageKey = getMcpSelectionStorageKey(userId);
  const initKey = getMcpInitFlagKey(userId);
  const context7InitKey = getMcpContext7InitFlagKey(userId);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(selectedIds));
    window.localStorage.setItem(initKey, '1');
    window.localStorage.setItem(context7InitKey, '1');
  } catch {
    // Ignore storage quota errors
  }
  if (broadcast) {
    window.dispatchEvent(
      new CustomEvent('sostaai:mcp-updated', { detail: { selectedIds } })
    );
  }
}
