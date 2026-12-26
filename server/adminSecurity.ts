import crypto from 'node:crypto';
import { ADMIN_PORTAL_PATH, normalizeAdminPortalPath } from '../shared/billingLogic';
import { db, getSystemSettings } from './db';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const ADMIN_LOCKOUT_THRESHOLD = 5;
export const ADMIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function generateTotpCode(secretBase32: string, timeMs = Date.now(), stepSec = 30): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  providedCode: string,
  timeMs = Date.now(),
  windowSteps = 1
): boolean {
  const cleaned = providedCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;
  const providedBuf = Buffer.from(cleaned, 'utf8');

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = generateTotpCode(secretBase32, timeMs + delta * 30_000);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function buildTotpUri(params: {
  secret: string;
  accountName: string;
  issuer: string;
}): string {
  const issuerEnc = encodeURIComponent(params.issuer);
  const labelEnc = encodeURIComponent(`${params.issuer}:${params.accountName}`);
  return `otpauth://totp/${labelEnc}?secret=${encodeURIComponent(params.secret)}&issuer=${issuerEnc}&algorithm=SHA1&digits=6&period=30`;
}

export function maskEmailForLog(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf('@');
  if (at <= 1) return '***';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export function isAdminAccessPinRequired(): boolean {
  return Boolean(process.env.ADMIN_ACCESS_PIN && process.env.ADMIN_ACCESS_PIN.trim().length > 0);
}

export function verifyAdminAccessPin(providedPin: string | undefined): boolean {
  const configured = process.env.ADMIN_ACCESS_PIN?.trim();
  if (!configured) return true;
  if (!providedPin) return false;
  const expected = crypto.createHash('sha256').update(configured).digest();
  const actual = crypto.createHash('sha256').update(providedPin.trim()).digest();
  return crypto.timingSafeEqual(expected, actual);
}

export async function getActiveAdminPortalPath(): Promise<string> {
  const settings = await getSystemSettings();
  const raw = settings.adminPortalPath?.trim() || process.env.ADMIN_PORTAL_PATH?.trim() || ADMIN_PORTAL_PATH;
  const check = normalizeAdminPortalPath(raw);
  return check.valid ? check.normalized : ADMIN_PORTAL_PATH;
}

export async function matchesActiveAdminPortalPath(pathname: string): Promise<boolean> {
  const candidate = (pathname.trim().replace(/\/+$/, '') || '/').toLowerCase();
  const active = (await getActiveAdminPortalPath()).toLowerCase();
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(active).digest();
  return crypto.timingSafeEqual(a, b);
}

export const ADMIN_IP_SPRAY_THRESHOLD = 15;

export function getClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}): string {
  // Prefer Express's trusted req.ip (respects `trust proxy: 1`), which resists client-spoofed leading XFF entries.
  const directIp = (req.ip || '').replace(/^::ffff:/, '').trim();
  if (directIp) return directIp.slice(0, 80);

  const xff = req.headers?.['x-forwarded-for'];
  const rawXff = Array.isArray(xff) ? xff[xff.length - 1] : xff;
  if (rawXff && typeof rawXff === 'string') {
    const parts = rawXff
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const rightmost = parts[parts.length - 1];
    if (rightmost) return rightmost.replace(/^::ffff:/, '').slice(0, 80);
  }
  return (req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '').slice(0, 80);
}

function isLoopbackIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '').trim();
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost';
}

function makeLockKeySpecs(ip: string, identifier?: string): Array<{ key: string; threshold: number }> {
  const cleanIp = (ip || 'unknown').replace(/^::ffff:/, '').trim();
  const specs: Array<{ key: string; threshold: number }> = [];
  if (identifier && identifier.trim()) {
    const normEmail = identifier.trim().toLowerCase();
    // Strict 5-attempt lockout per (IP + email) pair so an attacker cannot lock out the real admin from another IP
    specs.push({ key: `pair:${cleanIp}:${normEmail}`, threshold: ADMIN_LOCKOUT_THRESHOLD });
  }
  // IP-wide spray protection (higher threshold; skip loopback proxy addresses when email is already scoped)
  if (!isLoopbackIp(cleanIp) || specs.length === 0) {
    specs.push({
      key: `ip:${cleanIp}`,
      threshold: specs.length === 0 ? ADMIN_LOCKOUT_THRESHOLD : ADMIN_IP_SPRAY_THRESHOLD,
    });
  }
  return specs;
}

export async function checkAdminLockout(ip: string, identifier?: string): Promise<{
  locked: boolean;
  retryAfterSec: number;
}> {
  const specs = makeLockKeySpecs(ip, identifier);
  const now = Date.now();
  let maxRemainingMs = 0;

  for (const { key } of specs) {
    const row = await db
      .prepare('SELECT locked_until FROM admin_login_attempts WHERE attempt_key = ?')
      .get(key) as { locked_until: string | null } | undefined;
    if (row?.locked_until) {
      const untilMs = Date.parse(row.locked_until);
      if (!Number.isNaN(untilMs) && untilMs > now) {
        maxRemainingMs = Math.max(maxRemainingMs, untilMs - now);
      }
    }
  }

  if (maxRemainingMs > 0) {
    return { locked: true, retryAfterSec: Math.max(1, Math.ceil(maxRemainingMs / 1000)) };
  }
  return { locked: false, retryAfterSec: 0 };
}

export async function recordAdminLoginFailure(ip: string, identifier?: string): Promise<{
  locked: boolean;
  remainingAttempts: number;
  retryAfterSec: number;
}> {
  const specs = makeLockKeySpecs(ip, identifier);
  const nowIso = new Date().toISOString();
  let minRemaining = ADMIN_LOCKOUT_THRESHOLD;
  let locked = false;

  await db.transaction(async () => {
    for (const { key, threshold } of specs) {
      const existing = await db
        .prepare('SELECT failed_count, locked_until FROM admin_login_attempts WHERE attempt_key = ?')
        .get(key) as { failed_count: number; locked_until: string | null } | undefined;

      let nextCount = (existing?.failed_count ?? 0) + 1;
      if (existing?.locked_until && Date.parse(existing.locked_until) <= Date.now()) {
        nextCount = 1;
      }

      const shouldLock = nextCount >= threshold;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + ADMIN_LOCKOUT_DURATION_MS).toISOString()
        : null;

      await db.prepare(`
        INSERT INTO admin_login_attempts (attempt_key, failed_count, locked_until, last_ip, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(attempt_key) DO UPDATE SET
          failed_count = excluded.failed_count,
          locked_until = excluded.locked_until,
          last_ip = excluded.last_ip,
          updated_at = excluded.updated_at
      `).run(key, nextCount, lockedUntil, ip || 'unknown', nowIso);

      minRemaining = Math.min(minRemaining, Math.max(0, threshold - nextCount));
      if (shouldLock) locked = true;
    }
  });

  return {
    locked,
    remainingAttempts: minRemaining,
    retryAfterSec: locked ? Math.ceil(ADMIN_LOCKOUT_DURATION_MS / 1000) : 0,
  };
}

export async function clearAdminLoginFailures(ip: string, identifier?: string): Promise<void> {
  const specs = makeLockKeySpecs(ip, identifier);
  const stmt = db.prepare('DELETE FROM admin_login_attempts WHERE attempt_key = ?');
  for (const { key } of specs) await stmt.run(key);
}

export async function logAdminSecurityEvent(params: {
  eventType: string;
  email?: string;
  ip?: string;
  success: boolean;
  details?: string;
}): Promise<void> {
  try {
    await db
      .prepare(`
        INSERT INTO admin_security_events (id, event_type, email_masked, ip_address, success, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        'asec-' + crypto.randomUUID(),
        params.eventType,
        params.email ? maskEmailForLog(params.email) : '—',
        (params.ip || 'unknown').slice(0, 80),
        params.success ? 1 : 0,
        (params.details || '').slice(0, 240),
        new Date().toISOString()
      );
  } catch (err) {
    console.error('[adminSecurity] logAdminSecurityEvent failed:', err);
  }
}
