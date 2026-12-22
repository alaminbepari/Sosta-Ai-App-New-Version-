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
  isOpenRouterModelScopedError,
  setFirstByteTimeoutOverrideForTests,
  compactMessagesIfNeeded,
} from './aiRouter';
import { formatApiProviderLabel, parseFriendlyProviderError } from '../shared/billingLogic';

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

test('routeStreamingCompletion rejects fallback to FreeModel when OPENROUTER_API_KEY is missing', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const originalFetch = globalThis.fetch;

  process.env.OPENROUTER_API_KEY = '';
  process.env.FREEMODEL_API_KEY = 'fm_test_fallback_key_1234567890';
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    throw new Error('Should not call any external provider');
  }) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        routeStreamingCompletion({
          providerSlug: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          envKeyName: 'OPENROUTER_API_KEY',
          modelKey: 'openai/gpt-6.1-terra',
          messages: [{ role: 'user', content: 'Hi' }],
          systemInstruction: 'Be helpful.',
          maxOutputTokens: 256,
          maxRetries: 0,
          signal: new AbortController().signal,
          onChunk: () => {},
        }),
      /service interruption|OPENROUTER_API_KEY/i
    );
    assert.equal(fetchCalled, false);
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

test('routeStreamingCompletion and completeTurnWithTools reject non-OpenRouter providers', async () => {
  for (const slug of ['freemodel', 'google', 'openai', 'anthropic', 'groq'] as const) {
    await assert.rejects(
      () =>
        routeStreamingCompletion({
          providerSlug: slug,
          baseUrl: 'https://example.com/v1',
          envKeyName: 'OPENROUTER_API_KEY',
          modelKey: 'test-model',
          messages: [{ role: 'user', content: 'Hello' }],
          systemInstruction: 'Be helpful.',
          maxOutputTokens: 256,
          maxRetries: 0,
          signal: new AbortController().signal,
          onChunk: () => {},
        }),
      /Only the OpenRouter API provider is enabled/i
    );
    await assert.rejects(
      () =>
        completeTurnWithTools({
          providerSlug: slug,
          baseUrl: 'https://example.com/v1',
          envKeyName: 'OPENROUTER_API_KEY',
          modelKey: 'test-model',
          messages: [{ role: 'user', content: 'Build page' }],
          systemInstruction: 'Be helpful.',
          tools: [],
          maxOutputTokens: 256,
          maxRetries: 0,
          signal: new AbortController().signal,
        }),
      /Only the OpenRouter API provider is enabled/i
    );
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

test('normalizeOpenRouterModelKey remaps retired Claude 3.x models and keeps routing strictly on OpenRouter', () => {
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-3.7-sonnet'), 'anthropic/claude-haiku-5.5');
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-3.5-sonnet'), 'anthropic/claude-haiku-5.5');
  assert.equal(normalizeOpenRouterModelKey('anthropic/claude-haiku-5.5'), 'anthropic/claude-haiku-5.5');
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

test('routeStreamingCompletion fails with timeout error without switching away from OpenRouter', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedOpenRouterKeyCache();
  setFirstByteTimeoutOverrideForTests(40);
  process.env.OPENROUTER_API_KEY = 'sk-or-test-ttft-timeout-12345';
  process.env.FREEMODEL_API_KEY = 'fm_backup_ttft_12345';

  const urlsSeen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urlsSeen.push(String(input));
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () => reject(new DOMException('The operation was aborted', 'AbortError')),
        { once: true }
      );
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        routeStreamingCompletion({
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
        }),
      /timed out/i
    );
    assert.ok(urlsSeen.every((u) => u.includes('openrouter.ai')));
  } finally {
    setFirstByteTimeoutOverrideForTests(null);
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
  }
});

test('mapModelKeyToFreeModel routes Gemma free models to gpt-6-luna instead of Gemini', () => {
  assert.equal(mapModelKeyToFreeModel('google/gemma-4-31b-it:free'), 'gpt-6-luna');
  assert.equal(mapModelKeyToFreeModel('google/gemma-4-26b-a4b-it:free'), 'gpt-6-luna');
  assert.equal(mapModelKeyToFreeModel('gemma-3-27b-it'), 'gpt-6-luna');
  assert.equal(mapModelKeyToFreeModel('google/gemini-4-carbon'), 'gemini-4-carbon');
});

test('isOpenRouterModelScopedError separates per-model/:free restrictions from account-wide auth/credit errors', () => {
  assert.equal(
    isOpenRouterModelScopedError(
      'No endpoints found matching your data policy (Free model publication).',
      'google/gemma-4-31b-it:free'
    ),
    true
  );
  assert.equal(
    isOpenRouterModelScopedError('Provider returned error', 'z-ai/glm-5.3:free'),
    true
  );
  assert.equal(
    isOpenRouterModelScopedError('No endpoints found for model', 'openai/gpt-6-luna'),
    true
  );
  assert.equal(
    isOpenRouterModelScopedError('No auth credentials found', 'google/gemma-4-31b-it:free'),
    false
  );
  assert.equal(
    isOpenRouterModelScopedError('Invalid API key', 'google/gemma-4-31b-it:free'),
    false
  );
  assert.equal(
    isOpenRouterModelScopedError(
      'Insufficient credits. This request requires more credits.',
      'openai/gpt-6-luna'
    ),
    false
  );
  assert.equal(
    isOpenRouterModelScopedError('User not found', 'google/gemma-4-31b-it:free'),
    false
  );
});

test('parseFriendlyProviderError gives specific guidance for OpenRouter data policy and 429 rate limits', () => {
  const privacyErr = parseFriendlyProviderError(
    'OpenRouter API error (404): No endpoints found matching your data policy (Free model publication).'
  );
  assert.equal(
    privacyErr,
    'This free model is blocked by provider privacy settings. Enable free-model data policy in your OpenRouter privacy settings, or switch to another model.'
  );

  const rateLimitErr = parseFriendlyProviderError(
    'OpenRouter API error (429): Provider is temporarily rate-limited upstream.'
  );
  assert.equal(
    rateLimitErr,
    'The AI system is currently experiencing high demand. Please wait a few seconds and try again.'
  );
});

test('routeStreamingCompletion does not exhaust whole OpenRouter key on 403 data-policy error and never falls back off OpenRouter', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const prevFreeModel = process.env.FREEMODEL_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedOpenRouterKeyCache();
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-model-scoped-403-test-12345';
  process.env.FREEMODEL_API_KEY = 'fm_should_never_be_called_12345';
  process.env.GEMINI_API_KEY = 'AIzaShouldNeverBeCalled12345';

  const calls: Array<{ url: string; model: string }> = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
    const model = body.model || '';
    calls.push({ url, model });

    if (model === 'google/gemma-4-31b-it:free') {
      return new Response(
        JSON.stringify({
          error: {
            message: 'No endpoints found matching your data policy (Free model publication).',
            code: 403,
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const orSse = [
      'data: {"choices":[{"delta":{"content":"Other OpenRouter model still works"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(orSse));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        routeStreamingCompletion({
          providerSlug: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          envKeyName: 'OPENROUTER_API_KEY',
          modelKey: 'google/gemma-4-31b-it:free',
          messages: [{ role: 'user', content: 'Hi' }],
          systemInstruction: 'Be concise.',
          maxOutputTokens: 256,
          reasoningEffort: 'off',
          maxRetries: 0,
          signal: new AbortController().signal,
          onChunk: () => {},
        }),
      /privacy settings/i
    );

    const r2 = await routeStreamingCompletion({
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
    assert.equal(r2.fullText, 'Other OpenRouter model still works');
    assert.equal(r2.actualProviderSlug, 'openrouter');
    assert.ok(calls.every((c) => c.url.includes('openrouter.ai')));
  } finally {
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
    if (prevFreeModel === undefined) delete process.env.FREEMODEL_API_KEY;
    else process.env.FREEMODEL_API_KEY = prevFreeModel;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
  }
});

test('routeStreamingCompletion retries OpenRouter HTTP 429 and falls back to another OpenRouter :free model', async () => {
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  const originalFetch = globalThis.fetch;

  clearExhaustedOpenRouterKeyCache();
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-429-retry-test-12345';

  const calls: Array<{ url: string; model: string }> = [];
  const encoder = new TextEncoder();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
    const model = body.model || '';
    calls.push({ url, model });

    if (model === 'google/gemma-4-31b-it:free') {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Provider returned error: temporarily rate-limited upstream.',
            code: 429,
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const orSse = [
      'data: {"choices":[{"delta":{"content":"Recovered on backup free model"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(orSse));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  }) as typeof fetch;

  try {
    const result = await routeStreamingCompletion({
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      envKeyName: 'OPENROUTER_API_KEY',
      modelKey: 'google/gemma-4-31b-it:free',
      messages: [{ role: 'user', content: 'Ki bolo' }],
      systemInstruction: 'Be concise.',
      maxOutputTokens: 256,
      reasoningEffort: 'off',
      maxRetries: 1,
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    assert.equal(result.fullText, 'Recovered on backup free model');
    assert.equal(result.actualProviderSlug, 'openrouter');
    assert.equal(result.actualModelKey, 'z-ai/glm-5.3:free');
    assert.equal(calls.filter((c) => c.model === 'google/gemma-4-31b-it:free').length, 2);
    assert.ok(calls.every((c) => c.url.includes('openrouter.ai')));
  } finally {
    clearExhaustedOpenRouterKeyCache();
    globalThis.fetch = originalFetch;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
  }
});

test('compactMessagesIfNeeded keeps up to 60 messages verbatim and preserves original start when compacting', () => {
  const mediumChat = Array.from({ length: 48 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i + 1}: important detail`,
  }));
  const untouched = compactMessagesIfNeeded(mediumChat, 262144);
  assert.equal(untouched.wasCompacted, false);
  assert.equal(untouched.messages.length, 48);

  const longChat = Array.from({ length: 70 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: i === 0 ? 'My name is Niloy and I am building SostaAI.' : `Turn ${i + 1}: ${'x'.repeat(120)}`,
  }));
  const compacted = compactMessagesIfNeeded(longChat, 262144);
  assert.equal(compacted.wasCompacted, true);
  assert.equal(compacted.messages[0].role, 'system');
  assert.ok(compacted.messages[0].content.includes('My name is Niloy and I am building SostaAI.'));
  assert.ok(compacted.messages.length >= 31); // 1 summary + 30 verbatim recent messages
});

test('model optimization helpers tune attachment limits, reasoning headroom, temperature, prompts, and compaction anchors', async () => {
  const {
    resolveAttachmentTextLimit,
    enhanceSystemInstructionForModelFamily,
    resolveOptimalTemperature,
    resolveReasoningMaxTokensFloor,
  } = await import('./aiRouter');

  // Dynamic attachment limits scale with context window
  assert.ok(resolveAttachmentTextLimit('google/gemini-2.5-pro') >= 160_000);
  assert.ok(resolveAttachmentTextLimit('anthropic/claude-sonnet-4.5', 200_000) >= 200_000);
  assert.equal(resolveAttachmentTextLimit('tiny-model', 16_000), 40_000);

  // Family-specific system instruction tuning is idempotent and tailored
  const claudePrompt = enhanceSystemInstructionForModelFamily('Base prompt', 'anthropic/claude-sonnet-4.5');
  assert.ok(claudePrompt.includes('[Model profile:'));
  assert.equal(enhanceSystemInstructionForModelFamily(claudePrompt, 'anthropic/claude-sonnet-4.5'), claudePrompt);
  assert.ok(enhanceSystemInstructionForModelFamily('Base prompt', 'deepseek/deepseek-r1').includes('edge cases'));
  assert.ok(enhanceSystemInstructionForModelFamily('Base prompt', 'openai/gpt-5').includes('high-signal'));
  assert.ok(enhanceSystemInstructionForModelFamily('Base prompt', 'google/gemini-2.5-pro').includes('evidence-grounded'));

  // Optimal temperature omits temp for reasoning/o-series/GPT-5/6 and lowers for structured JSON
  assert.equal(resolveOptimalTemperature('openai/gpt-5', false, false), undefined);
  assert.equal(resolveOptimalTemperature('deepseek/deepseek-r1', true, false), undefined);
  assert.equal(resolveOptimalTemperature('deepseek/deepseek-chat', false, false), 0.6);
  assert.equal(resolveOptimalTemperature('deepseek/deepseek-chat', false, true), 0.2);

  // Reasoning floor scales generously with effort
  assert.equal(resolveReasoningMaxTokensFloor(2048, 'off', true), 2048);
  assert.equal(resolveReasoningMaxTokensFloor(2048, 'medium', true), 4096);
  assert.equal(resolveReasoningMaxTokensFloor(2048, 'high', true), 8192);
  assert.equal(resolveReasoningMaxTokensFloor(2048, 'xhigh', true), 16384);

  // Compaction preserves referenced file paths and URLs as durable anchors
  const codingChat = Array.from({ length: 70 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content:
      i === 5
        ? 'Updated server/aiRouter.ts using docs at https://openrouter.ai/docs/features/prompt-caching for caching.'
        : `Turn ${i + 1}: details`,
  }));
  const res = compactMessagesIfNeeded(codingChat, 262144);
  assert.equal(res.wasCompacted, true);
  assert.ok(res.messages[0].content.includes('server/aiRouter.ts'));
  assert.ok(res.messages[0].content.includes('https://openrouter.ai/docs/features/prompt-caching'));
});
