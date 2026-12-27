import type {
  ClaudeMotionArtifact,
  ClaudeMotionDirectorPlan,
  ClaudeMotionStyle,
} from '../../shared/claudeMotionArtifact';
import type {
  FacetalkAnimationPlan,
  FacetalkAspectRatio,
  RawFootageFaceTalkPlan,
} from '../../shared/facetalk';
import type { MotionVoiceName } from '../../shared/motionVideo';

export type MotionBackgroundJobStatus =
  | 'queued'
  | 'planning'
  | 'voicing'
  | 'animating'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'canceled';

export type MotionChatItem =
  | { id: string; role: 'user'; text: string }
  | {
      id: string;
      role: 'story-draft';
      prompt: string;
      aspectRatio: FacetalkAspectRatio;
      style: ClaudeMotionStyle;
      referenceUrl?: string;
      plan: ClaudeMotionDirectorPlan;
      gptModelUsed?: string;
      approved?: boolean;
      superseded?: boolean;
      jobId?: string;
    }
  | {
      id: string;
      role: 'assistant-note';
      text: string;
    }
  | {
      id: string;
      role: 'voice';
      script: string;
      audioUrl?: string;
      durationInSeconds: number;
      voicePreset?: MotionVoiceName;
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
      jobId?: string;
      artifact: ClaudeMotionArtifact;
      audioUrl?: string;
      waveformPeaks?: number[];
    }
  | {
      id: string;
      role: 'raw-facetalk';
      plan: RawFootageFaceTalkPlan;
      footageUrl?: string;
      footageName?: string;
    }
  | {
      id: string;
      role: 'job';
      jobId: string;
      prompt: string;
      aspectRatio: FacetalkAspectRatio;
      status: Exclude<MotionBackgroundJobStatus, 'completed'>;
      progressPct: number;
      stageMessage: string;
      errorMessage?: string;
      createdAt: number;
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
  const firstFaceTalk = messages.find((m) => m.role === 'raw-facetalk');
  if (firstFaceTalk && firstFaceTalk.role === 'raw-facetalk' && firstFaceTalk.plan?.title?.trim()) {
    return firstFaceTalk.plan.title.trim().slice(0, 48);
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

function sanitizeTransientMediaForStorage(sess: MotionChatSession): MotionChatSession {
  return {
    ...sess,
    messages: sess.messages.map((m) => {
      if (m.role === 'raw-facetalk' && typeof m.footageUrl === 'string' && m.footageUrl.startsWith('blob:')) {
        return { ...m, footageUrl: undefined };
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
    .slice(0, 20)
    .map(sanitizeTransientMediaForStorage);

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

export function isJobHydratedInSessions(sessions: MotionChatSession[], jobId: string): boolean {
  return sessions.some((s) =>
    s.messages.some((m) => m.role === 'claude-video' && m.jobId === jobId)
  );
}

/**
 * Updates live progress/status of an autonomous server-side job inside saved sessions.
 * If the job was started from another tab/device, creates the matching session automatically.
 */
export function upsertMotionJobStatusInSavedSessions(job: {
  id: string;
  sessionId: string;
  prompt: string;
  aspectRatio: FacetalkAspectRatio;
  status: Exclude<MotionBackgroundJobStatus, 'completed'>;
  progressPct: number;
  stageMessage: string;
  errorMessage?: string;
  createdAt?: string;
}): boolean {
  const sessions = loadSavedMotionSessions();
  if (isJobHydratedInSessions(sessions, job.id)) return false;

  const createdTs = job.createdAt ? Date.parse(job.createdAt) || Date.now() : Date.now();
  const existingIdx = sessions.findIndex((s) => s.id === job.sessionId);
  let changed = false;

  if (existingIdx >= 0) {
    const sess = sessions[existingIdx];
    const msgIdx = sess.messages.findIndex((m) => m.role === 'job' && m.jobId === job.id);
    if (msgIdx >= 0) {
      const prev = sess.messages[msgIdx];
      if (
        prev.role === 'job' &&
        (prev.status !== job.status ||
          prev.progressPct !== job.progressPct ||
          prev.stageMessage !== job.stageMessage ||
          prev.errorMessage !== job.errorMessage)
      ) {
        const nextMsgs = [...sess.messages];
        nextMsgs[msgIdx] = {
          ...prev,
          status: job.status,
          progressPct: job.progressPct,
          stageMessage: job.stageMessage,
          errorMessage: job.errorMessage,
        };
        sessions[existingIdx] = { ...sess, messages: nextMsgs };
        changed = true;
      }
    } else {
      const hasUserPrompt = sess.messages.some(
        (m) => m.role === 'user' && m.text.trim() === job.prompt.trim()
      );
      const nextMsgs: MotionChatItem[] = [
        ...sess.messages,
        ...(hasUserPrompt
          ? []
          : [{ id: `u-job-${job.id}`, role: 'user' as const, text: job.prompt }]),
        {
          id: `job-${job.id}`,
          role: 'job' as const,
          jobId: job.id,
          prompt: job.prompt,
          aspectRatio: job.aspectRatio,
          status: job.status,
          progressPct: job.progressPct,
          stageMessage: job.stageMessage,
          errorMessage: job.errorMessage,
          createdAt: createdTs,
        },
      ];
      sessions[existingIdx] = {
        ...sess,
        title:
          sess.title && sess.title !== 'New Motion Chat'
            ? sess.title
            : deriveMotionSessionTitle(nextMsgs),
        updatedAt: Math.max(sess.updatedAt, createdTs),
        messages: nextMsgs,
      };
      changed = true;
    }
  } else {
    const newMsgs: MotionChatItem[] = [
      { id: `u-job-${job.id}`, role: 'user', text: job.prompt },
      {
        id: `job-${job.id}`,
        role: 'job',
        jobId: job.id,
        prompt: job.prompt,
        aspectRatio: job.aspectRatio,
        status: job.status,
        progressPct: job.progressPct,
        stageMessage: job.stageMessage,
        errorMessage: job.errorMessage,
        createdAt: createdTs,
      },
    ];
    sessions.unshift({
      id: job.sessionId,
      title: deriveMotionSessionTitle(newMsgs),
      updatedAt: createdTs,
      messages: newMsgs,
    });
    changed = true;
  }

  if (changed) {
    saveMotionSessions(sessions);
  }
  return changed;
}

/**
 * Replaces the pending job placeholder with the completed ClaudeMotionArtifact + audio
 * in the exact Motion Chat session (creating the session if needed for cross-device sync).
 */
export function hydrateCompletedMotionJobIntoSavedSessions(params: {
  jobId: string;
  sessionId: string;
  prompt: string;
  artifact: ClaudeMotionArtifact;
  audioUrl?: string;
  waveformPeaks?: number[];
  completedAt?: string;
}): boolean {
  const sessions = loadSavedMotionSessions();
  if (isJobHydratedInSessions(sessions, params.jobId)) return false;

  const doneTs = params.completedAt ? Date.parse(params.completedAt) || Date.now() : Date.now();
  const completedItem: MotionChatItem = {
    id: `cvid-${params.jobId}`,
    role: 'claude-video',
    jobId: params.jobId,
    artifact: params.artifact,
    audioUrl: params.audioUrl,
    waveformPeaks: params.waveformPeaks,
  };

  const existingIdx = sessions.findIndex((s) => s.id === params.sessionId);
  if (existingIdx >= 0) {
    const sess = sessions[existingIdx];
    const jobIdx = sess.messages.findIndex((m) => m.role === 'job' && m.jobId === params.jobId);
    let nextMsgs: MotionChatItem[];
    if (jobIdx >= 0) {
      nextMsgs = [...sess.messages];
      nextMsgs[jobIdx] = completedItem;
    } else {
      const hasUserPrompt = sess.messages.some(
        (m) => m.role === 'user' && m.text.trim() === params.prompt.trim()
      );
      nextMsgs = [
        ...sess.messages,
        ...(hasUserPrompt
          ? []
          : [{ id: `u-job-${params.jobId}`, role: 'user' as const, text: params.prompt }]),
        completedItem,
      ];
    }
    sessions[existingIdx] = {
      ...sess,
      title:
        sess.title && sess.title !== 'New Motion Chat'
          ? sess.title
          : deriveMotionSessionTitle(nextMsgs),
      updatedAt: Math.max(sess.updatedAt, doneTs),
      messages: nextMsgs,
    };
  } else {
    const newMsgs: MotionChatItem[] = [
      { id: `u-job-${params.jobId}`, role: 'user', text: params.prompt },
      completedItem,
    ];
    sessions.unshift({
      id: params.sessionId,
      title: deriveMotionSessionTitle(newMsgs),
      updatedAt: doneTs,
      messages: newMsgs,
    });
  }

  saveMotionSessions(sessions);
  return true;
}

