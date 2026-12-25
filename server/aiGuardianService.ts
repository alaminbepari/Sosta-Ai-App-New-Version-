import { db } from './db';
import { resolveProviderApiKey } from './aiRouter';

export interface GuardianAlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info' | 'opportunity';
  category: 'safety' | 'user-issue' | 'market' | 'upgrade';
  title: string;
  detail: string;
  actionHint?: string;
}

export interface GuardianUserIssueSummary {
  mode: string;
  modelId: string;
  errorCount: number;
  lastErrorAt: string;
}

export interface GuardianMarketModel {
  modelKey: string;
  name: string;
  kind: 'chat' | 'image' | 'video';
  description: string;
  pricingLabel: string;
  createdAt?: number;
}

export interface GuardianReport {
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
  alerts: GuardianAlertItem[];
  userIssues: GuardianUserIssueSummary[];
  marketModels: GuardianMarketModel[];
  upgradeSuggestions: string[];
}

const MARKET_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedMarketModels: { fetchedAt: number; models: GuardianMarketModel[] } | null = null;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

async function safeCount(sql: string, ...params: unknown[]): Promise<number> {
  try {
    const row = await db.prepare(sql).get(...params) as { c?: number } | undefined;
    return Number(row?.c ?? 0);
  } catch {
    return 0;
  }
}

async function fetchOpenRouterMarketModels(forceRefresh = false): Promise<GuardianMarketModel[]> {
  if (
    !forceRefresh &&
    cachedMarketModels &&
    Date.now() - cachedMarketModels.fetchedAt < MARKET_CACHE_TTL_MS
  ) {
    return cachedMarketModels.models;
  }

  const openRouterKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!openRouterKey) {
    return cachedMarketModels?.models || [];
  }

  const existingKeys = new Set<string>(
    (
      await db.prepare('SELECT model_key FROM ai_models').all() as Array<{ model_key: string }>
    ).map((r) => String(r.model_key).toLowerCase())
  );

  const discovered: GuardianMarketModel[] = [];

  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: `Bearer ${openRouterKey}` },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          description?: string;
          created?: number;
          architecture?: { output_modalities?: string[] };
          pricing?: { prompt?: string; completion?: string };
        }>;
      };
      const items = Array.isArray(json.data) ? json.data : [];
      const sorted = items
        .filter((m) => m.id && !existingKeys.has(m.id.toLowerCase()))
        .sort((a, b) => (b.created || 0) - (a.created || 0));

      for (const m of sorted) {
        if (!m.id) continue;
        if (/:batch|:tee|:nitro|:extended/i.test(m.id)) continue;
        const outMods = m.architecture?.output_modalities || ['text'];
        const kind: 'chat' | 'image' | 'video' = outMods.includes('video')
          ? 'video'
          : outMods.includes('image')
            ? 'image'
            : 'chat';
        if (kind === 'video') continue; // video models fetched cleanly from /videos/models
        const pIn = Number(m.pricing?.prompt || 0) * 1_000_000;
        const pOut = Number(m.pricing?.completion || 0) * 1_000_000;
        const pricingLabel =
          pIn === 0 && pOut === 0
            ? 'Free'
            : `$${pIn.toFixed(2)} / $${pOut.toFixed(2)} per 1M`;
        discovered.push({
          modelKey: m.id,
          name: m.name || m.id,
          kind,
          description: (m.description || '').slice(0, 160),
          pricingLabel,
          createdAt: m.created,
        });
        if (discovered.length >= 10) break;
      }
    }
  } catch {
    // Non-fatal market scan failure
  }

  try {
    const vRes = await fetch('https://openrouter.ai/api/v1/videos/models', {
      headers: { Authorization: `Bearer ${openRouterKey}` },
    });
    if (vRes.ok) {
      const vJson = (await vRes.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          description?: string;
          created?: number;
          pricing_skus?: Record<string, string>;
        }>;
      };
      const vItems = (Array.isArray(vJson.data) ? vJson.data : [])
        .filter((m) => m.id && !existingKeys.has(m.id.toLowerCase()))
        .sort((a, b) => (b.created || 0) - (a.created || 0));

      for (const vm of vItems.slice(0, 5)) {
        if (!vm.id) continue;
        const firstSku = Object.entries(vm.pricing_skus || {})[0];
        const pricingLabel = firstSku
          ? `${firstSku[0].replace(/_/g, ' ')}: $${firstSku[1]}`
          : 'Usage-based';
        discovered.push({
          modelKey: vm.id,
          name: vm.name || vm.id,
          kind: 'video',
          description: (vm.description || '').slice(0, 160),
          pricingLabel,
          createdAt: vm.created,
        });
      }
    }
  } catch {
    // Non-fatal video market scan failure
  }

  cachedMarketModels = { fetchedAt: Date.now(), models: discovered };
  return discovered;
}

export async function generateGuardianReport(options?: {
  forceRefresh?: boolean;
}): Promise<GuardianReport> {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [
    totalUsers,
    newUsers24h,
    totalRequests24h,
    errorRequests24h,
    pendingPayments,
    failedLogins24h,
    securityEvents24h,
    activeModelsCount,
  ] = await Promise.all([
    safeCount('SELECT COUNT(*) as c FROM users'),
    safeCount('SELECT COUNT(*) as c FROM users WHERE created_at >= ?', since24h),
    safeCount('SELECT COUNT(*) as c FROM usage_logs WHERE created_at >= ?', since24h),
    safeCount("SELECT COUNT(*) as c FROM usage_logs WHERE created_at >= ? AND status != 'success'", since24h),
    safeCount("SELECT COUNT(*) as c FROM payments WHERE status = 'pending'"),
    safeCount('SELECT COUNT(*) as c FROM admin_login_attempts WHERE attempted_at >= ? AND success = 0', since24h),
    safeCount('SELECT COUNT(*) as c FROM admin_security_events WHERE created_at >= ?', since24h),
    safeCount('SELECT COUNT(*) as c FROM ai_models WHERE is_active = 1'),
  ]);

  let userIssues: GuardianUserIssueSummary[] = [];
  try {
    userIssues = await db
      .prepare(
        `SELECT mode, model_id as modelId, COUNT(*) as errorCount, MAX(created_at) as lastErrorAt
         FROM usage_logs
         WHERE created_at >= ? AND status != 'success'
         GROUP BY mode, model_id
         ORDER BY errorCount DESC
         LIMIT 8`
      )
      .all(since24h) as GuardianUserIssueSummary[];
  } catch {
    userIssues = [];
  }

  const marketModels = await fetchOpenRouterMarketModels(Boolean(options?.forceRefresh));

  // Calculate safety score & alerts
  let safetyScore = 100;
  const alerts: GuardianAlertItem[] = [];

  if (!resolveProviderApiKey('OPENROUTER_API_KEY')) {
    safetyScore -= 30;
    alerts.push({
      id: 'missing-openrouter',
      severity: 'critical',
      category: 'safety',
      title: 'OPENROUTER_API_KEY is missing',
      detail: 'AI responses, images, and motion videos cannot run without an active OpenRouter key.',
      actionHint: 'Check .env OPENROUTER_API_KEY',
    });
  }

  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 24) {
    safetyScore -= 15;
    alerts.push({
      id: 'weak-session-secret',
      severity: 'warning',
      category: 'safety',
      title: 'Weak SESSION_SECRET detected',
      detail: 'Use a strong 32+ character SESSION_SECRET in production to protect user sessions.',
    });
  }

  if (failedLogins24h >= 5) {
    safetyScore -= Math.min(25, failedLogins24h * 2);
    alerts.push({
      id: 'failed-admin-logins',
      severity: 'critical',
      category: 'safety',
      title: `${failedLogins24h} failed admin login attempts in 24h`,
      detail: 'Check Security Audit Logs for suspicious IP addresses or brute-force attempts.',
      actionHint: 'Review Settings & Audit Logs',
    });
  }

  if (securityEvents24h > 0) {
    safetyScore -= Math.min(15, securityEvents24h * 3);
    alerts.push({
      id: 'sec-events',
      severity: 'warning',
      category: 'safety',
      title: `${securityEvents24h} security event(s) logged in 24h`,
      detail: 'Inspect admin_security_events in Settings & Audit Logs.',
    });
  }

  const errorRate = totalRequests24h > 0 ? errorRequests24h / totalRequests24h : 0;
  if (errorRequests24h > 0) {
    safetyScore -= Math.min(20, Math.round(errorRate * 40));
    alerts.push({
      id: 'user-errors-24h',
      severity: errorRate > 0.15 ? 'critical' : 'warning',
      category: 'user-issue',
      title: `${errorRequests24h} failed user request(s) in last 24h`,
      detail:
        userIssues.length > 0
          ? `Top affected: ${userIssues[0].mode} (${userIssues[0].modelId}) with ${userIssues[0].errorCount} error(s).`
          : 'Check usage logs for model or quota errors.',
    });
  }

  if (pendingPayments > 0) {
    alerts.push({
      id: 'pending-payments',
      severity: 'warning',
      category: 'user-issue',
      title: `${pendingPayments} manual payment(s) awaiting approval`,
      detail: 'Users who paid via bKash/Nagad are waiting for their plan/credits to activate.',
      actionHint: 'Approve in Payments & Revenue',
    });
  }

  if (marketModels.length > 0) {
    alerts.push({
      id: 'new-market-models',
      severity: 'opportunity',
      category: 'market',
      title: `${marketModels.length} new OpenRouter model(s) discovered`,
      detail: `Latest: ${marketModels.slice(0, 3).map((m) => m.name).join(', ')}`,
      actionHint: 'Add with 1 click below',
    });
  }

  if (alerts.length === 0) {
    alerts.push({
      id: 'all-healthy',
      severity: 'info',
      category: 'safety',
      title: 'All systems healthy & secure',
      detail: 'No security anomalies or user errors detected in the last 24 hours.',
    });
  }

  const upgradeSuggestions: string[] = [];
  if (pendingPayments > 0) {
    upgradeSuggestions.push(
      `Approve ${pendingPayments} pending bKash/Nagad payment(s) quickly to prevent user drop-off.`
    );
  }
  if (errorRequests24h > 0 && userIssues[0]) {
    upgradeSuggestions.push(
      `Investigate errors on "${userIssues[0].modelId}" (${userIssues[0].mode}) or switch default fallback to a faster OpenRouter model.`
    );
  }
  upgradeSuggestions.push(
    'Promote Mischief 2 Video (৳12/clip) and AI Motion Studio Reels on Facebook/TikTok to drive Starter & Pro conversions.'
  );
  upgradeSuggestions.push(
    'Review newly released budget models in Market Radar below to keep API costs low while improving speed.'
  );

  const report: GuardianReport = {
    generatedAt: new Date().toISOString(),
    safetyScore: Math.max(0, Math.min(100, safetyScore)),
    metrics: {
      totalUsers,
      newUsers24h,
      totalRequests24h,
      errorRequests24h,
      pendingPayments,
      failedLogins24h,
      securityEvents24h,
      activeModelsCount,
      newMarketModelsCount: marketModels.length,
    },
    alerts,
    userIssues,
    marketModels,
    upgradeSuggestions,
  };

  try {
    await db.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ('ai_guardian_last_report', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`
    ).run(JSON.stringify(report), report.generatedAt);
  } catch {
    // Non-fatal cache write
  }

  return report;
}

export async function chatWithAiGuardian(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<{ reply: string; modelUsed: string }> {
  const openRouterKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!openRouterKey) {
    throw new Error('OPENROUTER_API_KEY is not configured in .env.');
  }

  const report = await generateGuardianReport();
  const preferredModel = 'deepseek/deepseek-v4.1-flash';

  const systemPrompt = [
    'You are the SostaAI Guardian & Growth Agent embedded inside the SostaAI Admin Dashboard.',
    'You help the founder/admin monitor app safety, diagnose user issues, recommend app upgrades, track new AI models on OpenRouter, and write high-converting Bangla/English marketing copy, Facebook ads, and TikTok/Reels scripts.',
    'Reply in the same language as the admin (Banglish, Bengali, or English). Be concise, actionable, and honest—never invent metrics outside the live report below.',
    '',
    'LIVE APP TELEMETRY:',
    JSON.stringify(
      {
        safetyScore: report.safetyScore,
        metrics: report.metrics,
        alerts: report.alerts,
        userIssues: report.userIssues,
        newMarketModels: report.marketModels.slice(0, 8),
        upgradeSuggestions: report.upgradeSuggestions,
      },
      null,
      2
    ),
  ].join('\n');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...(params.history || []).slice(-8).map((h) => ({
      role: h.role,
      content: h.text,
    })),
    { role: 'user', content: params.message },
  ];

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${openRouterKey}`,
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'SostaAI Guardian',
    },
    body: JSON.stringify({
      model: preferredModel,
      messages,
      max_tokens: 1200,
      temperature: 0.5,
    }),
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Guardian AI error (${res.status}): ${errTxt.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply =
    json.choices?.[0]?.message?.content?.trim() ||
    'Unable to generate Guardian response right now.';

  return {
    reply,
    modelUsed: json.model || preferredModel,
  };
}

export async function addMarketModelToCatalog(params: {
  modelKey: string;
  name: string;
  kind: 'chat' | 'image' | 'video';
  description?: string;
}): Promise<{ id: string; displayName: string }> {
  const now = new Date().toISOString();
  const slug = params.modelKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const id = `mdl-or-${slug}`;
  const capabilities =
    params.kind === 'video'
      ? ['video']
      : params.kind === 'image'
        ? ['image']
        : ['chat', 'writing', 'coding'];
  const creditBase = params.kind === 'video' ? 150000 : params.kind === 'image' ? 5000 : 1;

  await db.prepare(
    `INSERT INTO ai_models (
      id, provider_id, model_key, display_name, description, capabilities_json,
      credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
      provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
      min_plan_tier, is_active, created_at, updated_at
    ) VALUES (?, 'prov-openrouter', ?, ?, ?, ?, ?, 0, 0, 0, 32000, 4096, 1, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      display_name = excluded.display_name,
      description = excluded.description,
      capabilities_json = excluded.capabilities_json,
      is_active = 1,
      updated_at = excluded.updated_at`
  ).run(
    id,
    params.modelKey,
    params.name,
    params.description || `Added via AI Guardian Market Radar (${params.modelKey}).`,
    JSON.stringify(capabilities),
    creditBase,
    now,
    now
  );

  await db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('localAdminModifiedAt', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`
  ).run(now, now);

  cachedMarketModels = null;
  return { id, displayName: params.name };
}

export function startAiGuardianScheduler(): void {
  if (schedulerHandle) return;
  // Initial warm scan 15s after startup, then every 6 hours
  const warmTimer = setTimeout(() => {
    void generateGuardianReport({ forceRefresh: false }).catch(() => {});
  }, 15_000);
  if (typeof warmTimer.unref === 'function') warmTimer.unref();

  schedulerHandle = setInterval(() => {
    void generateGuardianReport({ forceRefresh: true }).catch(() => {});
  }, 6 * 60 * 60 * 1000);
  if (typeof schedulerHandle.unref === 'function') schedulerHandle.unref();
}
