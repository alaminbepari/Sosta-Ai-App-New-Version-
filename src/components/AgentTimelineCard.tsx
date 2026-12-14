import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Globe,
  Loader2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { AgentStepEvent } from '../../shared/agentPipeline';

interface AgentTimelineCardProps {
  steps: AgentStepEvent[];
  isStreaming: boolean;
  startedAt?: number;
  totalDurationMs?: number;
  isGeneratingTokens?: boolean;
}

function formatDurationSeconds(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 1000) return `${Math.max(0.1, safe / 1000).toFixed(1)}s`;
  return `${(safe / 1000).toFixed(1)}s`;
}

export function AgentTimelineCard({
  steps,
  isStreaming,
  startedAt,
  totalDurationMs,
  isGeneratingTokens = false,
}: AgentTimelineCardProps) {
  const [expanded, setExpanded] = useState(isStreaming);
  const [mountTime] = useState(() => Date.now());
  const effectiveStart = startedAt || mountTime;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isStreaming) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => window.clearInterval(id);
  }, [isStreaming, effectiveStart]);

  const effectiveSteps = useMemo<AgentStepEvent[]>(() => {
    if (steps.length > 0) return steps;
    if (!isStreaming && !totalDurationMs) return [];
    const elapsed = isStreaming ? Math.max(0, nowMs - effectiveStart) : Math.max(0, totalDurationMs || 0);
    return [
      {
        id: 'wf-analyze',
        title: 'Analyzing prompt & context',
        kind: 'plan',
        iteration: 1,
        status: 'done',
        durationMs: Math.min(350, Math.round(elapsed * 0.2)),
      },
      {
        id: 'wf-generate',
        title: isStreaming
          ? isGeneratingTokens
            ? 'Synthesizing & streaming response'
            : 'Reasoning & planning workflow'
          : 'Generated response',
        kind: 'verify',
        iteration: 1,
        status: isStreaming ? 'running' : 'done',
        durationMs: isStreaming ? undefined : Math.max(100, elapsed),
      },
    ];
  }, [steps, isStreaming, totalDurationMs, nowMs, effectiveStart, isGeneratingTokens]);

  if (effectiveSteps.length === 0 && !isStreaming) return null;

  const liveElapsedMs = isStreaming
    ? Math.max(0, nowMs - effectiveStart)
    : totalDurationMs ??
      effectiveSteps.reduce((acc, s) => Math.max(acc, typeof s.durationMs === 'number' ? s.durationMs : 0), 0);

  const activeStep = [...effectiveSteps].reverse().find((s) => s.status === 'running');
  const completedToolSteps = effectiveSteps.filter((s) => s.kind === 'tool' || s.kind === 'verify');

  const renderStepIcon = (step: AgentStepEvent) => {
    if (step.status === 'running') {
      return <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />;
    }
    if (step.status === 'error') {
      return <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    }
    if (step.toolName === 'browser_inspect' || step.toolName === 'browser_interact') {
      return <Eye className="w-3.5 h-3.5 text-cyan-500 shrink-0" />;
    }
    if (step.toolName === 'web_search' || step.toolName === 'fetch_url') {
      return <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    }
    if (step.kind === 'tool') {
      return <Wrench className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    }
    if (step.kind === 'plan') {
      return <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    }
    return <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  };

  return (
    <div
      data-testid="agent-timeline-card"
      className="my-2 rounded-2xl border border-[#E5E7EB] dark:border-[#2C2E33] bg-[#FAFAFB] dark:bg-[#191A1D] overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isStreaming ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}
          <span className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] truncate">
            {isStreaming
              ? activeStep?.title || 'Thinking…'
              : `Thought for ${formatDurationSeconds(liveElapsedMs)} · ${completedToolSteps.length || effectiveSteps.length} step${(completedToolSteps.length || effectiveSteps.length) === 1 ? '' : 's'}`}
          </span>

          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-[10.5px] font-semibold tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
            <Clock className="w-2.5 h-2.5" />
            <span>{formatDurationSeconds(liveElapsedMs)}</span>
          </span>

          <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white dark:bg-[#24262B] border border-[#E5E7EB] dark:border-[#32343A] text-[10px] font-medium text-[#52525B] dark:text-[#A1A1AA] shrink-0">
            <Bot className="w-2.5 h-2.5 text-amber-500" />
            <span>Workflow</span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280] dark:text-[#9AA0A6] shrink-0">
          <span>{expanded ? 'Hide' : 'Steps'}</span>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && effectiveSteps.length > 0 && (
        <ul className="px-3.5 pb-2.5 pt-1.5 border-t border-[#ECEEF2] dark:border-[#26282D] space-y-1.5">
          {effectiveSteps.map((step) => (
            <li
              key={step.id}
              className="flex items-center justify-between gap-2 text-[11.5px] text-[#3F3F46] dark:text-[#D4D4D8]"
            >
              <span className="flex items-center gap-2 min-w-0">
                {renderStepIcon(step)}
                <span className="truncate">{step.title}</span>
              </span>
              <span className="flex items-center gap-2 shrink-0 text-[10.5px] tabular-nums text-[#71717A] dark:text-[#9AA0A6]">
                {step.detail && <span className="hidden sm:inline truncate max-w-[160px]">{step.detail}</span>}
                {typeof step.durationMs === 'number' && step.durationMs > 0 && (
                  <span>
                    {step.durationMs >= 1000
                      ? `${(step.durationMs / 1000).toFixed(1)}s`
                      : `${step.durationMs}ms`}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
