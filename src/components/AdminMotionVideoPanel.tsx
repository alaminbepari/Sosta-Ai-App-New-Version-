import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Film,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_MOTION_ALLOWED_PLAN_SLUGS,
  DEFAULT_MOTION_VIDEO_CONFIG,
  MOTION_NO_MODELS_SENTINEL,
  MOTION_NO_PLANS_SENTINEL,
  MOTION_VOICE_PROVIDER_OPTIONS,
  type MotionVideoAdminConfig,
  type MotionVoiceProvider,
} from '../../shared/motionVideo';
import type { AIModelRecord } from '../../shared/types';
import { api } from '../lib/api';

interface AdminMotionVideoPanelProps {
  onSaved?: (message: string, opts?: { silent?: boolean }) => void;
}

interface PlanSummary {
  id: string;
  slug: string;
  name: string;
  tierLevel: number;
  isActive: boolean;
}

interface ResolvedModelSummary {
  id: string;
  displayName: string;
  modelKey: string;
  providerSlug: string;
}

interface VoiceProvidersReady {
  cartesia: boolean;
  elevenlabs: boolean;
  gemini: boolean;
  openai: boolean;
}

interface SearchableModelDropdownProps {
  id: string;
  label: string;
  helperText: string;
  autoLabel: string;
  autoSubtext: string;
  value: string;
  models: AIModelRecord[];
  icon: React.ReactNode;
  onChange: (modelId: string) => void;
}

function SearchableModelDropdown({
  id,
  label,
  helperText,
  autoLabel,
  autoSubtext,
  value,
  models,
  icon,
  onChange,
}: SearchableModelDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => searchInputRef.current?.focus(), 40);
    } else {
      setQuery('');
    }
  }, [open]);

  const selectedModel = useMemo(
    () => (value === 'auto' ? null : models.find((m) => m.id === value) || null),
    [models, value]
  );

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.modelKey.toLowerCase().includes(q) ||
        (m.providerName || '').toLowerCase().includes(q) ||
        (m.providerSlug || '').toLowerCase().includes(q)
    );
  }, [models, query]);

  return (
    <div className="space-y-1.5 relative" ref={containerRef}>
      <label
        htmlFor={id}
        className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
      >
        {icon}
        <span>{label}</span>
        <span className="ml-auto text-[10px] font-normal text-slate-400">
          {models.length} site models
        </span>
      </label>

      <button
        id={id}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((o) => !o)}
        className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
          open
            ? 'border-[#4F6BFF] ring-2 ring-[#4F6BFF]/20 bg-white dark:bg-[#0D111D]'
            : 'border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] hover:border-slate-300 dark:hover:border-[#323C55]'
        }`}
      >
        <div className="min-w-0 flex items-center gap-2.5">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              !selectedModel
                ? 'bg-[#4F6BFF]'
                : selectedModel.providerConfigured && selectedModel.isActive
                ? 'bg-emerald-500'
                : 'bg-amber-400'
            }`}
          />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {selectedModel ? selectedModel.displayName : autoLabel}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {selectedModel
                ? `${selectedModel.providerName || selectedModel.providerSlug} · ${selectedModel.modelKey}`
                : autoSubtext}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#4F6BFF]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-slate-200 dark:border-[#263047] bg-white dark:bg-[#111625] shadow-2xl overflow-hidden"
        >
          {/* Search Bar */}
          <div className="p-2.5 border-b border-slate-100 dark:border-[#1E263A] bg-slate-50/80 dark:bg-[#0D111D]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any model or provider..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#242D42] bg-white dark:bg-[#151B2C] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#4F6BFF]"
              />
            </div>
          </div>

          {/* Options List */}
          <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
            {!query.trim() && (
              <button
                type="button"
                role="option"
                aria-selected={value === 'auto'}
                onClick={() => {
                  onChange('auto');
                  setOpen(false);
                }}
                className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition ${
                  value === 'auto'
                    ? 'bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                    : 'hover:bg-slate-100/80 dark:hover:bg-[#1A2135] text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{autoLabel}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {autoSubtext}
                  </p>
                </div>
                {value === 'auto' && <Check className="w-4 h-4 text-[#4F6BFF] shrink-0" />}
              </button>
            )}

            {filteredModels.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-400">
                No matching models found.
              </div>
            ) : (
              filteredModels.map((m) => {
                const isSelected = value === m.id;
                const ready = Boolean(m.providerConfigured && m.isActive);
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(m.id);
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2.5 transition ${
                      isSelected
                        ? 'bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                        : 'hover:bg-slate-100/80 dark:hover:bg-[#1A2135] text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            ready ? 'bg-emerald-500' : 'bg-amber-400'
                          }`}
                        />
                        <span className="text-xs font-semibold truncate">{m.displayName}</span>
                        {!m.isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[9px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                            Inactive
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1B2235] font-medium text-slate-600 dark:text-slate-300 shrink-0">
                          {m.providerName || m.providerSlug}
                        </span>
                        <span className="font-mono truncate">{m.modelKey}</span>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-[#4F6BFF] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
    </div>
  );
}

interface SleekOptionDropdownProps<T extends string> {
  id: string;
  label: string;
  value: T;
  disabled?: boolean;
  options: ReadonlyArray<{
    id: T;
    label: string;
    description: string;
    status?: 'ready' | 'missing';
  }>;
  onChange: (val: T) => void;
}

function SleekOptionDropdown<T extends string>({
  id,
  label,
  value,
  disabled,
  options,
  onChange,
}: SleekOptionDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const current = options.find((o) => o.id === value) || options[0];

  return (
    <div className="space-y-1.5 relative" ref={containerRef}>
      <label htmlFor={id} className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
        {label}
      </label>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all disabled:opacity-50 ${
          open
            ? 'border-[#4F6BFF] ring-2 ring-[#4F6BFF]/20 bg-white dark:bg-[#0D111D]'
            : 'border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] hover:border-slate-300 dark:hover:border-[#323C55]'
        }`}
      >
        <div className="min-w-0 flex items-center gap-2.5">
          {current?.status && (
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                current.status === 'ready' ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
            />
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {current?.label}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {current?.description}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#4F6BFF]' : ''
          }`}
        />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-slate-200 dark:border-[#263047] bg-white dark:bg-[#111625] shadow-2xl overflow-hidden p-1.5 space-y-0.5 max-h-64 overflow-y-auto">
          {options.map((opt) => {
            const selected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition ${
                  selected
                    ? 'bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                    : 'hover:bg-slate-100/80 dark:hover:bg-[#1A2135] text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {opt.status && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          opt.status === 'ready' ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                    )}
                    <span className="text-xs font-semibold truncate">{opt.label}</span>
                    {opt.status === 'missing' && (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
                        Key missing
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {opt.description}
                  </p>
                </div>
                {selected && <Check className="w-4 h-4 text-[#4F6BFF] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdminMotionVideoPanel({ onSaved }: AdminMotionVideoPanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<MotionVideoAdminConfig>(DEFAULT_MOTION_VIDEO_CONFIG);
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [voiceProvidersReady, setVoiceProvidersReady] = useState<VoiceProvidersReady>({
    cartesia: false,
    elevenlabs: false,
    gemini: false,
    openai: false,
  });
  const [resolved, setResolved] = useState<{
    script: ResolvedModelSummary | null;
    storyboard: ResolvedModelSummary | null;
    renderCode: ResolvedModelSummary | null;
  }>({ script: null, storyboard: null, renderCode: null });
  const [modelSearch, setModelSearch] = useState('');
  const [modelFilter, setModelFilter] = useState<'all' | 'enabled' | 'story' | 'animation'>('all');
  const [selectedPlanScope, setSelectedPlanScope] = useState<string>('global');
  const [testingVoice, setTestingVoice] = useState(false);
  const [cartesiaVoices, setCartesiaVoices] = useState<
    Array<{ id: string; name: string; language: string; description?: string }>
  >([]);
  const [cartesiaVoicesLoading, setCartesiaVoicesLoading] = useState(false);
  const [cartesiaVoicesError, setCartesiaVoicesError] = useState<string | null>(null);
  const [cartesiaVoiceIdEnvSet, setCartesiaVoiceIdEnvSet] = useState(false);
  const [voiceTestResult, setVoiceTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [editSeq, setEditSeq] = useState(0);

  const latestConfigRef = useRef<MotionVideoAdminConfig>(config);
  latestConfigRef.current = config;
  const latestEditSeqRef = useRef(0);
  const hasPendingAutoSaveRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const markEdited = useCallback(() => {
    hasPendingAutoSaveRef.current = true;
    latestEditSeqRef.current += 1;
    setEditSeq(latestEditSeqRef.current);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    hasPendingAutoSaveRef.current = false;
    try {
      const data = await api.adminGetMotionVideo();
      setConfig({
        ...DEFAULT_MOTION_VIDEO_CONFIG,
        ...data.config,
        voiceProvider: data.config.voiceProvider || 'auto',
        cartesiaVoiceId: data.config.cartesiaVoiceId || '',
      });
      setModels(data.models);
      setPlans(data.plans);
      if (data.voiceProvidersReady) {
        setVoiceProvidersReady(data.voiceProvidersReady);
      } else {
        setVoiceProvidersReady((prev) => ({
          ...prev,
          gemini: data.geminiVoiceoverReady,
        }));
      }
      setResolved(data.resolved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Motion Video configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sortedModels = useMemo(() => {
    return [...models].sort((a, b) => {
      const aScore = (a.isActive ? 2 : 0) + (a.providerConfigured ? 2 : 0);
      const bScore = (b.isActive ? 2 : 0) + (b.providerConfigured ? 2 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [models]);

  const classifyModelRole = useCallback((m: AIModelRecord): 'story' | 'animation' | 'duo' => {
    const combined = `${m.displayName} ${m.modelKey}`;
    if (/\b(claude|anthropic)\b/i.test(combined)) return 'animation';
    if (/\b(gpt|openai|o1|o3|o4)\b/i.test(combined) && !/image|tts|whisper|embed/i.test(combined)) {
      return 'story';
    }
    return 'duo';
  }, []);

  // Effective set of enabled model IDs shown in User Studio
  const defaultRecommendedIds = useMemo(() => {
    const ids: string[] = [];
    for (const m of sortedModels) {
      if (!m.isActive) continue;
      const combined = `${m.displayName} ${m.modelKey}`;
      if (
        (/\b(gpt|openai|o1|o3|o4|claude|anthropic)\b/i.test(combined) &&
          !/image|tts|whisper|embed/i.test(combined)) ||
        m.id === config.scriptModelId ||
        m.id === config.renderCodeModelId
      ) {
        ids.push(m.id);
      }
    }
    return ids;
  }, [sortedModels, config.scriptModelId, config.renderCodeModelId]);

  const globalEnabledIds = useMemo(() => {
    const explicit = config.enabledModelIds;
    if (!Array.isArray(explicit) || explicit.length === 0) {
      return defaultRecommendedIds;
    }
    if (explicit.includes(MOTION_NO_MODELS_SENTINEL)) {
      return [];
    }
    return explicit;
  }, [config.enabledModelIds, defaultRecommendedIds]);

  const activePackageCustomList = useMemo(() => {
    if (selectedPlanScope === 'global') return null;
    const raw = config.planModelIds?.[selectedPlanScope];
    return Array.isArray(raw) && raw.length > 0 ? raw : null;
  }, [config.planModelIds, selectedPlanScope]);

  const enabledModelSet = useMemo(() => {
    if (selectedPlanScope !== 'global' && activePackageCustomList) {
      if (activePackageCustomList.includes(MOTION_NO_MODELS_SENTINEL)) {
        return new Set<string>();
      }
      return new Set(activePackageCustomList);
    }
    return new Set(globalEnabledIds);
  }, [selectedPlanScope, activePackageCustomList, globalEnabledIds]);

  const filteredVisibilityModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return sortedModels.filter((m) => {
      if (modelFilter === 'enabled' && !enabledModelSet.has(m.id)) return false;
      if (modelFilter === 'story' && classifyModelRole(m) === 'animation') return false;
      if (modelFilter === 'animation' && classifyModelRole(m) === 'story') return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.modelKey.toLowerCase().includes(q) ||
        (m.providerName || '').toLowerCase().includes(q) ||
        (m.providerSlug || '').toLowerCase().includes(q)
      );
    });
  }, [sortedModels, modelSearch, modelFilter, enabledModelSet, classifyModelRole]);

  const applyScopedModelIds = (nextIds: string[]) => {
    const stored = nextIds.length === 0 ? [MOTION_NO_MODELS_SENTINEL] : nextIds;
    setConfig((prev) => {
      if (selectedPlanScope === 'global') {
        return {
          ...prev,
          enabledModelIds: stored,
        };
      }
      return {
        ...prev,
        planModelIds: {
          ...(prev.planModelIds || {}),
          [selectedPlanScope]: stored,
        },
      };
    });
    markEdited();
  };

  const resetPackageToGlobalDefault = (slug: string) => {
    setConfig((prev) => {
      const nextMap = { ...(prev.planModelIds || {}) };
      delete nextMap[slug];
      return {
        ...prev,
        planModelIds: nextMap,
      };
    });
    markEdited();
  };

  const toggleUserVisibleModel = (modelId: string) => {
    const current = Array.from(enabledModelSet);
    const exists = current.includes(modelId);
    const nextIds = exists ? current.filter((id) => id !== modelId) : [...current, modelId];
    applyScopedModelIds(nextIds);
  };

  const voiceEngineOptions = useMemo(
    () =>
      MOTION_VOICE_PROVIDER_OPTIONS.map((opt) => ({
        ...opt,
        status:
          opt.id === 'auto'
            ? ('ready' as const)
            : voiceProvidersReady[opt.id]
            ? ('ready' as const)
            : ('missing' as const),
      })),
    [voiceProvidersReady]
  );

  const loadCartesiaVoices = useCallback(async () => {
    setCartesiaVoicesLoading(true);
    setCartesiaVoicesError(null);
    try {
      const res = await api.adminListCartesiaVoices();
      setCartesiaVoiceIdEnvSet(Boolean(res.configuredVoiceIdEnv));
      if (res.ok) {
        setCartesiaVoices(res.voices || []);
      } else {
        setCartesiaVoices([]);
        setCartesiaVoicesError(res.error || 'Could not load Cartesia voices.');
      }
    } catch (err) {
      setCartesiaVoices([]);
      setCartesiaVoicesError(
        err instanceof Error ? err.message : 'Failed to fetch Cartesia voices.'
      );
    } finally {
      setCartesiaVoicesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!loading && voiceProvidersReady.cartesia) {
      void loadCartesiaVoices();
    }
  }, [loading, voiceProvidersReady.cartesia, loadCartesiaVoices]);

  const cartesiaVoiceOptions = useMemo(() => {
    const base = [
      {
        id: '',
        label: 'Auto (Match Language)',
        description: cartesiaVoiceIdEnvSet
          ? 'Uses CARTESIA_VOICE_ID env or auto-discovers by language'
          : 'Auto-selects Bangla / English / multilingual voice from Cartesia',
      },
    ];
    const mapped = cartesiaVoices.map((v) => ({
      id: v.id,
      label: `${v.name} (${v.language.toUpperCase()})`,
      description: v.description || v.id,
    }));
    const currentId = (config.cartesiaVoiceId || '').trim();
    if (currentId && !mapped.some((m) => m.id === currentId)) {
      mapped.unshift({
        id: currentId,
        label: `Custom Voice (${currentId.slice(0, 8)}…)`,
        description: currentId,
      });
    }
    return [...base, ...mapped];
  }, [cartesiaVoices, cartesiaVoiceIdEnvSet, config.cartesiaVoiceId]);

  const persistSnapshot = useCallback(
    async (
      snapshot: MotionVideoAdminConfig,
      opts?: { auto?: boolean; unmounting?: boolean }
    ) => {
      const targetSeq = latestEditSeqRef.current;
      if (!opts?.unmounting) {
        setSaving(true);
        setError(null);
        if (!opts?.auto) setNotice(null);
      }
      try {
        const payload: MotionVideoAdminConfig = {
          ...snapshot,
          storyboardModelId: snapshot.renderCodeModelId,
        };
        const res = await api.adminUpdateMotionVideo(payload);
        if (latestEditSeqRef.current === targetSeq) {
          hasPendingAutoSaveRef.current = false;
        }
        const msg = opts?.auto
          ? 'Motion Video settings auto-saved.'
          : 'Motion Video Duo AI & Voice Model settings saved.';
        if (!opts?.unmounting) {
          if (latestEditSeqRef.current === targetSeq) {
            setConfig(res.config);
          }
          if (res.voiceProvidersReady) {
            setVoiceProvidersReady(res.voiceProvidersReady);
          }
          setResolved(res.resolved);
          setNotice(msg);
          window.setTimeout(() => setNotice(null), 2500);
        }
        onSavedRef.current?.(msg, { silent: Boolean(opts?.auto) });
      } catch (err) {
        if (!opts?.unmounting) {
          setError(err instanceof Error ? err.message : 'Failed to save Motion Video settings.');
        }
      } finally {
        if (!opts?.unmounting) {
          setSaving(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (editSeq === 0 || !hasPendingAutoSaveRef.current) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistSnapshot(latestConfigRef.current, { auto: true });
    }, 320);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [editSeq, persistSnapshot]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (hasPendingAutoSaveRef.current) {
        hasPendingAutoSaveRef.current = false;
        void persistSnapshot(latestConfigRef.current, { auto: true, unmounting: true });
      }
    };
  }, [persistSnapshot]);

  const handleSave = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    await persistSnapshot(latestConfigRef.current, { auto: false });
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setVoiceTestResult(null);
    try {
      const targetProvider = config.voiceProvider || 'auto';
      const res = await api.adminTestMotionVoice({
        provider: targetProvider,
        cartesiaVoiceId: (config.cartesiaVoiceId || '').trim(),
      });
      if (res.voiceProvidersReady) {
        setVoiceProvidersReady(res.voiceProvidersReady);
      }
      if (res.ok) {
        setVoiceTestResult({
          ok: true,
          message: `Connected: ${res.engineLabel || targetProvider}${
            res.audioDurationSec ? ` (${res.audioDurationSec}s sample ready)` : ''
          }`,
        });
      } else {
        setVoiceTestResult({
          ok: false,
          message: res.error || 'Voice provider connection failed.',
        });
      }
    } catch (err) {
      setVoiceTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Voice connection test failed.',
      });
    } finally {
      setTestingVoice(false);
    }
  };

  const handleApplyRecommendedDuo = () => {
    const ready = sortedModels.filter((m) => m.providerConfigured && m.isActive);
    const bestGpt =
      ready.find(
        (m) =>
          /gpt-?(6|5|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`) &&
          !/mini|nano|image|tts/i.test(m.modelKey)
      ) || ready.find((m) => /gpt/i.test(`${m.modelKey} ${m.displayName}`));

    const bestClaude =
      ready.find((m) => /claude.*sonnet/i.test(`${m.modelKey} ${m.displayName}`)) ||
      ready.find((m) => /claude.*haiku/i.test(`${m.modelKey} ${m.displayName}`)) ||
      ready.find((m) => /claude/i.test(`${m.modelKey} ${m.displayName}`));

    setConfig((prev) => ({
      ...prev,
      scriptModelId: bestGpt ? bestGpt.id : 'auto',
      renderCodeModelId: bestClaude ? bestClaude.id : 'auto',
      storyboardModelId: bestClaude ? bestClaude.id : 'auto',
      voiceoverEnabled: true,
      voiceProvider: 'auto',
      fallbackToAutoIfUnavailable: true,
    }));
    markEdited();

    setNotice(
      `Recommended Duo selected: Story -> ${bestGpt?.displayName || 'Auto (GPT)'}, Animation -> ${
        bestClaude?.displayName || 'Auto (Claude)'
      }.`
    );
  };

  const toggleAllowedPlan = (slug: string) => {
    const normalized = slug.toLowerCase();
    setConfig((prev) => {
      const currentExplicit =
        prev.allowedPlanSlugs.length === 0
          ? plans.map((p) => p.slug.toLowerCase())
          : prev.allowedPlanSlugs.filter((s) => s !== MOTION_NO_PLANS_SENTINEL);
      const exists = currentExplicit.includes(normalized);
      const next = exists
        ? currentExplicit.filter((s) => s !== normalized)
        : [...currentExplicit, normalized];
      return {
        ...prev,
        allowedPlanSlugs: next.length === 0 ? [MOTION_NO_PLANS_SENTINEL] : next,
      };
    });
    markEdited();
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading AI Motion Studio settings...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Film className="w-5 h-5 text-[#4F6BFF]" />
            <span>AI Motion Video Control Panel</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
            Configure default Duo AI models (GPT for Story &amp; Claude for Animation), Admin-only Voice Engine settings, and subscription plan access.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-9 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5CF0] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Changes</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Duo AI Model Control Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
              Duo AI Model Routing (All Site Models)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose default Story &amp; Animation models from all models registered on your site. Users can also Duo-switch GPT &amp; Claude inside the studio.
            </p>
          </div>
          <button
            type="button"
            onClick={handleApplyRecommendedDuo}
            className="h-8 px-3 rounded-lg border border-[#4F6BFF]/40 bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] hover:bg-[#4F6BFF]/15 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Recommended Duo</span>
          </button>
        </div>

        {/* Master Enable Toggle */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Enable AI Motion Studio
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Allow users to generate Duo AI motion animations, Raw Footage Face Talk videos, and download MP4 files.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            onClick={() => {
              setConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
              markEdited();
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              config.enabled ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                config.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Duo Model Dropdowns */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SearchableModelDropdown
            id="mv-story-model"
            label="Story & Script Model (GPT)"
            helperText={
              resolved.script
                ? `Active fallback preview: ${resolved.script.displayName}`
                : 'Writes scripts, scene beats, and Face Talk captions.'
            }
            autoLabel="Auto — Best Active GPT / Story Model"
            autoSubtext="Automatically selects the fastest ready story model"
            value={config.scriptModelId}
            models={sortedModels}
            icon={<FileText className="w-3.5 h-3.5 text-[#4F6BFF]" />}
            onChange={(modelId) => {
              setConfig((prev) => ({ ...prev, scriptModelId: modelId }));
              markEdited();
            }}
          />

          <SearchableModelDropdown
            id="mv-animation-model"
            label="Animation & Motion Model (Claude)"
            helperText={
              resolved.renderCode
                ? `Active fallback preview: ${resolved.renderCode.displayName}`
                : 'Directs Remotion animations, kinetic overlays, and MP4 scenes.'
            }
            autoLabel="Auto — Best Active Claude / Animation Model"
            autoSubtext="Automatically selects the strongest ready animation model"
            value={config.renderCodeModelId}
            models={sortedModels}
            icon={<Sparkles className="w-3.5 h-3.5 text-[#4F6BFF]" />}
            onChange={(modelId) => {
              setConfig((prev) => ({
                ...prev,
                renderCodeModelId: modelId,
                storyboardModelId: modelId,
              }));
              markEdited();
            }}
          />
        </div>

        {/* Fallback Toggle */}
        <div className="flex items-center justify-between gap-4 pt-3 border-t border-slate-100 dark:border-[#1A2030]">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Automatic Failover if Selected Model is Unavailable
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Smoothly switch to the next configured model if an upstream provider hits quota or times out.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.fallbackToAutoIfUnavailable}
            onClick={() => {
              setConfig((prev) => ({
                ...prev,
                fallbackToAutoIfUnavailable: !prev.fallbackToAutoIfUnavailable,
              }));
              markEdited();
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              config.fallbackToAutoIfUnavailable ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                config.fallbackToAutoIfUnavailable ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* User Studio Model Enable / Disable Controls (Global + Per-Package) */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex flex-wrap items-center gap-2">
              <span>Package Model Selection (Enable / Disable)</span>
              <span className="px-2 py-0.5 rounded-md bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] text-[10px] font-semibold">
                {enabledModelSet.size} of {sortedModels.length} enabled
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose a subscription package below to control which AI models users on that plan can select in AI Motion Studio. Click Save Changes to apply live.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {selectedPlanScope !== 'global' && activePackageCustomList && (
              <button
                type="button"
                onClick={() => resetPackageToGlobalDefault(selectedPlanScope)}
                className="px-2.5 py-1.5 rounded-lg border border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 font-medium transition"
              >
                Use Global Default
              </button>
            )}
            <button
              type="button"
              onClick={() => applyScopedModelIds([...defaultRecommendedIds])}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151B2C] text-slate-700 dark:text-slate-200 hover:border-[#4F6BFF]/50 font-medium transition"
            >
              Recommended
            </button>
            <button
              type="button"
              onClick={() =>
                applyScopedModelIds(sortedModels.filter((m) => m.isActive).map((m) => m.id))
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151B2C] text-slate-700 dark:text-slate-200 hover:border-[#4F6BFF]/50 font-medium transition"
            >
              Enable All Active
            </button>
            <button
              type="button"
              onClick={() => applyScopedModelIds([])}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151B2C] text-rose-600 dark:text-rose-400 hover:border-rose-400/50 font-medium transition"
            >
              Disable All
            </button>
          </div>
        </div>

        {/* Package Scope Selector */}
        <div
          data-testid="motion-package-model-tabs"
          className="flex flex-wrap items-center gap-1.5 pb-1"
        >
          <button
            type="button"
            onClick={() => setSelectedPlanScope('global')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition inline-flex items-center gap-1.5 ${
              selectedPlanScope === 'global'
                ? 'border-[#4F6BFF] bg-[#4F6BFF] text-white'
                : 'border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] text-slate-700 dark:text-slate-300 hover:border-[#4F6BFF]/40'
            }`}
          >
            <span>All Packages (Default)</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-md ${
                selectedPlanScope === 'global'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200/70 dark:bg-[#1B2235] text-slate-600 dark:text-slate-300'
              }`}
            >
              {globalEnabledIds.length}
            </span>
          </button>

          {plans.map((plan) => {
            const slug = plan.slug.toLowerCase();
            const customList = config.planModelIds?.[slug];
            const hasCustom = Array.isArray(customList) && customList.length > 0;
            const customCount = hasCustom
              ? customList.includes(MOTION_NO_MODELS_SENTINEL)
                ? 0
                : customList.length
              : globalEnabledIds.length;
            const isSelected = selectedPlanScope === slug;
            return (
              <button
                key={plan.id}
                type="button"
                data-testid={`motion-package-tab-${slug}`}
                onClick={() => setSelectedPlanScope(slug)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition inline-flex items-center gap-1.5 ${
                  isSelected
                    ? 'border-[#4F6BFF] bg-[#4F6BFF] text-white font-semibold'
                    : hasCustom
                    ? 'border-[#4F6BFF]/45 bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF]'
                    : 'border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] text-slate-700 dark:text-slate-300 hover:border-[#4F6BFF]/40'
                }`}
              >
                <span>{plan.name}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-md ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : hasCustom
                      ? 'bg-[#4F6BFF]/20 text-[#3B5BFF] dark:text-[#8BA1FF]'
                      : 'bg-slate-200/70 dark:bg-[#1B2235] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {hasCustom ? `${customCount} custom` : 'Default'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search & Filter Row */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              placeholder="Search site models to enable or disable..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#4F6BFF]"
            />
          </div>

          <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'enabled', label: 'Enabled' },
                { id: 'story', label: 'Story / GPT' },
                { id: 'animation', label: 'Animation / Claude' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModelFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  modelFilter === tab.id
                    ? 'bg-[#4F6BFF] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Model Toggle Grid */}
        <div className="max-h-80 overflow-y-auto pr-1 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filteredVisibilityModels.length === 0 ? (
            <div className="col-span-full py-8 text-center text-xs text-slate-400">
              No site models match your current filter.
            </div>
          ) : (
            filteredVisibilityModels.map((m) => {
              const isEnabled = enabledModelSet.has(m.id);
              const role = classifyModelRole(m);
              const roleLabel =
                role === 'story' ? 'Story' : role === 'animation' ? 'Animation' : 'Story + Motion';
              const ready = Boolean(m.providerConfigured && m.isActive);
              return (
                <div
                  key={m.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition ${
                    isEnabled
                      ? 'border-[#4F6BFF]/45 bg-[#4F6BFF]/[0.04] dark:bg-[#4F6BFF]/[0.08]'
                      : 'border-slate-200 dark:border-[#1E2538] bg-slate-50/50 dark:bg-[#0B0E17]/70 opacity-75'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          ready ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.displayName}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#1B2235] text-[9px] font-medium text-slate-600 dark:text-slate-300 shrink-0">
                        {roleLabel}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono">
                      {m.providerName || m.providerSlug} · {m.modelKey}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    aria-label={`${isEnabled ? 'Disable' : 'Enable'} ${m.displayName} in Motion Video Studio`}
                    onClick={() => toggleUserVisibleModel(m.id)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      isEnabled ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        isEnabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Admin-Only Voice Model Control Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#4F6BFF]" />
              <span>Voice Model Control</span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1B2235] text-[10px] font-medium text-slate-600 dark:text-slate-300">
                Admin Only
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Voice engine and Cartesia Voice ID are controlled strictly here. Users do not see any voice selector in the studio UI.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {config.voiceoverEnabled ? 'Voice Active' : 'Voice Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={config.voiceoverEnabled}
              onClick={() => {
                setConfig((prev) => ({ ...prev, voiceoverEnabled: !prev.voiceoverEnabled }));
                markEdited();
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                config.voiceoverEnabled ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  config.voiceoverEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SleekOptionDropdown<MotionVoiceProvider>
            id="mv-voice-provider"
            label="Voice Model / Engine"
            value={config.voiceProvider || 'auto'}
            disabled={!config.voiceoverEnabled}
            options={voiceEngineOptions}
            onChange={(val) => {
              setConfig((prev) => ({ ...prev, voiceProvider: val }));
              markEdited();
            }}
          />

          <div className="space-y-2">
            <div className="relative">
              <SleekOptionDropdown<string>
                id="mv-cartesia-voice-id"
                label="Cartesia Voice ID"
                value={config.cartesiaVoiceId || ''}
                disabled={!config.voiceoverEnabled}
                options={cartesiaVoiceOptions}
                onChange={(val) => {
                  setConfig((prev) => ({ ...prev, cartesiaVoiceId: val }));
                  markEdited();
                }}
              />
              <button
                type="button"
                disabled={!config.voiceoverEnabled || cartesiaVoicesLoading}
                onClick={() => void loadCartesiaVoices()}
                title="Refresh voices from Cartesia"
                className="absolute right-0 top-0 text-[11px] font-medium text-[#4F6BFF] hover:text-[#3B5BFF] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3 h-3 ${cartesiaVoicesLoading ? 'animate-spin' : ''}`}
                />
                <span>{cartesiaVoicesLoading ? 'Loading…' : 'Load Voices'}</span>
              </button>
            </div>
            <input
              type="text"
              value={config.cartesiaVoiceId || ''}
              disabled={!config.voiceoverEnabled}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, cartesiaVoiceId: e.target.value }));
                markEdited();
              }}
              placeholder="Or paste custom Cartesia Voice ID UUID (blank = Auto)"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] text-xs font-mono text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#4F6BFF] disabled:opacity-50"
            />
            {cartesiaVoicesError && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                {cartesiaVoicesError}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={!config.voiceoverEnabled || testingVoice}
            onClick={() => void handleTestVoice()}
            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151B2C] hover:border-[#4F6BFF]/50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50 transition"
          >
            {testingVoice ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4F6BFF]" />
            ) : (
              <Mic className="w-3.5 h-3.5 text-[#4F6BFF]" />
            )}
            <span>Test Voice Connection</span>
          </button>

          {voiceTestResult && (
            <div
              role="status"
              className={`flex-1 min-w-[220px] rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${
                voiceTestResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                  : 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/30'
              }`}
            >
              {voiceTestResult.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="break-words">{voiceTestResult.message}</span>
            </div>
          )}
        </div>
      </div>

      {/* Allowed Subscription Packages Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-slate-950 dark:text-white">
            Allowed Subscription Packages
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {config.allowedPlanSlugs.length === 0
              ? 'All signed-in plans'
              : config.allowedPlanSlugs.includes(MOTION_NO_PLANS_SENTINEL)
              ? 'Admin only (all plans blocked)'
              : `${config.allowedPlanSlugs.length} package${
                  config.allowedPlanSlugs.length === 1 ? '' : 's'
                } allowed`}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {plans.map((plan) => {
            const slug = plan.slug.toLowerCase();
            const isNone = config.allowedPlanSlugs.includes(MOTION_NO_PLANS_SENTINEL);
            const selected =
              !isNone &&
              (config.allowedPlanSlugs.length === 0 || config.allowedPlanSlugs.includes(slug));
            return (
              <button
                key={plan.id}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleAllowedPlan(plan.slug)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  selected
                    ? 'border-[#4F6BFF] bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF]'
                    : 'border-slate-200 dark:border-[#242B3E] text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {selected ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Lock className="w-3 h-3 shrink-0 opacity-70" />
                )}
                <span>{plan.name}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
          <button
            type="button"
            onClick={() => {
              setConfig((prev) => ({
                ...prev,
                allowedPlanSlugs: [...DEFAULT_MOTION_ALLOWED_PLAN_SLUGS],
              }));
              markEdited();
            }}
            className="font-medium text-[#3B5BFF] dark:text-[#8BA1FF] hover:underline underline-offset-4"
          >
            Reset to Default (Pro+ only)
          </button>
          <button
            type="button"
            onClick={() => {
              setConfig((prev) => ({ ...prev, allowedPlanSlugs: [] }));
              markEdited();
            }}
            className="font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
          >
            Allow all packages
          </button>
        </div>
      </div>
    </div>
  );
}
