import assert from 'node:assert/strict';
import test from 'node:test';
import { detectPowerAutoIntent } from './powerAutoIntent';

test('detectPowerAutoIntent identifies deep research, compare, and code sandbox intents', () => {
  assert.equal(detectPowerAutoIntent('Do deep research on Groq LPU vs H100', 'chat').kind, 'deep_research');
  assert.equal(detectPowerAutoIntent('Compare models on this SQL query', 'chat').kind, 'model_compare');
  assert.equal(detectPowerAutoIntent('Run this python script to compute Fibonacci', 'chat').kind, 'code_sandbox');
  assert.equal(detectPowerAutoIntent('What is the capital of France?', 'chat').kind, 'none');
  assert.equal(detectPowerAutoIntent('Do deep research on React 19', 'coding').kind, 'none');
});
