import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Play, Sparkles } from 'lucide-react';
import { MOTION_VOICE_OPTIONS, type MotionVoiceName } from '../../../shared/motionVideo';

export interface VoiceCardProps {
  script: string;
  audioUrl: string;
  durationInSeconds: number;
  voicePreset: MotionVoiceName;
  engineLabel?: string;
  resolvedEmotion?: string;
  waveformPeaks: number[];
  isRegenerating?: boolean;
  isAnimating?: boolean;
  onSelectVoicePreset: (preset: MotionVoiceName) => void;
  onAnimateWithVoice: () => void;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export const VoiceCard: React.FC<VoiceCardProps> = ({
  script,
  audioUrl,
  durationInSeconds,
  voicePreset,
  engineLabel,
  resolvedEmotion,
  waveformPeaks,
  isRegenerating = false,
  isAnimating = false,
  onSelectVoicePreset,
  onAnimateWithVoice,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [audioUrl]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      void el.play();
      setPlaying(true);
    }
  };

  const progressPct =
    durationInSeconds > 0 ? Math.min(100, (currentTime / durationInSeconds) * 100) : 0;

  return (
    <div className="rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] p-4 space-y-3.5 shadow-sm">
      <audio
        ref={audioRef}
        src={audioUrl}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />

      {/* Top Meta Row */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
          <Mic className="w-3.5 h-3.5" />
          <span>AI Voiceover Ready</span>
          {resolvedEmotion && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] capitalize">
              {resolvedEmotion}
            </span>
          )}
        </div>
        <span className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 truncate">
          {engineLabel || voicePreset}
        </span>
      </div>

      {/* AI-Written Script Preview */}
      <p className="text-xs text-[#262626] dark:text-neutral-300 leading-relaxed">{script}</p>

      {/* Custom Waveform Audio Player */}
      <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e]">
        <button
          type="button"
          onClick={togglePlay}
          disabled={isRegenerating}
          className="w-9 h-9 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center justify-center shrink-0 transition disabled:opacity-50"
          aria-label={playing ? 'Pause voice' : 'Play voice'}
        >
          {isRegenerating ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : playing ? (
            <Pause className="w-4 h-4" />
          ) : (
            <Play className="w-4 h-4 ml-0.5" />
          )}
        </button>

        {/* Interactive Waveform Bars */}
        <div
          className="flex-1 h-9 flex items-center gap-[2px] cursor-pointer"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const targetSec = ratio * durationInSeconds;
            if (audioRef.current) {
              audioRef.current.currentTime = targetSec;
              setCurrentTime(targetSec);
            }
          }}
          role="slider"
          aria-label="Audio waveform scrubber"
          aria-valuenow={Math.round(currentTime)}
          aria-valuemin={0}
          aria-valuemax={Math.round(durationInSeconds)}
        >
          {waveformPeaks.map((peak, idx) => {
            const barPct = (idx / Math.max(1, waveformPeaks.length)) * 100;
            const active = barPct <= progressPct;
            return (
              <div
                key={idx}
                className={`flex-1 rounded-full transition-colors ${
                  active
                    ? 'bg-amber-500 dark:bg-amber-400'
                    : 'bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-500'
                }`}
                style={{ height: `${Math.max(18, Math.round(peak * 100))}%` }}
              />
            );
          })}
        </div>

        <span className="text-[11px] font-mono text-[#6B6B6B] dark:text-neutral-400 shrink-0">
          {fmtSec(currentTime)} / {fmtSec(durationInSeconds)}
        </span>
      </div>

      {/* Quick Voice Preset Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 mr-1">Tone:</span>
        {MOTION_VOICE_OPTIONS.map((opt) => {
          const active = opt.id === voicePreset;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={isRegenerating}
              onClick={() => onSelectVoicePreset(opt.id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                active
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-700 dark:text-amber-300'
                  : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#5C5C5C] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Primary CTA: Animate with this Voice (Facetalk) */}
      <button
        type="button"
        onClick={onAnimateWithVoice}
        disabled={isAnimating || isRegenerating}
        className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-neutral-950 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
      >
        {isAnimating ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Creating Facetalk Animation...</span>
          </>
        ) : (
          <>
            <Sparkles className="w-4 h-4" />
            <span>Animate with this Voice (Facetalk)</span>
          </>
        )}
      </button>
    </div>
  );
};
