import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/(?!event-stream)|application\/(?:javascript|json|manifest\+json|xml)|image\/svg\+xml)/i;

export function selectCompressionEncoding(acceptEncodingHeader: string | undefined): 'br' | 'gzip' | null {
  const header = String(acceptEncodingHeader || '').toLowerCase();
  if (!header) return null;
  if (/\bbr\b/.test(header)) return 'br';
  if (/\bgzip\b/.test(header)) return 'gzip';
  return null;
}

export function isCompressibleContentType(contentType: string | number | string[] | undefined): boolean {
  const raw = Array.isArray(contentType) ? contentType.join(';') : String(contentType || '');
  return COMPRESSIBLE_CONTENT_TYPE_RE.test(raw.trim());
}

/**
 * Lightweight zero-dependency Brotli/Gzip compression middleware for GET responses.
 * Safely skips SSE streams, Range requests, auth routes, binary files, and small payloads.
 */
export function httpCompressionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (
    req.method !== 'GET' ||
    req.headers.range ||
    req.path.startsWith('/api/auth') ||
    req.path.startsWith('/preview-site')
  ) {
    next();
    return;
  }

  const encoding = selectCompressionEncoding(
    typeof req.headers['accept-encoding'] === 'string' ? req.headers['accept-encoding'] : undefined
  );
  if (!encoding) {
    next();
    return;
  }

  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);
  const originalOn = res.on.bind(res);

  let compressor: zlib.BrotliCompress | zlib.Gzip | null = null;
  let decided = false;

  const decideAndInit = (firstChunkLength: number, isEndOnly: boolean): boolean => {
    if (decided) return compressor !== null;
    decided = true;

    if (res.headersSent || res.statusCode !== 200 || res.getHeader('Content-Encoding')) {
      return false;
    }

    const contentType = res.getHeader('Content-Type');
    if (!isCompressibleContentType(contentType)) {
      return false;
    }

    const declaredLength = Number(res.getHeader('Content-Length') || 0);
    if (isEndOnly && firstChunkLength < 1024 && declaredLength < 1024) {
      return false;
    }
    if (declaredLength > 0 && declaredLength < 1024) {
      return false;
    }

    const vary = String(res.getHeader('Vary') || '');
    if (!/\baccept-encoding\b/i.test(vary)) {
      res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
    }
    res.setHeader('Content-Encoding', encoding);
    res.removeHeader('Content-Length');

    compressor =
      encoding === 'br'
        ? zlib.createBrotliCompress({
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
            },
          })
        : zlib.createGzip({
            level: 6,
          });

    compressor.on('data', (chunk: Buffer) => {
      if (!originalWrite(chunk)) {
        compressor?.pause();
      }
    });
    compressor.on('drain', () => {
      if (!res.writableEnded) {
        res.emit('drain');
      }
    });
    compressor.on('end', () => {
      if (!res.writableEnded) {
        originalEnd();
      }
    });
    compressor.on('error', () => {
      if (!res.writableEnded) {
        originalEnd();
      }
    });
    originalOn('drain', () => {
      compressor?.resume();
    });
    originalOn('close', () => {
      compressor?.destroy();
    });

    return true;
  };

  const toBuffer = (chunk: unknown, enc?: BufferEncoding): Buffer => {
    if (Buffer.isBuffer(chunk)) return chunk;
    if (chunk instanceof Uint8Array) return Buffer.from(chunk);
    return Buffer.from(String(chunk), enc || 'utf8');
  };

  res.write = function patchedWrite(
    chunk: unknown,
    encodingOrCb?: BufferEncoding | ((error: Error | null | undefined) => void),
    cb?: (error: Error | null | undefined) => void
  ): boolean {
    const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    const buf = chunk != null ? toBuffer(chunk, enc) : Buffer.alloc(0);

    if (decideAndInit(buf.length, false) && compressor) {
      return compressor.write(buf, callback as ((error?: Error | null) => void) | undefined);
    }
    return originalWrite(chunk as string | Uint8Array, encodingOrCb as BufferEncoding, cb);
  } as Response['write'];

  res.end = function patchedEnd(
    chunkOrCb?: unknown,
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void
  ): Response {
    const hasChunk = typeof chunkOrCb !== 'function' && chunkOrCb !== undefined && chunkOrCb !== null;
    const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback =
      typeof chunkOrCb === 'function'
        ? (chunkOrCb as () => void)
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : cb;
    const buf = hasChunk ? toBuffer(chunkOrCb, enc) : Buffer.alloc(0);

    if (decideAndInit(buf.length, true) && compressor) {
      if (callback) {
        res.once('finish', callback);
      }
      if (buf.length > 0) {
        compressor.end(buf);
      } else {
        compressor.end();
      }
      return res;
    }

    if (typeof chunkOrCb === 'function') {
      return originalEnd(chunkOrCb);
    }
    if (typeof encodingOrCb === 'function') {
      return originalEnd(chunkOrCb as string | Uint8Array, encodingOrCb);
    }
    if (enc) {
      return originalEnd(chunkOrCb as string | Uint8Array, enc, cb);
    }
    return originalEnd(chunkOrCb as string | Uint8Array);
  } as Response['end'];

  next();
}
