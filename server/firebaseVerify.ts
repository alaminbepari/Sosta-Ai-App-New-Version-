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
