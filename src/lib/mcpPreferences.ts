/**
 * Persistent MCP connector selection helpers.
 * All MCP connectors default to OFF for every plan so standard chats stay fast and
 * use smart automatic live web search, while users can opt in per connector anytime.
 */

export const DEFAULT_AUTO_MCP_IDS: readonly string[] = [];

export function getDefaultMcpIdsForPlan(_planSlug?: string | null): string[] {
  return [];
}

export function getMcpSelectionStorageKey(userId: string): string {
  return `sostaai_mcp_selected_${userId}`;
}

function getMcpDefaultOffV3FlagKey(userId: string): string {
  return `sostaai_mcp_default_off_v3_${userId}`;
}

export function loadUserMcpSelection(userId: string, planSlug?: string | null): string[] {
  const planDefaults = getDefaultMcpIdsForPlan(planSlug);
  if (typeof window === 'undefined') return planDefaults;

  const storageKey = getMcpSelectionStorageKey(userId);
  const defaultOffV3Key = getMcpDefaultOffV3FlagKey(userId);

  try {
    const raw = window.localStorage.getItem(storageKey);
    const hasMigratedDefaultOffV3 = window.localStorage.getItem(defaultOffV3Key) === '1';

    if (raw === null) {
      window.localStorage.setItem(storageKey, JSON.stringify(planDefaults));
      window.localStorage.setItem(defaultOffV3Key, '1');
      return planDefaults;
    }

    const parsed = JSON.parse(raw);
    const cleaned = Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string')))
      : [];

    // One-time v3 migration: clear previously auto-seeded built-in defaults
    // ('mcp-builtin-web' and 'mcp-builtin-context7') while preserving any other custom connectors.
    if (!hasMigratedDefaultOffV3) {
      const migrated = cleaned.filter(
        (id) => id !== 'mcp-builtin-web' && id !== 'mcp-builtin-context7'
      );
      window.localStorage.setItem(storageKey, JSON.stringify(migrated));
      window.localStorage.setItem(defaultOffV3Key, '1');
      return migrated;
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
  const defaultOffV3Key = getMcpDefaultOffV3FlagKey(userId);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(selectedIds));
    window.localStorage.setItem(defaultOffV3Key, '1');
  } catch {
    // Ignore storage quota errors
  }
  if (broadcast) {
    window.dispatchEvent(
      new CustomEvent('sostaai:mcp-updated', { detail: { selectedIds } })
    );
  }
}
