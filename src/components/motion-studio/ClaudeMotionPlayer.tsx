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
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [showSceneEditor, setShowSceneEditor] = useState(false);
  const [sceneEditPrompt, setSceneEditPrompt] = useState('');
  const [exportingMp4, setExportingMp4] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);

  useEffect(() => {
    setArtifact(initialArtifact);
    setCurrentTime(0);
    setPlaying(false);
  }, [initialArtifact]);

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
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
          }
          postSeekToIframe(0, false);
          return 0;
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
    setPlaying((p) => !p);
  };

  const handleRestart = () => {
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
    setPlaying(true);
    postSeekToIframe(0, true);
  };

  const handleEditWithClaude = async (customInstruction?: string) => {
    const instr = (customInstruction ?? editPrompt).trim();
    if (!instr || editing) return;
    setEditing(true);
    setEditError(null);
    try {
      const res = await api.editClaudeMotionArtifact({
        currentArtifact: artifact,
        editInstruction: instr,
        modelId: selectedModelId,
      });
      setArtifact(res.artifact);
      onUpdateArtifact?.(res.artifact);
      if (customInstruction) {
        setSceneEditPrompt('');
      } else {
        setEditPrompt('');
      }
      setCurrentTime(0);
      setPlaying(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update motion artifact.');
    } finally {
      setEditing(false);
    }
  };

  const handleEditSelectedScene = async () => {
    const instr = sceneEditPrompt.trim();
    const targetScene = artifact.scenes[selectedSceneIdx];
    if (!instr || !targetScene) return;
    const scopedInstruction = `Modify ONLY Scene ${selectedSceneIdx + 1} ("${targetScene.title}", from ${targetScene.startSec}s to ${targetScene.endSec}s): ${instr}. Keep all other scenes unchanged.`;
    await handleEditWithClaude(scopedInstruction);
  };

  const handleRestoreVoice = async () => {
    if (!artifact.script || restoringVoice) return;
    setEditError(null);
    try {
      const res = await generateVoice(artifact.script, 'Kore');
      onUpdateAudio?.(res.audioUrl, res.waveformPeaks);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to generate voiceover.');
    }
  };

  const handleExportMp4 = async () => {
    if (exportingMp4) return;
    setExportingMp4(true);
    setExportProgress(0);
    setEditError(null);
    setPlaying(false);
    try {
      await exportMotionVideoToFile({
        title: artifact.title || 'claude-motion-video',
        width: artifact.width || 720,
        height: artifact.height || 1280,
        fps: 24,
        durationInSeconds: duration,
        audioUrl,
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
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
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
            {artifact.gptModelUsed && (
              <span className="px-1.5 py-0.5 rounded bg-[#F3F3F3] dark:bg-[#2a2a2a]">
                Script: {artifact.gptModelUsed}
              </span>
            )}
            {artifact.claudeModelUsed && (
              <span className="px-1.5 py-0.5 rounded bg-[#F3F3F3] dark:bg-[#2a2a2a]">
                Motion: {artifact.claudeModelUsed}
              </span>
            )}
            <span>{Math.round(duration)}s</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleExportMp4()}
            disabled={exportingMp4}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-50 transition"
            title="Download MP4 Video via Remotion Engine"
          >
            {exportingMp4 ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exportingMp4 ? `Downloading ${exportProgress}%` : 'Download MP4'}</span>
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

          {audioUrl ? (
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 transition"
              title={muted ? 'Unmute Voice' : 'Mute Voice'}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRestoreVoice()}
              disabled={restoringVoice}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-medium transition"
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

        {/* Scene Jump & Edit Pills */}
        {artifact.scenes.length > 0 && (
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
                onClick={() => setShowSceneEditor((s) => !s)}
                className={`ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold transition ${
                  showSceneEditor
                    ? 'bg-amber-500 text-neutral-950'
                    : 'bg-white/10 hover:bg-white/20 text-amber-300'
                }`}
              >
                {showSceneEditor ? <X className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                <span>{showSceneEditor ? 'Close Scene Edit' : 'Edit Scene'}</span>
              </button>
            </div>

            {showSceneEditor && artifact.scenes[selectedSceneIdx] && (
              <div className="rounded-xl bg-white/5 border border-white/10 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-amber-300 font-medium">
                  <span>
                    Editing Scene {selectedSceneIdx + 1}: {artifact.scenes[selectedSceneIdx].title}
                  </span>
                  <span className="text-[10px] text-neutral-400">
                    {artifact.scenes[selectedSceneIdx].startSec.toFixed(1)}s –{' '}
                    {artifact.scenes[selectedSceneIdx].endSec.toFixed(1)}s
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={sceneEditPrompt}
                    onChange={(e) => setSceneEditPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleEditSelectedScene();
                      }
                    }}
                    placeholder={`Edit Scene ${selectedSceneIdx + 1} (e.g. 'add a rocket animation', 'change background to blue')...`}
                    className="flex-1 rounded-lg bg-black/40 border border-white/15 px-2.5 py-1.5 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60"
                  />
                  <button
                    type="button"
                    onClick={() => void handleEditSelectedScene()}
                    disabled={!sceneEditPrompt.trim() || editing}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-45 transition shrink-0"
                  >
                    {editing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                    <span>Apply</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Prompt-based Full Video Design Editor */}
      <div className="p-3 border-t border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121] space-y-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={editPrompt}
            onChange={(e) => setEditPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleEditWithClaude();
              }
            }}
            placeholder="Change video design by prompt (e.g. 'cyberpunk neon theme', 'bigger Bangla text', 'add 3D cards')..."
            className="flex-1 rounded-xl bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-3 py-2 text-xs text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] outline-none focus:border-amber-500/60"
          />
          <button
            type="button"
            onClick={() => void handleEditWithClaude()}
            disabled={!editPrompt.trim() || editing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition shrink-0"
          >
            {editing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>Update Design</span>
          </button>
        </div>
        {editError && (
          <div className="text-[11px] text-rose-500">{editError}</div>
        )}
      </div>
    </div>
  );
};
