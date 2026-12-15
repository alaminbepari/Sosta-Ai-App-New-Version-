import type {
  AIModelRecord,
  BillingCycle,
  PromoCampaignConfig,
  SubscriptionPlanRecord,
} from './types';

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  // Standard BPE heuristic (~4 chars per token, minimum 1 for non-empty text)
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

export function calculateRequestCredits(params: {
  creditCostBase: number;
  creditCostPer1kTokens: number;
  inputTokens: number;
  outputTokens: number;
}): number {
  const safeInput = Math.max(0, params.inputTokens);
  const safeOutput = Math.max(0, params.outputTokens);
  const totalTokens = safeInput + safeOutput;
  const variableCost = (totalTokens / 1000) * Math.max(0, params.creditCostPer1kTokens);
  const total = Math.max(0, params.creditCostBase) + variableCost;
  return Math.max(1, Math.ceil(total));
}

export const CREDITS_PER_USD = 500_000;
export const DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT = 60;
export const MEDIA_RETAIL_MULTIPLIER = 1.5;

export function clampProfitMarginPercent(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT;
  return Math.max(0, Math.min(85, Math.round(num * 10) / 10));
}

/**
 * Converts a target gross profit margin percentage (e.g. 60% -> 2.5x)
 * into a retail price multiplier over the underlying OpenRouter USD cost.
 * At 60% margin: user pays $10.00 -> OpenRouter API cost is $4.00 -> owner keeps $6.00 (60%).
 */
export function getRetailMultiplierForMargin(profitMarginPercent: number): number {
  const safeMargin = clampProfitMarginPercent(profitMarginPercent);
  return Number((1 / (1 - safeMargin / 100)).toFixed(4));
}

/**
 * Calculates user credits directly from real OpenRouter USD cost + owner profit margin.
 * 500,000 credits = $1.00 retail value (1 credit = $0.000002).
 */
export function calculateOpenRouterCredits(params: {
  actualCostUsd?: number | null;
  providerInputCostPer1m: number;
  providerOutputCostPer1m: number;
  inputTokens: number;
  outputTokens: number;
  profitMarginPercent?: number;
  retailMultiplierOverride?: number;
  fallbackUnitCostUsd?: number;
}): {
  providerCostUsd: number;
  retailUsd: number;
  profitUsd: number;
  creditsUsed: number;
  retailMultiplier: number;
} {
  const tokenCostUsd = estimateProviderCostUsd({
    providerInputCostPer1m: params.providerInputCostPer1m,
    providerOutputCostPer1m: params.providerOutputCostPer1m,
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
  });

  const explicitActual =
    typeof params.actualCostUsd === 'number' &&
    Number.isFinite(params.actualCostUsd) &&
    params.actualCostUsd > 0
      ? Number(params.actualCostUsd.toFixed(6))
      : null;

  const fallbackUnit =
    typeof params.fallbackUnitCostUsd === 'number' &&
    Number.isFinite(params.fallbackUnitCostUsd) &&
    params.fallbackUnitCostUsd > 0
      ? Number(params.fallbackUnitCostUsd.toFixed(6))
      : 0;

  const providerCostUsd = explicitActual ?? (tokenCostUsd > 0 ? tokenCostUsd : fallbackUnit);
  const retailMultiplier =
    typeof params.retailMultiplierOverride === 'number' &&
    Number.isFinite(params.retailMultiplierOverride) &&
    params.retailMultiplierOverride >= 1
      ? Number(params.retailMultiplierOverride.toFixed(4))
      : getRetailMultiplierForMargin(
          params.profitMarginPercent ?? DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT
        );
  const retailUsd = Number((providerCostUsd * retailMultiplier).toFixed(6));
  const profitUsd = Number(Math.max(0, retailUsd - providerCostUsd).toFixed(6));
  const creditsUsed = Math.max(1, Math.ceil(retailUsd * CREDITS_PER_USD));

  return {
    providerCostUsd,
    retailUsd,
    profitUsd,
    creditsUsed,
    retailMultiplier,
  };
}

/**
 * Returns true when an OpenRouter model supports explicit ephemeral prompt cache_control breakpoints
 * (Anthropic Claude & Google Gemini families save up to 75%-90% on cached input prompt tokens).
 */
export function shouldUseOpenRouterCacheControl(modelKey: string): boolean {
  const normalized = (modelKey || '').trim().toLowerCase();
  return normalized.startsWith('anthropic/') || normalized.startsWith('google/');
}

export interface TrimmableMessageAttachment {
  kind: string;
  name: string;
  textContent?: string;
  dataBase64?: string;
}

export interface TrimmableHistoryMessage<
  TAttachment extends TrimmableMessageAttachment = TrimmableMessageAttachment,
> {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: TAttachment[];
}

/**
 * Trims conversation history to prevent quadratic input-token bloat on multi-turn chats:
 * - Caps sliding window to the most recent `maxMessages` (default 8)
 * - Leaves the most recent `preserveRecentCount` (default 2) messages & attachments completely intact
 * - Condenses older long messages and older text attachments, and strips older inline base64 images
 */
export function trimConversationHistoryForCost<
  TAttachment extends TrimmableMessageAttachment,
  TMessage extends TrimmableHistoryMessage<TAttachment>,
>(
  messages: TMessage[],
  options?: {
    maxMessages?: number;
    maxOlderMessageChars?: number;
    maxOlderAttachmentChars?: number;
    preserveRecentCount?: number;
  }
): TMessage[] {
  const maxMessages = Math.max(1, Math.floor(options?.maxMessages ?? 8));
  const maxOlderMessageChars = Math.max(200, Math.floor(options?.maxOlderMessageChars ?? 1200));
  const maxOlderAttachmentChars = Math.max(200, Math.floor(options?.maxOlderAttachmentChars ?? 1500));
  const preserveRecentCount = Math.max(1, Math.floor(options?.preserveRecentCount ?? 2));

  const windowed = messages.slice(-maxMessages);
  const recentStartIndex = Math.max(0, windowed.length - preserveRecentCount);

  return windowed.map((msg, idx) => {
    if (idx >= recentStartIndex) {
      return msg;
    }

    let content = msg.content;
    if (content.length > maxOlderMessageChars) {
      const headChars = Math.floor(maxOlderMessageChars * 0.7);
      const tailChars = Math.max(80, maxOlderMessageChars - headChars);
      content = `${content.slice(0, headChars).trimEnd()}\n... [earlier context condensed] ...\n${content
        .slice(-tailChars)
        .trimStart()}`;
    }

    const attachments = msg.attachments
      ? msg.attachments
          .filter((a) => a.kind !== 'image')
          .map((a) => {
            if (a.kind === 'text' && a.textContent && a.textContent.length > maxOlderAttachmentChars) {
              return {
                ...a,
                textContent: `${a.textContent.slice(0, maxOlderAttachmentChars).trimEnd()}\n... [file excerpt truncated]`,
              };
            }
            return a;
          })
      : msg.attachments;

    return {
      ...msg,
      content,
      ...(msg.attachments !== undefined ? { attachments } : {}),
    };
  });
}

export function formatCompactTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 1_000_000) {
    return `${Number((safe / 1_000_000).toFixed(1))}M`;
  }
  if (safe >= 1_000) {
    return `${Number((safe / 1_000).toFixed(1))}k`;
  }
  return safe.toLocaleString();
}

export function formatPostOutputUsageLabel(params: {
  creditsUsed?: number;
  inputTokens?: number;
  outputTokens?: number;
}): { compact: string; tooltip: string } | null {
  const inTok = Math.max(0, Math.round(Number(params.inputTokens) || 0));
  const outTok = Math.max(0, Math.round(Number(params.outputTokens) || 0));
  const totalTok = inTok + outTok;

  if (totalTok <= 0) return null;

  return {
    compact: `${formatCompactTokenCount(totalTok)} tok`,
    tooltip: `Tokens: ${totalTok.toLocaleString()} (${inTok.toLocaleString()} in / ${outTok.toLocaleString()} out)`,
  };
}

export function estimateProviderCostUsd(params: {
  providerInputCostPer1m: number;
  providerOutputCostPer1m: number;
  inputTokens: number;
  outputTokens: number;
}): number {
  const inCost = (Math.max(0, params.inputTokens) / 1_000_000) * Math.max(0, params.providerInputCostPer1m);
  const outCost = (Math.max(0, params.outputTokens) / 1_000_000) * Math.max(0, params.providerOutputCostPer1m);
  return Number((inCost + outCost).toFixed(6));
}

export function canAccessModel(
  plan: Pick<SubscriptionPlanRecord, 'allowedModelIds' | 'tierLevel' | 'isActive'>,
  model: Pick<AIModelRecord, 'id' | 'minPlanTier' | 'isActive'>
): { allowed: boolean; reason?: string } {
  if (!model.isActive) {
    return { allowed: false, reason: 'This model is currently disabled by the administrator.' };
  }
  if (!plan.isActive) {
    return { allowed: false, reason: 'Your current subscription plan is inactive.' };
  }
  const explicitlyAllowed =
    plan.allowedModelIds.includes('*') || plan.allowedModelIds.includes(model.id);
  const tierAllowed = plan.tierLevel >= model.minPlanTier;

  if (!explicitlyAllowed && !tierAllowed) {
    return {
      allowed: false,
      reason: 'Upgrade your subscription plan to unlock this AI model.',
    };
  }
  return { allowed: true };
}

export function validateCreditBalance(balance: number, requiredCredits: number): {
  sufficient: boolean;
  deficit: number;
} {
  const safeReq = Math.max(0, Math.ceil(requiredCredits));
  if (balance < safeReq) {
    return { sufficient: false, deficit: safeReq - balance };
  }
  return { sufficient: true, deficit: 0 };
}

export function isPremiumSubscription(
  user: { planSlug?: string | null; planName?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  const slug = (user.planSlug || '').trim().toLowerCase();
  const name = (user.planName || '').trim().toLowerCase();
  if (!slug && !name) return false;
  return slug !== 'free' && name !== 'free';
}

export function shouldResetBillingCycle(cycleRenewsAtIso: string, now: Date = new Date()): boolean {
  const renewTime = Date.parse(cycleRenewsAtIso);
  if (Number.isNaN(renewTime)) return false;
  return now.getTime() >= renewTime;
}

export function getNextCycleDate(billingCycle: BillingCycle, from: Date = new Date()): string {
  const next = new Date(from.getTime());
  if (billingCycle === 'yearly') {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else {
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return next.toISOString();
}

export function isChatCapableModel(
  model: Pick<AIModelRecord, 'capabilities'>
): boolean {
  if (!Array.isArray(model.capabilities) || model.capabilities.length === 0) return true;
  return !model.capabilities.every((c) => c === 'image' || c === 'video');
}

export function validateAttachmentLimits(
  attachments: Array<{ sizeBytes: number; mimeType: string }>,
  maxFileSizeMb: number
): { valid: boolean; error?: string } {
  const allowedMimePrefixes = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/webm',
    'audio/ogg',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/aac',
    'audio/flac',
    'text/',
    'application/json',
    'application/pdf',
    'application/xml',
    'application/javascript',
    'application/typescript',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ];
  const maxBytes = Math.max(1, maxFileSizeMb) * 1024 * 1024;
  if (attachments.length > 5) {
    return { valid: false, error: 'You can attach up to 5 files per message.' };
  }
  for (const file of attachments) {
    if (file.sizeBytes > maxBytes) {
      return {
        valid: false,
        error: `Attachment exceeds your plan's ${maxFileSizeMb} MB file size limit.`,
      };
    }
    const allowed = allowedMimePrefixes.some((prefix) => file.mimeType.startsWith(prefix));
    if (!allowed) {
      return {
        valid: false,
        error: `Unsupported file type (${file.mimeType}). Upload images, audio, text, code, JSON, CSV, PDF, or Word (.docx) files.`,
      };
    }
  }
  return { valid: true };
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateRegistrationInput(input: {
  name: string;
  email: string;
  password: string;
}): { valid: boolean; error?: string } {
  const trimmedName = input.name.trim();
  const trimmedEmail = input.email.trim().toLowerCase();
  if (trimmedName.length < 2 || trimmedName.length > 80) {
    return { valid: false, error: 'Full name must be between 2 and 80 characters.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (input.password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  return { valid: true };
}

export const GUEST_FREE_CHAT_LIMIT = 5;

export function evaluateGuestChatQuota(
  usedCount: number,
  limit: number = GUEST_FREE_CHAT_LIMIT
): {
  allowed: boolean;
  used: number;
  remaining: number;
  limit: number;
} {
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeUsed = Math.max(0, Math.floor(usedCount));
  const remaining = Math.max(0, safeLimit - safeUsed);
  return {
    allowed: safeUsed < safeLimit,
    used: safeUsed,
    remaining,
    limit: safeLimit,
  };
}

export function normalizePhoneNumber(rawPhone: string): string {
  const trimmed = rawPhone.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : `+${digits}`;
}

export function validatePhoneInput(rawPhone: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizePhoneNumber(rawPhone);
  const digitCount = normalized.replace(/\D/g, '').length;
  if (digitCount < 7 || digitCount > 15) {
    return {
      valid: false,
      normalized,
      error: 'Please enter a valid phone number with country code (7 to 15 digits).',
    };
  }
  return { valid: true, normalized };
}

export const ADMIN_PORTAL_PATH = '/zelora-admin';

export function isAdminPortalPath(pathname: string): boolean {
  const normalized = pathname.trim().replace(/\/+$/, '') || '/';
  return normalized === ADMIN_PORTAL_PATH;
}

export function validateStrongAdminPassword(password: string): {
  valid: boolean;
  error?: string;
} {
  if (password.length < 12 || password.length > 128) {
    return {
      valid: false,
      error: 'Administrator password must be between 12 and 128 characters long.',
    };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: 'Administrator password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: 'Administrator password must include at least one lowercase letter.' };
  }
  if (!/\d/.test(password)) {
    return { valid: false, error: 'Administrator password must include at least one number.' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return {
      valid: false,
      error: 'Administrator password must include at least one special character (e.g. !@#$%^&*).',
    };
  }
  return { valid: true };
}

export function normalizeAdminPortalPath(rawPath: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = rawPath.trim().replace(/\/+$/, '');
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (!/^\/[a-z0-9][a-z0-9_-]{3,47}$/i.test(withSlash)) {
    return {
      valid: false,
      normalized: ADMIN_PORTAL_PATH,
      error: 'Admin portal path must be 4–48 characters using letters, numbers, hyphens, or underscores (e.g. /portal-ops-92).',
    };
  }
  const lower = withSlash.toLowerCase();
  const reserved = new Set(['/api', '/assets', '/login', '/register', '/auth', '/admin-api', '/public']);
  if (reserved.has(lower) || lower.startsWith('/api/')) {
    return {
      valid: false,
      normalized: ADMIN_PORTAL_PATH,
      error: 'That URL path is reserved by the application. Please choose a unique secret path.',
    };
  }
  return { valid: true, normalized: lower };
}

export const STANDARD_IMAGE_ASPECT_RATIOS = ['1:1', '16:9', '4:3', '3:4', '9:16'] as const;
export const EXTENDED_IMAGE_ASPECT_RATIOS = [
  '1:1',
  '16:9',
  '4:3',
  '3:4',
  '9:16',
  '4:1',
  '1:4',
  '8:1',
  '1:8',
] as const;
export const IMAGE_RESOLUTIONS = ['1K', '2K', '4K'] as const;

export interface ImageModelCapabilities {
  aspectRatios: readonly ('1:1' | '16:9' | '4:3' | '3:4' | '9:16' | '1:4' | '1:8' | '4:1' | '8:1')[];
  supportsImageSize: boolean;
  resolutions: readonly ('1K' | '2K' | '4K')[];
  supportsGoogleSearch: boolean;
  supportsImageSearch: boolean;
  supportsImageEditing: boolean;
}

export function getImageModelCapabilities(modelKey: string): ImageModelCapabilities {
  if (
    modelKey === 'gemini-nano-banana-2.1' ||
    modelKey === 'google/gemini-nano-banana-2.1' ||
    modelKey === 'google/gemini-3.1-flash-image'
  ) {
    return {
      aspectRatios: EXTENDED_IMAGE_ASPECT_RATIOS,
      supportsImageSize: true,
      resolutions: IMAGE_RESOLUTIONS,
      supportsGoogleSearch: modelKey === 'gemini-nano-banana-2.1',
      supportsImageSearch: modelKey === 'gemini-nano-banana-2.1',
      supportsImageEditing: true,
    };
  }
  if (modelKey === 'gemini-3-pro-image' || modelKey === 'google/gemini-3-pro-image') {
    return {
      aspectRatios: EXTENDED_IMAGE_ASPECT_RATIOS,
      supportsImageSize: true,
      resolutions: IMAGE_RESOLUTIONS,
      supportsGoogleSearch: modelKey === 'gemini-3-pro-image',
      supportsImageSearch: false,
      supportsImageEditing: true,
    };
  }
  return {
    aspectRatios: STANDARD_IMAGE_ASPECT_RATIOS,
    supportsImageSize: false,
    resolutions: ['1K'],
    supportsGoogleSearch: false,
    supportsImageSearch: false,
    supportsImageEditing: true,
  };
}

export function extractOpenRouterImageUrl(payload: unknown): {
  imageUrl: string | null;
  revisedPrompt?: string;
} {
  if (!payload || typeof payload !== 'object') return { imageUrl: null };
  const p = payload as {
    choices?: Array<{
      message?: {
        content?:
          | string
          | Array<{
              type?: string;
              text?: string;
              image_url?: { url?: string } | string;
              inline_data?: { mime_type?: string; data?: string };
            }>;
        images?: Array<{
          type?: string;
          image_url?: { url?: string } | string;
          url?: string;
          b64_json?: string;
        }>;
      };
    }>;
    data?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>;
  };

  // Format 1: OpenRouter chat completions `message.images[]`
  const msg = p.choices?.[0]?.message;
  let revisedPrompt: string | undefined;
  if (typeof msg?.content === 'string' && msg.content.trim()) {
    revisedPrompt = msg.content.trim();
  }

  if (Array.isArray(msg?.images)) {
    for (const img of msg.images) {
      if (typeof img.image_url === 'string' && img.image_url) {
        return { imageUrl: img.image_url, revisedPrompt };
      }
      if (img.image_url && typeof img.image_url === 'object' && img.image_url.url) {
        return { imageUrl: img.image_url.url, revisedPrompt };
      }
      if (img.url) {
        return { imageUrl: img.url, revisedPrompt };
      }
      if (img.b64_json) {
        return { imageUrl: `data:image/png;base64,${img.b64_json}`, revisedPrompt };
      }
    }
  }

  // Format 2: Multipart `message.content[]`
  if (Array.isArray(msg?.content)) {
    const textParts: string[] = [];
    let foundUrl: string | null = null;
    for (const part of msg.content) {
      if (part.text) textParts.push(part.text);
      if (!foundUrl) {
        if (typeof part.image_url === 'string' && part.image_url) {
          foundUrl = part.image_url;
        } else if (part.image_url && typeof part.image_url === 'object' && part.image_url.url) {
          foundUrl = part.image_url.url;
        } else if (part.inline_data?.data) {
          const mime = part.inline_data.mime_type || 'image/png';
          foundUrl = `data:${mime};base64,${part.inline_data.data}`;
        }
      }
    }
    if (foundUrl) {
      return {
        imageUrl: foundUrl,
        revisedPrompt: textParts.join('\n').trim() || undefined,
      };
    }
  }

  // Format 3: OpenAI `/images/generations` style `data[]`
  const firstData = p.data?.[0];
  if (firstData?.b64_json) {
    return {
      imageUrl: `data:image/png;base64,${firstData.b64_json}`,
      revisedPrompt: firstData.revised_prompt,
    };
  }
  if (firstData?.url) {
    return {
      imageUrl: firstData.url,
      revisedPrompt: firstData.revised_prompt,
    };
  }

  return { imageUrl: null, revisedPrompt };
}

export function normalizeImageGenerationParams(
  modelKey: string,
  aspectRatio: string,
  imageSize?: string
): {
  aspectRatio: '1:1' | '16:9' | '4:3' | '3:4' | '9:16' | '1:4' | '1:8' | '4:1' | '8:1';
  imageSize?: '1K' | '2K' | '4K';
} {
  const caps = getImageModelCapabilities(modelKey);
  const validRatio = (caps.aspectRatios as readonly string[]).includes(aspectRatio)
    ? (aspectRatio as '1:1' | '16:9' | '4:3' | '3:4' | '9:16' | '1:4' | '1:8' | '4:1' | '8:1')
    : '1:1';
  if (!caps.supportsImageSize) {
    return { aspectRatio: validRatio };
  }
  const validSize =
    imageSize && (caps.resolutions as readonly string[]).includes(imageSize)
      ? (imageSize as '1K' | '2K' | '4K')
      : '1K';
  return { aspectRatio: validRatio, imageSize: validSize };
}

export const DEFAULT_OPENROUTER_CHAT_MAX_TOKENS = 2048;

export function resolveEffectiveOpenRouterMaxTokens(
  requestedMaxTokens: number,
  cap: number = DEFAULT_OPENROUTER_CHAT_MAX_TOKENS
): number {
  const safeCap = Math.max(256, Math.floor(cap));
  if (!Number.isFinite(requestedMaxTokens) || requestedMaxTokens <= 0) {
    return safeCap;
  }
  return Math.max(256, Math.min(Math.floor(requestedMaxTokens), safeCap));
}

export function parseOpenRouterAffordableTokens(rawInput: unknown): number | null {
  const raw = rawInput instanceof Error ? rawInput.message : String(rawInput ?? '');
  let extracted = raw;
  try {
    const outer = JSON.parse(raw) as { error?: { message?: string } };
    if (outer.error?.message) {
      extracted = outer.error.message;
    }
  } catch {
    // Raw string
  }
  const match = extracted.match(/can only afford\s+(\d[\d,]*)/i);
  if (!match) return null;
  const affordable = Number.parseInt(match[1].replace(/,/g, ''), 10);
  if (!Number.isFinite(affordable) || affordable < 160) {
    return null;
  }
  // Leave a small safety margin so tokenizer/pricing drift does not trigger a second 402
  const safeBudget = Math.min(affordable - 32, Math.floor(affordable * 0.92));
  return safeBudget >= 128 ? safeBudget : null;
}

export function parseFriendlyProviderError(rawInput: unknown, context: 'chat' | 'image' | 'video' = 'chat'): string {
  const raw = rawInput instanceof Error ? rawInput.message : String(rawInput ?? '');
  let extracted = raw;
  let errorCode: number | undefined;
  let errorType = '';

  try {
    const outer = JSON.parse(raw) as {
      error?: { message?: string; code?: number; status?: string; type?: string };
    };
    if (typeof outer.error?.code === 'number') {
      errorCode = outer.error.code;
    }
    if (typeof outer.error?.type === 'string') {
      errorType = outer.error.type.toLowerCase();
    }
    const innerMsg = outer.error?.message;
    if (innerMsg) {
      try {
        const inner = JSON.parse(innerMsg) as { error?: { message?: string; code?: number; type?: string } };
        if (typeof inner.error?.code === 'number') {
          errorCode = inner.error.code;
        }
        if (typeof inner.error?.type === 'string' && !errorType) {
          errorType = inner.error.type.toLowerCase();
        }
        extracted = inner.error?.message || innerMsg;
      } catch {
        extracted = innerMsg;
      }
    }
  } catch {
    // Not raw JSON
  }

  const lower = extracted.toLowerCase();

  // Upstream provider auth, billing, credit exhaustion, spending limit, or missing server key
  if (
    errorCode === 401 ||
    errorCode === 402 ||
    errorCode === 403 ||
    errorType === 'permission_error' ||
    lower === 'user not found.' ||
    lower === 'user not found' ||
    lower.includes('is a paid model') ||
    lower.includes('buy a plan to use it') ||
    lower.includes('freemodel.in') ||
    lower.includes('no auth credentials') ||
    lower.includes('invalid credentials') ||
    lower.includes('incorrect api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key is not configured') ||
    lower.includes('not configured on the server') ||
    lower.includes('unauthorized') ||
    lower.includes('payment required') ||
    lower.includes('requires more credits') ||
    lower.includes('exceed your available credits') ||
    lower.includes('fewer max_tokens') ||
    lower.includes("key's monthly limit") ||
    lower.includes('monthly spending limit') ||
    lower.includes('insufficient credits') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit balance is too low') ||
    lower.includes('billing') ||
    lower.includes('free_tier') ||
    lower.includes('openrouter') ||
    (lower.includes('limit: 0') && (lower.includes('quota') || lower.includes('429')))
  ) {
    if (context === 'image') {
      return 'Image generation is temporarily unavailable right now. Please try again in a few moments or switch to another image model.';
    }
    if (context === 'video') {
      return 'Video generation is temporarily unavailable right now. Please try again in a few moments or choose another model.';
    }
    return 'The AI system is temporarily experiencing a service interruption. Please try again in a few moments or switch to another available model.';
  }

  // Upstream rate limits or high traffic
  if (
    errorCode === 429 ||
    errorCode === 503 ||
    lower.includes('429') ||
    lower.includes('503') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('resource_exhausted') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable')
  ) {
    return 'The AI system is currently experiencing high demand. Please wait a few seconds and try again.';
  }

  // Upstream server / network / timeout failures
  if (
    errorCode === 500 ||
    errorCode === 502 ||
    errorCode === 504 ||
    lower.includes('upstream') ||
    lower.includes('bad gateway') ||
    lower.includes('gateway timeout') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('operation was aborted') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('anthropic api error') ||
    lower.includes('openai image error') ||
    lower.includes('google gemini') ||
    lower.includes('api key') ||
    lower.includes('openrouter_api_key') ||
    lower.includes('freemodel_api_key') ||
    lower.includes('gemini_api_key') ||
    lower.includes('openai_api_key') ||
    lower.includes('settings → secrets') ||
    lower.includes('settings > secrets')
  ) {
    return 'A temporary system error occurred while generating your response. Please try again in a few moments.';
  }

  // Never leak URLs, raw JSON, or internal provider identifiers
  const sanitized = extracted
    .replace(/https?:\/\/[^\s)]+/gi, '')
    .split('\n')[0]
    .trim();

  if (!sanitized || sanitized.startsWith('{') || sanitized.length > 220) {
    return 'A temporary system error occurred while processing your request. Please try again shortly.';
  }

  return sanitized;
}

export function checkDailyRequestQuota(
  usedToday: number,
  dailyLimit: number
): { allowed: boolean; used: number; limit: number; remaining: number } {
  const safeLimit = Math.max(1, Math.floor(dailyLimit));
  const safeUsed = Math.max(0, Math.floor(usedToday));
  const remaining = Math.max(0, safeLimit - safeUsed);
  return {
    allowed: safeUsed < safeLimit,
    used: safeUsed,
    limit: safeLimit,
    remaining,
  };
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection characters (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function isAllowedProviderBaseUrl(rawUrl: string): { valid: boolean; error?: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Provider Base URL must use HTTPS.' };
    }
    const host = parsed.hostname.toLowerCase();
    const unbracketed = host.replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      unbracketed === '127.0.0.1' ||
      unbracketed === '::1' ||
      unbracketed === '0.0.0.0' ||
      unbracketed === '169.254.169.254' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(unbracketed) ||
      /^192\.168\./.test(unbracketed) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(unbracketed) ||
      /^169\.254\./.test(unbracketed) ||
      /^(fc|fd|fe80:|::ffff:)/i.test(unbracketed)
    ) {
      return { valid: false, error: 'Provider Base URL cannot target local or private network addresses.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, error: 'Provider Base URL must be a valid HTTPS URL.' };
  }
}

export function verifySslCommerzValidationPayload(params: {
  payload: {
    status?: unknown;
    tran_id?: unknown;
    amount?: unknown;
    currency?: unknown;
  };
  expectedTranId: string;
  expectedAmountBdt: number;
  expectedAmountUsd: number;
}): { valid: boolean; reason?: string } {
  const status = typeof params.payload.status === 'string' ? params.payload.status.toUpperCase() : '';
  if (status !== 'VALID' && status !== 'VALIDATED') {
    return { valid: false, reason: 'Payment status is not valid.' };
  }

  const returnedTranId =
    typeof params.payload.tran_id === 'string' ? params.payload.tran_id.trim() : '';
  if (!returnedTranId || returnedTranId !== params.expectedTranId) {
    return { valid: false, reason: 'Transaction ID does not match the payment order.' };
  }

  const paidAmount = Number(params.payload.amount);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    return { valid: false, reason: 'Missing or invalid paid amount from gateway.' };
  }

  const currency =
    typeof params.payload.currency === 'string' ? params.payload.currency.toUpperCase() : 'BDT';
  const expectedAmount = currency === 'USD' ? params.expectedAmountUsd : params.expectedAmountBdt;
  if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
    return { valid: false, reason: 'Stored payment order amount is invalid.' };
  }

  // Allow tiny rounding variance (max 1% or 1 unit) while rejecting underpayments
  const minAccepted = Math.max(0.01, expectedAmount - Math.max(1, expectedAmount * 0.01));
  if (paidAmount < minAccepted) {
    return {
      valid: false,
      reason: `Paid amount (${paidAmount} ${currency}) is lower than expected (${expectedAmount} ${currency}).`,
    };
  }

  return { valid: true };
}

export function isSafeExternalCheckoutUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function evaluateAdminLoginPolicy(params: {
  isAdmin: boolean;
  method: 'password' | 'otp' | 'google';
  viaAdminPortal: boolean;
  adminGoogleOnly: boolean;
  totpEnabled: boolean;
  accessPinRequired: boolean;
}): { allowed: boolean; status?: 403; error?: string; requiresPortal?: boolean } {
  if (!params.isAdmin) {
    return { allowed: true };
  }

  if (params.adminGoogleOnly && params.method !== 'google') {
    return {
      allowed: false,
      status: 403,
      error: 'Administrator password and OTP sign-in are disabled. Please sign in with Google.',
    };
  }

  if (!params.viaAdminPortal && (params.totpEnabled || params.accessPinRequired)) {
    return {
      allowed: false,
      status: 403,
      requiresPortal: true,
      error:
        'This administrator account has extra security enabled. Please sign in through your Admin Portal.',
    };
  }

  return { allowed: true };
}

export function isGuestEligibleModel(
  model: Pick<AIModelRecord, 'isActive' | 'providerActive' | 'minPlanTier' | 'capabilities'>
): boolean {
  if (!model.isActive || model.providerActive === false) return false;
  if (model.minPlanTier > 0) return false;
  return isChatCapableModel(model);
}

export function validateStudioModelAvailability(
  model: Pick<
    AIModelRecord,
    'isActive' | 'providerActive' | 'providerName' | 'displayName' | 'capabilities'
  >,
  requiredKind: 'chat' | 'image' | 'video'
): { valid: boolean; status?: 400 | 503; error?: string } {
  if (!model.providerActive) {
    return {
      valid: false,
      status: 503,
      error: `${model.providerName} is currently disabled by the administrator.`,
    };
  }
  if (!model.isActive) {
    return {
      valid: false,
      status: 503,
      error: `${model.displayName} is currently disabled by the administrator.`,
    };
  }

  const caps = Array.isArray(model.capabilities) ? model.capabilities : [];
  if (requiredKind === 'chat' && !isChatCapableModel(model)) {
    return {
      valid: false,
      status: 400,
      error: `${model.displayName} does not support text chat. Please select a chat model.`,
    };
  }
  if (requiredKind === 'image' && !caps.includes('image')) {
    return {
      valid: false,
      status: 400,
      error: `${model.displayName} does not support image generation. Please select an image model.`,
    };
  }
  if (requiredKind === 'video' && !caps.includes('video')) {
    return {
      valid: false,
      status: 400,
      error: `${model.displayName} does not support video generation. Please select a video model.`,
    };
  }

  return { valid: true };
}

export function verifyBkashExecutePayload(params: {
  payload: {
    statusCode?: unknown;
    transactionStatus?: unknown;
    paymentID?: unknown;
    merchantInvoiceNumber?: unknown;
    amount?: unknown;
    currency?: unknown;
  };
  expectedPaymentId: string;
  expectedInvoice: string;
  expectedAmountBdt: number;
}): { valid: boolean; reason?: string } {
  const txStatus =
    typeof params.payload.transactionStatus === 'string'
      ? params.payload.transactionStatus.trim().toLowerCase()
      : '';
  const statusCode =
    typeof params.payload.statusCode === 'string' ? params.payload.statusCode.trim() : '';

  if (statusCode && statusCode !== '0000') {
    return { valid: false, reason: `bKash returned status code ${statusCode}.` };
  }
  if (txStatus !== 'completed') {
    return { valid: false, reason: 'bKash transaction status is not Completed.' };
  }

  const returnedPaymentId =
    typeof params.payload.paymentID === 'string' ? params.payload.paymentID.trim() : '';
  if (!returnedPaymentId || returnedPaymentId !== params.expectedPaymentId) {
    return { valid: false, reason: 'bKash payment ID does not match the stored checkout session.' };
  }

  const returnedInvoice =
    typeof params.payload.merchantInvoiceNumber === 'string'
      ? params.payload.merchantInvoiceNumber.trim()
      : '';
  if (!returnedInvoice || returnedInvoice !== params.expectedInvoice) {
    return { valid: false, reason: 'bKash invoice number does not match the payment order.' };
  }

  const paidAmount = Number(params.payload.amount);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    return { valid: false, reason: 'Missing or invalid paid amount from bKash.' };
  }

  const minAccepted = Math.max(
    1,
    params.expectedAmountBdt - Math.max(1, params.expectedAmountBdt * 0.01)
  );
  if (paidAmount < minAccepted) {
    return {
      valid: false,
      reason: `Paid amount (${paidAmount} BDT) is lower than expected (${params.expectedAmountBdt} BDT).`,
    };
  }

  return { valid: true };
}

export interface CheckoutReturnState {
  status: 'success' | 'canceled' | 'failed';
  paymentId: string | null;
  gateway: string | null;
}

export function parseCheckoutReturnParams(search: string): CheckoutReturnState | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawStatus = (params.get('checkout') || '').trim().toLowerCase();
  if (rawStatus !== 'success' && rawStatus !== 'canceled' && rawStatus !== 'failed') {
    return null;
  }
  const paymentId = params.get('payment_id')?.trim() || null;
  const gateway = params.get('gateway')?.trim() || null;
  return { status: rawStatus, paymentId, gateway };
}

export function formatPaymentAmount(amountUsd: number, currency: string): string {
  const normCurrency = (currency || 'USD').trim().toUpperCase();
  const safeAmount = Number.isFinite(amountUsd) ? amountUsd : 0;
  if (normCurrency === 'BDT') {
    const bdtApprox = Math.round(safeAmount * 120);
    return `৳${bdtApprox.toLocaleString()} BDT ($${safeAmount.toFixed(2)})`;
  }
  return `$${safeAmount.toFixed(2)} ${normCurrency}`;
}

export const DEFAULT_PROMO_CAMPAIGN: PromoCampaignConfig = {
  enabled: false,
  title: 'Limited-Time Launch Offer',
  badgeText: '20% OFF',
  discountPercent: 20,
  appliesToCycle: 'both',
  targetPlanIds: ['*'],
  endsAt: null,
};

export function parsePromoCampaign(raw: unknown): PromoCampaignConfig {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) {
    return { ...DEFAULT_PROMO_CAMPAIGN, targetPlanIds: ['*'] };
  }

  const rawDiscount = Number(obj.discountPercent);
  const discountPercent = Number.isFinite(rawDiscount)
    ? Math.max(0, Math.min(90, Math.round(rawDiscount * 100) / 100))
    : DEFAULT_PROMO_CAMPAIGN.discountPercent;

  const rawCycle = String(obj.appliesToCycle || 'both');
  const appliesToCycle: PromoCampaignConfig['appliesToCycle'] =
    rawCycle === 'monthly' || rawCycle === 'yearly' ? rawCycle : 'both';

  const targetPlanIds = Array.isArray(obj.targetPlanIds)
    ? obj.targetPlanIds
        .map((id) => String(id).trim())
        .filter(Boolean)
    : ['*'];

  const rawEndsAt = typeof obj.endsAt === 'string' && obj.endsAt.trim() ? obj.endsAt.trim() : null;
  const endsAt = rawEndsAt && !Number.isNaN(Date.parse(rawEndsAt)) ? rawEndsAt : null;

  const title =
    typeof obj.title === 'string' ? obj.title.trim().slice(0, 80) : DEFAULT_PROMO_CAMPAIGN.title;
  const rawBadge = typeof obj.badgeText === 'string' ? obj.badgeText.trim().slice(0, 32) : '';
  const badgeText = rawBadge || `${discountPercent}% OFF`;

  return {
    enabled: Boolean(obj.enabled),
    title,
    badgeText,
    discountPercent,
    appliesToCycle,
    targetPlanIds: targetPlanIds.length > 0 ? targetPlanIds : ['*'],
    endsAt,
  };
}

export function isPromoCampaignActive(
  campaign: PromoCampaignConfig | null | undefined,
  now: Date = new Date()
): boolean {
  if (!campaign || !campaign.enabled) return false;
  if (!Number.isFinite(campaign.discountPercent) || campaign.discountPercent <= 0) return false;
  if (campaign.endsAt) {
    const endMs = Date.parse(campaign.endsAt);
    if (!Number.isNaN(endMs) && endMs <= now.getTime()) {
      return false;
    }
  }
  return true;
}

export interface PlanEffectivePricing {
  monthlyOriginalUsd: number;
  monthlyEffectiveUsd: number;
  monthlyDiscountPercent: number;
  yearlyOriginalUsd: number;
  yearlyEffectiveUsd: number;
  yearlyDiscountPercent: number;
  hasAnyDiscount: boolean;
  badgeText: string;
  campaignTitle: string;
}

function roundUsdCents(val: number): number {
  return Math.max(0, Math.round(val * 100) / 100);
}

export function calculatePlanEffectivePricing(
  plan: Pick<SubscriptionPlanRecord, 'id' | 'monthlyPriceUsd' | 'yearlyPriceUsd'>,
  campaign: PromoCampaignConfig | null | undefined,
  now: Date = new Date()
): PlanEffectivePricing {
  const monthlyOriginalUsd = Math.max(0, Number(plan.monthlyPriceUsd) || 0);
  const yearlyOriginalUsd = Math.max(0, Number(plan.yearlyPriceUsd) || 0);

  const active = isPromoCampaignActive(campaign, now);
  const eligiblePlan =
    active &&
    campaign &&
    (campaign.targetPlanIds.includes('*') || campaign.targetPlanIds.includes(plan.id));

  const pct = eligiblePlan && campaign ? Math.min(90, Math.max(0, campaign.discountPercent)) : 0;
  const applyMonthly =
    eligiblePlan &&
    monthlyOriginalUsd > 0 &&
    (campaign!.appliesToCycle === 'both' || campaign!.appliesToCycle === 'monthly');
  const applyYearly =
    eligiblePlan &&
    yearlyOriginalUsd > 0 &&
    (campaign!.appliesToCycle === 'both' || campaign!.appliesToCycle === 'yearly');

  const monthlyDiscountPercent = applyMonthly ? pct : 0;
  const yearlyDiscountPercent = applyYearly ? pct : 0;

  const monthlyEffectiveUsd = applyMonthly
    ? roundUsdCents(monthlyOriginalUsd * (1 - monthlyDiscountPercent / 100))
    : monthlyOriginalUsd;
  const yearlyEffectiveUsd = applyYearly
    ? roundUsdCents(yearlyOriginalUsd * (1 - yearlyDiscountPercent / 100))
    : yearlyOriginalUsd;

  return {
    monthlyOriginalUsd,
    monthlyEffectiveUsd,
    monthlyDiscountPercent,
    yearlyOriginalUsd,
    yearlyEffectiveUsd,
    yearlyDiscountPercent,
    hasAnyDiscount: monthlyDiscountPercent > 0 || yearlyDiscountPercent > 0,
    badgeText: campaign?.badgeText?.trim() || (pct > 0 ? `${pct}% OFF` : ''),
    campaignTitle: campaign?.title?.trim() || '',
  };
}

export function formatUsdPrice(amountUsd: number): string {
  const safe = Math.max(0, Number(amountUsd) || 0);
  if (Math.abs(safe - Math.round(safe)) < 0.005) {
    return String(Math.round(safe));
  }
  return safe.toFixed(2);
}

const CANONICAL_PROVIDER_LABELS: Record<string, string> = {
  freemodel: 'FreeModel (freemodel.in)',
  openrouter: 'OpenRouter',
  google: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  xai: 'xAI (Grok)',
  mistral: 'Mistral AI',
  groq: 'Groq',
  together: 'Together AI',
  perplexity: 'Perplexity',
  replicate: 'Replicate',
  'smart-brain-cache': 'Smart Brain Cache ($0)',
};

export function formatApiProviderLabel(
  providerSlug: string | null | undefined,
  providerName?: string | null
): string {
  const normalizedSlug = String(providerSlug || '')
    .trim()
    .toLowerCase();
  if (normalizedSlug === 'smart-brain-cache') {
    return CANONICAL_PROVIDER_LABELS['smart-brain-cache'];
  }
  const cleanName = typeof providerName === 'string' ? providerName.trim() : '';
  if (cleanName) {
    return cleanName;
  }
  if (normalizedSlug && CANONICAL_PROVIDER_LABELS[normalizedSlug]) {
    return CANONICAL_PROVIDER_LABELS[normalizedSlug];
  }
  if (!normalizedSlug) {
    return 'Unknown Provider';
  }
  return normalizedSlug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

