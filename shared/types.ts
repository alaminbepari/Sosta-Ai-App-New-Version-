import type { AgentStepEvent } from './agentPipeline';
import type { PlanQuotaLimits, UserQuotaStatus } from './quotaPolicy';

export type { PlanQuotaLimits, UserQuotaStatus };

import type { AppColorThemeId } from './appThemes';

export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type WorkspaceMode = 'chat' | 'writing' | 'coding' | 'file';
export type BillingCycle = 'monthly' | 'yearly';
export type PaymentGateway = 'manual' | (string & {});
export type ManualPaymentMethod = 'bkash' | 'nagad';
export type ManualAccountType = 'personal' | 'merchant' | 'agent';
export type ModelCapability = 'chat' | 'writing' | 'coding' | 'vision' | 'image' | 'video' | 'reasoning';
export type ImageAspectRatio = '1:1' | '16:9' | '4:3' | '3:4' | '9:16' | '1:4' | '1:8' | '4:1' | '8:1';
export type ImageResolution = '1K' | '2K' | '4K';
export type ProviderSlug =
  | 'google'
  | 'openrouter'
  | 'freemodel'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | (string & {});

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  creditsBalance: number;
  topupCredits?: number;
  dailyCreditsUsed?: number;
  dailyCreditLimit?: number;
  weeklyCreditsUsed?: number;
  weeklyCreditLimit?: number;
  planId: string;
  planName: string;
  planSlug: string;
  planMonthlyCredits: number;
  billingCycle: BillingCycle;
  cycleRenewsAt: string;
  defaultModelId: string;
  hasPassword?: boolean;
  createdAt: string;
  adminPortalPath?: string;
  quotaStatus?: UserQuotaStatus;
}

export interface AttachmentPayload {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'text' | 'pdf' | 'audio';
  dataBase64?: string;
  textContent?: string;
}

export interface GroundingSource {
  title?: string;
  url: string;
}

export interface StructuredOutputConfig {
  name: string;
  description?: string;
  schema: Record<string, unknown>;
  strict?: boolean;
}

export interface ProjectRecord {
  id: string;
  userId: string;
  name: string;
  conversationCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  mode: WorkspaceMode;
  modelId: string;
  isSaved: boolean;
  isPinned: boolean;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface GeneratedMediaItem {
  id: string;
  kind: 'image' | 'video' | 'file';
  url: string;
  prompt: string;
  revisedPrompt?: string | null;
  aspectRatio?: string;
  duration?: string;
  modelId?: string;
  modelName?: string;
  fileItemId?: string;
  fileFormat?: import('./fileStudio').FileStudioFormat;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  previewKind?: 'document' | 'spreadsheet' | 'presentation' | 'code' | 'html' | 'svg' | 'image';
  engineLabel?: string;
  altFormats?: Array<Exclude<import('./fileStudio').FileStudioFormat, 'image' | 'svg'>>;
}

export type ReasoningEffortLevel = 'off' | 'low' | 'medium' | 'high' | 'xhigh';

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelId: string | null;
  attachments: AttachmentPayload[];
  inputTokens: number;
  outputTokens: number;
  creditsCharged: number;
  feedback?: 'like' | 'dislike' | null;
  agentSteps?: AgentStepEvent[];
  generatedMedia?: GeneratedMediaItem[];
  reasoningText?: string;
  groundingSources?: GroundingSource[];
  createdAt: string;
}

export interface AIProviderRecord {
  id: string;
  slug: ProviderSlug;
  name: string;
  baseUrl: string;
  envKeyName: string;
  isConfigured: boolean;
  isActive: boolean;
  timeoutMs: number;
  maxRetries: number;
  rateLimitRpm: number;
  updatedAt: string;
}

export interface AIModelRecord {
  id: string;
  providerId: string;
  providerSlug: ProviderSlug;
  providerName: string;
  providerConfigured: boolean;
  providerActive: boolean;
  modelKey: string;
  displayName: string;
  description: string;
  capabilities: ModelCapability[];
  creditCostBase: number;
  creditCostPer1kTokens: number;
  providerInputCostPer1m: number;
  providerOutputCostPer1m: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  minPlanTier: number;
  isActive: boolean;
  assignedFamilyId?: string | null;
  logoUrl?: string | null;
  accessibleOnCurrentPlan?: boolean;
}

export interface SubscriptionPlanRecord {
  id: string;
  slug: string;
  name: string;
  targetAudience: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  monthlyCredits: number;
  allowedModelIds: string[];
  maxInputTokens: number;
  maxOutputTokens: number;
  maxFileSizeMb: number;
  dailyRequestLimit: number;
  quotaLimits?: PlanQuotaLimits;
  features: string[];
  tierLevel: number;
  isActive: boolean;
  updatedAt: string;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  planId: string;
  planName?: string;
  billingCycle: BillingCycle;
  status: 'active' | 'canceled' | 'expired' | 'past_due';
  gateway: PaymentGateway;
  externalSubId: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  createdAt: string;
}

export interface UsageLogRecord {
  id: string;
  userId: string;
  userEmail?: string;
  conversationId: string | null;
  modelId: string;
  modelName?: string;
  providerSlug: string;
  providerName?: string;
  mode: string;
  inputTokens: number;
  outputTokens: number;
  creditsUsed: number;
  estimatedCostUsd: number;
  latencyMs: number;
  status: 'success' | 'error' | 'aborted';
  errorMessage: string | null;
  createdAt: string;
}

export interface CreditTransactionRecord {
  id: string;
  userId: string;
  amount: number;
  balanceAfter: number;
  type: 'usage' | 'cycle_reset' | 'admin_adjustment' | 'plan_upgrade' | 'refund';
  description: string;
  createdAt: string;
}

export interface ManualPaymentConfig {
  enabled: boolean;
  bkashEnabled: boolean;
  bkashNumber: string;
  bkashAccountType: ManualAccountType;
  nagadEnabled: boolean;
  nagadNumber: string;
  nagadAccountType: ManualAccountType;
  bdtRate: number;
  instructions: string;
}

export interface ManualPaymentMeta {
  manualMethod: ManualPaymentMethod;
  senderNumber: string;
  trxId: string;
  bdtAmount: number;
  bdtRate: number;
  receiverNumber: string;
  accountType: ManualAccountType;
  note?: string;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  originalAmountUsd?: number;
  discountPercent?: number;
  promoTitle?: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  userEmail?: string;
  planId: string;
  planName?: string;
  billingCycle: BillingCycle;
  amountUsd: number;
  currency: string;
  gateway: PaymentGateway;
  gatewaySessionId: string | null;
  status: 'pending' | 'verified' | 'failed' | 'refunded' | 'unconfigured_gateway';
  manualMeta?: ManualPaymentMeta | null;
  createdAt: string;
}

export interface CreditPackRecord {
  id: string;
  name: string;
  credits: number;
  priceUsd: number;
  badge?: string;
  description?: string;
  isActive: boolean;
}

export interface PromoCampaignConfig {
  enabled: boolean;
  title: string;
  badgeText: string;
  discountPercent: number;
  appliesToCycle: 'both' | 'monthly' | 'yearly';
  targetPlanIds: string[];
  endsAt: string | null;
}

export interface RuntimeConfigMap {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  announcementEnabled: boolean;
  announcementText: string;
  guestChatEnabled: boolean;
  guestChatLimit: number;
  voiceChatEnabled: boolean;
  imageStudioEnabled: boolean;
  videoStudioEnabled: boolean;
  fileUploadEnabled: boolean;
  defaultNewUserModelId: string;
  backgroundModelId?: string;
  appColorTheme?: AppColorThemeId;
  voiceServerAvailable?: boolean;
  voiceCloningAvailable?: boolean;
  openrouterProfitMarginPercent?: number;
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
  promoCampaign?: PromoCampaignConfig;
  creditPacks?: CreditPackRecord[];
  yearlyDiscountBadgePercent?: number;
}

export interface SystemSettingsMap extends RuntimeConfigMap {
  siteName: string;
  tagline: string;
  supportEmail: string;
  allowRegistration: boolean;
  defaultFreeCredits: number;
  globalSystemPrompt: string;
  adminGoogleOnly?: boolean;
  adminPortalPath?: string;
  manualPayment?: ManualPaymentConfig;
}

export interface AdminSecurityEventRecord {
  id: string;
  eventType: string;
  emailMasked: string;
  ipAddress: string;
  success: boolean;
  details: string;
  createdAt: string;
}

export interface AdminActivityLogRecord {
  id: string;
  adminUserId: string;
  adminEmail?: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface MediaGalleryItem {
  id: string;
  kind: 'image' | 'video';
  prompt: string;
  revisedPrompt?: string | null;
  modelId: string;
  modelName: string;
  aspectRatio: string;
  resolution?: string | null;
  duration?: string | null;
  interactionId?: string | null;
  mimeType: string;
  mediaDataUrl: string;
  creditsUsed: number;
  createdAt: string;
}

export type McpConnectorType =
  | 'builtin_web'
  | 'builtin_context7'
  | 'builtin_github'
  | 'remote_http';

export interface McpToolSummary {
  name: string;
  description: string;
  inputSchema?: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpServerRecord {
  id: string;
  ownerUserId: string | null;
  scope: 'global' | 'user';
  slug: string;
  name: string;
  description: string;
  connectorType: McpConnectorType;
  endpointUrl: string;
  authHeaderName: string;
  hasAuthHeader: boolean;
  enabled: boolean;
  allowedPlanSlugs: string[];
  discoveredTools: McpToolSummary[];
  lastTestedAt: string | null;
  lastStatus: 'ready' | 'connected' | 'error' | 'untested';
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface McpBuiltinConnectorState {
  isEnabled: boolean;
  allowedPlanSlugs: string[];
}

export interface McpGlobalConfig {
  enabled: boolean;
  allowCustomUserServers: boolean;
  allowedPlanSlugs: string[];
  maxCustomServersPerUser: number;
  maxToolCallsPerTurn: number;
  builtinConnectorStates?: Record<string, McpBuiltinConnectorState>;
}

export interface McpWorkspaceStatus {
  enabled: boolean;
  planAllowed: boolean;
  allowCustomUserServers: boolean;
  maxCustomServersPerUser: number;
  planSlug: string;
  servers: McpServerRecord[];
}

export type UserSkillSourceType =
  | 'custom'
  | 'skill_md'
  | 'claude_skill'
  | 'gpt_instruction'
  | 'gemini_gem';

export interface UserSkillRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  instructions: string;
  sourceType: UserSkillSourceType;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserMemoryRecord {
  id: string;
  userId: string;
  content: string;
  category: string;
  sourceConversationId?: string | null;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserCustomInstructions {
  userId: string;
  aboutUser: string;
  responseStyle: string;
  autoMemoryEnabled: boolean;
  autoCompactionEnabled: boolean;
  promptCachingEnabled: boolean;
  updatedAt: string;
}

export interface ProjectKnowledgeDoc {
  id: string;
  projectId: string;
  userId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeepResearchSource {
  title: string;
  url: string;
  snippet?: string;
}

export interface DeepResearchRun {
  id: string;
  userId: string;
  conversationId?: string | null;
  query: string;
  status: 'running' | 'completed' | 'failed';
  plan: string[];
  sources: DeepResearchSource[];
  reportMarkdown: string;
  modelId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CodeExecutionResult {
  id: string;
  language: 'python' | 'javascript' | 'typescript';
  code: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  artifacts: Array<{ name: string; mimeType: string; dataBase64: string }>;
}
