import crypto from 'node:crypto';
import firebaseConfig from '../firebase-applet-config.json';

const FIREBASE_PUBLIC_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 5;

export interface DecodedFirebaseIdToken {
  uid: string;
  sub: string;
  aud: string;
  iss: string;
  iat: number;
  exp: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let cachedCerts: CertCache | null = null;
let inflightCertFetch: Promise<Record<string, string>> | null = null;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 60 ? parsed : 3600;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAtMs > now) {
    return cachedCerts.certs;
  }

  if (!forceRefresh && inflightCertFetch) {
    return inflightCertFetch;
  }

  const requestPromise = (async () => {
    const res = await fetch(FIREBASE_PUBLIC_CERTS_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Unable to fetch Google Auth public certificates (HTTP ${res.status}).`);
    }
    const certs = (await res.json()) as Record<string, string>;
    if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
      throw new Error('Google Auth public certificate response was empty.');
    }
    const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
    cachedCerts = {
      certs,
      expiresAtMs: Date.now() + maxAgeSec * 1000,
    };
    return certs;
  })();

  inflightCertFetch = requestPromise;
  try {
    return await requestPromise;
  } finally {
    if (inflightCertFetch === requestPromise) {
      inflightCertFetch = null;
    }
  }
}

function decodeBase64UrlJson<T>(segment: string, label: string): T {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`Invalid Firebase ID token ${label}.`);
  }
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) using Google's official
 * public X.509 certificates and strict claim checks per Firebase Auth specification.
 * Does NOT require firebase-admin or IAM credentials.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedFirebaseIdToken> {
  const projectId = (firebaseConfig.projectId || '').trim();
  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not configured.');
  }

  const trimmed = (idToken || '').trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64, 'header');
  if (header.alg !== 'RS256') {
    throw new Error('Unsupported Firebase ID token signing algorithm.');
  }
  if (typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new Error('Firebase ID token is missing key identifier (kid).');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Firebase ID token signing key could not be verified.');
  }

  const signature = Buffer.from(signatureB64, 'base64url');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  let signatureValid = false;
  try {
    signatureValid = verifier.verify(certPem, signature);
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64, 'payload');
  const nowSec = Math.floor(Date.now() / 1000);

  const exp = typeof payload.exp === 'number' ? payload.exp : NaN;
  const iat = typeof payload.iat === 'number' ? payload.iat : NaN;
  const authTime =
    typeof payload.auth_time === 'number' ? payload.auth_time : undefined;

  if (!Number.isFinite(exp) || exp <= nowSec - CLOCK_SKEW_SECONDS) {
    throw new Error('Firebase ID token has expired. Please sign in again.');
  }
  if (!Number.isFinite(iat) || iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new Error('Firebase ID token issued-at time is invalid.');
  }
  if (authTime !== undefined && authTime > nowSec + CLOCK_SKEW_SECONDS) {
    throw new Error('Firebase ID token authentication time is invalid.');
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token audience does not match this project.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer is invalid.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Firebase ID token subject (uid) is missing.');
  }

  return {
    ...payload,
    uid: payload.sub,
    sub: payload.sub,
    aud: projectId,
    iss: expectedIssuer,
    iat,
    exp,
    auth_time: authTime,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified: typeof payload.email_verified === 'boolean' ? payload.email_verified : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

// ============================================================================
// RAM-Only Verified Admin Firebase ID Token Store (Never Persisted or Logged)
// ============================================================================

interface CachedAdminFirebaseToken {
  idToken: string;
  email: string;
  uid: string;
  expiresAtMs: number;
  sessionTokenHash?: string;
  userId?: string;
}

const MAX_RAM_ADMIN_TOKENS = 200;
const MAX_ADMIN_FB_TOKEN_TTL_MS = 55 * 60 * 1000;
const ADMIN_TOKEN_MIN_REMAINING_MS = 15 * 1000;

const adminTokensBySessionHash = new Map<string, CachedAdminFirebaseToken>();
const adminTokensByUserId = new Map<string, CachedAdminFirebaseToken>();

function pruneExpiredAdminTokens(nowMs = Date.now()): void {
  for (const [k, v] of adminTokensBySessionHash.entries()) {
    if (v.expiresAtMs <= nowMs) {
      adminTokensBySessionHash.delete(k);
    }
  }
  for (const [k, v] of adminTokensByUserId.entries()) {
    if (v.expiresAtMs <= nowMs) {
      adminTokensByUserId.delete(k);
    }
  }
}

export function setAdminFirebaseToken(params: {
  idToken: string;
  decoded: DecodedFirebaseIdToken;
  userId?: string;
  sessionTokenHash?: string;
}): void {
  const email = (params.decoded.email || '').trim().toLowerCase();
  if (!params.decoded.email_verified || !email) return;

  const trimmedToken = (params.idToken || '').trim();
  if (!trimmedToken) return;

  const nowMs = Date.now();
  const tokenExpMs = params.decoded.exp * 1000;
  const expiresAtMs = Math.min(tokenExpMs, nowMs + MAX_ADMIN_FB_TOKEN_TTL_MS);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs + ADMIN_TOKEN_MIN_REMAINING_MS) {
    return;
  }

  pruneExpiredAdminTokens(nowMs);
  if (adminTokensBySessionHash.size >= MAX_RAM_ADMIN_TOKENS) {
    const oldestKey = adminTokensBySessionHash.keys().next().value;
    if (oldestKey) adminTokensBySessionHash.delete(oldestKey);
  }
  if (adminTokensByUserId.size >= MAX_RAM_ADMIN_TOKENS) {
    const oldestKey = adminTokensByUserId.keys().next().value;
    if (oldestKey) adminTokensByUserId.delete(oldestKey);
  }

  const entry: CachedAdminFirebaseToken = {
    idToken: trimmedToken,
    email,
    uid: params.decoded.uid,
    expiresAtMs,
    sessionTokenHash: params.sessionTokenHash,
    userId: params.userId,
  };

  if (params.sessionTokenHash) {
    adminTokensBySessionHash.set(params.sessionTokenHash, entry);
  }
  if (params.userId) {
    adminTokensByUserId.set(params.userId, entry);
  }
}

export function getAdminFirebaseToken(params?: {
  sessionTokenHash?: string;
  userId?: string;
}): { idToken: string; email: string; uid: string; expiresAtMs: number } | null {
  const nowMs = Date.now();
  pruneExpiredAdminTokens(nowMs);

  const bySession = params?.sessionTokenHash
    ? adminTokensBySessionHash.get(params.sessionTokenHash)
    : undefined;
  if (bySession && bySession.expiresAtMs > nowMs + ADMIN_TOKEN_MIN_REMAINING_MS) {
    return {
      idToken: bySession.idToken,
      email: bySession.email,
      uid: bySession.uid,
      expiresAtMs: bySession.expiresAtMs,
    };
  }

  const byUser = params?.userId ? adminTokensByUserId.get(params.userId) : undefined;
  if (byUser && byUser.expiresAtMs > nowMs + ADMIN_TOKEN_MIN_REMAINING_MS) {
    return {
      idToken: byUser.idToken,
      email: byUser.email,
      uid: byUser.uid,
      expiresAtMs: byUser.expiresAtMs,
    };
  }

  return null;
}

export function getAnyActiveAdminFirebaseToken(): {
  idToken: string;
  email: string;
  uid: string;
  expiresAtMs: number;
} | null {
  const nowMs = Date.now();
  pruneExpiredAdminTokens(nowMs);
  for (const entry of adminTokensBySessionHash.values()) {
    if (entry.expiresAtMs > nowMs + ADMIN_TOKEN_MIN_REMAINING_MS) {
      return {
        idToken: entry.idToken,
        email: entry.email,
        uid: entry.uid,
        expiresAtMs: entry.expiresAtMs,
      };
    }
  }
  for (const entry of adminTokensByUserId.values()) {
    if (entry.expiresAtMs > nowMs + ADMIN_TOKEN_MIN_REMAINING_MS) {
      return {
        idToken: entry.idToken,
        email: entry.email,
        uid: entry.uid,
        expiresAtMs: entry.expiresAtMs,
      };
    }
  }
  return null;
}

export function clearAdminFirebaseTokenBySessionHash(sessionTokenHash?: string | null): void {
  if (!sessionTokenHash) return;
  const entry = adminTokensBySessionHash.get(sessionTokenHash);
  adminTokensBySessionHash.delete(sessionTokenHash);
  if (entry?.userId) {
    const userEntry = adminTokensByUserId.get(entry.userId);
    if (userEntry && userEntry.sessionTokenHash === sessionTokenHash) {
      adminTokensByUserId.delete(entry.userId);
    }
  }
}

export function clearAdminFirebaseTokenByUser(
  userId: string,
  keepSessionTokenHash?: string
): void {
  if (!userId) return;
  for (const [k, v] of adminTokensBySessionHash.entries()) {
    if (v.userId === userId && (!keepSessionTokenHash || k !== keepSessionTokenHash)) {
      adminTokensBySessionHash.delete(k);
    }
  }
  const userEntry = adminTokensByUserId.get(userId);
  if (
    userEntry &&
    (!keepSessionTokenHash || userEntry.sessionTokenHash !== keepSessionTokenHash)
  ) {
    adminTokensByUserId.delete(userId);
  }
}

