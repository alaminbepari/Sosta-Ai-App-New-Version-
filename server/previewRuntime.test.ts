import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewSession,
  resolveSafeSandboxFilePath,
  serveSandboxDistRequestAsync,
} from './previewRuntime';

test('resolveSafeSandboxFilePath blocks path traversal and internal directories', () => {
  const base = path.join(os.tmpdir(), 'sostaai-test-sandbox');
  assert.equal(resolveSafeSandboxFilePath(base, '../server.ts'), null);
  assert.equal(resolveSafeSandboxFilePath(base, 'app/../../.env'), null);
  assert.equal(resolveSafeSandboxFilePath(base, 'node_modules/react/index.js'), null);
  assert.equal(resolveSafeSandboxFilePath(base, '.dist/index.html'), null);

  const safe = resolveSafeSandboxFilePath(base, 'app/page.tsx');
  assert.ok(safe && safe.endsWith(path.join('app', 'page.tsx')));
});

test('buildPreviewSession bundles multi-route Next.js project cleanly via esbuild', async () => {
  const result = await buildPreviewSession({
    sessionId: 'unit-test-nextjs-preview',
    title: 'FlowDesk Preview Test',
    kind: 'react',
    framework: 'nextjs',
    files: [
      {
        path: 'components/Nav.tsx',
        language: 'tsx',
        content: `
'use client';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';

export default function Nav() {
  return (
    <nav className="flex gap-4 p-4">
      <Sparkles className="w-4 h-4" />
      <Link href="/">Home</Link>
      <Link href="/pricing">Pricing</Link>
    </nav>
  );
}
`,
      },
      {
        path: 'app/globals.css',
        language: 'css',
        content: `@import "tailwindcss";\n.hero-card { border-radius: 16px; }\n`,
      },
      {
        path: 'app/page.tsx',
        language: 'tsx',
        content: `
'use client';
import Nav from '@/components/Nav';

export default function HomePage() {
  return (
    <main className="hero-card">
      <Nav />
      <h1>Welcome Home</h1>
    </main>
  );
}
`,
      },
      {
        path: 'app/pricing/page.tsx',
        language: 'tsx',
        content: `
'use client';
import Nav from '@/components/Nav';

export default function PricingPage() {
  return (
    <main>
      <Nav />
      <h1>Pricing Plans</h1>
    </main>
  );
}
`,
      },
    ],
  });

  assert.equal(result.compileError, undefined);
  assert.equal(result.sessionId, 'unit-test-nextjs-preview');
  assert.deepEqual(result.routes.sort(), ['/', '/pricing']);
  assert.ok(result.relativePath.includes('/p/unit-test-nextjs-preview/'));

  const bundlePath = path.join(
    os.tmpdir(),
    'sostaai-preview-sandboxes',
    'unit-test-nextjs-preview',
    '.dist',
    'bundle.js'
  );
  assert.ok(fs.existsSync(bundlePath), 'Compiled bundle.js should exist on disk');
  const bundleText = fs.readFileSync(bundlePath, 'utf8');
  assert.ok(bundleText.length > 10_000, 'Bundle must include full React runtime + Next.js pages');
  assert.ok(bundleText.includes('Welcome Home'));
  assert.ok(bundleText.includes('Pricing Plans'));
  assert.equal(bundleText.includes('Preview placeholder for'), false);

  const indexPath = path.join(
    os.tmpdir(),
    'sostaai-preview-sandboxes',
    'unit-test-nextjs-preview',
    '.dist',
    'index.html'
  );
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  assert.ok(indexHtml.includes('src="./bundle.js?v='), 'Hosted preview must load bundle.js via relative path');
  assert.equal(indexHtml.includes('src="/p/unit-test-nextjs-preview/bundle.js'), false);
});

test('buildPreviewSession compiles Next.js Hello World app with next/font, clsx, tailwind-merge, cva, sonner, named export, @theme CSS, and localStorage', async () => {
  const result = await buildPreviewSession({
    sessionId: 'unit-test-hello-world-shims',
    title: 'Hello World Next App',
    kind: 'react',
    framework: 'nextjs',
    files: [
      {
        path: 'app/globals.css',
        language: 'css',
        content: `@import "tailwindcss";\n@theme inline {\n  --color-brand: #4F6BFF;\n}\n.hello-badge { color: #4F6BFF; }\n`,
      },
      {
        path: 'app/layout.tsx',
        language: 'tsx',
        content: `
import { Inter, JetBrains_Mono } from 'next/font/google';
import { Toaster } from 'sonner';

const inter = Inter({ subsets: ['latin'] });
const mono = JetBrains_Mono({ subsets: ['latin'] });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className + ' ' + mono.variable}>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
`,
      },
      {
        path: 'app/page.tsx',
        language: 'tsx',
        content: `
'use client';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { cva } from 'class-variance-authority';
import { toast } from 'sonner';
import { MotionConfig, useScroll } from 'motion/react';
import { FancyBadge } from '@/components/FancyBadge';

const pill = cva('px-3 py-1 rounded', {
  variants: { tone: { primary: 'bg-blue-600 text-white' } },
});

export function HomePage() {
  const { scrollYProgress } = useScroll();
  const saved = typeof window !== 'undefined' ? window.localStorage.getItem('hello') : null;
  return (
    <MotionConfig reducedMotion="user">
      <main className={twMerge(clsx('p-6 hello-badge', saved && 'font-bold'))}>
        <FancyBadge />
        <h1 className={pill({ tone: 'primary' })} onClick={() => toast.success('Hello!')}>
          Hello World
        </h1>
        <span>{String(Boolean(scrollYProgress))}</span>
      </main>
    </MotionConfig>
  );
}
`,
      },
    ],
  });

  assert.equal(result.compileError, undefined);
  assert.deepEqual(result.routes, ['/']);

  const distDir = path.join(os.tmpdir(), 'sostaai-preview-sandboxes', 'unit-test-hello-world-shims', '.dist');
  const bundleText = fs.readFileSync(path.join(distDir, 'bundle.js'), 'utf8');
  assert.ok(bundleText.includes('Hello World'));

  const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('maximum-scale=1'));
  assert.ok(indexHtml.includes('makeMemoryStorage'));
  assert.ok(!indexHtml.includes('@theme'));
});

test('SandboxRouter updates __sostaCurrentRoute synchronously and prevents canvas-navigate echo loops', async () => {
  const result = await buildPreviewSession({
    sessionId: 'unit-test-router-sync',
    title: 'Router Sync Test',
    kind: 'react',
    framework: 'nextjs',
    files: [
      {
        path: 'app/page.tsx',
        language: 'tsx',
        content: `
'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Home() {
  const pathname = usePathname();
  return <main><span data-testid="path">{pathname}</span><Link href="/about">About</Link></main>;
}
`,
      },
      {
        path: 'app/about/page.tsx',
        language: 'tsx',
        content: `
'use client';
import { usePathname } from 'next/navigation';

export default function About() {
  const pathname = usePathname();
  return <main><span data-testid="path">{pathname}</span></main>;
}
`,
      },
    ],
  });

  assert.equal(result.compileError, undefined);
  assert.deepEqual(result.routes.sort(), ['/', '/about']);

  const entryPath = path.join(
    os.tmpdir(),
    'sostaai-preview-sandboxes',
    'unit-test-router-sync',
    '.sosta-preview-entry.tsx'
  );
  const entrySource = fs.readFileSync(entryPath, 'utf8');
  assert.ok(entrySource.includes('applyRoute(ev.data.route, false)'));
  assert.ok(entrySource.includes('if (notifyParent && window.parent)'));
  assert.ok(entrySource.includes('window.__sostaCurrentRoute = route;'));
  assert.ok(entrySource.includes('}, []);'));
});

test('serveSandboxDistRequestAsync auto-rebuilds deleted tmp sandbox from persistent DB storage', async () => {
  const sessionId = 'unit-test-persistent-rebuild';
  const result = await buildPreviewSession({
    sessionId,
    title: 'Amar To-Do List Persistent',
    kind: 'react',
    framework: 'nextjs',
    files: [
      {
        path: 'app/page.tsx',
        language: 'tsx',
        content: `
'use client';
export default function TodoApp() {
  return <main><h1>Persistent Todo Rebuild Works</h1></main>;
}
`,
      },
    ],
  });
  assert.equal(result.compileError, undefined);

  const sandboxDir = path.join(os.tmpdir(), 'sostaai-preview-sandboxes', sessionId);
  assert.ok(fs.existsSync(path.join(sandboxDir, '.dist', 'index.html')));

  // Simulate tmp expiry / server restart wipe
  fs.rmSync(sandboxDir, { recursive: true, force: true });
  assert.equal(fs.existsSync(sandboxDir), false);

  const srv = http.createServer((req, res) => {
    void serveSandboxDistRequestAsync(req.url || '/', res, { enforceSameOriginSandbox: true }).then((handled) => {
      if (!handled && !res.writableEnded) {
        res.writeHead(404);
        res.end('Not found');
      }
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = srv.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    const htmlRes = await fetch(`${base}/p/${sessionId}/`);
    assert.equal(htmlRes.status, 200);
    const htmlBody = await htmlRes.text();
    assert.ok(htmlBody.includes('Amar To-Do List Persistent'));
    assert.ok(htmlBody.includes('./bundle.js'));

    const jsRes = await fetch(`${base}/p/${sessionId}/bundle.js`);
    assert.equal(jsRes.status, 200);
    const jsBody = await jsRes.text();
    assert.ok(jsBody.includes('Persistent Todo Rebuild Works'));
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});


