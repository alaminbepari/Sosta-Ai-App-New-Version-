import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUserThinkingPreference,
  resolveSmartReasoningEffort,
} from './smartReasoning';

test('normalizeUserThinkingPreference defaults to off and accepts low, medium, high, xhigh', () => {
  assert.equal(normalizeUserThinkingPreference(undefined), 'off');
  assert.equal(normalizeUserThinkingPreference(null), 'off');
  assert.equal(normalizeUserThinkingPreference('low'), 'low');
  assert.equal(normalizeUserThinkingPreference('medium'), 'medium');
  assert.equal(normalizeUserThinkingPreference('high'), 'high');
  assert.equal(normalizeUserThinkingPreference('xhigh'), 'xhigh');
});

test('resolveSmartReasoningEffort keeps casual greetings and simple prompts off when default off', () => {
  assert.equal(
    resolveSmartReasoningEffort({ prompt: 'Kmn aco', mode: 'chat' }),
    'off'
  );
  assert.equal(
    resolveSmartReasoningEffort({ prompt: 'Hello!', mode: 'chat', requestedEffort: 'off' }),
    'off'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'What is the capital of Bangladesh?',
      mode: 'chat',
      requestedEffort: 'off',
    }),
    'off'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Translate Good morning into Bangla',
      mode: 'writing',
      requestedEffort: 'off',
    }),
    'off'
  );
});

test('resolveSmartReasoningEffort engages medium automatically on complex logic, proof, or debug prompts', () => {
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Prove that the square root of 2 is irrational step by step',
      mode: 'chat',
      requestedEffort: 'off',
    }),
    'medium'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Debug this race condition in our distributed locking algorithm',
      mode: 'coding',
      requestedEffort: 'off',
    }),
    'medium'
  );
});

test('resolveSmartReasoningEffort engages low automatically for Banglish/Bangla questions and longer prompts', () => {
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Amr app-e ei error ta kno ase bujhiye bolo',
      mode: 'chat',
      requestedEffort: 'off',
    }),
    'low'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'এই কোডটাতে সমস্যা কোথায় কিভাবে ঠিক করবো?',
      mode: 'chat',
      requestedEffort: 'off',
    }),
    'low'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'I want to start a small business next month and need a realistic plan that considers marketing, budget, and customer retention.',
      mode: 'chat',
      requestedEffort: 'off',
    }),
    'low'
  );
});

test('resolveSmartReasoningEffort scales casual greetings down to low and honors explicit levels on real prompts', () => {
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Kmn aco',
      mode: 'chat',
      requestedEffort: 'high',
    }),
    'low'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Explain distributed consensus trade-offs',
      mode: 'chat',
      requestedEffort: 'medium',
    }),
    'medium'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Explain distributed consensus trade-offs',
      mode: 'chat',
      requestedEffort: 'high',
    }),
    'high'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt: 'Explain distributed consensus trade-offs',
      mode: 'chat',
      requestedEffort: 'xhigh',
    }),
    'xhigh'
  );
  assert.equal(
    resolveSmartReasoningEffort({
      prompt:
        'Design a comprehensive architecture for a multi-region distributed system with OAuth authentication, database schema migration strategy, concurrency safety, and a full security audit covering SQL injection and race conditions.',
      mode: 'coding',
      requestedEffort: 'off',
    }),
    'high'
  );
});
