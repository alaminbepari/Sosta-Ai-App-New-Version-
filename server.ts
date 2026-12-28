import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initDatabase, db } from './server/db';
import { syncConfiguredEnvProviders } from './server/providerModelHub';
import { hydrateAppStateFromFirestore } from './server/cloudPersistence';
import { resumeInterruptedMotionJobs } from './server/motionJobRunner';
import { startAiGuardianScheduler } from './server/aiGuardianService';
import { authRouter } from './server/routes/authRoutes';
import { handleMcpOAuthCallback, workspaceRouter } from './server/routes/workspaceRoutes';
import { powerRouter } from './server/routes/powerRoutes';
import { growthRouter } from './server/routes/growthRoutes';
import { adminRouter } from './server/routes/adminRoutes';
import { verifySameOriginMutation } from './server/security';
import { httpCompressionMiddleware } from './server/httpCompression';
import { SOSTAAI_WEB_MANIFEST } from './shared/pwaManifest';
import { buildAssetLinksPayload } from './shared/twaUtils';
import { isMethodDowngradedApiPath } from './src/lib/apiRetryUtils';
import {
  serveSandboxDistRequestAsync,
  startLocalPreviewRuntimeServer,
} from './server/previewRuntime';

async function startServer() {
  await initDatabase();
  resumeInterruptedMotionJobs();
  if (process.env.ENABLE_FIRESTORE_SYNC === 'true') {
    await hydrateAppStateFromFirestore().catch((err) => {
      console.warn(
        '[CloudPersistence] Startup hydration skipped:',
        err instanceof Error ? err.message : err
      );
    });
  }
  const envSync = await syncConfiguredEnvProviders(db);
  if (envSync.syncedSlugs.length > 0) {
    console.log(
      `[ProviderSync] Auto-synced configured providers from .env: [${envSync.syncedSlugs.join(', ')}] (+${envSync.addedModelsCount} starter models).`
    );
  }
  const app = express();
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 1);
  app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);
  const isCloudRun = Boolean(
    process.env.K_SERVICE || process.env.K_REVISION || process.env.CLOUD_RUN_JOB
  );
  const isProd =
    process.env.NODE_ENV === 'production' ||
    isCloudRun ||
    (Boolean(process.env.PORT) && process.env.PORT !== '3000');
  const port = Number(process.env.PORT || process.env.DEV_PORT || 3000);

  // Capture raw body for cryptographic Stripe webhook verification
  app.use(
    express.json({
      limit: '24mb',
      verify: (req, _res, buf) => {
        if (req.url?.includes('/api/payments/webhook/stripe')) {
          (req as unknown as { rawBody?: Buffer }).rawBody = buf;
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Basic security headers (avoid X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Zero-dependency Brotli/Gzip compression for compressible GET responses
  app.use(httpCompressionMiddleware);

  // Android Trusted Web Activity (TWA) Digital Asset Links verification
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const payload = buildAssetLinksPayload({
      packageName: process.env.ANDROID_TWA_PACKAGE_NAME,
      fingerprintsRaw: process.env.ANDROID_TWA_SHA256_FINGERPRINTS,
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(payload);
  });

  // Web App Manifest for PWA installability & Android TWA / Bubblewrap
  app.get(['/manifest.webmanifest', '/manifest.json'], (_req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(SOSTAAI_WEB_MANIFEST);
  });

  // API routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'sostaai' });
  });

  app.get('/api/android-apk', (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public/downloads/SostaAI-Android.apk'),
      path.resolve(process.cwd(), 'dist/downloads/SostaAI-Android.apk'),
    ];
    const apkPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!apkPath) {
      res.status(404).json({ error: 'Android APK package is not available.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="SostaAI-Android.apk"');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(apkPath);
  });

  app.get('/api/logo.jpg', (req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public/downloads/sostaai-logo.jpg'),
      path.resolve(process.cwd(), 'public/sostaai-logo.jpg'),
      path.resolve(process.cwd(), 'dist/downloads/sostaai-logo.jpg'),
      path.resolve(process.cwd(), 'dist/sostaai-logo.jpg'),
    ];
    const logoPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!logoPath) {
      res.status(404).json({ error: 'Logo JPG is not available.' });
      return;
    }
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Disposition', `${disposition}; filename="sostaai-logo-rounded.jpg"`);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(logoPath);
  });

  app.get('/api/logo.png', (req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public/downloads/sostaai-logo.png'),
      path.resolve(process.cwd(), 'public/sostaai-logo.png'),
      path.resolve(process.cwd(), 'dist/downloads/sostaai-logo.png'),
      path.resolve(process.cwd(), 'dist/sostaai-logo.png'),
    ];
    const logoPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!logoPath) {
      res.status(404).json({ error: 'Logo PNG is not available.' });
      return;
    }
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `${disposition}; filename="sostaai-logo-rounded.png"`);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(logoPath);
  });

  // MCP OAuth 2.1 callback (register both with and without trailing slash)
  app.get(['/auth/mcp/callback', '/auth/mcp/callback/'], (req, res) => {
    void handleMcpOAuthCallback(req, res);
  });

  app.use('/api/auth', verifySameOriginMutation, authRouter);
  app.use('/api/admin', verifySameOriginMutation, adminRouter);
  app.use(
    '/api',
    (req, res, next) => {
      if (req.path.startsWith('/payments/webhook/')) {
        next();
        return;
      }
      verifySameOriginMutation(req, res, next);
    },
    workspaceRouter,
    powerRouter,
    growthRouter
  );

  // Fallback origin route for hosted proxies if dedicated preview port isn't reachable
  app.use('/preview-site', (req, res, next) => {
    void serveSandboxDistRequestAsync(req.url || '/', res, { enforceSameOriginSandbox: true })
      .then((handled) => {
        if (!handled && !res.writableEnded) next();
      })
      .catch(next);
  });

  // Detect proxy 302 redirects that downgraded a POST-only API route to GET
  app.use('/api', (req, res) => {
    if (isMethodDowngradedApiPath(req.method, req.path)) {
      res.status(405).json({
        code: 'METHOD_DOWNGRADED_RETRY',
        error: 'Connection refreshed after inactivity. Retrying request…',
      });
      return;
    }
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const publicDir = path.resolve(process.cwd(), 'public');

  app.get('/favicon.ico', (req, res, next) => {
    const candidates = [
      path.join(distDir, 'favicon.ico'),
      path.join(publicDir, 'favicon.ico'),
      path.resolve(process.cwd(), 'favicon.ico'),
    ];
    const iconPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!iconPath) {
      next();
      return;
    }
    res.setHeader('Content-Type', 'image/x-icon');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(iconPath);
  });

  if (isProd && fs.existsSync(distDir)) {
    const assetsDir = path.join(distDir, 'assets') + path.sep;
    app.use(
      express.static(distDir, {
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => {
          const normalized = path.resolve(filePath);
          const baseName = path.basename(normalized).toLowerCase();
          if (normalized.startsWith(assetsDir)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (
            baseName === 'index.html' ||
            baseName === 'sw.js' ||
            baseName === 'registersw.js' ||
            baseName === 'manifest.webmanifest' ||
            baseName.startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=604800');
          }
        },
      })
    );
    if (fs.existsSync(publicDir)) {
      app.use(
        express.static(publicDir, {
          etag: true,
          lastModified: true,
          setHeaders: (res) => {
            res.setHeader('Cache-Control', 'public, max-age=604800');
          },
        })
      );
    }
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // Prevent Vite 8 middlewareMode from opening unproxied HMR WebSockets on port 24678
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url) {
  return url;
}
`);
      });
    }
    const viteServerPromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    viteServerPromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
    });
    app.use((req, res, next) => {
      viteServerPromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  }

  // Global Express error handler so async/middleware errors return clean JSON
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[ServerError]', req.method, req.originalUrl, err);
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal server error.',
    });
  });

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`SostaAI server listening on http://localhost:${port}`);
    startAiGuardianScheduler();
  });
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && port !== 3000) {
      console.warn(`Port ${port} is already in use; falling back to port 3000.`);
      app.listen(3000, '0.0.0.0', () => {
        console.log('SostaAI server listening on http://localhost:3000');
      });
      return;
    }
    throw err;
  });

  startLocalPreviewRuntimeServer(Number(process.env.PREVIEW_PORT || 3100))
    .then((previewPort) => {
      console.log(`SostaAI preview runtime listening on http://localhost:${previewPort}`);
    })
    .catch((err) => {
      console.warn('Preview runtime port binding skipped:', err instanceof Error ? err.message : err);
    });
}

process.on('unhandledRejection', (reason) => {
  console.error('[UnhandledRejection]', reason);
});

startServer().catch((err) => {
  console.error('Failed to start SostaAI server:', err);
  process.exit(1);
});
