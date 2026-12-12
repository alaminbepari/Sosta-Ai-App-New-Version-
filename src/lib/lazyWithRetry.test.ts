import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isChunkLoadError,
  isHookInstanceMismatchError,
  isStaleModuleError,
  retryDynamicImport,
} from './lazyWithRetry';

test('isChunkLoadError identifies dynamic module and chunk fetch failures accurately', () => {
  assert.equal(
    isChunkLoadError(
      new TypeError('Failed to fetch dynamically imported module: https://example.com/VideoStudio.tsx')
    ),
    true
  );
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new Error('Loading chunk 42 failed.')), true);
  assert.equal(isChunkLoadError(new Error('Unexpected token in JSON')), false);
});

test('isHookInstanceMismatchError and isStaleModuleError detect dual-React Vite mismatch errors', () => {
  assert.equal(
    isHookInstanceMismatchError(
      new TypeError("Cannot read properties of null (reading 'useState')")
    ),
    true
  );
  assert.equal(
    isHookInstanceMismatchError(new Error('Invalid hook call. Hooks can only be called inside of the body of a function component.')),
    true
  );
  assert.equal(isHookInstanceMismatchError(new Error('Network timeout')), false);

  assert.equal(
    isStaleModuleError(new TypeError("Cannot read properties of null (reading 'useState')")),
    true
  );
  assert.equal(
    isStaleModuleError(new Error('Failed to fetch dynamically imported module: /src/App.tsx')),
    true
  );
  assert.equal(isStaleModuleError(new Error('Validation failed')), false);
});

test('retryDynamicImport retries transient dynamic import errors and resolves when module recovers', async () => {
  let attempts = 0;
  const result = await retryDynamicImport(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new TypeError('Failed to fetch dynamically imported module: /src/components/VideoStudio.tsx');
      }
      return { ok: true };
    },
    { retries: 2, delayMs: 50, sleep: async () => {}, skipReload: true }
  );

  assert.equal(attempts, 3);
  assert.deepEqual(result, { ok: true });
});

test('retryDynamicImport does not retry non-chunk runtime errors', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      retryDynamicImport(
        async () => {
          attempts += 1;
          throw new Error('SyntaxError in component');
        },
        { retries: 2, delayMs: 50, sleep: async () => {}, skipReload: true }
      ),
    /SyntaxError in component/
  );
  assert.equal(attempts, 1);
});

test('retryDynamicImport throws after exhausting chunk retries when skipReload is enabled', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      retryDynamicImport(
        async () => {
          attempts += 1;
          throw new TypeError('Failed to fetch dynamically imported module: /src/components/VideoStudio.tsx');
        },
        { retries: 2, delayMs: 50, sleep: async () => {}, skipReload: true }
      ),
    /Failed to fetch dynamically imported module/
  );
  assert.equal(attempts, 3);
});
