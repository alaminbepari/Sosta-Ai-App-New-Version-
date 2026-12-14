import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { computeAudioWaveformPeaks } from '../lib/audioWaveform';
import {
  hydrateCompletedMotionJobIntoSavedSessions,
  isJobHydratedInSessions,
  loadSavedMotionSessions,
  upsertMotionJobStatusInSavedSessions,
} from '../lib/motionSessions';

export const MOTION_JOB_STARTED_EVENT = 'motion-job-started';

const ACTIVE_JOB_STATUSES = new Set([
  'queued',
  'planning',
  'voicing',
  'animating',
  'verifying',
]);

export interface MotionJobSyncState {
  activeJobCount: number;
  activeSessionIds: string[];
}

/**
 * Global background sync hook for Autonomous Motion Video jobs.
 * Runs at the workspace root so videos keep syncing & hydrating into the user's
 * exact Motion Chat session even when they switch chats, change tabs, lose internet,
 * or reopen the app after closing their phone.
 */
export function useMotionJobSync(enabled: boolean): MotionJobSyncState {
  const [state, setState] = useState<MotionJobSyncState>({
    activeJobCount: 0,
    activeSessionIds: [],
  });
  const hydratingRef = useRef<Set<string>>(new Set());
  const pollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const syncOnce = useCallback(async () => {
    if (!enabled || !mountedRef.current) return;
    try {
      const { jobs } = await api.listMotionVideoJobs(30);
      if (!mountedRef.current || !Array.isArray(jobs)) return;

      const activeJobs = jobs.filter((j) => ACTIVE_JOB_STATUSES.has(j.status));
      const activeSessionIds = Array.from(new Set(activeJobs.map((j) => j.sessionId)));

      setState({
        activeJobCount: activeJobs.length,
        activeSessionIds,
      });

      const currentSessions = loadSavedMotionSessions();

      // 1. Update live progress for active & failed jobs
      for (const job of jobs) {
        if (job.status !== 'completed') {
          upsertMotionJobStatusInSavedSessions({
            id: job.id,
            sessionId: job.sessionId,
            prompt: job.prompt,
            aspectRatio: job.aspectRatio,
            status: job.status,
            progressPct: job.progressPct,
            stageMessage: job.stageMessage,
            errorMessage: job.errorMessage,
            createdAt: job.createdAt,
          });
        }
      }

      // 2. Hydrate completed jobs that aren't yet in localStorage saved sessions
      const completedToHydrate = jobs.filter(
        (j) =>
          j.status === 'completed' &&
          j.hasResult &&
          !hydratingRef.current.has(j.id) &&
          !isJobHydratedInSessions(currentSessions, j.id)
      );

      for (const job of completedToHydrate) {
        hydratingRef.current.add(job.id);
        try {
          const { job: detail } = await api.getMotionVideoJob(job.id);
          if (!mountedRef.current) return;
          if (detail?.result?.artifact) {
            let waveformPeaks: number[] | undefined;
            if (detail.result.audioUrl) {
              try {
                waveformPeaks = await computeAudioWaveformPeaks(detail.result.audioUrl, 80);
              } catch {
                waveformPeaks = undefined;
              }
            }
            hydrateCompletedMotionJobIntoSavedSessions({
              jobId: detail.id,
              sessionId: detail.sessionId,
              prompt: detail.prompt,
              artifact: detail.result.artifact,
              audioUrl: detail.result.audioUrl,
              waveformPeaks,
              completedAt: detail.completedAt,
            });
          }
        } catch {
          // Will automatically retry on next sync pass / reconnect
        } finally {
          hydratingRef.current.delete(job.id);
        }
      }

      // Schedule next poll ONLY while jobs are still actively rendering
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (activeJobs.length > 0 && mountedRef.current) {
        pollTimerRef.current = window.setTimeout(() => {
          void syncOnce();
        }, 2800);
      }
    } catch {
      // Offline or transient network error — automatically retries when online/visible
    }
  }, [enabled]);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      setState({ activeJobCount: 0, activeSessionIds: [] });
      return;
    }

    void syncOnce();

    const onReconnect = () => {
      void syncOnce();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncOnce();
      }
    };
    const onJobStarted = () => {
      void syncOnce();
    };

    window.addEventListener('online', onReconnect);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener(MOTION_JOB_STARTED_EVENT, onJobStarted);

    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      window.removeEventListener('online', onReconnect);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener(MOTION_JOB_STARTED_EVENT, onJobStarted);
    };
  }, [enabled, syncOnce]);

  return state;
}
