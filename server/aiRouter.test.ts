import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderHttpError,
  resolveProviderApiKey,
  isReasoningCapableModelKey,
  extractTextFromChoiceContent,
  extractReasoningDelta,
  normalizeDirectGeminiTextModel,
  clearExhaustedFreeModelKeyCache,
  clearExhaustedOpenRouterKeyCache,
  clearRejectedGeminiKeyCache,
  completeTurnWithTools,
  normalizeOpenRouterModelKey,
  normalizeProviderBaseUrl,
  mapModelKeyToFreeModel,
  resolveFreeModelApiKeyChain,
  shouldFallbackFromOpenRouter,
  routeStreamingCompletion,
  buildGeminiThinkingConfig,
  isAnthropicThinkingCapableModel,
  resolveAnthropicThinkingBudget,
  normalizeOpenAiAudioFormat,
  generateStructuredJson,
  transcribeAudioWithOpenAI,
  setFirstByteTimeoutOverrideForTests,
} from './aiRouter';
import { formatApiProviderLabel } from '../shared/billingLogic';

test('resolveProviderApiKey resolves OPENAI_API_KEY from GPT_Api alias', () => {
  const key = resolveProviderApiKey('OPENAI_API_KEY', {
    GPT_Api: 'sk-proj-test-key-1234567890',
  });
  assert.equal(key, 'sk-proj-test-key-1234567890');
});

test('resolveProviderApiKey matches aliases case-insensitively', () => {
  const key = resolveProviderApiKey('OPENAI_API_KEY', {
    gpt_api: 'sk-proj-lowercase-9876543210',
  });
  assert.equal(key, 'sk-proj-lowercase-9876543210');
});

test('resolveProviderApiKey ignores placeholder MY_* or too-short values', () => {
  assert.equal(
    resolveProviderApiKey('OPENAI_API_KEY', {
      OPENAI_API_KEY: 'MY_OPENAI_API_KEY',
      GPT_Api: 'short',
    }),
    undefined
  );
});

test('resolveProviderApiKey returns undefined when OpenRouter key is absent', () => {
  assert.equal(
    resolveProviderApiKey('OPENROUTER_API_KEY', {
      GPT_Api: 'sk-proj-only-openai-key',
    }),
    undefined
  );
});

test('resolveProviderApiKey strips surrounding quotes and accidental Bearer prefix and prioritizes sk-or- keys', () => {
  assert.equal(
    resolveProviderApiKey('OPENROUTER_API_KEY', {
      OPENROUTER_API_KEY: '  "Bearer sk-or-v1-clean-key-12345"  ',
    }),
    'sk-or-v1-clean-key-12345'
  );
  assert.equal(
    resolveProviderApiKey('OPENROUTER_API_KEY', {
      OPENROUTER: 'enabled-flag-string',
      Open_Router: 'sk-or-v1-real-key-99999',
    }),
    'sk-or-v1-real-key-99999'
  );
});

test('isReasoningCapableModelKey detects NVIDIA Nemotron and reasoning models', () => {
  assert.equal(isReasoningCapableModelKey('nvidia/nemotron-3-super-120b-a12b:free'), true);
  assert.equal(isReasoningCapableModelKey('nvidia/nemotron-3.5-super'), true);
  assert.equal(isReasoningCapableModelKey('deepseek/deepseek-r1:free'), true);
  assert.equal(isReasoningCapableModelKey('qwen/qwen3-235b-a22b'), true);
  assert.equal(isReasoningCapableModelKey('openai/gpt-4o-mini'), false);
  assert.equal(isReasoningCapableModelKey('meta-llama/llama-3.3-70b-instruct'), false);
});

test('extractTextFromChoiceContent parses both plain strings and multipart content arrays', () => {
  assert.equal(extractTextFromChoiceContent('হ্যালো, কেমন আছেন?'), 'হ্যালো, কেমন আছেন?');
  assert.equal(
    extractTextFromChoiceContent([
      { type: 'reasoning', text: 'internal thoughts should be ignored' },
      { type: 'text', text: 'আমি ভালো আছি। ' },
      { type: 'text', text: 'আপনি কেমন আছেন?' },
    ]),
    'আমি ভালো আছি। আপনি কেমন আছেন?'
  );
  assert.equal(extractTextFromChoiceContent(null), '');
});

test('extractReasoningDelta reads reasoning, reasoning_content, and reasoning_details', () => {
  assert.equal(extractReasoningDelta({ reasoning: 'step 1' }), 'step 1');
  assert.equal(extractReasoningDelta({ reasoning_content: 'thinking...' }), 'thinking...');
  assert.equal(
    extractReasoningDelta({
      reasoning_details: [{ type: 'reasoning.text', text: 'thought A' }, { summary: ' thought B' }],
    }),
    'thought A thought B'
  );
  assert.equal(extractReasoningDelta({ content: 'visible text' }), '');
});

test('normalizeDirectGeminiTextModel maps OpenRouter/legacy aliases to valid active Gemini models', () => {
  assert.equal(
    normalizeDirectGeminiTextModel('google/gemini-3.1-flash-lite-preview'),
    'gemini-3.5-flash-lite'
  );
  assert.equal(normalizeDirectGeminiTextModel('gemini-3.1-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeDirectGeminiTextModel('google/gemini-3.8-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeDirectGeminiTextModel('google/gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(normalizeDirectGeminiTextModel('openai/gpt-6-luna'), 'gemini-4-hydrogen');
  assert.equal(normalizeDirectGeminiTextModel('gemini-2.0-flash'), 'gemini-4-hydrogen');
});

test('resolveProviderApiKey resolves FREEMODEL_API_KEY aliases and prioritizes fm_ keys', () => {
  assert.equal(
    resolveProviderApiKey('FREEMODEL_API_KEY', {
      FREE_MODEL_API_KEY: '  "Bearer fm_live_abc123456789"  ',
    }),
    'fm_live_abc123456789'
  );
  assert.equal(
    resolveProviderApiKey('FREEMODEL_API_KEY', {
      FREEMODEL: 'enabled-flag-string',
      FREEMODEL_KEY: 'fm_real_key_987654321',
    }),
    'fm_real_key_987654321'
  );
});

test('mapModelKeyToFreeModel maps OpenRouter and direct model IDs to live freemodel.in model IDs', () => {
  assert.equal(mapModelKeyToFreeModel('openai/gpt-6-luna'), 'gpt-6-luna');
  assert.equal(mapModelKeyToFreeModel('openai/gpt-6.1-terra-pro'), 'gpt-6.1-terra');
  assert.equal(mapModelKeyToFreeModel('openai/gpt-6.2-sol-pro'), 'gpt-6.2-sol');
  assert.equal(mapModelKeyToFreeModel('openai/gpt-6.2-astra-pro'), 'gpt-6.2-astra');
  assert.equal(mapModelKeyToFreeModel('anthropic/claude-haiku-5.5'), 'claude-haiku-5.5');
  assert.equal(mapModelKeyToFreeModel('anthropic/claude-sonnet-5.5'), 'claude-sonnet-5-5');
  assert.equal(mapModelKeyToFreeModel('anthropic/claude-opus-5.5'), 'claude-opus-5-5');
  assert.equal(mapModelKeyToFreeModel('google/gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(mapModelKeyToFreeModel('google/gemini-4-carbon'), 'gemini-4-carbon');
  assert.equal(mapModelKeyToFreeModel('google/gemini-4-neon'), 'gemini-4-argon');
  assert.equal(mapModelKeyToFreeModel('x-ai/grok-4.7'), 'grok-4.7');
  assert.equal(mapModelKeyToFreeModel('x-ai/grok-4.20'), 'grok-4.6');
  assert.equal(mapModelKeyToFreeModel('deepseek-v4.1-flash-1017'), 'deepseek-v4.1-flash-1017');
  assert.equal(mapModelKeyToFreeModel('kimi-k3'), 'kimi-k3');
});

test('shouldFallbackFromOpenRouter detects ProviderHttpError 401/402/403/5xx and sanitized service-interruption errors', () => {
  assert.equal(
    shouldFallbackFromOpenRouter(
      new ProviderHttpError(
        'The AI system is temporarily experiencing a service interruption. Please try again in a few moments or switch to another available model.',
        401
      )
    ),
    true
  );
  assert.equal(shouldFallbackFromOpenRouter(new ProviderHttpError('Payment required', 402)), true);
  assert.equal(shouldFallbackFromOpenRouter(new ProviderHttpError('Invalid model ID', 400)), true);
  assert.equal(
    shouldFallbackFromOpenRouter(
      new Error('The AI system is temporarily experiencing a service interruption.')
    ),
    true
  );
});

test('normalizeProviderBaseUrl ensures freemodel.in always includes /v1 and resolveProviderApiKey strips invisible chars', () => {
  assert.equal(normalizeProviderBaseUrl('https://freemodel.in', 'freemodel'), 'https://freemodel.in/v1');
  assert.equal(normalizeProviderBaseUrl('https://freemodel.in/v1/', 'freemodel'), 'https://freemodel.in/v1');
  assert.equal(
    resolveProviderApiKey('FREEMODEL_API_KEY', {
      Free_Model_Api_Key: '\uFEFF"Bearer fm_clean_key_123456"\u200B',
    }),
    'fm_clean_key_123456'
  );
});

test('formatApiProviderLabel accurately labels FreeModel and multi-provider slugs without mislabeling as Google Gemini', () => {
  assert.equal(formatApiProviderLabel('freemodel'), 'FreeModel (freemodel.in)');
  assert.equal(formatApiProviderLabel('openrouter'), 'OpenRouter');
  assert.equal(formatApiProviderLabel('google'), 'Google Gemini');
  assert.equal(formatApiProviderLabel('openai'), 'OpenAI');
  assert.equal(formatApiProviderLabel('anthropic'), 'Anthropic');
  assert.equal(formatApiProviderLabel('deepseek'), 'DeepSeek');
  assert.equal(formatApiProviderLabel('xai'), 'xAI (Grok)');
  assert.equal(formatApiProviderLabel('custom-gateway', 'My Custom Gateway'), 'My Custom Gateway');
});

test('routeStreamingCompletion reports actualProviderSlug as freemodel when OpenRouter falls back to FreeModel', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const originalFetch = globalThis.fetch;

  process.env.OPENROUTER_API_KEY = '';
  process.env.FREEMODEL_API_KEY = 'fm_test_fallback_key_1234567890';

  const encoder = new TextEncoder();
  let requestedUrl = '';

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrl = String(input);
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Hello from FreeModel"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":12,"completion_tokens":8}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const chunks: string[] = [];
    const res = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'openai/gpt-6.1-terra',
      messages: [{ role: 'user', content: 'Hi' }],
      systemInstruction: 'Be helpful.',
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: (d) => chunks.push(d),
    });

    assert.ok(requestedUrl.startsWith('https://freemodel.in/v1/chat/completions'));
    assert.equal(res.actualProviderSlug, 'freemodel');
    assert.equal(res.actualModelKey, 'gpt-6.1-terra');
    assert.equal(res.fullText, 'Hello from FreeModel');
    assert.equal(chunks.join(''), 'Hello from FreeModel');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
  }
});

test('resolveFreeModelApiKeyChain prioritizes freemodel two before primary freemodel across all alias formats', () => {
  const chain1 = resolveFreeModelApiKeyChain({
    FREEMODEL_API_KEY: 'fm_primary_key_11111',
    FREEMODEL_TWO_API_KEY: 'fm_two_key_22222',
  });
  assert.deepEqual(chain1, ['fm_two_key_22222', 'fm_primary_key_11111']);

  const chain2 = resolveFreeModelApiKeyChain({
    FREEMODEL: 'fm_primary_legacy_11111',
    'freemodel two': 'fm_two_spaced_22222',
  });
  assert.deepEqual(chain2, ['fm_two_spaced_22222', 'fm_primary_legacy_11111']);

  // Deduplicates when identical key is set in both variables
  const deduped = resolveFreeModelApiKeyChain({
    FREEMODEL_TWO: 'fm_same_key_123456',
    FREEMODEL_API_KEY: 'fm_same_key_123456',
  });
  assert.deepEqual(deduped, ['fm_same_key_123456']);
});

test('resolveProviderApiKey resolves ELEVENLABS_API_KEY and CARTESIA_API_KEY aliases', () => {
  assert.equal(
    resolveProviderApiKey('ELEVENLABS_API_KEY', {
      Eleven_Labs: '  "xi_test_elevenlabs_12345"  ',
    }),
    'xi_test_elevenlabs_12345'
  );
  assert.equal(
    resolveProviderApiKey('CARTESIA_API_KEY', {
      cartesia: 'Bearer sk_car_test_1234567890',
    }),
    'sk_car_test_1234567890'
  );
});

test('routeStreamingCompletion spends freemodel two first and fails over to primary freemodel when exhausted', async () => {
  const prevPrimary = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_budget_key_0001';
  process.env.FREEMODEL_API_KEY = 'fm_primary_backup_key_0002';

  const authHeadersSeen: string[] = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers || {}) as Record<string, string>;
    const auth = headers.Authorization || headers.authorization || '';
    authHeadersSeen.push(auth);

    if (auth.includes('fm_two_budget_key_0001')) {
      return new Response(
        JSON.stringify({ error: { message: 'Insufficient credits on this key.' } }),
        { status: 402, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Fallback reply from primary FreeModel"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":10,"completion_tokens":6}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const chunks: string[] = [];
    const res1 = await routeStreamingCompletion({
      providerSlug: 'freemodel',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      modelKey: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'Hello' }],
      systemInstruction: 'Be helpful.',
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: (d) => chunks.push(d),
    });

    assert.deepEqual(authHeadersSeen, [
      'Bearer fm_two_budget_key_0001',
      'Bearer fm_primary_backup_key_0002',
    ]);
    assert.equal(res1.fullText, 'Fallback reply from primary FreeModel');
    assert.equal(chunks.join(''), 'Fallback reply from primary FreeModel');

    // Second request while fm_two is in exhaustion cooldown should go straight to primary key
    const res2 = await routeStreamingCompletion({
      providerSlug: 'freemodel',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      modelKey: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'Second turn' }],
      systemInstruction: 'Be helpful.',
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(res2.fullText, 'Fallback reply from primary FreeModel');
    assert.deepEqual(authHeadersSeen, [
      'Bearer fm_two_budget_key_0001',
      'Bearer fm_primary_backup_key_0002',
      'Bearer fm_primary_backup_key_0002',
    ]);
  } finally {
    clearExhaustedFreeModelKeyCache();
    globalThis.fetch = originalFetch;
    if (prevPrimary === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevPrimary;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});

test('completeTurnWithTools tries freemodel two first and fails over to primary freemodel on 402', async () => {
  const prevPrimary = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_tools_key_0001';
  process.env.FREEMODEL_API_KEY = 'fm_primary_tools_key_0002';

  const authHeadersSeen: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers || {}) as Record<string, string>;
    const auth = headers.Authorization || headers.authorization || '';
    authHeadersSeen.push(auth);
    if (auth.includes('fm_two_tools_key_0001')) {
      return new Response(JSON.stringify({ error: { message: 'Credit balance is too low.' } }), {
        status: 402,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: 'Tool turn succeeded on primary FreeModel' } }],
        usage: { prompt_tokens: 15, completion_tokens: 7 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const out = await completeTurnWithTools({
      providerSlug: 'freemodel',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      modelKey: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'Build page' }],
      systemInstruction: 'Be helpful.',
      tools: [],
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
    });
    assert.deepEqual(authHeadersSeen, [
      'Bearer fm_two_tools_key_0001',
      'Bearer fm_primary_tools_key_0002',
    ]);
    assert.equal(out.text, 'Tool turn succeeded on primary FreeModel');
    assert.equal(out.actualProviderSlug, 'freemodel');
  } finally {
    clearExhaustedFreeModelKeyCache();
    globalThis.fetch = originalFetch;
    if (prevPrimary === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevPrimary;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});

test('resolveProviderApiKey ignores __AIST synthetic AI Studio placeholder tokens for GEMINI_API_KEY', () => {
  assert.equal(
    resolveProviderApiKey('GEMINI_API_KEY', {
      GEMINI_API_KEY: '__AISTUDIO_PLACEHOLDER_TOKEN_DO_NOT_USE_123456',
    }),
    undefined
  );
  assert.equal(
    resolveProviderApiKey('GEMINI_API_KEY', {
      GEMINI_API_KEY: 'AIzaSyTestValidRealKeyFormat1234567890',
    }),
    'AIzaSyTestValidRealKeyFormat1234567890'
  );
});

test('routeStreamingCompletion caches OpenRouter 402 credit exhaustion and routes subsequent requests directly to FreeModel', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  clearExhaustedOpenRouterKeyCache();
  clearRejectedGeminiKeyCache();
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-low-credit-test-key-12345';
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_recovery_key_12345';
  delete process.env.FREEMODEL_API_KEY;
  process.env.GEMINI_API_KEY = '__AISTUDIO_PLACEHOLDER_TOKEN_DO_NOT_USE_123456';

  const urlsCalled: string[] = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urlsCalled.push(url);
    if (url.includes('openrouter.ai')) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'This request requires more credits, or fewer max_tokens. You requested up to 512 tokens, but can only afford 106.',
            code: 402,
          },
        }),
        { status: 402, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Recovered via FreeModel"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":8,"completion_tokens":4}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const r1 = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'openai/gpt-6-luna',
      messages: [{ role: 'user', content: 'Hi' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 512,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(r1.fullText, 'Recovered via FreeModel');
    assert.equal(r1.actualProviderSlug, 'freemodel');
    // Only 1 OpenRouter call (no wasted 384-token shrink retry) + 1 FreeModel call
    assert.equal(urlsCalled.filter((u) => u.includes('openrouter.ai')).length, 1);

    // Next turn skips OpenRouter completely because OpenRouter 402 is in cooldown
    const r2 = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'openai/gpt-6-luna',
      messages: [{ role: 'user', content: 'Hi again' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 512,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(r2.fullText, 'Recovered via FreeModel');
    assert.equal(urlsCalled.filter((u) => u.includes('openrouter.ai')).length, 1);
  } finally {
    clearExhaustedFreeModelKeyCache();
    clearExhaustedOpenRouterKeyCache();
    clearRejectedGeminiKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
  }
});

test('routeStreamingCompletion preserves freemodel two budget on 403 paid-model errors and falls back to claude-haiku-5.5', async () => {
  const prevPrimary = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_paid403_test_0001';
  process.env.FREEMODEL_API_KEY = 'fm_primary_paid403_test_0002';

  const requests: Array<{ auth: string; model: string }> = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers || {}) as Record<string, string>;
    const auth = headers.Authorization || headers.authorization || '';
    const parsedBody = JSON.parse(String(init?.body || '{}')) as { model?: string };
    const model = parsedBody.model || '';
    requests.push({ auth, model });

    if (model === 'claude-sonnet-5' || model === 'claude-sonnet-5-5') {
      return new Response(
        JSON.stringify({
          error: {
            message: `${model} is a paid model. Plans start at $1.49 for 30 days. Buy a plan to use it: https://freemodel.in/pricing`,
            type: 'permission_error',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Free tier ok via Haiku"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const res = await routeStreamingCompletion({
      providerSlug: 'freemodel',
      baseUrl: 'https://freemodel.in/v1',
      envKeyName: 'FREEMODEL_API_KEY',
      modelKey: 'claude-sonnet-5',
      messages: [{ role: 'user', content: 'Hello' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    assert.equal(res.fullText, 'Free tier ok via Haiku');
    assert.equal(res.actualModelKey, 'claude-haiku-5.5');
    // Both keys tried for paid model, then fallback to claude-haiku-5.5 still spent freemodel two first!
    assert.deepEqual(requests, [
      { auth: 'Bearer fm_two_paid403_test_0001', model: 'claude-sonnet-5' },
      { auth: 'Bearer fm_primary_paid403_test_0002', model: 'claude-sonnet-5' },
      { auth: 'Bearer fm_two_paid403_test_0001', model: 'claude-haiku-5.5' },
    ]);
  } finally {
    clearExhaustedFreeModelKeyCache();
    globalThis.fetch = originalFetch;
    if (prevPrimary === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevPrimary;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});

test('normalizeOpenRouterModelKey remaps retired Claude 3.x models and falls back cleanly on OpenRouter 404', async () => {
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-3.7-sonnet'), 'anthropic/claude-haiku-5.5');
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-3.5-sonnet'), 'anthropic/claude-haiku-5.5');
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-haiku-5.5'), 'anthropic/claude-haiku-5.5');

  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  clearExhaustedOpenRouterKeyCache();
  process.env.OPENROUTER_API_KEY = 'sk-or-test-404-key-12345';
  process.env.FREEMODEL_TWO_API_KEY = '';
  process.env.FREEMODEL_API_KEY = 'fm_backup_404_test_12345';

  const seenModels: Array<{ url: string; model: string }> = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
    seenModels.push({ url, model: body.model || '' });

    if (url.includes('openrouter.ai')) {
      return new Response(
        JSON.stringify({ error: { message: 'Model is no longer available on OpenRouter', code: 404 } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sseBody = [
      'data: {"choices":[{"delta":{"content":"OpenRouter 404 recovered"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":8,"completion_tokens":4}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const res = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'anthropic/claude-3.7-sonnet',
      messages: [{ role: 'user', content: 'Hi' }],
      systemInstruction: 'Be helpful.',
      maxOutputTokens: 256,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    assert.equal(res.fullText, 'OpenRouter 404 recovered');
    assert.equal(res.actualProviderSlug, 'freemodel');
    assert.equal(seenModels[0].model, 'anthropic/claude-haiku-5.5');
    assert.equal(seenModels[1].model, 'claude-haiku-5.5');
  } finally {
    clearExhaustedFreeModelKeyCache();
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});

test('buildGeminiThinkingConfig selects thinkingLevel for Gemini 3/4 and thinkingBudget for Gemini 2.5', () => {
  const g4Hydrogen = buildGeminiThinkingConfig('gemini-4-hydrogen', 'xhigh', undefined, true);
  assert.equal(g4Hydrogen?.thinkingLevel, 'XHIGH');
  assert.equal(g4Hydrogen?.includeThoughts, true);
  assert.equal('thinkingBudget' in (g4Hydrogen || {}), false);

  // Non-hydrogen/neon Gemini 4 models cap xhigh to HIGH
  const g4Flash = buildGeminiThinkingConfig('gemini-3.5-flash', 'xhigh', undefined, false);
  assert.equal(g4Flash?.thinkingLevel, 'HIGH');
  assert.equal('thinkingBudget' in (g4Flash || {}), false);

  // Gemini 2.5 models use numeric thinkingBudget
  const g25 = buildGeminiThinkingConfig('gemini-2.5-flash', 'medium', 4096, true);
  assert.equal(g25?.thinkingBudget, 4096);
  assert.equal(g25?.includeThoughts, true);
});

test('Anthropic thinking helpers and OpenAI audio format normalizer behave accurately', () => {
  assert.equal(isAnthropicThinkingCapableModel('claude-sonnet-4-6'), true);
  assert.equal(isAnthropicThinkingCapableModel('claude-3-7-sonnet-20250219'), true);
  assert.equal(isAnthropicThinkingCapableModel('claude-3-haiku-20240307'), false);
  assert.equal(resolveAnthropicThinkingBudget('high'), 8192);
  assert.equal(resolveAnthropicThinkingBudget('low', 2048), 2048);
  assert.equal(normalizeOpenAiAudioFormat('audio/mpeg'), 'mp3');
  assert.equal(normalizeOpenAiAudioFormat('audio/wav'), 'wav');
  assert.equal(normalizeOpenAiAudioFormat('audio/webm'), null);
});

test('direct OpenAI streaming sends reasoning_effort, native PDF file block, json_schema, and emits reasoning deltas', async () => {
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = 'sk-proj-direct-openai-test-123456';

  let capturedBody: Record<string, unknown> = {};
  const encoder = new TextEncoder();

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    const sseBody = [
      'data: {"choices":[{"delta":{"reasoning_content":"Inspecting PDF totals..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"total\\":42}"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":20,"completion_tokens":8}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const reasoningChunks: string[] = [];
    const textChunks: string[] = [];
    const result = await routeStreamingCompletion({
      providerSlug: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      envKeyName: 'OPENAI_API_KEY',
      modelKey: 'o3-mini',
      messages: [
        {
          role: 'user',
          content: 'Extract total',
          attachments: [
            {
              id: 'pdf-1',
              name: 'invoice.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1200,
              kind: 'pdf',
              dataBase64: 'JVBERi0xLjQK',
            },
          ],
        },
      ],
      systemInstruction: 'Return strict JSON.',
      maxOutputTokens: 512,
      reasoningEffort: 'high',
      structuredOutput: {
        name: 'invoice_total',
        schema: {
          type: 'object',
          properties: { total: { type: 'number' } },
          required: ['total'],
          additionalProperties: false,
        },
      },
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: (d) => textChunks.push(d),
      onReasoningChunk: (r) => reasoningChunks.push(r),
    });

    assert.equal(capturedBody.reasoning_effort, 'high');
    assert.ok(Number(capturedBody.max_completion_tokens) >= 512);
    assert.equal('max_tokens' in capturedBody, false);
    const rf = capturedBody.response_format as Record<string, unknown>;
    assert.equal(rf.type, 'json_schema');
    const msgs = capturedBody.messages as Array<{ role: string; content: unknown }>;
    const userMsg = msgs.find((m) => m.role === 'user');
    assert.ok(Array.isArray(userMsg?.content));
    assert.ok(
      (userMsg?.content as Array<Record<string, unknown>>).some((p) => p.type === 'file')
    );
    assert.equal(reasoningChunks.join(''), 'Inspecting PDF totals...');
    assert.equal(textChunks.join(''), '{"total":42}');
    assert.equal(result.reasoningText, 'Inspecting PDF totals...');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('direct Anthropic streaming sends extended thinking, native PDF document block, web_search tool, and streams thinking_delta', async () => {
  const prevAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-direct-test-123456';

  let capturedBody: Record<string, unknown> = {};
  const encoder = new TextEncoder();

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    const sseBody = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":32}}}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Analyzing document..."}}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Verified summary."}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":11}}\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const reasoningChunks: string[] = [];
    const textChunks: string[] = [];
    const result = await routeStreamingCompletion({
      providerSlug: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      envKeyName: 'ANTHROPIC_API_KEY',
      modelKey: 'claude-sonnet-4-6',
      messages: [
        {
          role: 'user',
          content: 'Summarize this PDF',
          attachments: [
            {
              id: 'pdf-2',
              name: 'report.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 2048,
              kind: 'pdf',
              dataBase64: 'JVBERi0xLjQK',
            },
          ],
        },
      ],
      systemInstruction: 'Be precise.',
      maxOutputTokens: 1024,
      reasoningEffort: 'medium',
      enableWebGrounding: true,
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: (d) => textChunks.push(d),
      onReasoningChunk: (r) => reasoningChunks.push(r),
    });

    const thinking = capturedBody.thinking as { type: string; budget_tokens: number };
    assert.equal(thinking.type, 'enabled');
    assert.equal(thinking.budget_tokens, 4096);
    assert.ok(Number(capturedBody.max_tokens) >= thinking.budget_tokens + 1024);
    const tools = capturedBody.tools as Array<Record<string, unknown>>;
    assert.ok(tools.some((t) => t.type === 'web_search_20250305'));
    const msgs = capturedBody.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    assert.ok(msgs[0].content.some((b) => b.type === 'document'));
    assert.equal(reasoningChunks.join(''), 'Analyzing document...');
    assert.equal(textChunks.join(''), 'Verified summary.');
    assert.equal(result.fullText, 'Verified summary.');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthropic;
  }
});

test('generateStructuredJson enforces forced tool schema on Anthropic and json_schema on OpenAI', async () => {
  const prevAnthropic = process.env.ANTHROPIC_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-struct-test-123456';
  process.env.OPENAI_API_KEY = 'sk-proj-struct-test-123456';

  let lastAnthropicBody: Record<string, unknown> = {};
  let lastOpenAiBody: Record<string, unknown> = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    if (url.includes('anthropic.com')) {
      lastAnthropicBody = body;
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'emit_quiz',
              input: { questions: ['Q1', 'Q2'] },
            },
          ],
          usage: { input_tokens: 18, output_tokens: 12 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    lastOpenAiBody = body;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ questions: ['Q1', 'Q2'] }) } }],
        usage: { prompt_tokens: 15, completion_tokens: 10 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const schema = {
      type: 'object',
      properties: { questions: { type: 'array', items: { type: 'string' } } },
      required: ['questions'],
    };

    const claudeRes = await generateStructuredJson<{ questions: string[] }>({
      providerSlug: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      envKeyName: 'ANTHROPIC_API_KEY',
      modelKey: 'claude-sonnet-4-6',
      prompt: 'Generate 2 questions',
      structuredOutput: { name: 'emit_quiz', schema },
    });
    assert.deepEqual(claudeRes.data.questions, ['Q1', 'Q2']);
    assert.deepEqual(lastAnthropicBody.tool_choice, { type: 'tool', name: 'emit_quiz' });

    const openaiRes = await generateStructuredJson<{ questions: string[] }>({
      providerSlug: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      envKeyName: 'OPENAI_API_KEY',
      modelKey: 'gpt-4o-mini',
      prompt: 'Generate 2 questions',
      structuredOutput: { name: 'emit_quiz', schema },
    });
    assert.deepEqual(openaiRes.data.questions, ['Q1', 'Q2']);
    const rf = lastOpenAiBody.response_format as Record<string, unknown>;
    assert.equal(rf.type, 'json_schema');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthropic;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('transcribeAudioWithOpenAI posts multipart audio to OpenAI /audio/transcriptions', async () => {
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = 'sk-proj-whisper-test-123456';

  let calledUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calledUrl = String(input);
    return new Response(JSON.stringify({ text: 'Hello from Whisper' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const out = await transcribeAudioWithOpenAI({
      audioBase64: Buffer.from('fake-wav-audio-payload').toString('base64'),
      mimeType: 'audio/wav',
    });
    assert.equal(calledUrl, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(out.transcript, 'Hello from Whisper');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('thinking effort off disables Gemini/Anthropic hidden reasoning overhead', () => {
  const g4Off = buildGeminiThinkingConfig('gemini-4-hydrogen', 'off');
  assert.deepEqual(g4Off, { thinkingLevel: 'MINIMAL' });

  const g25FlashOff = buildGeminiThinkingConfig('gemini-2.5-flash', 'off');
  assert.deepEqual(g25FlashOff, { thinkingBudget: 0 });

  const g25ProOff = buildGeminiThinkingConfig('gemini-2.5-pro', 'off');
  assert.deepEqual(g25ProOff, { thinkingBudget: 128 });

  assert.equal(resolveAnthropicThinkingBudget('off'), undefined);
});

test('OpenRouter 404 model unavailability and FreeModel 403 paid-pair rejections are cached across turns', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const prevTwo = process.env.FREEMODEL_TWO_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  clearExhaustedOpenRouterKeyCache();
  process.env.OPENROUTER_API_KEY = 'sk-or-test-model-cache-12345';
  process.env.FREEMODEL_TWO_API_KEY = 'fm_two_cache_test_0001';
  process.env.FREEMODEL_API_KEY = 'fm_primary_cache_test_0002';

  const calls: Array<{ url: string; model: string }> = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
    const model = body.model || '';
    calls.push({ url, model });

    if (url.includes('openrouter.ai')) {
      return new Response(JSON.stringify({ error: { message: 'Model not found', code: 404 } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (model === 'claude-sonnet-5') {
      return new Response(
        JSON.stringify({
          error: { message: 'claude-sonnet-5 is a paid model. Buy a plan to use it.', type: 'permission_error' },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Cached fast ok"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const r1 = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'anthropic/claude-sonnet-5',
      messages: [{ role: 'user', content: 'Hi' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 256,
      reasoningEffort: 'off',
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(r1.fullText, 'Cached fast ok');
    assert.equal(calls.length, 4); // 1 OR (404) + 2 FM paid-check (403) + 1 FM claude-haiku-5.5

    // Turn 2 must skip BOTH OpenRouter (cached 404) AND FreeModel paid claude-sonnet-5 (cached 403) -> 1 call!
    const r2 = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'anthropic/claude-sonnet-5',
      messages: [{ role: 'user', content: 'Hi again' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 256,
      reasoningEffort: 'off',
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(r2.fullText, 'Cached fast ok');
    assert.equal(calls.length, 5);
    assert.ok(calls[4].url.includes('freemodel.in'));
    assert.equal(calls[4].model, 'claude-haiku-5.5');
  } finally {
    clearExhaustedFreeModelKeyCache();
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
    if (prevTwo === undefined) delete process.env.FREEMODEL_TWO_API_KEY;
    else process.env.FREEMODEL_TWO_API_KEY = prevTwo;
  }
});

test('routeStreamingCompletion fails over fast when primary provider stalls past first-byte timeout', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedFreeModelKeyCache();
  clearExhaustedOpenRouterKeyCache();
  setFirstByteTimeoutOverrideForTests(40);
  process.env.OPENROUTER_API_KEY = 'sk-or-test-ttft-timeout-12345';
  process.env.FREEMODEL_API_KEY = 'fm_backup_ttft_12345';

  const encoder = new TextEncoder();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('openrouter.ai')) {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted', 'AbortError')),
          { once: true }
        );
      });
    }
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Recovered after TTFT timeout"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const res = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'openai/gpt-6-luna',
      messages: [{ role: 'user', content: 'Hello' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 256,
      reasoningEffort: 'off',
      maxRetries: 0,
      signal: new AbortController().signal,
      onChunk: () => {},
    });
    assert.equal(res.fullText, 'Recovered after TTFT timeout');
    assert.equal(res.actualProviderSlug, 'freemodel');
  } finally {
    setFirstByteTimeoutOverrideForTests(null);
    clearExhaustedFreeModelKeyCache();
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
  }
});



