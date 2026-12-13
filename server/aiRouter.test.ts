import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderHttpError,
  resolveProviderApiKey,
  isReasoningCapableModelKey,
  extractTextFromChoiceContent,
  extractReasoningDelta,
  normalizeDirectGeminiTextModel,
  normalizeProviderBaseUrl,
  mapModelKeyToFreeModel,
  shouldFallbackFromOpenRouter,
} from './aiRouter';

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

