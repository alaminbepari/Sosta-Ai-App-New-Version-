import {
  buildCompleteNextjsProjectFiles,
  normalizeProjectFilePath,
  type ArtifactProjectFile,
} from './nextjsProjectBuilder';

export type { ArtifactProjectFile };
export type ArtifactPreviewKind = 'html' | 'react' | 'svg' | 'code';
export type ArtifactFramework = 'nextjs' | 'react' | 'html' | 'svg' | 'code';

export interface ParsedCodingArtifact {
  id: string;
  messageId: string;
  title: string;
  fileName: string;
  entryFilePath: string;
  language: string;
  kind: ArtifactPreviewKind;
  framework: ArtifactFramework;
  code: string;
  files: ArtifactProjectFile[];
  combinedHtml?: string;
  isPreviewable: boolean;
}

interface RawCodeBlock {
  language: string;
  filePath?: string;
  code: string;
}

const PREVIEW_BRIDGE_SCRIPT = `<script>
(function () {
  function makeMemoryStorage() {
    var store = Object.create(null);
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, String(k)) ? store[String(k)] : null; },
      setItem: function (k, v) { store[String(k)] = String(v); },
      removeItem: function (k) { delete store[String(k)]; },
      clear: function () { store = Object.create(null); },
      key: function (i) { return Object.keys(store)[i] || null; },
      get length() { return Object.keys(store).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (prop) {
    try {
      var s = window[prop];
      var testKey = '__sosta_probe__';
      s.setItem(testKey, '1');
      s.removeItem(testKey);
    } catch (e) {
      try {
        Object.defineProperty(window, prop, { value: makeMemoryStorage(), configurable: true });
      } catch (e2) {}
    }
  });
  function send(type, payload) {
    try {
      window.parent && window.parent.postMessage(Object.assign({ type: type }, payload), '*');
    } catch (e) {}
  }
  function formatArg(val) {
    if (typeof val === 'string') return val;
    if (val instanceof Error) return val.message || String(val);
    try { return JSON.stringify(val); } catch (e) { return String(val); }
  }
  ['log', 'warn', 'error'].forEach(function (lvl) {
    var orig = console[lvl];
    console[lvl] = function () {
      var args = Array.prototype.slice.call(arguments).map(formatArg).join(' ');
      send('sostaai-artifact-console', { level: lvl, message: args });
      if (lvl === 'error') {
        send('sostaai-artifact-error', { message: args });
      }
      if (orig) return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (ev) {
    var rawMsg = ev && ev.message ? String(ev.message) : '';
    var isOpaqueScriptError = rawMsg === 'Script error.' && !ev.filename && !ev.lineno;
    if (isOpaqueScriptError) return;
    var detail = rawMsg || 'Runtime error';
    if (ev && ev.filename && ev.lineno) {
      detail += ' (' + ev.filename.split('/').pop() + ':' + ev.lineno + ')';
    }
    send('sostaai-artifact-error', { message: detail });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promise rejected';
    send('sostaai-artifact-error', { message: reason });
  });
})();
</script>`;

function looksLikeProjectFilePath(candidate: string): boolean {
  const clean = normalizeProjectFilePath(candidate);
  if (!clean || clean.includes(' ')) return false;
  return /\.(tsx|ts|jsx|js|mjs|cjs|css|scss|html|htm|json|md|svg|py|sql|txt)$/i.test(clean);
}

function parseFenceHeader(rawInfo: string): { language: string; filePath?: string } {
  const trimmed = (rawInfo || '').trim();
  if (!trimmed) return { language: 'text' };

  // Match patterns like `tsx:app/page.tsx`
  const colonMatch = /^([a-zA-Z0-9_-]+):([^\s]+)$/.exec(trimmed);
  if (colonMatch && looksLikeProjectFilePath(colonMatch[2])) {
    return {
      language: colonMatch[1].toLowerCase(),
      filePath: normalizeProjectFilePath(colonMatch[2]),
    };
  }

  // Match `tsx file="app/page.tsx"` or `tsx title="components/Card.tsx"` or `tsx app/page.tsx`
  const parts = trimmed.split(/\s+/);
  const language = parts[0].split(':')[0].toLowerCase() || 'text';
  for (const token of parts.slice(1)) {
    const kv = /^(?:file|path|title|name)=['"]?([^'"]+)['"]?$/i.exec(token);
    if (kv && looksLikeProjectFilePath(kv[1])) {
      return { language, filePath: normalizeProjectFilePath(kv[1]) };
    }
    const bare = token.replace(/^['"]|['"]$/g, '');
    if (looksLikeProjectFilePath(bare)) {
      return { language, filePath: normalizeProjectFilePath(bare) };
    }
  }

  return { language };
}

function extractLeadingFileComment(code: string): { filePath?: string; code: string } {
  const lines = code.split(/\r?\n/);
  if (lines.length === 0) return { code };
  const first = lines[0].trim();

  const patterns = [
    /^\/\/\s*(?:file(?:name)?|path)?\s*:?\s*([^\s*]+)$/i,
    /^\/\*\s*(?:file(?:name)?|path)?\s*:?\s*([^\s*]+)\s*\*\/$/i,
    /^<!--\s*(?:file(?:name)?|path)?\s*:?\s*([^\s>]+)\s*-->$/i,
    /^#\s*(?:file(?:name)?|path)?\s*:?\s*([^\s]+)$/i,
  ];

  for (const re of patterns) {
    const m = re.exec(first);
    if (m && looksLikeProjectFilePath(m[1])) {
      return {
        filePath: normalizeProjectFilePath(m[1]),
        code: lines.slice(1).join('\n').replace(/^\r?\n/, ''),
      };
    }
  }
  return { code };
}

export function extractFencedCodeBlocks(markdown: string, allowUnclosedLast = false): RawCodeBlock[] {
  const blocks: RawCodeBlock[] = [];
  const regex = /```([^\r\n`]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let lastEnd = 0;

  while ((match = regex.exec(markdown)) !== null) {
    lastEnd = match.index + match[0].length;
    const header = parseFenceHeader(match[1]);
    const rawCode = match[2].replace(/\r?\n$/, '');
    const extracted = extractLeadingFileComment(rawCode);
    const filePath = header.filePath || extracted.filePath;
    if (rawCode.trim()) {
      blocks.push({
        language: header.language,
        filePath,
        code: filePath && extracted.filePath ? extracted.code : rawCode,
      });
    }
  }

  if (allowUnclosedLast) {
    const tail = markdown.slice(lastEnd);
    const openMatch = /```([^\r\n`]*)\r?\n([\s\S]+)$/.exec(tail);
    if (openMatch && openMatch[2].trim()) {
      const header = parseFenceHeader(openMatch[1]);
      const rawCode = openMatch[2].replace(/\r?\n$/, '');
      const extracted = extractLeadingFileComment(rawCode);
      const filePath = header.filePath || extracted.filePath;
      blocks.push({
        language: header.language,
        filePath,
        code: filePath && extracted.filePath ? extracted.code : rawCode,
      });
    }
  }

  return blocks;
}

export interface CodingProgressFileItem {
  path: string;
  language: string;
  lineCount: number;
  isWriting: boolean;
}

/**
 * Strips all fenced Markdown code blocks (including a trailing open fence while streaming)
 * so AI Coding chat stays purely conversational like Antigravity.
 */
export function stripCodeBlocksForCodingChat(markdown: string): string {
  if (!markdown) return '';
  // Remove complete closed fenced blocks
  let cleaned = markdown.replace(/```[^\r\n`]*\r?\n[\s\S]*?```/g, '');
  // Remove trailing open fenced block during live streaming
  cleaned = cleaned.replace(/```[^\r\n`]*\r?\n[\s\S]*$/g, '');
  // Remove stray bare closing/opening fence marker if partial line arrived
  cleaned = cleaned.replace(/```[^\r\n`]*$/g, '');
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

export function extractCodingProgressFiles(
  markdown: string,
  isStreaming: boolean
): CodingProgressFileItem[] {
  const closedCount = extractFencedCodeBlocks(markdown, false).filter(
    (b) => b.language.toLowerCase() !== 'clarify'
  ).length;
  const allBlocks = extractFencedCodeBlocks(markdown, isStreaming).filter(
    (b) => b.language.toLowerCase() !== 'clarify'
  );
  const seen = new Set<string>();
  const items: CodingProgressFileItem[] = [];

  allBlocks.forEach((block, idx) => {
    const filePath =
      block.filePath ||
      defaultFileNameForLanguage(
        block.language,
        idx,
        isReactOrNextCode(block.language, block.code, block.filePath)
      );
    if (seen.has(filePath)) return;
    seen.add(filePath);
    const isUnclosedTail = isStreaming && idx >= closedCount;
    items.push({
      path: filePath,
      language: block.language || 'tsx',
      lineCount: block.code ? block.code.split('\n').length : 0,
      isWriting: isUnclosedTail,
    });
  });

  return items;
}

export function isReactOrNextCode(language: string, code: string, filePath?: string): boolean {
  if (filePath) {
    const lower = filePath.toLowerCase();
    if (/next\.config|postcss\.config|tailwind\.config/.test(lower)) return false;
    if (/\.(tsx|jsx)$/.test(lower)) return true;
  }
  if (language === 'tsx' || language === 'jsx') return true;
  if (!['ts', 'typescript', 'js', 'javascript', 'react', 'nextjs', 'next'].includes(language)) {
    return false;
  }
  return (
    /from\s+['"](?:react|next\/|lucide-react|framer-motion|motion\/react)/.test(code) ||
    /['"]use client['"]/.test(code) ||
    /(?:return\s*\(\s*<|=>\s*\(\s*<|<[A-Z][A-Za-z0-9]*(?:\s|>|\/>))/.test(code)
  );
}

function isNextProjectScaffoldFile(filePath: string): boolean {
  const p = normalizeProjectFilePath(filePath).toLowerCase();
  return (
    p === 'package.json' ||
    p === 'tsconfig.json' ||
    p === 'jsconfig.json' ||
    p === '.gitignore' ||
    p === 'readme.md' ||
    p.startsWith('next.config.') ||
    p.startsWith('postcss.config.') ||
    p.startsWith('tailwind.config.')
  );
}

function defaultFileNameForLanguage(lang: string, index: number, isNext = false): string {
  const suffix = index > 0 ? `-${index + 1}` : '';
  switch (lang) {
    case 'html':
    case 'htm':
      return index === 0 ? 'index.html' : `page${suffix}.html`;
    case 'css':
      return index === 0 ? 'styles.css' : `styles${suffix}.css`;
    case 'js':
    case 'javascript':
      return isNext ? `app/page${suffix}.jsx` : `script${suffix}.js`;
    case 'ts':
    case 'typescript':
      return isNext ? `app/page${suffix}.tsx` : `index${suffix}.ts`;
    case 'tsx':
      return isNext ? (index === 0 ? 'app/page.tsx' : `components/Section${index}.tsx`) : `App${suffix}.tsx`;
    case 'jsx':
      return isNext ? (index === 0 ? 'app/page.jsx' : `components/Section${index}.jsx`) : `App${suffix}.jsx`;
    case 'svg':
      return `graphic${suffix}.svg`;
    case 'py':
    case 'python':
      return `main${suffix}.py`;
    case 'sql':
      return `schema${suffix}.sql`;
    case 'json':
      return `data${suffix}.json`;
    default:
      return `snippet${suffix}.${lang || 'txt'}`;
  }
}

interface ExtractedImports {
  lucideNames: string[];
  nextFontBindings: Array<{ fontName: string; local: string }>;
  hasFramerMotion: boolean;
  hasNextLink: boolean;
  hasNextImage: boolean;
  hasNextNav: boolean;
  hasNextHead: boolean;
  hasRecharts: boolean;
  hasUiUtils: boolean;
  hasSonner: boolean;
  localImports: Array<{
    targetKey: string;
    defaultBinding?: string;
    namedBindings: Array<{ imported: string; local: string }>;
  }>;
}

function stripExtAndIndex(modulePath: string): string {
  return normalizeProjectFilePath(modulePath)
    .replace(/\.(tsx|ts|jsx|js|mjs)$/i, '')
    .replace(/\/index$/i, '');
}

function resolveRelativeModuleKey(fromFilePath: string, importSource: string): string {
  const cleanSource = importSource.trim();
  if (cleanSource.startsWith('@/')) {
    return stripExtAndIndex(cleanSource.slice(2));
  }
  const fromDirParts = normalizeProjectFilePath(fromFilePath).split('/').slice(0, -1);
  for (const part of cleanSource.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      fromDirParts.pop();
    } else {
      fromDirParts.push(part);
    }
  }
  return stripExtAndIndex(fromDirParts.join('/'));
}

function parseImportClause(spec: string): {
  defaultBinding?: string;
  namedBindings: Array<{ imported: string; local: string }>;
} {
  let defaultBinding: string | undefined;
  const namedBindings: Array<{ imported: string; local: string }> = [];

  const withoutBraces = spec.replace(/\{[\s\S]*?\}/g, '').replace(/,/g, '').trim();
  if (withoutBraces && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(withoutBraces)) {
    defaultBinding = withoutBraces;
  }

  const braceMatch = /\{([\s\S]*?)\}/.exec(spec);
  if (braceMatch) {
    braceMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((item) => {
        const cleanItem = item.replace(/^type\s+/, '').trim();
        const [rawImported, rawLocal] = cleanItem.split(/\s+as\s+/i).map((x) => x.trim());
        if (rawImported && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rawLocal || rawImported)) {
          namedBindings.push({
            imported: rawImported,
            local: rawLocal || rawImported,
          });
        }
      });
  }

  return { defaultBinding, namedBindings };
}

function extractImportedBindings(code: string, fromFilePath = 'app/page.tsx'): ExtractedImports {
  const lucideSet = new Set<string>();
  const nextFontBindings: Array<{ fontName: string; local: string }> = [];
  let hasFramerMotion = false;
  let hasNextLink = false;
  let hasNextImage = false;
  let hasNextNav = false;
  let hasNextHead = false;
  let hasRecharts = false;
  let hasUiUtils = false;
  let hasSonner = false;
  const localImports: ExtractedImports['localImports'] = [];

  const importRegex = /^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = importRegex.exec(code)) !== null) {
    const spec = m[1];
    const pkg = m[2].trim();
    if (pkg === 'lucide-react' || pkg.startsWith('lucide-react/')) {
      const parsed = parseImportClause(spec);
      parsed.namedBindings.forEach((b) => lucideSet.add(b.local));
    } else if (pkg === 'framer-motion' || pkg === 'motion/react') {
      hasFramerMotion = true;
    } else if (pkg === 'next/link') {
      hasNextLink = true;
    } else if (pkg === 'next/image') {
      hasNextImage = true;
    } else if (pkg === 'next/navigation' || pkg === 'next/router') {
      hasNextNav = true;
    } else if (pkg === 'next/head' || pkg === 'next/script') {
      hasNextHead = true;
    } else if (pkg === 'next/font/google' || pkg === 'next/font/local') {
      const parsed = parseImportClause(spec);
      if (parsed.defaultBinding) {
        nextFontBindings.push({ fontName: parsed.defaultBinding, local: parsed.defaultBinding });
      }
      parsed.namedBindings.forEach((b) =>
        nextFontBindings.push({ fontName: b.imported, local: b.local })
      );
    } else if (pkg === 'recharts') {
      hasRecharts = true;
    } else if (pkg === 'clsx' || pkg === 'tailwind-merge' || pkg === 'class-variance-authority') {
      hasUiUtils = true;
    } else if (pkg === 'sonner') {
      hasSonner = true;
    } else if (pkg.startsWith('.') || pkg.startsWith('@/')) {
      const parsed = parseImportClause(spec);
      if (parsed.defaultBinding || parsed.namedBindings.length > 0) {
        localImports.push({
          targetKey: resolveRelativeModuleKey(fromFilePath, pkg),
          defaultBinding: parsed.defaultBinding,
          namedBindings: parsed.namedBindings,
        });
      }
    }
  }

  return {
    lucideNames: Array.from(lucideSet),
    nextFontBindings,
    hasFramerMotion,
    hasNextLink,
    hasNextImage,
    hasNextNav,
    hasNextHead,
    hasRecharts,
    hasUiUtils,
    hasSonner,
    localImports,
  };
}

function buildShimPreludeLines(imports: ExtractedImports, cleaned: string): string[] {
  const preludeLines: string[] = [];
  if (imports.lucideNames.length > 0) {
    preludeLines.push(
      ...imports.lucideNames.map((n) => `const ${n} = window.__SostaShims.lucideIcon('${n}');`)
    );
  }
  if (imports.nextFontBindings.length > 0) {
    const seenFontLocals = new Set<string>();
    for (const fb of imports.nextFontBindings) {
      if (seenFontLocals.has(fb.local)) continue;
      seenFontLocals.add(fb.local);
      preludeLines.push(
        `const ${fb.local} = window.__SostaShims.nextFont(${JSON.stringify(fb.fontName)});`
      );
    }
  }
  if (imports.hasFramerMotion || /\bmotion\./.test(cleaned) || /\bAnimatePresence\b/.test(cleaned)) {
    preludeLines.push(
      'const motion = window.__SostaShims.motion;',
      'const m = window.__SostaShims.motion;',
      'const AnimatePresence = window.__SostaShims.AnimatePresence;',
      'const MotionConfig = window.__SostaShims.AnimatePresence;'
    );
  }
  if (imports.hasNextLink || /\b<Link[\s>]/.test(cleaned)) {
    preludeLines.push('const Link = window.__SostaShims.NextLink;');
  }
  if (imports.hasNextImage || /\b<Image[\s>]/.test(cleaned)) {
    preludeLines.push('const Image = window.__SostaShims.NextImage;');
  }
  if (imports.hasNextHead) {
    preludeLines.push(
      'const Head = window.__SostaShims.NoopComponent;',
      'const Script = window.__SostaShims.NoopComponent;'
    );
  }
  if (
    imports.hasNextNav ||
    /\buseRouter\s*\(/.test(cleaned) ||
    /\busePathname\s*\(/.test(cleaned)
  ) {
    preludeLines.push(
      'const useRouter = window.__SostaShims.useRouter;',
      'const usePathname = window.__SostaShims.usePathname;',
      'const useSearchParams = window.__SostaShims.useSearchParams;',
      'const useParams = window.__SostaShims.useParams;'
    );
  }
  if (imports.hasUiUtils) {
    preludeLines.push(
      'const twMerge = window.cn;',
      'const twJoin = window.cn;',
      'const cva = window.__SostaShims.cva;'
    );
  }
  if (imports.hasSonner) {
    preludeLines.push(
      'const toast = window.__SostaShims.toast;',
      'const Toaster = window.__SostaShims.NoopComponent;'
    );
  }
  if (imports.hasRecharts || /\bResponsiveContainer\b/.test(cleaned)) {
    preludeLines.push(
      'const { ResponsiveContainer, LineChart, AreaChart, BarChart, PieChart, XAxis, YAxis, CartesianGrid, Tooltip, Line, Area, Bar, Pie, Cell } = window.__SostaShims.recharts;'
    );
  }
  for (const local of imports.localImports) {
    const keyJson = JSON.stringify(local.targetKey);
    const modExpr = `(window.__SostaModules && (window.__SostaModules[${keyJson}] || window.__SostaModules['src/' + ${keyJson}])) || {}`;
    if (local.defaultBinding) {
      preludeLines.push(
        `const ${local.defaultBinding} = (${modExpr}).default || window.__SostaShims.missingComponent(${keyJson}, ${JSON.stringify(
          local.defaultBinding
        )});`
      );
    }
    for (const b of local.namedBindings) {
      preludeLines.push(
        `const ${b.local} = (${modExpr})[${JSON.stringify(
          b.imported
        )}] !== undefined ? (${modExpr})[${JSON.stringify(
          b.imported
        )}] : window.__SostaShims.missingComponent(${keyJson}, ${JSON.stringify(b.local)});`
      );
    }
  }
  return preludeLines;
}

function stripModuleDirectivesAndImports(code: string): string {
  return code
    .replace(/^\s*['"]use (?:client|server)['"];?\s*$/gm, '')
    .replace(/^\s*import\s+type\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '');
}

function transformExportsForModule(code: string): {
  body: string;
  defaultSymbol: string;
  namedExports: string[];
} {
  let body = stripModuleDirectivesAndImports(code);
  let defaultSymbol = '';
  const namedExports = new Set<string>();

  body = body.replace(
    /\bexport\s+default\s+async\s+function\s+([A-Za-z0-9_]+)/g,
    (_all, fnName) => {
      defaultSymbol = fnName;
      return `function ${fnName}`;
    }
  );
  body = body.replace(
    /\bexport\s+default\s+function\s+([A-Za-z0-9_]+)/g,
    (_all, fnName) => {
      defaultSymbol = fnName;
      return `function ${fnName}`;
    }
  );
  body = body.replace(
    /\bexport\s+default\s+function\s*\(/g,
    () => {
      defaultSymbol = '__DefaultAnonymousComponent';
      return 'function __DefaultAnonymousComponent(';
    }
  );
  body = body.replace(
    /\bexport\s+default\s+([A-Za-z0-9_]+)\s*;?/g,
    (_all, sym) => {
      defaultSymbol = sym;
      return '';
    }
  );
  body = body.replace(
    /\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g,
    (all, name) => {
      namedExports.add(name);
      return all.replace(/\bexport\s+/, '');
    }
  );
  body = body.replace(
    /\bexport\s+(?:const|let|var)\s+([A-Za-z0-9_]+)/g,
    (all, name) => {
      namedExports.add(name);
      return all.replace(/\bexport\s+/, '');
    }
  );
  body = body.replace(/\bexport\s+(?=(class|interface|type)\b)/g, '');
  body = body.replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '');

  return {
    body,
    defaultSymbol,
    namedExports: Array.from(namedExports),
  };
}

function sanitizeReactOrNextSource(code: string): {
  cleanedCode: string;
  preludeDecls: string;
  mountExpression: string;
} {
  const imports = extractImportedBindings(code);
  const { body: cleaned, defaultSymbol } = transformExportsForModule(code);
  const preludeLines = buildShimPreludeLines(imports, cleaned);

  const componentMatch =
    defaultSymbol ||
    /(?:function)\s+([A-Z][A-Za-z0-9_]*)/.exec(cleaned)?.[1] ||
    /(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*=/.exec(cleaned)?.[1] ||
    'App';

  const hasExplicitMount = /createRoot|ReactDOM\.render/.test(code);
  const mountExpression = hasExplicitMount
    ? ''
    : `
const __Target = typeof ${componentMatch} !== 'undefined' ? ${componentMatch} : (typeof App !== 'undefined' ? App : (typeof Page !== 'undefined' ? Page : (typeof Home !== 'undefined' ? Home : null)));
if (__Target) {
  const __rootEl = document.getElementById('root');
  if (__rootEl) {
    ReactDOM.createRoot(__rootEl).render(
      React.createElement(window.__SostaShims.ErrorBoundary, null, React.createElement(__Target))
    );
  }
}`;

  return {
    cleanedCode: cleaned,
    preludeDecls: preludeLines.join('\n'),
    mountExpression,
  };
}

function buildMultiFileReactPreviewSource(files: ArtifactProjectFile[]): string {
  const codeFiles = files.filter((f) => {
    const lower = f.path.toLowerCase();
    if (isNextProjectScaffoldFile(lower)) return false;
    if (/(?:^|\/)layout\.(tsx|jsx|ts|js)$/.test(lower)) return false;
    return /\.(tsx|ts|jsx|js)$/.test(lower);
  });

  if (codeFiles.length <= 1) {
    const single = codeFiles[0];
    if (!single) return '';
    const { cleanedCode, preludeDecls, mountExpression } = sanitizeReactOrNextSource(single.content);
    return [preludeDecls, cleanedCode, mountExpression].filter(Boolean).join('\n\n');
  }

  const entryIndex = codeFiles.findIndex((f) =>
    /^(?:src\/)?app\/page\.(tsx|jsx|ts|js)$/i.test(f.path)
  );
  const resolvedEntryIdx = entryIndex >= 0 ? entryIndex : codeFiles.length - 1;
  const entryFile = codeFiles[resolvedEntryIdx];
  const helperFiles = codeFiles.filter((_, i) => i !== resolvedEntryIdx);

  // Order helpers: non-component lib/data utilities first, then UI components
  helperFiles.sort((a, b) => {
    const aIsComp = /components?\//i.test(a.path) ? 1 : 0;
    const bIsComp = /components?\//i.test(b.path) ? 1 : 0;
    return aIsComp - bIsComp;
  });

  const sections: string[] = ['window.__SostaModules = window.__SostaModules || {};'];

  for (const mod of helperFiles) {
    const imports = extractImportedBindings(mod.content, mod.path);
    const { body, defaultSymbol, namedExports } = transformExportsForModule(mod.content);
    const prelude = buildShimPreludeLines(imports, body);
    const modKey = stripExtAndIndex(mod.path);
    const fallbackSym =
      defaultSymbol ||
      /(?:function)\s+([A-Z][A-Za-z0-9_]*)/.exec(body)?.[1] ||
      /(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*=/.exec(body)?.[1] ||
      '';

    const exportEntries: string[] = [];
    if (fallbackSym) {
      exportEntries.push(`default: typeof ${fallbackSym} !== 'undefined' ? ${fallbackSym} : undefined`);
    }
    for (const sym of namedExports) {
      exportEntries.push(`${sym}: typeof ${sym} !== 'undefined' ? ${sym} : undefined`);
    }

    sections.push(
      `(function () {\n${prelude.join('\n')}\n${body}\nwindow.__SostaModules[${JSON.stringify(
        modKey
      )}] = { ${exportEntries.join(', ')} };\n})();`
    );
  }

  const entryImports = extractImportedBindings(entryFile.content, entryFile.path);
  const { body: entryBody, defaultSymbol: entryDefault } = transformExportsForModule(entryFile.content);
  const entryPrelude = buildShimPreludeLines(entryImports, entryBody);
  const mountSymbol =
    entryDefault ||
    /(?:function)\s+([A-Z][A-Za-z0-9_]*)/.exec(entryBody)?.[1] ||
    /(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*=/.exec(entryBody)?.[1] ||
    'HomePage';

  const mountCode = `
const __Target = typeof ${mountSymbol} !== 'undefined' ? ${mountSymbol} : (typeof HomePage !== 'undefined' ? HomePage : (typeof Page !== 'undefined' ? Page : (typeof App !== 'undefined' ? App : null)));
if (__Target) {
  const __rootEl = document.getElementById('root');
  if (__rootEl) {
    ReactDOM.createRoot(__rootEl).render(
      React.createElement(window.__SostaShims.ErrorBoundary, null, React.createElement(__Target))
    );
  }
}`;

  sections.push([entryPrelude.join('\n'), entryBody, mountCode].filter(Boolean).join('\n\n'));
  return sections.join('\n\n');
}

const RUNTIME_SHIMS_SCRIPT = `<script>
(function () {
  var React = window.React;
  var hookNames = [
    'useState', 'useEffect', 'useLayoutEffect', 'useRef', 'useMemo',
    'useCallback', 'useReducer', 'useContext', 'createContext',
    'Fragment', 'Suspense', 'memo', 'forwardRef', 'startTransition', 'useId'
  ];
  hookNames.forEach(function (h) {
    if (React && React[h]) window[h] = React[h];
  });

  window.cn = function () {
    return Array.prototype.slice.call(arguments).flat(Infinity).filter(Boolean).join(' ');
  };
  window.clsx = window.cn;

  function toKebab(str) {
    return String(str || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
      .toLowerCase();
  }

  function renderIconTree(nodes) {
    if (!Array.isArray(nodes)) return null;
    return nodes.map(function (node, idx) {
      var tag = node[0];
      var attrs = Object.assign({ key: idx }, node[1] || {});
      var children = node[2] ? renderIconTree(node[2]) : null;
      return React.createElement(tag, attrs, children);
    });
  }

  function lucideIcon(name) {
    return function LucideShim(props) {
      var p = props || {};
      var size = p.size || 20;
      var cls = p.className || '';
      var lib = window.lucide && window.lucide.icons;
      var def = lib && (lib[name] || lib[toKebab(name)]);
      if (def && Array.isArray(def)) {
        return React.createElement(
          'svg',
          {
            xmlns: 'http://www.w3.org/2000/svg',
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: p.color || 'currentColor',
            strokeWidth: p.strokeWidth || 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            className: cls,
            'aria-hidden': 'true',
          },
          renderIconTree(def)
        );
      }
      return React.createElement(
        'svg',
        {
          xmlns: 'http://www.w3.org/2000/svg',
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: p.color || 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className: cls,
          'aria-hidden': 'true',
        },
        React.createElement('circle', { cx: 12, cy: 12, r: 8 }),
        React.createElement('circle', { cx: 12, cy: 12, r: 2.5 })
      );
    };
  }

  function stripMotionProps(props) {
    var out = {};
    var skip = {
      initial: 1, animate: 1, exit: 1, transition: 1, variants: 1,
      whileHover: 1, whileTap: 1, whileInView: 1, viewport: 1, layout: 1, layoutId: 1
    };
    Object.keys(props || {}).forEach(function (k) {
      if (!skip[k]) out[k] = props[k];
    });
    return out;
  }

  var motionProxy = new Proxy({}, {
    get: function (_target, tag) {
      return function MotionShim(props) {
        var clean = stripMotionProps(props);
        return React.createElement(String(tag), clean, clean.children);
      };
    }
  });

  function AnimatePresence(props) {
    return React.createElement(React.Fragment, null, props && props.children);
  }

  function NextLink(props) {
    var p = Object.assign({}, props || {});
    var href = typeof p.href === 'string' ? p.href : '#';
    return React.createElement(
      'a',
      Object.assign({}, p, {
        href: href,
        onClick: function (e) {
          if (href.startsWith('#') || href.startsWith('/')) e.preventDefault();
          if (typeof p.onClick === 'function') p.onClick(e);
        }
      }),
      p.children
    );
  }

  function NextImage(props) {
    var p = props || {};
    var cls = p.fill ? ('w-full h-full object-cover ' + (p.className || '')) : (p.className || '');
    return React.createElement('img', {
      src: p.src || '',
      alt: p.alt || '',
      width: p.fill ? undefined : p.width,
      height: p.fill ? undefined : p.height,
      className: cls,
      style: p.style,
      loading: 'lazy',
    });
  }

  function makeChartBox(label) {
    return function ChartShim(props) {
      var data = Array.isArray(props && props.data) ? props.data : [];
      var maxVal = 1;
      var keys = data.length > 0 ? Object.keys(data[0]).filter(function (k) { return typeof data[0][k] === 'number'; }) : [];
      var primaryKey = keys[0];
      if (primaryKey) {
        data.forEach(function (d) {
          var v = Number(d[primaryKey] || 0);
          if (v > maxVal) maxVal = v;
        });
      }
      if (!primaryKey || data.length === 0) {
        return React.createElement('div', {
          className: 'w-full h-48 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-center text-xs text-slate-500'
        }, label + ' Preview');
      }
      return React.createElement(
        'div',
        { className: 'w-full h-52 flex items-end gap-2 px-3 pt-4 pb-2 rounded-xl border border-slate-200/80 bg-white' },
        data.slice(0, 14).map(function (row, i) {
          var val = Number(row[primaryKey] || 0);
          var pct = Math.max(8, Math.round((val / maxVal) * 100));
          var xLabel = row.name || row.label || row.day || row.month || String(i + 1);
          return React.createElement(
            'div',
            { key: i, className: 'flex-1 flex flex-col items-center gap-1 h-full justify-end min-w-0' },
            React.createElement('div', {
              title: xLabel + ': ' + val,
              className: 'w-full max-w-[36px] rounded-t-md bg-gradient-to-t from-blue-600 to-indigo-400 transition-all',
              style: { height: pct + '%' }
            }),
            React.createElement('span', { className: 'text-[10px] text-slate-500 truncate w-full text-center' }, String(xLabel))
          );
        })
      );
    };
  }

  var rechartsNoop = function () { return null; };
  var recharts = {
    ResponsiveContainer: function (p) { return React.createElement('div', { className: 'w-full' }, p && p.children); },
    LineChart: makeChartBox('Line Chart'),
    AreaChart: makeChartBox('Area Chart'),
    BarChart: makeChartBox('Bar Chart'),
    PieChart: makeChartBox('Pie Chart'),
    XAxis: rechartsNoop,
    YAxis: rechartsNoop,
    CartesianGrid: rechartsNoop,
    Tooltip: rechartsNoop,
    Line: rechartsNoop,
    Area: rechartsNoop,
    Bar: rechartsNoop,
    Pie: rechartsNoop,
    Cell: rechartsNoop,
  };

  class ErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { error: null };
    }
    static getDerivedStateFromError(err) {
      return { error: err };
    }
    componentDidCatch(err) {
      window.parent && window.parent.postMessage({
        type: 'sostaai-artifact-error',
        message: err && err.message ? err.message : String(err)
      }, '*');
    }
    render() {
      if (this.state.error) {
        return React.createElement(
          'div',
          { style: { padding: '20px', margin: '16px', borderRadius: '12px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontFamily: 'monospace', fontSize: '13px' } },
          React.createElement('strong', null, 'Render Error: '),
          String(this.state.error.message || this.state.error)
        );
      }
      return this.props.children;
    }
  }

  function missingComponent(modPath, compName) {
    return function MissingModuleFallback() {
      return React.createElement(
        'div',
        {
          style: {
            padding: '12px 16px',
            margin: '8px 0',
            borderRadius: '10px',
            border: '1px dashed #cbd5e1',
            background: '#f8fafc',
            color: '#475569',
            fontFamily: 'system-ui, sans-serif',
            fontSize: '12px',
          },
        },
        'Module unavailable in preview: ' + String(compName || 'Component') + ' (' + String(modPath || '') + ')'
      );
    };
  }

  var toastShim = function (msg) { return msg; };
  toastShim.success = function (m) { return m; };
  toastShim.error = function (m) { return m; };
  toastShim.info = function (m) { return m; };
  toastShim.warning = function (m) { return m; };
  toastShim.loading = function (m) { return m; };
  toastShim.dismiss = function () {};

  window.__SostaShims = {
    lucideIcon: lucideIcon,
    motion: motionProxy,
    AnimatePresence: AnimatePresence,
    NextLink: NextLink,
    NextImage: NextImage,
    NoopComponent: function () { return null; },
    nextFont: function (fontName) {
      return function (opts) {
        return {
          className: 'font-sans',
          style: { fontFamily: String(fontName || 'sans-serif').replace(/_/g, ' ') + ', system-ui, sans-serif' },
          variable: (opts && opts.variable) || '--font-preview',
        };
      };
    },
    cva: function (base, config) {
      return function (props) {
        var out = [];
        if (base) out.push(base);
        var variants = (config && config.variants) || {};
        var defaults = (config && config.defaultVariants) || {};
        var merged = Object.assign({}, defaults, props || {});
        Object.keys(variants).forEach(function (key) {
          var val = merged[key];
          if (val != null && variants[key] && variants[key][val]) out.push(variants[key][val]);
        });
        if (props && props.className) out.push(props.className);
        if (props && props.class) out.push(props.class);
        return out.flat(Infinity).filter(Boolean).join(' ');
      };
    },
    toast: toastShim,
    useRouter: function () { return { push: function () {}, replace: function () {}, back: function () {}, refresh: function () {}, prefetch: function () { return Promise.resolve(); } }; },
    usePathname: function () { return '/'; },
    useSearchParams: function () { return new URLSearchParams(); },
    useParams: function () { return {}; },
    recharts: recharts,
    ErrorBoundary: ErrorBoundary,
    missingComponent: missingComponent,
  };
})();
</script>`;

function stripAtBlockCssDirective(css: string, directiveName: string): string {
  const re = new RegExp(`@${directiveName}\\b`, 'g');
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(css)) !== null) {
    const start = match.index;
    const openBrace = css.indexOf('{', start);
    const semi = css.indexOf(';', start);
    if (openBrace === -1 || (semi !== -1 && semi < openBrace)) {
      continue;
    }
    let depth = 0;
    let end = openBrace;
    while (end < css.length) {
      if (css[end] === '{') depth += 1;
      else if (css[end] === '}') {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
      end += 1;
    }
    out += css.slice(lastIdx, start);
    lastIdx = end;
    re.lastIndex = end;
  }
  out += css.slice(lastIdx);
  return out;
}

function cleanCssForBrowserPreview(cssText: string): string {
  let cleaned = cssText
    .replace(/^\s*@import\s+['"]tailwindcss(?:\/[^'"]*)?['"];?\s*$/gm, '')
    .replace(/^\s*@import\s+['"]tw-animate-css['"];?\s*$/gm, '')
    .replace(/^\s*@tailwind\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@custom-variant\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@plugin\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@source\s+[^;]+;\s*$/gm, '');
  cleaned = stripAtBlockCssDirective(cleaned, 'theme');
  cleaned = stripAtBlockCssDirective(cleaned, 'utility');
  return cleaned.trim();
}

export function buildArtifactSrcDoc(params: {
  kind: ArtifactPreviewKind;
  code: string;
  extraCss?: string;
  extraJs?: string;
  files?: ArtifactProjectFile[];
}): string {
  const mobileSafetyMeta = `<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />`;
  const mobileSafetyCss = `html,body{max-width:100%;overflow-x:hidden;touch-action:pan-x pan-y;}`;

  if (params.kind === 'svg') {
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
<style>
  html, body { margin: 0; padding: 24px; min-height: 100vh; box-sizing: border-box; display: flex; align-items: center; justify-content: center; background: #ffffff; font-family: system-ui, -apple-system, sans-serif; ${mobileSafetyCss} }
  svg { max-width: 100%; max-height: 85vh; height: auto; }
</style>
${PREVIEW_BRIDGE_SCRIPT}
</head>
<body>${params.code}</body>
</html>`;
  }

  if (params.kind === 'react') {
    const fileCss = (params.files || [])
      .filter((f) => f.path.toLowerCase().endsWith('.css'))
      .map((f) => cleanCssForBrowserPreview(f.content))
      .filter(Boolean)
      .join('\n\n');
    const combinedCss = [cleanCssForBrowserPreview(params.extraCss || ''), fileCss]
      .filter(Boolean)
      .join('\n\n');

    const fullSource =
      params.files && params.files.length > 0
        ? buildMultiFileReactPreviewSource(params.files)
        : (() => {
            const { cleanedCode, preludeDecls, mountExpression } = sanitizeReactOrNextSource(params.code);
            return [preludeDecls, cleanedCode, mountExpression].filter(Boolean).join('\n\n');
          })();

    const encodedSource = JSON.stringify(fullSource);

    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
<script crossorigin="anonymous" src="https://cdn.tailwindcss.com"></script>
<script crossorigin="anonymous" src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
<script crossorigin="anonymous" src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
<script crossorigin="anonymous" src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
<script crossorigin="anonymous" src="https://unpkg.com/lucide@0.468.0/dist/umd/lucide.min.js"></script>
<style>
  html, body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #ffffff; color: #0f172a; ${mobileSafetyCss} }
  ${combinedCss}
</style>
${PREVIEW_BRIDGE_SCRIPT}
${RUNTIME_SHIMS_SCRIPT}
</head>
<body>
<div id="root"></div>
<script>
(function () {
  var source = ${encodedSource};
  try {
    var compiled = Babel.transform(source, { presets: ['react', 'typescript'], filename: 'app/page.tsx' }).code;
    new Function(compiled)();
  } catch (err) {
    var msg = err && err.message ? err.message : String(err);
    window.parent && window.parent.postMessage({ type: 'sostaai-artifact-error', message: msg }, '*');
    document.getElementById('root').innerHTML =
      '<div style="padding:20px;font-family:monospace;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;margin:16px;font-size:13px;">' +
      '<strong>Preview Compile Error:</strong> ' + msg.replace(/</g, '&lt;') + '</div>';
  }
})();
</script>
</body>
</html>`;
  }

  // HTML document (stitching extra CSS & JS blocks or edited HTML project files)
  const htmlFromFiles = params.files?.find((f) => /\.html?$/i.test(f.path))?.content;
  const cssFromFiles = params.files
    ?.filter((f) => f.path.toLowerCase().endsWith('.css'))
    .map((f) => f.content)
    .join('\n\n');
  const jsFromFiles = params.files
    ?.filter((f) => /\.(js|mjs)$/i.test(f.path) && !isNextProjectScaffoldFile(f.path))
    .map((f) => f.content)
    .join('\n\n');

  const rawHtml = htmlFromFiles || params.code;
  const cssCombined = cssFromFiles || params.extraCss || '';
  const jsCombined = jsFromFiles || params.extraJs || '';

  const cssTag = `<style>\n${mobileSafetyCss}\n${cssCombined}\n</style>`;
  const jsTag = jsCombined ? `<script>\n${jsCombined}\n</script>` : '';
  const tailwindTag = /tailwindcss/i.test(rawHtml)
    ? ''
    : '<script crossorigin="anonymous" src="https://cdn.tailwindcss.com"></script>';

  if (/<html[\s>]/i.test(rawHtml) || /<!doctype\s+html/i.test(rawHtml)) {
    let doc = rawHtml;
    if (/<head[\s>]/i.test(doc)) {
      doc = doc.replace(/<\/head>/i, `${PREVIEW_BRIDGE_SCRIPT}\n${tailwindTag}\n${cssTag}\n</head>`);
    } else {
      doc = doc.replace(
        /<html([^>]*)>/i,
        `<html$1><head>${mobileSafetyMeta}${PREVIEW_BRIDGE_SCRIPT}\n${tailwindTag}\n${cssTag}</head>`
      );
    }
    if (jsTag && /<\/body>/i.test(doc)) {
      doc = doc.replace(/<\/body>/i, `${jsTag}\n</body>`);
    } else if (jsTag) {
      doc += jsTag;
    }
    return doc;
  }

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
${tailwindTag}
<style>
  html, body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; ${mobileSafetyCss} }
  ${cssCombined}
</style>
${PREVIEW_BRIDGE_SCRIPT}
</head>
<body>
${rawHtml}
${jsTag}
</body>
</html>`;
}

function inferProjectTitleFromCode(files: ArtifactProjectFile[], fallback = 'Next.js App'): string {
  const entry =
    files.find((f) => /^(?:src\/)?app\/page\.(tsx|jsx)$/i.test(f.path)) ||
    files.find((f) => /\.(tsx|jsx)$/i.test(f.path)) ||
    files[0];
  if (!entry) return fallback;

  const h1Match = /<h1[^>]*>([^<{]{2,42})</i.exec(entry.content);
  if (h1Match && !/^[${]/.test(h1Match[1].trim())) {
    const clean = h1Match[1].trim();
    if (clean.length >= 2) return clean;
  }

  const metaTitle = /title\s*:\s*['"]([^'"]{2,48})['"]/i.exec(
    files.map((f) => f.content).join('\n')
  );
  if (metaTitle?.[1]) return metaTitle[1].trim();

  const compMatch =
    /(?:export\s+default\s+(?:async\s+)?function|function|const)\s+([A-Z][A-Za-z0-9_]*)/.exec(
      entry.content
    );
  if (compMatch?.[1] && !/^(Home|HomePage|Page|App|RootLayout)$/.test(compMatch[1])) {
    return compMatch[1].replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  return fallback;
}

export function extractArtifactsFromMessage(params: {
  messageId: string;
  content: string;
  isStreaming?: boolean;
}): ParsedCodingArtifact[] {
  const blocks = extractFencedCodeBlocks(params.content, true).filter(
    (b) => b.language.toLowerCase() !== 'clarify'
  );
  if (blocks.length === 0) return [];

  const htmlBlock = blocks.find((b) => b.language === 'html' || b.language === 'htm');
  const cssBlocks = blocks.filter((b) => b.language === 'css');
  const jsBlocks = blocks.filter(
    (b) =>
      (b.language === 'js' || b.language === 'javascript') &&
      !isReactOrNextCode(b.language, b.code, b.filePath)
  );
  const reactBlocks = blocks.filter((b) => isReactOrNextCode(b.language, b.code, b.filePath));
  const scaffoldBlocks = blocks.filter((b) => b.filePath && isNextProjectScaffoldFile(b.filePath));

  // Case 1: Unified Next.js / React project (bundles all files + auto-scaffolds missing config/layout/package.json)
  if (reactBlocks.length > 0 && !htmlBlock) {
    const rawFiles: ArtifactProjectFile[] = [];
    const seenPaths = new Set<string>();
    let componentCounter = 1;

    for (const block of blocks) {
      if (
        block.language === 'bash' ||
        block.language === 'sh' ||
        block.language === 'shell' ||
        block.language === 'zsh'
      ) {
        continue;
      }

      let path = block.filePath ? normalizeProjectFilePath(block.filePath) : '';
      if (!path) {
        if (block.language === 'css') {
          path = seenPaths.has('app/globals.css') ? `styles-${rawFiles.length + 1}.css` : 'app/globals.css';
        } else if (isReactOrNextCode(block.language, block.code)) {
          const isPageCandidate =
            reactBlocks.length === 1 ||
            block === reactBlocks[reactBlocks.length - 1] ||
            /export\s+default\s+(?:async\s+)?function\s+(?:Page|Home|HomePage)\b/.test(block.code);
          const ext = block.language === 'jsx' || block.language === 'js' || block.language === 'javascript' ? 'jsx' : 'tsx';
          if (isPageCandidate && !seenPaths.has(`app/page.${ext}`)) {
            path = `app/page.${ext}`;
          } else {
            const compNameMatch =
              /(?:export\s+default\s+(?:async\s+)?function|function|export\s+const|const)\s+([A-Z][A-Za-z0-9_]*)/.exec(
                block.code
              );
            const compName = compNameMatch?.[1] || `Component${componentCounter++}`;
            path = `components/${compName}.${ext}`;
          }
        } else if (block.language === 'json' && /"dependencies"|"scripts"/.test(block.code)) {
          path = 'package.json';
        } else {
          path = defaultFileNameForLanguage(block.language, rawFiles.length, true);
        }
      }

      if (seenPaths.has(path)) {
        const extMatch = /(\.[a-z0-9]+)$/i.exec(path);
        const ext = extMatch?.[1] || '.txt';
        const stem = path.slice(0, path.length - ext.length);
        path = `${stem}-${rawFiles.length + 1}${ext}`;
      }
      seenPaths.add(path);
      rawFiles.push({
        path,
        language: block.language || 'tsx',
        content: block.code,
      });
    }

    // Also include explicit scaffold files even if filter caught them cleanly above (already in blocks loop)
    void scaffoldBlocks;

    const combinedCss = cssBlocks.map((c) => c.code).join('\n\n');
    const inferredTitle = inferProjectTitleFromCode(rawFiles, 'Next.js App');
    const fullProjectFiles = buildCompleteNextjsProjectFiles({
      projectName: inferredTitle,
      rawFiles,
      extraCss: combinedCss,
    });

    const entryFile =
      fullProjectFiles.find((f) => /^(?:src\/)?app\/page\.(tsx|jsx)$/i.test(f.path)) ||
      fullProjectFiles.find((f) => /\.(tsx|jsx)$/i.test(f.path)) ||
      fullProjectFiles[0];

    const isExplicitNext =
      rawFiles.some((f) => /^(?:src\/)?app\/|package\.json|next\.config/.test(f.path)) ||
      fullProjectFiles.some((f) => /^(?:src\/)?app\/page\./.test(f.path));

    return [
      {
        id: `${params.messageId}-art-0`,
        messageId: params.messageId,
        title: inferredTitle,
        fileName: entryFile.path,
        entryFilePath: entryFile.path,
        language: entryFile.language || 'tsx',
        kind: 'react',
        framework: isExplicitNext ? 'nextjs' : 'react',
        code: entryFile.content,
        files: fullProjectFiles,
        combinedHtml: !params.isStreaming
          ? buildArtifactSrcDoc({
              kind: 'react',
              code: entryFile.content,
              files: fullProjectFiles,
            })
          : undefined,
        isPreviewable: true,
      },
    ];
  }

  // Case 2: HTML/CSS/JS, SVG, or general Code artifacts
  const artifacts: ParsedCodingArtifact[] = [];
  let stitchedCombinedHtml = false;

  blocks.forEach((block, idx) => {
    const lang = block.language;

    if (
      htmlBlock &&
      (lang === 'css' ||
        ((lang === 'js' || lang === 'javascript') && !isReactOrNextCode(lang, block.code, block.filePath)))
    ) {
      return;
    }

    if (lang === 'html' || lang === 'htm') {
      const extraCss = !stitchedCombinedHtml ? cssBlocks.map((c) => c.code).join('\n\n') : '';
      const extraJs = !stitchedCombinedHtml ? jsBlocks.map((j) => j.code).join('\n\n') : '';
      stitchedCombinedHtml = true;

      const htmlFiles: ArtifactProjectFile[] = [
        {
          path: block.filePath || 'index.html',
          language: 'html',
          content: block.code,
        },
        ...cssBlocks.map((c, ci) => ({
          path: c.filePath || (ci === 0 ? 'styles.css' : `styles-${ci + 1}.css`),
          language: 'css',
          content: c.code,
        })),
        ...jsBlocks.map((j, ji) => ({
          path: j.filePath || (ji === 0 ? 'script.js' : `script-${ji + 1}.js`),
          language: 'javascript',
          content: j.code,
        })),
      ];

      const titleMatch = /<title>([^<]+)<\/title>/i.exec(block.code);
      artifacts.push({
        id: `${params.messageId}-art-${idx}`,
        messageId: params.messageId,
        title: titleMatch?.[1]?.trim() || 'Web App Preview',
        fileName: htmlFiles[0].path,
        entryFilePath: htmlFiles[0].path,
        language: 'html',
        kind: 'html',
        framework: 'html',
        code: block.code,
        files: htmlFiles,
        combinedHtml: !params.isStreaming
          ? buildArtifactSrcDoc({
              kind: 'html',
              code: block.code,
              extraCss,
              extraJs,
              files: htmlFiles,
            })
          : undefined,
        isPreviewable: true,
      });
      return;
    }

    if (lang === 'svg') {
      const filePath = block.filePath || defaultFileNameForLanguage('svg', artifacts.length);
      artifacts.push({
        id: `${params.messageId}-art-${idx}`,
        messageId: params.messageId,
        title: 'SVG Graphic',
        fileName: filePath,
        entryFilePath: filePath,
        language: 'svg',
        kind: 'svg',
        framework: 'svg',
        code: block.code,
        files: [{ path: filePath, language: 'svg', content: block.code }],
        combinedHtml: !params.isStreaming
          ? buildArtifactSrcDoc({
              kind: 'svg',
              code: block.code,
            })
          : undefined,
        isPreviewable: true,
      });
      return;
    }

    const filePath = block.filePath || defaultFileNameForLanguage(lang, artifacts.length);
    artifacts.push({
      id: `${params.messageId}-art-${idx}`,
      messageId: params.messageId,
      title: `${(lang || 'Code').toUpperCase()} File`,
      fileName: filePath,
      entryFilePath: filePath,
      language: lang || 'text',
      kind: 'code',
      framework: 'code',
      code: block.code,
      files: [{ path: filePath, language: lang || 'text', content: block.code }],
      isPreviewable: false,
    });
  });

  return artifacts;
}
