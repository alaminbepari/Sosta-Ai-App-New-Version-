import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';
import { dropdownMenuVariants } from '../lib/motionConfig';
import { getNextDropdownIndex } from '../lib/modelDropdownUtils';
import {
  AI_PROVIDER_FAMILIES,
  getProviderFamilyMeta,
  type AIProviderFamilyId,
  type AIProviderFamilyMeta,
} from '../lib/providerFamilyUtils';
import { ProviderBrandLogo } from './ProviderBrandLogo';

interface ProviderSelectorDropdownProps {
  selectedFamily: AIProviderFamilyId;
  onSelectFamily: (family: AIProviderFamilyId) => void;
  modelCountsByFamily: Record<string, number>;
  visibleFamilies?: readonly AIProviderFamilyMeta[];
  loading?: boolean;
}

export function ProviderSelectorDropdown({
  selectedFamily,
  onSelectFamily,
  modelCountsByFamily,
  visibleFamilies = AI_PROVIDER_FAMILIES,
  loading = false,
}: ProviderSelectorDropdownProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [menuShiftX, setMenuShiftX] = useState<number>(0);
  const [menuWidth, setMenuWidth] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const familiesToShow = visibleFamilies;
  const activeIndex = familiesToShow.findIndex((f) => f.id === selectedFamily);
  const activeMeta =
    (activeIndex >= 0 ? familiesToShow[activeIndex] : familiesToShow[0]) ||
    getProviderFamilyMeta(selectedFamily);

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex(activeIndex >= 0 ? activeIndex : 0);

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, activeIndex]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === 'undefined') return;
    const updateHorizontalBounds = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const edgePadding = 12;
      const viewportWidth = window.innerWidth;
      const desiredWidth = Math.min(
        viewportWidth >= 640 ? 356 : 328,
        Math.max(220, viewportWidth - edgePadding * 2)
      );
      let shiftX = 0;
      if (rect.left + desiredWidth > viewportWidth - edgePadding) {
        shiftX = viewportWidth - edgePadding - (rect.left + desiredWidth);
      }
      if (rect.left + shiftX < edgePadding) {
        shiftX = edgePadding - rect.left;
      }
      setMenuWidth(Math.round(desiredWidth));
      setMenuShiftX(Math.round(shiftX));
    };
    updateHorizontalBounds();
    window.addEventListener('resize', updateHorizontalBounds);
    return () => {
      window.removeEventListener('resize', updateHorizontalBounds);
    };
  }, [open]);

  const handleSelect = (familyId: AIProviderFamilyId) => {
    onSelectFamily(familyId);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const total = familiesToShow.length;
    if (total === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeIndex >= 0 ? activeIndex : 0);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'next', total));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeIndex >= 0 ? activeIndex : total - 1);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'prev', total));
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'first', total));
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'last', total));
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      const target = familiesToShow[highlightedIndex];
      if (target) handleSelect(target.id);
    }
  };

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading AI provider"
        className="inline-flex items-center gap-2 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-full select-none"
      >
        <span className="w-[18px] h-[18px] rounded-[5px] bg-[#E8E8EB] dark:bg-[#323236] animate-pulse shrink-0" />
        <span className="w-20 h-3.5 rounded-full bg-[#E8E8EB] dark:bg-[#323236] animate-pulse" />
        <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 text-[#A1A1AA] dark:text-[#66666E]" />
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-flex min-w-0 max-w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Select AI Provider"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`group inline-flex items-center gap-2 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-full text-[14.5px] sm:text-[15px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-[#ECECEC] transition-colors duration-150 max-w-full min-w-0 cursor-pointer select-none whitespace-nowrap active:scale-[0.98] ${
          open
            ? 'bg-[#F2F2F2] dark:bg-[#2F2F2F]'
            : 'hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2C]'
        }`}
      >
        <span className="w-[18px] h-[18px] shrink-0 inline-flex items-center justify-center">
          <ProviderBrandLogo
            family={activeMeta.id}
            brandingOverride={{
              label: activeMeta.label,
              shortLabel: activeMeta.shortLabel,
              subtitle: activeMeta.subtitle,
              logoUrl: activeMeta.logoUrl ?? null,
              badgeText: activeMeta.badgeText ?? null,
              badgeColor: activeMeta.badgeColor ?? null,
            }}
            size="md"
          />
        </span>
        <span className="truncate">{activeMeta.label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 text-[#737373] dark:text-[#A1A1AA] transition-transform duration-200 ease-out ${
            open ? 'rotate-180 text-[#0D0D0D] dark:text-white' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={listboxId}
            role="listbox"
            aria-label="Select AI Provider"
            variants={dropdownMenuVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{
              left: `${menuShiftX}px`,
              ...(menuWidth ? { width: `${menuWidth}px` } : {}),
            }}
            className="absolute top-full mt-2 z-50 w-[min(328px,calc(100vw-1.5rem))] sm:w-[356px] origin-top-left rounded-2xl border border-[#E6E6E6] dark:border-[#363636] bg-white/95 dark:bg-[#252525]/95 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.14)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.48)] p-1.5 overflow-hidden"
          >
            <div className="space-y-0.5">
              {familiesToShow.map((family, idx) => {
                const isSelected = family.id === selectedFamily;
                const isHighlighted = idx === highlightedIndex;
                const count = modelCountsByFamily[family.id] || 0;

                return (
                  <button
                    key={family.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelect(family.id)}
                    className={`w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors duration-150 cursor-pointer ${
                      isSelected
                        ? 'bg-[#F2F4F8] dark:bg-[#323232]'
                        : isHighlighted
                          ? 'bg-[#F7F7F7] dark:bg-[#2D2D2D]'
                          : 'hover:bg-[#F7F7F7] dark:hover:bg-[#2D2D2D]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="w-8 h-8 rounded-xl bg-[#F5F5F7] dark:bg-[#1E1E20] border border-[#E8E8EB] dark:border-[#34343A] flex items-center justify-center shrink-0 overflow-hidden">
                        <ProviderBrandLogo
                          family={family.id}
                          brandingOverride={{
                            label: family.label,
                            shortLabel: family.shortLabel,
                            subtitle: family.subtitle,
                            logoUrl: family.logoUrl ?? null,
                            badgeText: family.badgeText ?? null,
                            badgeColor: family.badgeColor ?? null,
                          }}
                          size="md"
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[13.5px] truncate ${
                              isSelected
                                ? 'font-semibold text-[#0D0D0D] dark:text-white'
                                : 'font-medium text-[#1F1F1F] dark:text-[#ECECEC]'
                            }`}
                          >
                            {family.label}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate mt-0.5">
                          {family.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {count > 0 && (
                        <span className="text-[11px] font-mono tabular-nums text-[#737373] dark:text-[#A1A1AA]">
                          {count} {count === 1 ? 'model' : 'models'}
                        </span>
                      )}
                      <span className="w-4 h-4 inline-flex items-center justify-center">
                        {isSelected && (
                          <Check className="w-4 h-4 text-[#0D0D0D] dark:text-white stroke-[2.25]" />
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
