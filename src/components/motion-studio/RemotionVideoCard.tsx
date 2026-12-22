import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  Download,
  Loader2,
  Mic,
  Music,
  Pencil,
  RotateCw,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type {
  FacetalkAnimationPlan,
  FacetalkBgmMood,
  FacetalkCharacterExpression,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkSceneItem,
  FacetalkSceneType,
} from '../../../shared/facetalk';
import { useAppVoiceEngine } from '../../hooks/useAppVoiceEngine';
import { api } from '../../lib/api';
import { mixMotionAudioTracksToWavUrl } from '../../lib/motionAudioMixer';
import { exportMotionVideoToFile } from '../../lib/videoExporter';
import { notifyUser } from '../NotificationCenter';
import { FacetalkComposition } from '../remotion/FacetalkComposition';

export interface RemotionVideoCardProps {
  plan: FacetalkAnimationPlan;
  audioUrl?: string;
  waveformPeaks?: number[];
  modelUsed?: string;
  selectedModelId?: string;
  onUpdatePlan?: (updated: FacetalkAnimationPlan) => void;
  onUpdateAudio?: (audioUrl: string, waveformPeaks: number[]) => void;
}

const CHAR_OPTIONS: Array<{ id: FacetalkCharacterRole; label: string }> = [
  { id: 'boy', label: 'Boy' },
  { id: 'girl', label: 'Girl' },
  { id: 'founder', label: 'Founder' },
  { id: 'robot', label: 'Robot' },
  { id: 'elder', label: 'Elder' },
  { id: 'teacher', label: 'Teacher' },
];

const SCENE_TYPE_OPTIONS: Array<{ id: FacetalkSceneType; label: string }> = [
  { id: 'cartoon-story', label: '2D Cartoon Story (Multi-Char + Props)' },
  { id: '3d-stage', label: '3D Stage (WebGL/CSS3D)' },
  { id: 'intro-kinetic', label: 'Intro Kinetic' },
  { id: 'cartoon-facetalk', label: '2D Cartoon Facetalk' },
  { id: 'feature-cards', label: 'Feature Cards' },
  { id: 'split-stat', label: 'Stat Highlight' },
  { id: 'outro-cta', label: 'Outro Callout' },
];

const ENV_OPTIONS: Array<{ id: FacetalkEnvironmentType; label: string }> = [
  { id: 'none', label: 'Env: Auto / None' },
  { id: 'village-morning', label: 'Village Morning' },
  { id: 'forest-trail', label: 'Forest Trail' },
  { id: 'classroom', label: 'Classroom' },
  { id: 'city-street', label: 'City Street' },
  { id: 'office-studio', label: 'Office Studio' },
  { id: 'home-living', label: 'Home Living' },
  { id: 'night-sky', label: 'Night Sky' },
  { id: 'market-bazaar', label: 'Market Bazaar' },
  { id: 'space-cosmos', label: 'Space Cosmos' },
  { id: 'cyber-lab', label: 'Cyber Lab' },
];

const EXPRESSION_OPTIONS: FacetalkCharacterExpression[] = [
  'happy',
  'excited',
  'confused',
  'angry',
  'calm',
  'surprised',
];

const BG_THEMES: Array<{ id: FacetalkSceneItem['bgTheme']; label: string }> = [
  { id: 'warm-amber', label: 'Warm Amber' },
  { id: 'midnight-slate', label: 'Midnight Slate' },
  { id: 'emerald-studio', label: 'Emerald Studio' },
  { id: 'crimson-promo', label: 'Crimson Promo' },
];

const BGM_OPTIONS: Array<{ id: FacetalkBgmMood; label: string }> = [
  { id: 'upbeat-cartoon', label: 'BGM: Upbeat Cartoon' },
  { id: 'village-folk', label: 'BGM: Village Folk' },
  { id: 'emotional-story', label: 'BGM: Emotional Story' },
  { id: 'tech-pulse', label: 'BGM: Tech Pulse' },
  { id: 'cinematic-epic', label: 'BGM: Cinematic Epic' },
];

export const RemotionVideoCard: React.FC<RemotionVideoCardProps> = ({
  plan: initialPlan,
  audioUrl,
  waveformPeaks,
  modelUsed,
  selectedModelId,
  onUpdatePlan,
  onUpdateAudio,
}) => {
  const { generateVoice, isGenerating: restoringVoice } = useAppVoiceEngine();
  const playerRef = useRef<PlayerRef | null>(null);
  const playerStageRef = useRef<HTMLDivElement | null>(null);
  const [plan, setPlan] = useState<FacetalkAnimationPlan>(initialPlan);
  const [muted, setMuted] = useState(false);
  const [enableSfx, setEnableSfx] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);
  const [aiEditPrompt, setAiEditPrompt] = useState('');
  const [aiEditing, setAiEditing] = useState(false);
  const [renderVersion, setRenderVersion] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    setPlan(initialPlan);
  }, [initialPlan]);

  const commitPlan = (updater: (prev: FacetalkAnimationPlan) => FacetalkAnimationPlan) => {
    setPlan((prev) => {
      const next = updater(prev);
      onUpdatePlan?.(next);
      return next;
    });
  };

  const dims = useMemo(() => {
    if (plan.aspectRatio === '9:16') return { width: 1080, height: 1920 };
    if (plan.aspectRatio === '1:1') return { width: 1080, height: 1080 };
    return { width: 1920, height: 1080 };
  }, [plan.aspectRatio]);

  const fps = plan.fps || 30;
  const durationInFrames = Math.max(fps * 2, Math.round((plan.durationInSeconds || 8) * fps));
  const safeSceneIdx = Math.max(0, Math.min(plan.scenes.length - 1, selectedSceneIdx));
  const activeScene = plan.scenes[safeSceneIdx];

  const handleAiEditAndRerender = async () => {
    const instr = aiEditPrompt.trim();
    if (!instr || aiEditing) return;
    setAiEditing(true);
    setExportNote(null);
    try {
      const res = await api.editFacetalkAnimation({
        currentPlan: plan,
        editInstruction: instr,
        modelId: selectedModelId,
      });
      setPlan(res.plan);
      onUpdatePlan?.(res.plan);
      setRenderVersion((v) => v + 1);
      setAiEditPrompt('');
      setExportNote('Video upgraded & re-rendered!');
      setTimeout(() => {
        playerRef.current?.seekTo(0);
      }, 60);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'AI edit failed.');
    } finally {
      setAiEditing(false);
    }
  };

  const handleRestoreVoice = async () => {
    const scriptText =
      plan.subtitles?.map((s) => s.text).join(' ').trim() ||
      plan.scenes?.map((s) => s.headline).join('. ').trim() ||
      plan.title;
    if (!scriptText) return;
    setExportNote(null);
    try {
      const voiceRes = await generateVoice(scriptText, 'Kore');
      onUpdateAudio?.(voiceRes.audioUrl, voiceRes.waveformPeaks);
      setRenderVersion((v) => v + 1);
      setExportNote(`Voice restored (${voiceRes.engineLabel})!`);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Failed to generate voice.');
    }
  };

  const handleExportMp4 = async () => {
    if (exporting) return;
    setExporting(true);
    setExportProgress(0);
    setExportNote('Mixing audio & rendering Remotion frames to MP4...');
    let revokeMixedAudio: (() => void) | null = null;
    try {
      playerRef.current?.pause();
      const exportFps = 60;
      const totalDur = Math.max(2, plan.durationInSeconds || 8);
      let exportAudioUrl = muted ? undefined : audioUrl;
      if (!muted) {
        try {
          const mixed = await mixMotionAudioTracksToWavUrl({
            durationSec: totalDur,
            voiceoverAudioUrl: audioUrl,
            bgmMood: plan.bgmMood || 'tech-pulse',
            sfxEvents: (plan.scenes || []).map((s, idx) => ({
              timeSec: s.startSec,
              cue: idx === 0 ? 'impact' : 'whoosh',
            })),
          });
          exportAudioUrl = mixed.audioUrl;
          revokeMixedAudio = mixed.revoke;
        } catch {
          // Fall back to raw voiceover audioUrl
        }
      }
      const res = await exportMotionVideoToFile({
        title: plan.title || 'remotion-motion-video',
        width: dims.width,
        height: dims.height,
        fps: exportFps,
        durationInSeconds: totalDur,
        audioUrl: exportAudioUrl,
        getTargetElement: () => playerStageRef.current,
        onSeek: (timeSec) => {
          const targetFrame = Math.min(
            durationInFrames - 1,
            Math.max(0, Math.round(timeSec * fps))
          );
          playerRef.current?.seekTo(targetFrame);
        },
        onProgress: (pct) => {
          setExportProgress(pct);
        },
      });
      setExportNote(`Exported ${res.extension.toUpperCase()} (${res.filename})!`);
      notifyUser({
        title: 'Remotion Video Exported',
        message: `${res.filename} exported with synced voiceover, BGM & SFX.`,
        type: 'success',
      });
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      revokeMixedAudio?.();
      setExporting(false);
      setExportProgress(0);
    }
  };

  return (
    <div className="rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] p-4 space-y-3 shadow-sm">
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
          <Sparkles className="w-3.5 h-3.5" />
          <span className="truncate max-w-[220px]">{plan.title}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#6B6B6B] dark:text-neutral-400">
          <span>{plan.aspectRatio}</span>
          <span>·</span>
          <span>{plan.scenes.length} scenes</span>
          <span>·</span>
          <span>{plan.durationInSeconds.toFixed(1)}s</span>
          {modelUsed && (
            <>
              <span>·</span>
              <span className="text-[#0D0D0D] dark:text-neutral-300 font-medium">Duo AI</span>
            </>
          )}
        </div>
      </div>

      {/* Director Tools & Reference Badge */}
      {((plan.directorToolsUsed && plan.directorToolsUsed.length > 0) || plan.referenceSummary) && (
        <div className="space-y-1.5">
          {plan.directorToolsUsed && plan.directorToolsUsed.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              {plan.directorToolsUsed.map((tool) => (
                <span
                  key={tool}
                  className="px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 font-medium"
                >
                  {tool}
                </span>
              ))}
            </div>
          )}
          {plan.referenceSummary && (
            <p className="text-[11px] text-[#5C5C5C] dark:text-neutral-400 bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] rounded-lg px-2.5 py-1.5 line-clamp-2">
              <span className="font-semibold text-amber-600 dark:text-amber-400">Ref Analyzed: </span>
              {plan.referenceSummary}
            </p>
          )}
        </div>
      )}

      {/* Interactive Remotion Player Stage */}
      <div className="flex justify-center bg-[#EFEFEF] dark:bg-[#171717] rounded-xl border border-[#E5E5E5] dark:border-[#2e2e2e] p-3">
        <div
          ref={playerStageRef}
          className="relative rounded-lg overflow-hidden bg-black shadow-lg"
          style={{
            width:
              plan.aspectRatio === '9:16'
                ? '260px'
                : plan.aspectRatio === '1:1'
                ? '340px'
                : '100%',
            maxWidth: '100%',
            aspectRatio: `${dims.width} / ${dims.height}`,
          }}
        >
          <Player
            key={`player-${renderVersion}`}
            ref={playerRef}
            component={FacetalkComposition}
            inputProps={{
              plan,
              audioUrl,
              waveformPeaks,
              muted,
              enableSfx,
            }}
            durationInFrames={durationInFrames}
            fps={fps}
            compositionWidth={dims.width}
            compositionHeight={dims.height}
            style={{ width: '100%', height: '100%' }}
            controls
            autoPlay={false}
            loop
          />
        </div>
      </div>

      {/* Bottom Controls: Character Switcher + Edit Video + SFX + Mute + Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">Character:</span>
          {CHAR_OPTIONS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => commitPlan((prev) => ({ ...prev, characterStyle: ch.id }))}
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition ${
                plan.characterStyle === ch.id
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-700 dark:text-amber-300'
                  : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleRestoreVoice()}
            disabled={restoringVoice}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
              !audioUrl
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300 animate-pulse'
                : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white'
            }`}
            title={audioUrl ? 'Regenerate Voiceover' : 'Voice missing — Click to generate voiceover'}
          >
            {restoringVoice ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
            <span>{audioUrl ? 'Re-Voice' : 'Add Voice'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsEditing((e) => !e)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
              isEditing
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-700 dark:text-amber-300'
                : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white'
            }`}
            title="Edit Scenes"
          >
            {isEditing ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            <span>Edit</span>
          </button>

          <button
            type="button"
            onClick={() => setEnableSfx((s) => !s)}
            className={`p-2 rounded-lg border transition ${
              enableSfx
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400'
                : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#8E8E93]'
            }`}
            title={enableSfx ? 'SFX & Music On' : 'SFX & Music Off'}
          >
            <Music className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="p-2 rounded-lg bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white transition"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-500" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => void handleExportMp4()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs transition disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? `Downloading ${exportProgress}%` : 'Download MP4'}</span>
          </button>
        </div>
      </div>

      {/* Inline Video Scene Editor + AI Edit & Re-render */}
      {isEditing && activeScene && (
        <div className="p-3 rounded-xl bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] space-y-3">
          {/* AI Edit & Re-render Bar */}
          <div className="flex flex-col sm:flex-row gap-2 pb-2.5 border-b border-[#E5E5E5] dark:border-[#2e2e2e]">
            <input
              type="text"
              value={aiEditPrompt}
              onChange={(e) => setAiEditPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAiEditAndRerender();
                }
              }}
              placeholder="AI Edit & Re-render (e.g. Add robot + laptop in scene 2, night-sky env)..."
              className="flex-1 rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-xs text-[#0D0D0D] dark:text-white outline-none focus:border-amber-500/60"
            />
            <button
              type="button"
              onClick={() => void handleAiEditAndRerender()}
              disabled={aiEditing || !aiEditPrompt.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs transition disabled:opacity-50 shrink-0"
            >
              {aiEditing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>{aiEditing ? 'Re-rendering...' : 'AI Edit & Re-render'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRenderVersion((v) => v + 1);
                setExportNote('Player re-rendered from current edits.');
              }}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] text-xs text-[#5C5C5C] dark:text-neutral-300 hover:text-[#0D0D0D] dark:hover:text-white transition shrink-0"
              title="Re-render Player"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Re-render</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {plan.scenes.map((sc, idx) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => {
                    setSelectedSceneIdx(idx);
                    playerRef.current?.seekTo(Math.round(sc.startSec * fps));
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                    idx === safeSceneIdx
                      ? 'bg-amber-500 text-neutral-950 border-amber-500 font-semibold'
                      : 'bg-[#FAFAFA] dark:bg-[#212121] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-300'
                  }`}
                >
                  Scene {idx + 1}
                </button>
              ))}
            </div>

            <select
              value={plan.bgmMood || 'upbeat-cartoon'}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  bgmMood: e.target.value as FacetalkBgmMood,
                }))
              }
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2 py-1 text-[11px] text-[#0D0D0D] dark:text-white outline-none"
            >
              {BGM_OPTIONS.map((bm) => (
                <option key={bm.id} value={bm.id}>
                  {bm.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={activeScene.headline}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx ? { ...s, headline: e.target.value } : s
                  ),
                }))
              }
              placeholder="Scene Headline"
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-xs text-[#0D0D0D] dark:text-white outline-none"
            />
            <input
              type="text"
              value={activeScene.subline || ''}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx ? { ...s, subline: e.target.value } : s
                  ),
                }))
              }
              placeholder="Badge / Subline"
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-xs text-[#0D0D0D] dark:text-white outline-none"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select
              value={activeScene.sceneType}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx ? { ...s, sceneType: e.target.value as FacetalkSceneType } : s
                  ),
                }))
              }
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2 py-1.5 text-[11px] text-[#0D0D0D] dark:text-white outline-none"
            >
              {SCENE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={activeScene.environment || 'none'}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx
                      ? { ...s, environment: e.target.value as FacetalkEnvironmentType }
                      : s
                  ),
                }))
              }
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2 py-1.5 text-[11px] text-[#0D0D0D] dark:text-white outline-none"
            >
              {ENV_OPTIONS.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.label}
                </option>
              ))}
            </select>

            <select
              value={activeScene.expression}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx
                      ? { ...s, expression: e.target.value as FacetalkCharacterExpression }
                      : s
                  ),
                }))
              }
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2 py-1.5 text-[11px] text-[#0D0D0D] dark:text-white outline-none"
            >
              {EXPRESSION_OPTIONS.map((ex) => (
                <option key={ex} value={ex}>
                  Expr: {ex}
                </option>
              ))}
            </select>

            <select
              value={activeScene.bgTheme}
              onChange={(e) =>
                commitPlan((prev) => ({
                  ...prev,
                  scenes: prev.scenes.map((s, i) =>
                    i === safeSceneIdx
                      ? { ...s, bgTheme: e.target.value as FacetalkSceneItem['bgTheme'] }
                      : s
                  ),
                }))
              }
              className="rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2 py-1.5 text-[11px] text-[#0D0D0D] dark:text-white outline-none"
            >
              {BG_THEMES.map((th) => (
                <option key={th.id} value={th.id}>
                  {th.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {exportNote && <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{exportNote}</p>}
    </div>
  );
};
