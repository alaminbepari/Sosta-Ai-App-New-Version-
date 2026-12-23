import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Globe,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  Wifi,
  X,
} from 'lucide-react';
import type { AIModelRecord, ModelCapability } from '../../shared/types';
import { api } from '../lib/api';
import { CompactSelectPill } from './CompactSelectPill';
import { ProviderBrandLogo } from './ProviderBrandLogo';
import type { AIProviderFamilyId } from '../lib/providerFamilyUtils';

type ModelHubPayload = Awaited<ReturnType<typeof api.adminModelHub>>;
type HubRoute = ModelHubPayload['routes'][number];
type HubPreset = ModelHubPayload['presets'][number];
type HubModel = ModelHubPayload['models'][number];

interface AdminModelHubProps {
  onCatalogMutated: (noticeMessage?: string) => Promise<void> | void;
  onNavigateToPricing: () => void;
}

const PLAN_TIER_LABELS: Record<number, string> = {
  0: 'Free+',
  1: 'Starter+',
  2: 'Pro+',
  3: 'Business',
};

function formatCtx(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M ctx`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K ctx`;
  return `${tokens} ctx`;
}

function formatPriceUsd(inUsd: number, outUsd: number, caps: ModelCapability[]): string {
  if (caps.includes('video') && !caps.includes('chat')) return 'Video model';
  if (caps.includes('image') && !caps.includes('chat')) return 'Image model';
  if (inUsd === 0 && outUsd === 0) return 'Free / $0';
  return `$${inUsd}/$${outUsd} per 1M`;
}

export function AdminModelHub({
  onCatalogMutated,
  onNavigateToPricing,
}: AdminModelHubProps) {
  const [selectedRouteId, setSelectedRouteId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_added' | 'added' | 'live' | 'disabled'>('all');
  const [capabilityFilter, setCapabilityFilter] = useState<'all' | ModelCapability>('all');

  const [hubData, setHubData] = useState<ModelHubPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Per-row provider family assignment overrides (keyed by `${providerId}::${modelKey}`)
  const [assignedFamilyOverrides, setAssignedFamilyOverrides] = useState<Record<string, string>>({});
  const [busyModelRowKey, setBusyModelRowKey] = useState<string | null>(null);

  // Connect new provider panel & custom provider form
  const [showConnectPanel, setShowConnectPanel] = useState<boolean>(false);
  const [connectingPresetSlug, setConnectingPresetSlug] = useState<string | null>(null);
  const [testingRouteId, setTestingRouteId] = useState<string | null>(null);
  const [routeTestMessages, setRouteTestMessages] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [copiedEnvKey, setCopiedEnvKey] = useState<string | null>(null);

  const [showCustomForm, setShowCustomForm] = useState<boolean>(false);
  const [customName, setCustomName] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customEnvKey, setCustomEnvKey] = useState('');
  const [creatingCustom, setCreatingCustom] = useState(false);

  // Live autocomplete dropdown visibility
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const flashBanner = useCallback((msg: string) => {
    setBanner(msg);
    setTimeout(() => {
      setBanner((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const loadHub = useCallback(
    async (opts?: { routeId?: string; q?: string; refresh?: boolean }) => {
      const targetRoute = opts?.routeId ?? selectedRouteId;
      const targetQuery = opts?.q ?? debouncedQuery;
      const isForceRefresh = Boolean(opts?.refresh);
      if (isForceRefresh) {
        setRefreshing(true);
      } else if (!hubData) {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.adminModelHub({
          routeId: targetRoute,
          q: targetQuery,
          limit: 120,
          refresh: isForceRefresh,
        });
        setHubData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load live API models.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedRouteId, debouncedQuery, hubData]
  );

  useEffect(() => {
    void loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRouteId, debouncedQuery]);

  const routes = hubData?.routes ?? [];
  const presets = hubData?.presets ?? [];
  const availableFamilies = hubData?.availableFamilies ?? [];
  const activeRoute: HubRoute | null = useMemo(
    () => (selectedRouteId === 'all' ? null : routes.find((r) => r.id === selectedRouteId) ?? null),
    [routes, selectedRouteId]
  );

  const filteredModels = useMemo(() => {
    const list = hubData?.models ?? [];
    return list.filter((m) => {
      if (statusFilter === 'not_added' && m.alreadyAdded) return false;
      if (statusFilter === 'added' && !m.alreadyAdded) return false;
      if (statusFilter === 'live' && !(m.alreadyAdded && m.registeredIsActive)) return false;
      if (statusFilter === 'disabled' && !(m.alreadyAdded && !m.registeredIsActive)) return false;
      if (capabilityFilter !== 'all' && !m.capabilities.includes(capabilityFilter)) return false;
      return true;
    });
  }, [hubData?.models, statusFilter, capabilityFilter]);

  const quickSuggestions = useMemo(() => {
    if (!searchFocused || !searchQuery.trim()) return [];
    return (hubData?.models ?? []).slice(0, 6);
  }, [searchFocused, searchQuery, hubData?.models]);

  const totalDiscoveredAll = useMemo(
    () => routes.reduce((sum, r) => sum + r.totalDiscoveredCount, 0),
    [routes]
  );
  const totalLiveAll = useMemo(
    () => routes.reduce((sum, r) => sum + r.liveModelsCount, 0),
    [routes]
  );

  const handleCopyEnvKey = async (envName: string) => {
    try {
      await navigator.clipboard.writeText(envName);
      setCopiedEnvKey(envName);
      setTimeout(() => setCopiedEnvKey((prev) => (prev === envName ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleConnectPreset = async (preset: HubPreset) => {
    setConnectingPresetSlug(preset.slug);
    setError(null);
    try {
      const res = await api.adminCreateProvider({
        presetSlug: preset.slug,
        runLiveTest: true,
      });
      if (res.testResult) {
        setRouteTestMessages((prev) => ({
          ...prev,
          [res.provider.id]: {
            ok: res.testResult!.ok,
            message: res.testResult!.message,
          },
        }));
      }
      setSelectedRouteId(res.provider.id);
      await loadHub({ routeId: res.provider.id, q: '', refresh: true });
      await onCatalogMutated(
        res.testResult?.ok
          ? `${res.provider.name} connected live! Models synced below.`
          : `${res.provider.name} route added. Add ${res.provider.envKeyName} in Settings > Secrets to enable live API calls.`
      );
      flashBanner(
        res.testResult?.ok
          ? `${res.provider.name} connected and live models loaded.`
          : `${res.provider.name} enabled. Set ${res.provider.envKeyName} in server Secrets and click Sync Live Models.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to connect ${preset.name}.`);
    } finally {
      setConnectingPresetSlug(null);
    }
  };

  const handleCreateCustomProvider = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingCustom(true);
    setError(null);
    try {
      const normalizedSlug = customSlug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-');
      const res = await api.adminCreateProvider({
        name: customName.trim(),
        slug: normalizedSlug,
        baseUrl: customBaseUrl.trim(),
        envKeyName: customEnvKey.trim().toUpperCase(),
        runLiveTest: true,
      });
      if (res.testResult) {
        setRouteTestMessages((prev) => ({
          ...prev,
          [res.provider.id]: {
            ok: res.testResult!.ok,
            message: res.testResult!.message,
          },
        }));
      }
      setCustomName('');
      setCustomSlug('');
      setCustomBaseUrl('');
      setCustomEnvKey('');
      setShowCustomForm(false);
      setSelectedRouteId(res.provider.id);
      await loadHub({ routeId: res.provider.id, q: '', refresh: true });
      await onCatalogMutated(`${res.provider.name} API route registered.`);
      flashBanner(
        res.testResult?.ok
          ? `${res.provider.name} connected and models synced.`
          : `${res.provider.name} added. Configure ${res.provider.envKeyName} in Settings > Secrets to sync live models.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create custom provider.');
    } finally {
      setCreatingCustom(false);
    }
  };

  const handleTestRoute = async (route: HubRoute) => {
    setTestingRouteId(route.id);
    try {
      const res = await api.adminTestProvider(route.id);
      setRouteTestMessages((prev) => ({
        ...prev,
        [route.id]: { ok: res.ok, message: res.message },
      }));
      if (res.ok) {
        await loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: true });
      }
    } catch (err) {
      setRouteTestMessages((prev) => ({
        ...prev,
        [route.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Connection test failed.',
        },
      }));
    } finally {
      setTestingRouteId(null);
    }
  };

  const handleToggleRouteActive = async (route: HubRoute) => {
    setTestingRouteId(route.id);
    try {
      await api.adminUpdateProvider(route.id, { isActive: !route.isActive });
      await loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: false });
      await onCatalogMutated(
        `${route.name} API route ${!route.isActive ? 'enabled' : 'disabled'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update API route status.');
    } finally {
      setTestingRouteId(null);
    }
  };

  const handleAddModelToSite = async (model: HubModel, enableImmediately: boolean) => {
    const rowKey = `${model.providerId}::${model.modelKey}`;
    setBusyModelRowKey(rowKey);
    setError(null);
    const chosenFamily =
      assignedFamilyOverrides[rowKey] || model.registeredAssignedFamilyId || model.vendorFamilyId;
    try {
      const created = await api.adminCreateModel({
        providerId: model.providerId,
        modelKey: model.modelKey,
        displayName: model.displayName,
        description: model.description,
        capabilities: model.capabilities,
        creditCostBase: model.creditCostBase,
        creditCostPer1kTokens: model.creditCostPer1kTokens,
        providerInputCostPer1m: model.providerInputCostPer1m,
        providerOutputCostPer1m: model.providerOutputCostPer1m,
        maxInputTokens: model.maxInputTokens,
        maxOutputTokens: model.maxOutputTokens,
        minPlanTier: model.minPlanTier,
        isActive: enableImmediately,
        assignedFamilyId: chosenFamily,
      });

      const famLabel = created.autoAddedProviderFamily?.label || model.vendorFamilyLabel;
      const msg = enableImmediately
        ? `${model.displayName} (${model.providerName}) is now LIVE under ${famLabel} in AI Models & Pricing.`
        : `${model.displayName} added to AI Models & Pricing (disabled) under ${famLabel}.`;

      await loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: false });
      await onCatalogMutated(msg);
      flashBanner(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to add ${model.displayName}.`);
    } finally {
      setBusyModelRowKey(null);
    }
  };

  const handleToggleExistingModel = async (model: HubModel) => {
    if (!model.registeredModelId) return;
    const rowKey = `${model.providerId}::${model.modelKey}`;
    setBusyModelRowKey(rowKey);
    setError(null);
    try {
      const nextActive = !model.registeredIsActive;
      await api.adminUpdateModel(model.registeredModelId, { isActive: nextActive });
      await loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: false });
      const msg = `${model.displayName} ${nextActive ? 'enabled' : 'disabled'} in AI Models & Pricing.`;
      await onCatalogMutated(msg);
      flashBanner(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle model status.');
    } finally {
      setBusyModelRowKey(null);
    }
  };

  const handleReassignExistingFamily = async (model: HubModel, nextFamilyId: string) => {
    const rowKey = `${model.providerId}::${model.modelKey}`;
    setAssignedFamilyOverrides((prev) => ({ ...prev, [rowKey]: nextFamilyId }));
    if (!model.registeredModelId) return;
    setBusyModelRowKey(rowKey);
    try {
      await api.adminUpdateModel(model.registeredModelId, { assignedFamilyId: nextFamilyId });
      await api.adminUpdateProviderFamilyVisibility(nextFamilyId, true);
      await loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: false });
      const famLabel =
        availableFamilies.find((f) => f.id === nextFamilyId)?.label || nextFamilyId;
      const msg = `${model.displayName} reassigned to ${famLabel} provider.`;
      await onCatalogMutated(msg);
      flashBanner(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reassign provider family.');
    } finally {
      setBusyModelRowKey(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="admin-model-hub">
      {/* Top Action & Summary Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white tracking-tight">
              API &amp; Model Hub
            </h2>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-[#181E2E] text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              {totalDiscoveredAll} OpenRouter models
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {totalLiveAll} live on site
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Discover live models from OpenRouter and assign them to any brand family in{' '}
            <button
              type="button"
              onClick={onNavigateToPricing}
              className="font-medium text-[#3B5BFF] dark:text-[#8BA1FF] hover:underline cursor-pointer"
            >
              AI Models &amp; Pricing
            </button>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadHub({ routeId: selectedRouteId, q: debouncedQuery, refresh: true })}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-xl text-xs font-semibold border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151A28] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1B2234] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Syncing...' : 'Sync Live Models'}</span>
          </button>
        </div>
      </div>

      {/* Status Banner / Error */}
      {banner && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{banner}</span>
          <button
            type="button"
            onClick={onNavigateToPricing}
            className="inline-flex items-center gap-1 font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Open Pricing</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* 1-Click Official API Connect & Custom Provider Panel */}
      {showConnectPanel && (
        <section
          data-testid="hub-connect-provider-panel"
          className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030] flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70 dark:bg-[#0D111A]">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                1-Click Official API Connect
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                This app uses OpenRouter as the sole AI API provider. Configure OPENROUTER_API_KEY in Settings → Secrets.
              </p>
            </div>
          </div>

          {/* Preset List */}
          <div className="divide-y divide-slate-200 dark:divide-[#1B2030]">
            {presets.map((preset) => {
              const isConnecting = connectingPresetSlug === preset.slug;
              return (
                <div
                  key={preset.slug}
                  data-testid={`preset-connect-row-${preset.slug}`}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-[#131826]/60 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 mt-0.5">
                      <ProviderBrandLogo family={preset.defaultFamilyId as AIProviderFamilyId} size="sm" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-950 dark:text-white">
                          {preset.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {preset.envKeyName}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyEnvKey(preset.envKeyName)}
                          title={`Copy ${preset.envKeyName}`}
                          aria-label={`Copy ${preset.envKeyName}`}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {copiedEnvKey === preset.envKeyName ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {preset.shortDescription}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span
                          className={
                            preset.isConfigured
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-amber-600 dark:text-amber-400 font-medium'
                          }
                        >
                          {preset.isConfigured
                            ? 'Server secret detected'
                            : `Add ${preset.envKeyName} in Secrets`}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono">{preset.baseUrl}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isConnecting}
                      data-testid={`preset-connect-btn-${preset.slug}`}
                      onClick={() => void handleConnectPreset(preset)}
                      className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                        preset.isRegistered
                          ? 'border border-slate-300 dark:border-[#242B3E] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C]'
                          : 'bg-[#4F6BFF] text-white hover:bg-[#3E58E8]'
                      }`}
                    >
                      {isConnecting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <PlugZap className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isConnecting
                          ? 'Connecting...'
                          : preset.isRegistered
                            ? 'Sync & Load'
                            : '1-Click Connect'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Custom OpenAI-Compatible Provider Form */}
          {showCustomForm && (
            <form
              onSubmit={handleCreateCustomProvider}
              className="p-5 border-t border-slate-200 dark:border-[#1B2030] bg-slate-50/50 dark:bg-[#0B0E17] space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Add Custom OpenAI-Compatible API Route
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCustomForm(false)}
                  aria-label="Close custom route form"
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="cp-name" className="block text-[11px] text-slate-500 mb-1">
                    Provider Name
                  </label>
                  <input
                    id="cp-name"
                    required
                    value={customName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomName(val);
                      if (!customSlug) {
                        setCustomSlug(
                          val
                            .trim()
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/^-+|-+$/g, '')
                        );
                      }
                    }}
                    placeholder="e.g. Fireworks AI"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="cp-slug" className="block text-[11px] text-slate-500 mb-1">
                    Route Slug
                  </label>
                  <input
                    id="cp-slug"
                    required
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value)}
                    placeholder="e.g. fireworks"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cp-url" className="block text-[11px] text-slate-500 mb-1">
                    HTTPS Base URL
                  </label>
                  <input
                    id="cp-url"
                    type="url"
                    required
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                    placeholder="https://api.fireworks.ai/inference/v1"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cp-env" className="block text-[11px] text-slate-500 mb-1">
                    Server Secret Env Name
                  </label>
                  <input
                    id="cp-env"
                    required
                    value={customEnvKey}
                    onChange={(e) => setCustomEnvKey(e.target.value.toUpperCase())}
                    placeholder="FIREWORKS_API_KEY"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-mono"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-slate-500">
                  Save the matching API key under Settings → Secrets on your server.
                </p>
                <button
                  type="submit"
                  disabled={creatingCustom}
                  className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{creatingCustom ? 'Adding...' : 'Add & Connect Route'}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* API Route Tabs */}
      <div
        role="tablist"
        aria-label="Filter models by API route"
        className="flex items-center gap-2 overflow-x-auto pb-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedRouteId === 'all'}
          data-testid="hub-route-tab-all"
          onClick={() => setSelectedRouteId('all')}
          className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
            selectedRouteId === 'all'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white shadow-xs'
              : 'bg-white dark:bg-[#10131C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2436] hover:bg-slate-50 dark:hover:bg-[#161B29]'
          }`}
        >
          <Server className="w-3.5 h-3.5 shrink-0" />
          <span>All API Routes</span>
          <span
            className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] ${
              selectedRouteId === 'all'
                ? 'bg-white/15 text-white dark:bg-slate-900/10 dark:text-slate-900'
                : 'bg-slate-100 dark:bg-[#181E2E] text-slate-500 dark:text-slate-400'
            }`}
          >
            {totalDiscoveredAll}
          </span>
        </button>

        {routes.map((route) => {
          const isSelected = selectedRouteId === route.id;
          return (
            <button
              key={route.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-testid={`hub-route-tab-${route.slug}`}
              onClick={() => setSelectedRouteId(route.id)}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white shadow-xs'
                  : 'bg-white dark:bg-[#10131C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2436] hover:bg-slate-50 dark:hover:bg-[#161B29]'
              }`}
            >
              <span>{route.name}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] ${
                  isSelected
                    ? 'bg-white/15 text-white dark:bg-slate-900/10 dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-[#181E2E] text-slate-500 dark:text-slate-400'
                }`}
              >
                {route.totalDiscoveredCount}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                  isSelected
                    ? 'bg-emerald-500/20 text-emerald-300 dark:text-emerald-700'
                    : route.isConfigured
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    route.isConfigured ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {route.isConfigured ? 'API OK' : 'Catalog'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Route Detail Strip */}
      {activeRoute && (
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-slate-950 dark:text-white">
                {activeRoute.name}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                <span aria-hidden="true">· </span>
                <span
                  className={
                    activeRoute.isConfigured
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : 'text-amber-600 dark:text-amber-400 font-medium'
                  }
                >
                  {activeRoute.isConfigured
                    ? `${activeRoute.envKeyName} connected`
                    : `${activeRoute.envKeyName} not set in server Secrets`}
                </span>
                <span aria-hidden="true"> · </span>
                <span>
                  {activeRoute.source === 'live' || activeRoute.source === 'cache'
                    ? 'Live API list'
                    : 'Official catalog'}
                </span>
              </span>
            </div>
            <p className="text-xs font-mono text-slate-500 truncate">{activeRoute.baseUrl}</p>
            {activeRoute.errorNote && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 pt-0.5">
                {activeRoute.errorNote}
              </p>
            )}
            {routeTestMessages[activeRoute.id] && (
              <p
                className={`text-[11px] pt-0.5 ${
                  routeTestMessages[activeRoute.id].ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {routeTestMessages[activeRoute.id].message}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={testingRouteId === activeRoute.id}
              onClick={() => void handleTestRoute(activeRoute)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>{testingRouteId === activeRoute.id ? 'Testing...' : 'Test API'}</span>
            </button>
            <button
              type="button"
              disabled={testingRouteId === activeRoute.id}
              onClick={() => void handleToggleRouteActive(activeRoute)}
              className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                activeRoute.isActive
                  ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-200 dark:bg-[#1B2234] text-slate-600 dark:text-slate-400'
              }`}
            >
              {activeRoute.isActive ? 'Route Active' : 'Route Disabled'}
            </button>
          </div>
        </div>
      )}

      {/* Search + Live Suggestions + Status/Capability Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] shadow-2xs">
        <div className="p-4 border-b border-slate-200 dark:border-[#1B2030] flex flex-col lg:flex-row lg:items-center gap-3 bg-slate-50/60 dark:bg-[#0D111A] rounded-t-2xl">
          {/* Live Search Input with Instant Suggestions Popover */}
          <div ref={searchWrapRef} className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="hub-search-input"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Search live models (e.g. gemini-2.5, gpt-4o, claude, deepseek)..."
              aria-label="Search live API models"
              className="w-full h-9 pl-10 pr-8 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/25 focus:border-[#4F6BFF] transition"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {quickSuggestions.length > 0 && (
              <div
                data-testid="hub-live-suggestions"
                className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#10131C] shadow-xl divide-y divide-slate-100 dark:divide-[#1B2030] overflow-hidden"
              >
                {quickSuggestions.map((s) => (
                  <button
                    key={`${s.providerId}::${s.modelKey}`}
                    type="button"
                    onClick={() => {
                      setSearchQuery(s.modelKey);
                      setSearchFocused(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-[#161C2C] flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                        {s.displayName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {s.modelKey} · {s.providerName}
                      </p>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                      {s.alreadyAdded
                        ? s.registeredIsActive
                          ? 'Live'
                          : 'Disabled'
                        : s.vendorFamilyLabel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Interactive Filter Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center h-9 p-1 rounded-xl bg-slate-200/60 dark:bg-[#151A28] border border-slate-200/80 dark:border-[#1E2436]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'not_added', label: 'Not Added' },
                  { id: 'live', label: 'Live' },
                  { id: 'disabled', label: 'Disabled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap cursor-pointer ${
                    statusFilter === f.id
                      ? 'bg-white dark:bg-[#232B42] text-slate-950 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <CompactSelectPill<'all' | ModelCapability>
              ariaLabel="Filter by capability"
              value={capabilityFilter}
              onChange={setCapabilityFilter}
              icon={<SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />}
              menuPlacement="bottom"
              menuAlign="right"
              menuWidthClass="w-40"
              buttonClassName="h-9 px-3 rounded-xl text-xs border-slate-200 dark:border-[#242B3E] dark:bg-[#0B0E17]"
              options={[
                { value: 'all', label: 'All Types' },
                { value: 'chat', label: 'Chat' },
                { value: 'coding', label: 'Coding' },
                { value: 'vision', label: 'Vision' },
                { value: 'reasoning', label: 'Reasoning' },
                { value: 'image', label: 'Image' },
                { value: 'video', label: 'Video' },
              ]}
            />
          </div>
        </div>

        {/* Model List */}
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading live models from connected API routes...</span>
          </div>
        ) : filteredModels.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              No models match your current filter
            </p>
            <p className="text-xs text-slate-500">
              Try clearing your search, switching API routes, or connecting a new official provider above.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setCapabilityFilter('all');
                setSelectedRouteId('all');
              }}
              className="mt-2 h-8 px-3.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#171C2C] cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1B2030]">
            {filteredModels.map((model) => {
              const rowKey = `${model.providerId}::${model.modelKey}`;
              const isBusy = busyModelRowKey === rowKey;
              const selectedFamily =
                assignedFamilyOverrides[rowKey] ||
                model.registeredAssignedFamilyId ||
                model.vendorFamilyId;
              const familyOptions = availableFamilies.some((f) => f.id === selectedFamily)
                ? availableFamilies.map((f) => ({ value: f.id, label: f.label }))
                : [
                    ...availableFamilies.map((f) => ({ value: f.id, label: f.label })),
                    { value: selectedFamily, label: model.vendorFamilyLabel },
                  ];

              return (
                <div
                  key={rowKey}
                  data-testid={`hub-model-row-${model.providerSlug}-${model.modelKey}`}
                  className="px-4 sm:px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-[#131826]/70 transition-colors"
                >
                  {/* Left: Model identity & clean metadata */}
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <span className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-[#161C2C] border border-slate-200/80 dark:border-[#242B3E] flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                      <ProviderBrandLogo family={selectedFamily as AIProviderFamilyId} size="sm" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-950 dark:text-white truncate">
                          {model.displayName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#181E2E] text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                          {model.modelKey}
                        </span>
                        {model.alreadyAdded && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              model.registeredIsActive
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200/70 dark:bg-[#1E2538] text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                model.registeredIsActive ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            {model.registeredIsActive ? 'Live' : 'Disabled'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                        <span className="font-sans font-medium text-slate-600 dark:text-slate-300">
                          via {model.providerName}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">•</span>
                        <span>{formatCtx(model.maxInputTokens)}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">•</span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {formatPriceUsd(
                            model.providerInputCostPer1m,
                            model.providerOutputCostPer1m,
                            model.capabilities
                          )}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">•</span>
                        <span className="font-sans px-1.5 py-0.2 rounded bg-indigo-500/8 text-indigo-700 dark:text-indigo-300 font-medium text-[10.5px]">
                          {PLAN_TIER_LABELS[model.minPlanTier] || `Tier ${model.minPlanTier}`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Provider Family Assignment + Live Controls */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 md:pl-2">
                    <CompactSelectPill<string>
                      ariaLabel={`Assign provider for ${model.displayName}`}
                      value={selectedFamily}
                      disabled={isBusy}
                      onChange={(nextFam) => void handleReassignExistingFamily(model, nextFam)}
                      menuPlacement="bottom"
                      menuAlign="right"
                      menuWidthClass="w-44"
                      buttonClassName="h-8 px-2.5 rounded-lg text-xs border-slate-200 dark:border-[#242B3E] dark:bg-[#0B0E17]"
                      options={familyOptions}
                    />

                    {model.alreadyAdded ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`hub-toggle-btn-${model.providerSlug}-${model.modelKey}`}
                          onClick={() => void handleToggleExistingModel(model)}
                          className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                            model.registeredIsActive
                              ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/25'
                              : 'bg-slate-200 dark:bg-[#1B2234] text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-[#252E45]'
                          }`}
                        >
                          {isBusy
                            ? 'Updating...'
                            : model.registeredIsActive
                              ? 'Enabled'
                              : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={onNavigateToPricing}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171C2C] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          Pricing
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`hub-add-live-btn-${model.providerSlug}-${model.modelKey}`}
                          onClick={() => void handleAddModelToSite(model, true)}
                          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 shadow-2xs"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          <span>{isBusy ? 'Adding...' : 'Go Live'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAddModelToSite(model, false)}
                          title="Add to AI Models & Pricing in disabled state"
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171C2C] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          Add Off
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
