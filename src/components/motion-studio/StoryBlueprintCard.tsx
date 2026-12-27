import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Loader2,
  Mic,
  Pencil,
  Play,
  RefreshCw,
} from 'lucide-react';
import type {
  ClaudeMotionAspectRatio,
  ClaudeMotionDirectorPlan,
  ClaudeMotionStyle,
} from '../../../shared/claudeMotionArtifact';

export interface StoryBlueprintCardProps {
  plan: ClaudeMotionDirectorPlan;
  aspectRatio: ClaudeMotionAspectRatio;
  style: ClaudeMotionStyle;
  gptModelUsed?: string;
  approved?: boolean;
  superseded?: boolean;
  isBusy?: boolean;
  onApproveAndGenerate: (editedPlan: ClaudeMotionDirectorPlan) => void;
  onReviseDraft: (instruction: string, editedPlan: ClaudeMotionDirectorPlan) => void;
}

const QUICK_REVISE_OPTIONS = [
  { label: 'Chhoto o punchy koro', instruction: 'Make the story and voiceover shorter, faster-paced, and punchier (~12-15s).' },
  { label: 'Aro emotional koro', instruction: 'Make the storytelling and voiceover more emotional and engaging.' },
  { label: 'Bangla script koro', instruction: 'Write the voiceover script and scene captions in natural, expressive Bengali.' },
  { label: 'English script koro', instruction: 'Write the voiceover script and scene captions in crisp, modern English.' },
] as const;

export const StoryBlueprintCard: React.FC<StoryBlueprintCardProps> = ({
  plan,
  aspectRatio,
  style,
  gptModelUsed,
  approved = false,
  superseded = false,
  isBusy = false,
  onApproveAndGenerate,
  onReviseDraft,
}) => {
  const [scriptDraft, setScriptDraft] = useState(plan.voiceoverScript || '');
  const [scenesExpanded, setScenesExpanded] = useState(true);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseText, setReviseText] = useState('');
  const [approvedPreviewOpen, setApprovedPreviewOpen] = useState(false);

  useEffect(() => {
    setScriptDraft(plan.voiceoverScript || '');
  }, [plan.voiceoverScript]);

  const wordCount = scriptDraft.trim() ? scriptDraft.trim().split(/\s+/).length : 0;
  const estDurationSec = Math.max(6, Math.round(wordCount / 2.2));
  const lastSceneEnd =
    plan.scenes.length > 0 ? Math.round(plan.scenes[plan.scenes.length - 1].endSec || estDurationSec) : estDurationSec;
  const displayDurationSec = Math.max(estDurationSec, lastSceneEnd);

  const buildEditedPlan = (): ClaudeMotionDirectorPlan => ({
    ...plan,
    voiceoverScript: scriptDraft.trim() || plan.voiceoverScript,
  });

  if (superseded && !approved) {
    return (
      <div className="max-w-xl rounded-xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA]/70 dark:bg-[#1C1C20]/70 px-3.5 py-2 text-[12px] text-[#6B6B6B] dark:text-neutral-400 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif]">
        Previous draft: <span className="font-medium text-[#262626] dark:text-neutral-200">{plan.title}</span> · Updated below
      </div>
    );
  }

  if (approved) {
    return (
      <div
        data-testid="motion-story-blueprint-approved"
        className="max-w-xl rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#202024] p-3.5 space-y-2 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
              {plan.title}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setApprovedPreviewOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 shrink-0"
          >
            <span>{approvedPreviewOpen ? 'Hide Script' : 'View Script'}</span>
            {approvedPreviewOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <p className="text-[11.5px] text-[#6B6B6B] dark:text-neutral-400 tabular-nums">
          Approved · {aspectRatio} · {plan.scenes.length} scenes · ~{displayDurationSec}s
        </p>

        {approvedPreviewOpen && (
          <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#2e2e2e] space-y-2 text-[12.5px] leading-relaxed text-[#262626] dark:text-neutral-300">
            <p className="whitespace-pre-wrap">{plan.voiceoverScript}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="motion-story-blueprint-card"
      className="max-w-xl rounded-2xl border border-[#E5E5E5] dark:border-[#30323B] bg-[#FAFAFA] dark:bg-[#1E1F25] p-4 space-y-4 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] shadow-sm"
    >
      {/* Header */}
      <div className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clapperboard className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="text-[15px] font-semibold text-[#0D0D0D] dark:text-white leading-snug">
              {plan.title}
            </h3>
          </div>
        </div>
        <p className="text-[12px] text-[#6B6B6B] dark:text-neutral-400 tabular-nums">
          Story &amp; Voice Blueprint · {aspectRatio}
          {style !== 'auto' ? ` · ${style}` : ''} · {plan.scenes.length} scenes · ~{displayDurationSec}s
          {gptModelUsed ? ` · ${gptModelUsed}` : ''}
        </p>
      </div>

      {/* Scene Storyboard Plan */}
      <div className="space-y-2 pt-2 border-t border-[#E5E5E5] dark:border-[#2C2E37]">
        <button
          type="button"
          onClick={() => setScenesExpanded((v) => !v)}
          className="w-full flex items-center justify-between text-left text-[12.5px] font-semibold text-[#262626] dark:text-neutral-200"
        >
          <span>Scene Plan ({plan.scenes.length} Scenes)</span>
          {scenesExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#6B6B6B] dark:text-neutral-400" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#6B6B6B] dark:text-neutral-400" />
          )}
        </button>

        {scenesExpanded && (
          <div className="space-y-2">
            {plan.scenes.map((sc, idx) => (
              <div
                key={sc.id || idx}
                className="flex items-start justify-between gap-3 py-1.5 border-b last:border-b-0 border-[#ECECEE] dark:border-[#292B34]"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-neutral-100">
                    {idx + 1}. {sc.title}
                  </p>
                  <p className="text-[12.5px] text-[#52525B] dark:text-neutral-400 leading-relaxed">
                    {sc.visualBeat || sc.caption}
                  </p>
                </div>
                <span className="shrink-0 text-[11px] font-mono tabular-nums text-[#6B6B6B] dark:text-neutral-500 pt-0.5">
                  {Math.round(sc.startSec)}s–{Math.round(sc.endSec)}s
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Editable Voiceover Script */}
      <div className="space-y-1.5 pt-2 border-t border-[#E5E5E5] dark:border-[#2C2E37]">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="motion-story-script-textarea"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0D0D0D] dark:text-neutral-100"
          >
            <Mic className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Voiceover Script (chaile direct edit korte paro)</span>
          </label>
          <span className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 tabular-nums">
            {wordCount} words · ~{estDurationSec}s
          </span>
        </div>
        <textarea
          id="motion-story-script-textarea"
          data-testid="motion-story-script-input"
          rows={4}
          value={scriptDraft}
          disabled={isBusy}
          onChange={(e) => setScriptDraft(e.target.value)}
          placeholder="Voiceover script..."
          className="w-full rounded-xl border border-[#DFDFE3] dark:border-[#343742] bg-white dark:bg-[#14151B] px-3 py-2.5 text-[13.5px] leading-[1.6] text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] focus:outline-none focus:border-amber-500 resize-y disabled:opacity-60"
        />
      </div>

      {/* Quick 1-click Story/Script Adjustments */}
      <div className="space-y-2">
        <p className="text-[11.5px] font-medium text-[#6B6B6B] dark:text-neutral-400">
          Chaile ekhane change koro ba niche chat-e bolo:
        </p>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_REVISE_OPTIONS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              data-testid="motion-story-quick-revise-btn"
              disabled={isBusy}
              onClick={() => onReviseDraft(opt.instruction, buildEditedPlan())}
              className="px-2.5 py-1.5 rounded-xl border border-[#DFDFE3] dark:border-[#343742] bg-white dark:bg-[#252730] hover:bg-[#F3F3F5] dark:hover:bg-[#2E303B] text-[12px] font-medium text-[#262626] dark:text-neutral-200 transition disabled:opacity-50"
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {reviseOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!reviseText.trim() || isBusy) return;
            onReviseDraft(reviseText.trim(), buildEditedPlan());
            setReviseText('');
            setReviseOpen(false);
          }}
          className="flex flex-col sm:flex-row gap-2 pt-1"
        >
          <input
            type="text"
            data-testid="motion-story-revise-input"
            autoFocus
            value={reviseText}
            disabled={isBusy}
            onChange={(e) => setReviseText(e.target.value)}
            placeholder="Story ba script-e ki bodlate chao likho..."
            className="flex-1 min-w-0 rounded-xl border border-[#DFDFE3] dark:border-[#343742] bg-white dark:bg-[#14151B] px-3 py-2 text-[13px] text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            data-testid="motion-story-revise-submit-btn"
            disabled={isBusy || !reviseText.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFE3] dark:border-[#343742] bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-[12px] font-semibold disabled:opacity-45 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Update Script</span>
          </button>
        </form>
      )}

      {/* Action Footer */}
      <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#2C2E37] flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="motion-story-revise-toggle-btn"
          disabled={isBusy}
          onClick={() => setReviseOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFE3] dark:border-[#343742] bg-white dark:bg-[#252730] hover:bg-[#F3F3F5] dark:hover:bg-[#2E303B] text-[12.5px] font-medium text-[#262626] dark:text-neutral-200 transition disabled:opacity-50"
        >
          <Pencil className="w-3.5 h-3.5" />
          <span>{reviseOpen ? 'Close' : 'AI diye bodlao'}</span>
        </button>

        <button
          type="button"
          data-testid="motion-approve-generate-btn"
          disabled={isBusy || !scriptDraft.trim()}
          onClick={() => onApproveAndGenerate(buildEditedPlan())}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[13px] font-semibold transition disabled:opacity-50 active:scale-[0.98]"
        >
          {isBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current" />
          )}
          <span>Approve &amp; Generate Video</span>
        </button>
      </div>
    </div>
  );
};
