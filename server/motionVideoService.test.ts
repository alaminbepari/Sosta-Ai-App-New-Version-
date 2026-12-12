import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureWavBufferAndDuration,
  extractJsonObjectFromText,
  extractMotionRenderCode,
  normalizeStoryboardPayload,
  normalizeVoiceoverScriptPayload,
} from './motionVideoService';
import {
  DEFAULT_MOTION_VIDEO_CONFIG,
  MOTION_DURATIONS,
  MOTION_NO_PLANS_SENTINEL,
  filterValidMotionFootageFrames,
  isPlanAllowedForMotionVideo,
  isValidMotionReferenceImageDataUrl,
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

  it('normalizes GPT voiceover script JSON and balances scene durations to target', () => {
    const script = normalizeVoiceoverScriptPayload({
      raw: {
        videoTitle: 'Smart Studio Promo',
        conceptSummary: 'Fast upbeat product showcase.',
        narrationLanguage: 'Banglish',
        scenes: [
          {
            id: 'scene-1',
            estimatedDurationSec: 6,
            voiceoverText: 'Notun AI Studio diye matro koyek secondei motion video toiri korun.',
            visualCue: 'Bold opening logo zoom with glowing ring.',
          },
          {
            id: 'scene-2',
            estimatedDurationSec: 6,
            voiceoverText: 'Voiceover, animation r download — sob ek jaigai.',
            visualCue: 'Reference product screenshot sliding into center showcase.',
          },
        ],
      },
      topic: 'Smart Studio',
      visualStyle: 'Dark Neon',
      aspectRatio: '9:16',
      durationSec: 30,
      voiceName: 'Puck',
      includeVoiceover: true,
    });

    assert.equal(script.videoTitle, 'Smart Studio Promo');
    assert.equal(script.voiceName, 'Puck');
    assert.equal(script.scenes.length, 2);
    const total = script.scenes.reduce((sum, s) => sum + s.estimatedDurationSec, 0);
    assert.equal(total, 30);
  });

  it('wraps raw 24kHz PCM into RIFF/WAVE and measures exact WAV duration accurately', () => {
    const rawPcm = Buffer.alloc(120000, 0);
    const wrapped = ensureWavBufferAndDuration(rawPcm.toString('base64'));
    assert.equal(wrapped.durationSec, 2.5);
    const wavBytes = Buffer.from(wrapped.wavBase64, 'base64');
    assert.equal(wavBytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wavBytes.toString('ascii', 8, 12), 'WAVE');
    assert.equal(wavBytes.length, 120044);

    const rechecked = ensureWavBufferAndDuration(wrapped.wavBase64);
    assert.equal(rechecked.durationSec, 2.5);
    assert.equal(Buffer.from(rechecked.wavBase64, 'base64').length, 120044);
  });

  it('validates Reference Image data URLs strictly (allows PNG/JPEG/WebP, rejects SVG/HTML)', () => {
    const validPng = `data:image/png;base64,${Buffer.from('fake-png-bytes-1234567890').toString('base64')}`;
    const invalidSvg = `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)/>').toString('base64')}`;
    assert.equal(isValidMotionReferenceImageDataUrl(validPng), true);
    assert.equal(isValidMotionReferenceImageDataUrl(invalidSvg), false);
    assert.equal(isValidMotionReferenceImageDataUrl('javascript:alert(1)'), false);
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

  it('builds CSP-locked player HTML escaping script breakouts and filtering invalid reference images', () => {
    const storyboard = normalizeStoryboardPayload({
      raw: null,
      topic: '</script><script>alert(1)</script> Launch',
      visualStyle: 'Dark Neon',
      aspectRatio: '9:16',
      durationSec: 30,
    });
    const validPng1 = `data:image/png;base64,${Buffer.from('fake-png-bytes-1234567890').toString('base64')}`;
    const validJpg2 = `data:image/jpeg;base64,${Buffer.from('fake-jpg-bytes-0987654321').toString('base64')}`;
    const badSvg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
    const htmlWithMultiImg = buildMotionPlayerSrcDoc({
      storyboard,
      renderCode: '',
      referenceImages: [validPng1, badSvg, validJpg2],
    });
    assert.ok(htmlWithMultiImg.includes('Content-Security-Policy'));
    assert.ok(htmlWithMultiImg.includes('width="720" height="1280"'));
    assert.ok(!htmlWithMultiImg.includes('</script><script>alert(1)'));
    assert.ok(htmlWithMultiImg.includes(validPng1));
    assert.ok(htmlWithMultiImg.includes(validJpg2));
    assert.ok(!htmlWithMultiImg.includes('image/svg+xml'));
  });

  it('normalizes 3-AI Admin Motion Video config with 120s defaults and blocks Free & Starter by default', () => {
    const fallback = normalizeMotionVideoConfig('not-json');
    assert.equal(fallback.enabled, true);
    assert.equal(fallback.scriptModelId, 'auto');
    assert.equal(fallback.voiceoverEnabled, true);
    assert.equal(fallback.defaultVoiceName, 'Kore');
    assert.equal(fallback.storyboardModelId, 'auto');
    assert.equal(fallback.renderCodeModelId, 'auto');
    assert.equal(fallback.maxDurationSec, 120);
    assert.deepEqual([...MOTION_DURATIONS], [15, 30, 45, 60, 90, 120]);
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
      scriptModelId: 'mdl-openai-gpt-5',
      voiceoverEnabled: false,
      defaultVoiceName: 'Fenrir',
      storyboardModelId: 'mdl-or-claude-haiku',
      renderCodeModelId: 'mdl-or-claude-sonnet',
      fallbackToAutoIfUnavailable: false,
      maxDurationSec: 90,
      allowedPlanSlugs: ['Pro', 'pro', ' Ultra '],
    });
    assert.equal(custom.enabled, false);
    assert.equal(custom.scriptModelId, 'mdl-openai-gpt-5');
    assert.equal(custom.voiceoverEnabled, false);
    assert.equal(custom.defaultVoiceName, 'Fenrir');
    assert.equal(custom.storyboardModelId, 'mdl-or-claude-haiku');
    assert.equal(custom.renderCodeModelId, 'mdl-or-claude-sonnet');
    assert.equal(custom.maxDurationSec, 90);
    assert.deepEqual(custom.allowedPlanSlugs, ['pro', 'ultra']);
  });

  it('supports video footage overlay player runtime and validates footage frames strictly', () => {
    const validJpg = `data:image/jpeg;base64,${Buffer.from('fake-jpg-frame-1234567890').toString('base64')}`;
    const validFrames = filterValidMotionFootageFrames([
      validJpg,
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      validJpg,
      validJpg,
      validJpg,
    ]);
    assert.equal(validFrames.length, 3);

    const storyboard = normalizeStoryboardPayload({
      raw: null,
      topic: 'Product Demo Footage Overlay',
      visualStyle: 'Tech Explainer',
      aspectRatio: '16:9',
      durationSec: 90,
    });
    storyboard.hasVideoFootage = true;

    const html = buildMotionPlayerSrcDoc({
      storyboard,
      renderCode: '',
      hasVideoFootage: true,
    });
    assert.ok(html.includes('id="footage-source"'));
    assert.ok(html.includes('MOTION_SET_FOOTAGE'));
    assert.ok(html.includes('drawFootage'));
    assert.ok(html.includes('renderFootageOverlayFrame'));
    assert.ok(html.includes('const EXPECTS_FOOTAGE = true;'));
    assert.ok(html.includes('media-src data: blob:;'));
  });
});
