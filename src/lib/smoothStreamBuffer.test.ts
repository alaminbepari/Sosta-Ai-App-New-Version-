import assert from 'node:assert/strict';
import test from 'node:test';
import { SmoothStreamBuffer } from './smoothStreamBuffer';

test('SmoothStreamBuffer drains large chunks adaptively and flushes completely', () => {
  const buf = new SmoothStreamBuffer();
  buf.push('Hello world from SostaAI streaming smoothly across frames!');
  const first = buf.step();
  assert.ok(first.length > 0 && first.length < buf.getFullTarget().length);
  assert.equal(buf.hasPending(), true);

  const flushed = buf.flush();
  assert.equal(flushed, 'Hello world from SostaAI streaming smoothly across frames!');
  assert.equal(buf.hasPending(), false);
});
