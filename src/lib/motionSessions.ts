import type { ClaudeMotionArtifact } from '../../shared/claudeMotionArtifact';
import type { FacetalkAnimationPlan } from '../../shared/facetalk';
import type { MotionVoiceName } from '../../shared/motionVideo';

export type MotionChatItem =
  | { id: string; role: 'user'; text: string }
  | {
      id: string;
      role: 'voice';
      script: string;
      audioUrl?: string;
      durationInSeconds: number;
      voicePreset: MotionVoiceName;
      engineLabel?: string;
      resolvedEmotion?: string;
      waveformPeaks: number[];
    }
  | {
      id: string;
      role: 'video';
      plan: FacetalkAnimationPlan;
      audioUrl?: string;
      waveformPeaks?: number[];
      modelUsed: string;
    }
  | {
      id: string;
      role: 'claude-video';
      artifact: ClaudeMotionArtifact;
      audioUrl?: string;
      waveformPeaks?: number[];
    };

export interface MotionChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: MotionChatItem[];
}

export const MOTION_LEGACY_HISTORY_KEY = 'sosta_motion_studio_history_v1';
export const MOTION_SESSIONS_STORAGE_KEY = 'sosta_motion_studio_sessions_v1';
export const MOTION_SESSIONS_UPDATED_EVENT = 'motion-sessions-updated';

export function createEmptyMotionSession(): MotionChatSession {
  return {
    id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Motion Chat',
    updatedAt: Date.now(),
    messages: [],
  };
}

export function deriveMotionSessionTitle(messages: MotionChatItem[], fallback = 'New Motion Chat'): string {
  const firstUser = messages.find((m) => m.role === 'user');
  if (firstUser && firstUser.role === 'user' && firstUser.text.trim()) {
    return firstUser.text.trim().slice(0, 48);
  }
  const firstVideo = messages.find((m) => m.role === 'claude-video');
  if (firstVideo && firstVideo.role === 'claude-video' && firstVideo.artifact?.title?.trim()) {
    return firstVideo.artifact.title.trim().slice(0, 48);
  }
  return fallback;
}

export function loadMotionSessions(): MotionChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MOTION_SESSIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter(
            (s): s is MotionChatSession =>
              Boolean(s) &&
              typeof s.id === 'string' &&
              Array.isArray(s.messages)
          )
          .map((s) => ({
            id: s.id,
            title:
              typeof s.title === 'string' && s.title.trim()
                ? s.title
                : deriveMotionSessionTitle(s.messages),
            updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
            messages: s.messages,
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
    }

    const legacyRaw = window.localStorage.getItem(MOTION_LEGACY_HISTORY_KEY);
    if (legacyRaw) {
      const legacyMsgs = JSON.parse(legacyRaw);
      if (Array.isArray(legacyMsgs) && legacyMsgs.length > 0) {
        return [
          {
            id: `sess-legacy-${Date.now()}`,
            title: deriveMotionSessionTitle(legacyMsgs, 'Previous Motion Chat'),
            updatedAt: Date.now(),
            messages: legacyMsgs,
          },
        ];
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

export function loadSavedMotionSessions(): MotionChatSession[] {
  return loadMotionSessions().filter((s) => s.messages.length > 0);
}

function stripHeavyAudioFromSession(sess: MotionChatSession): MotionChatSession {
  return {
    ...sess,
    messages: sess.messages.map((m) => {
      if ('audioUrl' in m && typeof m.audioUrl === 'string' && m.audioUrl.length > 40_000) {
        return { ...m, audioUrl: undefined };
      }
      return m;
    }),
  };
}

export function saveMotionSessions(sessions: MotionChatSession[]): boolean {
  if (typeof window === 'undefined') return false;
  // Persist ONLY non-empty sessions so blank draft chats never pollute history
  const nonEmpty = sessions
    .filter((s) => Array.isArray(s.messages) && s.messages.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20);

  const tryPersist = (candidate: MotionChatSession[]): boolean => {
    try {
      window.localStorage.setItem(MOTION_SESSIONS_STORAGE_KEY, JSON.stringify(candidate));
      window.dispatchEvent(new CustomEvent(MOTION_SESSIONS_UPDATED_EVENT));
      return true;
    } catch {
      return false;
    }
  };

  // Tier 1: Save all non-empty sessions intact
  if (tryPersist(nonEmpty)) return true;

  // Tier 2: Strip heavy base64 audio from older sessions while keeping the latest session's audio intact
  const keepLatestAudio = nonEmpty.slice(0, 15).map((sess, idx) =>
    idx === 0 ? sess : stripHeavyAudioFromSession(sess)
  );
  if (tryPersist(keepLatestAudio)) return true;

  // Tier 3: Strip heavy base64 audio from all sessions (video HTML, script, scenes, subtitles remain 100% intact)
  const noHeavyAudio = nonEmpty.slice(0, 15).map(stripHeavyAudioFromSession);
  if (tryPersist(noHeavyAudio)) return true;

  // Tier 4: Progressively trim oldest sessions until quota fits
  for (let count = Math.min(noHeavyAudio.length - 1, 10); count >= 1; count--) {
    if (tryPersist(noHeavyAudio.slice(0, count))) return true;
  }

  return false;
}

export function deleteMotionSession(sessionId: string): MotionChatSession[] {
  const remaining = loadSavedMotionSessions().filter((s) => s.id !== sessionId);
  saveMotionSessions(remaining);
  return remaining;
}

export function renameMotionSession(sessionId: string, newTitle: string): MotionChatSession[] {
  const trimmed = newTitle.trim();
  const current = loadSavedMotionSessions();
  if (!trimmed) return current;
  const updated = current.map((s) =>
    s.id === sessionId ? { ...s, title: trimmed.slice(0, 60) } : s
  );
  saveMotionSessions(updated);
  return updated;
}
