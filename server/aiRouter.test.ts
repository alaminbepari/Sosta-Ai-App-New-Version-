import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveProviderApiKey,
  isReasoningCapableModelKey,
  extractTextFromChoiceContent,
  extractReasoningDelta,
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
