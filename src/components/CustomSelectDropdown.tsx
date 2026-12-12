import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';
import { dropdownMenuVariants } from '../lib/motionConfig';
import { getNextDropdownIndex } from '../lib/modelDropdownUtils';
import { computeFloatingPopoverPosition } from '../lib/videoStudioUtils';

export interface CustomSelectOption {
  value: string;
  label: string;
  /** Optional shorter label rendered inside the closed trigger button */
  triggerLabel?: string;
  description?: string;
  disabled?: boolean;
}

interface CustomSelectDropdownProps {
  id?: string;
  value: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  /** 'compact' for inline toolbar controls, 'field' for admin form inputs, 'studio' for neutral studio composers */
  variant?: 'compact' | 'field' | 'studio';
  leadingIcon?: ReactNode;
  className?: string;
  minMenuWidth?: number;
}

export function CustomSelectDropdown({
  id,
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  placeholder = 'Select an option',
  variant = 'field',
  leadingIcon,
  className = '',
  minMenuWidth,
}: CustomSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const activeIndex = options.findIndex((o) => o.value === value);
  const activeOption = activeIndex >= 0 ? options[activeIndex] : options[0] ?? null;

  const updateMenuPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const preferredWidth = Math.max(
      rect.width,
      minMenuWidth ?? (variant === 'compact' ? 210 : variant === 'studio' ? 210 : 220)
    );
    const pos = computeFloatingPopoverPosition({
      triggerRect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
      },
      menuWidth: preferredWidth,
      menuMaxHeight: 280,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    setMenuPos(pos);
  }, [minMenuWidth, variant]);

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex(activeIndex >= 0 ? activeIndex : 0);
    updateMenuPosition();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => {
      updateMenuPosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, activeIndex, updateMenuPosition]);

  const handleSelect = (option: CustomSelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeIndex >= 0 ? activeIndex : 0);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'next', options.length));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeIndex >= 0 ? activeIndex : options.length - 1);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'prev', options.length));
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'first', options.length));
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'last', options.length));
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      const target = options[highlightedIndex];
      if (target && !target.disabled) handleSelect(target);
    }
  };

  const isCompact = variant === 'compact';
  const isStudio = variant === 'studio';

  const triggerClass = isCompact
    ? `inline-flex items-center justify-between gap-1.5 min-h-[32px] rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[13px] sm:text-xs font-medium text-[#0D0D0D] dark:text-[#ECECEC] hover:border-[#BDBDBD] dark:hover:border-[#525252] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D]/15 dark:focus:ring-white/20 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap ${className}`
    : isStudio
    ? `w-full min-h-[42px] flex items-center justify-between gap-1.5 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-[13px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] hover:border-[#BDBDBD] dark:hover:border-[#525252] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D]/15 dark:focus:ring-white/20 disabled:opacity-50 transition-all duration-150 cursor-pointer text-left ${className}`
    : `w-full min-h-[40px] flex items-center justify-between gap-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-[#384360] focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30 disabled:opacity-50 transition-colors cursor-pointer text-left ${className}`;

  const menuContent =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {open && menuPos && options.length > 0 && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel || placeholder}
                variants={dropdownMenuVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                style={{
                  position: 'fixed',
                  top: menuPos.top,
                  left: menuPos.left,
                  width: menuPos.width,
                  zIndex: 80,
                }}
                className={`${
                  menuPos.openUpward ? 'origin-bottom' : 'origin-top'
                } rounded-2xl border border-[#E6E6E6] dark:border-[#363636] bg-white/95 dark:bg-[#222226]/95 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.16)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.52)] p-1.5 overflow-hidden`}
              >
                <div className="max-h-[260px] overflow-y-auto overscroll-contain space-y-0.5 pr-0.5">
                  {options.map((option, idx) => {
                    const isSelected = option.value === value;
                    const isHighlighted = idx === highlightedIndex && !option.disabled;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="option"
                        disabled={option.disabled}
                        aria-disabled={option.disabled || undefined}
                        aria-selected={isSelected}
                        onMouseEnter={() => {
                          if (!option.disabled) setHighlightedIndex(idx);
                        }}
                        onClick={() => handleSelect(option)}
                        className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors duration-150 ${
                          option.disabled
                            ? 'opacity-45 cursor-not-allowed'
                            : isSelected
                            ? 'bg-[#F2F4F8] dark:bg-[#313138] cursor-pointer'
                            : isHighlighted
                            ? 'bg-[#F7F7F7] dark:bg-[#2B2B31] cursor-pointer'
                            : 'hover:bg-[#F7F7F7] dark:hover:bg-[#2B2B31] cursor-pointer'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <span
                            className={`block text-[13px] truncate ${
                              isSelected
                                ? 'font-semibold text-[#0D0D0D] dark:text-white'
                                : 'font-medium text-[#1F1F1F] dark:text-[#ECECEC]'
                            }`}
                          >
                            {option.label}
                          </span>
                          {option.description && (
                            <span className="block text-[11px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate mt-0.5">
                              {option.description}
                            </span>
                          )}
                        </div>
                        <span className="w-4 h-4 inline-flex items-center justify-center shrink-0">
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-[#0D0D0D] dark:text-white stroke-[2.25]" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled || options.length === 0}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClass}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
          {leadingIcon && (
            <span className="inline-flex items-center justify-center shrink-0 text-[#6B6B6B] dark:text-[#A1A1AA]" aria-hidden="true">
              {leadingIcon}
            </span>
          )}
          <span className="truncate">
            {activeOption ? activeOption.triggerLabel ?? activeOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[#737373] dark:text-[#A1A1AA] transition-transform duration-200 ${
            open ? 'rotate-180 text-[#0D0D0D] dark:text-white' : ''
          }`}
        />
      </button>
      {menuContent}
    </>
  );
}
