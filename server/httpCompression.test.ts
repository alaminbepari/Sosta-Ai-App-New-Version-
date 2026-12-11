import assert from 'node:assert/strict';
import test from 'node:test';
import { isCompressibleContentType, selectCompressionEncoding } from './httpCompression';

test('selectCompressionEncoding prefers Brotli over Gzip and returns null when absent', () => {
  assert.equal(selectCompressionEncoding('gzip, deflate, br'), 'br');
  assert.equal(selectCompressionEncoding('gzip, deflate'), 'gzip');
  assert.equal(selectCompressionEncoding('identity'), null);
  assert.equal(selectCompressionEncoding(undefined), null);
});

test('isCompressibleContentType allows web text/json/js/svg and skips SSE and binaries', () => {
  assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/javascript; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/html; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/css'), true);
  assert.equal(isCompressibleContentType('image/svg+xml'), true);

  assert.equal(isCompressibleContentType('text/event-stream; charset=utf-8'), false);
  assert.equal(isCompressibleContentType('image/png'), false);
  assert.equal(isCompressibleContentType('application/vnd.android.package-archive'), false);
  assert.equal(isCompressibleContentType(undefined), false);
});
