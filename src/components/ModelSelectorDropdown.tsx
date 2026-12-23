import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Lock, Sparkles } from 'lucide-react';
import type { AIModelRecord } from '../../shared/types';
import { dropdownMenuVariants, popoverVariants } from '../lib/motionConfig';
import {
  buildModelOptionMeta,
  formatModelTriggerLabel,
  getNextDropdownIndex,
} from '../lib/modelDropdownUtils';
import { isSafeBrandLogoUrl } from '../lib/providerFamilyUtils';

export interface ModelDropdownAutoOption {
  enabled: boolean;
  isSelected: boolean;
  resolvedModel: AIModelRecord | null;
  onSelectAuto: () => void;
}

interface ModelSelectorDropdownProps {
  models: AIModelRecord[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  onLockedModelSelect?: (model: AIModelRecord) => void;
  autoOption?: ModelDropdownAutoOption;
  isGuest?: boolean;
  /** Compact header, inline chat composer, or form field styling */
  variant?: 'header' | 'composer' | 'field';
  /** Direction the dropdown menu opens relative to trigger */
  placement?: 'bottom' | 'top';
  /** Optional small brand mark rendered before the model title */
  leadingIcon?: ReactNode;
  label?: string;
  emptyText?: string;
  testId?: string;
}

export function ModelSelectorDropdown({
  models,
  selectedModelId,
  onSelectModel,
  onLockedModelSelect,
  autoOption,
  isGuest = false,
  variant = 'header',
  placement = 'bottom',
  leadingIcon,
  label = 'Select AI model',
  emptyText = 'No models available',
  testId,
}: ModelSelectorDropdownProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [resolvedPlacement, setResolvedPlacement] = useState<'bottom' | 'top'>(placement);
  const [menuMaxHeight, setMenuMaxHeight] = useState<number>(340);
  const [menuShiftX, setMenuShiftX] = useState<number>(0);
  const [menuWidth, setMenuWidth] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const hasAutoOption = Boolean(autoOption?.enabled && models.length > 0);
  const isAutoSelected = Boolean(hasAutoOption && autoOption?.isSelected);
  const resolvedAutoModel = autoOption?.resolvedModel || models[0] || null;

  const activeModelIdx = models.findIndex((m) => m.id === selectedModelId);
  const activeModel = (activeModelIdx >= 0 ? models[activeModelIdx] : models[0]) || null;

  const totalOptions = models.length + (hasAutoOption ? 1 : 0);
  const activeOptionIndex = isAutoSelected
    ? 0
    : activeModelIdx >= 0
      ? activeModelIdx + (hasAutoOption ? 1 : 0)
      : 0;

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex(activeOptionIndex >= 0 ? activeOptionIndex : 0);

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
  }, [open, activeOptionIndex]);

  const handleSelectManual = (model: AIModelRecord) => {
    const meta = buildModelOptionMeta(model, isGuest);
    if (meta.requiresUpgrade && onLockedModelSelect) {
      setOpen(false);
      triggerRef.current?.focus();
      onLockedModelSelect(model);
      return;
    }
    onSelectModel(model.id);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleSelectAuto = () => {
    autoOption?.onSelectAuto();
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (totalOptions === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeOptionIndex >= 0 ? activeOptionIndex : 0);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'next', totalOptions));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIndex(activeOptionIndex >= 0 ? activeOptionIndex : totalOptions - 1);
      } else {
        setHighlightedIndex((prev) => getNextDropdownIndex(prev, 'prev', totalOptions));
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'first', totalOptions));
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setHighlightedIndex(getNextDropdownIndex(highlightedIndex, 'last', totalOptions));
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      if (hasAutoOption && highlightedIndex === 0) {
        handleSelectAuto();
      } else {
        const modelIdx = hasAutoOption ? highlightedIndex - 1 : highlightedIndex;
        const target = models[modelIdx];
        if (target) handleSelectManual(target);
      }
    }
  };

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === 'undefined') return;

    const updatePosition = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const headerReservePx = 72;
      const edgePaddingPx = 12;
      const spaceAbove = Math.max(0, rect.top - headerReservePx);
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - edgePaddingPx);

      let nextPlacement: 'bottom' | 'top' = placement;
      if (placement === 'top' && spaceAbove < 320 && spaceBelow >= spaceAbove) {
        nextPlacement = 'bottom';
      } else if (placement === 'bottom' && spaceBelow < 220 && spaceAbove > spaceBelow) {
        nextPlacement = 'top';
      }
      const available = nextPlacement === 'top' ? spaceAbove : spaceBelow;
      setResolvedPlacement(nextPlacement);
      setMenuMaxHeight(Math.max(150, Math.min(340, Math.floor(available - 16))));

      if (variant === 'header' || variant === 'composer') {
        const viewportWidth = window.innerWidth;
        const desiredWidth = Math.min(
          viewportWidth >= 640 ? 336 : 320,
          Math.max(220, viewportWidth - edgePaddingPx * 2)
        );
        let shiftX = 0;
        if (rect.left + desiredWidth > viewportWidth - edgePaddingPx) {
          shiftX = viewportWidth - edgePaddingPx - (rect.left + desiredWidth);
        }
        if (rect.left + shiftX < edgePaddingPx) {
          shiftX = edgePaddingPx - rect.left;
        }
        setMenuWidth(Math.round(desiredWidth));
        setMenuShiftX(Math.round(shiftX));
      } else {
        setMenuWidth(null);
        setMenuShiftX(0);
      }
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, placement, variant]);

  const isHeader = variant === 'header';
  const isComposer = variant === 'composer';
  const isTopPlacement = resolvedPlacement === 'top';

  const triggerClassName = isHeader
    ? `group inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-full text-[14.5px] sm:text-[15px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-[#ECECEC] transition-all duration-200 max-w-full min-w-0 cursor-pointer select-none active:scale-[0.98] ${
        open ? 'bg-[#F2F2F2] dark:bg-[#2F2F2F]' : 'hover:bg-[#F4F4F4] dark:hover:bg-[#2C2C2C]'
      }`
    : isComposer
    ? `group inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11.5px] font-medium tracking-[-0.005em] border border-[#E4E4E7] dark:border-[#3F3F46] text-[#262626] dark:text-[#E5E5E5] transition-all duration-150 max-w-[150px] sm:max-w-[220px] md:max-w-[260px] min-w-0 cursor-pointer select-none active:scale-[0.98] disabled:opacity-50 disabled:cursor-default ${
        open
          ? 'bg-[#EAEAEA] dark:bg-[#3A3A3A] text-[#0D0D0D] dark:text-white'
          : 'bg-[#F4F4F5] dark:bg-[#2F2F2F] hover:bg-[#EAEAEB] dark:hover:bg-[#383838]'
      }`
    : `w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3.5 py-2 text-[13.5px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] hover:border-[#BDBDBD] dark:hover:border-[#525252] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D]/15 dark:focus:ring-white/20 transition-all duration-200 cursor-pointer text-left`;

  const popoverPositionClass = isTopPlacement
    ? 'bottom-full mb-2.5 origin-bottom-left'
    : 'top-full mt-2 origin-top-left';

  const popoverWidthClass =
    isHeader || isComposer
      ? 'w-[min(320px,calc(100vw-1.5rem))] sm:w-[336px]'
      : 'left-0 right-0 w-full';

  const triggerText = isAutoSelected
    ? 'Auto'
    : formatModelTriggerLabel(activeModel, emptyText);

  const triggerTitle = isAutoSelected && resolvedAutoModel
    ? `Auto · Smart Saver (${resolvedAutoModel.displayName})`
    : undefined;

  return (
    <div
      ref={containerRef}
      className={`relative ${isHeader || isComposer ? 'inline-flex min-w-0 max-w-full' : 'w-full'}`}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        title={triggerTitle}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={models.length === 0}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClassName}
      >
        {leadingIcon && (
          <span className="inline-flex items-center justify-center shrink-0" aria-hidden="true">
            {leadingIcon}
          </span>
        )}
        <span className="truncate">{triggerText}</span>
        {isAutoSelected && resolvedAutoModel && isComposer && (
          <span className="hidden md:inline text-[10.5px] font-normal text-[#737373] dark:text-[#A1A1AA] truncate">
            · {resolvedAutoModel.displayName}
          </span>
        )}
        <ChevronDown
          className={`${isComposer ? 'w-3 h-3 opacity-60' : 'w-3.5 h-3.5'} shrink-0 text-[#737373] dark:text-[#A1A1AA] transition-transform duration-200 ease-out ${
            open ? 'rotate-180 text-[#0D0D0D] dark:text-white' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && models.length > 0 && (
          <motion.div
            id={listboxId}
            role="listbox"
            aria-label={label}
            variants={isTopPlacement ? popoverVariants : dropdownMenuVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={
              isHeader || isComposer
                ? {
                    left: `${menuShiftX}px`,
                    ...(menuWidth ? { width: `${menuWidth}px` } : {}),
                  }
                : undefined
            }
            className={`absolute ${popoverPositionClass} z-50 rounded-2xl border border-[#E6E6E6] dark:border-[#363636] bg-white/95 dark:bg-[#252525]/95 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.14)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.48)] p-1.5 overflow-hidden ${popoverWidthClass}`}
          >
            <div
              style={{ maxHeight: `${menuMaxHeight}px` }}
              className="overflow-y-auto overscroll-contain space-y-0.5 pr-0.5"
            >
              {hasAutoOption && (
                <>
                  <button
                    type="button"
                    role="option"
                    data-testid="model-option-auto"
                    aria-selected={isAutoSelected}
                    onMouseEnter={() => setHighlightedIndex(0)}
                    onClick={handleSelectAuto}
                    className={`w-full min-h-[50px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors duration-150 cursor-pointer ${
                      isAutoSelected
                        ? 'bg-[#EEF3FF] dark:bg-[#253048]'
                        : highlightedIndex === 0
                          ? 'bg-[#F7F7F7] dark:bg-[#2D2D2D]'
                          : 'hover:bg-[#F7F7F7] dark:hover:bg-[#2D2D2D]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#2563EB] dark:text-[#7AB3FF]" />
                        <span
                          className={`text-[13.5px] truncate ${
                            isAutoSelected
                              ? 'font-semibold text-[#0D0D0D] dark:text-white'
                              : 'font-medium text-[#1F1F1F] dark:text-[#ECECEC]'
                          }`}
                        >
                          Auto
                        </span>
                        <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#7AB3FF] shrink-0">
                          Smart Saver
                        </span>
                      </div>
                      <p className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate mt-0.5">
                        {resolvedAutoModel
                          ? `Lowest cost · ${resolvedAutoModel.displayName}`
                          : 'Automatically picks the most economical model'}
                      </p>
                    </div>

                    <div className="flex items-center shrink-0">
                      <span className="w-4 h-4 inline-flex items-center justify-center">
                        {isAutoSelected && (
                          <Check className="w-4 h-4 text-[#2563EB] dark:text-[#7AB3FF] stroke-[2.25]" />
                        )}
                      </span>
                    </div>
                  </button>
                  <div
                    className="my-1 mx-2 border-t border-[#ECECEC] dark:border-[#343434]"
                    role="separator"
                  />
                </>
              )}

              {models.map((model, idx) => {
                const optionIdx = idx + (hasAutoOption ? 1 : 0);
                const meta = buildModelOptionMeta(model, isGuest);
                const isSelected = !isAutoSelected && activeModel?.id === model.id;
                const isHighlighted = optionIdx === highlightedIndex;

                return (
                  <button
                    key={model.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={meta.requiresUpgrade ? true : undefined}
                    data-locked={meta.requiresUpgrade ? 'true' : 'false'}
                    onMouseEnter={() => setHighlightedIndex(optionIdx)}
                    onClick={() => handleSelectManual(model)}
                    className={`w-full min-h-[46px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors duration-150 cursor-pointer ${
                      isSelected
                        ? 'bg-[#F2F4F8] dark:bg-[#323232]'
                        : isHighlighted
                        ? 'bg-[#F7F7F7] dark:bg-[#2D2D2D]'
                        : 'hover:bg-[#F7F7F7] dark:hover:bg-[#2D2D2D]'
                    } ${meta.requiresUpgrade ? 'opacity-75' : ''}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {model.logoUrl && isSafeBrandLogoUrl(model.logoUrl) && (
                          <img
                            src={model.logoUrl}
                            alt=""
                            aria-hidden="true"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                            className={`w-4 h-4 rounded-[4px] object-cover shrink-0 ${
                              meta.requiresUpgrade ? 'grayscale opacity-70' : ''
                            }`}
                          />
                        )}
                        <span
                          className={`text-[13.5px] truncate ${
                            meta.requiresUpgrade
                              ? 'font-medium text-[#52525B] dark:text-[#A1A1AA]'
                              : isSelected
                              ? 'font-semibold text-[#0D0D0D] dark:text-white'
                              : 'font-medium text-[#1F1F1F] dark:text-[#ECECEC]'
                          }`}
                        >
                          {meta.title}
                        </span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 shrink-0">
                          {meta.speedCostBadge}
                        </span>
                        {meta.requiresUpgrade && (
                          <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#7AB3FF] shrink-0">
                            {isGuest ? 'Sign in' : 'Upgrade'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate mt-0.5">
                        {meta.subtitle}
                      </p>
                    </div>

                    <div className="flex items-center shrink-0">
                      <span className="w-4 h-4 inline-flex items-center justify-center">
                        {meta.requiresUpgrade ? (
                          <Lock className="w-3.5 h-3.5 text-[#8E8E93] dark:text-[#71717A]" aria-label="Locked model" />
                        ) : isSelected ? (
                          <Check className="w-4 h-4 text-[#0D0D0D] dark:text-white stroke-[2.25]" />
                        ) : null}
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
