export interface MediaChatSession {
  id: string;
  title: string;
  mode: 'image' | 'video';
  updatedAt: number;
  itemIds: string[];
}

export const MEDIA_SESSIONS_STORAGE_KEY = 'sosta_media_studio_sessions_v1';
export const MEDIA_SESSIONS_UPDATED_EVENT = 'media-sessions-updated';

export function createEmptyMediaSessionId(): string {
  return `msess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function loadMediaSessions(): MediaChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MEDIA_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (s): s is MediaChatSession =>
          Boolean(s) && typeof s.id === 'string' && Array.isArray(s.itemIds)
      )
      .map((s) => ({
        id: s.id,
        title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : 'New Media Chat',
        mode: s.mode === 'video' ? ('video' as const) : ('image' as const),
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
        itemIds: s.itemIds.filter((id): id is string => typeof id === 'string'),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveMediaSessions(sessions: MediaChatSession[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MEDIA_SESSIONS_STORAGE_KEY, JSON.stringify(sessions.slice(0, 60)));
    window.dispatchEvent(new CustomEvent(MEDIA_SESSIONS_UPDATED_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function appendItemsToMediaSession(
  sessionId: string,
  prompt: string,
  mode: 'image' | 'video',
  newItemIds: string[]
): MediaChatSession[] {
  const list = loadMediaSessions();
  const idx = list.findIndex((s) => s.id === sessionId);
  const cleanTitle = (prompt || '').trim().slice(0, 48) || (mode === 'video' ? 'AI Video' : 'AI Image');
  const now = Date.now();

  if (idx >= 0) {
    const existing = list[idx];
    const mergedIds = Array.from(new Set([...existing.itemIds, ...newItemIds]));
    list[idx] = {
      ...existing,
      title: existing.title === 'New Media Chat' ? cleanTitle : existing.title,
      mode,
      updatedAt: now,
      itemIds: mergedIds,
    };
  } else {
    list.unshift({
      id: sessionId,
      title: cleanTitle,
      mode,
      updatedAt: now,
      itemIds: Array.from(new Set(newItemIds)),
    });
  }

  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  saveMediaSessions(sorted);
  return sorted;
}

export function removeItemFromMediaSessions(itemId: string): MediaChatSession[] {
  const list = loadMediaSessions()
    .map((s) => ({
      ...s,
      itemIds: s.itemIds.filter((id) => id !== itemId),
    }))
    .filter((s) => s.itemIds.length > 0);
  saveMediaSessions(list);
  return list;
}

export function renameMediaSession(sessionId: string, nextTitle: string): MediaChatSession[] {
  const clean = nextTitle.trim().slice(0, 64);
  const list = loadMediaSessions().map((s) =>
    s.id === sessionId && clean ? { ...s, title: clean } : s
  );
  saveMediaSessions(list);
  return list;
}

export function deleteMediaSession(sessionId: string): MediaChatSession[] {
  const list = loadMediaSessions().filter((s) => s.id !== sessionId);
  saveMediaSessions(list);
  return list;
}

/**
 * Ensures any media gallery items not yet assigned to a session (e.g. created
 * before session history was added) get their own session entries in History.
 */
export function ensureSessionsForGalleryItems(
  galleryItems: Array<{ id: string; prompt: string; mediaType: 'image' | 'video'; createdAt: string }>
): MediaChatSession[] {
  const existing = loadMediaSessions();
  const knownIds = new Set(existing.flatMap((s) => s.itemIds));
  let changed = false;

  for (const item of galleryItems) {
    if (!item.id || knownIds.has(item.id)) continue;
    knownIds.add(item.id);
    changed = true;
    const ts = Date.parse(item.createdAt || '') || Date.now();
    existing.push({
      id: `msess-hist-${item.id}`,
      title: (item.prompt || '').trim().slice(0, 48) || (item.mediaType === 'video' ? 'AI Video' : 'AI Image'),
      mode: item.mediaType,
      updatedAt: ts,
      itemIds: [item.id],
    });
  }

  if (!changed) return existing;
  const sorted = [...existing].sort((a, b) => b.updatedAt - a.updatedAt);
  saveMediaSessions(sorted);
  return sorted;
}
