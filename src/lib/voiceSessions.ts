export interface VoiceClipItem {
  id: string;
  kind: 'tts' | 'clone' | 'stt';
  text: string;
  voiceName?: string;
  customVoiceId?: string;
  engineLabel: string;
  audioDataUrl?: string;
  audioDurationSec?: number;
  speed?: number;
  languageCode?: string;
  tokensUsed?: number;
  createdAt: string;
}

export interface VoiceChatSession {
  id: string;
  title: string;
  updatedAt: number;
  items: VoiceClipItem[];
}

export interface ClonedVoiceProfile {
  voiceId: string;
  name: string;
  createdAt: string;
}

export const VOICE_SESSIONS_STORAGE_KEY = 'sosta_voice_studio_sessions_v1';
export const VOICE_SESSIONS_UPDATED_EVENT = 'voice-sessions-updated';
export const CLONED_VOICES_STORAGE_KEY = 'sosta_cloned_voices_v1';

export function createEmptyVoiceSessionId(): string {
  return `vsess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function loadVoiceSessions(): VoiceChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(VOICE_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is VoiceChatSession => Boolean(s) && typeof s.id === 'string' && Array.isArray(s.items))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveVoiceSessions(sessions: VoiceChatSession[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_SESSIONS_STORAGE_KEY, JSON.stringify(sessions.slice(0, 40)));
    window.dispatchEvent(new CustomEvent(VOICE_SESSIONS_UPDATED_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function appendItemToVoiceSession(
  sessionId: string,
  titleHint: string,
  item: VoiceClipItem
): VoiceChatSession[] {
  const list = loadVoiceSessions();
  const idx = list.findIndex((s) => s.id === sessionId);
  const cleanTitle = (titleHint || '').trim().slice(0, 48) || 'AI Voice Session';
  const now = Date.now();
  if (idx >= 0) {
    const existing = list[idx];
    const updated: VoiceChatSession = {
      ...existing,
      title: existing.title === 'New Voice Chat' ? cleanTitle : existing.title,
      updatedAt: now,
      items: [item, ...existing.items].slice(0, 25),
    };
    const next = [updated, ...list.filter((_, i) => i !== idx)];
    saveVoiceSessions(next);
    return next;
  }
  const created: VoiceChatSession = {
    id: sessionId,
    title: cleanTitle,
    updatedAt: now,
    items: [item],
  };
  const next = [created, ...list];
  saveVoiceSessions(next);
  return next;
}

export function renameVoiceSession(sessionId: string, nextTitle: string): void {
  const clean = nextTitle.trim();
  if (!clean) return;
  const list = loadVoiceSessions().map((s) => (s.id === sessionId ? { ...s, title: clean } : s));
  saveVoiceSessions(list);
}

export function deleteVoiceSession(sessionId: string): void {
  const list = loadVoiceSessions().filter((s) => s.id !== sessionId);
  saveVoiceSessions(list);
}

export function loadClonedVoices(): ClonedVoiceProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CLONED_VOICES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveClonedVoice(profile: ClonedVoiceProfile): ClonedVoiceProfile[] {
  const existing = loadClonedVoices().filter((v) => v.voiceId !== profile.voiceId);
  const next = [profile, ...existing].slice(0, 20);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CLONED_VOICES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
