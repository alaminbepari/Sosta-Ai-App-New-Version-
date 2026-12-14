import {
  CREDITS_PER_USD,
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
  getRetailMultiplierForMargin,
  isAllowedProviderBaseUrl,
} from '../shared/billingLogic';
import {
  classifyModelProviderFamily,
  getProviderFamilyMeta,
} from '../shared/providerFamilies';
import type { ModelCapability } from '../shared/types';
import {
  normalizeProviderBaseUrl,
  resolveFreeModelApiKeyChain,
  resolveProviderApiKey,
} from './aiRouter';
import { fetchLiveOpenRouterCatalog } from './openrouterCatalog';

export interface ProviderPreset {
  id: string;
  slug: string;
  name: string;
  shortDescription: string;
  baseUrl: string;
  envKeyName: string;
  defaultFamilyId: string;
  defaultTimeoutMs: number;
  defaultRateLimitRpm: number;
  protocol: 'openrouter' | 'google' | 'openai' | 'anthropic' | 'openai_compatible';
}

export const OFFICIAL_PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'prov-openrouter',
    slug: 'openrouter',
    name: 'OpenRouter',
    shortDescription: '450+ models across OpenAI, Google, Anthropic, DeepSeek, Meta & more via one API',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKeyName: 'OPENROUTER_API_KEY',
    defaultFamilyId: 'chatgpt',
    defaultTimeoutMs: 90000,
    defaultRateLimitRpm: 120,
    protocol: 'openrouter',
  },
  {
    id: 'prov-freemodel',
    slug: 'freemodel',
    name: 'FreeModel (freemodel.in)',
    shortDescription: 'OpenAI-compatible unified API for GPT-6, Claude 5.5, Gemini 4, Grok 4, DeepSeek V4, Kimi & Qwen via freemodel.in',
    baseUrl: 'https://freemodel.in/v1',
    envKeyName: 'FREEMODEL_API_KEY',
    defaultFamilyId: 'chatgpt',
    defaultTimeoutMs: 90000,
    defaultRateLimitRpm: 120,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-google',
    slug: 'google',
    name: 'Google Gemini',
    shortDescription: 'Official Google Gemini API (Gemini 2.5/3/4, Flash, Pro, Imagen, Veo)',
    baseUrl: 'https://generativelanguage.googleapis.com',
    envKeyName: 'GEMINI_API_KEY',
    defaultFamilyId: 'gemini',
    defaultTimeoutMs: 60000,
    defaultRateLimitRpm: 120,
    protocol: 'google',
  },
  {
    id: 'prov-openai',
    slug: 'openai',
    name: 'OpenAI (GPT)',
    shortDescription: 'Official OpenAI API (GPT-5, GPT-4.1, GPT-4o, o3, o4-mini, GPT Image)',
    baseUrl: 'https://api.openai.com/v1',
    envKeyName: 'OPENAI_API_KEY',
    defaultFamilyId: 'chatgpt',
    defaultTimeoutMs: 60000,
    defaultRateLimitRpm: 90,
    protocol: 'openai',
  },
  {
    id: 'prov-anthropic',
    slug: 'anthropic',
    name: 'Anthropic (Claude)',
    shortDescription: 'Official Anthropic Claude API (Claude Opus 4, Sonnet 4, Haiku 3.5)',
    baseUrl: 'https://api.anthropic.com/v1',
    envKeyName: 'ANTHROPIC_API_KEY',
    defaultFamilyId: 'claude',
    defaultTimeoutMs: 90000,
    defaultRateLimitRpm: 60,
    protocol: 'anthropic',
  },
  {
    id: 'prov-deepseek',
    slug: 'deepseek',
    name: 'DeepSeek Official',
    shortDescription: 'Official DeepSeek API (DeepSeek V3 Chat & R1 Reasoner)',
    baseUrl: 'https://api.deepseek.com/v1',
    envKeyName: 'DEEPSEEK_API_KEY',
    defaultFamilyId: 'deepseek',
    defaultTimeoutMs: 90000,
    defaultRateLimitRpm: 60,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-xai',
    slug: 'xai',
    name: 'xAI (Grok)',
    shortDescription: 'Official xAI Grok API (Grok 3, Grok 3 Mini, Grok Vision)',
    baseUrl: 'https://api.x.ai/v1',
    envKeyName: 'XAI_API_KEY',
    defaultFamilyId: 'grok',
    defaultTimeoutMs: 90000,
    defaultRateLimitRpm: 60,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-mistral',
    slug: 'mistral',
    name: 'Mistral AI',
    shortDescription: 'Official Mistral API (Mistral Large, Codestral, Pixtral)',
    baseUrl: 'https://api.mistral.ai/v1',
    envKeyName: 'MISTRAL_API_KEY',
    defaultFamilyId: 'mistralai',
    defaultTimeoutMs: 60000,
    defaultRateLimitRpm: 60,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-groq',
    slug: 'groq',
    name: 'Groq',
    shortDescription: 'Ultra-low-latency Llama, Qwen & DeepSeek inference',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKeyName: 'GROQ_API_KEY',
    defaultFamilyId: 'meta-llama',
    defaultTimeoutMs: 45000,
    defaultRateLimitRpm: 90,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-together',
    slug: 'together',
    name: 'Together AI',
    shortDescription: 'Open-weight Llama, Qwen, DeepSeek & Flux models',
    baseUrl: 'https://api.together.xyz/v1',
    envKeyName: 'TOGETHER_API_KEY',
    defaultFamilyId: 'meta-llama',
    defaultTimeoutMs: 60000,
    defaultRateLimitRpm: 60,
    protocol: 'openai_compatible',
  },
  {
    id: 'prov-perplexity',
    slug: 'perplexity',
    name: 'Perplexity',
    shortDescription: 'Official Sonar live web-search grounded models',
    baseUrl: 'https://api.perplexity.ai',
    envKeyName: 'PERPLEXITY_API_KEY',
    defaultFamilyId: 'perplexity',
    defaultTimeoutMs: 60000,
    defaultRateLimitRpm: 60,
    protocol: 'openai_compatible',
  },
];

export interface HubProviderRow {
  id: string;
  slug: string;
  name: string;
  baseUrl: string;
  envKeyName: string;
  isActive: boolean;
}

export interface HubDiscoveredModel {
  modelKey: string;
  displayName: string;
  description: string;
  providerId: string;
  providerSlug: string;
  providerName: string;
  vendorFamilyId: string;
  vendorFamilyLabel: string;
  capabilities: ModelCapability[];
  providerInputCostPer1m: number;
  providerOutputCostPer1m: number;
  creditCostBase: number;
  creditCostPer1kTokens: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  minPlanTier: number;
  createdTimestamp: number;
  source: 'live' | 'cache' | 'catalog';
}

interface RouteCacheEntry {
  models: HubDiscoveredModel[];
  source: 'live' | 'catalog';
  fetchedAt: number;
  errorNote?: string;
}

const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const routeCache = new Map<string, RouteCacheEntry>();

function computeSuggestedCreditsPer1k(inputPer1m: number, outputPer1m: number): number {
  const mult = getRetailMultiplierForMargin(DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT);
  const usdPer1k = (inputPer1m * 0.6 + outputPer1m * 0.4) / 1000;
  return Math.max(100, Math.round(usdPer1k * mult * CREDITS_PER_USD));
}

function computeSuggestedPlanTier(
  inputPer1m: number,
  outputPer1m: number,
  caps: ModelCapability[]
): number {
  if (caps.includes('video') && !caps.includes('chat')) return 2;
  if (caps.includes('image') && !caps.includes('chat')) return 1;
  const blended = inputPer1m + outputPer1m;
  if (blended <= 1.2) return 0;
  if (blended <= 4.5) return 1;
  if (blended <= 18) return 2;
  return 3;
}

function titleFromModelId(id: string): string {
  const clean = id.replace(/^models\//i, '');
  const slugPart = clean.includes('/') ? clean.split('/').slice(1).join('/') : clean;
  return slugPart
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => {
      if (/^(gpt|o1|o3|o4|vl|ai|r1|v\d+)$/i.test(w)) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ')
    .slice(0, 110);
}

function resolveFamilyInfo(
  providerSlug: string,
  modelKey: string,
  displayName: string,
  capabilities: ModelCapability[]
): { vendorFamilyId: string; vendorFamilyLabel: string } {
  const detected =
    classifyModelProviderFamily({
      id: `hub-${providerSlug}-${modelKey}`,
      modelKey,
      displayName,
      providerSlug,
      capabilities: capabilities.includes('chat') ? capabilities : [...capabilities, 'chat'],
    }) || providerSlug;
  const meta = getProviderFamilyMeta(detected);
  return { vendorFamilyId: meta.id, vendorFamilyLabel: meta.label };
}

function buildDiscoveredModel(
  provider: HubProviderRow,
  spec: {
    modelKey: string;
    displayName?: string;
    description?: string;
    capabilities: ModelCapability[];
    providerInputCostPer1m: number;
    providerOutputCostPer1m: number;
    maxInputTokens?: number;
    maxOutputTokens?: number;
    creditCostBase?: number;
    minPlanTier?: number;
    createdTimestamp?: number;
  },
  source: 'live' | 'cache' | 'catalog'
): HubDiscoveredModel {
  const displayName = (spec.displayName || titleFromModelId(spec.modelKey)).slice(0, 110);
  const { vendorFamilyId, vendorFamilyLabel } = resolveFamilyInfo(
    provider.slug,
    spec.modelKey,
    displayName,
    spec.capabilities
  );
  const inputCost = Number(Math.max(0, spec.providerInputCostPer1m).toFixed(4));
  const outputCost = Number(Math.max(0, spec.providerOutputCostPer1m).toFixed(4));
  const isImageOnly = spec.capabilities.includes('image') && !spec.capabilities.includes('chat');
  const isVideoOnly = spec.capabilities.includes('video') && !spec.capabilities.includes('chat');

  return {
    modelKey: spec.modelKey,
    displayName,
    description:
      (spec.description || '').trim() || `${displayName} routed directly via ${provider.name}.`,
    providerId: provider.id,
    providerSlug: provider.slug,
    providerName: provider.name,
    vendorFamilyId,
    vendorFamilyLabel,
    capabilities: spec.capabilities,
    providerInputCostPer1m: inputCost,
    providerOutputCostPer1m: outputCost,
    creditCostBase:
      spec.creditCostBase ?? (isVideoOnly ? 80000 : isImageOnly ? 25000 : 0),
    creditCostPer1kTokens:
      isImageOnly || isVideoOnly ? 0 : computeSuggestedCreditsPer1k(inputCost, outputCost),
    maxInputTokens: Math.max(4096, Math.min(2_000_000, Math.floor(spec.maxInputTokens || 128000))),
    maxOutputTokens: Math.max(512, Math.min(128_000, Math.floor(spec.maxOutputTokens || 8192))),
    minPlanTier:
      spec.minPlanTier ?? computeSuggestedPlanTier(inputCost, outputCost, spec.capabilities),
    createdTimestamp: spec.createdTimestamp || 0,
    source,
  };
}

// ---------- Official Pricing & Capability Estimators ----------

function estimateGeminiPricing(modelKey: string): {
  inCost: number;
  outCost: number;
  caps: ModelCapability[];
} {
  const lower = modelKey.toLowerCase();
  if (lower.includes('veo')) {
    return { inCost: 0, outCost: 0, caps: ['video'] };
  }
  if (lower.includes('imagen') || lower.includes('image-generation') || lower.includes('-image')) {
    return { inCost: 0, outCost: 0, caps: ['image'] };
  }
  const caps: ModelCapability[] = ['chat', 'writing', 'coding', 'vision'];
  if (lower.includes('pro') || lower.includes('thinking') || lower.includes('2.5') || lower.includes('3') || lower.includes('4')) {
    caps.push('reasoning');
  }
  if (lower.includes('flash-lite') || lower.includes('8b') || lower.includes('nano')) {
    return { inCost: 0.1, outCost: 0.4, caps };
  }
  if (lower.includes('flash')) {
    return { inCost: 0.3, outCost: 2.5, caps };
  }
  if (lower.includes('pro')) {
    return { inCost: 1.25, outCost: 10.0, caps };
  }
  return { inCost: 0.25, outCost: 1.0, caps };
}

function estimateOpenAIPricing(modelKey: string): {
  inCost: number;
  outCost: number;
  caps: ModelCapability[];
  maxIn: number;
  maxOut: number;
} {
  const lower = modelKey.toLowerCase();
  if (lower.includes('sora')) {
    return { inCost: 0, outCost: 0, caps: ['video'], maxIn: 4096, maxOut: 1024 };
  }
  if (lower.includes('dall-e') || lower.includes('gpt-image')) {
    return { inCost: 0, outCost: 0, caps: ['image'], maxIn: 8192, maxOut: 1024 };
  }
  if (/^gpt-5-nano/.test(lower) || /^gpt-4\.1-nano/.test(lower)) {
    return { inCost: 0.1, outCost: 0.4, caps: ['chat', 'writing', 'coding', 'vision'], maxIn: 400000, maxOut: 32768 };
  }
  if (/^gpt-5-mini/.test(lower) || /^gpt-4\.1-mini/.test(lower)) {
    return { inCost: 0.4, outCost: 1.6, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 400000, maxOut: 32768 };
  }
  if (/^gpt-5/.test(lower)) {
    return { inCost: 1.25, outCost: 10.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 400000, maxOut: 65536 };
  }
  if (/^gpt-4\.1/.test(lower)) {
    return { inCost: 2.0, outCost: 8.0, caps: ['chat', 'writing', 'coding', 'vision'], maxIn: 1000000, maxOut: 32768 };
  }
  if (/^gpt-4o-mini/.test(lower)) {
    return { inCost: 0.15, outCost: 0.6, caps: ['chat', 'writing', 'coding', 'vision'], maxIn: 128000, maxOut: 16384 };
  }
  if (/^gpt-4o|^chatgpt-4o/.test(lower)) {
    return { inCost: 2.5, outCost: 10.0, caps: ['chat', 'writing', 'coding', 'vision'], maxIn: 128000, maxOut: 16384 };
  }
  if (/^o4-mini|^o3-mini|^o1-mini/.test(lower)) {
    return { inCost: 1.1, outCost: 4.4, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 200000, maxOut: 65536 };
  }
  if (/^o3-pro|^o1-pro/.test(lower)) {
    return { inCost: 20.0, outCost: 80.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 200000, maxOut: 65536 };
  }
  if (/^o3|^o1/.test(lower)) {
    return { inCost: 2.0, outCost: 8.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 200000, maxOut: 65536 };
  }
  return { inCost: 1.5, outCost: 6.0, caps: ['chat', 'writing', 'coding'], maxIn: 128000, maxOut: 16384 };
}

function estimateAnthropicPricing(modelKey: string): {
  inCost: number;
  outCost: number;
  caps: ModelCapability[];
  maxIn: number;
  maxOut: number;
} {
  const lower = modelKey.toLowerCase();
  if (lower.includes('opus')) {
    return { inCost: 15.0, outCost: 75.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 200000, maxOut: 32000 };
  }
  if (lower.includes('haiku')) {
    return { inCost: 0.8, outCost: 4.0, caps: ['chat', 'writing', 'coding', 'vision'], maxIn: 200000, maxOut: 8192 };
  }
  return { inCost: 3.0, outCost: 15.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'], maxIn: 200000, maxOut: 64000 };
}

function isUsableOpenAIModelId(id: string): boolean {
  const lower = id.toLowerCase();
  if (
    lower.includes('embedding') ||
    lower.includes('whisper') ||
    lower.includes('tts') ||
    lower.includes('moderation') ||
    lower.includes('transcribe') ||
    lower.includes('realtime') ||
    lower.includes('audio') ||
    lower.includes('babbage') ||
    lower.includes('davinci') ||
    lower.includes('curie') ||
    lower.includes('ada') ||
    lower.includes('instruct') ||
    lower.includes('ft:')
  ) {
    return false;
  }
  return /^(gpt-|o1|o3|o4|chatgpt-|dall-e-|sora)/i.test(lower);
}

// ---------- Curated Official Fallback Catalogs (used when a route key isn't set yet) ----------

function getCuratedCatalogForProvider(provider: HubProviderRow): HubDiscoveredModel[] {
  const slug = provider.slug.toLowerCase();
  if (slug === 'google') {
    const items = [
      { modelKey: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', description: 'Google flagship reasoning, coding & 1M-context multimodal model via official Gemini API.', inCost: 1.25, outCost: 10.0, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'] as ModelCapability[], maxIn: 1048576, maxOut: 65536 },
      { modelKey: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', description: 'Fast, cost-efficient hybrid reasoning model with 1M context via official Gemini API.', inCost: 0.3, outCost: 2.5, caps: ['chat', 'writing', 'coding', 'vision', 'reasoning'] as ModelCapability[], maxIn: 1048576, maxOut: 65536 },
      { modelKey: 'gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', description: 'Ultra-low-cost, high-throughput Gemini model for instant chat and extraction.', inCost: 0.1, outCost: 0.4, caps: ['chat', 'writing', 'coding', 'vision'] as ModelCapability[], maxIn: 1048576, maxOut: 65536 },
      { modelKey: 'gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', description: 'Reliable low-latency multimodal Gemini model via official Gemini API.', inCost: 0.1, outCost: 0.4, caps: ['chat', 'writing', 'coding', 'vision'] as ModelCapability[], maxIn: 1048576, maxOut: 8192 },
      { modelKey: 'imagen-3.0-generate-002', displayName: 'Imagen 3', description: 'Official Google Imagen 3 photorealistic image generation model.', inCost: 0, outCost: 0, caps: ['image'] as ModelCapability[], maxIn: 8192, maxOut: 1024 },
      { modelKey: 'veo-2.0-generate-001', displayName: 'Veo 2', description: 'Official Google Veo 2 cinematic video generation model.', inCost: 0, outCost: 0, caps: ['video'] as ModelCapability[], maxIn: 8192, maxOut: 1024 },
    ];
    return items.map((item, idx) =>
      buildDiscoveredModel(
        provider,
        {
          modelKey: item.modelKey,
          displayName: item.displayName,
          description: item.description,
          capabilities: item.caps,
          providerInputCostPer1m: item.inCost,
          providerOutputCostPer1m: item.outCost,
          maxInputTokens: item.maxIn,
          maxOutputTokens: item.maxOut,
          createdTimestamp: 1760000000 - idx * 1000,
        },
        'catalog'
      )
    );
  }

  if (slug === 'openai') {
    const items = [
      { modelKey: 'gpt-5', displayName: 'GPT-5', description: 'OpenAI flagship model for complex coding, writing, analysis & reasoning via official OpenAI API.' },
      { modelKey: 'gpt-5-mini', displayName: 'GPT-5 Mini', description: 'Fast, economical GPT-5 family model for everyday chat, writing & code via official OpenAI API.' },
      { modelKey: 'gpt-5-nano', displayName: 'GPT-5 Nano', description: 'Ultra-fast, lowest-cost GPT-5 model for high-volume chat and quick tasks.' },
      { modelKey: 'gpt-4.1', displayName: 'GPT-4.1', description: '1M-context OpenAI coding & instruction-following specialist via official OpenAI API.' },
      { modelKey: 'gpt-4.1-mini', displayName: 'GPT-4.1 Mini', description: 'Balanced speed, 1M context, and low token pricing via official OpenAI API.' },
      { modelKey: 'gpt-4.1-nano', displayName: 'GPT-4.1 Nano', description: 'Instant, ultra-affordable GPT-4.1 tier for lightweight chat and classification.' },
      { modelKey: 'gpt-4o', displayName: 'GPT-4o', description: 'Multimodal OpenAI flagship with strong vision, voice-ready fluency, and code quality.' },
      { modelKey: 'gpt-4o-mini', displayName: 'GPT-4o Mini', description: 'Compact, affordable multimodal GPT-4o model via official OpenAI API.' },
      { modelKey: 'o3', displayName: 'OpenAI o3', description: 'Deep multi-step reasoning model for hard math, science, and architecture tasks.' },
      { modelKey: 'o4-mini', displayName: 'OpenAI o4-mini', description: 'Fast, cost-efficient reasoning model with strong coding and STEM performance.' },
      { modelKey: 'gpt-image-1', displayName: 'GPT Image 1', description: 'Official OpenAI high-fidelity image generation and editing model.' },
    ];
    return items.map((item, idx) => {
      const est = estimateOpenAIPricing(item.modelKey);
      return buildDiscoveredModel(
        provider,
        {
          modelKey: item.modelKey,
          displayName: item.displayName,
          description: item.description,
          capabilities: est.caps,
          providerInputCostPer1m: est.inCost,
          providerOutputCostPer1m: est.outCost,
          maxInputTokens: est.maxIn,
          maxOutputTokens: est.maxOut,
          createdTimestamp: 1760000000 - idx * 1000,
        },
        'catalog'
      );
    });
  }

  if (slug === 'anthropic') {
    const items = [
      { modelKey: 'claude-opus-4-1-20250805', displayName: 'Claude Opus 4.1', description: 'Anthropic most capable flagship model for complex engineering & deep reasoning via official Claude API.' },
      { modelKey: 'claude-sonnet-4-5-20250929', displayName: 'Claude Sonnet 4.5', description: 'Best-in-class coding, artifacts, and agentic reasoning model via official Claude API.' },
      { modelKey: 'claude-sonnet-4-20250514', displayName: 'Claude Sonnet 4', description: 'Balanced flagship Claude 4 model for writing, coding & vision via official Claude API.' },
      { modelKey: 'claude-3-7-sonnet-20250219', displayName: 'Claude 3.7 Sonnet', description: 'Hybrid extended-thinking Claude model for software engineering & analysis.' },
      { modelKey: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku', description: 'Fastest, most economical official Claude model for snappy responses.' },
    ];
    return items.map((item, idx) => {
      const est = estimateAnthropicPricing(item.modelKey);
      return buildDiscoveredModel(
        provider,
        {
          modelKey: item.modelKey,
          displayName: item.displayName,
          description: item.description,
          capabilities: est.caps,
          providerInputCostPer1m: est.inCost,
          providerOutputCostPer1m: est.outCost,
          maxInputTokens: est.maxIn,
          maxOutputTokens: est.maxOut,
          createdTimestamp: 1760000000 - idx * 1000,
        },
        'catalog'
      );
    });
  }

  if (slug === 'deepseek') {
    return [
      buildDiscoveredModel(provider, { modelKey: 'deepseek-chat', displayName: 'DeepSeek V3 (Chat)', description: 'Official DeepSeek V3 model for fast chat, writing, and software engineering.', capabilities: ['chat', 'writing', 'coding'], providerInputCostPer1m: 0.27, providerOutputCostPer1m: 1.1, maxInputTokens: 128000, maxOutputTokens: 8192 }, 'catalog'),
      buildDiscoveredModel(provider, { modelKey: 'deepseek-reasoner', displayName: 'DeepSeek R1 (Reasoner)', description: 'Official DeepSeek R1 chain-of-thought reasoning model for math and code.', capabilities: ['chat', 'writing', 'coding', 'reasoning'], providerInputCostPer1m: 0.55, providerOutputCostPer1m: 2.19, maxInputTokens: 128000, maxOutputTokens: 16384 }, 'catalog'),
    ];
  }

  if (slug === 'xai') {
    return [
      buildDiscoveredModel(provider, { modelKey: 'grok-3', displayName: 'Grok 3', description: 'Official xAI Grok 3 flagship reasoning and chat model.', capabilities: ['chat', 'writing', 'coding', 'reasoning'], providerInputCostPer1m: 3.0, providerOutputCostPer1m: 15.0, maxInputTokens: 131072, maxOutputTokens: 16384 }, 'catalog'),
      buildDiscoveredModel(provider, { modelKey: 'grok-3-mini', displayName: 'Grok 3 Mini', description: 'Fast, economical xAI Grok 3 Mini reasoning model.', capabilities: ['chat', 'writing', 'coding', 'reasoning'], providerInputCostPer1m: 0.3, providerOutputCostPer1m: 0.5, maxInputTokens: 131072, maxOutputTokens: 16384 }, 'catalog'),
    ];
  }

  if (slug === 'mistral') {
    return [
      buildDiscoveredModel(provider, { modelKey: 'mistral-large-latest', displayName: 'Mistral Large', description: 'Official Mistral flagship multilingual & reasoning model.', capabilities: ['chat', 'writing', 'coding'], providerInputCostPer1m: 2.0, providerOutputCostPer1m: 6.0, maxInputTokens: 128000, maxOutputTokens: 16384 }, 'catalog'),
      buildDiscoveredModel(provider, { modelKey: 'codestral-latest', displayName: 'Codestral', description: 'Official Mistral high-speed coding specialist model.', capabilities: ['chat', 'coding'], providerInputCostPer1m: 0.3, providerOutputCostPer1m: 0.9, maxInputTokens: 256000, maxOutputTokens: 16384 }, 'catalog'),
    ];
  }

  if (slug === 'groq') {
    return [
      buildDiscoveredModel(provider, { modelKey: 'llama-3.3-70b-versatile', displayName: 'Llama 3.3 70B (Groq)', description: 'Ultra-fast Meta Llama 3.3 70B served on Groq LPU hardware.', capabilities: ['chat', 'writing', 'coding'], providerInputCostPer1m: 0.59, providerOutputCostPer1m: 0.79, maxInputTokens: 128000, maxOutputTokens: 32768 }, 'catalog'),
      buildDiscoveredModel(provider, { modelKey: 'deepseek-r1-distill-llama-70b', displayName: 'DeepSeek R1 Distill 70B (Groq)', description: 'Lightning-fast DeepSeek R1 distilled reasoning on Groq.', capabilities: ['chat', 'writing', 'coding', 'reasoning'], providerInputCostPer1m: 0.75, providerOutputCostPer1m: 0.99, maxInputTokens: 128000, maxOutputTokens: 16384 }, 'catalog'),
    ];
  }

  if (slug === 'perplexity') {
    return [
      buildDiscoveredModel(provider, { modelKey: 'sonar-pro', displayName: 'Sonar Pro', description: 'Official Perplexity web-grounded research model with citations.', capabilities: ['chat', 'writing', 'reasoning'], providerInputCostPer1m: 3.0, providerOutputCostPer1m: 15.0, maxInputTokens: 200000, maxOutputTokens: 8192 }, 'catalog'),
      buildDiscoveredModel(provider, { modelKey: 'sonar', displayName: 'Sonar', description: 'Fast official Perplexity search-grounded chat model.', capabilities: ['chat', 'writing'], providerInputCostPer1m: 1.0, providerOutputCostPer1m: 1.0, maxInputTokens: 128000, maxOutputTokens: 8192 }, 'catalog'),
    ];
  }

  if (slug === 'freemodel') {
    const items: Array<{
      modelKey: string;
      displayName: string;
      description: string;
      capabilities: ModelCapability[];
      inCost: number;
      outCost: number;
      maxIn: number;
      maxOut: number;
    }> = [
      { modelKey: 'gpt-6-luna', displayName: 'GPT-6 Luna', description: 'Fast OpenAI GPT-6 Luna model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision'], inCost: 0.1, outCost: 0.5, maxIn: 1050000, maxOut: 16384 },
      { modelKey: 'gpt-6.1-terra', displayName: 'GPT-6.1 Terra', description: 'Balanced OpenAI GPT-6.1 Terra model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision'], inCost: 1.0, outCost: 5.0, maxIn: 1050000, maxOut: 16384 },
      { modelKey: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', description: 'High-speed frontier OpenAI GPT-6.2 Sol model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 2.0, outCost: 10.0, maxIn: 1050000, maxOut: 32768 },
      { modelKey: 'gpt-6.2-astra', displayName: 'GPT-6.2 Astra', description: 'Flagship OpenAI GPT-6.2 Astra reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 8.0, outCost: 40.0, maxIn: 1050000, maxOut: 32768 },
      { modelKey: 'claude-haiku-5.5', displayName: 'Claude Haiku 5.5', description: 'Fast Anthropic Claude Haiku 5.5 via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision'], inCost: 0.1, outCost: 0.5, maxIn: 200000, maxOut: 16384 },
      { modelKey: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', description: 'Anthropic Claude Sonnet 5.5 coding & writing model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 2.0, outCost: 10.0, maxIn: 200000, maxOut: 16384 },
      { modelKey: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', description: 'Flagship Anthropic Claude Opus 5.5 reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 4.0, outCost: 20.0, maxIn: 200000, maxOut: 16384 },
      { modelKey: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', description: 'Google Gemini 4 Hydrogen multimodal model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision'], inCost: 1.5, outCost: 7.5, maxIn: 1048576, maxOut: 16384 },
      { modelKey: 'gemini-4-argon', displayName: 'Gemini 4 Argon', description: 'Google Gemini 4 Argon coding & reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 3.0, outCost: 15.0, maxIn: 1048576, maxOut: 32768 },
      { modelKey: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon', description: 'Flagship Google Gemini 4 Carbon model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 4.0, outCost: 20.0, maxIn: 1048576, maxOut: 32768 },
      { modelKey: 'grok-4.7', displayName: 'Grok 4.7', description: 'xAI Grok 4.7 frontier reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'vision', 'reasoning'], inCost: 2.0, outCost: 10.0, maxIn: 256000, maxOut: 16384 },
      { modelKey: 'deepseek-v4.1-flash-1017', displayName: 'DeepSeek V4.1 Flash', description: 'Fast DeepSeek V4.1 Flash coding & reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'reasoning'], inCost: 0.25, outCost: 1.0, maxIn: 128000, maxOut: 16384 },
      { modelKey: 'kimi-k3', displayName: 'Kimi K3', description: 'Moonshot Kimi K3 reasoning model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'reasoning'], inCost: 0.5, outCost: 2.0, maxIn: 128000, maxOut: 16384 },
      { modelKey: 'qwen4-max', displayName: 'Qwen 4 Max', description: 'Alibaba Qwen 4 Max multilingual & coding model via FreeModel (freemodel.in).', capabilities: ['chat', 'writing', 'coding', 'reasoning'], inCost: 0.8, outCost: 3.2, maxIn: 128000, maxOut: 16384 },
    ];
    return items.map((item, idx) =>
      buildDiscoveredModel(
        provider,
        {
          modelKey: item.modelKey,
          displayName: item.displayName,
          description: item.description,
          capabilities: item.capabilities,
          providerInputCostPer1m: item.inCost,
          providerOutputCostPer1m: item.outCost,
          maxInputTokens: item.maxIn,
          maxOutputTokens: item.maxOut,
          createdTimestamp: 1765000000 - idx * 1000,
        },
        'catalog'
      )
    );
  }

  return [];
}

// ---------- Live Route Fetchers ----------

async function fetchLiveGoogleGeminiModels(
  provider: HubProviderRow,
  apiKey: string
): Promise<HubDiscoveredModel[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      {
        headers: {
          Accept: 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      throw new Error(`Google Gemini API returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        inputTokenLimit?: number;
        outputTokenLimit?: number;
        supportedGenerationMethods?: string[];
      }>;
    };

    const results: HubDiscoveredModel[] = [];
    for (const raw of payload.models || []) {
      const fullId = (raw.name || '').trim();
      const modelKey = fullId.replace(/^models\//i, '');
      if (!modelKey) continue;
      const lower = modelKey.toLowerCase();
      // Skip embeddings, aqa, legacy palm/bison/gecko, and internal tuning models
      if (
        lower.includes('embedding') ||
        lower.includes('aqa') ||
        lower.includes('bison') ||
        lower.includes('gecko') ||
        lower.includes('learnlm') ||
        lower.includes('tts')
      ) {
        continue;
      }
      const methods = raw.supportedGenerationMethods || [];
      const supportsUsable =
        methods.includes('generateContent') ||
        methods.includes('predict') ||
        methods.includes('predictLongRunning') ||
        lower.includes('gemini') ||
        lower.includes('imagen') ||
        lower.includes('veo');
      if (!supportsUsable) continue;

      const est = estimateGeminiPricing(modelKey);
      results.push(
        buildDiscoveredModel(
          provider,
          {
            modelKey,
            displayName: raw.displayName?.trim() || titleFromModelId(modelKey),
            description: raw.description?.trim(),
            capabilities: est.caps,
            providerInputCostPer1m: est.inCost,
            providerOutputCostPer1m: est.outCost,
            maxInputTokens: raw.inputTokenLimit || 1048576,
            maxOutputTokens: raw.outputTokenLimit || 8192,
            createdTimestamp: 1760000000,
          },
          'live'
        )
      );
    }

    // Sort flagship Gemini models first (newest versions on top), then Imagen/Veo, then others
    const rankGemini = (key: string): number => {
      const k = key.toLowerCase();
      if (k.startsWith('gemini-')) return 3;
      if (k.startsWith('imagen-') || k.startsWith('veo-') || k.includes('nano-banana')) return 2;
      if (k.startsWith('gemma-')) return 1;
      return 0;
    };
    return results.sort(
      (a, b) => rankGemini(b.modelKey) - rankGemini(a.modelKey) || b.modelKey.localeCompare(a.modelKey)
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveOpenAIModels(
  provider: HubProviderRow,
  apiKey: string
): Promise<HubDiscoveredModel[]> {
  const baseUrl = provider.baseUrl.replace(/\/$/, '');
  const urlCheck = isAllowedProviderBaseUrl(baseUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Disallowed OpenAI base URL');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`OpenAI API returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: Array<{ id?: string; created?: number; owned_by?: string }>;
    };
    const results: HubDiscoveredModel[] = [];
    for (const raw of payload.data || []) {
      const modelKey = (raw.id || '').trim();
      if (!modelKey || !isUsableOpenAIModelId(modelKey)) continue;
      const est = estimateOpenAIPricing(modelKey);
      results.push(
        buildDiscoveredModel(
          provider,
          {
            modelKey,
            displayName: titleFromModelId(modelKey),
            description: `Official OpenAI ${titleFromModelId(modelKey)} model via direct OpenAI API.`,
            capabilities: est.caps,
            providerInputCostPer1m: est.inCost,
            providerOutputCostPer1m: est.outCost,
            maxInputTokens: est.maxIn,
            maxOutputTokens: est.maxOut,
            createdTimestamp: Number(raw.created || 0),
          },
          'live'
        )
      );
    }
    return results.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveAnthropicModels(
  provider: HubProviderRow,
  apiKey: string
): Promise<HubDiscoveredModel[]> {
  const baseUrl = provider.baseUrl.replace(/\/$/, '');
  const urlCheck = isAllowedProviderBaseUrl(baseUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Disallowed Anthropic base URL');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(`${baseUrl}/models?limit=100`, {
      headers: {
        Accept: 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Anthropic API returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string; created_at?: string }>;
    };
    const results: HubDiscoveredModel[] = [];
    for (const raw of payload.data || []) {
      const modelKey = (raw.id || '').trim();
      if (!modelKey) continue;
      const est = estimateAnthropicPricing(modelKey);
      const createdTs = raw.created_at ? Math.floor(Date.parse(raw.created_at) / 1000) || 0 : 0;
      results.push(
        buildDiscoveredModel(
          provider,
          {
            modelKey,
            displayName: raw.display_name?.trim() || titleFromModelId(modelKey),
            description: `Official Anthropic ${raw.display_name?.trim() || titleFromModelId(modelKey)} model via direct Claude API.`,
            capabilities: est.caps,
            providerInputCostPer1m: est.inCost,
            providerOutputCostPer1m: est.outCost,
            maxInputTokens: est.maxIn,
            maxOutputTokens: est.maxOut,
            createdTimestamp: createdTs,
          },
          'live'
        )
      );
    }
    return results.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveOpenAICompatibleModels(
  provider: HubProviderRow,
  apiKey: string
): Promise<HubDiscoveredModel[]> {
  const baseUrl = provider.baseUrl.replace(/\/$/, '');
  const urlCheck = isAllowedProviderBaseUrl(baseUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Disallowed provider Base URL');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${provider.name} returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        description?: string;
        created?: number;
        context_length?: number;
      }>;
    };
    const results: HubDiscoveredModel[] = [];
    for (const raw of payload.data || []) {
      const modelKey = (raw.id || '').trim();
      if (!modelKey || modelKey.length > 120) continue;
      const lower = modelKey.toLowerCase();
      if (lower.includes('embed') || lower.includes('whisper') || lower.includes('tts') || lower.includes('moderation')) {
        continue;
      }
      const caps: ModelCapability[] = ['chat', 'writing', 'coding'];
      if (/vision|vl|pixtral|4o|gemini|claude/.test(lower)) caps.push('vision');
      if (/r1|reason|think|qwq|o1|o3|o4|pro/.test(lower)) caps.push('reasoning');

      results.push(
        buildDiscoveredModel(
          provider,
          {
            modelKey,
            displayName: raw.name?.trim() || titleFromModelId(modelKey),
            description: raw.description?.trim(),
            capabilities: caps,
            providerInputCostPer1m: 0.4,
            providerOutputCostPer1m: 1.2,
            maxInputTokens: raw.context_length || 128000,
            maxOutputTokens: 16384,
            createdTimestamp: Number(raw.created || 0),
          },
          'live'
        )
      );
    }
    return results.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveFreeModelModels(
  provider: HubProviderRow,
  apiKey?: string
): Promise<HubDiscoveredModel[]> {
  const baseUrl = normalizeProviderBaseUrl(provider.baseUrl, provider.slug);
  const urlCheck = isAllowedProviderBaseUrl(baseUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Disallowed provider Base URL');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const response = await fetch(`${baseUrl}/models`, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${provider.name} returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        display_name?: string;
        description?: string;
        type?: string;
        created?: number;
        context_window?: number;
        context_length?: number;
        supports_vision?: boolean;
        capabilities?: string[];
        pricing?: {
          input_per_1k?: number;
          output_per_1k?: number;
        };
      }>;
    };
    const results: HubDiscoveredModel[] = [];
    for (const raw of payload.data || []) {
      const modelKey = (raw.id || '').trim();
      if (!modelKey || modelKey.length > 120) continue;
      if (raw.type && raw.type !== 'chat') continue;
      const lower = modelKey.toLowerCase();
      if (
        lower.includes('embed') ||
        lower.includes('whisper') ||
        lower.includes('tts') ||
        lower.includes('moderation')
      ) {
        continue;
      }

      const rawCaps = Array.isArray(raw.capabilities)
        ? raw.capabilities.map((c) => String(c).toLowerCase())
        : [];
      const caps: ModelCapability[] = ['chat', 'writing', 'coding'];
      if (raw.supports_vision || rawCaps.includes('vision') || /vision|vl|gpt-6|gemini-4|claude/.test(lower)) {
        caps.push('vision');
      }
      if (rawCaps.includes('reasoning') || /opus|astra|sol|carbon|argon|r1|reason|pro|k3|grok-4/.test(lower)) {
        caps.push('reasoning');
      }

      const inPer1k = Number(raw.pricing?.input_per_1k);
      const outPer1k = Number(raw.pricing?.output_per_1k);
      const providerInputCostPer1m =
        Number.isFinite(inPer1k) && inPer1k > 0 ? Number((inPer1k * 1000).toFixed(4)) : 0.2;
      const providerOutputCostPer1m =
        Number.isFinite(outPer1k) && outPer1k > 0 ? Number((outPer1k * 1000).toFixed(4)) : 0.8;
      const contextWindow =
        Number(raw.context_window) > 0
          ? Number(raw.context_window)
          : Number(raw.context_length) > 0
            ? Number(raw.context_length)
            : 128000;

      results.push(
        buildDiscoveredModel(
          provider,
          {
            modelKey,
            displayName: raw.display_name?.trim() || raw.name?.trim() || titleFromModelId(modelKey),
            description:
              raw.description?.trim() ||
              `${raw.display_name?.trim() || raw.name?.trim() || titleFromModelId(modelKey)} via FreeModel (freemodel.in).`,
            capabilities: caps,
            providerInputCostPer1m,
            providerOutputCostPer1m,
            maxInputTokens: contextWindow,
            maxOutputTokens: caps.includes('reasoning') ? 32768 : 16384,
            createdTimestamp: Number(raw.created || 0),
          },
          'live'
        )
      );
    }
    return results.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchModelsForProviderRoute(
  provider: HubProviderRow,
  forceRefresh = false
): Promise<{
  models: HubDiscoveredModel[];
  source: 'live' | 'cache' | 'catalog';
  errorNote?: string;
}> {
  const slug = provider.slug.toLowerCase();

  // OpenRouter has its own dedicated live catalog with real pricing
  if (slug === 'openrouter') {
    const { models, source } = await fetchLiveOpenRouterCatalog(forceRefresh);
    return {
      models: models.map((m) => ({
        modelKey: m.modelKey,
        displayName: m.displayName,
        description: m.description,
        providerId: provider.id,
        providerSlug: provider.slug,
        providerName: provider.name,
        vendorFamilyId: m.vendorFamilyId,
        vendorFamilyLabel: m.vendorFamilyLabel,
        capabilities: m.capabilities,
        providerInputCostPer1m: m.providerInputCostPer1m,
        providerOutputCostPer1m: m.providerOutputCostPer1m,
        creditCostBase: m.creditCostBase,
        creditCostPer1kTokens: m.creditCostPer1kTokens,
        maxInputTokens: m.maxInputTokens,
        maxOutputTokens: m.maxOutputTokens,
        minPlanTier: m.minPlanTier,
        createdTimestamp: m.createdTimestamp,
        source: source === 'fallback' ? 'catalog' : source,
      })),
      source: source === 'fallback' ? 'catalog' : source,
    };
  }

  const now = Date.now();
  const cached = routeCache.get(provider.id);
  if (!forceRefresh && cached && now - cached.fetchedAt < ROUTE_CACHE_TTL_MS) {
    return {
      models: cached.models,
      source: cached.source === 'live' ? 'cache' : 'catalog',
      errorNote: cached.errorNote,
    };
  }

  const apiKey = resolveProviderApiKey(provider.envKeyName);

  // FreeModel (freemodel.in) exposes a public /v1/models catalog with live pricing & capabilities
  if (slug === 'freemodel') {
    const keyNotice = apiKey
      ? undefined
      : `${provider.envKeyName} is not set in server Secrets yet. Showing live freemodel.in catalog; add ${provider.envKeyName} in Settings > Secrets to run requests.`;
    try {
      const liveModels = await fetchLiveFreeModelModels(provider, apiKey);
      if (liveModels.length > 0) {
        routeCache.set(provider.id, {
          models: liveModels,
          source: 'live',
          fetchedAt: now,
          errorNote: keyNotice,
        });
        return { models: liveModels, source: 'live', errorNote: keyNotice };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live FreeModel sync failed.';
      const fallback = getCuratedCatalogForProvider(provider);
      routeCache.set(provider.id, {
        models: fallback,
        source: 'catalog',
        fetchedAt: now,
        errorNote: msg,
      });
      return { models: fallback, source: 'catalog', errorNote: msg };
    }
    const fallback = getCuratedCatalogForProvider(provider);
    return { models: fallback, source: 'catalog', errorNote: keyNotice };
  }

  if (!apiKey) {
    const fallback = getCuratedCatalogForProvider(provider);
    return {
      models: fallback,
      source: 'catalog',
      errorNote: `${provider.envKeyName} is not set in server Secrets yet. Showing official catalog; set ${provider.envKeyName} to sync live API models.`,
    };
  }

  try {
    let liveModels: HubDiscoveredModel[] = [];
    if (slug === 'google') {
      liveModels = await fetchLiveGoogleGeminiModels(provider, apiKey);
    } else if (slug === 'openai') {
      liveModels = await fetchLiveOpenAIModels(provider, apiKey);
    } else if (slug === 'anthropic') {
      liveModels = await fetchLiveAnthropicModels(provider, apiKey);
    } else {
      liveModels = await fetchLiveOpenAICompatibleModels(provider, apiKey);
    }

    if (liveModels.length > 0) {
      routeCache.set(provider.id, {
        models: liveModels,
        source: 'live',
        fetchedAt: now,
      });
      return { models: liveModels, source: 'live' };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Live model sync failed.';
    const fallback = getCuratedCatalogForProvider(provider);
    routeCache.set(provider.id, {
      models: fallback,
      source: 'catalog',
      fetchedAt: now,
      errorNote: msg,
    });
    return {
      models: fallback,
      source: 'catalog',
      errorNote: msg,
    };
  }

  const fallback = getCuratedCatalogForProvider(provider);
  return { models: fallback, source: 'catalog' };
}

export function searchHubDiscoveredModels(
  models: HubDiscoveredModel[],
  query: string,
  limit = 80
): HubDiscoveredModel[] {
  const q = query.trim().toLowerCase();
  const boundedLimit = Math.max(1, Math.min(200, limit));
  if (!q) {
    return models.slice(0, boundedLimit);
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: HubDiscoveredModel; score: number }> = [];

  for (const item of models) {
    const keyLower = item.modelKey.toLowerCase();
    const nameLower = item.displayName.toLowerCase();
    const providerLower = `${item.providerName} ${item.providerSlug}`.toLowerCase();
    const familyLower = `${item.vendorFamilyId} ${item.vendorFamilyLabel}`.toLowerCase();
    const haystack = `${keyLower} ${nameLower} ${providerLower} ${familyLower} ${item.capabilities.join(' ')}`;

    if (!tokens.every((t) => haystack.includes(t))) continue;

    let score = 0;
    if (keyLower === q || nameLower === q) score += 1000;
    else if (keyLower.startsWith(q) || nameLower.startsWith(q)) score += 500;
    else if (familyLower.startsWith(q) || providerLower.startsWith(q)) score += 320;
    else if (nameLower.includes(q)) score += 220;
    else if (keyLower.includes(q)) score += 180;
    else score += 90;

    if (item.source === 'live' || item.source === 'cache') score += 30;
    scored.push({ item, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || b.item.createdTimestamp - a.item.createdTimestamp)
    .slice(0, boundedLimit)
    .map((s) => s.item);
}

function extractSafeProbeErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  let extracted = trimmed;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | unknown;
      message?: unknown;
      detail?: unknown;
    };
    if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      'message' in parsed.error &&
      typeof parsed.error.message === 'string'
    ) {
      extracted = parsed.error.message;
    } else if (typeof parsed.error === 'string') {
      extracted = parsed.error;
    } else if (typeof parsed.message === 'string') {
      extracted = parsed.message;
    } else if (typeof parsed.detail === 'string') {
      extracted = parsed.detail;
    }
  } catch {
    // plain text error response
  }
  const clean = extracted
    .replace(/\b(?:fm|sk|AIza)[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.startsWith('<')) return '';
  return clean.slice(0, 180);
}

export async function probeProviderLiveConnection(provider: HubProviderRow): Promise<{
  ok: boolean;
  isConfigured: boolean;
  latencyMs: number;
  status?: number;
  message: string;
}> {
  const apiKey = resolveProviderApiKey(provider.envKeyName);
  if (!apiKey) {
    return {
      ok: false,
      isConfigured: false,
      latencyMs: 0,
      message: `${provider.envKeyName} is not set in server environment secrets.`,
    };
  }

  const baseUrl = normalizeProviderBaseUrl(provider.baseUrl, provider.slug);
  const urlCheck = isAllowedProviderBaseUrl(baseUrl);
  if (!urlCheck.valid) {
    return {
      ok: false,
      isConfigured: true,
      latencyMs: 0,
      message: urlCheck.error || 'Provider Base URL is not allowed.',
    };
  }

  const slug = provider.slug.toLowerCase();

  if (slug === 'freemodel') {
    // FreeModel's /v1/models endpoint is public, so verify the API key against /chat/completions.
    // Try FreeModel Two first (if configured), then primary FreeModel key on billing/auth/quota errors.
    const url = `${baseUrl}/chat/completions`;
    const keyChain = resolveFreeModelApiKeyChain();
    const keysToTry = keyChain.length > 0 ? keyChain : [apiKey];
    const hasTwoTierFailover =
      keysToTry.length > 1 && Boolean(resolveProviderApiKey('FREEMODEL_TWO_API_KEY'));
    const probePayloads: Array<Record<string, unknown>> = [
      {
        model: 'claude-haiku-5.5',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 16,
      },
      {
        model: 'gpt-6.2-astra',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 16,
      },
      {
        model: 'gpt-6-luna',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 16,
      },
      {
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 16,
      },
      {
        model: 'deepseek-v4.1-flash-1017',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 16,
      },
    ];

    const startedAt = Date.now();
    let lastStatus: number | undefined;
    let lastDetail = '';
    let sawTimeout = false;

    for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
      const candidateKey = keysToTry[keyIdx];
      const hasNextKey = keyIdx < keysToTry.length - 1;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'SostaAI/1.0',
        Authorization: `Bearer ${candidateKey}`,
      };

      for (const payload of probePayloads) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          const latencyMs = Date.now() - startedAt;
          if (response.ok) {
            const statusMessage =
              keyIdx > 0
                ? `${provider.name} connected via backup FreeModel key after FreeModel Two failed (${latencyMs} ms).`
                : hasTwoTierFailover
                  ? `${provider.name} connected via FreeModel Two (primary) · backup FreeModel key ready (${latencyMs} ms).`
                  : `${provider.name} connected successfully (${latencyMs} ms).`;
            return {
              ok: true,
              isConfigured: true,
              latencyMs,
              status: response.status,
              message: statusMessage,
            };
          }
          lastStatus = response.status;
          const errText = await response.text().catch(() => '');
          lastDetail = extractSafeProbeErrorDetail(errText);
          // Stop probing models on this key on auth/billing/rate-limit — try next key if available
          if (
            response.status === 401 ||
            response.status === 402 ||
            response.status === 403 ||
            response.status === 429
          ) {
            if (hasNextKey) {
              break;
            }
            return {
              ok: false,
              isConfigured: true,
              latencyMs,
              status: response.status,
              message: lastDetail
                ? `${provider.name} rejected the key (HTTP ${response.status}): ${lastDetail}`
                : `${provider.name} rejected the API key (HTTP ${response.status}).`,
            };
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            sawTimeout = true;
            lastDetail = 'Request timed out after 10s';
          } else {
            lastDetail = 'Connection check failed';
          }
          // Try next fast probe model or backup key before failing
        } finally {
          clearTimeout(timer);
        }
      }
    }

    const totalLatency = Date.now() - startedAt;
    return {
      ok: false,
      isConfigured: true,
      latencyMs: totalLatency,
      status: lastStatus,
      message: sawTimeout && !lastStatus
        ? `${provider.name} timed out after 10s.`
        : lastDetail
          ? `${provider.name} returned HTTP ${lastStatus ?? 'error'}: ${lastDetail}`
          : `${provider.name} returned HTTP ${lastStatus ?? 'error'}.`,
    };
  }

  let url = `${baseUrl}/models`;
  let headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  if (slug === 'google') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
    headers = { Accept: 'application/json', 'x-goog-api-key': apiKey };
  } else if (slug === 'openrouter') {
    url = 'https://openrouter.ai/api/v1/auth/key';
    headers = { Accept: 'application/json', Authorization: `Bearer ${apiKey}` };
  } else if (slug === 'anthropic') {
    url = `${baseUrl}/models?limit=1`;
    headers = {
      Accept: 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    if (response.ok) {
      return {
        ok: true,
        isConfigured: true,
        latencyMs,
        status: response.status,
        message: `${provider.name} connected successfully (${latencyMs} ms).`,
      };
    }
    const errText = await response.text().catch(() => '');
    const detail = extractSafeProbeErrorDetail(errText);
    const isAuthFailure = response.status === 401 || response.status === 403;
    return {
      ok: false,
      isConfigured: true,
      latencyMs,
      status: response.status,
      message: detail
        ? `${provider.name} ${isAuthFailure ? 'rejected the key' : 'returned'} (HTTP ${response.status}): ${detail}`
        : `${provider.name} ${isAuthFailure ? 'rejected the key' : 'returned'} HTTP ${response.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      isConfigured: true,
      latencyMs: Date.now() - startedAt,
      message:
        err instanceof Error && err.name === 'AbortError'
          ? `${provider.name} timed out after 10s.`
          : `${provider.name} connection check failed.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function clearProviderRouteCache(providerId?: string): void {
  if (providerId) {
    routeCache.delete(providerId);
  } else {
    routeCache.clear();
  }
}
