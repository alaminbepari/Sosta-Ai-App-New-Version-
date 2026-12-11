import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Search, Sparkles, X } from 'lucide-react';
import type { AIModelRecord } from '../../shared/types';
import {
  classifyModelProviderFamily,
  getAllProviderFamiliesForModels,
  getProviderFamilyMeta,
  type AIProviderFamilyId,
  type ProviderFamilyBrandingMap,
} from '../lib/providerFamilyUtils';
import { bottomSheetVariants, modalBackdropVariants } from '../lib/motionConfig';
import { ProviderBrandLogo } from './ProviderBrandLogo';

function formatTierLabel(minPlanTier: number): string {
  return minPlanTier === 0 ? 'Free' : `Tier ${minPlanTier}`;
}

function formatPriceRate(model: AIModelRecord): string | null {
  const input = Number(model.providerInputCostPer1m || 0);
  const output = Number(model.providerOutputCostPer1m || 0);
  if (input <= 0 && output <= 0) {
    return null;
  }
  const fmt = (val: number) => (val >= 1 ? val.toFixed(2).replace(/\.00$/, '') : val.toFixed(2));
  return `$${fmt(input)}/$${fmt(output)} per 1M`;
}

export interface TrioModelPickerTriggerProps {
  id?: string;
  testId?: string;
  ariaLabel?: string;
  value: string;
  models: AIModelRecord[];
  autoLabel: string;
  autoHint?: string;
  disabled?: boolean;
  compact?: boolean;
  branding?: ProviderFamilyBrandingMap;
  onClick: () => void;
}

export function TrioModelPickerTrigger({
  id,
  testId,
  ariaLabel,
  value,
  models,
  autoLabel,
  autoHint,
  disabled = false,
  compact = false,
  branding,
  onClick,
}: TrioModelPickerTriggerProps) {
  const selectedModel = useMemo(
    () => (value && value !== 'auto' ? models.find((m) => m.id === value) ?? null : null),
    [models, value]
  );

  const familyId = selectedModel ? classifyModelProviderFamily(selectedModel) : null;
  const familyMeta = familyId ? getProviderFamilyMeta(familyId, branding) : null;

  const subtitle = selectedModel
    ? [
        familyMeta?.shortLabel,
        selectedModel.providerName,
        formatTierLabel(selectedModel.minPlanTier),
      ]
        .filter(Boolean)
        .join(' · ')
    : autoHint || 'Smart automatic selection';

  return (
    <button
      id={id}
      type="button"
      data-testid={testId}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={`group w-full text-left rounded-lg border transition-colors flex items-center justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30 focus:border-[#4F6BFF] disabled:opacity-50 disabled:cursor-not-allowed ${
        compact
          ? 'min-h-[42px] px-2.5 py-2 border-slate-200 dark:border-[#262E44] bg-slate-50 dark:bg-[#0B0E17] hover:border-slate-300 dark:hover:border-[#36415E]'
          : 'min-h-[46px] px-3 py-2 border-slate-200 dark:border-[#262E44] bg-white dark:bg-[#10131C] hover:border-[#4F6BFF]/60 dark:hover:border-[#4F6BFF]/60'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <span
          className={`rounded-md border border-slate-200/90 dark:border-[#232A3E] bg-slate-50 dark:bg-[#151A28] inline-flex items-center justify-center shrink-0 ${
            compact ? 'w-7 h-7' : 'w-8 h-8'
          }`}
        >
          {selectedModel && familyId ? (
            <ProviderBrandLogo
              family={familyId}
              logoUrl={selectedModel.logoUrl}
              brandingOverride={branding?.[familyId]}
              size="sm"
            />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-[#4F6BFF]" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div
            className={`font-medium text-slate-950 dark:text-white truncate ${
              compact ? 'text-[12px] leading-tight' : 'text-xs leading-snug'
            }`}
          >
            {selectedModel ? selectedModel.displayName : autoLabel}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums leading-tight mt-0.5">
            {subtitle}
          </div>
        </div>
      </div>

      <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 transition-colors shrink-0" />
    </button>
  );
}

export interface TrioModelPickerModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  selectedValue: string;
  autoLabel: string;
  autoDescription?: string;
  models: AIModelRecord[];
  branding?: ProviderFamilyBrandingMap;
  onSelect: (modelId: string) => void;
  onClose: () => void;
}

export function TrioModelPickerModal({
  isOpen,
  title,
  subtitle,
  selectedValue,
  autoLabel,
  autoDescription,
  models,
  branding,
  onSelect,
  onClose,
}: TrioModelPickerModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFamily, setActiveFamily] = useState<'all' | AIProviderFamilyId>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Reset filters whenever the modal opens for a new target
  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setActiveFamily('all');

    // Only auto-focus search on fine-pointer desktop devices so mobile keyboard doesn't cover the list
    const isDesktopPointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches;

    if (isDesktopPointer) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, title]);

  // Lock background scroll & support Escape key close
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const enrichedModels = useMemo(() => {
    return models.map((model) => {
      const familyId: AIProviderFamilyId =
        classifyModelProviderFamily(model) ?? (model.providerSlug || 'other');
      const familyMeta = getProviderFamilyMeta(familyId, branding);
      return { model, familyId, familyMeta };
    });
  }, [models, branding]);

  const familyTabs = useMemo(() => {
    const discovered = getAllProviderFamiliesForModels(models, branding);
    const counts = new Map<AIProviderFamilyId, number>();
    for (const item of enrichedModels) {
      counts.set(item.familyId, (counts.get(item.familyId) ?? 0) + 1);
    }
    return discovered
      .map((meta) => ({
        meta,
        count: counts.get(meta.id) ?? 0,
      }))
      .filter((entry) => entry.count > 0);
  }, [models, branding, enrichedModels]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredItems = useMemo(() => {
    return enrichedModels.filter(({ model, familyId, familyMeta }) => {
      if (activeFamily !== 'all' && familyId !== activeFamily) {
        return false;
      }
      if (!normalizedQuery) return true;
      const tierText = formatTierLabel(model.minPlanTier).toLowerCase();
      return (
        model.displayName.toLowerCase().includes(normalizedQuery) ||
        model.modelKey.toLowerCase().includes(normalizedQuery) ||
        model.providerName.toLowerCase().includes(normalizedQuery) ||
        model.description.toLowerCase().includes(normalizedQuery) ||
        familyMeta.label.toLowerCase().includes(normalizedQuery) ||
        familyMeta.shortLabel.toLowerCase().includes(normalizedQuery) ||
        tierText.includes(normalizedQuery)
      );
    });
  }, [enrichedModels, activeFamily, normalizedQuery]);

  const groupedSections = useMemo(() => {
    const groupMap = new Map<
      AIProviderFamilyId,
      {
        familyId: AIProviderFamilyId;
        label: string;
        shortLabel: string;
        items: typeof filteredItems;
      }
    >();

    for (const item of filteredItems) {
      let group = groupMap.get(item.familyId);
      if (!group) {
        group = {
          familyId: item.familyId,
          label: item.familyMeta.label,
          shortLabel: item.familyMeta.shortLabel,
          items: [],
        };
        groupMap.set(item.familyId, group);
      }
      group.items.push(item);
    }

    // Order sections following familyTabs order
    const ordered: Array<{
      familyId: AIProviderFamilyId;
      label: string;
      shortLabel: string;
      items: typeof filteredItems;
    }> = [];
    for (const tab of familyTabs) {
      const grp = groupMap.get(tab.meta.id);
      if (grp && grp.items.length > 0) {
        ordered.push(grp);
        groupMap.delete(tab.meta.id);
      }
    }
    for (const remaining of groupMap.values()) {
      if (remaining.items.length > 0) ordered.push(remaining);
    }
    return ordered;
  }, [filteredItems, familyTabs]);

  const showAutoOption = useMemo(() => {
    if (activeFamily !== 'all') return false;
    if (!normalizedQuery) return true;
    const haystack = `${autoLabel} ${autoDescription ?? ''} auto default smart`.toLowerCase();
    return haystack.includes(normalizedQuery);
  }, [activeFamily, normalizedQuery, autoLabel, autoDescription]);

  const currentSelectionLabel = useMemo(() => {
    if (!selectedValue || selectedValue === 'auto') return autoLabel;
    const found = models.find((m) => m.id === selectedValue);
    return found ? found.displayName : autoLabel;
  }, [selectedValue, models, autoLabel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trio-model-picker-title"
          data-testid="trio-model-picker-modal"
        >
          {/* Backdrop */}
          <motion.div
            variants={modalBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/60 dark:bg-black/75 backdrop-blur-[2px]"
          />

          {/* Responsive Popup Dialog (Bottom Sheet on Mobile, Centered Modal on Desktop) */}
          <motion.div
            variants={bottomSheetVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="relative z-10 w-full sm:max-w-xl max-h-[86dvh] sm:max-h-[82vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-[#232A3E] bg-white dark:bg-[#10131C] shadow-2xl overflow-hidden"
          >
            {/* Mobile drag handle indicator */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-9 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Header */}
            <div className="px-4 sm:px-5 pt-2.5 sm:pt-4 pb-3 border-b border-slate-200/80 dark:border-[#1D2335] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3
                  id="trio-model-picker-title"
                  className="font-display text-[15px] font-semibold text-slate-950 dark:text-white truncate"
                >
                  {title}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                  {subtitle || 'Choose an active model from your catalog'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close model picker"
                data-testid="trio-model-picker-close"
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A2032] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Provider Filter Strip */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-[#1D2335] bg-slate-50/70 dark:bg-[#0C0F18] space-y-2.5 shrink-0">
              {/* Search Box */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search model, provider, or tier..."
                  data-testid="trio-model-picker-search"
                  className="w-full h-10 pl-9 pr-9 rounded-lg border border-slate-200 dark:border-[#252D43] bg-white dark:bg-[#111522] text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#4F6BFF] focus:ring-2 focus:ring-[#4F6BFF]/20"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="w-7 h-7 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-1.5 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Provider Filter Tabs */}
              {familyTabs.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Filter models by provider"
                  className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeFamily === 'all'}
                    onClick={() => setActiveFamily('all')}
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                      activeFamily === 'all'
                        ? 'border-[#4F6BFF] bg-[#4F6BFF] text-white'
                        : 'border-slate-200 dark:border-[#242C42] bg-white dark:bg-[#121624] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-[#34405F]'
                    }`}
                  >
                    <span>All</span>
                    <span
                      className={`text-[11px] tabular-nums ${
                        activeFamily === 'all' ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {models.length}
                    </span>
                  </button>

                  {familyTabs.map(({ meta, count }) => {
                    const isSelected = activeFamily === meta.id;
                    return (
                      <button
                        key={meta.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setActiveFamily(meta.id)}
                        className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                          isSelected
                            ? 'border-[#4F6BFF] bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#93A8FF]'
                            : 'border-slate-200 dark:border-[#242C42] bg-white dark:bg-[#121624] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-[#34405F]'
                        }`}
                      >
                        <ProviderBrandLogo
                          family={meta.id}
                          brandingOverride={branding?.[meta.id]}
                          size="sm"
                        />
                        <span>{meta.shortLabel}</span>
                        <span className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Scrollable Model Options List */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-4 py-3 space-y-3">
              {/* Auto / Default Option */}
              {showAutoOption && (
                <button
                  type="button"
                  data-testid="trio-picker-option-auto"
                  onClick={() => {
                    onSelect('auto');
                    onClose();
                  }}
                  className={`w-full min-h-[58px] text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 transition-colors ${
                    selectedValue === 'auto'
                      ? 'border-[#4F6BFF] bg-[#4F6BFF]/[0.07] dark:bg-[#4F6BFF]/[0.14]'
                      : 'border-slate-200 dark:border-[#21283B] bg-slate-50/70 dark:bg-[#131826] hover:border-slate-300 dark:hover:border-[#323C58]'
                  }`}
                >
                  <span className="w-9 h-9 rounded-lg border border-[#4F6BFF]/25 bg-[#4F6BFF]/10 text-[#4F6BFF] inline-flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold text-slate-950 dark:text-white truncate">
                      {autoLabel}
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {autoDescription || 'Automatically routes to the optimal available model'}
                    </div>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 transition-colors ${
                      selectedValue === 'auto'
                        ? 'bg-[#4F6BFF] text-white'
                        : 'border border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {selectedValue === 'auto' && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </span>
                </button>
              )}

              {/* Grouped Model Sections */}
              {groupedSections.length > 0 ? (
                <div className="space-y-4">
                  {groupedSections.map((section) => (
                    <div key={section.familyId} className="space-y-1.5">
                      {/* Provider Section Header */}
                      <div className="px-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <ProviderBrandLogo
                            family={section.familyId}
                            brandingOverride={branding?.[section.familyId]}
                            size="sm"
                          />
                          <span className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 truncate">
                            {section.label}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                          {section.items.length}
                        </span>
                      </div>

                      {/* Model Rows */}
                      <div className="rounded-xl border border-slate-200/90 dark:border-[#1F2638] divide-y divide-slate-200/80 dark:divide-[#1C2233] overflow-hidden bg-white dark:bg-[#111521]">
                        {section.items.map(({ model, familyId, familyMeta }) => {
                          const isSelected = selectedValue === model.id;
                          const priceRate = formatPriceRate(model);
                          const metaLine = [
                            familyMeta.shortLabel,
                            model.providerName,
                            formatTierLabel(model.minPlanTier),
                            priceRate,
                          ]
                            .filter(Boolean)
                            .join(' · ');

                          return (
                            <button
                              key={model.id}
                              type="button"
                              data-testid={`trio-picker-option-${model.id}`}
                              onClick={() => {
                                onSelect(model.id);
                                onClose();
                              }}
                              className={`w-full min-h-[60px] text-left px-3 py-2.5 flex items-center gap-3 transition-colors ${
                                isSelected
                                  ? 'bg-[#4F6BFF]/[0.08] dark:bg-[#4F6BFF]/[0.15]'
                                  : 'hover:bg-slate-50 dark:hover:bg-[#161C2C] active:bg-slate-100 dark:active:bg-[#1A2135]'
                              }`}
                            >
                              <span className="w-9 h-9 rounded-lg border border-slate-200/90 dark:border-[#242C42] bg-slate-50 dark:bg-[#161B2B] inline-flex items-center justify-center shrink-0">
                                <ProviderBrandLogo
                                  family={familyId}
                                  logoUrl={model.logoUrl}
                                  brandingOverride={branding?.[familyId]}
                                  size="md"
                                />
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="text-[13.5px] font-semibold text-slate-950 dark:text-white truncate leading-snug">
                                  {model.displayName}
                                </div>
                                <div className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate tabular-nums mt-0.5">
                                  {metaLine}
                                </div>
                                {model.description && (
                                  <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
                                    {model.description}
                                  </div>
                                )}
                              </div>

                              <span
                                className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? 'bg-[#4F6BFF] text-white'
                                    : 'border border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                !showAutoOption && (
                  <div className="py-10 px-4 text-center space-y-2.5">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                      No models match &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Try another keyword or clear the active provider filter.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveFamily('all');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A334B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#192033] transition-colors"
                    >
                      Reset filters
                    </button>
                  </div>
                )
              )}
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-5 py-3 border-t border-slate-200/80 dark:border-[#1D2335] bg-slate-50/80 dark:bg-[#0C0F18] flex items-center justify-between gap-3 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="min-w-0 text-xs text-slate-500 dark:text-slate-400 truncate">
                Selected:{' '}
                <span className="font-medium text-slate-900 dark:text-white">
                  {currentSelectionLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#262F47] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2235] transition-colors shrink-0"
              >
                Close
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
