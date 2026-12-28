import { AsyncLocalStorage } from 'node:async_hooks';
import dns from 'node:dns';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';

// Parse PostgreSQL int8 (COUNT(*), SUM(...), BIGINT) as JS numbers (safe up to 9e15)
types.setTypeParser(20, (val) => parseInt(val, 10));

const requireFromHere = createRequire(import.meta.url);
const sqliteTxStorage = new AsyncLocalStorage<{ depth: number }>();
const pgTxStorage = new AsyncLocalStorage<{ client: PoolClient; depth: number }>();

type DbBackend = 'pg' | 'sqlite';

let pool: Pool | null = null;
let sqliteInstance: BetterSqlite3.Database | null = null;
let sqliteTxQueue: Promise<unknown> = Promise.resolve();
let sqliteSavepointSeq = 0;
let pgSavepointSeq = 0;
let activeBackend: DbBackend | null = null;
let backendReadyPromise: Promise<DbBackend> | null = null;

function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function usePostgresBackend(): boolean {
  if (activeBackend !== null) return activeBackend === 'pg';
  return hasDatabaseUrl();
}

function normalizePgConnectionConfig(raw: string): {
  connectionString: string;
  ssl: undefined | { rejectUnauthorized: boolean };
  targetLabel: string;
} {
  let isLocal = raw.includes('localhost') || raw.includes('127.0.0.1');
  let disableSsl = false;
  let cleanedUrl = raw;
  let targetLabel = 'configured PostgreSQL host';

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname;
    const port = parsed.port || '5432';
    isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    targetLabel = `${host}:${port}`;

    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') {
      disableSsl = true;
    } else if (sslMode) {
      // Strip sslmode so pg-connection-string v2/v3 does not override ssl.rejectUnauthorized: false
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('uselibpqcompat');
      cleanedUrl = parsed.toString();
    }
  } catch {
    // Keep raw string if URL parsing fails
  }

  return {
    connectionString: cleanedUrl,
    ssl: isLocal || disableSsl ? undefined : { rejectUnauthorized: false },
    targetLabel,
  };
}

/**
 * Returns a shared PostgreSQL connection pool configured from DATABASE_URL.
 * Uses SSL when connecting to hosted databases such as Supabase.
 */
export function getPgPool(): Pool {
  if (pool) return pool;
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(
      'DATABASE_URL is not set. Add your Supabase Transaction/Session Pooler URI to .env.'
    );
  }

  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch {
    // Ignore on runtimes that restrict DNS ordering
  }

  const { connectionString, ssl } = normalizePgConnectionConfig(raw);

  pool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
    keepAlive: true,
    allowExitOnIdle: true,
    ssl,
  });

  pool.on('error', (err) => {
    console.error('[pgDb] Idle pool client error:', err.message);
  });

  return pool;
}

/**
 * Probes PostgreSQL once on startup when DATABASE_URL is configured.
 * If PostgreSQL is unreachable (e.g. timeout, IPv6-only direct host, or paused project),
 * falls back cleanly to local SQLite so the server stays online instead of crashing.
 */
export async function ensureDbBackendReady(): Promise<DbBackend> {
  if (activeBackend !== null) return activeBackend;
  if (backendReadyPromise) return backendReadyPromise;

  backendReadyPromise = (async (): Promise<DbBackend> => {
    const raw = process.env.DATABASE_URL?.trim();
    if (!raw) {
      activeBackend = 'sqlite';
      getSqliteDb();
      return 'sqlite';
    }

    const { targetLabel } = normalizePgConnectionConfig(raw);
    try {
      const candidatePool = getPgPool();
      await candidatePool.query('SELECT 1');
      activeBackend = 'pg';
      return 'pg';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isDirectSupabase =
        targetLabel.includes('.supabase.co:5432') &&
        !targetLabel.includes('pooler.supabase.com');
      const hint = isDirectSupabase
        ? ' Hint: Supabase direct connections (db.*.supabase.co:5432) are IPv6-only; use the Session/Transaction Pooler URI (pooler.supabase.com:6543).'
        : '';
      console.warn(
        `[pgDb] Could not connect to PostgreSQL (${targetLabel}): ${message}.${hint} Falling back to local SQLite so the server can start.`
      );
      if (pool) {
        const failedPool = pool;
        pool = null;
        await failedPool.end().catch(() => {});
      }
      activeBackend = 'sqlite';
      getSqliteDb();
      return 'sqlite';
    } finally {
      backendReadyPromise = null;
    }
  })();

  return backendReadyPromise;
}

function getSqliteDb(): BetterSqlite3.Database {
  if (sqliteInstance) return sqliteInstance;
  const dbPath = path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH?.trim() || './data/zelora.db'
  );
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const Database = requireFromHere('better-sqlite3') as typeof BetterSqlite3;
  const instance = new Database(dbPath);
  instance.pragma('journal_mode = WAL');
  instance.pragma('busy_timeout = 5000');
  instance.pragma('foreign_keys = ON');
  sqliteInstance = instance;
  console.warn(
    hasDatabaseUrl()
      ? `[pgDb] Using local SQLite fallback database at ${dbPath}.`
      : `[pgDb] DATABASE_URL is not set; using local SQLite database at ${dbPath}.`
  );
  return instance;
}

/**
 * Translates PostgreSQL-only syntax used in queries (currently ILIKE) into
 * SQLite-compatible SQL outside quoted literals and comments.
 */
function toSqliteSql(sql: string): string {
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];

    if (ch === "'") {
      out += ch;
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === "'") {
          if (i < len && sql[i] === "'") {
            out += sql[i];
            i++;
          } else {
            break;
          }
        }
      }
      continue;
    }

    if (ch === '"') {
      out += ch;
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === '"') break;
      }
      continue;
    }

    if (ch === '-' && i + 1 < len && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') {
        out += sql[i];
        i++;
      }
      continue;
    }

    if (ch === '/' && i + 1 < len && sql[i + 1] === '*') {
      out += '/*';
      i += 2;
      while (i < len) {
        if (sql[i] === '*' && i + 1 < len && sql[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        out += sql[i];
        i++;
      }
      continue;
    }

    if (
      (ch === 'I' || ch === 'i') &&
      sql.slice(i, i + 5).toUpperCase() === 'ILIKE'
    ) {
      const prev = i > 0 ? sql[i - 1] : ' ';
      const next = i + 5 < len ? sql[i + 5] : ' ';
      if (!/[a-zA-Z0-9_]/.test(prev) && !/[a-zA-Z0-9_]/.test(next)) {
        out += 'LIKE';
        i += 5;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

function normalizeSqliteParams(params: unknown[]): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

/**
 * Converts SQLite-style `?` parameter placeholders (outside quoted strings/comments)
 * to PostgreSQL `$1, $2, ...` placeholders and translates `INSERT OR IGNORE INTO`
 * to `INSERT INTO ... ON CONFLICT DO NOTHING`.
 */
export function toPgSql(sql: string): string {
  let out = '';
  let paramIndex = 0;
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];

    // Single-quoted string literal
    if (ch === "'") {
      out += ch;
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === "'") {
          if (i < len && sql[i] === "'") {
            out += sql[i];
            i++;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === '"') break;
      }
      continue;
    }

    // Line comment
    if (ch === '-' && i + 1 < len && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') {
        out += sql[i];
        i++;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && i + 1 < len && sql[i + 1] === '*') {
      out += '/*';
      i += 2;
      while (i < len) {
        if (sql[i] === '*' && i + 1 < len && sql[i + 1] === '/') {
          out += '*/';
          i += 2;
          break;
        }
        out += sql[i];
        i++;
      }
      continue;
    }

    if (ch === '?') {
      paramIndex += 1;
      out += `$${paramIndex}`;
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  // Translate INSERT OR IGNORE INTO -> INSERT INTO ... ON CONFLICT DO NOTHING
  if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out)) {
    out = out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(out)) {
      const trimmed = out.trimEnd();
      if (trimmed.endsWith(';')) {
        out = `${trimmed.slice(0, -1)} ON CONFLICT DO NOTHING;`;
      } else {
        out = `${trimmed} ON CONFLICT DO NOTHING`;
      }
    }
  }

  return out;
}

export interface PgStatement {
  get<T extends QueryResultRow = Record<string, unknown>>(
    ...params: unknown[]
  ): Promise<T | undefined>;
  all<T extends QueryResultRow = Record<string, unknown>>(
    ...params: unknown[]
  ): Promise<T[]>;
  run(...params: unknown[]): Promise<{ changes: number }>;
}

export interface PgDbClient {
  prepare(sql: string): PgStatement;
  get<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T | undefined>;
  all<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
}

function makeClientAdapter(executor: Pool | PoolClient): PgDbClient {
  const adapter: PgDbClient = {
    prepare(sql: string): PgStatement {
      return {
        get: <T extends QueryResultRow = Record<string, unknown>>(...params: unknown[]) =>
          adapter.get<T>(sql, ...params),
        all: <T extends QueryResultRow = Record<string, unknown>>(...params: unknown[]) =>
          adapter.all<T>(sql, ...params),
        run: (...params: unknown[]) => adapter.run(sql, ...params),
      };
    },
    async get<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      const res = await executor.query<T>(toPgSql(sql), params);
      return res.rows[0];
    },
    async all<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T[]> {
      const res = await executor.query<T>(toPgSql(sql), params);
      return res.rows;
    },
    async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
      const res = await executor.query(toPgSql(sql), params);
      return { changes: res.rowCount ?? 0 };
    },
    async exec(sql: string): Promise<void> {
      await executor.query(sql);
    },
  };
  return adapter;
}

function makeSqliteClientAdapter(sqlite: BetterSqlite3.Database): PgDbClient {
  const adapter: PgDbClient = {
    prepare(sql: string): PgStatement {
      return {
        get: <T extends QueryResultRow = Record<string, unknown>>(...params: unknown[]) =>
          adapter.get<T>(sql, ...params),
        all: <T extends QueryResultRow = Record<string, unknown>>(...params: unknown[]) =>
          adapter.all<T>(sql, ...params),
        run: (...params: unknown[]) => adapter.run(sql, ...params),
      };
    },
    async get<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | undefined> {
      const stmt = sqlite.prepare(toSqliteSql(sql));
      return stmt.get(...normalizeSqliteParams(params)) as T | undefined;
    },
    async all<T extends QueryResultRow = Record<string, unknown>>(
      sql: string,
      ...params: unknown[]
    ): Promise<T[]> {
      const stmt = sqlite.prepare(toSqliteSql(sql));
      return stmt.all(...normalizeSqliteParams(params)) as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
      const stmt = sqlite.prepare(toSqliteSql(sql));
      const res = stmt.run(...normalizeSqliteParams(params));
      return { changes: res.changes ?? 0 };
    },
    async exec(sql: string): Promise<void> {
      sqlite.exec(toSqliteSql(sql));
    },
  };
  return adapter;
}

function getActiveAdapter(): PgDbClient {
  if (usePostgresBackend()) {
    const activePgTx = pgTxStorage.getStore();
    return makeClientAdapter(activePgTx ? activePgTx.client : getPgPool());
  }
  return makeSqliteClientAdapter(getSqliteDb());
}

export const pgDb: PgDbClient & {
  transaction<T>(fn: (tx: PgDbClient) => Promise<T>): Promise<T>;
} = {
  prepare(sql: string): PgStatement {
    return getActiveAdapter().prepare(sql);
  },
  get<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T | undefined> {
    return getActiveAdapter().get<T>(sql, ...params);
  },
  all<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T[]> {
    return getActiveAdapter().all<T>(sql, ...params);
  },
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    return getActiveAdapter().run(sql, ...params);
  },
  exec(sql: string): Promise<void> {
    return getActiveAdapter().exec(sql);
  },
  async transaction<T>(fn: (tx: PgDbClient) => Promise<T>): Promise<T> {
    if (!usePostgresBackend()) {
      const sqlite = getSqliteDb();
      const adapter = makeSqliteClientAdapter(sqlite);
      const current = sqliteTxStorage.getStore();
      if (current) {
        const sp = `sp_${++sqliteSavepointSeq}`;
        sqlite.exec(`SAVEPOINT ${sp}`);
        try {
          const result = await sqliteTxStorage.run(
            { depth: current.depth + 1 },
            () => fn(adapter)
          );
          sqlite.exec(`RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          sqlite.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          sqlite.exec(`RELEASE SAVEPOINT ${sp}`);
          throw err;
        }
      }
      const runTx = async (): Promise<T> => {
        sqlite.exec('BEGIN');
        try {
          const result = await sqliteTxStorage.run({ depth: 1 }, () => fn(adapter));
          sqlite.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            sqlite.exec('ROLLBACK');
          } catch {
            // ignore rollback error if transaction already closed
          }
          throw err;
        }
      };
      const next = sqliteTxQueue.then(runTx, runTx);
      sqliteTxQueue = next.catch(() => {});
      return next;
    }

    const currentPgTx = pgTxStorage.getStore();
    if (currentPgTx) {
      const sp = `sp_pg_${++pgSavepointSeq}`;
      const adapter = makeClientAdapter(currentPgTx.client);
      await currentPgTx.client.query(`SAVEPOINT ${sp}`);
      try {
        const result = await pgTxStorage.run(
          { client: currentPgTx.client, depth: currentPgTx.depth + 1 },
          () => fn(adapter)
        );
        await currentPgTx.client.query(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        try {
          await currentPgTx.client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          await currentPgTx.client.query(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // ignore savepoint rollback error if connection already aborted
        }
        throw err;
      }
    }

    const client = await getPgPool().connect();
    try {
      await client.query('BEGIN');
      const result = await pgTxStorage.run({ client, depth: 1 }, () =>
        fn(makeClientAdapter(client))
      );
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error if connection already closed
      }
      throw err;
    } finally {
      client.release();
    }
  },
};

/**
 * Executes a parameterized PostgreSQL query and returns all rows.
 */
export async function pgQuery<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await getPgPool().query<T>(sql, params);
  return result.rows;
}

/**
 * Executes a parameterized PostgreSQL query and returns the first row or null.
 */
export async function pgQueryOne<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<T | null> {
  const result = await getPgPool().query<T>(sql, params);
  return result.rows[0] ?? null;
}

/**
 * Executes a parameterized write statement and returns the affected row count.
 */
export async function pgExecute(
  sql: string,
  params: unknown[] = []
): Promise<number> {
  const result = await getPgPool().query(sql, params);
  return result.rowCount ?? 0;
}

/**
 * Runs a callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
export async function pgWithTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verifies connectivity to PostgreSQL and returns true if healthy.
 */
export async function checkPostgresConnection(): Promise<boolean> {
  if (!process.env.DATABASE_URL?.trim()) return false;
  await getPgPool().query('SELECT 1');
  return true;
}
