import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  FileCode2,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { AgentStageEvent, AgentStepEvent } from '../../shared/agentPipeline';
import type {
  CodingProgressFileItem,
  ParsedCodingArtifact,
} from '../lib/artifactParser';
import { ProviderBrandLogo } from './ProviderBrandLogo';

interface CodingProgressCardProps {
  isStreaming: boolean;
  artifact?: ParsedCodingArtifact | null;
  streamedFiles: CodingProgressFileItem[];
  agentStages?: AgentStageEvent[];
  agentSteps?: AgentStepEvent[];
  onOpenFile?: (filePath: string) => void;
  onOpenPreview?: () => void;
}

export function CodingProgressCard({
  isStreaming,
  artifact,
  streamedFiles,
  agentStages = [],
  agentSteps = [],
  onOpenFile,
  onOpenPreview,
}: CodingProgressCardProps) {
  const [expanded, setExpanded] = useState(isStreaming);

  const allFiles: Array<{ path: string; lineCount?: number; isWriting?: boolean }> =
    !isStreaming && artifact && artifact.files.length > 0
      ? artifact.files.map((f) => ({
          path: f.path,
          lineCount: f.content.split('\n').length,
          isWriting: false,
        }))
      : streamedFiles.map((f) => ({
          path: f.path,
          lineCount: f.lineCount,
          isWriting: f.isWriting,
        }));

  if (allFiles.length === 0 && agentStages.length === 0 && agentSteps.length === 0 && !isStreaming) {
    return null;
  }

  const runningAgentStep = [...agentSteps].reverse().find((s) => s.status === 'running');
  const hasArchitectStage = agentStages.some((s) => s.stage === 'architect');
  const architectDone =
    !isStreaming ||
    allFiles.length > 0 ||
    agentStages.some((s) => s.stage === 'architect' && s.status === 'done');

  const filesWritingDone = !isStreaming && allFiles.length > 0;
  const projectLabel = artifact?.title || 'Next.js Application';
  const frameworkLabel =
    artifact?.framework === 'nextjs'
      ? 'Next.js App'
      : artifact?.framework === 'html'
      ? 'HTML Web App'
      : artifact?.framework === 'react'
      ? 'React App'
      : 'Project';

  return (
    <div
      data-testid="coding-progress-card"
      className="my-2.5 rounded-2xl border border-[#E5E7EB] dark:border-[#2C2E33] bg-[#FAFAFB] dark:bg-[#191A1D] overflow-hidden transition-colors"
    >
      {/* Compact Header / Toggle */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isStreaming ? (
            <Loader2 className="w-4 h-4 text-[#4F6BFF] animate-spin shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          )}
          <span className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] truncate">
            {isStreaming
              ? runningAgentStep?.title
                ? runningAgentStep.title
                : allFiles.length > 0
                ? `Building ${projectLabel}…`
                : 'Planning architecture & workspace…'
              : `Built ${projectLabel}`}
          </span>
          <span className="hidden sm:inline px-1.5 py-0.5 rounded-md bg-white dark:bg-[#24262B] border border-[#E5E7EB] dark:border-[#32343A] text-[10px] font-mono text-[#52525B] dark:text-[#A1A1AA] shrink-0">
            {frameworkLabel}
            {allFiles.length > 0 ? ` · ${allFiles.length} files` : ''}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] dark:text-[#9AA0A6] shrink-0">
          <span className="hidden xs:inline sm:inline">
            {expanded ? 'Hide steps' : 'Details'}
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </span>
      </button>

      {/* Expandable Antigravity-Style Task Steps & File Pills */}
      {expanded && (
        <div className="px-3.5 pb-3 pt-1 border-t border-[#ECEEF2] dark:border-[#26282D] space-y-2.5 text-xs">
          {/* Multi-AI Agent Trio Stages (when active) */}
          {agentStages.length > 0 && (
            <div
              className={`grid grid-cols-1 ${
                agentStages.length === 2
                  ? 'sm:grid-cols-2'
                  : agentStages.length >= 3
                  ? 'sm:grid-cols-3'
                  : 'sm:grid-cols-1'
              } gap-1.5 pt-1`}
            >
              {agentStages.map((st) => (
                <div
                  key={st.stage}
                  title={`${st.roleLabel} · ${st.modelName}`}
                  className={`rounded-xl border px-2.5 py-1.5 transition-colors ${
                    st.status === 'running'
                      ? 'border-[#4F6BFF]/60 bg-[#4F6BFF]/[0.06]'
                      : st.status === 'done'
                      ? 'border-emerald-500/35 bg-emerald-500/[0.05]'
                      : 'border-[#E5E7EB] dark:border-[#2C2E33] bg-white dark:bg-[#222429] opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <ProviderBrandLogo family={st.family} size="sm" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-[11px] text-[#18181B] dark:text-white truncate">
                          {st.roleLabel}
                        </span>
                        <span className="block text-[10px] text-[#71717A] dark:text-[#9AA0A6] truncate">
                          {st.modelName}
                        </span>
                      </span>
                    </span>
                    {st.status === 'running' ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#4F6BFF] shrink-0" />
                    ) : st.status === 'done' ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Step Checklist */}
          <ul className="space-y-1.5 pt-0.5">
            {agentSteps.length > 0 ? (
              agentSteps.map((step) => (
                <li
                  key={step.id}
                  className="flex items-center justify-between gap-2 text-[11.5px] text-[#3F3F46] dark:text-[#D4D4D8]"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {step.status === 'running' ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#4F6BFF] animate-spin shrink-0" />
                    ) : step.status === 'error' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : step.toolName === 'browser_inspect' || step.toolName === 'browser_interact' ? (
                      <Eye className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                    ) : (
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                    <span className="truncate">{step.title}</span>
                  </span>
                  {step.detail && (
                    <span className="hidden sm:inline text-[10.5px] font-mono text-[#71717A] dark:text-[#9AA0A6] shrink-0">
                      {step.detail}
                    </span>
                  )}
                </li>
              ))
            ) : (
              <li className="flex items-center gap-2 text-[11.5px] text-[#3F3F46] dark:text-[#D4D4D8]">
                {architectDone ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <Loader2 className="w-3.5 h-3.5 text-[#4F6BFF] animate-spin shrink-0" />
                )}
                <span>
                  {hasArchitectStage
                    ? 'Analyzed requirements & designed application blueprint'
                    : 'Analyzed requirements & structured project architecture'}
                </span>
              </li>
            )}

            <li className="space-y-1.5">
              <div className="flex items-center gap-2 text-[11.5px] text-[#3F3F46] dark:text-[#D4D4D8]">
                {filesWritingDone ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : allFiles.length > 0 ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#4F6BFF] animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#8E8E93] shrink-0" />
                )}
                <span>
                  {allFiles.length > 0
                    ? isStreaming
                      ? `Writing project files (${allFiles.length})…`
                      : `Generated ${allFiles.length} runnable project files`
                    : 'Preparing application source files…'}
                </span>
              </div>

              {allFiles.length > 0 && (
                <div className="pl-5 flex flex-wrap gap-1.5">
                  {allFiles.map((file) => {
                    const clickable = !isStreaming && Boolean(onOpenFile);
                    return (
                      <button
                        key={file.path}
                        type="button"
                        disabled={!clickable}
                        onClick={() => onOpenFile?.(file.path)}
                        title={
                          clickable
                            ? `Inspect ${file.path} in Canvas Code view`
                            : file.path
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-mono transition-colors ${
                          file.isWriting
                            ? 'border-[#4F6BFF]/50 bg-[#4F6BFF]/10 text-[#2563EB] dark:text-[#8FB0FF]'
                            : clickable
                            ? 'border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#222429] text-[#27272A] dark:text-[#E4E4E7] hover:border-[#4F6BFF]/60 hover:text-[#4F6BFF]'
                            : 'border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#222429] text-[#52525B] dark:text-[#A1A1AA]'
                        }`}
                      >
                        {file.isWriting ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        ) : (
                          <FileCode2 className="w-3 h-3 text-[#4F6BFF] shrink-0" />
                        )}
                        <span className="truncate max-w-[175px]">{file.path}</span>
                        {typeof file.lineCount === 'number' && file.lineCount > 0 && (
                          <span className="text-[10px] opacity-65">
                            {file.lineCount}L
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>

            <li className="flex items-center justify-between gap-2 text-[11.5px] text-[#3F3F46] dark:text-[#D4D4D8]">
              <span className="inline-flex items-center gap-2 min-w-0">
                {!isStreaming && artifact?.isPreviewable ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : isStreaming ? (
                  <span className="w-3.5 h-3.5 rounded-full border border-[#CBD5E1] dark:border-[#3F3F46] shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                )}
                <span className="truncate">
                  {!isStreaming && artifact?.isPreviewable
                    ? 'Verified bundle & launched live preview in Browser Canvas'
                    : isStreaming
                    ? 'Verify build & launch Browser Canvas preview'
                    : 'Ready in Code explorer'}
                </span>
              </span>

              {!isStreaming && artifact && onOpenPreview && (
                <button
                  type="button"
                  onClick={onOpenPreview}
                  aria-label="Open Canvas"
                  title="Open Canvas"
                  className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#4F6BFF] hover:bg-[#4F6BFF]/10 transition-colors shrink-0"
                >
                  <Code2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
