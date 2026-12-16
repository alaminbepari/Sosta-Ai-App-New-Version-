/**
 * Pure helpers for classifying Cloud Firestore client errors so transient
 * mobile/offline connectivity hiccups are handled gracefully while real
 * permission and schema errors are always surfaced with full diagnostic JSON.
 */

const OFFLINE_ERROR_CODES = new Set(['unavailable', 'cancelled', 'deadline-exceeded']);

const OFFLINE_MESSAGE_PATTERNS = [
  'client is offline',
  'failed to get document because the client is offline',
  'failed to get document from server',
  'could not reach cloud firestore backend',
  'backend didn\'t respond',
  'network request failed',
  'failed to fetch',
  'offline mode',
];

const PERMISSION_MESSAGE_PATTERNS = [
  'missing or insufficient permissions',
  'permission-denied',
  'permission denied',
];

function extractErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const raw = (error as { code?: unknown }).code;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.toLowerCase();
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string') return msg.toLowerCase();
  }
  return typeof error === 'string' ? error.toLowerCase() : '';
}

export function isFirestorePermissionError(error: unknown): boolean {
  const code = extractErrorCode(error);
  if (code === 'permission-denied' || code === 'unauthenticated') {
    return true;
  }
  const message = extractErrorMessage(error);
  return PERMISSION_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern));
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (isFirestorePermissionError(error)) {
    return false;
  }
  const code = extractErrorCode(error);
  if (OFFLINE_ERROR_CODES.has(code)) {
    return true;
  }
  const message = extractErrorMessage(error);
  if (!message) return false;
  return OFFLINE_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern));
}

/**
 * Returns true when an error should be logged & rethrown via handleFirestoreError.
 * Permission errors and unexpected schema/logic errors always return true;
 * transient offline/connectivity errors return false so background cloud sync
 * can defer cleanly without polluting console errors.
 */
export function shouldReportFirestoreError(error: unknown): boolean {
  if (isFirestorePermissionError(error)) {
    return true;
  }
  return !isFirestoreOfflineError(error);
}

export function isBrowserOffline(
  nav: { onLine?: boolean } | null | undefined = typeof navigator !== 'undefined' ? navigator : null
): boolean {
  return Boolean(nav && nav.onLine === false);
}

export type UsageLogMode = 'chat' | 'writing' | 'coding' | 'file' | 'image' | 'video' | 'motion-video';

const VALID_USAGE_LOG_MODES = new Set<UsageLogMode>([
  'chat',
  'writing',
  'coding',
  'file',
  'image',
  'video',
  'motion-video',
]);

/**
 * Normalizes a usage log mode string to the exact enum allowed by firestore.rules
 * (`isValidUsageLog`), defaulting safely to `'chat'`.
 */
export function normalizeUsageLogMode(mode: unknown): UsageLogMode {
  if (typeof mode === 'string') {
    const cleaned = mode.trim().toLowerCase() as UsageLogMode;
    if (VALID_USAGE_LOG_MODES.has(cleaned)) {
      return cleaned;
    }
  }
  return 'chat';
}

export type FirestoreConfigProbeResult = 'valid' | 'invalid-config' | 'transient';

/**
 * Classifies an HTTP status returned by a lightweight Firestore REST probe
 * (`documents/appConfig/settings` or `documents/test/connection`):
 * - 200 / 401 / 403 -> database & project config are valid and reachable.
 * - 400 / 404       -> project ID, API key, or database ID is misconfigured.
 * - 408 / 429 / 5xx -> transient backend or proxy hiccup (not a config error).
 */
export function classifyFirestoreConfigProbeStatus(
  httpStatus: number,
  responseBody?: string
): FirestoreConfigProbeResult {
  if (httpStatus === 200 || httpStatus === 401 || httpStatus === 403) {
    return 'valid';
  }
  if (httpStatus === 404) {
    const bodyLower = (responseBody || '').toLowerCase();
    // Firestore returns 404 NOT_FOUND with 'Document "..." not found.' when the configured
    // project & database exist and are reachable, whereas a missing database returns 'does not exist'.
    if (bodyLower.includes('document ') && bodyLower.includes('not found') && !bodyLower.includes('does not exist')) {
      return 'valid';
    }
    return 'invalid-config';
  }
  if (httpStatus === 400) {
    return 'invalid-config';
  }
  return 'transient';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively removes `undefined` fields from plain objects and arrays while
 * preserving Firestore sentinel/class instances (e.g. `serverTimestamp()`, `Timestamp`, `Date`).
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}
