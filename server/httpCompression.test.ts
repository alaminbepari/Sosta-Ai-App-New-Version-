import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  httpCompressionMiddleware,
  isCompressibleContentType,
  selectCompressionEncoding,
} from './httpCompression';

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

test('httpCompressionMiddleware streams large static JS bundles without backpressure deadlock', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sosta-comp-'));
  const bigJs = Array.from({ length: 12000 }, (_, i) => `export const v${i} = "payload_${i}";`).join('\n');
  fs.writeFileSync(path.join(tmpDir, 'bundle.js'), bigJs, 'utf8');

  const app = express();
  app.use(httpCompressionMiddleware);
  app.use(express.static(tmpDir));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const res = await fetch(`http://127.0.0.1:${addr.port}/bundle.js`, {
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.equal(body, bigJs);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
