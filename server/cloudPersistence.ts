import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CloudAdminAccountsPayload,
  CloudCatalogPayload,
  CloudMcpServerBackupItem,
  CloudModelBackupItem,
  CloudPaymentBackupItem,
  CloudPlanBackupItem,
  CloudPlatformSettingsPayload,
  CloudProviderBackupItem,
  CloudRestorePayload,
  CloudSubscriptionBackupItem,
  CloudUserBackupItem,
  AdminCloudSnapshot,
} from '../shared/cloudBackup';
import {
  clampProfitMarginPercent,
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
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
import {
  db,
  getAutomatedGatewayConfig,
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
  markLocalAdminModified,
  normalizeMcpGlobalConfig,
  saveAutomatedGatewayConfig,
  saveManualPaymentConfig,
  saveMcpGlobalConfig,
  saveMotionVideoConfig,
  saveFileStudioConfig,
  savePromoCampaignConfig,
  saveTrioAgentConfig,
  saveVisualBrowserConfig,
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

export function hasLocalAdminModifications(): {
  hasLocalAdminChanges: boolean;
  localModifiedAt: string | null;
  cloudHydratedAt: string | null;
} {
  const raw = getSystemSettings();
  const logRow = db.prepare('SELECT COUNT(*) as c FROM admin_activity_logs').get() as { c: number };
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

export function exportAdminCloudSnapshot(): AdminCloudSnapshot {
  const raw = getSystemSettings();
  const runtime = getRuntimeConfig();
  const state = hasLocalAdminModifications();

  const providerRows = db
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

  const modelRows = db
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

  const planRows = db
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
  for (const [k, v] of Object.entries(getProviderFamilyBranding())) {
    compactedBranding[k] = {
      ...v,
      ...(v.logoUrl !== undefined ? { logoUrl: compactLogoForCloud(v.logoUrl) } : {}),
    };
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
    providerFamilyVisibility: getProviderFamilyVisibility(),
    providerFamilyBranding: compactedBranding,
    promoCampaign: getPromoCampaignConfig(),
    trioAgentConfig: getTrioAgentConfig(),
    visualBrowserConfig: getVisualBrowserConfig(),
    motionVideoConfig: getMotionVideoConfig(),
    fileStudioConfig: getFileStudioConfig(),
    mcpGlobalConfig: getMcpGlobalConfig(),
    modelCount: models.length,
    planCount: plans.length,
  };

  const mcpRows = db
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

  const userRows = db
    .prepare(
      `SELECT id, email, name, role, status, credits_balance, plan_id, billing_cycle,
              cycle_renews_at, default_model_id, phone, totp_enabled, has_password, created_at, updated_at
       FROM users
       ORDER BY created_at DESC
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

  const subRows = db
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

  const payRows = db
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
      manualPayment: getManualPaymentConfig(),
      automatedGateways: getAutomatedGatewayConfig(),
    },
    security: {
      adminPortalPath: getActiveAdminPortalPath(),
      adminGoogleOnly: raw.adminGoogleOnly === 'true',
    },
    mcpServers,
    accounts: {
      users,
      subscriptions,
      payments: paymentsList,
    },
  };
}

function toAccountType(rawVal: unknown): 'personal' | 'merchant' | 'agent' {
  return rawVal === 'merchant' || rawVal === 'agent' ? rawVal : 'personal';
}

export function restoreFromCloudSnapshot(
  payload: CloudRestorePayload,
  options?: { onlyIfLocalUnmodified?: boolean; markAsLocalModified?: boolean }
): { restored: boolean; sections: string[] } {
  const runRestore = (): { restored: boolean; sections: string[] } => {
    const state = hasLocalAdminModifications();
    if (options?.onlyIfLocalUnmodified && !payload.force && state.hasLocalAdminChanges) {
      const localMs = state.localModifiedAt ? Date.parse(state.localModifiedAt) : Number.NaN;
      const cloudMs = payload.cloudUpdatedAt ? Date.parse(payload.cloudUpdatedAt) : Number.NaN;
      if (!Number.isFinite(cloudMs) || !Number.isFinite(localMs) || localMs >= cloudMs) {
        return { restored: false, sections: [] };
      }
    }

    const nowIso = new Date().toISOString();
  const sections: string[] = [];
  const upsertSetting = db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );

  // 1. Restore Catalog FIRST (providers -> plans -> models) so FKs for users/settings resolve cleanly
  const cat = payload.catalog;
  if (cat && typeof cat === 'object') {
    let catalogChanged = false;
    db.transaction(() => {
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
          upsertProvider.run(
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
          upsertPlan.run(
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
          const allPlanRows = db
            .prepare('SELECT id FROM subscription_plans')
            .all() as Array<{ id: string }>;
          for (const row of allPlanRows) {
            if (!restoredPlanIds.has(row.id)) {
              const refUser = db.prepare('SELECT 1 FROM users WHERE plan_id = ? LIMIT 1').get(row.id);
              if (!refUser) {
                db.prepare('UPDATE subscription_plans SET is_active = 0, updated_at = ? WHERE id = ?').run(
                  nowIso,
                  row.id
                );
              }
            }
          }
        }
      }

      if (Array.isArray(cat.models) && cat.models.length > 0) {
        const upsertModel = db.prepare(`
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
          (db.prepare('SELECT id FROM ai_providers').all() as Array<{ id: string }>).map((r) => r.id)
        );
        for (const m of cat.models) {
          if (!m || !m.id || !m.modelKey) continue;
          const providerId = existingProviders.has(String(m.providerId))
            ? String(m.providerId)
            : 'prov-openrouter';
          if (!existingProviders.has(providerId)) continue;
          const id = String(m.id);
          upsertModel.run(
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
          const existingModels = db.prepare('SELECT id FROM ai_models').all() as Array<{ id: string }>;
          const deleteStmt = db.prepare('DELETE FROM ai_models WHERE id = ?');
          for (const row of existingModels) {
            if (!restoredModelIds.has(row.id)) {
              deleteStmt.run(row.id);
            }
          }
        }
      }
    })();
    if (catalogChanged) sections.push('catalog');
  }

  // 2. Restore Settings
  const s = payload.settings;
  if (s && typeof s === 'object') {
    let settingsChanged = false;
    db.transaction(() => {
      if (typeof s.siteName === 'string' && s.siteName.trim()) {
        const cleanSite = s.siteName.trim().toLowerCase() === 'zelora ai' ? 'SostaAI' : s.siteName.trim();
        upsertSetting.run('siteName', cleanSite, nowIso);
        settingsChanged = true;
      }
      if (typeof s.tagline === 'string') {
        upsertSetting.run('tagline', s.tagline.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.supportEmail === 'string' && s.supportEmail.trim()) {
        upsertSetting.run('supportEmail', s.supportEmail.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.allowRegistration === 'boolean') {
        upsertSetting.run('allowRegistration', String(s.allowRegistration), nowIso);
        settingsChanged = true;
      }
      if (typeof s.defaultFreeCredits === 'number' && Number.isFinite(s.defaultFreeCredits)) {
        upsertSetting.run('defaultFreeCredits', String(Math.max(0, Math.floor(s.defaultFreeCredits))), nowIso);
        settingsChanged = true;
      }
      if (typeof s.maintenanceMode === 'boolean') {
        upsertSetting.run('maintenanceMode', String(s.maintenanceMode), nowIso);
        settingsChanged = true;
      }
      if (typeof s.maintenanceMessage === 'string') {
        upsertSetting.run('maintenanceMessage', s.maintenanceMessage.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.announcementEnabled === 'boolean') {
        upsertSetting.run('announcementEnabled', String(s.announcementEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.announcementText === 'string') {
        upsertSetting.run('announcementText', s.announcementText.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.guestChatEnabled === 'boolean') {
        upsertSetting.run('guestChatEnabled', String(s.guestChatEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.guestChatLimit === 'number' && Number.isFinite(s.guestChatLimit)) {
        upsertSetting.run('guestChatLimit', String(Math.max(0, Math.min(100, Math.round(s.guestChatLimit)))), nowIso);
        settingsChanged = true;
      }
      if (typeof s.voiceChatEnabled === 'boolean') {
        upsertSetting.run('voiceChatEnabled', String(s.voiceChatEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.imageStudioEnabled === 'boolean') {
        upsertSetting.run('imageStudioEnabled', String(s.imageStudioEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.videoStudioEnabled === 'boolean') {
        upsertSetting.run('videoStudioEnabled', String(s.videoStudioEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.fileUploadEnabled === 'boolean') {
        upsertSetting.run('fileUploadEnabled', String(s.fileUploadEnabled), nowIso);
        settingsChanged = true;
      }
      if (typeof s.defaultNewUserModelId === 'string' && s.defaultNewUserModelId.trim()) {
        upsertSetting.run('defaultNewUserModelId', s.defaultNewUserModelId.trim(), nowIso);
        settingsChanged = true;
      }
      if (typeof s.backgroundModelId === 'string' && s.backgroundModelId.trim()) {
        upsertSetting.run('backgroundModelId', s.backgroundModelId.trim(), nowIso);
        settingsChanged = true;
      }
      if (
        typeof s.openrouterProfitMarginPercent === 'number' &&
        Number.isFinite(s.openrouterProfitMarginPercent)
      ) {
        upsertSetting.run(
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
        upsertSetting.run('globalSystemPrompt', s.globalSystemPrompt.trim(), nowIso);
        settingsChanged = true;
      }
      if (s.providerFamilyVisibility && typeof s.providerFamilyVisibility === 'object') {
        upsertSetting.run(
          'providerFamilyVisibility',
          JSON.stringify(parseProviderFamilyVisibility(s.providerFamilyVisibility)),
          nowIso
        );
        settingsChanged = true;
      }
      if (s.providerFamilyBranding && typeof s.providerFamilyBranding === 'object') {
        const parsedBranding = parseProviderFamilyBranding(s.providerFamilyBranding);
        // Preserve existing local custom uploaded logos if cloud snapshot omitted oversized data URLs
        const currentBranding = getProviderFamilyBranding();
        for (const [fid, curOverride] of Object.entries(currentBranding)) {
          if (curOverride?.logoUrl && !parsedBranding[fid]?.logoUrl) {
            parsedBranding[fid] = {
              ...(parsedBranding[fid] || {}),
              logoUrl: curOverride.logoUrl,
            };
          }
        }
        upsertSetting.run('providerFamilyBranding', JSON.stringify(parsedBranding), nowIso);
        settingsChanged = true;
      }
    })();

    if (s.promoCampaign && typeof s.promoCampaign === 'object') {
      savePromoCampaignConfig(parsePromoCampaign(s.promoCampaign));
      settingsChanged = true;
    }
    if (s.trioAgentConfig && typeof s.trioAgentConfig === 'object') {
      saveTrioAgentConfig(normalizeTrioAgentConfig(s.trioAgentConfig));
      settingsChanged = true;
    }
    if (s.visualBrowserConfig && typeof s.visualBrowserConfig === 'object') {
      saveVisualBrowserConfig(normalizeVisualBrowserConfig(s.visualBrowserConfig));
      settingsChanged = true;
    }
    if (s.motionVideoConfig && typeof s.motionVideoConfig === 'object') {
      saveMotionVideoConfig(normalizeMotionVideoConfig(s.motionVideoConfig));
      settingsChanged = true;
    }
    if (s.fileStudioConfig && typeof s.fileStudioConfig === 'object') {
      saveFileStudioConfig(normalizeFileStudioConfig(s.fileStudioConfig));
      settingsChanged = true;
    }
    if (s.mcpGlobalConfig && typeof s.mcpGlobalConfig === 'object') {
      saveMcpGlobalConfig(normalizeMcpGlobalConfig(s.mcpGlobalConfig));
      settingsChanged = true;
    }

    if (settingsChanged) sections.push('settings');
  }

  // 3. Restore Payments Config
  if (payload.payments && typeof payload.payments === 'object') {
    const mp = payload.payments.manualPayment;
    if (mp && typeof mp === 'object') {
      const current = getManualPaymentConfig();
      const rawRate = Number(mp.bdtRate ?? current.bdtRate ?? DEFAULT_MANUAL_BDT_RATE);
      const bdtRate =
        Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500
          ? Math.round(rawRate)
          : DEFAULT_MANUAL_BDT_RATE;
      saveManualPaymentConfig({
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
    const ag = payload.payments.automatedGateways;
    if (ag && typeof ag === 'object') {
      saveAutomatedGatewayConfig({
        stripe: Boolean(ag.stripe),
        sslcommerz: Boolean(ag.sslcommerz),
        bkash: Boolean(ag.bkash),
      });
      if (!sections.includes('payments')) sections.push('payments');
    }
  }

  // 4. Restore Admin Vault Security (Portal URL + Google-Only flag)
  if (payload.security && typeof payload.security === 'object') {
    let secChanged = false;
    if (typeof payload.security.adminPortalPath === 'string') {
      const pathCheck = normalizeAdminPortalPath(payload.security.adminPortalPath);
      if (pathCheck.valid && pathCheck.normalized) {
        upsertSetting.run('adminPortalPath', pathCheck.normalized, nowIso);
        secChanged = true;
      }
    }
    if (typeof payload.security.adminGoogleOnly === 'boolean') {
      upsertSetting.run('adminGoogleOnly', String(payload.security.adminGoogleOnly), nowIso);
      secChanged = true;
    }
    if (secChanged) sections.push('security');
  }

  // 5. Restore Global MCP Servers Metadata
  if (Array.isArray(payload.mcpServers) && payload.mcpServers.length > 0) {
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
    db.transaction(() => {
      for (const srv of payload.mcpServers!) {
        if (!srv || !srv.id || !srv.name) continue;
        const ctype = ['builtin_web', 'builtin_context7', 'builtin_github', 'remote_http'].includes(
          String(srv.connectorType)
        )
          ? String(srv.connectorType)
          : 'remote_http';
        upsertMcp.run(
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
    })();
    sections.push('mcpServers');
  }

  // 6. Restore Users, Subscriptions & Payments from adminVault/accounts
  if (payload.accounts && typeof payload.accounts === 'object') {
    const validPlanIds = new Set(
      (db.prepare('SELECT id FROM subscription_plans').all() as Array<{ id: string }>).map((r) => r.id)
    );
    const fallbackPlanId = validPlanIds.has('plan-free')
      ? 'plan-free'
      : Array.from(validPlanIds)[0] || 'plan-free';
    const userIdRemap = new Map<string, string>();

    db.transaction(() => {
      if (Array.isArray(payload.accounts?.users)) {
        const findUserByEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1');
        const findUserById = db.prepare('SELECT id FROM users WHERE id = ? LIMIT 1');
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
          const planId = validPlanIds.has(String(u.planId)) ? String(u.planId) : fallbackPlanId;
          const billingCycle = u.billingCycle === 'yearly' ? 'yearly' : 'monthly';
          const role = u.role === 'admin' ? 'admin' : 'user';
          const status = u.status === 'suspended' ? 'suspended' : 'active';
          const credits = Math.max(0, Math.round(Number(u.creditsBalance ?? 0)));

          const existingById = findUserById.get(String(u.id)) as { id: string } | undefined;
          const existingByEmail = findUserByEmail.get(cleanEmail) as { id: string } | undefined;
          const targetLocal = existingById || existingByEmail;

          if (targetLocal) {
            userIdRemap.set(String(u.id), targetLocal.id);
            updateUserStmt.run(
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
          } else {
            userIdRemap.set(String(u.id), String(u.id));
            // Restored users without local password hash use locked random placeholder hash;
            // Google Sign-In works immediately and password reset/OTP can re-set local password.
            const lockedPlaceholder = `locked:${crypto.randomBytes(24).toString('hex')}`;
            insertUserStmt.run(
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
        for (const sub of payload.accounts!.subscriptions!) {
          if (!sub || !sub.id || !sub.userId) continue;
          const uid = userIdRemap.get(String(sub.userId)) || String(sub.userId);
          const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid);
          if (!hasUser) continue;
          const pid = validPlanIds.has(String(sub.planId)) ? String(sub.planId) : fallbackPlanId;
          upsertSub.run(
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
        }
      }

      if (Array.isArray(payload.accounts?.payments)) {
        const upsertPay = db.prepare(`
          INSERT INTO payments (
            id, user_id, plan_id, billing_cycle, amount_usd, currency, gateway,
            gateway_session_id, status, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            metadata_json = excluded.metadata_json,
            updated_at = excluded.updated_at
        `);
        for (const p of payload.accounts!.payments!) {
          if (!p || !p.id || !p.userId) continue;
          const uid = userIdRemap.get(String(p.userId)) || String(p.userId);
          const hasUser = db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid);
          if (!hasUser) continue;
          const pid = validPlanIds.has(String(p.planId)) ? String(p.planId) : fallbackPlanId;
          upsertPay.run(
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
        }
      }
    })();
    sections.push('accounts');
  }

  if (sections.length > 0) {
    upsertSetting.run('cloudHydratedAt', nowIso, nowIso);
    if (options?.markAsLocalModified) {
      markLocalAdminModified();
    } else {
      try {
        db.pragma('wal_checkpoint(PASSIVE)');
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
  return withSuppressedAdminModifiedTracking(runRestore);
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
      ...(hasAuto
        ? {
            automatedGateways: {
              stripe: Boolean(paymentsDoc.stripeEnabled),
              sslcommerz: Boolean(paymentsDoc.sslcommerzEnabled),
              bkash: Boolean(paymentsDoc.bkashTokenizedEnabled),
            },
          }
        : {}),
    };
  }

  const result = restoreFromCloudSnapshot(restorePayload, {
    onlyIfLocalUnmodified: true,
    markAsLocalModified: false,
  });

  if (result.restored) {
    console.log(`[CloudPersistence] Restored [${result.sections.join(', ')}] from Firestore on startup.`);
  }
  return result.restored;
}
