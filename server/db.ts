import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDbBackendReady, pgDb } from './pgDb';
import type {
  CreditPackRecord,
  ManualAccountType,
  ManualPaymentConfig,
  McpConnectorType,
  McpGlobalConfig,
  McpServerRecord,
  McpToolSummary,
  PromoCampaignConfig,
  UserSkillRecord,
} from '../shared/types';
import {
  DEFAULT_APP_COLOR_THEME,
  normalizeAppColorTheme,
} from '../shared/appThemes';
import {
  MAX_ACTIVE_SKILLS_PER_CHAT,
  MAX_COMBINED_SKILL_CHARS,
  normalizeSkillSourceType,
} from '../shared/skillParser';
import {
  clampProfitMarginPercent,
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
  parsePromoCampaign,
} from '../shared/billingLogic';
import { DEFAULT_MANUAL_BDT_RATE, normalizeBdMobileNumber } from '../shared/manualPaymentLogic';
import { parsePlanQuotaLimits } from '../shared/quotaPolicy';
import {
  parseProviderFamilyBranding,
  parseProviderFamilyVisibility,
  sanitizeProviderFamilyBrandOverride,
  type ProviderFamilyBrandingMap,
  type ProviderFamilyBrandOverride,
  type ProviderFamilyVisibilityMap,
} from '../shared/providerFamilies';
import {
  normalizeMotionVideoConfig,
  type MotionVideoAdminConfig,
} from '../shared/motionVideo';
import {
  normalizeFileStudioConfig,
  type FileStudioAdminConfig,
} from '../shared/fileStudio';
import {
  normalizeTrioAgentConfig,
  normalizeVisualBrowserConfig,
  type TrioAgentConfig,
  type VisualBrowserConfig,
} from '../shared/agentPipeline';
import { DEFAULT_PLAN_QUOTAS, getPlanTotalDailyChat } from '../shared/quotaPolicy';
import { isProviderEnvConfigured, resolveProviderApiKey } from './aiRouter';
import {
  decryptMcpSecret,
  getBuiltinToolsForConnector,
  sanitizeMcpSlug,
  type DecryptedMcpServer,
} from './mcpClient';

export const db = pgDb;

export async function initDatabase(): Promise<void> {
  await ensureDbBackendReady();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      target_audience TEXT NOT NULL DEFAULT '',
      monthly_price_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      yearly_price_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      monthly_credits INTEGER NOT NULL DEFAULT 100,
      allowed_model_ids_json TEXT NOT NULL DEFAULT '[]',
      max_input_tokens INTEGER NOT NULL DEFAULT 16000,
      max_output_tokens INTEGER NOT NULL DEFAULT 4096,
      max_file_size_mb INTEGER NOT NULL DEFAULT 5,
      daily_request_limit INTEGER NOT NULL DEFAULT 50,
      quota_limits_json TEXT NOT NULL DEFAULT '{}',
      features_json TEXT NOT NULL DEFAULT '[]',
      tier_level INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'admin')) DEFAULT 'user',
      status TEXT NOT NULL CHECK(status IN ('active', 'suspended')) DEFAULT 'active',
      credits_balance INTEGER NOT NULL DEFAULT 100,
      topup_credits INTEGER NOT NULL DEFAULT 0,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly', 'yearly')) DEFAULT 'monthly',
      cycle_renews_at TEXT NOT NULL,
      default_model_id TEXT NOT NULL DEFAULT 'mdl-or-gpt6-luna',
      phone TEXT,
      has_password INTEGER NOT NULL DEFAULT 1,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      canonical_email TEXT,
      signup_ip TEXT,
      device_id TEXT,
      referral_code TEXT,
      referred_by_user_id TEXT,
      free_credits_granted INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel IN ('email', 'phone')),
      target TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_target ON otp_challenges(channel, target, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_providers (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      env_key_name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 45000,
      max_retries INTEGER NOT NULL DEFAULT 2,
      rate_limit_rpm INTEGER NOT NULL DEFAULT 60,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_models (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      model_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      capabilities_json TEXT NOT NULL DEFAULT '["chat"]',
      credit_cost_base INTEGER NOT NULL DEFAULT 1,
      credit_cost_per_1k_tokens DOUBLE PRECISION NOT NULL DEFAULT 1,
      provider_input_cost_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0.25,
      provider_output_cost_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0.75,
      max_input_tokens INTEGER NOT NULL DEFAULT 128000,
      max_output_tokens INTEGER NOT NULL DEFAULT 8192,
      min_plan_tier INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      assigned_family_id TEXT,
      logo_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_models_provider ON ai_models(provider_id);

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      mode TEXT NOT NULL CHECK(mode IN ('chat', 'writing', 'coding', 'file')) DEFAULT 'chat',
      model_id TEXT NOT NULL,
      is_saved INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      model_id TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      credits_charged INTEGER NOT NULL DEFAULT 0,
      agent_steps_json TEXT NOT NULL DEFAULT '[]',
      generated_media_json TEXT NOT NULL DEFAULT '[]',
      reasoning_text TEXT,
      grounding_sources_json TEXT NOT NULL DEFAULT '[]',
      feedback TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS workspace_files (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'tsx',
      content TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(conversation_id, file_path)
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_files_conv ON workspace_files(conversation_id, file_path ASC);

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly', 'yearly')) DEFAULT 'monthly',
      status TEXT NOT NULL CHECK(status IN ('active', 'canceled', 'expired', 'past_due')) DEFAULT 'active',
      gateway TEXT NOT NULL DEFAULT 'manual',
      external_sub_id TEXT,
      current_period_start TEXT NOT NULL,
      current_period_end TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS usage_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT,
      model_id TEXT NOT NULL,
      provider_slug TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      credits_used INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('success', 'error', 'aborted')) DEFAULT 'success',
      error_message TEXT,
      idempotency_key TEXT UNIQUE,
      quota_weight INTEGER NOT NULL DEFAULT 1,
      is_trio INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_usage_logs_user_date ON usage_logs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS archived_usage_rollups (
      day TEXT NOT NULL,
      model_id TEXT NOT NULL,
      provider_slug TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      requests INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      credits_used INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      latency_ms_sum INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, model_id, provider_slug, mode)
    );

    CREATE TABLE IF NOT EXISTS credit_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('usage', 'cycle_reset', 'admin_adjustment', 'plan_upgrade', 'refund')),
      description TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_credit_tx_user ON credit_transactions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
      billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly', 'yearly')) DEFAULT 'monthly',
      amount_usd DOUBLE PRECISION NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      gateway TEXT NOT NULL CHECK(gateway IN ('stripe', 'sslcommerz', 'bkash', 'manual')),
      gateway_session_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending', 'verified', 'failed', 'refunded', 'unconfigured_gateway')) DEFAULT 'pending',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_activity_logs (
      id TEXT PRIMARY KEY,
      admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON admin_activity_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS guest_usage (
      guest_key TEXT PRIMARY KEY,
      chat_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_login_attempts (
      attempt_key TEXT PRIMARY KEY,
      failed_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_ip TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_security_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      email_masked TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT 'unknown',
      success INTEGER NOT NULL DEFAULT 0,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_sec_events_created ON admin_security_events(created_at DESC);

    CREATE TABLE IF NOT EXISTS media_gallery (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('image', 'video')),
      prompt TEXT NOT NULL,
      revised_prompt TEXT,
      model_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      resolution TEXT,
      duration TEXT,
      interaction_id TEXT,
      mime_type TEXT NOT NULL DEFAULT 'image/png',
      media_data_url TEXT NOT NULL,
      credits_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_media_gallery_user_kind ON media_gallery(user_id, kind, created_at DESC);

    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL CHECK(scope IN ('global', 'user')),
      owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      connector_type TEXT NOT NULL CHECK(connector_type IN ('builtin_web', 'builtin_context7', 'builtin_github', 'remote_http')),
      endpoint_url TEXT NOT NULL DEFAULT '',
      auth_header_name TEXT,
      auth_header_encrypted TEXT,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      is_verified INTEGER NOT NULL DEFAULT 0,
      allowed_plan_slugs_json TEXT NOT NULL DEFAULT '[]',
      discovered_tools_json TEXT NOT NULL DEFAULT '[]',
      last_tested_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'untested',
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mcp_servers_scope ON mcp_servers(scope, is_enabled);
    CREATE INDEX IF NOT EXISTS idx_mcp_servers_owner ON mcp_servers(owner_user_id);

    CREATE TABLE IF NOT EXISTS motion_video_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      job_type TEXT NOT NULL DEFAULT 'motion-video',
      prompt TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL DEFAULT '9:16',
      story_model_id TEXT NOT NULL DEFAULT 'auto',
      animation_model_id TEXT NOT NULL DEFAULT 'auto',
      continuity_context TEXT,
      status TEXT NOT NULL CHECK(status IN ('queued', 'planning', 'voicing', 'animating', 'verifying', 'completed', 'failed', 'canceled')) DEFAULT 'queued',
      progress_pct INTEGER NOT NULL DEFAULT 5,
      stage_message TEXT NOT NULL DEFAULT 'Queued for autonomous Duo AI...',
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_motion_jobs_user ON motion_video_jobs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_motion_jobs_status ON motion_video_jobs(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS file_studio_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      format TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      engine_label TEXT NOT NULL DEFAULT 'Hybrid Studio',
      preview_kind TEXT NOT NULL DEFAULT 'document',
      preview_text TEXT,
      structured_json TEXT,
      binary_base64 TEXT,
      aspect_ratio TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_file_studio_items_user ON file_studio_items(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_skills (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('custom', 'skill_md', 'claude_skill', 'gpt_instruction', 'gemini_gem')) DEFAULT 'custom',
      is_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_skills_user ON user_skills(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      source_conversation_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_memories_user ON user_memories(user_id, is_pinned DESC, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_custom_instructions (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      about_user TEXT NOT NULL DEFAULT '',
      response_style TEXT NOT NULL DEFAULT '',
      auto_memory_enabled INTEGER NOT NULL DEFAULT 1,
      auto_compaction_enabled INTEGER NOT NULL DEFAULT 1,
      prompt_caching_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_knowledge_docs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'text/plain',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_knowledge_docs_proj ON project_knowledge_docs(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS project_knowledge_chunks (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL REFERENCES project_knowledge_docs(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      token_estimate INTEGER NOT NULL DEFAULT 0,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_knowledge_chunks_proj ON project_knowledge_chunks(project_id, chunk_index ASC);

    CREATE TABLE IF NOT EXISTS deep_research_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT,
      query TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      plan_json TEXT NOT NULL DEFAULT '[]',
      sources_json TEXT NOT NULL DEFAULT '[]',
      report_markdown TEXT NOT NULL DEFAULT '',
      model_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_deep_research_runs_user ON deep_research_runs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS code_execution_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT,
      language TEXT NOT NULL,
      code TEXT NOT NULL,
      stdout TEXT NOT NULL DEFAULT '',
      stderr TEXT NOT NULL DEFAULT '',
      exit_code INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_code_execution_logs_user ON code_execution_logs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS shared_conversations (
      token TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_shared_conversations_conv ON shared_conversations(conversation_id, created_at DESC);
  `);

  const ensureColumn = async (table: string, col: string, definition: string) => {
    try {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
    } catch {
      // Column already exists
    }
  };
  await ensureColumn('subscription_plans', 'quota_limits_json', "TEXT NOT NULL DEFAULT '{}'");
  await ensureColumn('users', 'phone', 'TEXT');
  await ensureColumn('users', 'has_password', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('users', 'totp_secret', 'TEXT');
  await ensureColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('users', 'canonical_email', 'TEXT');
  await ensureColumn('users', 'signup_ip', 'TEXT');
  await ensureColumn('users', 'device_id', 'TEXT');
  await ensureColumn('users', 'referral_code', 'TEXT');
  await ensureColumn('users', 'referred_by_user_id', 'TEXT');
  await ensureColumn('users', 'free_credits_granted', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('users', 'sessions_revoked_before', 'INTEGER');
  await ensureColumn('usage_logs', 'quota_weight', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('usage_logs', 'is_trio', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('messages', 'reasoning_text', 'TEXT');
  await ensureColumn('messages', 'grounding_sources_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureColumn('messages', 'feedback', 'TEXT');

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_canonical_email ON users(canonical_email);
    CREATE INDEX IF NOT EXISTS idx_users_device_id ON users(device_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL;

    CREATE TABLE IF NOT EXISTS revoked_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_bonus_claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT,
      claim_ip TEXT,
      claim_date TEXT NOT NULL,
      credits_awarded INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, claim_date)
    );
    CREATE INDEX IF NOT EXISTS idx_daily_bonus_device_date ON daily_bonus_claims(device_id, claim_date);

    CREATE TABLE IF NOT EXISTS referral_rewards (
      id TEXT PRIMARY KEY,
      referrer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      referred_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      referrer_credits INTEGER NOT NULL DEFAULT 0,
      referred_credits INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'awarded',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_assistants (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'bot',
      model_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_assistants_user ON user_assistants(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_behavior_brain (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferred_language TEXT NOT NULL DEFAULT '',
      response_preference TEXT NOT NULL DEFAULT '',
      work_domain TEXT NOT NULL DEFAULT '',
      coding_stack TEXT NOT NULL DEFAULT '',
      image_style TEXT NOT NULL DEFAULT '',
      video_style TEXT NOT NULL DEFAULT '',
      recent_topics_json TEXT NOT NULL DEFAULT '[]',
      activity_counts_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS smart_brain_cache (
      cache_key TEXT PRIMARY KEY,
      model_id TEXT,
      model_name TEXT,
      mode TEXT,
      full_text TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      hit_count INTEGER NOT NULL DEFAULT 0,
      cached_at BIGINT
    );

    CREATE TABLE IF NOT EXISTS preview_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'react',
      framework TEXT NOT NULL DEFAULT 'nextjs',
      entry_file_path TEXT,
      files_json TEXT NOT NULL,
      routes_json TEXT NOT NULL DEFAULT '["/"]',
      compile_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_preview_sessions_updated ON preview_sessions(updated_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone) WHERE phone IS NOT NULL;
  `);

  await seedInitialCatalog();
}

async function seedInitialCatalog(): Promise<void> {
  const now = new Date().toISOString();

  // 1. Seed Subscription Plans (only if empty so admin edits persist)
  const planCount = (await db.prepare('SELECT COUNT(*) as c FROM subscription_plans').get() as { c: number }).c;
  if (planCount === 0) {
    const insertPlan = await db.prepare(`
      INSERT INTO subscription_plans (
        id, slug, name, target_audience, monthly_price_usd, yearly_price_usd,
        monthly_credits, allowed_model_ids_json, max_input_tokens, max_output_tokens,
        max_file_size_mb, daily_request_limit, features_json, tier_level, is_active, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const plans = [
      [
        'plan-free',
        'free',
        'Free',
        'For students & everyday AI exploration',
        0,
        0,
        150000,
        JSON.stringify([
          'mdl-or-gpt6-luna',
          'mdl-or-gemini-31-flash-lite',
          'mdl-or-claude-haiku',
          'mdl-or-grok-420',
          'mdl-or-nano-banana-2-lite',
        ]),
        32000,
        2048,
        5,
        30,
        JSON.stringify([
          '150,000 monthly credits (Smart Auto-Saver)',
          '30 daily AI requests · up to 2,048 output tokens',
          'GPT-6 Luna, Gemini 3.1 Flash Lite, Claude Haiku 5.5 & Grok 4.20',
          'Chat, Writing, Coding & Nano Banana 2 Lite images',
        ]),
        0,
        now,
      ],
      [
        'plan-starter',
        'starter',
        'Starter',
        'Best budget pack for creators & daily builders',
        2.5,
        24,
        1500000,
        JSON.stringify([
          'mdl-or-gpt6-luna',
          'mdl-or-gemini-31-flash-lite',
          'mdl-or-claude-haiku',
          'mdl-or-grok-420',
          'mdl-or-nano-banana-2-lite',
          'mdl-or-gpt61-terra',
          'mdl-or-gemini-38-flash',
          'mdl-or-gemini-4-hydrogen',
          'mdl-or-grok-420-multi',
          'mdl-or-grok-43',
          'mdl-or-nano-banana-2',
          'mdl-or-nano-banana-21',
        ]),
        64000,
        4096,
        15,
        200,
        JSON.stringify([
          '1,500,000 (1.5M) monthly credits (+20% bonus value)',
          '200 daily AI requests · up to 4,096 output tokens',
          'GPT-6.1 Terra, Gemini 3.8 Flash, Gemini 4 Hydrogen & Grok 4.3',
          'Image Studio (Nano Banana 2 & 2.1) + 15 MB uploads',
        ]),
        1,
        now,
      ],
      [
        'plan-pro',
        'pro',
        'Pro',
        'Most popular for engineers & power creators',
        7.5,
        72,
        5000000,
        JSON.stringify([
          'mdl-or-gpt6-luna',
          'mdl-or-gemini-31-flash-lite',
          'mdl-or-claude-haiku',
          'mdl-or-grok-420',
          'mdl-or-nano-banana-2-lite',
          'mdl-or-gpt61-terra',
          'mdl-or-gemini-38-flash',
          'mdl-or-gemini-4-hydrogen',
          'mdl-or-grok-420-multi',
          'mdl-or-grok-43',
          'mdl-or-nano-banana-2',
          'mdl-or-nano-banana-21',
          'mdl-or-gpt62-sol',
          'mdl-or-gemini-4-neon',
          'mdl-or-claude-sonnet',
          'mdl-or-grok-47',
          'mdl-or-gpt5-image',
          'mdl-or-gemini-omni-11-video',
        ]),
        128000,
        8192,
        30,
        600,
        JSON.stringify([
          '5,000,000 (5M) monthly credits (+33% bonus value)',
          '600 daily AI requests · up to 8,192 output tokens',
          'GPT-6.2 Sol, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
          'GPT-5 Image & Gemini Omni 1.1 Video Studio + 30 MB uploads',
        ]),
        2,
        now,
      ],
      [
        'plan-business',
        'business',
        'Business',
        'Unrestricted frontier AI for teams & heavy work',
        18,
        172,
        13500000,
        JSON.stringify(['*']),
        256000,
        16384,
        50,
        2500,
        JSON.stringify([
          '13,500,000 (13.5M) monthly credits (+50% bonus value)',
          '2,500 daily AI requests · up to 16,384 output tokens',
          'ALL Ultra-Flagships: GPT-6.2 Astra Pro, Claude Opus/Fable/Mythos & Gemini 4 Carbon',
          '4K Pro Image, GPT-5.4 Image 2 & Omni 1.2 Video + 50 MB uploads',
        ]),
        3,
        now,
      ],
    ];

    await db.transaction(async () => {
      for (const p of plans) await insertPlan.run(...p);
    });

  }

  // 2. Seed AI Providers
  const providerCount = ((await db.prepare('SELECT COUNT(*) as c FROM ai_providers').get()) as { c: number }).c;
  if (providerCount === 0) {
    const insertProvider = await db.prepare(`
      INSERT INTO ai_providers (
        id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `);
    const providers = [
      ['prov-google', 'google', 'Google Gemini', 'https://generativelanguage.googleapis.com', 'GEMINI_API_KEY', 60000, 2, 120, now],
      ['prov-openai', 'openai', 'OpenAI', 'https://api.openai.com/v1', 'OPENAI_API_KEY', 60000, 2, 90, now],
    ];
    await db.transaction(async () => {
      for (const p of providers) await insertProvider.run(...p);
    });

  }

  // Only seed Groq provider & starter models when GROQ_API_KEY is configured in server env
  if (isProviderEnvConfigured('GROQ_API_KEY')) {
    const groqActive = 1;
    await db.prepare(`
      INSERT OR IGNORE INTO ai_providers (
        id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('prov-groq', 'groq', 'Groq (Ultra-Fast)', 'https://api.groq.com/openai/v1', 'GROQ_API_KEY', groqActive, 45000, 2, 120, now);

    const groqModelCount = (await db.prepare("SELECT COUNT(*) as c FROM ai_models WHERE provider_id = 'prov-groq'").get() as { c: number }).c;
    if (groqModelCount === 0) {
      const insertGroqModel = await db.prepare(`
        INSERT OR IGNORE INTO ai_models (
          id, provider_id, model_key, display_name, description, capabilities_json,
          credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
          provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
          min_plan_tier, is_active, assigned_family_id, created_at, updated_at
        ) VALUES (?, 'prov-groq', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'groq', ?, ?)
      `);
      const groqModels: Array<[string, string, string, string, string, number, number, number, number, number, number, number, number, string, string]> = [
        [
          'mdl-groq-llama-3-3-70b',
          'llama-3.3-70b-versatile',
          'Llama 3.3 70B (Groq)',
          'Ultra-fast 70B inference on Groq LPU for instant chat, coding, and reasoning.',
          JSON.stringify(['chat', 'writing', 'coding']),
          1, 0.25, 0.59, 0.79, 131072, 32768, 0, groqActive, now, now,
        ],
        [
          'mdl-groq-deepseek-r1-70b',
          'deepseek-r1-distill-llama-70b',
          'DeepSeek R1 70B (Groq)',
          'High-speed step-by-step reasoning model accelerated by Groq LPU.',
          JSON.stringify(['chat', 'coding', 'reasoning']),
          1, 0.35, 0.75, 0.99, 131072, 16384, 0, groqActive, now, now,
        ],
        [
          'mdl-groq-llama-4-scout',
          'meta-llama/llama-4-scout-17b-16e-instruct',
          'Llama 4 Scout (Groq)',
          'Next-gen multimodal Llama 4 Scout running at ultra-low latency on Groq.',
          JSON.stringify(['chat', 'writing', 'coding', 'vision']),
          1, 0.2, 0.11, 0.34, 131072, 8192, 0, groqActive, now, now,
        ],
      ];
      await db.transaction(async () => {
        for (const gm of groqModels) await insertGroqModel.run(...gm);
      });

    }
  }

  // 3. Seed AI Models
  const modelCount = ((await db.prepare('SELECT COUNT(*) as c FROM ai_models').get()) as { c: number }).c;
  if (modelCount === 0) {
    const insertModel = await db.prepare(`
      INSERT INTO ai_models (
        id, provider_id, model_key, display_name, description, capabilities_json,
        credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
        provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
        min_plan_tier, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const models = [
      [
        'mdl-gemini-hydrogen',
        'prov-google',
        'gemini-4-hydrogen',
        'Gemini 4 Hydrogen',
        'Fast, versatile multimodal model for daily chat, writing, code, and file analysis.',
        JSON.stringify(['chat', 'writing', 'coding', 'vision']),
        1,
        0.5,
        0.15,
        0.6,
        128000,
        8192,
        0,
        now,
        now,
      ],
      [
        'mdl-gemini-flash-lite',
        'prov-google',
        'gemini-3.5-flash-lite',
        'Gemini 3.5 Flash Lite',
        'Ultra-low latency model optimized for rapid drafts, formatting, and high-volume tasks.',
        JSON.stringify(['chat', 'writing', 'coding', 'vision']),
        1,
        0.25,
        0.075,
        0.3,
        128000,
        8192,
        0,
        now,
        now,
      ],
      [
        'mdl-gemini-image',
        'prov-google',
        'gemini-3.1-flash-lite-image',
        'Gemini Image Studio',
        'Native image synthesis model for editorial visuals, product mockups, and creative direction.',
        JSON.stringify(['image']),
        15,
        0,
        0.03,
        0.03,
        8000,
        1024,
        1,
        now,
        now,
      ],
      [
        'mdl-openai-4o',
        'prov-openai',
        'gpt-4o',
        'GPT-4o',
        'OpenAI flagship omni-modal reasoning model for complex coding and structured synthesis.',
        JSON.stringify(['chat', 'writing', 'coding', 'vision']),
        4,
        2.0,
        2.5,
        10.0,
        128000,
        16384,
        2,
        now,
        now,
      ],
      [
        'mdl-openai-4o-mini',
        'prov-openai',
        'gpt-4o-mini',
        'GPT-4o Mini',
        'Cost-efficient OpenAI assistant for structured writing, summaries, and light engineering.',
        JSON.stringify(['chat', 'writing', 'coding', 'vision']),
        2,
        0.6,
        0.15,
        0.6,
        128000,
        16384,
        1,
        now,
        now,
      ],
    ];

    await db.transaction(async () => {
      for (const m of models) await insertModel.run(...m);
    });

  }

  // Ensure full Google Gemini model lineup exists on both fresh and pre-existing databases
  const isOpenRouterOnly = Boolean(
    await db.prepare("SELECT value FROM system_settings WHERE key = 'removeNonOpenRouterProvidersSyncV8'").get()
  );
  if (!isOpenRouterOnly) {
    const upsertGeminiModel = await db.prepare(`
    INSERT OR IGNORE INTO ai_models (
      id, provider_id, model_key, display_name, description, capabilities_json,
      credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
      provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
      min_plan_tier, is_active, created_at, updated_at
    ) VALUES (?, 'prov-google', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  await upsertGeminiModel.run(
    'mdl-gemini-neon',
    'gemini-4-neon',
    'Gemini 4 Neon',
    'Flagship Google Gemini reasoning and engineering model for complex coding, math, and analysis.',
    JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
    3,
    1.5,
    1.25,
    5.0,
    200000,
    16384,
    2,
    now,
    now
  );

  await upsertGeminiModel.run(
    'mdl-gemini-carbon',
    'gemini-4-carbon',
    'Gemini 4 Carbon',
    'Deep reasoning Google Gemini model built for architecture, security auditing, and hard debugging.',
    JSON.stringify(['chat', 'coding', 'reasoning']),
    5,
    2.0,
    2.5,
    10.0,
    200000,
    16384,
    2,
    now,
    now
  );

  await upsertGeminiModel.run(
    'mdl-gemini-nano-banana-21',
    'gemini-nano-banana-2.1',
    'Nano Banana 2.1 (1K–4K)',
    'High-resolution Gemini image generation & editing with 1K, 2K, and 4K output, ultra-wide ratios, and Web + Image Search grounding.',
    JSON.stringify(['image']),
    25,
    0,
    0.06,
    0.06,
    8000,
    1024,
    0,
    now,
    now
  );

  await upsertGeminiModel.run(
    'mdl-gemini-pro-image',
    'gemini-3-pro-image',
    'Gemini 3 Pro Image',
    'Pro-grade Gemini image synthesis and editing built for studio lighting, intricate typography, and 1K–4K detail.',
    JSON.stringify(['image']),
    30,
    0,
    0.08,
    0.08,
    8000,
    1024,
    0,
    now,
    now
  );

  await upsertGeminiModel.run(
    'mdl-gemini-video',
    'gemini-omni-1.2-flash',
    'Gemini Omni Video',
    'Multimodal text-to-video, image-to-video animation, and multi-turn video extension via Gemini Interactions API.',
    JSON.stringify(['video']),
    35,
    0,
    0.15,
    0.15,
    8000,
    1024,
    0,
    now,
    now
  );
  }

  // Ensure OpenRouter unified multi-provider gateway exists on both fresh and pre-existing databases
  await db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
    ) VALUES ('prov-openrouter', 'openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY', 1, 90000, 2, 120, ?)
  `).run(now);

  const upsertOpenRouterModel = await db.prepare(`
    INSERT OR IGNORE INTO ai_models (
      id, provider_id, model_key, display_name, description, capabilities_json,
      credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
      provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
      min_plan_tier, is_active, created_at, updated_at
    ) VALUES (?, 'prov-openrouter', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  const openRouterModels: Array<
    [string, string, string, string, string, number, number, number, number, number, number, number]
  > = [
    // --- 1. ChatGPT (OpenAI via OpenRouter) — 5 Latest Models ---
    [
      'mdl-or-gpt6-luna',
      'openai/gpt-6-luna',
      'GPT-6 Luna',
      'Ultra-fast next-gen OpenAI GPT-6 model for everyday chat, writing, coding, and vision via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      400,
      0.1,
      0.5,
      1050000,
      16384,
      0,
    ],
    [
      'mdl-or-gpt61-terra',
      'openai/gpt-6.1-terra',
      'GPT-6.1 Terra',
      'Balanced OpenAI GPT-6.1 model built for reliable coding, long-form writing, and multimodal tasks.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      3000,
      1.0,
      5.0,
      1050000,
      16384,
      1,
    ],
    [
      'mdl-or-gpt61-terra-pro',
      'openai/gpt-6.1-terra-pro',
      'GPT-6.1 Terra Pro',
      'Pro-tuned OpenAI GPT-6.1 model for fast production coding, technical writing, and vision via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      3000,
      1.0,
      5.0,
      1050000,
      16384,
      1,
    ],
    [
      'mdl-or-gpt62-sol',
      'openai/gpt-6.2-sol',
      'GPT-6.2 Sol',
      'High-speed frontier OpenAI GPT-6.2 model for complex software engineering and reasoning.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      6000,
      2.0,
      10.0,
      1050000,
      32768,
      2,
    ],
    [
      'mdl-or-gpt62-sol-pro',
      'openai/gpt-6.2-sol-pro',
      'GPT-6.2 Sol Pro',
      'Enhanced OpenAI GPT-6.2 Sol Pro for deep engineering, structured outputs, and reasoning via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      6000,
      2.0,
      10.0,
      1050000,
      32768,
      2,
    ],
    [
      'mdl-or-gpt62-astra',
      'openai/gpt-6.2-astra',
      'GPT-6.2 Astra',
      'Flagship OpenAI GPT-6.2 deep intelligence model for architecture, research, and precision code.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      18000,
      8.0,
      40.0,
      1050000,
      32768,
      2,
    ],
    [
      'mdl-or-gpt62-astra-pro',
      'openai/gpt-6.2-astra-pro',
      'GPT-6.2 Astra Pro',
      'Maximum-depth OpenAI GPT-6.2 Astra Pro for hardest research, systems design, and reasoning.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      24000,
      8.0,
      40.0,
      1050000,
      32768,
      2,
    ],

    // --- 2. Gemini (Google via OpenRouter) — 5 Latest Models ---
    [
      'mdl-or-gemini-31-flash-lite',
      'google/gemini-3.1-flash-lite-preview',
      'Gemini 3.1 Flash Lite',
      'Ultra-low-latency Google Gemini model via OpenRouter for fast drafts, chat, and high-volume tasks.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      800,
      0.25,
      1.5,
      1048576,
      16384,
      0,
    ],
    [
      'mdl-or-gemini-38-flash',
      'google/gemini-3.8-flash',
      'Gemini 3.8 Flash',
      'Fast multimodal Google Gemini 3.8 Flash via OpenRouter for crisp coding, writing, and analysis.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      2000,
      0.83,
      4.13,
      1048576,
      16384,
      0,
    ],
    [
      'mdl-or-gemini-4-hydrogen',
      'google/gemini-4-hydrogen',
      'Gemini 4 Hydrogen',
      'Versatile Google Gemini 4 model via OpenRouter for everyday chat, coding, vision, and long context.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      3000,
      1.5,
      7.5,
      1048576,
      16384,
      0,
    ],
    [
      'mdl-or-gemini-4-neon',
      'google/gemini-4-neon',
      'Gemini 4 Neon',
      'High-precision Google Gemini 4 reasoning and full-stack software engineering model via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      6000,
      3.0,
      15.0,
      1048576,
      32768,
      1,
    ],
    [
      'mdl-or-gemini-4-carbon',
      'google/gemini-4-carbon',
      'Gemini 4 Carbon',
      'Flagship Google Gemini 4 Carbon model via OpenRouter for deep reasoning and multi-document synthesis.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      10000,
      4.0,
      20.0,
      1048576,
      32768,
      3,
    ],
    [
      'mdl-or-gemini-4-argon',
      'google/gemini-4-argon',
      'Gemini 4 Argon',
      'High-precision Google Gemini 4 Argon model via OpenRouter for multi-file software architecture and complex analysis.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      10000,
      4.0,
      20.0,
      1048576,
      32768,
      3,
    ],

    // --- 3. Claude (Anthropic via OpenRouter) — 5 Latest Models ---
    [
      'mdl-or-claude-haiku',
      'anthropic/claude-haiku-5.5',
      'Claude Haiku 5.5',
      'Ultra-fast, lightweight Anthropic Claude 5.5 model for crisp writing, Q&A, and quick code edits.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      400,
      0.1,
      0.5,
      1000000,
      16384,
      0,
    ],
    [
      'mdl-or-claude-sonnet',
      'anthropic/claude-sonnet-5.5',
      'Claude Sonnet 5.5',
      'Anthropic editorial, architecture, and software engineering specialist via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      6000,
      2.0,
      10.0,
      1000000,
      16384,
      1,
    ],
    [
      'mdl-or-claude-opus',
      'anthropic/claude-opus-5.5',
      'Claude Opus 5.5',
      'Anthropic flagship intelligence for complex reasoning, research, and long-horizon coding.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      12000,
      4.0,
      20.0,
      1000000,
      16384,
      2,
    ],
    [
      'mdl-or-claude-fable',
      'anthropic/claude-fable-5.2',
      'Claude Fable 5.2',
      'Flagship Anthropic Claude Fable model for deep coding, editorial nuance, and complex reasoning.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      18000,
      8.0,
      40.0,
      1000000,
      16384,
      2,
    ],
    [
      'mdl-or-claude-mythos',
      'anthropic/claude-mythos-5.2',
      'Claude Mythos 5.2',
      'Frontier Anthropic Claude Mythos 5.2 deep intelligence model for research and precision engineering.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      18000,
      8.0,
      40.0,
      1000000,
      16384,
      2,
    ],

    // --- 4. Grok (xAI via OpenRouter) — 4 Latest Models ---
    [
      'mdl-or-grok-420',
      'x-ai/grok-4.20',
      'Grok 4.20',
      'Fast 2M-context xAI Grok model via OpenRouter for everyday chat, analysis, and coding.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision']),
      0,
      1800,
      1.25,
      2.5,
      2000000,
      16384,
      0,
    ],
    [
      'mdl-or-grok-420-multi',
      'x-ai/grok-4.20-multi-agent',
      'Grok 4.20 Multi-Agent',
      'Multi-agent xAI Grok 4.20 reasoning model with 2M context for complex research and planning.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      2400,
      1.25,
      2.5,
      2000000,
      16384,
      1,
    ],
    [
      'mdl-or-grok-43',
      'x-ai/grok-4.3',
      'Grok 4.3',
      'Balanced xAI Grok 4.3 model via OpenRouter for strong coding, math, and technical problem solving.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      2800,
      1.25,
      2.5,
      1000000,
      16384,
      1,
    ],
    [
      'mdl-or-grok-47',
      'x-ai/grok-4.7',
      'Grok 4.7',
      'Latest flagship xAI Grok 4.7 frontier reasoning and coding model via OpenRouter.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      0,
      4800,
      2.0,
      6.0,
      500000,
      32768,
      2,
    ],

    // --- Image Models via OpenRouter (OpenAI GPT Image + Google Gemini Nano Banana) ---
    [
      'mdl-or-nano-banana-2-lite',
      'google/gemini-3.1-flash-lite-image',
      'Nano Banana 2 Lite',
      'Fast Google Gemini 3.1 Flash Lite image generation & editing via OpenRouter.',
      JSON.stringify(['image']),
      15000,
      0,
      0.02,
      0.02,
      8000,
      1024,
      0,
    ],
    [
      'mdl-or-nano-banana-2',
      'google/gemini-3.1-flash-image',
      'Nano Banana 2',
      'High-speed 1K–4K Google Gemini 3.1 Flash image synthesis & editing via OpenRouter.',
      JSON.stringify(['image']),
      20000,
      0,
      0.04,
      0.04,
      8000,
      1024,
      1,
    ],
    [
      'mdl-or-nano-banana-21',
      'google/gemini-nano-banana-2.1',
      'Nano Banana 2.1',
      'High-resolution 1K–4K Gemini Nano Banana 2.1 image generation & editing via OpenRouter.',
      JSON.stringify(['image']),
      25000,
      0,
      0.06,
      0.06,
      8000,
      1024,
      1,
    ],
    [
      'mdl-or-nano-banana-3',
      'google/gemini-nano-banana-3',
      'Nano Banana 3',
      'Next-gen Google Gemini Nano Banana 3 studio image synthesis and visual editing via OpenRouter.',
      JSON.stringify(['image']),
      28000,
      0,
      0.06,
      0.06,
      8000,
      1024,
      2,
    ],
    [
      'mdl-or-nano-banana-pro',
      'google/gemini-3-pro-image',
      'Nano Banana Pro',
      'Studio-grade 1K–4K Google Gemini 3 Pro image synthesis & intricate typography via OpenRouter.',
      JSON.stringify(['image']),
      30000,
      0,
      0.08,
      0.08,
      8000,
      1024,
      2,
    ],
    [
      'mdl-or-gpt5-image',
      'openai/gpt-5-image',
      'GPT-5 Image',
      'OpenAI GPT-5 photorealistic image generation and editing via OpenRouter.',
      JSON.stringify(['image']),
      28000,
      0,
      0.08,
      0.08,
      8000,
      1024,
      1,
    ],
    [
      'mdl-or-gpt54-image-2',
      'openai/gpt-5.4-image-2',
      'GPT-5.4 Image 2',
      'Latest flagship OpenAI GPT-5.4 Image 2 studio generation and text rendering via OpenRouter.',
      JSON.stringify(['image']),
      35000,
      0,
      0.1,
      0.1,
      8000,
      1024,
      2,
    ],

    // --- Video Models via OpenRouter ---
    [
      'mdl-or-gemini-omni-11-video',
      'google/gemini-omni-1.1-flash',
      'Gemini Omni 1.1 Video',
      'Fast multimodal AI text-to-video & image-to-video generation via OpenRouter.',
      JSON.stringify(['video']),
      180000,
      0,
      0.25,
      0.25,
      32000,
      4096,
      1,
    ],
    [
      'mdl-or-gemini-omni-12-video',
      'google/gemini-omni-1.2-flash',
      'Gemini Omni 1.2 Video',
      'Latest flagship multimodal AI video generation, keyframe animation & extension via OpenRouter.',
      JSON.stringify(['video']),
      250000,
      0,
      0.35,
      0.35,
      32000,
      4096,
      2,
    ],
  ];

  for (const m of openRouterModels) {
    await upsertOpenRouterModel.run(...m, now, now);
  }

  // Strip provider name suffixes from existing model display names so only clean model names appear
  await db.prepare(
    "UPDATE ai_models SET display_name = TRIM(REPLACE(display_name, '(OpenRouter)', '')) WHERE display_name LIKE '%(OpenRouter)%'"
  ).run();
  await db.prepare(
    "UPDATE ai_models SET display_name = 'Auto Router' WHERE id = 'mdl-or-auto' AND display_name = 'OpenRouter Auto Router'"
  ).run();

  await db.prepare(
    "UPDATE ai_models SET display_name = 'Gemini Flash Image (Nano Banana Lite)', description = 'Fast general-purpose Gemini image generation and editing across standard aspect ratios.' WHERE id = 'mdl-gemini-image'"
  ).run();

  // One-time migration for the Multi-Provider Header Switcher (Free Model, ChatGPT, Gemini, Claude).
  // Runs once so any subsequent Admin Panel toggles remain preserved across restarts.
  const lineupMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'providerSwitcherLineupV1'")
    .get() as { value: string } | undefined;

  if (!lineupMigrated) {
    await db.prepare("UPDATE ai_providers SET is_active = 1 WHERE slug IN ('openrouter', 'google')").run();
    await db.prepare("UPDATE ai_providers SET is_active = 0 WHERE slug NOT IN ('openrouter', 'google')").run();
    await db.prepare('UPDATE ai_models SET is_active = 0').run();

    const freeOpenRouterIds = [
      'mdl-or-free-router',
      'mdl-or-gemma-4-31b',
      'mdl-or-gemma-4-26b',
      'mdl-or-nemotron-ultra',
      'mdl-or-nemotron-super-vl',
      'mdl-or-nemotron-lightning',
    ];
    for (const id of freeOpenRouterIds) {
      await db.prepare(
        'UPDATE ai_models SET min_plan_tier = 0, credit_cost_base = 0, credit_cost_per_1k_tokens = 0, is_active = 1 WHERE id = ?'
      ).run(id);
    }

    // Activate ChatGPT, Gemini, and Claude chat families so switching provider in the top bar
    // populates that provider's models cleanly in the composer model switcher.
    const familyModelTiers: Array<[string, number]> = [
      ['mdl-or-gpt4o-mini', 0],
      ['mdl-or-gpt4o', 1],
      ['mdl-or-gpt5-sol', 2],
      ['mdl-or-gpt5-luna', 2],
      ['mdl-gemini-hydrogen', 0],
      ['mdl-gemini-flash-lite', 0],
      ['mdl-gemini-neon', 2],
      ['mdl-gemini-carbon', 2],
      ['mdl-or-claude-haiku', 1],
      ['mdl-or-claude-sonnet', 2],
      ['mdl-or-claude-opus', 2],
    ];
    for (const [id, tier] of familyModelTiers) {
      await db.prepare('UPDATE ai_models SET min_plan_tier = ?, is_active = 1 WHERE id = ?').run(tier, id);
    }

    const freeAllowedModels = JSON.stringify([
      ...freeOpenRouterIds,
      'mdl-or-gpt4o-mini',
      'mdl-gemini-hydrogen',
      'mdl-gemini-flash-lite',
    ]);
    const starterAllowedModels = JSON.stringify([
      ...freeOpenRouterIds,
      'mdl-or-gpt4o-mini',
      'mdl-or-gpt4o',
      'mdl-gemini-hydrogen',
      'mdl-gemini-flash-lite',
      'mdl-or-claude-haiku',
    ]);
    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, features_json = ? WHERE id = 'plan-free'"
    ).run(
      freeAllowedModels,
      JSON.stringify([
        '250 monthly workspace credits',
        'OpenRouter Free Models suite for chat, writing & coding',
        'Fast entry models across ChatGPT & Gemini',
      ])
    );
    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, features_json = ? WHERE id = 'plan-starter'"
    ).run(
      starterAllowedModels,
      JSON.stringify([
        '2,500 monthly workspace credits',
        'All Free Models plus GPT-4o, Gemini & Claude Haiku',
        '10 MB file assistant uploads',
      ])
    );

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('providerSwitcherLineupV1', 'true', now);
  }

  // One-time migration to 1M-scale credits, latest ChatGPT/Claude/Gemini models, and lower package pricing
  const pricing1MMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'pricing1MSegmentV1'")
    .get() as { value: string } | undefined;

  if (!pricing1MMigrated) {
    await db.prepare("UPDATE ai_providers SET is_active = 1 WHERE slug IN ('openrouter', 'google')").run();
    await db.prepare("UPDATE ai_providers SET is_active = 0 WHERE slug NOT IN ('openrouter', 'google')").run();

    const freeOpenRouterIds = [
      'mdl-or-free-router',
      'mdl-or-gemma-4-31b',
      'mdl-or-gemma-4-26b',
      'mdl-or-nemotron-ultra',
      'mdl-or-nemotron-super-vl',
      'mdl-or-nemotron-lightning',
    ];
    for (const id of freeOpenRouterIds) {
      await db.prepare(
        'UPDATE ai_models SET min_plan_tier = 0, credit_cost_base = 0, credit_cost_per_1k_tokens = 0, is_active = 1, updated_at = ? WHERE id = ?'
      ).run(now, id);
    }

    // Retire superseded GPT-5.6 placeholders in favor of the active GPT-6 lineup
    await db.prepare(
      "UPDATE ai_models SET is_active = 0, updated_at = ? WHERE id IN ('mdl-or-gpt5-sol', 'mdl-or-gpt5-luna')"
    ).run(now);

    // Calibrate latest models to 1M-scale credit rates (~50%-70% gross profit margin)
    const modelCalibration: Array<[string, number, number, number]> = [
      ['mdl-or-gpt6-luna', 0, 400, 0],
      ['mdl-or-gpt4o-mini', 0, 500, 0],
      ['mdl-gemini-flash-lite', 0, 300, 0],
      ['mdl-gemini-hydrogen', 0, 3000, 0],
      ['mdl-or-claude-haiku', 0, 2500, 0],
      ['mdl-or-gpt61-terra', 0, 3000, 1],
      ['mdl-or-gpt4o', 0, 6500, 1],
      ['mdl-or-nano-banana-21', 25000, 0, 1],
      ['mdl-or-gpt62-sol', 0, 6000, 2],
      ['mdl-or-gpt62-astra', 0, 18000, 2],
      ['mdl-or-claude-sonnet', 0, 7500, 2],
      ['mdl-or-claude-opus', 0, 20000, 2],
      ['mdl-or-claude-fable', 0, 18000, 2],
      ['mdl-gemini-neon', 0, 6000, 2],
      ['mdl-gemini-carbon', 0, 16000, 2],
      ['mdl-gemini-pro-image', 30000, 0, 2],
      ['mdl-gemini-video', 250000, 0, 2],
    ];
    for (const [id, baseCost, per1kCost, tier] of modelCalibration) {
      await db.prepare(
        'UPDATE ai_models SET credit_cost_base = ?, credit_cost_per_1k_tokens = ?, min_plan_tier = ?, is_active = 1, updated_at = ? WHERE id = ?'
      ).run(baseCost, per1kCost, tier, now, id);
    }

    const freeAllowedModels = JSON.stringify([
      ...freeOpenRouterIds,
      'mdl-or-gpt6-luna',
      'mdl-or-gpt4o-mini',
      'mdl-gemini-hydrogen',
      'mdl-gemini-flash-lite',
      'mdl-or-claude-haiku',
    ]);
    const starterAllowedModels = JSON.stringify([
      ...freeOpenRouterIds,
      'mdl-or-gpt6-luna',
      'mdl-or-gpt61-terra',
      'mdl-or-gpt4o-mini',
      'mdl-or-gpt4o',
      'mdl-gemini-hydrogen',
      'mdl-gemini-flash-lite',
      'mdl-or-claude-haiku',
      'mdl-or-nano-banana-21',
    ]);

    const updatePlanStmt = await db.prepare(`
      UPDATE subscription_plans
      SET monthly_price_usd = ?, yearly_price_usd = ?, monthly_credits = ?,
          daily_request_limit = ?, allowed_model_ids_json = ?, features_json = ?, updated_at = ?
      WHERE id = ?
    `);

    await updatePlanStmt.run(
      0,
      0,
      250000,
      30,
      freeAllowedModels,
      JSON.stringify([
        '250,000 monthly workspace credits',
        '30 daily AI requests',
        'OpenRouter Free Models, GPT-6 Luna & Gemini 4 Hydrogen',
        'AI Chat, Writing & Coding modes',
      ]),
      now,
      'plan-free'
    );
    await updatePlanStmt.run(
      9,
      86,
      2000000,
      150,
      starterAllowedModels,
      JSON.stringify([
        '2,000,000 (2M) monthly credits',
        '150 daily AI requests',
        'GPT-6.1 Terra, GPT-4o, Claude Haiku & Nano Banana 2.1',
        '10 MB file assistant uploads',
      ]),
      now,
      'plan-starter'
    );
    await updatePlanStmt.run(
      29,
      278,
      10000000,
      500,
      JSON.stringify(['*']),
      JSON.stringify([
        '10,000,000 (10M) monthly credits',
        '500 daily AI requests',
        'All Frontier Models: GPT-6.2 Astra, Claude Fable 5.2 & Gemini 4',
        'Priority Image (up to 4K) & Video Generation Studios',
      ]),
      now,
      'plan-pro'
    );
    await updatePlanStmt.run(
      79,
      758,
      30000000,
      2000,
      JSON.stringify(['*']),
      JSON.stringify([
        '30,000,000 (30M) monthly credits',
        '2,000 daily AI requests',
        'Unrestricted ChatGPT, Claude, Gemini & Media Studio suite',
        '50 MB document analysis & priority support',
      ]),
      now,
      'plan-business'
    );

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('defaultFreeCredits', '250000', now);

    await db.prepare(
      "UPDATE users SET credits_balance = 250000, updated_at = ? WHERE plan_id = 'plan-free' AND credits_balance <= 250"
    ).run(now);

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('pricing1MSegmentV1', 'true', now);
  }

  // One-time migration to OpenRouter-only gateway (disable Google Gemini & other direct providers)
  const openrouterOnlyMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterOnlyProvidersV1'")
    .get() as { value: string } | undefined;

  if (!openrouterOnlyMigrated) {
    await db.prepare(
      "UPDATE ai_providers SET is_active = CASE WHEN slug = 'openrouter' THEN 1 ELSE 0 END, updated_at = ?"
    ).run(now);
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('openrouterOnlyProvidersV1', 'true', now);
  }

  // Ensure core API providers exist (OpenRouter, FreeModel, Google Gemini, OpenAI, Anthropic)
  if (!isOpenRouterOnly) {
  const hasDirectGeminiKey = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));
  const hasDirectOpenAiKey = Boolean(resolveProviderApiKey('OPENAI_API_KEY'));
  const hasDirectAnthropicKey = Boolean(resolveProviderApiKey('ANTHROPIC_API_KEY'));
  await db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
    ) VALUES ('prov-freemodel', 'freemodel', 'FreeModel (freemodel.in)', 'https://freemodel.in/v1', 'FREEMODEL_API_KEY', 1, 90000, 2, 120, ?)
  `).run(now);
  await db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
    ) VALUES ('prov-google', 'google', 'Google Gemini', 'https://generativelanguage.googleapis.com', 'GEMINI_API_KEY', ?, 60000, 2, 120, ?)
  `).run(hasDirectGeminiKey ? 1 : 0, now);
  await db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
    ) VALUES ('prov-openai', 'openai', 'OpenAI', 'https://api.openai.com/v1', 'OPENAI_API_KEY', ?, 60000, 2, 90, ?)
  `).run(hasDirectOpenAiKey ? 1 : 0, now);
  await db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, slug, name, base_url, env_key_name, is_active, timeout_ms, max_retries, rate_limit_rpm, updated_at
    ) VALUES ('prov-anthropic', 'anthropic', 'Anthropic (Claude)', 'https://api.anthropic.com/v1', 'ANTHROPIC_API_KEY', ?, 90000, 2, 60, ?)
  `).run(hasDirectAnthropicKey ? 1 : 0, now);
  const legacyProviderCleanupDone = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'legacyProviderCleanupV1'")
    .get() as { value: string } | undefined;
  if (!legacyProviderCleanupDone) {
    await db.prepare(
      "DELETE FROM ai_providers WHERE slug NOT IN ('openrouter', 'freemodel', 'google', 'openai', 'anthropic')"
    ).run();
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('legacyProviderCleanupV1', 'true', now);
  }
  const directProvidersSeededV2 = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'directMultiProviderReadyV1'")
    .get() as { value: string } | undefined;
  if (!directProvidersSeededV2) {
    if (hasDirectGeminiKey) {
      await db.prepare("UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE slug = 'google'").run(now);
    }
    if (hasDirectOpenAiKey) {
      await db.prepare("UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE slug = 'openai'").run(now);
    }
    if (hasDirectAnthropicKey) {
      await db.prepare("UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE slug = 'anthropic'").run(now);
    }
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('directMultiProviderReadyV1', 'true', now);
  }

  // Ensure direct Anthropic (Claude) & OpenAI reasoning models exist in catalog so direct env keys work immediately
  const upsertDirectModel = await db.prepare(`
    INSERT OR IGNORE INTO ai_models (
      id, provider_id, model_key, display_name, description, capabilities_json,
      credit_cost_base, credit_cost_per_1k_tokens, provider_input_cost_per_1m,
      provider_output_cost_per_1m, max_input_tokens, max_output_tokens,
      min_plan_tier, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const directProviderModels = [
    [
      'mdl-openai-o4-mini',
      'prov-openai',
      'o4-mini',
      'OpenAI o4-mini',
      'Fast OpenAI reasoning model for math, coding, and multi-step analysis via official OpenAI API.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      3,
      1.2,
      1.1,
      4.4,
      200000,
      16384,
      1,
      now,
      now,
    ],
    [
      'mdl-openai-o3',
      'prov-openai',
      'o3',
      'OpenAI o3',
      'Flagship OpenAI deep reasoning model for hard math, science, and engineering via official OpenAI API.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      6,
      2.5,
      2.0,
      8.0,
      200000,
      32768,
      2,
      now,
      now,
    ],
    [
      'mdl-anthropic-sonnet-4-6',
      'prov-anthropic',
      'claude-sonnet-4-6',
      'Claude Sonnet 4.6',
      'Official Anthropic Claude Sonnet with Extended Thinking, native PDFs, and web search.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      4,
      2.0,
      3.0,
      15.0,
      200000,
      16384,
      1,
      now,
      now,
    ],
    [
      'mdl-anthropic-opus-4-6',
      'prov-anthropic',
      'claude-opus-4-6',
      'Claude Opus 4.6',
      'Flagship Anthropic Claude Opus with Extended Thinking for deep coding and architecture.',
      JSON.stringify(['chat', 'writing', 'coding', 'vision', 'reasoning']),
      8,
      4.0,
      15.0,
      75.0,
      200000,
      32768,
      2,
      now,
      now,
    ],
  ];
  await db.transaction(async () => {
    for (const m of directProviderModels) await upsertDirectModel.run(...m);
  });

  }

  // One-time migration: Route all chat families (ChatGPT, Gemini, Claude, Grok) cleanly via OpenRouter and remove Free Model suite
  const fourFamiliesMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterFourFamiliesV1'")
    .get() as { value: string } | undefined;

  if (!fourFamiliesMigrated) {
    await db.prepare(
      "UPDATE ai_providers SET is_active = CASE WHEN slug = 'openrouter' THEN 1 ELSE 0 END, updated_at = ?"
    ).run(now);

    // Remove legacy Free Model suite, superseded OpenRouter chat models, and duplicate direct-provider chat models
    const removedModelIds = [
      'mdl-or-free-router',
      'mdl-or-gemma-4-31b',
      'mdl-or-gemma-4-26b',
      'mdl-or-nemotron-ultra',
      'mdl-or-nemotron-super-vl',
      'mdl-or-nemotron-lightning',
      'mdl-or-auto',
      'mdl-or-deepseek-pro',
      'mdl-or-llama-33',
      'mdl-or-gpt5-sol',
      'mdl-or-gpt5-luna',
      'mdl-or-gpt4o',
      'mdl-or-gpt4o-mini',
      'mdl-gemini-hydrogen',
      'mdl-gemini-flash-lite',
      'mdl-gemini-neon',
      'mdl-gemini-carbon',
      'mdl-openai-4o',
      'mdl-openai-4o-mini',
    ];
    const deleteModelStmt = await db.prepare('DELETE FROM ai_models WHERE id = ?');
    for (const id of removedModelIds) {
      await deleteModelStmt.run(id);
    }

    // Ensure all 19 latest OpenRouter chat models across ChatGPT, Gemini, Claude & Grok are active & calibrated
    const latestCalibration: Array<[string, number, number, number]> = [
      // ChatGPT (5)
      ['mdl-or-gpt6-luna', 0, 400, 0],
      ['mdl-or-gpt61-terra', 0, 3000, 1],
      ['mdl-or-gpt62-sol', 0, 6000, 2],
      ['mdl-or-gpt62-astra', 0, 18000, 2],
      ['mdl-or-gpt62-astra-pro', 0, 24000, 2],
      // Gemini (5)
      ['mdl-or-gemini-31-flash-lite', 0, 800, 0],
      ['mdl-or-gemini-38-flash', 0, 2000, 0],
      ['mdl-or-gemini-4-hydrogen', 0, 3000, 0],
      ['mdl-or-gemini-4-neon', 0, 6000, 1],
      ['mdl-or-gemini-4-carbon', 0, 10000, 2],
      // Claude (5)
      ['mdl-or-claude-haiku', 0, 400, 0],
      ['mdl-or-claude-sonnet', 0, 6000, 1],
      ['mdl-or-claude-opus', 0, 12000, 2],
      ['mdl-or-claude-fable', 0, 18000, 2],
      ['mdl-or-claude-mythos', 0, 18000, 2],
      // Grok (4)
      ['mdl-or-grok-420', 0, 1800, 0],
      ['mdl-or-grok-420-multi', 0, 2400, 1],
      ['mdl-or-grok-43', 0, 2800, 1],
      ['mdl-or-grok-47', 0, 4800, 2],
    ];
    for (const [id, baseCost, per1kCost, tier] of latestCalibration) {
      await db.prepare(
        'UPDATE ai_models SET credit_cost_base = ?, credit_cost_per_1k_tokens = ?, min_plan_tier = ?, is_active = 1, updated_at = ? WHERE id = ?'
      ).run(baseCost, per1kCost, tier, now, id);
    }

    // Enable all 4 provider families (ChatGPT, Gemini, Claude, Grok)
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run(
      'providerFamilyVisibility',
      JSON.stringify({ chatgpt: true, gemini: true, claude: true, grok: true }),
      now
    );

    const freeAllowed = JSON.stringify([
      'mdl-or-gpt6-luna',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-claude-haiku',
      'mdl-or-grok-420',
    ]);
    const starterAllowed = JSON.stringify([
      'mdl-or-gpt6-luna',
      'mdl-or-gpt61-terra',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-gemini-4-neon',
      'mdl-or-claude-haiku',
      'mdl-or-claude-sonnet',
      'mdl-or-grok-420',
      'mdl-or-grok-420-multi',
      'mdl-or-grok-43',
      'mdl-or-nano-banana-21',
    ]);

    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, features_json = ?, updated_at = ? WHERE id = 'plan-free'"
    ).run(
      freeAllowed,
      JSON.stringify([
        '250,000 monthly workspace credits',
        '30 daily AI requests',
        'GPT-6 Luna, Gemini 4 Hydrogen, Claude Haiku 5.5 & Grok 4.20',
        'AI Chat, Writing & Coding modes',
      ]),
      now
    );
    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, features_json = ?, updated_at = ? WHERE id = 'plan-starter'"
    ).run(
      starterAllowed,
      JSON.stringify([
        '2,000,000 (2M) monthly credits',
        '150 daily AI requests',
        'GPT-6.1 Terra, Gemini 4 Neon, Claude Sonnet 5.5 & Grok 4.3',
        '10 MB file assistant uploads & Nano Banana 2.1',
      ]),
      now
    );
    await db.prepare(
      "UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = 'plan-pro'"
    ).run(
      JSON.stringify([
        '10,000,000 (10M) monthly credits',
        '500 daily AI requests',
        'All Frontier Models: GPT-6.2 Astra Pro, Gemini 4 Carbon, Claude Mythos 5.2 & Grok 4.7',
        'Priority Image (up to 4K) & Video Generation Studios',
      ]),
      now
    );
    await db.prepare(
      "UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = 'plan-business'"
    ).run(
      JSON.stringify([
        '30,000,000 (30M) monthly credits',
        '2,000 daily AI requests',
        'Unrestricted ChatGPT, Gemini, Claude, Grok & Media Studio suite',
        '50 MB document analysis & priority support',
      ]),
      now
    );

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('defaultNewUserModelId', 'mdl-or-gpt6-luna', now);

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('openrouterFourFamiliesV1', 'true', now);
  }

  // One-time migration: Separate Image Models (GPT Image + Gemini Nano Banana) and Video Models (Gemini Omni) cleanly via OpenRouter
  const separateImageVideoMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterSeparateImageVideoV1'")
    .get() as { value: string } | undefined;

  if (!separateImageVideoMigrated) {
    // Remove obsolete OpenRouter slug & duplicate direct-Google image/video entries
    const legacyMediaIds = [
      'mdl-or-gpt5-image-mini',
      'mdl-gemini-image',
      'mdl-gemini-nano-banana-21',
      'mdl-gemini-pro-image',
      'mdl-gemini-video',
    ];
    const delMediaStmt = await db.prepare('DELETE FROM ai_models WHERE id = ?');
    for (const id of legacyMediaIds) {
      await delMediaStmt.run(id);
    }

    // Activate & calibrate all 6 OpenRouter Image Models + 2 OpenRouter Video Models
    const mediaCalibration: Array<[string, number, number, number]> = [
      // Image Models (6: 4 Gemini Nano Banana + 2 OpenAI GPT Image)
      ['mdl-or-nano-banana-2-lite', 15000, 0, 0],
      ['mdl-or-nano-banana-2', 20000, 0, 1],
      ['mdl-or-nano-banana-21', 25000, 0, 1],
      ['mdl-or-gpt5-image', 28000, 0, 1],
      ['mdl-or-nano-banana-pro', 30000, 0, 2],
      ['mdl-or-gpt54-image-2', 35000, 0, 2],
      // Video Models (2: Gemini Omni 1.1 & 1.2 via OpenRouter)
      ['mdl-or-gemini-omni-11-video', 180000, 0, 1],
      ['mdl-or-gemini-omni-12-video', 250000, 0, 2],
    ];
    for (const [id, baseCost, per1kCost, tier] of mediaCalibration) {
      await db.prepare(
        'UPDATE ai_models SET credit_cost_base = ?, credit_cost_per_1k_tokens = ?, min_plan_tier = ?, is_active = 1, updated_at = ? WHERE id = ?'
      ).run(baseCost, per1kCost, tier, now, id);
    }

    // Update Free & Starter plan allowed models so Image & Video Studios work cleanly per tier
    const freeAllowedV2 = JSON.stringify([
      'mdl-or-gpt6-luna',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-claude-haiku',
      'mdl-or-grok-420',
      'mdl-or-nano-banana-2-lite',
    ]);
    const starterAllowedV2 = JSON.stringify([
      'mdl-or-gpt6-luna',
      'mdl-or-gpt61-terra',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-gemini-4-neon',
      'mdl-or-claude-haiku',
      'mdl-or-claude-sonnet',
      'mdl-or-grok-420',
      'mdl-or-grok-420-multi',
      'mdl-or-grok-43',
      'mdl-or-nano-banana-2-lite',
      'mdl-or-nano-banana-2',
      'mdl-or-nano-banana-21',
      'mdl-or-gpt5-image',
      'mdl-or-gemini-omni-11-video',
    ]);
    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, updated_at = ? WHERE id = 'plan-free'"
    ).run(freeAllowedV2, now);
    await db.prepare(
      "UPDATE subscription_plans SET allowed_model_ids_json = ?, updated_at = ? WHERE id = 'plan-starter'"
    ).run(starterAllowedV2, now);

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('openrouterSeparateImageVideoV1', 'true', now);
  }

  // One-time migration: Direct OpenRouter USD pass-through credit pools ($1.00 = 10,000 credits) + 60% profit margin
  const passthroughMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterPassthroughPricingV1'")
    .get() as { value: string } | undefined;

  if (!passthroughMigrated) {
    // Sync exact live OpenRouter USD input/output pricing per 1M tokens
    await db.prepare(
      "UPDATE ai_models SET provider_input_cost_per_1m = 0.825, provider_output_cost_per_1m = 4.125, updated_at = ? WHERE id = 'mdl-or-gemini-38-flash'"
    ).run(now);

    // Default 60% gross profit margin (2.5x retail multiplier over OpenRouter USD cost; user pays $1 -> 10,000 credits)
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING'
    ).run('openrouterProfitMarginPercent', String(DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT), now);

    // Align subscription plan monthly credits 1-to-1 with USD ($1.00 = 10,000 retail credits)
    const updatePlanCredits = await db.prepare(
      'UPDATE subscription_plans SET monthly_credits = ?, features_json = ?, updated_at = ? WHERE id = ?'
    );
    await updatePlanCredits.run(
      2500,
      JSON.stringify([
        '2,500 monthly credits (OpenRouter direct metering)',
        '30 daily AI requests',
        'GPT-6 Luna, Gemini 4 Hydrogen, Claude Haiku 5.5 & Grok 4.20',
        'AI Chat, Writing & Coding modes',
      ]),
      now,
      'plan-free'
    );
    await updatePlanCredits.run(
      90000,
      JSON.stringify([
        '90,000 monthly credits ($9 direct OpenRouter balance)',
        '150 daily AI requests',
        'GPT-6.1 Terra, Gemini 4 Neon, Claude Sonnet 5.5 & Grok 4.3',
        '10 MB file assistant uploads & Image Studio',
      ]),
      now,
      'plan-starter'
    );
    await updatePlanCredits.run(
      290000,
      JSON.stringify([
        '290,000 monthly credits ($29 direct OpenRouter balance)',
        '500 daily AI requests',
        'All Frontier Models: GPT-6.2 Astra Pro, Gemini 4 Carbon, Claude Mythos 5.2 & Grok 4.7',
        'Priority Image (up to 4K) & Video Generation Studios',
      ]),
      now,
      'plan-pro'
    );
    await updatePlanCredits.run(
      790000,
      JSON.stringify([
        '790,000 monthly credits ($79 direct OpenRouter balance)',
        '2,000 daily AI requests',
        'Unrestricted ChatGPT, Gemini, Claude, Grok & Media Studio suite',
        '50 MB document analysis & priority support',
      ]),
      now,
      'plan-business'
    );

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('defaultFreeCredits', '2500', now);

    await db.prepare(
      "UPDATE users SET credits_balance = 2500, updated_at = ? WHERE plan_id = 'plan-free' AND credits_balance >= 200000"
    ).run(now);

    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('openrouterPassthroughPricingV1', 'true', now);
  }

  // One-time migration: BD-friendly $0/$3/$8/$20 packages (100K/1.5M/4M/10M credits @ 500,000 cr = $1.00)
  // + strict Tier 3 Business-only lock on $12-$24/1M flagship chat & premium media models
  const costOptPackagesMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterCostOptPackagesV1'")
    .get() as { value: string } | undefined;

  if (!costOptPackagesMigrated) {
    const tier0Models = [
      'mdl-or-gpt6-luna',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-claude-haiku',
      'mdl-or-grok-420',
      'mdl-or-nano-banana-2-lite',
    ];
    const tier1Models = [
      'mdl-or-gpt61-terra',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-grok-420-multi',
      'mdl-or-grok-43',
      'mdl-or-grok-420-multi',
      'mdl-or-nano-banana-2',
      'mdl-or-nano-banana-21',
    ];
    const tier2Models = [
      'mdl-or-gpt62-sol',
      'mdl-or-gemini-4-neon',
      'mdl-or-claude-sonnet',
      'mdl-or-grok-47',
      'mdl-or-gpt5-image',
      'mdl-or-gemini-omni-11-video',
    ];
    const tier3BusinessOnlyModels = [
      'mdl-or-gpt62-astra',
      'mdl-or-gpt62-astra-pro',
      'mdl-or-gemini-4-carbon',
      'mdl-or-claude-opus',
      'mdl-or-claude-fable',
      'mdl-or-claude-mythos',
      'mdl-or-nano-banana-pro',
      'mdl-or-gpt54-image-2',
      'mdl-or-gemini-omni-12-video',
    ];

    const setModelTier = await db.prepare(
      'UPDATE ai_models SET min_plan_tier = ?, updated_at = ? WHERE id = ?'
    );
    await db.transaction(async () => {
      for (const id of tier0Models) await setModelTier.run(0, now, id);
      for (const id of tier1Models) await setModelTier.run(1, now, id);
      for (const id of tier2Models) await setModelTier.run(2, now, id);
      for (const id of tier3BusinessOnlyModels) await setModelTier.run(3, now, id);
    });

    const updatePlanFull = db.prepare(`
      UPDATE subscription_plans
      SET monthly_price_usd = ?,
          yearly_price_usd = ?,
          monthly_credits = ?,
          max_output_tokens = ?,
          daily_request_limit = ?,
          allowed_model_ids_json = ?,
          features_json = ?,
          updated_at = ?
      WHERE id = ?
    `);

    const freeAllowlist = JSON.stringify(tier0Models);
    const starterAllowlist = JSON.stringify([...tier0Models, ...tier1Models]);
    const proAllowlist = JSON.stringify([...tier0Models, ...tier1Models, ...tier2Models]);
    const businessAllowlist = JSON.stringify(['*']);

    await db.transaction(async () => {
      await updatePlanFull.run(
        0,
        0,
        100_000,
        1024,
        30,
        freeAllowlist,
        JSON.stringify([
          '100,000 monthly credits (Smart Auto-Saver)',
          '30 daily AI requests · up to 1,024 output tokens',
          'GPT-6 Luna, Gemini 3.1 Flash Lite, Claude Haiku 5.5 & Grok 4.20',
          'AI Chat, Writing, Coding & Nano Banana 2 Lite',
        ]),
        now,
        'plan-free'
      );

      await updatePlanFull.run(
        3,
        29,
        1_500_000,
        1536,
        150,
        starterAllowlist,
        JSON.stringify([
          '1,500,000 (1.5M) monthly credits',
          '150 daily AI requests · up to 1,536 output tokens',
          'Medium models: GPT-6.1 Terra, Gemini 4 Hydrogen, Gemini 3.8 Flash & Grok 4.3',
          'Image Studio (Nano Banana 2 & 2.1) + 10 MB file assistant',
        ]),
        now,
        'plan-starter'
      );

      await updatePlanFull.run(
        8,
        77,
        4_000_000,
        3072,
        500,
        proAllowlist,
        JSON.stringify([
          '4,000,000 (4M) monthly credits',
          '500 daily AI requests · up to 3,072 output tokens',
          'Pro models: GPT-6.2 Sol, Gemini 4 Neon, Claude Sonnet 5.5 & Grok 4.7',
          'GPT-5 Image & Gemini Omni 1.1 Video Studio + 25 MB uploads',
        ]),
        now,
        'plan-pro'
      );

      await updatePlanFull.run(
        20,
        192,
        10_000_000,
        8192,
        2000,
        businessAllowlist,
        JSON.stringify([
          '10,000,000 (10M) monthly credits',
          '2,000 daily AI requests · extended output limits',
          'ALL Ultra-Flagship Models: GPT-6.2 Astra Pro, Gemini 4 Carbon, Claude Opus/Fable/Mythos',
          'Full 4K Image Pro, GPT-5.4 Image 2 & Omni 1.2 Video + 50 MB uploads',
        ]),
        now,
        'plan-business'
      );

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('defaultFreeCredits', '100000', now);

      // Migrate legacy 10k/$1 balances cleanly to the new 500k/$1 scale
      await db.prepare(
        "UPDATE users SET credits_balance = 100000, updated_at = ? WHERE plan_id = 'plan-free' AND credits_balance > 0 AND credits_balance <= 2500"
      ).run(now);
      await db.prepare(
        "UPDATE users SET credits_balance = 1500000, updated_at = ? WHERE plan_id = 'plan-starter' AND credits_balance > 0 AND credits_balance <= 90000"
      ).run(now);
      await db.prepare(
        "UPDATE users SET credits_balance = 4000000, updated_at = ? WHERE plan_id = 'plan-pro' AND credits_balance > 0 AND credits_balance <= 290000"
      ).run(now);
      await db.prepare(
        "UPDATE users SET credits_balance = 10000000, updated_at = ? WHERE plan_id = 'plan-business' AND credits_balance > 0 AND credits_balance <= 790000"
      ).run(now);

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('openrouterCostOptPackagesV1', 'true', now);
    });

  }

  // One-time migration: Align image model fallback unit USD costs with live OpenRouter per-image pricing
  // so 1.5x media billing never under-reserves credits on 1K/2K/4K generations
  const imageCostSynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'imageFallbackCostSyncV1'")
    .get() as { value: string } | undefined;

  if (!imageCostSynced) {
    const updateImgCost = await db.prepare(
      'UPDATE ai_models SET provider_input_cost_per_1m = ?, provider_output_cost_per_1m = ?, updated_at = ? WHERE id = ?'
    );
    await db.transaction(async () => {
      await updateImgCost.run(0.04, 0.04, now, 'mdl-or-nano-banana-2-lite'); // ~$0.039/1K
      await updateImgCost.run(0.07, 0.07, now, 'mdl-or-nano-banana-2'); // ~$0.067/1K
      await updateImgCost.run(0.04, 0.04, now, 'mdl-or-nano-banana-21'); // ~$0.039/1K
      await updateImgCost.run(0.05, 0.05, now, 'mdl-or-gpt5-image'); // ~$0.042/medium
      await updateImgCost.run(0.14, 0.14, now, 'mdl-or-nano-banana-pro'); // ~$0.134/1K (4K scaled 1.8x)
      await updateImgCost.run(0.04, 0.04, now, 'mdl-or-gpt54-image-2'); // ~$0.032/medium
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('imageFallbackCostSyncV1', 'true', now);
    });

  }

  // One-time migration: Budget-friendly high-value packages with progressive volume bonuses (+20% / +33% / +50%)
  const valuePackagesV2 = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterValuePackagesV2'")
    .get() as { value: string } | undefined;

  if (!valuePackagesV2) {
    const updatePlanValue = await db.prepare(`
      UPDATE subscription_plans
      SET target_audience = ?,
          monthly_price_usd = ?,
          yearly_price_usd = ?,
          monthly_credits = ?,
          max_output_tokens = ?,
          max_file_size_mb = ?,
          daily_request_limit = ?,
          features_json = ?,
          updated_at = ?
      WHERE id = ?
    `);

    await db.transaction(async () => {
      await updatePlanValue.run(
        'For students & everyday AI exploration',
        0,
        0,
        150_000,
        2048,
        5,
        30,
        JSON.stringify([
          '150,000 monthly credits (Smart Auto-Saver)',
          '30 daily AI requests · up to 2,048 output tokens',
          'GPT-6 Luna, Gemini 3.1 Flash Lite, Claude Haiku 5.5 & Grok 4.20',
          'Chat, Writing, Coding & Nano Banana 2 Lite images',
        ]),
        now,
        'plan-free'
      );

      await updatePlanValue.run(
        'Best budget pack for creators & daily builders',
        2.5,
        24,
        1_500_000,
        4096,
        15,
        200,
        JSON.stringify([
          '1,500,000 (1.5M) monthly credits (+20% bonus value)',
          '200 daily AI requests · up to 4,096 output tokens',
          'GPT-6.1 Terra, Gemini 3.8 Flash, Gemini 4 Hydrogen & Grok 4.3',
          'Image Studio (Nano Banana 2 & 2.1) + 15 MB uploads',
        ]),
        now,
        'plan-starter'
      );

      await updatePlanValue.run(
        'Most popular for engineers & power creators',
        7.5,
        72,
        5_000_000,
        8192,
        30,
        600,
        JSON.stringify([
          '5,000,000 (5M) monthly credits (+33% bonus value)',
          '600 daily AI requests · up to 8,192 output tokens',
          'GPT-6.2 Sol, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
          'GPT-5 Image & Gemini Omni 1.1 Video Studio + 30 MB uploads',
        ]),
        now,
        'plan-pro'
      );

      await updatePlanValue.run(
        'Unrestricted frontier AI for teams & heavy work',
        18,
        172,
        13_500_000,
        16384,
        50,
        2500,
        JSON.stringify([
          '13,500,000 (13.5M) monthly credits (+50% bonus value)',
          '2,500 daily AI requests · up to 16,384 output tokens',
          'ALL Ultra-Flagships: GPT-6.2 Astra Pro, Claude Opus/Fable/Mythos & Gemini 4 Carbon',
          '4K Pro Image, GPT-5.4 Image 2 & Omni 1.2 Video + 50 MB uploads',
        ]),
        now,
        'plan-business'
      );

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('defaultFreeCredits', '150000', now);

      await db.prepare(
        "UPDATE users SET credits_balance = 150000, updated_at = ? WHERE plan_id = 'plan-free' AND credits_balance = 100000"
      ).run(now);

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('openrouterValuePackagesV2', 'true', now);
    });

  }

  // One-time migration: 5-Package BD Pricing (Free, Student Lite ৳490, Student Pro ৳990,
  // Developer Pro ৳3,490, Business Ultra ৳9,990) + Exact 4-Brand Model Filtering (Gemini, GPT, Claude, Grok)
  const fiveTierMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'bdFiveTierFourBrandPackagesV1'")
    .get() as { value: string } | undefined;

  if (!fiveTierMigrated) {
    await db.transaction(async () => {
      // 1. Exact 27 curated 4-brand package models & their minimum tier (0..4)
      const packageModelTiers: Array<[string, number]> = [
        // Tier 0 — Free (৳0)
        ['mdl-or-gpt6-luna', 0],
        ['mdl-or-claude-haiku', 0],
        ['mdl-or-gemini-31-flash-lite', 0],
        ['mdl-or-nano-banana-2-lite', 0],
        ['mdl-or-grok-420', 0],
        // Tier 1 — Student Lite (৳490)
        ['mdl-or-gemini-38-flash', 1],
        ['mdl-or-gemini-4-hydrogen', 1],
        ['mdl-or-nano-banana-2', 1],
        ['mdl-or-nano-banana-21', 1],
        ['mdl-or-gpt61-terra', 1],
        ['mdl-or-grok-43', 1],
        ['mdl-or-grok-420-multi', 1],
        // Tier 2 — Student Pro (৳990)
        ['mdl-or-gemini-4-neon', 2],
        ['mdl-or-gemini-omni-11-video', 2],
        ['mdl-or-gpt62-sol', 2],
        ['mdl-or-gpt5-image', 2],
        ['mdl-or-claude-sonnet', 2],
        ['mdl-or-grok-47', 2],
        // Tier 3 — Developer Pro (৳3,490)
        ['mdl-or-gemini-4-carbon', 3],
        ['mdl-or-nano-banana-pro', 3],
        ['mdl-or-gemini-omni-12-video', 3],
        ['mdl-or-gpt62-astra', 3],
        ['mdl-or-gpt54-image-2', 3],
        ['mdl-or-claude-opus', 3],
        ['mdl-or-claude-fable', 3],
        // Tier 4 — Business Ultra (৳9,990)
        ['mdl-or-gpt62-astra-pro', 4],
        ['mdl-or-claude-mythos', 4],
      ];

      // Disable every model first, then enable ONLY the exact package models
      await db.prepare('UPDATE ai_models SET is_active = 0, updated_at = ?').run(now);
      const enableModelStmt = await db.prepare(
        'UPDATE ai_models SET is_active = 1, min_plan_tier = ?, updated_at = ? WHERE id = ?'
      );
      for (const [modelId, tier] of packageModelTiers) {
        await enableModelStmt.run(tier, now, modelId);
      }

      const idsUpToTier = (maxTier: number) =>
        packageModelTiers.filter(([, t]) => t <= maxTier).map(([id]) => id);

      const upsertPlanStmt = db.prepare(`
        INSERT INTO subscription_plans (
          id, slug, name, target_audience, monthly_price_usd, yearly_price_usd,
          monthly_credits, allowed_model_ids_json, max_input_tokens, max_output_tokens,
          max_file_size_mb, daily_request_limit, features_json, tier_level, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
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
          features_json = excluded.features_json,
          tier_level = excluded.tier_level,
          is_active = 1,
          updated_at = excluded.updated_at
      `);

      // 1. Free — ৳0/mo (Tier 0)
      await upsertPlanStmt.run(
        'plan-free',
        'free',
        'Free',
        'For everyone · Try Gemini, GPT, Claude & Grok free',
        0,
        0,
        150_000,
        JSON.stringify(idsUpToTier(0)),
        32_000,
        2048,
        5,
        25,
        JSON.stringify([
          '150,000 monthly credits (Free forever)',
          '25 daily requests · 32K context · 5 MB uploads',
          'Gemini 3.1 Flash Lite, GPT-6 Luna, Claude Haiku 5.5 & Grok 4.20',
          'Nano Banana 2 Lite images · Fast Built-in Single Agent',
        ]),
        0,
        now
      );

      // 2. Student Lite — ৳490/mo ($4.08 × 120 = ৳490, Yearly ৳4,900) (Tier 1)
      await upsertPlanStmt.run(
        'plan-starter',
        'student-lite',
        'Student Lite',
        'Student Plan #1 · Assignments, study notes & daily coding',
        4.08,
        40.83,
        2_000_000,
        JSON.stringify(idsUpToTier(1)),
        64_000,
        4096,
        15,
        150,
        JSON.stringify([
          '2,000,000 (2M) monthly credits',
          '150 daily requests · 64K context · 15 MB uploads',
          'Gemini 3.8 Flash & 4 Hydrogen, GPT-6.1 Terra, Claude Haiku & Grok 4.3',
          'Nano Banana 2 & 2.1 Image Studio · Credit-Saver Single Agent',
        ]),
        1,
        now
      );

      // 3. Student Pro — ৳990/mo ($8.25 × 120 = ৳990, Yearly ৳9,900) (Tier 2)
      await upsertPlanStmt.run(
        'plan-pro',
        'student-pro',
        'Student Pro',
        'Student Plan #2 · CSE, research, thesis & freelancers',
        8.25,
        82.5,
        4_000_000,
        JSON.stringify(idsUpToTier(2)),
        128_000,
        8192,
        30,
        350,
        JSON.stringify([
          '4,000,000 (4M) monthly credits',
          '350 daily requests · 128K context · 30 MB uploads',
          'Claude Sonnet 5.5, GPT-6.2 Sol, Gemini 4 Neon & Grok 4.7',
          'GPT-5 Image, Gemini Omni 1.1 Video & Trio Agent (Heavy Builds)',
        ]),
        2,
        now
      );

      // 4. Developer Pro — ৳3,490/mo ($29.08 × 120 = ৳3,490, Yearly ৳34,900) (Tier 3)
      await upsertPlanStmt.run(
        'plan-business',
        'developer-pro',
        'Developer Pro',
        'Developer Plan #1 · Full-stack engineers & indie SaaS builders',
        29.08,
        290.83,
        15_000_000,
        JSON.stringify(idsUpToTier(3)),
        256_000,
        16384,
        50,
        1200,
        JSON.stringify([
          '15,000,000 (15M) monthly credits',
          '1,200 daily requests · 256K context · 50 MB uploads',
          'Claude Opus 5.5 & Fable 5.2, GPT-6.2 Astra & Gemini 4 Carbon',
          'Nano Banana Pro, GPT-5.4 Image 2, Omni 1.2 Video & Full Pro Trio Agent',
        ]),
        3,
        now
      );

      // 5. Business Ultra — ৳9,990/mo ($83.25 × 120 = ৳9,990, Yearly ৳99,900) (Tier 4)
      await upsertPlanStmt.run(
        'plan-business-ultra',
        'business-ultra',
        'Business Ultra',
        'Business Plan #2 · Agencies, startups & commercial teams',
        83.25,
        832.5,
        45_000_000,
        JSON.stringify(['*']),
        256_000,
        32768,
        100,
        5000,
        JSON.stringify([
          '45,000,000 (45M) monthly credits (High-Volume Pool)',
          '5,000 daily requests · 256K context · 100 MB uploads',
          'All Flagships: GPT-6.2 Astra Pro, Claude Mythos 5.2, Opus 5.5 & Gemini 4 Carbon',
          'All Image & Video Studios + Flagship 3-AI Trio Agent Unrestricted',
        ]),
        4,
        now
      );

      // Configure Trio Agent plan policies aligned with the 5 packages
      const trioConfig = {
        enabled: true,
        activationMode: 'heavy_only',
        allowGuests: false,
        slots: {
          architect: { enabled: true, roleLabel: 'Architect', modelId: 'mdl-or-gemini-4-neon' },
          builder: { enabled: true, roleLabel: 'Builder', modelId: 'mdl-or-claude-sonnet' },
          reviewer: { enabled: true, roleLabel: 'Reviewer & QA', modelId: 'mdl-or-gpt62-sol' },
        },
        planPolicies: {
          'plan-free': {
            enabled: false,
            stages: { architect: false, builder: false, reviewer: false },
            modelOverrides: {},
          },
          'plan-starter': {
            enabled: false,
            stages: { architect: false, builder: false, reviewer: false },
            modelOverrides: {},
          },
          'plan-pro': {
            enabled: true,
            stages: { architect: true, builder: true, reviewer: true },
            modelOverrides: {
              architect: 'mdl-or-gemini-38-flash',
              builder: 'mdl-or-claude-sonnet',
              reviewer: 'mdl-or-gpt6-luna',
            },
          },
          'plan-business': {
            enabled: true,
            stages: { architect: true, builder: true, reviewer: true },
            modelOverrides: {
              architect: 'mdl-or-gemini-4-neon',
              builder: 'mdl-or-claude-opus',
              reviewer: 'mdl-or-gpt62-sol',
            },
          },
          'plan-business-ultra': {
            enabled: true,
            stages: { architect: true, builder: true, reviewer: true },
            modelOverrides: {
              architect: 'mdl-or-gemini-4-carbon',
              builder: 'mdl-or-claude-opus',
              reviewer: 'mdl-or-gpt62-astra-pro',
            },
          },
        },
      };

      const upsertSetting = db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      );
      await upsertSetting.run('trioAgentConfigJson', JSON.stringify(trioConfig), now);
      await upsertSetting.run('defaultFreeCredits', '150000', now);
      await upsertSetting.run('manualPaymentEnabled', 'true', now);
      await upsertSetting.run('manualBkashEnabled', 'true', now);
      await upsertSetting.run('manualNagadEnabled', 'true', now);
      await upsertSetting.run('bdFiveTierFourBrandPackagesV1', 'true', now);
    });

  }

  // One-time migration: Replace Credit-based limits with 3-Layer Daily + Weekly Reset + Monthly Media Quotas
  const quotaSystemMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'bdQuotaSystemNoCreditsV1'")
    .get() as { value: string } | undefined;

  if (!quotaSystemMigrated) {
    await db.transaction(async () => {
      const updateQuotaPlan = await db.prepare(`
        UPDATE subscription_plans
        SET quota_limits_json = ?, daily_request_limit = ?, features_json = ?, updated_at = ?
        WHERE id = ?
      `);

      const planQuotaUpdates: Array<{
        id: string;
        features: string[];
      }> = [
        {
          id: 'plan-free',
          features: [
            '15 Fast AI chats/day · 60/week (auto-resets weekly)',
            'Images: 2/day burst · 3/week · 5/month (Nano Banana 2 Lite)',
            'Gemini 3.1 Flash Lite, GPT-6 Luna, Claude Haiku 5.5 & Grok 4.20',
            'Fast Built-in Single Agent · 5 MB file uploads',
          ],
        },
        {
          id: 'plan-starter',
          features: [
            '110 chats/day (80 Fast + 30 Smart) · 390/week auto-reset',
            'Images: 10/day burst · 12/week · 25/month (Nano Banana 2 & 2.1)',
            'Gemini 3.8 Flash & 4 Hydrogen, GPT-6.1 Terra, Claude Haiku & Grok 4.3',
            'Fast Built-in Single Agent · 15 MB PDF & code uploads',
          ],
        },
        {
          id: 'plan-pro',
          features: [
            '180 chats/day (150 Fast + 30 Pro) · 800/week auto-reset',
            'Images: 15/day burst · 20/week · 50/month (incl. GPT-5 Image)',
            'Videos: 1/week · 3/month (Gemini Omni 1.1) · Trio Agent: 5/wk · 15/mo',
            'Claude Sonnet 5.5, GPT-6.2 Sol, Gemini 4 Neon & Grok 4.7 · 30 MB uploads',
          ],
        },
        {
          id: 'plan-business',
          features: [
            '510 chats/day (400 Fast + 80 Pro + 30 Flagship) · 2,450/week reset',
            'Images: 30/day burst · 50/week · 150/month (4K Pro = 2× quota)',
            'Videos: 3/week · 8/month (Omni 1.2) · Full Pro Trio: 15/wk · 50/mo',
            'Claude Opus 5.5 & Fable 5.2, GPT-6.2 Astra & Gemini 4 Carbon · 50 MB uploads',
          ],
        },
        {
          id: 'plan-business-ultra',
          features: [
            '1,480 chats/day (1,000 Fast + 400 Pro + 80 Ultra) · 8,300/week reset',
            'Images: 60/day burst · 125/week · 400/month (4K Pro = 2× quota)',
            'Videos: 8/week · 25/month · Flagship Trio Agent: 40/wk · 140/mo',
            'All Flagships: GPT-6.2 Astra Pro, Claude Mythos 5.2 & Opus 5.5 · 100 MB uploads',
          ],
        },
      ];

      for (const item of planQuotaUpdates) {
        const limits = DEFAULT_PLAN_QUOTAS[item.id];
        await updateQuotaPlan.run(
          JSON.stringify(limits),
          getPlanTotalDailyChat(limits),
          JSON.stringify(item.features),
          now,
          item.id
        );
      }

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('bdQuotaSystemNoCreditsV1', 'true', now);
    });

  }

  // One-time migration: SostaAI 5-Package BDT Catalog (Free ৳0, Starter ৳490, Pro ৳1,190,
  // Business ৳2,990, Agency ৳9,990) + all 31 live verified 4-brand OpenRouter models
  const sostaV2Migrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'sostaPackagesBdtV2'")
    .get() as { value: string } | undefined;

  if (!sostaV2Migrated) {
    await db.transaction(async () => {
      const curatedModelTiers: Array<[string, number]> = [
        // Tier 0 — Free (৳0)
        ['mdl-or-gpt6-luna', 0],
        ['mdl-or-gemini-31-flash-lite', 0],
        ['mdl-or-claude-haiku', 0],
        ['mdl-or-grok-420', 0],
        ['mdl-or-nano-banana-2-lite', 0],
        // Tier 1 — Starter (৳490)
        ['mdl-or-gpt61-terra', 1],
        ['mdl-or-gpt61-terra-pro', 1],
        ['mdl-or-gemini-38-flash', 1],
        ['mdl-or-gemini-4-hydrogen', 1],
        ['mdl-or-grok-43', 1],
        ['mdl-or-grok-420-multi', 1],
        ['mdl-or-nano-banana-2', 1],
        ['mdl-or-nano-banana-21', 1],
        // Tier 2 — Pro (৳1,190)
        ['mdl-or-gpt62-sol', 2],
        ['mdl-or-gpt62-sol-pro', 2],
        ['mdl-or-gemini-4-neon', 2],
        ['mdl-or-claude-sonnet', 2],
        ['mdl-or-grok-47', 2],
        ['mdl-or-gpt5-image', 2],
        ['mdl-or-nano-banana-3', 2],
        ['mdl-or-gemini-omni-11-video', 2],
        // Tier 3 — Business (৳2,990)
        ['mdl-or-gpt62-astra', 3],
        ['mdl-or-gemini-4-carbon', 3],
        ['mdl-or-gemini-4-argon', 3],
        ['mdl-or-claude-opus', 3],
        ['mdl-or-claude-fable', 3],
        ['mdl-or-nano-banana-pro', 3],
        ['mdl-or-gpt54-image-2', 3],
        ['mdl-or-gemini-omni-12-video', 3],
        // Tier 4 — Agency (৳9,990)
        ['mdl-or-gpt62-astra-pro', 4],
        ['mdl-or-claude-mythos', 4],
      ];

      // Keep every selected package model live (is_active = 1) and disable dormant extras
      await db.prepare('UPDATE ai_models SET is_active = 0, updated_at = ?').run(now);
      const enableModelStmt = await db.prepare(
        'UPDATE ai_models SET is_active = 1, min_plan_tier = ?, updated_at = ? WHERE id = ?'
      );
      for (const [modelId, tier] of curatedModelTiers) {
        await enableModelStmt.run(tier, now, modelId);
      }

      const idsUpToTier = (maxTier: number) =>
        curatedModelTiers.filter(([, t]) => t <= maxTier).map(([id]) => id);

      const upsertSostaPlan = db.prepare(`
        INSERT INTO subscription_plans (
          id, slug, name, target_audience, monthly_price_usd, yearly_price_usd,
          monthly_credits, allowed_model_ids_json, max_input_tokens, max_output_tokens,
          max_file_size_mb, daily_request_limit, quota_limits_json, features_json, tier_level, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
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
          is_active = 1,
          updated_at = excluded.updated_at
      `);

      const sostaPlans: Array<{
        id: string;
        slug: string;
        name: string;
        targetAudience: string;
        monthlyUsd: number;
        yearlyUsd: number;
        monthlyCredits: number;
        allowedIds: string[];
        maxIn: number;
        maxOut: number;
        maxFileMb: number;
        tier: number;
        features: string[];
      }> = [
        {
          id: 'plan-free',
          slug: 'free',
          name: 'Free',
          targetAudience: 'For everyone · Try GPT, Gemini, Claude & Grok free',
          monthlyUsd: 0,
          yearlyUsd: 0,
          monthlyCredits: 150_000,
          allowedIds: idsUpToTier(0),
          maxIn: 32_000,
          maxOut: 2048,
          maxFileMb: 5,
          tier: 0,
          features: [
            '15 Fast chats/day · 60/week (auto-resets weekly)',
            'Images: 2/day · 3/week · 5/mo (Nano Banana 2 Lite)',
            'GPT-6 Luna, Gemini 3.1 Flash Lite, Claude Haiku 5.5 & Grok 4.20',
            'Auto AI Router + Writing Agent · 5 MB uploads',
          ],
        },
        {
          id: 'plan-starter',
          slug: 'starter',
          name: 'Starter',
          targetAudience: '৳300/mo ($2.50) · Students, daily chat, coding & study notes',
          monthlyUsd: 2.5,
          yearlyUsd: 24.0,
          monthlyCredits: 1_000_000,
          allowedIds: idsUpToTier(1),
          maxIn: 64_000,
          maxOut: 4096,
          maxFileMb: 15,
          tier: 1,
          features: [
            '110 chats/day (80 Fast + 30 Smart) · 390/week reset',
            'Images: 10/day · 12/week · 25/mo (Nano Banana 2 & 2.1)',
            'GPT-6.1 Terra & Terra Pro, Gemini 4 Hydrogen, Gemini 3.8 Flash & Grok 4.3',
            'Media Studio (Images) + Code Studio Preview · 15 MB uploads',
          ],
        },
        {
          id: 'plan-pro',
          slug: 'pro',
          name: 'Pro',
          targetAudience: '৳720/mo ($6) · Freelancers, CSE devs, research & creators',
          monthlyUsd: 6.0,
          yearlyUsd: 57.6,
          monthlyCredits: 2_500_000,
          allowedIds: idsUpToTier(2),
          maxIn: 128_000,
          maxOut: 8192,
          maxFileMb: 30,
          tier: 2,
          features: [
            '180 chats/day (150 Fast + 30 Pro) · 800/week reset',
            'Images: 60/mo (Nano Banana 3 & GPT-5 Image) · Videos: 5/mo (Omni 1.1)',
            'GPT-6.2 Sol & Sol Pro, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
            '3-AI Trio Agent (5/wk · 15/mo) + Video Studio unlocked · 30 MB uploads',
          ],
        },
        {
          id: 'plan-business',
          slug: 'business',
          name: 'Business',
          targetAudience: '৳1,440/mo ($12) · Full-stack engineers & indie SaaS builders',
          monthlyUsd: 12.0,
          yearlyUsd: 115.2,
          monthlyCredits: 5_500_000,
          allowedIds: idsUpToTier(3),
          maxIn: 256_000,
          maxOut: 16384,
          maxFileMb: 50,
          tier: 3,
          features: [
            '510 chats/day (400 Fast + 80 Pro + 30 Flagship) · 2,450/week reset',
            'Images: 150/mo (Nano Banana Pro & GPT-5.4 Image 2) · Videos: 12/mo (Omni 1.2)',
            'GPT-6.2 Astra, Claude Opus 5.5 & Fable 5.2, Gemini 4 Carbon & Argon',
            'Full Pro 3-AI Trio Agent (15/wk · 50/mo) · 50 MB uploads',
          ],
        },
        {
          id: 'plan-business-ultra',
          slug: 'agency',
          name: 'Agency',
          targetAudience: '৳2,400/mo ($20) · Agencies, startups & commercial AI teams',
          monthlyUsd: 20.0,
          yearlyUsd: 192.0,
          monthlyCredits: 10_000_000,
          allowedIds: ['*'],
          maxIn: 256_000,
          maxOut: 32768,
          maxFileMb: 100,
          tier: 4,
          features: [
            '1,480 chats/day (1,000 Fast + 400 Pro + 80 Flagship) · 8,300/week reset',
            'Images: 400/mo (4K Pro unlocked) · Videos: 30/mo (Omni 1.1 & 1.2)',
            'All 31 Live Models: GPT-6.2 Astra Pro, Claude Mythos 5.2, Opus 5.5, Argon & Carbon',
            'Unrestricted Flagship 3-AI Trio Agent (40/wk · 140/mo) · 100 MB uploads',
          ],
        },
      ];

      for (const p of sostaPlans) {
        const limits = DEFAULT_PLAN_QUOTAS[p.id];
        await upsertSostaPlan.run(
          p.id,
          p.slug,
          p.name,
          p.targetAudience,
          p.monthlyUsd,
          p.yearlyUsd,
          p.monthlyCredits,
          JSON.stringify(p.allowedIds),
          p.maxIn,
          p.maxOut,
          p.maxFileMb,
          getPlanTotalDailyChat(limits),
          JSON.stringify(limits),
          JSON.stringify(p.features),
          p.tier,
          now
        );
      }

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('sostaPackagesBdtV2', 'true', now);
    });

  }

  // One-time migration: align Monthly Plans to $0-$20 (৳0-৳2,400) tiering
  const packagesUsd20Migrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'sostaPackagesUsd20V3'")
    .get() as { value: string } | undefined;
  if (!packagesUsd20Migrated) {
    const updatePlanPrices = await db.prepare(
      'UPDATE subscription_plans SET target_audience = ?, monthly_price_usd = ?, yearly_price_usd = ?, monthly_credits = ?, updated_at = ? WHERE id = ?'
    );
    const usd20Plans = [
      { id: 'plan-starter', audience: '৳300/mo ($2.50) · Students, daily chat, coding & study notes', m: 2.5, y: 24.0, c: 1_000_000 },
      { id: 'plan-pro', audience: '৳720/mo ($6) · Freelancers, CSE devs, research & creators', m: 6.0, y: 57.6, c: 2_500_000 },
      { id: 'plan-business', audience: '৳1,440/mo ($12) · Full-stack engineers & indie SaaS builders', m: 12.0, y: 115.2, c: 5_500_000 },
      { id: 'plan-business-ultra', audience: '৳2,400/mo ($20) · Agencies, startups & commercial AI teams', m: 20.0, y: 192.0, c: 10_000_000 },
    ];
    await db.transaction(async () => {
      for (const p of usd20Plans) {
        await updatePlanPrices.run(p.audience, p.m, p.y, p.c, now, p.id);
      }
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('sostaPackagesUsd20V3', 'true', now);
    });

  }

  // Ensure users whose default_model_id pointed to a paused/removed model fall back cleanly to GPT-6 Luna
  await db.prepare(
    `UPDATE users SET default_model_id = 'mdl-or-gpt6-luna'
     WHERE default_model_id NOT IN (
       SELECT m.id FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
     )`
  ).run();
  await db.prepare(
    `UPDATE system_settings SET value = 'mdl-or-gpt6-luna', updated_at = ?
     WHERE key = 'defaultNewUserModelId'
       AND value NOT IN (
         SELECT m.id FROM ai_models m
         JOIN ai_providers p ON p.id = m.provider_id
         WHERE m.is_active = 1 AND p.is_active = 1
       )`
  ).run(now);

  const freemodelActiveMigrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'freemodelActiveDefaultV1'")
    .get() as { value: string } | undefined;
  if (!freemodelActiveMigrated) {
    await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run('freemodelActiveDefaultV1', 'true', now);
  }

  // 4. Seed System Settings
  const settingCount = (await db.prepare('SELECT COUNT(*) as c FROM system_settings').get() as { c: number }).c;
  if (settingCount === 0) {
    const insertSetting = await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)'
    );
    const defaults: Array<[string, string]> = [
      ['siteName', 'SostaAI'],
      ['tagline', 'One Workspace. Multiple AI Models.'],
      ['supportEmail', 'support@sostaai.com'],
      ['allowRegistration', 'true'],
      ['defaultFreeCredits', '100000'],
      ['maintenanceMode', 'false'],
      ['appColorTheme', DEFAULT_APP_COLOR_THEME],
    ];
    await db.transaction(async () => {
      for (const [k, v] of defaults) await insertSetting.run(k, v, now);
    });

  } else {
    await db.prepare(
      "UPDATE system_settings SET value = 'SostaAI', updated_at = ? WHERE key = 'siteName' AND LOWER(TRIM(value)) = 'zelora ai'"
    ).run(now);
    await db.prepare(
      "UPDATE system_settings SET value = 'support@sostaai.com', updated_at = ? WHERE key = 'supportEmail' AND LOWER(TRIM(value)) = 'support@zelora.ai'"
    ).run(now);
  }

  // 5. Ensure no legacy demo/sample seed rows remain in the database (real user & workspace data only)
  await db.transaction(async () => {
    await db.prepare("DELETE FROM usage_logs WHERE id LIKE 'usg-seed-%' OR user_id LIKE 'usr-seed-%'").run();
    await db.prepare("DELETE FROM payments WHERE id LIKE 'pay-seed-%' OR user_id LIKE 'usr-seed-%'").run();
    await db.prepare("DELETE FROM subscriptions WHERE id LIKE 'sub-seed-%' OR user_id LIKE 'usr-seed-%'").run();
    await db.prepare("DELETE FROM users WHERE id LIKE 'usr-seed-%'").run();
  });

  // 6. Idempotently seed built-in official MCP connectors
  const insertBuiltinMcp = await db.prepare(`
    INSERT OR IGNORE INTO mcp_servers (
      id, scope, owner_user_id, name, description, connector_type, endpoint_url,
      auth_header_name, auth_header_encrypted, is_enabled, is_verified,
      allowed_plan_slugs_json, discovered_tools_json, last_tested_at, last_status, last_error,
      created_at, updated_at
    ) VALUES (?, 'global', NULL, ?, ?, ?, ?, NULL, NULL, 1, 1, '[]', ?, ?, 'ready', NULL, ?, ?)
  `);
  await db.transaction(async () => {
    await insertBuiltinMcp.run(
      'mcp-builtin-web',
      'Web Search & Fetch',
      'Search the live web and read public documentation or articles in real time.',
      'builtin_web',
      '',
      JSON.stringify(getBuiltinToolsForConnector('builtin_web')),
      now,
      now,
      now
    );
    await insertBuiltinMcp.run(
      'mcp-builtin-context7',
      'Context7 Live Docs',
      'Fetch up-to-date framework & library documentation (Next.js, React, Supabase, Tailwind, Prisma, etc.).',
      'builtin_context7',
      'https://mcp.context7.com/mcp',
      JSON.stringify(getBuiltinToolsForConnector('builtin_context7')),
      now,
      now,
      now
    );
    await insertBuiltinMcp.run(
      'mcp-builtin-github',
      'GitHub Code Explorer',
      'Search public GitHub repositories, inspect directory trees, read files, and check issues.',
      'builtin_github',
      'https://api.github.com',
      JSON.stringify(getBuiltinToolsForConnector('builtin_github')),
      now,
      now,
      now
    );
  });

  // One-time migration: Align package card copy and model allowlists with Credit-based Daily/Weekly/Monthly limits
  const creditPackageCopySynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'creditPackageCopySyncV2'")
    .get() as { value: string } | undefined;

  if (!creditPackageCopySynced) {
    const freeModels = JSON.stringify([
      'mdl-e91e6455-5b5', // GPT-6 Luna (FreeModel)
      'mdl-73a06a6b-582', // Claude Haiku 5.5 (FreeModel)
      'mdl-1be26fee-34a', // DeepSeek V4.1 Flash 1017 (FreeModel)
      'mdl-or-gpt6-luna',
      'mdl-or-claude-haiku',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-nano-banana-2-lite',
    ]);
    const starterModels = JSON.stringify([
      'mdl-e91e6455-5b5',
      'mdl-73a06a6b-582',
      'mdl-1be26fee-34a',
      'mdl-f48d8ef5-678', // Grok 4.7 (FreeModel)
      'mdl-or-gpt6-luna',
      'mdl-or-claude-haiku',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-nano-banana-2-lite',
      'mdl-or-gpt61-terra',
      'mdl-or-gpt61-terra-pro',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-grok-420',
      'mdl-or-grok-420-multi',
      'mdl-or-grok-43',
      'mdl-or-grok-420-multi',
      'mdl-or-nano-banana-2',
      'mdl-or-nano-banana-21',
      'mdl-gemini-nano-banana-21',
    ]);
    const proModels = JSON.stringify([
      'mdl-e91e6455-5b5',
      'mdl-73a06a6b-582',
      'mdl-1be26fee-34a',
      'mdl-f48d8ef5-678',
      'mdl-or-gpt6-luna',
      'mdl-or-claude-haiku',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-nano-banana-2-lite',
      'mdl-or-gpt61-terra',
      'mdl-or-gpt61-terra-pro',
      'mdl-or-gemini-38-flash',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-grok-420',
      'mdl-or-grok-420-multi',
      'mdl-or-grok-43',
      'mdl-or-grok-420-multi',
      'mdl-or-nano-banana-2',
      'mdl-or-nano-banana-21',
      'mdl-gemini-nano-banana-21',
      'mdl-or-gpt62-sol',
      'mdl-or-gpt62-sol-pro',
      'mdl-or-claude-sonnet',
      'mdl-or-gemini-4-neon',
      'mdl-or-grok-47',
      'mdl-or-nano-banana-3',
      'mdl-or-gpt5-image',
      'mdl-or-gemini-omni-11-video',
      'mdl-gemini-video',
    ]);

    const updatePlanCopy = await db.prepare(`
      UPDATE subscription_plans
      SET target_audience = ?,
          allowed_model_ids_json = ?,
          features_json = ?,
          updated_at = ?
      WHERE id = ?
    `);

    await db.transaction(async () => {
      await updatePlanCopy.run(
        'For everyone · Try GPT, Gemini, Claude & DeepSeek free',
        freeModels,
        JSON.stringify([
          '7.5k/day · 37.5k/wk · 150k/mo credits',
          'Use credits for Chat, Coding, Writing & Images',
          'GPT-6 Luna, Claude Haiku 5.5, DeepSeek V4.1 & Gemini 3.1 Lite',
          'Nano Banana 2 Lite Images · 5 MB uploads · Top-Up ready',
        ]),
        now,
        'plan-free'
      );
      await updatePlanCopy.run(
        'Students, daily chat, coding & image creation',
        starterModels,
        JSON.stringify([
          '50k/day · 250k/wk · 1M/mo credits',
          'Use credits across Chat, Code Studio & Image Studio',
          'GPT-6.1 Terra & Pro, Gemini 4 Hydrogen, 3.8 Flash & Grok 4.3/4.7',
          'Nano Banana 2 & 2.1 Images · 15 MB uploads · Top-Up ready',
        ]),
        now,
        'plan-starter'
      );
      await updatePlanCopy.run(
        'Freelancers, developers, research & video creators',
        proModels,
        JSON.stringify([
          '125k/day · 625k/wk · 2.5M/mo credits',
          'Use credits for Chat, Coding, Images & Motion Video',
          'GPT-6.2 Sol & Pro, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
          'Nano Banana 3, GPT-5 Image & Omni 1.1 Video · 30 MB uploads',
        ]),
        now,
        'plan-pro'
      );
      await updatePlanCopy.run(
        'Full-stack engineers, teams & heavy AI workloads',
        JSON.stringify(['*']),
        JSON.stringify([
          '275k/day · 1.38M/wk · 5.5M/mo credits',
          'Full access: Chat, App Builder, 4K Images & Motion Video',
          'GPT-6.2 Astra, Claude Opus 5.5 & Gemini 4 Carbon',
          'Nano Banana Pro, GPT-5.4 Image 2 & Omni 1.2 Video · 50 MB uploads',
        ]),
        now,
        'plan-business'
      );
      await updatePlanCopy.run(
        'Agencies & power builders · Maximum daily & weekly limits',
        JSON.stringify(['*']),
        JSON.stringify([
          '500k/day · 2.5M/wk · 10M/mo credits',
          'Maximum daily & weekly limits · All Studios unlocked',
          'ALL Ultra-Flagships: GPT-6.2 Astra Pro, Claude Mythos/Fable & Gemini 4 Argon',
          'Priority 4K Image, Omni 1.2 Video & 3-AI Trio · 100 MB uploads',
        ]),
        now,
        'plan-business-ultra'
      );

      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('creditPackageCopySyncV2', 'true', now);
    });

  }

  // One-time migration: Remove daily/weekly limits copy on Free tier
  const freeNoLimitSynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'freeNoLimitCopySyncV3'")
    .get() as { value: string } | undefined;

  if (!freeNoLimitSynced) {
    await db.transaction(async () => {
      await db.prepare(
        'UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        JSON.stringify([
          'No daily or weekly limit · 150k/mo credits',
          'Use credits freely for Chat, Coding, Writing & Images',
          'GPT-6 Luna, Claude Haiku 5.5, DeepSeek V4.1 & Gemini 3.1 Lite',
          'Nano Banana 2 Lite Images · 5 MB uploads · Top-Up ready',
        ]),
        now,
        'plan-free'
      );
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('freeNoLimitCopySyncV3', 'true', now);
    });

  }

  // One-time migration: Remove daily/weekly limits copy on Starter & Pro tiers
  const starterProNoLimitSynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'starterProNoLimitCopySyncV4'")
    .get() as { value: string } | undefined;

  if (!starterProNoLimitSynced) {
    await db.transaction(async () => {
      await db.prepare(
        'UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        JSON.stringify([
          'No daily or weekly limit · 1M/mo credits',
          'Use credits freely across Chat, Code Studio & Image Studio',
          'GPT-6.1 Terra & Pro, Gemini 4 Hydrogen, 3.8 Flash & Grok 4.3/4.7',
          'Nano Banana 2 & 2.1 Images · 15 MB uploads · Top-Up ready',
        ]),
        now,
        'plan-starter'
      );
      await db.prepare(
        'UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        JSON.stringify([
          'No daily or weekly limit · 2.5M/mo credits',
          'Use credits freely for Chat, Coding, Images & Motion Video',
          'GPT-6.2 Sol & Pro, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
          'Nano Banana 3, GPT-5 Image & Omni 1.1 Video · 30 MB uploads',
        ]),
        now,
        'plan-pro'
      );
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('starterProNoLimitCopySyncV4', 'true', now);
    });

  }

  // One-time migration: Unlock Motion Video in Starter package copy and model allowlist
  const starterVideoUnlocked = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'starterMotionVideoUnlockSyncV5'")
    .get() as { value: string } | undefined;

  if (!starterVideoUnlocked) {
    await db.transaction(async () => {
      const starterRow = await db
        .prepare('SELECT allowed_model_ids_json FROM subscription_plans WHERE id = ?')
        .get('plan-starter') as { allowed_model_ids_json: string } | undefined;
      let starterIds: string[] = [];
      try {
        starterIds = starterRow ? (JSON.parse(starterRow.allowed_model_ids_json) as string[]) : [];
      } catch {
        starterIds = [];
      }
      for (const vidId of ['mdl-or-gemini-omni-11-video', 'mdl-gemini-video']) {
        if (!starterIds.includes(vidId)) {
          starterIds.push(vidId);
        }
      }
      await db.prepare(
        'UPDATE subscription_plans SET target_audience = ?, allowed_model_ids_json = ?, features_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        'Students, daily chat, coding, images & motion video',
        JSON.stringify(starterIds),
        JSON.stringify([
          'No daily or weekly limit · 1M/mo credits',
          'Use credits freely for Chat, Coding, Images & Motion Video',
          'GPT-6.1 Terra & Pro, Gemini 4 Hydrogen, 3.8 Flash & Grok 4.3/4.7',
          'Nano Banana 2 & 2.1 Images + Omni 1.1 Video · 15 MB uploads',
        ]),
        now,
        'plan-starter'
      );
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('starterMotionVideoUnlockSyncV5', 'true', now);
    });

  }

  // One-time migration: Keep Motion Video off in Starter package
  const starterVideoLocked = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'starterMotionVideoLockSyncV6'")
    .get() as { value: string } | undefined;

  if (!starterVideoLocked) {
    await db.transaction(async () => {
      const starterRow = await db
        .prepare('SELECT allowed_model_ids_json FROM subscription_plans WHERE id = ?')
        .get('plan-starter') as { allowed_model_ids_json: string } | undefined;
      let starterIds: string[] = [];
      try {
        starterIds = starterRow ? (JSON.parse(starterRow.allowed_model_ids_json) as string[]) : [];
      } catch {
        starterIds = [];
      }
      const filteredIds = starterIds.filter(
        (id) => id !== 'mdl-or-gemini-omni-11-video' && id !== 'mdl-gemini-video'
      );
      await db.prepare(
        'UPDATE subscription_plans SET target_audience = ?, allowed_model_ids_json = ?, features_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        'Students, daily chat, coding & image creation',
        JSON.stringify(filteredIds),
        JSON.stringify([
          'No daily or weekly limit · 1M/mo credits',
          'Use credits freely across Chat, Code Studio & Image Studio',
          'GPT-6.1 Terra & Pro, Gemini 4 Hydrogen, 3.8 Flash & Grok 4.3/4.7',
          'Nano Banana 2 & 2.1 Images · 15 MB uploads · Top-Up ready',
        ]),
        now,
        'plan-starter'
      );
      const motionCfgRow = await db
        .prepare("SELECT value FROM system_settings WHERE key = 'motionVideoConfigJson'")
        .get() as { value: string } | undefined;
      if (motionCfgRow?.value) {
        try {
          const parsed = JSON.parse(motionCfgRow.value) as { allowedPlanSlugs?: string[] };
          if (Array.isArray(parsed.allowedPlanSlugs)) {
            parsed.allowedPlanSlugs = parsed.allowedPlanSlugs.filter((s) => s !== 'starter');
            await db.prepare(
              'UPDATE system_settings SET value = ?, updated_at = ? WHERE key = ?'
            ).run(JSON.stringify(parsed), now, 'motionVideoConfigJson');
          }
        } catch {
          // ignore invalid JSON
        }
      }
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('starterMotionVideoLockSyncV6', 'true', now);
    });

  }

  // One-time migration: Disable all providers except OpenRouter and route all active models via OpenRouter
  const openrouterOnlySynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'openrouterOnlyModeSyncV7'")
    .get() as { value: string } | undefined;

  if (!openrouterOnlySynced) {
    await db.transaction(async () => {
      await db.prepare(
        "UPDATE ai_providers SET is_active = CASE WHEN id = 'prov-openrouter' THEN 1 ELSE 0 END, updated_at = ?"
      ).run(now);
      await db.prepare(
        "UPDATE ai_models SET is_active = 0, updated_at = ? WHERE provider_id != 'prov-openrouter'"
      ).run(now);
      await db.prepare(
        "UPDATE ai_models SET is_active = 1, updated_at = ? WHERE provider_id = 'prov-openrouter'"
      ).run(now);
      await db.prepare(
        "UPDATE users SET default_model_id = 'mdl-or-gpt6-luna', updated_at = ? WHERE default_model_id NOT IN (SELECT id FROM ai_models WHERE provider_id = 'prov-openrouter')"
      ).run(now);
      await db.prepare(
        "UPDATE subscription_plans SET features_json = ?, updated_at = ? WHERE id = 'plan-free'"
      ).run(
        JSON.stringify([
          'No daily or weekly limit · 150k/mo credits',
          'Use credits freely for Chat, Coding, Writing & Images',
          'GPT-6 Luna, Claude Haiku 5.5, Gemini 3.1 Lite & Grok 4.20',
          'Nano Banana 2 Lite Images · 5 MB uploads · Top-Up ready',
        ]),
        now
      );
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('openrouterOnlyModeSyncV7', 'true', now);
    });

  }

  // One-time migration: Enforce OpenRouter-only initial cleanup (future providers added via .env or Admin Dashboard are preserved)
  const nonOrCleaned = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'removeNonOpenRouterProvidersSyncV8'")
    .get() as { value: string } | undefined;

  if (!nonOrCleaned) {
    await db.transaction(async () => {
      await db.prepare("DELETE FROM ai_models WHERE provider_id != 'prov-openrouter'").run();
      await db.prepare("DELETE FROM ai_providers WHERE id != 'prov-openrouter'").run();
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('removeNonOpenRouterProvidersSyncV8', 'true', now);
    });

  }

  // One-time migration: Keep ONLY the models required by subscription packages active
  const packageModelsOnly = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'packageModelsOnlyActiveSyncV9'")
    .get() as { value: string } | undefined;

  if (!packageModelsOnly) {
    const activePackageModelIds = [
      // Free
      'mdl-or-gpt6-luna',
      'mdl-or-claude-haiku',
      'mdl-or-gemini-31-flash-lite',
      'mdl-or-grok-420',
      'mdl-or-nano-banana-2-lite',
      // Starter
      'mdl-or-gpt61-terra',
      'mdl-or-gpt61-terra-pro',
      'mdl-or-gemini-4-hydrogen',
      'mdl-or-gemini-38-flash',
      'mdl-or-grok-43',
      'mdl-or-grok-420-multi',
      'mdl-or-nano-banana-2',
      'mdl-or-nano-banana-21',
      // Pro
      'mdl-or-gpt62-sol',
      'mdl-or-gpt62-sol-pro',
      'mdl-or-claude-sonnet',
      'mdl-or-gemini-4-neon',
      'mdl-or-grok-47',
      'mdl-or-nano-banana-3',
      'mdl-or-gpt5-image',
      'mdl-or-gemini-omni-11-video',
      // Business & Ultra
      'mdl-or-gpt62-astra',
      'mdl-or-gpt62-astra-pro',
      'mdl-or-claude-opus',
      'mdl-or-claude-fable',
      'mdl-or-claude-mythos',
      'mdl-or-gemini-4-carbon',
      'mdl-or-gemini-4-argon',
      'mdl-or-nano-banana-pro',
      'mdl-or-gpt54-image-2',
      'mdl-or-gemini-omni-12-video',
    ];
    const placeholders = activePackageModelIds.map(() => '?').join(', ');
    await db.transaction(async () => {
      await db.prepare('UPDATE ai_models SET is_active = 0, updated_at = ?').run(now);
      await db.prepare(
        `UPDATE ai_models SET is_active = 1, updated_at = ? WHERE id IN (${placeholders})`
      ).run(now, ...activePackageModelIds);
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('packageModelsOnlyActiveSyncV9', 'true', now);
    });

  }

  const grokMultiEnabled = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'enableGrok420MultiAgentSyncV10'")
    .get() as { value: string } | undefined;
  if (!grokMultiEnabled) {
    await db.transaction(async () => {
      await db.prepare(
        "UPDATE ai_models SET is_active = 1, updated_at = ? WHERE id = 'mdl-or-grok-420-multi'"
      ).run(now);
      await db.prepare(
        'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run('enableGrok420MultiAgentSyncV10', 'true', now);
    });

  }

  // One-time migration: Align all 5 monthly plans to the exact approved screenshot specs
  // Guarded by system_settings flag so future Admin Panel edits persist across restarts
  const screenshotPlansSynced = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'screenshotMonthlyPlansSyncV1'")
    .get() as { value: string } | undefined;
  if (!screenshotPlansSynced) {
    const planUpdates = [
      {
        id: 'plan-free',
        name: 'Free',
        targetAudience: 'For everyone · Try GPT, Gemini, Claude & DeepSeek free',
        monthlyPriceUsd: 0,
        yearlyPriceUsd: 0,
        monthlyCredits: 150_000,
        maxFileSizeMb: 5,
        features: [
          'No daily or weekly limit · 150k/mo credits',
          'Use credits freely for Chat, Coding, Writing & Images',
          'GPT-6 Luna, Claude Haiku 5.5, Gemini 3.1 Lite & Grok 4.20',
          'Nano Banana 2 Lite Images · 5 MB uploads · Top-Up ready',
        ],
        videoWeekly: 0,
        videoMonthly: 0,
        fairUseCap: 0.15,
      },
      {
        id: 'plan-starter',
        name: 'Starter',
        targetAudience: 'Students, daily chat, coding & image creation',
        monthlyPriceUsd: 2.5,
        yearlyPriceUsd: 24,
        monthlyCredits: 1_000_000,
        maxFileSizeMb: 15,
        features: [
          'No daily or weekly limit · 1M/mo credits',
          'Use credits freely across Chat, Code Studio & Image Studio',
          'GPT-6.1 Terra & Pro, Gemini 4 Hydrogen, 3.8 Flash & Grok 4.3/4.7',
          'Nano Banana 2 & 2.1 Images · 15 MB uploads · Top-Up ready',
        ],
        videoWeekly: 0,
        videoMonthly: 0,
        fairUseCap: 1.5,
      },
      {
        id: 'plan-pro',
        name: 'Pro',
        targetAudience: 'Freelancers, developers, research & video creators',
        monthlyPriceUsd: 6,
        yearlyPriceUsd: 57.6,
        monthlyCredits: 2_500_000,
        maxFileSizeMb: 30,
        features: [
          'No daily or weekly limit · 2.5M/mo credits',
          'Use credits freely for Chat, Coding, Images & Motion Video',
          'GPT-6.2 Sol & Pro, Claude Sonnet 5.5, Gemini 4 Neon & Grok 4.7',
          'Nano Banana 3, GPT-5 Image & Omni 1.1 Video · 30 MB uploads',
        ],
        videoWeekly: 2,
        videoMonthly: 5,
        fairUseCap: 3.6,
      },
      {
        id: 'plan-business',
        name: 'Business',
        targetAudience: 'Full-stack engineers, teams & heavy AI workloads',
        monthlyPriceUsd: 12,
        yearlyPriceUsd: 115.2,
        monthlyCredits: 5_500_000,
        maxFileSizeMb: 50,
        features: [
          '275k/day · 1.38M/wk · 5.5M/mo credits',
          'Full access: Chat, App Builder, 4K Images & Motion Video',
          'GPT-6.2 Astra, Claude Opus 5.5 & Gemini 4 Carbon',
          'Nano Banana Pro, GPT-5.4 Image 2 & Omni 1.2 Video · 50 MB uploads',
        ],
        videoWeekly: 4,
        videoMonthly: 12,
        fairUseCap: 7.2,
      },
      {
        id: 'plan-business-ultra',
        name: 'Agency',
        targetAudience: 'Agencies & power builders · Maximum daily & weekly limits',
        monthlyPriceUsd: 20,
        yearlyPriceUsd: 192,
        monthlyCredits: 10_000_000,
        maxFileSizeMb: 100,
        features: [
          '500k/day · 2.5M/wk · 10M/mo credits',
          'Maximum daily & weekly limits · All Studios unlocked',
          'ALL Ultra-Flagships: GPT-6.2 Astra Pro, Claude Mythos/Fable & Gemini 4 Argon',
          'Priority 4K Image, Omni 1.2 Video & 3-AI Trio · 100 MB uploads',
        ],
        videoWeekly: 10,
        videoMonthly: 30,
        fairUseCap: 12,
      },
    ];

    const getQuotaStmt = await db.prepare(
      'SELECT quota_limits_json, tier_level FROM subscription_plans WHERE id = ?'
    );
    const updatePlanStmt = db.prepare(`
      UPDATE subscription_plans
      SET name = ?,
          target_audience = ?,
          monthly_price_usd = ?,
          yearly_price_usd = ?,
          monthly_credits = ?,
          max_file_size_mb = ?,
          features_json = ?,
          quota_limits_json = ?,
          is_active = 1,
          updated_at = ?
      WHERE id = ?
    `);
    const upsertSettingStmt = db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );

    await db.transaction(async () => {
      for (const p of planUpdates) {
        const existing = await getQuotaStmt.get(p.id) as
          | { quota_limits_json: string; tier_level: number }
          | undefined;
        if (!existing) continue;
        let currentQuota: Record<string, unknown> = {};
        try {
          currentQuota = JSON.parse(existing.quota_limits_json || '{}') as Record<string, unknown>;
        } catch {
          currentQuota = {};
        }
        const mergedQuota = parsePlanQuotaLimits(
          {
            ...currentQuota,
            weeklyVideos: p.videoWeekly,
            monthlyVideos: p.videoMonthly,
            fairUseMaxMonthlyApiCostUsd: p.fairUseCap,
          },
          p.id,
          existing.tier_level
        );
        await updatePlanStmt.run(
          p.name,
          p.targetAudience,
          p.monthlyPriceUsd,
          p.yearlyPriceUsd,
          p.monthlyCredits,
          p.maxFileSizeMb,
          JSON.stringify(p.features),
          JSON.stringify(mergedQuota),
          now,
          p.id
        );
      }
      await upsertSettingStmt.run('screenshotMonthlyPlansSyncV1', 'true', now);
      const existingLocalMod = await db
        .prepare("SELECT value FROM system_settings WHERE key = 'localAdminModifiedAt'")
        .get() as { value: string } | undefined;
      if (existingLocalMod?.value) {
        await upsertSettingStmt.run('localAdminModifiedAt', now, now);
      }
    });

  }

  // One-time migration: unify OpenRouter gross profit margin to 50% (2x multiplier) across chat, text & media
  const margin50Migrated = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'profitMargin50SyncV1'")
    .get() as { value: string } | undefined;
  if (!margin50Migrated) {
    const upsertSettingStmt = await db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    await upsertSettingStmt.run('openrouterProfitMarginPercent', '50', now);
    await upsertSettingStmt.run('profitMargin50SyncV1', 'true', now);
    const existingLocalMod = await db
      .prepare("SELECT value FROM system_settings WHERE key = 'localAdminModifiedAt'")
      .get() as { value: string } | undefined;
    if (existingLocalMod?.value) {
      await upsertSettingStmt.run('localAdminModifiedAt', now, now);
    }
  }

  // Sanitize any accidentally prefixed model keys (e.g. leading '~' in '~z-ai/glm-latest:free')
  const tildeModels = await db
    .prepare("SELECT id, model_key FROM ai_models WHERE model_key LIKE '~%'")
    .all() as Array<{ id: string; model_key: string }>;
  for (const row of tildeModels) {
    const cleanedKey = row.model_key.replace(/^~+/, '').trim();
    if (!cleanedKey) {
      await db.prepare('DELETE FROM ai_models WHERE id = ?').run(row.id);
      continue;
    }
    const dup = await db
      .prepare('SELECT id FROM ai_models WHERE LOWER(model_key) = LOWER(?) AND id != ? LIMIT 1')
      .get(cleanedKey, row.id) as { id: string } | undefined;
    if (dup) {
      await db.prepare('DELETE FROM ai_models WHERE id = ?').run(row.id);
    } else {
      await db
        .prepare('UPDATE ai_models SET model_key = ?, updated_at = ? WHERE id = ?')
        .run(cleanedKey, now, row.id);
    }
  }
}

export async function getSystemSettings(): Promise<Record<string, string>> {
  const rows = await db.prepare('SELECT key, value FROM system_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map: Record<string, string> = {};
  for (const row of rows) map[row.key] = row.value;
  return map;
}

let suppressAdminModifiedTracking = false;

export async function markLocalAdminModified(): Promise<void> {
  if (suppressAdminModifiedTracking) return;
  const nowIso = new Date().toISOString();
  await db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('localAdminModifiedAt', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(nowIso, nowIso);
  try {

  } catch {
    // Ignore checkpoint errors if WAL mode is not active
  }
}

export async function withSuppressedAdminModifiedTracking<T>(fn: () => Promise<T> | T): Promise<T> {
  const prev = suppressAdminModifiedTracking;
  suppressAdminModifiedTracking = true;
  try {
    return await fn();
  } finally {
    suppressAdminModifiedTracking = prev;
  }
}

export async function getProviderFamilyVisibility(): Promise<ProviderFamilyVisibilityMap> {
  const raw = await getSystemSettings();
  return parseProviderFamilyVisibility(raw.providerFamilyVisibility);
}

export async function saveProviderFamilyVisibility(
  patch: Partial<ProviderFamilyVisibilityMap>
): Promise<ProviderFamilyVisibilityMap> {
  const current = await getProviderFamilyVisibility();
  const next = parseProviderFamilyVisibility({ ...current, ...patch });
  const nowIso = new Date().toISOString();
  await db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('providerFamilyVisibility', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify(next), nowIso);
  await markLocalAdminModified();
  return next;
}

export async function getProviderFamilyBranding(): Promise<ProviderFamilyBrandingMap> {
  const raw = await getSystemSettings();
  return parseProviderFamilyBranding(raw.providerFamilyBranding);
}

export async function saveProviderFamilyBranding(
  familyId: string,
  override: ProviderFamilyBrandOverride | null
): Promise<ProviderFamilyBrandingMap> {
  const current = await getProviderFamilyBranding();
  const normalizedKey = familyId.trim().toLowerCase();
  const next: ProviderFamilyBrandingMap = { ...current };
  if (!override) {
    delete next[normalizedKey];
  } else {
    const clean = sanitizeProviderFamilyBrandOverride(override);
    if (clean) {
      next[normalizedKey] = clean;
    } else {
      delete next[normalizedKey];
    }
  }
  const validated = parseProviderFamilyBranding(next);
  const nowIso = new Date().toISOString();
  await db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('providerFamilyBranding', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify(validated), nowIso);
  await markLocalAdminModified();
  return validated;
}

export async function getPromoCampaignConfig(): Promise<PromoCampaignConfig> {
  const raw = await getSystemSettings();
  return parsePromoCampaign(raw.promoCampaign);
}

export async function savePromoCampaignConfig(cfg: PromoCampaignConfig): Promise<PromoCampaignConfig> {
  const clean = parsePromoCampaign(cfg);
  const nowIso = new Date().toISOString();
  await db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('promoCampaign', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify(clean), nowIso);
  await markLocalAdminModified();
  return await getPromoCampaignConfig();
}

export async function getRuntimeConfig() {
  const raw = await getSystemSettings();
  const parsedGuestLimit = Number.parseInt(raw.guestChatLimit ?? '5', 10);
  const guestChatLimit = Number.isFinite(parsedGuestLimit)
    ? Math.max(0, Math.min(100, parsedGuestLimit))
    : 5;

  return {
    maintenanceMode: raw.maintenanceMode === 'true',
    maintenanceMessage:
      raw.maintenanceMessage?.trim() ||
      'SostaAI is undergoing scheduled maintenance. Please check back shortly.',
    announcementEnabled: raw.announcementEnabled === 'true',
    announcementText: raw.announcementText?.trim() || '',
    guestChatEnabled: raw.guestChatEnabled !== 'false',
    guestChatLimit,
    voiceChatEnabled: raw.voiceChatEnabled !== 'false',
    imageStudioEnabled: raw.imageStudioEnabled !== 'false',
    videoStudioEnabled: raw.videoStudioEnabled !== 'false',
    fileUploadEnabled: raw.fileUploadEnabled !== 'false',
    defaultNewUserModelId: raw.defaultNewUserModelId?.trim() || 'mdl-or-gpt6-luna',
    backgroundModelId: raw.backgroundModelId?.trim() || 'auto',
    appColorTheme: normalizeAppColorTheme(raw.appColorTheme),
    openrouterProfitMarginPercent: clampProfitMarginPercent(
      raw.openrouterProfitMarginPercent ?? DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT
    ),
    globalSystemPrompt: raw.globalSystemPrompt?.trim() || '',
    providerFamilyVisibility: parseProviderFamilyVisibility(raw.providerFamilyVisibility),
    providerFamilyBranding: await getProviderFamilyBranding(),
    promoCampaign: await getPromoCampaignConfig(),
    creditPacks: await getCreditPacks(),
    yearlyDiscountBadgePercent: await getYearlyDiscountBadgePercent(),
    trioAgentConfig: await getTrioAgentConfig(),
  };
}

export async function getYearlyDiscountBadgePercent(): Promise<number> {
  const raw = await getSystemSettings();
  if (raw.yearlyDiscountBadgePercent === undefined) return 20;
  const parsed = Number.parseInt(raw.yearlyDiscountBadgePercent, 10);
  if (!Number.isFinite(parsed)) return 20;
  return Math.max(0, Math.min(90, parsed));
}

export async function saveYearlyDiscountBadgePercent(percent: number): Promise<number> {
  const clamped = Math.max(0, Math.min(90, Math.round(Number(percent) || 0)));
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('yearlyDiscountBadgePercent', String(clamped), nowIso);
  await markLocalAdminModified();
  return clamped;
}

export const DEFAULT_CREDIT_PACKS: CreditPackRecord[] = [
  {
    id: 'pack-starter',
    name: 'Starter Top-Up',
    credits: 150_000,
    priceUsd: 1.0,
    description: 'Entry credit pack for quick chats & daily tasks. Never expires.',
    isActive: true,
  },
  {
    id: 'pack-value',
    name: 'Value Top-Up',
    credits: 500_000,
    priceUsd: 3.0,
    description: 'Great value top-up for regular AI chat & writing. Never expires.',
    isActive: true,
  },
  {
    id: 'pack-popular',
    name: 'Popular Top-Up',
    credits: 900_000,
    priceUsd: 5.0,
    badge: 'Best Value',
    description: 'Most popular pack for coding, study & multi-model chat. Never expires.',
    isActive: true,
  },
  {
    id: 'pack-pro',
    name: 'Pro Top-Up',
    credits: 2_000_000,
    priceUsd: 10.0,
    description: 'High-volume credit pack for heavy developers & creators.',
    isActive: true,
  },
  {
    id: 'pack-studio',
    name: 'Studio Top-Up',
    credits: 5_500_000,
    priceUsd: 25.0,
    badge: 'Pro Choice',
    description: 'Built for Motion Studio, Deep Research & full-stack app building.',
    isActive: true,
  },
  {
    id: 'pack-business',
    name: 'Business Top-Up',
    credits: 12_000_000,
    priceUsd: 50.0,
    description: 'Team-scale credit pool with generous bonus credits.',
    isActive: true,
  },
  {
    id: 'pack-enterprise',
    name: 'Enterprise Top-Up',
    credits: 26_000_000,
    priceUsd: 100.0,
    badge: 'Max Bonus',
    description: 'Maximum value $100 credit reserve for agencies & power users.',
    isActive: true,
  },
];

export function normalizeCreditPacks(raw: unknown): CreditPackRecord[] {
  if (!Array.isArray(raw)) return DEFAULT_CREDIT_PACKS;
  const cleaned = raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 60) : `pack-${idx + 1}`,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 60) : `Credit Pack ${idx + 1}`,
      credits: Math.max(1000, Math.min(50_000_000, Math.round(Number(item.credits) || 50_000))),
      priceUsd: Math.max(0.25, Math.min(5000, Math.round((Number(item.priceUsd) || 1) * 100) / 100)),
      badge: typeof item.badge === 'string' && item.badge.trim() ? item.badge.trim().slice(0, 32) : undefined,
      description: typeof item.description === 'string' && item.description.trim() ? item.description.trim().slice(0, 180) : undefined,
      isActive: item.isActive !== false,
    }));
  return cleaned.length > 0 ? cleaned : DEFAULT_CREDIT_PACKS;
}

export async function getCreditPacks(): Promise<CreditPackRecord[]> {
  const raw = await getSystemSettings();
  if (!raw.creditPacksJson) return DEFAULT_CREDIT_PACKS;
  try {
    return normalizeCreditPacks(JSON.parse(raw.creditPacksJson));
  } catch {
    return DEFAULT_CREDIT_PACKS;
  }
}

export async function saveCreditPacks(packs: CreditPackRecord[]): Promise<CreditPackRecord[]> {
  const normalized = normalizeCreditPacks(packs);
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('creditPacksJson', JSON.stringify(normalized), nowIso);
  await markLocalAdminModified();
  return normalized;
}

export async function getTrioAgentConfig(): Promise<TrioAgentConfig> {
  const raw = await getSystemSettings();
  return normalizeTrioAgentConfig(raw.trioAgentConfigJson);
}

export async function saveTrioAgentConfig(config: TrioAgentConfig): Promise<TrioAgentConfig> {
  const normalized = normalizeTrioAgentConfig(config);
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('trioAgentConfigJson', JSON.stringify(normalized), nowIso);
  await markLocalAdminModified();
  return normalized;
}

export async function getVisualBrowserConfig(): Promise<VisualBrowserConfig> {
  const raw = await getSystemSettings();
  return normalizeVisualBrowserConfig(raw.visualBrowserConfigJson);
}

export async function saveVisualBrowserConfig(config: VisualBrowserConfig): Promise<VisualBrowserConfig> {
  const normalized = normalizeVisualBrowserConfig(config);
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('visualBrowserConfigJson', JSON.stringify(normalized), nowIso);
  await markLocalAdminModified();
  return normalized;
}

export async function getMotionVideoConfig(): Promise<MotionVideoAdminConfig> {
  const raw = await getSystemSettings();
  return normalizeMotionVideoConfig(raw.motionVideoConfigJson);
}

export async function saveMotionVideoConfig(config: MotionVideoAdminConfig): Promise<MotionVideoAdminConfig> {
  const normalized = normalizeMotionVideoConfig(config);
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('motionVideoConfigJson', JSON.stringify(normalized), nowIso);
  await markLocalAdminModified();
  return normalized;
}

export async function getFileStudioConfig(): Promise<FileStudioAdminConfig> {
  const raw = await getSystemSettings();
  return normalizeFileStudioConfig(raw.fileStudioConfigJson);
}

export async function saveFileStudioConfig(config: FileStudioAdminConfig): Promise<FileStudioAdminConfig> {
  const normalized = normalizeFileStudioConfig(config);
  const nowIso = new Date().toISOString();
  await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('fileStudioConfigJson', JSON.stringify(normalized), nowIso);
  await markLocalAdminModified();
  return normalized;
}

function parseAccountType(rawVal: string | undefined): ManualAccountType {
  if (rawVal === 'merchant' || rawVal === 'agent') return rawVal;
  return 'personal';
}

export async function getManualPaymentConfig(): Promise<ManualPaymentConfig> {
  const raw = await getSystemSettings();
  const parsedRate = Number.parseFloat(raw.manualBdtRate ?? String(DEFAULT_MANUAL_BDT_RATE));
  const bdtRate =
    Number.isFinite(parsedRate) && parsedRate >= 50 && parsedRate <= 500
      ? Math.round(parsedRate)
      : DEFAULT_MANUAL_BDT_RATE;

  return {
    enabled: raw.manualPaymentEnabled !== 'false',
    bkashEnabled: raw.manualBkashEnabled !== 'false',
    bkashNumber: raw.manualBkashNumber?.trim() || '',
    bkashAccountType: parseAccountType(raw.manualBkashAccountType),
    nagadEnabled: raw.manualNagadEnabled !== 'false',
    nagadNumber: raw.manualNagadNumber?.trim() || '',
    nagadAccountType: parseAccountType(raw.manualNagadAccountType),
    bdtRate,
    instructions:
      raw.manualPaymentInstructions?.trim() ||
      'Send the exact BDT amount using bKash or Nagad, then enter your sender mobile number and Transaction ID (TrxID) below. Your plan activates immediately once verified by the admin.',
  };
}

export async function saveManualPaymentConfig(cfg: ManualPaymentConfig): Promise<ManualPaymentConfig> {
  const nowIso = new Date().toISOString();
  const upsert = await db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  const cleanBkash = cfg.bkashNumber.trim() ? normalizeBdMobileNumber(cfg.bkashNumber) : '';
  const cleanNagad = cfg.nagadNumber.trim() ? normalizeBdMobileNumber(cfg.nagadNumber) : '';
  const safeRate =
    Number.isFinite(cfg.bdtRate) && cfg.bdtRate >= 50 && cfg.bdtRate <= 500
      ? Math.round(cfg.bdtRate)
      : DEFAULT_MANUAL_BDT_RATE;

  await db.transaction(async () => {
    await upsert.run('manualPaymentEnabled', String(Boolean(cfg.enabled)), nowIso);
    await upsert.run('manualBkashEnabled', String(Boolean(cfg.bkashEnabled)), nowIso);
    await upsert.run('manualBkashNumber', cleanBkash, nowIso);
    await upsert.run('manualBkashAccountType', parseAccountType(cfg.bkashAccountType), nowIso);
    await upsert.run('manualNagadEnabled', String(Boolean(cfg.nagadEnabled)), nowIso);
    await upsert.run('manualNagadNumber', cleanNagad, nowIso);
    await upsert.run('manualNagadAccountType', parseAccountType(cfg.nagadAccountType), nowIso);
    await upsert.run('manualBdtRate', String(safeRate), nowIso);
    await upsert.run('manualPaymentInstructions', cfg.instructions.trim().slice(0, 600), nowIso);
  });

  await markLocalAdminModified();
  return await getManualPaymentConfig();
}

export async function hydratePaymentConfigFromFirestore(): Promise<boolean> {
  const current = await getManualPaymentConfig();
  if (current.bkashNumber.trim() || current.nagadNumber.trim()) {
    return false;
  }

  let projectId = '';
  let databaseId = '(default)';
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return false;
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    projectId = (cfg.projectId || '').trim();
    databaseId = (cfg.firestoreDatabaseId || '(default)').trim();
  } catch {
    return false;
  }

  if (!projectId) return false;

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/appConfig/payments`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const payload = (await res.json()) as {
      fields?: Record<
        string,
        {
          booleanValue?: boolean;
          stringValue?: string;
          integerValue?: string;
          doubleValue?: number;
        }
      >;
    };
    const f = payload.fields;
    if (!f) return false;

    const bkashNumber = (f.bkashNumber?.stringValue || '').trim();
    const nagadNumber = (f.nagadNumber?.stringValue || '').trim();
    if (!bkashNumber && !nagadNumber) return false;

    const rawRate = Number(
      f.bdtRate?.doubleValue ?? f.bdtRate?.integerValue ?? DEFAULT_MANUAL_BDT_RATE
    );
    const bdtRate =
      Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500
        ? Math.round(rawRate)
        : DEFAULT_MANUAL_BDT_RATE;

    await saveManualPaymentConfig({
      enabled: f.enabled?.booleanValue !== false,
      bkashEnabled: f.bkashEnabled?.booleanValue !== false,
      bkashNumber,
      bkashAccountType: parseAccountType(f.bkashAccountType?.stringValue),
      nagadEnabled: f.nagadEnabled?.booleanValue !== false,
      nagadNumber,
      nagadAccountType: parseAccountType(f.nagadAccountType?.stringValue),
      bdtRate,
      instructions: (f.instructions?.stringValue || current.instructions).trim().slice(0, 600),
    });
    return true;
  } catch {
    return false;
  }
}

export async function logAdminActivity(params: {
  adminUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  await db.prepare(`
    INSERT INTO admin_activity_logs (id, admin_user_id, action, target_type, target_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'alog-' + crypto.randomUUID(),
    params.adminUserId,
    params.action,
    params.targetType,
    params.targetId,
    JSON.stringify(params.details ?? {}),
    new Date().toISOString()
  );
  await markLocalAdminModified();
}

// ============================================================================
// MCP (Model Context Protocol) Configuration & Server Store Helpers
// ============================================================================

export const DEFAULT_MCP_GLOBAL_CONFIG: McpGlobalConfig = {
  enabled: true,
  allowCustomUserServers: true,
  allowedPlanSlugs: ['starter', 'pro', 'business', 'agency'],
  maxCustomServersPerUser: 5,
  maxToolCallsPerTurn: 6,
};

function sanitizePlanSlugList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const slug = String(item || '').trim().toLowerCase();
    if (slug && slug.length <= 64 && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

export function normalizeMcpGlobalConfig(raw: unknown): McpGlobalConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const maxCustom = Number(obj.maxCustomServersPerUser);
  const maxCalls = Number(obj.maxToolCallsPerTurn);
  return {
    enabled: obj.enabled !== false,
    allowCustomUserServers: obj.allowCustomUserServers !== false,
    allowedPlanSlugs: sanitizePlanSlugList(obj.allowedPlanSlugs),
    maxCustomServersPerUser: Number.isFinite(maxCustom)
      ? Math.max(0, Math.min(25, Math.round(maxCustom)))
      : DEFAULT_MCP_GLOBAL_CONFIG.maxCustomServersPerUser,
    maxToolCallsPerTurn: Number.isFinite(maxCalls)
      ? Math.max(1, Math.min(16, Math.round(maxCalls)))
      : DEFAULT_MCP_GLOBAL_CONFIG.maxToolCallsPerTurn,
  };
}

export async function getMcpGlobalConfig(): Promise<McpGlobalConfig> {
  const raw = await getSystemSettings();
  if (!raw.mcpGlobalConfigJson) return { ...DEFAULT_MCP_GLOBAL_CONFIG };
  try {
    return normalizeMcpGlobalConfig(JSON.parse(raw.mcpGlobalConfigJson));
  } catch {
    return { ...DEFAULT_MCP_GLOBAL_CONFIG };
  }
}

export async function saveMcpGlobalConfig(cfg: Partial<McpGlobalConfig>): Promise<McpGlobalConfig> {
  const merged = normalizeMcpGlobalConfig({ ...await getMcpGlobalConfig(), ...cfg });
  const nowIso = new Date().toISOString();
  await db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('mcpGlobalConfigJson', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(JSON.stringify(merged), nowIso);
  await markLocalAdminModified();
  return merged;
}

export function isPlanAllowedForMcp(
  planSlug: string,
  allowedPlanSlugs: string[],
  isAdmin = false
): boolean {
  if (isAdmin) return true;
  if (!allowedPlanSlugs || allowedPlanSlugs.length === 0) return true;
  return allowedPlanSlugs.includes(planSlug.trim().toLowerCase());
}

function safeParseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function mapMcpServerRow(row: Record<string, unknown>): McpServerRecord {
  const connectorType = String(row.connector_type || 'remote_http') as McpConnectorType;
  const discoveredRaw = safeParseJsonArray<McpToolSummary>(row.discovered_tools_json);
  const discoveredTools =
    discoveredRaw.length > 0
      ? discoveredRaw
      : connectorType !== 'remote_http'
      ? getBuiltinToolsForConnector(connectorType)
      : [];

  const rawStatus = String(row.last_status || 'untested');
  const lastStatus: McpServerRecord['lastStatus'] =
    rawStatus === 'connected' || rawStatus === 'ok'
      ? 'connected'
      : rawStatus === 'ready'
      ? 'ready'
      : rawStatus === 'error'
      ? 'error'
      : 'untested';

  const name = String(row.name || 'MCP Server');

  return {
    id: String(row.id),
    scope: row.scope === 'user' ? 'user' : 'global',
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    slug: sanitizeMcpSlug(name),
    name,
    description: String(row.description || ''),
    connectorType,
    endpointUrl: String(row.endpoint_url || ''),
    authHeaderName: row.auth_header_name ? String(row.auth_header_name) : 'Authorization',
    hasAuthHeader: Boolean(row.auth_header_encrypted && String(row.auth_header_encrypted).trim()),
    enabled: Boolean(row.is_enabled),
    allowedPlanSlugs: sanitizePlanSlugList(safeParseJsonArray<string>(row.allowed_plan_slugs_json)),
    discoveredTools,
    lastTestedAt: row.last_tested_at ? String(row.last_tested_at) : null,
    lastStatus,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function listAccessibleMcpServersForUser(
  userId: string,
  planSlug: string,
  isAdmin = false
): Promise<McpServerRecord[]> {
  const globalRows = await db
    .prepare(
      `SELECT * FROM mcp_servers
       WHERE scope = 'global' AND is_enabled = 1
       ORDER BY is_verified DESC, created_at ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const userRows = await db
    .prepare(
      `SELECT * FROM mcp_servers
       WHERE scope = 'user' AND owner_user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const accessibleGlobal = globalRows
    .map(mapMcpServerRow)
    .filter((srv) => isPlanAllowedForMcp(planSlug, srv.allowedPlanSlugs, isAdmin));

  const ownServers = userRows.map(mapMcpServerRow);
  return [...accessibleGlobal, ...ownServers];
}

export async function loadDecryptedMcpServersByIds(params: {
  userId: string;
  planSlug: string;
  isAdmin?: boolean;
  serverIds: string[];
}): Promise<DecryptedMcpServer[]> {
  const cfg = await getMcpGlobalConfig();
  if (!cfg.enabled && !params.isAdmin) return [];
  if (!isPlanAllowedForMcp(params.planSlug, cfg.allowedPlanSlugs, Boolean(params.isAdmin))) {
    return [];
  }

  const uniqueIds = Array.from(
    new Set(params.serverIds.map((id) => String(id || '').trim()).filter(Boolean))
  ).slice(0, 8);
  if (uniqueIds.length === 0) return [];

  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = await db
    .prepare(`SELECT * FROM mcp_servers WHERE id IN (${placeholders})`)
    .all(...uniqueIds) as Array<Record<string, unknown>>;

  const result: DecryptedMcpServer[] = [];
  for (const row of rows) {
    if (!row.is_enabled) continue;
    const isGlobal = row.scope === 'global';
    const isOwn = row.scope === 'user' && String(row.owner_user_id || '') === params.userId;
    if (!isGlobal && !isOwn) continue;
    if (!isGlobal && !cfg.allowCustomUserServers && !params.isAdmin) continue;

    const mapped = mapMcpServerRow(row);
    if (isGlobal && !isPlanAllowedForMcp(params.planSlug, mapped.allowedPlanSlugs, Boolean(params.isAdmin))) {
      continue;
    }

    const authHeaderValue =
      typeof row.auth_header_encrypted === 'string' && row.auth_header_encrypted.trim()
        ? decryptMcpSecret(row.auth_header_encrypted)
        : '';

    result.push({
      id: mapped.id,
      slug: mapped.slug,
      name: mapped.name,
      description: mapped.description,
      connectorType: mapped.connectorType,
      endpointUrl: mapped.endpointUrl,
      authHeaderName: mapped.authHeaderName,
      authHeaderValue,
      discoveredTools: mapped.discoveredTools,
    });
  }

  return result;
}

export async function getDeletedUserEmails(): Promise<string[]> {
  const row = await db
    .prepare("SELECT value FROM system_settings WHERE key = 'deletedUserEmailsJson' LIMIT 1")
    .get() as { value?: string } | undefined;
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((item) => String(item || '').trim().toLowerCase())
          .filter((email) => email.includes('@') && email.length <= 254)
      )
    ).slice(0, 200);
  } catch {
    return [];
  }
}

export async function saveDeletedUserEmails(emails: string[]): Promise<void> {
  const normalized = Array.from(
    new Set(
      emails
        .map((item) => String(item || '').trim().toLowerCase())
        .filter((email) => email.includes('@') && email.length <= 254)
    )
  ).slice(0, 200);
  await db.prepare(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES ('deletedUserEmailsJson', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(JSON.stringify(normalized), new Date().toISOString());
}

export async function recordDeletedUserEmail(email: string): Promise<void> {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean.includes('@')) return;
  const current = (await getDeletedUserEmails()).filter((item) => item !== clean);
  current.unshift(clean);
  await saveDeletedUserEmails(current.slice(0, 200));
}

export async function removeDeletedUserEmail(email: string): Promise<void> {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean.includes('@')) return;
  const current = await getDeletedUserEmails();
  if (!current.includes(clean)) return;
  await saveDeletedUserEmails(current.filter((item) => item !== clean));
}

export function mapUserSkillRow(row: Record<string, unknown>): UserSkillRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name || 'Custom Skill'),
    description: String(row.description || ''),
    instructions: String(row.instructions || ''),
    sourceType: normalizeSkillSourceType(row.source_type, 'custom'),
    isEnabled: Boolean(row.is_enabled),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function listUserSkills(userId: string): Promise<UserSkillRecord[]> {
  const rows = await db
    .prepare(
      `SELECT * FROM user_skills
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map(mapUserSkillRow);
}

export async function loadOwnedActiveSkillsByIds(
  userId: string,
  skillIds: string[]
): Promise<UserSkillRecord[]> {
  const uniqueIds = Array.from(
    new Set(
      skillIds
        .map((id) => String(id || '').trim())
        .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
    )
  ).slice(0, MAX_ACTIVE_SKILLS_PER_CHAT);
  if (uniqueIds.length === 0) return [];

  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = await db
    .prepare(
      `SELECT * FROM user_skills
       WHERE user_id = ? AND is_enabled = 1 AND id IN (${placeholders})`
    )
    .all(userId, ...uniqueIds) as Array<Record<string, unknown>>;

  const byId = new Map(rows.map((r) => [String(r.id), mapUserSkillRow(r)]));
  return uniqueIds
    .map((id) => byId.get(id))
    .filter((skill): skill is UserSkillRecord => Boolean(skill && skill.instructions.trim()));
}

export function formatActiveSkillsSystemBlock(skills: UserSkillRecord[]): string {
  if (!skills || skills.length === 0) return '';
  let remainingChars = MAX_COMBINED_SKILL_CHARS;
  const sections: string[] = [];

  for (const skill of skills) {
    if (remainingChars <= 120) break;
    const header = `### Active Skill: ${skill.name}${skill.description ? `\nPurpose: ${skill.description}` : ''}`;
    const body = skill.instructions.trim().slice(0, Math.max(0, remainingChars - header.length - 4));
    if (!body) continue;
    const block = `${header}\n${body}`;
    sections.push(block);
    remainingChars -= block.length;
  }

  if (sections.length === 0) return '';
  return [
    'Active User Custom Skills & Instructions (Follow these active skills faithfully across your response unless contradicted by platform safety rules):',
    ...sections,
  ].join('\n\n');
}

export interface PersistedPreviewSessionFile {
  path: string;
  language: string;
  content: string;
  isScaffold?: boolean;
}

export interface PersistedPreviewSessionRecord {
  sessionId: string;
  title: string;
  kind: 'html' | 'react' | 'svg';
  framework: string;
  entryFilePath?: string;
  files: PersistedPreviewSessionFile[];
  routes: string[];
  compileError?: string;
  updatedAt: string;
}

let previewSessionsTableReady: Promise<void> | null = null;

async function ensurePreviewSessionsTable(): Promise<void> {
  if (!previewSessionsTableReady) {
    previewSessionsTableReady = (async () => {
      await ensureDbBackendReady();
      await db.exec(`
        CREATE TABLE IF NOT EXISTS preview_sessions (
          session_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'react',
          framework TEXT NOT NULL DEFAULT 'nextjs',
          entry_file_path TEXT,
          files_json TEXT NOT NULL,
          routes_json TEXT NOT NULL DEFAULT '["/"]',
          compile_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_preview_sessions_updated ON preview_sessions(updated_at DESC);
      `);
    })().catch((err) => {
      previewSessionsTableReady = null;
      throw err;
    });
  }
  await previewSessionsTableReady;
}

export async function savePersistentPreviewSession(params: {
  sessionId: string;
  title: string;
  kind: 'html' | 'react' | 'svg';
  framework?: string;
  entryFilePath?: string;
  files: PersistedPreviewSessionFile[];
  routes: string[];
  compileError?: string;
}): Promise<void> {
  const cleanId = String(params.sessionId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  if (!cleanId || !Array.isArray(params.files) || params.files.length === 0) return;

  await ensurePreviewSessionsTable();
  const nowIso = new Date().toISOString();
  const filesJson = JSON.stringify(params.files);
  const routesJson = JSON.stringify(Array.isArray(params.routes) && params.routes.length > 0 ? params.routes : ['/']);

  await db
    .prepare(
      `INSERT INTO preview_sessions (
         session_id, title, kind, framework, entry_file_path,
         files_json, routes_json, compile_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         title = excluded.title,
         kind = excluded.kind,
         framework = excluded.framework,
         entry_file_path = excluded.entry_file_path,
         files_json = excluded.files_json,
         routes_json = excluded.routes_json,
         compile_error = excluded.compile_error,
         updated_at = excluded.updated_at`
    )
    .run(
      cleanId,
      String(params.title || 'App Preview').slice(0, 160),
      params.kind === 'html' || params.kind === 'svg' ? params.kind : 'react',
      String(params.framework || 'nextjs').slice(0, 40),
      params.entryFilePath ? String(params.entryFilePath).slice(0, 240) : null,
      filesJson,
      routesJson,
      params.compileError ? String(params.compileError).slice(0, 4000) : null,
      nowIso,
      nowIso
    );

  // Keep storage bounded to latest 400 preview sessions
  await db
    .prepare(
      `DELETE FROM preview_sessions
       WHERE session_id NOT IN (
         SELECT session_id FROM preview_sessions ORDER BY updated_at DESC LIMIT 400
       )`
    )
    .run()
    .catch(() => {});
}

export async function loadPersistentPreviewSession(
  rawSessionId: string
): Promise<PersistedPreviewSessionRecord | null> {
  const cleanId = String(rawSessionId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  if (!cleanId) return null;

  await ensurePreviewSessionsTable();
  const row = (await db
    .prepare(
      `SELECT session_id, title, kind, framework, entry_file_path,
              files_json, routes_json, compile_error, updated_at
       FROM preview_sessions
       WHERE session_id = ?`
    )
    .get(cleanId)) as Record<string, unknown> | undefined;

  if (!row) return null;

  let files: PersistedPreviewSessionFile[] = [];
  let routes: string[] = ['/'];
  try {
    const parsedFiles = JSON.parse(String(row.files_json || '[]'));
    if (Array.isArray(parsedFiles)) {
      files = parsedFiles.filter(
        (f): f is PersistedPreviewSessionFile =>
          Boolean(f && typeof f.path === 'string' && typeof f.content === 'string')
      );
    }
  } catch {
    return null;
  }
  if (files.length === 0) return null;

  try {
    const parsedRoutes = JSON.parse(String(row.routes_json || '["/"]'));
    if (Array.isArray(parsedRoutes) && parsedRoutes.length > 0) {
      routes = parsedRoutes.map((r) => String(r));
    }
  } catch {
    routes = ['/'];
  }

  const rawKind = String(row.kind || 'react');
  const kind: 'html' | 'react' | 'svg' =
    rawKind === 'html' || rawKind === 'svg' ? rawKind : 'react';

  return {
    sessionId: String(row.session_id || cleanId),
    title: String(row.title || 'App Preview'),
    kind,
    framework: String(row.framework || 'nextjs'),
    entryFilePath:
      typeof row.entry_file_path === 'string' && row.entry_file_path.trim()
        ? row.entry_file_path
        : undefined,
    files,
    routes,
    compileError:
      typeof row.compile_error === 'string' && row.compile_error.trim()
        ? row.compile_error
        : undefined,
    updatedAt: String(row.updated_at || ''),
  };
}
