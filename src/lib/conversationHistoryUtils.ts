import type { Conversation, ProjectRecord } from '../../shared/types';

export interface ReconcileConversationsInput {
  serverConversations: Conversation[];
  cloudConversations: Conversation[];
  deletedIds: ReadonlySet<string>;
  searchQuery?: string;
  activeProjectId?: string | null;
}

/**
 * Purely merges local SQLite conversations with real-time Firestore cloud conversations:
 * - Never resurrects conversations that have been tombstoned in `deletedIds`
 * - Prefers the fresher `updatedAt` record when both sources have the same ID
 * - Preserves non-zero `messageCount` when one source lacks it
 * - Applies search and project filters consistently across both sources
 * - Sorts pinned chats first, then newest `updatedAt` first
 */
export function reconcileConversations({
  serverConversations,
  cloudConversations,
  deletedIds,
  searchQuery = '',
  activeProjectId = null,
}: ReconcileConversationsInput): Conversation[] {
  const merged = new Map<string, Conversation>();

  for (const conv of serverConversations) {
    if (deletedIds.has(conv.id)) continue;
    merged.set(conv.id, conv);
  }

  for (const cloud of cloudConversations) {
    if (deletedIds.has(cloud.id)) continue;
    const existing = merged.get(cloud.id);
    if (!existing) {
      merged.set(cloud.id, cloud);
      continue;
    }
    if (cloud.updatedAt > existing.updatedAt) {
      merged.set(cloud.id, {
        ...existing,
        ...cloud,
        messageCount: cloud.messageCount ?? existing.messageCount,
      });
    } else if (existing.messageCount === undefined && cloud.messageCount !== undefined) {
      merged.set(cloud.id, {
        ...existing,
        messageCount: cloud.messageCount,
      });
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filtered: Conversation[] = [];

  for (const item of merged.values()) {
    if (activeProjectId && item.projectId !== activeProjectId) continue;
    if (normalizedQuery && !item.title.toLowerCase().includes(normalizedQuery)) continue;
    filtered.push(item);
  }

  return filtered.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function reconcileProjects(params: {
  serverProjects: ProjectRecord[];
  cloudProjects: ProjectRecord[];
  deletedIds: ReadonlySet<string>;
}): ProjectRecord[] {
  const merged = new Map<string, ProjectRecord>();
  for (const p of params.serverProjects) {
    if (params.deletedIds.has(p.id)) continue;
    merged.set(p.id, p);
  }
  for (const cp of params.cloudProjects) {
    if (params.deletedIds.has(cp.id)) continue;
    if (!merged.has(cp.id)) {
      merged.set(cp.id, cp);
    }
  }
  return Array.from(merged.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
