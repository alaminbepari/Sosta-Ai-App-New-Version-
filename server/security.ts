import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db';
import { clearAdminFirebaseTokenByUser } from './firebaseVerify';

export interface AuthenticatedUserRow {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  credits_balance: number;
  plan_id: string;
  billing_cycle: 'monthly' | 'yearly';
  cycle_renews_at: string;
  default_model_id: string;
  created_at: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUserRow;
      sessionTokenHash?: string;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export const ADMIN_SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours for admin sessions
export const USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for standard users

let cachedSessionSigningKey: Buffer | null = null;
async function getSessionSigningKey(): Promise<Buffer> {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  if (cachedSessionSigningKey) {
    return cachedSessionSigningKey;
  }
  try {
    const row = await db
      .prepare("SELECT value FROM system_settings WHERE key = 'session_signing_secret'")
      .get() as { value: string } | undefined;
    const existing = row?.value?.trim();
    if (existing) {
      cachedSessionSigningKey = crypto.createHash('sha256').update(existing).digest();
      return cachedSessionSigningKey;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    await db.prepare(
      "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('session_signing_secret', ?, ?)"
    ).run(generated, new Date().toISOString());
    const storedRow = await db
      .prepare("SELECT value FROM system_settings WHERE key = 'session_signing_secret'")
      .get() as { value: string } | undefined;
    const finalSecret = storedRow?.value?.trim() || generated;
    cachedSessionSigningKey = crypto.createHash('sha256').update(finalSecret).digest();
    return cachedSessionSigningKey;
  } catch {
    cachedSessionSigningKey = crypto.randomBytes(32);
    return cachedSessionSigningKey;
  }
}

interface SignedSessionPayload {
  uid: string;
  role: 'user' | 'admin';
  iat: number;
  exp: number;
  jti: string;
}

async function createSignedSessionToken(payload: SignedSessionPayload): Promise<string> {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', await getSessionSigningKey()).update(encoded).digest('hex');
  return `v2.${encoded}.${sig}`;
}

export async function verifySignedSessionToken(token: string): Promise<SignedSessionPayload | null> {
  if (!token.startsWith('v2.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, providedSig] = parts;
  if (!encoded || !providedSig || !/^[0-9a-f]{64}$/i.test(providedSig)) {
    return null;
  }
  try {
    const expectedSig = crypto
      .createHmac('sha256', await getSessionSigningKey())
      .update(encoded)
      .digest('hex');
    const providedBuf = Buffer.from(providedSig, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (providedBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SignedSessionPayload>;
    if (
      typeof decoded.uid !== 'string' ||
      !decoded.uid ||
      (decoded.role !== 'user' && decoded.role !== 'admin') ||
      typeof decoded.iat !== 'number' ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.jti !== 'string'
    ) {
      return null;
    }
    return decoded as SignedSessionPayload;
  } catch {
    return null;
  }
}

const revokedTokenHashes = new Map<string, number>();
const revokedBeforeByUserId = new Map<string, number>();

export function markTokenRevoked(tokenOrHash: string, isHash = false): void {
  const tokenHash = isHash ? tokenOrHash : hashSessionToken(tokenOrHash);
  const now = Date.now();
  revokedTokenHashes.set(tokenHash, now);
  if (revokedTokenHashes.size > 10_000) {
    const cutoff = now - USER_SESSION_TTL_MS;
    for (const [k, ts] of revokedTokenHashes.entries()) {
      if (ts < cutoff) revokedTokenHashes.delete(k);
    }
  }
  const expiresAt = new Date(now + USER_SESSION_TTL_MS).toISOString();
  void db
    .prepare('INSERT OR IGNORE INTO revoked_sessions (token_hash, expires_at) VALUES (?, ?)')
    .run(tokenHash, expiresAt)
    .catch(() => {
      // Non-fatal if DB is not yet initialized in isolated unit tests
    });
}

export async function revokeUserSessions(userId: string, keepTokenHash?: string): Promise<number> {
  clearAdminFirebaseTokenByUser(userId, keepTokenHash);
  const now = Date.now();
  revokedBeforeByUserId.set(userId, now);
  try {
    await db
      .prepare('UPDATE users SET sessions_revoked_before = ? WHERE id = ?')
      .run(now, userId);
  } catch {
    // Non-fatal if column is absent in isolated unit tests
  }
  if (keepTokenHash) {
    return (
      await db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .run(userId, keepTokenHash)
    ).changes;
  }
  return (await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)).changes;
}

export async function createSession(
  userId: string,
  options?: { role?: 'user' | 'admin'; revokeExisting?: boolean }
): Promise<{ token: string; expiresAt: string; maxAgeSec: number }> {
  if (options?.revokeExisting) {
    await revokeUserSessions(userId);
  }
  const role: 'user' | 'admin' = options?.role === 'admin' ? 'admin' : 'user';
  const ttlMs = role === 'admin' ? ADMIN_SESSION_TTL_MS : USER_SESSION_TTL_MS;
  const nowMs = Date.now();
  const expiresMs = nowMs + ttlMs;
  const token = await createSignedSessionToken({
    uid: userId,
    role,
    iat: nowMs,
    exp: expiresMs,
    jti: crypto.randomBytes(12).toString('hex'),
  });
  const tokenHash = hashSessionToken(token);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(expiresMs).toISOString();
  await db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, nowIso);
  return { token, expiresAt, maxAgeSec: Math.floor(ttlMs / 1000) };
}

export const SESSION_COOKIE_NAME = 'zelora_session';

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function normalizeHostForComparison(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.replace(/:443$/, '').replace(/:80$/, '');
}

export function isSecureHttpRequest(params: {
  secureFlag?: boolean;
  forwardedProto?: string;
  origin?: string;
  referer?: string;
  forwardedHost?: string;
  appUrl?: string;
}): boolean {
  const forwardedProto = String(params.forwardedProto || '').toLowerCase();
  const origin = String(params.origin || '').toLowerCase();
  const referer = String(params.referer || '').toLowerCase();
  const forwardedHost = String(params.forwardedHost || '').trim();
  const appUrl = String(params.appUrl || '').toLowerCase();

  return Boolean(
    params.secureFlag ||
      forwardedProto.includes('https') ||
      origin.startsWith('https://') ||
      referer.startsWith('https://') ||
      (forwardedHost && appUrl.startsWith('https://'))
  );
}

function isSecureRequest(req: Request): boolean {
  return isSecureHttpRequest({
    secureFlag: req.secure,
    forwardedProto: String(req.headers['x-forwarded-proto'] || ''),
    origin: String(req.headers.origin || ''),
    referer: String(req.headers.referer || ''),
    forwardedHost: String(req.headers['x-forwarded-host'] || ''),
    appUrl: process.env.APP_URL,
  });
}

export function isAllowedSameOrigin(params: {
  origin?: string;
  hostHeader?: string;
  forwardedHost?: string;
  appUrl?: string;
}): boolean {
  const origin = params.origin;
  if (!origin) return true;

  try {
    const parsedOrigin = new URL(origin);
    const originHost = normalizeHostForComparison(parsedOrigin.host);
    const forwardedHost = normalizeHostForComparison(
      String(params.forwardedHost || '').split(',')[0] || ''
    );
    const hostHeader = normalizeHostForComparison(String(params.hostHeader || ''));

    let appUrlHost = '';
    if (params.appUrl) {
      try {
        appUrlHost = normalizeHostForComparison(new URL(params.appUrl).host);
      } catch {
        appUrlHost = '';
      }
    }

    const allowedHosts = new Set([forwardedHost, hostHeader, appUrlHost].filter(Boolean));
    const isLocalOrigin =
      originHost.startsWith('localhost:') ||
      originHost === 'localhost' ||
      originHost.startsWith('127.0.0.1:') ||
      originHost === '127.0.0.1';

    if (
      allowedHosts.has(originHost) ||
      (isLocalOrigin &&
        (hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1')))
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  maxAgeSec = 604800
): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(60, Math.floor(maxAgeSec))}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifySameOriginMutation(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const origin = req.headers.origin;
  let candidateOrigin = typeof origin === 'string' ? origin.trim() : '';
  if (!candidateOrigin && typeof req.headers.referer === 'string' && req.headers.referer.trim()) {
    try {
      candidateOrigin = new URL(req.headers.referer.trim()).origin;
    } catch {
      res.status(403).json({ error: 'Malformed request referer blocked by security policy.' });
      return;
    }
  }

  if (candidateOrigin) {
    const allowed = isAllowedSameOrigin({
      origin: candidateOrigin,
      hostHeader: String(req.headers.host || ''),
      forwardedHost: String(req.headers['x-forwarded-host'] || ''),
      appUrl: process.env.APP_URL,
    });

    if (allowed) {
      next();
      return;
    }

    res.status(403).json({ error: 'Cross-origin request blocked by security policy.' });
    return;
  }

  // Only when neither Origin nor Referer is sent, block explicit cross-site Fetch Metadata
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ error: 'Cross-site request blocked by security policy.' });
    return;
  }

  next();
}

function extractSessionCandidates(req: Request): { bearerToken: string | null; cookieToken: string | null } {
  let bearerToken: string | null = null;
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.length > 10) {
      bearerToken = token;
    }
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawCookie = cookies[SESSION_COOKIE_NAME]?.trim();
  const cookieToken = rawCookie && rawCookie.length > 10 ? rawCookie : null;
  return { bearerToken, cookieToken };
}

export function extractBearerToken(req: Request): string | null {
  const { bearerToken, cookieToken } = extractSessionCandidates(req);
  return bearerToken ?? cookieToken;
}

export interface SessionLookupResult {
  row?: AuthenticatedUserRow & { expires_at: string };
  tokenHash: string;
  expired: boolean;
  revoked: boolean;
}

export async function authenticateSessionToken(token: string): Promise<SessionLookupResult> {
  const tokenHash = hashSessionToken(token);
  if (revokedTokenHashes.has(tokenHash)) {
    return { tokenHash, expired: false, revoked: true };
  }

  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.credits_balance, u.plan_id,
              u.billing_cycle, u.cycle_renews_at, u.default_model_id, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (AuthenticatedUserRow & { expires_at: string }) | undefined;

  const nowMs = Date.now();
  if (row) {
    const expiresMs = Date.parse(row.expires_at);
    if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return { tokenHash, expired: true, revoked: false };
    }

    // Sliding TTL renewal when past 50% of session lifetime
    const ttlMs = row.role === 'admin' ? ADMIN_SESSION_TTL_MS : USER_SESSION_TTL_MS;
    if (expiresMs - nowMs < ttlMs * 0.5) {
      const nextExpiresAt = new Date(nowMs + ttlMs).toISOString();
      try {
        await db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(nextExpiresAt, tokenHash);
        row.expires_at = nextExpiresAt;
      } catch {
        // Ignore transient SQLite lock on sliding refresh
      }
    }

    return { row, tokenHash, expired: false, revoked: false };
  }

  // Check persistent revocation table before falling back to stateless v2 token
  try {
    const revokedRow = await db
      .prepare('SELECT 1 AS ok FROM revoked_sessions WHERE token_hash = ?')
      .get(tokenHash);
    if (revokedRow) {
      revokedTokenHashes.set(tokenHash, nowMs);
      return { tokenHash, expired: false, revoked: true };
    }
  } catch {
    // Ignore if table not present in minimal unit-test fixtures
  }

  // Fallback: verify stateless HMAC-signed v2 session token & re-hydrate SQLite sessions row if user exists
  const signed = await verifySignedSessionToken(token);
  if (!signed) {
    return { tokenHash, expired: false, revoked: false };
  }
  if (signed.exp <= nowMs) {
    return { tokenHash, expired: true, revoked: false };
  }
  const revokedBefore = revokedBeforeByUserId.get(signed.uid);
  if (revokedBefore !== undefined && signed.iat <= revokedBefore) {
    return { tokenHash, expired: false, revoked: true };
  }

  const userRow = await db
    .prepare(
      `SELECT id, email, name, role, status, credits_balance, plan_id,
              billing_cycle, cycle_renews_at, default_model_id, created_at,
              sessions_revoked_before
       FROM users
       WHERE id = ?`
    )
    .get(signed.uid) as (AuthenticatedUserRow & { sessions_revoked_before?: number | null }) | undefined;

  if (!userRow) {
    return { tokenHash, expired: false, revoked: false };
  }
  if (
    userRow.sessions_revoked_before != null &&
    signed.iat <= Number(userRow.sessions_revoked_before)
  ) {
    revokedBeforeByUserId.set(signed.uid, Number(userRow.sessions_revoked_before));
    return { tokenHash, expired: false, revoked: true };
  }

  const ttlMs = userRow.role === 'admin' ? ADMIN_SESSION_TTL_MS : USER_SESSION_TTL_MS;
  const refreshedExpiresAt = new Date(Math.max(signed.exp, nowMs + ttlMs * 0.5)).toISOString();
  try {
    await db.prepare(
      'INSERT OR IGNORE INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(tokenHash, userRow.id, refreshedExpiresAt, new Date(signed.iat).toISOString());
  } catch {
    // Non-fatal if DB insert is skipped
  }

  return {
    row: { ...userRow, expires_at: refreshedExpiresAt },
    tokenHash,
    expired: false,
    revoked: false,
  };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { bearerToken, cookieToken } = extractSessionCandidates(req);
    if (!bearerToken && !cookieToken) {
      res.status(401).json({ code: 'SESSION_INVALID', error: 'Authentication required. Please sign in.' });
      return;
    }

    let matched: SessionLookupResult | null = null;
    let shouldClearCookie = false;

    if (bearerToken) {
      const resBearer = await authenticateSessionToken(bearerToken);
      if (resBearer.row) {
        matched = resBearer;
      } else if (cookieToken === bearerToken && (resBearer.expired || resBearer.revoked)) {
        shouldClearCookie = true;
      }
    }

    if (!matched && cookieToken && cookieToken !== bearerToken) {
      const resCookie = await authenticateSessionToken(cookieToken);
      if (resCookie.row) {
        matched = resCookie;
      } else if (resCookie.expired || resCookie.revoked) {
        shouldClearCookie = true;
      }
    }

    if (!matched || !matched.row) {
      if (shouldClearCookie) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({
        code: 'SESSION_INVALID',
        error: matched?.expired
          ? 'Session expired. Please sign in again.'
          : 'Invalid or expired session. Please sign in again.',
      });
      return;
    }

    if (matched.row.status === 'suspended') {
      res.status(403).json({ error: 'Your account has been suspended. Contact support for assistance.' });
      return;
    }

    req.authUser = matched.row;
    req.sessionTokenHash = matched.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const { bearerToken, cookieToken } = extractSessionCandidates(req);
    const candidates = [bearerToken, cookieToken].filter(
      (token, idx, arr): token is string => Boolean(token) && arr.indexOf(token) === idx
    );

    for (const token of candidates) {
      const resLookup = await authenticateSessionToken(token);
      if (resLookup.row && resLookup.row.status !== 'suspended') {
        req.authUser = resLookup.row;
        req.sessionTokenHash = resLookup.tokenHash;
        return next();
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  await requireAuth(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    if (!req.authUser || req.authUser.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

// In-memory sliding window rate limiter with automatic stale bucket pruning
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const MAX_RATE_BUCKETS = 5000;

function pruneExpiredRateBuckets(now: number): void {
  if (rateBuckets.size < MAX_RATE_BUCKETS) return;
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) {
      rateBuckets.delete(k);
    }
  }
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const userKey = req.authUser?.id || ip;
    const key = `${options.keyPrefix}:${userKey}`;
    const now = Date.now();
    pruneExpiredRateBuckets(now);
    const bucket = rateBuckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (bucket.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    bucket.count += 1;
    next();
  };
}
