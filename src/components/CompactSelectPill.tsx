import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface CompactSelectOption<T extends string | number> {
  value: T;
  label: string;
  hint?: string;
}

interface CompactSelectPillProps<T extends string | number> {
  value: T;
  options: ReadonlyArray<CompactSelectOption<T>>;
  onChange: (value: T) => void;
  icon?: React.ReactNode;
  prefix?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  menuWidthClass?: string;
  menuPlacement?: 'top' | 'bottom';
  menuAlign?: 'left' | 'right';
  maxMenuHeightClass?: string;
  buttonClassName?: string;
}

export function CompactSelectPill<T extends string | number>({
  value,
  options,
  onChange,
  icon,
  prefix,
  ariaLabel,
  title,
  disabled = false,
  menuWidthClass = 'w-44',
  menuPlacement = 'top',
  menuAlign = 'left',
  maxMenuHeightClass = 'max-h-64 overflow-y-auto',
  buttonClassName = '',
}: CompactSelectPillProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const active = options.find((o) => o.value === value) || options[0];

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-45 whitespace-nowrap cursor-pointer border ${
          open
            ? 'bg-black/[0.07] dark:bg-white/[0.12] border-amber-500/50 text-[#0D0D0D] dark:text-white'
            : 'bg-black/[0.04] dark:bg-white/[0.06] border-transparent text-[#0D0D0D] dark:text-neutral-200 hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
        } ${buttonClassName}`}
      >
        {icon && <span className="shrink-0 flex items-center">{icon}</span>}
        <span>
          {prefix ? `${prefix}: ` : ''}
          {active?.label ?? String(value)}
        </span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E8E93] transition-transform shrink-0 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute ${
            menuPlacement === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-2'
          } ${
            menuAlign === 'right' ? 'right-0' : 'left-0'
          } z-50 ${menuWidthClass} ${maxMenuHeightClass} rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] shadow-2xl p-1.5 space-y-0.5`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs text-left transition ${
                  isSelected
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                    : 'hover:bg-[#F5F5F5] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate">{opt.label}</div>
                  {opt.hint && (
                    <div className="text-[10px] text-[#6B6B6B] dark:text-neutral-400 truncate">
                      {opt.hint}
                    </div>
                  )}
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
