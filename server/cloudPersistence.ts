import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CloudAdminAccountsPayload,
  CloudAdminUsagePayload,
  CloudCatalogPayload,
  CloudCreditTransactionBackupItem,
  CloudMcpServerBackupItem,
  CloudModelBackupItem,
  CloudPaymentBackupItem,
  CloudPlanBackupItem,
  CloudPlatformSettingsPayload,
  CloudProviderBackupItem,
  CloudRestorePayload,
  CloudSubscriptionBackupItem,
  CloudUsageLogBackupItem,
  CloudUsageRollupItem,
  CloudUserBackupItem,
  AdminCloudSnapshot,
} from '../shared/cloudBackup';
import {
  clampProfitMarginPercent,
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
  isOwnerAdminEmail,
  normalizeAdminPortalPath,
  parsePromoCampaign,
} from '../shared/billingLogic';
import {
  normalizeTrioAgentConfig,
  normalizeVisualBrowserConfig,
} from '../shared/agentPipeline';
import { DEFAULT_MANUAL_BDT_RATE, normalizeBdMobileNumber } from '../shared/manualPaymentLogic';
import { normalizeMotionVideoConfig } from '../shared/motionVideo';
import { normalizeFileStudioConfig } from '../shared/fileStudio';
import {
  parseProviderFamilyBranding,
  parseProviderFamilyVisibility,
} from '../shared/providerFamilies';
import { getPlanTotalDailyChat, parsePlanQuotaLimits } from '../shared/quotaPolicy';
import { getActiveAdminPortalPath } from './adminSecurity';
import { getAnyActiveAdminFirebaseToken } from './firebaseVerify';
import {
  db,
  getCreditPacks,
  getDeletedUserEmails,
  getManualPaymentConfig,
  getMcpGlobalConfig,
  getMotionVideoConfig,
  getFileStudioConfig,
  getPromoCampaignConfig,
  getProviderFamilyBranding,
  getProviderFamilyVisibility,
  getRuntimeConfig,
  getSystemSettings,
  getTrioAgentConfig,
  getVisualBrowserConfig,
  getYearlyDiscountBadgePercent,
  markLocalAdminModified,
  normalizeMcpGlobalConfig,
  saveCreditPacks,
  saveDeletedUserEmails,
  saveManualPaymentConfig,
  saveMcpGlobalConfig,
  saveMotionVideoConfig,
  saveFileStudioConfig,
  savePromoCampaignConfig,
  saveTrioAgentConfig,
  saveVisualBrowserConfig,
  saveYearlyDiscountBadgePercent,
  withSuppressedAdminModifiedTracking,
} from './db';

interface FirestoreRestValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

function decodeFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if (typeof val.booleanValue === 'boolean') return val.booleanValue;
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (val.integerValue !== undefined) {
    const n = Number(val.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (typeof val.timestampValue === 'string') return val.timestampValue;
  if (val.arrayValue) {
    return Array.isArray(val.arrayValue.values)
      ? val.arrayValue.values.map((item) => decodeFirestoreValue(item))
      : [];
  }
  if (val.mapValue) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = decodeFirestoreValue(v);
      if (decoded !== undefined) {
        out[k] = decoded;
      }
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDocument(
  payload: { fields?: Record<string, FirestoreRestValue>; updateTime?: string } | null
): Record<string, unknown> | null {
  if (!payload || !payload.fields || typeof payload.fields !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload.fields)) {
    const decoded = decodeFirestoreValue(v);
    if (decoded !== undefined) {
      out[k] = decoded;
    }
  }
  if (!out.updatedAt && payload.updateTime) {
    out.updatedAt = payload.updateTime;
  }
  return out;
}

function safeJsonArray<T = string>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function hasLocalAdminModifications(): Promise<{
  hasLocalAdminChanges: boolean;
  localModifiedAt: string | null;
  cloudHydratedAt: string | null;
}> {
  const raw = await getSystemSettings();
  const logRow = await db
    .prepare("SELECT COUNT(*) as c FROM admin_activity_logs WHERE action != 'restore_cloud_backup'")
    .get() as { c: number };
  const localModifiedAt = raw.localAdminModifiedAt?.trim() || null;
  const cloudHydratedAt = raw.cloudHydratedAt?.trim() || null;
  const hasLocalAdminChanges = Boolean(localModifiedAt || logRow.c > 0);
  return { hasLocalAdminChanges, localModifiedAt, cloudHydratedAt };
}

function compactLogoForCloud(rawLogo: string | null | undefined): string | null {
  if (!rawLogo || typeof rawLogo !== 'string') return null;
  const trimmed = rawLogo.trim();
  if (!trimmed) return null;
  // Keep HTTPS URLs and reasonably sized logos; omit giant >120KB inline base64 blobs only if oversized
  if (trimmed.startsWith('data:') && trimmed.length > 120_000) {
    return null;
  }
  return trimmed;
}

export async function exportAdminCloudSnapshot(): Promise<AdminCloudSnapshot> {
  const raw = await getSystemSettings();
  const runtime = await getRuntimeConfig();
  const state = await hasLocalAdminModifications();

  const providerRows = await db
    .prepare('SELECT * FROM ai_providers ORDER BY slug ASC')
    .all() as Array<Record<string, unknown>>;
  const providers: CloudProviderBackupItem[] = providerRows.slice(0, 50).map((p) => ({
    id: String(p.id),
    slug: String(p.slug),
    name: String(p.name),
    baseUrl: String(p.base_url),
    envKeyName: String(p.env_key_name),
    isActive: Boolean(p.is_active),
    timeoutMs: Number(p.timeout_ms),
    maxRetries: Number(p.max_retries),
    rateLimitRpm: Number(p.rate_limit_rpm),
    updatedAt: String(p.updated_at || new Date().toISOString()),
  }));

  const modelRows = await db
    .prepare('SELECT * FROM ai_models ORDER BY min_plan_tier ASC, display_name ASC')
    .all() as Array<Record<string, unknown>>;
  const models: CloudModelBackupItem[] = modelRows.slice(0, 250).map((m) => ({
    id: String(m.id),
    providerId: String(m.provider_id),
    modelKey: String(m.model_key),
    displayName: String(m.display_name),
    description: String(m.description ?? ''),
    capabilities: safeJsonArray<string>(m.capabilities_json),
    creditCostBase: Number(m.credit_cost_base),
    creditCostPer1kTokens: Number(m.credit_cost_per_1k_tokens),
    providerInputCostPer1m: Number(m.provider_input_cost_per_1m),
    providerOutputCostPer1m: Number(m.provider_output_cost_per_1m),
    maxInputTokens: Number(m.max_input_tokens),
    maxOutputTokens: Number(m.max_output_tokens),
    minPlanTier: Number(m.min_plan_tier),
    isActive: Boolean(m.is_active),
    assignedFamilyId: m.assigned_family_id ? String(m.assigned_family_id) : null,
    logoUrl: compactLogoForCloud(m.logo_url ? String(m.logo_url) : null),
    updatedAt: String(m.updated_at || new Date().toISOString()),
  }));

  const planRows = await db
    .prepare('SELECT * FROM subscription_plans ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;
  const plans: CloudPlanBackupItem[] = planRows.slice(0, 50).map((pl) => {
    const id = String(pl.id);
    const tierLevel = Number(pl.tier_level);
    return {
      id,
      slug: String(pl.slug),
      name: String(pl.name),
      targetAudience: String(pl.target_audience ?? ''),
      monthlyPriceUsd: Number(pl.monthly_price_usd),
      yearlyPriceUsd: Number(pl.yearly_price_usd),
      monthlyCredits: Number(pl.monthly_credits),
      allowedModelIds: safeJsonArray<string>(pl.allowed_model_ids_json),
      maxInputTokens: Number(pl.max_input_tokens),
      maxOutputTokens: Number(pl.max_output_tokens),
      maxFileSizeMb: Number(pl.max_file_size_mb),
      dailyRequestLimit: Number(pl.daily_request_limit),
      quotaLimits: parsePlanQuotaLimits(pl.quota_limits_json, id, tierLevel),
      features: safeJsonArray<string>(pl.features_json),
      tierLevel,
      isActive: Boolean(pl.is_active),
      updatedAt: String(pl.updated_at || new Date().toISOString()),
    };
  });

  const compactedBranding: CloudPlatformSettingsPayload['providerFamilyBranding'] = {};
  for (const [k, v] of Object.entries(await getProviderFamilyBranding())) {
    compactedBranding[k] = {
      ...v,
      ...(v.logoUrl !== undefined ? { logoUrl: compactLogoForCloud(v.logoUrl) } : {}),
    };
  }

  const mcpRows = await db
    .prepare("SELECT * FROM mcp_servers WHERE scope = 'global' ORDER BY created_at ASC")
    .all() as Array<Record<string, unknown>>;
  const mcpServers: CloudMcpServerBackupItem[] = mcpRows.slice(0, 100).map((srv) => ({
    id: String(srv.id),
    name: String(srv.name),
    description: String(srv.description || ''),
    connectorType: String(srv.connector_type || 'remote_http') as CloudMcpServerBackupItem['connectorType'],
    endpointUrl: String(srv.endpoint_url || ''),
    authHeaderName: srv.auth_header_name ? String(srv.auth_header_name) : null,
    isEnabled: Boolean(srv.is_enabled),
    isVerified: Boolean(srv.is_verified),
    allowedPlanSlugs: safeJsonArray<string>(srv.allowed_plan_slugs_json),
    discoveredTools: safeJsonArray(srv.discovered_tools_json),
    lastStatus: String(srv.last_status || 'untested'),
    createdAt: String(srv.created_at || new Date().toISOString()),
    updatedAt: String(srv.updated_at || new Date().toISOString()),
  }));

  const builtinConnectorStates: Record<string, { isEnabled: boolean; allowedPlanSlugs: string[] }> = {};
  for (const srv of mcpServers) {
    if (srv.connectorType !== 'remote_http') {
      builtinConnectorStates[srv.id] = {
        isEnabled: srv.isEnabled,
        allowedPlanSlugs: srv.allowedPlanSlugs,
      };
    }
  }

  const settings: CloudPlatformSettingsPayload = {
    siteName: raw.siteName || 'SostaAI',
    tagline: raw.tagline || 'One Workspace. Multiple AI Models.',
    supportEmail: raw.supportEmail || 'support@sostaai.com',
    allowRegistration: raw.allowRegistration !== 'false',
    defaultFreeCredits: Number(raw.defaultFreeCredits || 150000),
    maintenanceMode: runtime.maintenanceMode,
    maintenanceMessage: runtime.maintenanceMessage,
    announcementEnabled: runtime.announcementEnabled,
    announcementText: runtime.announcementText,
    guestChatEnabled: runtime.guestChatEnabled,
    guestChatLimit: runtime.guestChatLimit,
    voiceChatEnabled: runtime.voiceChatEnabled,
    imageStudioEnabled: runtime.imageStudioEnabled,
    videoStudioEnabled: runtime.videoStudioEnabled,
    fileUploadEnabled: runtime.fileUploadEnabled,
    defaultNewUserModelId: runtime.defaultNewUserModelId,
    backgroundModelId: runtime.backgroundModelId,
    openrouterProfitMarginPercent: runtime.openrouterProfitMarginPercent,
    globalSystemPrompt: runtime.globalSystemPrompt,
    providerFamilyVisibility: await getProviderFamilyVisibility(),
    providerFamilyBranding: compactedBranding,
    promoCampaign: await getPromoCampaignConfig(),
    trioAgentConfig: await getTrioAgentConfig(),
    visualBrowserConfig: await getVisualBrowserConfig(),
    motionVideoConfig: await getMotionVideoConfig(),
    fileStudioConfig: await getFileStudioConfig(),
    mcpGlobalConfig: {
      ...await getMcpGlobalConfig(),
      ...(Object.keys(builtinConnectorStates).length > 0 ? { builtinConnectorStates } : {}),
    },
    creditPacks: await getCreditPacks(),
    yearlyDiscountBadgePercent: await getYearlyDiscountBadgePercent(),
    modelCount: models.length,
    planCount: plans.length,
  };

  const userRows = await db
    .prepare(
      `SELECT id, email, name, role, status, credits_balance, plan_id, billing_cycle,
              cycle_renews_at, default_model_id, phone, totp_enabled, has_password, created_at, updated_at
       FROM users
       ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END ASC, updated_at DESC
       LIMIT 500`
    )
    .all() as Array<Record<string, unknown>>;
  const users: CloudUserBackupItem[] = userRows.map((u) => ({
    id: String(u.id),
    email: String(u.email),
    name: String(u.name),
    role: u.role === 'admin' ? 'admin' : 'user',
    status: u.status === 'suspended' ? 'suspended' : 'active',
    creditsBalance: Number(u.credits_balance ?? 0),
    planId: String(u.plan_id),
    billingCycle: u.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
    cycleRenewsAt: String(u.cycle_renews_at),
    defaultModelId: String(u.default_model_id || 'mdl-or-gpt6-luna'),
    phone: u.phone ? String(u.phone) : null,
    totpEnabled: Boolean(u.totp_enabled),
    hasPassword: u.has_password !== 0,
    createdAt: String(u.created_at),
    updatedAt: String(u.updated_at),
  }));

  const subRows = await db
    .prepare('SELECT * FROM subscriptions ORDER BY created_at DESC LIMIT 500')
    .all() as Array<Record<string, unknown>>;
  const subscriptions: CloudSubscriptionBackupItem[] = subRows.map((s) => ({
    id: String(s.id),
    userId: String(s.user_id),
    planId: String(s.plan_id),
    billingCycle: s.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
    status: (['active', 'canceled', 'expired', 'past_due'].includes(String(s.status))
      ? String(s.status)
      : 'active') as CloudSubscriptionBackupItem['status'],
    gateway: String(s.gateway || 'manual'),
    externalSubId: s.external_sub_id ? String(s.external_sub_id) : null,
    currentPeriodStart: String(s.current_period_start),
    currentPeriodEnd: String(s.current_period_end),
    createdAt: String(s.created_at),
    updatedAt: String(s.updated_at),
  }));

  const payRows = await db
    .prepare('SELECT * FROM payments ORDER BY created_at DESC LIMIT 500')
    .all() as Array<Record<string, unknown>>;
  const paymentsList: CloudPaymentBackupItem[] = payRows.map((p) => ({
    id: String(p.id),
    userId: String(p.user_id),
    planId: String(p.plan_id),
    billingCycle: p.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
    amountUsd: Number(p.amount_usd ?? 0),
    currency: String(p.currency || 'USD'),
    gateway: (['stripe', 'sslcommerz', 'bkash', 'manual'].includes(String(p.gateway))
      ? String(p.gateway)
      : 'manual') as CloudPaymentBackupItem['gateway'],
    gatewaySessionId: p.gateway_session_id ? String(p.gateway_session_id) : null,
    status: ([
      'pending',
      'verified',
      'failed',
      'refunded',
      'unconfigured_gateway',
    ].includes(String(p.status))
      ? String(p.status)
      : 'pending') as CloudPaymentBackupItem['status'],
    metadataJson: String(p.metadata_json || '{}'),
    createdAt: String(p.created_at),
    updatedAt: String(p.updated_at),
  }));

  const usageLogRows = await db
    .prepare(
      `SELECT ul.*, u.email as user_email
       FROM usage_logs ul
       LEFT JOIN users u ON u.id = ul.user_id
       ORDER BY ul.created_at DESC
       LIMIT 800`
    )
    .all() as Array<Record<string, unknown>>;
  const usageLogs: CloudUsageLogBackupItem[] = usageLogRows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    ...(r.user_email ? { userEmail: String(r.user_email).trim().toLowerCase() } : {}),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    modelId: String(r.model_id),
    providerSlug: String(r.provider_slug || 'openrouter'),
    mode: String(r.mode || 'chat'),
    inputTokens: Math.max(0, Math.round(Number(r.input_tokens) || 0)),
    outputTokens: Math.max(0, Math.round(Number(r.output_tokens) || 0)),
    creditsUsed: Math.max(0, Math.round(Number(r.credits_used) || 0)),
    estimatedCostUsd: Math.max(0, Number(r.estimated_cost_usd) || 0),
    latencyMs: Math.max(0, Math.round(Number(r.latency_ms) || 0)),
    status: (['success', 'error', 'aborted'].includes(String(r.status))
      ? String(r.status)
      : 'success') as CloudUsageLogBackupItem['status'],
    errorMessage: r.error_message ? String(r.error_message).slice(0, 200) : null,
    quotaWeight: Math.max(1, Math.round(Number(r.quota_weight) || 1)),
    isTrio: Boolean(r.is_trio),
    createdAt: String(r.created_at || new Date().toISOString()),
  }));

  const creditTxRows = await db
    .prepare(
      `SELECT ct.*, u.email as user_email
       FROM credit_transactions ct
       LEFT JOIN users u ON u.id = ct.user_id
       ORDER BY ct.created_at DESC
       LIMIT 500`
    )
    .all() as Array<Record<string, unknown>>;
  const creditTransactions: CloudCreditTransactionBackupItem[] = creditTxRows.map((ct) => ({
    id: String(ct.id),
    userId: String(ct.user_id),
    ...(ct.user_email ? { userEmail: String(ct.user_email).trim().toLowerCase() } : {}),
    amount: Math.round(Number(ct.amount) || 0),
    balanceAfter: Math.round(Number(ct.balance_after) || 0),
    type: (['usage', 'cycle_reset', 'admin_adjustment', 'plan_upgrade', 'refund'].includes(
      String(ct.type)
    )
      ? String(ct.type)
      : 'usage') as CloudCreditTransactionBackupItem['type'],
    description: String(ct.description || '').slice(0, 200),
    idempotencyKey: ct.idempotency_key ? String(ct.idempotency_key).slice(0, 120) : null,
    createdAt: String(ct.created_at || new Date().toISOString()),
  }));

  // Aggregate overflow rows (>800) + any previously archived rollups so long-term KPIs never drift
  const rollupMap = new Map<string, CloudUsageRollupItem>();
  const existingRollupRows = await db
    .prepare('SELECT * FROM archived_usage_rollups')
    .all() as Array<Record<string, unknown>>;
  for (const row of existingRollupRows) {
    const key = `${row.day}|${row.model_id}|${row.provider_slug}|${row.mode}`;
    rollupMap.set(key, {
      day: String(row.day),
      modelId: String(row.model_id),
      providerSlug: String(row.provider_slug),
      mode: String(row.mode),
      requests: Math.max(0, Math.round(Number(row.requests) || 0)),
      inputTokens: Math.max(0, Math.round(Number(row.input_tokens) || 0)),
      outputTokens: Math.max(0, Math.round(Number(row.output_tokens) || 0)),
      creditsUsed: Math.max(0, Math.round(Number(row.credits_used) || 0)),
      estimatedCostUsd: Math.max(0, Number(row.estimated_cost_usd) || 0),
      latencyMsSum: Math.max(0, Math.round(Number(row.latency_ms_sum) || 0)),
    });
  }
  const overflowRows = await db
    .prepare(
      `SELECT substr(created_at, 1, 10) as day,
              model_id,
              provider_slug,
              mode,
              COUNT(*) as requests,
              COALESCE(SUM(input_tokens), 0) as input_tokens,
              COALESCE(SUM(output_tokens), 0) as output_tokens,
              COALESCE(SUM(credits_used), 0) as credits_used,
              COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd,
              COALESCE(SUM(latency_ms), 0) as latency_ms_sum
       FROM usage_logs
       WHERE id NOT IN (SELECT id FROM usage_logs ORDER BY created_at DESC LIMIT 800)
       GROUP BY substr(created_at, 1, 10), model_id, provider_slug, mode`
    )
    .all() as Array<Record<string, unknown>>;
  for (const row of overflowRows) {
    const day = String(row.day || '');
    const modelId = String(row.model_id || '');
    const providerSlug = String(row.provider_slug || 'openrouter');
    const mode = String(row.mode || 'chat');
    const key = `${day}|${modelId}|${providerSlug}|${mode}`;
    const prev = rollupMap.get(key);
    rollupMap.set(key, {
      day,
      modelId,
      providerSlug,
      mode,
      requests: (prev?.requests || 0) + Math.max(0, Math.round(Number(row.requests) || 0)),
      inputTokens: (prev?.inputTokens || 0) + Math.max(0, Math.round(Number(row.input_tokens) || 0)),
      outputTokens: (prev?.outputTokens || 0) + Math.max(0, Math.round(Number(row.output_tokens) || 0)),
      creditsUsed: (prev?.creditsUsed || 0) + Math.max(0, Math.round(Number(row.credits_used) || 0)),
      estimatedCostUsd: Number(
        ((prev?.estimatedCostUsd || 0) + Math.max(0, Number(row.estimated_cost_usd) || 0)).toFixed(6)
      ),
      latencyMsSum: (prev?.latencyMsSum || 0) + Math.max(0, Math.round(Number(row.latency_ms_sum) || 0)),
    });
  }
  const usageRollups = Array.from(rollupMap.values())
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, 300);

  const deletedUserEmails = await getDeletedUserEmails();

  return {
    hasLocalAdminChanges: state.hasLocalAdminChanges,
    localModifiedAt: state.localModifiedAt,
    cloudHydratedAt: state.cloudHydratedAt,
    settings,
    catalog: {
      providers,
      models,
      plans,
    },
    payments: {
      manualPayment: await getManualPaymentConfig(),
    },
    security: {
      adminPortalPath: await getActiveAdminPortalPath(),
      adminGoogleOnly: raw.adminGoogleOnly === 'true',
    },
    mcpServers,
    accounts: {
      users,
      subscriptions,
      payments: paymentsList,
      ...(deletedUserEmails.length > 0 ? { deletedUserEmails } : {}),
    },
    usage: {
      usageLogs,
      creditTransactions,
      ...(usageRollups.length > 0 ? { usageRollups } : {}),
    },
  };
}

function toAccountType(rawVal: unknown): 'personal' | 'merchant' | 'agent' {
  return rawVal === 'merchant' || rawVal === 'agent' ? rawVal : 'personal';
}

export async function restoreFromCloudSnapshot(
  payload: CloudRestorePayload,
  options?: { onlyIfLocalUnmodified?: boolean; markAsLocalModified?: boolean }
): Promise<{ restored: boolean; sections: string[] }> {
  if (process.env.ENABLE_FIRESTORE_SYNC !== 'true' && !payload.force) {
    return { restored: false, sections: [] };
  }
  const runRestore = async (): Promise<{ restored: boolean; sections: string[] }> => {
    const state = await hasLocalAdminModifications();
    const localMs = state.localModifiedAt ? Date.parse(state.localModifiedAt) : Number.NaN;
    const cloudMs = payload.cloudUpdatedAt ? Date.parse(payload.cloudUpdatedAt) : Number.NaN;
    const skipConfigOverwrite = Boolean(
      options?.onlyIfLocalUnmodified &&
        !payload.force &&
        state.hasLocalAdminChanges &&
        (!Number.isFinite(cloudMs) || !Number.isFinite(localMs) || localMs >= cloudMs)
    );

    const nowIso = new Date().toISOString();
    const sections: string[] = [];
    const upsertSetting = await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );

  // 1. Restore Catalog FIRST (providers -> plans -> models) so FKs for users/settings resolve cleanly
  const cat = !skipConfigOverwrite ? payload.catalog : null;
  if (cat && typeof cat === 'object') {
    let catalogChanged = false;
    await db.transaction(async () => {
      if (Array.isArray(cat.providers) && cat.providers.length > 0) {
        const upsertProvider = db.prepare(`
          INSERT INTO ai_providers (
            id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            slug = excluded.slug,
            name = excluded.name,
            base_url = excluded.base_url,
            env_key_name = excluded.env_key_name,
            is_active = excluded.is_active,
            timeout_ms = excluded.timeout_ms,
            max_retries = excluded.max_retries,
            rate_limit_rpm = excluded.rate_limit_rpm,
            updated_at = excluded.updated_at
        `);
        for (const p of cat.providers) {
          if (!p || !p.id || !p.slug) continue;
          await upsertProvider.run(
            String(p.id),
            String(p.slug).trim().toLowerCase(),
            String(p.name || p.slug),
            String(p.baseUrl || ''),
            String(p.envKeyName || 'OPENROUTER_API_KEY'),
            p.isActive === false ? 0 : 1,
            Math.max(5000, Math.min(180000, Number(p.timeoutMs) || 60000)),
            Math.max(0, Math.min(5, Number(p.maxRetries) || 2)),
            Math.max(1, Math.min(10000, Number(p.rateLimitRpm) || 60)),
            String(p.updatedAt || nowIso)
          );
          catalogChanged = true;
        }
      }

      if (Array.isArray(cat.plans) && cat.plans.length > 0) {
        const upsertPlan = db.prepare(`
          INSERT INTO subscription_plans (
            id, slug, name, target_audience, monthly_price_usd, yearly_price_usd,
            monthly_credits, allowed_model_ids_json, max_input_tokens, max_output_tokens,
            max_file_size_mb, daily_request_limit, quota_limits_json, features_json, tier_level, is_active, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            slug = excluded.slug,
            name = excluded.name,
            target_audience = excluded.target_audience,
            monthly_price_usd = excluded.monthly_price_usd,
            yearly_price_usd = excluded.yearly_price_usd,
            monthly_credits = excluded.monthly_credits,
            allowed_model_ids_json = excluded.allowed_model_ids_json,
            max_input_tokens = excluded.max_input_tokens,
            max_output_tokens = excluded.max_output_tokens,
            max_file_size_mb = excluded.max_file_size_mb,
            daily_request_limit = excluded.daily_request_limit,
            quota_limits_json = excluded.quota_limits_json,
            features_json = excluded.features_json,
            tier_level = excluded.tier_level,
            is_active = excluded.is_active,
            updated_at = excluded.updated_at
        `);
        const restoredPlanIds = new Set<string>();
        for (const pl of cat.plans) {
          if (!pl || !pl.id || !pl.slug) continue;
          const id = String(pl.id);
          const tier = Number(pl.tierLevel ?? 0);
          const normalizedQuota = parsePlanQuotaLimits(pl.quotaLimits, id, tier);
          const dailyLimit = Math.max(
            1,
            Number(pl.dailyRequestLimit) || getPlanTotalDailyChat(normalizedQuota)
          );
          await upsertPlan.run(
            id,
            String(pl.slug),
            String(pl.name || pl.slug),
            String(pl.targetAudience || ''),
            Number(pl.monthlyPriceUsd ?? 0),
            Number(pl.yearlyPriceUsd ?? 0),
            Math.max(0, Math.round(Number(pl.monthlyCredits ?? 0))),
            JSON.stringify(Array.isArray(pl.allowedModelIds) ? pl.allowedModelIds : ['*']),
            Number(pl.maxInputTokens || 32000),
            Number(pl.maxOutputTokens || 4096),
            Number(pl.maxFileSizeMb || 15),
            dailyLimit,
            JSON.stringify(normalizedQuota),
            JSON.stringify(Array.isArray(pl.features) ? pl.features : []),
            tier,
            pl.isActive === false ? 0 : 1,
            String(pl.updatedAt || nowIso)
          );
          restoredPlanIds.add(id);
          catalogChanged = true;
        }
        // Hide any default seeded plan not present in cloud snapshot unless users/billing reference it
        if (restoredPlanIds.has('plan-free')) {
          const allPlanRows = (await db
            .prepare('SELECT id FROM subscription_plans')
            .all()) as Array<{ id: string }>;
          for (const row of allPlanRows) {
            if (!restoredPlanIds.has(row.id)) {
              const refUser = await db.prepare('SELECT 1 FROM users WHERE plan_id = ? LIMIT 1').get(row.id);
              if (!refUser) {
                await db.prepare('UPDATE subscription_plans SET is_active = 0, updated_at = ? WHERE id = ?').run(
                  nowIso,
                  row.id
                );
              }
            }
          }
        }
      }

      if (Array.isArray(cat.models) && cat.models.length > 0) {
        const upsertModel = await db.prepare(`
          INSERT INTO ai_models (
            id, provider_id, model_key, display_name, description, capabilities_json,
            credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
            provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
            min_plan_tier, is_active, assigned_family_id, logo_url, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            provider_id = excluded.provider_id,
            model_key = excluded.model_key,
            display_name = excluded.display_name,
            description = excluded.description,
            capabilities_json = excluded.capabilities_json,
            credit_cost_base = excluded.credit_cost_base,
            credit_cost_per_1k_tokens = excluded.credit_cost_per_1k_tokens,
            provider_input_cost_per_1m = excluded.provider_input_cost_per_1m,
            provider_output_cost_per_1m = excluded.provider_output_cost_per_1m,
            max_input_tokens = excluded.max_input_tokens,
            max_output_tokens = excluded.max_output_tokens,
            min_plan_tier = excluded.min_plan_tier,
            is_active = excluded.is_active,
            assigned_family_id = excluded.assigned_family_id,
            logo_url = COALESCE(excluded.logo_url, ai_models.logo_url),
            updated_at = excluded.updated_at
        `);
        const restoredModelIds = new Set<string>();
        const existingProviders = new Set(
          ((await db.prepare('SELECT id FROM ai_providers').all()) as Array<{ id: string }>).map((r) => r.id)
        );
        for (const m of cat.models) {
          if (!m || !m.id || !m.modelKey) continue;
          const providerId = existingProviders.has(String(m.providerId))
            ? String(m.providerId)
            : 'prov-openrouter';
          if (!existingProviders.has(providerId)) continue;
          const id = String(m.id);
          await upsertModel.run(
            id,
            providerId,
            String(m.modelKey),
            String(m.displayName || m.modelKey),
            String(m.description || ''),
            JSON.stringify(Array.isArray(m.capabilities) && m.capabilities.length > 0 ? m.capabilities : ['chat']),
            Number(m.creditCostBase ?? 1),
            Number(m.creditCostPer1kTokens ?? 1),
            Number(m.providerInputCostPer1m ?? 0.25),
            Number(m.providerOutputCostPer1m ?? 0.75),
            Number(m.maxInputTokens || 128000),
            Number(m.maxOutputTokens || 8192),
            Number(m.minPlanTier ?? 0),
            m.isActive === false ? 0 : 1,
            m.assignedFamilyId ? String(m.assignedFamilyId) : null,
            m.logoUrl ? String(m.logoUrl) : null,
            String(m.updatedAt || nowIso),
            String(m.updatedAt || nowIso)
          );
          restoredModelIds.add(id);
          catalogChanged = true;
        }
        // Keep deleted default models deleted when full catalog backup is present
        if (restoredModelIds.size > 0) {
          const existingModels = await db.prepare('SELECT id FROM ai_models').all() as Array<{ id: string }>;
          const deleteStmt = await db.prepare('DELETE FROM ai_models WHERE id = ?');
          for (const row of existingModels) {
            if (!restoredModelIds.has(row.id)) {
              await deleteStmt.run(row.id);
            }
          }
        }
      }
    });
    if (catalogChanged) sections.push('catalog');
  }

  // 2. Restore Settings
  const s = !skipConfigOverwrite ? payload.settings : null;
  if (s && typeof s === 'object') {
    let settingsChanged = false;
    await db.transaction(async () => {
      if (typeof s.siteName === 'string' && s.siteName.trim()) {
        const cleanSite = s.siteName.trim().toLowerCase() === 'zelora ai' ? 'SostaAI' : s.siteName.trim();
        await upsertSetting.run('siteName', cleanSite, nowIso);
        settingsChanged = true;
      }
      if (typeof s.tagline === 'string') {
        await upsertSetting.run('tagline', s.tagline.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.supportEmail === 'string' && s.supportEmail.trim()) {
        await upsertSetting.run('supportEmail', s.supportEmail.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.allowRegistration === 'boolean') {
        await upsertSetting.run('allowRegistration', String(s.allowRegistration), nowIso);
        settingsChanged = true;
      }
      if (typeof s.defaultFreeCredits === 'number' && Number.isFinite(s.defaultFreeCredits)) {
        await upsertSetting.run('defaultFreeCredits', String(Math.max(0, Math.floor(s.defaultFreeCredits))), nowIso);
        settingsChanged = true;
      }
      if (typeof s.maintenanceMode === 'boolean') {
        await upsertSetting.run('maintenanceMode', String(s.maintenanceMode), nowIso);
        settingsChanged = true;
      }
      if (typeof s.maintenanceMessage === 'string') {
        await upsertSetting.run('maintenanceMessage', s.maintenanceMessage.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.announcementEnabled === 'boolean') {
        await upsertSetting.run('announcementEnabled', String(s.announcementEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.announcementText === 'string') {
        await upsertSetting.run('announcementText', s.announcementText.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.guestChatEnabled === 'boolean') {
        await upsertSetting.run('guestChatEnabled', String(s.guestChatEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.guestChatLimit === 'number' && Number.isFinite(s.guestChatLimit)) {
        await upsertSetting.run('guestChatLimit', String(Math.max(0, Math.min(100, Math.round(s.guestChatLimit)))), nowIso);
        settingsChanged = true;
      }
      if (typeof s.voiceChatEnabled === 'boolean') {
        await upsertSetting.run('voiceChatEnabled', String(s.voiceChatEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.imageStudioEnabled === 'boolean') {
        await upsertSetting.run('imageStudioEnabled', String(s.imageStudioEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.videoStudioEnabled === 'boolean') {
        await upsertSetting.run('videoStudioEnabled', String(s.videoStudioEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.fileUploadEnabled === 'boolean') {
        await upsertSetting.run('fileUploadEnabled', String(s.fileUploadEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.defaultNewUserModelId === 'string' && s.defaultNewUserModelId.trim()) {
        await upsertSetting.run('defaultNewUserModelId', s.defaultNewUserModelId.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.backgroundModelId === 'string' && s.backgroundModelId.trim()) {
        await upsertSetting.run('backgroundModelId', s.backgroundModelId.trim(), nowIso);
        settingsChanged = true;
      }
      if (
        typeof s.openrouterProfitMarginPercent === 'number' &&
        Number.isFinite(s.openrouterProfitMarginPercent)
      ) {
        await upsertSetting.run(
          'openrouterProfitMarginPercent',
          String(
            clampProfitMarginPercent(
              s.openrouterProfitMarginPercent ?? DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT
            )
          ),
          nowIso
        );
        settingsChanged = true;
      }
      if (typeof s.globalSystemPrompt === 'string') {
        await upsertSetting.run('globalSystemPrompt', s.globalSystemPrompt.trim(), nowIso);
        settingsChanged = true;
      }
      if (s.providerFamilyVisibility && typeof s.providerFamilyVisibility === 'object') {
        await upsertSetting.run(
          'providerFamilyVisibility',
          JSON.stringify(parseProviderFamilyVisibility(s.providerFamilyVisibility)),
          nowIso
        );
        settingsChanged = true;
      }
      if (s.providerFamilyBranding && typeof s.providerFamilyBranding === 'object') {
        const parsedBranding = parseProviderFamilyBranding(s.providerFamilyBranding);
        // Preserve existing local custom uploaded logos if cloud snapshot omitted oversized data URLs
        const currentBranding = await getProviderFamilyBranding();
        for (const [fid, curOverride] of Object.entries(currentBranding)) {
          if (curOverride?.logoUrl && !parsedBranding[fid]?.logoUrl) {
            parsedBranding[fid] = {
              ...(parsedBranding[fid] || {}),
              logoUrl: curOverride.logoUrl,
            };
          }
        }
        await upsertSetting.run('providerFamilyBranding', JSON.stringify(parsedBranding), nowIso);
        settingsChanged = true;
      }
    });
    if (s.promoCampaign && typeof s.promoCampaign === 'object') {
      await savePromoCampaignConfig(parsePromoCampaign(s.promoCampaign));
      settingsChanged = true;
    }
    if (s.trioAgentConfig && typeof s.trioAgentConfig === 'object') {
      await saveTrioAgentConfig(normalizeTrioAgentConfig(s.trioAgentConfig));
      settingsChanged = true;
    }
    if (s.visualBrowserConfig && typeof s.visualBrowserConfig === 'object') {
      await saveVisualBrowserConfig(normalizeVisualBrowserConfig(s.visualBrowserConfig));
      settingsChanged = true;
    }
    if (s.motionVideoConfig && typeof s.motionVideoConfig === 'object') {
      await saveMotionVideoConfig(normalizeMotionVideoConfig(s.motionVideoConfig));
      settingsChanged = true;
    }
    if (s.fileStudioConfig && typeof s.fileStudioConfig === 'object') {
      await saveFileStudioConfig(normalizeFileStudioConfig(s.fileStudioConfig));
      settingsChanged = true;
    }
    if (s.mcpGlobalConfig && typeof s.mcpGlobalConfig === 'object') {
      await saveMcpGlobalConfig(normalizeMcpGlobalConfig(s.mcpGlobalConfig));
      const builtinStates = (s.mcpGlobalConfig as unknown as Record<string, unknown>)
        .builtinConnectorStates;
      if (builtinStates && typeof builtinStates === 'object' && !Array.isArray(builtinStates)) {
        const updateBuiltinStmt = db.prepare(`
          UPDATE mcp_servers
          SET is_enabled = ?,
              allowed_plan_slugs_json = ?,
              updated_at = ?
          WHERE id = ? AND scope = 'global' AND connector_type != 'remote_http'
        `);
        await db.transaction(async () => {
          for (const [srvId, rawState] of Object.entries(
            builtinStates as Record<string, unknown>
          )) {
            if (!srvId || !rawState || typeof rawState !== 'object') continue;
            const st = rawState as Record<string, unknown>;
            const enabledInt = st.isEnabled === false ? 0 : 1;
            const slugs = Array.isArray(st.allowedPlanSlugs)
              ? st.allowedPlanSlugs
                  .map((item) => String(item || '').trim().toLowerCase())
                  .filter(Boolean)
                  .slice(0, 30)
              : [];
            await updateBuiltinStmt.run(enabledInt, JSON.stringify(slugs), nowIso, srvId);
          }
    });
      }
      settingsChanged = true;
    }
    if (Array.isArray(s.creditPacks) && s.creditPacks.length > 0) {
      await saveCreditPacks(s.creditPacks);
      settingsChanged = true;
    }
    if (
      typeof s.yearlyDiscountBadgePercent === 'number' &&
      Number.isFinite(s.yearlyDiscountBadgePercent)
    ) {
      await saveYearlyDiscountBadgePercent(s.yearlyDiscountBadgePercent);
      settingsChanged = true;
    }

    if (settingsChanged) sections.push('settings');
  }

  // 3. Restore Payments Config
  if (!skipConfigOverwrite && payload.payments && typeof payload.payments === 'object') {
    const mp = payload.payments.manualPayment;
    if (mp && typeof mp === 'object') {
      const current = await getManualPaymentConfig();
      const rawRate = Number(mp.bdtRate ?? current.bdtRate ?? DEFAULT_MANUAL_BDT_RATE);
      const bdtRate =
        Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500
          ? Math.round(rawRate)
          : DEFAULT_MANUAL_BDT_RATE;
      await saveManualPaymentConfig({
        enabled: mp.enabled !== false,
        bkashEnabled: mp.bkashEnabled !== false,
        bkashNumber: typeof mp.bkashNumber === 'string' ? normalizeBdMobileNumber(mp.bkashNumber) : current.bkashNumber,
        bkashAccountType: toAccountType(mp.bkashAccountType ?? current.bkashAccountType),
        nagadEnabled: mp.nagadEnabled !== false,
        nagadNumber: typeof mp.nagadNumber === 'string' ? normalizeBdMobileNumber(mp.nagadNumber) : current.nagadNumber,
        nagadAccountType: toAccountType(mp.nagadAccountType ?? current.nagadAccountType),
        bdtRate,
        instructions:
          typeof mp.instructions === 'string' && mp.instructions.trim()
            ? mp.instructions.trim().slice(0, 600)
            : current.instructions,
      });
      sections.push('payments');
    }
  }

  // 4. Restore Admin Vault Security (Portal URL + Google-Only flag)
  if (!skipConfigOverwrite && payload.security && typeof payload.security === 'object') {
    let secChanged = false;
    if (typeof payload.security.adminPortalPath === 'string') {
      const pathCheck = normalizeAdminPortalPath(payload.security.adminPortalPath);
      if (pathCheck.valid && pathCheck.normalized) {
        await upsertSetting.run('adminPortalPath', pathCheck.normalized, nowIso);
        secChanged = true;
      }
    }
    if (typeof payload.security.adminGoogleOnly === 'boolean') {
      await upsertSetting.run('adminGoogleOnly', String(payload.security.adminGoogleOnly), nowIso);
      secChanged = true;
    }
    if (secChanged) sections.push('security');
  }

  // 5. Restore Global MCP Servers Metadata
  if (!skipConfigOverwrite && Array.isArray(payload.mcpServers) && payload.mcpServers.length > 0) {
    const upsertMcp = db.prepare(`
      INSERT INTO mcp_servers (
        id, scope, owner_user_id, name, description, connector_type, endpoint_url,
        auth_header_name, auth_header_encrypted, is_enabled, is_verified,
        allowed_plan_slugs_json, discovered_tools_json, last_tested_at, last_status, last_error,
        created_at, updated_at
      ) VALUES (?, 'global', NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        endpoint_url = excluded.endpoint_url,
        auth_header_name = COALESCE(excluded.auth_header_name, mcp_servers.auth_header_name),
        is_enabled = excluded.is_enabled,
        is_verified = excluded.is_verified,
        allowed_plan_slugs_json = excluded.allowed_plan_slugs_json,
        discovered_tools_json = excluded.discovered_tools_json,
        last_status = excluded.last_status,
        updated_at = excluded.updated_at
    `);
    await db.transaction(async () => {
      for (const srv of payload.mcpServers!) {
        if (!srv || !srv.id || !srv.name) continue;
        const ctype = ['builtin_web', 'builtin_context7', 'builtin_github', 'remote_http'].includes(
          String(srv.connectorType)
        )
          ? String(srv.connectorType)
          : 'remote_http';
        await upsertMcp.run(
          String(srv.id),
          String(srv.name),
          String(srv.description || ''),
          ctype,
          String(srv.endpointUrl || ''),
          srv.authHeaderName ? String(srv.authHeaderName) : null,
          srv.isEnabled === false ? 0 : 1,
          srv.isVerified === true ? 1 : 0,
          JSON.stringify(Array.isArray(srv.allowedPlanSlugs) ? srv.allowedPlanSlugs : []),
          JSON.stringify(Array.isArray(srv.discoveredTools) ? srv.discoveredTools : []),
          String(srv.lastStatus || 'untested'),
          String(srv.createdAt || nowIso),
          String(srv.updatedAt || nowIso)
        );
      }
    });
    sections.push('mcpServers');
  }

  // 6. Restore / Merge Users, Subscriptions & Payments from adminVault/accounts + /users discovery
  const userIdRemap = new Map<string, string>();
  const emailToUserId = new Map<string, string>();
  for (const row of (await db.prepare('SELECT id, LOWER(email) as email FROM users').all()) as Array<{
    id: string;
    email: string;
  }>) {
    if (row.email) emailToUserId.set(row.email, row.id);
  }

  if (payload.accounts && typeof payload.accounts === 'object') {
    const validPlanIds = new Set(
      (await db.prepare('SELECT id FROM subscription_plans').all() as Array<{ id: string }>).map((r) => r.id)
    );
    const fallbackPlanId = validPlanIds.has('plan-free')
      ? 'plan-free'
      : Array.from(validPlanIds)[0] || 'plan-free';

    if (Array.isArray(payload.accounts.deletedUserEmails) && payload.accounts.deletedUserEmails.length > 0) {
      const mergedDeleted = Array.from(
        new Set([...await getDeletedUserEmails(), ...payload.accounts.deletedUserEmails.map((e) => String(e || '').trim().toLowerCase())])
      ).filter(Boolean);
      await saveDeletedUserEmails(mergedDeleted);
    }
    const deletedSet = new Set(await getDeletedUserEmails());
    let accountsChanged = false;

    await db.transaction(async () => {
      if (Array.isArray(payload.accounts?.users)) {
        const findUserByEmail = await db.prepare(
          'SELECT id, role, status, credits_balance, plan_id, updated_at FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1'
        );
        const findUserById = db.prepare(
          'SELECT id, role, status, credits_balance, plan_id, updated_at FROM users WHERE id = ? LIMIT 1'
        );
        const countUserUsage = db.prepare('SELECT COUNT(*) as c FROM usage_logs WHERE user_id = ?');
        const updateUserStmt = db.prepare(`
          UPDATE users
          SET name = ?, role = ?, status = ?, credits_balance = ?, plan_id = ?,
              billing_cycle = ?, cycle_renews_at = ?, default_model_id = ?,
              phone = COALESCE(?, phone), updated_at = ?
          WHERE id = ?
        `);
        const insertUserStmt = db.prepare(`
          INSERT INTO users (
            id, email, name, password_hash, role, status, credits_balance, plan_id,
            billing_cycle, cycle_renews_at, default_model_id, phone, totp_enabled, has_password,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const u of payload.accounts!.users!) {
          if (!u || !u.id || !u.email) continue;
          const cleanEmail = String(u.email).trim().toLowerCase();
          if (!cleanEmail.includes('@')) continue;
          const isProfileOnly = Boolean(u.profileOnly);
          if (deletedSet.has(cleanEmail) && !isOwnerAdminEmail(cleanEmail)) {
            continue;
          }
          const planId = validPlanIds.has(String(u.planId)) ? String(u.planId) : fallbackPlanId;
          const billingCycle = u.billingCycle === 'yearly' ? 'yearly' : 'monthly';
          const role = isOwnerAdminEmail(cleanEmail)
            ? 'admin'
            : isProfileOnly
              ? 'user'
              : u.role === 'admin'
                ? 'admin'
                : 'user';
          const status = u.status === 'suspended' ? 'suspended' : 'active';
          const credits = Math.max(0, Math.round(Number(u.creditsBalance ?? 0)));

          const existingById = (await findUserById.get(String(u.id))) as
            | { id: string; role: string; status: string; credits_balance: number; plan_id: string; updated_at: string }
            | undefined;
          const existingByEmail = (await findUserByEmail.get(cleanEmail)) as
            | { id: string; role: string; status: string; credits_balance: number; plan_id: string; updated_at: string }
            | undefined;
          const targetLocal = existingById || existingByEmail;

          if (targetLocal) {
            userIdRemap.set(String(u.id), targetLocal.id);
            emailToUserId.set(cleanEmail, targetLocal.id);
            if (isProfileOnly) {
              continue;
            }
            const cloudUserMs = u.updatedAt ? Date.parse(String(u.updatedAt)) : Number.NaN;
            const localUserMs = targetLocal.updated_at ? Date.parse(String(targetLocal.updated_at)) : Number.NaN;
            const localUsageCount = ((await countUserUsage.get(targetLocal.id)) as { c: number } | undefined)?.c ?? 0;
            const isFreshAutoShell = targetLocal.id !== String(u.id) && localUsageCount === 0;
            const cloudIsNewer =
              Number.isFinite(cloudUserMs) && (!Number.isFinite(localUserMs) || cloudUserMs > localUserMs);
            if (payload.force || (!skipConfigOverwrite && (cloudIsNewer || isFreshAutoShell))) {
              await updateUserStmt.run(
                String(u.name || cleanEmail.split('@')[0]),
                role,
                status,
                credits,
                planId,
                billingCycle,
                String(u.cycleRenewsAt || nowIso),
                String(u.defaultModelId || 'mdl-or-gpt6-luna'),
                u.phone ? String(u.phone) : null,
                String(u.updatedAt || nowIso),
                targetLocal.id
              );
              accountsChanged = true;
            }
          } else {
            userIdRemap.set(String(u.id), String(u.id));
            emailToUserId.set(cleanEmail, String(u.id));
            // Restored users without local password hash use locked random placeholder hash;
            // Google Sign-In works immediately and password reset/OTP can re-set local password.
            const lockedPlaceholder = `locked:${crypto.randomBytes(24).toString('hex')}`;
            await insertUserStmt.run(
              String(u.id),
              cleanEmail,
              String(u.name || cleanEmail.split('@')[0]),
              lockedPlaceholder,
              role,
              status,
              credits,
              planId,
              billingCycle,
              String(u.cycleRenewsAt || nowIso),
              String(u.defaultModelId || 'mdl-or-gpt6-luna'),
              u.phone ? String(u.phone) : null,
              u.totpEnabled ? 1 : 0,
              0,
              String(u.createdAt || nowIso),
              String(u.updatedAt || nowIso)
            );
            accountsChanged = true;
          }
        }
      }

      if (Array.isArray(payload.accounts?.subscriptions)) {
        const upsertSub = db.prepare(`
          INSERT INTO subscriptions (
            id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
            current_period_start, current_period_end, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            plan_id = excluded.plan_id,
            billing_cycle = excluded.billing_cycle,
            status = excluded.status,
            current_period_start = excluded.current_period_start,
            current_period_end = excluded.current_period_end,
            updated_at = excluded.updated_at
        `);
        const insertIgnoreSub = db.prepare(`
          INSERT OR IGNORE INTO subscriptions (
            id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
            current_period_start, current_period_end, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const sub of payload.accounts!.subscriptions!) {
          if (!sub || !sub.id || !sub.userId) continue;
          const uid = userIdRemap.get(String(sub.userId)) || String(sub.userId);
          const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid);
          if (!hasUser) continue;
          const pid = validPlanIds.has(String(sub.planId)) ? String(sub.planId) : fallbackPlanId;
          const subStmt = !skipConfigOverwrite || payload.force ? upsertSub : insertIgnoreSub;
          const info = await subStmt.run(
            String(sub.id),
            uid,
            pid,
            sub.billingCycle === 'yearly' ? 'yearly' : 'monthly',
            ['active', 'canceled', 'expired', 'past_due'].includes(String(sub.status))
              ? String(sub.status)
              : 'active',
            String(sub.gateway || 'manual'),
            sub.externalSubId ? String(sub.externalSubId) : null,
            String(sub.currentPeriodStart || nowIso),
            String(sub.currentPeriodEnd || nowIso),
            String(sub.createdAt || nowIso),
            String(sub.updatedAt || nowIso)
          );
          if (info.changes > 0) accountsChanged = true;
        }
      }

      if (Array.isArray(payload.accounts?.payments)) {
        const upsertPay = await db.prepare(`
          INSERT INTO payments (
            id, user_id, plan_id, billing_cycle, amount_usd, currency, gateway,
            gateway_session_id, status, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            metadata_json = excluded.metadata_json,
            updated_at = excluded.updated_at
        `);
        const insertIgnorePay = db.prepare(`
          INSERT OR IGNORE INTO payments (
            id, user_id, plan_id, billing_cycle, amount_usd, currency, gateway,
            gateway_session_id, status, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const p of payload.accounts!.payments!) {
          if (!p || !p.id || !p.userId) continue;
          const uid = userIdRemap.get(String(p.userId)) || String(p.userId);
          const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid);
          if (!hasUser) continue;
          const pid = validPlanIds.has(String(p.planId)) ? String(p.planId) : fallbackPlanId;
          const payStmt = !skipConfigOverwrite || payload.force ? upsertPay : insertIgnorePay;
          const info = await payStmt.run(
            String(p.id),
            uid,
            pid,
            p.billingCycle === 'yearly' ? 'yearly' : 'monthly',
            Number(p.amountUsd ?? 0),
            String(p.currency || 'USD'),
            ['stripe', 'sslcommerz', 'bkash', 'manual'].includes(String(p.gateway))
              ? String(p.gateway)
              : 'manual',
            p.gatewaySessionId ? String(p.gatewaySessionId) : null,
            ['pending', 'verified', 'failed', 'refunded', 'unconfigured_gateway'].includes(String(p.status))
              ? String(p.status)
              : 'pending',
            typeof p.metadataJson === 'string' ? p.metadataJson : '{}',
            String(p.createdAt || nowIso),
            String(p.updatedAt || nowIso)
          );
          if (info.changes > 0) accountsChanged = true;
        }
      }
    });
    if (accountsChanged || payload.force) {
      sections.push('accounts');
    }
  }

  // 7. Merge Usage Logs, Credit Transactions & Archived Rollups from adminVault/usage + user usageLogs
  if (payload.usage && typeof payload.usage === 'object') {
    let usageChanged = false;
    const existingUserIds = new Set(
      (await db.prepare('SELECT id FROM users').all() as Array<{ id: string }>).map((r) => r.id)
    );
    const resolveTargetUserId = (rawUserId: string, rawEmail?: string): string | null => {
      const remapped = userIdRemap.get(rawUserId);
      if (remapped && existingUserIds.has(remapped)) return remapped;
      if (rawEmail) {
        const byEmail = emailToUserId.get(String(rawEmail).trim().toLowerCase());
        if (byEmail && existingUserIds.has(byEmail)) return byEmail;
      }
      if (existingUserIds.has(rawUserId)) return rawUserId;
      return null;
    };

    await db.transaction(async () => {
      if (Array.isArray(payload.usage?.usageLogs)) {
        const insertUsageLog = db.prepare(`
          INSERT OR IGNORE INTO usage_logs (
            id, user_id, conversation_id, model_id, provider_slug, mode,
            input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms,
            status, error_message, idempotency_key, quota_weight, is_trio, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of payload.usage!.usageLogs!) {
          if (!item || !item.id || !item.userId || !item.modelId) continue;
          const pSlug = String(item.providerSlug || '').trim().toLowerCase();
          if (!pSlug || pSlug === 'unknown' || pSlug === 'freemodel') continue;
          const uid = resolveTargetUserId(String(item.userId), item.userEmail);
          if (!uid) continue;
          const status = ['success', 'error', 'aborted'].includes(String(item.status))
            ? String(item.status)
            : 'success';
          const info = await insertUsageLog.run(
            String(item.id).slice(0, 128),
            uid,
            item.conversationId ? String(item.conversationId).slice(0, 128) : null,
            String(item.modelId).slice(0, 120),
            String(item.providerSlug || 'openrouter').slice(0, 80),
            String(item.mode || 'chat').slice(0, 40),
            Math.max(0, Math.round(Number(item.inputTokens) || 0)),
            Math.max(0, Math.round(Number(item.outputTokens) || 0)),
            Math.max(0, Math.round(Number(item.creditsUsed) || 0)),
            Math.max(0, Number(item.estimatedCostUsd) || 0),
            Math.max(0, Math.round(Number(item.latencyMs) || 0)),
            status,
            item.errorMessage ? String(item.errorMessage).slice(0, 200) : null,
            `cloud-${String(item.id).slice(0, 120)}`,
            Math.max(1, Math.round(Number(item.quotaWeight) || 1)),
            item.isTrio ? 1 : 0,
            String(item.createdAt || nowIso)
          );
          if (info.changes > 0) usageChanged = true;
        }
      }

      if (Array.isArray(payload.usage?.creditTransactions)) {
        const insertCreditTx = db.prepare(`
          INSERT OR IGNORE INTO credit_transactions (
            id, user_id, amount, balance_after, type, description, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const ct of payload.usage!.creditTransactions!) {
          if (!ct || !ct.id || !ct.userId) continue;
          const uid = resolveTargetUserId(String(ct.userId), ct.userEmail);
          if (!uid) continue;
          const txType = [
            'usage',
            'cycle_reset',
            'admin_adjustment',
            'plan_upgrade',
            'refund',
          ].includes(String(ct.type))
            ? String(ct.type)
            : 'usage';
          const info = await insertCreditTx.run(
            String(ct.id).slice(0, 128),
            uid,
            Math.round(Number(ct.amount) || 0),
            Math.round(Number(ct.balanceAfter) || 0),
            txType,
            String(ct.description || 'Credit update').slice(0, 200),
            ct.idempotencyKey ? String(ct.idempotencyKey).slice(0, 120) : `cloud-tx-${String(ct.id).slice(0, 110)}`,
            String(ct.createdAt || nowIso)
          );
          if (info.changes > 0) usageChanged = true;
        }
      }

      if (Array.isArray(payload.usage?.usageRollups)) {
        const upsertRollup = db.prepare(`
          INSERT INTO archived_usage_rollups (
            day, model_id, provider_slug, mode, requests, input_tokens, output_tokens,
            credits_used, estimated_cost_usd, latency_ms_sum
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(day, model_id, provider_slug, mode) DO UPDATE SET
            requests = CASE WHEN excluded.requests > archived_usage_rollups.requests THEN excluded.requests ELSE archived_usage_rollups.requests END,
            input_tokens = CASE WHEN excluded.input_tokens > archived_usage_rollups.input_tokens THEN excluded.input_tokens ELSE archived_usage_rollups.input_tokens END,
            output_tokens = CASE WHEN excluded.output_tokens > archived_usage_rollups.output_tokens THEN excluded.output_tokens ELSE archived_usage_rollups.output_tokens END,
            credits_used = CASE WHEN excluded.credits_used > archived_usage_rollups.credits_used THEN excluded.credits_used ELSE archived_usage_rollups.credits_used END,
            estimated_cost_usd = CASE WHEN excluded.estimated_cost_usd > archived_usage_rollups.estimated_cost_usd THEN excluded.estimated_cost_usd ELSE archived_usage_rollups.estimated_cost_usd END,
            latency_ms_sum = CASE WHEN excluded.latency_ms_sum > archived_usage_rollups.latency_ms_sum THEN excluded.latency_ms_sum ELSE archived_usage_rollups.latency_ms_sum END
        `);
        for (const r of payload.usage!.usageRollups!) {
          if (!r || !r.day || !r.modelId) continue;
          const info = await upsertRollup.run(
            String(r.day).slice(0, 10),
            String(r.modelId).slice(0, 120),
            String(r.providerSlug || 'openrouter').slice(0, 80),
            String(r.mode || 'chat').slice(0, 40),
            Math.max(0, Math.round(Number(r.requests) || 0)),
            Math.max(0, Math.round(Number(r.inputTokens) || 0)),
            Math.max(0, Math.round(Number(r.outputTokens) || 0)),
            Math.max(0, Math.round(Number(r.creditsUsed) || 0)),
            Math.max(0, Number(r.estimatedCostUsd) || 0),
            Math.max(0, Math.round(Number(r.latencyMsSum) || 0))
          );
          if (info.changes > 0) usageChanged = true;
        }
      }
    });
    if (usageChanged) {
      sections.push('usage');
    }
  }

  if (sections.length > 0) {
    await upsertSetting.run('cloudHydratedAt', nowIso, nowIso);
    if (options?.markAsLocalModified) {
      await markLocalAdminModified();
    } else {
      try {

      } catch {
        // Ignore checkpoint errors
      }
    }
  }

    return { restored: sections.length > 0, sections };
  };

  if (options?.markAsLocalModified) {
    return runRestore();
  }
  return await withSuppressedAdminModifiedTracking(runRestore);
}

function readFirebaseProjectConfig(): { projectId: string; databaseId: string } | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    const projectId = (cfg.projectId || '').trim();
    const databaseId = (cfg.firestoreDatabaseId || '(default)').trim();
    if (!projectId || projectId === 'remixed-project-id') return null;
    return { projectId, databaseId };
  } catch {
    return null;
  }
}

async function fetchPublicAppConfigDoc(
  projectId: string,
  databaseId: string,
  docId: 'settings' | 'catalog' | 'payments'
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/appConfig/${encodeURIComponent(docId)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        if (res.status >= 500 && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        console.warn(`[CloudPersistence] Failed to fetch appConfig/${docId}: HTTP ${res.status}`);
        return null;
      }
      const json = (await res.json()) as {
        fields?: Record<string, FirestoreRestValue>;
        updateTime?: string;
      };
      return decodeFirestoreDocument(json);
    } catch (err) {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      console.warn(
        `[CloudPersistence] Network error fetching appConfig/${docId}:`,
        err instanceof Error ? err.message : String(err)
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function hydrateAppStateFromFirestore(): Promise<boolean> {
  const cfg = readFirebaseProjectConfig();
  if (!cfg) return false;

  const [settingsDoc, catalogDoc, paymentsDoc] = await Promise.all([
    fetchPublicAppConfigDoc(cfg.projectId, cfg.databaseId, 'settings'),
    fetchPublicAppConfigDoc(cfg.projectId, cfg.databaseId, 'catalog'),
    fetchPublicAppConfigDoc(cfg.projectId, cfg.databaseId, 'payments'),
  ]);

  if (!settingsDoc && !catalogDoc && !paymentsDoc) {
    return false;
  }

  const timestamps = [settingsDoc?.updatedAt, catalogDoc?.updatedAt, paymentsDoc?.updatedAt]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .sort();
  const latestCloudUpdatedAt = timestamps.length > 0 ? timestamps[timestamps.length - 1] : null;

  const restorePayload: CloudRestorePayload = {
    cloudUpdatedAt: latestCloudUpdatedAt,
  };

  if (settingsDoc) {
    restorePayload.settings = settingsDoc as Partial<CloudPlatformSettingsPayload>;
  }
  if (catalogDoc) {
    restorePayload.catalog = {
      providers: Array.isArray(catalogDoc.providers)
        ? (catalogDoc.providers as CloudProviderBackupItem[])
        : undefined,
      models: Array.isArray(catalogDoc.models)
        ? (catalogDoc.models as CloudModelBackupItem[])
        : undefined,
      plans: Array.isArray(catalogDoc.plans)
        ? (catalogDoc.plans as CloudPlanBackupItem[])
        : undefined,
    };
  }
  if (paymentsDoc) {
    const hasAuto =
      typeof paymentsDoc.stripeEnabled === 'boolean' ||
      typeof paymentsDoc.sslcommerzEnabled === 'boolean' ||
      typeof paymentsDoc.bkashTokenizedEnabled === 'boolean';
    restorePayload.payments = {
      manualPayment: {
        enabled: paymentsDoc.enabled !== false,
        bkashEnabled: paymentsDoc.bkashEnabled !== false,
        bkashNumber: typeof paymentsDoc.bkashNumber === 'string' ? paymentsDoc.bkashNumber : '',
        bkashAccountType: toAccountType(paymentsDoc.bkashAccountType),
        nagadEnabled: paymentsDoc.nagadEnabled !== false,
        nagadNumber: typeof paymentsDoc.nagadNumber === 'string' ? paymentsDoc.nagadNumber : '',
        nagadAccountType: toAccountType(paymentsDoc.nagadAccountType),
        bdtRate: Number(paymentsDoc.bdtRate ?? DEFAULT_MANUAL_BDT_RATE),
        instructions: typeof paymentsDoc.instructions === 'string' ? paymentsDoc.instructions : '',
      },
    };
  }

  const result = await restoreFromCloudSnapshot(restorePayload, {
    onlyIfLocalUnmodified: true,
    markAsLocalModified: false,
  });

  if (result.restored) {
    console.log(`[CloudPersistence] Restored [${result.sections.join(', ')}] from Firestore on startup.`);
  }
  return result.restored;
}

// ============================================================================
// Server-Side Direct Firestore REST Commit (Zero-Delay Admin Persistence)
// ============================================================================

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : stripUndefinedDeep(item)));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out;
  }
  return value;
}

function clampMapKeys<T extends Record<string, unknown>>(obj: T | undefined | null, maxKeys: number): T {
  if (!obj || typeof obj !== 'object') return {} as T;
  const entries = Object.entries(obj).slice(0, maxKeys);
  return Object.fromEntries(entries) as T;
}

function normalizeManualAccountType(raw: unknown): 'personal' | 'merchant' | 'agent' {
  if (raw === 'merchant' || raw === 'agent') return raw;
  return 'personal';
}

export function encodeFirestoreValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { doubleValue: 0 };
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function encodeFirestoreDocumentFields(obj: Record<string, unknown>): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

function sanitizeBrandingMapForCloudServer(
  raw: CloudPlatformSettingsPayload['providerFamilyBranding']
): CloudPlatformSettingsPayload['providerFamilyBranding'] {
  const entries = Object.entries(raw || {}).slice(0, 40);
  const out: CloudPlatformSettingsPayload['providerFamilyBranding'] = {};
  let serializedBytes = 0;
  for (const [fid, val] of entries) {
    if (!val || typeof val !== 'object') continue;
    const item = { ...val };
    if (typeof item.logoUrl === 'string' && item.logoUrl.startsWith('data:')) {
      if (item.logoUrl.length > 60_000 || serializedBytes + item.logoUrl.length > 350_000) {
        item.logoUrl = null;
      } else {
        serializedBytes += item.logoUrl.length;
      }
    }
    out[fid] = stripUndefinedDeep(item) as CloudPlatformSettingsPayload['providerFamilyBranding'][string];
  }
  return out;
}

export interface FirestoreRestCommitWrite {
  update: {
    name: string;
    fields: Record<string, FirestoreRestValue>;
  };
  updateTransforms: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
}

export function buildFirestoreAdminCommitWrites(params: {
  projectId: string;
  databaseId: string;
  snapshot: AdminCloudSnapshot;
  updatedBy?: string;
}): FirestoreRestCommitWrite[] {
  const { projectId, databaseId, snapshot } = params;
  const effectiveUpdatedBy = clampStr(params.updatedBy, 254, 'admin@sostaai.com');
  const basePath = `projects/${projectId}/databases/${databaseId}/documents`;

  const s = snapshot.settings;
  const settingsData = stripUndefinedDeep({
    siteName: clampStr(s.siteName, 80, 'SostaAI'),
    tagline: clampStr(s.tagline, 200, 'One Workspace. Multiple AI Models.'),
    supportEmail: clampStr(s.supportEmail, 254, 'support@sostaai.com'),
    allowRegistration: Boolean(s.allowRegistration),
    defaultFreeCredits: Math.max(0, Math.min(10_000_000, Math.round(Number(s.defaultFreeCredits) || 0))),
    maintenanceMode: Boolean(s.maintenanceMode),
    maintenanceMessage: clampStr(s.maintenanceMessage, 400, ''),
    announcementEnabled: Boolean(s.announcementEnabled),
    announcementText: clampStr(s.announcementText, 400, ''),
    guestChatEnabled: Boolean(s.guestChatEnabled),
    guestChatLimit: Math.max(0, Math.min(100, Math.round(Number(s.guestChatLimit) || 0))),
    voiceChatEnabled: Boolean(s.voiceChatEnabled),
    imageStudioEnabled: Boolean(s.imageStudioEnabled),
    videoStudioEnabled: Boolean(s.videoStudioEnabled),
    fileUploadEnabled: Boolean(s.fileUploadEnabled),
    defaultNewUserModelId: clampStr(s.defaultNewUserModelId, 120, 'mdl-or-gpt6-luna'),
    backgroundModelId: clampStr(s.backgroundModelId, 120, 'auto'),
    openrouterProfitMarginPercent: Math.max(
      0,
      Math.min(85, Math.round((Number(s.openrouterProfitMarginPercent) || 0) * 10) / 10)
    ),
    globalSystemPrompt: clampStr(s.globalSystemPrompt, 2000, ''),
    providerFamilyVisibility: clampMapKeys(s.providerFamilyVisibility, 40),
    providerFamilyBranding: sanitizeBrandingMapForCloudServer(s.providerFamilyBranding),
    promoCampaign: clampMapKeys(s.promoCampaign as unknown as Record<string, unknown>, 20),
    trioAgentConfig: clampMapKeys(s.trioAgentConfig as unknown as Record<string, unknown>, 20),
    visualBrowserConfig: clampMapKeys(s.visualBrowserConfig as unknown as Record<string, unknown>, 20),
    motionVideoConfig: clampMapKeys(s.motionVideoConfig as unknown as Record<string, unknown>, 25),
    ...(s.fileStudioConfig
      ? { fileStudioConfig: clampMapKeys(s.fileStudioConfig as unknown as Record<string, unknown>, 20) }
      : {}),
    mcpGlobalConfig: clampMapKeys(s.mcpGlobalConfig as unknown as Record<string, unknown>, 20),
    modelCount: Math.max(0, Math.min(5000, Math.round(Number(s.modelCount) || 0))),
    planCount: Math.max(0, Math.min(100, Math.round(Number(s.planCount) || 0))),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const providers = (snapshot.catalog.providers || [])
    .slice(0, 50)
    .map((p) => stripUndefinedDeep(p)) as CloudProviderBackupItem[];
  const plans = (snapshot.catalog.plans || [])
    .slice(0, 50)
    .map((pl) => stripUndefinedDeep(pl)) as CloudPlanBackupItem[];
  let models = (snapshot.catalog.models || [])
    .slice(0, 250)
    .map((m) => stripUndefinedDeep(m)) as CloudModelBackupItem[];
  if (JSON.stringify({ providers, plans, models }).length > 750_000) {
    models = models.map((m) => ({
      ...m,
      logoUrl: m.logoUrl && m.logoUrl.startsWith('data:') ? null : m.logoUrl,
    }));
  }
  const catalogData = stripUndefinedDeep({
    providers,
    models,
    plans,
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const m = snapshot.payments.manualPayment;
  const rawRate = Number(m.bdtRate);
  const safeRate =
    Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500
      ? Math.round(rawRate)
      : DEFAULT_MANUAL_BDT_RATE;
  const paymentsData = stripUndefinedDeep({
    enabled: Boolean(m.enabled),
    bkashEnabled: Boolean(m.bkashEnabled),
    bkashNumber: String(m.bkashNumber || '').trim().slice(0, 20),
    bkashAccountType: normalizeManualAccountType(m.bkashAccountType),
    nagadEnabled: Boolean(m.nagadEnabled),
    nagadNumber: String(m.nagadNumber || '').trim().slice(0, 20),
    nagadAccountType: normalizeManualAccountType(m.nagadAccountType),
    bdtRate: safeRate,
    instructions: String(m.instructions || '').trim().slice(0, 600),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const safePath = clampStr(snapshot.security?.adminPortalPath || '/zelora-admin', 64, '/zelora-admin');
  const normalizedPath = safePath.startsWith('/') ? safePath : `/${safePath}`;
  const securityData = stripUndefinedDeep({
    docType: 'security',
    adminPortalPath: normalizedPath.length >= 2 ? normalizedPath : '/zelora-admin',
    adminGoogleOnly: Boolean(snapshot.security?.adminGoogleOnly),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const mcpData = stripUndefinedDeep({
    docType: 'mcpServers',
    servers: (snapshot.mcpServers || []).slice(0, 100),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const deletedUserEmails = Array.isArray(snapshot.accounts?.deletedUserEmails)
    ? snapshot.accounts.deletedUserEmails.slice(0, 200)
    : [];
  const accountsData = stripUndefinedDeep({
    docType: 'accounts',
    users: (snapshot.accounts?.users || []).slice(0, 500),
    subscriptions: (snapshot.accounts?.subscriptions || []).slice(0, 500),
    payments: (snapshot.accounts?.payments || []).slice(0, 500),
    ...(deletedUserEmails.length > 0 ? { deletedUserEmails } : {}),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  let usageLogsForCloud = (snapshot.usage?.usageLogs || []).slice(0, 800);
  let creditTxForCloud = (snapshot.usage?.creditTransactions || []).slice(0, 500);
  const usageRollupsForCloud = (snapshot.usage?.usageRollups || []).slice(0, 300);
  if (JSON.stringify({ usageLogsForCloud, creditTxForCloud, usageRollupsForCloud }).length > 650_000) {
    usageLogsForCloud = usageLogsForCloud.slice(0, 400);
    creditTxForCloud = creditTxForCloud.slice(0, 300);
  }
  const usageData = stripUndefinedDeep({
    docType: 'usage',
    usageLogs: usageLogsForCloud,
    creditTransactions: creditTxForCloud,
    ...(usageRollupsForCloud.length > 0 ? { usageRollups: usageRollupsForCloud } : {}),
    updatedBy: effectiveUpdatedBy,
  }) as Record<string, unknown>;

  const docEntries: Array<[string, Record<string, unknown>]> = [
    [`${basePath}/appConfig/settings`, settingsData],
    [`${basePath}/appConfig/catalog`, catalogData],
    [`${basePath}/appConfig/payments`, paymentsData],
    [`${basePath}/adminVault/security`, securityData],
    [`${basePath}/adminVault/mcpServers`, mcpData],
    [`${basePath}/adminVault/accounts`, accountsData],
    [`${basePath}/adminVault/usage`, usageData],
  ];

  return docEntries.map(([name, data]) => ({
    update: {
      name,
      fields: encodeFirestoreDocumentFields(data),
    },
    updateTransforms: [
      {
        fieldPath: 'updatedAt',
        setToServerValue: 'REQUEST_TIME',
      },
    ],
  }));
}

let inflightServerCommit: Promise<{ ok: boolean; errorMessage?: string }> | null = null;
let queuedServerCommit: { firebaseIdToken: string; updatedBy?: string; timeoutMs?: number } | null = null;

async function executeFirestoreAdminCommitRest(params: {
  firebaseIdToken: string;
  updatedBy?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; errorMessage?: string }> {
  const cfg = readFirebaseProjectConfig();
  if (!cfg) {
    return { ok: false, errorMessage: 'Firebase project config missing.' };
  }

  const snapshot = await exportAdminCloudSnapshot();
  const writes = buildFirestoreAdminCommitWrites({
    projectId: cfg.projectId,
    databaseId: cfg.databaseId,
    snapshot,
    updatedBy: params.updatedBy,
  });

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.databaseId)}/documents:commit`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 4000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.firebaseIdToken}`,
      },
      body: JSON.stringify({ writes }),
      signal: controller.signal,
    });
    if (!res.ok) {
      let reason = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string; status?: string } };
        if (errJson?.error?.status || errJson?.error?.message) {
          reason = `${errJson.error.status || res.status}: ${errJson.error.message || ''}`.trim();
        }
      } catch {
        // ignore JSON parse failure
      }
      console.warn(`[CloudPersistence] Server Firestore :commit failed (${reason})`);
      return { ok: false, errorMessage: reason };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    console.warn(`[CloudPersistence] Server Firestore :commit error: ${msg}`);
    return { ok: false, errorMessage: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncAdminSnapshotToFirestoreRest(params: {
  firebaseIdToken: string;
  updatedBy?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; errorMessage?: string }> {
  if (process.env.ENABLE_FIRESTORE_SYNC !== 'true') {
    return { ok: true, skipped: true, reason: 'Firestore sync disabled (Supabase PostgreSQL active)' } as never;
  }
  if (!params.firebaseIdToken || !params.firebaseIdToken.trim()) {
    return { ok: false, errorMessage: 'Missing Firebase ID token.' };
  }
  if (inflightServerCommit) {
    queuedServerCommit = params;
    const prev = await inflightServerCommit;
    if (!queuedServerCommit) {
      return prev;
    }
  }

  const run = (async (): Promise<{ ok: boolean; errorMessage?: string }> => {
    let nextParams: { firebaseIdToken: string; updatedBy?: string; timeoutMs?: number } | null = params;
    let lastRes: { ok: boolean; errorMessage?: string } = { ok: false };
    while (nextParams) {
      const current = nextParams;
      queuedServerCommit = null;
      lastRes = await executeFirestoreAdminCommitRest(current);
      nextParams = queuedServerCommit;
    }
    return lastRes;
  })();
  inflightServerCommit = run;
  try {
    return await run;
  } finally {
    if (inflightServerCommit === run) {
      inflightServerCommit = null;
    }
  }
}

let backgroundCloudSyncTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Schedules a non-blocking server-side Firestore snapshot commit whenever
 * any verified admin Firebase token is active in server RAM (e.g. after end-user
 * Gmail sign-up/login or AI token/cost logging). Zero impact when offline or unauthenticated.
 */
export function scheduleBackgroundAdminCloudSync(delayMs = 1500): void {
  const token = getAnyActiveAdminFirebaseToken();
  if (!token) return;
  if (backgroundCloudSyncTimer) {
    clearTimeout(backgroundCloudSyncTimer);
  }
  const safeDelay = Math.max(0, Math.min(10_000, delayMs));
  backgroundCloudSyncTimer = setTimeout(() => {
    backgroundCloudSyncTimer = null;
    const activeToken = getAnyActiveAdminFirebaseToken();
    if (!activeToken) return;
    void syncAdminSnapshotToFirestoreRest({
      firebaseIdToken: activeToken.idToken,
      updatedBy: activeToken.email,
      timeoutMs: 4500,
    }).catch(() => {});
  }, safeDelay);
  if (typeof backgroundCloudSyncTimer.unref === 'function') {
    backgroundCloudSyncTimer.unref();
  }
}


