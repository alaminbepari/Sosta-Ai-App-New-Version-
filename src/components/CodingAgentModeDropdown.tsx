import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Check, ChevronDown, Sparkles } from 'lucide-react';
import type { CodingAgentMode } from '../../shared/agentPipeline';

interface CodingAgentModeDropdownProps {
  mode: CodingAgentMode;
  onChange: (mode: CodingAgentMode) => void;
  disabled?: boolean;
}

const CODING_AGENT_OPTIONS: Array<{
  value: CodingAgentMode;
  label: string;
  badge?: string;
  description: string;
}> = [
  {
    value: 'trio',
    label: 'Trio Agent',
    badge: '3 AI',
    description: 'Gemini Architect · Claude Builder · GPT Reviewer',
  },
  {
    value: 'single',
    label: 'Single AI',
    description: 'Fast single-model coding with your selected model',
  },
];

export function CodingAgentModeDropdown({
  mode,
  onChange,
  disabled = false,
}: CodingAgentModeDropdownProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPos, setPanelPos] = useState<{ bottom: number; left: number; width: number } | null>(
    null
  );

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const width = Math.min(284, vw - margin * 2);
      const rawLeft = rect.left;
      const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));
      const bottom = Math.max(margin, vh - rect.top + 10);
      setPanelPos({ bottom, left, width });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const isTrio = mode === 'trio';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        data-testid="coding-agent-trio-toggle"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={
          isTrio ? 'Coding agent mode: Trio Agent' : 'Coding agent mode: Single AI'
        }
        title={
          isTrio
            ? 'Trio Agent active (Gemini + Claude + GPT) — click to switch'
            : 'Single AI active — click to switch to Trio Agent'
        }
        className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[12px] font-medium transition-all active:scale-95 shrink-0 disabled:opacity-40 ${
          isTrio
            ? 'bg-[#EBF3FF] dark:bg-[#1E314F] text-[#2563EB] dark:text-[#8FB7FF] border border-[#2563EB]/25'
            : open
            ? 'bg-[#EFEFEF] dark:bg-[#3F3F3F] text-[#0D0D0D] dark:text-white'
            : 'text-[#4A4A4A] dark:text-[#D4D4D8] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D]'
        }`}
      >
        <Bot className="w-3.5 h-3.5 shrink-0" />
        <ChevronDown
          className={`w-3 h-3 shrink-0 opacity-75 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        panelPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label="Coding AI Mode"
            style={{
              position: 'fixed',
              bottom: `${panelPos.bottom}px`,
              left: `${panelPos.left}px`,
              width: `${panelPos.width}px`,
            }}
            className="z-50 rounded-2xl border border-[#E2E2E2] dark:border-[#3A3A3A] bg-white dark:bg-[#222222] shadow-[0_18px_48px_rgba(0,0,0,0.22)] p-1.5 overflow-hidden"
          >
            <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7A7A7A] dark:text-[#9A9A9A]">
              Code Studio Agent
            </div>

            <div className="space-y-1">
              {CODING_AGENT_OPTIONS.map((option) => {
                const selected = mode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      onChange(option.value);
                      setOpen(false);
                    }}
                    className={`w-full flex items-start gap-2.5 px-2.5 py-2.5 rounded-xl text-left transition-colors ${
                      selected
                        ? 'bg-[#EBF3FF]/80 dark:bg-[#1E314F]/80 text-[#0D0D0D] dark:text-white'
                        : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F4F4F4] dark:hover:bg-[#2E2E2E]'
                    }`}
                  >
                    <div
                      className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        selected
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#F0F0F0] dark:bg-[#333333] text-[#555555] dark:text-[#C4C4C8]'
                      }`}
                    >
                      {option.value === 'trio' ? (
                        <Bot className="w-4 h-4" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold leading-tight">
                          {option.label}
                        </span>
                        {option.badge && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[#2563EB]/12 dark:bg-[#3B82F6]/20 text-[#2563EB] dark:text-[#8FB7FF] text-[10px] font-semibold leading-none">
                            {option.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-[#6B6B6B] dark:text-[#A1A1AA]">
                        {option.description}
                      </p>
                    </div>

                    {selected && (
                      <Check className="w-4 h-4 text-[#2563EB] dark:text-[#8FB7FF] shrink-0 mt-1" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
