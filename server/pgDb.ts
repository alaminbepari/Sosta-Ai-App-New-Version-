import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';

// Parse PostgreSQL int8 (COUNT(*), SUM(...), BIGINT) as JS numbers (safe up to 9e15)
types.setTypeParser(20, (val) => parseInt(val, 10));

let pool: Pool | null = null;

/**
 * Returns a shared PostgreSQL connection pool configured from DATABASE_URL.
 * Uses SSL when connecting to hosted databases such as Supabase.
 */
export function getPgPool(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Add your Supabase Transaction/Session Pooler URI to .env.'
    );
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  pool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });

  pool.on('error', (err) => {
    console.error('[pgDb] Idle pool client error:', err.message);
  });

  return pool;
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

export const pgDb: PgDbClient & {
  transaction<T>(fn: (tx: PgDbClient) => Promise<T>): Promise<T>;
} = {
  prepare(sql: string): PgStatement {
    return makeClientAdapter(getPgPool()).prepare(sql);
  },
  get<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T | undefined> {
    return makeClientAdapter(getPgPool()).get<T>(sql, ...params);
  },
  all<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T[]> {
    return makeClientAdapter(getPgPool()).all<T>(sql, ...params);
  },
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    return makeClientAdapter(getPgPool()).run(sql, ...params);
  },
  exec(sql: string): Promise<void> {
    return makeClientAdapter(getPgPool()).exec(sql);
  },
  async transaction<T>(fn: (tx: PgDbClient) => Promise<T>): Promise<T> {
    const client = await getPgPool().connect();
    try {
      await client.query('BEGIN');
      const result = await fn(makeClientAdapter(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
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
