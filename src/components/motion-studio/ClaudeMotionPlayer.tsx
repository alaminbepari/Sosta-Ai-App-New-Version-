import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Mic,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { ClaudeMotionArtifact } from '../../../shared/claudeMotionArtifact';
import { useAppVoiceEngine } from '../../hooks/useAppVoiceEngine';
import { api } from '../../lib/api';
import { mixMotionAudioTracksToWavUrl, scheduleMotionSfxCue } from '../../lib/motionAudioMixer';
import { notifyUser } from '../NotificationCenter';
import { exportMotionVideoToFile } from '../../lib/videoExporter';

export interface ClaudeMotionPlayerProps {
  artifact: ClaudeMotionArtifact;
  audioUrl?: string;
  selectedModelId?: string;
  onUpdateArtifact?: (updated: ClaudeMotionArtifact) => void;
  onUpdateAudio?: (audioUrl: string, waveformPeaks: number[]) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const ClaudeMotionPlayer: React.FC<ClaudeMotionPlayerProps> = ({
  artifact: initialArtifact,
  audioUrl,
  selectedModelId,
  onUpdateArtifact,
  onUpdateAudio,
}) => {
  const { generateVoice, isGenerating: restoringVoice } = useAppVoiceEngine();
  const [artifact, setArtifact] = useState<ClaudeMotionArtifact>(initialArtifact);
  const [playing, setPlaying] = useState(false);
  const [showKaraokeCaptions, setShowKaraokeCaptions] = useState(true);
  const [captionStyleMode, setCaptionStyleMode] = useState<'auto' | 0 | 1 | 2 | 3>('auto');
  const sfxCtxRef = useRef<AudioContext | null>(null);
  const lastSfxSceneIdxRef = useRef<number>(-1);
  const [currentTime, setCurrentTime] = useState(0);

  const activeKaraokeWords = useMemo(() => {
    if (!showKaraokeCaptions || !artifact.subtitles?.length) return null;
    const cue = artifact.subtitles.find(
      (s) => currentTime >= s.startSec && currentTime <= s.endSec
    );
    if (!cue || !cue.text.trim()) return null;
    const words = cue.text.trim().split(/\s+/);
    const span = Math.max(0.2, cue.endSec - cue.startSec);
    const progress = Math.max(0, Math.min(0.999, (currentTime - cue.startSec) / span));
    const fullActiveIdx = Math.floor(progress * words.length);
    const chunkStart = Math.floor(fullActiveIdx / 4) * 4;
    const visibleWords = words.slice(chunkStart, chunkStart + 4);
    const cueIdx = artifact.subtitles.indexOf(cue);
    return {
      words: visibleWords,
      activeWordIdx: fullActiveIdx - chunkStart,
      chunkKey: `${cue.id}-${chunkStart}`,
      cueIdx: cueIdx >= 0 ? cueIdx : 0,
    };
  }, [showKaraokeCaptions, artifact.subtitles, currentTime]);
  const [muted, setMuted] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [showSceneEditor, setShowSceneEditor] = useState(false);
  const [sceneEditPrompt, setSceneEditPrompt] = useState('');
  const [scriptDraft, setScriptDraft] = useState(initialArtifact.script || '');
  const [exportingMp4, setExportingMp4] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const autoRestoredRef = useRef(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);

  useEffect(() => {
    setArtifact(initialArtifact);
    setScriptDraft(initialArtifact.script || '');
    setCurrentTime(0);
    setPlaying(false);
  }, [initialArtifact]);

  // Auto-load voiceover if missing on a saved video that has a script
  useEffect(() => {
    if (audioUrl || autoRestoredRef.current || !artifact.script?.trim() || restoringVoice) return;
    autoRestoredRef.current = true;
    void generateVoice(artifact.script.trim(), 'Kore')
      .then((res) => {
        onUpdateAudio?.(res.audioUrl, res.waveformPeaks);
      })
      .catch(() => {
        // User can retry via "Add Voice" button
      });
  }, [audioUrl, artifact.script, restoringVoice, generateVoice, onUpdateAudio]);

  const duration = Math.max(2, Number(artifact.durationInSeconds) || 10);

  const postSeekToIframe = (timeSec: number, isPlaying: boolean) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'motion-seek', timeSec, playing: isPlaying },
        '*'
      );
    } catch {
      // Ignore cross-origin/unmounted iframe errors
    }
  };

  // Drive synchronized playback clock (audio master when available, rAF fallback otherwise)
  useEffect(() => {
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      postSeekToIframe(currentTime, false);
      return;
    }

    if (audioUrl && audioRef.current) {
      audioRef.current.muted = muted;
      if (Math.abs(audioRef.current.currentTime - currentTime) > 0.25) {
        audioRef.current.currentTime = Math.min(duration, Math.max(0, currentTime));
      }
      void audioRef.current.play().catch(() => {});
    }

    postSeekToIframe(currentTime, true);

    const step = (ts: number) => {
      if (lastTickRef.current === null) lastTickRef.current = ts;
      const dt = (ts - lastTickRef.current) / 1000;
      lastTickRef.current = ts;

      setCurrentTime((prev) => {
        const next =
          audioUrl && audioRef.current && !audioRef.current.paused
            ? audioRef.current.currentTime
            : prev + dt;
        if (next >= duration) {
          setPlaying(false);
          lastSfxSceneIdxRef.current = -1;
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
          }
          postSeekToIframe(0, false);
          return 0;
        }
        if (!muted && artifact.scenes.length > 0) {
          const activeIdx = artifact.scenes.findIndex(
            (s) => next >= s.startSec && next < s.endSec
          );
          if (activeIdx !== -1 && activeIdx !== lastSfxSceneIdxRef.current) {
            lastSfxSceneIdxRef.current = activeIdx;
            const cue = artifact.scenes[activeIdx]?.sfxCue;
            if (cue && cue !== 'none') {
              try {
                if (!sfxCtxRef.current) {
                  sfxCtxRef.current = new AudioContext();
                }
                if (sfxCtxRef.current.state === 'suspended') {
                  void sfxCtxRef.current.resume();
                }
                scheduleMotionSfxCue(
                  sfxCtxRef.current,
                  sfxCtxRef.current.destination,
                  cue,
                  sfxCtxRef.current.currentTime,
                  0.38
                );
              } catch {
                // Ignore WebAudio autoplay restrictions
              }
            }
          }
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, audioUrl, duration, muted]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'motion-mute', muted }, '*');
    } catch {
      // Ignore cross-origin iframe errors
    }
  }, [muted]);

  const handleSeek = (nextSec: number) => {
    const clamped = Math.max(0, Math.min(duration, nextSec));
    setCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
    postSeekToIframe(clamped, playing);
  };

  const handleTogglePlay = () => {
    setPlaying((p) => {
      const next = !p;
      if (next && audioUrl && audioRef.current) {
        audioRef.current.muted = muted;
        void audioRef.current.play().catch(() => {});
      }
      return next;
    });
  };

  const handleRestart = () => {
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.muted = muted;
      void audioRef.current.play().catch(() => {});
    }
    setPlaying(true);
    postSeekToIframe(0, true);
  };

  const handleEditWithClaude = async (opts?: {
    customInstruction?: string;
    nextScript?: string;
  }) => {
    const instr = (opts?.customInstruction ?? editPrompt).trim();
    const candidateScript = (opts?.nextScript ?? artifact.script ?? '').trim();
    const prevScript = (artifact.script || '').trim();
    const scriptChanged = Boolean(candidateScript && candidateScript !== prevScript);

    if ((!instr && !scriptChanged) || editing) return;
    setEditing(true);
    setEditError(null);
    setEditNotice(null);

    try {
      let updatedDuration = duration;
      let voiceRegenerated = false;

      if (scriptChanged) {
        try {
          const voiceRes = await generateVoice(candidateScript, 'Kore');
          onUpdateAudio?.(voiceRes.audioUrl, voiceRes.waveformPeaks);
          if (Number.isFinite(voiceRes.durationInSeconds) && voiceRes.durationInSeconds >= 3) {
            updatedDuration = voiceRes.durationInSeconds;
          }
          voiceRegenerated = true;
        } catch {
          // Proceed with design & subtitle update even if TTS is temporarily unavailable
        }
      }

      const res = await api.editClaudeMotionArtifact({
        currentArtifact: artifact,
        editInstruction:
          instr || 'Update subtitles, scene pacing, and visuals to match the updated voiceover script.',
        updatedScript: scriptChanged ? candidateScript : undefined,
        updatedDurationInSeconds: scriptChanged ? updatedDuration : undefined,
        modelId: selectedModelId,
      });

      setArtifact(res.artifact);
      setScriptDraft(res.artifact.script || candidateScript);
      onUpdateArtifact?.(res.artifact);

      if (opts?.customInstruction !== undefined || opts?.nextScript !== undefined) {
        setSceneEditPrompt('');
      } else {
        setEditPrompt('');
      }
      setCurrentTime(0);
      setPlaying(false);
      setEditNotice(
        voiceRegenerated
          ? 'Design & voiceover updated!'
          : scriptChanged
          ? 'Design & voiceover script updated!'
          : 'Design updated!'
      );
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update motion design.');
    } finally {
      setEditing(false);
    }
  };

  const handleEditSelectedScene = async () => {
    const instr = sceneEditPrompt.trim();
    const trimmedScript = scriptDraft.trim();
    const scriptChanged = Boolean(trimmedScript && trimmedScript !== (artifact.script || '').trim());
    if (!instr && !scriptChanged) return;

    const targetScene = artifact.scenes[selectedSceneIdx];
    const scopedInstruction = instr
      ? targetScene
        ? `Modify Scene ${selectedSceneIdx + 1} ("${targetScene.title}", from ${targetScene.startSec}s to ${targetScene.endSec}s) and apply requested design/animation edits: ${instr}.`
        : instr
      : 'Update on-screen subtitles and timing to match the updated voiceover script.';

    await handleEditWithClaude({
      customInstruction: scopedInstruction,
      nextScript: trimmedScript || artifact.script,
    });
  };

  const handleRestoreVoice = async () => {
    if (!artifact.script || restoringVoice) return;
    setEditError(null);
    setEditNotice(null);
    try {
      const res = await generateVoice(artifact.script, 'Kore');
      onUpdateAudio?.(res.audioUrl, res.waveformPeaks);
      setEditNotice('Voiceover ready! Use the audio icon to mute or unmute.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to generate voiceover.');
    }
  };

  const handleExportMp4 = async () => {
    if (exportingMp4) return;
    setExportingMp4(true);
    setExportProgress(0);
    setEditError(null);
    setEditNotice(null);
    setPlaying(false);
    let revokeMixedAudio: (() => void) | null = null;
    try {
      let exportAudioUrl = muted ? undefined : audioUrl;
      if (!muted) {
        try {
          const mixed = await mixMotionAudioTracksToWavUrl({
            durationSec: duration,
            voiceoverAudioUrl: audioUrl,
            bgmMood: artifact.bgmMood,
            sfxEvents: artifact.scenes.map((s) => ({
              timeSec: s.startSec,
              cue: s.sfxCue || 'whoosh',
            })),
          });
          exportAudioUrl = mixed.audioUrl;
          revokeMixedAudio = mixed.revoke;
        } catch {
          // Fall back to raw voiceover audioUrl if OfflineAudioContext fails
        }
      }
      const res = await exportMotionVideoToFile({
        title: artifact.title || 'motion-video',
        width: artifact.width || 1080,
        height: artifact.height || 1920,
        fps: 60,
        durationInSeconds: duration,
        audioUrl: exportAudioUrl,
        getTargetElement: () => iframeRef.current?.contentDocument?.body || null,
        onSeek: (timeSec) => {
          const win = iframeRef.current?.contentWindow as
            | (Window & { __motionRender?: (t: number) => void })
            | null;
          if (win && typeof win.__motionRender === 'function') {
            win.__motionRender(timeSec);
          } else {
            postSeekToIframe(timeSec, false);
          }
        },
        onProgress: (pct) => setExportProgress(pct),
      });
      setEditNotice(`Downloaded ${res.filename}`);
      notifyUser({
        title: 'Motion Video Exported',
        message: `${res.filename} is ready with synced voiceover & SFX.`,
        type: 'success',
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      revokeMixedAudio?.();
      setExportingMp4(false);
      setExportProgress(0);
    }
  };

  const aspectBoxClass = useMemo(() => {
    if (artifact.aspectRatio === '9:16') return 'aspect-[9/16] max-h-[520px] mx-auto';
    if (artifact.aspectRatio === '1:1') return 'aspect-square max-h-[460px] mx-auto';
    return 'aspect-video w-full';
  }, [artifact.aspectRatio]);

  return (
    <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#1e1e1e] overflow-hidden shadow-sm">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="text-xs font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
              {artifact.title}
            </h3>
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold">
              {artifact.aspectRatio}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-[#6B6B6B] dark:text-neutral-400">
            <span className="px-1.5 py-0.5 rounded bg-[#F3F3F3] dark:bg-[#2a2a2a] font-medium text-[#0D0D0D] dark:text-neutral-200">
              Duo AI
            </span>
            <span>·</span>
            <span>{Math.round(duration)}s</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="motion-download-mp4-btn"
            onClick={() => void handleExportMp4()}
            disabled={exportingMp4}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-50 transition"
            title="Download MP4 Video"
          >
            {exportingMp4 ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exportingMp4 ? `Exporting ${exportProgress}%` : 'Download MP4'}</span>
          </button>
        </div>
      </div>

      {/* Video Stage */}
      <div className="p-4 bg-[#0B0F19]">
        <div className={`relative rounded-xl overflow-hidden bg-black border border-white/10 shadow-2xl ${aspectBoxClass}`}>
          <iframe
            ref={iframeRef}
            title={artifact.title}
            srcDoc={artifact.htmlCode}
            sandbox="allow-scripts allow-same-origin"
            onLoad={() => postSeekToIframe(currentTime, playing)}
            className="w-full h-full border-0 block"
          />
          {activeKaraokeWords && (() => {
            const styleSeed = (artifact.id || artifact.title || '')
              .split('')
              .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
            const captionVariant =
              captionStyleMode === 'auto'
                ? (styleSeed + activeKaraokeWords.cueIdx) % 4
                : captionStyleMode;
            const containerCls =
              captionVariant === 0
                ? 'px-3 py-1 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]'
                : captionVariant === 1
                  ? 'px-3.5 py-1.5 rounded-2xl bg-slate-900/55 backdrop-blur-md border border-white/15 text-center text-sm sm:text-base font-bold tracking-tight leading-snug shadow-xl'
                  : captionVariant === 2
                    ? 'px-3.5 py-1.5 rounded-xl bg-neutral-950/60 backdrop-blur-sm border border-emerald-400/30 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug shadow-xl'
                    : 'px-3.5 py-1.5 rounded-xl bg-black/75 backdrop-blur-md border border-amber-400/35 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug shadow-xl';

            return (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
                <div
                  key={activeKaraokeWords.chunkKey}
                  style={{ fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', 'Plus Jakarta Sans', system-ui, sans-serif" }}
                  className={`${containerCls} animate-[fadeIn_0.15s_ease-out]`}
                >
                  {activeKaraokeWords.words.map((w, idx) => {
                    const isActive = idx === activeKaraokeWords.activeWordIdx;
                    const isSpoken = idx < activeKaraokeWords.activeWordIdx;
                    const activeCls =
                      captionVariant === 0
                        ? 'text-cyan-300 underline decoration-2 underline-offset-4 scale-105'
                        : captionVariant === 1
                          ? 'bg-sky-400 text-slate-950 scale-105 -translate-y-0.5 shadow-md'
                          : captionVariant === 2
                            ? 'text-emerald-300 scale-110 -translate-y-0.5'
                            : 'bg-amber-400 text-neutral-950 scale-110 -translate-y-0.5 shadow-md';

                    return (
                      <span
                        key={`${idx}-${w}`}
                        className={`inline-block mx-0.5 px-1.5 py-0.5 rounded-md transition-all duration-100 ${
                          isActive
                            ? activeCls
                            : isSpoken
                              ? 'text-white'
                              : 'text-white/55'
                        }`}
                      >
                        {w}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Transport Controls */}
        <div className="mt-3 flex flex-wrap items-center gap-2.5 text-white">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="w-8 h-8 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center justify-center transition shrink-0"
            title={playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 transition"
            title="Restart"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={duration}
            step={0.05}
            value={currentTime}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="flex-1 accent-amber-500 h-1.5 cursor-pointer"
          />

          <span className="text-[11px] font-mono text-neutral-300 tabular-nums">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>

          {/* Always-visible Audio Mute / Unmute Control */}
          <button
            type="button"
            onClick={() => setShowKaraokeCaptions((c) => !c)}
            className={`px-2 py-1.5 rounded-lg text-[10px] font-medium transition ${
              showKaraokeCaptions
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-white/10 text-neutral-300'
            }`}
            title="Toggle word-highlight subtitles"
          >
            CC
          </button>
          {showKaraokeCaptions && (
            <button
              type="button"
              onClick={() =>
                setCaptionStyleMode((prev) =>
                  prev === 'auto' ? 0 : prev === 0 ? 1 : prev === 1 ? 2 : prev === 2 ? 3 : 'auto'
                )
              }
              className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 text-[10px] font-medium transition"
              title="Cycle subtitle style (Auto rotates per scene)"
            >
              {captionStyleMode === 'auto'
                ? 'Style: Auto'
                : captionStyleMode === 0
                  ? 'Style: Minimal'
                  : captionStyleMode === 1
                    ? 'Style: Glass'
                    : captionStyleMode === 2
                      ? 'Style: Emerald'
                      : 'Style: Amber'}
            </button>
          )}
          <button
            type="button"
            data-testid="motion-player-mute-btn"
            onClick={() => setMuted((m) => !m)}
            aria-pressed={muted}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-medium transition ${
              muted
                ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                : 'bg-white/10 hover:bg-white/20 text-neutral-200'
            }`}
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{muted ? 'Muted' : 'Audio'}</span>
          </button>

          {!audioUrl && (
            <button
              type="button"
              onClick={() => void handleRestoreVoice()}
              disabled={restoringVoice}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-medium transition"
              title="Generate Voiceover Audio"
            >
              {restoringVoice ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Mic className="w-3 h-3" />
              )}
              <span>Add Voice</span>
            </button>
          )}
        </div>

        {/* Scene Jump Pills & Edit Scene Panel (with Voiceover Script + Design Editor) */}
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {artifact.scenes.map((sc, idx) => {
              const isActive = currentTime >= sc.startSec && currentTime <= sc.endSec;
              const isSelected = showSceneEditor && selectedSceneIdx === idx;
              return (
                <button
                  key={sc.id || idx}
                  type="button"
                  onClick={() => {
                    setSelectedSceneIdx(idx);
                    setShowSceneEditor(true);
                    handleSeek(sc.startSec + 0.05);
                  }}
                  className={`px-2 py-1 rounded-md text-[10px] font-medium transition ${
                    isSelected
                      ? 'bg-amber-400 text-neutral-950 font-semibold ring-2 ring-amber-300/60'
                      : isActive
                      ? 'bg-amber-500 text-neutral-950 font-semibold'
                      : 'bg-white/10 hover:bg-white/15 text-neutral-300'
                  }`}
                >
                  {idx + 1}. {sc.title}
                </button>
              );
            })}

            <button
              type="button"
              data-testid="motion-edit-scene-btn"
              onClick={() => setShowSceneEditor((s) => !s)}
              className={`ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold transition ${
                showSceneEditor
                  ? 'bg-amber-500 text-neutral-950'
                  : 'bg-white/10 hover:bg-white/20 text-amber-300'
              }`}
            >
              {showSceneEditor ? <X className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
              <span>{showSceneEditor ? 'Close Editor' : 'Edit Scene'}</span>
            </button>
          </div>

          {showSceneEditor && (
            <div
              data-testid="motion-scene-editor-panel"
              className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-3"
            >
              <div className="flex items-center justify-between text-[11px] text-amber-300 font-medium">
                <span>
                  {artifact.scenes[selectedSceneIdx]
                    ? `Editing Scene ${selectedSceneIdx + 1}: ${artifact.scenes[selectedSceneIdx].title}`
                    : 'Editing Video Scene & Voiceover'}
                </span>
                {artifact.scenes[selectedSceneIdx] && (
                  <span className="text-[10px] text-neutral-400 font-mono tabular-nums">
                    {artifact.scenes[selectedSceneIdx].startSec.toFixed(1)}s –{' '}
                    {artifact.scenes[selectedSceneIdx].endSec.toFixed(1)}s
                  </span>
                )}
              </div>

              {/* Voiceover Script Editor */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={`vo-script-${artifact.id}`}
                    className="text-[11px] font-medium text-neutral-200 flex items-center gap-1.5"
                  >
                    <Mic className="w-3 h-3 text-amber-400" />
                    <span>Voiceover Script</span>
                  </label>
                  {scriptDraft.trim() !== (artifact.script || '').trim() && (
                    <span className="text-[10px] text-amber-300">
                      Voiceover will regenerate on update
                    </span>
                  )}
                </div>
                <textarea
                  id={`vo-script-${artifact.id}`}
                  data-testid="motion-edit-script-input"
                  rows={3}
                  value={scriptDraft}
                  onChange={(e) => setScriptDraft(e.target.value)}
                  placeholder="Edit voiceover script in Bengali or English..."
                  className="w-full rounded-lg bg-black/45 border border-white/15 px-2.5 py-2 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60 resize-y"
                />
              </div>

              {/* Background / Design / Visual Edit Prompt */}
              <div className="space-y-1">
                <label
                  htmlFor={`scene-design-${artifact.id}`}
                  className="text-[11px] font-medium text-neutral-200 block"
                >
                  Background, Design &amp; Scene Changes
                </label>
                <textarea
                  id={`scene-design-${artifact.id}`}
                  data-testid="motion-edit-design-input"
                  rows={2}
                  value={sceneEditPrompt}
                  onChange={(e) => setSceneEditPrompt(e.target.value)}
                  placeholder="Change background color, lighting, animations, text style, or anything..."
                  className="w-full rounded-lg bg-black/45 border border-white/15 px-2.5 py-2 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60 resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSceneEditor(false)}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-200 text-[11px] font-medium transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="motion-scene-update-btn"
                  onClick={() => void handleEditSelectedScene()}
                  disabled={
                    (!sceneEditPrompt.trim() &&
                      scriptDraft.trim() === (artifact.script || '').trim()) ||
                    editing
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-45 transition"
                >
                  {editing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                  <span>{editing ? 'Updating...' : 'Update Design'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Prompt-based Full Video Design Editor */}
      <div className="p-3 border-t border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121] space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <input
            type="text"
            value={editPrompt}
            onChange={(e) => setEditPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleEditWithClaude({
                  customInstruction: editPrompt,
                  nextScript: scriptDraft,
                });
              }
            }}
            placeholder="Change video background, design, or style by prompt..."
            className="w-full min-w-0 sm:flex-1 rounded-xl bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-3 py-2 text-xs text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] outline-none focus:border-amber-500/60"
          />
          <button
            type="button"
            data-testid="motion-update-design-btn"
            onClick={() =>
              void handleEditWithClaude({
                customInstruction: editPrompt,
                nextScript: scriptDraft,
              })
            }
            disabled={
              (!editPrompt.trim() &&
                scriptDraft.trim() === (artifact.script || '').trim()) ||
              editing
            }
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition shrink-0"
          >
            {editing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>{editing ? 'Updating...' : 'Update Design'}</span>
          </button>
        </div>
        {editNotice && (
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            {editNotice}
          </div>
        )}
        {editError && (
          <div className="text-[11px] text-rose-500">{editError}</div>
        )}
      </div>
    </div>
  );
};
