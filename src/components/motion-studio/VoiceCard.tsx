import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Loader2, Pause, Play, Volume2 } from 'lucide-react';
import type { MotionVoiceName } from '../../../shared/motionVideo';

export interface VoiceCardProps {
  script: string;
  audioUrl: string;
  durationInSeconds: number;
  voicePreset?: MotionVoiceName;
  engineLabel?: string;
  resolvedEmotion?: string;
  tokensUsed?: number;
  waveformPeaks: number[];
  isAnimating?: boolean;
  onAnimateWithVoice: () => void;
}

export const VoiceCard: React.FC<VoiceCardProps> = ({
  script,
  audioUrl,
  durationInSeconds,
  tokensUsed,
  waveformPeaks,
  isAnimating = false,
  onAnimateWithVoice,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownloadAudio = async () => {
    if (!audioUrl || isDownloading) return;
    setIsDownloading(true);
    try {
      const res = await fetch(audioUrl);
      const blob = await res.blob();
      const mime = blob.type || '';
      const ext = mime.includes('wav')
        ? 'wav'
        : mime.includes('ogg')
          ? 'ogg'
          : mime.includes('webm')
            ? 'webm'
            : 'mp3';
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `sosta-voiceover-${Date.now()}.${ext}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch {
      const link = document.createElement('a');
      link.href = audioUrl;
      link.download = `sosta-voiceover-${Date.now()}.mp3`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setIsDownloading(false);
    }
  };

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [audioUrl]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      void el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  };

  const progress = durationInSeconds > 0 ? Math.min(1, currentTime / durationInSeconds) : 0;
  const bars = waveformPeaks.length > 0 ? waveformPeaks : Array.from({ length: 36 }, () => 0.3);

  return (
    <div className="rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] p-4 space-y-3 shadow-sm">
      <audio
        ref={audioRef}
        src={audioUrl}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
      />

      {/* Header */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
          <Volume2 className="w-3.5 h-3.5" />
          <span>AI Voiceover Ready</span>
        </div>
        <span className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 tabular-nums">
          {durationInSeconds.toFixed(1)}s
        </span>
      </div>

      {/* Script text */}
      <p className="text-xs leading-relaxed text-[#262626] dark:text-neutral-200 bg-white dark:bg-[#171717] rounded-xl p-3 border border-[#E5E5E5] dark:border-[#2e2e2e]">
        {script}
      </p>

      {/* Play + Waveform */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!audioUrl}
          className="w-10 h-10 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center justify-center shrink-0 transition disabled:opacity-50"
          aria-label={isPlaying ? 'Pause voice' : 'Play voice'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div
          className="flex-1 h-10 flex items-center gap-[3px] cursor-pointer"
          onClick={(e) => {
            if (!audioRef.current || !durationInSeconds) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            audioRef.current.currentTime = ratio * durationInSeconds;
            setCurrentTime(ratio * durationInSeconds);
          }}
        >
          {bars.map((peak, i) => {
            const barRatio = i / Math.max(1, bars.length - 1);
            const filled = barRatio <= progress;
            return (
              <div
                key={i}
                className={`flex-1 rounded-full transition-colors ${
                  filled ? 'bg-amber-500' : 'bg-[#D4D4D4] dark:bg-neutral-700'
                }`}
                style={{ height: `${Math.max(18, Math.round(peak * 100))}%` }}
              />
            );
          })}
        </div>

        <span className="text-[11px] font-mono text-[#6B6B6B] dark:text-neutral-400 tabular-nums shrink-0">
          {currentTime.toFixed(1)}s
        </span>
      </div>

      {/* Actions: Download Audio + Animate Video */}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          data-testid="voice-download-btn"
          onClick={() => void handleDownloadAudio()}
          disabled={!audioUrl || isDownloading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#171717] hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] border border-[#E5E5E5] dark:border-[#2e2e2e] text-[#0D0D0D] dark:text-neutral-200 font-medium text-xs transition disabled:opacity-50"
          title="Download voiceover audio"
        >
          {isDownloading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span>{isDownloading ? 'Downloading...' : 'Download Audio'}</span>
        </button>

        <button
          type="button"
          onClick={onAnimateWithVoice}
          disabled={isAnimating}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs transition disabled:opacity-50"
        >
          {isAnimating ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Creating Video...</span>
            </>
          ) : (
            <>
              <Film className="w-3.5 h-3.5" />
              <span>Animate Video</span>
            </>
          )}
        </button>
      </div>

      <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#2e2e2e] flex items-center justify-between text-[11px] text-[#6B6B6B] dark:text-neutral-400">
        <span>AI Voiceover</span>
        <span className="font-mono tabular-nums">
          {(tokensUsed ?? Math.max(12, Math.ceil((script || '').length / 3))).toLocaleString()} tokens
        </span>
      </div>
    </div>
  );
};
