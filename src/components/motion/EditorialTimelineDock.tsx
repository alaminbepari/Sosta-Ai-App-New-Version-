import React, { useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  Mic,
  Music,
  Pause,
  Play,
  Repeat,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { SceneGraph, SceneGraphScene } from '../../../shared/sceneGraph';

export interface EditorialTimelineDockProps {
  sceneGraph: SceneGraph;
  segments: Array<{
    scene: SceneGraphScene;
    index: number;
    fromFrame: number;
    durationInFrames: number;
    startSec: number;
    endSec: number;
  }>;
  totalFrames: number;
  fps: number;
  currentFrame: number;
  activeSceneIndex: number;
  isPlaying: boolean;
  loop: boolean;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onSeekFrame: (frame: number) => void;
  onSelectScene: (index: number, seekFrame?: number) => void;
  trackMuted: { voiceover: boolean; musicSfx: boolean };
  onToggleTrackMute: (track: 'voiceover' | 'musicSfx') => void;
  trackHidden: { motionLayers: boolean };
  onToggleTrackHide: (track: 'motionLayers') => void;
  trackLocked: { scenes: boolean; motionLayers: boolean };
  onToggleTrackLock: (track: 'scenes' | 'motionLayers') => void;
}

export const EditorialTimelineDock: React.FC<EditorialTimelineDockProps> = ({
  sceneGraph,
  segments,
  totalFrames,
  fps,
  currentFrame,
  activeSceneIndex,
  isPlaying,
  loop,
  onTogglePlay,
  onToggleLoop,
  onSeekFrame,
  onSelectScene,
  trackMuted,
  onToggleTrackMute,
  trackHidden,
  onToggleTrackHide,
  trackLocked,
  onToggleTrackLock,
}) => {
  const [zoom, setZoom] = useState(1);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const safeTotal = Math.max(1, totalFrames);
  const playheadPct = Math.max(0, Math.min(100, (currentFrame / safeTotal) * 100));
  const totalSec = safeTotal / Math.max(1, fps);

  const seekFromPointer = (clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onSeekFrame(Math.round(ratio * (safeTotal - 1)));
  };

  const rulerTicks = Math.max(4, Math.ceil(totalSec / 2));

  return (
    <section className="bg-[#FAF9F6] border-t border-[#E5E1D8] flex flex-col select-none">
      {/* Timeline Top Controls */}
      <div className="px-4 py-2 border-b border-[#E5E1D8] bg-[#F4F1EA] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            className="w-7 h-7 rounded-full bg-[#D97757] hover:bg-[#c86647] text-white flex items-center justify-center transition shadow-sm"
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            className={`p-1.5 rounded-lg border text-xs transition ${
              loop
                ? 'bg-[#D97757]/15 border-[#D97757] text-[#D97757]'
                : 'bg-[#FAF9F6] border-[#E5E1D8] text-[#5C5852] hover:text-[#191919]'
            }`}
            title="Toggle Loop"
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <span className="text-xs font-mono text-[#5C5852] pl-1">
            {(currentFrame / fps).toFixed(1)}s / {totalSec.toFixed(1)}s
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#5C5852]">
          <ZoomOut className="w-3.5 h-3.5" />
          <input
            type="range"
            min={0.8}
            max={2.2}
            step={0.2}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            aria-label="Timeline zoom"
            className="w-24 accent-[#D97757]"
          />
          <ZoomIn className="w-3.5 h-3.5" />
        </div>
      </div>

      {/* 4-Track Scrollable Timeline */}
      <div className="overflow-x-auto px-3 py-2.5">
        <div
          className="relative space-y-1.5"
          style={{ minWidth: `${Math.round(100 * zoom)}%` }}
        >
          {/* Time Ruler (Click / Drag to Scrub) */}
          <div className="flex items-center gap-2">
            <div className="w-36 shrink-0 text-[10px] font-medium uppercase tracking-wider text-[#7A756D]">
              Timecode ({fps}fps)
            </div>
            <div
              ref={rulerRef}
              onPointerDown={(e) => {
                setDragging(true);
                e.currentTarget.setPointerCapture(e.pointerId);
                seekFromPointer(e.clientX);
              }}
              onPointerMove={(e) => {
                if (dragging) seekFromPointer(e.clientX);
              }}
              onPointerUp={() => setDragging(false)}
              className="flex-1 h-5 rounded bg-[#F4F1EA] border border-[#E5E1D8] relative cursor-ew-resize flex items-center justify-between px-2"
            >
              {Array.from({ length: rulerTicks + 1 }).map((_, idx) => (
                <span key={idx} className="text-[9px] font-mono text-[#7A756D]">
                  {Math.round((idx / rulerTicks) * totalSec)}s
                </span>
              ))}
            </div>
          </div>

          {/* Draggable Terracotta Playhead Line */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-[#D97757] z-20 pointer-events-none"
            style={{ left: `calc(152px + (100% - 152px) * ${playheadPct / 100})` }}
          >
            <div className="w-2.5 h-2.5 -ml-[4px] rounded-full bg-[#D97757] shadow" />
          </div>

          {/* Track 1: Scenes & Cuts */}
          <div className="flex items-stretch gap-2">
            <div className="w-36 shrink-0 flex items-center justify-between px-2 py-1.5 rounded-lg bg-[#F4F1EA] border border-[#E5E1D8] text-[11px] font-medium text-[#191919]">
              <span className="flex items-center gap-1.5 truncate">
                <Film className="w-3.5 h-3.5 text-[#D97757]" />
                Scenes &amp; Cuts
              </span>
              <button
                type="button"
                onClick={() => onToggleTrackLock('scenes')}
                className="text-[#7A756D] hover:text-[#191919]"
                title={trackLocked.scenes ? 'Unlock' : 'Lock'}
              >
                {trackLocked.scenes ? <Lock className="w-3 h-3 text-[#D97757]" /> : <Unlock className="w-3 h-3" />}
              </button>
            </div>
            <div className="flex-1 flex gap-1">
              {segments.map((seg) => {
                const widthPct = Math.max(8, (seg.durationInFrames / safeTotal) * 100);
                const isActive = seg.index === activeSceneIndex;
                return (
                  <button
                    key={seg.scene.id}
                    type="button"
                    onClick={() => onSelectScene(seg.index, seg.fromFrame)}
                    style={{ width: `${widthPct}%` }}
                    className={`h-9 px-2.5 rounded-lg border text-left flex items-center justify-between gap-1 transition relative ${
                      isActive
                        ? 'bg-[#D97757]/15 border-[#D97757] text-[#191919] font-semibold'
                        : 'bg-[#F4F1EA] border-[#E5E1D8] text-[#4A4742] hover:border-[#D97757]/50'
                    }`}
                  >
                    <span className="text-[11px] truncate">
                      {seg.index + 1}. {seg.scene.title}
                    </span>
                    {/* Keyframe diamonds */}
                    <span className="w-2 h-2 rotate-45 bg-[#D97757] shrink-0" title="Camera Keyframe" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Track 2: Motion Layers */}
          <div className="flex items-stretch gap-2">
            <div className="w-36 shrink-0 flex items-center justify-between px-2 py-1.5 rounded-lg bg-[#F4F1EA] border border-[#E5E1D8] text-[11px] font-medium text-[#191919]">
              <span className="flex items-center gap-1.5 truncate">
                <Layers className="w-3.5 h-3.5 text-[#6B7F6E]" />
                Motion Layers
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onToggleTrackHide('motionLayers')}
                  className="text-[#7A756D] hover:text-[#191919]"
                  title={trackHidden.motionLayers ? 'Show Layers' : 'Hide Layers'}
                >
                  {trackHidden.motionLayers ? <EyeOff className="w-3 h-3 text-[#D97757]" /> : <Eye className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTrackLock('motionLayers')}
                  className="text-[#7A756D] hover:text-[#191919]"
                >
                  {trackLocked.motionLayers ? <Lock className="w-3 h-3 text-[#D97757]" /> : <Unlock className="w-3 h-3" />}
                </button>
              </div>
            </div>
            <div className={`flex-1 flex gap-1 ${trackHidden.motionLayers ? 'opacity-40' : ''}`}>
              {segments.map((seg) => {
                const widthPct = Math.max(8, (seg.durationInFrames / safeTotal) * 100);
                return (
                  <div
                    key={`${seg.scene.id}-layers`}
                    style={{ width: `${widthPct}%` }}
                    className="h-8 px-2 rounded-lg bg-[#FAF9F6] border border-[#E5E1D8] flex items-center gap-1 overflow-hidden"
                  >
                    {seg.scene.layers.slice(0, 4).map((l) => (
                      <span
                        key={l.id}
                        className="px-1.5 py-0.5 rounded bg-[#F4F1EA] border border-[#E5E1D8] text-[9px] text-[#4A4742] truncate"
                      >
                        {l.role}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Track 3: Voiceover (Real Audio Waveform) */}
          <div className="flex items-stretch gap-2">
            <div className="w-36 shrink-0 flex items-center justify-between px-2 py-1.5 rounded-lg bg-[#F4F1EA] border border-[#E5E1D8] text-[11px] font-medium text-[#191919]">
              <span className="flex items-center gap-1.5 truncate">
                <Mic className="w-3.5 h-3.5 text-[#D97757]" />
                Voiceover
              </span>
              <button
                type="button"
                onClick={() => onToggleTrackMute('voiceover')}
                className="text-[#7A756D] hover:text-[#191919]"
                title={trackMuted.voiceover ? 'Unmute Voiceover' : 'Mute Voiceover'}
              >
                {trackMuted.voiceover ? (
                  <VolumeX className="w-3 h-3 text-[#D97757]" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
              </button>
            </div>
            <div className={`flex-1 flex gap-1 ${trackMuted.voiceover ? 'opacity-40' : ''}`}>
              {segments.map((seg) => {
                const widthPct = Math.max(8, (seg.durationInFrames / safeTotal) * 100);
                const peaks =
                  seg.scene.waveformPeaks && seg.scene.waveformPeaks.length > 0
                    ? seg.scene.waveformPeaks
                    : Array.from({ length: 24 }, (_, k) =>
                        seg.scene.narrationScript ? 0.2 + ((k * 7) % 5) * 0.14 : 0.1
                      );
                return (
                  <button
                    key={`${seg.scene.id}-voice`}
                    type="button"
                    onClick={() => onSelectScene(seg.index, seg.fromFrame)}
                    style={{ width: `${widthPct}%` }}
                    className={`h-8 px-2 rounded-lg border flex items-center gap-[2px] overflow-hidden ${
                      seg.scene.audioDataUrl
                        ? 'bg-[#D97757]/10 border-[#D97757]/40'
                        : 'bg-[#F4F1EA] border-[#E5E1D8]'
                    }`}
                    title={seg.scene.narrationScript || 'No narration'}
                  >
                    {peaks.slice(0, 32).map((p, idx) => (
                      <span
                        key={idx}
                        className="flex-1 rounded-full bg-[#D97757]"
                        style={{
                          height: `${Math.max(15, Math.round(p * 100))}%`,
                          opacity: seg.scene.audioDataUrl ? 0.85 : 0.3,
                        }}
                      />
                    ))}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Track 4: Music & SFX */}
          <div className="flex items-stretch gap-2">
            <div className="w-36 shrink-0 flex items-center justify-between px-2 py-1.5 rounded-lg bg-[#F4F1EA] border border-[#E5E1D8] text-[11px] font-medium text-[#191919]">
              <span className="flex items-center gap-1.5 truncate">
                <Music className="w-3.5 h-3.5 text-[#6B7F6E]" />
                Music &amp; SFX
              </span>
              <button
                type="button"
                onClick={() => onToggleTrackMute('musicSfx')}
                className="text-[#7A756D] hover:text-[#191919]"
                title={trackMuted.musicSfx ? 'Unmute Music & SFX' : 'Mute Music & SFX'}
              >
                {trackMuted.musicSfx ? (
                  <VolumeX className="w-3 h-3 text-[#D97757]" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
              </button>
            </div>
            <div className={`flex-1 flex gap-1 ${trackMuted.musicSfx ? 'opacity-40' : ''}`}>
              {segments.map((seg) => {
                const widthPct = Math.max(8, (seg.durationInFrames / safeTotal) * 100);
                return (
                  <div
                    key={`${seg.scene.id}-sfx`}
                    style={{ width: `${widthPct}%` }}
                    className="h-7 px-2 rounded-lg bg-[#F4F1EA] border border-[#E5E1D8] flex items-center gap-1.5 overflow-hidden"
                  >
                    {sceneGraph.projectMeta.ambientMusicEnabled && (
                      <span className="text-[9px] font-medium text-[#6B7F6E] shrink-0">
                        Ambient
                      </span>
                    )}
                    {seg.scene.sfxCues.map((cue) => (
                      <span
                        key={cue.id}
                        className="px-1.5 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E1D8] text-[9px] text-[#191919] truncate"
                      >
                        ♪ {cue.label}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
