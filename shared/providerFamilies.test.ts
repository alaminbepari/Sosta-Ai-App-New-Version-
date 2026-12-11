import test from 'node:test';
import assert from 'node:assert/strict';
import type { AIModelRecord } from './types';
import {
  DEFAULT_PROVIDER_FAMILY_VISIBILITY,
  getVisibleProviderFamilies,
  groupModelsForAdminCatalog,
  isModelVisibleForFamilySettings,
  parseProviderFamilyVisibility,
  resolveEconomicalModelForFamily,
} from './providerFamilies';

function makeModel(overrides: Partial<AIModelRecord>): AIModelRecord {
  return {
    id: 'mdl-test',
    providerId: 'prov-openrouter',
    providerName: 'OpenRouter',
    providerSlug: 'openrouter',
    modelKey: 'openai/gpt-6-luna',
    displayName: 'Test Model',
    description: 'Test',
    capabilities: ['chat', 'writing', 'coding'],
    creditCostBase: 0,
    creditCostPer1kTokens: 400,
    providerInputCostPer1m: 0.1,
    providerOutputCostPer1m: 0.5,
    maxInputTokens: 200000,
    maxOutputTokens: 16384,
    minPlanTier: 0,
    isActive: true,
    providerActive: true,
    providerConfigured: true,
    accessibleOnCurrentPlan: true,
    ...overrides,
  };
}

const catalog: AIModelRecord[] = [
  makeModel({
    id: 'mdl-or-gpt6-luna',
    modelKey: 'openai/gpt-6-luna',
    displayName: 'GPT-6 Luna',
    minPlanTier: 0,
    creditCostPer1kTokens: 400,
    isActive: true,
  }),
  makeModel({
    id: 'mdl-or-gpt62-astra',
    modelKey: 'openai/gpt-6.2-astra',
    displayName: 'GPT-6.2 Astra',
    minPlanTier: 2,
    creditCostPer1kTokens: 18000,
    isActive: false,
  }),
  makeModel({
    id: 'mdl-or-gemini-4-hydrogen',
    modelKey: 'google/gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    minPlanTier: 0,
    creditCostPer1kTokens: 3000,
    isActive: true,
  }),
  makeModel({
    id: 'mdl-or-claude-sonnet',
    modelKey: 'anthropic/claude-sonnet-5.5',
    displayName: 'Claude Sonnet 5.5',
    minPlanTier: 1,
    creditCostPer1kTokens: 6000,
    isActive: true,
  }),
  makeModel({
    id: 'mdl-or-grok-47',
    modelKey: 'x-ai/grok-4.7',
    displayName: 'Grok 4.7',
    minPlanTier: 2,
    creditCostPer1kTokens: 4800,
    isActive: true,
  }),
  makeModel({
    id: 'mdl-or-nano-banana-21',
    modelKey: 'google/gemini-nano-banana-2.1',
    displayName: 'Nano Banana 2.1',
    capabilities: ['image'],
    isActive: true,
  }),
];

test('parseProviderFamilyVisibility handles valid JSON, partial objects, and corrupt strings safely', () => {
  assert.deepEqual(parseProviderFamilyVisibility(undefined), DEFAULT_PROVIDER_FAMILY_VISIBILITY);
  assert.deepEqual(parseProviderFamilyVisibility('not-json'), DEFAULT_PROVIDER_FAMILY_VISIBILITY);
  assert.deepEqual(
    parseProviderFamilyVisibility(JSON.stringify({ claude: false, chatgpt: true })),
    { chatgpt: true, gemini: true, claude: false, grok: true }
  );
  assert.deepEqual(parseProviderFamilyVisibility({ grok: false, gemini: false }), {
    chatgpt: true,
    gemini: false,
    claude: true,
    grok: false,
  });
});

test('isModelVisibleForFamilySettings hides chat models from disabled families while preserving image models', () => {
  const vis = { chatgpt: true, gemini: true, claude: false, grok: true };
  const claudeModel = catalog.find((m) => m.id === 'mdl-or-claude-sonnet')!;
  const gptModel = catalog.find((m) => m.id === 'mdl-or-gpt6-luna')!;
  const grokModel = catalog.find((m) => m.id === 'mdl-or-grok-47')!;
  const imageModel = catalog.find((m) => m.id === 'mdl-or-nano-banana-21')!;

  assert.equal(isModelVisibleForFamilySettings(claudeModel, vis), false);
  assert.equal(isModelVisibleForFamilySettings(gptModel, vis), true);
  assert.equal(isModelVisibleForFamilySettings(grokModel, vis), true);
  assert.equal(isModelVisibleForFamilySettings(imageModel, vis), true);
});

test('getVisibleProviderFamilies enforces ChatGPT -> Gemini -> Claude -> Grok order and excludes disabled/empty families', () => {
  const activeModels = catalog.filter((m) => m.isActive);
  const allVisible = getVisibleProviderFamilies(activeModels, DEFAULT_PROVIDER_FAMILY_VISIBILITY);
  assert.deepEqual(
    allVisible.map((f) => f.id),
    ['chatgpt', 'gemini', 'claude', 'grok']
  );

  const noClaude = getVisibleProviderFamilies(activeModels, { claude: false });
  assert.deepEqual(
    noClaude.map((f) => f.id),
    ['chatgpt', 'gemini', 'grok']
  );

  const withoutGrok = activeModels.filter((m) => m.id !== 'mdl-or-grok-47');
  const autoHidden = getVisibleProviderFamilies(withoutGrok, DEFAULT_PROVIDER_FAMILY_VISIBILITY);
  assert.deepEqual(
    autoHidden.map((f) => f.id),
    ['chatgpt', 'gemini', 'claude']
  );
});

test('groupModelsForAdminCatalog separates ChatGPT, Gemini, Claude, Grok, Image, and Video with cross-capability inclusion', () => {
  const extendedCatalog: AIModelRecord[] = [
    ...catalog,
    makeModel({
      id: 'mdl-or-gpt54-image-2',
      modelKey: 'openai/gpt-5.4-image-2',
      displayName: 'GPT-5.4 Image 2',
      capabilities: ['image'],
      minPlanTier: 2,
      creditCostBase: 35000,
      creditCostPer1kTokens: 0,
      isActive: true,
    }),
    makeModel({
      id: 'mdl-or-gpt-hybrid',
      modelKey: 'openai/gpt-hybrid-image',
      displayName: 'GPT Hybrid Chat+Image',
      capabilities: ['chat', 'image'],
      minPlanTier: 1,
      creditCostPer1kTokens: 4000,
      isActive: true,
    }),
    makeModel({
      id: 'mdl-or-claude-video-future',
      modelKey: 'anthropic/claude-video-future',
      displayName: 'Claude Video Future',
      capabilities: ['chat', 'video'],
      minPlanTier: 2,
      creditCostPer1kTokens: 8000,
      isActive: true,
    }),
    makeModel({
      id: 'mdl-or-gemini-omni-12-video',
      modelKey: 'google/gemini-omni-1.2-flash',
      displayName: 'Gemini Omni 1.2 Video',
      capabilities: ['video'],
      minPlanTier: 2,
      creditCostBase: 250000,
      creditCostPer1kTokens: 0,
      isActive: true,
    }),
  ];

  const groups = groupModelsForAdminCatalog(extendedCatalog);
  assert.deepEqual(
    groups.map((g) => g.id),
    ['chatgpt', 'gemini', 'claude', 'grok', 'image', 'video']
  );

  const gptGroup = groups.find((g) => g.id === 'chatgpt')!;
  assert.equal(gptGroup.totalCount, 3);
  assert.ok(gptGroup.models.some((m) => m.id === 'mdl-or-gpt-hybrid'));

  const claudeGroup = groups.find((g) => g.id === 'claude')!;
  assert.equal(claudeGroup.totalCount, 2);
  assert.ok(claudeGroup.models.some((m) => m.id === 'mdl-or-claude-video-future'));

  const imageGroup = groups.find((g) => g.id === 'image')!;
  assert.equal(imageGroup.isChatProviderFamily, false);
  assert.equal(imageGroup.totalCount, 3);
  assert.ok(imageGroup.models.some((m) => m.id === 'mdl-or-gpt54-image-2'));
  assert.ok(imageGroup.models.some((m) => m.id === 'mdl-or-gpt-hybrid'));
  assert.ok(imageGroup.models.some((m) => m.id === 'mdl-or-nano-banana-21'));

  const videoGroup = groups.find((g) => g.id === 'video')!;
  assert.equal(videoGroup.isChatProviderFamily, false);
  assert.equal(videoGroup.totalCount, 2);
  assert.ok(videoGroup.models.some((m) => m.id === 'mdl-or-gemini-omni-12-video'));
  assert.ok(videoGroup.models.some((m) => m.id === 'mdl-or-claude-video-future'));
});

test('resolveEconomicalModelForFamily always selects the lowest-credit accessible model and respects vision needs', () => {
  const gptModels: AIModelRecord[] = [
    makeModel({
      id: 'mdl-gpt-pro',
      modelKey: 'openai/gpt-6.2-astra-pro',
      displayName: 'GPT-6.2 Astra Pro',
      creditCostPer1kTokens: 24000,
      minPlanTier: 2,
      capabilities: ['chat', 'vision'],
      accessibleOnCurrentPlan: true,
    }),
    makeModel({
      id: 'mdl-gpt-mid',
      modelKey: 'openai/gpt-6.1-terra',
      displayName: 'GPT-6.1 Terra',
      creditCostPer1kTokens: 3000,
      minPlanTier: 1,
      capabilities: ['chat', 'vision'],
      accessibleOnCurrentPlan: true,
    }),
    makeModel({
      id: 'mdl-gpt-cheap-no-vision',
      modelKey: 'openai/gpt-6-mini-text',
      displayName: 'GPT-6 Mini Text',
      creditCostPer1kTokens: 200,
      minPlanTier: 0,
      capabilities: ['chat'],
      accessibleOnCurrentPlan: true,
    }),
    makeModel({
      id: 'mdl-gpt-cheap-locked',
      modelKey: 'openai/gpt-6-promo',
      displayName: 'GPT-6 Promo',
      creditCostPer1kTokens: 100,
      minPlanTier: 2,
      capabilities: ['chat', 'vision'],
      accessibleOnCurrentPlan: false,
    }),
  ];

  const cheapestAccessible = resolveEconomicalModelForFamily(gptModels, 'chatgpt');
  assert.equal(cheapestAccessible?.id, 'mdl-gpt-cheap-no-vision');

  const cheapestWithVision = resolveEconomicalModelForFamily(gptModels, 'chatgpt', {
    requireVision: true,
  });
  assert.equal(cheapestWithVision?.id, 'mdl-gpt-mid');

  const guestCheapest = resolveEconomicalModelForFamily(gptModels, 'chatgpt', { isGuest: true });
  assert.equal(guestCheapest?.id, 'mdl-gpt-cheap-no-vision');
});

test('provider family branding overrides rename Meta Llama -> Muse AI and NVIDIA cleanly', async () => {
  const {
    getProviderFamilyMeta,
    isSafeBrandLogoUrl,
    parseProviderFamilyBranding,
    setGlobalProviderFamilyBranding,
  } = await import('./providerFamilies');

  const parsed = parseProviderFamilyBranding({
    'meta-llama': {
      label: 'Muse AI',
      shortLabel: 'Muse',
      subtitle: 'Custom fast Bangla & English assistant',
      logoUrl: 'https://cdn.example.com/muse-logo.png',
      badgeText: 'MU',
      badgeColor: '#6366f1',
    },
    nvidia: {
      label: 'Nova Engine',
      subtitle: 'Custom NVIDIA reasoning cluster',
      logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    },
  });

  const metaLlama = getProviderFamilyMeta('meta-llama', parsed);
  assert.equal(metaLlama.label, 'Muse AI');
  assert.equal(metaLlama.shortLabel, 'Muse');
  assert.equal(metaLlama.subtitle, 'Custom fast Bangla & English assistant');
  assert.equal(metaLlama.logoUrl, 'https://cdn.example.com/muse-logo.png');
  assert.equal(metaLlama.badgeText, 'MU');
  assert.equal(metaLlama.badgeColor, '#6366f1');
  assert.equal(metaLlama.hasCustomBrand, true);

  const nvidiaMeta = getProviderFamilyMeta('nvidia', parsed);
  assert.equal(nvidiaMeta.label, 'Nova Engine');
  assert.ok(nvidiaMeta.logoUrl?.startsWith('data:image/png;base64,'));

  // Global registry sync & reset
  setGlobalProviderFamilyBranding(parsed);
  assert.equal(getProviderFamilyMeta('meta-llama').label, 'Muse AI');
  setGlobalProviderFamilyBranding({});
  assert.equal(getProviderFamilyMeta('meta-llama').label, 'Meta Llama');

  // Strict security checks for logo URLs
  assert.equal(isSafeBrandLogoUrl('https://cdn.example.com/logo.webp'), true);
  assert.equal(isSafeBrandLogoUrl('data:image/png;base64,AAAA'), true);
  assert.equal(isSafeBrandLogoUrl('javascript:alert(1)'), false);
  assert.equal(isSafeBrandLogoUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isSafeBrandLogoUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeBrandLogoUrl('http://example.com/logo.png'), false);
  assert.equal(isSafeBrandLogoUrl('https://localhost/logo.png'), false);
  assert.equal(isSafeBrandLogoUrl('https://127.0.0.1/logo.png'), false);
  assert.equal(isSafeBrandLogoUrl('https://169.254.169.254/latest/meta-data'), false);
});
