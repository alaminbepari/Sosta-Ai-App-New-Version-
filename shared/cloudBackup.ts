import type {
  AutomatedGatewayConfig,
  ManualPaymentConfig,
  McpConnectorType,
  McpGlobalConfig,
  McpToolSummary,
  PromoCampaignConfig,
} from './types';
import type { MotionVideoAdminConfig } from './motionVideo';
import type { FileStudioAdminConfig } from './fileStudio';
import type { TrioAgentConfig, VisualBrowserConfig } from './agentPipeline';
import type { ProviderFamilyBrandingMap, ProviderFamilyVisibilityMap } from './providerFamilies';
import type { PlanQuotaLimits } from './quotaPolicy';

export interface CloudProviderBackupItem {
  id: string;
  slug: string;
  name: string;
  baseUrl: string;
  envKeyName: string;
  isActive: boolean;
  timeoutMs: number;
  maxRetries: number;
  rateLimitRpm: number;
  updatedAt: string;
}

export interface CloudModelBackupItem {
  id: string;
  providerId: string;
  modelKey: string;
  displayName: string;
  description: string;
  capabilities: string[];
  creditCostBase: number;
  creditCostPer1kTokens: number;
  providerInputCostPer1m: number;
  providerOutputCostPer1m: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  minPlanTier: number;
  isActive: boolean;
  assignedFamilyId: string | null;
  logoUrl: string | null;
  updatedAt: string;
}

export interface CloudPlanBackupItem {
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
  quotaLimits: PlanQuotaLimits;
  features: string[];
  tierLevel: number;
  isActive: boolean;
  updatedAt: string;
}

export interface CloudPlatformSettingsPayload {
  siteName: string;
  tagline: string;
  supportEmail: string;
  allowRegistration: boolean;
  defaultFreeCredits: number;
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
  backgroundModelId: string;
  openrouterProfitMarginPercent: number;
  globalSystemPrompt: string;
  providerFamilyVisibility: ProviderFamilyVisibilityMap;
  providerFamilyBranding: ProviderFamilyBrandingMap;
  promoCampaign: PromoCampaignConfig;
  trioAgentConfig: TrioAgentConfig;
  visualBrowserConfig: VisualBrowserConfig;
  motionVideoConfig: MotionVideoAdminConfig;
  fileStudioConfig?: FileStudioAdminConfig;
  mcpGlobalConfig: McpGlobalConfig;
  modelCount: number;
  planCount: number;
}

export interface CloudCatalogPayload {
  providers: CloudProviderBackupItem[];
  models: CloudModelBackupItem[];
  plans: CloudPlanBackupItem[];
}

export interface CloudAdminSecurityPayload {
  adminPortalPath: string;
  adminGoogleOnly: boolean;
}

export interface CloudMcpServerBackupItem {
  id: string;
  name: string;
  description: string;
  connectorType: McpConnectorType;
  endpointUrl: string;
  authHeaderName: string | null;
  isEnabled: boolean;
  isVerified: boolean;
  allowedPlanSlugs: string[];
  discoveredTools: McpToolSummary[];
  lastStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudUserBackupItem {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  creditsBalance: number;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  cycleRenewsAt: string;
  defaultModelId: string;
  phone: string | null;
  totpEnabled: boolean;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
  /** True when synthesized solely from Firestore /users/{uid} profile (no authoritative billing/role fields). */
  profileOnly?: boolean;
}

export interface CloudSubscriptionBackupItem {
  id: string;
  userId: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  status: 'active' | 'canceled' | 'expired' | 'past_due';
  gateway: string;
  externalSubId: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudPaymentBackupItem {
  id: string;
  userId: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  amountUsd: number;
  currency: string;
  gateway: 'stripe' | 'sslcommerz' | 'bkash' | 'manual';
  gatewaySessionId: string | null;
  status: 'pending' | 'verified' | 'failed' | 'refunded' | 'unconfigured_gateway';
  metadataJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudAdminAccountsPayload {
  users: CloudUserBackupItem[];
  subscriptions: CloudSubscriptionBackupItem[];
  payments: CloudPaymentBackupItem[];
  deletedUserEmails?: string[];
}

export interface CloudUsageLogBackupItem {
  id: string;
  userId: string;
  userEmail?: string;
  conversationId: string | null;
  modelId: string;
  providerSlug: string;
  mode: string;
  inputTokens: number;
  outputTokens: number;
  creditsUsed: number;
  estimatedCostUsd: number;
  latencyMs: number;
  status: 'success' | 'error' | 'aborted';
  errorMessage: string | null;
  quotaWeight: number;
  isTrio: boolean;
  createdAt: string;
}

export interface CloudUsageRollupItem {
  day: string;
  modelId: string;
  providerSlug: string;
  mode: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  creditsUsed: number;
  estimatedCostUsd: number;
  latencyMsSum: number;
}

export interface CloudCreditTransactionBackupItem {
  id: string;
  userId: string;
  userEmail?: string;
  amount: number;
  balanceAfter: number;
  type: 'usage' | 'cycle_reset' | 'admin_adjustment' | 'plan_upgrade' | 'refund';
  description: string;
  idempotencyKey: string | null;
  createdAt: string;
}

export interface CloudAdminUsagePayload {
  usageLogs: CloudUsageLogBackupItem[];
  creditTransactions: CloudCreditTransactionBackupItem[];
  usageRollups?: CloudUsageRollupItem[];
}

export interface AdminCloudSnapshot {
  hasLocalAdminChanges: boolean;
  localModifiedAt: string | null;
  cloudHydratedAt: string | null;
  settings: CloudPlatformSettingsPayload;
  catalog: CloudCatalogPayload;
  payments: {
    manualPayment: ManualPaymentConfig;
    automatedGateways: AutomatedGatewayConfig;
  };
  security: CloudAdminSecurityPayload;
  mcpServers: CloudMcpServerBackupItem[];
  accounts: CloudAdminAccountsPayload;
  usage: CloudAdminUsagePayload;
}

export interface CloudRestorePayload {
  cloudUpdatedAt?: string | null;
  force?: boolean;
  settings?: Partial<CloudPlatformSettingsPayload> | null;
  catalog?: Partial<CloudCatalogPayload> | null;
  payments?: {
    manualPayment?: Partial<ManualPaymentConfig> | null;
    automatedGateways?: Partial<AutomatedGatewayConfig> | null;
  } | null;
  security?: Partial<CloudAdminSecurityPayload> | null;
  mcpServers?: CloudMcpServerBackupItem[] | null;
  accounts?: Partial<CloudAdminAccountsPayload> | null;
  usage?: Partial<CloudAdminUsagePayload> | null;
}

