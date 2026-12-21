import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  Lock,
  Monitor,
  RotateCw,
  Smartphone,
  X,
} from 'lucide-react';
import type { LiveBrowserFrame } from '../../shared/agentPipeline';

export function LiveBrowserPane({
  frames,
  activeIndex,
  onSelectIndex,
  isLive,
  onClose,
}: {
  frames: LiveBrowserFrame[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  isLive: boolean;
  onClose: () => void;
}) {
  const safeIndex = Math.max(0, Math.min(frames.length - 1, activeIndex));
  const current = frames[safeIndex];
  if (!current) return null;

  const canGoBack = safeIndex > 0;
  const canGoForward = safeIndex < frames.length - 1;
  const displayUrl = current.url.startsWith('http')
    ? current.url
    : `https://preview.sostaai.app${current.url.startsWith('/') ? current.url : `/${current.url}`}`;

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0D0F14] border-l border-slate-200/80 dark:border-white/[0.08] overflow-hidden select-none">
      {/* Smooth Antigravity-Style Browser Bar */}
      <div className="shrink-0 h-12 px-3 flex items-center gap-2 bg-white/90 dark:bg-[#14171F]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-white/[0.08]">
        {/* Traffic / Navigation Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={() => canGoBack && onSelectIndex(safeIndex - 1)}
            aria-label="Previous browser step"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={() => canGoForward && onSelectIndex(safeIndex + 1)}
            aria-label="Next browser step"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/[0.08] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onSelectIndex(frames.length - 1)}
            aria-label="Jump to latest browser frame"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/[0.08] transition-colors"
            title="Latest step"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isLive ? 'animate-spin text-emerald-500' : ''}`} />
          </button>
        </div>

        {/* Sleek Address Pill */}
        <div className="flex-1 min-w-0 h-8 px-3 rounded-full bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/[0.08] flex items-center gap-2 transition-all">
          <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-[12px] font-mono text-slate-700 dark:text-slate-200 truncate flex-1">
            {displayUrl}
          </span>
          {isLive && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              LIVE
            </span>
          )}
        </div>

        {/* Viewport Pill & Close */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-100 dark:bg-white/[0.06] text-[10.5px] font-medium text-slate-600 dark:text-slate-300"
            title={`Viewport: ${current.viewport}`}
          >
            {current.viewport === 'mobile' ? (
              <Smartphone className="w-3 h-3 text-[#4F6BFF]" />
            ) : (
              <Monitor className="w-3 h-3 text-[#4F6BFF]" />
            )}
            <span className="hidden sm:inline capitalize">{current.viewport}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Live Browser"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.08] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Action Status Strip */}
      <div className="shrink-0 px-3 py-1.5 bg-slate-100/70 dark:bg-[#11141B] border-b border-slate-200/60 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-300">
          <Globe className="w-3.5 h-3.5 text-[#4F6BFF] shrink-0" />
          <span className="truncate font-medium">{current.actionNote}</span>
        </div>
        <span className="font-mono text-[10.5px] text-slate-400 shrink-0 tabular-nums">
          Step {safeIndex + 1} / {frames.length}
        </span>
      </div>

      {/* Browser Viewport Canvas */}
      <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-4 flex items-center justify-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={`${safeIndex}-${current.url}`}
            initial={{ opacity: 0.4, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0.4 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className={`rounded-xl overflow-hidden border border-slate-200/80 dark:border-white/[0.1] bg-white dark:bg-[#181B24] shadow-xl ${
              current.viewport === 'mobile' ? 'max-w-[360px] w-full' : 'w-full max-w-full'
            }`}
          >
            <img
              src={current.screenshotDataUrl}
              alt={current.actionNote}
              className="w-full h-auto block object-contain"
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
