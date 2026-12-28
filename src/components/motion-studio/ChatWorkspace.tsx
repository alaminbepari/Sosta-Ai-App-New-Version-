import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clapperboard,
  Cloud,
  Cpu,
  Film,
  Link2,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import type { FacetalkAspectRatio } from '../../../shared/facetalk';
import type {
  ClaudeMotionDirectorPlan,
  ClaudeMotionStyle,
} from '../../../shared/claudeMotionArtifact';
import { useAppVoiceEngine } from '../../hooks/useAppVoiceEngine';
import { MOTION_JOB_STARTED_EVENT } from '../../hooks/useMotionJobSync';
import { api, authFetch } from '../../lib/api';
import {
  getDynamicMotionSuggestions,
  recordMotionActivity,
} from '../../lib/dynamicPromptSuggestions';
import {
  MOTION_SESSIONS_UPDATED_EVENT,
  createEmptyMotionSession,
  deriveMotionSessionTitle,
  loadSavedMotionSessions,
  saveMotionSessions,
  type MotionChatItem,
  type MotionChatSession,
} from '../../lib/motionSessions';
import { ClaudeMotionPlayer } from './ClaudeMotionPlayer';
import { MotionStylePicker } from './MotionStylePicker';
import { RawFootageFaceTalkCard } from './RawFootageFaceTalkCard';
import { RemotionVideoCard } from './RemotionVideoCard';
import { StoryBlueprintCard } from './StoryBlueprintCard';
import { VoiceCard } from './VoiceCard';

export interface AdminMotionModelOption {
  id: string;
  name: string;
}

export type MotionNavigationRequest =
  | { mode: 'new'; nonce: number }
  | { mode: 'open'; sessionId: string; nonce: number };

export interface ChatWorkspaceProps {
  onBack?: () => void;
  adminModels?: AdminMotionModelOption[];
  duoStoryModels?: AdminMotionModelOption[];
  duoAnimationModels?: AdminMotionModelOption[];
  defaultStoryModelId?: string;
  defaultAnimationModelId?: string;
  voiceoverEnabled?: boolean;
  motionRequest?: MotionNavigationRequest;
  onActiveSessionChange?: (sessionId: string | null) => void;
}

interface AttachedRawFootage {
  url: string;
  name: string;
  durationSec: number;
  width: number;
  height: number;
}

const RATIOS: FacetalkAspectRatio[] = ['9:16', '16:9', '1:1'];
const MAX_RAW_FOOTAGE_BYTES = 500 * 1024 * 1024; // 500MB safe local browser compositing cap

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  adminModels,
  duoStoryModels,
  duoAnimationModels,
  defaultStoryModelId,
  defaultAnimationModelId,
  voiceoverEnabled = true,
  motionRequest,
  onActiveSessionChange,
}) => {
  const { generateVoice, isGenerating: voiceLoading } = useAppVoiceEngine();
  const [inputText, setInputText] = useState('');

  // Duo Switch: Auto + Admin-enabled models for Story & Script (GPT) + Animation & Motion (Claude)
  const resolvedStoryModels = useMemo<AdminMotionModelOption[]>(() => {
    const base =
      duoStoryModels && duoStoryModels.length > 0
        ? duoStoryModels
        : adminModels && adminModels.length > 0
        ? adminModels
        : [];
    const deduped = base.filter((m) => m.id !== 'auto');
    return [{ id: 'auto', name: 'Auto' }, ...deduped];
  }, [duoStoryModels, adminModels]);

  const resolvedAnimationModels = useMemo<AdminMotionModelOption[]>(() => {
    const base =
      duoAnimationModels && duoAnimationModels.length > 0
        ? duoAnimationModels
        : adminModels && adminModels.length > 0
        ? adminModels
        : [];
    const deduped = base.filter((m) => m.id !== 'auto');
    return [{ id: 'auto', name: 'Auto' }, ...deduped];
  }, [duoAnimationModels, adminModels]);

  const [selectedStoryModelId, setSelectedStoryModelId] = useState<string>(
    () => defaultStoryModelId || 'auto'
  );
  const [selectedAnimationModelId, setSelectedAnimationModelId] = useState<string>(
    () => defaultAnimationModelId || 'auto'
  );
  const [duoPickerOpen, setDuoPickerOpen] = useState(false);
  const [stoppingJobId, setStoppingJobId] = useState<string | null>(null);

  const [aspectRatio, setAspectRatio] = useState<FacetalkAspectRatio>('9:16');
  const [selectedStyle, setSelectedStyle] = useState<ClaudeMotionStyle>('auto');
  const [composerMode, setComposerMode] = useState<'motion' | 'voice' | 'headtalk'>('motion');
  const [suggestionSeed, setSuggestionSeed] = useState(0);
  const [referenceUrl, setReferenceUrl] = useState('');
  const [showRefInput, setShowRefInput] = useState(false);
  const [forceNewTopic, setForceNewTopic] = useState(false);
  const [attachedFootage, setAttachedFootage] = useState<AttachedRawFootage | null>(null);
  const footageInputRef = useRef<HTMLInputElement | null>(null);

  // Initialize sessions:
  // - If opened by clicking a saved Motion Chat in Chats history -> open that exact session
  // - Otherwise (opened via "AI Motion Video Studio" nav) -> start a fresh empty Motion Chat
  const initialSessionState = useMemo(() => {
    const saved = loadSavedMotionSessions();
    if (
      motionRequest?.mode === 'open' &&
      saved.some((s) => s.id === motionRequest.sessionId)
    ) {
      return { sessions: saved, activeId: motionRequest.sessionId };
    }
    const fresh = createEmptyMotionSession();
    return { sessions: [fresh, ...saved], activeId: fresh.id };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [sessions, setSessions] = useState<MotionChatSession[]>(initialSessionState.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionState.activeId);
  const lastHandledNonceRef = useRef<number>(motionRequest?.nonce ?? 0);
  const isInternalSaveRef = useRef(false);
  const skipNextPersistRef = useRef(false);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = activeSession?.messages || [];

  useEffect(() => {
    if (!onActiveSessionChange) return;
    if (activeSession && activeSession.messages.length > 0) {
      onActiveSessionChange(activeSession.id);
    } else {
      onActiveSessionChange(null);
    }
  }, [activeSession, onActiveSessionChange]);

  const startFreshMotionChat = () => {
    setSessions((prev) => {
      const nonEmpty = prev.filter((s) => s.messages.length > 0);
      const fresh = createEmptyMotionSession();
      setActiveSessionId(fresh.id);
      return [fresh, ...nonEmpty];
    });
    setInputText('');
    setAttachedFootage(null);
    setForceNewTopic(false);
    setErrorMsg(null);
    setStatusStep(null);
  };

  useEffect(() => {
    if (!motionRequest || motionRequest.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = motionRequest.nonce;

    if (motionRequest.mode === 'open') {
      const latestSaved = loadSavedMotionSessions();
      setSessions((prev) => {
        const mergedMap = new Map<string, MotionChatSession>();
        for (const s of latestSaved) mergedMap.set(s.id, s);
        for (const s of prev) {
          if (s.messages.length > 0 && !mergedMap.has(s.id)) {
            mergedMap.set(s.id, s);
          }
        }
        const merged = Array.from(mergedMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        return merged.length > 0 ? merged : [createEmptyMotionSession()];
      });
      setActiveSessionId(motionRequest.sessionId);
      setErrorMsg(null);
      setStatusStep(null);
      return;
    }

    startFreshMotionChat();
  }, [motionRequest]);

  useEffect(() => {
    const onOpenSession = (e: Event) => {
      const sessId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (sessId) {
        setActiveSessionId(sessId);
        setErrorMsg(null);
        setStatusStep(null);
      }
    };
    const onNewMotionChat = () => {
      startFreshMotionChat();
    };
    const onExternalStorageSync = () => {
      if (isInternalSaveRef.current) return;
      const latestSaved = loadSavedMotionSessions();
      skipNextPersistRef.current = true;
      setSessions((prev) => {
        const activeDraft = prev.find((s) => s.id === activeSessionId && s.messages.length === 0);
        if (activeDraft) {
          return [activeDraft, ...latestSaved];
        }
        if (latestSaved.length === 0) {
          const fresh = createEmptyMotionSession();
          setActiveSessionId(fresh.id);
          return [fresh];
        }
        if (!latestSaved.some((s) => s.id === activeSessionId)) {
          const fresh = createEmptyMotionSession();
          setActiveSessionId(fresh.id);
          return [fresh, ...latestSaved];
        }
        return latestSaved;
      });
    };
    window.addEventListener('open-motion-session', onOpenSession);
    window.addEventListener('new-motion-chat', onNewMotionChat);
    window.addEventListener(MOTION_SESSIONS_UPDATED_EVENT, onExternalStorageSync);
    return () => {
      window.removeEventListener('open-motion-session', onOpenSession);
      window.removeEventListener('new-motion-chat', onNewMotionChat);
      window.removeEventListener(MOTION_SESSIONS_UPDATED_EVENT, onExternalStorageSync);
    };
  }, [activeSessionId]);

  const updateSessionMessages = (
    targetSessionId: string,
    updater: MotionChatItem[] | ((prev: MotionChatItem[]) => MotionChatItem[])
  ) => {
    setSessions((prevSessions) => {
      const exists = prevSessions.some((s) => s.id === targetSessionId);
      const baseList = exists
        ? prevSessions
        : [
            {
              id: targetSessionId,
              title: 'New Motion Chat',
              updatedAt: Date.now(),
              messages: [],
            },
            ...prevSessions,
          ];

      return baseList.map((sess) => {
        if (sess.id !== targetSessionId) return sess;
        const nextMsgs = typeof updater === 'function' ? updater(sess.messages) : updater;
        const nextTitle =
          sess.title && sess.title !== 'New Motion Chat'
            ? sess.title
            : deriveMotionSessionTitle(nextMsgs, sess.title);
        return {
          ...sess,
          title: nextTitle,
          updatedAt: Date.now(),
          messages: nextMsgs,
        };
      });
    });
  };

  const setMessages = (
    updater: MotionChatItem[] | ((prev: MotionChatItem[]) => MotionChatItem[])
  ) => {
    const targetId = activeSession?.id || activeSessionId;
    if (!targetId) return;
    updateSessionMessages(targetId, updater);
  };

  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [creatingVideoId, setCreatingVideoId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    const hasNonEmpty = sessions.some((s) => s.messages.length > 0);
    if (!hasNonEmpty) return;
    isInternalSaveRef.current = true;
    saveMotionSessions(sessions);
    queueMicrotask(() => {
      isInternalSaveRef.current = false;
    });
  }, [sessions]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setDuoPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Sync defaults when config loads
  useEffect(() => {
    if (!resolvedStoryModels.some((m) => m.id === selectedStoryModelId)) {
      setSelectedStoryModelId(defaultStoryModelId || resolvedStoryModels[0]?.id || 'auto');
    }
  }, [resolvedStoryModels, selectedStoryModelId, defaultStoryModelId]);

  useEffect(() => {
    if (!resolvedAnimationModels.some((m) => m.id === selectedAnimationModelId)) {
      setSelectedAnimationModelId(
        defaultAnimationModelId || resolvedAnimationModels[0]?.id || 'auto'
      );
    }
  }, [resolvedAnimationModels, selectedAnimationModelId, defaultAnimationModelId]);

  const activeStoryModel = useMemo(
    () =>
      resolvedStoryModels.find((m) => m.id === selectedStoryModelId) || resolvedStoryModels[0],
    [resolvedStoryModels, selectedStoryModelId]
  );

  const activeAnimationModel = useMemo(
    () =>
      resolvedAnimationModels.find((m) => m.id === selectedAnimationModelId) ||
      resolvedAnimationModels[0],
    [resolvedAnimationModels, selectedAnimationModelId]
  );

  const scrollToBottom = () => {
    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleSelectRawFootage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please upload a valid video file (MP4, WebM, or MOV).');
      return;
    }
    if (file.size > MAX_RAW_FOOTAGE_BYTES) {
      setErrorMsg('Raw footage file is too large (max 500MB for smooth browser MP4 export).');
      return;
    }

    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) && probe.duration > 1 ? probe.duration : 12;
      const vw = probe.videoWidth || 720;
      const vh = probe.videoHeight || 1280;
      const detectedRatio: FacetalkAspectRatio =
        vh > vw * 1.15 ? '9:16' : vw > vh * 1.15 ? '16:9' : '1:1';
      setAspectRatio(detectedRatio);
      setAttachedFootage({
        url,
        name: file.name,
        durationSec: Math.min(600, Math.max(2, dur)),
        width: vw,
        height: vh,
      });
      setComposerMode('headtalk');
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      setErrorMsg('Unable to read the selected video clip. Try MP4 or WebM format.');
    };
    probe.src = url;
  };

  const handleCreateRawFootageFaceTalk = async () => {
    if (!attachedFootage || creatingVideoId || statusStep) return;
    setErrorMsg(null);
    const prompt = inputText.trim();
    const clip = attachedFootage;
    const targetSessionId = activeSession?.id || activeSessionId;

    updateSessionMessages(targetSessionId, (prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        text: prompt
          ? `[Raw Footage: ${clip.name}] ${prompt}`
          : `[Raw Footage: ${clip.name}] Create Head Talk clip with kinetic captions & zooms`,
      },
    ]);
    setInputText('');
    setAttachedFootage(null);
    setCreatingVideoId('raw-facetalk');
    scrollToBottom();

    try {
      setStatusStep('Duo AI is writing kinetic captions & Remotion Head Talk overlays...');
      const res = await api.planRawFootageFaceTalk({
        prompt: prompt || `Head Talk video from ${clip.name}`,
        durationInSeconds: clip.durationSec,
        aspectRatio,
        storyModelId: selectedStoryModelId,
        animationModelId: selectedAnimationModelId,
      });

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `rft-${Date.now()}`,
          role: 'raw-facetalk',
          plan: res.plan,
          footageUrl: clip.url,
          footageName: clip.name,
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build Head Talk video.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  const handleGenerateVoice = async () => {
    const prompt = inputText.trim();
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    recordMotionActivity(prompt);
    setErrorMsg(null);

    const targetSessionId = activeSession?.id || activeSessionId;
    const userMsgId = `u-${Date.now()}`;
    updateSessionMessages(targetSessionId, (prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: prompt },
    ]);
    setInputText('');
    scrollToBottom();

    try {
      setStatusStep('Writing voiceover script with Duo AI...');
      const scriptRes = await api.writeMotionVoiceoverScript({
        prompt,
        modelId: selectedStoryModelId,
        videoType: 'auto',
      });

      setStatusStep('Generating studio voiceover...');
      const voiceRes = await generateVoice(scriptRes.voiceoverScript);

      const voiceMsg: MotionChatItem = {
        id: `v-${Date.now()}`,
        role: 'voice',
        script: scriptRes.voiceoverScript,
        audioUrl: voiceRes.audioUrl,
        durationInSeconds: voiceRes.durationInSeconds,
        resolvedEmotion: voiceRes.resolvedEmotion,
        waveformPeaks: voiceRes.waveformPeaks,
      };
      updateSessionMessages(targetSessionId, (prev) => [...prev, voiceMsg]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate voice.');
    } finally {
      setStatusStep(null);
    }
  };

  const handleGenerateCartoonStory = async () => {
    const prompt = inputText.trim();
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    recordMotionActivity(prompt);
    setErrorMsg(null);

    const targetSessionId = activeSession?.id || activeSessionId;
    const userMsgId = `u-${Date.now()}`;
    updateSessionMessages(targetSessionId, (prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: `🎬 Cartoon Story: ${prompt}` },
    ]);
    setInputText('');
    scrollToBottom();

    try {
      setStatusStep('Directing multi-character Cartoon Story...');
      const res = await authFetch('/api/motion-video/cartoon-story', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          aspectRatio,
          durationInSeconds: 16,
          modelId: selectedAnimationModelId,
        }),
      });
      const data = (await res.json()) as {
        plan?: import('../../../shared/facetalk').FacetalkAnimationPlan;
        voiceoverScript?: string;
        error?: string;
      };
      if (!res.ok || !data.plan) {
        throw new Error(data.error || 'Failed to create cartoon story.');
      }

      let audioUrl: string | undefined;
      let waveformPeaks: number[] | undefined;
      if (voiceoverEnabled && data.voiceoverScript) {
        try {
          setStatusStep('Recording character dialogue voiceover...');
          const v = await generateVoice(data.voiceoverScript);
          audioUrl = v.audioUrl;
          waveformPeaks = v.waveformPeaks;
        } catch {
          // Proceed with silent cartoon + SFX/BGM if TTS unavailable
        }
      }

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `cartoon-${Date.now()}`,
          role: 'video',
          plan: data.plan!,
          audioUrl,
          waveformPeaks,
          modelUsed: 'Remotion Cartoon Director',
        },
      ]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate cartoon story.');
    } finally {
      setStatusStep(null);
      scrollToBottom();
    }
  };

  const handleAnimateFromVoice = async (voiceCardId: string) => {
    const card = messages.find((m) => m.id === voiceCardId && m.role === 'voice');
    if (!card || card.role !== 'voice') return;
    const targetSessionId = activeSession?.id || activeSessionId;
    setCreatingVideoId(voiceCardId);
    setErrorMsg(null);
    try {
      setStatusStep('Duo AI is creating custom motion animation...');
      const res = await api.generateClaudeMotionArtifact({
        script: card.script,
        durationInSeconds: card.durationInSeconds,
        aspectRatio,
        style: selectedStyle,
        modelId: selectedAnimationModelId,
      });
      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `cvid-${Date.now()}`,
          role: 'claude-video',
          artifact: res.artifact,
          audioUrl: card.audioUrl,
          waveformPeaks: card.waveformPeaks,
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create motion video.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  const handleRetryMotionJob = async (jobId: string) => {
    setErrorMsg(null);
    try {
      const { job } = await api.retryMotionVideoJob(jobId);
      setSessions((prev) =>
        prev.map((sess) => ({
          ...sess,
          messages: sess.messages.map((m) =>
            m.role === 'job' && m.jobId === jobId
              ? {
                  ...m,
                  status: job.status === 'completed' ? 'verifying' : job.status,
                  progressPct: job.progressPct,
                  stageMessage: job.stageMessage,
                  errorMessage: undefined,
                }
              : m
          ),
        }))
      );
      window.dispatchEvent(new CustomEvent(MOTION_JOB_STARTED_EVENT));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to retry video job.');
    }
  };

  const activeSessionJob = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        m.role === 'job' &&
        m.status !== 'failed' &&
        m.status !== 'canceled'
      ) {
        return m;
      }
    }
    return null;
  }, [messages]);

  const handleStopActiveVideo = async () => {
    if (!activeSessionJob || stoppingJobId) return;
    const jobId = activeSessionJob.jobId;
    setStoppingJobId(jobId);
    setErrorMsg(null);
    try {
      const { job } = await api.cancelMotionVideoJob(jobId);
      setSessions((prev) =>
        prev.map((sess) => ({
          ...sess,
          messages: sess.messages.map((m) =>
            m.role === 'job' && m.jobId === jobId
              ? {
                  ...m,
                  status: 'canceled' as const,
                  stageMessage: job.stageMessage || 'Generation stopped by user.',
                  errorMessage: undefined,
                }
              : m
          ),
        }))
      );
      window.dispatchEvent(new CustomEvent(MOTION_JOB_STARTED_EVENT));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to stop video generation.');
    } finally {
      setStoppingJobId(null);
    }
  };

  const handleDirectCreateVideo = async () => {
    if (attachedFootage) {
      await handleCreateRawFootageFaceTalk();
      return;
    }

    const refUrl = referenceUrl.trim() || undefined;
    const rawPrompt = inputText.trim();
    const prompt = rawPrompt || (refUrl ? `Create a motion video matching the style and topic of this reference video: ${refUrl}` : '');
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    if (rawPrompt) recordMotionActivity(rawPrompt);
    setErrorMsg(null);

    const targetSessionId = activeSession?.id || activeSessionId;
    const prevClaudeVideos = messages.filter((m) => m.role === 'claude-video');
    const lastVideo = prevClaudeVideos[prevClaudeVideos.length - 1];
    const styleTag = selectedStyle !== 'auto' ? `[Style: ${selectedStyle}]` : '';
    const continuityContext = [
      styleTag,
      lastVideo && lastVideo.role === 'claude-video'
        ? `(Context: This is video #${prevClaudeVideos.length + 1} in the same chat after "${lastVideo.artifact.title}".)`
        : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;

    setCreatingVideoId('direct');
    setForceNewTopic(false);
    try {
      const { job } = await api.startMotionVideoJob({
        sessionId: targetSessionId,
        prompt,
        aspectRatio,
        storyModelId: selectedStoryModelId,
        animationModelId: selectedAnimationModelId,
        continuityContext,
        referenceUrl: refUrl,
      });

      const userMsgId = `u-job-${job.id}`;
      const displayUserText = refUrl && rawPrompt ? `${rawPrompt}\nRef: ${refUrl}` : prompt;
      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        { id: userMsgId, role: 'user', text: displayUserText },
        {
          id: `job-${job.id}`,
          role: 'job',
          jobId: job.id,
          prompt,
          aspectRatio,
          status: job.status === 'completed' ? 'verifying' : job.status,
          progressPct: job.progressPct,
          stageMessage: job.stageMessage,
          createdAt: Date.now(),
        },
      ]);

      setInputText('');
      setReferenceUrl('');
      setShowRefInput(false);
      scrollToBottom();
      // Immediately notify global background sync hook so it tracks progress even if user switches chats or leaves
      window.dispatchEvent(new CustomEvent(MOTION_JOB_STARTED_EVENT));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start autonomous video job.');
    } finally {
      setCreatingVideoId(null);
    }
  };

  const activePendingDraft = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'job' || m.role === 'claude-video' || m.role === 'video') {
        return null;
      }
      if (m.role === 'story-draft' && !m.approved && !m.superseded) {
        return m;
      }
    }
    return null;
  }, [messages]);

  const latestClaudeVideo = useMemo(() => {
    if (activeSessionJob || activePendingDraft) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'claude-video') return m;
      if (m.role === 'story-draft' && !m.approved && !m.superseded) return null;
    }
    return null;
  }, [messages, activeSessionJob, activePendingDraft]);

  const handlePlanStoryFirst = async () => {
    if (attachedFootage) {
      await handleCreateRawFootageFaceTalk();
      return;
    }
    const refUrl = referenceUrl.trim() || undefined;
    const rawPrompt = inputText.trim();
    const prompt =
      rawPrompt ||
      (refUrl
        ? `Create a motion video matching the style and topic of this reference video: ${refUrl}`
        : '');
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    if (rawPrompt) recordMotionActivity(rawPrompt);
    setErrorMsg(null);
    setForceNewTopic(false);

    const targetSessionId = activeSession?.id || activeSessionId;
    const displayUserText = refUrl && rawPrompt ? `${rawPrompt}\nRef: ${refUrl}` : prompt;
    updateSessionMessages(targetSessionId, (prev) => [
      ...prev,
      { id: `u-plan-${Date.now()}`, role: 'user', text: displayUserText },
    ]);
    setInputText('');
    setReferenceUrl('');
    setShowRefInput(false);
    scrollToBottom();

    setCreatingVideoId('planning');
    setStatusStep('Writing Story & Voiceover Script for your approval...');
    try {
      const res = await api.planClaudeMotionWithGPT({
        prompt,
        aspectRatio,
        style: selectedStyle,
        referenceUrl: refUrl,
        modelId: selectedStoryModelId,
      });

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `draft-${Date.now()}`,
          role: 'story-draft',
          prompt,
          aspectRatio,
          style: selectedStyle,
          referenceUrl: refUrl,
          plan: res.plan,
          gptModelUsed: res.gptModelUsed,
          approved: false,
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to write story & script plan.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  const handleApproveStoryDraft = async (
    draftId: string,
    approvedPlan: ClaudeMotionDirectorPlan
  ) => {
    const draft = messages.find((m) => m.id === draftId && m.role === 'story-draft');
    if (!draft || draft.role !== 'story-draft' || creatingVideoId || statusStep) return;
    setErrorMsg(null);
    setForceNewTopic(false);

    const targetSessionId = activeSession?.id || activeSessionId;
    const prevClaudeVideos = messages.filter((m) => m.role === 'claude-video');
    const lastVideo = prevClaudeVideos[prevClaudeVideos.length - 1];
    const styleTag = draft.style !== 'auto' ? `[Style: ${draft.style}]` : '';
    const continuityContext =
      [
        styleTag,
        lastVideo && lastVideo.role === 'claude-video'
          ? `(Context: This is video #${prevClaudeVideos.length + 1} in the same chat after "${lastVideo.artifact.title}".)`
          : '',
      ]
        .filter(Boolean)
        .join(' ') || undefined;

    setCreatingVideoId(draftId);
    try {
      const { job } = await api.startMotionVideoJob({
        sessionId: targetSessionId,
        prompt: draft.prompt,
        aspectRatio: draft.aspectRatio,
        storyModelId: selectedStoryModelId,
        animationModelId: selectedAnimationModelId,
        continuityContext,
        referenceUrl: draft.referenceUrl,
        approvedPlan,
      });

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev.map((m) =>
          m.id === draftId && m.role === 'story-draft'
            ? { ...m, approved: true, plan: approvedPlan, jobId: job.id }
            : m
        ),
        {
          id: `job-${job.id}`,
          role: 'job',
          jobId: job.id,
          prompt: draft.prompt,
          aspectRatio: draft.aspectRatio,
          status: job.status === 'completed' ? 'verifying' : job.status,
          progressPct: job.progressPct,
          stageMessage: job.stageMessage,
          createdAt: Date.now(),
        },
      ]);

      scrollToBottom();
      window.dispatchEvent(new CustomEvent(MOTION_JOB_STARTED_EVENT));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to start video generation from script.'
      );
    } finally {
      setCreatingVideoId(null);
    }
  };

  const handleReviseStoryDraft = async (
    draftId: string,
    instruction: string,
    editedPlan: ClaudeMotionDirectorPlan
  ) => {
    const cleanInstr = instruction.trim();
    if (!cleanInstr || voiceLoading || creatingVideoId || statusStep) return;
    const draft = messages.find((m) => m.id === draftId && m.role === 'story-draft');
    if (!draft || draft.role !== 'story-draft') return;

    if (
      /^(ok|okay|yes|haan|hae|approve|approved|start|banao|make it|shuru koro|generate)$/i.test(
        cleanInstr
      )
    ) {
      await handleApproveStoryDraft(draftId, editedPlan);
      return;
    }

    setErrorMsg(null);
    const targetSessionId = activeSession?.id || activeSessionId;
    updateSessionMessages(targetSessionId, (prev) => [
      ...prev.map((m) =>
        m.id === draftId && m.role === 'story-draft'
          ? { ...m, superseded: true, plan: editedPlan }
          : m
      ),
      { id: `u-rev-${Date.now()}`, role: 'user', text: cleanInstr },
    ]);
    setInputText('');
    scrollToBottom();

    setCreatingVideoId(draftId);
    setStatusStep('Updating Story & Voiceover Script...');
    try {
      const revisionPrompt = [
        `Original Video Topic: ${draft.prompt}`,
        `Current Title: ${editedPlan.title}`,
        `Current Voiceover Script:\n${editedPlan.voiceoverScript}`,
        `Current Scenes:\n${editedPlan.scenes
          .map((s, idx) => `${idx + 1}. ${s.title}: ${s.visualBeat || s.caption}`)
          .join('\n')}`,
        `Requested Revision: ${cleanInstr}`,
        `Apply the requested changes cleanly and return the updated Story & Voiceover Script plan.`,
      ].join('\n\n');

      const res = await api.planClaudeMotionWithGPT({
        prompt: revisionPrompt,
        aspectRatio: draft.aspectRatio,
        style: draft.style,
        referenceUrl: draft.referenceUrl,
        modelId: selectedStoryModelId,
      });

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `draft-${Date.now()}`,
          role: 'story-draft',
          prompt: draft.prompt,
          aspectRatio: draft.aspectRatio,
          style: draft.style,
          referenceUrl: draft.referenceUrl,
          plan: res.plan,
          gptModelUsed: res.gptModelUsed,
          approved: false,
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revise story draft.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  const handleEditLatestVideoFromChat = async (instruction: string) => {
    const cleanInstr = instruction.trim();
    if (
      !cleanInstr ||
      !latestClaudeVideo ||
      latestClaudeVideo.role !== 'claude-video' ||
      voiceLoading ||
      creatingVideoId ||
      statusStep
    ) {
      return;
    }
    setErrorMsg(null);
    const targetSessionId = activeSession?.id || activeSessionId;
    const baseArtifact = latestClaudeVideo.artifact;

    updateSessionMessages(targetSessionId, (prev) => [
      ...prev,
      { id: `u-vedit-${Date.now()}`, role: 'user', text: cleanInstr },
    ]);
    setInputText('');
    scrollToBottom();

    setCreatingVideoId(latestClaudeVideo.id);
    try {
      const wantsVoiceOrScriptChange =
        /\b(voice|script|audio|narration|dialogue|speech|kotha|bolbe|bolte|lekh|caption|subtitle|bangla|english|hindi|story)\b/i.test(
          cleanInstr
        );

      let nextScript: string | undefined;
      let nextDuration = baseArtifact.durationInSeconds;
      let nextAudioUrl = latestClaudeVideo.audioUrl;
      let nextWaveformPeaks = latestClaudeVideo.waveformPeaks;

      if (wantsVoiceOrScriptChange) {
        setStatusStep('Updating script & regenerating voiceover...');
        const scriptPrompt = `Update this motion video voiceover script based on user instruction.\n\nCurrent Script:\n${baseArtifact.script}\n\nUser Change Request: ${cleanInstr}\n\nKeep the same natural tone and return ONLY the updated voiceover script.`;
        const scriptOut = await api.writeMotionVoiceoverScript({
          prompt: scriptPrompt,
          modelId: selectedStoryModelId,
          videoType: 'auto',
        });
        const candidateScript = (scriptOut.voiceoverScript || '').trim();
        if (candidateScript && candidateScript !== baseArtifact.script.trim()) {
          nextScript = candidateScript;
          if (voiceoverEnabled) {
            try {
              const voiceRes = await generateVoice(candidateScript, 'Kore');
              nextAudioUrl = voiceRes.audioUrl;
              nextWaveformPeaks = voiceRes.waveformPeaks;
              if (Number.isFinite(voiceRes.durationInSeconds) && voiceRes.durationInSeconds >= 3) {
                nextDuration = voiceRes.durationInSeconds;
              }
            } catch {
              // Proceed with visual & subtitle sync if voice TTS fails temporarily
            }
          }
        }
      }

      setStatusStep('Claude is applying your edit to the motion video...');
      const editRes = await api.editClaudeMotionArtifact({
        currentArtifact: baseArtifact,
        editInstruction: cleanInstr,
        updatedScript: nextScript,
        updatedDurationInSeconds: nextScript ? nextDuration : undefined,
        modelId: selectedAnimationModelId,
      });

      updateSessionMessages(targetSessionId, (prev) => [
        ...prev,
        {
          id: `cvid-edit-${Date.now()}`,
          role: 'claude-video',
          artifact: editRes.artifact,
          audioUrl: nextAudioUrl,
          waveformPeaks: nextWaveformPeaks,
        },
        {
          id: `note-${Date.now()}`,
          role: 'assistant-note',
          text: nextScript
            ? 'Video ar voiceover dutoi update hoye geche! Chaile upor-er Download MP4 button theke save korte paro, ba aro change bolo.'
            : 'Video design update hoye geche! Aro kichu bodlate chaile likho, othoba Download MP4 button theke download kore nao.',
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to edit motion video.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  const handleMotionComposerSubmit = async () => {
    if (attachedFootage) {
      await handleCreateRawFootageFaceTalk();
      return;
    }
    const raw = inputText.trim();
    if (activePendingDraft && !forceNewTopic && raw) {
      await handleReviseStoryDraft(activePendingDraft.id, raw, activePendingDraft.plan);
      return;
    }
    if (latestClaudeVideo && !forceNewTopic && raw) {
      await handleEditLatestVideoFromChat(raw);
      return;
    }
    await handlePlanStoryFirst();
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-white dark:bg-[#171717] text-[#0D0D0D] dark:text-neutral-100">
      <input
        ref={footageInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={handleSelectRawFootage}
      />

      {/* Centered Single-Screen Chat Stream */}
      <main className="flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {messages.length === 0 && (
            <div className="py-10 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] mx-auto flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-amber-500" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold">
                  Duo AI Motion Video &amp; Head Talk Studio
                </h2>
                <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                  Type a story idea for Duo AI animation, or upload your own raw footage to create
                  a Head Talk Clip with kinetic captions, dynamic zooms, and MP4 export.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 max-w-xl mx-auto pt-1">
                {getDynamicMotionSuggestions(
                  sessions.map((s) => s.title).filter(Boolean),
                  suggestionSeed
                ).map((ex, i) => (
                  <button
                    key={`${suggestionSeed}-${i}`}
                    type="button"
                    onClick={() => setInputText(ex.text)}
                    className="text-left px-3.5 py-2.5 rounded-xl bg-[#FAFAFA] dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#262626] border border-[#E5E5E5] dark:border-[#2e2e2e] text-[13px] text-[#262626] dark:text-neutral-300 transition flex items-center justify-between gap-2.5"
                  >
                    <span className="leading-snug">“{ex.text}”</span>
                    <span className="shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300">
                      {ex.badge}
                    </span>
                  </button>
                ))}
                <div className="flex justify-center pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSuggestionSeed((s) => s + 1)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5 transition"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>New story ideas</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {messages.map((item) => {
            if (item.role === 'user') {
              return (
                <div key={item.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#F3F3F3] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-4 py-2.5 text-sm">
                    {item.text}
                  </div>
                </div>
              );
            }

            if (item.role === 'assistant-note') {
              return (
                <div key={item.id} className="max-w-xl">
                  <p className="text-[13px] leading-relaxed text-[#3D3D3D] dark:text-neutral-300 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] px-1">
                    {item.text}
                  </p>
                </div>
              );
            }

            if (item.role === 'story-draft') {
              return (
                <div key={item.id} className="max-w-xl">
                  <StoryBlueprintCard
                    plan={item.plan}
                    aspectRatio={item.aspectRatio}
                    style={item.style}
                    gptModelUsed={item.gptModelUsed}
                    approved={item.approved}
                    superseded={item.superseded}
                    isBusy={
                      Boolean(creatingVideoId) ||
                      Boolean(statusStep) ||
                      Boolean(activeSessionJob)
                    }
                    onApproveAndGenerate={(editedPlan) =>
                      void handleApproveStoryDraft(item.id, editedPlan)
                    }
                    onReviseDraft={(instr, editedPlan) =>
                      void handleReviseStoryDraft(item.id, instr, editedPlan)
                    }
                  />
                </div>
              );
            }

            if (item.role === 'job') {
              const isFailed = item.status === 'failed';
              const isCanceled = item.status === 'canceled';
              const isStopped = isFailed || isCanceled;
              const pct = Math.max(5, Math.min(99, item.progressPct || 10));
              const activeStepIdx = pct < 30 ? 0 : pct < 55 ? 1 : pct < 88 ? 2 : 3;
              const pipelineSteps = ['Story', 'Voice', 'Motion', 'Render'];

              return (
                <div key={item.id} className="max-w-xl">
                  <div
                    data-testid="motion-autonomous-job-card"
                    className={`relative overflow-hidden rounded-2xl border p-4 space-y-3.5 transition-all ${
                      isFailed
                        ? 'bg-rose-500/5 border-rose-500/30'
                        : isCanceled
                        ? 'bg-[#FAFAFA] dark:bg-[#212121] border-[#E5E5E5] dark:border-[#2e2e2e]'
                        : 'bg-gradient-to-br from-amber-500/[0.06] via-white to-orange-500/[0.05] dark:from-amber-500/[0.09] dark:via-[#1C1C20] dark:to-orange-500/[0.07] border-amber-500/25 dark:border-amber-500/30 shadow-sm'
                    }`}
                  >
                    {!isStopped && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-12 -right-12 w-36 h-36 rounded-full bg-amber-500/15 blur-2xl animate-pulse"
                      />
                    )}

                    <div className="relative flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {isFailed ? (
                          <div className="w-9 h-9 rounded-xl bg-rose-500/15 flex items-center justify-center shrink-0">
                            <AlertCircle className="w-4 h-4 text-rose-500" />
                          </div>
                        ) : isCanceled ? (
                          <div className="w-9 h-9 rounded-xl bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                            <Square className="w-3.5 h-3.5 text-[#6B6B6B] dark:text-neutral-400" />
                          </div>
                        ) : (
                          <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/20 border border-amber-500/30 flex items-center justify-center shrink-0">
                            <span className="absolute inset-0 rounded-xl border border-amber-400/40 animate-ping opacity-30" />
                            <div className="flex items-end gap-[2px] h-3.5">
                              <span className="w-[2.5px] rounded-full bg-amber-500 animate-[bounce_0.9s_infinite_0ms] h-2" />
                              <span className="w-[2.5px] rounded-full bg-orange-500 animate-[bounce_0.9s_infinite_180ms] h-3.5" />
                              <span className="w-[2.5px] rounded-full bg-amber-500 animate-[bounce_0.9s_infinite_360ms] h-2.5" />
                            </div>
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                            {isFailed
                              ? 'Autonomous Video Paused'
                              : isCanceled
                              ? 'Video Generation Stopped'
                              : 'Autonomous Duo AI Agent Rendering'}
                          </p>
                          <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 mt-0.5 truncate">
                            {item.stageMessage || 'Working on your motion video...'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold tabular-nums shrink-0 ${
                          isFailed
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                            : isCanceled
                            ? 'bg-black/5 dark:bg-white/10 text-[#5C5C5C] dark:text-neutral-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25'
                        }`}
                      >
                        {isFailed ? 'Failed' : isCanceled ? 'Stopped' : `${pct}%`}
                      </span>
                    </div>

                    {!isStopped && (
                      <>
                        {/* 4-Stage Animated Pipeline */}
                        <div className="relative grid grid-cols-4 gap-1.5">
                          {pipelineSteps.map((stepLabel, idx) => {
                            const done = idx < activeStepIdx;
                            const active = idx === activeStepIdx;
                            return (
                              <div
                                key={stepLabel}
                                className={`flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg text-[10.5px] font-medium border transition-all ${
                                  done
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                                    : active
                                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-200 shadow-2xs'
                                    : 'bg-black/[0.02] dark:bg-white/[0.03] border-transparent text-[#8E8E93] dark:text-neutral-500'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    done
                                      ? 'bg-emerald-500'
                                      : active
                                      ? 'bg-amber-500 animate-pulse'
                                      : 'bg-neutral-400/50'
                                  }`}
                                />
                                <span className="truncate">{stepLabel}</span>
                              </div>
                            );
                          })}
                        </div>

                        <div className="relative w-full h-2 rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-amber-400 transition-all duration-700 relative"
                            style={{ width: `${Math.max(6, pct)}%` }}
                          >
                            <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-pulse" />
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                          <Cloud className="w-3.5 h-3.5 text-amber-500 shrink-0 animate-pulse" />
                          <span>
                            Running on server — safe to switch chats, close tab, or turn off your phone. Your video will finish automatically right here.
                          </span>
                        </div>
                      </>
                    )}

                    {isStopped && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <p
                          className={`text-[11px] ${
                            isFailed
                              ? 'text-rose-600 dark:text-rose-300'
                              : 'text-[#6B6B6B] dark:text-neutral-400'
                          }`}
                        >
                          {isFailed
                            ? item.errorMessage || 'An upstream AI error occurred.'
                            : 'Stopped by user. You can restart anytime.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleRetryMotionJob(item.jobId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold transition"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{isCanceled ? 'Resume / Retry' : 'Retry Video'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            if (item.role === 'voice') {
              return (
                <div key={item.id} className="max-w-xl">
                  <VoiceCard
                    script={item.script}
                    audioUrl={item.audioUrl || ''}
                    durationInSeconds={item.durationInSeconds}
                    waveformPeaks={item.waveformPeaks}
                    isAnimating={creatingVideoId === item.id}
                    onAnimateWithVoice={() => void handleAnimateFromVoice(item.id)}
                  />
                </div>
              );
            }

            if (item.role === 'raw-facetalk') {
              return (
                <div key={item.id} className="max-w-xl">
                  <RawFootageFaceTalkCard
                    plan={item.plan}
                    footageUrl={item.footageUrl}
                    footageName={item.footageName}
                    onUpdatePlan={(updatedPlan) =>
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === item.id && m.role === 'raw-facetalk'
                            ? { ...m, plan: updatedPlan }
                            : m
                        )
                      )
                    }
                    onReattachFootage={(url, name, durationSec) =>
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === item.id && m.role === 'raw-facetalk'
                            ? {
                                ...m,
                                footageUrl: url,
                                footageName: name,
                                plan: { ...m.plan, durationInSeconds: durationSec },
                              }
                            : m
                        )
                      )
                    }
                  />
                </div>
              );
            }

            if (item.role === 'claude-video') {
              return (
                <div key={item.id} className="max-w-xl">
                  <ClaudeMotionPlayer
                    artifact={item.artifact}
                    audioUrl={item.audioUrl}
                    selectedModelId={selectedAnimationModelId}
                    onUpdateArtifact={(updatedArtifact) =>
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === item.id && m.role === 'claude-video'
                            ? { ...m, artifact: updatedArtifact }
                            : m
                        )
                      )
                    }
                    onUpdateAudio={(newAudioUrl, newPeaks) =>
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === item.id && m.role === 'claude-video'
                            ? { ...m, audioUrl: newAudioUrl, waveformPeaks: newPeaks }
                            : m
                        )
                      )
                    }
                  />
                </div>
              );
            }

            return (
              <div key={item.id} className="max-w-xl">
                <RemotionVideoCard
                  plan={item.plan}
                  audioUrl={item.audioUrl}
                  waveformPeaks={item.waveformPeaks}
                  modelUsed={item.modelUsed}
                  selectedModelId={selectedAnimationModelId}
                  onUpdatePlan={(updatedPlan) =>
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === item.id && m.role === 'video' ? { ...m, plan: updatedPlan } : m
                      )
                    )
                  }
                  onUpdateAudio={(newAudioUrl, newPeaks) =>
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === item.id && m.role === 'video'
                          ? { ...m, audioUrl: newAudioUrl, waveformPeaks: newPeaks }
                          : m
                      )
                    )
                  }
                />
              </div>
            );
          })}

          {statusStep && (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] text-xs text-[#5C5C5C] dark:text-neutral-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
              <span>{statusStep}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </main>

      {/* Bottom Input Dock with Mode Tabs, Duo Switch & Raw Footage Face Talk */}
      <footer className="shrink-0 px-4 pb-4 pt-2 bg-white dark:bg-[#171717]">
        <div className="max-w-3xl mx-auto rounded-[28px] bg-[#F7F7F8] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] focus-within:border-amber-500/50 px-4 py-2.5 space-y-1.5 shadow-xs transition">
          {/* Mode Switcher Tabs: Motion Video | AI Voice | Head Talk */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setComposerMode('motion')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium transition ${
                composerMode === 'motion'
                  ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] shadow-sm'
                  : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Motion Video</span>
            </button>

            {voiceoverEnabled && (
              <button
                type="button"
                onClick={() => setComposerMode('voice')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium transition ${
                  composerMode === 'voice'
                    ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] shadow-sm'
                    : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                <span>AI Voice</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setComposerMode('headtalk')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium transition ${
                composerMode === 'headtalk'
                  ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] shadow-sm'
                  : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <Clapperboard className="w-3.5 h-3.5" />
              <span>Head Talk</span>
            </button>
          </div>

          {/* Attached Raw Footage Chip */}
          {composerMode === 'headtalk' && attachedFootage && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Clapperboard className="w-4 h-4 text-amber-500 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
                    Raw Footage: {attachedFootage.name}
                  </p>
                  <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                    {Math.round(attachedFootage.durationSec)}s · Head Talk Mode (Captions + Zoom + MP4)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(attachedFootage.url);
                  setAttachedFootage(null);
                }}
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-[#6B6B6B] dark:text-neutral-300"
                aria-label="Remove raw footage"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {showRefInput && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e]">
              <Link2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <input
                type="url"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleDirectCreateVideo();
                  }
                }}
                placeholder="Paste reference video link (YouTube, Reels, web) to analyze & copy style..."
                className="flex-1 bg-transparent text-xs text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] outline-none"
              />
              {referenceUrl && (
                <button
                  type="button"
                  onClick={() => setReferenceUrl('')}
                  className="text-[#8E8E93] hover:text-rose-500"
                  title="Clear reference link"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {composerMode === 'motion' &&
            !forceNewTopic &&
            (activePendingDraft || latestClaudeVideo) && (
              <div
                data-testid="motion-context-banner"
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] text-[11.5px] text-[#52525B] dark:text-neutral-300 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif]"
              >
                <span className="truncate">
                  {activePendingDraft
                    ? 'Story draft review cholche — script edit likhte paro ba card theke Approve koro'
                    : 'Video ready — chat-e likhe design/script edit korte paro'}
                </span>
                <button
                  type="button"
                  data-testid="motion-new-topic-btn"
                  onClick={() => setForceNewTopic(true)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-[#2A2B32] border border-[#E5E5E5] dark:border-[#3A3C46] text-[11px] font-medium text-[#0D0D0D] dark:text-neutral-100 hover:bg-[#F3F3F3] dark:hover:bg-[#33353E] shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>New Topic</span>
                </button>
              </div>
            )}

          <textarea
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (composerMode === 'headtalk' && attachedFootage) {
                  void handleCreateRawFootageFaceTalk();
                } else if (composerMode === 'voice') {
                  void handleGenerateVoice();
                } else {
                  void handleMotionComposerSubmit();
                }
              }
            }}
            placeholder={
              composerMode === 'headtalk'
                ? 'Write what you speak in this clip or caption instructions (Bengali or English)...'
                : composerMode === 'voice'
                  ? 'Write your topic or script in Bengali, English, or Arabic to generate AI Voiceover...'
                  : activePendingDraft && !forceNewTopic
                    ? 'Draft-e ki bodlate chao likho (jemon: script short koro, Bangla te koro)...'
                    : latestClaudeVideo && !forceNewTopic
                      ? 'Video-te ki edit korte chao likho (color, scene text, animation, ba voice script)...'
                      : 'Tomar video topic likho — age Story & Voice Script toiri kore dekhabo...'
            }
            className="w-full bg-transparent text-sm text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] dark:placeholder:text-neutral-500 outline-none resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {/* Left Controls: Duo AI Switcher + Aspect Ratio + Raw Footage Upload */}
            <div className="flex flex-wrap items-center gap-1.5 relative" ref={pickerRef}>
              <button
                type="button"
                data-testid="motion-duo-switch-btn"
                onClick={() => setDuoPickerOpen((o) => !o)}
                aria-expanded={duoPickerOpen}
                className="inline-flex items-center gap-1.5 max-w-[145px] rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-transparent px-2.5 py-1 text-[11px] font-medium text-[#0D0D0D] dark:text-neutral-200 hover:bg-black/[0.08] dark:hover:bg-white/[0.1] transition"
                title="Switch Duo AI Models (Auto or Story GPT + Animation Claude)"
              >
                <Cpu className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">
                  {selectedStoryModelId === 'auto' && selectedAnimationModelId === 'auto'
                    ? 'Duo · Auto'
                    : `Duo · ${activeStoryModel?.name} + ${activeAnimationModel?.name}`}
                </span>
                <ChevronDown className="w-3 h-3 text-[#8E8E93] shrink-0" />
              </button>

              {duoPickerOpen && (
                <div className="absolute bottom-11 left-0 z-50 w-72 sm:w-80 rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] shadow-2xl overflow-hidden p-3 space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-[#E5E5E5] dark:border-[#2e2e2e]">
                    <span className="text-xs font-semibold text-[#0D0D0D] dark:text-white">
                      Duo AI Switch
                    </span>
                    <span className="text-[10px] text-[#6B6B6B] dark:text-neutral-400">
                      Story (GPT) + Motion (Claude)
                    </span>
                  </div>

                  {/* Story AI (GPT) */}
                  <div className="space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 px-1">
                      1. Story &amp; Script (GPT)
                    </p>
                    <div className="max-h-32 overflow-y-auto space-y-0.5">
                      {resolvedStoryModels.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedStoryModelId(m.id)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition ${
                            selectedStoryModelId === m.id
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold'
                              : 'hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {selectedStoryModelId === m.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Animation AI (Claude) */}
                  <div className="space-y-1 pt-2 border-t border-[#E5E5E5] dark:border-[#2e2e2e]">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 px-1">
                      2. Animation &amp; Motion (Claude)
                    </p>
                    <div className="max-h-32 overflow-y-auto space-y-0.5">
                      {resolvedAnimationModels.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedAnimationModelId(m.id);
                            setDuoPickerOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition ${
                            selectedAnimationModelId === m.id
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold'
                              : 'hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {selectedAnimationModelId === m.id && (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {composerMode !== 'voice' && (
                <div className="inline-flex items-center rounded-full bg-black/[0.04] dark:bg-white/[0.06] p-0.5">
                  {RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAspectRatio(r)}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition ${
                        aspectRatio === r
                          ? 'bg-amber-500 text-neutral-950 font-semibold'
                          : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}

              {/* Motion Style Preset Selector (Custom Dropdown) */}
              {composerMode === 'motion' && (
                <MotionStylePicker
                  value={selectedStyle}
                  onChange={setSelectedStyle}
                  direction="up"
                  disabled={Boolean(creatingVideoId) || Boolean(statusStep) || Boolean(activeSessionJob)}
                />
              )}

              {/* Raw Footage Head Talk Upload Button */}
              {composerMode === 'headtalk' && (
                <button
                  type="button"
                  data-testid="motion-head-talk-btn"
                  onClick={() => footageInputRef.current?.click()}
                  disabled={Boolean(creatingVideoId) || Boolean(statusStep) || Boolean(activeSessionJob)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition disabled:opacity-45 ${
                    attachedFootage
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] border-transparent text-[#0D0D0D] dark:text-neutral-200 hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
                  }`}
                  title="Upload your raw footage to make a Head Talk Clip with kinetic captions & zooms"
                >
                  <Clapperboard className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{attachedFootage ? 'Change Footage' : 'Upload Footage'}</span>
                </button>
              )}

              {/* Reference Video Link Button */}
              {composerMode === 'motion' && (
                <button
                  type="button"
                  onClick={() => setShowRefInput((s) => !s)}
                  disabled={Boolean(creatingVideoId) || Boolean(statusStep) || Boolean(activeSessionJob)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition disabled:opacity-45 ${
                    showRefInput || referenceUrl.trim()
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] border-transparent text-[#0D0D0D] dark:text-neutral-200 hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
                  }`}
                  title="Paste a reference video link to analyze & match its style"
                >
                  <Link2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Ref Link</span>
                </button>
              )}
            </div>

            {/* Right Action Buttons */}
            <div className="flex items-center gap-2">
              {activeSessionJob ? (
                <button
                  type="button"
                  data-testid="motion-stop-video-btn"
                  onClick={() => void handleStopActiveVideo()}
                  disabled={Boolean(stoppingJobId)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-55 transition"
                  title="Stop & cancel video generation"
                >
                  {stoppingJobId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Square className="w-3 h-3 fill-current" />
                  )}
                  <span>{stoppingJobId ? 'Stopping...' : 'Stop'}</span>
                </button>
              ) : composerMode === 'voice' && voiceoverEnabled ? (
                <button
                  type="button"
                  onClick={() => void handleGenerateVoice()}
                  disabled={
                    !inputText.trim() ||
                    voiceLoading ||
                    Boolean(creatingVideoId) ||
                    Boolean(statusStep)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
                >
                  {voiceLoading && !creatingVideoId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  <span>Generate Voice</span>
                </button>
              ) : composerMode === 'headtalk' ? (
                <button
                  type="button"
                  data-testid="motion-create-video-btn"
                  onClick={() => {
                    if (attachedFootage) {
                      void handleCreateRawFootageFaceTalk();
                    } else {
                      footageInputRef.current?.click();
                    }
                  }}
                  disabled={voiceLoading || Boolean(creatingVideoId) || Boolean(statusStep)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
                >
                  {creatingVideoId === 'raw-facetalk' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Film className="w-3.5 h-3.5" />
                  )}
                  <span>{attachedFootage ? 'Create Head Talk' : 'Select Video Clip'}</span>
                </button>
              ) : activePendingDraft && !forceNewTopic ? (
                <button
                  type="button"
                  data-testid="motion-revise-story-btn"
                  onClick={() => void handleMotionComposerSubmit()}
                  disabled={
                    !inputText.trim() ||
                    voiceLoading ||
                    Boolean(creatingVideoId) ||
                    Boolean(statusStep)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
                >
                  {creatingVideoId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Revise Story</span>
                </button>
              ) : latestClaudeVideo && !forceNewTopic ? (
                <button
                  type="button"
                  data-testid="motion-chat-edit-video-btn"
                  onClick={() => void handleMotionComposerSubmit()}
                  disabled={
                    !inputText.trim() ||
                    voiceLoading ||
                    Boolean(creatingVideoId) ||
                    Boolean(statusStep)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
                >
                  {creatingVideoId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>Edit Video</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="motion-create-video-btn"
                    onClick={() => void handleDirectCreateVideo()}
                    disabled={
                      (!inputText.trim() && !referenceUrl.trim()) ||
                      voiceLoading ||
                      Boolean(creatingVideoId) ||
                      Boolean(statusStep)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[#DFDFE3] dark:border-[#343742] bg-white dark:bg-[#252730] hover:bg-[#F3F3F5] dark:hover:bg-[#2E303B] text-[#262626] dark:text-neutral-200 text-[11px] font-medium disabled:opacity-45 transition"
                    title="Skip Story approval and generate video directly"
                  >
                    <Video className="w-3 h-3" />
                    <span className="hidden sm:inline">Direct Auto</span>
                  </button>
                  <button
                    type="button"
                    data-testid="motion-plan-story-btn"
                    onClick={() => void handlePlanStoryFirst()}
                    disabled={
                      (!inputText.trim() && !referenceUrl.trim()) ||
                      voiceLoading ||
                      Boolean(creatingVideoId) ||
                      Boolean(statusStep)
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
                  >
                    {creatingVideoId === 'planning' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Story &amp; Script</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
