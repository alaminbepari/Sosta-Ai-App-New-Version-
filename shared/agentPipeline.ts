import { canAccessModel, isChatCapableModel } from './billingLogic';
import {
  classifyModelProviderFamily,
  filterModelsByProviderFamily,
  type AIProviderFamilyId,
} from './providerFamilies';
import type { AIModelRecord, SubscriptionPlanRecord, WorkspaceMode } from './types';
import { isHeavyProjectBuildPrompt } from './unifiedChatIntent';

export type CodingAgentMode = 'single' | 'trio';

export type CodingAgentStageId = 'architect' | 'builder' | 'reviewer';

export type TrioActivationMode = 'heavy_only' | 'all_coding' | 'code_studio_heavy_only';

export const CODING_AGENT_STAGES: readonly CodingAgentStageId[] = [
  'architect',
  'builder',
  'reviewer',
] as const;

export interface TrioSlotConfig {
  enabled: boolean;
  roleLabel: string;
  /** Either `'auto'` (smart family pick) or a specific `ai_models.id` chosen by admin */
  modelId: string;
}

export interface TrioPlanPolicy {
  enabled: boolean;
  stages: Record<CodingAgentStageId, boolean>;
  /** Optional per-package model override per stage (`'auto'` or omitted means inherit default slot model) */
  modelOverrides?: Partial<Record<CodingAgentStageId, string>>;
}

export interface TrioAgentConfig {
  enabled: boolean;
  activationMode: TrioActivationMode;
  allowGuests: boolean;
  slots: Record<CodingAgentStageId, TrioSlotConfig>;
  /** Keyed by subscription plan `id` or `slug` */
  planPolicies: Record<string, TrioPlanPolicy>;
}

export const DEFAULT_TRIO_AGENT_CONFIG: TrioAgentConfig = {
  enabled: true,
  activationMode: 'heavy_only',
  allowGuests: false,
  slots: {
    architect: {
      enabled: true,
      roleLabel: 'Architect',
      modelId: 'auto',
    },
    builder: {
      enabled: true,
      roleLabel: 'Builder',
      modelId: 'auto',
    },
    reviewer: {
      enabled: true,
      roleLabel: 'Reviewer & QA',
      modelId: 'auto',
    },
  },
  planPolicies: {},
};

export type AgentToolName =
  | 'list_files'
  | 'read_file'
  | 'write_file'
  | 'edit_file'
  | 'delete_file'
  | 'verify_preview'
  | 'browser_inspect'
  | 'browser_interact'
  | 'web_search'
  | 'fetch_url'
  | 'run_code'
  | `mcp__${string}`;

export interface VisualBrowserConfig {
  enabled: boolean;
  allowGuests: boolean;
  maxChecksPerTurn: number;
  allowedPlanSlugs: string[];
}

export const DEFAULT_VISUAL_BROWSER_ALLOWED_PLANS = ['pro', 'business', 'agency'] as const;

export const VISUAL_BROWSER_NO_PLANS_SENTINEL = '__none__';

export const DEFAULT_VISUAL_BROWSER_CONFIG: VisualBrowserConfig = {
  enabled: true,
  allowGuests: false,
  maxChecksPerTurn: 4,
  allowedPlanSlugs: [...DEFAULT_VISUAL_BROWSER_ALLOWED_PLANS],
};

function canonicalVisualPlanSlug(slug: string): string {
  const s = slug.trim().toLowerCase();
  if (s === 'student-lite') return 'starter';
  if (s === 'student-pro') return 'pro';
  if (s === 'developer-pro') return 'business';
  if (s === 'business-ultra' || s === 'ultra') return 'agency';
  return s;
}

export function isPlanAllowedForVisualBrowser(
  planSlug: string | null | undefined,
  allowedPlanSlugs: string[] | null | undefined,
  isAdmin = false
): boolean {
  if (isAdmin) return true;
  if (!Array.isArray(allowedPlanSlugs) || allowedPlanSlugs.length === 0) {
    return true;
  }
  if (allowedPlanSlugs.includes(VISUAL_BROWSER_NO_PLANS_SENTINEL)) {
    return false;
  }
  const normalizedUserSlug = canonicalVisualPlanSlug(planSlug || 'free');
  return allowedPlanSlugs.some((allowed) => canonicalVisualPlanSlug(allowed) === normalizedUserSlug);
}

export function normalizeVisualBrowserConfig(raw: unknown): VisualBrowserConfig {
  let parsed: Record<string, unknown> = {};
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    parsed = raw as Record<string, unknown>;
  }

  const maxRaw = Number(parsed.maxChecksPerTurn);
  const maxChecksPerTurn =
    Number.isFinite(maxRaw) && maxRaw >= 1 ? Math.min(8, Math.floor(maxRaw)) : 4;

  const hasExplicitPlans = Array.isArray(parsed.allowedPlanSlugs);
  const allowedPlanSlugs = hasExplicitPlans
    ? Array.from(
        new Set(
          (parsed.allowedPlanSlugs as unknown[])
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        )
      ).slice(0, 20)
    : [...DEFAULT_VISUAL_BROWSER_ALLOWED_PLANS];

  return {
    enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
    allowGuests: typeof parsed.allowGuests === 'boolean' ? parsed.allowGuests : false,
    maxChecksPerTurn,
    allowedPlanSlugs,
  };
}

export interface LiveBrowserFrame {
  url: string;
  viewport: 'desktop' | 'mobile';
  actionNote: string;
  screenshotDataUrl: string;
}

export interface AgentStepEvent {
  id: string;
  iteration: number;
  kind: 'plan' | 'tool' | 'verify' | 'answer';
  toolName?: AgentToolName;
  title: string;
  detail?: string;
  targetPath?: string;
  status: 'running' | 'done' | 'error';
  durationMs?: number;
  browserFrame?: LiveBrowserFrame;
}

export interface AgentStageEvent {
  stage: CodingAgentStageId;
  family: AIProviderFamilyId;
  roleLabel: string;
  modelId: string;
  modelName: string;
  status: 'running' | 'done' | 'skipped';
  summary?: string;
}

export interface CodingAgentTrioMember<TModel extends AIModelRecord = AIModelRecord> {
  stage: CodingAgentStageId;
  family: AIProviderFamilyId;
  roleLabel: string;
  model: TModel;
}

function sanitizeRoleLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 48);
  return trimmed || fallback;
}

function sanitizeModelRef(raw: unknown): string {
  if (typeof raw !== 'string') return 'auto';
  const trimmed = raw.trim().slice(0, 120);
  return trimmed || 'auto';
}

export function normalizeTrioAgentConfig(raw: unknown): TrioAgentConfig {
  let parsed: Record<string, unknown> | null = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    parsed = raw as Record<string, unknown>;
  }

  if (!parsed) {
    return {
      ...DEFAULT_TRIO_AGENT_CONFIG,
      slots: {
        architect: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.architect },
        builder: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.builder },
        reviewer: { ...DEFAULT_TRIO_AGENT_CONFIG.slots.reviewer },
      },
      planPolicies: {},
    };
  }

  const rawActivation = parsed.activationMode;
  const activationMode: TrioActivationMode =
    rawActivation === 'all_coding' ||
    rawActivation === 'code_studio_heavy_only' ||
    rawActivation === 'heavy_only'
      ? rawActivation
      : 'heavy_only';

  const rawSlots =
    parsed.slots && typeof parsed.slots === 'object' && !Array.isArray(parsed.slots)
      ? (parsed.slots as Record<string, unknown>)
      : {};

  const normalizeSlot = (stage: CodingAgentStageId): TrioSlotConfig => {
    const def = DEFAULT_TRIO_AGENT_CONFIG.slots[stage];
    const item =
      rawSlots[stage] && typeof rawSlots[stage] === 'object' && !Array.isArray(rawSlots[stage])
        ? (rawSlots[stage] as Record<string, unknown>)
        : {};
    return {
      enabled: typeof item.enabled === 'boolean' ? item.enabled : def.enabled,
      roleLabel: sanitizeRoleLabel(item.roleLabel, def.roleLabel),
      modelId: sanitizeModelRef(item.modelId),
    };
  };

  const planPolicies: Record<string, TrioPlanPolicy> = {};
  const rawPolicies =
    parsed.planPolicies &&
    typeof parsed.planPolicies === 'object' &&
    !Array.isArray(parsed.planPolicies)
      ? (parsed.planPolicies as Record<string, unknown>)
      : {};

  for (const [key, val] of Object.entries(rawPolicies)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as Record<string, unknown>;
    const rawStages =
      rec.stages && typeof rec.stages === 'object' && !Array.isArray(rec.stages)
        ? (rec.stages as Record<string, unknown>)
        : {};
    const rawOverrides =
      rec.modelOverrides &&
      typeof rec.modelOverrides === 'object' &&
      !Array.isArray(rec.modelOverrides)
        ? (rec.modelOverrides as Record<string, unknown>)
        : {};

    const modelOverrides: Partial<Record<CodingAgentStageId, string>> = {};
    for (const stage of CODING_AGENT_STAGES) {
      const ov = rawOverrides[stage];
      if (typeof ov === 'string' && ov.trim() && ov.trim() !== 'auto') {
        modelOverrides[stage] = ov.trim().slice(0, 120);
      }
    }

    planPolicies[cleanKey] = {
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : false,
      stages: {
        architect: typeof rawStages.architect === 'boolean' ? rawStages.architect : true,
        builder: typeof rawStages.builder === 'boolean' ? rawStages.builder : true,
        reviewer: typeof rawStages.reviewer === 'boolean' ? rawStages.reviewer : true,
      },
      ...(Object.keys(modelOverrides).length > 0 ? { modelOverrides } : {}),
    };
  }

  return {
    enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
    activationMode,
    allowGuests: typeof parsed.allowGuests === 'boolean' ? parsed.allowGuests : false,
    slots: {
      architect: normalizeSlot('architect'),
      builder: normalizeSlot('builder'),
      reviewer: normalizeSlot('reviewer'),
    },
    planPolicies,
  };
}

export function resolvePlanTrioPolicy(
  config: TrioAgentConfig,
  plan?: Pick<SubscriptionPlanRecord, 'id' | 'slug' | 'tierLevel'> | null
): TrioPlanPolicy {
  if (plan) {
    const byId = config.planPolicies[plan.id];
    if (byId) return byId;
    const bySlug = config.planPolicies[plan.slug];
    if (bySlug) return bySlug;
    // Sensible tier-based default before admin customizes each package:
    // Free tier (0) uses fast built-in single agent to protect credits; paid tiers (1+) unlock Trio.
    const defaultEnabled = plan.tierLevel >= 1;
    return {
      enabled: defaultEnabled,
      stages: {
        architect: defaultEnabled,
        builder: defaultEnabled,
        reviewer: defaultEnabled,
      },
    };
  }

  return {
    enabled: false,
    stages: { architect: false, builder: false, reviewer: false },
  };
}

function isHeavyOrConfirmedBuild(params: {
  prompt: string;
  mode: WorkspaceMode;
  history?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  hasExistingCodingArtifacts?: boolean;
}): boolean {
  if (
    isHeavyProjectBuildPrompt({
      prompt: params.prompt,
      mode: params.mode,
      hasExistingCodingArtifacts: params.hasExistingCodingArtifacts,
    })
  ) {
    return true;
  }

  // When a user replies to pre-build clarification or confirms a build plan (e.g. "Yes, start building" / "হ্যাঁ, বানানো শুরু করো"),
  // the latest turn's prompt is short, so check recent user turns in history for the original heavy project request.
  if (!params.hasExistingCodingArtifacts && Array.isArray(params.history) && params.history.length > 0) {
    const recentUserMessages = params.history
      .filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim().length > 0)
      .slice(-4);
    for (const msg of recentUserMessages) {
      if (
        isHeavyProjectBuildPrompt({
          prompt: msg.content,
          mode: params.mode,
          hasExistingCodingArtifacts: false,
        })
      ) {
        return true;
      }
    }
  }

  return false;
}

export function shouldActivateTrioAgent(params: {
  config: TrioAgentConfig;
  requestedAgentMode?: CodingAgentMode;
  effectiveMode: WorkspaceMode;
  originalMode: WorkspaceMode;
  prompt: string;
  history?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  isGuest: boolean;
  plan?: Pick<SubscriptionPlanRecord, 'id' | 'slug' | 'tierLevel' | 'isActive'> | null;
  hasExistingCodingArtifacts?: boolean;
}): { active: boolean; reason: string; enabledStages: CodingAgentStageId[] } {
  if (!params.config.enabled) {
    return { active: false, reason: 'trio-disabled-globally', enabledStages: [] };
  }

  if (params.effectiveMode !== 'coding') {
    return { active: false, reason: 'not-coding-mode', enabledStages: [] };
  }

  if (params.requestedAgentMode === 'single') {
    return { active: false, reason: 'user-selected-single', enabledStages: [] };
  }

  if (params.isGuest) {
    if (!params.config.allowGuests) {
      return { active: false, reason: 'guest-trio-disabled', enabledStages: [] };
    }
  } else {
    const planPolicy = resolvePlanTrioPolicy(params.config, params.plan);
    if (!planPolicy.enabled) {
      return { active: false, reason: 'plan-trio-disabled', enabledStages: [] };
    }
  }

  if (params.config.activationMode === 'heavy_only') {
    const heavy = isHeavyOrConfirmedBuild({
      prompt: params.prompt,
      mode: params.originalMode,
      history: params.history,
      hasExistingCodingArtifacts: params.hasExistingCodingArtifacts,
    });
    if (!heavy) {
      return { active: false, reason: 'lightweight-task-uses-builtin-agent', enabledStages: [] };
    }
  } else if (params.config.activationMode === 'code_studio_heavy_only') {
    if (params.originalMode !== 'coding') {
      return { active: false, reason: 'chat-mode-uses-builtin-agent', enabledStages: [] };
    }
    const heavy = isHeavyOrConfirmedBuild({
      prompt: params.prompt,
      mode: params.originalMode,
      history: params.history,
      hasExistingCodingArtifacts: params.hasExistingCodingArtifacts,
    });
    if (!heavy) {
      return { active: false, reason: 'lightweight-task-uses-builtin-agent', enabledStages: [] };
    }
  }

  const planPolicy = params.isGuest ? null : resolvePlanTrioPolicy(params.config, params.plan);
  const enabledStages = CODING_AGENT_STAGES.filter((stage) => {
    if (!params.config.slots[stage].enabled) return false;
    if (planPolicy && !planPolicy.stages[stage]) return false;
    return true;
  });

  if (enabledStages.length === 0) {
    return { active: false, reason: 'no-trio-stages-enabled', enabledStages: [] };
  }

  return { active: true, reason: 'heavy-trio-activated', enabledStages };
}

function pickBestFamilyModel<TModel extends AIModelRecord>(
  pool: TModel[],
  preferMidTier: boolean
): TModel | undefined {
  if (pool.length === 0) return undefined;
  const sorted = [...pool].sort((a, b) => {
    const costA = Math.max(0, a.providerInputCostPer1m) + Math.max(0, a.providerOutputCostPer1m) * 3;
    const costB = Math.max(0, b.providerInputCostPer1m) + Math.max(0, b.providerOutputCostPer1m) * 3;
    if (costA !== costB) return costA - costB;
    return a.displayName.localeCompare(b.displayName);
  });

  if (!preferMidTier) {
    return sorted[0];
  }
  // Prefer Tier 1 or Tier 2 coding-capable models without auto-overspending on Tier 3 ultra-flagships
  return (
    sorted.find((m) => m.minPlanTier === 2) ||
    sorted.find((m) => m.minPlanTier === 1) ||
    sorted[0]
  );
}

/**
 * Selects the collaborative Trio Agent team according to the Admin Trio Agent configuration
 * and per-package policy, falling back gracefully to smart family selection when set to `'auto'`.
 */
export function selectCodingAgentTrio<TModel extends AIModelRecord>(params: {
  candidateModels: TModel[];
  fallbackModel: TModel;
  plan?: Pick<SubscriptionPlanRecord, 'id' | 'slug' | 'allowedModelIds' | 'tierLevel' | 'isActive'>;
  isGuest?: boolean;
  trioConfig?: TrioAgentConfig;
  enabledStages?: CodingAgentStageId[];
}): CodingAgentTrioMember<TModel>[] {
  const activeCatalog = params.candidateModels.filter(
    (m) => m.isActive && m.providerActive !== false && isChatCapableModel(m)
  );

  const accessible = activeCatalog.filter((m) => {
    if (params.isGuest) {
      return m.minPlanTier === 0;
    }
    if (params.plan) {
      return canAccessModel(params.plan, m).allowed;
    }
    return m.accessibleOnCurrentPlan !== false;
  });

  const pool = accessible.length > 0 ? accessible : [params.fallbackModel];
  const preferMidTier = !params.isGuest && Boolean(params.plan && params.plan.tierLevel >= 1);

  const geminiPool = filterModelsByProviderFamily(pool, 'gemini') as TModel[];
  const claudePool = filterModelsByProviderFamily(pool, 'claude') as TModel[];
  const chatgptPool = filterModelsByProviderFamily(pool, 'chatgpt') as TModel[];

  const config = params.trioConfig ?? DEFAULT_TRIO_AGENT_CONFIG;
  const planPolicy = params.isGuest ? null : resolvePlanTrioPolicy(config, params.plan);
  const stagesToInclude: CodingAgentStageId[] =
    params.enabledStages && params.enabledStages.length > 0
      ? params.enabledStages
      : CODING_AGENT_STAGES.filter((st) => config.slots[st].enabled);

  const autoModelForStage = (stage: CodingAgentStageId): TModel => {
    if (stage === 'architect') return pickBestFamilyModel(geminiPool, false) || params.fallbackModel;
    if (stage === 'builder') return pickBestFamilyModel(claudePool, preferMidTier) || params.fallbackModel;
    return pickBestFamilyModel(chatgptPool, preferMidTier) || params.fallbackModel;
  };

  const defaultFamilyForStage = (stage: CodingAgentStageId): AIProviderFamilyId => {
    if (stage === 'architect') return 'gemini';
    if (stage === 'builder') return 'claude';
    return 'chatgpt';
  };

  const resolveSlotModel = (stage: CodingAgentStageId): TModel => {
    const planOverrideId = planPolicy?.modelOverrides?.[stage];
    const slotModelId = config.slots[stage]?.modelId;
    const explicitId =
      planOverrideId && planOverrideId !== 'auto'
        ? planOverrideId
        : slotModelId && slotModelId !== 'auto'
        ? slotModelId
        : null;

    if (explicitId) {
      // Admin explicitly assigned this model for the package/slot — allow any active chat model
      const exact = activeCatalog.find((m) => m.id === explicitId);
      if (exact) return exact;
    }
    return autoModelForStage(stage);
  };

  return stagesToInclude.map((stage) => {
    const chosen = resolveSlotModel(stage);
    const detectedFamily = classifyModelProviderFamily(chosen) || defaultFamilyForStage(stage);
    const configuredLabel = config.slots[stage]?.roleLabel || DEFAULT_TRIO_AGENT_CONFIG.slots[stage].roleLabel;
    return {
      stage,
      family: detectedFamily,
      roleLabel: configuredLabel,
      model: chosen,
    };
  });
}
