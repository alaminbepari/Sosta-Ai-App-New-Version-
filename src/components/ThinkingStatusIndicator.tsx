import { memo, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Code2, FileSearch, PenLine, Search, Sparkles } from 'lucide-react';
import type { WorkspaceMode } from '../../shared/types';
import {
  getThinkingStageAtStep,
  getThinkingStages,
  type ThinkingStage,
} from '../lib/thinkingStatusUtils';
import { SMOOTH_EASE } from '../lib/motionConfig';

interface ThinkingStatusIndicatorProps {
  mode: WorkspaceMode;
  prompt: string;
  hasAttachments?: boolean;
  isRegenerating?: boolean;
  /** Compact inline state shown subtly while tokens are actively streaming */
  isStreamingTokens?: boolean;
}

const STAGE_INTERVAL_MS = 2200;

function renderStageIcon(icon: ThinkingStage['icon']) {
  const cls = 'w-3.5 h-3.5 shrink-0 text-amber-500';
  switch (icon) {
    case 'searching':
      return <Search className={cls} aria-hidden="true" />;
    case 'working':
      return <Sparkles className={`${cls} animate-pulse`} aria-hidden="true" />;
    case 'reading':
      return <FileSearch className={cls} aria-hidden="true" />;
    case 'coding':
      return <Code2 className={cls} aria-hidden="true" />;
    case 'writing':
      return <PenLine className={cls} aria-hidden="true" />;
    default:
      return <Sparkles className={`${cls} animate-pulse`} aria-hidden="true" />;
  }
}

export const ThinkingStatusIndicator = memo(function ThinkingStatusIndicator({
  mode,
  prompt,
  hasAttachments = false,
  isRegenerating = false,
  isStreamingTokens = false,
}: ThinkingStatusIndicatorProps) {
  const stages = useMemo(
    () =>
      getThinkingStages({
        mode,
        prompt,
        hasAttachments,
        isRegenerating,
      }),
    [mode, prompt, hasAttachments, isRegenerating]
  );

  const [step, setStep] = useState(0);

  useEffect(() => {
    setStep(0);
    if (isStreamingTokens || stages.length <= 1) return;
    const timer = window.setInterval(() => {
      setStep((prev) => (prev < stages.length - 1 ? prev + 1 : prev));
    }, STAGE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [stages, isStreamingTokens]);

  if (isStreamingTokens) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease: SMOOTH_EASE }}
        className="mt-2 inline-flex items-center gap-2 text-[12px] text-[#737373] dark:text-[#9A9A9A] select-none"
        aria-live="polite"
      >
        <span className="zelora-spinner-ring w-3 h-3" aria-hidden="true" />
        <span className="zelora-text-shimmer font-medium">Writing response...</span>
      </motion.div>
    );
  }

  const currentStage = getThinkingStageAtStep(stages, step);

  return (
    <motion.div
      data-testid="ai-thinking-status"
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.24, ease: SMOOTH_EASE }}
      className="py-1.5 flex items-center gap-2.5 select-none"
    >
      <span
        className="relative inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-500/10 border border-amber-500/30 shrink-0"
        aria-hidden="true"
      >
        <span className="zelora-spinner-ring absolute inset-0 rounded-full" />
        {renderStageIcon(currentStage.icon)}
      </span>

      <div className="relative h-6 overflow-hidden flex items-center min-w-[200px]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={currentStage.label}
            initial={{ opacity: 0, y: 7 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -7 }}
            transition={{ duration: 0.22, ease: SMOOTH_EASE }}
            className="zelora-text-shimmer text-[13.5px] sm:text-[14px] font-medium tracking-[-0.01em] whitespace-nowrap"
          >
            {currentStage.label}
          </motion.span>
        </AnimatePresence>
      </div>
    </motion.div>
  );
});
