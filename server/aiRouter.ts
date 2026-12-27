import { createHash } from 'node:crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { AgentToolName } from '../shared/agentPipeline';
import type { AgentToolDefinition } from './agentTools';
import type {
  AttachmentPayload,
  GroundingSource,
  ImageAspectRatio,
  ImageResolution,
  ProviderSlug,
  ReasoningEffortLevel,
  StructuredOutputConfig,
  WorkspaceMode,
} from '../shared/types';
import {
  estimateTokenCount,
  extractOpenRouterImageUrl,
  getImageModelCapabilities,
  normalizeImageGenerationParams,
  parseFriendlyProviderError,
  parseOpenRouterAffordableTokens,
  shouldUseOpenRouterCacheControl,
} from '../shared/billingLogic';

export interface RouterMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: AttachmentPayload[];
}

export interface StreamCompletionParams {
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  messages: RouterMessage[];
  systemInstruction: string;
  maxOutputTokens: number;
  maxContextTokens?: number;
  reasoningEffort?: ReasoningEffortLevel;
  thinkingBudgetTokens?: number;
  enableWebGrounding?: boolean;
  structuredOutput?: StructuredOutputConfig;
  maxRetries: number;
  signal: AbortSignal;
  onChunk: (deltaText: string) => void;
  onReasoningChunk?: (deltaReasoning: string) => void;
  onGroundingSources?: (sources: GroundingSource[]) => void;
}

export interface StreamCompletionResult {
  fullText: string;
  reasoningText?: string;
  groundingSources?: GroundingSource[];
  inputTokens: number;
  outputTokens: number;
  providerCostUsd?: number;
  actualProviderSlug?: ProviderSlug;
  actualModelKey?: string;
}

const PROVIDER_ENV_ALIASES: Record<string, string[]> = {
  OPENROUTER_API_KEY: [
    'OPENROUTER_API_KEY',
    'Open_Router',
    'OPEN_ROUTER',
    'OPEN_ROUTER_API_KEY',
    'OPENROUTER_KEY',
    'OPENROUTER',
  ],
  FREEMODEL_TWO_API_KEY: [
    'FREEMODEL_TWO_API_KEY',
    'FREEMODEL_TWO',
    'FREEMODEL_TWO_KEY',
    'FREEMODEL_TWO_TOKEN',
    'FREEMODEL_TWO_API',
    'FREEMODEL_TWO_IN_API_KEY',
    'FREEMODEL2_API_KEY',
    'FREEMODEL2_KEY',
    'FREEMODEL2',
    'FREEMODEL_2_API_KEY',
    'FREEMODEL_2_KEY',
    'FREEMODEL_2',
    'FREE_MODEL_TWO_API_KEY',
    'FREE_MODEL_TWO_KEY',
    'FREE_MODEL_TWO',
    'FREE_MODEL_2_API_KEY',
    'FREE_MODEL_2_KEY',
    'FREE_MODEL_2',
  ],
  FREEMODEL_API_KEY: [
    'FREEMODEL_API_KEY',
    'FREE_MODEL_API_KEY',
    'FREEMODEL_KEY',
    'FREE_MODEL_KEY',
    'FREEMODEL_IN_API_KEY',
    'FREEMODEL_API',
    'FREEMODEL_TOKEN',
    'FREEMODEL',
    'FREE_MODEL',
  ],
  GEMINI_API_KEY: [
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_2',
    'GOOGLE_API_KEY',
    'GOOGLE_GEMINI_API_KEY',
    'GEMINI_KEY',
    'Gemini_Api',
    'GEMINI_API',
  ],
  OPENAI_API_KEY: [
    'OPENAI_API_KEY',
    'GPT_Api',
    'GPT_API',
    'GPT_API_KEY',
    'CHATGPT_API_KEY',
    'OPENAI_KEY',
    'OPEN_AI_API_KEY',
    'Open_AI',
    'OPENAI',
  ],
  ANTHROPIC_API_KEY: [
    'ANTHROPIC_API_KEY',
    'CLAUDE_API_KEY',
    'ANTHROPIC_KEY',
    'CLAUDE_KEY',
    'Claude_Api',
    'ANTHROPIC',
  ],
  GROQ_API_KEY: [
    'GROQ_API_KEY',
    'GROQ_KEY',
    'GROQ_TOKEN',
    'GROQ',
  ],
  ELEVENLABS_API_KEY: [
    'ELEVENLABS_API_KEY',
    'ELEVEN_LABS_API_KEY',
    'ELEVENLABS_KEY',
    'ELEVEN_LABS_KEY',
    'ELEVENLABS_API',
    'ELEVENLABS_TOKEN',
    'ELEVENLABS',
    'ELEVEN_LABS',
  ],
  ELEVENLABS_VOICE_ID: [
    'ELEVENLABS_VOICE_ID',
    'ELEVEN_LABS_VOICE_ID',
  ],
  CARTESIA_API_KEY: [
    'CARTESIA_API_KEY',
    'CARTESIA_KEY',
    'CARTESIA_API',
    'CARTESIA_TOKEN',
    'CARTESIA',
  ],
  CARTESIA_VOICE_ID: [
    'CARTESIA_VOICE_ID',
    'CARTESIA_VOICE',
  ],
};

export const FREEMODEL_BASE_URL = 'https://freemodel.in/v1';

const FREEMODEL_EXACT_LIVE_IDS = new Set([
  'gpt-6-luna',
  'gpt-6.1-terra',
  'gpt-6.2-sol',
  'gpt-6.2-astra',
  'gpt-5.6-terra',
  'claude-haiku-5.5',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-opus-5-5',
  'gemini-4-hydrogen',
  'gemini-4-argon',
  'gemini-4-carbon',
  'grok-4.6',
  'grok-4.7',
  'grok-4.5',
  'deepseek-v4.1-flash-1017',
  'deepseek-v4-pro',
  'deepseek-v4-flash',
  'deepseek-v4-flash-vision-exp',
  'kimi-k3',
  'kimi-k3.1-pro',
  'qwen4-max',
  'qwen3.8-flash',
  'glm-5.3',
  'glm-5.3-flash',
  'glm-5.4',
  'minimax-m3.1-flash',
  'mimo-v2.6-flash',
]);

/**
 * Maps OpenRouter / vendor-prefixed model keys to active FreeModel (freemodel.in) model IDs.
 */
export function mapModelKeyToFreeModel(modelKey: string): string {
  const cleaned = modelKey.trim().replace(/:(free|extended|nitro|floor)$/i, '');
  if (!cleaned) return 'gpt-6-luna';
  const lower = cleaned.toLowerCase();

  if (FREEMODEL_EXACT_LIVE_IDS.has(lower)) {
    return lower;
  }

  const unprefixed = lower.includes('/') ? lower.slice(lower.indexOf('/') + 1) : lower;
  if (FREEMODEL_EXACT_LIVE_IDS.has(unprefixed)) {
    return unprefixed;
  }

  // OpenAI / ChatGPT family
  if (lower.startsWith('openai/') || unprefixed.startsWith('gpt-')) {
    if (unprefixed.startsWith('gpt-6.2-astra')) return 'gpt-6.2-astra';
    if (unprefixed.startsWith('gpt-6.2-sol')) return 'gpt-6.2-sol';
    if (unprefixed.startsWith('gpt-6.1-terra')) return 'gpt-6.1-terra';
    if (unprefixed.startsWith('gpt-5.6')) return 'gpt-5.6-terra';
    return 'gpt-6-luna';
  }

  // Anthropic / Claude family (FreeModel uses hyphenated 5-5 for Sonnet/Opus)
  if (lower.startsWith('anthropic/') || unprefixed.startsWith('claude-')) {
    if (unprefixed.includes('haiku')) return 'claude-haiku-5.5';
    if (unprefixed.includes('opus') || unprefixed.includes('fable') || unprefixed.includes('mythos')) {
      return 'claude-opus-5-5';
    }
    if (unprefixed === 'claude-sonnet-5') return 'claude-sonnet-5';
    return 'claude-sonnet-5-5';
  }

  // Google Gemma models are not hosted on FreeModel — fall back to a reliable fast model
  if (unprefixed.startsWith('gemma')) {
    return 'gpt-6-luna';
  }

  // Google / Gemini family
  if (lower.startsWith('google/') || unprefixed.startsWith('gemini-')) {
    if (unprefixed.includes('carbon')) return 'gemini-4-carbon';
    if (unprefixed.includes('argon') || unprefixed.includes('neon') || unprefixed.includes('pro')) {
      return 'gemini-4-argon';
    }
    return 'gemini-4-hydrogen';
  }

  // xAI / Grok family
  if (lower.startsWith('x-ai/') || unprefixed.startsWith('grok-')) {
    if (unprefixed.includes('4.7')) return 'grok-4.7';
    if (unprefixed.includes('4.5')) return 'grok-4.5';
    return 'grok-4.6';
  }

  // DeepSeek family
  if (lower.startsWith('deepseek/') || unprefixed.startsWith('deepseek')) {
    if (unprefixed.includes('vision')) return 'deepseek-v4-flash-vision-exp';
    if (unprefixed.includes('pro') || unprefixed.includes('r1') || unprefixed.includes('reason')) {
      return 'deepseek-v4-pro';
    }
    return 'deepseek-v4.1-flash-1017';
  }

  // Moonshot Kimi / Qwen / GLM / MiniMax
  if (unprefixed.includes('kimi')) {
    return unprefixed.includes('pro') || unprefixed.includes('3.1') ? 'kimi-k3.1-pro' : 'kimi-k3';
  }
  if (unprefixed.includes('qwen')) {
    return unprefixed.includes('max') ? 'qwen4-max' : 'qwen3.8-flash';
  }
  if (unprefixed.includes('glm')) {
    if (unprefixed.includes('5.4')) return 'glm-5.4';
    if (unprefixed.includes('flash')) return 'glm-5.3-flash';
    return 'glm-5.3';
  }
  if (unprefixed.includes('minimax')) {
    return 'minimax-m3.1-flash';
  }

  return 'gpt-6-luna';
}

export function normalizeOpenRouterModelKey(modelKey: string): string {
  const trimmed = (modelKey || '').trim().replace(/^~+/, '');
  const lower = trimmed.toLowerCase();
  if (
    lower === 'anthropic/claude-3.7-sonnet' ||
    lower === 'anthropic/claude-3.7-sonnet:beta' ||
    lower === 'anthropic/claude-3.7-sonnet:thinking' ||
    lower === 'anthropic/claude-3.5-sonnet' ||
    lower === 'anthropic/claude-3.5-sonnet-20240620' ||
    lower === 'anthropic/claude-3-sonnet'
  ) {
    return 'anthropic/claude-haiku-5.5';
  }
  if (lower === 'anthropic/claude-3-haiku' || lower === 'anthropic/claude-3.5-haiku') {
    return 'anthropic/claude-haiku-5.5';
  }
  if (lower === 'anthropic/claude-3-opus') {
    return 'anthropic/claude-opus-5.5';
  }
  return trimmed;
}

export class ProviderHttpError extends Error {
  status: number;
  rawBody: string;

  constructor(message: string, status: number, rawBody = '') {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.rawBody = rawBody;
  }
}

export function normalizeProviderBaseUrl(baseUrl: string, providerSlug: string): string {
  const trimmed = (baseUrl || '').trim().replace(/\/+$/, '');
  const slug = providerSlug.toLowerCase();
  if (slug === 'freemodel') {
    if (!trimmed) return FREEMODEL_BASE_URL;
    if (/\/v1$/i.test(trimmed)) return trimmed;
    if (/^https:\/\/[^/]+$/i.test(trimmed)) return `${trimmed}/v1`;
  }
  if (slug === 'groq') {
    if (!trimmed) return 'https://api.groq.com/openai/v1';
    if (/\/openai\/v1$/i.test(trimmed)) return trimmed;
    if (/^https:\/\/api\.groq\.com$/i.test(trimmed)) return 'https://api.groq.com/openai/v1';
  }
  return trimmed;
}

export function shouldFallbackFromOpenRouter(err: unknown): boolean {
  if (err instanceof ProviderHttpError) {
    return (
      err.status === 400 ||
      err.status === 401 ||
      err.status === 402 ||
      err.status === 403 ||
      err.status === 404 ||
      err.status === 429 ||
      err.status >= 500
    );
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('(400)') ||
    msg.includes('(401)') ||
    msg.includes('(402)') ||
    msg.includes('(403)') ||
    msg.includes('(404)') ||
    msg.includes('(504)') ||
    msg.includes('timed out') ||
    msg.includes('invalid, revoked, or expired') ||
    msg.includes('user not found') ||
    msg.includes('credit or monthly spending limit') ||
    msg.includes('service interruption')
  );
}

function cleanApiKeyValue(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  // Strip accidental surrounding quotes from .env or Secrets paste
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  // Strip accidental "Bearer " prefix
  if (/^bearer\s+/i.test(cleaned)) {
    cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  }
  if (
    !cleaned ||
    cleaned.length <= 6 ||
    cleaned.startsWith('MY_') ||
    /^__AIST(?:UDIO_PLACEHOLDER|_SYNTHETIC)/i.test(cleaned) ||
    /(?:PLACEHOLDER|SYNTHETIC_IGNORED|DO_NOT_USE)/i.test(cleaned)
  ) {
    return undefined;
  }
  return cleaned;
}

const FREEMODEL_TWO_KEY_NAME_REGEX =
  /^free_?model_?(?:two|2)(?:_(?:in|api|key|token))?(?:_key)?$/;
const FREEMODEL_BILLING_OR_AUTH_REGEX =
  /credit|quota|balance|insufficient|afford|exhausted|billing|spending limit|monthly limit|payment required|fund|invalid.*key|incorrect api key|unauthorized|expired|revoked/i;
const FREEMODEL_PAID_MODEL_REGEX =
  /is a paid model|buy a plan to use it|upgrade to a paid plan|paid403|permission_error/i;
const FREEMODEL_KEY_EXHAUSTION_COOLDOWN_MS = 5 * 60_000;
const exhaustedFreeModelKeys = new Map<string, number>();

export function isFreeModelPaidModelError(err: unknown): boolean {
  if (err instanceof ProviderHttpError) {
    if (err.status !== 403) return false;
    return FREEMODEL_PAID_MODEL_REGEX.test(`${err.message}\n${err.rawBody}`);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return FREEMODEL_PAID_MODEL_REGEX.test(msg);
}

export function resolveFreeModelFreeFallbackKey(modelKey: string): string {
  const lower = (modelKey || '').trim().toLowerCase();
  if (/claude|anthropic/i.test(lower) && lower !== 'claude-haiku-5.5') {
    return 'claude-haiku-5.5';
  }
  if (/grok/i.test(lower) && lower !== 'grok-4.7') {
    return 'grok-4.7';
  }
  if (/glm/i.test(lower) && lower !== 'glm-5.3-flash') {
    return 'glm-5.3-flash';
  }
  if (/deepseek/i.test(lower) && lower !== 'deepseek-v4.1-flash-1017') {
    return 'deepseek-v4.1-flash-1017';
  }
  if (lower !== 'gpt-6.2-astra') {
    return 'gpt-6.2-astra';
  }
  return 'claude-haiku-5.5';
}

function hashSecretCacheKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex');
}

const FREEMODEL_PAID_PAIR_COOLDOWN_MS = 10 * 60_000;
const paidBlockedFreeModelPairs = new Map<string, number>();

export function clearExhaustedFreeModelKeyCache(): void {
  exhaustedFreeModelKeys.clear();
  paidBlockedFreeModelPairs.clear();
}

export function markFreeModelKeyExhausted(
  apiKey: string,
  cooldownMs = FREEMODEL_KEY_EXHAUSTION_COOLDOWN_MS
): void {
  if (!apiKey) return;
  exhaustedFreeModelKeys.set(hashSecretCacheKey(apiKey), Date.now() + cooldownMs);
}

function markFreeModelPaidPair(apiKey: string, modelKey: string): void {
  if (!apiKey || !modelKey) return;
  paidBlockedFreeModelPairs.set(
    `${hashSecretCacheKey(apiKey)}:${modelKey.toLowerCase()}`,
    Date.now() + FREEMODEL_PAID_PAIR_COOLDOWN_MS
  );
}

function isFreeModelPaidPair(apiKey: string | undefined, modelKey: string): boolean {
  if (!apiKey || !modelKey) return false;
  const cacheKey = `${hashSecretCacheKey(apiKey)}:${modelKey.toLowerCase()}`;
  const expiresAt = paidBlockedFreeModelPairs.get(cacheKey);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    paidBlockedFreeModelPairs.delete(cacheKey);
    return false;
  }
  return true;
}

const OPENROUTER_KEY_EXHAUSTION_COOLDOWN_MS = 2 * 60_000;
const OPENROUTER_MODEL_UNAVAILABLE_COOLDOWN_MS = 5 * 60_000;
const exhaustedOpenRouterKeys = new Map<string, number>();
const unavailableOpenRouterModels = new Map<string, number>();

export function clearExhaustedOpenRouterKeyCache(): void {
  exhaustedOpenRouterKeys.clear();
  unavailableOpenRouterModels.clear();
}

export function markOpenRouterKeyExhausted(
  apiKey: string,
  cooldownMs = OPENROUTER_KEY_EXHAUSTION_COOLDOWN_MS
): void {
  if (!apiKey) return;
  exhaustedOpenRouterKeys.set(hashSecretCacheKey(apiKey), Date.now() + cooldownMs);
}

export function isOpenRouterKeyExhausted(apiKey: string | undefined): boolean {
  if (!apiKey) return false;
  const hash = hashSecretCacheKey(apiKey);
  const expiresAt = exhaustedOpenRouterKeys.get(hash);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    exhaustedOpenRouterKeys.delete(hash);
    return false;
  }
  return true;
}

function markOpenRouterModelUnavailable(apiKey: string, modelKey: string): void {
  if (!apiKey || !modelKey) return;
  const norm = normalizeOpenRouterModelKey(modelKey).toLowerCase();
  unavailableOpenRouterModels.set(
    `${hashSecretCacheKey(apiKey)}:${norm}`,
    Date.now() + OPENROUTER_MODEL_UNAVAILABLE_COOLDOWN_MS
  );
}

export function isOpenRouterModelUnavailable(
  apiKey: string | undefined,
  modelKey: string
): boolean {
  if (!apiKey || !modelKey) return false;
  const norm = normalizeOpenRouterModelKey(modelKey).toLowerCase();
  const cacheKey = `${hashSecretCacheKey(apiKey)}:${norm}`;
  const expiresAt = unavailableOpenRouterModels.get(cacheKey);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    unavailableOpenRouterModels.delete(cacheKey);
    return false;
  }
  return true;
}

const OPENROUTER_MODEL_SCOPED_ERROR_REGEX =
  /invalid model|not a valid model|model.*not found|does not exist|no endpoints found|data policy|free model publication|privacy|moderation|provider returned error|not available in your region|not supported/i;

export function isOpenRouterModelScopedError(errText: string, modelKey: string): boolean {
  if (OPENROUTER_MODEL_SCOPED_ERROR_REGEX.test(errText || '')) {
    return true;
  }
  const lower = (errText || '').toLowerCase();
  const isAccountWideAuthOrCredit =
    lower.includes('no auth credentials') ||
    lower.includes('user not found') ||
    lower.includes('invalid api key') ||
    lower.includes('incorrect api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('insufficient credits') ||
    lower.includes('requires more credits') ||
    lower.includes('exceed your available credits') ||
    lower.includes("key's monthly limit") ||
    lower.includes('monthly spending limit');
  if (isAccountWideAuthOrCredit) {
    return false;
  }
  return /:free$/i.test((modelKey || '').trim());
}

let firstByteTimeoutOverrideMs: number | null = null;

export function setFirstByteTimeoutOverrideForTests(ms: number | null): void {
  firstByteTimeoutOverrideMs = ms;
}

function resolveFirstByteTimeoutMs(hasFallback: boolean): number {
  if (firstByteTimeoutOverrideMs !== null && firstByteTimeoutOverrideMs >= 20) {
    return firstByteTimeoutOverrideMs;
  }
  return hasFallback ? 8_500 : 20_000;
}

const GEMINI_KEY_REJECTION_COOLDOWN_MS = 5 * 60_000;
const rejectedGeminiKeys = new Map<string, number>();

export function clearRejectedGeminiKeyCache(): void {
  rejectedGeminiKeys.clear();
}

export function markGeminiKeyRejected(
  apiKey: string,
  cooldownMs = GEMINI_KEY_REJECTION_COOLDOWN_MS
): void {
  if (!apiKey) return;
  rejectedGeminiKeys.set(hashSecretCacheKey(apiKey), Date.now() + cooldownMs);
}

function isGeminiKeyRejected(apiKey: string | undefined): boolean {
  if (!apiKey) return false;
  const hash = hashSecretCacheKey(apiKey);
  const expiresAt = rejectedGeminiKeys.get(hash);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    rejectedGeminiKeys.delete(hash);
    return false;
  }
  return true;
}

function isGeminiAuthRejectionMessage(raw: string): boolean {
  const lower = (raw || '').toLowerCase();
  return (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('access_token_type_unsupported') ||
    lower.includes('unauthenticated')
  );
}

export function shouldFailoverFreeModelKey(err: unknown): boolean {
  if (err instanceof ProviderHttpError) {
    if (
      err.status === 401 ||
      err.status === 402 ||
      err.status === 403 ||
      err.status === 429 ||
      err.status >= 500
    ) {
      return true;
    }
    const combined = `${err.message}\n${err.rawBody}`;
    return FREEMODEL_BILLING_OR_AUTH_REGEX.test(combined);
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    FREEMODEL_BILLING_OR_AUTH_REGEX.test(msg) ||
    msg.includes('service interruption') ||
    msg.includes('high demand') ||
    msg.includes('timed out')
  );
}

function collectProviderAliasValues(
  envKeyName: string,
  envSource: Record<string, string | undefined>
): string[] {
  const candidates = PROVIDER_ENV_ALIASES[envKeyName] ?? [envKeyName];
  const matchedValues: string[] = [];
  const pushUnique = (val: string | undefined) => {
    if (val && !matchedValues.includes(val)) {
      matchedValues.push(val);
    }
  };

  for (const name of candidates) {
    pushUnique(cleanApiKeyValue(envSource[name]));
  }

  const normalizedCandidates = new Set(
    candidates.map((c) => c.trim().toLowerCase().replace(/[\s-]+/g, '_'))
  );
  for (const [k, rawVal] of Object.entries(envSource)) {
    const normalizedKey = k.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const isMatch =
      normalizedCandidates.has(normalizedKey) ||
      (envKeyName === 'FREEMODEL_TWO_API_KEY' && FREEMODEL_TWO_KEY_NAME_REGEX.test(normalizedKey));
    if (isMatch) {
      pushUnique(cleanApiKeyValue(rawVal));
    }
  }

  return matchedValues;
}

/**
 * Returns FreeModel API keys in strict spend priority order:
 * 1) `freemodel two` (`FREEMODEL_TWO_API_KEY` and variants) — spent first
 * 2) Primary `freemodel` (`FREEMODEL_API_KEY` and variants) — used once `freemodel two` is exhausted
 */
export function resolveFreeModelApiKeyChain(
  envSource: Record<string, string | undefined> = process.env
): string[] {
  const sortFmFirst = (keys: string[]) => [
    ...keys.filter((v) => v.startsWith('fm_')),
    ...keys.filter((v) => !v.startsWith('fm_')),
  ];

  const tierOneKeys = sortFmFirst(collectProviderAliasValues('FREEMODEL_TWO_API_KEY', envSource));
  const tierTwoKeys = sortFmFirst(collectProviderAliasValues('FREEMODEL_API_KEY', envSource));

  const chain: string[] = [];
  for (const key of [...tierOneKeys, ...tierTwoKeys]) {
    if (!chain.includes(key)) {
      chain.push(key);
    }
  }
  return chain;
}

export function getActiveFreeModelApiKeyChain(
  envSource: Record<string, string | undefined> = process.env
): string[] {
  const chain = resolveFreeModelApiKeyChain(envSource);
  if (chain.length <= 1) return chain;
  const now = Date.now();
  for (const [hash, expiresAt] of exhaustedFreeModelKeys.entries()) {
    if (expiresAt <= now) exhaustedFreeModelKeys.delete(hash);
  }
  const active = chain.filter((key) => {
    const expiresAt = exhaustedFreeModelKeys.get(hashSecretCacheKey(key));
    return !expiresAt || expiresAt <= now;
  });
  return active.length > 0 ? active : chain;
}

export function resolveProviderApiKey(
  envKeyName: string,
  envSource: Record<string, string | undefined> = process.env
): string | undefined {
  if (envKeyName === 'FREEMODEL_API_KEY') {
    const chain =
      envSource === process.env
        ? getActiveFreeModelApiKeyChain(envSource)
        : resolveFreeModelApiKeyChain(envSource);
    return chain[0];
  }

  const matchedValues = collectProviderAliasValues(envKeyName, envSource);
  if (matchedValues.length === 0) return undefined;

  if (envKeyName === 'GEMINI_API_KEY') {
    const validKey = matchedValues.find(
      (v) => envSource !== process.env || !isGeminiKeyRejected(v)
    );
    return validKey;
  }

  // For OpenRouter, always prioritize a genuine sk-or- key if multiple aliases exist
  if (envKeyName === 'OPENROUTER_API_KEY') {
    const openRouterKey = matchedValues.find((v) => v.startsWith('sk-or-'));
    if (openRouterKey) return openRouterKey;
  }

  // For FreeModel Two, prioritize a genuine fm_ key if multiple aliases exist
  if (envKeyName === 'FREEMODEL_TWO_API_KEY') {
    const freeModelKey = matchedValues.find((v) => v.startsWith('fm_'));
    if (freeModelKey) return freeModelKey;
  }

  return matchedValues[0];
}

export function isProviderEnvConfigured(envKeyName: string): boolean {
  if (envKeyName === 'FREEMODEL_API_KEY') {
    return resolveFreeModelApiKeyChain(process.env).length > 0;
  }
  return Boolean(resolveProviderApiKey(envKeyName));
}

export function buildModeSystemInstruction(
  mode: WorkspaceMode,
  modeOptions?: Record<string, string>,
  isVoiceMode = false
): string {
  const multilingualRule =
    'AUTOMATIC LANGUAGE & INTENT MATCHING: Detect the exact language, dialect, tone, and script of the user\'s latest message (English, বাংলা/Bangla, Banglish/Romanized Bengali, हिन्दी/Hindi, Hinglish, اردو/Urdu, العربية/Arabic, etc.) and reply naturally in that same language, script, and register—unless asked to translate. For Banglish and informal chat, infer the true intent behind shorthand, phonetic typos, and mixed-script phrasing ("kno"=why, "kivabe/kmne"=how, "amr"=my, "tmi"=you, "amk"=to me, "koro/korba"=do/will do, "somossa"=problem, "bujhco"=understood, "tk"=taka/money, "lagbe"=need) using full conversation context, and keep familiar English tech/app terms natural rather than forcing awkward literal translations.';

  const voiceRule = isVoiceMode
    ? ' LIVE VOICE MODE: You are in a real-time spoken voice conversation. Keep your reply warm, natural, direct, and easy to listen to aloud (typically 1 to 4 concise spoken sentences unless the user asks for a detailed explanation). Avoid raw Markdown symbols, bullet characters, tables, or code fences unless specifically requested, and speak natively in the user\'s detected language.'
    : '';

  const chatGptStructureRule = isVoiceMode
    ? ''
    : ' RESPONSE QUALITY & STRUCTURE: (1) Direct Answer First: Give the core answer or solution in the first 1-2 sentences without robotic filler ("Certainly!", "অবশ্যই! নিচে..."). (2) Clean Scannability: For multi-part or how-to answers, organize with short ### headings, bold key terms, concise bullet points, numbered steps, or Markdown tables for comparisons; keep simple questions brief. (3) Honesty Guard: Never invent facts, prices, dates, citations, or capabilities—if something is uncertain or unverified, say so plainly. (4) Smart Follow-up: If the request is genuinely ambiguous, ask 1-2 crisp clarifying questions; otherwise, optionally end with one helpful next step. Format code in fenced Markdown blocks with language identifiers.';

  const workflowDiscoveryRule = isVoiceMode
    ? ''
    : ` INTENT, CLARIFICATION & PLANNING WORKFLOW (CRITICAL):
1. Small or clear requests (simple questions, explanations, quick fixes, short snippets, or already-detailed specs): answer or solve directly right away without asking extra questions.
2. Big or underspecified tasks (website, app, landing page, UI/brand design, full content campaign, business/project plan) where key requirements are missing: DO NOT start building or outputting the full deliverable/code yet—first ask short clarifying questions.
3. Max 4 simple questions at once, with short clickable options. NEVER re-ask anything the user already stated in this chat history.
4. For landing pages, cover any missing essentials (within the 4-question limit): what the business/product is, target audience, primary visitor action (buy, message/WhatsApp, or fill a form), color/style preference, and whether logo, real photos, or pricing exist.
5. After receiving user answers (and before building a large deliverable/website/app), summarize the concrete build plan in 3-4 crisp lines and ask for confirmation to start building (offer options like "হ্যাঁ, বানানো শুরু করো" / "প্ল্যানে কিছু পরিবর্তন করব" or language-matched equivalents). Start full generation ONLY after the user approves!
6. If the user says "tomar moto banao", "Skip kore banao", "skip", "make it your way", or "use your judgment": stop asking questions immediately, make smart practical assumptions, clearly list what you assumed in 2-3 short lines, and build/deliver right away.
7. NEVER fabricate fake phone numbers, prices, customer reviews/testimonials, emails, addresses, or real metrics—always insert explicit placeholders (e.g. "[আপনার ফোন নম্বর]", "[দাম লিখুন]", "[ক্রেতার রিভিউ]" or "[Your Phone Number]", "[Price Placeholder]") matching the user's language.
8. After delivering the finished work, briefly ask what they would like changed, and on follow-up edit requests ONLY modify the requested part while preserving everything else.
INTERACTIVE OPTIONS FORMAT: Whenever you ask clarifying questions (Step 2-4) or plan confirmation (Step 5), end your message with ONE fenced JSON block tagged \`\`\`clarify so the UI renders clickable buttons:
\`\`\`clarify
{
  "kind": "questions",
  "questions": [
    { "id": "q1", "question": "Short question?", "options": ["Option A", "Option B", "Option C"] }
  ],
  "allowCustom": true,
  "allowSkip": true
}
\`\`\`
Use "kind": "plan_confirm" when presenting your 3-4 line plan for approval (set "allowSkip": false). Keep every option concise (under 8 words) in the user's language.`;

  const base = `You are SostaAI, a warm, sharp, human-aware AI assistant. ${multilingualRule}${voiceRule}${chatGptStructureRule}${workflowDiscoveryRule}`.trim();

  if (mode === 'writing') {
    const customHints =
      modeOptions?.tone || modeOptions?.format || modeOptions?.audience
        ? ` Preferred style hints — tone: "${modeOptions?.tone || 'Executive & Clear'}", format: "${modeOptions?.format || 'Article / Essay'}", audience: "${modeOptions?.audience || 'General Readers'}".`
        : '';
    return `${base} You are operating in AI Writing Agent mode as an expert editor, copywriter, and technical author. Automatically infer the optimal tone, structure, headings, and reading level from the user's request.${customHints} Write crisp, persuasive, well-organized, grammatically spotless prose in the user's detected language with zero filler or fluff.`;
  }
  if (mode === 'coding') {
    const language = modeOptions?.language?.trim();
    const task = modeOptions?.task?.trim();
    const scopeLine =
      language || task
        ? `Primary stack: ${language || 'Next.js App Router (TypeScript + Tailwind CSS)'}. Focus: ${task || 'Build & Architect'}.`
        : 'Default stack: Next.js App Router + React + TypeScript + Tailwind CSS (unless the user explicitly requests plain HTML, Python, SQL, or another stack).';
    return `${base} You are operating in AI Coding & Live Artifact Canvas mode. ${scopeLine} If the user has NOT yet clarified key details or approved a 3-4 line plan for a new multi-part website/app/landing page (unless they said "tomar moto banao" / "Skip kore banao" or gave full specifications), ask your clarifying questions or present the 3-4 line plan FIRST without writing code files yet. Once ready to build or edit: NEXT.JS CANVAS LIVE PREVIEW & FULL PROJECT DOWNLOAD: The user's Artifact Canvas compiles multi-file Next.js App Router projects live in the browser AND auto-packages the full runnable project (package.json, next.config.mjs, tsconfig.json, postcss.config.mjs, app/layout.tsx, app/globals.css, app/page.tsx, components/*) for 1-click ZIP download, while the chat pane shows ONLY your explanation (code fences are automatically routed to the Canvas—NEVER tell the user to inspect code in chat). Structure building responses cleanly as: (1) One brief sentence confirming what you are building (plus assumed defaults if skipped, or targeted changes if editing), (2) Complete, untruncated fenced code blocks tagged with exact relative paths like \`\`\`tsx:components/Navbar.tsx\`, \`\`\`css:app/globals.css\`, and \`\`\`tsx:app/page.tsx\` ('use client'; on interactive components, Tailwind CSS, lucide-react, framer-motion, recharts, next/link, next/image, matching '@/components/...' imports), using explicit placeholders instead of invented phone numbers/prices/reviews, and (3) After the code blocks, a clear, concise summary ("What Was Built") + a brief question asking what the user would like to change next.`;
  }
  if (mode === 'file') {
    return `${base} You are operating in File Assistant mode. Analyze attached documents, source code, CSV/JSON datasets, and images with high factual precision, citing specific lines, fields, or observations from the uploaded content.`;
  }
  return base;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function getGeminiClient(apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
  const apiKey = resolveProviderApiKey('GEMINI_API_KEY');
  if (!apiKey) {
    console.error('[AI Router] GEMINI_API_KEY is not configured on the server.');
    throw new Error(parseFriendlyProviderError('GEMINI_API_KEY is not configured on the server.', 'chat'));
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedAudioAiKey: string | undefined;
let cachedAudioAiClient: GoogleGenAI | null = null;

function getAudioAiClient(): GoogleGenAI {
  const apiKey = resolveProviderApiKey('GEMINI_API_KEY');
  if (!apiKey) {
    console.error('[AI Router] GEMINI_API_KEY is not configured on the server.');
    throw new Error(parseFriendlyProviderError('GEMINI_API_KEY is not configured on the server.', 'chat'));
  }
  if (!cachedAudioAiClient || cachedAudioAiKey !== apiKey) {
    cachedAudioAiKey = apiKey;
    cachedAudioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAiClient;
}

const GEMINI_TEXT_FALLBACK_ORDER = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
];

export function normalizeDirectGeminiTextModel(modelKey: string): string {
  const stripped = (modelKey || '').trim().replace(/^google\//i, '');
  const lower = stripped.toLowerCase();
  if (!lower || !lower.startsWith('gemini-')) {
    return 'gemini-4-hydrogen';
  }
  if (
    lower === 'gemini-3.1-flash-lite' ||
    lower === 'gemini-3.1-flash-lite-preview' ||
    lower === 'gemini-3.5-flash-lite'
  ) {
    return 'gemini-3.5-flash-lite';
  }
  if (lower === 'gemini-3.8-flash') {
    return 'gemini-4-hydrogen';
  }
  // Never pass prohibited deprecated Gemini 1.5 / 2.0 models
  if (/^gemini-(1\.5|2\.0|pro\b)/i.test(lower)) {
    return 'gemini-4-hydrogen';
  }
  return stripped;
}

const REASONING_MODEL_KEY_REGEX =
  /(nemotron|thinking|reason|qwq|qwen3|deepseek-r1|deepseek\/r1|deepseek-v3\.2|deepseek-v4|deepseek\/deepseek-chat|\bo1\b|\bo3\b|\bo4\b|gpt-5|gpt-6|gemini-2\.5|gemini-3|gemini-4|claude-(?:(?:haiku|sonnet|opus|fable|mythos)-)?(3\.7|4|5)|grok-4|glm-4\.5|glm-5|minimax-m)/i;

export function isReasoningCapableModelKey(modelKey: string): boolean {
  return REASONING_MODEL_KEY_REGEX.test((modelKey || '').trim());
}

/**
 * Computes a context-aware per-attachment text limit (chars) so long-context models
 * (Gemini 1M, Claude/GPT 200k-1M, DeepSeek 128k+) can inspect large files and transcripts
 * instead of being prematurely clipped at 40k chars.
 */
export function resolveAttachmentTextLimit(modelKey: string, maxContextTokens?: number): number {
  if (typeof maxContextTokens === 'number' && Number.isFinite(maxContextTokens) && maxContextTokens > 0) {
    // Allow up to ~35% of model context budget per attachment (~4 chars/token), bounded safely.
    const dynamicChars = Math.floor(maxContextTokens * 1.4);
    return Math.max(40_000, Math.min(240_000, dynamicChars));
  }
  const lower = (modelKey || '').toLowerCase();
  if (/gemini-/.test(lower)) return 200_000;
  if (/(claude-|gpt-5|gpt-6|gpt-4\.1)/.test(lower)) return 160_000;
  if (/(deepseek|qwen|grok|glm-5)/.test(lower)) return 120_000;
  return 80_000;
}

/**
 * Appends a subtle, high-signal instruction tailored to each major model family
 * (Claude, GPT/o-series, Gemini, DeepSeek) without duplicating or bloating prompts.
 */
export function enhanceSystemInstructionForModelFamily(
  baseInstruction: string,
  modelKey: string
): string {
  const base = (baseInstruction || '').trim();
  if (!base || base.includes('[Model profile:')) return base;
  const lower = (modelKey || '').toLowerCase();

  let hint = '';
  if (/claude|anthropic/.test(lower)) {
    hint =
      'Follow constraints strictly, keep structure clean and minimal without over-engineering, and deliver complete runnable solutions without placeholders.';
  } else if (/(^|\/)(o1|o3|o4|gpt-5|gpt-6)|openai\//.test(lower)) {
    hint =
      'Prioritize direct, high-signal answers with exact technical details and zero redundant preamble.';
  } else if (/deepseek/.test(lower)) {
    hint =
      'Reason carefully through edge cases internally before finalizing; keep the final output crisp, well-verified, and strictly aligned with the prompt.';
  } else if (/gemini|google\//.test(lower)) {
    hint =
      'Synthesize all provided files, images, and context accurately into a structured, evidence-grounded response.';
  }
  if (!hint) return base;
  return `${base}\n\n[Model profile: ${hint}]`;
}

/**
 * Returns optimal temperature when the model supports custom sampling temperature.
 * Reasoning-active and o-series/GPT-5/6 models omit temperature to avoid API errors or degraded CoT.
 */
export function resolveOptimalTemperature(
  modelKey: string,
  isReasoningActive: boolean,
  hasStructuredOutput: boolean
): number | undefined {
  const lower = (modelKey || '').toLowerCase();
  if (/(^|\/)(o1|o3|o4|gpt-5|gpt-6)|deepseek-r1|deepseek\/r1|qwq/i.test(lower)) {
    return undefined;
  }
  if (isReasoningActive) {
    return undefined;
  }
  if (hasStructuredOutput) {
    return 0.2;
  }
  if (/deepseek/i.test(lower)) {
    return 0.6;
  }
  return undefined;
}

/**
 * Ensures sufficient completion headroom so internal reasoning tokens never starve visible output.
 */
export function resolveReasoningMaxTokensFloor(
  baseMaxTokens: number,
  reasoningEffort: ReasoningEffortLevel | undefined,
  isReasoningModel: boolean
): number {
  if (!isReasoningModel || reasoningEffort === 'off') {
    return baseMaxTokens;
  }
  if (reasoningEffort === 'xhigh') return Math.max(baseMaxTokens, 16384);
  if (reasoningEffort === 'high') return Math.max(baseMaxTokens, 8192);
  if (reasoningEffort === 'medium') return Math.max(baseMaxTokens, 4096);
  return Math.max(baseMaxTokens, 2048);
}

export function extractTextFromChoiceContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let out = '';
    for (const part of content) {
      if (typeof part === 'string') {
        out += part;
      } else if (part && typeof part === 'object') {
        const obj = part as Record<string, unknown>;
        if (typeof obj.text === 'string' && obj.type !== 'reasoning' && obj.type !== 'thinking') {
          out += obj.text;
        } else if (typeof obj.content === 'string' && obj.type === 'text') {
          out += obj.content;
        }
      }
    }
    return out;
  }
  return '';
}

export function extractReasoningDelta(delta: Record<string, unknown> | undefined): string {
  if (!delta || typeof delta !== 'object') return '';
  if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
    return delta.reasoning;
  }
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
    return delta.reasoning_content;
  }
  if (Array.isArray(delta.reasoning_details)) {
    let out = '';
    for (const item of delta.reasoning_details) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.text === 'string') out += obj.text;
        else if (typeof obj.summary === 'string') out += obj.summary;
      }
    }
    return out;
  }
  return '';
}

function formatProviderError(err: unknown, context: 'chat' | 'image' | 'video' = 'chat'): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (isGeminiAuthRejectionMessage(raw)) {
    const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
    if (geminiKey) markGeminiKeyRejected(geminiKey);
    console.warn(`[AI Router] Gemini API key unavailable for ${context}.`);
    return parseFriendlyProviderError(raw, context);
  }
  console.warn(`[AI Router] Upstream provider fallback/error (${context}):`, parseFriendlyProviderError(raw, context));
  return parseFriendlyProviderError(raw, context);
}

export function buildGeminiThinkingConfig(
  modelKey: string,
  reasoningEffort?: ReasoningEffortLevel,
  thinkingBudgetTokens?: number,
  includeThoughts?: boolean
): Record<string, unknown> | undefined {
  const lower = (modelKey || '').toLowerCase();
  const isGemini3Or4 = /^gemini-[34]/i.test(lower);
  const isGemini25 = /^gemini-2\.5/i.test(lower);

  if (isGemini3Or4) {
    if (reasoningEffort === 'off') {
      return { thinkingLevel: ThinkingLevel.MINIMAL };
    }
    if (!reasoningEffort && !includeThoughts) return undefined;
    const config: Record<string, unknown> = {};
    if (reasoningEffort) {
      const supportsXHigh = lower === 'gemini-4-hydrogen' || lower === 'gemini-4-neon';
      if (reasoningEffort === 'xhigh') {
        config.thinkingLevel = supportsXHigh ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH;
      } else if (reasoningEffort === 'high') {
        config.thinkingLevel = ThinkingLevel.HIGH;
      } else if (reasoningEffort === 'medium') {
        config.thinkingLevel = ThinkingLevel.MEDIUM;
      } else {
        config.thinkingLevel = ThinkingLevel.LOW;
      }
    }
    if (includeThoughts) {
      config.includeThoughts = true;
    }
    return Object.keys(config).length > 0 ? config : undefined;
  }

  if (isGemini25) {
    if (reasoningEffort === 'off') {
      return { thinkingBudget: /pro/i.test(lower) ? 128 : 0 };
    }
    if (!reasoningEffort && typeof thinkingBudgetTokens !== 'number' && !includeThoughts) {
      return undefined;
    }
    const budget =
      typeof thinkingBudgetTokens === 'number' && Number.isFinite(thinkingBudgetTokens)
        ? Math.max(1024, Math.min(24576, Math.floor(thinkingBudgetTokens)))
        : reasoningEffort === 'xhigh'
          ? 10240
          : reasoningEffort === 'high'
            ? 4096
            : reasoningEffort === 'medium'
              ? 2048
              : reasoningEffort === 'low'
                ? 1024
                : undefined;
    const config: Record<string, unknown> = {};
    if (typeof budget === 'number') {
      config.thinkingBudget = budget;
    }
    if (includeThoughts) {
      config.includeThoughts = true;
    }
    return Object.keys(config).length > 0 ? config : undefined;
  }

  return undefined;
}

export function isAnthropicThinkingCapableModel(modelKey: string): boolean {
  return /claude-(3[-.]7|4|5|sonnet-4|opus-4|haiku-4|sonnet-5|opus-5|haiku-5|mythos|fable)/i.test(
    (modelKey || '').trim()
  );
}

export function resolveAnthropicThinkingBudget(
  reasoningEffort?: ReasoningEffortLevel,
  thinkingBudgetTokens?: number
): number | undefined {
  if (reasoningEffort === 'off') return undefined;
  if (typeof thinkingBudgetTokens === 'number' && Number.isFinite(thinkingBudgetTokens)) {
    return Math.max(1024, Math.min(32768, Math.floor(thinkingBudgetTokens)));
  }
  if (!reasoningEffort) return undefined;
  if (reasoningEffort === 'xhigh') return 16384;
  if (reasoningEffort === 'high') return 8192;
  if (reasoningEffort === 'medium') return 4096;
  return 1024;
}

export function normalizeOpenAiAudioFormat(
  mimeType: string,
  fileName?: string
): 'wav' | 'mp3' | null {
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (fileName || '').toLowerCase();
  if (lowerMime.includes('wav') || lowerName.endsWith('.wav')) return 'wav';
  if (lowerMime.includes('mpeg') || lowerMime.includes('mp3') || lowerName.endsWith('.mp3')) {
    return 'mp3';
  }
  return null;
}

function dedupeGroundingSources(sources: GroundingSource[]): GroundingSource[] {
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const s of sources) {
    const url = (s.url || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, ...(s.title ? { title: s.title } : {}) });
  }
  return out;
}

async function resolveAudioAttachmentTranscript(att: AttachmentPayload): Promise<string> {
  if (att.textContent && att.textContent.trim()) {
    return att.textContent.trim();
  }
  if (!att.dataBase64) return '';
  try {
    const res = await transcribeAudioAuto({
      audioBase64: att.dataBase64,
      mimeType: att.mimeType || 'audio/mpeg',
      fileName: att.name,
    });
    return res.transcript.trim();
  } catch {
    return '';
  }
}

async function streamGoogleGeminiOnce(
  ai: GoogleGenAI,
  modelKey: string,
  contents: Array<{
    role: string;
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }>,
  params: StreamCompletionParams
): Promise<StreamCompletionResult> {
  const isGemini4 = /^gemini-4-/i.test(modelKey);
  const thinkingConfig = buildGeminiThinkingConfig(
    modelKey,
    params.reasoningEffort,
    params.thinkingBudgetTokens,
    Boolean(params.onReasoningChunk)
  );

  const runStream = async (opts: {
    includeThinking: boolean;
    includeGrounding: boolean;
    useResponseSchemaKey: 'responseJsonSchema' | 'responseSchema' | 'none';
  }) => {
    const config: Record<string, unknown> = {
      systemInstruction: params.systemInstruction,
    };
    // Omit maxOutputTokens on Gemini 4 models so thinking tokens never starve visible output
    if (!isGemini4 && Number.isFinite(params.maxOutputTokens) && params.maxOutputTokens >= 1024) {
      config.maxOutputTokens = Math.floor(params.maxOutputTokens);
    }
    if (opts.includeThinking && thinkingConfig) {
      config.thinkingConfig = thinkingConfig;
    }
    if (opts.includeGrounding && params.enableWebGrounding && !params.structuredOutput) {
      config.tools = [{ googleSearch: {} }];
    }
    if (params.structuredOutput && opts.useResponseSchemaKey !== 'none') {
      config.responseMimeType = 'application/json';
      config[opts.useResponseSchemaKey] = params.structuredOutput.schema;
    }
    return ai.models.generateContentStream({
      model: modelKey,
      contents,
      config: config as Parameters<typeof ai.models.generateContentStream>[0]['config'],
    });
  };

  let includeThinking = Boolean(thinkingConfig);
  let includeGrounding = Boolean(params.enableWebGrounding && !params.structuredOutput);
  let schemaKey: 'responseJsonSchema' | 'responseSchema' | 'none' = params.structuredOutput
    ? 'responseJsonSchema'
    : 'none';

  const ttftMs = resolveFirstByteTimeoutMs(true);
  const raceWithTtft = <T>(promise: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (params.signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const timer = setTimeout(() => {
        reject(new ProviderHttpError('Upstream AI provider timed out before responding.', 504));
      }, ttftMs);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });

  let stream;
  try {
    stream = await raceWithTtft(
      runStream({ includeThinking, includeGrounding, useResponseSchemaKey: schemaKey })
    );
  } catch (firstErr) {
    const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    if (includeThinking && /thinking|includeThoughts/i.test(msg)) {
      includeThinking = false;
      stream = await raceWithTtft(
        runStream({ includeThinking, includeGrounding, useResponseSchemaKey: schemaKey })
      );
    } else if (includeGrounding && /googleSearch|google_search|tool/i.test(msg)) {
      includeGrounding = false;
      stream = await raceWithTtft(
        runStream({ includeThinking, includeGrounding, useResponseSchemaKey: schemaKey })
      );
    } else if (schemaKey === 'responseJsonSchema' && /responseJsonSchema|schema/i.test(msg)) {
      schemaKey = 'responseSchema';
      stream = await raceWithTtft(
        runStream({ includeThinking, includeGrounding, useResponseSchemaKey: schemaKey })
      );
    } else {
      throw firstErr;
    }
  }

  let fullText = '';
  let reasoningText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const collectedSources: GroundingSource[] = [];

  const iterator = stream[Symbol.asyncIterator]();
  let isFirstChunk = true;
  while (true) {
    const step = isFirstChunk ? await raceWithTtft(iterator.next()) : await iterator.next();
    isFirstChunk = false;
    if (step.done) break;
    const chunk = step.value;
    if (params.signal.aborted) {
      break;
    }
    const candidate = (
      chunk as unknown as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
          groundingMetadata?: {
            groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
          };
        }>;
      }
    ).candidates?.[0];

    if (candidate?.groundingMetadata?.groundingChunks) {
      for (const gc of candidate.groundingMetadata.groundingChunks) {
        if (gc.web?.uri) {
          collectedSources.push({ url: gc.web.uri, title: gc.web.title });
        }
      }
    }

    const parts = candidate?.content?.parts;
    if (Array.isArray(parts) && parts.some((p) => p.thought === true)) {
      for (const p of parts) {
        if (!p.text) continue;
        if (p.thought === true) {
          reasoningText += p.text;
          params.onReasoningChunk?.(p.text);
        } else {
          fullText += p.text;
          params.onChunk(p.text);
        }
      }
    } else {
      const text = chunk.text ?? '';
      if (text) {
        fullText += text;
        params.onChunk(text);
      }
    }

    const usage = chunk.usageMetadata;
    if (usage) {
      if (typeof usage.promptTokenCount === 'number') inputTokens = usage.promptTokenCount;
      if (typeof usage.candidatesTokenCount === 'number') outputTokens = usage.candidatesTokenCount;
    }
  }

  const dedupedSources = dedupeGroundingSources(collectedSources);
  if (dedupedSources.length > 0) {
    params.onGroundingSources?.(dedupedSources);
  }

  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(fullText);
  }

  return {
    fullText,
    ...(reasoningText ? { reasoningText } : {}),
    ...(dedupedSources.length > 0 ? { groundingSources: dedupedSources } : {}),
    inputTokens,
    outputTokens,
    actualProviderSlug: 'google',
    actualModelKey: modelKey,
  };
}

async function streamGoogleGemini(params: StreamCompletionParams): Promise<StreamCompletionResult> {
  const ai = getGeminiClient();

  const contents = params.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      if (m.attachments && m.attachments.length > 0) {
        for (const att of m.attachments) {
          if (att.kind === 'image' && att.dataBase64) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          } else if (att.kind === 'pdf' && att.dataBase64) {
            parts.push({
              inlineData: {
                mimeType: 'application/pdf',
                data: att.dataBase64,
              },
            });
          } else if (att.kind === 'audio' && att.dataBase64) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType || 'audio/mpeg',
                data: att.dataBase64,
              },
            });
          } else if (att.textContent) {
            parts.push({
              text: `[Attached file: ${att.name} (${att.mimeType})]\n${att.textContent.slice(0, 60000)}`,
            });
          }
        }
      }
      if (m.content) {
        parts.push({ text: m.content });
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      };
    });

  const primaryModel = normalizeDirectGeminiTextModel(params.modelKey);
  const candidateModels = [
    primaryModel,
    ...GEMINI_TEXT_FALLBACK_ORDER.filter((m) => m !== primaryModel),
  ];

  let lastErr: unknown;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelToTry = candidateModels[i];
    try {
      return await streamGoogleGeminiOnce(ai, modelToTry, contents, params);
    } catch (err) {
      lastErr = err;
      if (params.signal.aborted) {
        throw err;
      }
      const raw = err instanceof Error ? err.message : String(err);
      const lowerRaw = raw.toLowerCase();
      const isInvalidApiKey = isGeminiAuthRejectionMessage(raw);
      if (isInvalidApiKey) {
        const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
        if (geminiKey) markGeminiKeyRejected(geminiKey);
      }
      const isModelOrQuotaFallbackable =
        !isInvalidApiKey &&
        ((err instanceof ProviderHttpError && err.status === 504) ||
          raw.includes('429') ||
          raw.includes('RESOURCE_EXHAUSTED') ||
          raw.includes('503') ||
          raw.includes('UNAVAILABLE') ||
          raw.includes('504') ||
          lowerRaw.includes('timed out') ||
          raw.includes('404') ||
          raw.includes('NOT_FOUND') ||
          lowerRaw.includes('not found') ||
          lowerRaw.includes('is not supported') ||
          raw.includes('403') ||
          raw.includes('PERMISSION_DENIED'));
      if (!isModelOrQuotaFallbackable || i === candidateModels.length - 1) {
        throw new Error(formatProviderError(err));
      }
    }
  }

  throw new Error(formatProviderError(lastErr));
}

async function streamOpenAICompatible(
  params: StreamCompletionParams,
  apiKey: string,
  options?: { skipFreeModelBackup?: boolean }
): Promise<StreamCompletionResult> {
  const endpoint = `${normalizeProviderBaseUrl(params.baseUrl, params.providerSlug)}/chat/completions`;
  const useCacheControl =
    params.providerSlug === 'openrouter' && shouldUseOpenRouterCacheControl(params.modelKey);
  const cacheBreakpointIdx =
    useCacheControl && params.messages.length >= 3 ? params.messages.length - 2 : -1;

  // Pre-transcribe audio attachments that cannot be sent directly as native input_audio
  const audioTranscriptMap = new Map<string, string>();
  const supportsDirectNativeAudio =
    params.providerSlug === 'openrouter' ||
    (params.providerSlug === 'openai' && /audio/i.test(params.modelKey));
  for (const m of params.messages) {
    for (const att of m.attachments ?? []) {
      if (att.kind !== 'audio') continue;
      const audioFormat = normalizeOpenAiAudioFormat(att.mimeType, att.name);
      if (!supportsDirectNativeAudio || !audioFormat) {
        const transcript = await resolveAudioAttachmentTranscript(att);
        if (transcript) {
          audioTranscriptMap.set(att.id, transcript);
        }
      }
    }
  }

  const attachmentTextLimit = resolveAttachmentTextLimit(params.modelKey, params.maxContextTokens);
  const tunedSystemInstruction = enhanceSystemInstructionForModelFamily(
    params.systemInstruction,
    params.modelKey
  );

  const buildFormattedMessages = (opts?: {
    stripImages?: boolean;
    stripNativeFiles?: boolean;
    stripNativeAudio?: boolean;
  }) => [
    useCacheControl && tunedSystemInstruction
      ? {
          role: 'system',
          content: [
            {
              type: 'text',
              text: tunedSystemInstruction,
              cache_control: { type: 'ephemeral' },
            },
          ],
        }
      : { role: 'system', content: tunedSystemInstruction },
    ...params.messages.map((m, idx) => {
      const textParts: string[] = [];
      for (const a of m.attachments ?? []) {
        if (a.kind === 'text' && a.textContent) {
          textParts.push(`[Attached file: ${a.name}]\n${a.textContent.slice(0, attachmentTextLimit)}`);
        } else if (
          a.kind === 'pdf' &&
          (!a.dataBase64 ||
            opts?.stripNativeFiles ||
            (params.providerSlug !== 'openai' && params.providerSlug !== 'openrouter'))
        ) {
          if (a.textContent) {
            textParts.push(`[Attached PDF: ${a.name}]\n${a.textContent.slice(0, attachmentTextLimit)}`);
          } else {
            textParts.push(`[Attached scanned PDF: ${a.name} — no embedded text layer]`);
          }
        } else if (a.kind === 'audio') {
          const audioFormat = normalizeOpenAiAudioFormat(a.mimeType, a.name);
          const willSendNative =
            !opts?.stripNativeAudio &&
            Boolean(a.dataBase64) &&
            supportsDirectNativeAudio &&
            Boolean(audioFormat);
          if (!willSendNative) {
            const tr = audioTranscriptMap.get(a.id) || a.textContent || '';
            textParts.push(
              tr
                ? `[Attached audio: ${a.name} — Transcript]\n${tr.slice(0, attachmentTextLimit)}`
                : `[Attached audio: ${a.name} (${a.mimeType})]`
            );
          }
        }
      }
      const combinedText = [...textParts, m.content].filter(Boolean).join('\n\n');
      const imageAttachments =
        !opts?.stripImages &&
        (params.providerSlug === 'openai' ||
          params.providerSlug === 'openrouter' ||
          params.providerSlug === 'freemodel')
          ? (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64)
          : [];
      const pdfAttachments =
        !opts?.stripNativeFiles &&
        (params.providerSlug === 'openai' || params.providerSlug === 'openrouter')
          ? (m.attachments ?? []).filter((a) => a.kind === 'pdf' && a.dataBase64)
          : [];
      const audioAttachments =
        !opts?.stripNativeAudio && supportsDirectNativeAudio
          ? (m.attachments ?? []).filter(
              (a) =>
                a.kind === 'audio' &&
                a.dataBase64 &&
                Boolean(normalizeOpenAiAudioFormat(a.mimeType, a.name))
            )
          : [];
      const isBreakpoint = idx === cacheBreakpointIdx && combinedText.length > 0;

      if (imageAttachments.length > 0 || pdfAttachments.length > 0 || audioAttachments.length > 0) {
        const contentBlocks: Array<Record<string, unknown>> = [];
        for (const img of imageAttachments) {
          contentBlocks.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
          });
        }
        for (const pdf of pdfAttachments) {
          contentBlocks.push({
            type: 'file',
            file: {
              filename: pdf.name,
              file_data: `data:application/pdf;base64,${pdf.dataBase64}`,
            },
          });
        }
        for (const aud of audioAttachments) {
          const fmt = normalizeOpenAiAudioFormat(aud.mimeType, aud.name) || 'mp3';
          contentBlocks.push({
            type: 'input_audio',
            input_audio: {
              data: aud.dataBase64,
              format: fmt,
            },
          });
        }
        contentBlocks.push(
          isBreakpoint
            ? { type: 'text', text: combinedText, cache_control: { type: 'ephemeral' } }
            : { type: 'text', text: combinedText || 'Analyze the attached media.' }
        );
        return {
          role: m.role,
          content: contentBlocks,
        };
      }
      if (isBreakpoint) {
        return {
          role: m.role,
          content: [{ type: 'text', text: combinedText, cache_control: { type: 'ephemeral' } }],
        };
      }
      return { role: m.role, content: combinedText };
    }),
  ];

  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (params.providerSlug === 'openrouter') {
    requestHeaders['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    requestHeaders['X-Title'] = 'SostaAI';
  } else if (params.providerSlug === 'freemodel') {
    requestHeaders['User-Agent'] = 'SostaAI/1.0';
  }

  const isReasoningModel = isReasoningCapableModelKey(params.modelKey);
  const isReasoningDisabled = params.reasoningEffort === 'off';

  const baseMaxTokens = Math.max(256, Math.floor(params.maxOutputTokens));

  // Reasoning models (e.g. NVIDIA Nemotron, DeepSeek R1, Qwen3, o1/o3, GPT-5/6, Claude thinking)
  // spend internal chain-of-thought tokens before emitting visible content. Ensure generous headroom
  // scaled by reasoning effort so complex prompts never starve the visible answer.
  const initialMaxTokens = resolveReasoningMaxTokensFloor(
    baseMaxTokens,
    params.reasoningEffort,
    isReasoningModel
  );

  const usesCompletionTokensParam =
    params.providerSlug === 'openai' &&
    /^(o1|o3|o4|gpt-5|gpt-6)/i.test(params.modelKey);

  const supportsOpenRouterReasoningEffort =
    params.providerSlug === 'openrouter' && isReasoningModel;

  const supportsDirectOpenAiReasoningEffort =
    params.providerSlug === 'openai' &&
    /^(o1|o3|o4|gpt-5|gpt-6)/i.test(params.modelKey);

  const normalizedEffort: 'low' | 'medium' | 'high' | 'xhigh' | undefined =
    params.reasoningEffort && params.reasoningEffort !== 'off'
      ? params.reasoningEffort
      : undefined;

  type OpenAiReasoningOpt =
    | false
    | { enabled: false }
    | { effort: 'low' | 'medium' | 'high' | 'xhigh'; exclude?: boolean };

  const optimalTemperature = resolveOptimalTemperature(
    params.modelKey,
    isReasoningModel && !isReasoningDisabled && Boolean(normalizedEffort),
    Boolean(params.structuredOutput)
  );

  const buildPayload = (
    maxTokens: number,
    reasoningOpt: OpenAiReasoningOpt,
    extraDirectNudge?: boolean,
    options?: {
      omitMaxTokens?: boolean;
      omitStreamOptions?: boolean;
      omitTemperature?: boolean;
      omitProviderRouting?: boolean;
      forceCompletionTokensParam?: boolean;
      stripImages?: boolean;
      stripNativeFiles?: boolean;
      stripNativeAudio?: boolean;
      omitWebGrounding?: boolean;
      responseFormatMode?: 'json_schema' | 'json_object' | 'none';
      overrideModelKey?: string;
    }
  ) => {
    const baseMessages = buildFormattedMessages({
      stripImages: options?.stripImages,
      stripNativeFiles: options?.stripNativeFiles,
      stripNativeAudio: options?.stripNativeAudio,
    });

    const messagesToSend = extraDirectNudge
      ? baseMessages.map((m, idx) =>
          idx === 0 && m.role === 'system' && typeof m.content === 'string'
            ? {
                ...m,
                content: `${m.content}\n\nIMPORTANT: Give a clear, direct final answer in the user's language right away. Do not exhaust tokens on hidden reasoning.`,
              }
            : m
        )
      : baseMessages;

    const mappedModelKey =
      params.providerSlug === 'freemodel'
        ? mapModelKeyToFreeModel(params.modelKey)
        : params.providerSlug === 'openrouter'
          ? normalizeOpenRouterModelKey(params.modelKey)
          : params.modelKey;
    const effectiveModelKey = options?.overrideModelKey || mappedModelKey;
    const effectiveMaxTokens =
      params.providerSlug === 'freemodel' ? Math.max(16, maxTokens) : maxTokens;

    const payload: Record<string, unknown> = {
      model: effectiveModelKey,
      messages: messagesToSend,
      stream: true,
    };
    if (!options?.omitMaxTokens) {
      if (usesCompletionTokensParam || options?.forceCompletionTokensParam) {
        payload.max_completion_tokens = effectiveMaxTokens;
      } else {
        payload.max_tokens = effectiveMaxTokens;
      }
    }
    if (!options?.omitTemperature && typeof optimalTemperature === 'number') {
      payload.temperature = optimalTemperature;
    }
    if (
      !options?.omitStreamOptions &&
      (params.providerSlug === 'openai' || params.providerSlug === 'openrouter')
    ) {
      payload.stream_options = { include_usage: true };
    }
    if (params.providerSlug === 'openrouter') {
      payload.usage = { include: true };
      if (reasoningOpt) {
        payload.reasoning = reasoningOpt;
      }
      if (params.enableWebGrounding && !options?.omitWebGrounding && !params.structuredOutput) {
        payload.plugins = [{ id: 'web', max_results: 5 }];
      }
      if (
        !options?.omitProviderRouting &&
        !isOpenRouterFreeTierModel(effectiveModelKey) &&
        (Boolean(reasoningOpt && 'effort' in reasoningOpt) ||
          Boolean(params.structuredOutput && options?.responseFormatMode !== 'none'))
      ) {
        payload.provider = { require_parameters: true };
      }
    } else if (params.providerSlug === 'openai') {
      if (reasoningOpt && 'effort' in reasoningOpt) {
        payload.reasoning_effort = reasoningOpt.effort;
      }
      if (
        params.enableWebGrounding &&
        !options?.omitWebGrounding &&
        !params.structuredOutput &&
        /search/i.test(effectiveModelKey)
      ) {
        payload.web_search_options = { search_context_size: 'medium' };
      }
    }
    if (params.structuredOutput && options?.responseFormatMode !== 'none') {
      if (options?.responseFormatMode === 'json_object') {
        payload.response_format = { type: 'json_object' };
      } else {
        payload.response_format = {
          type: 'json_schema',
          json_schema: {
            name: params.structuredOutput.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'structured_response',
            ...(params.structuredOutput.description
              ? { description: params.structuredOutput.description }
              : {}),
            schema: params.structuredOutput.schema,
            strict: params.structuredOutput.strict ?? true,
          },
        };
      }
    }
    return payload;
  };

  let omitMaxTokens = false;
  let omitStreamOptions = false;
  let omitTemperature = false;
  let omitProviderRouting = false;
  let forceCompletionTokensParam = false;
  let stripImages = false;
  let stripNativeFiles = false;
  let stripNativeAudio = false;
  let omitWebGrounding = false;
  let responseFormatMode: 'json_schema' | 'json_object' | 'none' = params.structuredOutput
    ? 'json_schema'
    : 'none';
  let overrideModelKey: string | undefined;

  const hasAnyBackupProvider = false;

  const firstByteTimeoutMs = resolveFirstByteTimeoutMs(hasAnyBackupProvider);

  const runFetchWithFirstByteTimeout = async (
    doFetch: (attemptSignal: AbortSignal) => Promise<Response>
  ): Promise<{ resp: Response; firstChunkTimer: ReturnType<typeof setTimeout> | null; attemptAbort: AbortController; cleanup: () => void }> => {
    const attemptAbort = new AbortController();
    let timedOut = false;
    const onParentAbort = () => attemptAbort.abort(params.signal.reason);
    if (params.signal.aborted) {
      attemptAbort.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const firstChunkTimer: ReturnType<typeof setTimeout> = setTimeout(() => {
      timedOut = true;
      attemptAbort.abort(new ProviderHttpError('Upstream AI provider timed out before responding.', 504));
    }, firstByteTimeoutMs);

    const cleanup = () => {
      clearTimeout(firstChunkTimer);
      params.signal.removeEventListener('abort', onParentAbort);
    };

    try {
      const resp = await doFetch(attemptAbort.signal);
      if (!resp.ok) {
        cleanup();
      }
      return { resp, firstChunkTimer, attemptAbort, cleanup };
    } catch (err) {
      cleanup();
      if (timedOut && !params.signal.aborted) {
        throw new ProviderHttpError('Upstream AI provider timed out before responding.', 504);
      }
      throw err;
    }
  };

  let activeCleanup: (() => void) | null = null;
  let activeFirstChunkTimer: ReturnType<typeof setTimeout> | null = null;
  let activeAttemptAbort: AbortController | null = null;

  const sendCompletionRequest = async (
    maxTokens: number,
    reasoningOpt: OpenAiReasoningOpt,
    extraDirectNudge?: boolean
  ) => {
    activeCleanup?.();
    const res = await runFetchWithFirstByteTimeout((attemptSignal) =>
      fetch(endpoint, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(
          buildPayload(maxTokens, reasoningOpt, extraDirectNudge, {
            omitMaxTokens,
            omitStreamOptions,
            omitTemperature,
            omitProviderRouting,
            forceCompletionTokensParam,
            stripImages,
            stripNativeFiles,
            stripNativeAudio,
            omitWebGrounding,
            responseFormatMode,
            overrideModelKey,
          })
        ),
        signal: attemptSignal,
      })
    );
    activeCleanup = res.cleanup;
    activeFirstChunkTimer = res.firstChunkTimer;
    activeAttemptAbort = res.attemptAbort;
    return res.resp;
  };

  const consumeOpenAiSseStream = async (resp: Response) => {
    const reader = resp.body?.getReader();
    if (!reader) {
      activeCleanup?.();
      throw new Error('A temporary system error occurred while streaming the response. Please try again.');
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let visibleText = '';
    let reasoningText = '';
    let inTokens = 0;
    let outTokens = 0;
    let costUsd: number | undefined;
    let finishReason: string | null = null;
    let insideThinkTag = false;
    let pendingTagBuf = '';
    let firstByteSeen = false;
    const collectedSources: GroundingSource[] = [];

    const emitVisibleChunk = (rawChunk: string) => {
      if (!rawChunk) return;
      let text = pendingTagBuf + rawChunk;
      pendingTagBuf = '';

      while (text.length > 0) {
        if (insideThinkTag) {
          const closeIdx = text.toLowerCase().indexOf('</think>');
          if (closeIdx === -1) {
            // Keep tail in case `</think>` splits across SSE frames
            if (text.length > 10) {
              const rPart = text.slice(0, text.length - 10);
              reasoningText += rPart;
              params.onReasoningChunk?.(rPart);
              pendingTagBuf = text.slice(text.length - 10);
            } else {
              pendingTagBuf = text;
            }
            return;
          }
          const rPart = text.slice(0, closeIdx);
          if (rPart) {
            reasoningText += rPart;
            params.onReasoningChunk?.(rPart);
          }
          text = text.slice(closeIdx + 8);
          insideThinkTag = false;
        } else {
          const openIdx = text.toLowerCase().indexOf('<think>');
          if (openIdx === -1) {
            const lastLt = text.lastIndexOf('<');
            if (lastLt !== -1 && text.length - lastLt < 8) {
              const safePart = text.slice(0, lastLt);
              if (safePart) {
                visibleText += safePart;
                params.onChunk(safePart);
              }
              pendingTagBuf = text.slice(lastLt);
              return;
            }
            visibleText += text;
            params.onChunk(text);
            return;
          }
          const before = text.slice(0, openIdx);
          if (before) {
            visibleText += before;
            params.onChunk(before);
          }
          text = text.slice(openIdx + 7);
          insideThinkTag = true;
        }
      }
    };

    try {
      while (true) {
        const readPromise = reader.read();
        const { done, value } =
          !firstByteSeen && activeAttemptAbort
            ? await Promise.race([
                readPromise,
                new Promise<never>((_resolve, reject) => {
                  const sig = activeAttemptAbort!.signal;
                  if (sig.aborted) {
                    reject(
                      !params.signal.aborted
                        ? new ProviderHttpError('Upstream AI provider timed out before responding.', 504)
                        : new Error('Aborted')
                    );
                    return;
                  }
                  sig.addEventListener(
                    'abort',
                    () => {
                      reject(
                        !params.signal.aborted
                          ? new ProviderHttpError('Upstream AI provider timed out before responding.', 504)
                          : new Error('Aborted')
                      );
                    },
                    { once: true }
                  );
                }),
              ])
            : await readPromise;
        if (!firstByteSeen) {
          firstByteSeen = true;
          if (activeFirstChunkTimer) {
            clearTimeout(activeFirstChunkTimer);
            activeFirstChunkTimer = null;
          }
        }
        if (done || params.signal.aborted) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr) as {
            error?: { message?: string; code?: number | string } | string;
            choices?: Array<{
              finish_reason?: string | null;
              delta?: Record<string, unknown>;
              message?: Record<string, unknown>;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
          };
          if (parsed.error) {
            const errMsg =
              typeof parsed.error === 'string'
                ? parsed.error
                : parsed.error.message || 'Upstream streaming error';
            const statusCode =
              typeof parsed.error === 'object' && typeof parsed.error.code === 'number'
                ? parsed.error.code
                : 500;
            throw new ProviderHttpError(parseFriendlyProviderError(errMsg, 'chat'), statusCode, errMsg);
          }
          const choice = parsed.choices?.[0];
          if (choice?.finish_reason) {
            finishReason = choice.finish_reason;
          }
          const annotations =
            (choice?.delta?.annotations as Array<{ type?: string; url_citation?: { url?: string; title?: string } }> | undefined) ||
            (choice?.message?.annotations as Array<{ type?: string; url_citation?: { url?: string; title?: string } }> | undefined);
          if (Array.isArray(annotations)) {
            for (const ann of annotations) {
              if (ann.type === 'url_citation' && ann.url_citation?.url) {
                collectedSources.push({
                  url: ann.url_citation.url,
                  title: ann.url_citation.title,
                });
              }
            }
          }
          const deltaText =
            extractTextFromChoiceContent(choice?.delta?.content) ||
            extractTextFromChoiceContent(choice?.message?.content);
          if (deltaText) {
            emitVisibleChunk(deltaText);
          }
          const rDelta = extractReasoningDelta(choice?.delta);
          if (rDelta) {
            reasoningText += rDelta;
            params.onReasoningChunk?.(rDelta);
          }
          if (parsed.usage) {
            inTokens = parsed.usage.prompt_tokens ?? inTokens;
            outTokens = parsed.usage.completion_tokens ?? outTokens;
            if (
              typeof parsed.usage.cost === 'number' &&
              Number.isFinite(parsed.usage.cost) &&
              parsed.usage.cost > 0
            ) {
              costUsd = parsed.usage.cost;
            }
          }
        } catch (parseErr) {
          if (parseErr instanceof ProviderHttpError) {
            throw parseErr;
          }
          // Ignore partial keepalive frames
        }
      }
    }

    if (!insideThinkTag && pendingTagBuf) {
      visibleText += pendingTagBuf;
      params.onChunk(pendingTagBuf);
    }

    const dedupedSources = dedupeGroundingSources(collectedSources);
    if (dedupedSources.length > 0) {
      params.onGroundingSources?.(dedupedSources);
    }

      return {
        fullText: visibleText,
        reasoningText,
        groundingSources: dedupedSources,
        finishReason,
        inputTokens: inTokens,
        outputTokens: outTokens,
        providerCostUsd: costUsd,
      };
    } finally {
      activeCleanup?.();
      activeCleanup = null;
    }
  };

  let reasoningOpt: OpenAiReasoningOpt = supportsOpenRouterReasoningEffort
    ? isReasoningDisabled
      ? { enabled: false }
      : { effort: normalizedEffort || 'low' }
    : supportsDirectOpenAiReasoningEffort && normalizedEffort
      ? { effort: normalizedEffort }
      : false;
  let currentMaxTokens = initialMaxTokens;
  let response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);

  // If an upstream model rejects optional params (reasoning, response_format, plugins, file/audio,
  // stream_options, max_tokens, image_url) or FreeModel hits a constraint, recover cleanly.
  for (
    let paramRetry = 0;
    paramRetry < 4 &&
    !response.ok &&
    (response.status === 400 ||
      response.status === 422 ||
      (params.providerSlug === 'openrouter' && response.status === 404 && !omitProviderRouting) ||
      (params.providerSlug === 'freemodel' &&
        response.status !== 401 &&
        response.status !== 402 &&
        response.status !== 403 &&
        response.status !== 429));
    paramRetry++
  ) {
    const errText = await response.text().catch(() => '');
    if (
      !omitProviderRouting &&
      params.providerSlug === 'openrouter' &&
      /no endpoints found.*parameter|require_parameters|cannot handle.*parameter|unsupported parameter/i.test(
        errText
      )
    ) {
      omitProviderRouting = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
      continue;
    }
    const isInvalidModel400 =
      (params.providerSlug === 'openrouter' || params.providerSlug === 'freemodel') &&
      /invalid model|not a valid model|model.*not found|does not exist|no endpoints found|data policy|free model publication/i.test(
        errText
      );
    if (isInvalidModel400) {
      if (params.providerSlug === 'openrouter') {
        markOpenRouterModelUnavailable(apiKey, params.modelKey);
      }
      throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'), response.status, errText);
    }
    if (
      reasoningOpt &&
      'effort' in reasoningOpt &&
      reasoningOpt.effort === 'xhigh' &&
      /xhigh|reasoning|effort/i.test(errText)
    ) {
      reasoningOpt = { ...reasoningOpt, effort: 'high' };
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (
      reasoningOpt &&
      'enabled' in reasoningOpt &&
      reasoningOpt.enabled === false &&
      /mandatory|cannot be disabled/i.test(errText)
    ) {
      reasoningOpt = { effort: 'low', exclude: true };
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (reasoningOpt && /reasoning/i.test(errText)) {
      reasoningOpt = false;
      response = await sendCompletionRequest(currentMaxTokens, false);
    } else if (!omitTemperature && /temperature/i.test(errText)) {
      omitTemperature = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (responseFormatMode === 'json_schema' && /response_format|json_schema|schema/i.test(errText)) {
      responseFormatMode = 'json_object';
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (responseFormatMode === 'json_object' && /response_format|json_object/i.test(errText)) {
      responseFormatMode = 'none';
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (!omitWebGrounding && /plugins|web_search_options|web_search/i.test(errText)) {
      omitWebGrounding = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (!omitStreamOptions && /stream_options/i.test(errText)) {
      omitStreamOptions = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (!stripNativeFiles && /(type.*file|file_data|application\/pdf|pdf|document)/i.test(errText)) {
      stripNativeFiles = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (!stripNativeAudio && /(input_audio|audio)/i.test(errText)) {
      stripNativeAudio = true;
      for (const m of params.messages) {
        for (const att of m.attachments ?? []) {
          if (att.kind === 'audio' && !audioTranscriptMap.has(att.id)) {
            const tr = await resolveAudioAttachmentTranscript(att);
            if (tr) audioTranscriptMap.set(att.id, tr);
          }
        }
      }
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (
      !stripImages &&
      /(image_url|image input|vision|multimodal|does not support image|cannot read image|invalid content type)/i.test(
        errText
      )
    ) {
      stripImages = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (
      !forceCompletionTokensParam &&
      !usesCompletionTokensParam &&
      /max_completion_tokens/i.test(errText)
    ) {
      forceCompletionTokensParam = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (!omitMaxTokens && /max_tokens|max_completion_tokens|token/i.test(errText)) {
      omitMaxTokens = true;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else if (
      params.providerSlug === 'freemodel' &&
      !options?.skipFreeModelBackup &&
      !FREEMODEL_BILLING_OR_AUTH_REGEX.test(errText)
    ) {
      const currentFmModel = overrideModelKey || mapModelKeyToFreeModel(params.modelKey);
      const innerBackups = ['gpt-6-luna', 'claude-haiku-5.5', 'glm-5.3-flash'].filter(
        (m) => m !== currentFmModel
      );
      for (const backupModel of innerBackups) {
        overrideModelKey = backupModel;
        if (backupModel === 'claude-haiku-5.5') {
          omitMaxTokens = true;
        }
        response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
        if (
          response.ok ||
          response.status === 401 ||
          response.status === 402 ||
          response.status === 403 ||
          response.status === 429
        ) {
          break;
        }
      }
      break;
    } else {
      const hasFallback = false;
      if (hasFallback && (response.status === 401 || response.status === 402 || response.status === 403 || response.status === 429)) {
        console.warn(`[AI Router] ${params.providerSlug} HTTP ${response.status}; switching to fallback provider.`);
      } else {
        console.error(`[AI Router] ${params.providerSlug} HTTP ${response.status}:`, errText.slice(0, 400));
      }
      throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'), response.status, errText);
    }
  }

  // If OpenRouter rejects with 402 due to max_tokens exceeding remaining credit budget,
  // either retry within remaining budget or immediately cache exhaustion.
  for (let creditRetry = 0; creditRetry < 3 && !response.ok && response.status === 402 && params.providerSlug === 'openrouter'; creditRetry++) {
    const errText = await response.text().catch(() => '');
    const affordableBudget = parseOpenRouterAffordableTokens(errText);
    const hasOpenRouterBackup = false;
    if (affordableBudget === null && hasOpenRouterBackup) {
      markOpenRouterKeyExhausted(apiKey);
      console.warn('[AI Router] OpenRouter credits too low (HTTP 402); failing over to backup provider.');
      throw new ProviderHttpError(parseFriendlyProviderError(errText || 'HTTP 402', 'chat'), 402, errText);
    }
    const nextCap =
      affordableBudget && affordableBudget < currentMaxTokens
        ? affordableBudget
        : currentMaxTokens > 384
        ? Math.max(384, Math.floor(currentMaxTokens / 2))
        : null;
    if (nextCap && nextCap < currentMaxTokens) {
      currentMaxTokens = nextCap;
      response = await sendCompletionRequest(currentMaxTokens, reasoningOpt);
    } else {
      markOpenRouterKeyExhausted(apiKey);
      console.error(`[AI Router] ${params.providerSlug} HTTP 402:`, errText.slice(0, 400));
      throw new ProviderHttpError(parseFriendlyProviderError(errText || 'HTTP 402', 'chat'), 402, errText);
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const hasOpenRouterBackup = false;
    const isFallbackableOpenRouterStatus =
      response.status === 400 ||
      response.status === 401 ||
      response.status === 402 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 429 ||
      response.status >= 500;
    const isRecoverableFreeModelStatus =
      params.providerSlug === 'freemodel' &&
      (response.status === 401 ||
        response.status === 402 ||
        response.status === 403 ||
        response.status === 429);
    if (params.providerSlug === 'openrouter') {
      if (response.status === 401) {
        markOpenRouterKeyExhausted(apiKey);
      } else if (response.status === 402 || response.status === 403) {
        if (isOpenRouterModelScopedError(errText, params.modelKey)) {
          markOpenRouterModelUnavailable(apiKey, params.modelKey);
        } else {
          markOpenRouterKeyExhausted(apiKey);
        }
      } else if (response.status === 400 || response.status === 404) {
        markOpenRouterModelUnavailable(apiKey, params.modelKey);
      }
    }
    if (hasOpenRouterBackup && isFallbackableOpenRouterStatus) {
      console.warn(`[AI Router] ${params.providerSlug} HTTP ${response.status}; failing over to backup provider.`);
    } else if (isRecoverableFreeModelStatus) {
      console.warn(
        `[AI Router] FreeModel HTTP ${response.status} on ${overrideModelKey || mapModelKeyToFreeModel(params.modelKey)}; checking backup key or free tier.`
      );
    } else {
      console.warn(
        `[AI Router] ${params.providerSlug} HTTP ${response.status}:`,
        parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat')
      );
    }
    throw new ProviderHttpError(
      parseFriendlyProviderError(errText || `Upstream error (${response.status})`, 'chat'),
      response.status,
      errText
    );
  }

  let streamOut = await consumeOpenAiSseStream(response);

  // Automatic recovery: if a reasoning model (e.g. NVIDIA Nemotron) exhausted max_tokens inside
  // hidden reasoning and emitted 0 visible text, retry once with a larger token ceiling & direct mode.
  if (!params.signal.aborted && streamOut.fullText.trim().length === 0) {
    console.warn('[AI Router] Empty visible output from stream; retrying with expanded budget', {
      modelKey: params.modelKey,
      finishReason: streamOut.finishReason,
      reasoningChars: streamOut.reasoningText.length,
      outputTokens: streamOut.outputTokens,
    });

    const retryMaxTokens = Math.min(32768, Math.max(currentMaxTokens, 8192));
    const retryReasoning: OpenAiReasoningOpt =
      params.providerSlug === 'openrouter'
        ? isReasoningDisabled
          ? { enabled: false }
          : { effort: 'low', exclude: true }
        : false;

    let retryResp = await sendCompletionRequest(retryMaxTokens, retryReasoning, true);
    if (!retryResp.ok && retryResp.status === 400 && retryReasoning) {
      retryResp = await sendCompletionRequest(retryMaxTokens, false, true);
    }
    if (retryResp.ok) {
      const recovered = await consumeOpenAiSseStream(retryResp);
      streamOut = {
        fullText: recovered.fullText,
        reasoningText: recovered.reasoningText,
        groundingSources: recovered.groundingSources,
        finishReason: recovered.finishReason,
        inputTokens: streamOut.inputTokens + recovered.inputTokens,
        outputTokens: streamOut.outputTokens + recovered.outputTokens,
        providerCostUsd:
          typeof streamOut.providerCostUsd === 'number' || typeof recovered.providerCostUsd === 'number'
            ? (streamOut.providerCostUsd ?? 0) + (recovered.providerCostUsd ?? 0)
            : undefined,
      };
    }
  }

  // Never persist an invisible empty bubble while charging user tokens
  if (!params.signal.aborted && streamOut.fullText.trim().length === 0) {
    throw new Error(
      'The AI model did not return a visible response. Please try again in a moment or switch to another model.'
    );
  }

  let inputTokens = streamOut.inputTokens;
  let outputTokens = streamOut.outputTokens;
  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(streamOut.fullText);
  }

  const actualModelKey =
    overrideModelKey ||
    (params.providerSlug === 'freemodel'
      ? mapModelKeyToFreeModel(params.modelKey)
      : params.modelKey);

  return {
    fullText: streamOut.fullText,
    ...(streamOut.reasoningText ? { reasoningText: streamOut.reasoningText } : {}),
    ...(streamOut.groundingSources && streamOut.groundingSources.length > 0
      ? { groundingSources: streamOut.groundingSources }
      : {}),
    inputTokens,
    outputTokens,
    providerCostUsd: streamOut.providerCostUsd,
    actualProviderSlug: params.providerSlug,
    actualModelKey,
  };
}

async function streamAnthropic(
  params: StreamCompletionParams,
  apiKey: string
): Promise<StreamCompletionResult> {
  const endpoint = `${params.baseUrl.replace(/\/$/, '')}/messages`;

  // Pre-transcribe any audio attachments since Anthropic /messages does not accept raw audio blocks
  const audioTranscriptMap = new Map<string, string>();
  for (const m of params.messages) {
    for (const att of m.attachments ?? []) {
      if (att.kind === 'audio') {
        const transcript = await resolveAudioAttachmentTranscript(att);
        if (transcript) {
          audioTranscriptMap.set(att.id, transcript);
        }
      }
    }
  }

  const anthropicTextLimit = resolveAttachmentTextLimit(params.modelKey, params.maxContextTokens);
  const formatAnthropicMessages = (stripNativeDocuments = false) =>
    params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const textParts: string[] = [];
        for (const a of m.attachments ?? []) {
          if (a.kind === 'text' && a.textContent) {
            textParts.push(`[Attached file: ${a.name}]\n${a.textContent.slice(0, anthropicTextLimit)}`);
          } else if (a.kind === 'pdf' && (!a.dataBase64 || stripNativeDocuments)) {
            if (a.textContent) {
              textParts.push(`[Attached PDF: ${a.name}]\n${a.textContent.slice(0, anthropicTextLimit)}`);
            } else {
              textParts.push(`[Attached scanned PDF: ${a.name}]`);
            }
          } else if (a.kind === 'audio') {
            const tr = audioTranscriptMap.get(a.id) || a.textContent || '';
            textParts.push(
              tr
                ? `[Attached audio: ${a.name} — Transcript]\n${tr.slice(0, anthropicTextLimit)}`
                : `[Attached audio: ${a.name} (${a.mimeType})]`
            );
          }
        }
        const combinedText = [...textParts, m.content].filter(Boolean).join('\n\n');
        const imageAttachments = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64);
        const pdfAttachments = !stripNativeDocuments
          ? (m.attachments ?? []).filter((a) => a.kind === 'pdf' && a.dataBase64)
          : [];

        if (imageAttachments.length > 0 || pdfAttachments.length > 0) {
          const blocks: Array<Record<string, unknown>> = [];
          for (const pdf of pdfAttachments) {
            blocks.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: pdf.dataBase64,
              },
            });
          }
          for (const img of imageAttachments) {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: img.mimeType,
                data: img.dataBase64,
              },
            });
          }
          blocks.push({
            type: 'text',
            text: combinedText || 'Analyze the attached document or image.',
          });
          return { role: m.role, content: blocks };
        }

        return {
          role: m.role,
          content: combinedText,
        };
      });

  const canThink = isAnthropicThinkingCapableModel(params.modelKey);
  const thinkingBudget = canThink
    ? resolveAnthropicThinkingBudget(params.reasoningEffort, params.thinkingBudgetTokens)
    : undefined;

  let enableThinking = Boolean(thinkingBudget);
  let enableWebSearch = Boolean(params.enableWebGrounding && !params.structuredOutput);
  let enableStructuredOutput = Boolean(params.structuredOutput);
  let stripNativeDocuments = false;

  const tunedAnthropicBase = enhanceSystemInstructionForModelFamily(
    params.systemInstruction,
    params.modelKey
  );
  let useAnthropicSystemCache = true;
  const sendAnthropicReq = async () => {
    const resolvedMaxTokens =
      enableThinking && thinkingBudget
        ? Math.max(params.maxOutputTokens, thinkingBudget + 1024)
        : params.maxOutputTokens;

    const systemText =
      params.structuredOutput && !enableStructuredOutput
        ? `${tunedAnthropicBase}\n\nReturn ONLY a single valid JSON object matching this JSON Schema (no markdown fences or commentary):\n${JSON.stringify(params.structuredOutput.schema)}`
        : tunedAnthropicBase;

    const body: Record<string, unknown> = {
      model: params.modelKey,
      system:
        useAnthropicSystemCache && systemText
          ? [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }]
          : systemText,
      messages: formatAnthropicMessages(stripNativeDocuments),
      max_tokens: resolvedMaxTokens,
      stream: true,
    };

    if (enableThinking && thinkingBudget) {
      body.thinking = {
        type: 'enabled',
        budget_tokens: thinkingBudget,
      };
    }
    if (enableWebSearch) {
      body.tools = [
        {
          type: 'web_search_20250305',
          name: 'web_search',
          max_uses: 5,
        },
      ];
    }
    if (enableStructuredOutput && params.structuredOutput) {
      body.output_config = {
        format: {
          type: 'json_schema',
          schema: params.structuredOutput.schema,
        },
      };
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });
  };

  let response = await sendAnthropicReq();

  // Gracefully retry if an older Claude model rejects thinking, web_search_20250305, output_config, or document blocks
  for (let retry = 0; retry < 3 && !response.ok && response.status === 400; retry++) {
    const errText = await response.text().catch(() => '');
    if (useAnthropicSystemCache && /cache_control|system/i.test(errText)) {
      useAnthropicSystemCache = false;
      response = await sendAnthropicReq();
    } else if (enableThinking && /thinking|budget_tokens/i.test(errText)) {
      enableThinking = false;
      response = await sendAnthropicReq();
    } else if (enableStructuredOutput && /output_config|json_schema/i.test(errText)) {
      enableStructuredOutput = false;
      response = await sendAnthropicReq();
    } else if (enableWebSearch && /web_search|tools/i.test(errText)) {
      enableWebSearch = false;
      response = await sendAnthropicReq();
    } else if (!stripNativeDocuments && /document|application\/pdf/i.test(errText)) {
      stripNativeDocuments = true;
      response = await sendAnthropicReq();
    } else {
      console.error(`[AI Router] Anthropic HTTP ${response.status}:`, errText.slice(0, 400));
      throw new Error(parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'));
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    console.error(`[AI Router] Anthropic HTTP ${response.status}:`, errText.slice(0, 400));
    throw new Error(parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'));
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('A temporary system error occurred while streaming the response. Please try again.');

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let reasoningText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const collectedSources: GroundingSource[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done || params.signal.aborted) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      try {
        const parsed = JSON.parse(dataStr) as {
          type?: string;
          delta?: { type?: string; text?: string; thinking?: string };
          content_block?: {
            type?: string;
            content?: Array<{ type?: string; url?: string; title?: string }>;
          };
          message?: { usage?: { input_tokens?: number } };
          usage?: { output_tokens?: number };
        };
        if (parsed.type === 'content_block_delta') {
          if (parsed.delta?.type === 'thinking_delta' && parsed.delta.thinking) {
            reasoningText += parsed.delta.thinking;
            params.onReasoningChunk?.(parsed.delta.thinking);
          } else if (parsed.delta?.text) {
            fullText += parsed.delta.text;
            params.onChunk(parsed.delta.text);
          }
        }
        if (
          parsed.type === 'content_block_start' &&
          parsed.content_block?.type === 'web_search_tool_result' &&
          Array.isArray(parsed.content_block.content)
        ) {
          for (const item of parsed.content_block.content) {
            if (item.url) {
              collectedSources.push({ url: item.url, title: item.title });
            }
          }
        }
        if (parsed.message?.usage?.input_tokens) {
          inputTokens = parsed.message.usage.input_tokens;
        }
        if (parsed.usage?.output_tokens) {
          outputTokens = parsed.usage.output_tokens;
        }
      } catch {
        // Ignore non-JSON SSE control lines
      }
    }
  }

  const dedupedSources = dedupeGroundingSources(collectedSources);
  if (dedupedSources.length > 0) {
    params.onGroundingSources?.(dedupedSources);
  }

  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(fullText);
  }

  return {
    fullText,
    ...(reasoningText ? { reasoningText } : {}),
    ...(dedupedSources.length > 0 ? { groundingSources: dedupedSources } : {}),
    inputTokens,
    outputTokens,
    actualProviderSlug: 'anthropic',
    actualModelKey: params.modelKey,
  };
}

async function executeFreeModelKeyChain<T>(params: {
  modelKey: string;
  signal: AbortSignal;
  runAttempt: (effectiveModelKey: string, apiKey: string) => Promise<T>;
  hasEmittedPartialOutput: () => boolean;
  logPrefix: string;
}): Promise<T> {
  const initialChain = getActiveFreeModelApiKeyChain();
  if (initialChain.length === 0) {
    throw new Error(
      parseFriendlyProviderError('FREEMODEL_API_KEY is not configured on the server.', 'chat')
    );
  }

  const mappedPrimary = mapModelKeyToFreeModel(params.modelKey);
  const runModelAcrossKeyChain = async (
    targetModelKey: string
  ): Promise<{ result?: T; lastError?: unknown; paidModelBlocked: boolean }> => {
    const keyChain = getActiveFreeModelApiKeyChain();
    let lastError: unknown;
    let paidModelBlocked = false;

    for (let i = 0; i < keyChain.length; i++) {
      const candidateKey = keyChain[i];
      if (isFreeModelPaidPair(candidateKey, targetModelKey)) {
        paidModelBlocked = true;
        continue;
      }
      try {
        const result = await params.runAttempt(targetModelKey, candidateKey);
        return { result, paidModelBlocked: false };
      } catch (err) {
        lastError = err;
        if (params.signal.aborted || params.hasEmittedPartialOutput()) {
          throw err;
        }
        if (isFreeModelPaidModelError(err)) {
          paidModelBlocked = true;
          markFreeModelPaidPair(candidateKey, targetModelKey);
          // Do NOT mark this key exhausted — it still has budget for free-tier models
          if (i < keyChain.length - 1) {
            console.info(
              `${params.logPrefix} Model ${targetModelKey} requires paid plan on active FreeModel key; checking next FreeModel key.`
            );
            continue;
          }
          break;
        }
        if (i < keyChain.length - 1 && shouldFailoverFreeModelKey(err)) {
          const isTransientFailure =
            err instanceof ProviderHttpError &&
            ((err.status === 429 &&
              !FREEMODEL_BILLING_OR_AUTH_REGEX.test(`${err.message}\n${err.rawBody}`)) ||
              err.status >= 500);
          markFreeModelKeyExhausted(candidateKey, isTransientFailure ? 30_000 : undefined);
          console.warn(
            `${params.logPrefix} Primary FreeModel key exhausted or timed out; failing over to next FreeModel key.`
          );
          continue;
        }
        throw err;
      }
    }

    return { lastError, paidModelBlocked };
  };

  const primaryAttempt = await runModelAcrossKeyChain(mappedPrimary);
  if (primaryAttempt.result !== undefined) {
    return primaryAttempt.result;
  }

  if (primaryAttempt.paidModelBlocked) {
    const freeFallback1 = resolveFreeModelFreeFallbackKey(mappedPrimary);
    const freeFallback2 = freeFallback1 === 'gpt-6.2-astra' ? 'claude-haiku-5.5' : 'gpt-6.2-astra';
    const fallbackModels = Array.from(new Set([freeFallback1, freeFallback2])).filter(
      (m) => m !== mappedPrimary
    );

    for (const fbModel of fallbackModels) {
      console.info(
        `${params.logPrefix} ${mappedPrimary} is paid-only on configured FreeModel key(s); switching to free model ${fbModel}.`
      );
      const fbAttempt = await runModelAcrossKeyChain(fbModel);
      if (fbAttempt.result !== undefined) {
        return fbAttempt.result;
      }
      if (!fbAttempt.paidModelBlocked && fbAttempt.lastError) {
        primaryAttempt.lastError = fbAttempt.lastError;
      }
    }
  }

  throw primaryAttempt.lastError instanceof Error
    ? primaryAttempt.lastError
    : new Error('FreeModel request failed.');
}

async function streamFreeModelWithFailover(
  params: StreamCompletionParams,
  options?: { skipFreeModelBackup?: boolean }
): Promise<StreamCompletionResult> {
  let emittedVisibleChunks = false;
  return executeFreeModelKeyChain({
    modelKey: params.modelKey,
    signal: params.signal,
    logPrefix: '[AI Router]',
    hasEmittedPartialOutput: () => emittedVisibleChunks,
    runAttempt: async (effectiveModelKey, candidateKey) => {
      emittedVisibleChunks = false;
      return streamOpenAICompatible(
        {
          ...params,
          modelKey: effectiveModelKey,
          providerSlug: 'freemodel',
          baseUrl: params.baseUrl || FREEMODEL_BASE_URL,
          envKeyName: 'FREEMODEL_API_KEY',
          onChunk: (delta) => {
            emittedVisibleChunks = true;
            params.onChunk(delta);
          },
        },
        candidateKey,
        options
      );
    },
  });
}

const OPENROUTER_FREE_FALLBACK_MODELS = [
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'openrouter/free',
] as const;

function isOpenRouterFreeTierModel(modelKey: string): boolean {
  const clean = modelKey.trim().toLowerCase();
  return clean.endsWith(':free') || clean === 'openrouter/free';
}

function isTransientOpenRouterError(err: unknown): boolean {
  if (err instanceof ProviderHttpError) {
    if (err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504) {
      return true;
    }
    const raw = (err.rawBody || '').toLowerCase();
    if (
      raw.includes('temporarily rate-limited') ||
      raw.includes('rate limit') ||
      raw.includes('rate-limit') ||
      raw.includes('overloaded') ||
      raw.includes('high demand') ||
      raw.includes('timeout') ||
      raw.includes('timed out')
    ) {
      return true;
    }
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('high demand') ||
    msg.includes('temporarily rate-limited') ||
    msg.includes('rate limit') ||
    msg.includes('timeout') ||
    msg.includes('timed out')
  );
}

export async function routeStreamingCompletion(
  params: StreamCompletionParams
): Promise<StreamCompletionResult> {
  if (params.providerSlug !== 'openrouter') {
    throw new Error('Only the OpenRouter API provider is enabled in this app.');
  }

  const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!apiKey) {
    console.error('[AI Router] Missing OPENROUTER_API_KEY for openrouter');
    throw new Error(
      parseFriendlyProviderError('OPENROUTER_API_KEY is not configured on the server.', 'chat')
    );
  }

  const isFreeModel = isOpenRouterFreeTierModel(params.modelKey);
  const maxAttempts = isFreeModel
    ? Math.max(1, Math.min(2, params.maxRetries + 1))
    : Math.max(1, Math.min(3, params.maxRetries + 1));

  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let emittedOnAttempt = false;
    const trackedParams: StreamCompletionParams = {
      ...params,
      providerSlug: 'openrouter',
      envKeyName: 'OPENROUTER_API_KEY',
      baseUrl: params.baseUrl || 'https://openrouter.ai/api/v1',
      onChunk: (delta) => {
        if (delta) emittedOnAttempt = true;
        params.onChunk(delta);
      },
    };
    try {
      return await streamOpenAICompatible(trackedParams, apiKey);
    } catch (err) {
      lastError = err;
      if (params.signal.aborted || emittedOnAttempt) {
        throw err;
      }
      const isTransient = isTransientOpenRouterError(err);
      if (!isTransient) {
        throw err;
      }
      if (attempt + 1 < maxAttempts) {
        await sleep(600 * Math.pow(2, attempt));
      }
    }
  }

  // Strictly within OpenRouter: when a :free model stays rate-limited (429/503/timeout),
  // seamlessly fail over to another OpenRouter :free model so rapid back-to-back chats keep working.
  if (
    isFreeModel &&
    params.maxRetries > 0 &&
    !params.signal.aborted &&
    isTransientOpenRouterError(lastError)
  ) {
    const primaryLower = params.modelKey.trim().toLowerCase();
    const backups = OPENROUTER_FREE_FALLBACK_MODELS.filter(
      (m) => m.toLowerCase() !== primaryLower
    );
    for (const backupModelKey of backups) {
      if (params.signal.aborted) {
        break;
      }
      let emittedOnBackup = false;
      console.info(
        `[AI Router] OpenRouter ${params.modelKey} temporarily rate-limited; trying backup OpenRouter free model ${backupModelKey}.`
      );
      try {
        const res = await streamOpenAICompatible(
          {
            ...params,
            modelKey: backupModelKey,
            providerSlug: 'openrouter',
            envKeyName: 'OPENROUTER_API_KEY',
            baseUrl: params.baseUrl || 'https://openrouter.ai/api/v1',
            onChunk: (delta) => {
              if (delta) emittedOnBackup = true;
              params.onChunk(delta);
            },
          },
          apiKey
        );
        return { ...res, actualProviderSlug: 'openrouter', actualModelKey: backupModelKey };
      } catch (fbErr) {
        if (params.signal.aborted || emittedOnBackup) {
          throw fbErr;
        }
        // Keep trying remaining OpenRouter :free backups on rate-limit or unavailable model errors
        if (
          isTransientOpenRouterError(fbErr) ||
          (fbErr instanceof ProviderHttpError && (fbErr.status === 400 || fbErr.status === 403 || fbErr.status === 404))
        ) {
          continue;
        }
        throw fbErr;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI request failed.');
}

export async function routeImageGeneration(params: {
  providerSlug: ProviderSlug;
  baseUrl?: string;
  modelKey: string;
  prompt: string;
  aspectRatio: ImageAspectRatio;
  imageSize?: ImageResolution;
  referenceImage?: { dataBase64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
  useGoogleSearch?: boolean;
}): Promise<{ imageDataUrl: string; revisedPrompt?: string; providerCostUsd?: number }> {
  if (params.providerSlug === 'openrouter') {
    const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
    if (!apiKey) {
      throw new Error(
        'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key in Settings > Secrets to generate images with OpenRouter models.'
      );
    }
    const baseUrl = (params.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    const normalized = normalizeImageGenerationParams(
      params.modelKey,
      params.aspectRatio,
      params.imageSize
    );
    const caps = getImageModelCapabilities(params.modelKey);

    const contentParts: Array<
      { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
    > = [];
    if (params.referenceImage) {
      contentParts.push({
        type: 'image_url',
        image_url: {
          url: `data:${params.referenceImage.mimeType};base64,${params.referenceImage.dataBase64}`,
        },
      });
    }
    contentParts.push({ type: 'text', text: params.prompt });

    const body: Record<string, unknown> = {
      model: params.modelKey,
      modalities: ['image', 'text'],
      usage: { include: true },
      messages: [
        {
          role: 'user',
          content: params.referenceImage ? contentParts : params.prompt,
        },
      ],
      image_config: {
        aspect_ratio: normalized.aspectRatio,
        ...(caps.supportsImageSize && normalized.imageSize ? { image_size: normalized.imageSize } : {}),
      },
    };

    const invokeImagesEndpoint = async () => {
      const imgRes = await fetch(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'SostaAI',
        },
        body: JSON.stringify({
          model: params.modelKey,
          prompt: params.prompt,
          aspect_ratio: normalized.aspectRatio,
        }),
      });
      if (!imgRes.ok) {
        const txt = await imgRes.text().catch(() => '');
        throw new Error(parseFriendlyProviderError(txt || `OpenRouter Image error (${imgRes.status})`, 'image'));
      }
      const imgJson = (await imgRes.json()) as {
        data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
        usage?: { cost?: number };
      };
      const first = imgJson.data?.[0];
      let imageDataUrl = '';
      if (first?.b64_json) {
        const b64 = first.b64_json.trim();
        const mime = b64.startsWith('UklGR')
          ? 'image/webp'
          : b64.startsWith('/9j/')
          ? 'image/jpeg'
          : 'image/png';
        imageDataUrl = `data:${mime};base64,${b64}`;
      } else if (first?.url) {
        imageDataUrl = first.url;
      }
      if (!imageDataUrl) {
        throw new Error(
          'OpenRouter model did not return image bytes. Verify that your OpenRouter account has credit balance and the selected model supports image output.'
        );
      }
      const rawCost = imgJson?.usage?.cost;
      const providerCostUsd =
        typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0 ? rawCost : undefined;
      return {
        imageDataUrl,
        revisedPrompt: first?.revised_prompt,
        providerCostUsd,
      };
    };

    if (
      /^(meta\/muse-image|recraft\/|black-forest-labs\/|bytedance-seed\/|sourceful\/|krea\/|microsoft\/mai-image|tencent\/|qwen\/qwen-image|openai\/gpt-image-2|x-ai\/grok-imagine)/i.test(
        params.modelKey
      ) &&
      !params.referenceImage
    ) {
      return await invokeImagesEndpoint();
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
        'X-Title': 'SostaAI',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 404 && /\/api\/v1\/images/i.test(txt)) {
        return await invokeImagesEndpoint();
      }
      throw new Error(parseFriendlyProviderError(txt || `OpenRouter Image error (${res.status})`, 'image'));
    }

    const json = (await res.json()) as { usage?: { cost?: number } };
    const extracted = extractOpenRouterImageUrl(json);
    if (!extracted.imageUrl) {
      throw new Error(
        'OpenRouter model did not return image bytes. Verify that your OpenRouter account has credit balance and the selected model supports image output.'
      );
    }
    const rawCost = json?.usage?.cost;
    const providerCostUsd =
      typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0 ? rawCost : undefined;
    return {
      imageDataUrl: extracted.imageUrl,
      revisedPrompt: extracted.revisedPrompt,
      providerCostUsd,
    };
  }

  throw new Error('Only the OpenRouter API provider is enabled for image generation.');
}

export async function routeVideoGeneration(params: {
  providerSlug: ProviderSlug;
  baseUrl?: string;
  modelKey: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: '5s' | '8s' | '10s' | '15s';
  resolution: '360p' | '720p' | '1080p';
  referenceImage?: { dataBase64: string; mimeType: string };
  endFrameImage?: { dataBase64: string; mimeType: string };
  previousInteractionId?: string;
  signal?: AbortSignal;
}): Promise<{
  videoDataUrl: string;
  mimeType: string;
  interactionId: string;
  duration: '5s' | '8s' | '10s' | '15s';
  providerCostUsd?: number;
}> {
  if (params.providerSlug !== 'openrouter') {
    throw new Error('Only the OpenRouter API provider is enabled for video generation.');
  }

  const hasStart = Boolean(params.referenceImage);
  const hasEnd = Boolean(params.endFrameImage);
  // Keyframe interpolation (start + end frame) supports durations up to 10s
  const effectiveDuration: '5s' | '8s' | '10s' | '15s' =
    hasStart && hasEnd && params.duration === '15s' ? '10s' : params.duration;

  if (params.providerSlug === 'openrouter') {
    const openRouterKey = resolveProviderApiKey('OPENROUTER_API_KEY');
    const geminiKey: string | undefined = undefined;
    const baseUrl = (params.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');

    if (openRouterKey) {
      const frameGuidance =
        hasStart && hasEnd
          ? 'Use the first image as the opening frame and smoothly transition to the second image as the final frame. '
          : hasEnd
          ? 'Build the motion smoothly so the clip finishes on the provided ending frame. '
          : '';
      const promptText = `${frameGuidance}${params.prompt}`.trim();
      const rawDuration = Number.parseInt(effectiveDuration, 10) || 5;
      const lowerModelKey = params.modelKey.toLowerCase();

      const pickNearest = (target: number, allowed: number[]): number =>
        allowed.reduce((best, cur) =>
          Math.abs(cur - target) < Math.abs(best - target) ? cur : best
        );

      let resolvedDuration = rawDuration;
      let resolvedResolution: string = params.resolution;
      if (lowerModelKey.includes('mischief')) {
        resolvedResolution = '768p';
        resolvedDuration = pickNearest(rawDuration, [5, 10, 15]);
      } else if (lowerModelKey.includes('veo-3')) {
        resolvedResolution = params.resolution === '1080p' ? '1080p' : '720p';
        resolvedDuration = pickNearest(rawDuration, [4, 6, 8]);
      } else if (lowerModelKey.includes('seedance')) {
        resolvedResolution = params.resolution === '1080p' ? '1080p' : '720p';
        resolvedDuration = Math.max(4, Math.min(30, rawDuration));
      } else if (lowerModelKey.includes('muse-video')) {
        resolvedResolution = '720p';
        resolvedDuration = Math.max(4, Math.min(30, rawDuration));
      }

      const frameImages: Array<{
        type: 'image_url';
        image_url: { url: string };
        frame_type: 'first_frame' | 'last_frame';
      }> = [];
      if (params.referenceImage) {
        frameImages.push({
          type: 'image_url',
          image_url: {
            url: `data:${params.referenceImage.mimeType};base64,${params.referenceImage.dataBase64}`,
          },
          frame_type: 'first_frame',
        });
      }
      if (params.endFrameImage) {
        frameImages.push({
          type: 'image_url',
          image_url: {
            url: `data:${params.endFrameImage.mimeType};base64,${params.endFrameImage.dataBase64}`,
          },
          frame_type: 'last_frame',
        });
      }

      try {
        const submitPayload: Record<string, unknown> = {
          model: params.modelKey,
          prompt: promptText,
          aspect_ratio: params.aspectRatio,
          duration: resolvedDuration,
          resolution: resolvedResolution,
        };
        if (frameImages.length > 0) {
          submitPayload.frame_images = frameImages;
        }

        const submitRes = await fetch(`${baseUrl}/videos`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openRouterKey}`,
            'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
            'X-Title': 'SostaAI',
          },
          body: JSON.stringify(submitPayload),
          signal: params.signal,
        });

        if (!submitRes.ok) {
          const txt = await submitRes.text().catch(() => '');
          throw new Error(
            parseFriendlyProviderError(txt || `OpenRouter Video error (${submitRes.status})`, 'video')
          );
        }

        const submitJson = (await submitRes.json()) as {
          id?: string;
          generation_id?: string;
          polling_url?: string;
          status?: string;
          urls?: string[];
          unsigned_urls?: string[];
          usage?: { cost?: number };
          error?: { message?: string };
        };

        const jobId = submitJson.id || submitJson.generation_id || '';
        const pollUrl = submitJson.polling_url || (jobId ? `${baseUrl}/videos/${jobId}` : '');
        let finalJson = submitJson;

        if (pollUrl && finalJson.status !== 'completed') {
          const deadline = Date.now() + 5 * 60 * 1000;
          while (Date.now() < deadline) {
            if (params.signal?.aborted) {
              throw new Error('Video generation aborted.');
            }
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const pollRes = await fetch(pollUrl, {
              headers: {
                Authorization: `Bearer ${openRouterKey}`,
              },
              signal: params.signal,
            });
            if (!pollRes.ok) {
              const txt = await pollRes.text().catch(() => '');
              throw new Error(
                parseFriendlyProviderError(txt || `OpenRouter Video poll error (${pollRes.status})`, 'video')
              );
            }
            finalJson = (await pollRes.json()) as typeof submitJson;
            if (finalJson.status === 'completed') {
              break;
            }
            if (finalJson.status === 'failed' || finalJson.status === 'error') {
              throw new Error(
                parseFriendlyProviderError(
                  finalJson.error?.message || 'OpenRouter video generation failed.',
                  'video'
                )
              );
            }
          }
        }

        if (finalJson.status && finalJson.status !== 'completed') {
          throw new Error('Video generation timed out. Please try a shorter duration.');
        }

        const downloadUrl = finalJson.urls?.[0] || finalJson.unsigned_urls?.[0];
        if (!downloadUrl) {
          throw new Error('OpenRouter completed the video job without returning a video URL.');
        }

        const dlRes = await fetch(downloadUrl, {
          headers: downloadUrl.includes('/content')
            ? { Authorization: `Bearer ${openRouterKey}` }
            : undefined,
          signal: params.signal,
        });
        if (!dlRes.ok) {
          throw new Error(`Failed to download generated video (${dlRes.status}).`);
        }
        const buf = Buffer.from(await dlRes.arrayBuffer());
        const mimeType = dlRes.headers.get('content-type') || 'video/mp4';
        const videoDataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
        const rawCost = finalJson.usage?.cost;
        const providerCostUsd =
          typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0
            ? rawCost
            : undefined;

        return {
          videoDataUrl,
          mimeType,
          interactionId: jobId,
          duration: effectiveDuration,
          providerCostUsd,
        };
      } catch (err) {
        if (!geminiKey || params.signal?.aborted) {
          throw err instanceof Error ? err : new Error(formatProviderError(err));
        }
      }
    }

    if (!geminiKey) {
      throw new Error(
        openRouterKey
          ? 'OpenRouter video model did not return video bytes. Verify your OpenRouter account credits or switch to another OpenRouter video model.'
          : 'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key in Settings > Secrets.'
      );
    }
  }

  const ai = getGeminiClient();

  let inputPayload:
    | string
    | Array<{ type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }>;

  if (hasStart || hasEnd) {
    const parts: Array<
      { type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }
    > = [];
    if (params.referenceImage) {
      parts.push({
        type: 'image',
        mime_type: params.referenceImage.mimeType,
        data: params.referenceImage.dataBase64,
      });
    }
    if (params.endFrameImage) {
      parts.push({
        type: 'image',
        mime_type: params.endFrameImage.mimeType,
        data: params.endFrameImage.dataBase64,
      });
    }
    const frameGuidance =
      hasStart && hasEnd
        ? 'Use the first image as the opening frame and smoothly transition to the second image as the final frame. '
        : hasEnd
        ? 'Build the motion smoothly so the clip finishes on the provided ending frame. '
        : '';
    parts.push({
      type: 'text',
      text: `${frameGuidance}${params.prompt}`.trim(),
    });
    inputPayload = parts;
  } else {
    inputPayload = params.prompt;
  }

  const normalizedGeminiModelKey = (params.modelKey || 'gemini-omni-1.2-flash').replace(/^google\//, '');

  try {
    const requestParams: Record<string, unknown> = {
      model: normalizedGeminiModelKey,
      input: inputPayload,
      background: false,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: params.aspectRatio,
        duration: effectiveDuration,
        resolution: params.resolution,
      },
    };
    if (params.previousInteractionId) {
      requestParams.previous_interaction_id = params.previousInteractionId;
    }

    const interaction = (await ai.interactions.create(
      requestParams as Parameters<typeof ai.interactions.create>[0],
      { timeout: 300000, signal: params.signal }
    )) as unknown as {
      id?: string;
      output_video?: { data?: string; uri?: string; mime_type?: string } | null;
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; data?: string; uri?: string; mime_type?: string }>;
      }>;
    };

    let videoPart = interaction.output_video ?? null;
    if (!videoPart && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          const found = step.content.find((c) => c.type === 'video' && (c.data || c.uri));
          if (found) {
            videoPart = found;
            break;
          }
        }
      }
    }

    if (videoPart?.data) {
      const mimeType = videoPart.mime_type || 'video/mp4';
      return {
        videoDataUrl: `data:${mimeType};base64,${videoPart.data}`,
        mimeType,
        interactionId: interaction.id || '',
        duration: effectiveDuration,
      };
    }

    if (videoPart?.uri) {
      const apiKey = resolveProviderApiKey('GEMINI_API_KEY') || '';
      const dlRes = await fetch(videoPart.uri, {
        headers: { 'x-goog-api-key': apiKey },
        signal: params.signal,
      });
      if (!dlRes.ok) {
        throw new Error(`Failed to fetch generated video asset (${dlRes.status}).`);
      }
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const mimeType = videoPart.mime_type || dlRes.headers.get('content-type') || 'video/mp4';
      return {
        videoDataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
        mimeType,
        interactionId: interaction.id || '',
        duration: effectiveDuration,
      };
    }

    throw new Error(
      'Video model completed without returning video bytes. Ensure a billing-enabled API key is configured in Settings > Secrets.'
    );
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

export async function enhanceVideoPromptWithGemini(params: {
  prompt: string;
  style?: string;
  camera?: string;
  motionIntensity?: 'subtle' | 'normal' | 'dynamic';
  aspectRatio?: '16:9' | '9:16';
}): Promise<{ enhancedPrompt: string }> {
  const ai = getGeminiClient();
  const hints = [
    params.style ? `Style preference: ${params.style}` : null,
    params.camera ? `Camera motion preference: ${params.camera}` : null,
    params.motionIntensity ? `Motion intensity: ${params.motionIntensity}` : null,
    params.aspectRatio ? `Aspect ratio framing: ${params.aspectRatio}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const instruction = [
    'You are an award-winning cinematography director specializing in AI video generation prompts.',
    'Rewrite the user idea (which may be in Bangla, Banglish, or English) into ONE rich, vivid, production-ready English video prompt (2-4 sentences, max 450 characters).',
    'Include specific subject action, camera movement, lens/framing, lighting, atmosphere, and natural audio mood.',
    'Output ONLY the final enhanced prompt text with no quotes, markdown, labels, or explanation.',
    hints ? `\nUser studio controls:\n${hints}` : '',
    `\nUser idea: ${params.prompt.trim()}`,
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: instruction,
    });
    const cleaned = (response.text ?? '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 1200);
    if (!cleaned) {
      throw new Error('Could not enhance prompt right now.');
    }
    return { enhancedPrompt: cleaned };
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

export async function enhanceVideoPromptWithOpenRouter(params: {
  prompt: string;
  style?: string;
  camera?: string;
  motionIntensity?: 'subtle' | 'normal' | 'dynamic';
  aspectRatio?: '16:9' | '9:16';
}): Promise<{ enhancedPrompt: string }> {
  const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!apiKey) {
    throw new Error(
      'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key in Settings > Secrets to enhance prompts.'
    );
  }

  const hints = [
    params.style ? `Style preference: ${params.style}` : null,
    params.camera ? `Camera motion preference: ${params.camera}` : null,
    params.motionIntensity ? `Motion intensity: ${params.motionIntensity}` : null,
    params.aspectRatio ? `Aspect ratio framing: ${params.aspectRatio}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const systemInstruction = [
    'You are an award-winning cinematography director specializing in AI video generation prompts.',
    'Rewrite the user idea (which may be in Bangla, Banglish, or English) into ONE rich, vivid, production-ready English video prompt (2-4 sentences, max 450 characters).',
    'Include specific subject action, camera movement, lens/framing, lighting, atmosphere, and natural audio mood.',
    'Output ONLY the final enhanced prompt text with no quotes, markdown, labels, or explanation.',
  ].join(' ');

  const userPrompt = [
    hints ? `User studio controls:\n${hints}` : '',
    `User idea: ${params.prompt.trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const candidateAttempts: Array<{ modelKey: string; timeoutMs: number }> = [
    { modelKey: 'openai/gpt-6-luna', timeoutMs: 18_000 },
    { modelKey: 'openrouter/free', timeoutMs: 18_000 },
    { modelKey: 'google/gemini-3.1-flash-lite-preview', timeoutMs: 18_000 },
  ];

  let lastErrorMsg = 'Could not enhance prompt right now.';

  for (const candidate of candidateAttempts) {
    try {
      const result = await streamOpenAICompatible(
        {
          providerSlug: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          envKeyName: 'OPENROUTER_API_KEY',
          modelKey: candidate.modelKey,
          systemInstruction,
          messages: [{ role: 'user', content: userPrompt }],
          maxOutputTokens: 1200,
          maxRetries: 0,
          signal: AbortSignal.timeout(candidate.timeoutMs),
          onChunk: () => {},
        },
        apiKey
      );
      const cleaned = result.fullText
        .trim()
        .replace(/^["'`]+|["'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .slice(0, 1200);
      if (cleaned) {
        return { enhancedPrompt: cleaned };
      }
    } catch (err) {
      lastErrorMsg =
        err instanceof Error && err.name !== 'TimeoutError'
          ? err.message
          : 'The prompt enhancer timed out. Please try again.';
    }
  }

  throw new Error(lastErrorMsg);
}


export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export async function transcribeAudioViaOpenRouter(params: {
  audioBase64: string;
  mimeType: string;
  prompt: string;
}): Promise<{ transcript: string }> {
  const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured on the server.');
  }
  const normalizedMime = params.mimeType.toLowerCase();
  const format = normalizedMime.includes('wav')
    ? 'wav'
    : normalizedMime.includes('mp3') || normalizedMime.includes('mpeg')
      ? 'mp3'
      : normalizedMime.includes('ogg')
        ? 'ogg'
        : normalizedMime.includes('mp4') || normalizedMime.includes('m4a')
          ? 'mp4'
          : 'webm';

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'SostaAI',
    },
    body: JSON.stringify({
      model: 'google/gemini-3.8-flash',
      max_tokens: 512,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: params.prompt },
            {
              type: 'input_audio',
              input_audio: {
                data: params.audioBase64,
                format,
              },
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const rawErr = await res.text().catch(() => '');
    throw new Error(parseFriendlyProviderError(rawErr || `OpenRouter Audio error (${res.status})`, 'chat'));
  }

  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = (payload.choices?.[0]?.message?.content ?? '').trim();
  const cleaned = /^(?:\[?(?:silence|no speech|inaudible|blank_audio|background noise)\]?|\.{2,})$/i.test(
    raw
  )
    ? ''
    : raw;
  return { transcript: cleaned };
}

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
}): Promise<{ transcript: string }> {
  const transcribePrompt =
    'Automatically detect the spoken language(s) and transcribe this audio verbatim in its exact original language without translating or adding commentary. Output only the spoken transcript. If there is only silence or background noise with no speech, output an empty string.';

  const hasGeminiKey = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  const hasOpenRouterKey = Boolean(resolveProviderApiKey('OPENROUTER_API_KEY'));

  if (!hasGeminiKey && hasOpenRouterKey) {
    return transcribeAudioViaOpenRouter({
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      prompt: transcribePrompt,
    });
  }

  let lastError: unknown = null;

  const cleanTranscript = (raw: string): string =>
    /^(?:\[?(?:silence|no speech|inaudible|blank_audio|background noise)\]?|\.{2,})$/i.test(raw)
      ? ''
      : raw;

  try {
    const audioAi = getAudioAiClient();
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: params.audioBase64,
          mime_type: params.mimeType || 'audio/webm',
        },
        {
          type: 'text',
          text: transcribePrompt,
        },
      ],
      store: false,
    });
    const raw = (interaction.output_text ?? '').trim();
    return { transcript: cleanTranscript(raw) };
  } catch (err) {
    lastError = err;
    const msg = formatProviderError(err).toLowerCase();
    if (!msg.includes('api key not valid') && !msg.includes('api_key_invalid')) {
      try {
        const ai = getGeminiClient('v1beta');
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.audioBase64,
                },
              },
              { text: transcribePrompt },
            ],
          },
        });
        const raw = (response.text ?? '').trim();
        return { transcript: cleanTranscript(raw) };
      } catch (fallbackErr) {
        lastError = fallbackErr;
      }
    }
  }

  if (hasOpenRouterKey) {
    try {
      return await transcribeAudioViaOpenRouter({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        prompt: transcribePrompt,
      });
    } catch (orErr) {
      lastError = orErr;
    }
  }

  throw new Error(formatProviderError(lastError));
}

export async function transcribeAudioWithOpenAI(params: {
  audioBase64: string;
  mimeType: string;
  fileName?: string;
}): Promise<{ transcript: string }> {
  const apiKey = resolveProviderApiKey('OPENAI_API_KEY');
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured on the server.');
  }
  const normalizedMime = (params.mimeType || 'audio/webm').toLowerCase();
  const ext = normalizedMime.includes('wav')
    ? 'wav'
    : normalizedMime.includes('mp3') || normalizedMime.includes('mpeg')
      ? 'mp3'
      : normalizedMime.includes('ogg')
        ? 'ogg'
        : normalizedMime.includes('mp4') || normalizedMime.includes('m4a')
          ? 'm4a'
          : normalizedMime.includes('flac')
            ? 'flac'
            : 'webm';
  const safeFileName = (params.fileName || `audio.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const audioBuffer = Buffer.from(params.audioBase64, 'base64');

  const candidateModels = ['gpt-4o-mini-transcribe', 'whisper-1'];
  let lastErrorText = 'OpenAI audio transcription failed.';

  for (const model of candidateModels) {
    const form = new FormData();
    form.append('model', model);
    form.append('file', new Blob([audioBuffer], { type: normalizedMime }), safeFileName);
    form.append('response_format', 'json');

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    if (res.ok) {
      const payload = (await res.json()) as { text?: string };
      const raw = (payload.text ?? '').trim();
      const cleaned = /^(?:\[?(?:silence|no speech|inaudible|blank_audio|background noise)\]?|\.{2,})$/i.test(
        raw
      )
        ? ''
        : raw;
      return { transcript: cleaned };
    }

    lastErrorText = await res.text().catch(() => `OpenAI Audio error (${res.status})`);
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      break;
    }
  }

  throw new Error(parseFriendlyProviderError(lastErrorText, 'chat'));
}

export async function transcribeAudioWithGroq(params: {
  audioBase64: string;
  mimeType: string;
  fileName?: string;
}): Promise<{ transcript: string }> {
  const apiKey = resolveProviderApiKey('GROQ_API_KEY');
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured on the server.');
  }
  const buffer = Buffer.from(params.audioBase64, 'base64');
  const ext = params.mimeType.includes('mp4')
    ? 'mp4'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('wav')
        ? 'wav'
        : params.mimeType.includes('mpeg') || params.mimeType.includes('mp3')
          ? 'mp3'
          : 'webm';
  const form = new FormData();
  const blob = new Blob([buffer], { type: params.mimeType || 'audio/webm' });
  form.append('file', blob, params.fileName || `audio.${ext}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'json');

  const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'));
  }
  const data = (await resp.json()) as { text?: string };
  return { transcript: (data.text || '').trim() };
}

export async function transcribeAudioAuto(params: {
  audioBase64: string;
  mimeType: string;
  fileName?: string;
  preferredProvider?: 'google' | 'openai' | 'openrouter' | 'groq';
}): Promise<{ transcript: string; provider: 'google' | 'openai' | 'openrouter' | 'groq' }> {
  const hasGemini = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  const hasOpenRouter = Boolean(resolveProviderApiKey('OPENROUTER_API_KEY'));
  const order: Array<'google' | 'openrouter'> =
    params.preferredProvider === 'openrouter'
      ? ['openrouter', 'google']
      : ['google', 'openrouter'];

  const transcribePrompt =
    'Automatically detect the spoken language(s) and transcribe this audio verbatim in its exact original language without translating or adding commentary. Output only the spoken transcript. If there is only silence or background noise with no speech, output an empty string.';

  let lastErr: unknown = new Error(
    hasGemini || hasOpenRouter
      ? 'Audio transcription failed.'
      : 'GEMINI_API_KEY or OPENROUTER_API_KEY is not configured on the server.'
  );

  if (!hasGemini && !hasOpenRouter) {
    throw lastErr instanceof Error
      ? lastErr
      : new Error('GEMINI_API_KEY or OPENROUTER_API_KEY is not configured on the server.');
  }

  for (const prov of order) {
    if (prov === 'google' && hasGemini) {
      try {
        const res = await transcribeAudioWithGemini({
          audioBase64: params.audioBase64,
          mimeType: params.mimeType,
        });
        return { transcript: res.transcript, provider: 'google' };
      } catch (err) {
        lastErr = err;
      }
    }
    if (prov === 'openrouter' && hasOpenRouter) {
      try {
        const res = await transcribeAudioViaOpenRouter({
          audioBase64: params.audioBase64,
          mimeType: params.mimeType,
          prompt: transcribePrompt,
        });
        return { transcript: res.transcript, provider: 'openrouter' };
      } catch (err) {
        lastErr = err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(formatProviderError(lastErr));
}

function resolveGeminiSpeechStyleHint(emotion?: string, customStyle?: string): string | undefined {
  if (customStyle && customStyle.trim()) return customStyle.trim();
  switch ((emotion || '').trim().toLowerCase()) {
    case 'cheerful':
    case 'energetic':
    case 'excited':
      return 'Warm, bright, enthusiastic and engaging tone';
    case 'storytelling':
      return 'Expressive, natural, captivating storyteller pace';
    case 'serious':
    case 'authoritative':
      return 'Clear, crisp, authoritative news-anchor clarity';
    case 'calm':
      return 'Gentle, soothing, calm and relaxed delivery';
    default:
      return undefined;
  }
}

export async function synthesizeSpeechWithGemini(params: {
  text: string;
  voiceName?: GeminiVoiceName;
  emotion?: string;
  style?: string;
}): Promise<{ audioBase64: string; mimeType: 'audio/wav' }> {
  const audioAi = getAudioAiClient();
  const voiceName: GeminiVoiceName = params.voiceName || 'Kore';
  const styleHint = resolveGeminiSpeechStyleHint(params.emotion, params.style);

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: params.text,
          ...(styleHint
            ? {
                annotations: [
                  {
                    type: 'speech_metadata' as const,
                    style: styleHint,
                  },
                ],
              }
            : {}),
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            voice: voiceName,
          },
        ],
      },
      store: false,
    });

    const base64Audio = interaction.output_audio?.data;
    if (!base64Audio) {
      throw new Error('Google AI Studio TTS did not return audio data.');
    }

    return {
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
    };
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

export interface ParsedAgentToolCall {
  id: string;
  name: AgentToolName;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface AgentToolImage {
  mimeType: string;
  dataBase64: string;
  label?: string;
}

export type AgentLoopMessage =
  | {
      role: 'user' | 'assistant';
      content: string;
      attachments?: AttachmentPayload[];
      toolCalls?: ParsedAgentToolCall[];
      reasoningContent?: string;
      reasoningDetails?: unknown[];
    }
  | {
      role: 'tool';
      toolCallId: string;
      name: AgentToolName;
      content: string;
      images?: AgentToolImage[];
    };

export interface ToolTurnParams {
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  messages: AgentLoopMessage[];
  systemInstruction: string;
  tools: AgentToolDefinition[];
  maxOutputTokens: number;
  maxContextTokens?: number;
  reasoningEffort?: ReasoningEffortLevel;
  thinkingBudgetTokens?: number;
  maxRetries: number;
  signal: AbortSignal;
}

export interface ToolTurnResult {
  text: string;
  toolCalls: ParsedAgentToolCall[];
  reasoningContent?: string;
  reasoningDetails?: unknown[];
  inputTokens: number;
  outputTokens: number;
  providerCostUsd?: number;
  actualProviderSlug?: ProviderSlug;
  actualModelKey?: string;
}

const VALID_AGENT_TOOL_NAMES = new Set<AgentToolName>([
  'list_files',
  'read_file',
  'write_file',
  'edit_file',
  'delete_file',
  'verify_preview',
  'browser_inspect',
  'browser_interact',
  'web_search',
  'fetch_url',
]);

export function isRecognizedToolName(
  toolName: string,
  allowedToolNames?: Set<string>
): toolName is AgentToolName {
  if (!toolName) return false;
  if (VALID_AGENT_TOOL_NAMES.has(toolName as AgentToolName)) return true;
  if (allowedToolNames && allowedToolNames.has(toolName)) return true;
  return false;
}

export function parseXmlToolCallsFromText(
  rawText: string,
  allowedToolNames?: Set<string>
): {
  cleanText: string;
  toolCalls: ParsedAgentToolCall[];
} {
  const toolCalls: ParsedAgentToolCall[] = [];
  const tagRegex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  const cleanText = rawText
    .replace(tagRegex, (_full, inner: string) => {
      try {
        const cleaned = inner.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned) as {
          name?: string;
          arguments?: Record<string, unknown>;
          args?: Record<string, unknown>;
        };
        const toolName = String(parsed.name || '').trim();
        if (isRecognizedToolName(toolName, allowedToolNames)) {
          toolCalls.push({
            id: `tc-${toolCalls.length + 1}-${Date.now()}`,
            name: toolName,
            arguments: (parsed.arguments || parsed.args || {}) as Record<string, unknown>,
          });
        }
      } catch {
        // Ignore malformed XML tool tag
      }
      return '';
    })
    .trim();
  return { cleanText, toolCalls };
}

function buildXmlToolFallbackPrompt(tools: AgentToolDefinition[]): string {
  if (tools.length === 0) return '';
  const specs = tools
    .map((t) => `- ${t.name}: ${t.description} Params: ${JSON.stringify(t.parameters.properties)}`)
    .join('\n');
  return `\n\nTOOL CALLING PROTOCOL (Fallback): When you need to execute a tool, emit one or more blocks in this exact format:\n<tool_call>{"name":"tool_name","arguments":{"param":"value"}}</tool_call>\nAvailable tools:\n${specs}`;
}

async function parseOpenAiJsonResponse<T = Record<string, unknown>>(response: Response): Promise<T> {
  const rawText = await response.text();
  // Strip leading SSE keepalive comment lines (e.g. ": .\n\n: .\n\n") sent by upstream proxies
  const stripped = rawText
    .replace(/^(?:\s*:[^\r\n]*(?:\r?\n|$))+/g, '')
    .trim();

  if (stripped.startsWith('{') || stripped.startsWith('[')) {
    return JSON.parse(stripped) as T;
  }

  // Handle unexpected SSE data: stream when JSON was requested
  const dataLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('data:'));
  if (dataLines.length > 0) {
    let content = '';
    let usage: Record<string, unknown> | undefined;
    const toolCallsByIdx = new Map<number, { id?: string; type?: string; function: { name: string; arguments: string } }>();

    for (const line of dataLines) {
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const chunk = JSON.parse(payload) as {
          choices?: Array<{
            delta?: {
              content?: string;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                type?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
            message?: Record<string, unknown>;
          }>;
          usage?: Record<string, unknown>;
        };
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (typeof choice?.delta?.content === 'string') {
          content += choice.delta.content;
        }
        if (Array.isArray(choice?.delta?.tool_calls)) {
          for (const tc of choice.delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const existing = toolCallsByIdx.get(idx) || {
              id: tc.id,
              type: tc.type || 'function',
              function: { name: '', arguments: '' },
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.function.name += tc.function.name;
            if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
            toolCallsByIdx.set(idx, existing);
          }
        }
        if (choice?.message && !content && toolCallsByIdx.size === 0) {
          return chunk as unknown as T;
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }

    return {
      choices: [
        {
          message: {
            content,
            ...(toolCallsByIdx.size > 0
              ? { tool_calls: Array.from(toolCallsByIdx.values()) }
              : {}),
          },
        },
      ],
      ...(usage ? { usage } : {}),
    } as T;
  }

  return JSON.parse(stripped || rawText) as T;
}

function safeParseToolArgs(raw: unknown): { args: Record<string, unknown>; truncated: boolean } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { args: raw as Record<string, unknown>, truncated: false };
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { args: parsed as Record<string, unknown>, truncated: false };
      }
    } catch {
      return { args: {}, truncated: true };
    }
  }
  return { args: {}, truncated: false };
}

async function completeOpenAiWithTools(
  params: ToolTurnParams,
  apiKey: string
): Promise<ToolTurnResult> {
  const endpoint = `${normalizeProviderBaseUrl(params.baseUrl, params.providerSlug)}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (params.providerSlug === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'SostaAI';
  }

  const supportsOpenAiImages =
    params.providerSlug === 'openai' ||
    params.providerSlug === 'openrouter' ||
    params.providerSlug === 'freemodel';
  const useToolCacheControl =
    params.providerSlug === 'openrouter' && shouldUseOpenRouterCacheControl(params.modelKey);
  const toolTextLimit = resolveAttachmentTextLimit(params.modelKey, params.maxContextTokens);
  const tunedToolSystem = enhanceSystemInstructionForModelFamily(
    params.systemInstruction,
    params.modelKey
  );

  const formatMessages = (xmlFallbackMode: boolean, stripImages = false) => {
    const sysText = xmlFallbackMode
      ? tunedToolSystem + buildXmlToolFallbackPrompt(params.tools)
      : tunedToolSystem;

    const out: Array<Record<string, unknown>> = [
      useToolCacheControl && sysText
        ? {
            role: 'system',
            content: [{ type: 'text', text: sysText, cache_control: { type: 'ephemeral' } }],
          }
        : { role: 'system', content: sysText },
    ];
    let pendingToolImages: AgentToolImage[] = [];

    const flushPendingToolImages = () => {
      if (pendingToolImages.length === 0) return;
      if (!stripImages && supportsOpenAiImages) {
        const labels = pendingToolImages
          .map((img, i) => img.label || `Screenshot ${i + 1}`)
          .join('; ');
        out.push({
          role: 'user',
          content: [
            ...pendingToolImages.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
            })),
            {
              type: 'text',
              text: `[Visual Browser Screenshots: ${labels}] Inspect these rendered screenshots carefully for layout issues, overlapping text, broken responsive styling, blank areas, or UI bugs. Fix any defects you see before finishing.`,
            },
          ],
        });
      }
      pendingToolImages = [];
    };

    for (const m of params.messages) {
      if (m.role === 'tool') {
        if (m.images && m.images.length > 0) {
          pendingToolImages.push(...m.images);
        }
        if (xmlFallbackMode) {
          out.push({
            role: 'user',
            content: `[Tool "${m.name}" Output]\n${m.content}`,
          });
          flushPendingToolImages();
        } else {
          out.push({
            role: 'tool',
            tool_call_id: m.toolCallId,
            name: m.name,
            content: m.content,
          });
        }
        continue;
      }

      flushPendingToolImages();

      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0 && !xmlFallbackMode) {
        const assistantMsg: Record<string, unknown> = {
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        };
        // Preserve chain-of-thought across multi-step tool calls (DeepSeek R1/V3, OpenRouter reasoning_details)
        if (Array.isArray(m.reasoningDetails) && m.reasoningDetails.length > 0) {
          assistantMsg.reasoning_details = m.reasoningDetails;
        } else if (typeof m.reasoningContent === 'string' && m.reasoningContent.length > 0) {
          assistantMsg.reasoning_content = m.reasoningContent;
        }
        out.push(assistantMsg);
        continue;
      }

      const textAttachments = (m.attachments ?? [])
        .filter((a) => a.kind === 'text' && a.textContent)
        .map((a) => `[Attached file: ${a.name}]\n${a.textContent?.slice(0, toolTextLimit)}`)
        .join('\n\n');
      const combinedText = [textAttachments, m.content].filter(Boolean).join('\n\n');
      const imageAttachments = !stripImages && supportsOpenAiImages
        ? (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64)
        : [];

      if (imageAttachments.length > 0) {
        out.push({
          role: m.role,
          content: [
            ...imageAttachments.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
            })),
            { type: 'text', text: combinedText || 'Inspect attached image.' },
          ],
        });
      } else {
        out.push({
          role: m.role,
          content: combinedText,
        });
      }
    }

    flushPendingToolImages();
    if (useToolCacheControl && out.length >= 4) {
      const targetIdx = out.length - 2;
      const target = out[targetIdx];
      if (target && target.role !== 'tool' && typeof target.content === 'string' && target.content.length > 0) {
        out[targetIdx] = {
          ...target,
          content: [{ type: 'text', text: target.content, cache_control: { type: 'ephemeral' } }],
        };
      }
    }
    return out;
  };

  const isToolReasoningModel = isReasoningCapableModelKey(params.modelKey);
  const isToolReasoningDisabled = params.reasoningEffort === 'off';
  const normalizedToolEffort: 'low' | 'medium' | 'high' | 'xhigh' | undefined =
    params.reasoningEffort && params.reasoningEffort !== 'off'
      ? params.reasoningEffort
      : undefined;

  let toolReasoningOpt:
    | false
    | { enabled: false }
    | { effort: 'low' | 'medium' | 'high' | 'xhigh' } =
    params.providerSlug === 'openrouter' && isToolReasoningModel
      ? isToolReasoningDisabled
        ? { enabled: false }
        : normalizedToolEffort
          ? { effort: normalizedToolEffort }
          : { effort: 'medium' }
      : params.providerSlug === 'openai' &&
          /^(o1|o3|o4|gpt-5|gpt-6)/i.test(params.modelKey) &&
          normalizedToolEffort
        ? { effort: normalizedToolEffort }
        : false;

  let maxTokens = resolveReasoningMaxTokensFloor(
    Math.max(params.maxOutputTokens, isToolReasoningModel ? 2048 : 1024),
    params.reasoningEffort,
    isToolReasoningModel
  );

  let omitToolMaxTokens = false;
  let omitToolParallelFlag = false;
  let omitToolProviderRouting = false;
  let overrideToolModelKey: string | undefined;

  const sendReq = async (useNativeTools: boolean, tokenCap: number, stripImages = false) => {
    const effectiveModelKey =
      overrideToolModelKey ||
      (params.providerSlug === 'freemodel'
        ? mapModelKeyToFreeModel(params.modelKey)
        : params.providerSlug === 'openrouter'
          ? normalizeOpenRouterModelKey(params.modelKey)
          : params.modelKey);
    const effectiveTokenCap =
      params.providerSlug === 'freemodel' ? Math.max(16, tokenCap) : tokenCap;

    const body: Record<string, unknown> = {
      model: effectiveModelKey,
      messages: formatMessages(!useNativeTools, stripImages),
      stream: false,
    };
    const usesCompletionTokensParam =
      params.providerSlug === 'openai' && /^(o1|o3|o4|gpt-5|gpt-6)/i.test(effectiveModelKey);
    if (!omitToolMaxTokens) {
      if (usesCompletionTokensParam) {
        body.max_completion_tokens = effectiveTokenCap;
      } else {
        body.max_tokens = effectiveTokenCap;
      }
    }
    if (params.providerSlug === 'openrouter' && toolReasoningOpt) {
      body.reasoning = toolReasoningOpt;
    } else if (usesCompletionTokensParam && toolReasoningOpt && 'effort' in toolReasoningOpt) {
      body.reasoning_effort = toolReasoningOpt.effort;
    }
    if (useNativeTools && params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      body.tool_choice = 'auto';
      if (!omitToolParallelFlag && params.tools.length > 1) {
        body.parallel_tool_calls = true;
      }
    }
    if (params.providerSlug === 'openrouter') {
      body.usage = { include: true };
      if (
        !omitToolProviderRouting &&
        !isOpenRouterFreeTierModel(effectiveModelKey) &&
        (useNativeTools || Boolean(toolReasoningOpt && 'effort' in toolReasoningOpt))
      ) {
        body.provider = { require_parameters: true };
      }
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: params.signal,
    });
  };

  let useNativeTools = params.tools.length > 0;
  let stripImagesFallback = false;
  let response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);

  for (
    let retry = 0;
    retry < 4 &&
    !response.ok &&
    (response.status === 400 ||
      response.status === 422 ||
      (params.providerSlug === 'openrouter' && response.status === 404 && !omitToolProviderRouting) ||
      (params.providerSlug === 'freemodel' && response.status === 404));
    retry++
  ) {
    const errText = await response.text().catch(() => '');
    if (
      params.providerSlug === 'freemodel' &&
      FREEMODEL_BILLING_OR_AUTH_REGEX.test(errText)
    ) {
      console.error(`[AI Router] Agent ${params.providerSlug} HTTP ${response.status}:`, errText.slice(0, 400));
      throw new ProviderHttpError(
        parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'),
        response.status,
        errText
      );
    }
    if (
      !omitToolProviderRouting &&
      params.providerSlug === 'openrouter' &&
      /no endpoints found.*parameter|require_parameters|cannot handle.*parameter|unsupported parameter/i.test(
        errText
      )
    ) {
      omitToolProviderRouting = true;
      response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);
    } else if (
      toolReasoningOpt &&
      'effort' in toolReasoningOpt &&
      toolReasoningOpt.effort === 'xhigh' &&
      /xhigh|reasoning|effort/i.test(errText)
    ) {
      toolReasoningOpt = { effort: 'high' };
      response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);
    } else if (toolReasoningOpt && /reasoning/i.test(errText)) {
      toolReasoningOpt = false;
      response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);
    } else if (!omitToolParallelFlag && /parallel_tool_calls/i.test(errText)) {
      omitToolParallelFlag = true;
      response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);
    } else if (!stripImagesFallback && /image|vision|multimodal|image_url|media/i.test(errText)) {
      stripImagesFallback = true;
      response = await sendReq(useNativeTools, maxTokens, true);
    } else if (useNativeTools && /tool|function|choice|schema/i.test(errText)) {
      useNativeTools = false;
      response = await sendReq(false, maxTokens, stripImagesFallback);
    } else if (params.providerSlug === 'freemodel') {
      if (!omitToolMaxTokens && /max_tokens|max_completion_tokens|token/i.test(errText)) {
        omitToolMaxTokens = true;
        response = await sendReq(useNativeTools, maxTokens, stripImagesFallback);
      } else {
        overrideToolModelKey = 'gpt-6-luna';
        response = await sendReq(false, maxTokens, stripImagesFallback);
      }
    } else {
      const hasFallback = false;
      if (hasFallback) {
        console.warn(`[AI Router] Agent ${params.providerSlug} HTTP ${response.status}; switching to fallback provider.`);
      } else {
        console.error(`[AI Router] Agent ${params.providerSlug} HTTP ${response.status}:`, errText.slice(0, 400));
      }
      throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat'), response.status, errText);
    }
  }

  for (let creditRetry = 0; creditRetry < 3 && !response.ok && response.status === 402 && params.providerSlug === 'openrouter'; creditRetry++) {
    const errText = await response.text().catch(() => '');
    const affordable = parseOpenRouterAffordableTokens(errText);
    const hasOpenRouterBackup = false;
    if (affordable === null && hasOpenRouterBackup) {
      markOpenRouterKeyExhausted(apiKey);
      console.warn('[AI Router] Agent OpenRouter credits too low (HTTP 402); failing over to backup provider.');
      throw new ProviderHttpError(parseFriendlyProviderError(errText || 'HTTP 402', 'chat'), 402, errText);
    }
    const nextCap =
      affordable && affordable < maxTokens
        ? affordable
        : maxTokens > 384
        ? Math.max(384, Math.floor(maxTokens / 2))
        : null;
    if (nextCap && nextCap < maxTokens) {
      maxTokens = nextCap;
      response = await sendReq(useNativeTools, maxTokens);
    } else {
      markOpenRouterKeyExhausted(apiKey);
      console.error(`[AI Router] Agent ${params.providerSlug} HTTP 402:`, errText.slice(0, 400));
      throw new ProviderHttpError(parseFriendlyProviderError(errText || 'HTTP 402', 'chat'), 402, errText);
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const hasOpenRouterBackup = false;
    const isFallbackableOpenRouterStatus =
      response.status === 400 ||
      response.status === 401 ||
      response.status === 402 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 429 ||
      response.status >= 500;
    const isRecoverableFreeModelStatus =
      params.providerSlug === 'freemodel' &&
      (response.status === 401 ||
        response.status === 402 ||
        response.status === 403 ||
        response.status === 429);
    if (params.providerSlug === 'openrouter' && response.status === 402) {
      markOpenRouterKeyExhausted(apiKey);
    }
    if (hasOpenRouterBackup && isFallbackableOpenRouterStatus) {
      console.warn(`[AI Router] Agent ${params.providerSlug} HTTP ${response.status}; failing over to backup provider.`);
    } else if (isRecoverableFreeModelStatus) {
      console.warn(
        `[AI Router] Agent FreeModel HTTP ${response.status} on ${overrideToolModelKey || mapModelKeyToFreeModel(params.modelKey)}; checking backup key or free tier.`
      );
    } else {
      console.warn(
        `[AI Router] Agent ${params.providerSlug} HTTP ${response.status}:`,
        parseFriendlyProviderError(errText || `HTTP ${response.status}`, 'chat')
      );
    }
    throw new ProviderHttpError(
      parseFriendlyProviderError(errText || `Upstream error (${response.status})`, 'chat'),
      response.status,
      errText
    );
  }

  const data = await parseOpenAiJsonResponse<{
    choices?: Array<{
      message?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning_details?: unknown[];
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  }>(response);

  const msg = data.choices?.[0]?.message;
  const rawContent = extractTextFromChoiceContent(msg?.content).replace(
    /<think>[\s\S]*?<\/think>/gi,
    ''
  ).trim();
  const reasoningContent =
    typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
      ? msg.reasoning_content
      : undefined;
  const reasoningDetails =
    Array.isArray(msg?.reasoning_details) && msg.reasoning_details.length > 0
      ? msg.reasoning_details
      : undefined;
  const allowedToolNames = new Set<string>(params.tools.map((t) => t.name));
  const nativeCalls: ParsedAgentToolCall[] = (msg?.tool_calls || [])
    .map((tc, idx) => {
      const name = String(tc.function?.name || '').trim();
      if (!isRecognizedToolName(name, allowedToolNames)) return null;
      const parsedArgs = safeParseToolArgs(tc.function?.arguments);
      return {
        id: tc.id || `tc-${idx}-${Date.now()}`,
        name,
        arguments: parsedArgs.truncated ? { __truncatedJson: true } : parsedArgs.args,
      };
    })
    .filter((x): x is ParsedAgentToolCall => Boolean(x));

  const xmlParsed = parseXmlToolCallsFromText(rawContent, allowedToolNames);
  const toolCalls = nativeCalls.length > 0 ? nativeCalls : xmlParsed.toolCalls;
  const text = nativeCalls.length > 0 ? rawContent : xmlParsed.cleanText;

  const actualToolModelKey =
    overrideToolModelKey ||
    (params.providerSlug === 'freemodel'
      ? mapModelKeyToFreeModel(params.modelKey)
      : params.modelKey);

  return {
    text,
    toolCalls,
    ...(reasoningContent ? { reasoningContent } : {}),
    ...(reasoningDetails ? { reasoningDetails } : {}),
    inputTokens: data.usage?.prompt_tokens ?? estimateTokenCount(rawContent),
    outputTokens: data.usage?.completion_tokens ?? estimateTokenCount(text),
    providerCostUsd:
      typeof data.usage?.cost === 'number' && Number.isFinite(data.usage.cost)
        ? data.usage.cost
        : undefined,
    actualProviderSlug: params.providerSlug,
    actualModelKey: actualToolModelKey,
  };
}

async function completeAnthropicWithTools(
  params: ToolTurnParams,
  apiKey: string
): Promise<ToolTurnResult> {
  const endpoint = `${params.baseUrl.replace(/\/$/, '')}/messages`;
  const formattedMessages = params.messages.map((m) => {
    if (m.role === 'tool') {
      const resultBlocks: Array<Record<string, unknown>> = [{ type: 'text', text: m.content }];
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          resultBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.dataBase64,
            },
          });
        }
      }
      return {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: m.toolCallId,
            content: resultBlocks.length === 1 ? m.content : resultBlocks,
          },
        ],
      };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const tc of m.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      return { role: 'assistant', content: blocks };
    }
    const anthropicToolLimit = resolveAttachmentTextLimit(params.modelKey, params.maxContextTokens);
    const textAttachments = (m.attachments ?? [])
      .filter((a) => (a.kind === 'text' || (a.kind === 'pdf' && !a.dataBase64) || a.kind === 'audio') && a.textContent)
      .map((a) => `[Attached file: ${a.name}]\n${a.textContent?.slice(0, anthropicToolLimit)}`)
      .join('\n\n');
    const combinedText = [textAttachments, m.content].filter(Boolean).join('\n\n');
    const imageAttachments = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64);
    const pdfAttachments = (m.attachments ?? []).filter((a) => a.kind === 'pdf' && a.dataBase64);
    if (imageAttachments.length > 0 || pdfAttachments.length > 0) {
      return {
        role: m.role,
        content: [
          ...pdfAttachments.map((pdf) => ({
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: pdf.dataBase64,
            },
          })),
          ...imageAttachments.map((img) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.dataBase64,
            },
          })),
          { type: 'text', text: combinedText || 'Inspect attached document or image.' },
        ],
      };
    }
    return { role: m.role, content: combinedText };
  });

  const toolThinkingBudget = isAnthropicThinkingCapableModel(params.modelKey)
    ? resolveAnthropicThinkingBudget(params.reasoningEffort, params.thinkingBudgetTokens)
    : undefined;
  const resolvedToolMaxTokens = toolThinkingBudget
    ? Math.max(params.maxOutputTokens, toolThinkingBudget + 1024)
    : params.maxOutputTokens;
  const tunedAnthropicToolSys = enhanceSystemInstructionForModelFamily(
    params.systemInstruction,
    params.modelKey
  );

  const anthropicBody: Record<string, unknown> = {
    model: params.modelKey,
    system: tunedAnthropicToolSys
      ? [{ type: 'text', text: tunedAnthropicToolSys, cache_control: { type: 'ephemeral' } }]
      : tunedAnthropicToolSys,
    messages: formattedMessages,
    max_tokens: resolvedToolMaxTokens,
    ...(toolThinkingBudget
      ? { thinking: { type: 'enabled', budget_tokens: toolThinkingBudget } }
      : {}),
    ...(params.tools.length > 0
      ? {
          tools: params.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters,
          })),
        }
      : {}),
  };

  let resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(anthropicBody),
    signal: params.signal,
  });

  if (!resp.ok && resp.status === 400 && anthropicBody.thinking) {
    const errText = await resp.text().catch(() => '');
    if (/thinking|budget_tokens/i.test(errText)) {
      delete anthropicBody.thinking;
      anthropicBody.max_tokens = params.maxOutputTokens;
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(anthropicBody),
        signal: params.signal,
      });
    } else {
      console.error(`[AI Router] Agent Anthropic HTTP ${resp.status}:`, errText.slice(0, 400));
      throw new Error(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'));
    }
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error(`[AI Router] Agent Anthropic HTTP ${resp.status}:`, errText.slice(0, 400));
    throw new Error(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'));
  }

  const data = (await resp.json()) as {
    content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };

  const allowedToolNames = new Set<string>(params.tools.map((t) => t.name));
  const textParts: string[] = [];
  const toolCalls: ParsedAgentToolCall[] = [];
  for (const block of data.content || []) {
    if (block.type === 'text' && block.text) {
      textParts.push(block.text);
    } else if (block.type === 'tool_use' && block.name) {
      const name = String(block.name).trim();
      if (isRecognizedToolName(name, allowedToolNames)) {
        const parsedArgs = safeParseToolArgs(block.input);
        toolCalls.push({
          id: block.id || `tc-${toolCalls.length + 1}`,
          name,
          arguments: parsedArgs.args,
        });
      }
    }
  }

  const joined = textParts.join('\n').trim();
  return {
    text: joined,
    toolCalls,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? estimateTokenCount(joined),
    actualProviderSlug: 'anthropic',
    actualModelKey: params.modelKey,
  };
}

async function completeGeminiWithTools(params: ToolTurnParams): Promise<ToolTurnResult> {
  const ai = getGeminiClient();
  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

  for (const m of params.messages) {
    if (m.role === 'tool') {
      const toolParts: Array<Record<string, unknown>> = [
        {
          functionResponse: {
            name: m.name,
            response: { output: m.content },
          },
        },
      ];
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          toolParts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.dataBase64,
            },
          });
        }
        toolParts.push({
          text: `[Visual Browser Screenshots attached (${m.images.map((i) => i.label || i.mimeType).join('; ')}) — inspect carefully for UI/layout/console defects.]`,
        });
      }
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user') {
        prev.parts.push(...toolParts);
      } else {
        contents.push({ role: 'user', parts: toolParts });
      }
      continue;
    }

    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls) {
        const fcPart: Record<string, unknown> = {
          functionCall: { name: tc.name, args: tc.arguments },
        };
        if (tc.thoughtSignature) {
          fcPart.thoughtSignature = tc.thoughtSignature;
        }
        parts.push(fcPart);
      }
      contents.push({ role: 'model', parts });
      continue;
    }

    const gemToolLimit = resolveAttachmentTextLimit(params.modelKey, params.maxContextTokens);
    const parts: Array<Record<string, unknown>> = [];
    for (const att of m.attachments ?? []) {
      if (att.kind === 'image' && att.dataBase64) {
        parts.push({ inlineData: { mimeType: att.mimeType, data: att.dataBase64 } });
      } else if (att.kind === 'pdf' && att.dataBase64) {
        parts.push({ inlineData: { mimeType: 'application/pdf', data: att.dataBase64 } });
      } else if (att.kind === 'audio' && att.dataBase64) {
        parts.push({ inlineData: { mimeType: att.mimeType || 'audio/mpeg', data: att.dataBase64 } });
      } else if (att.textContent) {
        parts.push({ text: `[Attached file: ${att.name}]\n${att.textContent.slice(0, gemToolLimit)}` });
      }
    }
    if (m.content || parts.length === 0) {
      parts.push({ text: m.content });
    }
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    });
  }

  const functionDeclarations = params.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parametersJsonSchema: t.parameters,
  }));

  const primaryModel = normalizeDirectGeminiTextModel(params.modelKey);
  const candidateModels = [
    primaryModel,
    ...GEMINI_TEXT_FALLBACK_ORDER.filter((m) => m !== primaryModel),
  ];

  let lastErr: unknown;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelToTry = candidateModels[i];
    const isGemini4 = /^gemini-4-/i.test(modelToTry);
    const toolThinkingConfig = buildGeminiThinkingConfig(
      modelToTry,
      params.reasoningEffort,
      params.thinkingBudgetTokens,
      false
    );
    try {
      const response = await ai.models.generateContent({
        model: modelToTry,
        contents: contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config: {
          systemInstruction: enhanceSystemInstructionForModelFamily(
            params.systemInstruction,
            modelToTry
          ),
          ...(!isGemini4 && Number.isFinite(params.maxOutputTokens) && params.maxOutputTokens >= 1024
            ? { maxOutputTokens: Math.floor(params.maxOutputTokens) }
            : {}),
          ...(toolThinkingConfig ? { thinkingConfig: toolThinkingConfig } : {}),
          ...(functionDeclarations.length > 0
            ? { tools: [{ functionDeclarations }] }
            : {}),
        } as Parameters<typeof ai.models.generateContent>[0]['config'],
      });

      const rawText = response.text ?? '';
      const rawCandidateParts = (
        (response as { candidates?: Array<{ content?: { parts?: Array<{ functionCall?: { name?: string }; thoughtSignature?: string }> } }> }).candidates?.[0]?.content?.parts || []
      );
      const sigQueueByName = new Map<string, string[]>();
      for (const p of rawCandidateParts) {
        if (p?.functionCall?.name && p.thoughtSignature) {
          const list = sigQueueByName.get(p.functionCall.name) || [];
          list.push(p.thoughtSignature);
          sigQueueByName.set(p.functionCall.name, list);
        }
      }
      const fnCalls = (response.functionCalls || []) as Array<{
        name?: string;
        args?: Record<string, unknown>;
      }>;
      const allowedToolNames = new Set<string>(params.tools.map((t) => t.name));
      const toolCalls: ParsedAgentToolCall[] = fnCalls
        .map((fc, idx) => {
          const name = String(fc.name || '').trim();
          if (!isRecognizedToolName(name, allowedToolNames)) return null;
          const parsedArgs = safeParseToolArgs(fc.args);
          const thoughtSignature = sigQueueByName.get(name)?.shift();
          return {
            id: `gem-tc-${idx}-${Date.now()}`,
            name,
            arguments: parsedArgs.args,
            ...(thoughtSignature ? { thoughtSignature } : {}),
          };
        })
        .filter((x): x is ParsedAgentToolCall => Boolean(x));

      const xmlParsed = parseXmlToolCallsFromText(rawText, allowedToolNames);
      const finalCalls = toolCalls.length > 0 ? toolCalls : xmlParsed.toolCalls;
      return {
        text: toolCalls.length > 0 ? rawText : xmlParsed.cleanText,
        toolCalls: finalCalls,
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? estimateTokenCount(rawText),
        actualProviderSlug: 'google',
        actualModelKey: modelToTry,
      };
    } catch (err) {
      lastErr = err;
      if (params.signal.aborted) throw err;
      const raw = err instanceof Error ? err.message : String(err);
      const lowerRaw = raw.toLowerCase();
      const isInvalidApiKey = isGeminiAuthRejectionMessage(raw);
      if (isInvalidApiKey) {
        const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
        if (geminiKey) markGeminiKeyRejected(geminiKey);
      }
      const isRetryable =
        !isInvalidApiKey &&
        (raw.includes('429') ||
          raw.includes('RESOURCE_EXHAUSTED') ||
          raw.includes('503') ||
          raw.includes('UNAVAILABLE') ||
          raw.includes('404') ||
          raw.includes('NOT_FOUND') ||
          lowerRaw.includes('not found') ||
          lowerRaw.includes('is not supported') ||
          raw.includes('403') ||
          raw.includes('PERMISSION_DENIED'));
      if (!isRetryable || i === candidateModels.length - 1) {
        throw new Error(formatProviderError(err));
      }
    }
  }
  throw new Error(formatProviderError(lastErr));
}

async function completeFreeModelToolsWithFailover(
  params: ToolTurnParams
): Promise<ToolTurnResult> {
  return executeFreeModelKeyChain({
    modelKey: params.modelKey,
    signal: params.signal,
    logPrefix: '[AI Router] Agent',
    hasEmittedPartialOutput: () => false,
    runAttempt: (effectiveModelKey, candidateKey) =>
      completeOpenAiWithTools(
        {
          ...params,
          modelKey: effectiveModelKey,
          providerSlug: 'freemodel',
          baseUrl: params.baseUrl || FREEMODEL_BASE_URL,
          envKeyName: 'FREEMODEL_API_KEY',
        },
        candidateKey
      ),
  });
}

/**
 * Runs a single tool-capable model turn for the SostaAI Agentic Loop across OpenRouter, OpenAI,
 * Google Gemini, Anthropic, and compatible providers (with XML fallback for unsupported endpoints).
 */
export async function completeTurnWithTools(params: ToolTurnParams): Promise<ToolTurnResult> {
  if (params.providerSlug !== 'openrouter') {
    throw new Error('Only the OpenRouter API provider is enabled in this app.');
  }
  const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!apiKey) {
    console.error('[AI Router] Missing OPENROUTER_API_KEY for openrouter');
    throw new Error(
      parseFriendlyProviderError('OPENROUTER_API_KEY is not configured on the server.', 'chat')
    );
  }

  const isFreeModel = isOpenRouterFreeTierModel(params.modelKey);
  const candidateModels = isFreeModel
    ? [
        params.modelKey,
        ...OPENROUTER_FREE_FALLBACK_MODELS.filter(
          (m) => m.toLowerCase() !== params.modelKey.trim().toLowerCase()
        ),
      ]
    : [params.modelKey];

  let lastError: unknown;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelKey = candidateModels[i];
    const maxAttempts = i === 0 ? 2 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await completeOpenAiWithTools(
          {
            ...params,
            modelKey,
            providerSlug: 'openrouter',
            envKeyName: 'OPENROUTER_API_KEY',
            baseUrl: params.baseUrl || 'https://openrouter.ai/api/v1',
          },
          apiKey
        );
      } catch (err) {
        lastError = err;
        if (params.signal.aborted) {
          throw err;
        }
        const transient = isTransientOpenRouterError(err);
        if (attempt + 1 < maxAttempts && transient) {
          await sleep(600);
          continue;
        }
        if (
          isFreeModel &&
          i < candidateModels.length - 1 &&
          (transient ||
            (err instanceof ProviderHttpError &&
              (err.status === 400 || err.status === 403 || err.status === 404)))
        ) {
          console.info(
            `[AI Router] OpenRouter tool turn ${modelKey} temporarily unavailable; trying backup OpenRouter free model ${candidateModels[i + 1]}.`
          );
          break;
        }
        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI request failed.');
}

export interface StructuredJsonParams {
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  prompt: string;
  systemInstruction?: string;
  structuredOutput: StructuredOutputConfig;
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffortLevel;
  signal?: AbortSignal;
}

export interface StructuredJsonResult<T = Record<string, unknown>> {
  data: T;
  rawJson: string;
  inputTokens: number;
  outputTokens: number;
  actualProviderSlug: ProviderSlug;
  actualModelKey: string;
}

function extractJsonPayload<T>(rawText: string): { data: T; rawJson: string } {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as T;
  return { data: parsed, rawJson: cleaned };
}

/**
 * Generates schema-enforced structured JSON across Google Gemini (Interactions API response_format
 * with generateContent responseJsonSchema fallback), OpenAI/OpenRouter/FreeModel (response_format
 * json_schema with json_object fallback), and Anthropic Claude (forced tool_choice input_schema).
 */
export async function generateStructuredJson<T = Record<string, unknown>>(
  params: StructuredJsonParams
): Promise<StructuredJsonResult<T>> {
  const maxOutputTokens = Math.max(256, Math.floor(params.maxOutputTokens ?? 4096));
  const systemInstruction =
    params.systemInstruction ||
    'Return strictly valid JSON matching the requested schema with no markdown or extra commentary.';
  const schemaName =
    params.structuredOutput.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'structured_output';

  // 1. Direct Google Gemini (Interactions API response_format -> generateContent responseJsonSchema fallback)
  if (params.providerSlug === 'google') {
    const ai = getGeminiClient();
    const modelKey = normalizeDirectGeminiTextModel(params.modelKey);
    try {
      const interaction = (await ai.interactions.create(
        {
          model: modelKey,
          input: params.prompt,
          system_instruction: systemInstruction,
          store: false,
          ...(params.reasoningEffort && params.reasoningEffort !== 'off'
            ? {
                generation_config: {
                  thinking_level:
                    params.reasoningEffort === 'xhigh' &&
                    (modelKey === 'gemini-4-hydrogen' || modelKey === 'gemini-4-neon')
                      ? 'xhigh'
                      : params.reasoningEffort === 'xhigh'
                        ? 'high'
                        : params.reasoningEffort,
                },
              }
            : params.reasoningEffort === 'off'
              ? { generation_config: { thinking_level: 'minimal' } }
              : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: params.structuredOutput.schema,
          },
        } as unknown as Parameters<typeof ai.interactions.create>[0],
        { signal: params.signal }
      )) as unknown as {
        output_text?: string;
        usage?: { total_input_tokens?: number; total_output_tokens?: number };
      };
      if (interaction.output_text?.trim()) {
        const { data, rawJson } = extractJsonPayload<T>(interaction.output_text);
        return {
          data,
          rawJson,
          inputTokens:
            interaction.usage?.total_input_tokens ?? estimateTokenCount(systemInstruction + params.prompt),
          outputTokens: interaction.usage?.total_output_tokens ?? estimateTokenCount(rawJson),
          actualProviderSlug: 'google',
          actualModelKey: modelKey,
        };
      }
    } catch {
      // Fall through to models.generateContent with responseMimeType + responseJsonSchema
    }

    const thinkingConfig = buildGeminiThinkingConfig(modelKey, params.reasoningEffort);
    const response = await ai.models.generateContent({
      model: modelKey,
      contents: params.prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseJsonSchema: params.structuredOutput.schema,
        ...(thinkingConfig ? { thinkingConfig } : {}),
      } as Parameters<typeof ai.models.generateContent>[0]['config'],
    });
    const rawText = response.text ?? '';
    const { data, rawJson } = extractJsonPayload<T>(rawText);
    return {
      data,
      rawJson,
      inputTokens:
        response.usageMetadata?.promptTokenCount ?? estimateTokenCount(systemInstruction + params.prompt),
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? estimateTokenCount(rawJson),
      actualProviderSlug: 'google',
      actualModelKey: modelKey,
    };
  }

  // 2. Direct Anthropic Claude (forced tool_choice with input_schema guarantees schema-valid JSON)
  if (params.providerSlug === 'anthropic') {
    const apiKey = resolveProviderApiKey(params.envKeyName || 'ANTHROPIC_API_KEY');
    if (!apiKey) {
      throw new Error(parseFriendlyProviderError('ANTHROPIC_API_KEY is not configured on the server.', 'chat'));
    }
    const endpoint = `${params.baseUrl.replace(/\/$/, '')}/messages`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: params.modelKey,
        system: systemInstruction,
        max_tokens: maxOutputTokens,
        messages: [{ role: 'user', content: params.prompt }],
        tools: [
          {
            name: schemaName,
            description:
              params.structuredOutput.description ||
              'Return the structured JSON result strictly matching this schema.',
            input_schema: params.structuredOutput.schema,
          },
        ],
        tool_choice: { type: 'tool', name: schemaName },
      }),
      signal: params.signal,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'), resp.status, errText);
    }
    const json = (await resp.json()) as {
      content?: Array<{ type?: string; name?: string; input?: unknown; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const toolBlock = (json.content || []).find((b) => b.type === 'tool_use' && b.input !== undefined);
    if (toolBlock && toolBlock.input !== undefined) {
      const rawJson = JSON.stringify(toolBlock.input);
      return {
        data: toolBlock.input as T,
        rawJson,
        inputTokens: json.usage?.input_tokens ?? estimateTokenCount(systemInstruction + params.prompt),
        outputTokens: json.usage?.output_tokens ?? estimateTokenCount(rawJson),
        actualProviderSlug: 'anthropic',
        actualModelKey: params.modelKey,
      };
    }
    const textBlock = (json.content || []).find((b) => b.type === 'text' && b.text);
    const { data, rawJson } = extractJsonPayload<T>(textBlock?.text || '{}');
    return {
      data,
      rawJson,
      inputTokens: json.usage?.input_tokens ?? estimateTokenCount(systemInstruction + params.prompt),
      outputTokens: json.usage?.output_tokens ?? estimateTokenCount(rawJson),
      actualProviderSlug: 'anthropic',
      actualModelKey: params.modelKey,
    };
  }

  // 3. OpenAI, OpenRouter, FreeModel, or OpenAI-compatible provider (response_format json_schema -> json_object fallback)
  const apiKey = resolveProviderApiKey(params.envKeyName);
  if (!apiKey) {
    throw new Error(parseFriendlyProviderError(`${params.envKeyName} is not configured on the server.`, 'chat'));
  }
  const endpoint = `${normalizeProviderBaseUrl(params.baseUrl, params.providerSlug)}/chat/completions`;
  const effectiveModelKey =
    params.providerSlug === 'freemodel'
      ? mapModelKeyToFreeModel(params.modelKey)
      : params.providerSlug === 'openrouter'
        ? normalizeOpenRouterModelKey(params.modelKey)
        : params.modelKey;
  const usesCompletionTokens =
    params.providerSlug === 'openai' && /^(o1|o3|o4|gpt-5|gpt-6)/i.test(effectiveModelKey);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (params.providerSlug === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'SostaAI';
  }

  const sendStructuredOpenAi = async (mode: 'json_schema' | 'json_object') => {
    const body: Record<string, unknown> = {
      model: effectiveModelKey,
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            mode === 'json_object'
              ? `${systemInstruction}\n\nRespond ONLY with valid JSON matching this schema:\n${JSON.stringify(params.structuredOutput.schema)}`
              : systemInstruction,
        },
        { role: 'user', content: params.prompt },
      ],
      response_format:
        mode === 'json_schema'
          ? {
              type: 'json_schema',
              json_schema: {
                name: schemaName,
                ...(params.structuredOutput.description
                  ? { description: params.structuredOutput.description }
                  : {}),
                schema: params.structuredOutput.schema,
                strict: params.structuredOutput.strict ?? true,
              },
            }
          : { type: 'json_object' },
    };
    if (usesCompletionTokens) {
      body.max_completion_tokens = maxOutputTokens;
      if (params.reasoningEffort && params.reasoningEffort !== 'off') {
        body.reasoning_effort =
          params.reasoningEffort === 'xhigh' ? 'high' : params.reasoningEffort;
      }
    } else {
      body.max_tokens = maxOutputTokens;
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: params.signal,
    });
  };

  let resp = await sendStructuredOpenAi('json_schema');
  if (!resp.ok && (resp.status === 400 || resp.status === 422)) {
    const errText = await resp.text().catch(() => '');
    if (/json_schema|response_format|schema/i.test(errText)) {
      resp = await sendStructuredOpenAi('json_object');
    } else {
      throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'), resp.status, errText);
    }
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new ProviderHttpError(parseFriendlyProviderError(errText || `HTTP ${resp.status}`, 'chat'), resp.status, errText);
  }

  const payload = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const rawText = extractTextFromChoiceContent(payload.choices?.[0]?.message?.content);
  const { data, rawJson } = extractJsonPayload<T>(rawText);
  return {
    data,
    rawJson,
    inputTokens: payload.usage?.prompt_tokens ?? estimateTokenCount(systemInstruction + params.prompt),
    outputTokens: payload.usage?.completion_tokens ?? estimateTokenCount(rawJson),
    actualProviderSlug: params.providerSlug,
    actualModelKey: effectiveModelKey,
  };
}

/**
 * Automatically compacts long conversation histories into a concise summary prefix
 * while preserving the most recent turns verbatim, preventing context-window overflows.
 */
export function compactMessagesIfNeeded(
  messages: RouterMessage[],
  maxContextTokens: number
): { messages: RouterMessage[]; wasCompacted: boolean; summaryBlock?: string } {
  const budget = Math.max(24000, Math.floor(maxContextTokens * 0.82));
  const totalTokens = messages.reduce((sum, m) => sum + estimateTokenCount(m.content || ''), 0);
  if (messages.length <= 60 && totalTokens <= budget) {
    return { messages, wasCompacted: false };
  }

  const keepRecent = Math.min(30, Math.max(16, Math.floor(messages.length / 2)));
  const older = messages.slice(0, Math.max(0, messages.length - keepRecent));
  const recent = messages.slice(Math.max(0, messages.length - keepRecent));
  if (older.length === 0) {
    return { messages, wasCompacted: false };
  }

  const formatLine = (m: RouterMessage, maxChars: number) => {
    const clean = (m.content || '').replace(/\s+/g, ' ').trim();
    const snippet = clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean;
    return `- [${m.role}]: ${snippet}`;
  };

  const anchorLines = older.length > 2 ? older.slice(0, 2).map((m) => formatLine(m, 1200)) : [];
  const middleMessages = older.length > 2 ? older.slice(2) : older;
  const middleLines = middleMessages.slice(-60).map((m) => formatLine(m, 900));

  // Extract durable technical anchors (file paths & URLs) from older turns so long coding/research
  // sessions keep track of referenced modules and sources after compaction.
  const olderBlob = older.map((m) => m.content || '').join('\n');
  const filePaths = Array.from(
    new Set(
      (olderBlob.match(/\b(?:app|src|server|shared|components|lib|pages)\/[a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8}\b/g) || [])
    )
  ).slice(0, 20);
  const refUrls = Array.from(
    new Set((olderBlob.match(/https?:\/\/[^\s)>"'\]]{10,120}/g) || []))
  ).slice(0, 10);

  const combinedLines =
    anchorLines.length > 0
      ? [
          'Original conversation start:',
          ...anchorLines,
          ...(filePaths.length > 0 ? [`Key files referenced: ${filePaths.join(', ')}`] : []),
          ...(refUrls.length > 0 ? [`Key URLs referenced: ${refUrls.join(', ')}`] : []),
          ...(middleLines.length > 0 ? ['Earlier turns:', ...middleLines] : []),
        ]
      : [
          ...(filePaths.length > 0 ? [`Key files referenced: ${filePaths.join(', ')}`] : []),
          ...(refUrls.length > 0 ? [`Key URLs referenced: ${refUrls.join(', ')}`] : []),
          ...middleLines,
        ];

  const summaryBlock = `[Compacted earlier conversation memory (${older.length} earlier messages preserved)]\n${combinedLines.join('\n')}`;
  return {
    messages: [{ role: 'system', content: summaryBlock }, ...recent],
    wasCompacted: true,
    summaryBlock,
  };
}




