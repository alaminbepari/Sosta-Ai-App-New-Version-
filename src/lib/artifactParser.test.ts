import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArtifactSrcDoc,
  extractArtifactsFromMessage,
  extractCodingProgressFiles,
  extractFencedCodeBlocks,
  isReactOrNextCode,
  stripCodeBlocksForCodingChat,
} from './artifactParser';

test('extractArtifactsFromMessage stitches HTML + CSS + JS into a single live preview artifact', () => {
  const md = `Here is your landing page:

\`\`\`html
<!doctype html>
<html>
<head><title>Sosta Portfolio</title></head>
<body><button id="btn">Click</button></body>
</html>
\`\`\`

\`\`\`css
#btn { color: red; }
\`\`\`

\`\`\`javascript
console.log('ready');
\`\`\`
`;

  const artifacts = extractArtifactsFromMessage({ messageId: 'm1', content: md });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, 'html');
  assert.equal(artifacts[0].title, 'Sosta Portfolio');
  assert.equal(artifacts[0].isPreviewable, true);
  assert.ok(artifacts[0].combinedHtml?.includes('#btn { color: red; }'));
  assert.ok(artifacts[0].combinedHtml?.includes("console.log('ready');"));
});

test('extractArtifactsFromMessage supports React TSX, Next.js shims, JS/TS JSX auto-detection, and unclosed HTML', () => {
  const partialTsx = "Here's a counter:\n```tsx\nexport default function CounterCard() {\n  return <div>Hello</div>;\n";
  const blocks = extractFencedCodeBlocks(partialTsx, true);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].language, 'tsx');

  const nextMd = `\`\`\`typescript
'use client';
import Link from 'next/link';
import { Sparkles, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';

export default function HomePage() {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <Sparkles className="w-5 h-5" />
      <Link href="/pricing">Go <ArrowRight /></Link>
    </motion.div>
  );
}
\`\`\``;
  assert.equal(isReactOrNextCode('typescript', nextMd), true);

  const artifacts = extractArtifactsFromMessage({
    messageId: 'm2',
    content: nextMd,
    isStreaming: false,
  });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, 'react');
  assert.equal(artifacts[0].fileName, 'app/page.tsx');
  assert.ok(artifacts[0].combinedHtml?.includes("lucideIcon('Sparkles')"));
  assert.ok(artifacts[0].combinedHtml?.includes('NextLink'));
  assert.ok(artifacts[0].combinedHtml?.includes('ErrorBoundary'));

  const svgDoc = buildArtifactSrcDoc({
    kind: 'svg',
    code: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>',
  });
  assert.ok(svgDoc.includes('<circle cx="12" cy="12" r="10"/>'));

  const unclosedHtml = '```html\n<!doctype html><html><body><h1>Live</h1></body>';
  const recovered = extractArtifactsFromMessage({
    messageId: 'm3',
    content: unclosedHtml,
    isStreaming: false,
  });
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].kind, 'html');
  assert.equal(recovered[0].isPreviewable, true);
});

test('extractArtifactsFromMessage builds multi-file Next.js project with isolated preview modules', () => {
  const multiFileMd = `Here is your Next.js app:

\`\`\`tsx:components/PricingCard.tsx
import { Check } from 'lucide-react';

export default function PricingCard() {
  return (
    <div className="p-4 border rounded-xl">
      <Check className="w-4 h-4" />
      <span>Pro Plan</span>
    </div>
  );
}
\`\`\`

\`\`\`css:app/globals.css
@import "tailwindcss";
.brand-glow { box-shadow: 0 10px 30px rgba(79, 107, 255, 0.25); }
\`\`\`

\`\`\`tsx:app/page.tsx
'use client';
import PricingCard from '@/components/PricingCard';

export default function HomePage() {
  return (
    <main className="p-8">
      <h1>FlowDesk SaaS</h1>
      <PricingCard />
    </main>
  );
}
\`\`\`
`;

  const artifacts = extractArtifactsFromMessage({
    messageId: 'm-next-multi',
    content: multiFileMd,
    isStreaming: false,
  });

  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].framework, 'nextjs');
  assert.equal(artifacts[0].title, 'FlowDesk SaaS');
  assert.equal(artifacts[0].entryFilePath, 'app/page.tsx');

  const paths = artifacts[0].files.map((f) => f.path);
  assert.ok(paths.includes('components/PricingCard.tsx'));
  assert.ok(paths.includes('app/page.tsx'));
  assert.ok(paths.includes('app/layout.tsx'));
  assert.ok(paths.includes('app/globals.css'));
  assert.ok(paths.includes('package.json'));
  assert.ok(paths.includes('tsconfig.json'));

  // Multi-file preview compiles module exports via __SostaModules without collisions
  assert.ok(artifacts[0].combinedHtml?.includes('window.__SostaModules'));
  assert.ok(artifacts[0].combinedHtml?.includes('components/PricingCard'));
  assert.ok(artifacts[0].combinedHtml?.includes('.brand-glow'));
  assert.ok(artifacts[0].combinedHtml?.includes('missingComponent'));
});

test('stripCodeBlocksForCodingChat removes closed and streaming code fences while extractCodingProgressFiles tracks active files', () => {
  const streamingMd = `I am building your Next.js dashboard now.

\`\`\`tsx:components/Stats.tsx
export default function Stats() {
  return <div>Stats</div>;
}
\`\`\`

\`\`\`tsx:app/page.tsx
export default function Page() {
  return <main>`;

  const cleaned = stripCodeBlocksForCodingChat(streamingMd);
  assert.equal(cleaned, 'I am building your Next.js dashboard now.');
  assert.equal(cleaned.includes('export default'), false);

  const progress = extractCodingProgressFiles(streamingMd, true);
  assert.equal(progress.length, 2);
  assert.equal(progress[0].path, 'components/Stats.tsx');
  assert.equal(progress[0].isWriting, false);
  assert.equal(progress[1].path, 'app/page.tsx');
  assert.equal(progress[1].isWriting, true);
});

test('extractArtifactsFromMessage and extractCodingProgressFiles ignore clarify protocol blocks', () => {
  const clarifyMd = `এখানে আপনার জন্য প্ল্যান তৈরি করা হলো।

\`\`\`clarify
{
  "kind": "plan_confirm",
  "questions": [
    {
      "id": "go",
      "question": "এই প্ল্যান অনুযায়ী বানানো শুরু করবো?",
      "options": ["হ্যাঁ, বানানো শুরু করো", "প্ল্যানে কিছু পরিবর্তন করব"]
    }
  ],
  "allowCustom": true,
  "allowSkip": false
}
\`\`\``;

  const artifacts = extractArtifactsFromMessage({
    messageId: 'm-clarify',
    content: clarifyMd,
    isStreaming: true,
  });
  assert.equal(artifacts.length, 0);

  const progress = extractCodingProgressFiles(clarifyMd, true);
  assert.equal(progress.length, 0);
});
