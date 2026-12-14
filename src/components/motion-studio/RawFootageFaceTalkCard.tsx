import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  Download,
  Loader2,
  Pencil,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  RawFootageFaceTalkPlan,
  RawFootageFaceTalkTheme,
} from '../../../shared/facetalk';
import { exportRawFootageFaceTalkToFile } from '../../lib/videoExporter';
import { RawFootageFaceTalkComposition } from '../remotion/RawFootageFaceTalkComposition';

export interface RawFootageFaceTalkCardProps {
  plan: RawFootageFaceTalkPlan;
  footageUrl?: string;
  footageName?: string;
  onUpdatePlan?: (updated: RawFootageFaceTalkPlan) => void;
  onReattachFootage?: (footageUrl: string, footageName: string, durationSec: number) => void;
}

const THEME_OPTIONS: Array<{ id: RawFootageFaceTalkTheme; label: string; dot: string }> = [
  { id: 'studio-amber', label: 'Amber', dot: 'bg-amber-400' },
  { id: 'clean-white', label: 'Clean', dot: 'bg-white border border-slate-300' },
  { id: 'editorial-indigo', label: 'Indigo', dot: 'bg-indigo-500' },
  { id: 'creator-emerald', label: 'Emerald', dot: 'bg-emerald-500' },
];

export const RawFootageFaceTalkCard: React.FC<RawFootageFaceTalkCardProps> = ({
  plan: initialPlan,
  footageUrl,
  footageName,
  onUpdatePlan,
  onReattachFootage,
}) => {
  const playerRef = useRef<PlayerRef | null>(null);
  const reattachInputRef = useRef<HTMLInputElement | null>(null);
  const [plan, setPlan] = useState<RawFootageFaceTalkPlan>(initialPlan);
  const [muted, setMuted] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    setPlan(initialPlan);
  }, [initialPlan]);

  const commitPlan = (updater: (prev: RawFootageFaceTalkPlan) => RawFootageFaceTalkPlan) => {
    setPlan((prev) => {
      const next = updater(prev);
      onUpdatePlan?.(next);
      return next;
    });
  };

  const dims = useMemo(() => {
    if (plan.aspectRatio === '9:16') return { width: 720, height: 1280 };
    if (plan.aspectRatio === '1:1') return { width: 1080, height: 1080 };
    return { width: 1280, height: 720 };
  }, [plan.aspectRatio]);

  const fps = plan.fps || 30;
  const durationInFrames = Math.max(fps * 2, Math.round((plan.durationInSeconds || 10) * fps));

  const handleReattachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('video/')) {
      setStatusNote('Please select a valid video file (MP4, WebM, or MOV).');
      return;
    }
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) && probe.duration > 1 ? probe.duration : plan.durationInSeconds;
      onReattachFootage?.(url, file.name, dur);
      setStatusNote('Raw footage re-attached.');
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      setStatusNote('Unable to read selected video file.');
    };
    probe.src = url;
  };

  const handleExportMp4 = async () => {
    if (exporting) return;
    if (!footageUrl) {
      setStatusNote('Please re-attach your raw footage video before exporting.');
      return;
    }
    setExporting(true);
    setExportProgress(0);
    setStatusNote('Compositing raw footage, audio & motion overlays to MP4...');
    try {
      playerRef.current?.pause();
      const res = await exportRawFootageFaceTalkToFile({
        videoUrl: footageUrl,
        plan,
        width: dims.width,
        height: dims.height,
        onProgress: (pct) => setExportProgress(pct),
      });
      setStatusNote(`Downloaded ${res.extension.toUpperCase()} (${res.filename})`);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      setExporting(false);
      setExportProgress(0);
    }
  };

  return (
    <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#1e1e1e] overflow-hidden shadow-sm">
      <input
        ref={reattachInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={handleReattachFile}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="text-xs font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
              {plan.title}
            </h3>
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold">
              {plan.aspectRatio}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-[#6B6B6B] dark:text-neutral-400">
            <span className="px-1.5 py-0.5 rounded bg-[#F3F3F3] dark:bg-[#2a2a2a] font-medium text-[#0D0D0D] dark:text-neutral-200">
              Duo AI · Head Talk
            </span>
            <span>·</span>
            <span>{Math.round(plan.durationInSeconds)}s</span>
            {footageName && (
              <>
                <span>·</span>
                <span className="truncate max-w-[140px]">{footageName}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!footageUrl && (
            <button
              type="button"
              onClick={() => reattachInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-[11px] font-semibold transition hover:bg-amber-500/20"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Re-attach Clip</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportMp4()}
            disabled={exporting || !footageUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-50 transition"
            title="Download MP4 Head Talk Video"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? `Exporting ${exportProgress}%` : 'Download MP4'}</span>
          </button>
        </div>
      </div>

      {/* Remotion Player Stage */}
      <div className="p-4 bg-[#0B0F19] flex justify-center">
        <div
          className="relative rounded-xl overflow-hidden bg-black border border-white/10 shadow-2xl"
          style={{
            width:
              plan.aspectRatio === '9:16'
                ? '265px'
                : plan.aspectRatio === '1:1'
                ? '340px'
                : '100%',
            maxWidth: '100%',
            aspectRatio: `${dims.width} / ${dims.height}`,
          }}
        >
          <Player
            ref={playerRef}
            component={RawFootageFaceTalkComposition}
            inputProps={{
              plan,
              footageUrl,
              muted,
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

      {/* Quick Overlay Controls */}
      <div className="px-4 py-3 bg-white dark:bg-[#212121] border-t border-[#E5E5E5] dark:border-[#2e2e2e] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Theme Switcher */}
          <div className="flex flex-wrap items-center gap-1">
            {THEME_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => commitPlan((p) => ({ ...p, theme: t.id }))}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border transition ${
                  plan.theme === t.id
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                    : 'bg-[#FAFAFA] dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-400'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${t.dot}`} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {/* Toggles + Mute + Edit */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['showCaptions', 'Captions'],
                ['enableDynamicZoom', 'Auto Zoom'],
                ['showLowerThird', 'Lower-Third'],
                ['showProgressBar', 'Progress'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => commitPlan((p) => ({ ...p, [key]: !p[key] }))}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border transition ${
                  plan[key]
                    ? 'bg-[#3B3B5E]/15 border-[#3B3B5E]/40 text-[#0D0D0D] dark:text-neutral-100'
                    : 'bg-[#FAFAFA] dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#8E8E93]'
                }`}
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="p-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#171717] text-[#5C5C5C] dark:text-neutral-300"
              title={muted ? 'Unmute footage audio' : 'Mute footage audio'}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-500" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setShowEditor((s) => !s)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                showEditor
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-700 dark:text-amber-300'
                  : 'bg-[#FAFAFA] dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-300'
              }`}
            >
              {showEditor ? <X className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
              <span>Edit Text</span>
            </button>
          </div>
        </div>

        {/* Inline Speaker & Captions Editor */}
        {showEditor && (
          <div className="pt-2.5 border-t border-[#E5E5E5] dark:border-[#2e2e2e] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={plan.speakerName || ''}
                onChange={(e) => commitPlan((p) => ({ ...p, speakerName: e.target.value }))}
                placeholder="Speaker Name"
                className="rounded-lg bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-xs outline-none focus:border-amber-500/60"
              />
              <input
                type="text"
                value={plan.speakerRole || ''}
                onChange={(e) => commitPlan((p) => ({ ...p, speakerRole: e.target.value }))}
                placeholder="Speaker Tagline / Role"
                className="rounded-lg bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-xs outline-none focus:border-amber-500/60"
              />
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {plan.captions.map((cap, idx) => (
                <div key={cap.id} className="flex items-center gap-2">
                  <span className="text-[10px] font-mono text-[#8E8E93] w-16 shrink-0 tabular-nums">
                    {cap.startSec.toFixed(1)}s–{cap.endSec.toFixed(1)}s
                  </span>
                  <input
                    type="text"
                    value={cap.text}
                    onChange={(e) =>
                      commitPlan((p) => ({
                        ...p,
                        captions: p.captions.map((c, i) =>
                          i === idx ? { ...c, text: e.target.value } : c
                        ),
                      }))
                    }
                    className="flex-1 rounded-lg bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1 text-xs outline-none focus:border-amber-500/60"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {statusNote && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">{statusNote}</p>
        )}
      </div>
    </div>
  );
};
