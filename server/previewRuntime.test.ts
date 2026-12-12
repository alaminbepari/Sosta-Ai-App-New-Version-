import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewSession,
  resolveSafeSandboxFilePath,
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

