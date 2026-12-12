import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_KEY = 'sostaai-chunk-reload-ts';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const HOOK_MISMATCH_RE =
  /invalid hook call|cannot read properties of (?:null|undefined) \(reading '(?:use(?:state|effect|layouteffect|context|ref|memo|callback|reducer|id|syncexternalstore|transition|deferredvalue|imperativehandle|debugvalue)?|reactcurrentdispatcher)'\)/i;

export function isChunkLoadError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk')
  );
}

export function isHookInstanceMismatchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return HOOK_MISMATCH_RE.test(msg);
}

export function isStaleModuleError(err: unknown): boolean {
  return isChunkLoadError(err) || isHookInstanceMismatchError(err);
}

export function reloadOnceForStaleModule(cooldownMs = CHUNK_RELOAD_COOLDOWN_MS): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastReloadTs = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const now = Date.now();
    if (!Number.isFinite(lastReloadTs) || now - lastReloadTs > cooldownMs) {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // Ignore sessionStorage restrictions and fall through to ErrorBoundary
  }
  return false;
}

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  options?: {
    retries?: number;
    delayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    skipReload?: boolean;
  }
): Promise<T> {
  const retries = Math.max(0, options?.retries ?? 2);
  const delayMs = Math.max(50, options?.delayMs ?? 450);
  const wait = options?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await importer();
    } catch (err) {
      lastErr = err;
      if (!isChunkLoadError(err) || attempt === retries) {
        break;
      }
      await wait(delayMs * (attempt + 1));
    }
  }

  if (!options?.skipReload && isStaleModuleError(lastErr)) {
    if (reloadOnceForStaleModule()) {
      await wait(3000);
    }
  }

  throw lastErr;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(() => retryDynamicImport(importer));
}

export function scheduleBackgroundPreload(
  loaders: Array<() => Promise<unknown>>,
  delayMs = 600
): () => void {
  if (typeof window === 'undefined' || loaders.length === 0) {
    return () => {};
  }
  let cancelled = false;
  let idleHandle: number | null = null;

  const runPreload = () => {
    if (cancelled) return;
    for (const loader of loaders) {
      void loader().catch(() => {
        // Ignore transient preload failures; lazyWithRetry will handle retry on actual navigation.
      });
    }
  };

  const timer = window.setTimeout(() => {
    if (cancelled) return;
    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof winWithIdle.requestIdleCallback === 'function') {
      idleHandle = winWithIdle.requestIdleCallback(runPreload, { timeout: 1800 });
    } else {
      runPreload();
    }
  }, delayMs);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    if (idleHandle !== null) {
      const winWithIdle = window as Window & {
        cancelIdleCallback?: (id: number) => void;
      };
      winWithIdle.cancelIdleCallback?.(idleHandle);
    }
  };
}
