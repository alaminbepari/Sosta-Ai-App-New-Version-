import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_VISUAL_BROWSER_CONFIG,
  VISUAL_BROWSER_NO_PLANS_SENTINEL,
  isPlanAllowedForVisualBrowser,
  normalizeVisualBrowserConfig,
} from '../shared/agentPipeline';
import {
  buildPreviewSession,
  startLocalPreviewRuntimeServer,
  stopLocalPreviewRuntimeServer,
} from './previewRuntime';
import {
  closeVisualBrowser,
  inspectPreviewSession,
  interactWithPreviewSession,
} from './visualBrowser';

test.after(async () => {
  await closeVisualBrowser();
  await stopLocalPreviewRuntimeServer();
});

test('visual browser default config allows Pro, Business, Agency and blocks Free & Starter', () => {
  assert.equal(isPlanAllowedForVisualBrowser('free', DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs), false);
  assert.equal(isPlanAllowedForVisualBrowser('starter', DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs), false);
  assert.equal(isPlanAllowedForVisualBrowser('pro', DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs), true);
  assert.equal(isPlanAllowedForVisualBrowser('business', DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs), true);
  assert.equal(isPlanAllowedForVisualBrowser('agency', DEFAULT_VISUAL_BROWSER_CONFIG.allowedPlanSlugs), true);
  assert.equal(isPlanAllowedForVisualBrowser('free', [VISUAL_BROWSER_NO_PLANS_SENTINEL], false), false);
  assert.equal(isPlanAllowedForVisualBrowser('free', [VISUAL_BROWSER_NO_PLANS_SENTINEL], true), true);

  const normalized = normalizeVisualBrowserConfig({
    enabled: true,
    allowGuests: false,
    maxChecksPerTurn: 99,
    allowedPlanSlugs: ['PRO', 'business'],
  });
  assert.equal(normalized.maxChecksPerTurn, 8);
  assert.deepEqual(normalized.allowedPlanSlugs, ['pro', 'business']);
});

test('headless Chromium inspects rendered preview, detects console errors, and tests click interactions', async () => {
  await startLocalPreviewRuntimeServer(3100);

  const built = await buildPreviewSession({
    title: 'Visual QA Test App',
    kind: 'html',
    framework: 'html',
    files: [
      {
        path: 'index.html',
        language: 'html',
        content: `<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
  <body style="font-family: sans-serif; padding: 20px;">
    <h1>Visual QA Counter</h1>
    <p data-testid="count-text">Count: 0</p>
    <button data-testid="inc-btn" onclick="window.__c=(window.__c||0)+1;document.querySelector('[data-testid=count-text]').textContent='Count: '+window.__c;">Increment</button>
  </body>
</html>`,
      },
    ],
  });

  assert.equal(built.compileError, undefined);

  const inspectRes = await inspectPreviewSession({
    sessionId: built.sessionId,
    route: '/',
    viewport: 'both',
  });

  assert.equal(inspectRes.ok, true);
  assert.equal(inspectRes.metrics.length, 2);
  assert.equal(inspectRes.screenshots.length, 2);
  assert.equal(inspectRes.metrics[0].hasContent, true);
  assert.equal(inspectRes.metrics[0].horizontalOverflowPx, 0);
  assert.ok(inspectRes.screenshots[0].dataBase64.length > 500);

  const clickRes = await interactWithPreviewSession({
    sessionId: built.sessionId,
    route: '/',
    action: 'click',
    selector: '[data-testid="inc-btn"]',
    viewport: 'desktop',
  });

  assert.equal(clickRes.ok, true);
  assert.match(clickRes.metrics[0].visibleTextExcerpt, /Count:\s*1/);

  // Verify console error detection on a broken page
  const broken = await buildPreviewSession({
    title: 'Broken Test App',
    kind: 'html',
    framework: 'html',
    files: [
      {
        path: 'index.html',
        language: 'html',
        content: `<!doctype html><html><body><div>Broken</div><script>throw new Error('Synthetic runtime failure');</script></body></html>`,
      },
    ],
  });

  const brokenInspect = await inspectPreviewSession({
    sessionId: broken.sessionId,
    route: '/',
    viewport: 'desktop',
  });

  assert.equal(brokenInspect.ok, false);
  assert.ok(brokenInspect.metrics[0].pageErrors.some((e) => e.includes('Synthetic runtime failure')));
});
