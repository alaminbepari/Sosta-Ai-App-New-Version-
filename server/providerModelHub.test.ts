import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFICIAL_PROVIDER_PRESETS,
  probeProviderLiveConnection,
  searchHubDiscoveredModels,
  syncConfiguredEnvProviders,
  type HubDiscoveredModel,
} from './providerModelHub';
import { classifyModelProviderFamily } from '../shared/providerFamilies';

test('OFFICIAL_PROVIDER_PRESETS includes OpenRouter and future direct API providers', async () => {
  const slugs = OFFICIAL_PROVIDER_PRESETS.map((p) => p.slug);
  for (const expected of ['openrouter', 'google', 'openai', 'anthropic', 'groq', 'deepseek']) {
    assert.ok(slugs.includes(expected), `Expected preset "${expected}"`);
  }

  const openrouter = OFFICIAL_PROVIDER_PRESETS.find((p) => p.slug === 'openrouter');
  assert.equal(openrouter?.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(openrouter?.envKeyName, 'OPENROUTER_API_KEY');
});

test('syncConfiguredEnvProviders auto-registers configured providers and skips unconfigured ones', async () => {
  const providers = new Map<string, { id: string; slug: string; is_active: number }>();
  const models: Array<{ id: string; provider_id: string }> = [];

  const mockDb = {
    prepare(sql: string) {
      if (sql.includes('SELECT id, is_active FROM ai_providers')) {
        return {
          get: (id: unknown) => providers.get(String(id)),
          run: () => ({}),
        };
      }
      if (sql.includes('INSERT INTO ai_providers')) {
        return {
          get: () => undefined,
          run: (id: unknown, slug: unknown) => {
            providers.set(String(id), { id: String(id), slug: String(slug), is_active: 1 });
            return { changes: 1 };
          },
        };
      }
      if (sql.includes('SELECT COUNT(*) as c FROM ai_models')) {
        return {
          get: (providerId: unknown) => ({
            c: models.filter((m) => m.provider_id === String(providerId)).length,
          }),
          run: () => ({}),
        };
      }
      if (sql.includes('INSERT OR IGNORE INTO ai_models')) {
        return {
          get: () => undefined,
          run: (id: unknown, providerId: unknown) => {
            models.push({ id: String(id), provider_id: String(providerId) });
            return { changes: 1 };
          },
        };
      }
      return { get: () => undefined, run: () => ({}) };
    },
  };

  const res = await syncConfiguredEnvProviders(mockDb, {
    OPENROUTER_API_KEY: 'sk-or-v1-validtestkey123',
    GEMINI_API_KEY: 'AIzaSyValidTestKey123456',
    OPENAI_API_KEY: '',
  });

  assert.deepEqual(res.syncedSlugs, ['openrouter', 'google']);
  assert.ok(providers.has('prov-openrouter'));
  assert.ok(providers.has('prov-google'));
  assert.equal(providers.has('prov-openai'), false);
  assert.ok(res.addedModelsCount > 0);
});

test('searchHubDiscoveredModels filters and ranks multi-route models accurately', async () => {
  const sample: HubDiscoveredModel[] = [
    {
      modelKey: 'gemini-2.5-pro',
      displayName: 'Gemini 2.5 Pro',
      description: 'Official Google Gemini',
      providerId: 'prov-google',
      providerSlug: 'google',
      providerName: 'Google Gemini',
      vendorFamilyId: 'gemini',
      vendorFamilyLabel: 'Gemini',
      capabilities: ['chat', 'coding', 'vision', 'reasoning'],
      providerInputCostPer1m: 1.25,
      providerOutputCostPer1m: 10,
      creditCostBase: 0,
      creditCostPer1kTokens: 1200,
      maxInputTokens: 1048576,
      maxOutputTokens: 65536,
      minPlanTier: 2,
      createdTimestamp: 1760000000,
      source: 'live',
    },
    {
      modelKey: 'gpt-4.1-mini',
      displayName: 'GPT-4.1 Mini',
      description: 'Official OpenAI GPT',
      providerId: 'prov-openai',
      providerSlug: 'openai',
      providerName: 'OpenAI (GPT)',
      vendorFamilyId: 'chatgpt',
      vendorFamilyLabel: 'ChatGPT',
      capabilities: ['chat', 'coding', 'vision'],
      providerInputCostPer1m: 0.4,
      providerOutputCostPer1m: 1.6,
      creditCostBase: 0,
      creditCostPer1kTokens: 500,
      maxInputTokens: 1000000,
      maxOutputTokens: 32768,
      minPlanTier: 0,
      createdTimestamp: 1759000000,
      source: 'catalog',
    },
    {
      modelKey: 'claude-sonnet-4-5-20250929',
      displayName: 'Claude Sonnet 4.5',
      description: 'Official Anthropic Claude',
      providerId: 'prov-anthropic',
      providerSlug: 'anthropic',
      providerName: 'Anthropic (Claude)',
      vendorFamilyId: 'claude',
      vendorFamilyLabel: 'Claude',
      capabilities: ['chat', 'coding', 'vision', 'reasoning'],
      providerInputCostPer1m: 3,
      providerOutputCostPer1m: 15,
      creditCostBase: 0,
      creditCostPer1kTokens: 2000,
      maxInputTokens: 200000,
      maxOutputTokens: 64000,
      minPlanTier: 2,
      createdTimestamp: 1761000000,
      source: 'catalog',
    },
  ];

  const geminiMatches = searchHubDiscoveredModels(sample, 'gemini', 10);
  assert.equal(geminiMatches.length, 1);
  assert.equal(geminiMatches[0].modelKey, 'gemini-2.5-pro');

  const claudeMatches = searchHubDiscoveredModels(sample, 'anthropic claude', 10);
  assert.equal(claudeMatches.length, 1);
  assert.equal(claudeMatches[0].providerSlug, 'anthropic');
});

test('classifyModelProviderFamily honors explicit assignedFamilyId override', async () => {
  const assigned = classifyModelProviderFamily({
    id: 'mdl-custom-1',
    modelKey: 'custom/fast-model',
    displayName: 'Custom Fast Model',
    capabilities: ['chat'],
    providerSlug: 'openrouter',
    assignedFamilyId: 'gemini',
  });
  assert.equal(assigned, 'gemini');
});

test('probeProviderLiveConnection blocks private/loopback URLs (SSRF guard)', async () => {
  const prevKey = process.env.TEST_SSRF_KEY;
  process.env.TEST_SSRF_KEY = 'sk-test-valid-length-key-12345';
  try {
    const res = await probeProviderLiveConnection({
      id: 'prov-evil',
      slug: 'evil',
      name: 'Evil Local',
      baseUrl: 'http://169.254.169.254/latest/meta-data',
      envKeyName: 'TEST_SSRF_KEY',
      isActive: true,
    });
    assert.equal(res.ok, false);
    assert.match(res.message, /HTTPS|local|private/i);
  } finally {
    if (prevKey === undefined) delete process.env.TEST_SSRF_KEY;
    else process.env.TEST_SSRF_KEY = prevKey;
  }
});

test('probeProviderLiveConnection for FreeModel uses max_tokens >= 16 and falls back if first probe model returns 400', async () => {
  const prevKey = process.env.FREEMODEL_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.FREEMODEL_API_KEY = 'fm_test_valid_length_key_12345';
  const calls: Array<{ model?: string; max_tokens?: number }> = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as {
      model?: string;
      max_tokens?: number;
    };
    calls.push(body);
    if (calls.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'Temporary model error' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ id: 'chatcmpl-1', choices: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await probeProviderLiveConnection({
      id: 'prov-freemodel',
      slug: 'freemodel',
      name: 'FreeModel (freemodel.in)',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      isActive: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.isConfigured, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].max_tokens, 16);
    assert.equal(calls[0].model, 'claude-haiku-5.5');
    assert.equal(calls[1].model, 'gpt-6.2-astra');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevKey;
  }
});

test('probeProviderLiveConnection for FreeModel stops immediately on 401 and surfaces safe detail', async () => {
  const prevKey = process.env.FREEMODEL_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.FREEMODEL_API_KEY = 'fm_test_bad_key_12345';
  let callCount = 0;
  globalThis.fetch = (async () => {
    callCount += 1;
    return new Response(
      JSON.stringify({ error: { message: 'Invalid API key fm_test_bad_key_12345 provided.' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = await probeProviderLiveConnection({
      id: 'prov-freemodel',
      slug: 'freemodel',
      name: 'FreeModel (freemodel.in)',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      isActive: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.isConfigured, true);
    assert.equal(res.status, 401);
    assert.equal(callCount, 1);
    assert.doesNotMatch(res.message, /fm_test_bad_key_12345/);
    assert.match(res.message, /\[redacted\]/);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevKey;
  }
});

test('probeProviderLiveConnection tries FreeModel Two first and falls back to primary FreeModel on 402', async () => {
  const prevPrimary = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_exhausted_probe_12345';
  process.env.FREEMODEL_API_KEY = 'fm_primary_live_probe_67890';
  const authSeen: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const headers = (init?.headers || {}) as Record<string, string>;
    const auth = headers.Authorization || headers.authorization || '';
    authSeen.push(auth);
    if (auth.includes('fm_two_exhausted_probe_12345')) {
      return new Response(JSON.stringify({ error: { message: 'Out of credits' } }), {
        status: 402,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ id: 'chatcmpl-backup', choices: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await probeProviderLiveConnection({
      id: 'prov-freemodel',
      slug: 'freemodel',
      name: 'FreeModel (freemodel.in)',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      isActive: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.isConfigured, true);
    assert.deepEqual(authSeen, [
      'Bearer fm_two_exhausted_probe_12345',
      'Bearer fm_primary_live_probe_67890',
    ]);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevPrimary === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevPrimary;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});
