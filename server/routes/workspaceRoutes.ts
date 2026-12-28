import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { deductCreditsAtomic, getUserCreditQuotaSnapshot } from '../creditService';
import {
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
  GUEST_FREE_CHAT_LIMIT,
  MEDIA_RETAIL_MULTIPLIER,
  calculateOpenRouterCredits,
  calculatePlanEffectivePricing,
  canAccessModel,
  estimateProviderCostUsd,
  estimateTokenCount,
  evaluateGuestChatQuota,
  isChatCapableModel,
  isGuestEligibleModel,
  parseFriendlyProviderError,
  validateAttachmentLimits,
  validateStudioModelAvailability,
} from '../../shared/billingLogic';
import type {
  AIModelRecord,
  AttachmentPayload,
  ChatMessage,
  Conversation,
  GeneratedMediaItem,
  MediaGalleryItem,
  ProviderSlug,
  SubscriptionPlanRecord,
} from '../../shared/types';
import { detectUnifiedChatIntent } from '../../shared/unifiedChatIntent';
import { needsPreBuildClarification } from '../../shared/clarifyProtocol';
import { detectAutoWebResearch } from '../../shared/autoWebIntent';
import { detectPowerAutoIntent } from '../../shared/powerAutoIntent';
import { normalizeBanglishPrompt } from '../../shared/banglishNormalizer';
import { resolveSmartReasoningEffort } from '../../shared/smartReasoning';
import { executeUnifiedChatMediaGeneration } from '../unifiedMediaRouter';
import {
  buildManualGatewaySessionKey,
  calculateManualBdtAmount,
  isManualMethodReady,
  parseManualPaymentMetadata,
  validateBdMobileNumber,
  validateTrxId,
} from '../../shared/manualPaymentLogic';
import { isModelVisibleForFamilySettings } from '../../shared/providerFamilies';
import {
  MOTION_NO_MODELS_SENTINEL,
  isPlanAllowedForMotionVideo,
  resolveEffectiveEnabledMotionModelIds,
} from '../../shared/motionVideo';
import {
  cancelUserMotionJob,
  enqueueMotionVideoJob,
  getUserMotionJob,
  listUserMotionJobs,
  retryUserMotionJob,
} from '../motionJobRunner';
import {
  isPlanAllowedForVisualBrowser,
  selectCodingAgentTrio,
  shouldActivateTrioAgent,
  type AgentStageEvent,
  type AgentStepEvent,
} from '../../shared/agentPipeline';
import { runAgenticLoop } from '../agentEngine';
import { runWritingAgentPipeline } from '../writingAgent';
import { buildPreviewSession, getActivePreviewPort } from '../previewRuntime';
import { scheduleBackgroundAdminCloudSync } from '../cloudPersistence';
import { getClientIp } from '../adminSecurity';
import {
  db,
  formatActiveSkillsSystemBlock,
  getFileStudioConfig,
  getCreditPacks,
  getManualPaymentConfig,
  getYearlyDiscountBadgePercent,
  getMcpGlobalConfig,
  getMotionVideoConfig,
  getPromoCampaignConfig,
  getRuntimeConfig,
  getSystemSettings,
  getTrioAgentConfig,
  getVisualBrowserConfig,
  isPlanAllowedForMcp,
  listAccessibleMcpServersForUser,
  listUserSkills,
  loadDecryptedMcpServersByIds,
  loadOwnedActiveSkillsByIds,
  mapMcpServerRow,
  mapUserSkillRow,
} from '../db';
import {
  MAX_ACTIVE_SKILLS_PER_CHAT,
  MAX_IMPORT_FILE_BYTES,
  MAX_SKILLS_PER_USER,
  SKILL_DESCRIPTION_MAX_LEN,
  SKILL_INSTRUCTIONS_MAX_LEN,
  SKILL_NAME_MAX_LEN,
  VALID_SKILL_SOURCE_TYPES,
  parseSkillMarkdown,
  sanitizeSkillText,
} from '../../shared/skillParser';
import { extractSkillFromBuffer } from '../skillArchive';
import {
  FILE_STUDIO_FORMAT_IDS,
  isPlanAllowedForFileStudio,
  type FileStudioFormat,
} from '../../shared/fileStudio';
import {
  countUserFileStudioItemsToday,
  deleteUserFileStudioItem,
  exportStructuredAsFormat,
  generateFileStudioAsset,
  getHybridImageProvidersReadiness,
  getUserFileStudioItem,
  listUserFileStudioItems,
} from '../fileStudioService';
import {
  buildDynamicMcpToolBindings,
  decryptMcpSecret,
  discoverRemoteMcpTools,
  encryptMcpSecret,
  testMcpServerConnection,
  validateMcpEndpointUrl,
  type DynamicMcpToolBinding,
} from '../mcpClient';
import {
  MCP_OAUTH_CALLBACK_PATH,
  MCP_OAUTH_STATE_COOKIE_NAME,
  consumeMcpOAuthState,
  createMcpOAuthState,
  discoverMcpOAuthMetadata,
  exchangeMcpOAuthCode,
  generatePkcePair,
  getMcpOAuthRedirectUri,
  renderMcpOAuthCallbackHtml,
  resolveMcpOAuthClient,
} from '../mcpOAuth';
import {
  buildModeSystemInstruction,
  compactMessagesIfNeeded,
  enhanceVideoPromptWithGemini,
  enhanceVideoPromptWithOpenRouter,
  generateStructuredJson,
  isProviderEnvConfigured,
  routeImageGeneration,
  routeStreamingCompletion,
  routeVideoGeneration,
  resolveProviderApiKey,
  synthesizeSpeechWithGemini,
  transcribeAudioViaOpenRouter,
  transcribeAudioWithGemini,
  transcribeAudioWithOpenAI,
} from '../aiRouter';
import {
  embedProjectKnowledgeDocAsync,
  extractAndSaveMemoriesFromTurn,
  getUserCustomInstructions,
  ingestProjectKnowledgeDoc,
  runDeepResearch,
  searchProjectKnowledgeChunksHybrid,
} from '../powerFeaturesService';
import {
  buildUnifiedUserBrainPrompt,
  learnFromUserActivity,
} from '../userBrainService';
import {
  directProduceMotionVideo,
  generateMotionCanvasCode,
  generateMotionStoryboard,
  generateVoiceoverScript,
  isAnyServerTtsConfigured,
  produceVoiceAndAnimation,
  resolveMotionModelForStage,
  reviseMotionStoryboard,
  reviseStoryboardAndAnimation,
  reviseVoiceoverScript,
  cloneVoiceWithElevenLabs,
  synthesizeMotionTtsClip,
  transcribeAudioWithElevenLabs,
} from '../motionVideoService';
import {
  editSceneGraphWithClaude,
  editFacetalkAnimationPlan,
  fetchReferenceVideoContext,
  generateFacetalkAnimationPlan,
  generateSceneGraphWithClaude,
  writeVoiceoverFromPrompt,
} from '../claudeMotionDirector';
import {
  directScriptAndPlanWithGPT,
  editClaudeMotionArtifact,
  generateClaudeMotionArtifact,
  planRawFootageFaceTalkWithDuoAI,
} from '../claudeMotionArtifactService';
import {
  detectLanguageMetadata,
  normalizeAudioMimeType,
  stripMarkdownForSpeech,
} from '../../src/lib/voiceUtils';
import {
  refreshUserBillingCycleIfDue,
} from '../creditService';
import {
  checkUserQuotaBeforeAction,
  getUserQuotaStatus,
} from '../quotaService';
import {
  classifyChatModelQuotaTier,
  getImageQuotaWeight,
  parsePlanQuotaLimits,
  stripInternalQuotaFields,
} from '../../shared/quotaPolicy';
import {
  createRateLimiter,
  optionalAuth,
  parseCookieHeader,
  requireAuth,
} from '../security';
import { parseBase64DataUrl, parseByteRangeHeader } from '../mediaUtils';
import { extractDocumentTextFromBuffer } from '../fileExtractor';
import {
  buildMediaObjectKey,
  deleteObjectFromStorage,
  fetchObjectFromStorage,
  isObjectStorageRef,
  uploadDataUrlToObjectStorage,
} from '../objectStorage';
import { loadUserProfile } from './authRoutes';

export const workspaceRouter = Router();

const aiRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  keyPrefix: 'ai',
});

const voiceRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  keyPrefix: 'voice',
});

const manualPaymentRateLimit = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 10,
  keyPrefix: 'manual-pay',
});

function mapPlanRow(r: Record<string, unknown>): SubscriptionPlanRecord {
  const planId = String(r.id);
  const tierLevel = Number(r.tier_level);
  const parsedQuota = parsePlanQuotaLimits(r.quota_limits_json, planId, tierLevel);
  return {
    id: planId,
    slug: String(r.slug),
    name: String(r.name),
    targetAudience: String(r.target_audience ?? ''),
    monthlyPriceUsd: Number(r.monthly_price_usd),
    yearlyPriceUsd: Number(r.yearly_price_usd),
    monthlyCredits: Number(r.monthly_credits),
    allowedModelIds: JSON.parse(String(r.allowed_model_ids_json || '[]')),
    maxInputTokens: Number(r.max_input_tokens),
    maxOutputTokens: Number(r.max_output_tokens),
    maxFileSizeMb: Number(r.max_file_size_mb),
    dailyRequestLimit: Number(r.daily_request_limit),
    quotaLimits: stripInternalQuotaFields(parsedQuota),
    features: JSON.parse(String(r.features_json || '[]')),
    tierLevel,
    isActive: Boolean(r.is_active),
    updatedAt: String(r.updated_at),
  };
}

function mapModelRow(
  r: Record<string, unknown>,
  plan?: SubscriptionPlanRecord
): AIModelRecord {
  const providerSlug = String(r.provider_slug) as AIModelRecord['providerSlug'];
  const envKeyName = String(r.env_key_name);
  const capabilities = JSON.parse(String(r.capabilities_json || '["chat"]')) as string[];
  const modelKey = String(r.model_key).trim().replace(/^~+/, '');
  const model: AIModelRecord = {
    id: String(r.id),
    providerId: String(r.provider_id),
    providerSlug,
    providerName: String(r.provider_name),
    providerConfigured:
      providerSlug === 'openrouter' && isProviderEnvConfigured(envKeyName),
    providerActive: Boolean(r.provider_active),
    modelKey,
    displayName: String(r.display_name),
    description: String(r.description ?? ''),
    capabilities: capabilities as AIModelRecord['capabilities'],
    creditCostBase: Number(r.credit_cost_base),
    creditCostPer1kTokens: Number(r.credit_cost_per_1k_tokens),
    providerInputCostPer1m: Number(r.provider_input_cost_per_1m),
    providerOutputCostPer1m: Number(r.provider_output_cost_per_1m),
    maxInputTokens: Number(r.max_input_tokens),
    maxOutputTokens: Number(r.max_output_tokens),
    minPlanTier: Number(r.min_plan_tier),
    isActive: Boolean(r.is_active),
    assignedFamilyId: r.assigned_family_id ? String(r.assigned_family_id) : null,
    logoUrl: r.logo_url ? String(r.logo_url) : null,
  };
  if (plan) {
    model.accessibleOnCurrentPlan = canAccessModel(plan, model).allowed;
  }
  return model;
}

// Public branding & pricing catalog (for Landing Page + Billing)
workspaceRouter.get('/public/catalog', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const planRows = await db
    .prepare('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;
  const modelRows = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
       ORDER BY m.min_plan_tier ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const settings = await getSystemSettings();
  const { globalSystemPrompt: _hiddenPrompt, ...publicRuntimeConfig } = await getRuntimeConfig();
  const visibleModels = modelRows
    .map((r) => {
      const m = mapModelRow(r);
      m.accessibleOnCurrentPlan = isChatCapableModel(m)
        ? isGuestEligibleModel(m)
        : m.minPlanTier === 0;
      return m;
    })
    .filter(
      (m) =>
        isModelVisibleForFamilySettings(m, publicRuntimeConfig.providerFamilyVisibility) &&
        m.providerSlug === 'openrouter'
    );

  res.json({
    plans: planRows.map(mapPlanRow),
    models: visibleModels,
    branding: {
      siteName: settings.siteName || 'SostaAI',
      tagline: settings.tagline || 'One Workspace. Multiple AI Models.',
      supportEmail: settings.supportEmail || 'support@sostaai.com',
    },
    runtimeConfig: {
      ...publicRuntimeConfig,
      voiceServerAvailable:
        isProviderEnvConfigured('GEMINI_API_KEY') ||
        isProviderEnvConfigured('CARTESIA_API_KEY') ||
        isProviderEnvConfigured('ELEVENLABS_API_KEY') ||
        isProviderEnvConfigured('OPENROUTER_API_KEY'),
      voiceCloningAvailable: isProviderEnvConfigured('ELEVENLABS_API_KEY'),
    },
    bdtRate: (await getManualPaymentConfig()).bdtRate,
  });
});

async function isProviderActiveBySlug(slug: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT is_active FROM ai_providers WHERE slug = ?')
    .get(slug) as { is_active: number } | undefined;
  return Boolean(row?.is_active);
}

async function enforceMaintenanceGate(
  req: import('express').Request,
  res: import('express').Response
): Promise<boolean> {
  const runtime = await getRuntimeConfig();
  if (runtime.maintenanceMode && req.authUser?.role !== 'admin') {
    res.status(503).json({
      code: 'MAINTENANCE_MODE',
      error: runtime.maintenanceMessage,
    });
    return true;
  }
  return false;
}

async function composeSystemInstruction(
  mode: 'chat' | 'writing' | 'coding' | 'file',
  modeOptions?: Record<string, string>,
  isVoiceMode = false
): Promise<string> {
  const base = buildModeSystemInstruction(mode, modeOptions, isVoiceMode);
  const todayIso = new Date().toISOString().slice(0, 10);
  const concisenessDirective = `Today's Date: ${todayIso}. Match answer depth to the user's question—concise for quick queries, structured and thorough for complex ones—without unnecessary repetition.`;
  const globalPrompt = (await getRuntimeConfig()).globalSystemPrompt;
  const parts = [base, concisenessDirective];
  if (globalPrompt) {
    parts.push(`Global platform instructions:\n${globalPrompt}`);
  }
  return parts.join('\n\n');
}

// Guest Trial Chat Helpers (Server-enforced 5 free chats before login/signup; chat-only mode)
function getGuestTrackingKeys(req: import('express').Request): string[] {
  const keys: string[] = [];
  const rawIp = getClientIp(req);
  const ipHash = crypto.createHash('sha256').update(`zelora-guest-ip:${rawIp}`).digest('hex').slice(0, 32);
  keys.push(`ip:${ipHash}`);

  const clientHeader = typeof req.headers['x-guest-id'] === 'string' ? req.headers['x-guest-id'].trim() : '';
  if (/^[a-zA-Z0-9_-]{8,80}$/.test(clientHeader)) {
    keys.push(`gid:${clientHeader}`);
  }
  return keys;
}

async function getGuestChatCount(keys: string[]): Promise<number> {
  let maxCount = 0;
  const stmt = db.prepare('SELECT chat_count FROM guest_usage WHERE guest_key = ?');
  for (const key of keys) {
    const row = (await stmt.get(key)) as { chat_count: number } | undefined;
    if (row && row.chat_count > maxCount) {
      maxCount = row.chat_count;
    }
  }
  return maxCount;
}

async function incrementGuestChatCount(keys: string[]): Promise<number> {
  return await db.transaction(async (tx) => {
    const current = await getGuestChatCount(keys);
    const nextCount = current + 1;
    const nowIso = new Date().toISOString();
    const upsert = tx.prepare(`
      INSERT INTO guest_usage (guest_key, chat_count, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(guest_key) DO UPDATE SET
        chat_count = GREATEST(guest_usage.chat_count, excluded.chat_count),
        updated_at = excluded.updated_at
    `);
    for (const key of keys) {
      await upsert.run(key, nextCount, nowIso);
    }
    return nextCount;
  });
}

workspaceRouter.get('/chat/guest-status', async (req, res) => {
  const runtime = await getRuntimeConfig();
  const limit = runtime.guestChatEnabled ? runtime.guestChatLimit : 0;
  const keys = getGuestTrackingKeys(req);
  const used = await getGuestChatCount(keys);
  const quota = evaluateGuestChatQuota(used, limit);
  res.json(quota);
});

async function runCodingAgentTrioPipeline(params: {
  conversationId?: string;
  trioMembers: ReturnType<typeof selectCodingAgentTrio<AIModelRecord>>;
  rowByModelId: Map<string, Record<string, unknown>>;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string; attachments?: AttachmentPayload[] }>;
  priorAssistantContents?: string[];
  userPrompt: string;
  systemInstruction: string;
  maxOutputTokens: number;
  enableWebTools?: boolean;
  enableVisualBrowser?: boolean;
  maxVisualChecks?: number;
  mcpTools?: DynamicMcpToolBinding[];
  maxMcpToolCalls?: number;
  signal: AbortSignal;
  onAgentStage: (ev: AgentStageEvent) => void;
  onAgentStep?: (ev: AgentStepEvent) => void;
  onWorkspaceSync?: (payload: {
    sessionId?: string;
    title: string;
    files: Array<{ path: string; language: string; content: string }>;
  }) => void;
  onChunk: (delta: string) => void;
}): Promise<{
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  providerCostUsd: number;
  actualProviderSlug?: ProviderSlug;
  actualModelKey?: string;
  primaryModel: AIModelRecord;
  agentSteps: AgentStepEvent[];
}> {
  const architect = params.trioMembers.find((m) => m.stage === 'architect');
  const builder = params.trioMembers.find((m) => m.stage === 'builder');
  const reviewer = params.trioMembers.find((m) => m.stage === 'reviewer');
  let totalInput = 0;
  let totalOutput = 0;
  let totalCostUsd = 0;
  let blueprint = '';

  const trackCost = (
    model: AIModelRecord,
    res: { inputTokens: number; outputTokens: number; providerCostUsd?: number }
  ) => {
    totalInput += res.inputTokens;
    totalOutput += res.outputTokens;
    const cost =
      typeof res.providerCostUsd === 'number' && res.providerCostUsd > 0
        ? res.providerCostUsd
        : estimateProviderCostUsd({
            providerInputCostPer1m: model.providerInputCostPer1m,
            providerOutputCostPer1m: model.providerOutputCostPer1m,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
          });
    totalCostUsd += cost;
  };

  // Stage 1: Gemini Architect
  if (architect) {
    const row = params.rowByModelId.get(architect.model.id);
    if (row) {
      params.onAgentStage({
        stage: 'architect',
        family: architect.family,
        roleLabel: architect.roleLabel,
        modelId: architect.model.id,
        modelName: architect.model.displayName,
        status: 'running',
      });
      try {
        const res = await routeStreamingCompletion({
          providerSlug: architect.model.providerSlug,
          baseUrl: String(row.base_url),
          envKeyName: String(row.env_key_name),
          modelKey: architect.model.modelKey,
          messages: [
            ...params.messages.slice(-4),
            {
              role: 'user',
              content: `Analyze this coding request and produce a crisp 6-10 line technical blueprint (architecture, visual layout, interactive states, edge cases). Output ONLY the concise blueprint, no full code yet:\n\n${params.userPrompt}`,
              attachments: [],
            },
          ],
          systemInstruction:
            'You are the Gemini Architect agent inside a 3-AI coding team (Gemini + Claude + GPT). Produce a sharp, actionable architecture & UX blueprint using Next.js App Router, Tailwind CSS, React built-in state/hooks, lucide-react, and recharts (do not suggest external state libraries like zustand or redux).',
          maxOutputTokens: Math.min(700, Math.max(350, params.maxOutputTokens)),
          reasoningEffort: 'low',
          maxRetries: Number(row.max_retries ?? 1),
          signal: params.signal,
          onChunk: () => {},
        });
        blueprint = res.fullText.trim();
        trackCost(architect.model, res);
        params.onAgentStage({
          stage: 'architect',
          family: architect.family,
          roleLabel: architect.roleLabel,
          modelId: architect.model.id,
          modelName: architect.model.displayName,
          status: 'done',
          summary: blueprint.split('\n')[0]?.slice(0, 120) || 'Architecture blueprint ready',
        });
      } catch (err) {
        if (params.signal.aborted) throw err;
        params.onAgentStage({
          stage: 'architect',
          family: architect.family,
          roleLabel: architect.roleLabel,
          modelId: architect.model.id,
          modelName: architect.model.displayName,
          status: 'skipped',
          summary: 'Skipped to builder',
        });
      }
    }
  }

  const collectedSteps: AgentStepEvent[] = [];

  // Stage 2: Autonomous Agent Builder + Self-Healing Verification
  const activeAgentMember = builder || reviewer || architect;
  if (!activeAgentMember) {
    throw new Error('No active AI coding model is available for the multi-agent pipeline.');
  }
  const activeRow = params.rowByModelId.get(activeAgentMember.model.id);
  if (!activeRow) {
    throw new Error('No active AI coding model is available for the multi-agent pipeline.');
  }

  if (builder) {
    params.onAgentStage({
      stage: 'builder',
      family: builder.family,
      roleLabel: builder.roleLabel,
      modelId: builder.model.id,
      modelName: builder.model.displayName,
      status: 'running',
    });
  }

  const loopRes = await runAgenticLoop({
    conversationId: params.conversationId,
    mode: 'coding',
    model: activeAgentMember.model,
    baseUrl: String(activeRow.base_url),
    envKeyName: String(activeRow.env_key_name),
    maxRetries: Number(activeRow.max_retries ?? 2),
    historyMessages: params.messages,
    priorAssistantContents: params.priorAssistantContents,
    userPrompt: params.userPrompt,
    baseSystemInstruction: params.systemInstruction,
    maxOutputTokens: Math.max(6144, params.maxOutputTokens),
    enableWebTools: Boolean(params.enableWebTools),
    enableVisualBrowser: Boolean(params.enableVisualBrowser),
    maxVisualChecks: params.maxVisualChecks,
    mcpTools: params.mcpTools,
    maxMcpToolCalls: params.maxMcpToolCalls,
    blueprintHint: blueprint || undefined,
    signal: params.signal,
    onAgentStep: (step) => {
      const idx = collectedSteps.findIndex((s) => s.id === step.id);
      if (idx === -1) collectedSteps.push(step);
      else collectedSteps[idx] = step;
      params.onAgentStep?.(step);
    },
    onWorkspaceSync: params.onWorkspaceSync,
    onChunk: params.onChunk,
  });

  totalInput += loopRes.inputTokens;
  totalOutput += loopRes.outputTokens;
  totalCostUsd += loopRes.providerCostUsd;

  if (builder) {
    params.onAgentStage({
      stage: 'builder',
      family: builder.family,
      roleLabel: builder.roleLabel,
      modelId: builder.model.id,
      modelName: builder.model.displayName,
      status: 'done',
      summary: 'Built workspace files',
    });
  }

  if (reviewer) {
    params.onAgentStage({
      stage: 'reviewer',
      family: reviewer.family,
      roleLabel: reviewer.roleLabel,
      modelId: reviewer.model.id,
      modelName: reviewer.model.displayName,
      status: 'done',
      summary: loopRes.previewSessionId
        ? 'Verified localhost:3100 esbuild bundle'
        : 'Reviewed & delivered to Artifact Canvas',
    });
  }

  return {
    fullText: loopRes.fullText,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    providerCostUsd: Number(totalCostUsd.toFixed(6)),
    actualProviderSlug: loopRes.actualProviderSlug ?? activeAgentMember.model.providerSlug,
    actualModelKey: loopRes.actualModelKey ?? activeAgentMember.model.modelKey,
    primaryModel: activeAgentMember.model,
    agentSteps: collectedSteps,
  };
}

const guestStreamSchema = z.object({
  content: z.string().min(1).max(20_000),
  modelId: z.string().min(1).max(120).optional(),
  autoMode: z.boolean().optional(),
  mode: z.enum(['chat', 'writing', 'coding']).default('chat'),
  agentMode: z.enum(['single', 'trio']).optional(),
  capability: z.enum(['auto', 'coding', 'image', 'video']).optional(),
  agentEnabled: z.boolean().optional(),
  webSearchEnabled: z.boolean().optional(),
  reasoningEffort: z.enum(['off', 'low', 'medium', 'high', 'xhigh']).optional(),
  thinkingBudgetTokens: z.number().int().min(1024).max(32768).optional(),
  modeOptions: z.record(z.string(), z.string()).optional(),
  isVoiceMode: z.boolean().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(20_000),
      })
    )
    .max(100)
    .optional(),
});

workspaceRouter.post('/chat/guest-stream', aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;

  const runtime = await getRuntimeConfig();
  if (!runtime.guestChatEnabled || runtime.guestChatLimit <= 0) {
    res.status(401).json({
      code: 'GUEST_LIMIT_REACHED',
      error: 'Guest chat is currently disabled. Please sign in or create a free account to chat.',
      allowed: false,
      used: 0,
      remaining: 0,
      limit: 0,
    });
    return;
  }

  const parsed = guestStreamSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat message.' });
    return;
  }

  const activeGuestLimit = runtime.guestChatLimit ?? GUEST_FREE_CHAT_LIMIT;
  const keys = getGuestTrackingKeys(req);
  const usedBefore = await getGuestChatCount(keys);
  const quotaCheck = evaluateGuestChatQuota(usedBefore, activeGuestLimit);

  if (!quotaCheck.allowed) {
    res.status(401).json({
      code: 'GUEST_LIMIT_REACHED',
      error: `You have used all ${activeGuestLimit} free guest chats. Log in or sign up for free to continue.`,
      ...quotaCheck,
    });
    return;
  }

  const requestedModelId = parsed.data.modelId?.trim();
  const fallbackModelId = runtime.defaultNewUserModelId || 'mdl-or-gpt6-luna';

  const loadModelForGuest = async (id: string) =>
    (await db
      .prepare(
        `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                p.env_key_name, p.is_active as provider_active, p.max_retries
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1`
      )
      .get(id)) as Record<string, unknown> | undefined;

  let modelRow = await loadModelForGuest(requestedModelId || fallbackModelId);
  if (modelRow) {
    const candidate = mapModelRow(modelRow);
    const familyAllowed = isModelVisibleForFamilySettings(
      candidate,
      runtime.providerFamilyVisibility
    );
    if (!familyAllowed) {
      if (requestedModelId) {
        res.status(503).json({
          error:
            'This AI provider is currently disabled by the administrator. Please choose another provider.',
        });
        return;
      }
      modelRow = undefined;
    } else if (!isGuestEligibleModel(candidate)) {
      if (requestedModelId) {
        res.status(403).json({
          error:
            'Guest trial chats are limited to Free-tier chat models. Sign in or upgrade to access this model.',
        });
        return;
      }
      modelRow = undefined;
    }
  }

  if (!modelRow && !requestedModelId) {
    const freeChatRows = await db
      .prepare(
        `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                p.env_key_name, p.is_active as provider_active, p.max_retries
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.is_active = 1 AND p.is_active = 1 AND m.min_plan_tier = 0
         ORDER BY CASE WHEN m.id = 'mdl-or-gpt6-luna' THEN 0 ELSE 1 END, m.display_name ASC`
      )
      .all() as Array<Record<string, unknown>>;
    modelRow = freeChatRows.find((r) => {
      const m = mapModelRow(r);
      return (
        isGuestEligibleModel(m) &&
        isModelVisibleForFamilySettings(m, runtime.providerFamilyVisibility)
      );
    });
  }

  if (!modelRow) {
    res.status(503).json({ error: 'Selected AI model is currently unavailable. Please choose another model.' });
    return;
  }

  const requestedModel = mapModelRow(modelRow);

  let effectiveModelRow = modelRow;
  let model = requestedModel;
  const guestHasExistingCoding = (parsed.data.history ?? []).some(
    (h) => h.role === 'assistant' && /```[a-z0-9_-]+:[^\s]+/i.test(h.content)
  );
  const guestIntent = detectUnifiedChatIntent({
    prompt: parsed.data.content,
    mode: parsed.data.mode,
    capabilityOverride: parsed.data.capability,
    hasExistingCodingArtifacts: guestHasExistingCoding,
  });
  const holdGuestForClarification = needsPreBuildClarification({
    prompt: parsed.data.content,
    mode: parsed.data.mode,
    history: (parsed.data.history ?? []).map((m) => ({ role: m.role, content: m.content })),
    hasExistingCodingArtifacts: guestHasExistingCoding,
  });
  const effectiveGuestMode: 'chat' | 'writing' | 'coding' = holdGuestForClarification
    ? 'chat'
    : guestIntent.kind === 'coding'
      ? 'coding'
      : parsed.data.mode;
  const trioConfig = await getTrioAgentConfig();
  const guestTrioDecision = shouldActivateTrioAgent({
    config: trioConfig,
    requestedAgentMode: parsed.data.agentMode,
    effectiveMode: effectiveGuestMode,
    originalMode: parsed.data.mode,
    prompt: parsed.data.content,
    history: (parsed.data.history ?? []).map((m) => ({ role: m.role, content: m.content })),
    isGuest: true,
    hasExistingCodingArtifacts: guestHasExistingCoding,
  });
  const isGuestTrio = guestTrioDecision.active;
  const guestCandidateRows = isGuestTrio
    ? (await db
        .prepare(
          `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                  p.env_key_name, p.is_active as provider_active, p.max_retries
           FROM ai_models m
           JOIN ai_providers p ON p.id = m.provider_id
           WHERE m.is_active = 1 AND p.is_active = 1`
        )
        .all() as Array<Record<string, unknown>>)
    : [modelRow];

  // Apply explicit Admin-configured Background AI Model for guest Auto / Writing tasks when eligible
  const configuredGuestBgId = runtime.backgroundModelId?.trim();
  if (
    configuredGuestBgId &&
    configuredGuestBgId !== 'auto' &&
    (parsed.data.autoMode || effectiveGuestMode === 'writing')
  ) {
    const bgRow = await db
      .prepare(
        `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                p.env_key_name, p.is_active as provider_active, p.max_retries
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1`
      )
      .get(configuredGuestBgId) as Record<string, unknown> | undefined;
    if (bgRow) {
      const bgCandidate = mapModelRow(bgRow);
      if (
        isGuestEligibleModel(bgCandidate) &&
        validateStudioModelAvailability(bgCandidate, 'chat').valid &&
        isModelVisibleForFamilySettings(bgCandidate, runtime.providerFamilyVisibility)
      ) {
        effectiveModelRow = bgRow;
        model = bgCandidate;
      }
    }
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const startedAt = Date.now();
  const systemInstruction = await composeSystemInstruction(
    effectiveGuestMode,
    parsed.data.modeOptions,
    Boolean(parsed.data.isVoiceMode)
  );
  const historyMessages = (parsed.data.history ?? []).map((m) => ({
    role: m.role,
    content: m.content,
    attachments: [] as AttachmentPayload[],
  }));
  const routerMessages = [
    ...historyMessages,
    { role: 'user' as const, content: parsed.data.content, attachments: [] as AttachmentPayload[] },
  ];

  sendEvent('meta', {
    modelId: model.id,
    modelName: model.displayName,
    used: usedBefore,
    limit: activeGuestLimit,
  });

  try {
    if (guestIntent.kind === 'image' || guestIntent.kind === 'video' || guestIntent.kind === 'file') {
      const signInMsg =
        guestIntent.kind === 'file'
          ? 'Automatic **PDF, Word, Excel, PowerPoint, and File Generation** inside Chat requires a free signed-in account so your files can be previewed and downloaded securely. Click **Sign up for free** or **Log in** at the top right, then ask again right here!'
          : guestIntent.kind === 'image'
          ? 'Inline **Image, Poster & Thumbnail Generation** inside SostaAI Chat requires a free signed-in account so your generated images can be saved and downloaded. Click **Sign up for free** or **Log in** at the top right, then ask again right here!'
          : 'Inline **Video Generation** inside SostaAI Chat requires a signed-in account so your generated videos can be saved to your Library. Click **Sign up for free** or **Log in** at the top right, then ask again right here!';
      sendEvent('chunk', { text: signInMsg });
      const newUsedCount = await incrementGuestChatCount(keys);
      const updatedQuota = evaluateGuestChatQuota(newUsedCount, activeGuestLimit);
      sendEvent('done', {
        assistantMessageId: 'guest-msg-' + crypto.randomUUID(),
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Date.now() - startedAt,
        agentSteps: [],
        ...updatedQuota,
      });
      res.end();
      return;
    }

    const guestAutoWeb =
      effectiveGuestMode !== 'coding' && detectAutoWebResearch(parsed.data.content);
    const guestWebSearchOn =
      typeof parsed.data.webSearchEnabled === 'boolean'
        ? parsed.data.webSearchEnabled
        : guestAutoWeb;
    const guestSupportsNativeGrounding =
      model.providerSlug === 'google' ||
      model.providerSlug === 'openrouter' ||
      model.providerSlug === 'anthropic';
    const guestUseNativeGrounding = Boolean(
      guestWebSearchOn &&
        guestSupportsNativeGrounding &&
        !parsed.data.agentEnabled &&
        effectiveGuestMode === 'chat'
    );
    const guestAgentActive =
      effectiveGuestMode === 'coding'
        ? parsed.data.agentEnabled !== false
        : guestUseNativeGrounding
          ? false
          : Boolean(parsed.data.agentEnabled || guestWebSearchOn);
    const guestWebTools = Boolean(
      guestWebSearchOn || parsed.data.agentEnabled || effectiveGuestMode === 'coding'
    );

    const guestFullMaxOutput = Math.max(
      1024,
      Math.floor(Number(effectiveModelRow.max_output_tokens ?? model.maxOutputTokens ?? 8192) || 8192)
    );

    let result: {
      fullText: string;
      inputTokens: number;
      outputTokens: number;
      providerCostUsd?: number;
      agentSteps?: AgentStepEvent[];
      reasoningText?: string;
      groundingSources?: Array<{ title?: string; url: string }>;
    };

    const guestPriorAssistantContents = (parsed.data.history ?? [])
      .filter((h) => h.role === 'assistant')
      .map((h) => h.content);
    const guestVisualBrowserCfg = await getVisualBrowserConfig();
    const guestVisualBrowserEnabled =
      effectiveGuestMode === 'coding' &&
      guestVisualBrowserCfg.enabled &&
      guestVisualBrowserCfg.allowGuests;

    if (isGuestTrio) {
      const allGuestActive = guestCandidateRows.map((r) => ({ row: r, model: mapModelRow(r) }));
      const guestRowMap = new Map(allGuestActive.map((c) => [c.model.id, c.row]));
      guestRowMap.set(model.id, effectiveModelRow);
      const trioMembers = selectCodingAgentTrio({
        candidateModels: allGuestActive.map((c) => c.model),
        fallbackModel: model,
        isGuest: true,
        trioConfig,
        enabledStages: guestTrioDecision.enabledStages,
      });
      result = await runCodingAgentTrioPipeline({
        trioMembers,
        rowByModelId: guestRowMap,
        messages: routerMessages,
        priorAssistantContents: guestPriorAssistantContents,
        userPrompt: parsed.data.content,
        systemInstruction,
        maxOutputTokens: guestFullMaxOutput,
        enableWebTools: guestWebTools,
        enableVisualBrowser: guestVisualBrowserEnabled,
        maxVisualChecks: guestVisualBrowserCfg.maxChecksPerTurn,
        signal: abortController.signal,
        onAgentStage: (ev) => sendEvent('agent', ev),
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onWorkspaceSync: (ws) => sendEvent('workspace', ws),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
    } else if (effectiveGuestMode === 'writing') {
      const writingRes = await runWritingAgentPipeline({
        model,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        historyMessages: routerMessages,
        userPrompt: parsed.data.content,
        baseSystemInstruction: systemInstruction,
        maxOutputTokens: guestFullMaxOutput,
        enableWebTools: guestWebTools,
        signal: abortController.signal,
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      result = {
        ...writingRes,
        agentSteps: writingRes.steps,
      };
    } else if (guestAgentActive) {
      const guestAgentReasoning = resolveSmartReasoningEffort({
        prompt: parsed.data.content,
        mode: effectiveGuestMode,
        requestedEffort: parsed.data.reasoningEffort,
        hasAttachments: false,
        isVoiceMode: parsed.data.isVoiceMode,
      });
      const agentRes = await runAgenticLoop({
        mode: effectiveGuestMode,
        model,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        historyMessages: routerMessages,
        priorAssistantContents: guestPriorAssistantContents,
        userPrompt: parsed.data.content,
        baseSystemInstruction: systemInstruction,
        maxOutputTokens: guestFullMaxOutput,
        maxContextTokens: model.maxInputTokens || 128000,
        reasoningEffort: guestAgentReasoning,
        thinkingBudgetTokens: parsed.data.thinkingBudgetTokens,
        enableWebTools: guestWebTools,
        enableVisualBrowser: guestVisualBrowserEnabled,
        maxVisualChecks: guestVisualBrowserCfg.maxChecksPerTurn,
        signal: abortController.signal,
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onWorkspaceSync: (ws) => sendEvent('workspace', ws),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      result = {
        ...agentRes,
        agentSteps: agentRes.steps,
      };
    } else {
      const guestReasoning = resolveSmartReasoningEffort({
        prompt: parsed.data.content,
        mode: parsed.data.mode,
        requestedEffort: parsed.data.reasoningEffort,
        hasAttachments: false,
        isVoiceMode: parsed.data.isVoiceMode,
      });
      result = await routeStreamingCompletion({
        providerSlug: model.providerSlug,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        modelKey: model.modelKey,
        messages: routerMessages,
        systemInstruction,
        maxOutputTokens: guestFullMaxOutput,
        maxContextTokens: model.maxInputTokens || 128000,
        reasoningEffort: guestReasoning,
        thinkingBudgetTokens: parsed.data.thinkingBudgetTokens,
        enableWebGrounding: guestWebSearchOn,
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        signal: abortController.signal,
        onChunk: (delta) => {
          sendEvent('chunk', { text: delta });
        },
        onReasoningChunk: (delta) => {
          sendEvent('reasoning', { text: delta });
        },
        onGroundingSources: (sources) => {
          sendEvent('grounding', { sources });
        },
      });
    }

    const newUsedCount = await incrementGuestChatCount(keys);
    const updatedQuota = evaluateGuestChatQuota(newUsedCount, activeGuestLimit);

    sendEvent('done', {
      assistantMessageId: 'guest-msg-' + crypto.randomUUID(),
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: Date.now() - startedAt,
      agentSteps: result.agentSteps ?? [],
      reasoningText: result.reasoningText || undefined,
      groundingSources:
        result.groundingSources && result.groundingSources.length > 0
          ? result.groundingSources
          : undefined,
      ...updatedQuota,
    });
    res.end();
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'AI generation failed.';
    console.error('[Guest Stream Error]', rawMessage.slice(0, 500));
    const safeMessage = /disabled by the administrator|free guest chats/i.test(rawMessage)
      ? rawMessage
      : parseFriendlyProviderError(rawMessage, 'chat');
    sendEvent('error', { error: safeMessage });
    res.end();
  }
});

// Authenticated Models list with plan eligibility
workspaceRouter.get('/models', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const planRow = await db
    .prepare('SELECT * FROM subscription_plans WHERE id = ?')
    .get(req.authUser!.plan_id) as Record<string, unknown> | undefined;
  const plan = planRow ? mapPlanRow(planRow) : undefined;
  const runtime = await getRuntimeConfig();

  const modelRows = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
       ORDER BY m.min_plan_tier ASC, p.name ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const isAdmin = req.authUser?.role === 'admin';
  const visibleModels = modelRows
    .map((r) => {
      const m = mapModelRow(r, plan);
      if (isAdmin && m.isActive) {
        m.accessibleOnCurrentPlan = true;
      }
      return m;
    })
    .filter(
      (m) =>
        isModelVisibleForFamilySettings(m, runtime.providerFamilyVisibility) &&
        m.providerSlug === 'openrouter'
    );

  res.json({ models: visibleModels });
});

// Projects CRUD
workspaceRouter.get('/projects', requireAuth, async (req, res) => {
  const rows = await db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id) as conversation_count
       FROM projects p
       WHERE p.user_id = ?
       ORDER BY p.updated_at DESC`
    )
    .all(req.authUser!.id) as Array<Record<string, unknown>>;

  res.json({
    projects: rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      name: String(r.name),
      conversationCount: Number(r.conversation_count ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

const createProjectSchema = z.object({
  name: z.string().min(1).max(80),
});

workspaceRouter.post('/projects', requireAuth, async (req, res) => {
  const parsed = createProjectSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Project name must be between 1 and 80 characters.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const id = 'proj-' + crypto.randomUUID();
  const name = parsed.data.name.trim();

  await db.prepare(`
    INSERT INTO projects (id, user_id, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, req.authUser!.id, name, nowIso, nowIso);

  res.status(201).json({
    project: {
      id,
      userId: req.authUser!.id,
      name,
      conversationCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  });
});

workspaceRouter.delete('/projects/:id', requireAuth, async (req, res) => {
  const existing = await db
    .prepare('SELECT user_id FROM projects WHERE id = ?')
    .get(req.params.id) as { user_id: string } | undefined;

  if (existing && existing.user_id !== req.authUser!.id) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const result = await db
    .prepare('DELETE FROM projects WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.authUser!.id);
  res.json({ ok: true, deleted: result.changes > 0 });
});

// Conversations CRUD
workspaceRouter.get('/conversations', requireAuth, async (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const savedOnly = req.query.saved === '1';
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

  let sql = `
    SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) as message_count
    FROM conversations c
    WHERE c.user_id = ?
  `;
  const params: unknown[] = [req.authUser!.id];

  if (savedOnly) {
    sql += ' AND c.is_saved = 1';
  }
  if (projectId) {
    sql += ' AND c.project_id = ?';
    params.push(projectId);
  }
  if (search) {
    sql += ' AND c.title ILIKE ?';
    params.push(`%${search}%`);
  }
  sql += ' ORDER BY c.is_pinned DESC, c.updated_at DESC LIMIT 100';

  const rows = await db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  const conversations: Conversation[] = rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    mode: String(r.mode) as Conversation['mode'],
    modelId: String(r.model_id),
    isSaved: Boolean(r.is_saved),
    isPinned: Boolean(r.is_pinned),
    projectId: r.project_id ? String(r.project_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    messageCount: Number(r.message_count ?? 0),
  }));
  res.json({ conversations });
});

const createConversationSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  mode: z.enum(['chat', 'writing', 'coding', 'file']).default('chat'),
  modelId: z.string().min(1).max(100).optional(),
  projectId: z.string().min(1).max(100).nullable().optional(),
});

workspaceRouter.post('/conversations', requireAuth, async (req, res) => {
  const parsed = createConversationSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation parameters.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const id = 'conv-' + crypto.randomUUID();
  const title = parsed.data.title?.trim() || 'New Conversation';
  const modelId = parsed.data.modelId || req.authUser!.default_model_id || 'mdl-or-gpt6-luna';
  const projectId = parsed.data.projectId ?? null;
  if (projectId) {
    const ownedProject = await db
      .prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?')
      .get(projectId, req.authUser!.id);
    if (!ownedProject) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }
  }

  await db.prepare(`
    INSERT INTO conversations (id, user_id, title, mode, model_id, is_saved, is_pinned, project_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
  `).run(id, req.authUser!.id, title, parsed.data.mode, modelId, projectId, nowIso, nowIso);

  res.status(201).json({
    conversation: {
      id,
      userId: req.authUser!.id,
      title,
      mode: parsed.data.mode,
      modelId,
      isSaved: false,
      isPinned: false,
      projectId,
      createdAt: nowIso,
      updatedAt: nowIso,
      messageCount: 0,
    },
  });
});

workspaceRouter.get('/conversations/:id', requireAuth, async (req, res) => {
  const conv = await db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.authUser!.id) as Record<string, unknown> | undefined;

  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const msgRows = await db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(req.params.id) as Array<Record<string, unknown>>;

  const messages: ChatMessage[] = msgRows.map((m) => ({
    id: String(m.id),
    conversationId: String(m.conversation_id),
    role: String(m.role) as ChatMessage['role'],
    content: String(m.content),
    modelId: m.model_id ? String(m.model_id) : null,
    attachments: JSON.parse(String(m.attachments_json || '[]')),
    inputTokens: Number(m.input_tokens),
    outputTokens: Number(m.output_tokens),
    creditsCharged: Number(m.credits_charged),
    feedback:
      m.feedback === 'like' || m.feedback === 'dislike' ? (m.feedback as 'like' | 'dislike') : null,
    agentSteps: (() => {
      try {
        const parsedSteps = JSON.parse(String(m.agent_steps_json || '[]'));
        return Array.isArray(parsedSteps) ? parsedSteps : [];
      } catch {
        return [];
      }
    })(),
    generatedMedia: (() => {
      try {
        const parsedMedia = JSON.parse(String(m.generated_media_json || '[]'));
        return Array.isArray(parsedMedia) ? parsedMedia : [];
      } catch {
        return [];
      }
    })(),
    reasoningText: m.reasoning_text ? String(m.reasoning_text) : undefined,
    groundingSources: (() => {
      try {
        const parsedSources = JSON.parse(String(m.grounding_sources_json || '[]'));
        return Array.isArray(parsedSources) && parsedSources.length > 0 ? parsedSources : undefined;
      } catch {
        return undefined;
      }
    })(),
    createdAt: String(m.created_at),
  }));

  res.json({
    conversation: {
      id: String(conv.id),
      userId: String(conv.user_id),
      title: String(conv.title),
      mode: String(conv.mode),
      modelId: String(conv.model_id),
      isSaved: Boolean(conv.is_saved),
      isPinned: Boolean(conv.is_pinned),
      projectId: conv.project_id ? String(conv.project_id) : null,
      createdAt: String(conv.created_at),
      updatedAt: String(conv.updated_at),
    },
    messages,
  });
});

const patchConversationSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  isSaved: z.boolean().optional(),
  isPinned: z.boolean().optional(),
  projectId: z.string().min(1).max(100).nullable().optional(),
  modelId: z.string().min(1).max(100).optional(),
});

workspaceRouter.patch('/conversations/:id', requireAuth, async (req, res) => {
  const parsed = patchConversationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation update.' });
    return;
  }

  const existing = await db
    .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.authUser!.id);
  if (!existing) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (parsed.data.title !== undefined) {
    await db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.title.trim(),
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.isSaved !== undefined) {
    await db.prepare('UPDATE conversations SET is_saved = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.isSaved ? 1 : 0,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.isPinned !== undefined) {
    await db.prepare('UPDATE conversations SET is_pinned = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.isPinned ? 1 : 0,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.projectId !== undefined && parsed.data.projectId !== null) {
    const ownedProject = await db
      .prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?')
      .get(parsed.data.projectId, req.authUser!.id);
    if (!ownedProject) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }
  }
  if (parsed.data.modelId !== undefined) {
    const validModel = await db
      .prepare('SELECT id FROM ai_models WHERE id = ? AND is_active = 1')
      .get(parsed.data.modelId);
    if (!validModel) {
      res.status(400).json({ error: 'Selected AI model is unavailable.' });
      return;
    }
  }

  if (parsed.data.projectId !== undefined) {
    await db.prepare('UPDATE conversations SET project_id = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.projectId,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.modelId !== undefined) {
    await db.prepare('UPDATE conversations SET model_id = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.modelId,
      nowIso,
      req.params.id
    );
  }

  const updated = await db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(req.params.id) as Record<string, unknown>;
  res.json({
    conversation: {
      id: String(updated.id),
      userId: String(updated.user_id),
      title: String(updated.title),
      mode: String(updated.mode),
      modelId: String(updated.model_id),
      isSaved: Boolean(updated.is_saved),
      isPinned: Boolean(updated.is_pinned),
      projectId: updated.project_id ? String(updated.project_id) : null,
      createdAt: String(updated.created_at),
      updatedAt: String(updated.updated_at),
    },
  });
});

workspaceRouter.delete('/conversations/:id', requireAuth, async (req, res) => {
  const existing = await db
    .prepare('SELECT user_id FROM conversations WHERE id = ?')
    .get(req.params.id) as { user_id: string } | undefined;

  if (existing && existing.user_id !== req.authUser!.id) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  let deleted = false;
  if (existing) {
    deleted = await db.transaction(async (tx) => {
      await tx.prepare('DELETE FROM messages WHERE conversation_id = ?').run(req.params.id);
      await tx.prepare('DELETE FROM workspace_files WHERE conversation_id = ?').run(req.params.id);
      const result = await tx
        .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
        .run(req.params.id, req.authUser!.id);
      return result.changes > 0;
    });
  }

  res.json({ ok: true, deleted });
});

const messageFeedbackSchema = z.object({
  feedback: z.enum(['like', 'dislike']).nullable(),
});

workspaceRouter.post('/messages/:id/feedback', requireAuth, async (req, res) => {
  const parsed = messageFeedbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid feedback payload.' });
    return;
  }

  const owned = await db
    .prepare(
      `SELECT m.id
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = ? AND c.user_id = ? AND m.role = 'assistant'`
    )
    .get(req.params.id, req.authUser!.id) as { id: string } | undefined;

  if (!owned) {
    res.status(404).json({ error: 'Assistant message not found.' });
    return;
  }

  await db.prepare('UPDATE messages SET feedback = ? WHERE id = ?').run(
    parsed.data.feedback,
    req.params.id
  );
  res.json({ ok: true, feedback: parsed.data.feedback });
});

// Streaming Multi-Model Chat Route (SSE)
const streamChatSchema = z.object({
  conversationId: z.string().min(1).optional(),
  projectId: z.string().min(1).max(100).nullable().optional(),
  modelId: z.string().min(1),
  autoMode: z.boolean().optional(),
  mode: z.enum(['chat', 'writing', 'coding', 'file']).default('chat'),
  agentMode: z.enum(['single', 'trio']).optional(),
  capability: z.enum(['auto', 'coding', 'image', 'video']).optional(),
  agentEnabled: z.boolean().optional(),
  webSearchEnabled: z.boolean().optional(),
  mcpServerIds: z.array(z.string().min(1).max(80)).max(8).optional(),
  skillIds: z.array(z.string().min(1).max(128)).max(MAX_ACTIVE_SKILLS_PER_CHAT).optional(),
  content: z.string().min(1).max(120_000),
  modeOptions: z.record(z.string(), z.string()).optional(),
  attachments: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().max(255),
        mimeType: z.string().max(120),
        sizeBytes: z.number().int().nonnegative(),
        kind: z.enum(['image', 'text', 'pdf', 'audio']),
        dataBase64: z.string().optional(),
        textContent: z.string().optional(),
      })
    )
    .max(5)
    .optional(),
  reasoningEffort: z.enum(['off', 'low', 'medium', 'high', 'xhigh']).optional(),
  thinkingBudgetTokens: z.number().int().min(1024).max(32768).optional(),
  structuredOutput: z
    .object({
      name: z.string().min(1).max(64),
      description: z.string().max(300).optional(),
      schema: z.record(z.string(), z.unknown()),
      strict: z.boolean().optional(),
    })
    .optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
  replaceFromMessageId: z.string().optional(),
  regenerate: z.boolean().optional(),
  isVoiceMode: z.boolean().optional(),
});

workspaceRouter.post('/chat/stream', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;

  const parsed = streamChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat request.' });
    return;
  }

  const userId = req.authUser!.id;
  await refreshUserBillingCycleIfDue(userId);

  const userRow = await db
    .prepare('SELECT id, credits_balance, plan_id FROM users WHERE id = ?')
    .get(userId) as { id: string; credits_balance: number; plan_id: string } | undefined;
  const planRow = await db
    .prepare('SELECT * FROM subscription_plans WHERE id = ?')
    .get(userRow?.plan_id) as Record<string, unknown> | undefined;

  if (!userRow || !planRow) {
    res.status(404).json({ error: 'Account or subscription plan not found.' });
    return;
  }
  const plan = mapPlanRow(planRow);

  // Validate attachments against admin kill-switch & plan file size limits
  const attachments: AttachmentPayload[] = parsed.data.attachments ?? [];
  if (attachments.length > 0) {
    if (!(await getRuntimeConfig()).fileUploadEnabled && req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'File uploads are currently disabled by the administrator.' });
      return;
    }
    const attCheck = validateAttachmentLimits(attachments, plan.maxFileSizeMb);
    if (!attCheck.valid) {
      res.status(400).json({ error: attCheck.error });
      return;
    }
  }

  // Load model + provider
  const modelRow = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
              p.env_key_name, p.is_active as provider_active, p.max_retries
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.id = ?`
    )
    .get(parsed.data.modelId) as Record<string, unknown> | undefined;

  if (!modelRow) {
    res.status(404).json({ error: 'Selected AI model not found.' });
    return;
  }

  const model = mapModelRow(modelRow, plan);
  const runtimeCfg = await getRuntimeConfig();
  if (!isModelVisibleForFamilySettings(model, runtimeCfg.providerFamilyVisibility)) {
    res.status(503).json({
      error:
        'This AI provider is currently disabled by the administrator. Please choose another provider.',
    });
    return;
  }
  const availability = validateStudioModelAvailability(model, 'chat');
  if (!availability.valid) {
    res.status(availability.status ?? 503).json({ error: availability.error });
    return;
  }

  if (req.authUser?.role !== 'admin') {
    const access = canAccessModel(plan, model);
    if (!access.allowed) {
      res.status(403).json({ error: access.reason });
      return;
    }
  }

  // Validate conversation and project ownership BEFORE reserving credits so invalid requests never lose credits
  let conversationId = parsed.data.conversationId;
  if (conversationId) {
    const ownConv = await db
      .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, userId);
    if (!ownConv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
  } else if (parsed.data.projectId) {
    const ownedProject = await db
      .prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?')
      .get(parsed.data.projectId, userId);
    if (!ownedProject) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }
  }

  // Enforce 3-layer Daily + Weekly + Fair-Use Chat Quota before creating conversation/messages
  const chatQuotaTier = classifyChatModelQuotaTier(model.minPlanTier);
  const chatQuotaCheck = await checkUserQuotaBeforeAction({
    userId,
    action: 'chat',
    chatTier: chatQuotaTier,
  });
  if (!chatQuotaCheck.allowed) {
    res.status(429).json({
      code: chatQuotaCheck.code,
      resetsAt: chatQuotaCheck.resetsAt,
      error: chatQuotaCheck.error || `Quota limit reached for your ${plan.name} plan.`,
    });
    return;
  }

  const minRequiredCredits = 0;
  const idempotencyKey = parsed.data.idempotencyKey || `chat:${crypto.randomUUID()}`;
  const reservationKey = `reserve:${idempotencyKey}`;

  // Ensure or create conversation
  const nowIso = new Date().toISOString();
  if (conversationId) {
    await db.prepare('UPDATE conversations SET model_id = ?, updated_at = ? WHERE id = ?').run(
      model.id,
      nowIso,
      conversationId
    );
  } else {
    conversationId = 'conv-' + crypto.randomUUID();
    const autoTitle = parsed.data.content.replace(/\s+/g, ' ').trim().slice(0, 62) || 'New Conversation';
    await db.prepare(`
      INSERT INTO conversations (id, user_id, title, mode, model_id, is_saved, is_pinned, project_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
    `).run(
      conversationId,
      userId,
      autoTitle,
      parsed.data.mode,
      model.id,
      parsed.data.projectId ?? null,
      nowIso,
      nowIso
    );
  }

  // Handle edit-previous-message or regenerate
  if (parsed.data.replaceFromMessageId) {
    const targetMsg = await db
      .prepare('SELECT created_at FROM messages WHERE id = ? AND conversation_id = ?')
      .get(parsed.data.replaceFromMessageId, conversationId) as { created_at: string } | undefined;
    if (targetMsg) {
      await db.prepare('DELETE FROM messages WHERE conversation_id = ? AND created_at >= ?').run(
        conversationId,
        targetMsg.created_at
      );
    }
  } else if (parsed.data.regenerate) {
    const lastAssistant = await db
      .prepare(
        "SELECT id FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1"
      )
      .get(conversationId) as { id: string } | undefined;
    if (lastAssistant) {
      await db.prepare('DELETE FROM messages WHERE id = ?').run(lastAssistant.id);
    }
  }

  // Persist user message (unless regenerating the last assistant response)
  let userMessageId: string | null = null;
  if (!parsed.data.regenerate) {
    userMessageId = 'msg-' + crypto.randomUUID();
    const estInput = estimateTokenCount(parsed.data.content);
    await db.prepare(`
      INSERT INTO messages (
        id, conversation_id, role, content, model_id, attachments_json,
        input_tokens, output_tokens, credits_charged, created_at
      ) VALUES (?, ?, 'user', ?, ?, ?, ?, 0, 0, ?)
    `).run(
      userMessageId,
      conversationId,
      parsed.data.content,
      model.id,
      JSON.stringify(
        attachments.map((a) => ({
          ...a,
          // Keep full textContent bounded in DB storage; images capped
          textContent: a.textContent?.slice(0, 32000),
          dataBase64: a.kind === 'image' ? a.dataBase64 : undefined,
        }))
      ),
      estInput,
      nowIso
    );
  }

  // Load full un-trimmed conversation history for the selected AI model
  const historyRows = await db
    .prepare('SELECT role, content, attachments_json FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(conversationId) as Array<{ role: 'user' | 'assistant' | 'system'; content: string; attachments_json: string }>;

  let effectiveModelRow = modelRow;
  let effectiveModel = model;

  const hasWorkspaceDbFiles = Boolean(
    await db.prepare('SELECT 1 FROM workspace_files WHERE conversation_id = ? LIMIT 1').get(conversationId)
  );
  const hasCodingHistory =
    hasWorkspaceDbFiles ||
    historyRows.some((m) => m.role === 'assistant' && /```[a-z0-9_-]+:[^\s]+/i.test(m.content));
  const authIntent = detectUnifiedChatIntent({
    prompt: parsed.data.content,
    mode: parsed.data.mode,
    capabilityOverride: parsed.data.capability,
    hasExistingCodingArtifacts: hasCodingHistory,
  });
  const holdAuthForClarification = needsPreBuildClarification({
    prompt: parsed.data.content,
    mode: parsed.data.mode,
    history: historyRows.map((m) => ({ role: m.role, content: m.content })),
    hasExistingCodingArtifacts: hasCodingHistory,
  });
  const effectiveAuthMode = holdAuthForClarification
    ? 'chat'
    : authIntent.kind === 'coding'
      ? 'coding'
      : parsed.data.mode;
  const authTrioConfig = await getTrioAgentConfig();
  const authTrioDecision = shouldActivateTrioAgent({
    config: authTrioConfig,
    requestedAgentMode: parsed.data.agentMode,
    effectiveMode: effectiveAuthMode,
    originalMode: parsed.data.mode,
    prompt: parsed.data.content,
    history: historyRows.map((m) => ({ role: m.role, content: m.content })),
    isGuest: false,
    plan,
    hasExistingCodingArtifacts: hasCodingHistory,
  });
  let isAuthTrio = authTrioDecision.active;
  if (isAuthTrio) {
    const trioQuotaCheck = await checkUserQuotaBeforeAction({
      userId,
      action: 'trio',
    });
    if (!trioQuotaCheck.allowed) {
      if (parsed.data.agentMode === 'trio') {
        res.status(429).json({
          code: trioQuotaCheck.code,
          resetsAt: trioQuotaCheck.resetsAt,
          error: trioQuotaCheck.error || `Trio Agent quota reached for your ${plan.name} plan.`,
        });
        return;
      }
      // Graceful fallback to built-in single agent when auto-detected Trio quota is exhausted
      isAuthTrio = false;
    }
  }
  const candidateModelRows = isAuthTrio
    ? (await db
        .prepare(
          `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                  p.env_key_name, p.is_active as provider_active, p.max_retries
           FROM ai_models m
           JOIN ai_providers p ON p.id = m.provider_id
           WHERE m.is_active = 1 AND p.is_active = 1`
        )
        .all() as Array<Record<string, unknown>>)
    : [modelRow];

  // Apply explicit Admin-configured Background AI Model for Auto mode & Background Agent tasks
  const configuredBgId = runtimeCfg.backgroundModelId?.trim();
  if (
    configuredBgId &&
    configuredBgId !== 'auto' &&
    (parsed.data.autoMode || effectiveAuthMode === 'writing')
  ) {
    const bgRow = await db
      .prepare(
        `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url,
                p.env_key_name, p.is_active as provider_active, p.max_retries
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1`
      )
      .get(configuredBgId) as Record<string, unknown> | undefined;
    if (bgRow) {
      const bgCandidate = mapModelRow(bgRow, plan);
      const bgAccess = canAccessModel(plan, bgCandidate);
      const bgAvail = validateStudioModelAvailability(bgCandidate, 'chat');
      const bgFamilyOk = isModelVisibleForFamilySettings(
        bgCandidate,
        runtimeCfg.providerFamilyVisibility
      );
      if (bgAvail.valid && bgFamilyOk && (bgAccess.allowed || req.authUser?.role === 'admin')) {
        effectiveModelRow = bgRow;
        effectiveModel = bgCandidate;
      }
    }
  }

  const rawRouterMessages = historyRows.map((m, idx) => ({
    role: m.role,
    content:
      idx === historyRows.length - 1 && m.role === 'user'
        ? normalizeBanglishPrompt(m.content)
        : m.content,
    attachments: JSON.parse(m.attachments_json || '[]') as AttachmentPayload[],
  }));

  const userPrefs = await getUserCustomInstructions(userId);
  const shouldCompactContext = userPrefs.autoCompactionEnabled || rawRouterMessages.length > 16;
  const compacted = shouldCompactContext
    ? compactMessagesIfNeeded(rawRouterMessages, effectiveModel.maxInputTokens || 128000)
    : { messages: rawRouterMessages, wasCompacted: false };
  const routerMessages = compacted.messages;

  if (!parsed.data.regenerate) {
    try {
      extractAndSaveMemoriesFromTurn(userId, parsed.data.content, conversationId);
      await learnFromUserActivity({
        userId,
        mode: effectiveAuthMode,
        prompt: parsed.data.content,
      });
    } catch {
      // Non-fatal memory extraction failure
    }
  }

  // Set up SSE headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const startedAt = Date.now();
  const baseSystemInstruction = await composeSystemInstruction(
    effectiveAuthMode,
    parsed.data.modeOptions,
    Boolean(parsed.data.isVoiceMode)
  );
  const activeSkills =
    parsed.data.skillIds && parsed.data.skillIds.length > 0
      ? await loadOwnedActiveSkillsByIds(userId, parsed.data.skillIds)
      : [];
  const skillsSystemBlock = formatActiveSkillsSystemBlock(activeSkills);
  const memoryBlock = await buildUnifiedUserBrainPrompt(userId, effectiveAuthMode);
  const convRowForProject = await db
    .prepare('SELECT project_id FROM conversations WHERE id = ?')
    .get(conversationId) as { project_id: string | null } | undefined;
  let knowledgeRagBlock = '';
  if (convRowForProject?.project_id) {
    // Auto-index attached text/PDF documents into Project RAG in the background
    for (const att of attachments) {
      if (att.textContent && att.textContent.trim().length > 80) {
        try {
          const doc = await ingestProjectKnowledgeDoc({
            userId,
            projectId: convRowForProject.project_id,
            fileName: att.name,
            mimeType: att.mimeType,
            content: att.textContent,
          });
          void embedProjectKnowledgeDocAsync(doc.id).catch(() => {});
        } catch {
          // Non-fatal auto-RAG ingestion error
        }
      }
    }
    const ragHits = await searchProjectKnowledgeChunksHybrid({
      userId,
      projectId: convRowForProject.project_id,
      query: parsed.data.content,
      topK: 5,
    });
    if (ragHits.length > 0) {
      knowledgeRagBlock =
        'Relevant Project Knowledge Base Excerpts (cite file name when using):\n' +
        ragHits
          .map((h) => `[File: ${h.fileName} #${h.chunkIndex + 1}]\n${h.content}`)
          .join('\n\n---\n\n');
    }
  }

  const systemInstruction = [baseSystemInstruction, skillsSystemBlock, memoryBlock, knowledgeRagBlock]
    .filter(Boolean)
    .join('\n\n');

  sendEvent('meta', {
    conversationId,
    userMessageId,
    modelId: effectiveModel.id,
    modelName: effectiveModel.displayName,
  });

  try {
    // Background Hybrid File & Image Generation directly inside Main Chat (Admin-controlled)
    const fileStudioCfg = await getFileStudioConfig();
    const isAdminUser = req.authUser?.role === 'admin';
    const isBanglaOrBanglishPrompt =
      /[\u0980-\u09FF]|\b(?:amk|amar|kore\s*dau|kore\s*dao|banau|banao|baniye|er\s*jonno|posno|proshno|tmi|tumi|chai|lagbe|dorkar|chobi|postar|thambnail)\b/i.test(
        parsed.data.content
      );

    if (authIntent.kind === 'file' && (fileStudioCfg.enabled || isAdminUser)) {
      const planAllowed = isPlanAllowedForFileStudio(
        plan.slug,
        fileStudioCfg.allowedPlanSlugs,
        isAdminUser
      );
      if (!planAllowed) {
        const upgradeNote = isBanglaOrBanglishPrompt
          ? `আপনার বর্তমান **${plan.name}** প্ল্যানে অটোমেটিক ফাইল জেনারেশন চালু নেই। PDF, Word, Excel, PowerPoint ও অন্যান্য ফাইল তৈরি করতে অনুগ্রহ করে আপনার প্ল্যান আপগ্রেড করুন।`
          : `Automatic file generation is not included on your current **${plan.name}** plan. Please upgrade your subscription to generate downloadable PDF, Word, Excel, and other files directly in chat.`;
        sendEvent('chunk', { text: upgradeNote });
        const completedIso = new Date().toISOString();
        const assistantMsgId = 'msg-' + crypto.randomUUID();
        await db.prepare(`
          INSERT INTO messages (
            id, conversation_id, role, content, model_id, attachments_json,
            input_tokens, output_tokens, credits_charged, agent_steps_json, generated_media_json, created_at
          ) VALUES (?, ?, 'assistant', ?, ?, '[]', 0, 0, 0, '[]', '[]', ?)
        `).run(assistantMsgId, conversationId, upgradeNote, effectiveModel.id, completedIso);
        await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(completedIso, conversationId);
        sendEvent('done', {
          conversationId,
          assistantMessageId: assistantMsgId,
          inputTokens: 0,
          outputTokens: 0,
          creditsUsed: 0,
          quotaStatus: await getUserQuotaStatus(userId),
          latencyMs: Date.now() - startedAt,
          agentSteps: [],
        });
        res.end();
        return;
      }

      const candidateFormats: FileStudioFormat[] = [
        authIntent.fileFormat || 'pdf',
        ...(authIntent.secondaryFileFormats || []),
      ];
      const chosenFormat = candidateFormats.find(
        (fmt) => isAdminUser || fileStudioCfg.enabledFormats.includes(fmt)
      );

      if (chosenFormat) {
        if (!isAdminUser && fileStudioCfg.maxDailyGenerations > 0) {
          const usedToday = await countUserFileStudioItemsToday(userId);
          if (usedToday >= fileStudioCfg.maxDailyGenerations) {
            throw new Error(
              isBanglaOrBanglishPrompt
                ? `আজকের সর্বোচ্চ ${fileStudioCfg.maxDailyGenerations}টি ফাইল/ইমেজ তৈরির লিমিট শেষ হয়ে গেছে। আগামীকাল আবার চেষ্টা করুন।`
                : `Daily limit of ${fileStudioCfg.maxDailyGenerations} generated files/images reached. Please try again tomorrow.`
            );
          }
        }

        const fileCreditCost = isAdminUser
          ? 0
          : chosenFormat === 'svg'
          ? fileStudioCfg.imageCreditCost
          : fileStudioCfg.fileCreditCost;
        let updatedBalance: number | undefined;
        let deductedFileCredits = false;

        if (fileCreditCost > 0) {
          const userRow = await db
            .prepare('SELECT credits_balance FROM users WHERE id = ?')
            .get(userId) as { credits_balance: number } | undefined;
          const currentBal = Number(userRow?.credits_balance ?? 0);
          if (currentBal < fileCreditCost) {
            throw new Error(
              `Insufficient credits. Creating this ${chosenFormat.toUpperCase()} file requires ${fileCreditCost} credit${fileCreditCost === 1 ? '' : 's'}.`
            );
          }
          await db.prepare('UPDATE users SET credits_balance = credits_balance - ?, updated_at = ? WHERE id = ?').run(
            fileCreditCost,
            new Date().toISOString(),
            userId
          );
          updatedBalance = currentBal - fileCreditCost;
          deductedFileCredits = true;
        }

        const stepList: AgentStepEvent[] = [];
        const pushFileStep = (ev: AgentStepEvent) => {
          const idx = stepList.findIndex((s) => s.id === ev.id);
          if (idx === -1) stepList.push(ev);
          else stepList[idx] = ev;
          sendEvent('agent_step', ev);
        };

        const planStepId = `step-file-plan-${crypto.randomUUID().slice(0, 6)}`;
        pushFileStep({
          id: planStepId,
          iteration: 0,
          kind: 'plan',
          title: `Preparing ${chosenFormat.toUpperCase()} document`,
          detail: chosenFormat.toUpperCase(),
          status: 'done',
        });

        const buildStepId = `step-file-build-${crypto.randomUUID().slice(0, 6)}`;
        const buildStartedAt = Date.now();
        pushFileStep({
          id: buildStepId,
          iteration: 1,
          kind: 'tool',
          title: `Generating & packaging .${chosenFormat} file`,
          status: 'running',
        });

        try {
          const safeAr = (['1:1', '16:9', '9:16', '4:3', '3:4'].includes(authIntent.imageAspectRatio)
            ? authIntent.imageAspectRatio
            : '1:1') as '1:1' | '16:9' | '9:16' | '4:3' | '3:4';

          const preferredStudioModel = {
            id:
              parsed.data.autoMode && fileStudioCfg.modelId !== 'auto'
                ? fileStudioCfg.modelId
                : effectiveModel.id,
            modelKey: effectiveModel.modelKey,
            providerSlug: effectiveModel.providerSlug,
            displayName: effectiveModel.displayName,
            capabilities: effectiveModel.capabilities,
            maxOutputTokens: effectiveModel.maxOutputTokens,
          };

          const normalizedFilePrompt = normalizeBanglishPrompt(parsed.data.content);
          const generatedItem = await generateFileStudioAsset({
            userId,
            prompt: normalizedFilePrompt,
            format: chosenFormat,
            aspectRatio: safeAr,
            imageStyle: authIntent.imageStyle || 'auto',
            config: fileStudioCfg,
            preferredModelId: preferredStudioModel.id,
            preferredModel: preferredStudioModel,
            reasoningEffort: parsed.data.reasoningEffort === 'xhigh' ? 'low' : 'off',
            attachments,
            signal: abortController.signal,
          });

          pushFileStep({
            id: buildStepId,
            iteration: 1,
            kind: 'tool',
            title: `Ready: ${generatedItem.fileName}`,
            detail: `${(generatedItem.sizeBytes / 1024).toFixed(1)} KB`,
            status: 'done',
            durationMs: Date.now() - buildStartedAt,
          });

          const exportablePool: Array<Exclude<FileStudioFormat, 'image' | 'svg'>> = [
            ...(authIntent.secondaryFileFormats || []),
            'pdf',
            'docx',
            'xlsx',
            'pptx',
            'xml',
            'csv',
            'md',
          ];
          const altFormats = generatedItem.structuredData
            ? Array.from(new Set(exportablePool))
                .filter(
                  (fmt) =>
                    fmt !== chosenFormat &&
                    (isAdminUser || fileStudioCfg.enabledFormats.includes(fmt))
                )
                .slice(0, 4)
            : [];

          const fileMediaItem: GeneratedMediaItem = {
            id: generatedItem.id,
            kind: 'file',
            url: '',
            prompt: parsed.data.content,
            modelId: effectiveModel.id,
            modelName: generatedItem.engineLabel,
            fileItemId: generatedItem.id,
            fileFormat: generatedItem.format,
            fileName: generatedItem.fileName,
            mimeType: generatedItem.mimeType,
            sizeBytes: generatedItem.sizeBytes,
            previewKind: generatedItem.previewKind,
            engineLabel: generatedItem.engineLabel,
            altFormats,
          };

          const altFormatText =
            altFormats.length > 0
              ? altFormats
                  .slice(0, 2)
                  .map((f) => f.toUpperCase())
                  .join(' / ')
              : '';

          const sectionHeadings = Array.isArray(
            (generatedItem.structuredData as { sections?: Array<{ heading?: string }> } | undefined)
              ?.sections
          )
            ? (
                generatedItem.structuredData as { sections: Array<{ heading?: string }> }
              ).sections
                .map((s) => s.heading?.trim())
                .filter((h): h is string => Boolean(h))
                .slice(0, 8)
            : [];
          const sectionsBullets =
            sectionHeadings.length > 0
              ? `\n\n${sectionHeadings.map((h) => `- ${h}`).join('\n')}`
              : '';

          const proseSummary = isBanglaOrBanglishPrompt
            ? `আপনার **${generatedItem.title}** (${chosenFormat.toUpperCase()}) ফাইলটি তৈরি হয়ে গেছে। নিচ থেকে প্রিভিউ দেখতে ও সরাসরি ডাউনলোড করতে পারবেন${
                altFormatText ? `, অথবা ১-ক্লিকে **${altFormatText}** ফরম্যাটেও ডাউনলোড করতে পারবেন` : ''
              }।${sectionsBullets}`
            : `Your **${generatedItem.title}** (${chosenFormat.toUpperCase()}) file is ready. Use the card above to preview or download it${
                altFormatText ? `, or convert it to **${altFormatText}** in one click` : ''
              }.${sectionsBullets}`;

          sendEvent('media', fileMediaItem);
          sendEvent('chunk', { text: proseSummary });

          const latencyMs = Date.now() - startedAt;
          const assistantMsgId = 'msg-' + crypto.randomUUID();
          const completedIso = new Date().toISOString();
          const generatedMediaList: GeneratedMediaItem[] = [fileMediaItem];

          await db.prepare(`
            INSERT INTO messages (
              id, conversation_id, role, content, model_id, attachments_json,
              input_tokens, output_tokens, credits_charged, agent_steps_json, generated_media_json, created_at
            ) VALUES (?, ?, 'assistant', ?, ?, '[]', 0, 0, ?, ?, ?, ?)
          `).run(
            assistantMsgId,
            conversationId,
            proseSummary,
            effectiveModel.id,
            fileCreditCost,
            JSON.stringify(stepList),
            JSON.stringify(generatedMediaList),
            completedIso
          );
          await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(completedIso, conversationId);
          const usageLogId = 'usg-' + crypto.randomUUID();
          await db.prepare(`
            INSERT OR IGNORE INTO usage_logs (
              id, user_id, conversation_id, model_id, provider_slug, mode,
              input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
              status, error_message, idempotency_key, quota_weight, is_trio, created_at
            ) VALUES (?, ?, ?, ?, ?, 'file', ?, 0, ?, 0, ?, 'success', NULL, ?, 1, 0, ?)
          `).run(
            usageLogId,
            userId,
            conversationId,
            effectiveModel.id,
            effectiveModel.providerSlug,
            estimateTokenCount(parsed.data.content),
            fileCreditCost,
            latencyMs,
            idempotencyKey,
            completedIso
          );
          scheduleBackgroundAdminCloudSync(2000);

          sendEvent('done', {
            conversationId,
            assistantMessageId: assistantMsgId,
            usageLogId,
            providerSlug: effectiveModel.providerSlug,
            estimatedCostUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            creditsUsed: fileCreditCost,
            ...(typeof updatedBalance === 'number' ? { creditsBalance: updatedBalance } : {}),
            quotaStatus: await getUserQuotaStatus(userId),
            latencyMs,
            agentSteps: stepList,
            generatedMedia: generatedMediaList,
          });
          res.end();
          return;
        } catch (fileErr) {
          if (deductedFileCredits && fileCreditCost > 0) {
            await db.prepare('UPDATE users SET credits_balance = credits_balance + ?, updated_at = ? WHERE id = ?').run(
              fileCreditCost,
              new Date().toISOString(),
              userId
            );
          }
          throw fileErr;
        }
      }
    }

    if (authIntent.kind === 'image' || authIntent.kind === 'video') {
      // Prefer the Admin-controlled Hybrid Image Engine inside Chat whenever enabled!
      if (
        authIntent.kind === 'image' &&
        (fileStudioCfg.enabled || isAdminUser) &&
        isPlanAllowedForFileStudio(plan.slug, fileStudioCfg.allowedPlanSlugs, isAdminUser) &&
        (isAdminUser || fileStudioCfg.enabledFormats.includes('image'))
      ) {
        if (!isAdminUser && fileStudioCfg.maxDailyGenerations > 0) {
          const usedToday = await countUserFileStudioItemsToday(userId);
          if (usedToday >= fileStudioCfg.maxDailyGenerations) {
            throw new Error(
              isBanglaOrBanglishPrompt
                ? `আজকের সর্বোচ্চ ${fileStudioCfg.maxDailyGenerations}টি ফাইল/ইমেজ তৈরির লিমিট শেষ হয়ে গেছে। আগামীকাল আবার চেষ্টা করুন।`
                : `Daily limit of ${fileStudioCfg.maxDailyGenerations} generated files/images reached. Please try again tomorrow.`
            );
          }
        }

        const imgCreditCost = isAdminUser ? 0 : fileStudioCfg.imageCreditCost;
        let updatedBalance: number | undefined;
        let deductedImgCredits = false;

        if (imgCreditCost > 0) {
          const userRow = await db
            .prepare('SELECT credits_balance FROM users WHERE id = ?')
            .get(userId) as { credits_balance: number } | undefined;
          const currentBal = Number(userRow?.credits_balance ?? 0);
          if (currentBal < imgCreditCost) {
            throw new Error(
              `Insufficient credits. Generating an image requires ${imgCreditCost} credit${imgCreditCost === 1 ? '' : 's'}.`
            );
          }
          await db.prepare('UPDATE users SET credits_balance = credits_balance - ?, updated_at = ? WHERE id = ?').run(
            imgCreditCost,
            new Date().toISOString(),
            userId
          );
          updatedBalance = currentBal - imgCreditCost;
          deductedImgCredits = true;
        }

        const stepList: AgentStepEvent[] = [];

        const safeAr = (['1:1', '16:9', '9:16', '4:3', '3:4'].includes(authIntent.imageAspectRatio)
          ? authIntent.imageAspectRatio
          : '1:1') as '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
        const chosenStyle = authIntent.imageStyle || 'auto';

        try {
          const preferredStudioModel = {
            id:
              parsed.data.autoMode && fileStudioCfg.modelId !== 'auto'
                ? fileStudioCfg.modelId
                : effectiveModel.id,
            modelKey: effectiveModel.modelKey,
            providerSlug: effectiveModel.providerSlug,
            displayName: effectiveModel.displayName,
            capabilities: effectiveModel.capabilities,
            maxOutputTokens: effectiveModel.maxOutputTokens,
          };

          const generatedItem = await generateFileStudioAsset({
            userId,
            prompt: parsed.data.content,
            format: 'image',
            aspectRatio: safeAr,
            imageStyle: chosenStyle,
            config: fileStudioCfg,
            preferredModelId: preferredStudioModel.id,
            preferredModel: preferredStudioModel,
            reasoningEffort: parsed.data.reasoningEffort,
            attachments,
            signal: abortController.signal,
          });

          const isSmallSvg = generatedItem.mimeType === 'image/svg+xml' && generatedItem.sizeBytes <= 65_000;
          const liveDataUrl = generatedItem.binaryBase64
            ? `data:${generatedItem.mimeType};base64,${generatedItem.binaryBase64}`
            : '';

          const liveMediaItem: GeneratedMediaItem = {
            id: generatedItem.id,
            kind: 'image',
            url: liveDataUrl,
            prompt: parsed.data.content,
            aspectRatio: safeAr,
            modelId: effectiveModel.id,
            modelName: generatedItem.engineLabel,
            fileItemId: generatedItem.id,
            fileFormat: 'image',
            fileName: generatedItem.fileName,
            mimeType: generatedItem.mimeType,
            sizeBytes: generatedItem.sizeBytes,
            previewKind: generatedItem.previewKind,
            engineLabel: generatedItem.engineLabel,
          };

          // Keep DB message row compact for large raster images (ChatFileArtifactCard hydrates securely via fileItemId)
          const persistedMediaItem: GeneratedMediaItem = {
            ...liveMediaItem,
            url: isSmallSvg ? liveDataUrl : '',
          };

          const proseSummary = '';

          sendEvent('media', liveMediaItem);
          if (proseSummary) {
            sendEvent('chunk', { text: proseSummary });
          }

          const latencyMs = Date.now() - startedAt;
          const assistantMsgId = 'msg-' + crypto.randomUUID();
          const completedIso = new Date().toISOString();

          await db.prepare(`
            INSERT INTO messages (
              id, conversation_id, role, content, model_id, attachments_json,
              input_tokens, output_tokens, credits_charged, agent_steps_json, generated_media_json, created_at
            ) VALUES (?, ?, 'assistant', ?, ?, '[]', 0, 0, ?, ?, ?, ?)
          `).run(
            assistantMsgId,
            conversationId,
            proseSummary,
            effectiveModel.id,
            imgCreditCost,
            JSON.stringify(stepList),
            JSON.stringify([persistedMediaItem]),
            completedIso
          );
          await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(completedIso, conversationId);
          const usageLogId = 'usg-' + crypto.randomUUID();
          await db.prepare(`
            INSERT OR IGNORE INTO usage_logs (
              id, user_id, conversation_id, model_id, provider_slug, mode,
              input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
              status, error_message, idempotency_key, quota_weight, is_trio, created_at
            ) VALUES (?, ?, ?, ?, ?, 'image', ?, 0, ?, 0, ?, 'success', NULL, ?, 1, 0, ?)
          `).run(
            usageLogId,
            userId,
            conversationId,
            effectiveModel.id,
            effectiveModel.providerSlug,
            estimateTokenCount(parsed.data.content),
            imgCreditCost,
            latencyMs,
            idempotencyKey,
            completedIso
          );
          scheduleBackgroundAdminCloudSync(2000);

          sendEvent('done', {
            conversationId,
            assistantMessageId: assistantMsgId,
            usageLogId,
            providerSlug: effectiveModel.providerSlug,
            estimatedCostUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            creditsUsed: imgCreditCost,
            ...(typeof updatedBalance === 'number' ? { creditsBalance: updatedBalance } : {}),
            quotaStatus: await getUserQuotaStatus(userId),
            latencyMs,
            agentSteps: stepList,
            generatedMedia: [liveMediaItem],
          });
          res.end();
          return;
        } catch (imgErr) {
          if (deductedImgCredits && imgCreditCost > 0) {
            await db.prepare('UPDATE users SET credits_balance = credits_balance + ?, updated_at = ? WHERE id = ?').run(
              imgCreditCost,
              new Date().toISOString(),
              userId
            );
          }
          throw imgErr;
        }
      }

      if (authIntent.kind === 'image' && !runtimeCfg.imageStudioEnabled && req.authUser?.role !== 'admin') {
        throw new Error('Image Studio is currently disabled by the administrator.');
      }
      if (authIntent.kind === 'video' && !runtimeCfg.videoStudioEnabled && req.authUser?.role !== 'admin') {
        throw new Error('Video Studio is currently disabled by the administrator.');
      }

      const mediaRes = await executeUnifiedChatMediaGeneration({
        kind: authIntent.kind,
        userId,
        plan,
        preferredModel: effectiveModel,
        prompt: parsed.data.content,
        attachments,
        imageAspectRatio: authIntent.imageAspectRatio,
        videoAspectRatio: authIntent.videoAspectRatio,
        videoDuration: authIntent.videoDuration,
        alreadyReservedCredits: minRequiredCredits,
        reservationKey,
        idempotencyKey,
        signal: abortController.signal,
        mapModel: mapModelRow,
        onAgentStep: (ev) => sendEvent('agent_step', ev),
      });

      sendEvent('media', mediaRes.mediaItem);
      sendEvent('chunk', { text: mediaRes.proseSummary });

      const latencyMs = Date.now() - startedAt;
      const assistantMsgId = 'msg-' + crypto.randomUUID();
      const completedIso = new Date().toISOString();
      const generatedMediaList: GeneratedMediaItem[] = [mediaRes.mediaItem];

      await db.prepare(`
        INSERT INTO messages (
          id, conversation_id, role, content, model_id, attachments_json,
          input_tokens, output_tokens, credits_charged, agent_steps_json, generated_media_json, created_at
        ) VALUES (?, ?, 'assistant', ?, ?, '[]', 0, 0, ?, ?, ?, ?)
      `).run(
        assistantMsgId,
        conversationId,
        mediaRes.proseSummary,
        mediaRes.model.id,
        mediaRes.creditsUsed,
        JSON.stringify(mediaRes.steps),
        JSON.stringify(generatedMediaList),
        completedIso
      );
      await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(completedIso, conversationId);
      const mediaWeight =
        authIntent.kind === 'image'
          ? getImageQuotaWeight({ modelId: mediaRes.model.id, modelKey: mediaRes.model.modelKey })
          : 1;
      const usageLogId = 'usg-' + crypto.randomUUID();
      await db.prepare(`
        INSERT OR IGNORE INTO usage_logs (
          id, user_id, conversation_id, model_id, provider_slug, mode,
          input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
          status, error_message, idempotency_key, quota_weight, is_trio, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'success', NULL, ?, ?, 0, ?)
      `).run(
        usageLogId,
        userId,
        conversationId,
        mediaRes.model.id,
        mediaRes.model.providerSlug,
        authIntent.kind,
        estimateTokenCount(parsed.data.content),
        mediaRes.creditsUsed,
        mediaRes.providerCostUsd,
        latencyMs,
        idempotencyKey,
        mediaWeight,
        completedIso
      );
      scheduleBackgroundAdminCloudSync(2000);

      sendEvent('done', {
        conversationId,
        assistantMessageId: assistantMsgId,
        usageLogId,
        providerSlug: mediaRes.model.providerSlug,
        estimatedCostUsd: mediaRes.providerCostUsd,
        inputTokens: 0,
        outputTokens: 0,
        creditsUsed: mediaRes.creditsUsed,
        creditsBalance: mediaRes.creditsBalance,
        quotaStatus: await getUserQuotaStatus(userId),
        latencyMs,
        agentSteps: mediaRes.steps,
        generatedMedia: generatedMediaList,
      });
      res.end();
      return;
    }

    const requestedMcpIds = parsed.data.mcpServerIds ?? [];
    const mcpGlobalCfg = await getMcpGlobalConfig();
    const activeMcpServers =
      requestedMcpIds.length > 0
        ? await loadDecryptedMcpServersByIds({
            userId,
            planSlug: plan.slug,
            isAdmin: req.authUser?.role === 'admin',
            serverIds: requestedMcpIds,
          })
        : [];
    const activeMcpTools: DynamicMcpToolBinding[] =
      activeMcpServers.length > 0
        ? buildDynamicMcpToolBindings(activeMcpServers)
        : [];
    const hasActiveMcp = activeMcpTools.length > 0;

    const authAutoWeb =
      effectiveAuthMode !== 'coding' && detectAutoWebResearch(parsed.data.content);
    const authWebSearchOn =
      typeof parsed.data.webSearchEnabled === 'boolean'
        ? parsed.data.webSearchEnabled
        : authAutoWeb;
    const authSupportsNativeGrounding =
      effectiveModel.providerSlug === 'google' ||
      effectiveModel.providerSlug === 'openrouter' ||
      effectiveModel.providerSlug === 'anthropic';
    const authUseNativeGrounding = Boolean(
      authWebSearchOn &&
        authSupportsNativeGrounding &&
        !parsed.data.agentEnabled &&
        !hasActiveMcp &&
        effectiveAuthMode === 'chat'
    );
    const powerAutoIntent = detectPowerAutoIntent(parsed.data.content, effectiveAuthMode);
    const authAgentActive =
      effectiveAuthMode === 'coding'
        ? parsed.data.agentEnabled !== false || hasActiveMcp
        : powerAutoIntent.kind === 'code_sandbox'
          ? true
          : authUseNativeGrounding
            ? false
            : Boolean(
                parsed.data.agentEnabled ||
                  authWebSearchOn ||
                  hasActiveMcp
              );
    const authWebTools = Boolean(
      authWebSearchOn || parsed.data.agentEnabled || effectiveAuthMode === 'coding'
    );

    const modelMaxOutput = Math.max(
      256,
      Math.floor(Number(effectiveModelRow.max_output_tokens ?? effectiveModel.maxOutputTokens ?? 8192) || 8192)
    );
    const planMaxOutput = Math.max(
      256,
      Math.floor(Number(plan.maxOutputTokens || modelMaxOutput) || modelMaxOutput)
    );
    const fullOutputBudget = Math.min(planMaxOutput, modelMaxOutput);

    let result: {
      fullText: string;
      inputTokens: number;
      outputTokens: number;
      providerCostUsd?: number;
      actualProviderSlug?: ProviderSlug;
      actualModelKey?: string;
      agentSteps?: AgentStepEvent[];
      reasoningText?: string;
      groundingSources?: Array<{ title?: string; url: string }>;
    };

    const authPriorAssistantContents = historyRows
      .filter((m) => m.role === 'assistant')
      .map((m) => m.content);

    const authVisualBrowserCfg = await getVisualBrowserConfig();
    const authVisualBrowserEnabled =
      effectiveAuthMode === 'coding' &&
      authVisualBrowserCfg.enabled &&
      isPlanAllowedForVisualBrowser(
        plan.slug,
        authVisualBrowserCfg.allowedPlanSlugs,
        req.authUser?.role === 'admin'
      );

    if (powerAutoIntent.kind === 'deep_research' && !hasActiveMcp) {
      const researchStepId = `step-research-${Date.now()}`;
      sendEvent('agent_step', {
        id: researchStepId,
        type: 'search',
        title: 'Deep Research',
        detail: 'Planning multi-angle web research…',
        status: 'running',
      });
      const researchRes = await runDeepResearch({
        userId,
        conversationId,
        query: parsed.data.content,
        providerSlug: effectiveModel.providerSlug,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        modelKey: effectiveModel.modelKey,
        modelId: effectiveModel.id,
        signal: abortController.signal,
        onProgress: (ev) => {
          sendEvent('agent_step', {
            id: researchStepId,
            type: 'search',
            title: 'Deep Research',
            detail: ev.detail,
            status: 'running',
          });
        },
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      sendEvent('agent_step', {
        id: researchStepId,
        type: 'search',
        title: 'Deep Research',
        detail: `Synthesized ${researchRes.sources.length} sources`,
        status: 'done',
      });
      result = {
        fullText: researchRes.reportMarkdown,
        inputTokens: estimateTokenCount(systemInstruction + parsed.data.content),
        outputTokens: estimateTokenCount(researchRes.reportMarkdown),
        actualProviderSlug: effectiveModel.providerSlug,
        actualModelKey: effectiveModel.modelKey,
        groundingSources: researchRes.sources.map((s) => ({ title: s.title, url: s.url })),
      };
    } else if (powerAutoIntent.kind === 'model_compare' && !hasActiveMcp) {
      const compareStepId = `step-compare-${Date.now()}`;
      const compareRows = candidateModelRows.slice(0, 3);
      if (compareRows.length < 2) {
        compareRows.push(effectiveModelRow);
      }
      sendEvent('agent_step', {
        id: compareStepId,
        type: 'thinking',
        title: 'Multi-Model Arena',
        detail: `Comparing ${compareRows.length} models in parallel…`,
        status: 'running',
      });
      const compareOutputs = await Promise.all(
        compareRows.map(async (row) => {
          const m = mapModelRow(row, plan);
          try {
            const comp = await routeStreamingCompletion({
              providerSlug: m.providerSlug,
              baseUrl: String(row.base_url),
              envKeyName: String(row.env_key_name),
              modelKey: m.modelKey,
              messages: routerMessages,
              systemInstruction,
              maxOutputTokens: Math.min(2048, fullOutputBudget),
              maxRetries: 1,
              signal: abortController.signal,
              onChunk: () => {},
            });
            return { name: m.displayName, text: comp.fullText, error: null as string | null };
          } catch (err) {
            return {
              name: m.displayName,
              text: '',
              error: err instanceof Error ? err.message : 'Failed',
            };
          }
        })
      );
      const formattedCompare = compareOutputs
        .map((o) => `### ${o.name}\n${o.error ? `*Error: ${o.error}*` : o.text}`)
        .join('\n\n---\n\n');
      sendEvent('chunk', { text: formattedCompare });
      sendEvent('agent_step', {
        id: compareStepId,
        type: 'thinking',
        title: 'Multi-Model Arena',
        detail: `Compared ${compareOutputs.length} models`,
        status: 'done',
      });
      result = {
        fullText: formattedCompare,
        inputTokens: estimateTokenCount(systemInstruction + parsed.data.content),
        outputTokens: estimateTokenCount(formattedCompare),
        actualProviderSlug: effectiveModel.providerSlug,
        actualModelKey: effectiveModel.modelKey,
      };
    } else if (isAuthTrio) {
      const allAuthActive = candidateModelRows.map((r) => ({ row: r, model: mapModelRow(r, plan) }));
      const authRowMap = new Map(allAuthActive.map((c) => [c.model.id, c.row]));
      authRowMap.set(effectiveModel.id, effectiveModelRow);
      const trioMembers = selectCodingAgentTrio({
        candidateModels: allAuthActive.map((c) => c.model),
        fallbackModel: effectiveModel,
        plan,
        isGuest: false,
        trioConfig: authTrioConfig,
        enabledStages: authTrioDecision.enabledStages,
      });
      const trioRes = await runCodingAgentTrioPipeline({
        conversationId,
        trioMembers,
        rowByModelId: authRowMap,
        messages: routerMessages,
        priorAssistantContents: authPriorAssistantContents,
        userPrompt: parsed.data.content,
        systemInstruction,
        maxOutputTokens: fullOutputBudget,
        enableWebTools: authWebTools,
        enableVisualBrowser: authVisualBrowserEnabled,
        maxVisualChecks: authVisualBrowserCfg.maxChecksPerTurn,
        mcpTools: activeMcpTools,
        maxMcpToolCalls: mcpGlobalCfg.maxToolCallsPerTurn,
        signal: abortController.signal,
        onAgentStage: (ev) => sendEvent('agent', ev),
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onWorkspaceSync: (ws) => sendEvent('workspace', ws),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      result = trioRes;
    } else if (effectiveAuthMode === 'writing' && !hasActiveMcp) {
      const writingRes = await runWritingAgentPipeline({
        model: effectiveModel,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        historyMessages: routerMessages,
        userPrompt: parsed.data.content,
        baseSystemInstruction: systemInstruction,
        maxOutputTokens: fullOutputBudget,
        enableWebTools: authWebTools,
        signal: abortController.signal,
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      result = {
        ...writingRes,
        agentSteps: writingRes.steps,
      };
    } else if (authAgentActive) {
      const authAgentReasoning = resolveSmartReasoningEffort({
        prompt: parsed.data.content,
        mode: effectiveAuthMode,
        requestedEffort: parsed.data.reasoningEffort,
        hasAttachments: attachments.length > 0,
        isVoiceMode: parsed.data.isVoiceMode,
      });
      const agentRes = await runAgenticLoop({
        conversationId,
        mode: effectiveAuthMode,
        model: effectiveModel,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        historyMessages: routerMessages,
        priorAssistantContents: authPriorAssistantContents,
        userPrompt: parsed.data.content,
        attachments,
        baseSystemInstruction: systemInstruction,
        maxOutputTokens: fullOutputBudget,
        maxContextTokens: effectiveModel.maxInputTokens || 128000,
        reasoningEffort: authAgentReasoning,
        thinkingBudgetTokens: parsed.data.thinkingBudgetTokens,
        enableWebTools: authWebTools,
        enableVisualBrowser: authVisualBrowserEnabled,
        maxVisualChecks: authVisualBrowserCfg.maxChecksPerTurn,
        mcpTools: activeMcpTools,
        maxMcpToolCalls: mcpGlobalCfg.maxToolCallsPerTurn,
        signal: abortController.signal,
        onAgentStep: (ev) => sendEvent('agent_step', ev),
        onWorkspaceSync: (ws) => sendEvent('workspace', ws),
        onChunk: (delta) => sendEvent('chunk', { text: delta }),
      });
      result = {
        ...agentRes,
        agentSteps: agentRes.steps,
      };
    } else {
      const singleReasoning = resolveSmartReasoningEffort({
        prompt: parsed.data.content,
        mode: parsed.data.mode,
        requestedEffort: parsed.data.reasoningEffort,
        hasAttachments: attachments.length > 0,
        isVoiceMode: parsed.data.isVoiceMode,
      });
      result = await routeStreamingCompletion({
        providerSlug: effectiveModel.providerSlug,
        baseUrl: String(effectiveModelRow.base_url),
        envKeyName: String(effectiveModelRow.env_key_name),
        modelKey: effectiveModel.modelKey,
        messages: routerMessages,
        systemInstruction,
        maxOutputTokens: fullOutputBudget,
        maxContextTokens: effectiveModel.maxInputTokens || 128000,
        reasoningEffort: singleReasoning,
        thinkingBudgetTokens: parsed.data.thinkingBudgetTokens,
        enableWebGrounding: authWebSearchOn,
        structuredOutput: parsed.data.structuredOutput,
        maxRetries: Number(effectiveModelRow.max_retries ?? 2),
        signal: abortController.signal,
        onChunk: (delta) => {
          sendEvent('chunk', { text: delta });
        },
        onReasoningChunk: (delta) => {
          sendEvent('reasoning', { text: delta });
        },
        onGroundingSources: (sources) => {
          sendEvent('grounding', { sources });
        },
      });
    }

    const latencyMs = Date.now() - startedAt;
    const actualProviderSlug: ProviderSlug =
      result.actualProviderSlug || effectiveModel.providerSlug;

    let billingInputCostPer1m = effectiveModel.providerInputCostPer1m;
    let billingOutputCostPer1m = effectiveModel.providerOutputCostPer1m;
    if (
      actualProviderSlug !== effectiveModel.providerSlug &&
      result.actualModelKey
    ) {
      const actualCatalogPricing = await db
        .prepare(
          `SELECT m.provider_input_cost_per_1m, m.provider_output_cost_per_1m
           FROM ai_models m
           JOIN ai_providers p ON p.id = m.provider_id
           WHERE p.slug = ? AND LOWER(m.model_key) = LOWER(?)
           LIMIT 1`
        )
        .get(actualProviderSlug, result.actualModelKey) as
        | { provider_input_cost_per_1m: number; provider_output_cost_per_1m: number }
        | undefined;
      if (actualCatalogPricing) {
        billingInputCostPer1m = Number(actualCatalogPricing.provider_input_cost_per_1m);
        billingOutputCostPer1m = Number(actualCatalogPricing.provider_output_cost_per_1m);
      }
    }

    const profitMarginPercent =
      runtimeCfg.openrouterProfitMarginPercent ?? DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT;
    const billing = calculateOpenRouterCredits({
      actualCostUsd: result.providerCostUsd,
      providerInputCostPer1m: billingInputCostPer1m,
      providerOutputCostPer1m: billingOutputCostPer1m,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      profitMarginPercent,
    });
    const creditsUsed = billing.creditsUsed;
    const estimatedCostUsd = billing.providerCostUsd;

    let finalBalance = userRow.credits_balance;
    if (creditsUsed > 0) {
      const deductRes = await deductCreditsAtomic({
        userId,
        amount: creditsUsed,
        description: `Chat: ${effectiveModel.displayName}`,
        idempotencyKey: `chat:${idempotencyKey}`,
      });
      if (deductRes.ok) {
        finalBalance = deductRes.balanceAfter;
      }
    }
    const totalCharged = creditsUsed;

    const assistantMsgId = 'msg-' + crypto.randomUUID();
    const completedIso = new Date().toISOString();

    await db.prepare(`
      INSERT INTO messages (
        id, conversation_id, role, content, model_id, attachments_json,
        input_tokens, output_tokens, credits_charged, agent_steps_json,
        reasoning_text, grounding_sources_json, created_at
      ) VALUES (?, ?, 'assistant', ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      assistantMsgId,
      conversationId,
      result.fullText || (abortController.signal.aborted ? '[Generation stopped]' : ''),
      effectiveModel.id,
      result.inputTokens,
      result.outputTokens,
      totalCharged,
      JSON.stringify(result.agentSteps ?? []),
      (result.reasoningText || '').slice(0, 32000),
      JSON.stringify(result.groundingSources ?? []),
      completedIso
    );

    await db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(completedIso, conversationId);

    const usageLogId = 'usg-' + crypto.randomUUID();
    const chatStatus = abortController.signal.aborted ? 'aborted' : 'success';
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key,
        quota_weight, is_trio, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)
    `).run(
      usageLogId,
      userId,
      conversationId,
      effectiveModel.id,
      actualProviderSlug,
      parsed.data.mode,
      result.inputTokens,
      result.outputTokens,
      totalCharged,
      estimatedCostUsd,
      latencyMs,
      chatStatus,
      idempotencyKey,
      isAuthTrio ? 1 : 0,
      completedIso
    );
    scheduleBackgroundAdminCloudSync(2000);

    sendEvent('done', {
      conversationId,
      assistantMessageId: assistantMsgId,
      usageLogId,
      providerSlug: actualProviderSlug,
      estimatedCostUsd,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      creditsUsed: totalCharged,
      creditsBalance: finalBalance,
      quotaStatus: await getUserQuotaStatus(userId),
      latencyMs,
      agentSteps: result.agentSteps ?? [],
      reasoningText: result.reasoningText || undefined,
      groundingSources:
        result.groundingSources && result.groundingSources.length > 0
          ? result.groundingSources
          : undefined,
    });
    res.end();
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const rawMessage = err instanceof Error ? err.message : 'AI generation failed.';
    console.error('[Auth Stream Error]', rawMessage.slice(0, 500));
    const safeMessage =
      /disabled by the administrator|quota|limit|fair-use|resets in|upgrade/i.test(rawMessage)
        ? rawMessage
        : parseFriendlyProviderError(rawMessage, 'chat');
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, 'error', ?, ?, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      userId,
      conversationId,
      model.id,
      model.providerSlug,
      parsed.data.mode,
      latencyMs,
      rawMessage.slice(0, 400),
      idempotencyKey,
      new Date().toISOString()
    );
    scheduleBackgroundAdminCloudSync(2500);

    sendEvent('error', { error: safeMessage });
    res.end();
  }
});

// Multilingual Voice Audio Transcription (Gemini 3.5 Transcribe — Auto Language Detection)
const voiceTranscribeSchema = z.object({
  audioBase64: z.string().min(16).max(10_500_000),
  mimeType: z.string().min(3).max(120).optional(),
});

function getGuestVoiceKeys(req: import('express').Request): string[] {
  return getGuestTrackingKeys(req).map((k) => `voice:${k}`);
}

async function enforceVoiceAuthOrGuestQuota(
  req: import('express').Request,
  res: import('express').Response
): Promise<boolean> {
  if (req.authUser) return false;
  const runtime = await getRuntimeConfig();
  if (!runtime.guestChatEnabled || runtime.guestChatLimit <= 0) {
    res.status(401).json({
      code: 'GUEST_LIMIT_REACHED',
      error: 'Please sign in or create a free account to use Voice features.',
    });
    return true;
  }
  const activeGuestLimit = runtime.guestChatLimit ?? GUEST_FREE_CHAT_LIMIT;
  const chatKeys = getGuestTrackingKeys(req);
  const used = await getGuestChatCount(chatKeys);
  const quota = evaluateGuestChatQuota(used, activeGuestLimit);
  if (!quota.allowed) {
    res.status(401).json({
      code: 'GUEST_LIMIT_REACHED',
      error: `Free guest limit reached (${activeGuestLimit} chats). Log in or sign up for free to continue using Voice.`,
      ...quota,
    });
    return true;
  }
  // Separately meter guest voice API calls (max 2 voice calls per free guest chat) so guests cannot
  // invoke unlimited paid transcription/TTS requests with 0 chat turns.
  const maxGuestVoiceCalls = Math.max(2, activeGuestLimit * 2);
  const voiceKeys = getGuestVoiceKeys(req);
  const voiceUsed = await getGuestChatCount(voiceKeys);
  if (voiceUsed >= maxGuestVoiceCalls) {
    res.status(401).json({
      code: 'GUEST_LIMIT_REACHED',
      error: 'Free guest voice trial limit reached. Log in or sign up for free to continue using Voice.',
    });
    return true;
  }
  return false;
}

workspaceRouter.post('/voice/transcribe', optionalAuth, voiceRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const runtime = await getRuntimeConfig();
  if (!runtime.voiceChatEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Voice input is currently disabled by the administrator.' });
    return;
  }
  if (await enforceVoiceAuthOrGuestQuota(req, res)) return;

  const parsed = voiceTranscribeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid or empty audio payload.' });
    return;
  }

  const geminiVoiceReady = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  const openrouterVoiceReady =
    await isProviderActiveBySlug('openrouter') && Boolean(resolveProviderApiKey('OPENROUTER_API_KEY'));

  if (!geminiVoiceReady && !openrouterVoiceReady) {
    res.status(503).json({
      error: 'Voice transcription requires Google AI Studio GEMINI_API_KEY or OPENROUTER_API_KEY on the server.',
    });
    return;
  }

  const userId = req.authUser?.id;
  const isAdmin = req.authUser?.role === 'admin';
  const transcribeCredits = userId && !isAdmin ? 2000 : 0;
  if (userId && !isAdmin && transcribeCredits > 0) {
    const snap = await getUserCreditQuotaSnapshot(userId);
    if (!snap || snap.creditsBalance + snap.topupCredits < transcribeCredits) {
      res.status(402).json({
        error: 'Insufficient credits for voice transcription. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const normalizedMime = normalizeAudioMimeType(parsed.data.mimeType);
  const startedAt = Date.now();

  try {
    const result = geminiVoiceReady
      ? await transcribeAudioWithGemini({
          audioBase64: parsed.data.audioBase64,
          mimeType: normalizedMime,
        })
      : await transcribeAudioViaOpenRouter({
          audioBase64: parsed.data.audioBase64,
          mimeType: normalizedMime,
          prompt:
            'Automatically detect the spoken language(s) and transcribe this audio verbatim in its exact original language without translating or adding commentary. Output only the spoken transcript. If there is only silence or background noise with no speech, output an empty string.',
        });
    if (!req.authUser) {
      await incrementGuestChatCount(getGuestVoiceKeys(req));
    } else if (userId && !isAdmin && transcribeCredits > 0) {
      chargeVoiceStudioUsage({
        userId,
        action: 'transcribe',
        credits: transcribeCredits,
        description: 'Voice Dictation Transcription',
        estimatedUsd: transcribeCredits / 500_000 / 2,
        latencyMs: Date.now() - startedAt,
      });
    }
    const langInfo = detectLanguageMetadata(result.transcript);
    res.json({
      transcript: result.transcript,
      detectedLanguage: langInfo.code,
      languageLabel: langInfo.label,
      locale: langInfo.locale,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to transcribe audio right now.',
    });
  }
});

// Natural Multilingual Voice Text-to-Speech (Gemini 3.8 Flash-Lite TTS)
const voiceSpeakSchema = z.object({
  text: z.string().min(1).max(3000),
  voiceName: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).optional(),
});

workspaceRouter.post('/voice/speak', optionalAuth, voiceRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const runtime = await getRuntimeConfig();
  if (!runtime.voiceChatEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Voice output is currently disabled by the administrator.' });
    return;
  }
  if (await enforceVoiceAuthOrGuestQuota(req, res)) return;

  const parsed = voiceSpeakSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Text is required for speech synthesis.' });
    return;
  }

  const cleanText = stripMarkdownForSpeech(parsed.data.text).slice(0, 1800);
  if (!cleanText) {
    res.status(400).json({ error: 'No speakable text provided.' });
    return;
  }

  const geminiVoiceReady = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  const hasAnyTtsProvider = geminiVoiceReady || isAnyServerTtsConfigured();

  if (!hasAnyTtsProvider) {
    res.status(503).json({
      error: 'Neural speech output requires Google AI Studio GEMINI_API_KEY or an active TTS provider.',
    });
    return;
  }

  const userId = req.authUser?.id;
  const isAdmin = req.authUser?.role === 'admin';
  const speakCredits =
    userId && !isAdmin ? Math.max(1500, Math.ceil((cleanText.length / 1000) * 5000)) : 0;
  if (userId && !isAdmin && speakCredits > 0) {
    const snap = await getUserCreditQuotaSnapshot(userId);
    if (!snap || snap.creditsBalance + snap.topupCredits < speakCredits) {
      res.status(402).json({
        error: 'Insufficient credits for neural speech output. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const startedAt = Date.now();
  try {
    let audioBase64 = '';
    let mimeType = 'audio/wav';
    let lastTtsError: unknown = null;

    if (geminiVoiceReady) {
      try {
        const result = await synthesizeSpeechWithGemini({
          text: cleanText,
          voiceName: parsed.data.voiceName ?? 'Kore',
        });
        audioBase64 = result.audioBase64;
        mimeType = result.mimeType;
      } catch (err) {
        lastTtsError = err;
      }
    }

    if (!audioBase64) {
      try {
        const tts = await synthesizeMotionTtsClip({
          text: cleanText,
          voiceName: parsed.data.voiceName ?? 'Kore',
          signal: AbortSignal.timeout(20_000),
        });
        const match = /^data:([^;]+);base64,(.+)$/i.exec(tts.audioDataUrl);
        if (match) {
          mimeType = match[1];
          audioBase64 = match[2];
        }
      } catch (err) {
        lastTtsError = err;
      }
    }

    if (!audioBase64) {
      throw lastTtsError instanceof Error
        ? lastTtsError
        : new Error('Speech engine returned an invalid audio format.');
    }

    if (!req.authUser) {
      await incrementGuestChatCount(getGuestVoiceKeys(req));
    } else if (userId && !isAdmin && speakCredits > 0) {
      chargeVoiceStudioUsage({
        userId,
        action: 'generate',
        credits: speakCredits,
        description: `Voice Speech Output (${cleanText.length} chars)`,
        estimatedUsd: speakCredits / 500_000 / 2,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json({
      audioBase64,
      mimeType,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to generate speech right now.',
    });
  }
});

// Document Text Extraction Endpoint (PDF, DOCX, UTF-8 text)
const fileExtractSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(160),
  dataBase64: z.string().min(4),
});

workspaceRouter.post('/files/extract', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await getRuntimeConfig()).fileUploadEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'File uploads are currently disabled by the administrator.' });
    return;
  }
  const parsed = fileExtractSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid file upload payload.' });
    return;
  }

  const userId = req.authUser!.id;
  const userRow = await db
    .prepare('SELECT plan_id FROM users WHERE id = ?')
    .get(userId) as { plan_id: string } | undefined;
  const planRow = userRow
    ? (await db
        .prepare('SELECT max_file_size_mb FROM subscription_plans WHERE id = ?')
        .get(userRow.plan_id) as { max_file_size_mb: number } | undefined)
    : undefined;
  const maxFileSizeMb = Math.max(1, Number(planRow?.max_file_size_mb ?? 5));

  const buffer = Buffer.from(parsed.data.dataBase64, 'base64');
  if (buffer.byteLength === 0) {
    res.status(400).json({ error: 'Uploaded file is empty.' });
    return;
  }

  const check = validateAttachmentLimits(
    [{ sizeBytes: buffer.byteLength, mimeType: parsed.data.mimeType }],
    maxFileSizeMb
  );
  if (!check.valid) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    const extracted = await extractDocumentTextFromBuffer({
      buffer,
      fileName: parsed.data.fileName,
      mimeType: parsed.data.mimeType,
    });
    res.json({
      text: extracted.text,
      pageCount: extracted.pageCount ?? null,
      truncated: extracted.truncated,
      detectedType: extracted.detectedType,
      scannedPdf: Boolean(extracted.scannedPdf),
      sizeBytes: buffer.byteLength,
    });
  } catch (err) {
    res.status(422).json({
      error: err instanceof Error ? err.message : 'Unable to extract readable text from this file.',
    });
  }
});

// Structured JSON Output Endpoint (Gemini responseSchema/response_format, OpenAI json_schema, Claude forced tool schema)
const structuredOutputRequestSchema = z.object({
  modelId: z.string().min(1).max(120),
  prompt: z.string().min(1).max(60_000),
  systemInstruction: z.string().max(12_000).optional(),
  schemaName: z.string().min(1).max(64).default('structured_response'),
  schemaDescription: z.string().max(300).optional(),
  schema: z.record(z.string(), z.unknown()),
  strict: z.boolean().optional(),
  reasoningEffort: z.enum(['off', 'low', 'medium', 'high', 'xhigh']).optional(),
  maxOutputTokens: z.number().int().min(256).max(16384).optional(),
});

workspaceRouter.post('/structured-output', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = structuredOutputRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid structured output request.' });
    return;
  }

  const serializedSchemaSize = JSON.stringify(parsed.data.schema).length;
  if (serializedSchemaSize > 32_768) {
    res.status(400).json({ error: 'JSON schema is too large (max 32 KB).' });
    return;
  }

  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  await refreshUserBillingCycleIfDue(userId);

  const userRow = await db
    .prepare('SELECT id, credits_balance, plan_id FROM users WHERE id = ?')
    .get(userId) as { id: string; credits_balance: number; plan_id: string } | undefined;
  const planRow = userRow
    ? (await db
        .prepare('SELECT * FROM subscription_plans WHERE id = ?')
        .get(userRow.plan_id) as Record<string, unknown> | undefined)
    : undefined;
  if (!userRow || !planRow) {
    res.status(404).json({ error: 'Account or subscription plan not found.' });
    return;
  }
  const plan = mapPlanRow(planRow);

  if (!isAdmin) {
    const quotaCheck = await checkUserQuotaBeforeAction({ userId, action: 'chat' });
    if (!quotaCheck.allowed) {
      res.status(429).json({
        code: quotaCheck.code,
        resetsAt: quotaCheck.resetsAt,
        error: quotaCheck.error || `Quota reached for your ${plan.name} plan.`,
      });
      return;
    }
  }

  const row = await db
    .prepare(
      `SELECT m.*, p.slug AS provider_slug, p.name AS provider_name, p.base_url,
              p.env_key_name, p.is_active AS provider_active, p.max_retries
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.id = ? AND m.is_active = 1 AND p.is_active = 1
       LIMIT 1`
    )
    .get(parsed.data.modelId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Selected model is unavailable or inactive.' });
    return;
  }

  const model = mapModelRow(row, plan);
  if (!isAdmin) {
    const access = canAccessModel(plan, model);
    if (!access.allowed) {
      res.status(403).json({
        error: access.reason || 'Your current plan does not include access to this model.',
      });
      return;
    }
  }

  const startedAt = Date.now();
  try {
    const out = await generateStructuredJson({
      providerSlug: model.providerSlug,
      baseUrl: String(row.base_url),
      envKeyName: String(row.env_key_name),
      modelKey: model.modelKey,
      prompt: parsed.data.prompt,
      systemInstruction: parsed.data.systemInstruction,
      structuredOutput: {
        name: parsed.data.schemaName,
        description: parsed.data.schemaDescription,
        schema: parsed.data.schema,
        strict: parsed.data.strict,
      },
      reasoningEffort: parsed.data.reasoningEffort,
      maxOutputTokens: Math.min(
        Number(row.max_output_tokens ?? 4096),
        parsed.data.maxOutputTokens ?? 4096
      ),
      signal: AbortSignal.timeout(90_000),
    });

    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'structured', ?, ?, 0, 0, ?, 'success', NULL, ?, 1, 0, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      userId,
      model.id,
      out.actualProviderSlug,
      out.inputTokens,
      out.outputTokens,
      Date.now() - startedAt,
      'struct-' + crypto.randomUUID(),
      new Date().toISOString()
    );

    res.json({
      data: out.data,
      rawJson: out.rawJson,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      providerSlug: out.actualProviderSlug,
      modelKey: out.actualModelKey,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to generate structured JSON right now.',
    });
  }
});

// Image Generation & Editing Endpoint
const imageGenSchema = z.object({
  prompt: z.string().min(3).max(4000),
  modelId: z.string().min(1),
  aspectRatio: z.enum(['1:1', '16:9', '4:3', '3:4', '9:16', '1:4', '1:8', '4:1', '8:1']).default('1:1'),
  imageSize: z.enum(['1K', '2K', '4K']).optional(),
  referenceImage: z
    .object({
      dataBase64: z.string().min(10),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    })
    .optional(),
  useGoogleSearch: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

workspaceRouter.post('/images/generate', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await getRuntimeConfig()).imageStudioEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Image Studio is currently disabled by the administrator.' });
    return;
  }

  const parsed = imageGenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid image prompt.' });
    return;
  }

  const userId = req.authUser!.id;
  await refreshUserBillingCycleIfDue(userId);
  try {
    await learnFromUserActivity({
      userId,
      mode: 'image',
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
    });
  } catch {
    // Non-fatal brain learning failure
  }

  const userRow = await db
    .prepare('SELECT id, credits_balance, plan_id FROM users WHERE id = ?')
    .get(userId) as { id: string; credits_balance: number; plan_id: string } | undefined;
  const planRow = userRow
    ? (await db
        .prepare('SELECT * FROM subscription_plans WHERE id = ?')
        .get(userRow.plan_id) as Record<string, unknown> | undefined)
    : undefined;
  if (!userRow || !planRow) {
    res.status(404).json({ error: 'Account or subscription plan not found.' });
    return;
  }
  const plan = mapPlanRow(planRow);
  if (
    req.authUser?.role !== 'admin' &&
    (plan.slug.trim().toLowerCase() === 'free' || plan.tierLevel <= 0)
  ) {
    res.status(403).json({
      code: 'MEDIA_STUDIO_UPGRADE_REQUIRED',
      error: 'Media Studio is not available on the Free plan. Upgrade to Starter or higher to use Media Studio.',
    });
    return;
  }

  const modelRow = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.id = ?`
    )
    .get(parsed.data.modelId) as Record<string, unknown> | undefined;

  if (!modelRow) {
    res.status(404).json({ error: 'Selected image model not found.' });
    return;
  }

  const model = mapModelRow(modelRow, plan);
  const availability = validateStudioModelAvailability(model, 'image');
  if (!availability.valid) {
    res.status(availability.status ?? 503).json({ error: availability.error });
    return;
  }

  if (req.authUser?.role !== 'admin') {
    const access = canAccessModel(plan, model);
    if (!access.allowed) {
      res.status(403).json({ error: access.reason });
      return;
    }
  }

  const imageWeight = getImageQuotaWeight({
    modelId: model.id,
    modelKey: model.modelKey,
    imageSize: parsed.data.imageSize,
  });
  const imageQuotaCheck = await checkUserQuotaBeforeAction({
    userId,
    action: 'image',
    imageWeight,
  });
  if (!imageQuotaCheck.allowed) {
    res.status(429).json({
      code: imageQuotaCheck.code,
      resetsAt: imageQuotaCheck.resetsAt,
      error: imageQuotaCheck.error || `Image quota limit reached for your ${plan.name} plan.`,
    });
    return;
  }

  const resolutionMultiplier =
    parsed.data.imageSize === '4K' ? 1.8 : parsed.data.imageSize === '2K' ? 1.4 : 1;
  const fallbackImageUnitUsd = Number(
    ((model.providerOutputCostPer1m > 0 ? model.providerOutputCostPer1m : 0.04) * resolutionMultiplier).toFixed(4)
  );
  const startedAt = Date.now();
  const idempotencyKey = parsed.data.idempotencyKey || `img:${crypto.randomUUID()}`;

  try {
    const generated = await routeImageGeneration({
      providerSlug: model.providerSlug,
      baseUrl: String(modelRow.base_url || ''),
      modelKey: model.modelKey,
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
      imageSize: parsed.data.imageSize,
      referenceImage: parsed.data.referenceImage,
      useGoogleSearch: parsed.data.useGoogleSearch,
    });

    const finalImageBilling = calculateOpenRouterCredits({
      actualCostUsd: generated.providerCostUsd,
      providerInputCostPer1m: 0,
      providerOutputCostPer1m: 0,
      inputTokens: 0,
      outputTokens: 0,
      fallbackUnitCostUsd: fallbackImageUnitUsd,
      retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
    });
    const finalCreditsUsed = finalImageBilling.creditsUsed;
    const galleryId = 'img-' + crypto.randomUUID();
    let finalBalance = userRow.credits_balance;
    if (finalCreditsUsed > 0) {
      const deductRes = await deductCreditsAtomic({
        userId,
        amount: finalCreditsUsed,
        description: `Image: ${model.displayName}`,
        idempotencyKey: `img:${galleryId}`,
      });
      if (deductRes.ok) {
        finalBalance = deductRes.balanceAfter;
      }
    }

    const latencyMs = Date.now() - startedAt;
    const nowIso = new Date().toISOString();
    const mimeMatch = /^data:([^;]+);base64,/i.exec(generated.imageDataUrl);
    const mimeType = mimeMatch?.[1] || 'image/png';
    const storedMediaValue =
      (await uploadDataUrlToObjectStorage({
        objectKey: buildMediaObjectKey({ userId, kind: 'image', itemId: galleryId, mimeType }),
        dataUrl: generated.imageDataUrl,
      })) || generated.imageDataUrl;

    await db.prepare(`
      INSERT INTO media_gallery (
        id, user_id, kind, prompt, revised_prompt, model_id, model_name,
        aspect_ratio, resolution, duration, interaction_id, mime_type,
        media_data_url, credits_used, created_at
      ) VALUES (?, ?, 'image', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)
    `).run(
      galleryId,
      userId,
      parsed.data.prompt,
      generated.revisedPrompt ?? null,
      model.id,
      model.displayName,
      parsed.data.aspectRatio,
      parsed.data.imageSize ?? null,
      mimeType,
      storedMediaValue,
      finalCreditsUsed,
      nowIso
    );
    // Keep latest 40 images per user (and clean up any pruned R2 objects)
    const evictedImages = await db
      .prepare(
        `SELECT media_data_url FROM media_gallery
         WHERE user_id = ? AND kind = 'image' AND id NOT IN (
           SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'image' ORDER BY created_at DESC LIMIT 40
         )`
      )
      .all(userId, userId) as Array<{ media_data_url: string }>;
    await db.prepare(`
      DELETE FROM media_gallery
      WHERE user_id = ? AND kind = 'image' AND id NOT IN (
        SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'image' ORDER BY created_at DESC LIMIT 40
      )
    `).run(userId, userId);
    for (const evicted of evictedImages) {
      if (isObjectStorageRef(evicted.media_data_url)) {
        void deleteObjectFromStorage(evicted.media_data_url);
      }
    }

    const imageUsageLogId = 'usg-' + crypto.randomUUID();
    const imageInputTokens = estimateTokenCount(parsed.data.prompt);
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'image', ?, 0, ?, ?, ?, 'success', NULL, ?, ?, 0, ?)
    `).run(
      imageUsageLogId,
      userId,
      model.id,
      model.providerSlug,
      imageInputTokens,
      finalCreditsUsed,
      finalImageBilling.providerCostUsd,
      latencyMs,
      idempotencyKey,
      imageWeight,
      nowIso
    );
    scheduleBackgroundAdminCloudSync(2000);

    res.json({
      id: galleryId,
      usageLogId: imageUsageLogId,
      providerSlug: model.providerSlug,
      estimatedCostUsd: finalImageBilling.providerCostUsd,
      inputTokens: imageInputTokens,
      createdAt: nowIso,
      modelName: model.displayName,
      imageDataUrl: generated.imageDataUrl,
      revisedPrompt: generated.revisedPrompt,
      creditsUsed: finalCreditsUsed,
      creditsBalance: finalBalance,
      quotaStatus: await getUserQuotaStatus(userId),
      latencyMs,
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const rawMessage = err instanceof Error ? err.message : 'Image generation failed.';
    console.error('[Image Generation Error]', rawMessage.slice(0, 500));
    const safeMessage = parseFriendlyProviderError(rawMessage, 'image');
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'image', ?, 0, 0, 0, ?, 'error', ?, ?, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      userId,
      model.id,
      model.providerSlug,
      estimateTokenCount(parsed.data.prompt),
      latencyMs,
      rawMessage.slice(0, 400),
      idempotencyKey,
      new Date().toISOString()
    );
    scheduleBackgroundAdminCloudSync(2500);
    res.status(502).json({ error: safeMessage });
  }
});

// AI Magic Video Prompt Enhancer (Gemini 4 Hydrogen)
const videoEnhanceSchema = z.object({
  prompt: z.string().min(2).max(1500),
  style: z.string().max(80).optional(),
  camera: z.string().max(80).optional(),
  motionIntensity: z.enum(['subtle', 'normal', 'dynamic']).optional(),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
});

workspaceRouter.post('/videos/enhance-prompt', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await getRuntimeConfig()).videoStudioEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Video Studio is currently disabled by the administrator.' });
    return;
  }
  if (req.authUser?.role !== 'admin' && await resolveUserPlanSlug(req.authUser!.id) === 'free') {
    res.status(403).json({
      code: 'MEDIA_STUDIO_UPGRADE_REQUIRED',
      error: 'Media Studio is not available on the Free plan. Upgrade to Starter or higher to use Media Studio.',
    });
    return;
  }
  const parsed = videoEnhanceSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Write a short idea first before enhancing.' });
    return;
  }

  try {
    const result = await isProviderActiveBySlug('google')
      ? await enhanceVideoPromptWithGemini(parsed.data)
      : await enhanceVideoPromptWithOpenRouter(parsed.data);
    res.json(result);
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'Unable to enhance video prompt right now.';
    console.error('[Video Enhance Error]', rawMessage.slice(0, 500));
    res.status(502).json({
      error: parseFriendlyProviderError(rawMessage, 'video'),
    });
  }
});

// Video Generation, Image-to-Video, Keyframe Interpolation, and Extension Endpoint (Gemini Omni Flash)
const videoGenSchema = z.object({
  prompt: z.string().min(3).max(4000),
  modelId: z.string().min(1),
  aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
  duration: z.enum(['5s', '8s', '10s', '15s']).default('5s'),
  resolution: z.enum(['360p', '720p', '1080p']).default('720p'),
  referenceImage: z
    .object({
      dataBase64: z.string().min(10),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    })
    .optional(),
  endFrameImage: z
    .object({
      dataBase64: z.string().min(10),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    })
    .optional(),
  previousInteractionId: z.string().min(1).max(200).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

workspaceRouter.post('/videos/generate', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await getRuntimeConfig()).videoStudioEnabled && req.authUser?.role !== 'admin') {
    res.status(403).json({ error: 'Video Studio is currently disabled by the administrator.' });
    return;
  }

  const parsed = videoGenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video prompt.' });
    return;
  }

  const userId = req.authUser!.id;
  await refreshUserBillingCycleIfDue(userId);
  try {
    await learnFromUserActivity({
      userId,
      mode: 'image',
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
    });
  } catch {
    // Non-fatal brain learning failure
  }

  const userRow = await db
    .prepare('SELECT id, credits_balance, plan_id FROM users WHERE id = ?')
    .get(userId) as { id: string; credits_balance: number; plan_id: string } | undefined;
  const planRow = userRow
    ? (await db
        .prepare('SELECT * FROM subscription_plans WHERE id = ?')
        .get(userRow.plan_id) as Record<string, unknown> | undefined)
    : undefined;
  if (!userRow || !planRow) {
    res.status(404).json({ error: 'Account or subscription plan not found.' });
    return;
  }
  const plan = mapPlanRow(planRow);
  if (
    req.authUser?.role !== 'admin' &&
    (plan.slug.trim().toLowerCase() === 'free' || plan.tierLevel <= 0)
  ) {
    res.status(403).json({
      code: 'MEDIA_STUDIO_UPGRADE_REQUIRED',
      error: 'Media Studio is not available on the Free plan. Upgrade to Starter or higher to use Media Studio.',
    });
    return;
  }

  const modelRow = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.id = ?`
    )
    .get(parsed.data.modelId) as Record<string, unknown> | undefined;

  if (!modelRow) {
    res.status(404).json({ error: 'Selected video model not found.' });
    return;
  }

  const model = mapModelRow(modelRow, plan);
  const availability = validateStudioModelAvailability(model, 'video');
  if (!availability.valid) {
    res.status(availability.status ?? 503).json({ error: availability.error });
    return;
  }

  if (req.authUser?.role !== 'admin') {
    const access = canAccessModel(plan, model);
    if (!access.allowed) {
      res.status(403).json({ error: access.reason });
      return;
    }
  }

  const videoQuotaCheck = await checkUserQuotaBeforeAction({
    userId,
    action: 'video',
  });
  if (!videoQuotaCheck.allowed) {
    res.status(429).json({
      code: videoQuotaCheck.code,
      resetsAt: videoQuotaCheck.resetsAt,
      error: videoQuotaCheck.error || `Video quota limit reached for your ${plan.name} plan.`,
    });
    return;
  }

  const startedAt = Date.now();
  const idempotencyKey = parsed.data.idempotencyKey || `vid:${crypto.randomUUID()}`;

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const generated = await routeVideoGeneration({
      providerSlug: model.providerSlug,
      baseUrl: String(modelRow.base_url || ''),
      modelKey: model.modelKey,
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
      duration: parsed.data.duration,
      resolution: parsed.data.resolution,
      referenceImage: parsed.data.referenceImage,
      endFrameImage: parsed.data.endFrameImage,
      previousInteractionId: parsed.data.previousInteractionId,
      signal: abortController.signal,
    });

    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }

    const finalVideoBilling = calculateOpenRouterCredits({
      actualCostUsd: generated.providerCostUsd,
      providerInputCostPer1m: 0,
      providerOutputCostPer1m: 0,
      inputTokens: 0,
      outputTokens: 0,
      fallbackUnitCostUsd: model.providerOutputCostPer1m > 0 ? model.providerOutputCostPer1m : 0.25,
      retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
    });
    const finalCreditsUsed = finalVideoBilling.creditsUsed;
    const galleryId = 'vid-' + crypto.randomUUID();
    let finalBalance = userRow.credits_balance;
    if (finalCreditsUsed > 0) {
      const deductRes = await deductCreditsAtomic({
        userId,
        amount: finalCreditsUsed,
        description: `Video: ${model.displayName}`,
        idempotencyKey: `vid:${galleryId}`,
      });
      if (deductRes.ok) {
        finalBalance = deductRes.balanceAfter;
      }
    }

    const latencyMs = Date.now() - startedAt;
    const nowIso = new Date().toISOString();
    const storedVideoValue =
      (await uploadDataUrlToObjectStorage({
        objectKey: buildMediaObjectKey({
          userId,
          kind: 'video',
          itemId: galleryId,
          mimeType: generated.mimeType,
        }),
        dataUrl: generated.videoDataUrl,
      })) || generated.videoDataUrl;

    await db.prepare(`
      INSERT INTO media_gallery (
        id, user_id, kind, prompt, revised_prompt, model_id, model_name,
        aspect_ratio, resolution, duration, interaction_id, mime_type,
        media_data_url, credits_used, created_at
      ) VALUES (?, ?, 'video', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      galleryId,
      userId,
      parsed.data.prompt,
      model.id,
      model.displayName,
      parsed.data.aspectRatio,
      parsed.data.resolution,
      generated.duration,
      generated.interactionId || null,
      generated.mimeType,
      storedVideoValue,
      finalCreditsUsed,
      nowIso
    );
    // Keep latest 20 videos per user to preserve storage budget (and clean up any pruned R2 objects)
    const evictedVideos = await db
      .prepare(
        `SELECT media_data_url FROM media_gallery
         WHERE user_id = ? AND kind = 'video' AND id NOT IN (
           SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 20
         )`
      )
      .all(userId, userId) as Array<{ media_data_url: string }>;
    await db.prepare(`
      DELETE FROM media_gallery
      WHERE user_id = ? AND kind = 'video' AND id NOT IN (
        SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 20
      )
    `).run(userId, userId);
    for (const evicted of evictedVideos) {
      if (isObjectStorageRef(evicted.media_data_url)) {
        void deleteObjectFromStorage(evicted.media_data_url);
      }
    }

    const videoUsageLogId = 'usg-' + crypto.randomUUID();
    const videoInputTokens = estimateTokenCount(parsed.data.prompt);
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'video', ?, 0, ?, ?, ?, 'success', NULL, ?, 1, 0, ?)
    `).run(
      videoUsageLogId,
      userId,
      model.id,
      model.providerSlug,
      videoInputTokens,
      finalCreditsUsed,
      finalVideoBilling.providerCostUsd,
      latencyMs,
      idempotencyKey,
      nowIso
    );
    scheduleBackgroundAdminCloudSync(2000);

    res.json({
      id: galleryId,
      usageLogId: videoUsageLogId,
      providerSlug: model.providerSlug,
      estimatedCostUsd: finalVideoBilling.providerCostUsd,
      inputTokens: videoInputTokens,
      createdAt: nowIso,
      modelName: model.displayName,
      duration: generated.duration,
      videoDataUrl: generated.videoDataUrl,
      mimeType: generated.mimeType,
      interactionId: generated.interactionId,
      creditsUsed: finalCreditsUsed,
      creditsBalance: finalBalance,
      quotaStatus: await getUserQuotaStatus(userId),
      latencyMs,
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const rawMessage = err instanceof Error ? err.message : 'Video generation failed.';
    console.error('[Video Generation Error]', rawMessage.slice(0, 500));
    const safeMessage = parseFriendlyProviderError(rawMessage, 'video');
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'video', ?, 0, 0, 0, ?, ?, ?, ?, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      userId,
      model.id,
      model.providerSlug,
      estimateTokenCount(parsed.data.prompt),
      latencyMs,
      abortController.signal.aborted ? 'aborted' : 'error',
      rawMessage.slice(0, 400),
      idempotencyKey,
      new Date().toISOString()
    );
    scheduleBackgroundAdminCloudSync(2500);
    if (abortController.signal.aborted || res.writableEnded) {
      return;
    }
    res.status(502).json({ error: safeMessage });
  }
});

// Persistent User Media Gallery (Metadata-first for videos so mobile/PWA never downloads 100MB+ JSON)
workspaceRouter.get('/media/gallery', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const kindParam = req.query.kind === 'video' ? 'video' : req.query.kind === 'image' ? 'image' : null;

  const rows = (
    kindParam === 'video'
      ? await db
          .prepare(
            `SELECT id, user_id, kind, prompt, revised_prompt, model_id, model_name,
                    aspect_ratio, resolution, duration, interaction_id, mime_type,
                    credits_used, created_at
             FROM media_gallery
             WHERE user_id = ? AND kind = 'video'
             ORDER BY created_at DESC LIMIT 20`
          )
          .all(userId)
      : kindParam === 'image'
        ? await db
            .prepare(
              `SELECT * FROM media_gallery WHERE user_id = ? AND kind = 'image' ORDER BY created_at DESC LIMIT 40`
            )
            .all(userId)
        : await db
            .prepare(
              `SELECT id, user_id, kind, prompt, revised_prompt, model_id, model_name,
                      aspect_ratio, resolution, duration, interaction_id, mime_type,
                      CASE WHEN kind = 'video' THEN '' ELSE media_data_url END AS media_data_url,
                      credits_used, created_at
               FROM media_gallery
               WHERE user_id = ?
               ORDER BY created_at DESC LIMIT 40`
            )
            .all(userId)
  ) as Array<Record<string, unknown>>;

  const items: MediaGalleryItem[] = rows.map((r) => {
    const id = String(r.id);
    const kind = r.kind === 'video' ? 'video' : 'image';
    const rawMediaUrl = String(r.media_data_url || '');
    const useStreamingEndpoint = kind === 'video' || isObjectStorageRef(rawMediaUrl);
    return {
      id,
      kind,
      prompt: String(r.prompt),
      revisedPrompt: r.revised_prompt ? String(r.revised_prompt) : null,
      modelId: String(r.model_id),
      modelName: String(r.model_name),
      aspectRatio: String(r.aspect_ratio),
      resolution: r.resolution ? String(r.resolution) : null,
      duration: r.duration ? String(r.duration) : null,
      interactionId: r.interaction_id ? String(r.interaction_id) : null,
      mimeType: String(r.mime_type || (kind === 'video' ? 'video/mp4' : 'image/png')),
      mediaDataUrl: useStreamingEndpoint ? `/api/media/gallery/${encodeURIComponent(id)}/file` : rawMediaUrl,
      creditsUsed: Number(r.credits_used || 0),
      createdAt: String(r.created_at),
    };
  });

  res.json({ items });
});

// Stream individual media binary with HTTP Range support for mobile HTML5 <video> scrubbing
workspaceRouter.get('/media/gallery/:id/file', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const id = String(req.params.id || '').trim();
  if (!id || id.length > 128) {
    res.status(400).json({ error: 'Invalid media item ID.' });
    return;
  }

  const row = await db
    .prepare('SELECT kind, mime_type, media_data_url FROM media_gallery WHERE id = ? AND user_id = ?')
    .get(id, userId) as { kind: string; mime_type: string | null; media_data_url: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Media item not found.' });
    return;
  }

  if (isObjectStorageRef(row.media_data_url)) {
    const remote = await fetchObjectFromStorage({
      storageRef: row.media_data_url,
      rangeHeader: typeof req.headers.range === 'string' ? req.headers.range : undefined,
    });
    if (!remote) {
      res.status(502).json({ error: 'Unable to fetch media asset from object storage.' });
      return;
    }
    const mimeType =
      row.mime_type || remote.contentType || (row.kind === 'video' ? 'video/mp4' : 'image/png');
    res.status(remote.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (remote.contentRange) {
      res.setHeader('Content-Range', remote.contentRange);
    }
    res.setHeader('Content-Length', remote.contentLength || String(remote.buffer.byteLength));
    res.end(remote.buffer);
    return;
  }

  const parsed = parseBase64DataUrl(row.media_data_url);
  if (!parsed) {
    res.status(422).json({ error: 'Stored media payload is invalid.' });
    return;
  }

  const mimeType = row.mime_type || parsed.mimeType || (row.kind === 'video' ? 'video/mp4' : 'image/png');
  const totalSize = parsed.buffer.byteLength;
  const range = parseByteRangeHeader(req.headers.range, totalSize);

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (range.kind === 'invalid') {
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.status(416).end();
    return;
  }

  if (range.kind === 'partial') {
    const chunk = parsed.buffer.subarray(range.start, range.end + 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunk.byteLength));
    res.end(chunk);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  res.end(parsed.buffer);
});

workspaceRouter.delete('/media/gallery/:id', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const id = String(req.params.id || '').trim();
  if (!id || id.length > 128) {
    res.status(400).json({ error: 'Invalid media item ID.' });
    return;
  }
  const existing = await db
    .prepare('SELECT media_data_url FROM media_gallery WHERE id = ? AND user_id = ?')
    .get(id, userId) as { media_data_url: string } | undefined;
  const result = await db
    .prepare('DELETE FROM media_gallery WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Media item not found.' });
    return;
  }
  if (existing && isObjectStorageRef(existing.media_data_url)) {
    void deleteObjectFromStorage(existing.media_data_url);
  }
  res.json({ ok: true });
});

// Usage & Credit Ledger
workspaceRouter.get('/usage', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  await refreshUserBillingCycleIfDue(userId);
  const user = await loadUserProfile(userId);

  const logs = await db
    .prepare(
      `SELECT u.*, m.display_name as model_name
       FROM usage_logs u
       LEFT JOIN ai_models m ON m.id = u.model_id
       WHERE u.user_id = ?
       ORDER BY u.created_at DESC
       LIMIT 60`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const transactions = await db
    .prepare(
      `SELECT * FROM credit_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 60`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const totals = await db
    .prepare(
      `SELECT COUNT(*) as total_requests,
              COALESCE(SUM(input_tokens + output_tokens), 0) as total_tokens,
              COALESCE(SUM(credits_used), 0) as total_credits_used
       FROM usage_logs WHERE user_id = ?`
    )
    .get(userId) as { total_requests: number; total_tokens: number; total_credits_used: number };

  res.json({
    user,
    totals: {
      totalRequests: totals.total_requests,
      totalTokens: totals.total_tokens,
      totalCreditsUsed: totals.total_credits_used,
    },
    usageLogs: logs.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      conversationId: r.conversation_id ? String(r.conversation_id) : null,
      modelId: String(r.model_id),
      modelName: String(r.model_name ?? r.model_id),
      providerSlug: String(r.provider_slug),
      mode: String(r.mode),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      creditsUsed: Number(r.credits_used),
      estimatedCostUsd: Number(r.estimated_cost_usd),
      latencyMs: Number(r.latency_ms),
      status: String(r.status),
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: String(r.created_at),
    })),
    transactions: transactions.map((t) => ({
      id: String(t.id),
      userId: String(t.user_id),
      amount: Number(t.amount),
      balanceAfter: Number(t.balance_after),
      type: String(t.type),
      description: String(t.description),
      createdAt: String(t.created_at),
    })),
  });
});

// Subscriptions, Billing History & Real Payment Gateway Checkout
workspaceRouter.get('/billing', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const user = await loadUserProfile(userId);
  const planRows = await db
    .prepare('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;
  const paymentRows = await db
    .prepare(
      `SELECT pay.*, pl.name as plan_name
       FROM payments pay
       LEFT JOIN subscription_plans pl ON pl.id = pay.plan_id
       WHERE pay.user_id = ?
       ORDER BY pay.created_at DESC
       LIMIT 50`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const activeSub = await db
    .prepare(
      `SELECT s.*, pl.name as plan_name
       FROM subscriptions s
       JOIN subscription_plans pl ON pl.id = s.plan_id
       WHERE s.user_id = ?
       ORDER BY s.created_at DESC
       LIMIT 1`
    )
    .get(userId) as Record<string, unknown> | undefined;

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    user,
    plans: planRows.map(mapPlanRow),
    creditPacks: (await getCreditPacks()).filter((p) => p.isActive),
    yearlyDiscountBadgePercent: await getYearlyDiscountBadgePercent(),
    manualPayment: await getManualPaymentConfig(),
    promoCampaign: await getPromoCampaignConfig(),
    subscription: activeSub
      ? {
          id: String(activeSub.id),
          userId: String(activeSub.user_id),
          planId: String(activeSub.plan_id),
          planName: String(activeSub.plan_name),
          billingCycle: String(activeSub.billing_cycle),
          status: String(activeSub.status),
          gateway: String(activeSub.gateway),
          externalSubId: activeSub.external_sub_id ? String(activeSub.external_sub_id) : null,
          currentPeriodStart: String(activeSub.current_period_start),
          currentPeriodEnd: String(activeSub.current_period_end),
          createdAt: String(activeSub.created_at),
        }
      : null,
    payments: paymentRows.map((p) => {
      const meta = parseManualPaymentMetadata(p.metadata_json) as Record<string, unknown> | null;
      const packName = typeof meta?.creditPackName === 'string' ? meta.creditPackName : null;
      return {
        id: String(p.id),
        userId: String(p.user_id),
        planId: String(p.plan_id),
        planName: packName || String(p.plan_name ?? p.plan_id),
        billingCycle: String(p.billing_cycle),
        amountUsd: Number(p.amount_usd),
        currency: String(p.currency),
        gateway: String(p.gateway),
        gatewaySessionId: p.gateway_session_id ? String(p.gateway_session_id) : null,
        status: String(p.status),
        manualMeta: meta,
        createdAt: String(p.created_at),
      };
    }),
  });
});

const manualPaymentSubmitSchema = z.object({
  planId: z.string().min(1).max(80),
  creditPackId: z.string().min(1).max(80).optional(),
  billingCycle: z.enum(['monthly', 'yearly']),
  method: z.enum(['bkash', 'nagad']),
  senderNumber: z.string().min(1).max(30),
  trxId: z.string().min(1).max(50),
  note: z.string().max(200).optional(),
});

workspaceRouter.post(
  '/payments/manual/submit',
  requireAuth,
  manualPaymentRateLimit,
  async (req, res) => {
    if (await enforceMaintenanceGate(req, res)) return;

    const parsed = manualPaymentSubmitSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid manual payment submission.',
      });
      return;
    }

    const cfg = await getManualPaymentConfig();
    if (!cfg.enabled) {
      res.status(503).json({
        error: 'Manual bKash / Nagad payments are currently disabled by the administrator.',
      });
      return;
    }

    const { planId, creditPackId, billingCycle, method } = parsed.data;
    const methodLabel = method === 'bkash' ? 'bKash' : 'Nagad';
    if (!isManualMethodReady(cfg, method)) {
      res.status(503).json({
        error: `Manual ${methodLabel} receiver number is not configured yet. Please contact the administrator.`,
      });
      return;
    }

    const senderCheck = validateBdMobileNumber(parsed.data.senderNumber);
    if (!senderCheck.valid || !senderCheck.normalized) {
      res.status(400).json({ error: senderCheck.error });
      return;
    }

    const trxCheck = validateTrxId(parsed.data.trxId);
    if (!trxCheck.valid || !trxCheck.normalized) {
      res.status(400).json({ error: trxCheck.error });
      return;
    }

    const selectedPack = creditPackId
      ? (await getCreditPacks()).find((pk) => pk.id === creditPackId && pk.isActive)
      : undefined;
    if (creditPackId && !selectedPack) {
      res.status(404).json({ error: 'Selected credit pack not found or inactive.' });
      return;
    }

    const planRow = selectedPack
      ? (await db
          .prepare('SELECT * FROM subscription_plans WHERE id = ? OR slug = ? LIMIT 1')
          .get(req.authUser!.plan_id, 'free') as Record<string, unknown> | undefined)
      : (await db
          .prepare('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1')
          .get(planId) as Record<string, unknown> | undefined);
    if (!planRow) {
      res.status(404).json({ error: 'Selected plan not found or inactive.' });
      return;
    }
    const plan = mapPlanRow(planRow);
    const pricing = calculatePlanEffectivePricing(plan, await getPromoCampaignConfig());
    const amountUsd = selectedPack
      ? selectedPack.priceUsd
      : billingCycle === 'yearly'
        ? pricing.yearlyEffectiveUsd
        : pricing.monthlyEffectiveUsd;
    const originalAmountUsd = selectedPack
      ? selectedPack.priceUsd
      : billingCycle === 'yearly'
        ? pricing.yearlyOriginalUsd
        : pricing.monthlyOriginalUsd;
    const discountPercent = selectedPack
      ? 0
      : billingCycle === 'yearly'
        ? pricing.yearlyDiscountPercent
        : pricing.monthlyDiscountPercent;
    if (amountUsd <= 0) {
      res.status(400).json({ error: 'Free plans do not require manual payment.' });
      return;
    }

    const userId = req.authUser!.id;
    const pendingCount = (
      await db
        .prepare(
          "SELECT COUNT(*) as c FROM payments WHERE user_id = ? AND gateway = 'manual' AND status = 'pending'"
        )
        .get(userId) as { c: number }
    ).c;
    if (pendingCount >= 3) {
      res.status(429).json({
        error:
          'You already have 3 pending manual payment requests awaiting admin review. Please wait for verification before submitting another.',
      });
      return;
    }

    const sessionKey = buildManualGatewaySessionKey(method, trxCheck.normalized);
    const duplicate = await db
      .prepare(
        "SELECT id, status FROM payments WHERE gateway_session_id = ? AND status IN ('pending', 'verified') LIMIT 1"
      )
      .get(sessionKey) as { id: string; status: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: `Transaction ID ${trxCheck.normalized} has already been submitted (${duplicate.status}). Please double-check your ${methodLabel} TrxID.`,
      });
      return;
    }

    const receiverNumber = method === 'bkash' ? cfg.bkashNumber : cfg.nagadNumber;
    const accountType = method === 'bkash' ? cfg.bkashAccountType : cfg.nagadAccountType;
    const bdtAmount = calculateManualBdtAmount(amountUsd, cfg.bdtRate);
    const cleanNote = parsed.data.note?.trim() ? parsed.data.note.trim().slice(0, 200) : undefined;

    const paymentId = 'pay-' + crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const manualMeta = {
      manualMethod: method,
      senderNumber: senderCheck.normalized,
      trxId: trxCheck.normalized,
      bdtAmount,
      bdtRate: cfg.bdtRate,
      receiverNumber,
      accountType,
      ...(discountPercent > 0
        ? {
            originalAmountUsd,
            discountPercent,
            ...(pricing.campaignTitle ? { promoTitle: pricing.campaignTitle } : {}),
          }
        : {}),
      ...(selectedPack
        ? {
            purchaseType: 'credit_pack',
            creditPackId: selectedPack.id,
            creditPackName: selectedPack.name,
            creditPackCredits: selectedPack.credits,
          }
        : {}),
      ...(cleanNote ? { note: cleanNote } : {}),
    };

    await db.prepare(`
      INSERT INTO payments (
        id, user_id, plan_id, billing_cycle, amount_usd, currency, gateway,
        gateway_session_id, status, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'BDT', 'manual', ?, 'pending', ?, ?, ?)
    `).run(
      paymentId,
      userId,
      plan.id,
      billingCycle,
      amountUsd,
      sessionKey,
      JSON.stringify(manualMeta),
      nowIso,
      nowIso
    );

    const itemDisplayName = selectedPack ? selectedPack.name : plan.name;
    res.status(201).json({
      ok: true,
      message: `${methodLabel} payment (TrxID: ${trxCheck.normalized}, ৳${bdtAmount.toLocaleString()}) submitted for admin verification. ${selectedPack ? `${selectedPack.credits.toLocaleString()} credits will be added` : `Your ${plan.name} plan will activate`} once approved.`,
      payment: {
        id: paymentId,
        userId,
        planId: plan.id,
        planName: itemDisplayName,
        billingCycle,
        amountUsd,
        currency: 'BDT',
        gateway: 'manual',
        gatewaySessionId: sessionKey,
        status: 'pending',
        manualMeta,
        createdAt: nowIso,
      },
    });
  }
);

const checkoutSchema = z.object({
  planId: z.string().min(1),
  billingCycle: z.enum(['monthly', 'yearly']),
  gateway: z.string().optional(),
});

workspaceRouter.post('/payments/checkout', requireAuth, async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid checkout request.' });
    return;
  }

  const planRow = await db
    .prepare('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1')
    .get(parsed.data.planId) as Record<string, unknown> | undefined;
  if (!planRow) {
    res.status(404).json({ error: 'Selected plan not found or inactive.' });
    return;
  }
  const plan = mapPlanRow(planRow);

  const checkoutPricing = calculatePlanEffectivePricing(plan, await getPromoCampaignConfig());
  const amountUsd =
    parsed.data.billingCycle === 'yearly'
      ? checkoutPricing.yearlyEffectiveUsd
      : checkoutPricing.monthlyEffectiveUsd;
  if (amountUsd <= 0) {
    const nowIso = new Date().toISOString();
    await db.prepare(
      'UPDATE users SET plan_id = ?, billing_cycle = ?, updated_at = ? WHERE id = ?'
    ).run(plan.id, parsed.data.billingCycle, nowIso, req.authUser!.id);
    res.json({
      status: 'switched_free',
      message: `Switched to ${plan.name} plan.`,
      user: await loadUserProfile(req.authUser!.id),
    });
    return;
  }

  res.status(400).json({
    error: 'Automated payment gateways are disabled. Please submit your payment via Manual bKash or Nagad.',
  });
});

workspaceRouter.post('/subscriptions/cancel', requireAuth, async (req, res) => {
  const freePlan = await db
    .prepare("SELECT id FROM subscription_plans WHERE slug = 'free' LIMIT 1")
    .get() as { id: string } | undefined;
  const nowIso = new Date().toISOString();
  await db.prepare(
    "UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE user_id = ? AND status = 'active'"
  ).run(nowIso, req.authUser!.id);
  if (freePlan) {
    await db.prepare('UPDATE users SET plan_id = ?, updated_at = ? WHERE id = ?').run(
      freePlan.id,
      nowIso,
      req.authUser!.id
    );
  }
  res.json({ ok: true, user: await loadUserProfile(req.authUser!.id) });
});

const previewBuildRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 90,
  keyPrefix: 'preview-build',
});

const previewSessionSchema = z.object({
  sessionId: z.string().max(64).optional(),
  title: z.string().min(1).max(120).default('Next.js App'),
  kind: z.enum(['html', 'react', 'svg', 'code']).default('react'),
  framework: z.string().max(32).optional(),
  entryFilePath: z.string().max(240).optional(),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(240),
        language: z.string().max(40).default('tsx'),
        content: z.string().max(300_000),
      })
    )
    .min(1)
    .max(40),
});

workspaceRouter.post('/preview/session', optionalAuth, previewBuildRateLimiter, async (req, res) => {
  if (!req.authUser) {
    const runtime = await getRuntimeConfig();
    const guestHeader =
      typeof req.headers['x-guest-id'] === 'string' ? req.headers['x-guest-id'].trim() : '';
    const hasValidGuestHeader = /^[a-zA-Z0-9_-]{8,80}$/.test(guestHeader);
    const activeGuestLimit = runtime.guestChatLimit ?? GUEST_FREE_CHAT_LIMIT;
    if (!runtime.guestChatEnabled || activeGuestLimit <= 0 || !hasValidGuestHeader) {
      res.status(401).json({
        error: 'Sign in or start a guest chat session to build live previews.',
      });
      return;
    }
  }

  const parsed = previewSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preview project payload.' });
    return;
  }
  try {
    const built = await buildPreviewSession({
      sessionId: parsed.data.sessionId,
      title: parsed.data.title,
      kind: parsed.data.kind,
      framework: parsed.data.framework,
      entryFilePath: parsed.data.entryFilePath,
      files: parsed.data.files,
    });
    const host = (req.hostname || '').toLowerCase();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').trim().toLowerCase();
    const originHeader = String(req.headers.origin || '').toLowerCase();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    const isProxiedOrHttps =
      req.secure ||
      forwardedProto.includes('https') ||
      originHeader.startsWith('https://') ||
      (Boolean(forwardedHost) &&
        !forwardedHost.startsWith('localhost') &&
        !forwardedHost.startsWith('127.0.0.1'));
    const previewPort = built.localPort ?? getActivePreviewPort();
    const url =
      isLocalHost && !isProxiedOrHttps && previewPort
        ? `http://${host}:${previewPort}${built.relativePath}`
        : `/preview-site${built.relativePath}`;

    res.json({
      sessionId: built.sessionId,
      url,
      localPort: previewPort,
      routes: built.routes,
      compileError: built.compileError,
      compileTimeMs: built.compileTimeMs,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to start preview runtime.',
    });
  }
});

// ============================================================================
// User MCP (Model Context Protocol) Connector Endpoints
// ============================================================================

const mcpManageRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 25,
  keyPrefix: 'mcp-manage',
});

const userCreateMcpServerSchema = z.object({
  name: z.string().trim().min(2, 'Server name must be at least 2 characters.').max(80),
  description: z.string().trim().max(240).optional().default(''),
  endpointUrl: z.string().trim().min(8).max(500),
  authHeaderName: z.string().trim().max(80).nullable().optional(),
  authHeaderValue: z.string().trim().max(1000).nullable().optional(),
});

const userUpdateMcpServerSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(240).optional(),
  endpointUrl: z.string().trim().min(8).max(500).optional(),
  authHeaderName: z.string().trim().max(80).nullable().optional(),
  authHeaderValue: z.string().trim().max(1000).nullable().optional(),
  clearAuthHeader: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
});

async function resolveUserPlanSlug(userId: string): Promise<string> {
  const row = await db
    .prepare(
      `SELECT p.slug
       FROM users u
       LEFT JOIN subscription_plans p ON p.id = u.plan_id
       WHERE u.id = ?`
    )
    .get(userId) as { slug?: string } | undefined;
  return String(row?.slug || 'free').trim().toLowerCase();
}

workspaceRouter.get('/mcp/servers', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = await resolveUserPlanSlug(userId);
  const cfg = await getMcpGlobalConfig();

  const planAllowed = isPlanAllowedForMcp(planSlug, cfg.allowedPlanSlugs, isAdmin);
  const enabled = cfg.enabled || isAdmin;
  const servers =
    enabled && planAllowed
      ? await listAccessibleMcpServersForUser(userId, planSlug, isAdmin)
      : [];

  res.json({
    enabled,
    planAllowed,
    allowCustomUserServers: (cfg.allowCustomUserServers || isAdmin) && enabled && planAllowed,
    maxCustomServersPerUser: cfg.maxCustomServersPerUser,
    planSlug,
    servers,
  });
});

workspaceRouter.post('/mcp/servers', requireAuth, mcpManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = await resolveUserPlanSlug(userId);
  const cfg = await getMcpGlobalConfig();

  if (!cfg.enabled && !isAdmin) {
    res.status(403).json({ error: 'MCP connectors are currently disabled by the administrator.' });
    return;
  }
  if (!isPlanAllowedForMcp(planSlug, cfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({ error: 'Upgrade your plan to unlock MCP connectors.' });
    return;
  }
  if (!cfg.allowCustomUserServers && !isAdmin) {
    res.status(403).json({ error: 'Custom user MCP servers are disabled by the administrator.' });
    return;
  }

  const parsed = userCreateMcpServerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MCP server details.' });
    return;
  }

  const ownCount = (
    await db
      .prepare(`SELECT COUNT(*) as c FROM mcp_servers WHERE scope = 'user' AND owner_user_id = ?`)
      .get(userId) as { c: number }
  ).c;
  if (!isAdmin && ownCount >= cfg.maxCustomServersPerUser) {
    res.status(400).json({
      error: `You can add up to ${cfg.maxCustomServersPerUser} custom MCP servers. Delete one before adding another.`,
    });
    return;
  }

  const urlCheck = await validateMcpEndpointUrl(parsed.data.endpointUrl);
  if (!urlCheck.ok) {
    res.status(400).json({ error: urlCheck.error || 'Invalid MCP endpoint URL.' });
    return;
  }

  const rawToken = parsed.data.authHeaderValue?.trim() || '';
  const headerName = rawToken ? parsed.data.authHeaderName?.trim() || 'Authorization' : null;
  const headerEncrypted = rawToken ? encryptMcpSecret(rawToken) : null;

  const discovery = await discoverRemoteMcpTools({
    endpointUrl: urlCheck.url,
    authHeaderName: headerName || undefined,
    authHeaderValue: rawToken || undefined,
  });

  const discoveredTools = discovery.ok ? discovery.tools : [];
  const discoveryError = discovery.ok ? null : discovery.error;

  const now = new Date().toISOString();
  const id = 'mcp-usr-' + crypto.randomUUID().slice(0, 12);
  await db.prepare(`
    INSERT INTO mcp_servers (
      id, scope, owner_user_id, name, description, connector_type, endpoint_url,
      auth_header_name, auth_header_encrypted, is_enabled, is_verified,
      allowed_plan_slugs_json, discovered_tools_json, last_tested_at, last_status, last_error,
      created_at, updated_at
    ) VALUES (?, 'user', ?, ?, ?, 'remote_http', ?, ?, ?, 1, 0, '[]', ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    parsed.data.name,
    parsed.data.description,
    urlCheck.url,
    headerName,
    headerEncrypted,
    JSON.stringify(discoveredTools),
    now,
    discovery.ok ? 'connected' : 'error',
    discoveryError,
    now,
    now
  );

  const createdRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({
    ok: true,
    server: mapMcpServerRow(createdRow),
    discoveryOk: discovery.ok,
    discoveryError,
  });
});

workspaceRouter.patch('/mcp/servers/:id', requireAuth, mcpManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const existing = await db
    .prepare(`SELECT * FROM mcp_servers WHERE id = ? AND scope = 'user' AND owner_user_id = ?`)
    .get(req.params.id, userId) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Custom MCP server not found.' });
    return;
  }

  const parsed = userUpdateMcpServerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    return;
  }

  let nextEndpoint = String(existing.endpoint_url || '');
  if (typeof parsed.data.endpointUrl === 'string') {
    const urlCheck = await validateMcpEndpointUrl(parsed.data.endpointUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: urlCheck.error || 'Invalid MCP endpoint URL.' });
      return;
    }
    nextEndpoint = urlCheck.url;
  }

  let nextAuthName = existing.auth_header_name ? String(existing.auth_header_name) : null;
  let nextAuthEncrypted = existing.auth_header_encrypted ? String(existing.auth_header_encrypted) : null;

  if (parsed.data.clearAuthHeader) {
    nextAuthName = null;
    nextAuthEncrypted = null;
  } else if (typeof parsed.data.authHeaderValue === 'string' && parsed.data.authHeaderValue.trim()) {
    nextAuthName = parsed.data.authHeaderName?.trim() || nextAuthName || 'Authorization';
    nextAuthEncrypted = encryptMcpSecret(parsed.data.authHeaderValue.trim());
  }

  const connectionSettingsChanged =
    typeof parsed.data.endpointUrl === 'string' ||
    parsed.data.clearAuthHeader === true ||
    (typeof parsed.data.authHeaderValue === 'string' && parsed.data.authHeaderValue.trim().length > 0) ||
    parsed.data.authHeaderName !== undefined;

  let nextToolsJson = String(existing.discovered_tools_json || '[]');
  let nextLastTestedAt = existing.last_tested_at ? String(existing.last_tested_at) : null;
  let nextLastStatus = String(existing.last_status || 'untested');
  let nextLastError = existing.last_error ? String(existing.last_error) : null;

  if (connectionSettingsChanged) {
    const rawDecrypted =
      nextAuthEncrypted && nextAuthEncrypted.trim() ? decryptMcpSecret(nextAuthEncrypted) : '';
    const discovery = await discoverRemoteMcpTools({
      endpointUrl: nextEndpoint,
      authHeaderName: nextAuthName || undefined,
      authHeaderValue: rawDecrypted || undefined,
    });
    nextLastTestedAt = new Date().toISOString();
    if (discovery.ok) {
      nextToolsJson = JSON.stringify(discovery.tools);
      nextLastStatus = 'connected';
      nextLastError = null;
    } else {
      nextLastStatus = 'error';
      nextLastError = discovery.error;
    }
  }

  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE mcp_servers
    SET name = ?,
        description = ?,
        endpoint_url = ?,
        auth_header_name = ?,
        auth_header_encrypted = ?,
        is_enabled = ?,
        discovered_tools_json = ?,
        last_tested_at = ?,
        last_status = ?,
        last_error = ?,
        updated_at = ?
    WHERE id = ? AND owner_user_id = ?
  `).run(
    parsed.data.name ?? String(existing.name),
    parsed.data.description ?? String(existing.description || ''),
    nextEndpoint,
    nextAuthName,
    nextAuthEncrypted,
    parsed.data.isEnabled !== undefined ? (parsed.data.isEnabled ? 1 : 0) : Number(existing.is_enabled),
    nextToolsJson,
    nextLastTestedAt,
    nextLastStatus,
    nextLastError,
    now,
    existing.id,
    userId
  );

  const updatedRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(existing.id) as Record<string, unknown>;
  res.json({ ok: true, server: mapMcpServerRow(updatedRow) });
});

workspaceRouter.post('/mcp/servers/:id/test', requireAuth, mcpManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = await resolveUserPlanSlug(userId);
  const cfg = await getMcpGlobalConfig();

  if ((!cfg.enabled && !isAdmin) || !isPlanAllowedForMcp(planSlug, cfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({ error: 'MCP connectors are not available on your current plan.' });
    return;
  }

  const existing = await db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(req.params.id) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: 'MCP server not found.' });
    return;
  }

  const isOwn = existing.scope === 'user' && String(existing.owner_user_id || '') === userId;
  const isGlobal = existing.scope === 'global' && Boolean(existing.is_enabled);
  if (!isOwn && !isGlobal) {
    res.status(404).json({ error: 'MCP server not found.' });
    return;
  }

  const mapped = mapMcpServerRow(existing);
  if (isGlobal && !isPlanAllowedForMcp(planSlug, mapped.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({ error: 'Upgrade your plan to use this MCP connector.' });
    return;
  }

  const decryptedToken =
    typeof existing.auth_header_encrypted === 'string' && existing.auth_header_encrypted.trim()
      ? decryptMcpSecret(existing.auth_header_encrypted)
      : '';

  const testRes = await testMcpServerConnection({
    id: mapped.id,
    slug: mapped.slug,
    name: mapped.name,
    description: mapped.description,
    connectorType: mapped.connectorType,
    endpointUrl: mapped.endpointUrl,
    authHeaderName: mapped.authHeaderName || 'Authorization',
    authHeaderValue: decryptedToken,
    discoveredTools: mapped.discoveredTools,
  });

  if (isOwn || isAdmin) {
    const now = new Date().toISOString();
    const nextDiscoveredJson =
      testRes.ok || testRes.tools.length > 0
        ? JSON.stringify(testRes.tools)
        : String(existing.discovered_tools_json || '[]');
    await db.prepare(`
      UPDATE mcp_servers
      SET discovered_tools_json = ?,
          last_tested_at = ?,
          last_status = ?,
          last_error = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      nextDiscoveredJson,
      now,
      testRes.ok ? 'connected' : 'error',
      testRes.ok ? null : testRes.error || 'Connection test failed.',
      now,
      existing.id
    );
  }

  const freshRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(existing.id) as Record<string, unknown>;
  res.json({
    ok: testRes.ok,
    detail: testRes.ok
      ? `Connected (${testRes.tools.length} tools ready)`
      : testRes.error || 'Connection test failed.',
    error: testRes.error || null,
    server: mapMcpServerRow(freshRow),
  });
});

workspaceRouter.delete('/mcp/servers/:id', requireAuth, mcpManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const info = await db
    .prepare(`DELETE FROM mcp_servers WHERE id = ? AND scope = 'user' AND owner_user_id = ?`)
    .run(req.params.id, userId);

  if (info.changes === 0) {
    res.status(404).json({ error: 'Custom MCP server not found.' });
    return;
  }

  res.json({ ok: true });
});

const startMcpOAuthSchema = z.object({
  presetId: z.string().trim().max(80).optional(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional().default(''),
  endpointUrl: z.string().trim().min(8).max(500),
});

async function upsertUserConnectedMcpServer(params: {
  userId: string;
  name: string;
  description: string;
  endpointUrl: string;
  authHeaderName: string | null;
  authHeaderEncrypted: string | null;
  discoveredTools: Array<{ name: string; description: string }>;
  discoveryOk: boolean;
  discoveryError: string | null;
}): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const existing = await db
    .prepare(
      `SELECT id FROM mcp_servers
       WHERE scope = 'user' AND owner_user_id = ?
         AND (LOWER(endpoint_url) = LOWER(?) OR LOWER(name) = LOWER(?))
       LIMIT 1`
    )
    .get(params.userId, params.endpointUrl, params.name) as { id: string } | undefined;

  if (existing) {
    await db.prepare(`
      UPDATE mcp_servers
      SET name = ?,
          description = ?,
          endpoint_url = ?,
          auth_header_name = ?,
          auth_header_encrypted = ?,
          is_enabled = 1,
          discovered_tools_json = ?,
          last_tested_at = ?,
          last_status = ?,
          last_error = ?,
          updated_at = ?
      WHERE id = ? AND owner_user_id = ?
    `).run(
      params.name,
      params.description,
      params.endpointUrl,
      params.authHeaderName,
      params.authHeaderEncrypted,
      JSON.stringify(params.discoveredTools),
      now,
      params.discoveryOk ? 'connected' : 'error',
      params.discoveryError,
      now,
      existing.id,
      params.userId
    );
    return await db
      .prepare('SELECT * FROM mcp_servers WHERE id = ?')
      .get(existing.id) as Record<string, unknown>;
  }

  const id = 'mcp-usr-' + crypto.randomUUID().slice(0, 12);
  await db.prepare(`
    INSERT INTO mcp_servers (
      id, scope, owner_user_id, name, description, connector_type, endpoint_url,
      auth_header_name, auth_header_encrypted, is_enabled, is_verified,
      allowed_plan_slugs_json, discovered_tools_json, last_tested_at, last_status, last_error,
      created_at, updated_at
    ) VALUES (?, 'user', ?, ?, ?, 'remote_http', ?, ?, ?, 1, 0, '[]', ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.userId,
    params.name,
    params.description,
    params.endpointUrl,
    params.authHeaderName,
    params.authHeaderEncrypted,
    JSON.stringify(params.discoveredTools),
    now,
    params.discoveryOk ? 'connected' : 'error',
    params.discoveryError,
    now,
    now
  );
  return await db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(id) as Record<string, unknown>;
}

const MCP_OAUTH_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: MCP_OAUTH_CALLBACK_PATH,
};

workspaceRouter.post('/mcp/oauth/start', requireAuth, mcpManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = await resolveUserPlanSlug(userId);
  const cfg = await getMcpGlobalConfig();

  if (!cfg.enabled && !isAdmin) {
    res.status(403).json({ error: 'MCP connectors are currently disabled by the administrator.' });
    return;
  }
  if (!isPlanAllowedForMcp(planSlug, cfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({ error: 'Upgrade your plan to unlock MCP connectors.' });
    return;
  }
  if (!cfg.allowCustomUserServers && !isAdmin) {
    res.status(403).json({ error: 'Connecting external MCP servers is disabled by the administrator.' });
    return;
  }

  const parsed = startMcpOAuthSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid connector details.' });
    return;
  }

  const urlCheck = await validateMcpEndpointUrl(parsed.data.endpointUrl);
  if (!urlCheck.ok) {
    res.status(400).json({ error: urlCheck.error || 'Invalid HTTPS MCP endpoint URL.' });
    return;
  }

  // Enforce per-user limit only when creating a brand-new connection
  const alreadyExists = await db
    .prepare(
      `SELECT id FROM mcp_servers
       WHERE scope = 'user' AND owner_user_id = ?
         AND (LOWER(endpoint_url) = LOWER(?) OR LOWER(name) = LOWER(?))
       LIMIT 1`
    )
    .get(userId, urlCheck.url, parsed.data.name) as { id: string } | undefined;

  if (!alreadyExists && !isAdmin) {
    const ownCount = (
      await db
        .prepare(`SELECT COUNT(*) as c FROM mcp_servers WHERE scope = 'user' AND owner_user_id = ?`)
        .get(userId) as { c: number }
    ).c;
    if (ownCount >= cfg.maxCustomServersPerUser) {
      res.status(400).json({
        error: `You can connect up to ${cfg.maxCustomServersPerUser} external connectors. Disconnect one before adding another.`,
      });
      return;
    }
  }

  const redirectUri = getMcpOAuthRedirectUri();

  // 1) Fast path: public / no-sign-in MCP server (e.g., Cloudflare Docs)
  const publicProbe = await discoverRemoteMcpTools({ endpointUrl: urlCheck.url });
  if (publicProbe.ok && publicProbe.tools.length > 0) {
    const savedRow = await upsertUserConnectedMcpServer({
      userId,
      name: parsed.data.name,
      description: parsed.data.description,
      endpointUrl: urlCheck.url,
      authHeaderName: null,
      authHeaderEncrypted: null,
      discoveredTools: publicProbe.tools,
      discoveryOk: true,
      discoveryError: null,
    });
    res.json({
      mode: 'connected',
      server: mapMcpServerRow(savedRow),
      redirectUri,
    });
    return;
  }

  // 2) MCP OAuth 2.1 Auto-Discovery (RFC 9728 + RFC 8414) + Dynamic Client Registration (RFC 7591)
  const metaRes = await discoverMcpOAuthMetadata(urlCheck.url);
  if (!metaRes.ok) {
    res.json({
      mode: 'manual_required',
      reason: metaRes.reason,
      redirectUri,
    });
    return;
  }

  const clientRes = await resolveMcpOAuthClient({
    presetId: parsed.data.presetId,
    registrationEndpoint: metaRes.metadata.registrationEndpoint,
    redirectUri,
  });

  if (!clientRes.ok) {
    res.json({
      mode: 'manual_required',
      reason: clientRes.reason,
      redirectUri,
    });
    return;
  }

  const { codeVerifier, codeChallenge } = generatePkcePair();
  const { state, nonce } = createMcpOAuthState({
    userId,
    name: parsed.data.name,
    description: parsed.data.description,
    endpointUrl: urlCheck.url,
    tokenEndpoint: metaRes.metadata.tokenEndpoint,
    clientId: clientRes.clientId,
    clientSecret: clientRes.clientSecret,
    codeVerifier,
    redirectUri,
    resource: metaRes.metadata.resource,
  });

  // Unpartitioned SameSite=None Secure HttpOnly cookie so top-level OAuth popup shares jar with iframe
  res.cookie(MCP_OAUTH_STATE_COOKIE_NAME, nonce, {
    ...MCP_OAUTH_STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const authParams = new URLSearchParams({
    response_type: 'code',
    client_id: clientRes.clientId,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });
  if (metaRes.metadata.scopesSupported && metaRes.metadata.scopesSupported.length > 0) {
    authParams.set('scope', metaRes.metadata.scopesSupported.slice(0, 12).join(' '));
  }
  if (metaRes.metadata.resource) {
    authParams.set('resource', metaRes.metadata.resource);
  }

  const sep = metaRes.metadata.authorizationEndpoint.includes('?') ? '&' : '?';
  const authorizeUrl = `${metaRes.metadata.authorizationEndpoint}${sep}${authParams.toString()}`;

  res.json({
    mode: 'oauth',
    authorizeUrl,
    redirectUri,
  });
});

export async function handleMcpOAuthCallback(req: Request, res: Response): Promise<void> {
  const oauthError = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const oauthErrorDesc =
    typeof req.query['error_description'] === 'string' ? req.query['error_description'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookieHeader(req.headers.cookie);
  const stateNonce = cookies[MCP_OAUTH_STATE_COOKIE_NAME];

  res.clearCookie(MCP_OAUTH_STATE_COOKIE_NAME, MCP_OAUTH_STATE_COOKIE_BASE);

  if (oauthError) {
    res
      .status(400)
      .type('html')
      .send(
        renderMcpOAuthCallbackHtml({
          success: false,
          errorMessage: oauthErrorDesc || oauthError,
        })
      );
    return;
  }

  const pending = consumeMcpOAuthState(state, stateNonce);
  if (!code || !pending) {
    res
      .status(400)
      .type('html')
      .send(
        renderMcpOAuthCallbackHtml({
          success: false,
          errorMessage: 'Authorization session expired or invalid state. Please click Connect again.',
        })
      );
    return;
  }

  try {
    const tokenRes = await exchangeMcpOAuthCode({
      tokenEndpoint: pending.tokenEndpoint,
      code,
      redirectUri: pending.redirectUri,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      codeVerifier: pending.codeVerifier,
      resource: pending.resource,
    });

    if (!tokenRes.ok) {
      res
        .status(400)
        .type('html')
        .send(
          renderMcpOAuthCallbackHtml({
            success: false,
            errorMessage: tokenRes.error,
          })
        );
      return;
    }

    const bearerValue = `Bearer ${tokenRes.accessToken}`;
    const encrypted = encryptMcpSecret(bearerValue);

    const discovery = await discoverRemoteMcpTools({
      endpointUrl: pending.endpointUrl,
      authHeaderName: 'Authorization',
      authHeaderValue: bearerValue,
    });

    const savedRow = await upsertUserConnectedMcpServer({
      userId: pending.userId,
      name: pending.name,
      description: pending.description,
      endpointUrl: pending.endpointUrl,
      authHeaderName: 'Authorization',
      authHeaderEncrypted: encrypted,
      discoveredTools: discovery.ok ? discovery.tools : [],
      discoveryOk: discovery.ok,
      discoveryError: discovery.ok ? null : discovery.error,
    });

    const mapped = mapMcpServerRow(savedRow);
    res
      .status(200)
      .type('html')
      .send(
        renderMcpOAuthCallbackHtml({
          success: true,
          serverId: mapped.id,
          serverName: mapped.name,
          toolCount: mapped.discoveredTools.length,
        })
      );
  } catch (err) {
    console.error('[MCP OAuth] callback error:', err);
    // Avoid 502/503/504 which AI Studio's proxy intercepts
    res
      .status(500)
      .type('html')
      .send(
        renderMcpOAuthCallbackHtml({
          success: false,
          errorMessage: 'Unexpected error completing connector authorization.',
        })
      );
  }
}

// ---------------------------------------------------------------------------
// AI Motion Video Studio (GPT Script -> Gemini Voiceover + Claude Storyboard -> Canvas Code)
// ---------------------------------------------------------------------------
const motionVisualStyleSchema = z.enum([
  '2.5D Cinema',
  'SaaS 3D Showcase',
  'Kinetic Typography',
  'Tech Explainer',
  'Infographic',
  'Dark Neon',
]);
const motionDimensionSchema = z.enum(['2D', '2.5D']);
const motionCameraSchema = z.enum([
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
  'orbit-tilt',
  'static',
]);
const motionTransitionSchema = z.enum(['fade', 'slide', 'zoom-blur', 'flip-3d', 'wipe']);
const motionAspectRatioSchema = z.enum(['16:9', '9:16', '1:1']);
const motionDurationSchema = z.union([
  z.literal(15),
  z.literal(30),
  z.literal(45),
  z.literal(60),
  z.literal(90),
  z.literal(120),
]);
const hexColorSchema = z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

const motionVoiceNameSchema = z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

const motionReferenceImageItemSchema = z
  .string()
  .max(5_500_000, 'Reference image is too large (max 4 MB).')
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
    'Reference image must be a valid PNG, JPEG, or WebP image.'
  );

const motionReferenceImageSchema = motionReferenceImageItemSchema.optional();

const motionReferenceImagesArraySchema = z
  .array(motionReferenceImageItemSchema)
  .max(5, 'You can upload up to 5 reference images.')
  .optional();

const motionFootageFramesArraySchema = z
  .array(motionReferenceImageItemSchema)
  .max(3, 'Up to 3 footage sample frames are allowed.')
  .optional();

const motionWavAudioDataUrlSchema = z
  .string()
  .max(4_500_000)
  .regex(/^data:audio\/(wav|mpeg|mp3|ogg|webm);base64,[A-Za-z0-9+/=]+$/)
  .optional();

const motionVoiceoverSceneSchema = z.object({
  id: z.string().min(1).max(40),
  sceneNumber: z.number().int().min(1).max(20),
  estimatedDurationSec: z.number().min(1).max(30),
  voiceoverText: z.string().trim().min(1).max(520),
  visualCue: z.string().max(300),
});

const motionVoiceoverScriptSchema = z.object({
  videoTitle: z.string().min(1).max(120),
  conceptSummary: z.string().max(320),
  narrationLanguage: z.string().max(48).default('Auto'),
  visualStyle: motionVisualStyleSchema,
  aspectRatio: motionAspectRatioSchema,
  totalDurationSec: motionDurationSchema,
  voiceName: motionVoiceNameSchema.default('Kore'),
  includeVoiceover: z.boolean().default(true),
  scenes: z.array(motionVoiceoverSceneSchema).min(1).max(20),
});

const motionStoryboardSceneSchema = z.object({
  id: z.string().min(1).max(40),
  sceneNumber: z.number().int().min(1).max(20),
  durationSec: z.number().min(1).max(35),
  title: z.string().min(1).max(140),
  subtitle: z.string().max(280),
  visualAnimation: z.string().max(360),
  accentColor: hexColorSchema,
  layoutStyle: z.enum([
    'hero-kinetic',
    'split-stat',
    'timeline-flow',
    'feature-grid',
    'callout-finale',
  ]),
  metricHighlight: z.string().max(32).optional(),
  badgeLabel: z.string().max(48).optional(),
  bulletPoints: z.array(z.string().max(100)).max(4).optional(),
  chartValues: z
    .array(
      z.object({
        label: z.string().max(18),
        value: z.number().min(0).max(100000),
      })
    )
    .max(6)
    .optional(),
  cameraMotion: motionCameraSchema.optional(),
  transitionStyle: motionTransitionSchema.optional(),
  depthIntensity: z.number().min(0).max(1).optional(),
  voiceoverText: z.string().max(520).optional(),
  audioDataUrl: motionWavAudioDataUrlSchema,
  audioDurationSec: z.number().min(0.2).max(35).optional(),
});

const motionStoryboardPayloadSchema = z.object({
  videoTitle: z.string().min(1).max(120),
  conceptSummary: z.string().max(320),
  visualStyle: motionVisualStyleSchema,
  aspectRatio: motionAspectRatioSchema,
  totalDurationSec: z.number().min(2).max(240),
  targetDurationSec: motionDurationSchema.optional(),
  motionDimension: motionDimensionSchema.optional(),
  depthIntensity: z.number().min(0).max(1).optional(),
  showCaptions: z.boolean().optional(),
  voiceName: motionVoiceNameSchema.optional(),
  includeVoiceover: z.boolean().optional(),
  hasVideoFootage: z.boolean().optional(),
  footageDurationSec: z.number().min(0.5).max(3600).optional(),
  colorTheme: z.object({
    themeName: z.string().min(1).max(60),
    background: hexColorSchema,
    surface: hexColorSchema,
    primary: hexColorSchema,
    accent: hexColorSchema,
    text: hexColorSchema,
    mutedText: hexColorSchema,
  }),
  scenes: z.array(motionStoryboardSceneSchema).min(1).max(20),
});

const directProduceMotionVideoBodySchema = z.object({
  voiceoverInput: z
    .string()
    .trim()
    .min(4, 'Please enter your voiceover script or video topic (at least 4 characters).')
    .max(3000),
  visualStyle: motionVisualStyleSchema,
  aspectRatio: motionAspectRatioSchema,
  durationSec: motionDurationSchema,
  motionDimension: motionDimensionSchema.optional(),
  voiceName: motionVoiceNameSchema.optional(),
  includeVoiceover: z.boolean().optional(),
  showCaptions: z.boolean().optional(),
  referenceImages: motionReferenceImagesArraySchema,
  hasVideoFootage: z.boolean().optional(),
  footageDurationSec: z.number().min(0.5).max(3600).optional(),
  footageFrames: motionFootageFramesArraySchema,
});

const generateMotionScriptBodySchema = z.object({
  topic: z
    .string()
    .trim()
    .min(4, 'Please enter a video idea or brief (at least 4 characters).')
    .max(2500),
  visualStyle: motionVisualStyleSchema,
  aspectRatio: motionAspectRatioSchema,
  durationSec: motionDurationSchema,
  voiceName: motionVoiceNameSchema.default('Kore'),
  includeVoiceover: z.boolean().default(true),
  referenceImageDataUrl: motionReferenceImageSchema,
  referenceImages: motionReferenceImagesArraySchema,
  hasVideoFootage: z.boolean().optional(),
  footageDurationSec: z.number().min(0.5).max(3600).optional(),
  footageFrames: motionFootageFramesArraySchema,
});

const reviseMotionScriptBodySchema = z.object({
  script: motionVoiceoverScriptSchema,
  revisionPrompt: z
    .string()
    .trim()
    .min(3, 'Please describe the changes you want to make to the voiceover script.')
    .max(1200),
  referenceImageDataUrl: motionReferenceImageSchema,
  referenceImages: motionReferenceImagesArraySchema,
});

const produceMotionVideoBodySchema = z.object({
  script: motionVoiceoverScriptSchema,
  referenceImageDataUrl: motionReferenceImageSchema,
  referenceImages: motionReferenceImagesArraySchema,
  hasVideoFootage: z.boolean().optional(),
  footageDurationSec: z.number().min(0.5).max(3600).optional(),
  footageFrames: motionFootageFramesArraySchema,
});

const reviseMotionAnimationBodySchema = z.object({
  storyboard: motionStoryboardPayloadSchema,
  revisionPrompt: z
    .string()
    .trim()
    .min(3, 'Please describe what you want to revise.')
    .max(1200),
  referenceImageDataUrl: motionReferenceImageSchema,
  referenceImages: motionReferenceImagesArraySchema,
  hasVideoFootage: z.boolean().optional(),
  footageFrames: motionFootageFramesArraySchema,
});

const generateMotionStoryboardBodySchema = z.object({
  topic: z.string().trim().min(4, 'Please enter a video topic or brief (at least 4 characters).').max(2500),
  visualStyle: motionVisualStyleSchema,
  aspectRatio: motionAspectRatioSchema,
  durationSec: motionDurationSchema,
});

const reviseMotionStoryboardBodySchema = z.object({
  storyboard: motionStoryboardPayloadSchema,
  revisionPrompt: z.string().trim().min(3, 'Please describe the changes you want Claude to make.').max(1200),
});

const renderMotionCodeBodySchema = z.object({
  storyboard: motionStoryboardPayloadSchema,
  referenceImageDataUrl: motionReferenceImageSchema,
  referenceImages: motionReferenceImagesArraySchema,
  hasVideoFootage: z.boolean().optional(),
});

async function checkMotionVideoAccess(
  req: Request,
  res: Response,
  requestedDurationSec?: number
): Promise<boolean> {
  const cfg = await getMotionVideoConfig();
  const isAdmin = req.authUser?.role === 'admin';
  if (!cfg.enabled && !isAdmin) {
    res.status(403).json({ error: 'AI Motion Video Studio is currently disabled by the administrator.' });
    return false;
  }
  const planSlug = (await resolveUserPlanSlug(req.authUser!.id)).toLowerCase();
  if (!isPlanAllowedForMotionVideo(planSlug, cfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({
      code: 'MOTION_VIDEO_UPGRADE_REQUIRED',
      error: 'AI Motion Video Studio is not included in your current plan. Upgrade to Pro or higher to unlock it.',
    });
    return false;
  }
  if (!isAdmin && typeof requestedDurationSec === 'number' && requestedDurationSec > cfg.maxDurationSec) {
    res.status(400).json({
      error: `Maximum allowed motion video duration is ${cfg.maxDurationSec}s.`,
    });
    return false;
  }
  return true;
}

function stripProviderLabelFromModelName(name: string): string {
  return (name || '')
    .replace(/\s*\([^)]*(?:freemodel|openrouter|openai|anthropic|google|gemini|deepseek|xai|groq|mistral|together)[^)]*\)\s*$/i, '')
    .replace(/^(?:openrouter|freemodel|openai|anthropic|google|deepseek|xai|groq|mistral|together)\s*[·:|/-]\s*/i, '')
    .trim();
}

workspaceRouter.get('/motion-video/config', requireAuth, async (req, res) => {
  const cfg = await getMotionVideoConfig();
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = (await resolveUserPlanSlug(req.authUser!.id)).toLowerCase();
  const planAllowed = isPlanAllowedForMotionVideo(planSlug, cfg.allowedPlanSlugs, isAdmin);
  let scriptModelName = 'GPT Story AI';
  let storyboardModelName = 'Claude Motion AI';
  let renderCodeModelName = 'Claude Motion AI';
  const adminModels: Array<{ id: string; name: string }> = [];
  const duoStoryModels: Array<{ id: string; name: string }> = [];
  const duoAnimationModels: Array<{ id: string; name: string }> = [];

  const pushUnique = (
    list: Array<{ id: string; name: string }>,
    id: string,
    rawName: string
  ) => {
    const cleanName = stripProviderLabelFromModelName(rawName);
    if (!cleanName) return;
    const norm = cleanName.toLowerCase();
    if (list.some((x) => x.id === id || x.name.toLowerCase() === norm)) return;
    list.push({ id, name: cleanName });
  };

  const activeRows = await db
    .prepare(`
      SELECT m.id, m.display_name, m.model_key, p.slug AS provider_slug, p.env_key_name
      FROM ai_models m
      JOIN ai_providers p ON p.id = m.provider_id
      WHERE m.is_active = 1 AND p.is_active = 1
      ORDER BY m.min_plan_tier ASC, m.display_name ASC
    `)
    .all() as Array<{
    id: string;
    display_name: string;
    model_key: string;
    provider_slug: string;
    env_key_name: string;
  }>;

  const configuredRows = activeRows.filter((r) => isProviderEnvConfigured(r.env_key_name));
  const pool = configuredRows.length > 0 ? configuredRows : activeRows;

  // Enforce Admin's per-package (or global default) Enable/Disable list when configured
  const explicitEnabledIds = resolveEffectiveEnabledMotionModelIds(cfg, planSlug);
  const adminExplicitlyConfiguredVisibility = explicitEnabledIds.length > 0;
  const adminDisabledAllModels = explicitEnabledIds.includes(MOTION_NO_MODELS_SENTINEL);
  const enabledIdSet = new Set(
    explicitEnabledIds.filter((id) => id !== MOTION_NO_MODELS_SENTINEL)
  );

  let defaultStoryModelId = 'auto';
  let defaultAnimationModelId = 'auto';

  if (adminExplicitlyConfiguredVisibility) {
    if (!adminDisabledAllModels && enabledIdSet.size > 0) {
      // Load ALL models whose IDs Admin explicitly enabled (regardless of active filter, preserving order)
      const allSiteRows = await db
        .prepare(`
          SELECT m.id, m.display_name, m.model_key, p.slug AS provider_slug
          FROM ai_models m
          JOIN ai_providers p ON p.id = m.provider_id
          ORDER BY m.is_active DESC, m.min_plan_tier ASC, m.display_name ASC
        `)
        .all() as Array<{
        id: string;
        display_name: string;
        model_key: string;
        provider_slug: string;
      }>;

      const enabledRows = allSiteRows.filter((r) => enabledIdSet.has(r.id));

      // Place Admin's default Story & Animation models first if they are enabled
      if (cfg.scriptModelId !== 'auto' && enabledIdSet.has(cfg.scriptModelId)) {
        const defStory = enabledRows.find((r) => r.id === cfg.scriptModelId);
        if (defStory) {
          pushUnique(duoStoryModels, defStory.id, defStory.display_name || defStory.model_key);
          pushUnique(adminModels, defStory.id, defStory.display_name || defStory.model_key);
          defaultStoryModelId = defStory.id;
        }
      }
      const explicitAnimId =
        cfg.renderCodeModelId !== 'auto'
          ? cfg.renderCodeModelId
          : cfg.storyboardModelId !== 'auto'
          ? cfg.storyboardModelId
          : '';
      if (explicitAnimId && enabledIdSet.has(explicitAnimId)) {
        const defAnim = enabledRows.find((r) => r.id === explicitAnimId);
        if (defAnim) {
          pushUnique(duoAnimationModels, defAnim.id, defAnim.display_name || defAnim.model_key);
          pushUnique(adminModels, defAnim.id, defAnim.display_name || defAnim.model_key);
          defaultAnimationModelId = defAnim.id;
        }
      }

      // Route each Admin-enabled model: Story (GPT + DeepSeek) vs Animation & Motion (Claude + Gemini + DeepSeek)
      for (const row of enabledRows) {
        const combined = `${row.display_name} ${row.model_key}`;
        const isDeepSeek = /\bdeepseek\b/i.test(combined);
        const isClaudeOrGemini = /\b(claude|anthropic|gemini)\b/i.test(combined);
        const isGpt =
          /\b(gpt|openai|o1|o3|o4)\b/i.test(combined) &&
          !/image|tts|whisper|embed/i.test(combined);

        pushUnique(adminModels, row.id, row.display_name || row.model_key);
        if (isDeepSeek) {
          pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
          pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
        } else if (isGpt) {
          pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
        } else if (isClaudeOrGemini) {
          pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
        } else {
          pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
          pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
        }
      }

      // If Admin enabled only GPT models (or only Claude models), allow the enabled models to fill the empty side
      if (duoStoryModels.length === 0 && enabledRows.length > 0) {
        for (const row of enabledRows) {
          pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
        }
      }
      if (duoAnimationModels.length === 0 && enabledRows.length > 0) {
        for (const row of enabledRows) {
          pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
        }
      }
    }
  } else {
    // Default backward-compatible behavior when Admin hasn't customized individual model toggles
    // 1) Admin's explicit Story (GPT) model goes FIRST in duoStoryModels
    if (cfg.scriptModelId && cfg.scriptModelId !== 'auto') {
      const row = await db
        .prepare('SELECT id, display_name, model_key FROM ai_models WHERE id = ? LIMIT 1')
        .get(cfg.scriptModelId) as { id: string; display_name: string; model_key: string } | undefined;
      if (row) {
        pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
        pushUnique(adminModels, row.id, row.display_name || row.model_key);
        defaultStoryModelId = row.id;
      }
    }

    // 2) Admin's explicit Animation (Claude) model goes FIRST in duoAnimationModels
    const explicitAnimId =
      cfg.renderCodeModelId !== 'auto'
        ? cfg.renderCodeModelId
        : cfg.storyboardModelId !== 'auto'
        ? cfg.storyboardModelId
        : '';
    if (explicitAnimId) {
      const row = await db
        .prepare('SELECT id, display_name, model_key FROM ai_models WHERE id = ? LIMIT 1')
        .get(explicitAnimId) as { id: string; display_name: string; model_key: string } | undefined;
      if (row) {
        pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
        pushUnique(adminModels, row.id, row.display_name || row.model_key);
        defaultAnimationModelId = row.id;
      }
    }

    // 3) Populate GPT/OpenAI, Claude, Gemini, DeepSeek, Grok & Muse chat/reasoning models for Duo AI
    for (const row of pool) {
      const combined = `${row.display_name} ${row.model_key}`;
      if (/image|video|omni|tts|whisper|embed|lyria|audio/i.test(combined)) continue;
      if (/\b(gpt|openai|o1|o3|o4)\b/i.test(combined)) {
        pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
      } else if (/\b(claude|anthropic)\b/i.test(combined)) {
        pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
      } else {
        pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
        pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
      }
    }
    // Also allow GPT models in animation and Claude models in story so any model works on either stage
    for (const row of pool) {
      const combined = `${row.display_name} ${row.model_key}`;
      if (/image|video|omni|tts|whisper|embed|lyria|audio/i.test(combined)) continue;
      pushUnique(duoStoryModels, row.id, row.display_name || row.model_key);
      pushUnique(duoAnimationModels, row.id, row.display_name || row.model_key);
    }
  }

  try {
    const resolvedScript = await resolveMotionModelForStage('script');
    scriptModelName = stripProviderLabelFromModelName(resolvedScript.displayName) || 'GPT Story AI';
    if (!adminExplicitlyConfiguredVisibility) {
      pushUnique(duoStoryModels, resolvedScript.id, resolvedScript.displayName);
      if (adminModels.length === 0) {
        pushUnique(adminModels, resolvedScript.id, resolvedScript.displayName);
      }
    }
  } catch {
    // Keep default label
  }
  try {
    const resolvedStoryboard = await resolveMotionModelForStage('storyboard');
    storyboardModelName =
      stripProviderLabelFromModelName(resolvedStoryboard.displayName) || 'Claude Motion AI';
    if (!adminExplicitlyConfiguredVisibility) {
      pushUnique(duoAnimationModels, resolvedStoryboard.id, resolvedStoryboard.displayName);
    }
  } catch {
    // Keep default label
  }
  try {
    const resolvedRender = await resolveMotionModelForStage('renderCode');
    renderCodeModelName =
      stripProviderLabelFromModelName(resolvedRender.displayName) || 'Claude Motion AI';
    if (!adminExplicitlyConfiguredVisibility) {
      pushUnique(duoAnimationModels, resolvedRender.id, resolvedRender.displayName);
    }
  } catch {
    // Keep default label
  }

  if (duoStoryModels.length === 0) {
    duoStoryModels.push({
      id: 'auto',
      name: adminDisabledAllModels ? 'Auto Story AI' : scriptModelName || 'GPT Story AI',
    });
  }
  if (duoAnimationModels.length === 0) {
    duoAnimationModels.push({
      id: 'auto',
      name: adminDisabledAllModels ? 'Auto Motion AI' : renderCodeModelName || 'Claude Motion AI',
    });
  }
  if (defaultStoryModelId === 'auto' && duoStoryModels[0]) {
    defaultStoryModelId = duoStoryModels[0].id;
  }
  if (defaultAnimationModelId === 'auto' && duoAnimationModels[0]) {
    defaultAnimationModelId = duoAnimationModels[0].id;
  }
  if (adminModels.length === 0) {
    adminModels.push({ id: defaultAnimationModelId, name: 'Duo AI' });
  }

  res.json({
    enabled: isAdmin ? true : cfg.enabled,
    planAllowed,
    planSlug,
    allowedPlanSlugs: cfg.allowedPlanSlugs,
    maxDurationSec: isAdmin ? 120 : cfg.maxDurationSec,
    scriptModelName,
    voiceoverEnabled: cfg.voiceoverEnabled,
    defaultVoiceName: cfg.defaultVoiceName,
    storyboardModelName,
    renderCodeModelName,
    adminModels,
    duoStoryModels,
    duoAnimationModels,
    defaultStoryModelId,
    defaultAnimationModelId,
  });
});

// Fast Direct Step 1 -> Step 2: Voiceover input + optional footage + multiple images -> multi-provider TTS + 2D/2.5D Remotion Storyboard
workspaceRouter.post('/motion-video/direct-produce', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = directProduceMotionVideoBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video parameters.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.durationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 200_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await directProduceMotionVideo({
      voiceoverInput: parsed.data.voiceoverInput,
      visualStyle: parsed.data.visualStyle,
      aspectRatio: parsed.data.aspectRatio,
      durationSec: parsed.data.durationSec,
      motionDimension: parsed.data.motionDimension,
      voiceName: parsed.data.voiceName,
      includeVoiceover: parsed.data.includeVoiceover,
      showCaptions: parsed.data.showCaptions,
      referenceImages: parsed.data.referenceImages,
      hasVideoFootage: parsed.data.hasVideoFootage,
      footageDurationSec: parsed.data.footageDurationSec,
      footageFrames: parsed.data.footageFrames,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({
        error: 'Motion video generation timed out. Please try again or pick a shorter duration.',
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to generate motion video right now.';
    console.warn('[MotionVideo] direct-produce failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

// Step 1 -> Voiceover Script helper (with optional footage & multiple Reference Images)
workspaceRouter.post('/motion-video/script', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = generateMotionScriptBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid script parameters.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.durationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 65_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await generateVoiceoverScript({
      topic: parsed.data.topic,
      visualStyle: parsed.data.visualStyle,
      aspectRatio: parsed.data.aspectRatio,
      durationSec: parsed.data.durationSec,
      voiceName: parsed.data.voiceName,
      includeVoiceover: parsed.data.includeVoiceover,
      referenceImageDataUrl: parsed.data.referenceImageDataUrl,
      referenceImages: parsed.data.referenceImages,
      hasVideoFootage: parsed.data.hasVideoFootage,
      footageDurationSec: parsed.data.footageDurationSec,
      footageFrames: parsed.data.footageFrames,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Voiceover script generation timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to generate voiceover script.';
    console.warn('[MotionVideo] script failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

// Voiceover Script Revision
workspaceRouter.post('/motion-video/revise-script', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = reviseMotionScriptBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid script revision request.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.script.totalDurationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 65_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await reviseVoiceoverScript({
      currentScript: parsed.data.script,
      revisionPrompt: parsed.data.revisionPrompt,
      referenceImageDataUrl: parsed.data.referenceImageDataUrl,
      referenceImages: parsed.data.referenceImages,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Voiceover script revision timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to revise voiceover script.';
    console.warn('[MotionVideo] revise-script failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

// Background TTS + Synced Storyboard & Animation from approved script
workspaceRouter.post('/motion-video/produce', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = produceMotionVideoBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid approved voiceover script.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.script.totalDurationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 180_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await produceVoiceAndAnimation({
      script: parsed.data.script,
      referenceImageDataUrl: parsed.data.referenceImageDataUrl,
      referenceImages: parsed.data.referenceImages,
      hasVideoFootage: parsed.data.hasVideoFootage,
      footageDurationSec: parsed.data.footageDurationSec,
      footageFrames: parsed.data.footageFrames,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Motion video production timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to produce voiceover and motion animation.';
    console.warn('[MotionVideo] produce failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

// Storyboard Revision + Regenerated Synced Animation (preserving audio)
workspaceRouter.post('/motion-video/revise-animation', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = reviseMotionAnimationBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid animation revision request.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.storyboard.targetDurationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 100_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await reviseStoryboardAndAnimation({
      currentStoryboard: parsed.data.storyboard,
      revisionPrompt: parsed.data.revisionPrompt,
      referenceImageDataUrl: parsed.data.referenceImageDataUrl,
      referenceImages: parsed.data.referenceImages,
      hasVideoFootage: parsed.data.hasVideoFootage ?? parsed.data.storyboard.hasVideoFootage,
      footageFrames: parsed.data.footageFrames,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Animation revision timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to revise storyboard and animation.';
    console.warn('[MotionVideo] revise-animation failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

workspaceRouter.post('/motion-video/storyboard', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = generateMotionStoryboardBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid storyboard parameters.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.durationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await generateMotionStoryboard({
      topic: parsed.data.topic,
      visualStyle: parsed.data.visualStyle,
      aspectRatio: parsed.data.aspectRatio,
      durationSec: parsed.data.durationSec,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Storyboard generation timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to generate motion storyboard.';
    console.warn('[MotionVideo] storyboard failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

workspaceRouter.post('/motion-video/revise', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = reviseMotionStoryboardBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid revision request.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.storyboard.targetDurationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await reviseMotionStoryboard({
      currentStoryboard: parsed.data.storyboard,
      revisionPrompt: parsed.data.revisionPrompt,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Storyboard revision timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to revise storyboard.';
    console.warn('[MotionVideo] revise failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

workspaceRouter.post('/motion-video/render-code', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = renderMotionCodeBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid approved storyboard.' });
    return;
  }
  if (!(await checkMotionVideoAccess(req, res, parsed.data.storyboard.targetDurationSec))) return;

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 75_000);
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const refCount =
      (parsed.data.referenceImages?.length || 0) ||
      (parsed.data.referenceImageDataUrl ? 1 : 0);
    const result = await generateMotionCanvasCode({
      storyboard: parsed.data.storyboard,
      referenceImageCount: refCount,
      hasVideoFootage: parsed.data.hasVideoFootage ?? parsed.data.storyboard.hasVideoFootage,
      signal: controller.signal,
    });
    if (!res.writableEnded && !res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    if (res.writableEnded || res.headersSent) return;
    if (timedOut) {
      res.status(504).json({ error: 'Animation code generation timed out. Please try again.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unable to generate motion animation code.';
    console.warn('[MotionVideo] render-code failed:', msg);
    res.status(500).json({ error: parseFriendlyProviderError(msg, 'chat') });
  } finally {
    clearTimeout(timeout);
  }
});

workspaceRouter.post('/motion-video/tts', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const adminCfg = await getMotionVideoConfig();
  if (!adminCfg.voiceoverEnabled) {
    res.status(403).json({ error: 'Voiceover generation is currently disabled by admin.' });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const emotion = typeof req.body?.emotion === 'string' ? req.body.emotion : 'auto';
  if (!text) {
    res.status(400).json({ error: 'Voiceover text is required.' });
    return;
  }
  try {
    // Voice model & tone are controlled exclusively via Admin Panel -> Motion Video
    const result = await synthesizeMotionTtsClip({
      text,
      voiceName: adminCfg.defaultVoiceName,
      emotion: emotion as any,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to generate voiceover audio.';
    res.status(500).json({ error: msg });
  }
});

const VOICE_STUDIO_ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

function normalizeVoiceStudioMimeType(raw?: string): string {
  const base = (raw || 'audio/mpeg').split(';')[0].trim().toLowerCase();
  return VOICE_STUDIO_ALLOWED_MIME_TYPES.has(base) ? base : '';
}

function estimateBase64Bytes(rawBase64: string): number {
  const clean = rawBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  return Math.floor((clean.length * 3) / 4);
}

async function loadVoiceStudioUserPlan(userId: string): Promise<ReturnType<typeof mapPlanRow> | null> {
  const userRow = await db
    .prepare('SELECT plan_id FROM users WHERE id = ?')
    .get(userId) as { plan_id: string } | undefined;
  if (!userRow?.plan_id) return null;
  const planRow = await db
    .prepare('SELECT * FROM subscription_plans WHERE id = ?')
    .get(userRow.plan_id) as Record<string, unknown> | undefined;
  return planRow ? mapPlanRow(planRow) : null;
}

async function chargeVoiceStudioUsage(params: {
  userId: string;
  action: 'generate' | 'clone' | 'transcribe';
  credits: number;
  description: string;
  estimatedUsd: number;
  latencyMs: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const snap = await getUserCreditQuotaSnapshot(params.userId);
  const preferTopup = Boolean(
    snap && (snap.dailyCreditsUsed >= snap.dailyCreditLimit || snap.weeklyCreditsUsed >= snap.weeklyCreditLimit)
  );
  const idempKey = `voice-studio-${params.action}-${crypto.randomUUID()}`;
  const deductRes = await deductCreditsAtomic({
    userId: params.userId,
    amount: params.credits,
    description: params.description,
    idempotencyKey: idempKey,
    preferTopup,
  });
  if (!deductRes.ok) {
    return {
      ok: false,
      error: deductRes.error || 'Insufficient credits for Voice Studio. Please upgrade your plan or top up credits.',
    };
  }
  try {
    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key,
        quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, 'voice-studio', 'voice', 0, 0, ?, ?, ?, 'success', NULL, ?, 1, 0, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      params.userId,
      `voice-${params.action}`,
      params.credits,
      Number(params.estimatedUsd.toFixed(6)),
      Math.max(0, Math.round(params.latencyMs)),
      idempKey,
      new Date().toISOString()
    );
  } catch {
    // Non-fatal usage audit log failure
  }
  return { ok: true };
}

workspaceRouter.post('/voice-studio/generate', requireAuth, voiceRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const plan = await loadVoiceStudioUserPlan(userId);
  if (!isAdmin && (!plan || plan.tierLevel < 1)) {
    res.status(403).json({
      error: 'Voice Studio generation requires Starter plan or higher. Please upgrade to continue.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const voiceName = typeof req.body?.voiceName === 'string' ? req.body.voiceName : 'Kore';
  const customVoiceId = typeof req.body?.customVoiceId === 'string' ? req.body.customVoiceId.trim().slice(0, 128) : undefined;
  const emotion = typeof req.body?.emotion === 'string' ? req.body.emotion : 'auto';
  const adminVoiceCfg = await getMotionVideoConfig();
  const requestedProvider = typeof req.body?.provider === 'string' ? req.body.provider : 'auto';
  const provider =
    requestedProvider !== 'auto' &&
    ['elevenlabs', 'cartesia', 'gemini', 'openai'].includes(requestedProvider)
      ? (requestedProvider as 'elevenlabs' | 'cartesia' | 'gemini' | 'openai')
      : (adminVoiceCfg.voiceProvider || 'gemini');
  if (!text) {
    res.status(400).json({ error: 'Please enter text to generate voice.' });
    return;
  }
  if (text.length > 5000) {
    res.status(400).json({ error: 'Voice text must be 5,000 characters or fewer per request.' });
    return;
  }

  // Estimate credits: ~$0.01 per 1k chars wholesale -> 2x retail (50% margin) = 10,000 credits per 1k chars
  const creditsNeeded = isAdmin ? 0 : Math.max(2000, Math.ceil((text.length / 1000) * 10_000));
  if (!isAdmin) {
    const snap = await getUserCreditQuotaSnapshot(userId);
    if (!snap || snap.creditsBalance + snap.topupCredits < creditsNeeded) {
      res.status(402).json({
        error: 'Insufficient credits to generate voice audio. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const startedAt = Date.now();
  try {
    const result = await synthesizeMotionTtsClip({
      text,
      voiceName: voiceName as any,
      customVoiceId: customVoiceId || undefined,
      emotion: emotion as any,
      preferredProvider: provider,
    });
    if (!isAdmin && creditsNeeded > 0) {
      chargeVoiceStudioUsage({
        userId,
        action: 'generate',
        credits: creditsNeeded,
        description: `Voice Studio TTS (${text.length} chars)`,
        estimatedUsd: creditsNeeded / 500_000 / 2,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to generate voice audio.';
    res.status(500).json({ error: msg });
  }
});

workspaceRouter.post('/voice-studio/clone', requireAuth, voiceRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const plan = await loadVoiceStudioUserPlan(userId);
  if (!isAdmin && (!plan || plan.tierLevel < 1)) {
    res.status(403).json({
      error: 'Voice cloning requires Starter plan or higher. Please upgrade to continue.',
    });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
  const mimeTypeRaw = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/mpeg';
  const mimeType = normalizeVoiceStudioMimeType(mimeTypeRaw);
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 120) : undefined;
  if (!name || !audioBase64) {
    res.status(400).json({ error: 'Voice name and audio sample are required.' });
    return;
  }
  if (name.length > 80) {
    res.status(400).json({ error: 'Voice name must be 80 characters or fewer.' });
    return;
  }
  if (!mimeType) {
    res.status(400).json({ error: 'Unsupported audio format. Please upload MP3, WAV, WebM, M4A, OGG, AAC, or FLAC.' });
    return;
  }
  const approxBytes = estimateBase64Bytes(audioBase64);
  if (approxBytes <= 0 || approxBytes > 12 * 1024 * 1024) {
    res.status(413).json({ error: 'Voice cloning audio sample must be 12 MB or smaller.' });
    return;
  }

  const cloneCredits = isAdmin ? 0 : 25_000;
  if (!isAdmin) {
    const snap = await getUserCreditQuotaSnapshot(userId);
    if (!snap || snap.creditsBalance + snap.topupCredits < cloneCredits) {
      res.status(402).json({
        error: 'Insufficient credits for voice cloning. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const startedAt = Date.now();
  try {
    const cloned = await cloneVoiceWithElevenLabs({ name, audioBase64, mimeType, fileName });
    if (!isAdmin && cloneCredits > 0) {
      chargeVoiceStudioUsage({
        userId,
        action: 'clone',
        credits: cloneCredits,
        description: `Voice Studio Clone (${name})`,
        estimatedUsd: cloneCredits / 500_000 / 2,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json(cloned);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to clone voice.',
    });
  }
});

workspaceRouter.post('/voice-studio/transcribe', requireAuth, voiceRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const plan = await loadVoiceStudioUserPlan(userId);
  if (!isAdmin && (!plan || plan.tierLevel < 1)) {
    res.status(403).json({
      error: 'Voice Studio transcription requires Starter plan or higher. Please upgrade to continue.',
    });
    return;
  }

  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
  const mimeTypeRaw = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/mpeg';
  const mimeType = normalizeVoiceStudioMimeType(mimeTypeRaw);
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 120) : undefined;
  const languageCode = typeof req.body?.languageCode === 'string' ? req.body.languageCode.trim().slice(0, 20) : 'auto';
  if (!audioBase64) {
    res.status(400).json({ error: 'Audio file or recording is required for transcription.' });
    return;
  }
  if (!mimeType) {
    res.status(400).json({ error: 'Unsupported audio format. Please upload MP3, WAV, WebM, M4A, OGG, AAC, or FLAC.' });
    return;
  }
  const approxBytes = estimateBase64Bytes(audioBase64);
  if (approxBytes <= 0 || approxBytes > 15 * 1024 * 1024) {
    res.status(413).json({ error: 'Audio file must be 15 MB or smaller for transcription.' });
    return;
  }

  const transcribeCredits = isAdmin ? 0 : Math.max(2000, Math.ceil((approxBytes / (1024 * 1024)) * 3000));
  if (!isAdmin) {
    const snap = await getUserCreditQuotaSnapshot(userId);
    if (!snap || snap.creditsBalance + snap.topupCredits < transcribeCredits) {
      res.status(402).json({
        error: 'Insufficient credits for audio transcription. Please top up credits or upgrade your plan.',
      });
      return;
    }
  }

  const startedAt = Date.now();
  try {
    const out = await transcribeAudioWithElevenLabs({ audioBase64, mimeType, fileName, languageCode });
    if (!isAdmin && transcribeCredits > 0) {
      chargeVoiceStudioUsage({
        userId,
        action: 'transcribe',
        credits: transcribeCredits,
        description: `Voice Studio Transcription (${Math.max(1, Math.round(approxBytes / 1024))} KB)`,
        estimatedUsd: transcribeCredits / 500_000 / 2,
        latencyMs: Date.now() - startedAt,
      });
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to transcribe audio.',
    });
  }
});

workspaceRouter.post('/motion-video/scene-graph/generate', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const stylePreset =
    typeof req.body?.stylePreset === 'string' ? req.body.stylePreset : 'Storybook Editorial';
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }
  try {
    const out = await generateSceneGraphWithClaude({
      prompt,
      stylePreset: stylePreset as any,
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate SceneGraph.',
    });
  }
});

workspaceRouter.post('/motion-video/scene-graph/edit', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const sceneGraph = req.body?.sceneGraph;
  const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
  const activeSceneId =
    typeof req.body?.activeSceneId === 'string' ? req.body.activeSceneId : undefined;
  if (!sceneGraph || !instruction) {
    res.status(400).json({ error: 'sceneGraph and instruction are required.' });
    return;
  }
  try {
    const out = await editSceneGraphWithClaude({
      sceneGraph,
      instruction,
      activeSceneId,
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to edit SceneGraph.',
    });
  }
});

async function logMotionStudioUsage(params: {
  userId: string;
  modelId: string;
  providerSlug: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  status: 'success' | 'fallback';
}) {
  try {
    const totalTokens = Math.max(0, params.inputTokens + params.outputTokens);
    const creditsToCharge =
      params.status === 'success' && totalTokens > 0
        ? Math.max(5000, Math.min(45000, Math.round(params.inputTokens * 1.5 + params.outputTokens * 6)))
        : 0;
    const snap = await getUserCreditQuotaSnapshot(params.userId);
    const preferTopup = Boolean(
      snap && (snap.dailyCreditsUsed >= snap.dailyCreditLimit || snap.weeklyCreditsUsed >= snap.weeklyCreditLimit)
    );
    const idempKey = 'motion-' + crypto.randomUUID();
    let actualCreditsUsed = 0;
    if (creditsToCharge > 0) {
      const deductRes = await deductCreditsAtomic({
        userId: params.userId,
        amount: creditsToCharge,
        description: `AI Motion Studio (${params.modelId})`,
        idempotencyKey: idempKey,
        preferTopup,
      });
      if (deductRes.ok) {
        actualCreditsUsed = creditsToCharge;
      }
    }
    const estimatedUsd = Number((actualCreditsUsed / 500_000).toFixed(6));

    await db.prepare(`
      INSERT OR IGNORE INTO usage_logs (
        id, user_id, conversation_id, model_id, provider_slug, mode,
        input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
        status, error_message, idempotency_key,
        quota_weight, is_trio, created_at
      ) VALUES (?, ?, NULL, ?, ?, 'motion-video', ?, ?, ?, ?, ?, ?, NULL, ?, 1, 0, ?)
    `).run(
      'usg-' + crypto.randomUUID(),
      params.userId,
      params.modelId,
      params.providerSlug,
      params.inputTokens,
      params.outputTokens,
      actualCreditsUsed,
      estimatedUsd,
      params.latencyMs,
      'success',
      idempKey,
      new Date().toISOString()
    );
    scheduleBackgroundAdminCloudSync(2500);
  } catch (err) {
    console.warn('[MotionVideo] Failed to log usage:', err instanceof Error ? err.message : String(err));
  }
}

workspaceRouter.post('/motion-video/write-script', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'auto';
  const referenceUrl =
    typeof req.body?.referenceUrl === 'string' ? req.body.referenceUrl.trim() : undefined;
  const videoType =
    typeof req.body?.videoType === 'string' ? req.body.videoType : 'auto';
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }
  const t0 = Date.now();
  try {
    const out = await writeVoiceoverFromPrompt({
      prompt,
      modelId,
      referenceUrl,
      videoType: videoType as any,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: out.modelId,
      providerSlug: out.providerSlug,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to write voiceover script.',
    });
  }
});

workspaceRouter.post('/motion-video/generate-animation', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const script = typeof req.body?.script === 'string' ? req.body.script.trim() : '';
  const durationInSeconds = Math.max(3, Math.min(1800, Number(req.body?.durationInSeconds) || 8));
  const aspectRatio =
    req.body?.aspectRatio === '16:9' || req.body?.aspectRatio === '1:1'
      ? req.body.aspectRatio
      : '9:16';
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'auto';
  const referenceUrl =
    typeof req.body?.referenceUrl === 'string' ? req.body.referenceUrl.trim() : undefined;
  const videoType =
    typeof req.body?.videoType === 'string' ? req.body.videoType : 'auto';
  if (!script) {
    res.status(400).json({ error: 'Script is required.' });
    return;
  }
  const t0 = Date.now();
  try {
    const out = await generateFacetalkAnimationPlan({
      script,
      durationInSeconds,
      aspectRatio,
      modelId,
      referenceUrl,
      videoType: videoType as any,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: out.modelId,
      providerSlug: out.providerSlug,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate animation plan.',
    });
  }
});

workspaceRouter.post('/motion-video/analyze-reference', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const referenceUrl =
    typeof req.body?.referenceUrl === 'string' ? req.body.referenceUrl.trim() : '';
  if (!referenceUrl) {
    res.json({ referenceSummary: '' });
    return;
  }
  try {
    const referenceSummary = await fetchReferenceVideoContext(referenceUrl);
    res.json({ referenceSummary });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to analyze reference video.',
    });
  }
});

workspaceRouter.post('/motion-video/edit-animation', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const currentPlan = req.body?.currentPlan;
  const editInstruction =
    typeof req.body?.editInstruction === 'string' ? req.body.editInstruction.trim() : '';
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'auto';
  if (!currentPlan || !Array.isArray(currentPlan.scenes) || !editInstruction) {
    res.status(400).json({ error: 'Current plan and edit instruction are required.' });
    return;
  }
  const t0 = Date.now();
  try {
    const out = await editFacetalkAnimationPlan({
      currentPlan,
      editInstruction,
      modelId,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: out.modelId,
      providerSlug: out.providerSlug,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to edit and re-render animation.',
    });
  }
});

workspaceRouter.post('/motion-video/claude-director/plan', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const aspectRatio =
    req.body?.aspectRatio === '16:9' || req.body?.aspectRatio === '1:1' ? req.body.aspectRatio : '9:16';
  const style = typeof req.body?.style === 'string' ? req.body.style : 'auto';
  const referenceUrl =
    typeof req.body?.referenceUrl === 'string' ? req.body.referenceUrl.trim() : undefined;
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'auto';
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }
  const t0 = Date.now();
  try {
    const out = await directScriptAndPlanWithGPT({
      prompt,
      aspectRatio,
      style: style as any,
      referenceUrl,
      modelId,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: modelId || 'gpt-director',
      providerSlug: 'openai',
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to plan motion video with GPT.',
    });
  }
});

workspaceRouter.post('/motion-video/claude-artifact/generate', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const videoQuotaCheck = await checkUserQuotaBeforeAction({ userId: req.authUser!.id, action: 'video' });
  if (!videoQuotaCheck.allowed) {
    res.status(429).json({
      code: videoQuotaCheck.code,
      error: videoQuotaCheck.error || 'Daily credit limit reached. Purchase a Credit Pack to continue.',
    });
    return;
  }
  const script = typeof req.body?.script === 'string' ? req.body.script.trim() : '';
  const durationInSeconds = Math.max(4, Math.min(3600, Number(req.body?.durationInSeconds) || 10));
  const aspectRatio =
    req.body?.aspectRatio === '16:9' || req.body?.aspectRatio === '1:1' ? req.body.aspectRatio : '9:16';
  const style = typeof req.body?.style === 'string' ? req.body.style : 'auto';
  const directorPlan = req.body?.directorPlan;
  const referenceUrl =
    typeof req.body?.referenceUrl === 'string' ? req.body.referenceUrl.trim() : undefined;
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'auto';
  if (!script) {
    res.status(400).json({ error: 'Script is required.' });
    return;
  }
  const t0 = Date.now();
  try {
    try {
      await learnFromUserActivity({
        userId: req.authUser!.id,
        mode: 'video',
        prompt: script,
        aspectRatio,
        styleHint: style,
      });
    } catch {
      // Non-fatal brain learning failure
    }
    const userBrainContext = await buildUnifiedUserBrainPrompt(req.authUser!.id, 'video');
    const out = await generateClaudeMotionArtifact({
      script,
      durationInSeconds,
      aspectRatio,
      style: style as any,
      directorPlan,
      referenceUrl,
      userBrainContext,
      modelId,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: modelId || 'claude-artifact',
      providerSlug: 'openrouter',
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate Claude motion artifact.',
    });
  }
});

const editClaudeMotionSchema = z.object({
  currentArtifact: z.object({
    htmlCode: z.string().min(10).max(500_000),
  }).passthrough(),
  editInstruction: z.string().trim().max(4000).optional().default(''),
  updatedScript: z.string().trim().max(32000).optional(),
  updatedDurationInSeconds: z.number().min(2).max(3600).optional(),
  modelId: z.string().trim().max(120).optional().default('auto'),
});

workspaceRouter.post('/motion-video/claude-artifact/edit', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = editClaudeMotionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid edit request.' });
    return;
  }
  const { currentArtifact, editInstruction, updatedScript, updatedDurationInSeconds, modelId } =
    parsed.data;
  if (!editInstruction && !updatedScript) {
    res.status(400).json({ error: 'Provide a design change or updated voiceover script.' });
    return;
  }
  const t0 = Date.now();
  try {
    const out = await editClaudeMotionArtifact({
      currentArtifact: currentArtifact as unknown as import('../../shared/claudeMotionArtifact').ClaudeMotionArtifact,
      editInstruction:
        editInstruction || 'Update on-screen subtitles and timing to match the new voiceover script.',
      updatedScript,
      updatedDurationInSeconds,
      modelId,
    });
    logMotionStudioUsage({
      userId: req.authUser!.id,
      modelId: modelId || 'claude-artifact-edit',
      providerSlug: 'openrouter',
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      latencyMs: Date.now() - t0,
      status: out.usedFallback ? 'fallback' : 'success',
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to edit Claude motion artifact.',
    });
  }
});

const rawFootageFaceTalkPlanSchema = z.object({
  prompt: z.string().trim().max(4000).default(''),
  durationInSeconds: z.number().min(2).max(600),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
  speakerName: z.string().trim().max(60).optional(),
  storyModelId: z.string().trim().max(120).optional(),
  animationModelId: z.string().trim().max(120).optional(),
});

workspaceRouter.post(
  '/motion-video/facetalk-footage/plan',
  requireAuth,
  aiRateLimit,
  async (req, res) => {
    if (await enforceMaintenanceGate(req, res)) return;
    if (!(await checkMotionVideoAccess(req, res))) return;
    const isAdmin = req.authUser?.role === 'admin';
    if (!isAdmin) {
      const snap = await getUserCreditQuotaSnapshot(req.authUser!.id);
      if (!snap || snap.creditsBalance + snap.topupCredits < 5000) {
        res.status(402).json({
          error: 'Insufficient credits for Motion Studio face-talk planning. Please top up credits or upgrade your plan.',
        });
        return;
      }
    }
    const parsed = rawFootageFaceTalkPlanSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid raw footage face talk parameters.',
      });
      return;
    }
    const t0 = Date.now();
    try {
      const out = await planRawFootageFaceTalkWithDuoAI({
        prompt: parsed.data.prompt,
        durationInSeconds: parsed.data.durationInSeconds,
        aspectRatio: parsed.data.aspectRatio,
        speakerName: parsed.data.speakerName,
        storyModelId: parsed.data.storyModelId,
        animationModelId: parsed.data.animationModelId,
      });
      logMotionStudioUsage({
        userId: req.authUser!.id,
        modelId: parsed.data.animationModelId || parsed.data.storyModelId || 'duo-facetalk',
        providerSlug: 'openrouter',
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        latencyMs: Date.now() - t0,
        status: out.usedFallback ? 'fallback' : 'success',
      });
      res.json(out);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to plan raw footage face talk video.',
      });
    }
  }
);

// ───────────────────────────────────────────────────────────────────────────
// Autonomous Agentic Motion Video Background Jobs (survives chat switches,
// network drops, tab close, phone sleep, and server restarts)
// ───────────────────────────────────────────────────────────────────────────
const approvedMotionPlanSchema = z.object({
  title: z.string().trim().min(1).max(180),
  voiceoverScript: z.string().trim().min(2).max(20000),
  bgmMood: z
    .enum(['upbeat-cartoon', 'emotional-story', 'village-folk', 'tech-pulse', 'cinematic-epic'])
    .optional()
    .default('upbeat-cartoon'),
  colorPalette: z
    .object({
      background: z.string().max(40).default('#0B0F19'),
      surface: z.string().max(40).default('#141B2D'),
      primary: z.string().max(40).default('#F8FAFC'),
      accent: z.string().max(40).default('#F59E0B'),
      text: z.string().max(40).default('#FFFFFF'),
    })
    .optional(),
  scenes: z
    .array(
      z.object({
        id: z.string().max(64),
        title: z.string().max(180),
        startSec: z.number().min(0).max(3600),
        endSec: z.number().min(0).max(3600),
        visualBeat: z.string().max(1600),
        caption: z.string().max(500),
        sfxCue: z.enum(['whoosh', 'pop', 'impact', 'chime', 'riser', 'click', 'none']).optional(),
      })
    )
    .min(1)
    .max(40),
  subtitles: z
    .array(
      z.object({
        id: z.string().max(64),
        text: z.string().max(500),
        startSec: z.number().min(0).max(3600),
        endSec: z.number().min(0).max(3600),
      })
    )
    .max(200)
    .optional()
    .default([]),
  directorNotes: z.string().max(1600).optional().default(''),
});

const createMotionVideoJobSchema = z.object({
  sessionId: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(2, 'Please write a video idea first.').max(4000),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
  storyModelId: z.string().trim().max(120).optional().default('auto'),
  animationModelId: z.string().trim().max(120).optional().default('auto'),
  continuityContext: z.string().trim().max(600).optional(),
  referenceUrl: z.string().trim().max(600).optional(),
  approvedPlan: approvedMotionPlanSchema.optional(),
});

workspaceRouter.post('/motion-video/jobs', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await checkMotionVideoAccess(req, res))) return;

  const parsed = createMotionVideoJobSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid autonomous motion video job payload.',
    });
    return;
  }

  // Enforce Admin's per-package (or global default) enabled models on non-admin requests
  const cfg = await getMotionVideoConfig();
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = (await resolveUserPlanSlug(req.authUser!.id)).toLowerCase();
  const explicitEnabled = resolveEffectiveEnabledMotionModelIds(cfg, planSlug);
  let safeStoryModelId = parsed.data.storyModelId || 'auto';
  let safeAnimationModelId = parsed.data.animationModelId || 'auto';

  if (!isAdmin && explicitEnabled.length > 0) {
    const allowedSet = new Set(
      explicitEnabled.filter((id) => id !== MOTION_NO_MODELS_SENTINEL)
    );
    if (safeStoryModelId !== 'auto' && !allowedSet.has(safeStoryModelId)) {
      safeStoryModelId = 'auto';
    }
    if (safeAnimationModelId !== 'auto' && !allowedSet.has(safeAnimationModelId)) {
      safeAnimationModelId = 'auto';
    }
  }

  try {
    const refTag = parsed.data.referenceUrl?.trim()
      ? `[REF_URL:${parsed.data.referenceUrl.trim()}]`
      : '';
    const combinedContinuity =
      [parsed.data.continuityContext?.trim(), refTag].filter(Boolean).join('\n') || undefined;
    const normalizedApprovedPlan = parsed.data.approvedPlan
      ? {
          ...parsed.data.approvedPlan,
          colorPalette: parsed.data.approvedPlan.colorPalette || {
            background: '#0B0F19',
            surface: '#141B2D',
            primary: '#F8FAFC',
            accent: '#F59E0B',
            text: '#FFFFFF',
          },
        }
      : undefined;
    const job = await enqueueMotionVideoJob({
      userId: req.authUser!.id,
      sessionId: parsed.data.sessionId,
      prompt: parsed.data.prompt,
      aspectRatio: parsed.data.aspectRatio,
      storyModelId: safeStoryModelId,
      animationModelId: safeAnimationModelId,
      continuityContext: combinedContinuity,
      approvedPlan: normalizedApprovedPlan,
    });
    res.status(202).json({ job });
  } catch (err) {
    res.status(429).json({
      error: err instanceof Error ? err.message : 'Unable to queue motion video job.',
    });
  }
});

workspaceRouter.get('/motion-video/jobs', requireAuth, async (req, res) => {
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(50, limitRaw) : 30;
  const jobs = await listUserMotionJobs(req.authUser!.id, limit);
  res.json({ jobs });
});

workspaceRouter.get('/motion-video/jobs/:id', requireAuth, async (req, res) => {
  const jobId = String(req.params.id || '').trim();
  if (!jobId || jobId.length > 120) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const job = await getUserMotionJob(req.authUser!.id, jobId);
  if (!job) {
    res.status(404).json({ error: 'Motion video job not found.' });
    return;
  }
  res.json({ job });
});

workspaceRouter.post('/motion-video/jobs/:id/retry', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  if (!(await checkMotionVideoAccess(req, res))) return;

  const jobId = String(req.params.id || '').trim();
  if (!jobId || jobId.length > 120) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const job = await retryUserMotionJob(req.authUser!.id, jobId);
  if (!job) {
    res.status(404).json({ error: 'Motion video job not found.' });
    return;
  }
  res.status(202).json({ job });
});

workspaceRouter.post('/motion-video/jobs/:id/cancel', requireAuth, async (req, res) => {
  const jobId = String(req.params.id || '').trim();
  if (!jobId || jobId.length > 120) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const job = await cancelUserMotionJob(req.authUser!.id, jobId);
  if (!job) {
    res.status(404).json({ error: 'Motion video job not found.' });
    return;
  }
  res.json({ job });
});

const remuxRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 5,
  keyPrefix: 'motion-remux',
});

let activeFfmpegRemuxJobs = 0;
const MAX_CONCURRENT_FFMPEG_REMUX_JOBS = 2;

function isValidVideoContainerHeader(buf: Buffer): boolean {
  if (buf.length < 16) return false;
  // WebM / Matroska EBML header: 1A 45 DF A3
  const isWebm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  // ISO BMFF / MP4: bytes 4..7 == 'ftyp'
  const isMp4 = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  return isWebm || isMp4;
}

// Zero-error guaranteed H.264/AAC MP4 transcoding/remux endpoint for browsers whose MediaRecorder outputs WebM
workspaceRouter.post(
  '/motion-video/remux-mp4',
  requireAuth,
  remuxRateLimit,
  express.raw({
    type: ['video/webm', 'video/mp4', 'application/octet-stream'],
    limit: '40mb',
  }),
  async (req, res) => {
    if (await enforceMaintenanceGate(req, res)) return;
    if (!(await checkMotionVideoAccess(req, res))) return;

    const bodyBuf = req.body;
    if (!Buffer.isBuffer(bodyBuf) || bodyBuf.length < 32 || !isValidVideoContainerHeader(bodyBuf)) {
      res.status(400).json({ error: 'Valid WebM or MP4 video payload is required.' });
      return;
    }

    if (activeFfmpegRemuxJobs >= MAX_CONCURRENT_FFMPEG_REMUX_JOBS) {
      res.setHeader('Retry-After', '10');
      res.status(429).json({ error: 'Video conversion is busy right now. Please try again in a few seconds.' });
      return;
    }

    activeFfmpegRemuxJobs += 1;
    const token = crypto.randomBytes(8).toString('hex');
    const tmpDir = os.tmpdir();
    const inPath = path.join(tmpDir, `sosta-in-${token}.webm`);
    const outPath = path.join(tmpDir, `sosta-out-${token}.mp4`);

    try {
      await fs.writeFile(inPath, bodyBuf);
      await new Promise<void>((resolve, reject) => {
        execFile(
          'ffmpeg',
          [
            '-y',
            '-i',
            inPath,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-movflags',
            '+faststart',
            outPath,
          ],
          { timeout: 90_000, maxBuffer: 10 * 1024 * 1024 },
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });

      const mp4Buffer = await fs.readFile(outPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(mp4Buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(mp4Buffer);
    } catch (err) {
      console.warn(
        '[MotionVideo] ffmpeg MP4 remux failed:',
        err instanceof Error ? err.message : String(err)
      );
      res.status(500).json({ error: 'Unable to convert video to MP4 right now.' });
    } finally {
      activeFfmpegRemuxJobs = Math.max(0, activeFfmpegRemuxJobs - 1);
      await fs.unlink(inPath).catch(() => {});
      await fs.unlink(outPath).catch(() => {});
    }
  }
);

// ============================================================================
// Hybrid File & Image Studio Workspace Routes
// ============================================================================
async function resolveUserPlanSlugForStudio(userId: string): Promise<string> {
  const row = await db
    .prepare(
      `SELECT p.slug FROM users u LEFT JOIN subscription_plans p ON p.id = u.plan_id WHERE u.id = ?`
    )
    .get(userId) as { slug?: string } | undefined;
  return (row?.slug || 'free').trim().toLowerCase();
}

workspaceRouter.get('/file-studio/config', requireAuth, async (req, res) => {
  const cfg = await getFileStudioConfig();
  const isAdmin = req.authUser?.role === 'admin';
  const planSlug = await resolveUserPlanSlugForStudio(req.authUser!.id);
  const allowed = (cfg.enabled || isAdmin) && isPlanAllowedForFileStudio(planSlug, cfg.allowedPlanSlugs, isAdmin);
  const usedToday = countUserFileStudioItemsToday(req.authUser!.id);

  res.json({
    enabled: cfg.enabled,
    allowed,
    planSlug,
    enabledFormats: cfg.enabledFormats,
    imageMode: cfg.imageMode,
    fileCreditCost: isAdmin ? 0 : cfg.fileCreditCost,
    imageCreditCost: isAdmin ? 0 : cfg.imageCreditCost,
    maxDailyGenerations: cfg.maxDailyGenerations,
    usedToday,
    imageProvidersReady: await getHybridImageProvidersReadiness(),
  });
});

workspaceRouter.get('/file-studio/items', requireAuth, async (req, res) => {
  const items = listUserFileStudioItems(req.authUser!.id, 40);
  res.json({ items });
});

workspaceRouter.get('/file-studio/items/:id', requireAuth, async (req, res) => {
  const item = getUserFileStudioItem(req.authUser!.id, String(req.params.id || ''));
  if (!item) {
    res.status(404).json({ error: 'File item not found.' });
    return;
  }
  res.json({ item });
});

const fileStudioGenerateSchema = z.object({
  prompt: z.string().trim().min(2, 'Please describe the file or image you want to create.').max(4000),
  format: z.enum(FILE_STUDIO_FORMAT_IDS as [string, ...string[]]),
  aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional().default('1:1'),
  imageStyle: z
    .enum(['auto', 'photo', 'poster', 'logo', 'infographic', 'illustration'])
    .optional()
    .default('auto'),
  modelId: z.string().trim().max(120).optional(),
});

workspaceRouter.post('/file-studio/generate', requireAuth, aiRateLimit, async (req, res) => {
  if (await enforceMaintenanceGate(req, res)) return;
  const parsed = fileStudioGenerateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid generation request.' });
    return;
  }

  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const cfg = await getFileStudioConfig();

  if (!cfg.enabled && !isAdmin) {
    res.status(403).json({ error: 'File & Image Studio is currently disabled by the administrator.' });
    return;
  }

  const planSlug = await resolveUserPlanSlugForStudio(userId);
  if (!isPlanAllowedForFileStudio(planSlug, cfg.allowedPlanSlugs, isAdmin)) {
    res.status(403).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      error: 'Your current plan does not include File & Image Studio. Please upgrade to continue.',
    });
    return;
  }

  const format = parsed.data.format as FileStudioFormat;
  if (!isAdmin && !cfg.enabledFormats.includes(format)) {
    res.status(403).json({ error: `The ${format.toUpperCase()} format is currently disabled by the administrator.` });
    return;
  }

  if (!isAdmin && cfg.maxDailyGenerations > 0) {
    const usedToday = await countUserFileStudioItemsToday(userId);
    if (usedToday >= cfg.maxDailyGenerations) {
      res.status(429).json({
        error: `Daily limit of ${cfg.maxDailyGenerations} File & Image Studio generations reached. Try again tomorrow.`,
      });
      return;
    }
  }

  const creditCost = isAdmin
    ? 0
    : format === 'image' || format === 'svg'
    ? cfg.imageCreditCost
    : cfg.fileCreditCost;

  let creditsBalance: number | undefined;
  let deducted = false;
  if (creditCost > 0) {
    const userRow = await db
      .prepare('SELECT credits_balance FROM users WHERE id = ?')
      .get(userId) as { credits_balance: number } | undefined;
    const currentBal = Number(userRow?.credits_balance ?? 0);
    if (currentBal < creditCost) {
      res.status(402).json({
        error: `Insufficient credits. This action requires ${creditCost} credit${creditCost === 1 ? '' : 's'}.`,
      });
      return;
    }
    const nowIso = new Date().toISOString();
    await db.prepare('UPDATE users SET credits_balance = credits_balance - ?, updated_at = ? WHERE id = ?').run(
      creditCost,
      nowIso,
      userId
    );
    creditsBalance = currentBal - creditCost;
    deducted = true;
  }

  const ctrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ctrl.abort();
  });

  try {
    const item = await generateFileStudioAsset({
      userId,
      prompt: parsed.data.prompt,
      format,
      aspectRatio: parsed.data.aspectRatio,
      imageStyle: parsed.data.imageStyle,
      config: cfg,
      preferredModelId: parsed.data.modelId,
      signal: ctrl.signal,
    });
    res.json({ item, creditsBalance });
  } catch (err) {
    if (deducted && creditCost > 0) {
      await db.prepare('UPDATE users SET credits_balance = credits_balance + ?, updated_at = ? WHERE id = ?').run(
        creditCost,
        new Date().toISOString(),
        userId
      );
    }
    console.warn('[FileStudio] generation failed:', err instanceof Error ? err.message : String(err));
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to generate file right now.',
    });
  }
});

const fileStudioExportSchema = z.object({
  targetFormat: z.enum(['pdf', 'docx', 'xlsx', 'pptx', 'xml', 'csv', 'json', 'html', 'md', 'txt']),
});

workspaceRouter.post('/file-studio/items/:id/export', requireAuth, async (req, res) => {
  const parsed = fileStudioExportSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export format.' });
    return;
  }
  const userId = req.authUser!.id;
  const isAdmin = req.authUser?.role === 'admin';
  const cfg = await getFileStudioConfig();
  if (!isAdmin && !cfg.enabledFormats.includes(parsed.data.targetFormat)) {
    res.status(403).json({
      error: `Exporting to ${parsed.data.targetFormat.toUpperCase()} is disabled by the administrator.`,
    });
    return;
  }
  const item = await getUserFileStudioItem(userId, String(req.params.id || ''));
  if (!item) {
    res.status(404).json({ error: 'File item not found.' });
    return;
  }
  if (!item.structuredData) {
    res.status(400).json({ error: 'Cross-format export is only available for structured documents.' });
    return;
  }
  try {
    const exported = await exportStructuredAsFormat(item.structuredData, parsed.data.targetFormat);
    res.json({ exported });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to convert file format.',
    });
  }
});

workspaceRouter.delete('/file-studio/items/:id', requireAuth, async (req, res) => {
  const deleted = deleteUserFileStudioItem(req.authUser!.id, String(req.params.id || ''));
  if (!deleted) {
    res.status(404).json({ error: 'File item not found.' });
    return;
  }
  res.json({ ok: true });
});

// User Custom Skills (GPT / Gemini / Claude compatible)
const skillsManageRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'skills-manage',
});

const skillSourceEnum = z.enum(
  VALID_SKILL_SOURCE_TYPES as [
    'custom',
    'skill_md',
    'claude_skill',
    'gpt_instruction',
    'gemini_gem',
  ]
);

const createSkillSchema = z.object({
  name: z.string().trim().min(1, 'Skill name is required.').max(SKILL_NAME_MAX_LEN),
  description: z.string().trim().max(SKILL_DESCRIPTION_MAX_LEN).optional().default(''),
  instructions: z
    .string()
    .trim()
    .min(1, 'Skill instructions are required.')
    .max(SKILL_INSTRUCTIONS_MAX_LEN),
  sourceType: skillSourceEnum.optional().default('custom'),
  isEnabled: z.boolean().optional().default(true),
});

const updateSkillSchema = z
  .object({
    name: z.string().trim().min(1).max(SKILL_NAME_MAX_LEN).optional(),
    description: z.string().trim().max(SKILL_DESCRIPTION_MAX_LEN).optional(),
    instructions: z.string().trim().min(1).max(SKILL_INSTRUCTIONS_MAX_LEN).optional(),
    sourceType: skillSourceEnum.optional(),
    isEnabled: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required to update.',
  });

const importSkillSchema = z.object({
  fileName: z.string().trim().min(1).max(200).optional(),
  contentBase64: z.string().max(Math.ceil(MAX_IMPORT_FILE_BYTES * 1.4) + 128).optional(),
  rawText: z.string().max(SKILL_INSTRUCTIONS_MAX_LEN + 8000).optional(),
  sourceType: skillSourceEnum.optional(),
});

const syncSkillsSchema = z.object({
  skills: z
    .array(
      z.object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{4,128}$/),
        name: z.string().trim().min(1).max(SKILL_NAME_MAX_LEN),
        description: z.string().trim().max(SKILL_DESCRIPTION_MAX_LEN).optional().default(''),
        instructions: z.string().trim().min(1).max(SKILL_INSTRUCTIONS_MAX_LEN),
        sourceType: skillSourceEnum.optional().default('custom'),
        isEnabled: z.boolean().optional().default(true),
        createdAt: z.string().max(80).optional(),
        updatedAt: z.string().max(80).optional(),
      })
    )
    .max(MAX_SKILLS_PER_USER),
});

workspaceRouter.get('/skills', requireAuth, async (req, res) => {
  const skills = await listUserSkills(req.authUser!.id);
  res.json({ skills });
});

workspaceRouter.post('/skills', requireAuth, skillsManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const parsed = createSkillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid skill data.' });
    return;
  }

  const existingCount = (
    await db
      .prepare('SELECT COUNT(*) as c FROM user_skills WHERE user_id = ?')
      .get(userId) as { c: number }
  ).c;
  if (existingCount >= MAX_SKILLS_PER_USER) {
    res.status(400).json({
      error: `You can save up to ${MAX_SKILLS_PER_USER} custom skills. Delete an old skill first.`,
    });
    return;
  }

  const name = sanitizeSkillText(parsed.data.name).slice(0, SKILL_NAME_MAX_LEN);
  const description = sanitizeSkillText(parsed.data.description).slice(0, SKILL_DESCRIPTION_MAX_LEN);
  const instructions = sanitizeSkillText(parsed.data.instructions).slice(0, SKILL_INSTRUCTIONS_MAX_LEN);
  if (!name || !instructions) {
    res.status(400).json({ error: 'Skill name and instructions cannot be empty.' });
    return;
  }

  const now = new Date().toISOString();
  const id = 'skl-' + crypto.randomUUID().slice(0, 12);
  await db.prepare(
    `INSERT INTO user_skills (
      id, user_id, name, description, instructions, source_type, is_enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    name,
    description,
    instructions,
    parsed.data.sourceType,
    parsed.data.isEnabled ? 1 : 0,
    now,
    now
  );

  const createdRow = await db
    .prepare('SELECT * FROM user_skills WHERE id = ? AND user_id = ?')
    .get(id, userId) as Record<string, unknown>;
  res.status(201).json({ ok: true, skill: mapUserSkillRow(createdRow) });
});

workspaceRouter.post('/skills/import', requireAuth, skillsManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const parsed = importSkillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid skill import payload.' });
    return;
  }

  const existingCount = (
    await db
      .prepare('SELECT COUNT(*) as c FROM user_skills WHERE user_id = ?')
      .get(userId) as { c: number }
  ).c;
  if (existingCount >= MAX_SKILLS_PER_USER) {
    res.status(400).json({
      error: `You can save up to ${MAX_SKILLS_PER_USER} custom skills. Delete an old skill first.`,
    });
    return;
  }

  try {
    let extracted;
    if (parsed.data.contentBase64) {
      const cleanBase64 = parsed.data.contentBase64.replace(/^data:[^;]+;base64,/i, '').trim();
      const buffer = Buffer.from(cleanBase64, 'base64');
      extracted = extractSkillFromBuffer({
        buffer,
        fileName: parsed.data.fileName,
        sourceType: parsed.data.sourceType,
      });
    } else if (parsed.data.rawText) {
      extracted = parseSkillMarkdown(parsed.data.rawText, {
        fileName: parsed.data.fileName,
        sourceType: parsed.data.sourceType,
      });
    } else {
      res.status(400).json({ error: 'Provide a .skill, .md, or .txt file or skill text to import.' });
      return;
    }

    const now = new Date().toISOString();
    const id = 'skl-' + crypto.randomUUID().slice(0, 12);
    await db.prepare(
      `INSERT INTO user_skills (
        id, user_id, name, description, instructions, source_type, is_enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      id,
      userId,
      extracted.name,
      extracted.description,
      extracted.instructions,
      extracted.sourceType,
      now,
      now
    );

    const createdRow = await db
      .prepare('SELECT * FROM user_skills WHERE id = ? AND user_id = ?')
      .get(id, userId) as Record<string, unknown>;
    res.status(201).json({ ok: true, skill: mapUserSkillRow(createdRow) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to parse uploaded skill file.',
    });
  }
});

workspaceRouter.post('/skills/sync', requireAuth, skillsManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const parsed = syncSkillsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cloud skill sync payload.' });
    return;
  }

  await db.transaction(async (tx) => {
    const items = parsed.data.skills;
    const nowIso = new Date().toISOString();
    for (const item of items.slice(0, MAX_SKILLS_PER_USER)) {
      const existing = await db
        .prepare('SELECT id, user_id, updated_at FROM user_skills WHERE id = ?')
        .get(item.id) as { id: string; user_id: string; updated_at: string } | undefined;
      if (existing && existing.user_id !== userId) {
        continue;
      }
      const name = sanitizeSkillText(item.name).slice(0, SKILL_NAME_MAX_LEN);
      const description = sanitizeSkillText(item.description || '').slice(0, SKILL_DESCRIPTION_MAX_LEN);
      const instructions = sanitizeSkillText(item.instructions).slice(0, SKILL_INSTRUCTIONS_MAX_LEN);
      if (!name || !instructions) continue;

      if (!existing) {
        const count = (
          (await tx
            .prepare('SELECT COUNT(*) as c FROM user_skills WHERE user_id = ?')
            .get(userId)) as { c: number }
        ).c;
        if (count >= MAX_SKILLS_PER_USER) break;
        await db.prepare(
          `INSERT INTO user_skills (
            id, user_id, name, description, instructions, source_type, is_enabled, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          item.id,
          userId,
          name,
          description,
          instructions,
          item.sourceType,
          item.isEnabled ? 1 : 0,
          item.createdAt || nowIso,
          item.updatedAt || nowIso
        );
      } else if (item.updatedAt && item.updatedAt > existing.updated_at) {
        await db.prepare(
          `UPDATE user_skills
           SET name = ?, description = ?, instructions = ?, source_type = ?, is_enabled = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          name,
          description,
          instructions,
          item.sourceType,
          item.isEnabled ? 1 : 0,
          item.updatedAt,
          item.id,
          userId
        );
      }
    }
  });
  res.json({ ok: true, skills: await listUserSkills(userId) });
});

workspaceRouter.patch('/skills/:id', requireAuth, skillsManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const skillId = String(req.params.id || '');
  const existing = await db
    .prepare('SELECT * FROM user_skills WHERE id = ? AND user_id = ?')
    .get(skillId, userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Skill not found.' });
    return;
  }

  const parsed = updateSkillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid skill update.' });
    return;
  }

  const current = mapUserSkillRow(existing);
  const nextName =
    parsed.data.name !== undefined
      ? sanitizeSkillText(parsed.data.name).slice(0, SKILL_NAME_MAX_LEN)
      : current.name;
  const nextDescription =
    parsed.data.description !== undefined
      ? sanitizeSkillText(parsed.data.description).slice(0, SKILL_DESCRIPTION_MAX_LEN)
      : current.description;
  const nextInstructions =
    parsed.data.instructions !== undefined
      ? sanitizeSkillText(parsed.data.instructions).slice(0, SKILL_INSTRUCTIONS_MAX_LEN)
      : current.instructions;
  const nextSourceType = parsed.data.sourceType ?? current.sourceType;
  const nextIsEnabled =
    parsed.data.isEnabled !== undefined ? parsed.data.isEnabled : current.isEnabled;

  if (!nextName || !nextInstructions) {
    res.status(400).json({ error: 'Skill name and instructions cannot be empty.' });
    return;
  }

  const now = new Date().toISOString();
  await db.prepare(
    `UPDATE user_skills
     SET name = ?, description = ?, instructions = ?, source_type = ?, is_enabled = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    nextName,
    nextDescription,
    nextInstructions,
    nextSourceType,
    nextIsEnabled ? 1 : 0,
    now,
    skillId,
    userId
  );

  const updated = await db
    .prepare('SELECT * FROM user_skills WHERE id = ? AND user_id = ?')
    .get(skillId, userId) as Record<string, unknown>;
  res.json({ ok: true, skill: mapUserSkillRow(updated) });
});

workspaceRouter.delete('/skills/:id', requireAuth, skillsManageRateLimit, async (req, res) => {
  const userId = req.authUser!.id;
  const skillId = String(req.params.id || '');
  const info = await db
    .prepare('DELETE FROM user_skills WHERE id = ? AND user_id = ?')
    .run(skillId, userId);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Skill not found.' });
    return;
  }
  res.json({ ok: true });
});
