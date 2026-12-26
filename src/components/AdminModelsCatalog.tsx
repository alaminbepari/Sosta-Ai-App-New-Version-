import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Clapperboard,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Palette,
  Pencil,
  PlugZap,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AIModelRecord } from '../../shared/types';
import {
  classifyModelProviderFamily,
  getDefaultProviderFamilyMeta,
  groupModelsForAdminCatalog,
  type AdminModelGroupId,
  type AIProviderFamilyId,
  type ProviderFamilyBrandingMap,
  type ProviderFamilyBrandOverride,
  type ProviderFamilyVisibilityMap,
} from '../lib/providerFamilyUtils';
import { processLogoImageFile } from '../lib/logoUploadUtils';
import { formatApiProviderLabel } from '../../shared/billingLogic';
import { ProviderBrandLogo } from './ProviderBrandLogo';

interface AdminModelsCatalogProps {
  models: AIModelRecord[];
  providerFamilyVisibility: ProviderFamilyVisibilityMap;
  providerFamilyBranding: ProviderFamilyBrandingMap;
  togglingFamilyId: string | null;
  togglingModelId: string | null;
  confirmDeleteModelId: string | null;
  onToggleProviderFamily: (familyId: AIProviderFamilyId, enabled: boolean) => void;
  onSaveProviderBranding: (
    familyId: AIProviderFamilyId,
    payload: ProviderFamilyBrandOverride & { reset?: boolean }
  ) => Promise<void>;
  onBulkToggleFamilyModels: (groupId: AdminModelGroupId, isActive: boolean) => void;
  onToggleModel: (model: AIModelRecord) => void;
  onEditModel: (model: AIModelRecord) => void;
  onDeleteModel: (model: AIModelRecord) => void;
  onOpenAddModel: () => void;
  onOpenModelHub?: () => void;
}

const BRAND_COLOR_SWATCHES = [
  '#4F6BFF',
  '#10A37F',
  '#7C3AED',
  '#E11D48',
  '#F59E0B',
  '#0EA5E9',
  '#76B900',
  '#111827',
];

export function AdminModelsCatalog({
  models,
  providerFamilyVisibility,
  providerFamilyBranding,
  togglingFamilyId,
  togglingModelId,
  confirmDeleteModelId,
  onToggleProviderFamily,
  onSaveProviderBranding,
  onBulkToggleFamilyModels,
  onToggleModel,
  onEditModel,
  onDeleteModel,
  onOpenAddModel,
  onOpenModelHub,
}: AdminModelsCatalogProps) {
  const [selectedGroup, setSelectedGroup] = useState<'all' | AdminModelGroupId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | '0' | '1' | '2+'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [editingBrandFamilyId, setEditingBrandFamilyId] = useState<AIProviderFamilyId | null>(null);
  const [brandDraft, setBrandDraft] = useState<{
    label: string;
    shortLabel: string;
    subtitle: string;
    logoUrl: string;
    badgeText: string;
    badgeColor: string;
  }>({
    label: '',
    shortLabel: '',
    subtitle: '',
    logoUrl: '',
    badgeText: '',
    badgeColor: '',
  });
  const [brandError, setBrandError] = useState<string | null>(null);
  const [savingBrand, setSavingBrand] = useState(false);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  const allSections = useMemo(
    () => groupModelsForAdminCatalog(models, providerFamilyBranding),
    [models, providerFamilyBranding]
  );

  const openBrandEditor = (familyId: AIProviderFamilyId) => {
    const existing = providerFamilyBranding[familyId];
    const defaults = getDefaultProviderFamilyMeta(familyId);
    setBrandError(null);
    setBrandDraft({
      label: existing?.label ?? defaults.label,
      shortLabel: existing?.shortLabel ?? '',
      subtitle: existing?.subtitle ?? defaults.subtitle,
      logoUrl: existing?.logoUrl ?? '',
      badgeText: existing?.badgeText ?? '',
      badgeColor: existing?.badgeColor ?? '',
    });
    setEditingBrandFamilyId(familyId);
  };

  const handleUploadBrandLogo = async (file: File | null) => {
    if (!file) return;
    setBrandError(null);
    try {
      const dataUrl = await processLogoImageFile(file);
      setBrandDraft((prev) => ({ ...prev, logoUrl: dataUrl }));
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : 'Failed to process logo image.');
    } finally {
      if (logoFileInputRef.current) logoFileInputRef.current.value = '';
    }
  };

  const handleSubmitBrand = async (familyId: AIProviderFamilyId) => {
    setSavingBrand(true);
    setBrandError(null);
    try {
      const defaults = getDefaultProviderFamilyMeta(familyId);
      const trimmedLabel = brandDraft.label.trim();
      const trimmedShort = brandDraft.shortLabel.trim();
      const trimmedSubtitle = brandDraft.subtitle.trim();
      const trimmedLogo = brandDraft.logoUrl.trim();
      const trimmedBadgeText = brandDraft.badgeText.trim();
      const trimmedBadgeColor = brandDraft.badgeColor.trim();

      await onSaveProviderBranding(familyId, {
        label: trimmedLabel && trimmedLabel !== defaults.label ? trimmedLabel : undefined,
        shortLabel: trimmedShort || undefined,
        subtitle:
          trimmedSubtitle && trimmedSubtitle !== defaults.subtitle ? trimmedSubtitle : undefined,
        logoUrl: trimmedLogo || null,
        badgeText: trimmedBadgeText || null,
        badgeColor: trimmedBadgeColor || null,
      });
      setEditingBrandFamilyId(null);
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : 'Failed to save brand settings.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleResetBrand = async (familyId: AIProviderFamilyId) => {
    setSavingBrand(true);
    setBrandError(null);
    try {
      await onSaveProviderBranding(familyId, { reset: true });
      setEditingBrandFamilyId(null);
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : 'Failed to reset brand.');
    } finally {
      setSavingBrand(false);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleSections = useMemo(() => {
    const groupFiltered =
      selectedGroup === 'all'
        ? allSections
        : allSections.filter((section) => section.id === selectedGroup);

    if (!normalizedQuery && tierFilter === 'all') return groupFiltered;

    return groupFiltered
      .map((section) => {
        const sectionMatches =
          Boolean(normalizedQuery) &&
          (section.label.toLowerCase().includes(normalizedQuery) ||
            section.subtitle.toLowerCase().includes(normalizedQuery));
        const matched = section.models.filter((m) => {
          if (tierFilter === '0' && m.minPlanTier !== 0) return false;
          if (tierFilter === '1' && m.minPlanTier !== 1) return false;
          if (tierFilter === '2+' && m.minPlanTier < 2) return false;
          if (!normalizedQuery || sectionMatches) return true;
          return (
            m.displayName.toLowerCase().includes(normalizedQuery) ||
            m.description.toLowerCase().includes(normalizedQuery) ||
            m.modelKey.toLowerCase().includes(normalizedQuery) ||
            m.providerName.toLowerCase().includes(normalizedQuery) ||
            m.capabilities.some((c) => c.toLowerCase().includes(normalizedQuery))
          );
        });
        return {
          ...section,
          models: matched,
        };
      })
      .filter((section) => section.models.length > 0);
  }, [allSections, selectedGroup, normalizedQuery, tierFilter]);

  const kpiStats = useMemo(() => {
    const seen = new Set<string>();
    const list: AIModelRecord[] = [];
    for (const s of visibleSections) {
      for (const m of s.models) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          list.push(m);
        }
      }
    }
    const freeCount = list.filter((m) => m.minPlanTier === 0).length;
    const liveCount = list.filter((m) => {
      const fam = classifyModelProviderFamily(m);
      const famEnabled = fam ? providerFamilyVisibility[fam] !== false : true;
      return famEnabled && m.isActive && m.providerActive;
    }).length;
    const avgIn = list.length
      ? list.reduce((sum, m) => sum + Math.max(0, m.providerInputCostPer1m), 0) / list.length
      : 0;
    const avgOut = list.length
      ? list.reduce((sum, m) => sum + Math.max(0, m.providerOutputCostPer1m), 0) / list.length
      : 0;
    return {
      total: list.length,
      live: liveCount,
      free: freeCount,
      paid: list.length - freeCount,
      avgIn,
      avgOut,
    };
  }, [visibleSections, providerFamilyVisibility]);

  const totalVisibleModelsForUsers = useMemo(() => {
    const liveIds = new Set<string>();
    for (const section of allSections) {
      if (section.isChatProviderFamily) {
        const famId = section.id as AIProviderFamilyId;
        if (providerFamilyVisibility[famId] === false) continue;
      }
      for (const m of section.models) {
        if (m.isActive && m.providerActive) {
          liveIds.add(m.id);
        }
      }
    }
    return liveIds.size;
  }, [allSections, providerFamilyVisibility]);

  return (
    <div className="space-y-5">
      {/* Top Summary & Action Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Customize provider names, logos, short descriptions, and toggle which AI models appear
            to users.{' '}
            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
              {totalVisibleModelsForUsers} of {models.length} models live for users
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="relative flex-1 sm:flex-none sm:w-60">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search models or brands..."
              aria-label="Search AI models"
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30"
            />
          </div>

          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as 'all' | '0' | '1' | '2+')}
            aria-label="Filter by plan tier"
            className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30 cursor-pointer"
          >
            <option value="all">All Tiers</option>
            <option value="0">Free (Tier 0)</option>
            <option value="1">Tier 1</option>
            <option value="2+">Tier 2+</option>
          </select>

          <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Cards view"
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
          </div>

          {onOpenModelHub && (
            <button
              type="button"
              onClick={onOpenModelHub}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#161B29] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5 shrink-0" />
              <span>Browse API Hub</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAddModel}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add AI Model</span>
          </button>
        </div>
      </div>

      {/* Unified Compact Stats Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-[#1E2436]">
        <div className="px-4 py-2.5 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Live Models</span>
            <p className="text-sm font-semibold font-mono tabular-nums text-slate-950 dark:text-white">
              {kpiStats.live} / {kpiStats.total}
            </p>
          </div>
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
        </div>
        <div className="px-4 py-2.5 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Free Starter</span>
            <p className="text-sm font-semibold font-mono tabular-nums text-slate-950 dark:text-white">
              {kpiStats.free}
            </p>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
            Tier 0
          </span>
        </div>
        <div className="px-4 py-2.5 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Paid Plans</span>
            <p className="text-sm font-semibold font-mono tabular-nums text-slate-950 dark:text-white">
              {kpiStats.paid}
            </p>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#4F6BFF]/10 text-[#4F6BFF] dark:text-[#8BA1FF] font-medium">
            Tier 1+
          </span>
        </div>
        <div className="px-4 py-2.5 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Avg API Cost</span>
            <p className="text-sm font-semibold font-mono tabular-nums text-slate-950 dark:text-white">
              ${kpiStats.avgIn.toFixed(2)} / ${kpiStats.avgOut.toFixed(2)}
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400">/ 1M</span>
        </div>
      </div>

      {/* Interactive Provider Filter Tabs */}
      <div
        role="tablist"
        aria-label="Filter models by AI provider"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedGroup === 'all'}
          onClick={() => setSelectedGroup('all')}
          className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
            selectedGroup === 'all'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
              : 'bg-white dark:bg-[#10131C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2436] hover:bg-slate-50 dark:hover:bg-[#161B29]'
          }`}
        >
          <span>All Providers</span>
          <span className="font-mono tabular-nums text-[11px] opacity-75">{models.length}</span>
        </button>

        {allSections.map((section) => {
          const isSelected = selectedGroup === section.id;
          const isFamily = section.isChatProviderFamily;
          const familyEnabled = isFamily
            ? providerFamilyVisibility[section.id as AIProviderFamilyId] !== false
            : true;

          return (
            <button
              key={section.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedGroup(section.id)}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                  : 'bg-white dark:bg-[#10131C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2436] hover:bg-slate-50 dark:hover:bg-[#161B29]'
              } ${!familyEnabled ? 'opacity-65' : ''}`}
            >
              {isFamily ? (
                <ProviderBrandLogo
                  family={section.id as AIProviderFamilyId}
                  brandingOverride={providerFamilyBranding[section.id]}
                  size="sm"
                />
              ) : section.id === 'image' ? (
                <ImageIcon className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              ) : (
                <Clapperboard className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              )}
              <span>{section.label}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                {section.activeCount}/{section.totalCount}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty Search Result */}
      {visibleSections.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-10 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            No models match &ldquo;{searchQuery}&rdquo;
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Clear your search or switch to All Providers to view the complete lineup.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedGroup('all');
              setTierFilter('all');
            }}
            className="mt-4 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-300 dark:border-[#242B3E] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#171C2C]"
          >
            Reset filters
          </button>
        </div>
      ) : (
        /* Unified Catalog Container (no boxy nested scroll cards) */
        <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] divide-y divide-slate-200 dark:divide-[#1E2436] overflow-hidden">
          {visibleSections.map((section) => {
            const isFamily = section.isChatProviderFamily;
            const familyId = isFamily ? (section.id as AIProviderFamilyId) : null;
            const providerEnabled = familyId ? providerFamilyVisibility[familyId] !== false : true;
            const isBusyFamily = togglingFamilyId === section.id;
            const isEditingBrand = Boolean(familyId && editingBrandFamilyId === familyId);
            const defaultMeta = familyId ? getDefaultProviderFamilyMeta(familyId) : null;
            const isSingleProviderView = selectedGroup !== 'all';
            const isCollapsed = !isSingleProviderView && Boolean(collapsedSections[section.id]);
            const shouldClampHeight = false;

            const liveForUsersCount = providerEnabled
              ? section.models.filter((m) => m.isActive && m.providerActive).length
              : 0;

            return (
              <section
                key={section.id}
                data-testid={`admin-provider-group-${section.id}`}
                className="bg-white dark:bg-[#10131C]"
              >
                {/* Provider Group Header */}
                <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-[#1B2030] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50/70 dark:bg-[#0D111A]">
                  <div className="flex items-center gap-3 min-w-0">
                    {!isSingleProviderView && (
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedSections((prev) => ({
                            ...prev,
                            [section.id]: !prev[section.id],
                          }))
                        }
                        aria-label={isCollapsed ? `Expand ${section.label}` : `Collapse ${section.label}`}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-[#1A2133] transition-colors cursor-pointer shrink-0"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-150 ${
                            isCollapsed ? '-rotate-90' : ''
                          }`}
                        />
                      </button>
                    )}
                    <span className="w-9 h-9 rounded-xl bg-white dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                      {familyId ? (
                        <ProviderBrandLogo
                          family={familyId}
                          brandingOverride={providerFamilyBranding[familyId]}
                          size="md"
                        />
                      ) : section.id === 'image' ? (
                        <ImageIcon
                          className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300"
                          aria-hidden="true"
                        />
                      ) : (
                        <Clapperboard
                          className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300"
                          aria-hidden="true"
                        />
                      )}
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                          {section.label}
                        </h3>
                        {section.hasCustomBrand && defaultMeta && section.label !== defaultMeta.label && (
                          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                            ({defaultMeta.label})
                          </span>
                        )}
                        <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {section.subtitle}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                        <span>
                          {section.activeCount}/{section.totalCount} models enabled
                        </span>
                        <span aria-hidden="true"> · </span>
                        {isFamily ? (
                          providerEnabled && liveForUsersCount > 0 ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                              Visible to users ({liveForUsersCount} live)
                            </span>
                          ) : !providerEnabled ? (
                            <span className="text-amber-700 dark:text-amber-400 font-sans font-medium">
                              Hidden from users (provider disabled)
                            </span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-sans font-medium">
                              Hidden from users (no active models)
                            </span>
                          )
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                            {liveForUsersCount} active in{' '}
                            {section.id === 'image' ? 'Image Studio' : 'Video Studio'}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Provider-Level Controls: Edit Brand + Bulk Model Actions + Provider Visibility Switch */}
                  <div className="flex items-center gap-3 flex-wrap shrink-0">
                    {familyId && (
                      <button
                        type="button"
                        data-testid={`edit-brand-${familyId}`}
                        onClick={() =>
                          isEditingBrand
                            ? setEditingBrandFamilyId(null)
                            : openBrandEditor(familyId)
                        }
                        className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                          isEditingBrand
                            ? 'border-[#4F6BFF] bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF]'
                            : 'border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2133]'
                        }`}
                      >
                        <Palette className="w-3.5 h-3.5 shrink-0" />
                        <span>{isEditingBrand ? 'Close Brand' : 'Edit Brand'}</span>
                      </button>
                    )}

                    {section.totalCount > 0 && (
                      <div className="flex items-center gap-2 text-xs">
                        {section.activeCount < section.totalCount && (
                          <button
                            type="button"
                            disabled={isBusyFamily}
                            onClick={() => onBulkToggleFamilyModels(section.id, true)}
                            className="text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white underline underline-offset-2 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            Enable all
                          </button>
                        )}
                        {section.activeCount > 0 && section.activeCount < section.totalCount && (
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                        )}
                        {section.activeCount > 0 && (
                          <button
                            type="button"
                            disabled={isBusyFamily}
                            onClick={() => onBulkToggleFamilyModels(section.id, false)}
                            className="text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 underline underline-offset-2 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            Disable all
                          </button>
                        )}
                      </div>
                    )}

                    {familyId && (
                      <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200 dark:border-[#232A3E]">
                        <span
                          className={`text-xs font-medium whitespace-nowrap ${
                            providerEnabled
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {providerEnabled ? 'Provider Enabled' : 'Provider Disabled'}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={providerEnabled}
                          aria-label={`Toggle ${section.label} provider visibility for users`}
                          data-testid={`provider-toggle-${familyId}`}
                          disabled={isBusyFamily}
                          onClick={() => onToggleProviderFamily(familyId, !providerEnabled)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6BFF] disabled:opacity-50 ${
                            providerEnabled
                              ? 'bg-emerald-600 dark:bg-emerald-500'
                              : 'bg-slate-300 dark:bg-[#2A3248]'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                              providerEnabled ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline Provider Brand Editor */}
                {familyId && isEditingBrand && (
                  <div
                    data-testid={`brand-editor-${familyId}`}
                    className="px-5 py-4 border-b border-slate-200 dark:border-[#1E2436] bg-[#F8FAFF] dark:bg-[#0B0F1A] space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-xl bg-white dark:bg-[#141A2A] border border-slate-200 dark:border-[#252D44] flex items-center justify-center shrink-0 overflow-hidden">
                          <ProviderBrandLogo
                            family={familyId}
                            brandingOverride={{
                              label: brandDraft.label || undefined,
                              shortLabel: brandDraft.shortLabel || brandDraft.label || undefined,
                              subtitle: brandDraft.subtitle || undefined,
                              logoUrl: brandDraft.logoUrl || null,
                              badgeText: brandDraft.badgeText || null,
                              badgeColor: brandDraft.badgeColor || null,
                            }}
                            size="lg"
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            Live Preview: {brandDraft.label.trim() || defaultMeta?.label}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {brandDraft.subtitle.trim() || defaultMeta?.subtitle}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingBrandFamilyId(null)}
                        aria-label="Close brand editor"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-[#1B2234] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {brandError && (
                      <div className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                        {brandError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                      <div>
                        <label
                          htmlFor={`brand-label-${familyId}`}
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Brand Name (shown to users)
                        </label>
                        <input
                          id={`brand-label-${familyId}`}
                          type="text"
                          maxLength={48}
                          value={brandDraft.label}
                          onChange={(e) =>
                            setBrandDraft((prev) => ({ ...prev, label: e.target.value }))
                          }
                          placeholder={defaultMeta?.label || 'e.g. Muse AI'}
                          className="w-full h-9 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0E1320] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label
                          htmlFor={`brand-subtitle-${familyId}`}
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Short Description
                        </label>
                        <input
                          id={`brand-subtitle-${familyId}`}
                          type="text"
                          maxLength={160}
                          value={brandDraft.subtitle}
                          onChange={(e) =>
                            setBrandDraft((prev) => ({ ...prev, subtitle: e.target.value }))
                          }
                          placeholder={defaultMeta?.subtitle || 'Short summary shown in switcher'}
                          className="w-full h-9 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0E1320] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label
                          htmlFor={`brand-logo-url-${familyId}`}
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Custom Logo (Upload PNG/JPG/WebP or paste HTTPS URL)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            ref={logoFileInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            className="hidden"
                            onChange={(e) =>
                              void handleUploadBrandLogo(e.target.files?.[0] ?? null)
                            }
                          />
                          <button
                            type="button"
                            onClick={() => logoFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5 shrink-0" />
                            <span>Upload Logo</span>
                          </button>
                          <input
                            id={`brand-logo-url-${familyId}`}
                            type="text"
                            value={
                              brandDraft.logoUrl.startsWith('data:') ? '' : brandDraft.logoUrl
                            }
                            onChange={(e) =>
                              setBrandDraft((prev) => ({ ...prev, logoUrl: e.target.value }))
                            }
                            placeholder={
                              brandDraft.logoUrl.startsWith('data:')
                                ? 'Uploaded custom logo image active'
                                : 'https://example.com/logo.png'
                            }
                            className="flex-1 min-w-0 h-9 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0E1320] px-3 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/30"
                          />
                          {brandDraft.logoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setBrandDraft((prev) => ({ ...prev, logoUrl: '' }))
                              }
                              className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor={`brand-badge-${familyId}`}
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Fallback Badge Initials &amp; Color
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id={`brand-badge-${familyId}`}
                            type="text"
                            maxLength={3}
                            value={brandDraft.badgeText}
                            onChange={(e) =>
                              setBrandDraft((prev) => ({
                                ...prev,
                                badgeText: e.target.value.toUpperCase(),
                              }))
                            }
                            placeholder="MU"
                            className="w-16 h-9 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0E1320] px-2.5 text-xs font-mono text-center uppercase text-slate-900 dark:text-white"
                          />
                          <div className="flex items-center gap-1 flex-wrap">
                            {BRAND_COLOR_SWATCHES.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                aria-label={`Select badge color ${hex}`}
                                onClick={() =>
                                  setBrandDraft((prev) => ({ ...prev, badgeColor: hex }))
                                }
                                style={{ backgroundColor: hex }}
                                className={`w-5 h-5 rounded-md border transition-transform cursor-pointer ${
                                  brandDraft.badgeColor.toLowerCase() === hex.toLowerCase()
                                    ? 'border-slate-950 dark:border-white scale-110'
                                    : 'border-black/15 dark:border-white/15'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        disabled={savingBrand}
                        onClick={() => void handleResetBrand(familyId)}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-[#242B3E] hover:bg-slate-100 dark:hover:bg-[#171D2E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>Reset to Default</span>
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingBrand}
                          onClick={() => setEditingBrandFamilyId(null)}
                          className="h-8 px-3 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingBrand}
                          onClick={() => void handleSubmitBrand(familyId)}
                          className="h-8 px-4 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {savingBrand ? 'Saving...' : 'Save Brand'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Models Table for This Provider */}
                {isCollapsed ? null : section.models.length === 0 ? (
                  <div className="px-5 py-5 text-xs text-slate-500 dark:text-slate-400">
                    No models configured under {section.label} yet. Click &ldquo;Add AI Model&rdquo;
                    above to register one.
                  </div>
                ) : (
                  <>
                    {/* Mobile Card Layout (< 640px) */}
                    <div
                      className={`sm:hidden divide-y divide-slate-200/70 dark:divide-[#1B2030] ${
                        shouldClampHeight ? 'max-h-[320px] overflow-y-auto overscroll-contain' : ''
                      }`}
                    >
                      {section.models.map((m) => {
                        const isBusyModel = togglingModelId === m.id;
                        const effectivelyLive = providerEnabled && m.isActive && m.providerActive;
                        const isImageOnly =
                          m.capabilities.includes('image') && !m.capabilities.includes('chat');
                        const isVideoOnly =
                          m.capabilities.includes('video') && !m.capabilities.includes('chat');
                        const rowFamily =
                          familyId || classifyModelProviderFamily(m) || 'chatgpt';

                        return (
                          <div
                            key={`mobile-${m.id}`}
                            className={`p-3.5 space-y-2.5 ${
                              !providerEnabled || !m.isActive ? 'opacity-65' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                                  <ProviderBrandLogo
                                    family={rowFamily}
                                    logoUrl={m.logoUrl}
                                    brandingOverride={providerFamilyBranding[rowFamily]}
                                    size="sm"
                                  />
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                    {m.displayName}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                    {m.modelKey}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={m.isActive}
                                aria-label={`Enable or disable ${m.displayName}`}
                                disabled={isBusyModel}
                                onClick={() => onToggleModel(m)}
                                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer disabled:opacity-50 ${
                                  m.isActive
                                    ? 'bg-emerald-600 dark:bg-emerald-500'
                                    : 'bg-slate-300 dark:bg-[#2A3248]'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                    m.isActive ? 'translate-x-4.5' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#161C2C]">
                                  {formatApiProviderLabel(m.providerSlug, m.providerName)}
                                </span>
                                <span className="font-mono tabular-nums">
                                  {isImageOnly || isVideoOnly
                                    ? `$${m.providerOutputCostPer1m.toFixed(2)}/${isVideoOnly ? 'clip' : 'img'}`
                                    : `$${m.providerInputCostPer1m} / $${m.providerOutputCostPer1m}`}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#161C2C] font-mono">
                                  {m.minPlanTier === 0 ? 'Free' : `Tier ${m.minPlanTier}`}
                                </span>
                                <span
                                  className={
                                    effectivelyLive
                                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                      : 'text-slate-400'
                                  }
                                >
                                  {effectivelyLive ? 'Live' : 'Off'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onEditModel(m)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#242B3E] text-[11px] font-medium text-slate-700 dark:text-slate-200"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteModel(m)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-500/30 text-[11px] font-medium text-red-600 dark:text-red-400"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{confirmDeleteModelId === m.id ? 'Confirm' : 'Delete'}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop/Tablet Card Grid View (>= 640px when viewMode === 'grid') */}
                    {viewMode === 'grid' ? (
                      <div
                        className={`hidden sm:grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 p-4 ${
                          shouldClampHeight ? 'max-h-[420px] overflow-y-auto overscroll-contain' : ''
                        }`}
                      >
                        {section.models.map((m) => {
                          const isBusyModel = togglingModelId === m.id;
                          const effectivelyLive = providerEnabled && m.isActive && m.providerActive;
                          const isImageOnly =
                            m.capabilities.includes('image') && !m.capabilities.includes('chat');
                          const isVideoOnly =
                            m.capabilities.includes('video') && !m.capabilities.includes('chat');
                          const rowFamily =
                            familyId || classifyModelProviderFamily(m) || 'chatgpt';
                          const tierBadgeClass =
                            m.minPlanTier === 0
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                              : m.minPlanTier === 1
                                ? 'bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] border-[#4F6BFF]/25'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25';

                          return (
                            <div
                              key={`grid-${m.id}`}
                              className={`rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50/50 dark:bg-[#0D111A]/80 p-3.5 flex flex-col justify-between gap-3 transition-colors hover:border-[#4F6BFF]/40 ${
                                !providerEnabled || !m.isActive ? 'opacity-65' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2.5">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="w-8 h-8 rounded-lg bg-white dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                                    <ProviderBrandLogo
                                      family={rowFamily}
                                      logoUrl={m.logoUrl}
                                      brandingOverride={providerFamilyBranding[rowFamily]}
                                      size="sm"
                                    />
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                      {m.displayName}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                      {m.modelKey}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={m.isActive}
                                  aria-label={`Enable or disable ${m.displayName}`}
                                  disabled={isBusyModel}
                                  onClick={() => onToggleModel(m)}
                                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer disabled:opacity-50 ${
                                    m.isActive
                                      ? 'bg-emerald-600 dark:bg-emerald-500'
                                      : 'bg-slate-300 dark:bg-[#2A3248]'
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                      m.isActive ? 'translate-x-4.5' : 'translate-x-1'
                                    }`}
                                  />
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#141926] border border-slate-200 dark:border-[#242B3E] text-[11px] text-slate-600 dark:text-slate-300">
                                  {formatApiProviderLabel(m.providerSlug, m.providerName)}
                                </span>
                                <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono ${tierBadgeClass}`}>
                                  {m.minPlanTier === 0 ? 'Free' : `Tier ${m.minPlanTier}`}
                                </span>
                                {m.capabilities.slice(0, 2).map((cap) => (
                                  <span
                                    key={cap}
                                    className="px-1.5 py-0.5 rounded-md bg-white dark:bg-[#141926] border border-slate-200/80 dark:border-[#1E2436] text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400"
                                  >
                                    {cap}
                                  </span>
                                ))}
                              </div>

                              <div className="flex items-center justify-between pt-2.5 border-t border-slate-200/70 dark:border-[#1B2030]">
                                <div className="text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {isImageOnly || isVideoOnly
                                    ? `$${m.providerOutputCostPer1m.toFixed(2)} / ${isVideoOnly ? 'clip' : 'img'}`
                                    : `$${m.providerInputCostPer1m} / $${m.providerOutputCostPer1m}`}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`text-[11px] font-medium mr-1 ${
                                      effectivelyLive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                                    }`}
                                  >
                                    {effectivelyLive ? 'Live' : 'Off'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onEditModel(m)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#242B3E] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#171C2C] cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteModel(m)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-500/30 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>{confirmDeleteModelId === m.id ? 'Confirm' : 'Delete'}</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                    /* Desktop/Tablet Full-Width Responsive Table (>= 640px) */
                    <div
                      data-testid={`provider-models-scroll-${section.id}`}
                      className={`hidden sm:block w-full overflow-x-auto overscroll-contain ${
                        shouldClampHeight ? 'max-h-[234px] overflow-y-auto' : ''
                      }`}
                    >
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-[#0D111A]/95 backdrop-blur-xs">
                          <tr className="border-b border-slate-200/80 dark:border-[#1B2030] text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                            <th className="py-2 px-4 sm:px-5 font-medium whitespace-nowrap">Model</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">API Route</th>
                            <th className="py-2 px-3 text-right font-medium whitespace-nowrap">API Cost</th>
                            <th className="py-2 px-3 text-right font-medium whitespace-nowrap">Min Tier</th>
                            <th className="py-2 px-3 text-right font-medium whitespace-nowrap">Visibility</th>
                            <th className="py-2 px-4 sm:px-5 text-right font-medium whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                          {section.models.map((m) => {
                            const isBusyModel = togglingModelId === m.id;
                            const effectivelyLive = providerEnabled && m.isActive && m.providerActive;
                            const isImageOnly =
                              m.capabilities.includes('image') && !m.capabilities.includes('chat');
                            const isVideoOnly =
                              m.capabilities.includes('video') && !m.capabilities.includes('chat');
                            const avgPer1m =
                              (Math.max(0, m.providerInputCostPer1m) +
                                Math.max(0, m.providerOutputCostPer1m)) /
                              2;
                            const rowFamily =
                              familyId || classifyModelProviderFamily(m) || 'chatgpt';

                            return (
                              <tr
                                key={m.id}
                                data-testid={`admin-model-row-${m.id}`}
                                className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-[#141926]/60 ${
                                  !providerEnabled || !m.isActive ? 'opacity-65' : ''
                                }`}
                              >
                                <td className="py-2 px-4 sm:px-5 max-w-[220px] sm:max-w-[290px]">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                                      <ProviderBrandLogo
                                        family={rowFamily}
                                        logoUrl={m.logoUrl}
                                        brandingOverride={providerFamilyBranding[rowFamily]}
                                        size="sm"
                                      />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <p
                                        className="text-xs sm:text-[13px] font-medium text-slate-900 dark:text-white leading-tight truncate"
                                        title={m.displayName}
                                      >
                                        {m.displayName}
                                      </p>
                                      <p
                                        className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate"
                                        title={`${m.modelKey} · ${m.capabilities.join(', ')}${m.description ? ` — ${m.description}` : ''}`}
                                      >
                                        {m.modelKey}
                                        {!m.providerActive && (
                                          <span className="ml-1.5 font-sans text-amber-600 dark:text-amber-400">
                                            · Route off
                                          </span>
                                        )}
                                      </p>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {formatApiProviderLabel(m.providerSlug, m.providerName)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-[11px] sm:text-xs tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                                  {isImageOnly || isVideoOnly ? (
                                    <span>
                                      ${m.providerOutputCostPer1m.toFixed(2)} /{' '}
                                      {isVideoOnly ? 'clip' : 'img'}
                                    </span>
                                  ) : (
                                    <span title={`Avg $${Number(avgPer1m.toFixed(3))} / 1M tokens`}>
                                      ${m.providerInputCostPer1m} / ${m.providerOutputCostPer1m}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-[11px] sm:text-xs tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                                  {m.minPlanTier === 0 ? 'Free' : `Tier ${m.minPlanTier}`}
                                </td>
                                <td className="py-2 px-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <span
                                      className={`text-[11px] font-medium ${
                                        effectivelyLive
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {!providerEnabled
                                        ? 'Off'
                                        : m.isActive
                                          ? 'On'
                                          : 'Off'}
                                    </span>
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={m.isActive}
                                      aria-label={`Enable or disable ${m.displayName}`}
                                      data-testid={`model-toggle-${m.id}`}
                                      disabled={isBusyModel}
                                      onClick={() => onToggleModel(m)}
                                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6BFF] disabled:opacity-50 ${
                                        m.isActive
                                          ? 'bg-emerald-600 dark:bg-emerald-500'
                                          : 'bg-slate-300 dark:bg-[#2A3248]'
                                      }`}
                                    >
                                      <span
                                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                          m.isActive ? 'translate-x-4.5' : 'translate-x-1'
                                        }`}
                                      />
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2 px-4 sm:px-5 text-right space-x-1 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => onEditModel(m)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#242B3E] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteModel(m)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-500/30 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>
                                      {confirmDeleteModelId === m.id ? 'Confirm' : 'Delete'}
                                    </span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    )}
                    {shouldClampHeight && (
                      <div className="px-4 sm:px-5 py-1.5 border-t border-slate-200/70 dark:border-[#1B2030] bg-slate-50/70 dark:bg-[#0D111A]/80 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          3 visible · Scroll list to see all {section.models.length} models
                        </span>
                        <span className="font-mono tabular-nums">
                          {section.activeCount}/{section.models.length} active
                        </span>
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
