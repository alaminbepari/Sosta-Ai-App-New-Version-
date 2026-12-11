import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonObjectFromText,
  extractMotionRenderCode,
  normalizeStoryboardPayload,
} from './motionVideoService';
import {
  DEFAULT_MOTION_VIDEO_CONFIG,
  MOTION_NO_PLANS_SENTINEL,
  isPlanAllowedForMotionVideo,
  normalizeMotionVideoConfig,
} from '../shared/motionVideo';
import { buildMotionPlayerSrcDoc } from '../src/lib/motionVideoRuntime';

describe('AI Motion Video Service & Runtime', () => {
  it('extracts JSON storyboards from fenced Claude outputs and balances durations exactly', () => {
    const raw = `Here is your storyboard:
\`\`\`json
{
  "videoTitle": "Future of Solar Tech",
  "conceptSummary": "Fast kinetic explainer covering clean energy adoption.",
  "colorTheme": {
    "themeName": "Solar Night",
    "background": "#0B1020",
    "surface": "#151D36",
    "primary": "#38BDF8",
    "accent": "#F59E0B",
    "text": "#FFFFFF",
    "mutedText": "#94A3B8"
  },
  "scenes": [
    {
      "id": "s1",
      "sceneNumber": 1,
      "durationSec": 4,
      "title": "Clean Energy Rising",
      "subtitle": "Global solar capacity doubled in 36 months.",
      "visualAnimation": "Bold kinetic headline sweep with glowing horizon.",
      "accentColor": "#F59E0B",
      "layoutStyle": "hero-kinetic",
      "metricHighlight": "2.4x"
    },
    {
      "id": "s2",
      "sceneNumber": 2,
      "durationSec": 7,
      "title": "Smart Grid Efficiency",
      "subtitle": "AI balances supply and demand in real time.",
      "visualAnimation": "Connected glowing nodes pulsing across a dark grid.",
      "accentColor": "#38BDF8",
      "layoutStyle": "split-stat",
      "metricHighlight": "99.4%"
    },
    {
      "id": "s3",
      "sceneNumber": 3,
      "durationSec": 7,
      "title": "Power Tomorrow Today",
      "subtitle": "Build sustainable cities powered by sunshine.",
      "visualAnimation": "Radial burst finale with crisp typographic lockup.",
      "accentColor": "#F59E0B",
      "layoutStyle": "callout-finale"
    }
  ]
}
\`\`\``;

    const extracted = extractJsonObjectFromText(raw);
    assert.ok(extracted);

    const normalized = normalizeStoryboardPayload({
      raw: extracted,
      topic: 'Solar tech',
      visualStyle: 'Tech Explainer',
      aspectRatio: '16:9',
      durationSec: 15,
    });

    assert.equal(normalized.videoTitle, 'Future of Solar Tech');
    assert.equal(normalized.scenes.length, 3);
    const totalSec = normalized.scenes.reduce((sum, s) => sum + s.durationSec, 0);
    assert.equal(totalSec, 15);
  });

  it('extracts safe renderFrame code and rejects unsafe network or DOM access patterns', () => {
    const safeCode = extractMotionRenderCode(
      '```javascript\nfunction renderFrame(ctx, state) { ctx.fillRect(0, 0, state.width, state.height); }\n```'
    );
    assert.ok(safeCode.includes('function renderFrame'));

    const unsafeCode = extractMotionRenderCode(
      '```javascript\nfunction renderFrame(ctx, state) { fetch("https://evil.example"); }\n```'
    );
    assert.equal(unsafeCode, '');
  });

  it('builds CSP-locked player HTML escaping script breakouts cleanly', () => {
    const storyboard = normalizeStoryboardPayload({
      raw: null,
      topic: '</script><script>alert(1)</script> Launch',
      visualStyle: 'Dark Neon',
      aspectRatio: '9:16',
      durationSec: 30,
    });
    const html = buildMotionPlayerSrcDoc({ storyboard, renderCode: '' });
    assert.ok(html.includes('Content-Security-Policy'));
    assert.ok(html.includes('width="720" height="1280"'));
    assert.ok(!html.includes('</script><script>alert(1)'));
  });

  it('normalizes Admin Motion Video config cleanly with 60s duration and blocks Free & Starter by default', () => {
    const fallback = normalizeMotionVideoConfig('not-json');
    assert.equal(fallback.enabled, true);
    assert.equal(fallback.storyboardModelId, 'auto');
    assert.equal(fallback.renderCodeModelId, 'auto');
    assert.equal(fallback.maxDurationSec, 60);
    assert.deepEqual(fallback.allowedPlanSlugs, ['pro', 'business', 'agency']);
    assert.deepEqual(DEFAULT_MOTION_VIDEO_CONFIG.allowedPlanSlugs, ['pro', 'business', 'agency']);

    assert.equal(isPlanAllowedForMotionVideo('free', fallback.allowedPlanSlugs, false), false);
    assert.equal(isPlanAllowedForMotionVideo('starter', fallback.allowedPlanSlugs, false), false);
    assert.equal(isPlanAllowedForMotionVideo('pro', fallback.allowedPlanSlugs, false), true);
    assert.equal(isPlanAllowedForMotionVideo('business', fallback.allowedPlanSlugs, false), true);
    assert.equal(isPlanAllowedForMotionVideo('agency', fallback.allowedPlanSlugs, false), true);
    assert.equal(isPlanAllowedForMotionVideo('free', fallback.allowedPlanSlugs, true), true);

    assert.equal(isPlanAllowedForMotionVideo('pro', [MOTION_NO_PLANS_SENTINEL], false), false);
    assert.equal(isPlanAllowedForMotionVideo('pro', [MOTION_NO_PLANS_SENTINEL], true), true);
    assert.equal(isPlanAllowedForMotionVideo('starter', ['starter', 'pro'], false), true);

    const custom = normalizeMotionVideoConfig({
      enabled: false,
      storyboardModelId: 'mdl-or-claude-haiku',
      renderCodeModelId: 'mdl-or-claude-sonnet',
      fallbackToAutoIfUnavailable: false,
      maxDurationSec: 45,
      allowedPlanSlugs: ['Pro', 'pro', ' Ultra '],
    });
    assert.equal(custom.enabled, false);
    assert.equal(custom.storyboardModelId, 'mdl-or-claude-haiku');
    assert.equal(custom.renderCodeModelId, 'mdl-or-claude-sonnet');
    assert.equal(custom.maxDurationSec, 45);
    assert.deepEqual(custom.allowedPlanSlugs, ['pro', 'ultra']);
  });
});
