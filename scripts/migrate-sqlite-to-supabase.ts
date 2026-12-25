import 'dotenv/config';
import Database from 'better-sqlite3';
import path from 'node:path';
import { getPgPool } from '../server/pgDb';

const TABLES_IN_ORDER = [
  'subscription_plans',
  'users',
  'sessions',
  'otp_challenges',
  'ai_providers',
  'ai_models',
  'projects',
  'conversations',
  'messages',
  'workspace_files',
  'subscriptions',
  'usage_logs',
  'archived_usage_rollups',
  'credit_transactions',
  'payments',
  'system_settings',
  'admin_activity_logs',
  'guest_usage',
  'admin_login_attempts',
  'admin_security_events',
  'media_gallery',
  'mcp_servers',
  'motion_video_jobs',
  'file_studio_items',
  'user_skills',
  'user_memories',
  'user_custom_instructions',
  'project_knowledge_docs',
  'project_knowledge_chunks',
  'deep_research_runs',
  'code_execution_logs',
  'shared_conversations',
  'daily_bonus_claims',
  'referral_rewards',
  'user_assistants',
  'user_behavior_brain',
  'smart_brain_cache',
] as const;

async function migrate() {
  const dbPath = path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH || './data/zelora.db'
  );
  const sqlite = new Database(dbPath, { readonly: true });
  const pool = getPgPool();

  console.log(`[Migrate] Reading SQLite from ${dbPath}...`);

  for (const table of TABLES_IN_ORDER) {
    const exists = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) {
      console.log(`- Skipping ${table} (not in SQLite)`);
      continue;
    }

    const rows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<
      string,
      unknown
    >[];
    if (rows.length === 0) {
      console.log(`- ${table}: 0 rows`);
      continue;
    }

    const columns = Object.keys(rows[0]);
    const quotedCols = columns.map((c) => `"${c}"`).join(', ');
    const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
    const insertSql = `INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

    let inserted = 0;
    for (const row of rows) {
      const values = columns.map((c) => row[c] ?? null);
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await pool.query(insertSql, values);
          inserted += res.rowCount ?? 0;
          break;
        } catch (err) {
          if (attempt === 2) throw err;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }

    console.log(`- ${table}: ${inserted}/${rows.length} rows migrated`);
  }

  sqlite.close();
  await pool.end();
  console.log('[Migrate] Done!');
}

migrate().catch((err) => {
  console.error('[Migrate] Failed:', err);
  process.exit(1);
});
