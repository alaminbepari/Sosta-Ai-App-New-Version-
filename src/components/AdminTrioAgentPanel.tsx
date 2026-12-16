import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Eye,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import {
  CODING_AGENT_STAGES,
  DEFAULT_TRIO_AGENT_CONFIG,
  DEFAULT_VISUAL_BROWSER_CONFIG,
  VISUAL_BROWSER_NO_PLANS_SENTINEL,
  isPlanAllowedForVisualBrowser,
  normalizeVisualBrowserConfig,
  resolvePlanTrioPolicy,
  type CodingAgentStageId,
  type TrioActivationMode,
  type TrioAgentConfig,
  type TrioPlanPolicy,
  type VisualBrowserConfig,
} from '../../shared/agentPipeline';
import type { AIModelRecord, SubscriptionPlanRecord } from '../../shared/types';
import {
  getGlobalProviderFamilyBranding,
  setGlobalProviderFamilyBranding,
  type ProviderFamilyBrandingMap,
} from '../lib/providerFamilyUtils';
import { api } from '../lib/api';
import { TrioModelPickerModal, TrioModelPickerTrigger } from './TrioModelPickerModal';

type TrioPickerTarget =
  | { kind: 'slot'; stage: CodingAgentStageId }
  | { kind: 'plan'; plan: SubscriptionPlanRecord; stage: CodingAgentStageId };

interface AdminTrioAgentPanelProps {
  onSaved?: (message: string, opts?: { silent?: boolean }) => void;
}

const STAGE_META: Record<
  CodingAgentStageId,
  { title: string; subtitle: string; autoLabel: string }
> = {
  architect: {
    title: 'Agent 1 · Architect',
    subtitle: 'Designs architecture, UX layout, and technical blueprint for heavy projects',
    autoLabel: 'Auto (Smart Gemini Architect)',
  },
  builder: {
    title: 'Agent 2 · Builder',
    subtitle: 'Writes multi-file application code, tools, and interactive UI components',
    autoLabel: 'Auto (Smart Claude Builder)',
  },
  reviewer: {
    title: 'Agent 3 · Reviewer & QA',
    subtitle: 'Verifies build output, catches edge cases, and finalizes delivery',
    autoLabel: 'Auto (Smart GPT Reviewer)',
  },
};

const ACTIVATION_OPTIONS: Array<{
  id: TrioActivationMode;
  title: string;
  description: string;
}> = [
  {
    id: 'heavy_only',
    title: 'Heavy Projects Only (Recommended)',
    description:
      'Activates Trio only for full software, websites, SaaS dashboards, e-commerce, and multi-module builds. Simple questions & small edits use the lightweight built-in single agent.',
  },
  {
    id: 'code_studio_heavy_only',
    title: 'Code Studio Heavy Builds Only',
    description:
      'Regular Chat always uses the lightweight single agent. Trio activates only inside Code Studio for heavy project builds.',
  },
  {
    id: 'all_coding',
    title: 'All Coding Requests',
    description:
      'Runs Trio on every detected coding request for eligible packages (uses more credits per turn).',
  },
];

export function AdminTrioAgentPanel({ onSaved }: AdminTrioAgentPanelProps) {
  const [config, setConfig] = useState<TrioAgentConfig>(DEFAULT_TRIO_AGENT_CONFIG);
  const [visualBrowserConfig, setVisualBrowserConfig] = useState<VisualBrowserConfig>(
    DEFAULT_VISUAL_BROWSER_CONFIG
  );
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [branding, setBranding] = useState<ProviderFamilyBrandingMap>(() =>
    getGlobalProviderFamilyBranding()
  );
  const [pickerTarget, setPickerTarget] = useState<TrioPickerTarget | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [editSeq, setEditSeq] = useState(0);

  const latestPayloadRef = useRef<{
    config: TrioAgentConfig;
    visualBrowserConfig: VisualBrowserConfig;
    plans: SubscriptionPlanRecord[];
  }>({
    config,
    visualBrowserConfig,
    plans,
  });
  latestPayloadRef.current = { config, visualBrowserConfig, plans };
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
      const res = await api.adminGetTrioAgent();
      setModels(res.models);
      setPlans(res.plans);
      if (res.providerFamilyBranding) {
        setGlobalProviderFamilyBranding(res.providerFamilyBranding);
        setBranding(res.providerFamilyBranding);
      }
      // Hydrate explicit plan policies for all existing plans so toggles are immediate and deterministic
      const hydratedPolicies: Record<string, TrioPlanPolicy> = { ...res.config.planPolicies };
      for (const plan of res.plans) {
        if (!hydratedPolicies[plan.id]) {
          hydratedPolicies[plan.id] = resolvePlanTrioPolicy(res.config, plan);
        }
      }
      setConfig({
        ...res.config,
        planPolicies: hydratedPolicies,
      });
      setVisualBrowserConfig(
        res.visualBrowserConfig
          ? normalizeVisualBrowserConfig(res.visualBrowserConfig)
          : DEFAULT_VISUAL_BROWSER_CONFIG
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Trio Agent configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const persistSnapshot = useCallback(
    async (
      snapshot: {
        config: TrioAgentConfig;
        visualBrowserConfig: VisualBrowserConfig;
        plans: SubscriptionPlanRecord[];
      },
      opts?: { auto?: boolean; unmounting?: boolean }
    ) => {
      const targetSeq = latestEditSeqRef.current;
      if (!opts?.unmounting) {
        setSaving(true);
        setError(null);
        if (!opts?.auto) setLocalSuccess(null);
      }
      try {
        const res = await api.adminSaveTrioAgent({
          ...snapshot.config,
          visualBrowserConfig: snapshot.visualBrowserConfig,
        });
        if (latestEditSeqRef.current === targetSeq) {
          hasPendingAutoSaveRef.current = false;
        }
        const msg = opts?.auto
          ? 'Trio Agent & Visual Browser changes auto-saved.'
          : 'Trio Agent & Visual Browser configuration saved and applied live.';
        if (!opts?.unmounting) {
          if (latestEditSeqRef.current === targetSeq) {
            const hydratedPolicies: Record<string, TrioPlanPolicy> = { ...res.config.planPolicies };
            for (const plan of snapshot.plans) {
              if (!hydratedPolicies[plan.id]) {
                hydratedPolicies[plan.id] = resolvePlanTrioPolicy(res.config, plan);
              }
            }
            setConfig({ ...res.config, planPolicies: hydratedPolicies });
            if (res.visualBrowserConfig) {
              setVisualBrowserConfig(normalizeVisualBrowserConfig(res.visualBrowserConfig));
            }
          }
          setLocalSuccess(msg);
          window.setTimeout(() => setLocalSuccess(null), 2500);
        }
        onSavedRef.current?.(msg, { silent: Boolean(opts?.auto) });
      } catch (err) {
        if (!opts?.unmounting) {
          setError(err instanceof Error ? err.message : 'Failed to save Trio Agent configuration.');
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
      void persistSnapshot(latestPayloadRef.current, { auto: true });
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
        void persistSnapshot(latestPayloadRef.current, { auto: true, unmounting: true });
      }
    };
  }, [persistSnapshot]);

  const updateSlot = (
    stage: CodingAgentStageId,
    patch: Partial<TrioAgentConfig['slots'][CodingAgentStageId]>
  ) => {
    setConfig((prev) => ({
      ...prev,
      slots: {
        ...prev.slots,
        [stage]: {
          ...prev.slots[stage],
          ...patch,
        },
      },
    }));
    markEdited();
  };

  const getPlanPolicy = (plan: SubscriptionPlanRecord): TrioPlanPolicy =>
    config.planPolicies[plan.id] ?? resolvePlanTrioPolicy(config, plan);

  const updatePlanPolicy = (
    plan: SubscriptionPlanRecord,
    updater: (current: TrioPlanPolicy) => TrioPlanPolicy
  ) => {
    setConfig((prev) => {
      const current = prev.planPolicies[plan.id] ?? resolvePlanTrioPolicy(prev, plan);
      return {
        ...prev,
        planPolicies: {
          ...prev.planPolicies,
          [plan.id]: updater(current),
        },
      };
    });
    markEdited();
  };

  const handleSave = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    await persistSnapshot(latestPayloadRef.current, { auto: false });
  };

  const handleResetDefaults = () => {
    const defaultPolicies: Record<string, TrioPlanPolicy> = {};
    for (const plan of plans) {
      defaultPolicies[plan.id] = resolvePlanTrioPolicy(DEFAULT_TRIO_AGENT_CONFIG, plan);
    }
    setConfig({
      ...DEFAULT_TRIO_AGENT_CONFIG,
      slots: {
        architect: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.architect },
        builder: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.builder },
        reviewer: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.reviewer },
      },
      planPolicies: defaultPolicies,
    });
    setVisualBrowserConfig({
      ...DEFAULT_VISUAL_BROWSER_CONFIG,
      allowedPlanSlugs: [...DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs],
    });
    markEdited();
  };

  const resolveDefaultSlotModelName = (stage: CodingAgentStageId): string => {
    const slotModelId = config.slots[stage].modelId;
    if (!slotModelId || slotModelId === 'auto') {
      return STAGE_META[stage].autoLabel;
    }
    const found = models.find((m) => m.id === slotModelId);
    return found ? found.displayName : STAGE_META[stage].autoLabel;
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#4F6BFF]" />
        <span>Loading Trio Agent controls…</span>
      </div>
    );
  }

  return (
    <div data-testid="admin-trio-agent-panel" className="space-y-6">
      {/* Header Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] inline-flex items-center justify-center shrink-0">
            <Workflow className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Trio Agent Control Center
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              Configure when the 3-AI Trio Agent runs, assign exact AI models to Architect, Builder,
              and Reviewer, and control which subscription packages can access Trio Agents. Simple
              questions and small tasks automatically stay on the lightweight built-in agent.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#171C2C] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#171C2C] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Defaults</span>
          </button>
          <button
            type="button"
            data-testid="save-trio-agent-btn"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3B5BFF] disabled:opacity-60 text-white text-xs font-semibold transition-colors shadow-xs"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving…' : 'Save Changes'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {localSuccess && (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{localSuccess}</span>
        </div>
      )}

      {/* Section 1: Global Toggle & Activation Policy */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#1B2030]">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#4F6BFF] mt-0.5 shrink-0" />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Global Activation &amp; Credit Protection
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Prevent unnecessary 3-model credit spend on basic Q&amp;A and lightweight prompts.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="trio-global-enabled-toggle"
                checked={config.enabled}
                onChange={(e) => {
                  setConfig((prev) => ({ ...prev, enabled: e.target.checked }));
                  markEdited();
                }}
                className="w-4 h-4 rounded accent-[#4F6BFF]"
              />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Trio Agent Enabled
              </span>
            </label>

            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="trio-allow-guests-toggle"
                checked={config.allowGuests}
                onChange={(e) => {
                  setConfig((prev) => ({ ...prev, allowGuests: e.target.checked }));
                  markEdited();
                }}
                className="w-4 h-4 rounded accent-[#4F6BFF]"
              />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Allow for Guests
              </span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {ACTIVATION_OPTIONS.map((opt) => {
            const selected = config.activationMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`trio-activation-${opt.id}`}
                onClick={() => {
                  setConfig((prev) => ({ ...prev, activationMode: opt.id }));
                  markEdited();
                }}
                className={`text-left rounded-xl border p-4 transition-colors ${
                  selected
                    ? 'border-[#4F6BFF] bg-[#4F6BFF]/[0.06] dark:bg-[#4F6BFF]/10'
                    : 'border-slate-200 dark:border-[#1E2436] hover:border-slate-300 dark:hover:border-[#2C354D]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-950 dark:text-white">
                    {opt.title}
                  </span>
                  <span
                    className={`w-3.5 h-3.5 rounded-full border-2 shrink-0 ${
                      selected
                        ? 'border-[#4F6BFF] bg-[#4F6BFF]'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                </div>
                <p className="mt-1.5 text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Default Trio Agent Slots & Model Assignment */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <Cpu className="w-4 h-4 text-[#4F6BFF] mt-0.5 shrink-0" />
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Default Trio Agent Lineup (Models &amp; Roles)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose any active AI model from your catalog for each of the 3 collaborative agents,
              or leave on Auto for smart provider-family selection.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {CODING_AGENT_STAGES.map((stage) => {
            const slot = config.slots[stage];
            const meta = STAGE_META[stage];
            return (
              <div
                key={stage}
                data-testid={`trio-slot-card-${stage}`}
                className={`rounded-xl border p-4 space-y-3.5 transition-colors ${
                  slot.enabled
                    ? 'border-slate-200 dark:border-[#22293D] bg-slate-50/60 dark:bg-[#0D1018]'
                    : 'border-slate-200/70 dark:border-[#1B2030] bg-slate-100/50 dark:bg-[#0B0E16] opacity-70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-950 dark:text-white">
                      {meta.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {meta.subtitle}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      data-testid={`trio-slot-enabled-${stage}`}
                      checked={slot.enabled}
                      onChange={(e) => updateSlot(stage, { enabled: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#4F6BFF]"
                    />
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      On
                    </span>
                  </label>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`trio-label-${stage}`}
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Display Role Label
                  </label>
                  <input
                    id={`trio-label-${stage}`}
                    type="text"
                    maxLength={48}
                    value={slot.roleLabel}
                    onChange={(e) => updateSlot(stage, { roleLabel: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#262E44] bg-white dark:bg-[#10131C] px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`trio-model-${stage}`}
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Assigned AI Model
                  </label>
                  <TrioModelPickerTrigger
                    id={`trio-model-${stage}`}
                    testId={`trio-slot-model-${stage}`}
                    ariaLabel={`${meta.title} assigned AI model`}
                    value={slot.modelId}
                    models={models}
                    autoLabel={meta.autoLabel}
                    autoHint="Smart provider-family routing"
                    branding={branding}
                    onClick={() => setPickerTarget({ kind: 'slot', stage })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 3: Per-Package Trio Agent Access & Overrides */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <Layers className="w-4 h-4 text-[#4F6BFF] mt-0.5 shrink-0" />
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Package-Wise Trio Agent Access &amp; Model Overrides
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Decide which subscription packages unlock Trio Agent, which specific agents run on
              each package, and optionally assign different models per package.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {plans.map((plan) => {
            const policy = getPlanPolicy(plan);
            return (
              <div
                key={plan.id}
                data-testid={`trio-plan-card-${plan.slug}`}
                className="rounded-xl border border-slate-200 dark:border-[#22293D] bg-slate-50/50 dark:bg-[#0D1018] p-4 space-y-3.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        {plan.name}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Tier {plan.tierLevel} · ${plan.monthlyPriceUsd}/mo
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {policy.enabled
                        ? 'Heavy project builds use the enabled Trio Agents below; simple tasks stay on built-in single agent.'
                        : 'Trio Agent is OFF for this package — all tasks run on the fast built-in single agent.'}
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none shrink-0">
                    <input
                      type="checkbox"
                      data-testid={`trio-plan-enabled-${plan.slug}`}
                      checked={policy.enabled}
                      onChange={(e) =>
                        updatePlanPolicy(plan, (curr) => ({
                          ...curr,
                          enabled: e.target.checked,
                          stages: e.target.checked
                            ? {
                                architect: curr.stages.architect || true,
                                builder: curr.stages.builder || true,
                                reviewer: curr.stages.reviewer || true,
                              }
                            : curr.stages,
                        }))
                      }
                      className="w-4 h-4 rounded accent-[#4F6BFF]"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {policy.enabled ? 'Trio Active' : 'Single Agent Only'}
                    </span>
                  </label>
                </div>

                {policy.enabled && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-200/80 dark:border-[#1E2436]">
                    {CODING_AGENT_STAGES.map((stage) => {
                      const stageActive = Boolean(policy.stages[stage]);
                      const overrideVal = policy.modelOverrides?.[stage] || 'auto';
                      return (
                        <div
                          key={stage}
                          className="rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#10131C] p-3 space-y-2"
                        >
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-[#4F6BFF]" />
                              {config.slots[stage].roleLabel || STAGE_META[stage].title}
                            </span>
                            <input
                              type="checkbox"
                              data-testid={`trio-plan-${plan.slug}-stage-${stage}`}
                              checked={stageActive}
                              onChange={(e) =>
                                updatePlanPolicy(plan, (curr) => ({
                                  ...curr,
                                  stages: {
                                    ...curr.stages,
                                    [stage]: e.target.checked,
                                  },
                                }))
                              }
                              className="w-3.5 h-3.5 rounded accent-[#4F6BFF]"
                            />
                          </label>

                          <TrioModelPickerTrigger
                            testId={`trio-plan-${plan.slug}-model-${stage}`}
                            ariaLabel={`${plan.name} ${stage} model override`}
                            value={overrideVal}
                            models={models}
                            autoLabel="Use Default Slot Model"
                            autoHint={`Inherits: ${resolveDefaultSlotModelName(stage)}`}
                            disabled={!stageActive}
                            compact
                            branding={branding}
                            onClick={() => setPickerTarget({ kind: 'plan', plan, stage })}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 4: Autonomous Visual Browser QA (Headless Chromium) */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#1B2030]">
          <div className="flex items-start gap-2.5">
            <Eye className="w-4 h-4 text-cyan-500 mt-0.5 shrink-0" />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Visual Browser QA (Headless Chromium)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lets the coding agent open compiled previews in real Chromium, capture Desktop &amp;
                Mobile screenshots, test clicks/forms, and self-fix layout or console bugs.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="visual-browser-enabled-toggle"
                checked={visualBrowserConfig.enabled}
                onChange={(e) => {
                  setVisualBrowserConfig((prev) => ({ ...prev, enabled: e.target.checked }));
                  markEdited();
                }}
                className="w-4 h-4 rounded accent-[#4F6BFF]"
              />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Enabled
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="visual-browser-guests-toggle"
                checked={visualBrowserConfig.allowGuests}
                onChange={(e) => {
                  setVisualBrowserConfig((prev) => ({ ...prev, allowGuests: e.target.checked }));
                  markEdited();
                }}
                className="w-4 h-4 rounded accent-[#4F6BFF]"
              />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Allow Guests
              </span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <span>Max Checks / Turn:</span>
              <select
                data-testid="visual-browser-max-checks"
                value={visualBrowserConfig.maxChecksPerTurn}
                onChange={(e) => {
                  setVisualBrowserConfig((prev) => ({
                    ...prev,
                    maxChecksPerTurn: Number(e.target.value) || 4,
                  }));
                  markEdited();
                }}
                className="rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] px-2 py-1 text-xs font-medium text-slate-900 dark:text-white"
              >
                {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Allowed Subscription Packages (Pro+ recommended for Vision token margin)
            </span>
            <button
              type="button"
              onClick={() => {
                setVisualBrowserConfig((prev) => ({
                  ...prev,
                  allowedPlanSlugs: [...DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs],
                }));
                markEdited();
              }}
              className="text-[11px] font-medium text-[#4F6BFF] hover:underline"
            >
              Reset to Default (Pro+ only)
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {plans.map((plan) => {
              const allowed = isPlanAllowedForVisualBrowser(
                plan.slug,
                visualBrowserConfig.allowedPlanSlugs,
                false
              );
              return (
                <label
                  key={plan.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${
                    allowed
                      ? 'border-[#4F6BFF]/40 bg-[#4F6BFF]/[0.05] text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-[#1E2436] bg-slate-50/60 dark:bg-[#0B0E16] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <span className="text-xs font-medium truncate">{plan.name}</span>
                  <input
                    type="checkbox"
                    data-testid={`visual-browser-plan-${plan.slug}`}
                    checked={allowed}
                    onChange={(e) => {
                      const slug = plan.slug.trim().toLowerCase();
                      setVisualBrowserConfig((prev) => {
                        const base =
                          prev.allowedPlanSlugs.length === 0
                            ? plans.map((p) => p.slug.trim().toLowerCase())
                            : prev.allowedPlanSlugs.filter(
                                (s) => s !== VISUAL_BROWSER_NO_PLANS_SENTINEL
                              );
                        const nextSet = new Set(base);
                        if (e.target.checked) {
                          nextSet.add(slug);
                        } else {
                          nextSet.delete(slug);
                        }
                        const next = Array.from(nextSet);
                        return {
                          ...prev,
                          allowedPlanSlugs:
                            next.length === 0 ? [VISUAL_BROWSER_NO_PLANS_SENTINEL] : next,
                        };
                      });
                      markEdited();
                    }}
                    className="w-3.5 h-3.5 rounded accent-[#4F6BFF]"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* Optimized Popup Model Picker */}
      <TrioModelPickerModal
        isOpen={pickerTarget !== null}
        title={
          pickerTarget
            ? pickerTarget.kind === 'slot'
              ? `Select Model · ${config.slots[pickerTarget.stage].roleLabel || STAGE_META[pickerTarget.stage].title}`
              : `${pickerTarget.plan.name} · ${config.slots[pickerTarget.stage].roleLabel || STAGE_META[pickerTarget.stage].title}`
            : 'Select AI Model'
        }
        subtitle={
          pickerTarget
            ? pickerTarget.kind === 'slot'
              ? STAGE_META[pickerTarget.stage].subtitle
              : `Override the ${STAGE_META[pickerTarget.stage].title} model for ${pickerTarget.plan.name} subscribers`
            : undefined
        }
        selectedValue={
          pickerTarget
            ? pickerTarget.kind === 'slot'
              ? config.slots[pickerTarget.stage].modelId
              : getPlanPolicy(pickerTarget.plan).modelOverrides?.[pickerTarget.stage] || 'auto'
            : 'auto'
        }
        autoLabel={
          pickerTarget
            ? pickerTarget.kind === 'slot'
              ? STAGE_META[pickerTarget.stage].autoLabel
              : 'Use Default Slot Model'
            : 'Auto'
        }
        autoDescription={
          pickerTarget
            ? pickerTarget.kind === 'slot'
              ? 'Automatically selects the best available model for this agent role'
              : `Inherits default lineup model: ${resolveDefaultSlotModelName(pickerTarget.stage)}`
            : undefined
        }
        models={models}
        branding={branding}
        onSelect={(modelId) => {
          if (!pickerTarget) return;
          if (pickerTarget.kind === 'slot') {
            updateSlot(pickerTarget.stage, { modelId });
          } else {
            const { plan, stage } = pickerTarget;
            updatePlanPolicy(plan, (curr) => {
              const nextOverrides = { ...(curr.modelOverrides ?? {}) };
              if (modelId === 'auto') {
                delete nextOverrides[stage];
              } else {
                nextOverrides[stage] = modelId;
              }
              return {
                ...curr,
                modelOverrides: nextOverrides,
              };
            });
          }
        }}
        onClose={() => setPickerTarget(null)}
      />
    </div>
  );
}
