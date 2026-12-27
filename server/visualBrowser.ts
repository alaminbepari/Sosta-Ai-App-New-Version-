import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { getActivePreviewPort, sanitizeSandboxSessionId } from './previewRuntime';

function resolveChromiumExecutableCandidates(): string[] {
  const seen = new Set<string>();
  const existing: string[] = [];
  const addIfExists = (rawPath?: string) => {
    const trimmed = rawPath?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    try {
      if (fs.existsSync(trimmed)) {
        existing.push(trimmed);
      }
    } catch {
      // ignore fs access errors
    }
  };

  addIfExists(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH);

  try {
    addIfExists(chromium.executablePath());
  } catch {
    // ignore default lookup failure
  }

  const staticCandidates = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : undefined,
  ];

  for (const candidate of staticCandidates) {
    addIfExists(candidate);
  }

  const msRoots = Array.from(
    new Set(
      [
        process.env.PLAYWRIGHT_BROWSERS_PATH,
        '/ms-playwright',
        process.env.HOME ? path.join(process.env.HOME, '.cache', 'ms-playwright') : undefined,
        '/root/.cache/ms-playwright',
      ].filter((d): d is string => Boolean(d && d.trim()))
    )
  );

  for (const msRoot of msRoots) {
    try {
      if (!fs.existsSync(msRoot)) continue;
      const entries = fs.readdirSync(msRoot).sort().reverse();
      for (const entry of entries) {
        addIfExists(path.join(msRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
        addIfExists(path.join(msRoot, entry, 'chrome-linux64', 'chrome'));
        addIfExists(path.join(msRoot, entry, 'chrome-linux', 'chrome'));
      }
    } catch {
      // ignore directory scan errors
    }
  }

  return existing;
}

export type VisualViewportMode = 'desktop' | 'mobile' | 'both';
export type VisualSingleViewport = 'desktop' | 'mobile';
export type VisualInteractAction =
  | 'click'
  | 'fill'
  | 'scroll'
  | 'press_key'
  | 'hover'
  | 'select_option'
  | 'wait_for'
  | 'back'
  | 'forward';

export interface LiveBrowserFrameEvent {
  url: string;
  title: string;
  viewport: VisualSingleViewport;
  actionNote: string;
  screenshotBase64: string;
  errorCount: number;
  timestamp: string;
}

export interface VisualViewportMetrics {
  viewport: VisualSingleViewport;
  width: number;
  height: number;
  url: string;
  title: string;
  hasContent: boolean;
  rootTextLength: number;
  horizontalOverflowPx: number;
  brokenImagesCount: number;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  interactiveElements: Array<{
    index: number;
    tag: string;
    text: string;
    selector: string;
  }>;
  visibleTextExcerpt: string;
}

export interface VisualScreenshotPayload {
  viewport: VisualSingleViewport;
  mimeType: 'image/jpeg';
  dataBase64: string;
  label: string;
}

export interface VisualBrowserResult {
  ok: boolean;
  summary: string;
  detail: string;
  metrics: VisualViewportMetrics[];
  screenshots: VisualScreenshotPayload[];
  error?: string;
}

const VIEWPORT_PRESETS: Record<VisualSingleViewport, { width: number; height: number }> = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};

const IDLE_CLOSE_MS = 120_000;
const SESSION_IDLE_MS = 180_000;
const MAX_CONCURRENT_PAGES = 2;

let sharedBrowser: Browser | null = null;
let browserLaunchPromise: Promise<Browser> | null = null;
let idleCloseTimer: ReturnType<typeof setTimeout> | null = null;
let activePageCount = 0;
const waitQueue: Array<() => void> = [];

interface PersistentSessionEntry {
  context: BrowserContext;
  page: Page;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  port: number;
  timer: ReturnType<typeof setTimeout>;
}
const persistentSessions = new Map<string, PersistentSessionEntry>();

async function getOrCreatePersistentSession(
  sessionId: string,
  vp: VisualSingleViewport,
  port: number
): Promise<PersistentSessionEntry> {
  const key = `${sessionId}:${vp}`;
  const existing = persistentSessions.get(key);
  if (existing && existing.port === port && !existing.page.isClosed()) {
    clearTimeout(existing.timer);
    existing.timer = setTimeout(() => {
      persistentSessions.delete(key);
      existing.context.close().catch(() => {});
    }, SESSION_IDLE_MS);
    return existing;
  }
  if (existing) {
    clearTimeout(existing.timer);
    persistentSessions.delete(key);
    await existing.context.close().catch(() => {});
  }

  const browser = await getBrowserInstance();
  const context = await createGuardedContext(browser, vp, port);
  const page = await context.newPage();
  const listeners = attachListeners(page);
  const timer = setTimeout(() => {
    persistentSessions.delete(key);
    context.close().catch(() => {});
  }, SESSION_IDLE_MS);

  const entry: PersistentSessionEntry = {
    context,
    page,
    ...listeners,
    port,
    timer,
  };
  persistentSessions.set(key, entry);
  return entry;
}

function scheduleIdleClose(): void {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  idleCloseTimer = setTimeout(() => {
    if (activePageCount === 0 && sharedBrowser) {
      const toClose = sharedBrowser;
      sharedBrowser = null;
      browserLaunchPromise = null;
      toClose.close().catch(() => {});
    }
  }, IDLE_CLOSE_MS);
  idleCloseTimer.unref?.();
}

async function acquireBrowserSlot(): Promise<void> {
  if (activePageCount < MAX_CONCURRENT_PAGES) {
    activePageCount += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activePageCount += 1;
      resolve();
    });
  });
}

function releaseBrowserSlot(): void {
  activePageCount = Math.max(0, activePageCount - 1);
  const next = waitQueue.shift();
  if (next) {
    next();
  } else {
    scheduleIdleClose();
  }
}

async function launchChromiumWithFallback(): Promise<Browser> {
  const candidates: Array<string | undefined> = [...resolveChromiumExecutableCandidates()];
  if (candidates.length === 0) {
    candidates.push(undefined);
  }
  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-zygote',
  ];

  let lastError: unknown;
  for (const executablePath of candidates) {
    try {
      return await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: launchArgs,
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to launch headless Chromium browser.');
}

async function getBrowserInstance(): Promise<Browser> {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  if (sharedBrowser && sharedBrowser.isConnected()) {
    return sharedBrowser;
  }
  if (!browserLaunchPromise) {
    browserLaunchPromise = launchChromiumWithFallback()
      .then((browser) => {
        sharedBrowser = browser;
        browser.on('disconnected', () => {
          if (sharedBrowser === browser) {
            sharedBrowser = null;
            browserLaunchPromise = null;
          }
        });
        return browser;
      })
      .catch((err) => {
        browserLaunchPromise = null;
        throw err;
      });
  }
  return browserLaunchPromise;
}

function isBlockedPrivateUrl(rawUrl: string, allowedPreviewPort: number): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'about:') {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') {
      return port !== allowedPreviewPort;
    }
    if (
      host === '0.0.0.0' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function buildLocalPreviewTargetUrl(sessionId: string, rawRoute?: string): string | null {
  const port = getActivePreviewPort();
  if (!port) return null;
  const cleanSession = sanitizeSandboxSessionId(sessionId);
  let routePath = (rawRoute || '/').trim();
  if (!routePath.startsWith('/')) {
    routePath = `/${routePath}`;
  }
  routePath = routePath.replace(/\.\./g, '').replace(/\/{2,}/g, '/');
  const suffix = routePath === '/' ? '' : routePath;
  return `http://127.0.0.1:${port}/p/${cleanSession}${suffix}`;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!normalized) return true;
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('ff')
    );
  }
  return true;
}

async function createGuardedContext(
  browser: Browser,
  viewport: VisualSingleViewport,
  allowedPreviewPort: number
): Promise<BrowserContext> {
  const size = VIEWPORT_PRESETS[viewport];
  const ctx = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1,
    isMobile: viewport === 'mobile',
    hasTouch: viewport === 'mobile',
    ignoreHTTPSErrors: false,
  });

  const dnsAllowedCache = new Map<string, boolean>();

  await ctx.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (isBlockedPrivateUrl(reqUrl, allowedPreviewPort)) {
      await route.abort('blockedbyclient');
      return;
    }
    try {
      const parsed = new URL(reqUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        const isAllowedLocalPreview = host === '127.0.0.1' || host === 'localhost' || host === '::1';
        if (!isAllowedLocalPreview) {
          let allowed = dnsAllowedCache.get(host);
          if (allowed === undefined) {
            if (net.isIP(host)) {
              allowed = !isPrivateOrReservedIp(host);
            } else {
              try {
                const records = await dns.lookup(host, { all: true });
                allowed =
                  records.length > 0 && records.every((rec) => !isPrivateOrReservedIp(rec.address));
              } catch {
                allowed = false;
              }
            }
            dnsAllowedCache.set(host, allowed);
          }
          if (!allowed) {
            await route.abort('blockedbyclient');
            return;
          }
        }
      }
    } catch {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });

  return ctx;
}

async function collectPageDiagnostics(
  page: Page,
  viewport: VisualSingleViewport,
  consoleErrors: string[],
  pageErrors: string[],
  failedRequests: string[]
): Promise<VisualViewportMetrics> {
  const size = VIEWPORT_PRESETS[viewport];
  const domStats = await page.evaluate(() => {
    const root = document.getElementById('root') || document.body;
    const bodyText = (document.body?.innerText || '').trim();
    const rootText = (root?.textContent || '').trim();
    const horizontalOverflowPx = Math.max(
      0,
      Math.round(document.documentElement.scrollWidth - window.innerWidth)
    );
    const images = Array.from(document.querySelectorAll('img'));
    const brokenImagesCount = images.filter(
      (img) => img.complete && img.naturalWidth === 0 && Boolean(img.getAttribute('src'))
    ).length;

    const candidates = Array.from(
      document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')
    );
    const interactiveElements: Array<{ index: number; tag: string; text: string; selector: string }> = [];
    for (let i = 0; i < candidates.length && interactiveElements.length < 24; i++) {
      const el = candidates[i] as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const markIndex = interactiveElements.length + 1;
      el.setAttribute('data-sosta-mark', String(markIndex));
      const tag = el.tagName.toLowerCase();
      const testId = el.getAttribute('data-testid');
      const id = el.getAttribute('id');
      const aria = el.getAttribute('aria-label');
      const placeholder = el.getAttribute('placeholder');
      const rawText = (el.innerText || el.textContent || aria || placeholder || '').trim().replace(/\s+/g, ' ');
      let selector = `[data-sosta-mark="${markIndex}"]`;
      if (testId) selector = `[data-testid="${testId}"]`;
      else if (id) selector = `#${id}`;
      else if (tag === 'button' && rawText) selector = `button:has-text("${rawText.slice(0, 32).replace(/"/g, '\\"')}")`;
      else if (tag === 'input' && placeholder) selector = `input[placeholder="${placeholder.slice(0, 32).replace(/"/g, '\\"')}"]`;
      interactiveElements.push({
        index: markIndex,
        tag,
        text: rawText.slice(0, 50) || `(unlabeled ${tag})`,
        selector,
      });
    }

    return {
      title: document.title || '',
      hasContent: bodyText.length > 0 || (root?.children.length || 0) > 0,
      rootTextLength: rootText.length,
      horizontalOverflowPx,
      brokenImagesCount,
      interactiveElements,
      visibleTextExcerpt: bodyText.slice(0, 900),
    };
  });

  return {
    viewport,
    width: size.width,
    height: size.height,
    url: page.url(),
    title: domStats.title,
    hasContent: domStats.hasContent,
    rootTextLength: domStats.rootTextLength,
    horizontalOverflowPx: domStats.horizontalOverflowPx,
    brokenImagesCount: domStats.brokenImagesCount,
    consoleErrors: consoleErrors.slice(0, 12),
    pageErrors: pageErrors.slice(0, 12),
    failedRequests: failedRequests.slice(0, 12),
    interactiveElements: domStats.interactiveElements,
    visibleTextExcerpt: domStats.visibleTextExcerpt,
  };
}

function attachListeners(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text().trim();
      if (txt && consoleErrors.length < 20) {
        consoleErrors.push(txt.slice(0, 300));
      }
    }
  });

  page.on('pageerror', (err) => {
    const txt = (err instanceof Error ? err.message : String(err)).trim();
    if (txt && pageErrors.length < 20) {
      pageErrors.push(txt.slice(0, 300));
    }
  });

  page.on('requestfailed', (req) => {
    const reqUrl = req.url();
    if (reqUrl.includes('127.0.0.1') || !reqUrl.includes('favicon.ico')) {
      const reason = req.failure()?.errorText || 'failed';
      if (failedRequests.length < 20) {
        failedRequests.push(`${req.method()} ${reqUrl.slice(0, 120)} (${reason})`);
      }
    }
  });

  page.on('response', (resp) => {
    if (resp.status() >= 400 && !resp.url().endsWith('/favicon.ico')) {
      if (failedRequests.length < 20) {
        failedRequests.push(`HTTP ${resp.status()} ${resp.url().slice(0, 120)}`);
      }
    }
  });

  return { consoleErrors, pageErrors, failedRequests };
}

export async function inspectPreviewSession(params: {
  sessionId: string;
  route?: string;
  viewport?: VisualViewportMode;
  signal?: AbortSignal;
}): Promise<VisualBrowserResult> {
  const port = getActivePreviewPort();
  const targetUrl = buildLocalPreviewTargetUrl(params.sessionId, params.route);
  if (!port || !targetUrl) {
    return {
      ok: false,
      summary: 'Preview runtime server is not running. Call verify_preview first before browser_inspect.',
      detail: 'Preview not ready',
      metrics: [],
      screenshots: [],
      error: 'Preview runtime inactive',
    };
  }

  const viewportsToRun: VisualSingleViewport[] =
    params.viewport === 'both'
      ? ['desktop', 'mobile']
      : params.viewport === 'mobile'
      ? ['mobile']
      : ['desktop'];

  await acquireBrowserSlot();
  try {
    if (params.signal?.aborted) {
      throw new Error('Aborted before browser inspection');
    }
    const browser = await getBrowserInstance();
    const metrics: VisualViewportMetrics[] = [];
    const screenshots: VisualScreenshotPayload[] = [];

    for (const vp of viewportsToRun) {
      if (params.signal?.aborted) break;
      const context = await createGuardedContext(browser, vp, port);
      try {
        const page = await context.newPage();
        const { consoleErrors, pageErrors, failedRequests } = attachListeners(page);

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(700);

        const vpMetrics = await collectPageDiagnostics(
          page,
          vp,
          consoleErrors,
          pageErrors,
          failedRequests
        );
        metrics.push(vpMetrics);

        const imgBuf = await page.screenshot({
          type: 'jpeg',
          quality: 75,
          fullPage: false,
        });
        screenshots.push({
          viewport: vp,
          mimeType: 'image/jpeg',
          dataBase64: imgBuf.toString('base64'),
          label: `${vp === 'desktop' ? 'Desktop (1280x800)' : 'Mobile (390x844)'} screenshot of ${params.route || '/'}`,
        });
      } finally {
        await context.close().catch(() => {});
      }
    }

    const totalErrors = metrics.reduce(
      (sum, m) => sum + m.consoleErrors.length + m.pageErrors.length,
      0
    );
    const maxOverflow = Math.max(0, ...metrics.map((m) => m.horizontalOverflowPx));
    const anyBlank = metrics.some((m) => !m.hasContent);
    const hasIssues = totalErrors > 0 || anyBlank || maxOverflow > 8;

    const detailParts = [
      viewportsToRun.map((v) => (v === 'desktop' ? 'Desktop' : 'Mobile')).join(' + '),
      `${totalErrors} error${totalErrors === 1 ? '' : 's'}`,
      `${maxOverflow}px overflow`,
    ];
    if (anyBlank) detailParts.push('BLANK SCREEN');

    return {
      ok: !anyBlank && totalErrors === 0,
      summary: JSON.stringify(
        {
          inspectedRoute: params.route || '/',
          hasVisualOrRuntimeIssues: hasIssues,
          viewports: metrics,
        },
        null,
        2
      ),
      detail: detailParts.join(' · '),
      metrics,
      screenshots,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Headless browser inspection failed.';
    return {
      ok: false,
      summary: `browser_inspect error: ${msg}`,
      detail: 'Browser check failed',
      metrics: [],
      screenshots: [],
      error: msg,
    };
  } finally {
    releaseBrowserSlot();
  }
}

export async function interactWithPreviewSession(params: {
  sessionId: string;
  route?: string;
  action: VisualInteractAction;
  selector?: string;
  elementIndex?: number;
  text?: string;
  key?: string;
  viewport?: VisualSingleViewport;
  signal?: AbortSignal;
}): Promise<VisualBrowserResult> {
  const port = getActivePreviewPort();
  const targetUrl = buildLocalPreviewTargetUrl(params.sessionId, params.route);
  if (!port || !targetUrl) {
    return {
      ok: false,
      summary: 'Preview runtime server is not running. Call verify_preview first before browser_interact.',
      detail: 'Preview not ready',
      metrics: [],
      screenshots: [],
      error: 'Preview runtime inactive',
    };
  }

  const vp: VisualSingleViewport = params.viewport === 'mobile' ? 'mobile' : 'desktop';
  await acquireBrowserSlot();
  try {
    const session = await getOrCreatePersistentSession(params.sessionId, vp, port);
    const { page, consoleErrors, pageErrors, failedRequests } = session;

    const currentUrl = page.url();
    const needsNav =
      !currentUrl ||
      currentUrl === 'about:blank' ||
      (params.route && !currentUrl.endsWith(params.route));
    if (needsNav) {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
    }

    const resolvedSelector =
      typeof params.elementIndex === 'number' && params.elementIndex > 0
        ? `[data-sosta-mark="${params.elementIndex}"]`
        : params.selector;

    let actionNote = '';
    if (params.action === 'click') {
      if (!resolvedSelector) throw new Error('click action requires selector or elementIndex.');
      await page.locator(resolvedSelector).first().click({ timeout: 5000 });
      actionNote = `Clicked "${resolvedSelector}"`;
    } else if (params.action === 'fill') {
      if (!resolvedSelector) throw new Error('fill action requires selector or elementIndex.');
      await page.locator(resolvedSelector).first().fill(String(params.text ?? ''), { timeout: 5000 });
      actionNote = `Filled "${resolvedSelector}"`;
    } else if (params.action === 'hover') {
      if (!resolvedSelector) throw new Error('hover action requires selector or elementIndex.');
      await page.locator(resolvedSelector).first().hover({ timeout: 5000 });
      actionNote = `Hovered "${resolvedSelector}"`;
    } else if (params.action === 'select_option') {
      if (!resolvedSelector) throw new Error('select_option requires selector or elementIndex.');
      await page.locator(resolvedSelector).first().selectOption(String(params.text ?? ''), { timeout: 5000 });
      actionNote = `Selected "${params.text ?? ''}" in "${resolvedSelector}"`;
    } else if (params.action === 'wait_for') {
      if (resolvedSelector) {
        await page.locator(resolvedSelector).first().waitFor({ state: 'visible', timeout: 6000 });
        actionNote = `Waited for "${resolvedSelector}"`;
      } else {
        await page.waitForTimeout(1000);
        actionNote = 'Waited 1s for page update';
      }
    } else if (params.action === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {});
      actionNote = 'Navigated Back';
    } else if (params.action === 'forward') {
      await page.goForward({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {});
      actionNote = 'Navigated Forward';
    } else if (params.action === 'press_key') {
      const k = params.key || 'Enter';
      if (resolvedSelector) {
        await page.locator(resolvedSelector).first().press(k, { timeout: 5000 });
      } else {
        await page.keyboard.press(k);
      }
      actionNote = `Pressed key "${k}"`;
    } else if (params.action === 'scroll') {
      await page.evaluate(() => window.scrollBy({ top: 520, behavior: 'instant' as ScrollBehavior }));
      actionNote = 'Scrolled down 520px';
    }

    await page.waitForTimeout(400);
    const vpMetrics = await collectPageDiagnostics(
      page,
      vp,
      consoleErrors,
      pageErrors,
      failedRequests
    );
    const imgBuf = await page.screenshot({
      type: 'jpeg',
      quality: 75,
      fullPage: false,
    });

    const totalErrors = vpMetrics.consoleErrors.length + vpMetrics.pageErrors.length;
    return {
      ok: totalErrors === 0 && vpMetrics.hasContent,
      summary: JSON.stringify(
        {
          actionPerformed: actionNote,
          viewport: vp,
          diagnostics: vpMetrics,
        },
        null,
        2
      ),
      detail: `${actionNote} · ${totalErrors} error${totalErrors === 1 ? '' : 's'}`,
      metrics: [vpMetrics],
      screenshots: [
        {
          viewport: vp,
          mimeType: 'image/jpeg',
          dataBase64: imgBuf.toString('base64'),
          label: `Post-interaction (${actionNote}) on ${vp}`,
        },
      ],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Browser interaction failed.';
    return {
      ok: false,
      summary: `browser_interact failed: ${msg}`,
      detail: 'Interaction failed',
      metrics: [],
      screenshots: [],
      error: msg,
    };
  } finally {
    releaseBrowserSlot();
  }
}

export async function closeVisualBrowser(): Promise<void> {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  for (const [, entry] of persistentSessions) {
    clearTimeout(entry.timer);
    await entry.context.close().catch(() => {});
  }
  persistentSessions.clear();
  if (sharedBrowser) {
    const b = sharedBrowser;
    sharedBrowser = null;
    browserLaunchPromise = null;
    await b.close().catch(() => {});
  }
}
