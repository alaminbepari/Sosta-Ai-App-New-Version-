import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  addMarketModelToCatalog,
  chatWithAiGuardian,
  generateGuardianReport,
} from '../aiGuardianService';
import {
  db,
  getFileStudioConfig,
  getCreditPacks,
  getManualPaymentConfig,
  getYearlyDiscountBadgePercent,
  saveCreditPacks,
  saveYearlyDiscountBadgePercent,
  getMcpGlobalConfig,
  getMotionVideoConfig,
  getPromoCampaignConfig,
  getProviderFamilyBranding,
  getProviderFamilyVisibility,
  getRuntimeConfig,
  getSystemSettings,
  getTrioAgentConfig,
  getVisualBrowserConfig,
  logAdminActivity,
  mapMcpServerRow,
  markLocalAdminModified,
  recordDeletedUserEmail,
  saveFileStudioConfig,
  saveManualPaymentConfig,
  saveMcpGlobalConfig,
  saveMotionVideoConfig,
  savePromoCampaignConfig,
  saveProviderFamilyBranding,
  saveProviderFamilyVisibility,
  saveTrioAgentConfig,
  saveVisualBrowserConfig,
  withSuppressedAdminModifiedTracking,
} from '../db';
import {
  getVoiceProviderReadiness,
  listCartesiaVoices,
  resolveMotionModelForStage,
  testMotionVoiceProvider,
  type MotionPipelineStage,
} from '../motionVideoService';
import {
  generateHybridImage,
  getHybridImageProvidersReadiness,
  resolveFileStudioModel,
} from '../fileStudioService';
import {
  FILE_STUDIO_FORMAT_IDS,
  normalizeFileStudioConfig,
  type FileStudioAdminConfig,
} from '../../shared/fileStudio';
import {
  normalizeMotionVideoConfig,
  type MotionVideoAdminConfig,
} from '../../shared/motionVideo';
import {
  decryptMcpSecret,
  discoverRemoteMcpTools,
  encryptMcpSecret,
  testMcpServerConnection,
  validateMcpEndpointUrl,
} from '../mcpClient';
import {
  getPlanTotalDailyChat,
  parsePlanQuotaLimits,
} from '../../shared/quotaPolicy';
import {
  normalizeTrioAgentConfig,
  normalizeVisualBrowserConfig,
  type TrioAgentConfig,
} from '../../shared/agentPipeline';
import { formatApiProviderLabel, isChatCapableModel } from '../../shared/billingLogic';
import {
  classifyModelProviderFamily,
  getModelAdminGroupIds,
  getProviderFamilyMeta,
  isAdminModelGroupId,
  isBuiltInProviderFamilyId,
  isProviderFamilyId,
  isSafeBrandHexColor,
  isSafeBrandLogoUrl,
} from '../../shared/providerFamilies';
import {
  fetchLiveOpenRouterCatalog,
  searchLiveModelSuggestions,
} from '../openrouterCatalog';
import {
  clearProviderRouteCache,
  fetchModelsForProviderRoute,
  OFFICIAL_PROVIDER_PRESETS,
  probeProviderLiveConnection,
  searchHubDiscoveredModels,
  syncConfiguredEnvProviders,
  type HubProviderRow,
} from '../providerModelHub';
import { isProviderEnvConfigured } from '../aiRouter';
import { adjustCreditsAtomic } from '../creditService';
import { activateVerifiedSubscriptionPayment } from '../paymentService';
import { requireAdmin, revokeUserSessions } from '../security';
import {
  buildTotpUri,
  generateTotpSecret,
  getActiveAdminPortalPath,
  isAdminAccessPinRequired,
  logAdminSecurityEvent,
  verifyTotpCode,
} from '../adminSecurity';
import {
  getNextCycleDate,
  isAllowedProviderBaseUrl,
  isOwnerAdminEmail,
  normalizeAdminPortalPath,
  parsePromoCampaign,
} from '../../shared/billingLogic';
import {
  parseManualPaymentMetadata,
  validateBdMobileNumber,
} from '../../shared/manualPaymentLogic';
import type { CloudRestorePayload } from '../../shared/cloudBackup';
import {
  exportAdminCloudSnapshot,
  restoreFromCloudSnapshot,
  syncAdminSnapshotToFirestoreRest,
} from '../cloudPersistence';
import {
  getAdminFirebaseToken,
  setAdminFirebaseToken,
  verifyFirebaseIdToken,
} from '../firebaseVerify';

export const adminRouter = Router();
adminRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
adminRouter.use(requireAdmin);
adminRouter.use(async (req, res, next) => {
  const headerFbToken = req.get('x-firebase-id-token')?.trim();
  if (headerFbToken && headerFbToken.length >= 20 && headerFbToken.length <= 8192 && req.authUser?.role === 'admin') {
    try {
      const decoded = await verifyFirebaseIdToken(headerFbToken);
      const tokenEmail = (decoded.email || '').trim().toLowerCase();
      const authEmail = (req.authUser.email || '').trim().toLowerCase();
      if (decoded.email_verified && tokenEmail && (isOwnerAdminEmail(tokenEmail) || tokenEmail === authEmail)) {
        setAdminFirebaseToken({
          idToken: headerFbToken,
          decoded,
          userId: req.authUser.id,
          sessionTokenHash: req.sessionTokenHash,
        });
      }
    } catch {
      // Ignore expired or invalid Firebase header token so valid admin session continues normally
    }
  }

  const method = req.method.toUpperCase();
  const isMutation = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const reqPath = req.path || '';
  const isReadOnlyOrRestoreAction =
    reqPath === '/cloud-restore' ||
    reqPath === '/cloud-token' ||
    reqPath.endsWith('/test') ||
    reqPath.endsWith('/probe') ||
    reqPath.endsWith('/discover') ||
    reqPath.endsWith('/preview');

  if (isMutation && !isReadOnlyOrRestoreAction) {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent) {
        return origJson(body);
      }
      if (res.statusCode >= 200 && res.statusCode < 400) {
        void markLocalAdminModified();
        const cachedFb = getAdminFirebaseToken({
          sessionTokenHash: req.sessionTokenHash,
          userId: req.authUser?.id,
        });
        if (cachedFb) {
          void syncAdminSnapshotToFirestoreRest({
            firebaseIdToken: cachedFb.idToken,
            updatedBy: cachedFb.email || req.authUser?.email,
            timeoutMs: 3800,
          })
            .then((syncRes) => {
              if (!res.headersSent) {
                res.setHeader('X-Cloud-Synced', syncRes.ok ? '1' : '0');
                origJson(body);
              }
            })
            .catch(() => {
              if (!res.headersSent) {
                res.setHeader('X-Cloud-Synced', '0');
                origJson(body);
              }
            });
          return res;
        }
        res.setHeader('X-Cloud-Synced', '0');
      }
      return origJson(body);
    }) as typeof res.json;
  }
  next();
});

// 1. Overview & Analytics
adminRouter.get('/overview', async (_req, res) => {
  const userStats = await db
    .prepare(
      `SELECT COUNT(*) as total_users,
              COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) as active_users,
              COALESCE(SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END), 0) as suspended_users
       FROM users`
    )
    .get() as { total_users: number; active_users: number; suspended_users: number };

  const subStats = await db
    .prepare(
      `SELECT COUNT(*) as active_subscriptions FROM subscriptions WHERE status = 'active'`
    )
    .get() as { active_subscriptions: number };

  const usageStats = await db
    .prepare(
      `SELECT COALESCE(SUM(requests), 0) as total_requests,
              COALESCE(SUM(input_tokens), 0) as total_input_tokens,
              COALESCE(SUM(output_tokens), 0) as total_output_tokens,
              COALESCE(SUM(credits_used), 0) as total_credits_used,
              COALESCE(SUM(estimated_cost_usd), 0) as total_provider_cost_usd
       FROM (
         SELECT COUNT(*) as requests,
                COALESCE(SUM(input_tokens), 0) as input_tokens,
                COALESCE(SUM(output_tokens), 0) as output_tokens,
                COALESCE(SUM(credits_used), 0) as credits_used,
                COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd
         FROM usage_logs
         UNION ALL
         SELECT requests, input_tokens, output_tokens, credits_used, estimated_cost_usd
         FROM archived_usage_rollups
       )`
    )
    .get() as {
    total_requests: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_credits_used: number;
    total_provider_cost_usd: number;
  };

  const revenueStats = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'verified' THEN amount_usd ELSE 0 END), 0) as total_revenue_usd,
              COALESCE(SUM(CASE WHEN status = 'refunded' THEN amount_usd ELSE 0 END), 0) as total_refunded_usd
       FROM payments`
    )
    .get() as { total_revenue_usd: number; total_refunded_usd: number };

  const dailyUsage = await db
    .prepare(
      `SELECT day, requests, credits, tokens, cost_usd
       FROM (
         SELECT day,
                COALESCE(SUM(requests), 0) as requests,
                COALESCE(SUM(credits_used), 0) as credits,
                COALESCE(SUM(tokens), 0) as tokens,
                COALESCE(SUM(estimated_cost_usd), 0) as cost_usd
         FROM (
           SELECT substr(created_at, 1, 10) as day,
                  COUNT(*) as requests,
                  COALESCE(SUM(credits_used), 0) as credits_used,
                  COALESCE(SUM(input_tokens + output_tokens), 0) as tokens,
                  COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd
           FROM usage_logs
           GROUP BY substr(created_at, 1, 10)
           UNION ALL
           SELECT day,
                  requests,
                  credits_used,
                  (input_tokens + output_tokens) as tokens,
                  estimated_cost_usd
           FROM archived_usage_rollups
         ) combined_daily
         GROUP BY day
         ORDER BY day DESC
         LIMIT 30
       ) recent
       ORDER BY day ASC`
    )
    .all();

  const rawModelBreakdown = await db
    .prepare(
      `SELECT agg.model_id,
              COALESCE(m.display_name, agg.model_id) as model_name,
              agg.provider_slug,
              p.name as provider_name,
              agg.requests,
              agg.tokens,
              agg.credits,
              agg.cost_usd,
              agg.avg_latency_ms
       FROM (
         SELECT model_id,
                provider_slug,
                COALESCE(SUM(requests), 0) as requests,
                COALESCE(SUM(tokens), 0) as tokens,
                COALESCE(SUM(credits_used), 0) as credits,
                COALESCE(SUM(estimated_cost_usd), 0) as cost_usd,
                CASE WHEN COALESCE(SUM(requests), 0) > 0
                  THEN CAST(COALESCE(SUM(latency_sum), 0) AS REAL) / SUM(requests)
                  ELSE 0
                END as avg_latency_ms
         FROM (
           SELECT model_id,
                  provider_slug,
                  COUNT(*) as requests,
                  COALESCE(SUM(input_tokens + output_tokens), 0) as tokens,
                  COALESCE(SUM(credits_used), 0) as credits_used,
                  COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd,
                  COALESCE(SUM(latency_ms), 0) as latency_sum
           FROM usage_logs
           GROUP BY model_id, provider_slug
           UNION ALL
           SELECT model_id,
                  provider_slug,
                  requests,
                  (input_tokens + output_tokens) as tokens,
                  credits_used,
                  estimated_cost_usd,
                  latency_ms_sum as latency_sum
           FROM archived_usage_rollups
         ) combined_models
         GROUP BY model_id, provider_slug
       ) agg
       LEFT JOIN ai_models m ON m.id = agg.model_id
       INNER JOIN ai_providers p ON p.slug = agg.provider_slug AND p.is_active = 1
       ORDER BY agg.requests DESC, agg.cost_usd DESC`
    )
    .all() as Array<{
    model_id: string;
    model_name: string;
    provider_slug: string;
    provider_name: string | null;
    requests: number;
    tokens: number;
    credits: number;
    cost_usd: number;
    avg_latency_ms: number;
  }>;

  const modelBreakdown = rawModelBreakdown.map((row) => ({
    ...row,
    provider_name: formatApiProviderLabel(row.provider_slug, row.provider_name),
  }));

  const rawProviderBreakdown = await db
    .prepare(
      `SELECT agg.provider_slug,
              p.name as provider_name,
              agg.requests,
              agg.tokens,
              agg.credits,
              agg.cost_usd,
              agg.avg_latency_ms
       FROM (
         SELECT provider_slug,
                COALESCE(SUM(requests), 0) as requests,
                COALESCE(SUM(tokens), 0) as tokens,
                COALESCE(SUM(credits_used), 0) as credits,
                COALESCE(SUM(estimated_cost_usd), 0) as cost_usd,
                CASE WHEN COALESCE(SUM(requests), 0) > 0
                  THEN CAST(COALESCE(SUM(latency_sum), 0) AS REAL) / SUM(requests)
                  ELSE 0
                END as avg_latency_ms
         FROM (
           SELECT provider_slug,
                  COUNT(*) as requests,
                  COALESCE(SUM(input_tokens + output_tokens), 0) as tokens,
                  COALESCE(SUM(credits_used), 0) as credits_used,
                  COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd,
                  COALESCE(SUM(latency_ms), 0) as latency_sum
           FROM usage_logs
           GROUP BY provider_slug
           UNION ALL
           SELECT provider_slug,
                  requests,
                  (input_tokens + output_tokens) as tokens,
                  credits_used,
                  estimated_cost_usd,
                  latency_ms_sum as latency_sum
           FROM archived_usage_rollups
         ) combined_providers
         GROUP BY provider_slug
       ) agg
       INNER JOIN ai_providers p ON p.slug = agg.provider_slug AND p.is_active = 1
       ORDER BY agg.cost_usd DESC, agg.requests DESC`
    )
    .all() as Array<{
    provider_slug: string;
    provider_name: string | null;
    requests: number;
    tokens: number;
    credits: number;
    cost_usd: number;
    avg_latency_ms: number;
  }>;

  const providerBreakdown = rawProviderBreakdown.map((row) => ({
    ...row,
    provider_name: formatApiProviderLabel(row.provider_slug, row.provider_name),
  }));

  const netProfitEstimate = Number(
    (revenueStats.total_revenue_usd - revenueStats.total_refunded_usd - usageStats.total_provider_cost_usd).toFixed(2)
  );

  res.json({
    kpis: {
      totalUsers: userStats.total_users,
      activeUsers: userStats.active_users,
      suspendedUsers: userStats.suspended_users,
      activeSubscriptions: subStats.active_subscriptions,
      totalRequests: usageStats.total_requests,
      totalTokens: usageStats.total_input_tokens + usageStats.total_output_tokens,
      totalCreditsUsed: usageStats.total_credits_used,
      totalProviderCostUsd: Number(usageStats.total_provider_cost_usd.toFixed(4)),
      totalRevenueUsd: Number(revenueStats.total_revenue_usd.toFixed(2)),
      totalRefundedUsd: Number(revenueStats.total_refunded_usd.toFixed(2)),
      netProfitEstimateUsd: netProfitEstimate,
    },
    dailyUsage,
    providerBreakdown,
    modelBreakdown,
  });
});

// 2. User Management
adminRouter.get('/users', async (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';

  let sql = `
    SELECT u.id, u.email, u.name, u.role, u.status, u.credits_balance, u.plan_id,
           u.billing_cycle, u.cycle_renews_at, u.created_at,
           p.name as plan_name,
           (SELECT COUNT(*) FROM usage_logs ul WHERE ul.user_id = u.id) as request_count
    FROM users u
    JOIN subscription_plans p ON p.id = u.plan_id
    WHERE 1=1
  `;
  const params: unknown[] = [];
  if (status === 'active' || status === 'suspended') {
    sql += ' AND u.status = ?';
    params.push(status);
  }
  if (search) {
    sql += ' AND (u.email ILIKE ? OR u.name ILIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += ' ORDER BY u.created_at DESC';

  const rows = await db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  res.json({
    users: rows.map((u) => ({
      id: String(u.id),
      email: String(u.email),
      name: String(u.name),
      role: String(u.role),
      status: String(u.status),
      creditsBalance: Number(u.credits_balance),
      planId: String(u.plan_id),
      planName: String(u.plan_name),
      billingCycle: String(u.billing_cycle),
      cycleRenewsAt: String(u.cycle_renews_at),
      requestCount: Number(u.request_count ?? 0),
      createdAt: String(u.created_at),
    })),
  });
});

const patchUserSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  role: z.enum(['user', 'admin']).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  planId: z.string().min(1).optional(),
  grantPlanCredits: z.boolean().optional(),
  creditDelta: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  creditReason: z.string().max(200).optional(),
});

adminRouter.patch('/users/:id', async (req, res) => {
  const parsed = patchUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update.' });
    return;
  }

  const targetId = req.params.id;
  const target = await db
    .prepare('SELECT id, email, role, plan_id, billing_cycle FROM users WHERE id = ?')
    .get(targetId) as
    | { id: string; email: string; role: string; plan_id: string; billing_cycle: 'monthly' | 'yearly' }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const isTargetOwner = isOwnerAdminEmail(target.email);
  if ((targetId === req.authUser!.id || isTargetOwner) && parsed.data.status === 'suspended') {
    res.status(400).json({ error: 'Cannot suspend your own account or the primary owner administrator.' });
    return;
  }

  if (parsed.data.role === 'user' && target.role === 'admin') {
    if (isTargetOwner) {
      res.status(403).json({ error: 'The primary owner administrator cannot be demoted.' });
      return;
    }
    const adminCount = (
      await db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    if (adminCount <= 1) {
      res.status(400).json({ error: 'Cannot demote the last remaining administrator.' });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  if (parsed.data.name) {
    await db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.name.trim(),
      nowIso,
      targetId
    );
  }
  if (parsed.data.role) {
    await db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.role,
      nowIso,
      targetId
    );
  }
  if (parsed.data.status) {
    await db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status,
      nowIso,
      targetId
    );
    if (parsed.data.status === 'suspended') {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }
  }
  if (parsed.data.planId && parsed.data.planId !== target.plan_id) {
    const planExists = await db
      .prepare('SELECT id, name, monthly_credits FROM subscription_plans WHERE id = ?')
      .get(parsed.data.planId) as { id: string; name: string; monthly_credits: number } | undefined;
    if (!planExists) {
      res.status(404).json({ error: 'Target subscription plan not found.' });
      return;
    }
    const nextRenewal = getNextCycleDate(target.billing_cycle || 'monthly');
    await db.transaction(async () => {
      await db.prepare(
        'UPDATE users SET plan_id = ?, cycle_renews_at = ?, updated_at = ? WHERE id = ?'
      ).run(planExists.id, nextRenewal, nowIso, targetId);

      // Sync active subscriptions ledger so Financials reflects admin plan updates
      await db.prepare(
        "UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE user_id = ? AND status = 'active'"
      ).run(nowIso, targetId);

      await db.prepare(`
        INSERT INTO subscriptions (
          id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
          current_period_start, current_period_end, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', 'manual', NULL, ?, ?, ?, ?)
      `).run(
        'sub-' + crypto.randomUUID(),
        targetId,
        planExists.id,
        target.billing_cycle || 'monthly',
        nowIso,
        nextRenewal,
        nowIso,
        nowIso
      );
    });

    if (parsed.data.grantPlanCredits && planExists.monthly_credits > 0) {
      await adjustCreditsAtomic({
        userId: targetId,
        delta: planExists.monthly_credits,
        type: 'plan_upgrade',
        description: `Admin plan change to ${planExists.name} (${planExists.monthly_credits} credits)`,
      });
    }
  }
  if (parsed.data.creditDelta && parsed.data.creditDelta !== 0) {
    await adjustCreditsAtomic({
      userId: targetId,
      delta: parsed.data.creditDelta,
      type: 'admin_adjustment',
      description: parsed.data.creditReason?.trim() || 'Administrator credit adjustment',
    });
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_user',
    targetType: 'user',
    targetId,
    details: parsed.data as Record<string, unknown>,
  });

  res.json({ ok: true });
});

adminRouter.post('/users/:id/revoke-sessions', async (req, res) => {
  const target = await db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.params.id) as
    | { id: string; email: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const keepToken = target.id === req.authUser!.id ? req.sessionTokenHash : undefined;
  const revokedCount = await revokeUserSessions(target.id, keepToken);
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'revoke_user_sessions',
    targetType: 'user',
    targetId: target.id,
    details: { email: target.email, revokedCount },
  });
  res.json({ ok: true, revokedCount });
});

adminRouter.delete('/users/:id', async (req, res) => {
  const target = await db
    .prepare('SELECT id, email, role FROM users WHERE id = ?')
    .get(req.params.id) as { id: string; email: string; role: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.id === req.authUser!.id || isOwnerAdminEmail(target.email)) {
    res.status(403).json({
      error: 'You cannot delete your own account or the primary owner administrator.',
    });
    return;
  }
  if (target.role === 'admin') {
    const adminCount = (
      await db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    if (adminCount <= 1) {
      res.status(403).json({ error: 'Cannot delete the last remaining administrator.' });
      return;
    }
  }

  await db.transaction(async (tx) => {
    await tx.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    await tx.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  });
  await recordDeletedUserEmail(target.email);

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'delete_user',
    targetType: 'user',
    targetId: target.id,
    details: { email: target.email },
  });
  res.json({ ok: true });
});

adminRouter.get('/users/:id/usage', async (req, res) => {
  const logs = await db
    .prepare(
      `SELECT u.*, m.display_name as model_name
       FROM usage_logs u
       LEFT JOIN ai_models m ON m.id = u.model_id
       WHERE u.user_id = ?
       ORDER BY u.created_at DESC
       LIMIT 40`
    )
    .all(req.params.id);
  const transactions = await db
    .prepare('SELECT * FROM credit_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(req.params.id);
  res.json({ logs, transactions });
});

// 3. AI Providers (Environment-based server credentials only — no UI secret inputs)
adminRouter.get('/providers', async (_req, res) => {
  syncConfiguredEnvProviders(db);
  const rows = await db
    .prepare('SELECT * FROM ai_providers ORDER BY is_active DESC, name ASC')
    .all() as Array<Record<string, unknown>>;
  const existingSlugs = new Set(rows.map((p) => String(p.slug).toLowerCase()));
  res.json({
    providers: rows.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      baseUrl: String(p.base_url),
      envKeyName: String(p.env_key_name),
      isConfigured: isProviderEnvConfigured(String(p.env_key_name)),
      isActive: Boolean(p.is_active),
      timeoutMs: Number(p.timeout_ms),
      maxRetries: Number(p.max_retries),
      rateLimitRpm: Number(p.rate_limit_rpm),
      updatedAt: String(p.updated_at),
    })),
    presets: OFFICIAL_PROVIDER_PRESETS.map((preset) => ({
      ...preset,
      isRegistered: existingSlugs.has(preset.slug.toLowerCase()),
      isConfigured: isProviderEnvConfigured(preset.envKeyName),
    })),
  });
});

const createProviderSchema = z.union([
  z.object({
    presetSlug: z.string().min(2).max(48),
    runLiveTest: z.boolean().optional(),
  }),
  z.object({
    name: z.string().min(2).max(80),
    slug: z
      .string()
      .min(2)
      .max(40)
      .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Slug must be lowercase letters, numbers, or hyphens.'),
    baseUrl: z.string().url(),
    envKeyName: z
      .string()
      .min(3)
      .max(64)
      .regex(/^[A-Z][A-Z0-9_]*$/, 'Env secret name must be UPPER_SNAKE_CASE (e.g. MY_AI_API_KEY).'),
    timeoutMs: z.number().int().min(5000).max(180000).optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
    rateLimitRpm: z.number().int().min(1).max(10000).optional(),
    runLiveTest: z.boolean().optional(),
  }),
]);

adminRouter.post('/providers', async (req, res) => {
  const parsed = createProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider details.' });
    return;
  }

  const nowIso = new Date().toISOString();
  let providerId = '';
  let slug = '';
  let name = '';
  let baseUrl = '';
  let envKeyName = '';
  let timeoutMs = 60000;
  let maxRetries = 2;
  let rateLimitRpm = 60;
  let runLiveTest = true;

  if ('presetSlug' in parsed.data) {
    const presetSlug = parsed.data.presetSlug.trim().toLowerCase();
    const preset = OFFICIAL_PROVIDER_PRESETS.find((p) => p.slug === presetSlug);
    if (!preset) {
      res.status(404).json({ error: `Unknown official provider preset "${presetSlug}".` });
      return;
    }
    providerId = preset.id;
    slug = preset.slug;
    name = preset.name;
    baseUrl = preset.baseUrl;
    envKeyName = preset.envKeyName;
    timeoutMs = preset.defaultTimeoutMs;
    rateLimitRpm = preset.defaultRateLimitRpm;
    runLiveTest = parsed.data.runLiveTest ?? true;
  } else {
    slug = parsed.data.slug.trim().toLowerCase();
    const urlCheck = isAllowedProviderBaseUrl(parsed.data.baseUrl);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.error || 'Invalid provider HTTPS Base URL.' });
      return;
    }
    providerId = `prov-${slug}`;
    name = parsed.data.name.trim();
    baseUrl = parsed.data.baseUrl.trim().replace(/\/$/, '');
    envKeyName = parsed.data.envKeyName.trim().toUpperCase();
    timeoutMs = parsed.data.timeoutMs ?? 60000;
    maxRetries = parsed.data.maxRetries ?? 2;
    rateLimitRpm = parsed.data.rateLimitRpm ?? 60;
    runLiveTest = parsed.data.runLiveTest ?? true;
  }

  const existing = await db
    .prepare('SELECT id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at FROM ai_providers WHERE LOWER(slug) = LOWER(?) LIMIT 1')
    .get(slug) as Record<string, unknown> | undefined;

  let created = false;
  if (existing) {
    providerId = String(existing.id);
    await db.prepare('UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE id = ?').run(
      nowIso,
      providerId
    );
  } else {
    created = true;
    await db.prepare(`
      INSERT INTO ai_providers (
        id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(providerId, slug, name, baseUrl, envKeyName, timeoutMs, maxRetries, rateLimitRpm, nowIso);
  }

  clearProviderRouteCache(providerId);

  const freshRow = await db
    .prepare('SELECT * FROM ai_providers WHERE id = ?')
    .get(providerId) as Record<string, unknown>;

  const providerRecord = {
    id: String(freshRow.id),
    slug: String(freshRow.slug),
    name: String(freshRow.name),
    baseUrl: String(freshRow.base_url),
    envKeyName: String(freshRow.env_key_name),
    isConfigured: isProviderEnvConfigured(String(freshRow.env_key_name)),
    isActive: Boolean(freshRow.is_active),
    timeoutMs: Number(freshRow.timeout_ms),
    maxRetries: Number(freshRow.max_retries),
    rateLimitRpm: Number(freshRow.rate_limit_rpm),
    updatedAt: String(freshRow.updated_at),
  };

  let testResult: { ok: boolean; latencyMs: number; message: string; status?: number } | null = null;
  if (runLiveTest) {
    testResult = await probeProviderLiveConnection({
      id: providerRecord.id,
      slug: providerRecord.slug,
      name: providerRecord.name,
      baseUrl: providerRecord.baseUrl,
      envKeyName: providerRecord.envKeyName,
      isActive: providerRecord.isActive,
    });
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: created ? 'create_provider' : 'connect_provider',
    targetType: 'ai_provider',
    targetId: providerRecord.id,
    details: { slug: providerRecord.slug, name: providerRecord.name, isConfigured: providerRecord.isConfigured },
  });

  res.status(created ? 201 : 200).json({
    ok: true,
    created,
    provider: providerRecord,
    testResult,
  });
});

const patchProviderSchema = z.object({
  isActive: z.boolean().optional(),
  baseUrl: z.string().url().optional(),
  timeoutMs: z.number().int().min(5000).max(180000).optional(),
  maxRetries: z.number().int().min(0).max(5).optional(),
  rateLimitRpm: z.number().int().min(1).max(10000).optional(),
});

adminRouter.patch('/providers/:id', async (req, res) => {
  const parsed = patchProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider settings.' });
    return;
  }
  const existing = await db.prepare('SELECT id FROM ai_providers WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (parsed.data.isActive !== undefined) {
    await db.prepare('UPDATE ai_providers SET is_active = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.isActive ? 1 : 0,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.baseUrl !== undefined) {
    const urlCheck = isAllowedProviderBaseUrl(parsed.data.baseUrl);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.error || 'Invalid provider Base URL.' });
      return;
    }
    await db.prepare('UPDATE ai_providers SET base_url = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.baseUrl.trim(),
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.timeoutMs !== undefined) {
    await db.prepare('UPDATE ai_providers SET timeout_ms = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.timeoutMs,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.maxRetries !== undefined) {
    await db.prepare('UPDATE ai_providers SET max_retries = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.maxRetries,
      nowIso,
      req.params.id
    );
  }
  if (parsed.data.rateLimitRpm !== undefined) {
    await db.prepare('UPDATE ai_providers SET rate_limit_rpm = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.rateLimitRpm,
      nowIso,
      req.params.id
    );
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_provider',
    targetType: 'ai_provider',
    targetId: req.params.id,
    details: parsed.data as Record<string, unknown>,
  });

  res.json({ ok: true });
});

adminRouter.post('/providers/:id/test', async (req, res) => {
  const provider = await db
    .prepare('SELECT id, slug, name, base_url, env_key_name, is_active FROM ai_providers WHERE id = ?')
    .get(req.params.id) as
    | { id: string; slug: string; name: string; base_url: string; env_key_name: string; is_active: number }
    | undefined;
  if (!provider) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const probe = await probeProviderLiveConnection({
    id: provider.id,
    slug: provider.slug,
    name: provider.name,
    baseUrl: provider.base_url,
    envKeyName: provider.env_key_name,
    isActive: Boolean(provider.is_active),
  });
  res.json(probe);
});

// 3b. Unified Multi-Route Model Hub (loads live models across OpenRouter, Google Gemini, OpenAI, Anthropic & custom routes)
adminRouter.get('/model-hub', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const routeId = typeof req.query.routeId === 'string' ? req.query.routeId.trim() : 'all';
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : 80;
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';

  syncConfiguredEnvProviders(db);
  const providerRows = await db
    .prepare('SELECT * FROM ai_providers ORDER BY name ASC')
    .all() as Array<Record<string, unknown>>;

  const providers: HubProviderRow[] = providerRows.map((p) => ({
    id: String(p.id),
    slug: String(p.slug),
    name: String(p.name),
    baseUrl: String(p.base_url),
    envKeyName: String(p.env_key_name),
    isActive: Boolean(p.is_active),
  }));

  const registeredRows = await db
    .prepare(
      `SELECT m.id, m.provider_id, m.model_key, m.display_name, m.capabilities_json, m.is_active, m.assigned_family_id, p.slug as provider_slug
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id`
    )
    .all() as Array<Record<string, unknown>>;

  const registeredByRouteAndKey = new Map<
    string,
    { id: string; isActive: boolean; assignedFamilyId: string | null }
  >();
  const addedCountByProvider = new Map<string, number>();
  const liveCountByProvider = new Map<string, number>();
  const familyOptionsMap = new Map<string, { id: string; label: string }>();

  for (const builtIn of ['chatgpt', 'gemini', 'claude', 'grok', 'deepseek', 'meta-llama', 'qwen', 'mistralai', 'perplexity']) {
    const meta = getProviderFamilyMeta(builtIn);
    familyOptionsMap.set(meta.id, { id: meta.id, label: meta.label });
  }

  for (const r of registeredRows) {
    const pid = String(r.provider_id);
    const mk = String(r.model_key || '').trim().toLowerCase();
    const active = Boolean(r.is_active);
    const assigned = r.assigned_family_id ? String(r.assigned_family_id) : null;
    registeredByRouteAndKey.set(`${pid}::${mk}`, {
      id: String(r.id),
      isActive: active,
      assignedFamilyId: assigned,
    });
    addedCountByProvider.set(pid, (addedCountByProvider.get(pid) || 0) + 1);
    if (active) {
      liveCountByProvider.set(pid, (liveCountByProvider.get(pid) || 0) + 1);
    }
    const fam = classifyModelProviderFamily({
      id: String(r.id),
      modelKey: String(r.model_key),
      displayName: String(r.display_name),
      providerSlug: String(r.provider_slug),
      assignedFamilyId: assigned,
      capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
    });
    if (fam) {
      const meta = getProviderFamilyMeta(fam);
      familyOptionsMap.set(meta.id, { id: meta.id, label: meta.label });
    }
  }

  const targetProviders =
    routeId === 'all' || !routeId
      ? providers
      : providers.filter((p) => p.id === routeId || p.slug === routeId);

  const fetchedAll = await Promise.all(
    providers.map(async (prov) => {
      const shouldFetchFull =
        targetProviders.some((t) => t.id === prov.id) || routeId === 'all';
      if (!shouldFetchFull) {
        const quick = await fetchModelsForProviderRoute(prov, false);
        return { prov, ...quick };
      }
      const resData = await fetchModelsForProviderRoute(prov, refresh);
      return { prov, ...resData };
    })
  );

  const routesSummary = fetchedAll.map(({ prov, models: routeModels, source, errorNote }) => ({
    id: prov.id,
    slug: prov.slug,
    name: prov.name,
    baseUrl: prov.baseUrl,
    envKeyName: prov.envKeyName,
    isConfigured: isProviderEnvConfigured(prov.envKeyName),
    isActive: prov.isActive,
    source,
    errorNote: errorNote || null,
    totalDiscoveredCount: routeModels.length,
    addedModelsCount: addedCountByProvider.get(prov.id) || 0,
    liveModelsCount: liveCountByProvider.get(prov.id) || 0,
  }));

  const targetIds = new Set(targetProviders.map((p) => p.id));
  const combinedDiscovered = fetchedAll
    .filter(({ prov }) => targetIds.has(prov.id))
    .flatMap(({ models: routeModels }) => routeModels);

  for (const item of combinedDiscovered) {
    if (!familyOptionsMap.has(item.vendorFamilyId)) {
      familyOptionsMap.set(item.vendorFamilyId, {
        id: item.vendorFamilyId,
        label: item.vendorFamilyLabel,
      });
    }
  }

  const matched = searchHubDiscoveredModels(combinedDiscovered, q, limit).map((item) => {
    const reg = registeredByRouteAndKey.get(`${item.providerId}::${item.modelKey.toLowerCase()}`);
    const routeMeta = routesSummary.find((r) => r.id === item.providerId);
    return {
      ...item,
      providerConfigured: routeMeta?.isConfigured ?? false,
      providerActive: routeMeta?.isActive ?? false,
      alreadyAdded: Boolean(reg),
      registeredModelId: reg?.id ?? null,
      registeredIsActive: reg?.isActive ?? false,
      registeredAssignedFamilyId: reg?.assignedFamilyId ?? null,
    };
  });

  const registeredSlugs = new Set(providers.map((p) => p.slug.toLowerCase()));
  const presets = OFFICIAL_PROVIDER_PRESETS.map((preset) => ({
    ...preset,
    isRegistered: registeredSlugs.has(preset.slug.toLowerCase()),
    isConfigured: isProviderEnvConfigured(preset.envKeyName),
  }));

  res.json({
    routes: routesSummary,
    presets,
    models: matched,
    totalMatchingInScope: combinedDiscovered.length,
    availableFamilies: Array.from(familyOptionsMap.values()),
    providerFamilyVisibility: await getProviderFamilyVisibility(),
  });
});

// 4. AI Models CRUD
adminRouter.get('/models', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rows = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       ORDER BY p.name ASC, m.min_plan_tier ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  res.json({
    models: rows.map((r) => ({
      id: String(r.id),
      providerId: String(r.provider_id),
      providerSlug: String(r.provider_slug),
      providerName: String(r.provider_name),
      providerConfigured: isProviderEnvConfigured(String(r.env_key_name)),
      providerActive: Boolean(r.provider_active),
      modelKey: String(r.model_key),
      displayName: String(r.display_name),
      description: String(r.description ?? ''),
      capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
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
    })),
    providerFamilyVisibility: await getProviderFamilyVisibility(),
    providerFamilyBranding: await getProviderFamilyBranding(),
  });
});

const providerFamilyToggleSchema = z.object({
  enabled: z.boolean(),
});

adminRouter.patch('/provider-families/:familyId', async (req, res) => {
  const familyId = String(req.params.familyId || '').trim().toLowerCase();
  if (!isProviderFamilyId(familyId)) {
    res.status(400).json({ error: 'Invalid AI provider family.' });
    return;
  }

  const parsed = providerFamilyToggleSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'enabled must be a boolean.' });
    return;
  }

  const providerFamilyVisibility = await saveProviderFamilyVisibility({
    [familyId]: parsed.data.enabled,
  });

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: parsed.data.enabled ? 'enable_provider_family' : 'disable_provider_family',
    targetType: 'provider_family',
    targetId: familyId,
    details: { enabled: parsed.data.enabled },
  });

  res.json({ ok: true, providerFamilyVisibility });
});

const providerFamilyBrandingSchema = z.object({
  reset: z.boolean().optional(),
  label: z.string().max(48).optional(),
  shortLabel: z.string().max(24).optional(),
  subtitle: z.string().max(160).optional(),
  logoUrl: z.string().max(360_000).nullable().optional(),
  badgeText: z.string().max(6).nullable().optional(),
  badgeColor: z.string().max(16).nullable().optional(),
});

adminRouter.patch('/provider-families/:familyId/branding', async (req, res) => {
  const familyId = String(req.params.familyId || '').trim().toLowerCase();
  if (!isProviderFamilyId(familyId)) {
    res.status(400).json({ error: 'Invalid AI provider family.' });
    return;
  }

  const parsed = providerFamilyBrandingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid brand settings.' });
    return;
  }

  const d = parsed.data;
  if (d.reset) {
    const providerFamilyBranding = await saveProviderFamilyBranding(familyId, null);
    await logAdminActivity({
      adminUserId: req.authUser!.id,
      action: 'reset_provider_family_branding',
      targetType: 'provider_family',
      targetId: familyId,
      details: { reset: true },
    });
    res.json({ ok: true, providerFamilyBranding });
    return;
  }

  const trimmedLogo = typeof d.logoUrl === 'string' ? d.logoUrl.trim() : '';
  if (trimmedLogo && !isSafeBrandLogoUrl(trimmedLogo)) {
    res.status(400).json({
      error: 'Logo must be a valid public HTTPS image URL or an uploaded PNG/JPG/WebP image.',
    });
    return;
  }

  const trimmedColor = typeof d.badgeColor === 'string' ? d.badgeColor.trim() : '';
  if (trimmedColor && !isSafeBrandHexColor(trimmedColor)) {
    res.status(400).json({ error: 'Badge color must be a valid 6-digit hex color (e.g. #6366f1).' });
    return;
  }

  const providerFamilyBranding = await saveProviderFamilyBranding(familyId, {
    label: d.label?.trim() || undefined,
    shortLabel: d.shortLabel?.trim() || undefined,
    subtitle: d.subtitle?.trim() || undefined,
    logoUrl: trimmedLogo || null,
    badgeText: d.badgeText?.trim() || null,
    badgeColor: trimmedColor || null,
  });

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_provider_family_branding',
    targetType: 'provider_family',
    targetId: familyId,
    details: {
      label: d.label?.trim() || null,
      subtitle: d.subtitle?.trim() || null,
      hasCustomLogo: Boolean(trimmedLogo),
      badgeText: d.badgeText?.trim() || null,
      badgeColor: trimmedColor || null,
    },
  });

  res.json({ ok: true, providerFamilyBranding });
});

const bulkFamilyModelsToggleSchema = z.object({
  isActive: z.boolean(),
});

adminRouter.post('/provider-families/:familyId/models-toggle', async (req, res) => {
  const familyId = String(req.params.familyId || '').trim().toLowerCase();
  if (!isAdminModelGroupId(familyId)) {
    res.status(400).json({ error: 'Invalid provider group.' });
    return;
  }

  const parsed = bulkFamilyModelsToggleSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'isActive must be a boolean.' });
    return;
  }

  const rows = await db
    .prepare(
      `SELECT m.id, m.model_key, m.display_name, m.capabilities_json, m.assigned_family_id, p.slug as provider_slug
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id`
    )
    .all() as Array<Record<string, unknown>>;

  const targetIds: string[] = [];
  for (const r of rows) {
    const groups = getModelAdminGroupIds({
      id: String(r.id),
      modelKey: String(r.model_key),
      displayName: String(r.display_name),
      providerSlug: String(r.provider_slug),
      assignedFamilyId: r.assigned_family_id ? String(r.assigned_family_id) : null,
      capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
    });
    if (groups.includes(familyId)) {
      targetIds.push(String(r.id));
    }
  }

  const nowIso = new Date().toISOString();
  await db.transaction(async (tx) => {
    const updateStmt = tx.prepare('UPDATE ai_models SET is_active = ?, updated_at = ? WHERE id = ?');
    for (const id of targetIds) {
      await updateStmt.run(parsed.data.isActive ? 1 : 0, nowIso, id);
    }
  });

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: parsed.data.isActive ? 'bulk_enable_family_models' : 'bulk_disable_family_models',
    targetType: 'provider_family',
    targetId: familyId,
    details: { isActive: parsed.data.isActive, affectedCount: targetIds.length },
  });

  res.json({ ok: true, affectedCount: targetIds.length });
});

const modelPayloadSchema = z.object({
  providerId: z.string().min(1),
  modelKey: z.string().min(1).max(120),
  displayName: z.string().min(1).max(120),
  description: z.string().max(400).default(''),
  capabilities: z
    .array(z.enum(['chat', 'writing', 'coding', 'vision', 'image', 'video', 'reasoning']))
    .min(1),
  creditCostBase: z.number().min(0).max(1_000_000),
  creditCostPer1kTokens: z.number().min(0).max(100_000),
  providerInputCostPer1m: z.number().min(0).max(500),
  providerOutputCostPer1m: z.number().min(0).max(500),
  maxInputTokens: z.number().int().min(1000).max(2_000_000),
  maxOutputTokens: z.number().int().min(256).max(128_000),
  minPlanTier: z.number().int().min(0).max(10),
  isActive: z.boolean().default(true),
  assignedFamilyId: z.string().max(50).nullable().optional(),
  logoUrl: z.string().max(360_000).nullable().optional(),
});

adminRouter.get('/models/live-catalog', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 24;
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(60, Math.floor(limitRaw))) : 24;
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';

  const { models: liveCatalog, source, totalLiveCount } = await fetchLiveOpenRouterCatalog(refresh);

  const existingRows = (await db
    .prepare(
      `SELECT m.id, m.model_key, m.display_name, m.capabilities_json, m.assigned_family_id, p.slug as provider_slug
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id`
    )
    .all()) as Array<Record<string, unknown>>;

  const existingModelKeys = new Set<string>();
  const existingFamilies = new Set<string>(['chatgpt', 'gemini', 'claude', 'grok']);
  for (const r of existingRows) {
    const mk = String(r.model_key || '').trim().toLowerCase();
    if (mk) existingModelKeys.add(mk);
    const fam = classifyModelProviderFamily({
      id: String(r.id),
      modelKey: String(r.model_key),
      displayName: String(r.display_name),
      providerSlug: String(r.provider_slug),
      assignedFamilyId: r.assigned_family_id ? String(r.assigned_family_id) : null,
      capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
    });
    if (fam) existingFamilies.add(fam);
  }

  const openrouterProv = await db
    .prepare("SELECT id FROM ai_providers WHERE slug = 'openrouter' LIMIT 1")
    .get() as { id: string } | undefined;

  const matched = searchLiveModelSuggestions(liveCatalog, q, limit).map((item) => ({
    ...item,
    providerId: openrouterProv?.id || 'prov-openrouter',
    alreadyAdded: existingModelKeys.has(item.modelKey.toLowerCase()),
    providerFamilyExists: existingFamilies.has(item.vendorFamilyId),
  }));

  res.json({
    models: matched,
    source,
    totalLiveCount,
    openrouterProviderId: openrouterProv?.id || 'prov-openrouter',
  });
});

adminRouter.post('/models', async (req, res) => {
  const parsed = modelPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model fields.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const id = 'mdl-' + crypto.randomUUID().slice(0, 12);
  const d = parsed.data;
  const trimmedKey = d.modelKey.trim();
  const trimmedName = d.displayName.trim();

  let providerRow = await db
    .prepare('SELECT id, slug, name, is_active FROM ai_providers WHERE id = ?')
    .get(d.providerId) as { id: string; slug: string; name: string; is_active: number } | undefined;

  if (!providerRow) {
    providerRow = await db
      .prepare("SELECT id, slug, name, is_active FROM ai_providers WHERE slug = 'openrouter' LIMIT 1")
      .get() as { id: string; slug: string; name: string; is_active: number } | undefined;
  }

  if (!providerRow) {
    res.status(400).json({ error: 'Selected AI provider not found.' });
    return;
  }

  const duplicate = await db
    .prepare(
      'SELECT id, display_name FROM ai_models WHERE provider_id = ? AND LOWER(model_key) = LOWER(?)'
    )
    .get(providerRow.id, trimmedKey) as { id: string; display_name: string } | undefined;
  if (duplicate) {
    res.status(409).json({
      error: `Model "${trimmedKey}" is already registered as "${duplicate.display_name}".`,
    });
    return;
  }

  if (!providerRow.is_active) {
    await db.prepare('UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE id = ?').run(
      nowIso,
      providerRow.id
    );
  }

  const cleanAssignedFamily =
    d.assignedFamilyId && isProviderFamilyId(d.assignedFamilyId.trim().toLowerCase())
      ? d.assignedFamilyId.trim().toLowerCase()
      : null;

  const detectedFamilyId = classifyModelProviderFamily({
    id,
    modelKey: trimmedKey,
    displayName: trimmedName,
    capabilities: d.capabilities,
    providerSlug: providerRow.slug,
    assignedFamilyId: cleanAssignedFamily,
  });

  let familyExistedBefore = true;
  if (detectedFamilyId && !isBuiltInProviderFamilyId(detectedFamilyId)) {
    const existingRows = await db
      .prepare(
        `SELECT m.id, m.model_key, m.display_name, m.capabilities_json, m.assigned_family_id, p.slug as provider_slug
         FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id`
      )
      .all() as Array<Record<string, unknown>>;
    familyExistedBefore = existingRows.some(
      (r) =>
        classifyModelProviderFamily({
          id: String(r.id),
          modelKey: String(r.model_key),
          displayName: String(r.display_name),
          providerSlug: String(r.provider_slug),
          assignedFamilyId: r.assigned_family_id ? String(r.assigned_family_id) : null,
          capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
        }) === detectedFamilyId
    );
  }

  const rawLogoUrl = typeof d.logoUrl === 'string' ? d.logoUrl.trim() : '';
  if (rawLogoUrl && !isSafeBrandLogoUrl(rawLogoUrl)) {
    res.status(400).json({
      error: 'Model logo must be a valid public HTTPS image URL or an uploaded PNG/JPG/WebP image.',
    });
    return;
  }
  const cleanLogoUrl = rawLogoUrl || null;

  await db.prepare(`
    INSERT INTO ai_models (
      id, provider_id, model_key, display_name, description, capabilities_json,
      credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
      provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
      min_plan_tier, is_active, assigned_family_id, logo_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    providerRow.id,
    trimmedKey,
    trimmedName,
    d.description.trim(),
    JSON.stringify(d.capabilities),
    d.creditCostBase,
    d.creditCostPer1kTokens,
    d.providerInputCostPer1m,
    d.providerOutputCostPer1m,
    d.maxInputTokens,
    d.maxOutputTokens,
    d.minPlanTier,
    d.isActive ? 1 : 0,
    cleanAssignedFamily,
    cleanLogoUrl,
    nowIso,
    nowIso
  );

  let updatedVisibility = await getProviderFamilyVisibility();
  let autoAddedProviderFamily: { id: string; label: string; isNew: boolean } | null = null;
  if (detectedFamilyId && isProviderFamilyId(detectedFamilyId)) {
    updatedVisibility = await saveProviderFamilyVisibility({ [detectedFamilyId]: true });
    const meta = getProviderFamilyMeta(detectedFamilyId);
    autoAddedProviderFamily = {
      id: meta.id,
      label: meta.label,
      isNew: !familyExistedBefore,
    };
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'create_model',
    targetType: 'ai_model',
    targetId: id,
    details: {
      displayName: trimmedName,
      modelKey: trimmedKey,
      providerId: providerRow.id,
      autoAddedProviderFamily,
    },
  });

  res.status(201).json({
    id,
    autoAddedProviderFamily,
    providerFamilyVisibility: updatedVisibility,
  });
});

adminRouter.patch('/models/:id', async (req, res) => {
  const parsed = modelPayloadSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model update.' });
    return;
  }
  const existing = await db.prepare('SELECT id FROM ai_models WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }

  const d = parsed.data;
  if (d.logoUrl !== undefined && d.logoUrl !== null) {
    const trimmedLogo = String(d.logoUrl).trim();
    if (trimmedLogo && !isSafeBrandLogoUrl(trimmedLogo)) {
      res.status(400).json({
        error: 'Model logo must be a valid public HTTPS image URL or an uploaded PNG/JPG/WebP image.',
      });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  const updates: string[] = ['updated_at = ?'];
  const values: unknown[] = [nowIso];

  const fieldMap: Array<[keyof typeof d, string, (v: unknown) => unknown]> = [
    ['providerId', 'provider_id', (v) => v],
    ['modelKey', 'model_key', (v) => String(v).trim()],
    ['displayName', 'display_name', (v) => String(v).trim()],
    ['description', 'description', (v) => String(v).trim()],
    ['capabilities', 'capabilities_json', (v) => JSON.stringify(v)],
    ['creditCostBase', 'credit_cost_base', (v) => v],
    ['creditCostPer1kTokens', 'credit_cost_per_1k_tokens', (v) => v],
    ['providerInputCostPer1m', 'provider_input_cost_per_1m', (v) => v],
    ['providerOutputCostPer1m', 'provider_output_cost_per_1m', (v) => v],
    ['maxInputTokens', 'max_input_tokens', (v) => v],
    ['maxOutputTokens', 'max_output_tokens', (v) => v],
    ['minPlanTier', 'min_plan_tier', (v) => v],
    ['isActive', 'is_active', (v) => (v ? 1 : 0)],
    ['assignedFamilyId', 'assigned_family_id', (v) => (v ? String(v).trim().toLowerCase() : null)],
    ['logoUrl', 'logo_url', (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)],
  ];

  for (const [key, col, transform] of fieldMap) {
    if (d[key] !== undefined) {
      updates.push(`${col} = ?`);
      values.push(transform(d[key]));
    }
  }

  values.push(req.params.id);
  await db.prepare(`UPDATE ai_models SET ${updates.join(', ')} WHERE id = ?`).run(...values);

  const safeAuditDetails: Record<string, unknown> = { ...d };
  if (typeof safeAuditDetails.logoUrl === 'string' && safeAuditDetails.logoUrl.startsWith('data:')) {
    safeAuditDetails.logoUrl = '[uploaded-logo]';
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_model',
    targetType: 'ai_model',
    targetId: req.params.id,
    details: safeAuditDetails,
  });

  res.json({ ok: true });
});

adminRouter.delete('/models/:id', async (req, res) => {
  const result = await db.prepare('DELETE FROM ai_models WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'delete_model',
    targetType: 'ai_model',
    targetId: req.params.id,
  });
  res.json({ ok: true });
});

// 5. Subscription Plans & Offer Campaigns CRUD
adminRouter.get('/plans', async (_req, res) => {
  const rows = await db
    .prepare('SELECT * FROM subscription_plans ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;
  res.json({
    plans: rows.map((r) => {
      const id = String(r.id);
      const tierLevel = Number(r.tier_level);
      return {
        id,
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
        quotaLimits: parsePlanQuotaLimits(r.quota_limits_json, id, tierLevel),
        features: JSON.parse(String(r.features_json || '[]')),
        tierLevel,
        isActive: Boolean(r.is_active),
        updatedAt: String(r.updated_at),
      };
    }),
    promoCampaign: await getPromoCampaignConfig(),
    bdtRate: (await getManualPaymentConfig()).bdtRate,
  });
});

const quotaLimitsSchema = z.object({
  dailyFastChat: z.number().int().min(0).max(100_000),
  dailySmartChat: z.number().int().min(0).max(100_000),
  dailyFlagshipChat: z.number().int().min(0).max(100_000),
  weeklyFastChat: z.number().int().min(0).max(100_000),
  weeklySmartChat: z.number().int().min(0).max(100_000),
  weeklyFlagshipChat: z.number().int().min(0).max(100_000),
  dailyImages: z.number().int().min(0).max(10_000),
  weeklyImages: z.number().int().min(0).max(10_000),
  monthlyImages: z.number().int().min(0).max(50_000),
  weeklyVideos: z.number().int().min(0).max(1_000),
  monthlyVideos: z.number().int().min(0).max(5_000),
  weeklyTrio: z.number().int().min(0).max(2_000),
  monthlyTrio: z.number().int().min(0).max(10_000),
  fairUseMaxMonthlyApiCostUsd: z.number().min(0).max(5000).optional(),
});

const planSchema = z.object({
  slug: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/),
  name: z.string().min(2).max(60),
  targetAudience: z.string().max(140).default(''),
  monthlyPriceUsd: z.number().min(0).max(10000),
  yearlyPriceUsd: z.number().min(0).max(100000),
  monthlyCredits: z.number().int().min(0).max(100_000_000),
  allowedModelIds: z.array(z.string()).default(['*']),
  maxInputTokens: z.number().int().min(1000).max(2_000_000),
  maxOutputTokens: z.number().int().min(256).max(128_000),
  maxFileSizeMb: z.number().int().min(1).max(200),
  dailyRequestLimit: z.number().int().min(1).max(100_000),
  quotaLimits: quotaLimitsSchema.optional(),
  features: z.array(z.string()).default([]),
  tierLevel: z.number().int().min(0).max(10),
  isActive: z.boolean().default(true),
});

adminRouter.post('/plans', async (req, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subscription plan.' });
    return;
  }
  const d = parsed.data;
  const id = 'plan-' + d.slug;
  const nowIso = new Date().toISOString();
  const normalizedQuota = parsePlanQuotaLimits(d.quotaLimits, id, d.tierLevel);
  const effectiveDailyLimit = d.quotaLimits
    ? Math.max(1, getPlanTotalDailyChat(normalizedQuota))
    : d.dailyRequestLimit;
  try {
    await db.prepare(`
      INSERT INTO subscription_plans (
        id, slug, name, target_audience, monthly_price_usd, yearly_price_usd,
        monthly_credits, allowed_model_ids_json, max_input_tokens, max_output_tokens,
        max_file_size_mb, daily_request_limit, quota_limits_json, features_json, tier_level, is_active, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      d.slug,
      d.name,
      d.targetAudience,
      d.monthlyPriceUsd,
      d.yearlyPriceUsd,
      d.monthlyCredits,
      JSON.stringify(d.allowedModelIds),
      d.maxInputTokens,
      d.maxOutputTokens,
      d.maxFileSizeMb,
      effectiveDailyLimit,
      JSON.stringify(normalizedQuota),
      JSON.stringify(d.features),
      d.tierLevel,
      d.isActive ? 1 : 0,
      nowIso
    );
  } catch {
    res.status(409).json({ error: 'A plan with that slug already exists.' });
    return;
  }

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'create_plan',
    targetType: 'subscription_plan',
    targetId: id,
    details: { name: d.name, monthlyPriceUsd: d.monthlyPriceUsd },
  });
  res.status(201).json({ id });
});

adminRouter.patch('/plans/:id', async (req, res) => {
  const parsed = planSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan update.' });
    return;
  }
  const existing = await db
    .prepare('SELECT id, tier_level FROM subscription_plans WHERE id = ?')
    .get(req.params.id) as { id: string; tier_level: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Plan not found.' });
    return;
  }
  const d = parsed.data;
  const updates: string[] = ['updated_at = ?'];
  const values: unknown[] = [new Date().toISOString()];

  if (d.quotaLimits !== undefined) {
    const normalizedQuota = parsePlanQuotaLimits(
      d.quotaLimits,
      existing.id,
      d.tierLevel ?? existing.tier_level
    );
    updates.push('quota_limits_json = ?');
    values.push(JSON.stringify(normalizedQuota));
    if (d.dailyRequestLimit === undefined) {
      updates.push('daily_request_limit = ?');
      values.push(Math.max(1, getPlanTotalDailyChat(normalizedQuota)));
    }
  }

  const map: Array<[keyof typeof d, string, (v: unknown) => unknown]> = [
    ['name', 'name', (v) => v],
    ['targetAudience', 'target_audience', (v) => v],
    ['monthlyPriceUsd', 'monthly_price_usd', (v) => v],
    ['yearlyPriceUsd', 'yearly_price_usd', (v) => v],
    ['monthlyCredits', 'monthly_credits', (v) => v],
    ['allowedModelIds', 'allowed_model_ids_json', (v) => JSON.stringify(v)],
    ['maxInputTokens', 'max_input_tokens', (v) => v],
    ['maxOutputTokens', 'max_output_tokens', (v) => v],
    ['maxFileSizeMb', 'max_file_size_mb', (v) => v],
    ['dailyRequestLimit', 'daily_request_limit', (v) => v],
    ['features', 'features_json', (v) => JSON.stringify(v)],
    ['tierLevel', 'tier_level', (v) => v],
    ['isActive', 'is_active', (v) => (v ? 1 : 0)],
  ];

  for (const [k, col, fn] of map) {
    if (d[k] !== undefined) {
      updates.push(`${col} = ?`);
      values.push(fn(d[k]));
    }
  }
  values.push(req.params.id);
  await db.prepare(`UPDATE subscription_plans SET ${updates.join(', ')} WHERE id = ?`).run(...values);

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_plan',
    targetType: 'subscription_plan',
    targetId: req.params.id,
    details: d as Record<string, unknown>,
  });
  res.json({ ok: true });
});

adminRouter.delete('/plans/:id', async (req, res) => {
  const planId = String(req.params.id || '').trim();
  if (planId === 'plan-free') {
    res.status(400).json({ error: 'The default Free plan cannot be deleted.' });
    return;
  }
  const existing = await db
    .prepare('SELECT id, name FROM subscription_plans WHERE id = ?')
    .get(planId) as { id: string; name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Plan not found.' });
    return;
  }
  const assignedUsers = (
    await db.prepare('SELECT COUNT(*) as c FROM users WHERE plan_id = ?').get(planId) as { c: number }
  ).c;
  if (assignedUsers > 0) {
    res.status(409).json({
      error: `Cannot delete ${existing.name} while ${assignedUsers} user(s) are assigned to it. Reassign users or hide the plan instead.`,
    });
    return;
  }
  const subRefs = (
    await db.prepare('SELECT COUNT(*) as c FROM subscriptions WHERE plan_id = ?').get(planId) as { c: number }
  ).c;
  const payRefs = (
    await db.prepare('SELECT COUNT(*) as c FROM payments WHERE plan_id = ?').get(planId) as { c: number }
  ).c;
  if (subRefs > 0 || payRefs > 0) {
    res.status(409).json({
      error: `Cannot delete ${existing.name} because billing history references it. Uncheck "Plan visible & active" to hide it instead.`,
    });
    return;
  }

  await db.prepare('DELETE FROM subscription_plans WHERE id = ?').run(planId);
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'delete_plan',
    targetType: 'subscription_plan',
    targetId: planId,
    details: { name: existing.name },
  });
  res.json({ ok: true });
});

const promoCampaignSchema = z.object({
  enabled: z.boolean(),
  title: z.string().max(80).default('Limited-Time Offer'),
  badgeText: z.string().max(32).default(''),
  discountPercent: z.number().min(0).max(90),
  appliesToCycle: z.enum(['both', 'monthly', 'yearly']).default('both'),
  targetPlanIds: z.array(z.string().min(1).max(80)).min(1).default(['*']),
  endsAt: z.string().nullable().optional(),
});

const handleUpdatePromoCampaign: RequestHandler = async (req, res) => {
  const parsed = promoCampaignSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid offer campaign settings.',
    });
    return;
  }
  const clean = parsePromoCampaign(parsed.data);
  const saved = await savePromoCampaignConfig(clean);
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_promo_campaign',
    targetType: 'system_settings',
    targetId: 'promoCampaign',
    details: { ...saved },
  });
  res.json({ ok: true, promoCampaign: saved });
};

adminRouter.patch('/promo-campaign', handleUpdatePromoCampaign);
adminRouter.post('/promo-campaign', handleUpdatePromoCampaign);

// 6. Payments, Subscriptions & Usage Logs
adminRouter.get('/financials', async (_req, res) => {
  const payments = await db
    .prepare(
      `SELECT p.*, u.email as user_email, pl.name as plan_name
       FROM payments p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN subscription_plans pl ON pl.id = p.plan_id
       ORDER BY p.created_at DESC
       LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;

  const subscriptions = await db
    .prepare(
      `SELECT s.*, u.email as user_email, u.name as user_name, pl.name as plan_name
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       JOIN subscription_plans pl ON pl.id = s.plan_id
       ORDER BY s.created_at DESC
       LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;

  res.json({
    manualPayment: await getManualPaymentConfig(),
    payments: payments.map((p) => ({
      id: String(p.id),
      userId: String(p.user_id),
      userEmail: String(p.user_email),
      planId: String(p.plan_id),
      planName: String(p.plan_name ?? p.plan_id),
      billingCycle: String(p.billing_cycle),
      amountUsd: Number(p.amount_usd),
      currency: String(p.currency),
      gateway: String(p.gateway),
      gatewaySessionId: p.gateway_session_id ? String(p.gateway_session_id) : null,
      status: String(p.status),
      manualMeta: parseManualPaymentMetadata(p.metadata_json),
      createdAt: String(p.created_at),
    })),
    subscriptions: subscriptions.map((s) => ({
      id: String(s.id),
      userId: String(s.user_id),
      userEmail: String(s.user_email),
      userName: String(s.user_name),
      planId: String(s.plan_id),
      planName: String(s.plan_name),
      billingCycle: String(s.billing_cycle),
      status: String(s.status),
      gateway: String(s.gateway),
      externalSubId: s.external_sub_id ? String(s.external_sub_id) : null,
      currentPeriodStart: String(s.current_period_start),
      currentPeriodEnd: String(s.current_period_end),
      createdAt: String(s.created_at),
    })),
  });
});

const manualPaymentConfigSchema = z.object({
  enabled: z.boolean(),
  bkashEnabled: z.boolean(),
  bkashNumber: z.string().max(30),
  bkashAccountType: z.enum(['personal', 'merchant', 'agent']),
  nagadEnabled: z.boolean(),
  nagadNumber: z.string().max(30),
  nagadAccountType: z.enum(['personal', 'merchant', 'agent']),
  bdtRate: z.number().min(50).max(500),
  instructions: z.string().max(600),
});

const handleUpdateManualPaymentConfig: RequestHandler = async (req, res) => {
  const parsed = manualPaymentConfigSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid manual payment settings.',
    });
    return;
  }

  const d = parsed.data;
  let normalizedBkash = '';
  if (d.bkashNumber.trim()) {
    const check = validateBdMobileNumber(d.bkashNumber);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ error: `bKash number: ${check.error}` });
      return;
    }
    normalizedBkash = check.normalized;
  }

  let normalizedNagad = '';
  if (d.nagadNumber.trim()) {
    const check = validateBdMobileNumber(d.nagadNumber);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ error: `Nagad number: ${check.error}` });
      return;
    }
    normalizedNagad = check.normalized;
  }

  const saved = await saveManualPaymentConfig({
    enabled: d.enabled,
    bkashEnabled: d.bkashEnabled,
    bkashNumber: normalizedBkash,
    bkashAccountType: d.bkashAccountType,
    nagadEnabled: d.nagadEnabled,
    nagadNumber: normalizedNagad,
    nagadAccountType: d.nagadAccountType,
    bdtRate: d.bdtRate,
    instructions: d.instructions,
  });

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_manual_payment_config',
    targetType: 'system_settings',
    targetId: 'manual_payment',
    details: {
      enabled: saved.enabled,
      bkashEnabled: saved.bkashEnabled,
      bkashConfigured: Boolean(saved.bkashNumber),
      nagadEnabled: saved.nagadEnabled,
      nagadConfigured: Boolean(saved.nagadNumber),
      bdtRate: saved.bdtRate,
    },
  });

  res.json({ ok: true, manualPayment: saved });
};

adminRouter.get('/credit-packs', async (_req, res) => {
  res.json({
    creditPacks: await getCreditPacks(),
    yearlyDiscountBadgePercent: await getYearlyDiscountBadgePercent(),
  });
});

adminRouter.put('/credit-packs', async (req, res) => {
  const schema = z.object({
    creditPacks: z.array(
      z.object({
        id: z.string().min(1).max(60),
        name: z.string().min(2).max(60),
        credits: z.number().int().min(1000).max(50_000_000),
        priceUsd: z.number().min(0.25).max(5000),
        badge: z.string().max(32).optional(),
        description: z.string().max(180).optional(),
        isActive: z.boolean(),
      })
    ),
    yearlyDiscountBadgePercent: z.number().int().min(0).max(90).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credit packs payload.' });
    return;
  }
  const saved = await saveCreditPacks(parsed.data.creditPacks);
  const savedYearlyPct =
    typeof parsed.data.yearlyDiscountBadgePercent === 'number'
      ? await saveYearlyDiscountBadgePercent(parsed.data.yearlyDiscountBadgePercent)
      : await getYearlyDiscountBadgePercent();
  res.json({ ok: true, creditPacks: saved, yearlyDiscountBadgePercent: savedYearlyPct });
});

adminRouter.patch('/manual-payment-config', handleUpdateManualPaymentConfig);
adminRouter.post('/manual-payment-config', handleUpdateManualPaymentConfig);

adminRouter.patch('/payments/:id', async (req, res) => {
  const status = req.body?.status;
  const adminNote =
    typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 240) : '';

  if (!['verified', 'refunded', 'failed'].includes(status)) {
    res.status(400).json({
      error: 'Only verified, failed (reject), or refunded status transitions are permitted.',
    });
    return;
  }

  const existing = await db
    .prepare('SELECT id, user_id, plan_id, gateway, status, metadata_json FROM payments WHERE id = ?')
    .get(req.params.id) as
    | {
        id: string;
        user_id: string;
        plan_id: string;
        gateway: string;
        status: string;
        metadata_json: string;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Payment record not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  let parsedMeta: Record<string, unknown> = {};
  try {
    const rawMeta = JSON.parse(existing.metadata_json || '{}');
    if (rawMeta && typeof rawMeta === 'object') {
      parsedMeta = rawMeta as Record<string, unknown>;
    }
  } catch {
    parsedMeta = {};
  }

  if (status === 'verified') {
    if (existing.gateway !== 'manual') {
      res.status(400).json({
        error: 'Only pending manual bKash / Nagad payments can be approved manually.',
      });
      return;
    }
    if (existing.status === 'verified') {
      res.json({ ok: true, status: 'verified', activated: false });
      return;
    }
    if (existing.status !== 'pending') {
      res.status(409).json({
        error: `Cannot approve payment in '${existing.status}' status.`,
      });
      return;
    }

    const activated = await activateVerifiedSubscriptionPayment(existing.id);
    if (!activated) {
      res.status(500).json({ error: 'Failed to activate subscription for this payment.' });
      return;
    }

    const updatedMeta = {
      ...parsedMeta,
      ...(adminNote ? { adminNote } : {}),
      reviewedBy: req.authUser!.email,
      reviewedAt: nowIso,
    };
    await db.prepare('UPDATE payments SET metadata_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(updatedMeta),
      nowIso,
      existing.id
    );

    await logAdminActivity({
      adminUserId: req.authUser!.id,
      action: 'approve_manual_payment',
      targetType: 'payment',
      targetId: existing.id,
      details: {
        userId: existing.user_id,
        planId: existing.plan_id,
        trxId: parsedMeta.trxId ?? null,
        method: parsedMeta.manualMethod ?? 'manual',
        adminNote: adminNote || undefined,
      },
    });

    res.json({ ok: true, status: 'verified', activated: true });
    return;
  }

  if (status === 'failed' && existing.status === 'verified') {
    res.status(409).json({
      error: 'Already verified payments cannot be rejected. Mark as refunded instead.',
    });
    return;
  }

  const updatedMeta = {
    ...parsedMeta,
    ...(adminNote ? { adminNote } : {}),
    reviewedBy: req.authUser!.email,
    reviewedAt: nowIso,
  };
  await db.prepare('UPDATE payments SET status = ?, metadata_json = ?, updated_at = ? WHERE id = ?').run(
    status,
    JSON.stringify(updatedMeta),
    nowIso,
    existing.id
  );

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: status === 'failed' && existing.gateway === 'manual' ? 'reject_manual_payment' : 'update_payment_status',
    targetType: 'payment',
    targetId: existing.id,
    details: { status, adminNote: adminNote || undefined },
  });
  res.json({ ok: true, status });
});

adminRouter.get('/usage-logs', async (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
  const rawLimit = Number.parseInt(String(req.query.limit ?? '150'), 10);
  const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(500, rawLimit)) : 150;

  let sql = `
    SELECT u.*, usr.email as user_email, m.display_name as model_name, p.name as provider_name
    FROM usage_logs u
    JOIN users usr ON usr.id = u.user_id
    LEFT JOIN ai_models m ON m.id = u.model_id
    LEFT JOIN ai_providers p ON p.slug = u.provider_slug
    WHERE 1=1
  `;
  const params: unknown[] = [];
  if (statusFilter === 'success' || statusFilter === 'error') {
    sql += ' AND u.status = ?';
    params.push(statusFilter);
  }
  if (search) {
    sql +=
      ' AND (usr.email LIKE ? OR COALESCE(m.display_name, u.model_id) LIKE ? OR u.mode LIKE ? OR u.provider_slug LIKE ? OR COALESCE(p.name, \'\') LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  sql += ' ORDER BY u.created_at DESC LIMIT ?';
  params.push(limit);

  const rows = await db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

  res.json({
    logs: rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userEmail: String(r.user_email),
      conversationId: r.conversation_id ? String(r.conversation_id) : null,
      modelId: String(r.model_id),
      modelName: String(r.model_name ?? r.model_id),
      providerSlug: String(r.provider_slug),
      providerName: formatApiProviderLabel(
        String(r.provider_slug || ''),
        r.provider_name ? String(r.provider_name) : null
      ),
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
  });
});

// 7. System Settings, Admin Security & Activity Logs
adminRouter.get('/settings', async (req, res) => {
  const raw = await getSystemSettings();
  const logs = await db
    .prepare(
      `SELECT l.*, u.email as admin_email
       FROM admin_activity_logs l
       JOIN users u ON u.id = l.admin_user_id
       ORDER BY l.created_at DESC
       LIMIT 60`
    )
    .all() as Array<Record<string, unknown>>;

  const secEvents = await db
    .prepare(
      `SELECT id, event_type, email_masked, ip_address, success, details, created_at
       FROM admin_security_events
       ORDER BY created_at DESC
       LIMIT 40`
    )
    .all() as Array<Record<string, unknown>>;

  const totpRow = await db
    .prepare('SELECT totp_enabled FROM users WHERE id = ?')
    .get(req.authUser!.id) as { totp_enabled: number } | undefined;

  const activeSessions = (
    await db
      .prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ? AND expires_at > ?')
      .get(req.authUser!.id, new Date().toISOString()) as { c: number }
  ).c;

  const runtime = await getRuntimeConfig();

  res.json({
    settings: {
      siteName: raw.siteName || 'SostaAI',
      tagline: raw.tagline || 'One Workspace. Multiple AI Models.',
      supportEmail: raw.supportEmail || 'support@sostaai.com',
      allowRegistration: raw.allowRegistration !== 'false',
      defaultFreeCredits: Number(raw.defaultFreeCredits || 100000),
      ...runtime,
      adminGoogleOnly: raw.adminGoogleOnly === 'true',
      adminPortalPath: await getActiveAdminPortalPath(),
      manualPayment: await getManualPaymentConfig(),
    },
    security: {
      totpEnabled: totpRow?.totp_enabled === 1,
      accessPinConfigured: isAdminAccessPinRequired(),
      activeAdminSessions: activeSessions,
      sessionTimeoutHours: 4,
    },
    securityEvents: secEvents.map((e) => ({
      id: String(e.id),
      eventType: String(e.event_type),
      emailMasked: String(e.email_masked || '—'),
      ipAddress: String(e.ip_address || 'unknown'),
      success: Boolean(e.success),
      details: String(e.details || ''),
      createdAt: String(e.created_at),
    })),
    activityLogs: logs.map((l) => ({
      id: String(l.id),
      adminUserId: String(l.admin_user_id),
      adminEmail: String(l.admin_email),
      action: String(l.action),
      targetType: String(l.target_type),
      targetId: String(l.target_id),
      details: JSON.parse(String(l.details_json || '{}')),
      createdAt: String(l.created_at),
    })),
  });
});

const settingsSchema = z.object({
  siteName: z.string().min(2).max(60),
  tagline: z.string().min(4).max(160),
  supportEmail: z.string().email(),
  allowRegistration: z.boolean(),
  defaultFreeCredits: z.number().int().min(0).max(10_000_000),
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().max(400).optional(),
  announcementEnabled: z.boolean().optional(),
  announcementText: z.string().max(240).optional(),
  guestChatEnabled: z.boolean().optional(),
  guestChatLimit: z.number().int().min(0).max(100).optional(),
  voiceChatEnabled: z.boolean().optional(),
  imageStudioEnabled: z.boolean().optional(),
  videoStudioEnabled: z.boolean().optional(),
  fileUploadEnabled: z.boolean().optional(),
  defaultNewUserModelId: z.string().min(1).max(120).optional(),
  backgroundModelId: z.string().min(1).max(120).optional(),
  appColorTheme: z
    .enum(['emerald-graphite', 'midnight-indigo', 'obsidian-amber', 'royal-violet', 'claude-editorial'])
    .optional(),
  openrouterProfitMarginPercent: z.number().min(0).max(85).optional(),
  globalSystemPrompt: z.string().max(2000).optional(),
  adminGoogleOnly: z.boolean().optional(),
  adminPortalPath: z.string().min(4).max(48).optional(),
});

adminRouter.patch('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid system settings.' });
    return;
  }

  let validatedPortalPath: string | undefined;
  if (parsed.data.adminPortalPath !== undefined) {
    const pathCheck = normalizeAdminPortalPath(parsed.data.adminPortalPath);
    if (!pathCheck.valid) {
      res.status(400).json({ error: pathCheck.error });
      return;
    }
    validatedPortalPath = pathCheck.normalized;
  }

  const nowIso = new Date().toISOString();
  const upsert = db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  const d = parsed.data;
  await db.transaction(async () => {
    await upsert.run('siteName', d.siteName.trim(), nowIso);
    await upsert.run('tagline', d.tagline.trim(), nowIso);
    await upsert.run('supportEmail', d.supportEmail.trim(), nowIso);
    await upsert.run('allowRegistration', String(d.allowRegistration), nowIso);
    await upsert.run('defaultFreeCredits', String(d.defaultFreeCredits), nowIso);
    await upsert.run('maintenanceMode', String(d.maintenanceMode), nowIso);
    if (d.maintenanceMessage !== undefined) {
      await upsert.run('maintenanceMessage', d.maintenanceMessage.trim(), nowIso);
    }
    if (typeof d.announcementEnabled === 'boolean') {
      await upsert.run('announcementEnabled', String(d.announcementEnabled), nowIso);
    }
    if (d.announcementText !== undefined) {
      await upsert.run('announcementText', d.announcementText.trim(), nowIso);
    }
    if (typeof d.guestChatEnabled === 'boolean') {
      await upsert.run('guestChatEnabled', String(d.guestChatEnabled), nowIso);
    }
    if (typeof d.guestChatLimit === 'number') {
      await upsert.run('guestChatLimit', String(d.guestChatLimit), nowIso);
    }
    if (typeof d.voiceChatEnabled === 'boolean') {
      await upsert.run('voiceChatEnabled', String(d.voiceChatEnabled), nowIso);
    }
    if (typeof d.imageStudioEnabled === 'boolean') {
      await upsert.run('imageStudioEnabled', String(d.imageStudioEnabled), nowIso);
    }
    if (typeof d.videoStudioEnabled === 'boolean') {
      await upsert.run('videoStudioEnabled', String(d.videoStudioEnabled), nowIso);
    }
    if (typeof d.fileUploadEnabled === 'boolean') {
      await upsert.run('fileUploadEnabled', String(d.fileUploadEnabled), nowIso);
    }
    if (d.defaultNewUserModelId !== undefined) {
      await upsert.run('defaultNewUserModelId', d.defaultNewUserModelId.trim(), nowIso);
    }
    if (d.backgroundModelId !== undefined) {
      await upsert.run('backgroundModelId', d.backgroundModelId.trim() || 'auto', nowIso);
    }
    if (d.appColorTheme !== undefined) {
      await upsert.run('appColorTheme', d.appColorTheme, nowIso);
    }
    if (typeof d.openrouterProfitMarginPercent === 'number') {
      await upsert.run(
        'openrouterProfitMarginPercent',
        String(Math.max(0, Math.min(85, Math.round(d.openrouterProfitMarginPercent * 10) / 10))),
        nowIso
      );
    }
    if (d.globalSystemPrompt !== undefined) {
      await upsert.run('globalSystemPrompt', d.globalSystemPrompt.trim(), nowIso);
    }
    if (typeof d.adminGoogleOnly === 'boolean') {
      await upsert.run('adminGoogleOnly', String(d.adminGoogleOnly), nowIso);
    }
    if (validatedPortalPath) {
      await upsert.run('adminPortalPath', validatedPortalPath, nowIso);
    }
  });

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_system_settings',
    targetType: 'system_settings',
    targetId: 'global',
    details: { ...d, ...(validatedPortalPath ? { adminPortalPath: validatedPortalPath } : {}) },
  });
  res.json({ ok: true, adminPortalPath: validatedPortalPath ?? await getActiveAdminPortalPath() });
});

// 8. Admin 2FA (TOTP Authenticator) & Session Revocation
adminRouter.post('/security/totp/setup', async (req, res) => {
  const secret = generateTotpSecret();
  const settings = await getSystemSettings();
  const issuer = settings.siteName || 'SostaAI';
  await db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 0, updated_at = ? WHERE id = ?').run(
    secret,
    new Date().toISOString(),
    req.authUser!.id
  );
  const otpauthUri = buildTotpUri({
    secret,
    accountName: req.authUser!.email,
    issuer: `${issuer} Admin`,
  });
  res.json({ secret, otpauthUri });
});

adminRouter.post('/security/totp/enable', async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const row = await db
    .prepare('SELECT totp_secret FROM users WHERE id = ?')
    .get(req.authUser!.id) as { totp_secret: string | null } | undefined;
  if (!row?.totp_secret) {
    res.status(400).json({ error: 'Start 2FA setup first to generate an authenticator secret.' });
    return;
  }
  if (!verifyTotpCode(row.totp_secret, code)) {
    res.status(400).json({ error: 'Invalid 6-digit code. Check your Authenticator app and try again.' });
    return;
  }
  await db.prepare('UPDATE users SET totp_enabled = 1, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    req.authUser!.id
  );
  await logAdminSecurityEvent({
    eventType: 'admin_2fa_enabled',
    email: req.authUser!.email,
    ip: req.ip || req.socket.remoteAddress || 'unknown',
    success: true,
    details: 'TOTP Authenticator 2FA enabled',
  });
  res.json({ ok: true });
});

adminRouter.post('/security/totp/disable', async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const row = await db
    .prepare('SELECT totp_secret, totp_enabled FROM users WHERE id = ?')
    .get(req.authUser!.id) as { totp_secret: string | null; totp_enabled: number } | undefined;
  if (row?.totp_enabled === 1 && row.totp_secret && !verifyTotpCode(row.totp_secret, code)) {
    res.status(400).json({ error: 'Enter a valid 6-digit code from your Authenticator app to disable 2FA.' });
    return;
  }
  await db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    req.authUser!.id
  );
  await logAdminSecurityEvent({
    eventType: 'admin_2fa_disabled',
    email: req.authUser!.email,
    ip: req.ip || req.socket.remoteAddress || 'unknown',
    success: true,
    details: 'TOTP Authenticator 2FA disabled',
  });
  res.json({ ok: true });
});

adminRouter.post('/security/revoke-sessions', async (req, res) => {
  const revokedCount = await revokeUserSessions(req.authUser!.id, req.sessionTokenHash);
  await logAdminSecurityEvent({
    eventType: 'admin_sessions_revoked',
    email: req.authUser!.email,
    ip: req.ip || req.socket.remoteAddress || 'unknown',
    success: true,
    details: `Revoked ${revokedCount} other active admin session(s)`,
  });
  res.json({ ok: true, revokedCount });
});

// 8. Trio Agent Orchestration & Per-Package Controls
const trioSlotSchema = z.object({
  enabled: z.boolean(),
  roleLabel: z.string().min(1).max(48),
  modelId: z.string().min(1).max(120),
});

const trioPlanPolicySchema = z.object({
  enabled: z.boolean(),
  stages: z.object({
    architect: z.boolean(),
    builder: z.boolean(),
    reviewer: z.boolean(),
  }),
  modelOverrides: z
    .object({
      architect: z.string().max(120).optional(),
      builder: z.string().max(120).optional(),
      reviewer: z.string().max(120).optional(),
    })
    .optional(),
});

const visualBrowserConfigSchema = z.object({
  enabled: z.boolean(),
  allowGuests: z.boolean(),
  maxChecksPerTurn: z.number().int().min(1).max(8),
  allowedPlanSlugs: z.array(z.string().trim().min(1).max(60)).max(20),
});

const trioAgentConfigSchema = z.object({
  enabled: z.boolean(),
  activationMode: z.enum(['heavy_only', 'all_coding', 'code_studio_heavy_only']),
  allowGuests: z.boolean(),
  slots: z.object({
    architect: trioSlotSchema,
    builder: trioSlotSchema,
    reviewer: trioSlotSchema,
  }),
  planPolicies: z.record(z.string().min(1).max(80), trioPlanPolicySchema),
  visualBrowserConfig: visualBrowserConfigSchema.optional(),
});

adminRouter.get('/trio-agent', async (_req, res) => {
  const config = await getTrioAgentConfig();
  const visualBrowserConfig = await getVisualBrowserConfig();

  const modelRows = await db
    .prepare(`
      SELECT m.*, p.slug as provider_slug, p.name as provider_name,
             p.env_key_name, p.is_active as provider_active
      FROM ai_models m
      JOIN ai_providers p ON p.id = m.provider_id
      WHERE m.is_active = 1 AND p.is_active = 1
      ORDER BY m.min_plan_tier ASC, m.display_name ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const models = modelRows
    .map((r) => ({
      id: String(r.id),
      providerId: String(r.provider_id),
      providerSlug: String(r.provider_slug),
      providerName: String(r.provider_name),
      providerConfigured: isProviderEnvConfigured(String(r.env_key_name)),
      providerActive: Boolean(r.provider_active),
      modelKey: String(r.model_key),
      displayName: String(r.display_name),
      description: String(r.description ?? ''),
      capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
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
    }))
    .filter((m) => isChatCapableModel(m));

  const planRows = await db
    .prepare('SELECT * FROM subscription_plans ORDER BY tier_level ASC, monthly_price_usd ASC')
    .all() as Array<Record<string, unknown>>;

  const plans = planRows.map((r) => ({
    id: String(r.id),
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
    features: JSON.parse(String(r.features_json || '[]')),
    tierLevel: Number(r.tier_level),
    isActive: Boolean(r.is_active),
    updatedAt: String(r.updated_at),
  }));

  res.json({
    config,
    visualBrowserConfig,
    models,
    plans,
    providerFamilyBranding: await getProviderFamilyBranding(),
  });
});

adminRouter.put('/trio-agent', async (req, res) => {
  const parsed = trioAgentConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid Trio Agent configuration payload.',
    });
    return;
  }

  const normalized: TrioAgentConfig = normalizeTrioAgentConfig(parsed.data);
  const saved = await saveTrioAgentConfig(normalized);
  const savedVisualBrowser = parsed.data.visualBrowserConfig
    ? await saveVisualBrowserConfig(normalizeVisualBrowserConfig(parsed.data.visualBrowserConfig))
    : await getVisualBrowserConfig();

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_trio_agent_config',
    targetType: 'system_settings',
    targetId: 'trioAgentConfigJson',
    details: {
      enabled: saved.enabled,
      activationMode: saved.activationMode,
      allowGuests: saved.allowGuests,
      configuredPlans: Object.keys(saved.planPolicies).length,
      visualBrowserEnabled: savedVisualBrowser.enabled,
      visualBrowserAllowedPlans: savedVisualBrowser.allowedPlanSlugs,
    },
  });

  res.json({ ok: true, config: saved, visualBrowserConfig: savedVisualBrowser });
});

// ============================================================================
// AI Motion Video Studio Model & Access Control Center
// ============================================================================
const motionVideoAdminConfigSchema = z.object({
  enabled: z.boolean(),
  scriptModelId: z.string().trim().min(1).max(100).default('auto'),
  voiceoverEnabled: z.boolean().default(true),
  voiceProvider: z
    .enum(['auto', 'cartesia', 'elevenlabs', 'gemini', 'openai'])
    .optional()
    .default('auto'),
  cartesiaVoiceId: z.string().trim().max(100).optional().default(''),
  defaultVoiceName: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).default('Kore'),
  storyboardModelId: z.string().trim().min(1).max(100).default('auto'),
  renderCodeModelId: z.string().trim().min(1).max(100).default('auto'),
  fallbackToAutoIfUnavailable: z.boolean().default(true),
  maxDurationSec: z
    .union([
      z.literal(15),
      z.literal(30),
      z.literal(45),
      z.literal(60),
      z.literal(90),
      z.literal(120),
    ])
    .optional()
    .default(120),
  allowedPlanSlugs: z.array(z.string().trim().min(1).max(60)).max(20),
  enabledModelIds: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
  planModelIds: z
    .record(
      z.string().trim().min(1).max(60),
      z.array(z.string().trim().min(1).max(100)).max(200)
    )
    .optional(),
});

async function safeResolveMotionModelPreview(stage: MotionPipelineStage): Promise<{
  id: string;
  displayName: string;
  modelKey: string;
  providerSlug: string;
} | null> {
  try {
    const m = await resolveMotionModelForStage(stage);
    return {
      id: m.id,
      displayName: m.displayName,
      modelKey: m.modelKey,
      providerSlug: m.providerSlug,
    };
  } catch {
    return null;
  }
}

adminRouter.get('/motion-video', async (_req, res) => {
  const config = await getMotionVideoConfig();
  // Return ALL models registered across the entire site so Admin can pick any model in the sleek dropdown
  const modelRows = await db
    .prepare(`
      SELECT m.*, p.slug as provider_slug, p.name as provider_name,
             p.env_key_name, p.is_active as provider_active
      FROM ai_models m
      JOIN ai_providers p ON p.id = m.provider_id
      ORDER BY m.is_active DESC, p.is_active DESC, m.min_plan_tier ASC, m.display_name ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const models = modelRows.map((r) => ({
    id: String(r.id),
    providerId: String(r.provider_id),
    providerSlug: String(r.provider_slug),
    providerName: String(r.provider_name),
    providerConfigured: isProviderEnvConfigured(String(r.env_key_name)),
    providerActive: Boolean(r.provider_active),
    modelKey: String(r.model_key),
    displayName: String(r.display_name),
    description: String(r.description ?? ''),
    capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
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
  }));

  const planRows = await db
    .prepare('SELECT id, slug, name, tier_level, is_active FROM subscription_plans ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;

  res.json({
    config,
    models,
    plans: planRows.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      tierLevel: Number(p.tier_level),
      isActive: Boolean(p.is_active),
    })),
    geminiVoiceoverReady: isProviderEnvConfigured('GEMINI_API_KEY'),
    voiceProvidersReady: getVoiceProviderReadiness(),
    resolved: {
      script: safeResolveMotionModelPreview('script'),
      storyboard: safeResolveMotionModelPreview('storyboard'),
      renderCode: safeResolveMotionModelPreview('renderCode'),
    },
  });
});

adminRouter.put('/motion-video', async (req, res) => {
  const parsed = motionVideoAdminConfigSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid AI Motion Video configuration.',
    });
    return;
  }

  // Verify explicitly selected model IDs exist in ai_models (when not 'auto')
  for (const field of ['scriptModelId', 'storyboardModelId', 'renderCodeModelId'] as const) {
    const modelId = parsed.data[field];
    if (modelId !== 'auto') {
      const exists = await db.prepare('SELECT id FROM ai_models WHERE id = ?').get(modelId);
      if (!exists) {
        res.status(400).json({ error: `Selected model (${modelId}) does not exist.` });
        return;
      }
    }
  }

  const normalized: MotionVideoAdminConfig = normalizeMotionVideoConfig(parsed.data);
  const saved = await saveMotionVideoConfig(normalized);

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_motion_video_config',
    targetType: 'system_settings',
    targetId: 'motionVideoConfigJson',
    details: {
      enabled: saved.enabled,
      scriptModelId: saved.scriptModelId,
      voiceoverEnabled: saved.voiceoverEnabled,
      voiceProvider: saved.voiceProvider,
      cartesiaVoiceId: saved.cartesiaVoiceId || '',
      defaultVoiceName: saved.defaultVoiceName,
      storyboardModelId: saved.storyboardModelId,
      renderCodeModelId: saved.renderCodeModelId,
      allowedPlanSlugs: saved.allowedPlanSlugs,
      enabledModelIdsCount: Array.isArray(saved.enabledModelIds) ? saved.enabledModelIds.length : 0,
    },
  });

  res.json({
    ok: true,
    config: saved,
    geminiVoiceoverReady: isProviderEnvConfigured('GEMINI_API_KEY'),
    voiceProvidersReady: getVoiceProviderReadiness(),
    resolved: {
      script: safeResolveMotionModelPreview('script'),
      storyboard: safeResolveMotionModelPreview('storyboard'),
      renderCode: safeResolveMotionModelPreview('renderCode'),
    },
  });
});

const motionVoiceTestSchema = z.object({
  provider: z
    .enum(['auto', 'cartesia', 'elevenlabs', 'gemini', 'openai'])
    .optional()
    .default('cartesia'),
  text: z.string().trim().max(400).optional(),
  voiceName: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).optional(),
  cartesiaVoiceId: z.string().trim().max(100).optional(),
});

adminRouter.get('/motion-video/cartesia-voices', async (_req, res) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const out = await listCartesiaVoices(ctrl.signal);
    res.json({
      ...out,
      configuredVoiceIdEnv: Boolean(
        isProviderEnvConfigured('CARTESIA_VOICE_ID') ||
          (process.env.CARTESIA_VOICE_ID || '').trim()
      ),
    });
  } finally {
    clearTimeout(timer);
  }
});

adminRouter.post('/motion-video/test-voice', async (req, res) => {
  const parsed = motionVoiceTestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid test request.' });
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 18_000);
  try {
    const result = await testMotionVoiceProvider({
      provider: parsed.data.provider,
      text: parsed.data.text,
      voiceName: parsed.data.voiceName,
      cartesiaVoiceId: parsed.data.cartesiaVoiceId,
      signal: ctrl.signal,
    });
    res.status(result.ok ? 200 : 502).json({
      ...result,
      voiceProvidersReady: getVoiceProviderReadiness(),
    });
  } finally {
    clearTimeout(timer);
  }
});

// ============================================================================
// Hybrid File & Image Studio Admin Control Center
// ============================================================================
const fileStudioAdminConfigSchema = z.object({
  enabled: z.boolean(),
  modelId: z.string().trim().min(1).max(100).default('auto'),
  imageMode: z.enum(['hybrid', 'free-only', 'design-only', 'paid-first']).default('hybrid'),
  enableFreeKeylessImage: z.boolean().default(true),
  enableBuiltInDesignEngine: z.boolean().default(true),
  enablePaidImageApi: z.boolean().default(false),
  enabledFormats: z
    .array(z.enum(FILE_STUDIO_FORMAT_IDS as [string, ...string[]]))
    .max(20)
    .default([...FILE_STUDIO_FORMAT_IDS]),
  fileCreditCost: z.number().int().min(0).max(100).default(1),
  imageCreditCost: z.number().int().min(0).max(100).default(2),
  maxDailyGenerations: z.number().int().min(0).max(10000).default(50),
  allowedPlanSlugs: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
});

adminRouter.get('/file-studio', async (_req, res) => {
  const config = await getFileStudioConfig();
  const modelRows = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name,
              p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       ORDER BY m.is_active DESC, p.is_active DESC, m.min_plan_tier ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const models = modelRows.map((r) => ({
    id: String(r.id),
    providerId: String(r.provider_id),
    providerSlug: String(r.provider_slug),
    providerName: String(r.provider_name),
    providerConfigured: isProviderEnvConfigured(String(r.env_key_name)),
    providerActive: Boolean(r.provider_active),
    modelKey: String(r.model_key),
    displayName: String(r.display_name),
    description: String(r.description ?? ''),
    capabilities: JSON.parse(String(r.capabilities_json || '["chat"]')),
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
  }));

  const planRows = await db
    .prepare('SELECT id, slug, name, tier_level, is_active FROM subscription_plans ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;

  const resolvedModel = await resolveFileStudioModel(config.modelId);

  res.json({
    config,
    models,
    plans: planRows.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      tierLevel: Number(p.tier_level),
      isActive: Boolean(p.is_active),
    })),
    imageProvidersReady: await getHybridImageProvidersReadiness(),
    resolvedModel: {
      id: resolvedModel.id,
      displayName: resolvedModel.displayName,
      modelKey: resolvedModel.modelKey,
      providerSlug: resolvedModel.providerSlug,
    },
  });
});

adminRouter.put('/file-studio', async (req, res) => {
  const parsed = fileStudioAdminConfigSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid File & Image Studio configuration.',
    });
    return;
  }

  if (parsed.data.modelId !== 'auto') {
    const exists = await db.prepare('SELECT id FROM ai_models WHERE id = ?').get(parsed.data.modelId);
    if (!exists) {
      res.status(400).json({ error: `Selected model (${parsed.data.modelId}) does not exist.` });
      return;
    }
  }

  const normalized: FileStudioAdminConfig = normalizeFileStudioConfig(parsed.data);
  const saved = await saveFileStudioConfig(normalized);
  const resolvedModel = await resolveFileStudioModel(saved.modelId);

  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_file_studio_config',
    targetType: 'system_settings',
    targetId: 'fileStudioConfigJson',
    details: {
      enabled: saved.enabled,
      imageMode: saved.imageMode,
      enabledFormatsCount: saved.enabledFormats.length,
      fileCreditCost: saved.fileCreditCost,
      imageCreditCost: saved.imageCreditCost,
      allowedPlanSlugs: saved.allowedPlanSlugs,
    },
  });

  res.json({
    ok: true,
    config: saved,
    imageProvidersReady: await getHybridImageProvidersReadiness(),
    resolvedModel: {
      id: resolvedModel.id,
      displayName: resolvedModel.displayName,
      modelKey: resolvedModel.modelKey,
      providerSlug: resolvedModel.providerSlug,
    },
  });
});

adminRouter.post('/file-studio/test-image', async (req, res) => {
  const testSchema = z.object({
    prompt: z.string().trim().min(2).max(300).optional(),
    style: z.enum(['auto', 'photo', 'poster', 'logo', 'infographic', 'illustration']).optional(),
  });
  const parsed = testSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid test image request.' });
    return;
  }
  const cfg = await getFileStudioConfig();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 28_000);
  try {
    const out = await generateHybridImage({
      prompt:
        parsed.data.prompt ||
        'Minimalist modern geometric sunrise landscape poster with crisp composition',
      aspectRatio: '1:1',
      style: parsed.data.style || 'auto',
      config: cfg,
      signal: ctrl.signal,
    });
    res.json({
      ok: true,
      engineLabel: out.engineLabel,
      mimeType: out.mimeType,
      sizeBytes: out.sizeBytes,
      previewKind: out.previewKind,
      imageProvidersReady: await getHybridImageProvidersReadiness(),
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Hybrid image test failed.',
      imageProvidersReady: await getHybridImageProvidersReadiness(),
    });
  } finally {
    clearTimeout(timer);
  }
});

// ============================================================================
// MCP (Model Context Protocol) Connectors & Global Control Center
// ============================================================================

const adminMcpConfigSchema = z.object({
  enabled: z.boolean(),
  allowCustomUserServers: z.boolean(),
  allowedPlanSlugs: z.array(z.string().min(1).max(64)).max(20),
  maxCustomServersPerUser: z.number().int().min(0).max(25),
  maxToolCallsPerTurn: z.number().int().min(1).max(16),
});

const adminCreateMcpServerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(''),
  endpointUrl: z.string().trim().min(8).max(500),
  authHeaderName: z.string().trim().max(80).nullable().optional(),
  authHeaderValue: z.string().trim().max(1000).nullable().optional(),
  isEnabled: z.boolean().optional().default(true),
  isVerified: z.boolean().optional().default(true),
  allowedPlanSlugs: z.array(z.string().min(1).max(64)).max(20).optional().default([]),
});

const adminUpdateMcpServerSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  endpointUrl: z.string().trim().max(500).optional(),
  authHeaderName: z.string().trim().max(80).nullable().optional(),
  authHeaderValue: z.string().trim().max(1000).nullable().optional(),
  clearAuthHeader: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
  isVerified: z.boolean().optional(),
  allowedPlanSlugs: z.array(z.string().min(1).max(64)).max(20).optional(),
});

adminRouter.get('/mcp', async (_req, res) => {
  const config = await getMcpGlobalConfig();
  const serverRows = await db
    .prepare(
      `SELECT * FROM mcp_servers
       WHERE scope = 'global'
       ORDER BY is_verified DESC, created_at ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const customUserCount = (
    await db.prepare(`SELECT COUNT(*) as c FROM mcp_servers WHERE scope = 'user'`).get() as { c: number }
  ).c;

  const planRows = await db
    .prepare('SELECT id, slug, name, tier_level, is_active FROM subscription_plans ORDER BY tier_level ASC')
    .all() as Array<Record<string, unknown>>;

  res.json({
    config,
    servers: serverRows.map(mapMcpServerRow),
    customUserServerCount: customUserCount,
    plans: planRows.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      tierLevel: Number(p.tier_level),
      isActive: Boolean(p.is_active),
    })),
  });
});

adminRouter.put('/mcp/config', async (req, res) => {
  const parsed = adminMcpConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MCP configuration.' });
    return;
  }

  const saved = await saveMcpGlobalConfig(parsed.data);
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_mcp_config',
    targetType: 'system_settings',
    targetId: 'mcpGlobalConfigJson',
    details: {
      enabled: saved.enabled,
      allowCustomUserServers: saved.allowCustomUserServers,
      allowedPlanSlugs: saved.allowedPlanSlugs,
      maxCustomServersPerUser: saved.maxCustomServersPerUser,
      maxToolCallsPerTurn: saved.maxToolCallsPerTurn,
    },
  });

  res.json({ ok: true, config: saved });
});

adminRouter.post('/mcp/servers', async (req, res) => {
  const parsed = adminCreateMcpServerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MCP server payload.' });
    return;
  }

  const urlCheck = await validateMcpEndpointUrl(parsed.data.endpointUrl);
  if (!urlCheck.ok) {
    res.status(400).json({ error: urlCheck.error || 'Invalid MCP endpoint URL.' });
    return;
  }

  const rawToken = parsed.data.authHeaderValue?.trim() || '';
  const headerName = rawToken
    ? parsed.data.authHeaderName?.trim() || 'Authorization'
    : null;
  const headerEncrypted = rawToken ? encryptMcpSecret(rawToken) : null;

  const discovery = await discoverRemoteMcpTools({
    endpointUrl: urlCheck.url,
    authHeaderName: headerName || undefined,
    authHeaderValue: rawToken || undefined,
  });

  const discoveredTools = discovery.ok ? discovery.tools : [];
  const discoveryError = discovery.ok ? null : discovery.error;

  const now = new Date().toISOString();
  const id = 'mcp-global-' + crypto.randomUUID().slice(0, 12);
  await db.prepare(`
    INSERT INTO mcp_servers (
      id, scope, owner_user_id, name, description, connector_type, endpoint_url,
      auth_header_name, auth_header_encrypted, is_enabled, is_verified,
      allowed_plan_slugs_json, discovered_tools_json, last_tested_at, last_status, last_error,
      created_at, updated_at
    ) VALUES (?, 'global', NULL, ?, ?, 'remote_http', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    parsed.data.name,
    parsed.data.description,
    urlCheck.url,
    headerName,
    headerEncrypted,
    parsed.data.isEnabled ? 1 : 0,
    parsed.data.isVerified ? 1 : 0,
    JSON.stringify(parsed.data.allowedPlanSlugs.map((s) => s.trim().toLowerCase())),
    JSON.stringify(discoveredTools),
    now,
    discovery.ok ? 'connected' : 'error',
    discoveryError,
    now,
    now
  );

  const createdRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as Record<string, unknown>;
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'create_mcp_server',
    targetType: 'mcp_servers',
    targetId: id,
    details: { name: parsed.data.name, endpointUrl: urlCheck.url, tools: discoveredTools.length },
  });

  res.status(201).json({
    ok: true,
    server: mapMcpServerRow(createdRow),
    discoveryOk: discovery.ok,
    discoveryError,
  });
});

adminRouter.patch('/mcp/servers/:id', async (req, res) => {
  const existing = await db
    .prepare(`SELECT * FROM mcp_servers WHERE id = ? AND scope = 'global'`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Global MCP server not found.' });
    return;
  }

  const parsed = adminUpdateMcpServerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    return;
  }

  let nextEndpoint = String(existing.endpoint_url || '');
  if (typeof parsed.data.endpointUrl === 'string' && String(existing.connector_type) === 'remote_http') {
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
  } else if (parsed.data.authHeaderName !== undefined) {
    nextAuthName = parsed.data.authHeaderName?.trim() || null;
  }

  const connectionSettingsChanged =
    String(existing.connector_type) === 'remote_http' &&
    (typeof parsed.data.endpointUrl === 'string' ||
      parsed.data.clearAuthHeader === true ||
      (typeof parsed.data.authHeaderValue === 'string' && parsed.data.authHeaderValue.trim().length > 0) ||
      parsed.data.authHeaderName !== undefined);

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
        is_verified = ?,
        allowed_plan_slugs_json = ?,
        discovered_tools_json = ?,
        last_tested_at = ?,
        last_status = ?,
        last_error = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    parsed.data.name ?? String(existing.name),
    parsed.data.description ?? String(existing.description || ''),
    nextEndpoint,
    nextAuthName,
    nextAuthEncrypted,
    parsed.data.isEnabled !== undefined ? (parsed.data.isEnabled ? 1 : 0) : Number(existing.is_enabled),
    parsed.data.isVerified !== undefined ? (parsed.data.isVerified ? 1 : 0) : Number(existing.is_verified),
    parsed.data.allowedPlanSlugs !== undefined
      ? JSON.stringify(parsed.data.allowedPlanSlugs.map((s) => s.trim().toLowerCase()))
      : String(existing.allowed_plan_slugs_json || '[]'),
    nextToolsJson,
    nextLastTestedAt,
    nextLastStatus,
    nextLastError,
    now,
    existing.id
  );

  const updatedRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(existing.id) as Record<string, unknown>;
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'update_mcp_server',
    targetType: 'mcp_servers',
    targetId: String(existing.id),
    details: { name: updatedRow.name, isEnabled: Boolean(updatedRow.is_enabled) },
  });

  res.json({ ok: true, server: mapMcpServerRow(updatedRow) });
});

adminRouter.post('/mcp/servers/:id/test', async (req, res) => {
  const existing = await db
    .prepare(`SELECT * FROM mcp_servers WHERE id = ? AND scope = 'global'`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Global MCP server not found.' });
    return;
  }

  const decryptedToken =
    typeof existing.auth_header_encrypted === 'string' && existing.auth_header_encrypted.trim()
      ? decryptMcpSecret(existing.auth_header_encrypted)
      : '';

  const mapped = mapMcpServerRow(existing);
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

  const updatedRow = await db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(existing.id) as Record<string, unknown>;
  res.json({
    ok: testRes.ok,
    detail: testRes.ok
      ? `Connected (${testRes.tools.length} tools ready)`
      : testRes.error || 'Connection test failed.',
    error: testRes.error || null,
    server: mapMcpServerRow(updatedRow),
  });
});

adminRouter.delete('/mcp/servers/:id', async (req, res) => {
  const existing = await db
    .prepare(`SELECT * FROM mcp_servers WHERE id = ? AND scope = 'global'`)
    .get(req.params.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Global MCP server not found.' });
    return;
  }
  if (String(existing.connector_type) !== 'remote_http') {
    res.status(400).json({ error: 'Built-in verified connectors cannot be deleted; disable them instead.' });
    return;
  }

  await db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(existing.id);
  await logAdminActivity({
    adminUserId: req.authUser!.id,
    action: 'delete_mcp_server',
    targetType: 'mcp_servers',
    targetId: String(existing.id),
    details: { name: existing.name },
  });

  res.json({ ok: true });
});

// ============================================================================
// Cloud Backup Snapshot & Restore (Firestore Zero-Reset Persistence)
// ============================================================================
const cloudRestorePayloadSchema = z.object({
  cloudUpdatedAt: z.string().nullable().optional(),
  force: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).nullable().optional(),
  catalog: z
    .object({
      providers: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
      models: z.array(z.record(z.string(), z.unknown())).max(250).optional(),
      plans: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
    })
    .nullable()
    .optional(),
  payments: z
    .object({
      manualPayment: z.record(z.string(), z.unknown()).nullable().optional(),
      automatedGateways: z.record(z.string(), z.unknown()).nullable().optional(),
    })
    .nullable()
    .optional(),
  security: z
    .object({
      adminPortalPath: z.string().min(2).max(64).optional(),
      adminGoogleOnly: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  mcpServers: z.array(z.record(z.string(), z.unknown())).max(100).nullable().optional(),
  accounts: z
    .object({
      users: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
      subscriptions: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
      payments: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
      deletedUserEmails: z.array(z.string().max(254)).max(200).optional(),
    })
    .nullable()
    .optional(),
  usage: z
    .object({
      usageLogs: z.array(z.record(z.string(), z.unknown())).max(800).optional(),
      creditTransactions: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
      usageRollups: z.array(z.record(z.string(), z.unknown())).max(300).optional(),
    })
    .nullable()
    .optional(),
});

adminRouter.get('/cloud-snapshot', async (_req, res) => {
  res.json(await exportAdminCloudSnapshot());
});

const cloudTokenSchema = z.object({
  idToken: z.string().min(20).max(8192),
});

adminRouter.post('/cloud-token', async (req, res) => {
  const parsed = cloudTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'A valid Firebase ID token is required.' });
    return;
  }
  try {
    const decoded = await verifyFirebaseIdToken(parsed.data.idToken);
    const tokenEmail = (decoded.email || '').trim().toLowerCase();
    const authEmail = (req.authUser?.email || '').trim().toLowerCase();
    if (!decoded.email_verified || !tokenEmail) {
      res.status(403).json({ error: 'Verified Google account email required for Cloud Sync.' });
      return;
    }
    if (!isOwnerAdminEmail(tokenEmail) && tokenEmail !== authEmail) {
      res.status(403).json({ error: 'Google account does not match authorized administrator.' });
      return;
    }
    setAdminFirebaseToken({
      idToken: parsed.data.idToken,
      decoded,
      userId: req.authUser?.id,
      sessionTokenHash: req.sessionTokenHash,
    });
    const stored = getAdminFirebaseToken({
      sessionTokenHash: req.sessionTokenHash,
      userId: req.authUser?.id,
    });
    res.json({
      ok: true,
      email: tokenEmail,
      expiresAtMs: stored?.expiresAtMs ?? decoded.exp * 1000,
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Unable to verify Firebase ID token.',
    });
  }
});

adminRouter.post('/cloud-restore', async (req, res) => {
  const parsed = cloudRestorePayloadSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid cloud restore payload.',
    });
    return;
  }

  const payload = parsed.data as unknown as CloudRestorePayload;
  const result = await restoreFromCloudSnapshot(payload, {
    onlyIfLocalUnmodified: !parsed.data.force,
    markAsLocalModified: Boolean(parsed.data.force),
  });

  if (result.restored) {
    clearProviderRouteCache();
    const recordRestoreLog = async () =>
      await logAdminActivity({
        adminUserId: req.authUser!.id,
        action: 'restore_cloud_backup',
        targetType: 'system_settings',
        targetId: 'cloud_backup',
        details: {
          sections: result.sections,
          force: Boolean(parsed.data.force),
        },
      });
    if (parsed.data.force) {
      await recordRestoreLog();
    } else {
      await withSuppressedAdminModifiedTracking(recordRestoreLog);
    }
  }

  res.json({
    ok: true,
    restored: result.restored,
    sections: result.sections,
    snapshot: await exportAdminCloudSnapshot(),
  });
});

// ============================================================================
// AI Guardian & Growth Copilot
// ============================================================================

adminRouter.get('/guardian/report', async (_req, res) => {
  try {
    const report = await generateGuardianReport({ forceRefresh: false });
    res.json({ report });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load AI Guardian report.',
    });
  }
});

adminRouter.post('/guardian/scan', async (_req, res) => {
  try {
    const report = await generateGuardianReport({ forceRefresh: true });
    res.json({ report });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to run AI Guardian scan.',
    });
  }
});

const guardianChatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(4000),
      })
    )
    .max(12)
    .optional(),
});

adminRouter.post('/guardian/chat', async (req, res) => {
  const parsed = guardianChatSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat payload.' });
    return;
  }
  try {
    const result = await chatWithAiGuardian({
      message: parsed.data.message,
      history: parsed.data.history,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'AI Guardian chat failed.',
    });
  }
});

const guardianAddModelSchema = z.object({
  modelKey: z.string().trim().min(3).max(160),
  name: z.string().trim().min(2).max(120),
  kind: z.enum(['chat', 'image', 'video']),
  description: z.string().max(400).optional(),
});

adminRouter.post('/guardian/add-model', async (req, res) => {
  const parsed = guardianAddModelSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model payload.' });
    return;
  }
  try {
    const added = await addMarketModelToCatalog(parsed.data);
    await logAdminActivity({
      adminUserId: req.authUser!.id,
      action: 'guardian_add_model',
      targetType: 'ai_models',
      targetId: added.id,
      details: parsed.data,
    });
    res.json({ ok: true, ...added });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to add model.',
    });
  }
});
