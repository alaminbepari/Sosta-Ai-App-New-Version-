import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Cpu,
  Loader2,
  Mic,
  Sparkles,
  Video,
} from 'lucide-react';
import type {
  ClaudeMotionArtifact,
  ClaudeMotionDirectorPlan,
} from '../../../shared/claudeMotionArtifact';
import type {
  FacetalkAnimationPlan,
  FacetalkAspectRatio,
} from '../../../shared/facetalk';
import type { MotionVoiceName } from '../../../shared/motionVideo';
import { useAppVoiceEngine } from '../../hooks/useAppVoiceEngine';
import { api } from '../../lib/api';
import { ClaudeMotionPlayer } from './ClaudeMotionPlayer';
import { RemotionVideoCard } from './RemotionVideoCard';
import { VoiceCard } from './VoiceCard';

export interface AdminMotionModelOption {
  id: string;
  name: string;
}

export interface ChatWorkspaceProps {
  onBack?: () => void;
  adminModels?: AdminMotionModelOption[];
}

type ChatItem =
  | { id: string; role: 'user'; text: string }
  | {
      id: string;
      role: 'voice';
      script: string;
      audioUrl: string;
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

interface MotionChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatItem[];
}

const HISTORY_STORAGE_KEY = 'sosta_motion_studio_history_v1';
const SESSIONS_STORAGE_KEY = 'sosta_motion_studio_sessions_v1';
const RATIOS: FacetalkAspectRatio[] = ['9:16', '16:9', '1:1'];

const EXAMPLE_PROMPTS = [
  'আমার অনলাইন দোকানের জন্য ঈদ অফারের একটা মজার ২ডি কার্টুন ভিডিও বানাও',
  'আধুনিক AI দিয়ে কীভাবে সময় বাঁচানো যায় তা নিয়ে একটা শর্টস অ্যানিমেশন বানাও',
  'Create an energetic 2D cartoon promo explaining how smart automation saves 10 hours a week',
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({ adminModels }) => {
  const { generateVoice, isGenerating: voiceLoading } = useAppVoiceEngine();
  const [inputText, setInputText] = useState('');

  // Admin-configured Motion Video model(s) only (clean model name, no provider prefix)
  const resolvedAdminModels = useMemo<AdminMotionModelOption[]>(
    () => (adminModels && adminModels.length > 0 ? adminModels : [{ id: 'auto', name: 'Duo AI' }]),
    [adminModels]
  );
  const [selectedModelId, setSelectedModelId] = useState<string>(
    () => resolvedAdminModels[0]?.id || 'auto'
  );
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  const [aspectRatio, setAspectRatio] = useState<FacetalkAspectRatio>('9:16');

  const [sessions, setSessions] = useState<MotionChatSession[]>(() => {
    try {
      const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
      const legacyRaw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (legacyRaw) {
        const legacyMsgs = JSON.parse(legacyRaw);
        if (Array.isArray(legacyMsgs) && legacyMsgs.length > 0) {
          const firstUser = legacyMsgs.find((m: ChatItem) => m.role === 'user');
          return [
            {
              id: `sess-${Date.now()}`,
              title: (firstUser?.text || 'Previous Motion Chat').slice(0, 42),
              updatedAt: Date.now(),
              messages: legacyMsgs,
            },
          ];
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [{ id: `sess-${Date.now()}`, title: 'New Motion Chat', updatedAt: Date.now(), messages: [] }];
  });
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id || '');

  // Listen for sidebar clicks from UserWorkspace Chat History
  useEffect(() => {
    const onOpenSession = (e: Event) => {
      const sessId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (sessId) {
        setActiveSessionId(sessId);
      }
    };
    window.addEventListener('open-motion-session', onOpenSession);
    return () => window.removeEventListener('open-motion-session', onOpenSession);
  }, []);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = activeSession?.messages || [];

  const setMessages = (updater: ChatItem[] | ((prev: ChatItem[]) => ChatItem[])) => {
    setSessions((prevSessions) =>
      prevSessions.map((sess) => {
        if (sess.id !== (activeSession?.id || activeSessionId)) return sess;
        const nextMsgs = typeof updater === 'function' ? updater(sess.messages) : updater;
        const firstUser = nextMsgs.find((m) => m.role === 'user');
        const nextTitle =
          firstUser && firstUser.role === 'user'
            ? firstUser.text.slice(0, 44)
            : sess.title;
        return {
          ...sess,
          title: nextTitle,
          updatedAt: Date.now(),
          messages: nextMsgs,
        };
      })
    );
  };

  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [creatingVideoId, setCreatingVideoId] = useState<string | null>(null);
  const [regeneratingVoiceId, setRegeneratingVoiceId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  // Persist all chat sessions safely in localStorage & notify App Sidebar History
  useEffect(() => {
    try {
      const trimmed = sessions.slice(0, 12);
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(trimmed));
      window.dispatchEvent(new CustomEvent('motion-sessions-updated'));
    } catch {
      try {
        // Strip heavy audio data URLs only from older inactive sessions so active session videos keep their voice
        const compact = sessions.slice(0, 8).map((sess, sIdx) => ({
          ...sess,
          messages: sess.messages.map((m) =>
            sIdx > 0 && 'audioUrl' in m ? { ...m, audioUrl: undefined } : m
          ),
        }));
        localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(compact));
        window.dispatchEvent(new CustomEvent('motion-sessions-updated'));
      } catch {
        // Ignore quota exceeded
      }
    }
  }, [sessions]);

  // Close model picker on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setModelPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Keep selectedModelId locked to Admin Panel configured model(s)
  useEffect(() => {
    if (!resolvedAdminModels.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(resolvedAdminModels[0]?.id || 'auto');
    }
  }, [resolvedAdminModels, selectedModelId]);

  const activeModelLabel = useMemo(() => {
    const found =
      resolvedAdminModels.find((m) => m.id === selectedModelId) || resolvedAdminModels[0];
    return found?.name || 'Duo AI';
  }, [resolvedAdminModels, selectedModelId]);

  // Listen for main top bar "New chat" action when in AI Motion Video Studio
  useEffect(() => {
    const onNewMotionChat = () => {
      setSessions((prev) => {
        const active = prev.find((s) => s.id === activeSessionId) || prev[0];
        if (!active || active.messages.length === 0) return prev;
        const newSess: MotionChatSession = {
          id: `sess-${Date.now()}`,
          title: 'New Motion Chat',
          updatedAt: Date.now(),
          messages: [],
        };
        setActiveSessionId(newSess.id);
        return [newSess, ...prev.filter((s) => s.messages.length > 0)];
      });
      setErrorMsg(null);
      setStatusStep(null);
    };
    window.addEventListener('new-motion-chat', onNewMotionChat);
    return () => window.removeEventListener('new-motion-chat', onNewMotionChat);
  }, [activeSessionId]);

  const scrollToBottom = () => {
    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleGenerateVoice = async () => {
    const prompt = inputText.trim();
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    setErrorMsg(null);

    const userMsgId = `u-${Date.now()}`;
    setMessages((prev) => [...prev, { id: userMsgId, role: 'user', text: prompt }]);
    setInputText('');
    scrollToBottom();

    try {
      setStatusStep('Writing voiceover script with Duo AI...');
      const scriptRes = await api.writeMotionVoiceoverScript({
        prompt,
        modelId: selectedModelId,
        videoType: 'auto',
      });

      setStatusStep('Synthesizing human-like voice...');
      const voiceRes = await generateVoice(scriptRes.voiceoverScript, 'Kore');

      const voiceMsg: ChatItem = {
        id: `v-${Date.now()}`,
        role: 'voice',
        script: scriptRes.voiceoverScript,
        audioUrl: voiceRes.audioUrl,
        durationInSeconds: voiceRes.durationInSeconds,
        voicePreset: 'Kore',
        engineLabel: voiceRes.engineLabel,
        resolvedEmotion: voiceRes.resolvedEmotion,
        waveformPeaks: voiceRes.waveformPeaks,
      };
      setMessages((prev) => [...prev, voiceMsg]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate voice.');
    } finally {
      setStatusStep(null);
    }
  };

  const handleRegenerateVoicePreset = async (voiceCardId: string, preset: MotionVoiceName) => {
    const card = messages.find((m) => m.id === voiceCardId && m.role === 'voice');
    if (!card || card.role !== 'voice') return;
    setRegeneratingVoiceId(voiceCardId);
    setErrorMsg(null);
    try {
      const voiceRes = await generateVoice(card.script, preset);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === voiceCardId && m.role === 'voice'
            ? {
                ...m,
                audioUrl: voiceRes.audioUrl,
                durationInSeconds: voiceRes.durationInSeconds,
                voicePreset: preset,
                engineLabel: voiceRes.engineLabel,
                resolvedEmotion: voiceRes.resolvedEmotion,
                waveformPeaks: voiceRes.waveformPeaks,
              }
            : m
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to regenerate voice tone.');
    } finally {
      setRegeneratingVoiceId(null);
    }
  };

  const handleAnimateFromVoice = async (voiceCardId: string) => {
    const card = messages.find((m) => m.id === voiceCardId && m.role === 'voice');
    if (!card || card.role !== 'voice') return;
    setCreatingVideoId(voiceCardId);
    setErrorMsg(null);
    try {
      setStatusStep('Duo AI is creating custom motion graphics...');
      const res = await api.generateClaudeMotionArtifact({
        script: card.script,
        durationInSeconds: card.durationInSeconds,
        aspectRatio,
        style: 'auto',
        modelId: selectedModelId,
      });
      setMessages((prev) => [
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

  const handleDirectCreateVideo = async () => {
    const prompt = inputText.trim();
    if (!prompt || voiceLoading || creatingVideoId || statusStep) return;
    setErrorMsg(null);

    const userMsgId = `u-${Date.now()}`;
    setMessages((prev) => [...prev, { id: userMsgId, role: 'user', text: prompt }]);
    setInputText('');
    setCreatingVideoId('direct');
    scrollToBottom();

    try {
      const prevClaudeVideos = messages.filter((m) => m.role === 'claude-video');
      const lastVideo = prevClaudeVideos[prevClaudeVideos.length - 1];
      const continuityPrompt =
        lastVideo && lastVideo.role === 'claude-video'
          ? `${prompt}\n(Context: This is video #${prevClaudeVideos.length + 1} in the same chat after "${lastVideo.artifact.title}".)`
          : prompt;

      setStatusStep('1/3 · Duo AI is writing script & directing scenes...');
      const gptOut = await api.planClaudeMotionWithGPT({
        prompt: continuityPrompt,
        aspectRatio,
        style: 'auto',
        modelId: selectedModelId,
      });
      const directorPlan: ClaudeMotionDirectorPlan = gptOut.plan;
      const finalScript = directorPlan.voiceoverScript;

      setStatusStep('2/3 · Generating emotional voiceover...');
      let audioUrl: string | undefined;
      let waveformPeaks: number[] | undefined;
      let durationInSeconds = Math.max(8, Math.round(finalScript.split(/\s+/).length / 2.2));

      try {
        const voiceRes = await generateVoice(finalScript, 'Kore');
        audioUrl = voiceRes.audioUrl;
        waveformPeaks = voiceRes.waveformPeaks;
        durationInSeconds = voiceRes.durationInSeconds;
      } catch (voiceErr) {
        try {
          const retryRes = await generateVoice(finalScript.slice(0, 900), 'Kore');
          audioUrl = retryRes.audioUrl;
          waveformPeaks = retryRes.waveformPeaks;
          durationInSeconds = retryRes.durationInSeconds;
        } catch {
          setErrorMsg(
            `Voiceover warning: ${
              voiceErr instanceof Error ? voiceErr.message : 'TTS failed'
            }. Click "Add Voice" on the video card to retry.`
          );
        }
      }

      setStatusStep('3/3 · Duo AI is rendering custom motion video...');
      const claudeOut = await api.generateClaudeMotionArtifact({
        script: finalScript,
        durationInSeconds,
        aspectRatio,
        style: 'auto',
        directorPlan,
        modelId: selectedModelId,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `cvid-${Date.now()}`,
          role: 'claude-video',
          artifact: {
            ...claudeOut.artifact,
            gptModelUsed: gptOut.gptModelUsed,
            claudeModelUsed: claudeOut.claudeModelUsed,
          },
          audioUrl,
          waveformPeaks,
        },
      ]);
      scrollToBottom();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create video.');
    } finally {
      setStatusStep(null);
      setCreatingVideoId(null);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-white dark:bg-[#171717] text-[#0D0D0D] dark:text-neutral-100">
      {/* Centered Single-Screen Chat Stream */}
      <main className="flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {messages.length === 0 && (
            <div className="py-12 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] mx-auto flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-amber-500" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold">Voice to 2D Cartoon &amp; Motion Video</h2>
                <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                  Type a topic or dialogue in Bengali or English. Your selected AI model writes the
                  voiceover, generates expressive human-like voice, and directs a multi-scene
                  Remotion cartoon &amp; motion video with sound effects.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 max-w-xl mx-auto pt-2">
                {EXAMPLE_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setInputText(ex)}
                    className="text-left px-3.5 py-2.5 rounded-xl bg-[#FAFAFA] dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#262626] border border-[#E5E5E5] dark:border-[#2e2e2e] text-xs text-[#262626] dark:text-neutral-300 transition"
                  >
                    “{ex}”
                  </button>
                ))}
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

            if (item.role === 'voice') {
              return (
                <div key={item.id} className="max-w-xl">
                  <VoiceCard
                    script={item.script}
                    audioUrl={item.audioUrl}
                    durationInSeconds={item.durationInSeconds}
                    voicePreset={item.voicePreset}
                    engineLabel={item.engineLabel}
                    resolvedEmotion={item.resolvedEmotion}
                    waveformPeaks={item.waveformPeaks}
                    isRegenerating={regeneratingVoiceId === item.id}
                    isAnimating={creatingVideoId === item.id}
                    onSelectVoicePreset={(preset) => void handleRegenerateVoicePreset(item.id, preset)}
                    onAnimateWithVoice={() => void handleAnimateFromVoice(item.id)}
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
                    selectedModelId={selectedModelId}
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
                  selectedModelId={selectedModelId}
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

      {/* Minimalist Bottom Input Dock */}
      <footer className="shrink-0 px-4 pb-4 pt-2 bg-white dark:bg-[#171717]">
        <div className="max-w-3xl mx-auto rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] focus-within:border-amber-500/60 p-3 space-y-2.5 shadow-sm transition">
          <textarea
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleGenerateVoice();
              }
            }}
            placeholder="Write a topic, story idea, or dialogue in Bengali or English..."
            className="w-full bg-transparent text-sm text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] dark:placeholder:text-neutral-500 outline-none resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E5E5] dark:border-[#2e2e2e]">
            {/* Admin-Selected Model Name Only + Aspect Ratio */}
            <div className="flex flex-wrap items-center gap-1.5 relative" ref={pickerRef}>
              {resolvedAdminModels.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setModelPickerOpen((o) => !o)}
                    className="inline-flex items-center gap-1.5 max-w-[215px] rounded-lg bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-[11px] font-medium text-[#0D0D0D] dark:text-neutral-200 hover:border-amber-500/50 transition"
                  >
                    <Cpu className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{activeModelLabel}</span>
                    <ChevronDown className="w-3 h-3 text-[#8E8E93] shrink-0" />
                  </button>

                  {modelPickerOpen && (
                    <div className="absolute bottom-10 left-0 z-50 w-56 rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] shadow-2xl overflow-hidden p-1.5 space-y-0.5">
                      {resolvedAdminModels.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedModelId(m.id);
                            setModelPickerOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition ${
                            selectedModelId === m.id
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold'
                              : 'hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {selectedModelId === m.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="inline-flex items-center gap-1.5 max-w-[215px] rounded-lg bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-[11px] font-medium text-[#0D0D0D] dark:text-neutral-200">
                  <Cpu className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="truncate">{activeModelLabel}</span>
                </div>
              )}

              <div className="inline-flex items-center rounded-lg bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] p-0.5">
                {RATIOS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAspectRatio(r)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                      aspectRatio === r
                        ? 'bg-amber-500 text-neutral-950 font-semibold'
                        : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            {/* Two Simple Action Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleGenerateVoice()}
                disabled={!inputText.trim() || voiceLoading || Boolean(creatingVideoId) || Boolean(statusStep)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#171717] hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] border border-[#E5E5E5] dark:border-[#2e2e2e] text-xs font-medium text-[#0D0D0D] dark:text-neutral-200 disabled:opacity-45 transition"
              >
                {voiceLoading && !creatingVideoId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                ) : (
                  <Mic className="w-3.5 h-3.5 text-amber-500" />
                )}
                <span>Generate Voice</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDirectCreateVideo()}
                disabled={!inputText.trim() || voiceLoading || Boolean(creatingVideoId) || Boolean(statusStep)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition"
              >
                {creatingVideoId === 'direct' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Video className="w-3.5 h-3.5" />
                )}
                <span>Create Video</span>
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
