import type {
  AIModelRecord,
  AIProviderRecord,
  AdminActivityLogRecord,
  AdminSecurityEventRecord,
  AttachmentPayload,
  BillingCycle,
  ChatMessage,
  Conversation,
  CreditPackRecord,
  CreditTransactionRecord,
  GeneratedMediaItem,
  GroundingSource,
  ImageAspectRatio,
  ImageResolution,
  ManualPaymentConfig,
  ManualPaymentMethod,
  McpGlobalConfig,
  McpServerRecord,
  McpWorkspaceStatus,
  MediaGalleryItem,
  PaymentRecord,
  ProjectRecord,
  PromoCampaignConfig,
  ReasoningEffortLevel,
  RuntimeConfigMap,
  StructuredOutputConfig,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  SystemSettingsMap,
  UsageLogRecord,
  UserProfile,
  UserSkillRecord,
  UserSkillSourceType,
  WorkspaceMode,
} from '../../shared/types';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';
import type {
  AgentStageEvent,
  AgentStepEvent,
  CodingAgentMode,
  TrioAgentConfig,
  VisualBrowserConfig,
} from '../../shared/agentPipeline';
import type { UnifiedCapabilityMode } from '../../shared/unifiedChatIntent';
import type { ProviderFamilyBrandingMap } from '../../shared/providerFamilies';
import type {
  MotionAspectRatio,
  MotionDurationSec,
  MotionProduceResult,
  MotionRenderResult,
  MotionStoryboard,
  MotionVideoAdminConfig,
  MotionVisualStyle,
  MotionVoiceName,
  MotionVoiceoverScript,
} from '../../shared/motionVideo';
import type { AdminCloudSnapshot, CloudRestorePayload } from '../../shared/cloudBackup';
import {
  formatProxyRecoveryError,
  shouldRetryRedirectedMutation,
} from './apiRetryUtils';

// Hold optional Bearer token and session flag strictly in JS memory; server also maintains an HttpOnly session cookie
let authToken: string | null = null;
let hasActiveSession = false;
let googleSignInDepth = 0;
let onUnauthorizedHandler: ((message: string) => void) | null = null;
let onAdminMutationHandler:
  | ((path: string, meta?: { serverCloudSynced: boolean }) => void)
  | null = null;
let firebaseIdTokenGetter: (() => Promise<string | null>) | null = null;
let sessionRecoveryHandler: (() => Promise<string | null>) | null = null;
let inflightSessionRecovery: Promise<string | null> | null = null;
const guestClientId: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'guest-' + Math.random().toString(36).slice(2) + Date.now().toString(36);

export function beginGoogleSignInFlow(): void {
  googleSignInDepth += 1;
}

export function endGoogleSignInFlow(): void {
  googleSignInDepth = Math.max(0, googleSignInDepth - 1);
}

export function isGoogleSignInInProgress(): boolean {
  return googleSignInDepth > 0;
}

export function setAuthToken(token: string | null): void {
  authToken = token;
  hasActiveSession = Boolean(token);
}

export function setSessionActive(active: boolean): void {
  hasActiveSession = active;
  if (!active) {
    authToken = null;
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

/**
 * Authenticated fetch wrapper for direct component requests (SSE, binary uploads, etc.)
 * that injects the in-memory Bearer token, CSRF header (`X-Requested-With`), and performs
 * single-flight 401 session recovery on retry.
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const buildHeaders = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'fetch');
    }
    return headers;
  };

  let res = await fetch(input, {
    ...init,
    credentials: init.credentials ?? 'include',
    headers: buildHeaders(authToken),
  });

  if (res.status === 401 && !init.signal?.aborted) {
    const recoveredToken = await recoverSessionTokenSingleFlight();
    if (recoveredToken) {
      res = await fetch(input, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers: buildHeaders(recoveredToken),
      });
    }
  }

  return res;
}

export function isSessionActive(): boolean {
  return hasActiveSession;
}

export function setOnUnauthorizedHandler(handler: ((message: string) => void) | null): void {
  onUnauthorizedHandler = handler;
}

export function setOnAdminMutationHandler(
  handler: ((path: string, meta?: { serverCloudSynced: boolean }) => void) | null
): void {
  onAdminMutationHandler = handler;
}

export function setFirebaseIdTokenGetter(
  getter: (() => Promise<string | null>) | null
): void {
  firebaseIdTokenGetter = getter;
}

export function setSessionRecoveryHandler(handler: (() => Promise<string | null>) | null): void {
  sessionRecoveryHandler = handler;
}

export async function recoverSessionTokenSingleFlight(): Promise<string | null> {
  if (!sessionRecoveryHandler) return null;
  if (inflightSessionRecovery) {
    return inflightSessionRecovery;
  }
  const recoveryPromise = Promise.resolve()
    .then(() => sessionRecoveryHandler!())
    .then((token) => {
      if (typeof token === 'string' && token.length > 0) {
        authToken = token;
        hasActiveSession = true;
        return token;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      if (inflightSessionRecovery === recoveryPromise) {
        inflightSessionRecovery = null;
      }
    });
  inflightSessionRecovery = recoveryPromise;
  return recoveryPromise;
}

const CREDENTIAL_CHECK_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/admin-login',
  '/api/auth/firebase',
  '/api/auth/phone-login',
  '/api/auth/change-password',
  '/api/auth/password-reset/confirm',
  '/api/auth/otp/verify',
]);

function handleSessionExpiredIfApplicable(
  path: string,
  status: number,
  message: string,
  code?: string,
  silentAuth?: boolean
): void {
  if (silentAuth) return;
  if (
    status === 401 &&
    (authToken || hasActiveSession) &&
    !CREDENTIAL_CHECK_PATHS.has(path) &&
    (!code || code === 'SESSION_INVALID')
  ) {
    authToken = null;
    hasActiveSession = false;
    onUnauthorizedHandler?.(message);
  }
}

async function warmUpProxySession(signal?: AbortSignal | null): Promise<void> {
  try {
    await fetch('/api/health', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: signal ?? undefined,
    });
  } catch {
    // Ignore warmup failures and let the retry report the real network/API error
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit & { silentAuth?: boolean; skipSessionRecovery?: boolean } = {}
): Promise<T> {
  const { silentAuth, skipSessionRecovery, ...fetchInit } = init;
  const method = (fetchInit.method || 'GET').toUpperCase();
  let attemptedProxyRetry = false;
  let attemptedSessionRecovery = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    const headers = new Headers(fetchInit.headers);
    if (!headers.has('Content-Type') && fetchInit.body && typeof fetchInit.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }
    if (method !== 'GET' && method !== 'HEAD' && !headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'fetch');
    }
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    if (
      path.startsWith('/api/admin/') &&
      path !== '/api/admin/cloud-token' &&
      firebaseIdTokenGetter &&
      !headers.has('X-Firebase-Id-Token')
    ) {
      try {
        const fbToken = await firebaseIdTokenGetter();
        if (fbToken) {
          headers.set('X-Firebase-Id-Token', fbToken);
        }
      } catch {
        // Ignore Firebase token lookup failures; session Bearer/cookie still authenticates admin
      }
    }
    headers.set('X-Guest-Id', guestClientId);

    const res = await fetch(path, {
      ...fetchInit,
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
    const text = await res.text();
    let data: unknown = {};
    let jsonParseFailed = false;
    let isHtmlResponse = false;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      jsonParseFailed = true;
      isHtmlResponse = /^\s*<!doctype|^\s*<html/i.test(text);
      data = {
        error: isHtmlResponse
          ? 'Unexpected server response. Please refresh the page and try again.'
          : text || `Request failed with status ${res.status}`,
      };
    }

    if (!res.ok || (jsonParseFailed && text.trim().length > 0)) {
      const errObj = data as { error?: string; message?: string; code?: string };
      const rawErrMsg =
        errObj.error ||
        errObj.message ||
        (jsonParseFailed
          ? 'Unexpected server response. Please refresh the page and try again.'
          : `HTTP ${res.status}`);

      if (
        !attemptedProxyRetry &&
        shouldRetryRedirectedMutation({
          method,
          status: res.status,
          redirected: res.redirected,
          contentType: res.headers.get('content-type'),
          errorCode: errObj.code,
          errorMessage: rawErrMsg,
          isHtmlResponse,
        })
      ) {
        attemptedProxyRetry = true;
        await warmUpProxySession(fetchInit.signal);
        continue;
      }

      if (
        res.status === 401 &&
        !attemptedSessionRecovery &&
        !skipSessionRecovery &&
        !CREDENTIAL_CHECK_PATHS.has(path) &&
        !fetchInit.signal?.aborted &&
        (authToken || hasActiveSession) &&
        (!errObj.code || errObj.code === 'SESSION_INVALID')
      ) {
        attemptedSessionRecovery = true;
        const recoveredToken = await recoverSessionTokenSingleFlight();
        if (recoveredToken) {
          authToken = recoveredToken;
          hasActiveSession = true;
          continue;
        }
      }

      const errMsg = formatProxyRecoveryError(rawErrMsg, errObj.code, isHtmlResponse);
      if (!res.ok && !fetchInit.signal?.aborted) {
        handleSessionExpiredIfApplicable(path, res.status, errMsg, errObj.code, silentAuth);
      }
      const err = new Error(errMsg);
      (err as Error & { status?: number; payload?: unknown }).status = res.status;
      (err as Error & { status?: number; payload?: unknown }).payload = data;
      throw err;
    }

    if (
      onAdminMutationHandler &&
      path.startsWith('/api/admin/') &&
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
      path !== '/api/admin/cloud-restore' &&
      path !== '/api/admin/cloud-token' &&
      !path.endsWith('/test') &&
      !path.endsWith('/probe') &&
      !path.endsWith('/discover') &&
      !path.endsWith('/preview')
    ) {
      try {
        onAdminMutationHandler(path, {
          serverCloudSynced: res.headers.get('X-Cloud-Synced') === '1',
        });
      } catch {
        // Ignore observer callback errors
      }
    }

    return data as T;
  }

  throw new Error('Request failed. Please try again.');
}

export const api = {
  getPublicCatalog: () =>
    requestJson<{
      plans: SubscriptionPlanRecord[];
      models: AIModelRecord[];
      branding: { siteName: string; tagline: string; supportEmail: string };
      runtimeConfig?: RuntimeConfigMap;
      bdtRate?: number;
    }>('/api/public/catalog'),

  getGuestStatus: () =>
    requestJson<{
      allowed: boolean;
      used: number;
      remaining: number;
      limit: number;
    }>('/api/chat/guest-status'),

  checkPortalAccess: (path: string) =>
    requestJson<{ allowed: boolean }>(`/api/auth/portal-access?path=${encodeURIComponent(path)}`),

  getBootstrapStatus: () =>
    requestJson<{
      hasAdmin: boolean;
      canClaimAdmin: boolean;
      ownerAdminExists?: boolean;
      requiresEnvPasscode: boolean;
      requiresAccessPin?: boolean;
      adminGoogleOnly?: boolean;
    }>('/api/auth/bootstrap-status'),

  claimAdmin: (payload: {
    name: string;
    email: string;
    password: string;
    bootstrapPasscode?: string;
    accessPin?: string;
  }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAuthProviders: () =>
    requestJson<{
      googleConfigured: boolean;
      phoneEnabled: boolean;
      emailEnabled: boolean;
      emailOtpConfigured?: boolean;
      phoneOtpConfigured?: boolean;
    }>('/api/auth/providers'),

  requestOtp: (payload: { channel: 'email' | 'phone'; target: string }) =>
    requestJson<{
      challengeId: string;
      normalizedTarget: string;
      exists: boolean;
      expiresInSeconds: number;
    }>('/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyOtp: (payload: {
    challengeId: string;
    channel: 'email' | 'phone';
    target: string;
    code: string;
    name?: string;
  }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  identifyAuth: (payload: { email?: string; phone?: string }) =>
    requestJson<{ exists: boolean; method: 'email' | 'phone'; normalizedPhone?: string }>(
      '/api/auth/identify',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  register: (payload: { name: string; email: string; password: string }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminLogin: (payload: {
    email: string;
    password: string;
    totpCode?: string;
    accessPin?: string;
  }) =>
    requestJson<
      | { requiresTotp: true }
      | { token: string; expiresAt: string; user: UserProfile; requiresTotp?: false }
    >('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  phoneRegister: (payload: { name: string; phone: string; password: string }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/phone-register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  phoneLogin: (payload: { phone: string; password: string }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>('/api/auth/phone-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  firebaseLogin: (
    payload: {
      idToken: string;
      adminPortal?: boolean;
      accessPin?: string;
      totpCode?: string;
    },
    options?: { silentAuth?: boolean }
  ) =>
    requestJson<
      | { requiresTotp: true }
      | { token: string; expiresAt: string; user: UserProfile; requiresTotp?: false }
    >('/api/auth/firebase', {
      method: 'POST',
      body: JSON.stringify(payload),
      silentAuth: options?.silentAuth,
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      silentAuth: true,
      skipSessionRecovery: true,
    }),

  me: (options?: { silentAuth?: boolean }) =>
    requestJson<{ user: UserProfile | null; authenticated?: boolean }>('/api/auth/me', {
      silentAuth: options?.silentAuth,
    }),

  refreshSession: (options?: { silentAuth?: boolean }) =>
    requestJson<{ token: string; expiresAt: string; user: UserProfile }>(
      '/api/auth/session/refresh',
      {
        method: 'POST',
        silentAuth: options?.silentAuth ?? true,
        skipSessionRecovery: true,
      }
    ),

  updateProfile: (payload: { name?: string; defaultModelId?: string }) =>
    requestJson<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  changePassword: (payload: { currentPassword?: string; newPassword: string }) =>
    requestJson<{ ok: boolean; user?: UserProfile }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setAdminPassword: (payload: { newPassword: string }) =>
    requestJson<{ ok: boolean; revokedSessions?: number }>('/api/auth/set-admin-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestPasswordReset: (payload: { channel: 'email' | 'phone'; target: string }) =>
    requestJson<{
      challengeId: string;
      normalizedTarget: string;
      expiresInSeconds: number;
    }>('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmPasswordReset: (payload: {
    channel: 'email' | 'phone';
    target: string;
    challengeId: string;
    code: string;
    newPassword: string;
  }) =>
    requestJson<
      | { token: string; expiresAt: string; user: UserProfile }
      | { passwordResetOnly: true; requiresAdminPortal?: boolean; message: string }
    >('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  exportAccountData: () => requestJson<Record<string, unknown>>('/api/auth/account/export'),

  deleteAccount: () =>
    requestJson<{ ok: boolean }>('/api/auth/account', {
      method: 'DELETE',
      body: JSON.stringify({ confirmation: 'DELETE' }),
    }),

  extractFileText: (payload: { fileName: string; mimeType: string; dataBase64: string }) =>
    requestJson<{
      text: string;
      pageCount: number | null;
      truncated: boolean;
      detectedType: 'pdf' | 'docx' | 'text';
      scannedPdf?: boolean;
      sizeBytes: number;
    }>('/api/files/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateStructuredOutput: <T = Record<string, unknown>>(payload: {
    modelId: string;
    prompt: string;
    systemInstruction?: string;
    schemaName?: string;
    schemaDescription?: string;
    schema: Record<string, unknown>;
    strict?: boolean;
    reasoningEffort?: ReasoningEffortLevel;
    maxOutputTokens?: number;
  }) =>
    requestJson<{
      data: T;
      rawJson: string;
      inputTokens: number;
      outputTokens: number;
      providerSlug: string;
      modelKey: string;
    }>('/api/structured-output', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  transcribeVoice: (payload: { audioBase64: string; mimeType?: string }) =>
    requestJson<{
      transcript: string;
      detectedLanguage: string;
      languageLabel: string;
      locale: string;
    }>('/api/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  synthesizeVoiceSpeech: (payload: {
    text: string;
    voiceName?: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  }) =>
    requestJson<{
      audioBase64: string;
      mimeType: string;
    }>('/api/voice/speak', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getModels: () => requestJson<{ models: AIModelRecord[] }>('/api/models'),

  getProjects: () => requestJson<{ projects: ProjectRecord[] }>('/api/projects'),

  createProject: (payload: { name: string }) =>
    requestJson<{ project: ProjectRecord }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteProject: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getConversations: (params?: { q?: string; saved?: boolean; projectId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.saved) qs.set('saved', '1');
    if (params?.projectId) qs.set('projectId', params.projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ conversations: Conversation[] }>(`/api/conversations${suffix}`);
  },

  createConversation: (payload: {
    title?: string;
    mode: WorkspaceMode;
    modelId?: string;
    projectId?: string | null;
  }) =>
    requestJson<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getConversation: (id: string) =>
    requestJson<{ conversation: Conversation; messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(id)}`
    ),

  updateConversation: (
    id: string,
    payload: {
      title?: string;
      isSaved?: boolean;
      isPinned?: boolean;
      projectId?: string | null;
      modelId?: string;
    }
  ) =>
    requestJson<{ conversation: Conversation }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteConversation: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  submitMessageFeedback: (messageId: string, feedback: 'like' | 'dislike' | null) =>
    requestJson<{ ok: boolean; feedback: 'like' | 'dislike' | null }>(
      `/api/messages/${encodeURIComponent(messageId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify({ feedback }),
      }
    ),

  generateImage: (
    payload: {
      prompt: string;
      modelId: string;
      aspectRatio: ImageAspectRatio;
      imageSize?: ImageResolution;
      referenceImage?: { dataBase64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
      useGoogleSearch?: boolean;
      idempotencyKey?: string;
    },
    options?: { signal?: AbortSignal }
  ) =>
    requestJson<{
      id?: string;
      usageLogId?: string;
      providerSlug?: string;
      createdAt?: string;
      modelName?: string;
      imageDataUrl: string;
      revisedPrompt?: string;
      creditsUsed: number;
      estimatedCostUsd?: number;
      inputTokens?: number;
      creditsBalance: number;
      latencyMs: number;
      quotaStatus?: UserQuotaStatus;
    }>('/api/images/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),

  enhanceVideoPrompt: (payload: {
    prompt: string;
    style?: string;
    camera?: string;
    motionIntensity?: 'subtle' | 'normal' | 'dynamic';
    aspectRatio?: '16:9' | '9:16';
  }) =>
    requestJson<{ enhancedPrompt: string }>('/api/videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateVideo: (
    payload: {
      prompt: string;
      modelId: string;
      aspectRatio: '16:9' | '9:16';
      duration: '5s' | '8s' | '10s' | '15s';
      resolution: '360p' | '720p' | '1080p';
      referenceImage?: { dataBase64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
      endFrameImage?: { dataBase64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
      previousInteractionId?: string;
      idempotencyKey?: string;
    },
    options?: { signal?: AbortSignal }
  ) =>
    requestJson<{
      id?: string;
      usageLogId?: string;
      providerSlug?: string;
      createdAt?: string;
      modelName?: string;
      duration?: string;
      videoDataUrl: string;
      mimeType: string;
      interactionId: string;
      creditsUsed: number;
      estimatedCostUsd?: number;
      inputTokens?: number;
      creditsBalance: number;
      latencyMs: number;
      quotaStatus?: UserQuotaStatus;
    }>('/api/videos/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),

  getMediaGallery: (kind?: 'image' | 'video') => {
    const suffix = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    return requestJson<{ items: MediaGalleryItem[] }>(`/api/media/gallery${suffix}`);
  },

  deleteMediaGalleryItem: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/media/gallery/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getUsage: () =>
    requestJson<{
      user: UserProfile;
      totals: { totalRequests: number; totalTokens: number; totalCreditsUsed: number };
      usageLogs: UsageLogRecord[];
      transactions: CreditTransactionRecord[];
    }>('/api/usage'),

  getBilling: () =>
    requestJson<{
      user: UserProfile;
      plans: SubscriptionPlanRecord[];
      creditPacks?: CreditPackRecord[];
      yearlyDiscountBadgePercent?: number;
      manualPayment?: ManualPaymentConfig;
      promoCampaign?: PromoCampaignConfig;
      subscription: SubscriptionRecord | null;
      payments: PaymentRecord[];
    }>('/api/billing'),

  listAssistants: () =>
    requestJson<{
      assistants: Array<{
        id: string;
        name: string;
        description: string;
        systemPrompt: string;
        icon: string;
        modelId: string | null;
        createdAt: string;
        updatedAt: string;
      }>;
    }>('/api/assistants'),

  createAssistant: (payload: {
    name: string;
    description?: string;
    systemPrompt: string;
    icon?: string;
    modelId?: string | null;
  }) =>
    requestJson<{
      assistant: {
        id: string;
        name: string;
        description: string;
        systemPrompt: string;
        icon: string;
        modelId: string | null;
        createdAt: string;
        updatedAt: string;
      };
    }>('/api/assistants', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAssistant: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/assistants/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  initiateCheckout: (payload: {
    planId: string;
    billingCycle: BillingCycle;
    gateway?: string;
  }) =>
    requestJson<{
      paymentId?: string;
      status: string;
      message: string;
      user?: UserProfile;
    }>('/api/payments/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitManualPayment: (payload: {
    planId: string;
    creditPackId?: string;
    billingCycle: BillingCycle;
    method: ManualPaymentMethod;
    senderNumber: string;
    trxId: string;
    note?: string;
  }) =>
    requestJson<{
      ok: boolean;
      message: string;
      payment: PaymentRecord;
    }>('/api/payments/manual/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelSubscription: () =>
    requestJson<{ ok: boolean; user: UserProfile }>('/api/subscriptions/cancel', {
      method: 'POST',
    }),

  // Admin API
  adminGetCreditPacks: () =>
    requestJson<{ creditPacks: CreditPackRecord[]; yearlyDiscountBadgePercent?: number }>(
      '/api/admin/credit-packs'
    ),

  adminSaveCreditPacks: (creditPacks: CreditPackRecord[], yearlyDiscountBadgePercent?: number) =>
    requestJson<{ ok: boolean; creditPacks: CreditPackRecord[]; yearlyDiscountBadgePercent?: number }>(
      '/api/admin/credit-packs',
      {
        method: 'PUT',
        body: JSON.stringify({ creditPacks, yearlyDiscountBadgePercent }),
      }
    ),

  adminOverview: () =>
    requestJson<{
      kpis: {
        totalUsers: number;
        activeUsers: number;
        suspendedUsers: number;
        activeSubscriptions: number;
        totalRequests: number;
        totalTokens: number;
        totalCreditsUsed: number;
        totalProviderCostUsd: number;
        totalRevenueUsd: number;
        totalRefundedUsd: number;
        netProfitEstimateUsd: number;
      };
      dailyUsage: Array<{
        day: string;
        requests: number;
        credits: number;
        tokens: number;
        cost_usd: number;
      }>;
      providerBreakdown?: Array<{
        provider_slug: string;
        provider_name: string;
        requests: number;
        tokens: number;
        credits: number;
        cost_usd: number;
        avg_latency_ms: number;
      }>;
      modelBreakdown: Array<{
        model_id: string;
        model_name: string;
        provider_slug: string;
        provider_name?: string;
        requests: number;
        tokens?: number;
        credits: number;
        cost_usd: number;
        avg_latency_ms: number;
      }>;
    }>('/api/admin/overview'),

  adminUsers: (params?: { q?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      users: Array<{
        id: string;
        email: string;
        name: string;
        role: 'user' | 'admin';
        status: 'active' | 'suspended';
        creditsBalance: number;
        planId: string;
        planName: string;
        billingCycle: BillingCycle;
        cycleRenewsAt: string;
        requestCount: number;
        createdAt: string;
      }>;
    }>(`/api/admin/users${suffix}`);
  },

  adminUpdateUser: (
    id: string,
    payload: {
      name?: string;
      role?: 'user' | 'admin';
      status?: 'active' | 'suspended';
      planId?: string;
      grantPlanCredits?: boolean;
      creditDelta?: number;
      creditReason?: string;
    }
  ) =>
    requestJson<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminUserUsage: (id: string) =>
    requestJson<{ logs: UsageLogRecord[]; transactions: CreditTransactionRecord[] }>(
      `/api/admin/users/${encodeURIComponent(id)}/usage`
    ),

  adminRevokeUserSessions: (id: string) =>
    requestJson<{ ok: boolean; revokedCount: number }>(
      `/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`,
      {
        method: 'POST',
      }
    ),

  adminDeleteUser: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminProviders: () =>
    requestJson<{
      providers: AIProviderRecord[];
      presets?: Array<{
        id: string;
        slug: string;
        name: string;
        shortDescription: string;
        baseUrl: string;
        envKeyName: string;
        defaultFamilyId: string;
        isRegistered: boolean;
        isConfigured: boolean;
      }>;
    }>('/api/admin/providers'),

  adminCreateProvider: (
    payload:
      | { presetSlug: string; runLiveTest?: boolean }
      | {
          name: string;
          slug: string;
          baseUrl: string;
          envKeyName: string;
          timeoutMs?: number;
          maxRetries?: number;
          rateLimitRpm?: number;
          runLiveTest?: boolean;
        }
  ) =>
    requestJson<{
      ok: boolean;
      created: boolean;
      provider: AIProviderRecord;
      testResult: { ok: boolean; latencyMs: number; message: string; status?: number } | null;
    }>('/api/admin/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateProvider: (
    id: string,
    payload: Partial<Pick<AIProviderRecord, 'isActive' | 'baseUrl' | 'timeoutMs' | 'maxRetries' | 'rateLimitRpm'>>
  ) =>
    requestJson<{ ok: boolean }>(`/api/admin/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminTestProvider: (id: string) =>
    requestJson<{
      ok: boolean;
      isConfigured?: boolean;
      latencyMs: number;
      message: string;
      status?: number;
    }>(`/api/admin/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  adminModelHub: (params?: { routeId?: string; q?: string; limit?: number; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.routeId) qs.set('routeId', params.routeId);
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.refresh) qs.set('refresh', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      routes: Array<{
        id: string;
        slug: string;
        name: string;
        baseUrl: string;
        envKeyName: string;
        isConfigured: boolean;
        isActive: boolean;
        source: 'live' | 'cache' | 'catalog';
        errorNote: string | null;
        totalDiscoveredCount: number;
        addedModelsCount: number;
        liveModelsCount: number;
      }>;
      presets: Array<{
        id: string;
        slug: string;
        name: string;
        shortDescription: string;
        baseUrl: string;
        envKeyName: string;
        defaultFamilyId: string;
        isRegistered: boolean;
        isConfigured: boolean;
      }>;
      models: Array<{
        modelKey: string;
        displayName: string;
        description: string;
        providerId: string;
        providerSlug: string;
        providerName: string;
        providerConfigured: boolean;
        providerActive: boolean;
        vendorFamilyId: string;
        vendorFamilyLabel: string;
        capabilities: AIModelRecord['capabilities'];
        providerInputCostPer1m: number;
        providerOutputCostPer1m: number;
        creditCostBase: number;
        creditCostPer1kTokens: number;
        maxInputTokens: number;
        maxOutputTokens: number;
        minPlanTier: number;
        createdTimestamp: number;
        source: 'live' | 'cache' | 'catalog';
        alreadyAdded: boolean;
        registeredModelId: string | null;
        registeredIsActive: boolean;
        registeredAssignedFamilyId: string | null;
      }>;
      totalMatchingInScope: number;
      availableFamilies: Array<{ id: string; label: string }>;
      providerFamilyVisibility: Record<string, boolean>;
    }>(`/api/admin/model-hub${suffix}`);
  },

  adminModels: () =>
    requestJson<{
      models: AIModelRecord[];
      providerFamilyVisibility?: Record<string, boolean>;
      providerFamilyBranding?: Record<
        string,
        {
          label?: string;
          shortLabel?: string;
          subtitle?: string;
          logoUrl?: string | null;
          badgeText?: string | null;
          badgeColor?: string | null;
        }
      >;
    }>('/api/admin/models'),

  adminLiveModelCatalog: (params?: { q?: string; limit?: number; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.refresh) qs.set('refresh', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      models: Array<{
        modelKey: string;
        displayName: string;
        description: string;
        vendorFamilyId: string;
        vendorFamilyLabel: string;
        capabilities: AIModelRecord['capabilities'];
        providerInputCostPer1m: number;
        providerOutputCostPer1m: number;
        creditCostBase: number;
        creditCostPer1kTokens: number;
        maxInputTokens: number;
        maxOutputTokens: number;
        minPlanTier: number;
        isFreeOnOpenRouter: boolean;
        providerId: string;
        alreadyAdded: boolean;
        providerFamilyExists: boolean;
      }>;
      source: 'live' | 'cache' | 'fallback';
      totalLiveCount: number;
      openrouterProviderId: string;
    }>(`/api/admin/models/live-catalog${suffix}`);
  },

  adminUpdateProviderFamilyVisibility: (familyId: string, enabled: boolean) =>
    requestJson<{
      ok: boolean;
      providerFamilyVisibility: Record<string, boolean>;
    }>(`/api/admin/provider-families/${encodeURIComponent(familyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  adminUpdateProviderFamilyBranding: (
    familyId: string,
    payload: {
      reset?: boolean;
      label?: string;
      shortLabel?: string;
      subtitle?: string;
      logoUrl?: string | null;
      badgeText?: string | null;
      badgeColor?: string | null;
    }
  ) =>
    requestJson<{
      ok: boolean;
      providerFamilyBranding: Record<
        string,
        {
          label?: string;
          shortLabel?: string;
          subtitle?: string;
          logoUrl?: string | null;
          badgeText?: string | null;
          badgeColor?: string | null;
        }
      >;
    }>(`/api/admin/provider-families/${encodeURIComponent(familyId)}/branding`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminBulkToggleFamilyModels: (familyId: string, isActive: boolean) =>
    requestJson<{ ok: boolean; affectedCount: number }>(
      `/api/admin/provider-families/${encodeURIComponent(familyId)}/models-toggle`,
      {
        method: 'POST',
        body: JSON.stringify({ isActive }),
      }
    ),

  adminCreateModel: (
    payload: Omit<
      AIModelRecord,
      | 'id'
      | 'providerSlug'
      | 'providerName'
      | 'providerConfigured'
      | 'providerActive'
      | 'accessibleOnCurrentPlan'
    >
  ) =>
    requestJson<{
      id: string;
      autoAddedProviderFamily?: { id: string; label: string; isNew: boolean } | null;
      providerFamilyVisibility?: Record<string, boolean>;
    }>('/api/admin/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateModel: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/admin/models/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteModel: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminPlans: () =>
    requestJson<{
      plans: SubscriptionPlanRecord[];
      promoCampaign?: PromoCampaignConfig;
      bdtRate?: number;
    }>('/api/admin/plans'),

  adminCreatePlan: (payload: Omit<SubscriptionPlanRecord, 'id' | 'updatedAt'>) =>
    requestJson<{ id: string }>('/api/admin/plans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdatePlan: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/admin/plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeletePlan: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/plans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminUpdatePromoCampaign: (payload: PromoCampaignConfig) =>
    requestJson<{ ok: boolean; promoCampaign: PromoCampaignConfig }>('/api/admin/promo-campaign', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminFinancials: () =>
    requestJson<{
      manualPayment?: ManualPaymentConfig;
      payments: PaymentRecord[];
      subscriptions: SubscriptionRecord[];
    }>('/api/admin/financials'),

  adminUpdateManualPaymentConfig: (payload: ManualPaymentConfig) =>
    requestJson<{ ok: boolean; manualPayment: ManualPaymentConfig }>(
      '/api/admin/manual-payment-config',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminUpdatePayment: (
    id: string,
    status: 'verified' | 'refunded' | 'failed',
    adminNote?: string
  ) =>
    requestJson<{ ok: boolean; status?: string; activated?: boolean }>(
      `/api/admin/payments/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(adminNote ? { adminNote } : {}) }),
      }
    ),

  adminUsageLogs: (params?: { q?: string; status?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ logs: UsageLogRecord[] }>(`/api/admin/usage-logs${suffix}`);
  },

  adminSettings: () =>
    requestJson<{
      settings: SystemSettingsMap;
      security: {
        totpEnabled: boolean;
        accessPinConfigured: boolean;
        activeAdminSessions: number;
        sessionTimeoutHours: number;
      };
      securityEvents: AdminSecurityEventRecord[];
      activityLogs: AdminActivityLogRecord[];
    }>('/api/admin/settings'),

  adminUpdateSettings: (payload: SystemSettingsMap) =>
    requestJson<{ ok: boolean; adminPortalPath?: string }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminTotpSetup: () =>
    requestJson<{ secret: string; otpauthUri: string }>('/api/admin/security/totp/setup', {
      method: 'POST',
    }),

  adminTotpEnable: (code: string) =>
    requestJson<{ ok: boolean }>('/api/admin/security/totp/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  adminTotpDisable: (code: string) =>
    requestJson<{ ok: boolean }>('/api/admin/security/totp/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  adminRevokeSessions: () =>
    requestJson<{ ok: boolean; revokedCount: number }>('/api/admin/security/revoke-sessions', {
      method: 'POST',
    }),

  adminGetTrioAgent: () =>
    requestJson<{
      config: TrioAgentConfig;
      visualBrowserConfig?: VisualBrowserConfig;
      models: AIModelRecord[];
      plans: SubscriptionPlanRecord[];
      providerFamilyBranding?: ProviderFamilyBrandingMap;
    }>('/api/admin/trio-agent'),

  adminSaveTrioAgent: (config: TrioAgentConfig & { visualBrowserConfig?: VisualBrowserConfig }) =>
    requestJson<{
      ok: boolean;
      config: TrioAgentConfig;
      visualBrowserConfig?: VisualBrowserConfig;
    }>('/api/admin/trio-agent', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  // User MCP (Model Context Protocol) Connectors
  getMcpServers: () => requestJson<McpWorkspaceStatus>('/api/mcp/servers'),

  createMcpServer: (payload: {
    name: string;
    description?: string;
    endpointUrl: string;
    authHeaderName?: string | null;
    authHeaderValue?: string | null;
  }) =>
    requestJson<{
      ok: boolean;
      server: McpServerRecord;
      discoveryOk: boolean;
      discoveryError: string | null;
    }>('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startMcpOAuthConnect: (payload: {
    presetId?: string;
    name: string;
    description?: string;
    endpointUrl: string;
  }) =>
    requestJson<
      | { mode: 'connected'; server: McpServerRecord; redirectUri: string }
      | { mode: 'oauth'; authorizeUrl: string; redirectUri: string }
      | { mode: 'manual_required'; reason: string; redirectUri: string }
    >('/api/mcp/oauth/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMotionVideoConfig: () =>
    requestJson<{
      enabled: boolean;
      planAllowed: boolean;
      planSlug?: string;
      allowedPlanSlugs?: string[];
      maxDurationSec: MotionDurationSec;
      scriptModelName: string;
      voiceoverEnabled: boolean;
      defaultVoiceName: MotionVoiceName;
      storyboardModelName: string;
      renderCodeModelName: string;
      adminModels?: Array<{ id: string; name: string }>;
      duoStoryModels?: Array<{ id: string; name: string }>;
      duoAnimationModels?: Array<{ id: string; name: string }>;
      defaultStoryModelId?: string;
      defaultAnimationModelId?: string;
    }>('/api/motion-video/config'),

  directProduceMotionVideo: (payload: {
    voiceoverInput: string;
    visualStyle: MotionVisualStyle;
    aspectRatio: MotionAspectRatio;
    durationSec: MotionDurationSec;
    motionDimension?: '2D' | '2.5D';
    voiceName?: MotionVoiceName;
    includeVoiceover?: boolean;
    showCaptions?: boolean;
    referenceImages?: string[];
    hasVideoFootage?: boolean;
    footageDurationSec?: number;
    footageFrames?: string[];
  }) =>
    requestJson<MotionProduceResult>('/api/motion-video/direct-produce', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateMotionVoiceoverScript: (payload: {
    topic: string;
    visualStyle: MotionVisualStyle;
    aspectRatio: MotionAspectRatio;
    durationSec: MotionDurationSec;
    voiceName: MotionVoiceName;
    includeVoiceover: boolean;
    referenceImageDataUrl?: string;
    referenceImages?: string[];
    hasVideoFootage?: boolean;
    footageDurationSec?: number;
    footageFrames?: string[];
  }) =>
    requestJson<{ script: MotionVoiceoverScript; modelDisplayName: string }>(
      '/api/motion-video/script',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  reviseMotionVoiceoverScript: (payload: {
    script: MotionVoiceoverScript;
    revisionPrompt: string;
    referenceImageDataUrl?: string;
    referenceImages?: string[];
  }) =>
    requestJson<{ script: MotionVoiceoverScript; modelDisplayName: string }>(
      '/api/motion-video/revise-script',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  produceMotionVoiceAndAnimation: (payload: {
    script: MotionVoiceoverScript;
    referenceImageDataUrl?: string;
    referenceImages?: string[];
    hasVideoFootage?: boolean;
    footageDurationSec?: number;
    footageFrames?: string[];
  }) =>
    requestJson<MotionProduceResult>('/api/motion-video/produce', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reviseMotionStoryboardAndAnimation: (payload: {
    storyboard: MotionStoryboard;
    revisionPrompt: string;
    referenceImageDataUrl?: string;
    referenceImages?: string[];
    hasVideoFootage?: boolean;
    footageFrames?: string[];
  }) =>
    requestJson<{
      storyboard: MotionStoryboard;
      renderCode: string;
      usedFallbackTemplate?: boolean;
      modelDisplayName: string;
    }>('/api/motion-video/revise-animation', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateMotionStoryboard: (payload: {
    topic: string;
    visualStyle: MotionVisualStyle;
    aspectRatio: MotionAspectRatio;
    durationSec: MotionDurationSec;
  }) =>
    requestJson<{ storyboard: MotionStoryboard; modelDisplayName: string }>(
      '/api/motion-video/storyboard',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  reviseMotionStoryboard: (payload: {
    storyboard: MotionStoryboard;
    revisionPrompt: string;
  }) =>
    requestJson<{ storyboard: MotionStoryboard; modelDisplayName: string }>(
      '/api/motion-video/revise',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  renderMotionVideoCode: (payload: {
    storyboard: MotionStoryboard;
    referenceImageDataUrl?: string;
    referenceImages?: string[];
    hasVideoFootage?: boolean;
  }) =>
    requestJson<MotionRenderResult>('/api/motion-video/render-code', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateMotionSceneTts: (payload: {
    text: string;
    voiceName?: MotionVoiceName;
    emotion?: string;
  }) =>
    requestJson<{
      audioDataUrl: string;
      audioDurationSec: number;
      engineLabel: string;
      resolvedEmotion?: string;
    }>('/api/motion-video/tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateStudioVoice: (payload: {
    text: string;
    voiceName?: MotionVoiceName;
    customVoiceId?: string;
    emotion?: string;
    provider?: 'auto' | 'elevenlabs' | 'cartesia' | 'gemini' | 'openai';
  }) =>
    requestJson<{
      audioDataUrl: string;
      audioDurationSec: number;
      engineLabel: string;
      resolvedEmotion?: string;
    }>('/api/voice-studio/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cloneStudioVoice: (payload: {
    name: string;
    audioBase64: string;
    mimeType?: string;
    fileName?: string;
  }) =>
    requestJson<{ voiceId: string; name: string }>('/api/voice-studio/clone', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  transcribeStudioAudio: (payload: {
    audioBase64: string;
    mimeType?: string;
    fileName?: string;
    languageCode?: string;
  }) =>
    requestJson<{ text: string; languageCode?: string; engineLabel: string }>(
      '/api/voice-studio/transcribe',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  generateSceneGraph: (payload: { prompt: string; stylePreset?: string }) =>
    requestJson<{ sceneGraph: import('../../shared/sceneGraph').SceneGraph; usedFallback: boolean }>(
      '/api/motion-video/scene-graph/generate',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  editSceneGraph: (payload: {
    sceneGraph: import('../../shared/sceneGraph').SceneGraph;
    instruction: string;
    activeSceneId?: string;
  }) =>
    requestJson<{ sceneGraph: import('../../shared/sceneGraph').SceneGraph; usedFallback: boolean }>(
      '/api/motion-video/scene-graph/edit',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  writeMotionVoiceoverScript: (payload: {
    prompt: string;
    modelId?: string;
    referenceUrl?: string;
    videoType?: import('../../shared/facetalk').FacetalkVideoType;
  }) =>
    requestJson<{
      voiceoverScript: string;
      modelDisplayName: string;
      usedFallback: boolean;
    }>('/api/motion-video/write-script', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateFacetalkAnimation: (payload: {
    script: string;
    durationInSeconds: number;
    aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
    modelId?: string;
    referenceUrl?: string;
    videoType?: import('../../shared/facetalk').FacetalkVideoType;
  }) =>
    requestJson<{
      plan: import('../../shared/facetalk').FacetalkAnimationPlan;
      usedFallback: boolean;
      modelDisplayName?: string;
    }>('/api/motion-video/generate-animation', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeMotionReference: (referenceUrl: string) =>
    requestJson<{ referenceSummary: string }>('/api/motion-video/analyze-reference', {
      method: 'POST',
      body: JSON.stringify({ referenceUrl }),
    }),

  editFacetalkAnimation: (payload: {
    currentPlan: import('../../shared/facetalk').FacetalkAnimationPlan;
    editInstruction: string;
    modelId?: string;
  }) =>
    requestJson<{
      plan: import('../../shared/facetalk').FacetalkAnimationPlan;
      usedFallback: boolean;
      modelDisplayName?: string;
    }>('/api/motion-video/edit-animation', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  planClaudeMotionWithGPT: (payload: {
    prompt: string;
    aspectRatio?: import('../../shared/claudeMotionArtifact').ClaudeMotionAspectRatio;
    style?: import('../../shared/claudeMotionArtifact').ClaudeMotionStyle;
    referenceUrl?: string;
    modelId?: string;
  }) =>
    requestJson<{
      plan: import('../../shared/claudeMotionArtifact').ClaudeMotionDirectorPlan;
      gptModelUsed: string;
      usedFallback: boolean;
    }>('/api/motion-video/claude-director/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateClaudeMotionArtifact: (payload: {
    script: string;
    durationInSeconds: number;
    aspectRatio: import('../../shared/claudeMotionArtifact').ClaudeMotionAspectRatio;
    style?: import('../../shared/claudeMotionArtifact').ClaudeMotionStyle;
    directorPlan?: import('../../shared/claudeMotionArtifact').ClaudeMotionDirectorPlan;
    referenceUrl?: string;
    modelId?: string;
  }) =>
    requestJson<{
      artifact: import('../../shared/claudeMotionArtifact').ClaudeMotionArtifact;
      claudeModelUsed: string;
      usedFallback: boolean;
    }>('/api/motion-video/claude-artifact/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  editClaudeMotionArtifact: (payload: {
    currentArtifact: import('../../shared/claudeMotionArtifact').ClaudeMotionArtifact;
    editInstruction: string;
    updatedScript?: string;
    updatedDurationInSeconds?: number;
    modelId?: string;
  }) =>
    requestJson<{
      artifact: import('../../shared/claudeMotionArtifact').ClaudeMotionArtifact;
      claudeModelUsed: string;
      usedFallback: boolean;
    }>('/api/motion-video/claude-artifact/edit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  planRawFootageFaceTalk: (payload: {
    prompt: string;
    durationInSeconds: number;
    aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
    speakerName?: string;
    storyModelId?: string;
    animationModelId?: string;
  }) =>
    requestJson<{
      plan: import('../../shared/facetalk').RawFootageFaceTalkPlan;
      storyModelUsed: string;
      animationModelUsed: string;
      usedFallback: boolean;
    }>('/api/motion-video/facetalk-footage/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startMotionVideoJob: (payload: {
    sessionId: string;
    prompt: string;
    aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
    storyModelId?: string;
    animationModelId?: string;
    continuityContext?: string;
    referenceUrl?: string;
    approvedPlan?: import('../../shared/claudeMotionArtifact').ClaudeMotionDirectorPlan;
  }) =>
    requestJson<{
      job: {
        id: string;
        sessionId: string;
        jobType: string;
        prompt: string;
        aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
        storyModelId: string;
        animationModelId: string;
        status:
          | 'queued'
          | 'planning'
          | 'voicing'
          | 'animating'
          | 'verifying'
          | 'completed'
          | 'failed'
          | 'canceled';
        progressPct: number;
        stageMessage: string;
        errorMessage?: string;
        hasResult: boolean;
        createdAt: string;
        updatedAt: string;
        completedAt?: string;
      };
    }>('/api/motion-video/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMotionVideoJobs: (limit = 30) =>
    requestJson<{
      jobs: Array<{
        id: string;
        sessionId: string;
        jobType: string;
        prompt: string;
        aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
        storyModelId: string;
        animationModelId: string;
        status:
          | 'queued'
          | 'planning'
          | 'voicing'
          | 'animating'
          | 'verifying'
          | 'completed'
          | 'failed'
          | 'canceled';
        progressPct: number;
        stageMessage: string;
        errorMessage?: string;
        hasResult: boolean;
        createdAt: string;
        updatedAt: string;
        completedAt?: string;
      }>;
    }>(`/api/motion-video/jobs?limit=${encodeURIComponent(String(limit))}`),

  getMotionVideoJob: (jobId: string) =>
    requestJson<{
      job: {
        id: string;
        sessionId: string;
        jobType: string;
        prompt: string;
        aspectRatio: import('../../shared/facetalk').FacetalkAspectRatio;
        storyModelId: string;
        animationModelId: string;
        status:
          | 'queued'
          | 'planning'
          | 'voicing'
          | 'animating'
          | 'verifying'
          | 'completed'
          | 'failed'
          | 'canceled';
        progressPct: number;
        stageMessage: string;
        errorMessage?: string;
        hasResult: boolean;
        createdAt: string;
        updatedAt: string;
        completedAt?: string;
        result?: {
          artifact: import('../../shared/claudeMotionArtifact').ClaudeMotionArtifact;
          audioUrl?: string;
          script: string;
          durationInSeconds: number;
          voiceWarning?: string;
          gptModelUsed?: string;
          claudeModelUsed?: string;
        };
      };
    }>(`/api/motion-video/jobs/${encodeURIComponent(jobId)}`),

  retryMotionVideoJob: (jobId: string) =>
    requestJson<{
      job: {
        id: string;
        sessionId: string;
        status:
          | 'queued'
          | 'planning'
          | 'voicing'
          | 'animating'
          | 'verifying'
          | 'completed'
          | 'failed'
          | 'canceled';
        progressPct: number;
        stageMessage: string;
        errorMessage?: string;
      };
    }>(`/api/motion-video/jobs/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    }),

  cancelMotionVideoJob: (jobId: string) =>
    requestJson<{
      job: {
        id: string;
        sessionId: string;
        status:
          | 'queued'
          | 'planning'
          | 'voicing'
          | 'animating'
          | 'verifying'
          | 'completed'
          | 'failed'
          | 'canceled';
        progressPct: number;
        stageMessage: string;
        errorMessage?: string;
      };
    }>(`/api/motion-video/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    }),

  adminGetMotionVideo: () =>
    requestJson<{
      config: MotionVideoAdminConfig;
      models: AIModelRecord[];
      plans: Array<{
        id: string;
        slug: string;
        name: string;
        tierLevel: number;
        isActive: boolean;
      }>;
      geminiVoiceoverReady: boolean;
      voiceProvidersReady?: {
        cartesia: boolean;
        elevenlabs: boolean;
        gemini: boolean;
        openai: boolean;
      };
      resolved: {
        script: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
        storyboard: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
        renderCode: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
      };
    }>('/api/admin/motion-video'),

  adminUpdateMotionVideo: (config: MotionVideoAdminConfig) =>
    requestJson<{
      ok: boolean;
      config: MotionVideoAdminConfig;
      geminiVoiceoverReady: boolean;
      voiceProvidersReady?: {
        cartesia: boolean;
        elevenlabs: boolean;
        gemini: boolean;
        openai: boolean;
      };
      resolved: {
        script: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
        storyboard: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
        renderCode: { id: string; displayName: string; modelKey: string; providerSlug: string } | null;
      };
    }>('/api/admin/motion-video', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  adminListCartesiaVoices: () =>
    requestJson<{
      ok: boolean;
      configured: boolean;
      configuredVoiceIdEnv: boolean;
      voices: Array<{
        id: string;
        name: string;
        language: string;
        description?: string;
      }>;
      error?: string;
    }>('/api/admin/motion-video/cartesia-voices'),

  adminTestMotionVoice: (payload: {
    provider: 'auto' | 'cartesia' | 'elevenlabs' | 'gemini' | 'openai';
    voiceName?: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
    cartesiaVoiceId?: string;
    text?: string;
  }) =>
    requestJson<{
      ok: boolean;
      provider: string;
      engineLabel?: string;
      audioDurationSec?: number;
      error?: string;
      voiceProvidersReady?: {
        cartesia: boolean;
        elevenlabs: boolean;
        gemini: boolean;
        openai: boolean;
      };
    }>('/api/admin/motion-video/test-voice', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getFileStudioConfig: () =>
    requestJson<{
      enabled: boolean;
      allowed: boolean;
      planSlug: string;
      enabledFormats: string[];
      imageMode: 'hybrid' | 'free-only' | 'design-only' | 'paid-first';
      fileCreditCost: number;
      imageCreditCost: number;
      maxDailyGenerations: number;
      usedToday: number;
      imageProvidersReady: {
        freeKeyless: boolean;
        builtInDesign: boolean;
        paidImageApi: boolean;
        paidModelName: string | null;
      };
    }>('/api/file-studio/config'),

  listFileStudioItems: () =>
    requestJson<{ items: import('../../shared/fileStudio').FileStudioItemRecord[] }>(
      '/api/file-studio/items'
    ),

  getFileStudioItem: (itemId: string) =>
    requestJson<{ item: import('../../shared/fileStudio').FileStudioItemRecord }>(
      `/api/file-studio/items/${encodeURIComponent(itemId)}`
    ),

  generateFileStudioItem: (payload: {
    prompt: string;
    format: import('../../shared/fileStudio').FileStudioFormat;
    aspectRatio?: import('../../shared/fileStudio').FileStudioAspectRatio;
    imageStyle?: import('../../shared/fileStudio').FileStudioImageStyle;
  }) =>
    requestJson<{
      item: import('../../shared/fileStudio').FileStudioItemRecord;
      creditsBalance?: number;
    }>('/api/file-studio/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  exportFileStudioItemAs: (
    itemId: string,
    targetFormat: Exclude<import('../../shared/fileStudio').FileStudioFormat, 'image' | 'svg'>
  ) =>
    requestJson<{
      exported: {
        fileName: string;
        mimeType: string;
        binaryBase64: string;
        sizeBytes: number;
      };
    }>(`/api/file-studio/items/${encodeURIComponent(itemId)}/export`, {
      method: 'POST',
      body: JSON.stringify({ targetFormat }),
    }),

  deleteFileStudioItem: (itemId: string) =>
    requestJson<{ ok: boolean }>(`/api/file-studio/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    }),

  adminGetFileStudio: () =>
    requestJson<{
      config: import('../../shared/fileStudio').FileStudioAdminConfig;
      models: AIModelRecord[];
      plans: Array<{
        id: string;
        slug: string;
        name: string;
        tierLevel: number;
        isActive: boolean;
      }>;
      imageProvidersReady: {
        freeKeyless: boolean;
        builtInDesign: boolean;
        paidImageApi: boolean;
        paidModelName: string | null;
      };
      resolvedModel: {
        id: string;
        displayName: string;
        modelKey: string;
        providerSlug: string;
      };
    }>('/api/admin/file-studio'),

  adminUpdateFileStudio: (config: import('../../shared/fileStudio').FileStudioAdminConfig) =>
    requestJson<{
      ok: boolean;
      config: import('../../shared/fileStudio').FileStudioAdminConfig;
      imageProvidersReady: {
        freeKeyless: boolean;
        builtInDesign: boolean;
        paidImageApi: boolean;
        paidModelName: string | null;
      };
      resolvedModel: {
        id: string;
        displayName: string;
        modelKey: string;
        providerSlug: string;
      };
    }>('/api/admin/file-studio', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  adminTestFileStudioImage: (payload?: {
    prompt?: string;
    style?: import('../../shared/fileStudio').FileStudioImageStyle;
  }) =>
    requestJson<{
      ok: boolean;
      engineLabel?: string;
      mimeType?: string;
      sizeBytes?: number;
      previewKind?: string;
      error?: string;
      imageProvidersReady?: {
        freeKeyless: boolean;
        builtInDesign: boolean;
        paidImageApi: boolean;
        paidModelName: string | null;
      };
    }>('/api/admin/file-studio/test-image', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  updateMcpServer: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      endpointUrl?: string;
      authHeaderName?: string | null;
      authHeaderValue?: string | null;
      clearAuthHeader?: boolean;
      isEnabled?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; server: McpServerRecord }>(
      `/api/mcp/servers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  testMcpServer: (id: string) =>
    requestJson<{
      ok: boolean;
      detail: string;
      error: string | null;
      server: McpServerRecord;
    }>(`/api/mcp/servers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  deleteMcpServer: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // User Custom Skills (GPT / Gemini / Claude compatible)
  getSkills: () => requestJson<{ skills: UserSkillRecord[] }>('/api/skills'),

  createSkill: (payload: {
    name: string;
    description?: string;
    instructions: string;
    sourceType?: UserSkillSourceType;
    isEnabled?: boolean;
  }) =>
    requestJson<{ ok: boolean; skill: UserSkillRecord }>('/api/skills', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importSkill: (payload: {
    fileName?: string;
    contentBase64?: string;
    rawText?: string;
    sourceType?: UserSkillSourceType;
  }) =>
    requestJson<{ ok: boolean; skill: UserSkillRecord }>('/api/skills/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncSkillsFromCloud: (skills: UserSkillRecord[]) =>
    requestJson<{ ok: boolean; skills: UserSkillRecord[] }>('/api/skills/sync', {
      method: 'POST',
      body: JSON.stringify({ skills }),
    }),

  updateSkill: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      instructions?: string;
      sourceType?: UserSkillSourceType;
      isEnabled?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; skill: UserSkillRecord }>(`/api/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSkill: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Admin MCP Control Center
  adminGetMcp: () =>
    requestJson<{
      config: McpGlobalConfig;
      servers: McpServerRecord[];
      customUserServerCount: number;
      plans: Array<{
        id: string;
        slug: string;
        name: string;
        tierLevel: number;
        isActive: boolean;
      }>;
    }>('/api/admin/mcp'),

  adminSaveMcpConfig: (config: McpGlobalConfig) =>
    requestJson<{ ok: boolean; config: McpGlobalConfig }>('/api/admin/mcp/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  adminCreateMcpServer: (payload: {
    name: string;
    description?: string;
    endpointUrl: string;
    authHeaderName?: string | null;
    authHeaderValue?: string | null;
    isEnabled?: boolean;
    isVerified?: boolean;
    allowedPlanSlugs?: string[];
  }) =>
    requestJson<{
      ok: boolean;
      server: McpServerRecord;
      discoveryOk: boolean;
      discoveryError: string | null;
    }>('/api/admin/mcp/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateMcpServer: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      endpointUrl?: string;
      authHeaderName?: string | null;
      authHeaderValue?: string | null;
      clearAuthHeader?: boolean;
      isEnabled?: boolean;
      isVerified?: boolean;
      allowedPlanSlugs?: string[];
    }
  ) =>
    requestJson<{ ok: boolean; server: McpServerRecord }>(
      `/api/admin/mcp/servers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  adminTestMcpServer: (id: string) =>
    requestJson<{
      ok: boolean;
      detail: string;
      error: string | null;
      server: McpServerRecord;
    }>(`/api/admin/mcp/servers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  adminDeleteMcpServer: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminCloudSnapshot: () => requestJson<AdminCloudSnapshot>('/api/admin/cloud-snapshot'),

  adminGuardianReport: () =>
    requestJson<{
      report: {
        generatedAt: string;
        safetyScore: number;
        metrics: {
          totalUsers: number;
          newUsers24h: number;
          totalRequests24h: number;
          errorRequests24h: number;
          pendingPayments: number;
          failedLogins24h: number;
          securityEvents24h: number;
          activeModelsCount: number;
          newMarketModelsCount: number;
        };
        alerts: Array<{
          id: string;
          severity: 'critical' | 'warning' | 'info' | 'opportunity';
          category: 'safety' | 'user-issue' | 'market' | 'upgrade';
          title: string;
          detail: string;
          actionHint?: string;
        }>;
        userIssues: Array<{
          mode: string;
          modelId: string;
          errorCount: number;
          lastErrorAt: string;
        }>;
        marketModels: Array<{
          modelKey: string;
          name: string;
          kind: 'chat' | 'image' | 'video';
          description: string;
          pricingLabel: string;
        }>;
        upgradeSuggestions: string[];
      };
    }>('/api/admin/guardian/report'),

  adminGuardianScan: () =>
    requestJson<{
      report: Awaited<ReturnType<typeof api.adminGuardianReport>>['report'];
    }>('/api/admin/guardian/scan', { method: 'POST' }),

  adminGuardianChat: (payload: {
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  }) =>
    requestJson<{ reply: string; modelUsed: string }>('/api/admin/guardian/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGuardianAddModel: (payload: {
    modelKey: string;
    name: string;
    kind: 'chat' | 'image' | 'video';
    description?: string;
  }) =>
    requestJson<{ ok: boolean; id: string; displayName: string }>(
      '/api/admin/guardian/add-model',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminCloudRestore: (payload: CloudRestorePayload) =>
    requestJson<{
      ok: boolean;
      restored: boolean;
      sections: string[];
      snapshot: AdminCloudSnapshot;
    }>('/api/admin/cloud-restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminRegisterCloudToken: (idToken: string) =>
    requestJson<{ ok: boolean; email: string; expiresAtMs: number }>('/api/admin/cloud-token', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
      silentAuth: true,
    }),
};

export interface StreamChatCallbacks {
  onMeta?: (meta: {
    conversationId: string;
    userMessageId: string | null;
    modelId: string;
    modelName: string;
  }) => void;
  onAgentStage?: (stage: AgentStageEvent) => void;
  onAgentStep?: (step: AgentStepEvent) => void;
  onMedia?: (media: GeneratedMediaItem) => void;
  onReasoning?: (deltaText: string) => void;
  onGrounding?: (sources: GroundingSource[]) => void;
  onChunk: (deltaText: string) => void;
  onDone: (summary: {
    conversationId: string;
    assistantMessageId: string;
    usageLogId?: string;
    providerSlug?: string;
    inputTokens: number;
    outputTokens: number;
    creditsUsed: number;
    estimatedCostUsd?: number;
    creditsBalance: number;
    latencyMs: number;
    agentSteps?: AgentStepEvent[];
    generatedMedia?: GeneratedMediaItem[];
    reasoningText?: string;
    groundingSources?: GroundingSource[];
    quotaStatus?: UserQuotaStatus;
  }) => void;
  onError: (message: string) => void;
}

interface SseStreamConsumerCallbacks {
  onMeta?: (meta: any) => void;
  onAgentStage?: (stage: AgentStageEvent) => void;
  onAgentStep?: (step: AgentStepEvent) => void;
  onMedia?: (media: GeneratedMediaItem) => void;
  onReasoning?: (text: string) => void;
  onGrounding?: (sources: GroundingSource[]) => void;
  onChunk: (delta: string) => void;
  onDone: (summary: any) => void;
  onError: (message: string) => void;
}

async function consumeSseEventStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal | undefined,
  callbacks: SseStreamConsumerCallbacks
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';
  let receivedTerminalEvent = false;

  const processLines = (lines: string[]) => {
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) {
        currentEvent = 'message';
        continue;
      }
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        try {
          const parsed = JSON.parse(jsonStr);
          if (currentEvent === 'meta') {
            callbacks.onMeta?.(parsed);
          } else if (currentEvent === 'agent') {
            callbacks.onAgentStage?.(parsed as AgentStageEvent);
          } else if (currentEvent === 'agent_step') {
            callbacks.onAgentStep?.(parsed as AgentStepEvent);
          } else if (currentEvent === 'media') {
            callbacks.onMedia?.(parsed as GeneratedMediaItem);
          } else if (currentEvent === 'reasoning') {
            if (parsed.text) callbacks.onReasoning?.(String(parsed.text));
          } else if (currentEvent === 'grounding') {
            if (Array.isArray(parsed.sources)) {
              callbacks.onGrounding?.(parsed.sources as GroundingSource[]);
            }
          } else if (currentEvent === 'chunk') {
            callbacks.onChunk(parsed.text || '');
          } else if (currentEvent === 'done') {
            receivedTerminalEvent = true;
            callbacks.onDone(parsed);
          } else if (currentEvent === 'error') {
            receivedTerminalEvent = true;
            callbacks.onError(parsed.error || 'AI generation error.');
          }
        } catch {
          // Ignore malformed event chunk
        }
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLines(buffer.split('\n'));
      }
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    processLines(lines);
  }

  if (!receivedTerminalEvent && !signal?.aborted) {
    callbacks.onError('Streaming connection closed before completion.');
  }
}

export async function streamChatRequest(
  payload: {
    conversationId?: string;
    projectId?: string | null;
    modelId: string;
    mode: WorkspaceMode;
    agentMode?: CodingAgentMode;
    capability?: UnifiedCapabilityMode;
    agentEnabled?: boolean;
    webSearchEnabled?: boolean;
    reasoningEffort?: ReasoningEffortLevel;
    thinkingBudgetTokens?: number;
    structuredOutput?: StructuredOutputConfig;
    mcpServerIds?: string[];
    skillIds?: string[];
    content: string;
    autoMode?: boolean;
    modeOptions?: Record<string, string>;
    attachments?: AttachmentPayload[];
    idempotencyKey?: string;
    replaceFromMessageId?: string;
    regenerate?: boolean;
    isVoiceMode?: boolean;
  },
  callbacks: StreamChatCallbacks,
  signal: AbortSignal
): Promise<void> {
  if (!authToken && hasActiveSession && !signal.aborted) {
    await recoverSessionTokenSingleFlight();
  }

  const doStreamFetch = () => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Guest-Id': guestClientId,
      'X-Requested-With': 'fetch',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return fetch('/api/chat/stream', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  };

  let res = await doStreamFetch();
  let attemptedProxyRetry = false;
  let attemptedSessionRecovery = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    const contentType = res.headers.get('content-type') || '';
    const isHtml = /text\/html/i.test(contentType);
    if (res.ok && !isHtml) {
      break;
    }

    const rawText = await res.text().catch(() => '');
    let errBody: { error?: string; code?: string } = {};
    try {
      errBody = rawText ? (JSON.parse(rawText) as { error?: string; code?: string }) : {};
    } catch {
      errBody = {};
    }
    const isHtmlBody = isHtml || /^\s*<!doctype|^\s*<html/i.test(rawText);
    const rawErrMsg = errBody.error || `Request failed (${res.status})`;

    if (
      !attemptedProxyRetry &&
      shouldRetryRedirectedMutation({
        method: 'POST',
        status: res.status,
        redirected: res.redirected,
        contentType,
        errorCode: errBody.code,
        errorMessage: rawErrMsg,
        isHtmlResponse: isHtmlBody,
      })
    ) {
      attemptedProxyRetry = true;
      await warmUpProxySession(signal);
      res = await doStreamFetch();
      continue;
    }

    if (
      res.status === 401 &&
      !attemptedSessionRecovery &&
      !signal.aborted &&
      (!errBody.code || errBody.code === 'SESSION_INVALID')
    ) {
      attemptedSessionRecovery = true;
      const recoveredToken = await recoverSessionTokenSingleFlight();
      if (recoveredToken) {
        authToken = recoveredToken;
        hasActiveSession = true;
        res = await doStreamFetch();
        continue;
      }
    }

    const errMsg = formatProxyRecoveryError(rawErrMsg, errBody.code, isHtmlBody);
    if (!signal.aborted) {
      handleSessionExpiredIfApplicable('/api/chat/stream', res.status, errMsg, errBody.code);
    }
    callbacks.onError(errMsg);
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError('Server did not return a stream.');
    return;
  }

  await consumeSseEventStream(reader, signal, callbacks);
}

export interface GuestStreamCallbacks {
  onAgentStage?: (stage: AgentStageEvent) => void;
  onAgentStep?: (step: AgentStepEvent) => void;
  onMedia?: (media: GeneratedMediaItem) => void;
  onReasoning?: (deltaText: string) => void;
  onGrounding?: (sources: GroundingSource[]) => void;
  onChunk: (deltaText: string) => void;
  onDone: (summary: {
    assistantMessageId: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    agentSteps?: AgentStepEvent[];
    reasoningText?: string;
    groundingSources?: GroundingSource[];
    used: number;
    remaining: number;
    limit: number;
    allowed: boolean;
  }) => void;
  onLimitReached: (message: string, quota: { used: number; remaining: number; limit: number }) => void;
  onError: (message: string) => void;
}

export async function streamGuestChatRequest(
  payload: {
    content: string;
    modelId?: string;
    autoMode?: boolean;
    mode: 'chat' | 'writing' | 'coding';
    agentMode?: CodingAgentMode;
    capability?: UnifiedCapabilityMode;
    agentEnabled?: boolean;
    webSearchEnabled?: boolean;
    reasoningEffort?: ReasoningEffortLevel;
    thinkingBudgetTokens?: number;
    modeOptions?: Record<string, string>;
    isVoiceMode?: boolean;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  callbacks: GuestStreamCallbacks,
  signal: AbortSignal
): Promise<void> {
  const doGuestFetch = () =>
    fetch('/api/chat/guest-stream', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Guest-Id': guestClientId,
      },
      body: JSON.stringify(payload),
      signal,
    });

  let res = await doGuestFetch();

  for (let attempt = 0; attempt < 2; attempt++) {
    const contentType = res.headers.get('content-type') || '';
    const isHtml = /text\/html/i.test(contentType);
    if (res.ok && !isHtml) {
      break;
    }

    const rawText = await res.text().catch(() => '');
    let errBody: {
      code?: string;
      error?: string;
      used?: number;
      remaining?: number;
      limit?: number;
    } = {};
    try {
      errBody = rawText ? (JSON.parse(rawText) as typeof errBody) : {};
    } catch {
      errBody = {};
    }
    const isHtmlBody = isHtml || /^\s*<!doctype|^\s*<html/i.test(rawText);
    const rawErrMsg = errBody.error || `Request failed (${res.status})`;

    if (
      attempt === 0 &&
      shouldRetryRedirectedMutation({
        method: 'POST',
        status: res.status,
        redirected: res.redirected,
        contentType,
        errorCode: errBody.code,
        errorMessage: rawErrMsg,
        isHtmlResponse: isHtmlBody,
      })
    ) {
      await warmUpProxySession(signal);
      res = await doGuestFetch();
      continue;
    }

    if (res.status === 401 && errBody.code === 'GUEST_LIMIT_REACHED') {
      callbacks.onLimitReached(
        errBody.error || 'You have used all free guest chats. Log in or sign up to continue.',
        {
          used: errBody.used ?? 5,
          remaining: errBody.remaining ?? 0,
          limit: errBody.limit ?? 5,
        }
      );
      return;
    }

    callbacks.onError(formatProxyRecoveryError(rawErrMsg, errBody.code, isHtmlBody));
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError('Server did not return a stream.');
    return;
  }

  await consumeSseEventStream(reader, signal, callbacks);
}

export async function createPreviewSession(payload: {
  sessionId?: string;
  title: string;
  kind: 'html' | 'react' | 'svg' | 'code';
  framework?: string;
  entryFilePath?: string;
  files: Array<{ path: string; language: string; content: string }>;
}): Promise<{
  sessionId: string;
  url: string;
  routes: string[];
  compileError?: string;
  compileTimeMs?: number;
}> {
  return requestJson('/api/preview/session', {
    method: 'POST',
    body: JSON.stringify(payload),
    silentAuth: true,
  });
}
