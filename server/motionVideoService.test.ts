import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getMotionVideoConfig, saveMotionVideoConfig } from './db';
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
  computeMotionTimelineFrames,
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
      enabledModelIds: ['mdl-or-gpt6-luna', 'mdl-or-claude-haiku', 'mdl-or-gpt6-luna', '  '],
    });
    assert.equal(custom.enabled, false);
    assert.equal(custom.scriptModelId, 'mdl-openai-gpt-5');
    assert.equal(custom.voiceoverEnabled, false);
    assert.equal(custom.defaultVoiceName, 'Fenrir');
    assert.equal(custom.storyboardModelId, 'mdl-or-claude-haiku');
    assert.equal(custom.renderCodeModelId, 'mdl-or-claude-sonnet');
    assert.equal(custom.maxDurationSec, 90);
    assert.deepEqual(custom.allowedPlanSlugs, ['pro', 'ultra']);
    assert.deepEqual(custom.enabledModelIds, ['mdl-or-gpt6-luna', 'mdl-or-claude-haiku']);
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

  it('resolves FreeModel models natively for all Motion Video stages when only FREEMODEL_API_KEY is set', async () => {
    const { resolveMotionModelCandidatesForStage, resolveMotionModelForStage } = await import(
      './motionVideoService'
    );
    const savedEnv = {
      FREEMODEL_API_KEY: process.env.FREEMODEL_API_KEY,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    };

    const prevMotionCfg = getMotionVideoConfig();

    try {
      saveMotionVideoConfig({
        ...prevMotionCfg,
        scriptModelId: 'auto',
        storyboardModelId: 'auto',
        renderCodeModelId: 'auto',
      });
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.OPENAI_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.GEMINI_API_KEY;
      process.env.FREEMODEL_API_KEY = 'fm_test_motion_video_key_12345';

      const scriptModel = resolveMotionModelForStage('script');
      assert.equal(scriptModel.providerSlug, 'freemodel');
      assert.equal(scriptModel.envKeyName, 'FREEMODEL_API_KEY');
      assert.equal(scriptModel.modelKey, 'claude-haiku-5.5');

      const storyboardCandidates = resolveMotionModelCandidatesForStage('storyboard');
      assert.ok(storyboardCandidates.length >= 3);
      assert.equal(storyboardCandidates[0].providerSlug, 'freemodel');
      assert.equal(storyboardCandidates[0].modelKey, 'claude-haiku-5.5');
      assert.ok(
        storyboardCandidates.some(
          (c) =>
            c.providerSlug === 'freemodel' &&
            (c.modelKey === 'gpt-6.2-astra' || c.modelKey === 'deepseek-v4.1-flash-1017')
        ),
        'Expected FreeModel free-tier backup model in storyboard candidates'
      );
      assert.equal(
        storyboardCandidates.some(
          (c) => c.modelKey === 'claude-sonnet-5-5' || c.modelKey === 'claude-sonnet-5'
        ),
        false,
        'Paid-only claude-sonnet-5 and claude-sonnet-5-5 must not be auto-selected on FreeModel'
      );

      const renderModel = resolveMotionModelForStage('renderCode');
      assert.equal(renderModel.providerSlug, 'freemodel');
      assert.equal(renderModel.modelKey, 'claude-haiku-5.5');
    } finally {
      saveMotionVideoConfig(prevMotionCfg);
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('gracefully falls back to Studio Motion Engine when renderCode generation fails without aborting', async () => {
    const { generateMotionCanvasCode } = await import('./motionVideoService');
    const savedEnv = {
      FREEMODEL_API_KEY: process.env.FREEMODEL_API_KEY,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    };

    try {
      delete process.env.FREEMODEL_API_KEY;
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.OPENAI_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.GEMINI_API_KEY;

      const storyboard = normalizeStoryboardPayload({
        raw: null,
        topic: 'Smart Workspace Launch',
        visualStyle: 'Tech Explainer',
        aspectRatio: '16:9',
        durationSec: 15,
      });

      const controller = new AbortController();
      const result = await generateMotionCanvasCode({
        storyboard,
        signal: controller.signal,
      });

      assert.equal(result.usedFallbackTemplate, true);
      assert.equal(result.renderCode, '');
      assert.equal(result.modelDisplayName, 'Studio Motion Engine');
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('builds provider-diverse failover candidates across FreeModel, OpenRouter, OpenAI, Anthropic, and Gemini', async () => {
    const { resolveMotionModelCandidatesForStage } = await import('./motionVideoService');
    const keys = [
      'FREEMODEL_API_KEY',
      'OPENROUTER_API_KEY',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'GEMINI_API_KEY',
    ];
    const savedEnv: Record<string, string | undefined> = {};
    keys.forEach((k) => {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    });

    try {
      process.env.OPENROUTER_API_KEY = 'sk-or-test-key-12345';
      process.env.FREEMODEL_API_KEY = 'fm_test_key_12345';
      process.env.OPENAI_API_KEY = 'sk-openai-test-12345';
      process.env.ANTHROPIC_API_KEY = 'sk-ant-test-12345';
      process.env.GEMINI_API_KEY = 'AIza-gemini-test-12345';

      const candidates = resolveMotionModelCandidatesForStage('storyboard');
      const providers = new Set(candidates.map((c) => c.envKeyName));
      assert.ok(providers.has('OPENROUTER_API_KEY'), 'OpenRouter should be included');
      assert.ok(providers.has('FREEMODEL_API_KEY'), 'FreeModel should be included');
      assert.ok(providers.has('OPENAI_API_KEY'), 'OpenAI should be included');
      assert.ok(providers.has('ANTHROPIC_API_KEY'), 'Anthropic should be included');
      assert.ok(providers.has('GEMINI_API_KEY'), 'Gemini should be included');
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('produces a clean multi-scene storyboard in Bangla & English even when upstream providers are unavailable', async () => {
    const { directProduceMotionVideo } = await import('./motionVideoService');
    const keys = [
      'FREEMODEL_API_KEY',
      'OPENROUTER_API_KEY',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'GEMINI_API_KEY',
    ];
    const savedEnv: Record<string, string | undefined> = {};
    keys.forEach((k) => {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    });

    try {
      const controller = new AbortController();
      const result = await directProduceMotionVideo({
        voiceoverInput:
          'Meet the next generation of smart workspaces. Automate your daily workflow, connect every tool in one place, and launch projects 3x faster.',
        visualStyle: 'Tech Explainer',
        aspectRatio: '16:9',
        durationSec: 15,
        signal: controller.signal,
      });

      assert.ok(result.storyboard.scenes.length >= 3);
      const sum = result.storyboard.scenes.reduce((acc, s) => acc + s.durationSec, 0);
      assert.equal(Math.round(sum), 15);
      assert.equal(result.usedFallbackTemplate, false);
      assert.equal(result.modelsUsed.renderCode, 'Remotion 2.5D Engine');
      assert.equal(result.storyboard.motionDimension, '2.5D');
      assert.equal(result.storyboard.showCaptions, true);

      const banglaSb = normalizeStoryboardPayload({
        raw: null,
        topic:
          'আধুনিক AI দিয়ে দ্রুত ভিডিও বানান। আপনার কাজ হবে তিন গুণ দ্রুত। আজই শুরু করুন আপনার স্মার্ট জার্নি।',
        visualStyle: 'Dark Neon',
        aspectRatio: '9:16',
        durationSec: 15,
      });
      assert.equal(banglaSb.scenes.length, 3);
      assert.ok(banglaSb.scenes[0].subtitle.includes('আধুনিক AI'));
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('normalizes 2D & 2.5D Remotion storyboard metadata, charts, camera motion, and transitions cleanly', () => {
    const storyboard25d = normalizeStoryboardPayload({
      raw: {
        videoTitle: 'Magic Motion Launch',
        conceptSummary: '2.5D cinema showcase with charts and kinetic captions.',
        motionDimension: '2.5D',
        depthIntensity: 0.85,
        showCaptions: true,
        scenes: [
          {
            id: 's1',
            durationSec: 5,
            title: 'Build Videos 10x Faster',
            subtitle: 'Studio-grade 2.5D perspective graphics in seconds.',
            badgeLabel: 'REMOTION ENGINE',
            layoutStyle: 'hero-kinetic',
            cameraMotion: 'orbit-tilt',
            transitionStyle: 'flip-3d',
            bulletPoints: ['2.5D Depth Stage', 'Kinetic Captions', 'Instant MP4'],
            chartValues: [
              { label: 'Q1', value: 42 },
              { label: 'Q2', value: 78 },
              { label: 'Q3', value: 96 },
            ],
          },
          {
            id: 's2',
            durationSec: 5,
            title: 'Real-Time Live Editing',
            subtitle: 'Tweak scenes, depth, and colors with zero wait.',
            layoutStyle: 'feature-grid',
            cameraMotion: 'zoom-in',
            transitionStyle: 'zoom-blur',
          },
          {
            id: 's3',
            durationSec: 5,
            title: 'Start Creating Today',
            subtitle: 'Export crisp 1080p MP4 with voiceover.',
            layoutStyle: 'callout-finale',
            cameraMotion: 'zoom-out',
            transitionStyle: 'wipe',
          },
        ],
      },
      topic: 'Magic Motion Launch',
      visualStyle: '2.5D Cinema',
      aspectRatio: '16:9',
      durationSec: 15,
      motionDimension: '2.5D',
      showCaptions: true,
    });

    assert.equal(storyboard25d.visualStyle, '2.5D Cinema');
    assert.equal(storyboard25d.motionDimension, '2.5D');
    assert.equal(storyboard25d.depthIntensity, 0.85);
    assert.equal(storyboard25d.showCaptions, true);
    assert.equal(storyboard25d.scenes[0].badgeLabel, 'REMOTION ENGINE');
    assert.equal(storyboard25d.scenes[0].cameraMotion, 'orbit-tilt');
    assert.equal(storyboard25d.scenes[0].transitionStyle, 'flip-3d');
    assert.deepEqual(storyboard25d.scenes[0].bulletPoints, [
      '2.5D Depth Stage',
      'Kinetic Captions',
      'Instant MP4',
    ]);
    assert.equal(storyboard25d.scenes[0].chartValues?.length, 3);

    const timeline = computeMotionTimelineFrames(storyboard25d, 30);
    assert.equal(timeline.fps, 30);
    assert.equal(timeline.segments.length, 3);
    assert.equal(timeline.segments[0].fromFrame, 0);
    assert.equal(
      timeline.segments[1].fromFrame,
      timeline.segments[0].fromFrame + timeline.segments[0].durationInFrames
    );
    assert.equal(
      timeline.segments[2].fromFrame,
      timeline.segments[1].fromFrame + timeline.segments[1].durationInFrames
    );
    assert.equal(
      timeline.totalFrames,
      timeline.segments.reduce((acc, seg) => acc + seg.durationInFrames, 0)
    );

    const storyboard2d = normalizeStoryboardPayload({
      raw: null,
      topic: 'SaaS 2D Launch',
      visualStyle: 'SaaS 3D Showcase',
      aspectRatio: '9:16',
      durationSec: 15,
      motionDimension: '2D',
      showCaptions: false,
    });
    assert.equal(storyboard2d.visualStyle, 'SaaS 3D Showcase');
    assert.equal(storyboard2d.motionDimension, '2D');
    assert.equal(storyboard2d.depthIntensity, 0);
    assert.equal(storyboard2d.showCaptions, false);

    const exportHtml = buildMotionPlayerSrcDoc({
      storyboard: storyboard25d,
      renderCode: '',
    });
    assert.ok(exportHtml.includes('drawKineticCaptionBar'));
    assert.ok(exportHtml.includes('callout-finale'));
    assert.ok(exportHtml.includes('timeline-flow'));
    assert.ok(exportHtml.includes('feature-grid'));
    assert.ok(exportHtml.includes('is25D'));
  });

  it('recognizes Cartesia and ElevenLabs TTS configuration and caches rejected Cartesia keys cleanly', async () => {
    const {
      clearRejectedTtsKeyCache,
      isAnyServerTtsConfigured,
      synthesizeMotionTtsClip,
    } = await import('./motionVideoService');
    const keys = ['CARTESIA_API_KEY', 'ELEVENLABS_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY'];
    const saved: Record<string, string | undefined> = {};
    keys.forEach((k) => {
      saved[k] = process.env[k];
      delete process.env[k];
    });
    const prevFetch = globalThis.fetch;
    const prevMotionCfg = getMotionVideoConfig();
    saveMotionVideoConfig({ ...prevMotionCfg, voiceProvider: 'auto', voiceoverEnabled: true });

    try {
      clearRejectedTtsKeyCache();
      assert.equal(isAnyServerTtsConfigured(), false);
      process.env.CARTESIA_API_KEY = 'sk_car_test_tts_123456';
      assert.equal(isAnyServerTtsConfigured(), true);
      delete process.env.CARTESIA_API_KEY;

      process.env.ELEVENLABS_API_KEY = 'xi_test_tts_123456';
      assert.equal(isAnyServerTtsConfigured(), true);

      // Both configured: Cartesia uses X-API-Key first; on 401 tries Bearer; if still 401 caches rejection and falls back to ElevenLabs
      process.env.CARTESIA_API_KEY = 'sk_car_test_tts_123456';
      const calls: Array<{ url: string; hasXApiKey: boolean }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers || {}) as Record<string, string>;
        calls.push({ url, hasXApiKey: Boolean(headers['X-API-Key']) });
        if (url.includes('api.cartesia.ai')) {
          return new Response('Invalid API key', { status: 401 });
        }
        if (url.includes('api.elevenlabs.io')) {
          return new Response(Uint8Array.from([0x49, 0x44, 0x33, 0x03, 0x00]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const out1 = await synthesizeMotionTtsClip({
        text: 'Hello from Cartesia and ElevenLabs TTS test.',
        voiceName: 'Kore',
      });
      assert.equal(calls[0].hasXApiKey, true);
      assert.equal(calls.filter((c) => c.url.includes('api.cartesia.ai')).length, 2);
      assert.ok(out1.audioDataUrl.startsWith('data:audio/mpeg;base64,'));
      assert.match(out1.engineLabel, /ElevenLabs Voice/i);

      // Second call skips rejected Cartesia key immediately without another 401 round-trip
      const callsBeforeSecond = calls.length;
      const out2 = await synthesizeMotionTtsClip({
        text: 'Second scene voiceover clip.',
        voiceName: 'Kore',
      });
      assert.equal(calls.slice(callsBeforeSecond).filter((c) => c.url.includes('api.cartesia.ai')).length, 0);
      assert.match(out2.engineLabel, /ElevenLabs Voice/i);
    } finally {
      clearRejectedTtsKeyCache();
      globalThis.fetch = prevFetch;
      saveMotionVideoConfig(prevMotionCfg);
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('reports per-provider voice readiness accurately and excludes claude-sonnet-5 from Claude artifact auto candidates', async () => {
    const { getVoiceProviderReadiness } = await import('./motionVideoService');
    const { resolveClaudeMotionCandidates } = await import('./claudeMotionArtifactService');

    const keys = [
      'CARTESIA_API_KEY',
      'ELEVENLABS_API_KEY',
      'GEMINI_API_KEY',
      'OPENAI_API_KEY',
      'FREEMODEL_API_KEY',
    ];
    const saved: Record<string, string | undefined> = {};
    keys.forEach((k) => {
      saved[k] = process.env[k];
      delete process.env[k];
    });

    try {
      process.env.CARTESIA_API_KEY = 'sk_car_ready_123456';
      process.env.GEMINI_API_KEY = '__AIST_SYNTHETIC_IGNORED';
      process.env.FREEMODEL_API_KEY = 'fm_test_claude_artifact_12345';

      assert.deepEqual(getVoiceProviderReadiness(), {
        cartesia: true,
        elevenlabs: false,
        gemini: false,
        openai: false,
      });

      const claudeCandidates = resolveClaudeMotionCandidates('auto');
      assert.ok(claudeCandidates.some((c) => c.modelKey === 'claude-haiku-5.5'));
      assert.equal(
        claudeCandidates.some(
          (c) =>
            c.providerSlug === 'freemodel' &&
            (c.modelKey === 'claude-sonnet-5' || c.modelKey === 'claude-sonnet-5-5')
        ),
        false
      );
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('auto-detects Bangla/English/multilingual speech and selects matching Cartesia language & voice', async () => {
    const {
      clearRejectedTtsKeyCache,
      detectSpeechLanguageFromText,
      synthesizeMotionTtsClip,
    } = await import('./motionVideoService');

    assert.equal(detectSpeechLanguageFromText('আমাদের নতুন প্রোডাক্ট লঞ্চ হচ্ছে!'), 'bn');
    assert.equal(detectSpeechLanguageFromText('Launch your new product today!'), 'en');
    assert.equal(detectSpeechLanguageFromText('नमस्ते दुनिया'), 'hi');
    assert.equal(detectSpeechLanguageFromText('مرحبا بالعالم'), 'ar');
    assert.equal(detectSpeechLanguageFromText('آپ کیسے ہیں'), 'ur');

    const prevKey = process.env.CARTESIA_API_KEY;
    const prevVoiceId = process.env.CARTESIA_VOICE_ID;
    const prevFetch = globalThis.fetch;
    const prevMotionCfg = getMotionVideoConfig();
    saveMotionVideoConfig({
      ...prevMotionCfg,
      voiceProvider: 'cartesia',
      voiceoverEnabled: true,
      cartesiaVoiceId: '',
    });

    try {
      clearRejectedTtsKeyCache();
      process.env.CARTESIA_API_KEY = 'sk_car_lang_test_123456';
      delete process.env.CARTESIA_VOICE_ID;

      const sentBodies: Array<Record<string, unknown>> = [];
      let discoveredVoice = false;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/voices')) {
          discoveredVoice = true;
          return new Response(
            JSON.stringify({
              data: [
                { id: '11111111-1111-1111-1111-111111111111', language: 'en' },
                { id: '22222222-2222-2222-2222-222222222222', language: 'bn' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/tts/bytes')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          sentBodies.push(parsed);
          const vId = (parsed.voice as { id?: string } | undefined)?.id;
          if (parsed.language === 'bn' && vId !== '22222222-2222-2222-2222-222222222222') {
            return new Response('Voice does not support language bn', { status: 400 });
          }
          // Minimal valid WAV header (44 bytes + 4 bytes silence)
          const wav = Buffer.alloc(48);
          wav.write('RIFF', 0);
          wav.writeUInt32LE(40, 4);
          wav.write('WAVE', 8);
          wav.write('fmt ', 12);
          wav.writeUInt32LE(16, 16);
          wav.writeUInt16LE(1, 20);
          wav.writeUInt16LE(1, 22);
          wav.writeUInt32LE(24000, 24);
          wav.writeUInt32LE(48000, 28);
          wav.writeUInt16LE(2, 32);
          wav.writeUInt16LE(16, 34);
          wav.write('data', 36);
          wav.writeUInt32LE(4, 40);
          return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const bnOut = await synthesizeMotionTtsClip({
        text: 'স্বাগতম আমাদের বাংলা ভিডিও স্টুডিওতে।',
        voiceName: 'Kore',
      });
      assert.equal(discoveredVoice, true);
      assert.equal(sentBodies[0].language, 'bn');
      assert.equal(
        (sentBodies[0].output_format as { sample_rate?: number } | undefined)?.sample_rate,
        44100
      );
      assert.equal((sentBodies[1].voice as { id?: string }).id, '22222222-2222-2222-2222-222222222222');
      assert.match(bnOut.engineLabel, /Cartesia Sonic/i);

      const enOut = await synthesizeMotionTtsClip({
        text: 'Welcome to our English video studio.',
        voiceName: 'Kore',
      });
      assert.equal(sentBodies[sentBodies.length - 1].language, 'en');
      assert.match(enOut.engineLabel, /Cartesia Sonic/i);
    } finally {
      clearRejectedTtsKeyCache();
      globalThis.fetch = prevFetch;
      saveMotionVideoConfig(prevMotionCfg);
      if (prevKey === undefined) delete process.env.CARTESIA_API_KEY;
      else process.env.CARTESIA_API_KEY = prevKey;
      if (prevVoiceId === undefined) delete process.env.CARTESIA_VOICE_ID;
      else process.env.CARTESIA_VOICE_ID = prevVoiceId;
    }
  });

  it('lists Cartesia voices and applies admin-selected cartesiaVoiceId override', async () => {
    const {
      clearRejectedTtsKeyCache,
      listCartesiaVoices,
      synthesizeMotionTtsClip,
    } = await import('./motionVideoService');

    const prevKey = process.env.CARTESIA_API_KEY;
    const prevVoiceId = process.env.CARTESIA_VOICE_ID;
    const prevFetch = globalThis.fetch;
    const prevMotionCfg = getMotionVideoConfig();
    const customVoiceId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

    try {
      clearRejectedTtsKeyCache();
      process.env.CARTESIA_API_KEY = 'sk_car_list_test_123456';
      process.env.CARTESIA_VOICE_ID = '99999999-9999-9999-9999-999999999999';
      saveMotionVideoConfig({
        ...prevMotionCfg,
        voiceProvider: 'cartesia',
        cartesiaVoiceId: customVoiceId,
        voiceoverEnabled: true,
      });

      let usedVoiceId: string | undefined;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/voices')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: customVoiceId,
                  name: 'Nadia Bangla',
                  language: 'bn',
                  description: 'Warm expressive narrator',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/tts/bytes')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as { voice?: { id?: string } };
          usedVoiceId = parsed.voice?.id;
          const wav = Buffer.alloc(48);
          wav.write('RIFF', 0);
          wav.writeUInt32LE(40, 4);
          wav.write('WAVE', 8);
          wav.write('fmt ', 12);
          wav.writeUInt32LE(16, 16);
          wav.writeUInt16LE(1, 20);
          wav.writeUInt16LE(1, 22);
          wav.writeUInt32LE(44100, 24);
          wav.writeUInt32LE(88200, 28);
          wav.writeUInt16LE(2, 32);
          wav.writeUInt16LE(16, 34);
          wav.write('data', 36);
          wav.writeUInt32LE(4, 40);
          return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const listOut = await listCartesiaVoices();
      assert.equal(listOut.ok, true);
      assert.equal(listOut.configured, true);
      assert.equal(listOut.voices.length, 1);
      assert.equal(listOut.voices[0].id, customVoiceId);
      assert.equal(listOut.voices[0].name, 'Nadia Bangla');

      await synthesizeMotionTtsClip({ text: 'হ্যালো বাংলাদেশ!', voiceName: 'Kore' });
      assert.equal(usedVoiceId, customVoiceId);
    } finally {
      clearRejectedTtsKeyCache();
      globalThis.fetch = prevFetch;
      saveMotionVideoConfig(prevMotionCfg);
      if (prevKey === undefined) delete process.env.CARTESIA_API_KEY;
      else process.env.CARTESIA_API_KEY = prevKey;
      if (prevVoiceId === undefined) delete process.env.CARTESIA_VOICE_ID;
      else process.env.CARTESIA_VOICE_ID = prevVoiceId;
    }
  });
});

