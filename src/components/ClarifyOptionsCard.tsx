import { memo, useState, type FormEvent } from 'react';
import { Check, Edit3, FastForward, Send } from 'lucide-react';
import type { ClarifyPayload } from '../../shared/clarifyProtocol';

interface ClarifyOptionsCardProps {
  clarify: ClarifyPayload;
  disabled?: boolean;
  onSubmit: (replyText: string) => void;
}

export const ClarifyOptionsCard = memo(function ClarifyOptionsCard({
  clarify,
  disabled = false,
  onSubmit,
}: ClarifyOptionsCardProps) {
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string>>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState('');

  const questions = clarify.questions;
  const isSingleQuestion = questions.length === 1;
  const selectedCount = Object.values(selectedByQ).filter((v) => v.trim().length > 0).length;

  const handleOptionClick = (questionId: string, questionText: string, optionLabel: string) => {
    if (disabled) return;

    // 1-question prompt (including plan_confirm): submit immediately in 1 click when custom editor isn't open
    if (isSingleQuestion && !customOpen) {
      onSubmit(optionLabel);
      return;
    }

    setSelectedByQ((prev) => {
      const current = prev[questionId];
      if (current === optionLabel) {
        const next = { ...prev };
        delete next[questionId];
        return next;
      }
      return { ...prev, [questionId]: optionLabel };
    });

    // Ensure unused warning does not happen if singleQuestion branch changes later
    void questionText;
  };

  const handleSubmitAll = (e?: FormEvent) => {
    e?.preventDefault();
    if (disabled) return;

    const lines: string[] = [];
    for (const q of questions) {
      const chosen = selectedByQ[q.id]?.trim();
      if (chosen) {
        lines.push(questions.length > 1 ? `- ${q.question} → ${chosen}` : chosen);
      }
    }

    const extra = customText.trim();
    if (extra) {
      lines.push(lines.length > 0 ? `- অন্যান্য / বিস্তারিত → ${extra}` : extra);
    }

    if (lines.length === 0) return;
    onSubmit(lines.join('\n'));
  };

  const handleSkipBuild = () => {
    if (disabled) return;
    onSubmit('Skip kore banao — tomar moto kore dhore niye ki dhorle seta janiye banao.');
  };

  return (
    <div
      data-testid="clarify-options-card"
      className="mt-3.5 w-full max-w-full rounded-2xl border border-slate-200 dark:border-[#30333D] bg-[#F8FAFC] dark:bg-[#191B23] p-3.5 sm:p-4 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] space-y-4"
    >
      <div className="space-y-3.5">
        {questions.map((q, idx) => {
          const currentChoice = selectedByQ[q.id];
          return (
            <div key={q.id} className="space-y-2">
              <p className="text-[15px] font-semibold leading-[1.55] text-[#0D0D0D] dark:text-[#F4F4F5]">
                {questions.length > 1 ? `${idx + 1}. ` : ''}
                {q.question}
              </p>
              <div className="flex flex-wrap gap-2">
                {q.options.map((opt) => {
                  const isSelected = currentChoice === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      data-testid="clarify-option-btn"
                      disabled={disabled}
                      aria-pressed={isSelected}
                      onClick={() => handleOptionClick(q.id, q.question, opt)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[14px] font-medium transition-all active:scale-[0.98] disabled:opacity-50 text-left ${
                        isSelected
                          ? 'border-[#0D0D0D] bg-[#0D0D0D] text-white dark:border-white dark:bg-white dark:text-[#0D0D0D]'
                          : 'border-slate-200 dark:border-[#343846] bg-white dark:bg-[#222530] text-slate-800 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-500 hover:bg-slate-100/80 dark:hover:bg-[#2A2E3B]'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {customOpen && (
        <form onSubmit={handleSubmitAll} className="pt-1 flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            data-testid="clarify-custom-input"
            autoFocus
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            disabled={disabled}
            placeholder="আপনার নিজের উত্তর বা বিস্তারিত লিখুন..."
            className="flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-[#3A3F4E] bg-white dark:bg-[#12141B] text-[15px] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
          />
          <button
            type="submit"
            data-testid="clarify-custom-submit-btn"
            disabled={disabled || (!customText.trim() && selectedCount === 0)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-sm font-semibold hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>পাঠাও</span>
          </button>
        </form>
      )}

      <div className="pt-2 border-t border-slate-200/80 dark:border-[#2B2F3B] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {clarify.allowCustom && (
            <button
              type="button"
              data-testid="clarify-custom-btn"
              disabled={disabled}
              onClick={() => setCustomOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                customOpen
                  ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-[#343846] bg-white dark:bg-[#222530] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#2A2E3B]'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Nije likhbo</span>
            </button>
          )}

          {clarify.allowSkip && (
            <button
              type="button"
              data-testid="clarify-skip-btn"
              disabled={disabled}
              onClick={handleSkipBuild}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#343846] bg-white dark:bg-[#222530] hover:bg-slate-100 dark:hover:bg-[#2A2E3B] text-[13.5px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <FastForward className="w-3.5 h-3.5 text-amber-500" />
              <span>Skip kore banao</span>
            </button>
          )}
        </div>

        {!isSingleQuestion && selectedCount > 0 && !customOpen && (
          <button
            type="button"
            data-testid="clarify-submit-selected-btn"
            disabled={disabled}
            onClick={() => handleSubmitAll()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-[13.5px] font-semibold hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>উত্তর পাঠাও ({selectedCount})</span>
          </button>
        )}
      </div>
    </div>
  );
});
