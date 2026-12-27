import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import type { ArtifactPreviewKind, ArtifactProjectFile } from '../src/lib/artifactParser';
import { loadPersistentPreviewSession, savePersistentPreviewSession } from './db';

export interface PreviewSessionInput {
  sessionId?: string;
  title: string;
  kind: ArtifactPreviewKind;
  framework?: string;
  files: ArtifactProjectFile[];
  entryFilePath?: string;
}

export interface PreviewBuildResult {
  sessionId: string;
  localPort: number | null;
  relativePath: string;
  routes: string[];
  compileError?: string;
  compileTimeMs: number;
}

const SANDBOX_ROOT = path.join(os.tmpdir(), 'sostaai-preview-sandboxes');
const MAX_SANDBOX_COUNT = 24;
const ALLOWED_SANDBOX_PACKAGES = [
  'react',
  'react-dom',
  'lucide-react',
  'recharts',
];
const VIRTUAL_UI_SHIM_PACKAGES = new Set([
  'clsx',
  'tailwind-merge',
  'class-variance-authority',
  'sonner',
]);
const VIRTUAL_NEXT_PACKAGES = new Set([
  'next',
  'next/link',
  'next/image',
  'next/navigation',
  'next/router',
  'next/font/google',
  'next/font/local',
  'next/head',
  'next/script',
  'next/headers',
  'framer-motion',
  'motion/react',
]);
const sessionBuildLocks = new Map<string, Promise<unknown>>();
const BLOCKED_NODE_BUILTINS = new Set([
  'fs',
  'node:fs',
  'path',
  'node:path',
  'child_process',
  'node:child_process',
  'os',
  'node:os',
  'net',
  'node:net',
  'http',
  'node:http',
  'https',
  'node:https',
  'process',
  'node:process',
  'better-sqlite3',
  'dotenv',
]);

let previewHttpServer: http.Server | null = null;
let activePreviewPort: number | null = null;

const PREVIEW_BRIDGE_INLINE = `<script>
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
    send('sostaai-artifact-error', { message: ev && ev.message ? ev.message : 'Script error' });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Promise rejected';
    send('sostaai-artifact-error', { message: reason });
  });
})();
</script>`;

function ensureSandboxRoot(): void {
  if (!fs.existsSync(SANDBOX_ROOT)) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
  }
}

export function sanitizeSandboxSessionId(rawId?: string): string {
  const clean = (rawId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (clean && clean.length >= 6) return clean;
  return `app-${crypto.randomUUID().slice(0, 12)}`;
}

export function resolveSafeSandboxFilePath(sandboxDir: string, rawRelPath: string): string | null {
  const normalized = rawRelPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) return null;
  const parts = normalized.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  if (parts[0] === 'node_modules' || parts[0] === '.dist' || parts[0] === '.git') return null;

  const resolved = path.resolve(sandboxDir, ...parts);
  const expectedPrefix = sandboxDir.endsWith(path.sep) ? sandboxDir : `${sandboxDir}${path.sep}`;
  if (!resolved.startsWith(expectedPrefix)) return null;
  return resolved;
}

function pruneOldSandboxes(keepId: string): void {
  try {
    if (!fs.existsSync(SANDBOX_ROOT)) return;
    const entries = fs
      .readdirSync(SANDBOX_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== keepId)
      .map((d) => {
        const full = path.join(SANDBOX_ROOT, d.name);
        const stat = fs.statSync(full);
        return { name: d.name, full, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of entries.slice(MAX_SANDBOX_COUNT - 1)) {
      fs.rmSync(stale.full, { recursive: true, force: true });
    }
  } catch {
    // Non-critical cleanup failure ignored
  }
}

function stripAtBlockDirective(css: string, directiveName: string): string {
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

function cleanCssForPreview(css: string): string {
  let cleaned = css
    .replace(/^\s*@import\s+['"]tailwindcss(?:\/[^'"]*)?['"];?\s*$/gm, '')
    .replace(/^\s*@import\s+['"]tw-animate-css['"];?\s*$/gm, '')
    .replace(/^\s*@tailwind\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@custom-variant\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@plugin\s+[^;]+;\s*$/gm, '')
    .replace(/^\s*@source\s+[^;]+;\s*$/gm, '');
  cleaned = stripAtBlockDirective(cleaned, 'theme');
  cleaned = stripAtBlockDirective(cleaned, 'utility');
  return cleaned.trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveFileCandidate(sandboxDir: string, relBase: string): string | null {
  const exts = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];
  for (const ext of exts) {
    const candidate = resolveSafeSandboxFilePath(sandboxDir, `${relBase}${ext}`);
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function routePathFromPageFile(relPath: string): string {
  const clean = relPath
    .replace(/\\/g, '/')
    .replace(/^src\/app\//i, '')
    .replace(/^app\//i, '')
    .replace(/\/?page\.(tsx|jsx|ts|js)$/i, '');
  if (!clean) return '/';
  const cleanedSegments = clean
    .split('/')
    .filter((seg) => seg && !(seg.startsWith('(') && seg.endsWith(')')))
    .join('/');
  return cleanedSegments ? `/${cleanedSegments}` : '/';
}

const VALID_JS_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function collectNamedImportsBySpec(files: ArtifactProjectFile[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const importRe = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;

  const addSymbol = (spec: string, sym: string) => {
    if (!VALID_JS_IDENT_RE.test(sym) || sym === 'default') return;
    let set = map.get(spec);
    if (!set) {
      set = new Set<string>();
      map.set(spec, set);
    }
    set.add(sym);
  };

  for (const f of files) {
    if (!/\.(tsx|ts|jsx|js|mjs)$/i.test(f.path)) continue;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(f.content)) !== null) {
      const clause = m[1];
      const spec = m[2].trim();
      const braceMatch = /\{([\s\S]*?)\}/.exec(clause);
      if (braceMatch) {
        for (const item of braceMatch[1].split(',')) {
          const clean = item.replace(/^type\s+/, '').trim();
          if (!clean) continue;
          const importedName = clean.split(/\s+as\s+/i)[0]?.trim();
          if (importedName) {
            addSymbol(spec, importedName);
          }
        }
      }
    }
  }
  return map;
}

function createNextPreviewPlugin(
  sandboxDir: string,
  namedImportsBySpec: Map<string, Set<string>>
): esbuild.Plugin {
  const nodeModulesDir = path.resolve(process.cwd(), 'node_modules');

  return {
    name: 'sosta-nextjs-sandbox',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const spec = args.path.trim();

        // Never intercept the generated entry harness itself
        if (args.kind === 'entry-point') {
          return undefined;
        }

        // Let node_modules packages resolve their own internal dependencies & relative files natively
        const importerIsInSandbox =
          !args.importer ||
          args.importer.startsWith(sandboxDir + path.sep) ||
          args.namespace === 'sosta-next-shim' ||
          args.namespace === 'sosta-ui-shim';
        if (!importerIsInSandbox) {
          return undefined;
        }

        if (BLOCKED_NODE_BUILTINS.has(spec)) {
          return { path: spec, namespace: 'sosta-empty-shim' };
        }

        // Ignore CSS imports in JS/TS modules (injected directly into index.html style tag)
        if (/\.css(?:\?.*)?$/i.test(spec)) {
          return { path: spec, namespace: 'sosta-empty-shim' };
        }

        // Virtual shims for popular UI utility libraries not installed in root node_modules
        if (VIRTUAL_UI_SHIM_PACKAGES.has(spec)) {
          return { path: spec, namespace: 'sosta-ui-shim' };
        }

        // Map Next.js & framer-motion shims
        if (
          spec === 'next/link' ||
          spec === 'next/image' ||
          spec === 'next/navigation' ||
          spec === 'next/router' ||
          spec === 'next/font/google' ||
          spec === 'next/font/local' ||
          spec === 'next/head' ||
          spec === 'next/script' ||
          spec === 'next/headers' ||
          spec === 'next'
        ) {
          return { path: spec, namespace: 'sosta-next-shim' };
        }
        if (spec === 'framer-motion' || spec === 'motion/react') {
          return { path: 'framer-motion', namespace: 'sosta-next-shim' };
        }

        // Resolve @/ alias inside materialized sandbox
        if (spec.startsWith('@/')) {
          const targetRel = spec.slice(2);
          const found =
            resolveFileCandidate(sandboxDir, targetRel) ||
            resolveFileCandidate(sandboxDir, `src/${targetRel}`);
          if (found) {
            return { path: found };
          }
          return { path: spec, namespace: 'sosta-missing-module' };
        }

        // Resolve relative imports strictly inside sandboxDir
        if (spec.startsWith('.')) {
          const fromDir = args.resolveDir || sandboxDir;
          const rawTarget = path.resolve(fromDir, spec);
          const relFromSandbox = path.relative(sandboxDir, rawTarget).replace(/\\/g, '/');
          if (relFromSandbox.startsWith('..') || path.isAbsolute(relFromSandbox)) {
            return { path: spec, namespace: 'sosta-missing-module' };
          }
          const found = resolveFileCandidate(sandboxDir, relFromSandbox);
          if (found) {
            return { path: found };
          }
          return { path: spec, namespace: 'sosta-missing-module' };
        }

        // Resolve approved frontend libraries strictly from workspace node_modules
        const isAllowed = ALLOWED_SANDBOX_PACKAGES.some(
          (pkg) => spec === pkg || spec.startsWith(`${pkg}/`)
        );
        if (!isAllowed) {
          return { path: spec, namespace: 'sosta-missing-module' };
        }

        return undefined;
      });

      build.onLoad({ filter: /.*/, namespace: 'sosta-empty-shim' }, () => ({
        contents: 'export default {};',
        loader: 'js',
      }));

      build.onLoad({ filter: /.*/, namespace: 'sosta-ui-shim' }, (args) => {
        if (args.path === 'clsx') {
          return {
            contents: `
export function clsx() {
  const out = [];
  for (let i = 0; i < arguments.length; i++) {
    const arg = arguments[i];
    if (!arg) continue;
    if (typeof arg === 'string' || typeof arg === 'number') {
      out.push(String(arg));
    } else if (Array.isArray(arg)) {
      const inner = clsx.apply(null, arg);
      if (inner) out.push(inner);
    } else if (typeof arg === 'object') {
      for (const k of Object.keys(arg)) {
        if (arg[k]) out.push(k);
      }
    }
  }
  return out.join(' ');
}
export default clsx;
`,
            loader: 'js',
          };
        }
        if (args.path === 'tailwind-merge') {
          return {
            contents: `
const mergeCls = (...args) => args.flat(Infinity).filter((v) => typeof v === 'string' || typeof v === 'number').join(' ');
export const twMerge = mergeCls;
export const twJoin = mergeCls;
export function extendTailwindMerge() { return mergeCls; }
export default mergeCls;
`,
            loader: 'js',
          };
        }
        if (args.path === 'class-variance-authority') {
          return {
            contents: `
export function cva(base, config) {
  return function (props) {
    const out = [];
    if (base) out.push(base);
    const variants = (config && config.variants) || {};
    const defaults = (config && config.defaultVariants) || {};
    const merged = Object.assign({}, defaults, props || {});
    for (const key of Object.keys(variants)) {
      const val = merged[key];
      if (val != null && variants[key] && variants[key][val]) {
        out.push(variants[key][val]);
      }
    }
    if (props && props.className) out.push(props.className);
    if (props && props.class) out.push(props.class);
    return out.flat(Infinity).filter(Boolean).join(' ');
  };
}
export default cva;
`,
            loader: 'js',
          };
        }
        // sonner shim
        return {
          contents: `
import React from 'react';
export function toast(msg) { return msg; }
toast.success = (m) => m;
toast.error = (m) => m;
toast.info = (m) => m;
toast.warning = (m) => m;
toast.loading = (m) => m;
toast.dismiss = () => {};
export function Toaster() { return null; }
export default toast;
`,
          loader: 'js',
          resolveDir: nodeModulesDir,
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'sosta-missing-module' }, (args) => {
        const modLabel = JSON.stringify(args.path);
        const importedNames = Array.from(namedImportsBySpec.get(args.path) || []).filter(
          (n) => n !== 'cn' && n !== 'default'
        );
        const namedExportsCode = importedNames
          .map((name) => `export const ${name} = Fallback;`)
          .join('\n');
        return {
          contents: `
import React from 'react';
const Fallback = function MissingComponent(props) {
  return React.createElement('div', {
    style: { padding: '10px 14px', margin: '8px 0', borderRadius: '8px', border: '1px dashed #cbd5e1', background: '#f8fafc', color: '#475569', fontSize: '12px', fontFamily: 'sans-serif' }
  }, (props && props.children) ? props.children : ('Preview placeholder for ' + ${modLabel}));
};
export default Fallback;
export const cn = (...cls) => cls.flat(Infinity).filter(Boolean).join(' ');
${namedExportsCode}
`,
          loader: 'js',
          resolveDir: nodeModulesDir,
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'sosta-next-shim' }, (args) => {
        if (args.path === 'next/link') {
          return {
            contents: `
import React from 'react';
export default function NextLink({ href = '#', onClick, children, ...rest }) {
  return React.createElement('a', {
    ...rest,
    href: typeof href === 'string' ? href : '#',
    onClick: (e) => {
      if (typeof onClick === 'function') onClick(e);
      if (e.defaultPrevented) return;
      if (typeof href === 'string' && href.startsWith('/')) {
        e.preventDefault();
        if (window.__sostaNavigate) window.__sostaNavigate(href);
      }
    }
  }, children);
}
`,
            loader: 'js',
            resolveDir: nodeModulesDir,
          };
        }
        if (args.path === 'next/image') {
          return {
            contents: `
import React from 'react';
export default function NextImage({ src = '', alt = '', width, height, fill, className = '', style }) {
  const cls = fill ? ('w-full h-full object-cover ' + className) : className;
  return React.createElement('img', {
    src,
    alt,
    width: fill ? undefined : width,
    height: fill ? undefined : height,
    className: cls,
    style,
    loading: 'lazy',
    referrerPolicy: 'no-referrer',
  });
}
`,
            loader: 'js',
            resolveDir: nodeModulesDir,
          };
        }
        if (args.path === 'next/navigation' || args.path === 'next/router') {
          return {
            contents: `
export function useRouter() {
  return {
    push: (href) => { if (window.__sostaNavigate) window.__sostaNavigate(href); },
    replace: (href) => { if (window.__sostaNavigate) window.__sostaNavigate(href); },
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    refresh: () => window.location.reload(),
    prefetch: () => Promise.resolve(),
  };
}
export function usePathname() {
  return window.__sostaCurrentRoute || '/';
}
export function useSearchParams() {
  return new URLSearchParams(window.location.search);
}
export function useParams() {
  return {};
}
export function useSelectedLayoutSegment() { return null; }
export function useSelectedLayoutSegments() { return []; }
export function redirect(href) { if (window.__sostaNavigate) window.__sostaNavigate(href); }
export function permanentRedirect(href) { if (window.__sostaNavigate) window.__sostaNavigate(href); }
export function notFound() { return null; }
export default { useRouter, usePathname, useSearchParams, useParams };
`,
            loader: 'js',
            resolveDir: nodeModulesDir,
          };
        }
        if (args.path === 'next/font/google' || args.path === 'next/font/local') {
          const commonFonts = [
            'Inter',
            'Plus_Jakarta_Sans',
            'DM_Sans',
            'Geist',
            'Geist_Mono',
            'Roboto',
            'Open_Sans',
            'Poppins',
            'Montserrat',
            'Lato',
            'Outfit',
            'Space_Grotesk',
            'JetBrains_Mono',
            'Playfair_Display',
            'Merriweather',
            'Manrope',
            'Nunito',
          ];
          const requestedFonts = Array.from(namedImportsBySpec.get(args.path) || []);
          const allFonts = Array.from(new Set([...commonFonts, ...requestedFonts]));
          const fontExports = allFonts
            .map(
              (f) =>
                `export function ${f}(opts) { return makeFont(${JSON.stringify(f)}, opts); }`
            )
            .join('\n');
          return {
            contents: `
function makeFont(name, opts) {
  return {
    className: 'font-sans',
    style: { fontFamily: name.replace(/_/g, ' ') + ', system-ui, -apple-system, sans-serif' },
    variable: (opts && opts.variable) || ('--font-' + name.toLowerCase()),
  };
}
export default function localFont(opts) {
  return makeFont('LocalFont', opts);
}
${fontExports}
`,
            loader: 'js',
          };
        }
        if (args.path === 'next/head') {
          return {
            contents: `
import React from 'react';
export default function Head() { return null; }
`,
            loader: 'js',
            resolveDir: nodeModulesDir,
          };
        }
        if (args.path === 'next/script') {
          return {
            contents: `
import React from 'react';
export default function Script() { return null; }
`,
            loader: 'js',
            resolveDir: nodeModulesDir,
          };
        }
        if (args.path === 'next/headers' || args.path === 'next') {
          return {
            contents: `
export function headers() { return new Map(); }
export function cookies() { return { get: () => undefined, getAll: () => [], has: () => false }; }
export const NextResponse = { json: (d) => d, next: () => null, redirect: () => null };
export default {};
`,
            loader: 'js',
          };
        }
        // framer-motion / motion/react lightweight shim
        return {
          contents: `
import React from 'react';
const skip = { initial: 1, animate: 1, exit: 1, transition: 1, variants: 1, whileHover: 1, whileTap: 1, whileInView: 1, viewport: 1, layout: 1, layoutId: 1 };
export const motion = new Proxy({}, {
  get: (_t, tag) => function MotionShim(props) {
    const clean = {};
    for (const k of Object.keys(props || {})) {
      if (!skip[k]) clean[k] = props[k];
    }
    return React.createElement(String(tag), clean, clean.children);
  }
});
export const m = motion;
export function AnimatePresence({ children }) {
  return React.createElement(React.Fragment, null, children);
}
export function MotionConfig({ children }) {
  return React.createElement(React.Fragment, null, children);
}
export function LazyMotion({ children }) {
  return React.createElement(React.Fragment, null, children);
}
export const domAnimation = {};
export function useScroll() {
  const mv = { get: () => 0, set: () => {}, on: () => () => {} };
  return { scrollX: mv, scrollY: mv, scrollXProgress: mv, scrollYProgress: mv };
}
export function useTransform(v) { return v; }
export function useSpring(v) { return v; }
export function useMotionValue(v) { return { get: () => v, set: () => {}, on: () => () => {} }; }
export function useMotionTemplate() { return ''; }
export function useInView() { return true; }
export function useAnimation() { return { start: async () => {}, stop: () => {}, set: () => {} }; }
export const useAnimationControls = useAnimation;
export function useReducedMotion() { return false; }
export default { motion, m, AnimatePresence, MotionConfig };
`,
          loader: 'js',
          resolveDir: nodeModulesDir,
        };
      });
    },
  };
}

/**
 * Validates syntax of all workspace JS/TS modules and checks for unsupported npm imports
 * or truncated files so verify_preview catches issues in non-entry files (e.g. app/layout.tsx).
 */
export async function validateWorkspaceSourceFiles(
  files: ArtifactProjectFile[]
): Promise<string[]> {
  const issues: string[] = [];
  const normalizedPaths = new Set(
    files.map((f) => f.path.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.(tsx|ts|jsx|js)$/i, ''))
  );

  for (const file of files) {
    const cleanPath = file.path.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/\.(tsx|ts|jsx|js|mjs)$/i.test(cleanPath)) continue;

    const loader: esbuild.Loader = cleanPath.endsWith('.tsx')
      ? 'tsx'
      : cleanPath.endsWith('.ts')
      ? 'ts'
      : cleanPath.endsWith('.jsx')
      ? 'jsx'
      : 'js';

    try {
      await esbuild.transform(file.content, {
        loader,
        sourcefile: cleanPath,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      issues.push(`${cleanPath}: ${msg}`);
    }

    // Check imports inside user source files (skip root config files)
    if (!/^(next\.config|postcss\.config|tailwind\.config)/i.test(cleanPath)) {
      const importRe = /(?:import\s+[\s\S]*?\s+from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(file.content)) !== null) {
        const spec = match[1].trim();
        if (
          !spec ||
          spec.endsWith('.css') ||
          VIRTUAL_NEXT_PACKAGES.has(spec) ||
          VIRTUAL_UI_SHIM_PACKAGES.has(spec) ||
          spec.startsWith('next/')
        ) {
          continue;
        }
        if (spec.startsWith('@/')) {
          const base = spec.slice(2).replace(/\.(tsx|ts|jsx|js)$/i, '');
          if (!normalizedPaths.has(base) && !normalizedPaths.has(`src/${base}`) && !normalizedPaths.has(`${base}/index`)) {
            issues.push(`${cleanPath}: Missing local module "${spec}". Create ${base}.tsx or remove the import.`);
          }
        } else if (!spec.startsWith('.')) {
          const isAllowed = ALLOWED_SANDBOX_PACKAGES.some((pkg) => spec === pkg || spec.startsWith(`${pkg}/`));
          if (!isAllowed) {
            issues.push(`${cleanPath}: Package "${spec}" is not available in preview sandbox. Use React built-in state/hooks, tailwindcss, lucide-react, recharts, or next/link instead.`);
          }
        }
      }
    }
  }
  return issues;
}

export async function buildPreviewSession(
  input: PreviewSessionInput,
  options?: { skipPersist?: boolean }
): Promise<PreviewBuildResult> {
  const sessionId = sanitizeSandboxSessionId(input.sessionId);
  const prevLock = sessionBuildLocks.get(sessionId) ?? Promise.resolve();

  const currentRun = prevLock
    .catch(() => undefined)
    .then(() => buildPreviewSessionUnlocked({ ...input, sessionId }, options));

  sessionBuildLocks.set(sessionId, currentRun);
  try {
    return await currentRun;
  } finally {
    if (sessionBuildLocks.get(sessionId) === currentRun) {
      sessionBuildLocks.delete(sessionId);
    }
  }
}

async function persistBuiltPreviewSession(
  input: PreviewSessionInput & { sessionId: string },
  routes: string[],
  compileError: string | undefined,
  options?: { skipPersist?: boolean }
): Promise<void> {
  if (options?.skipPersist) return;
  try {
    await savePersistentPreviewSession({
      sessionId: input.sessionId,
      title: input.title,
      kind: input.kind === 'html' || input.kind === 'svg' ? input.kind : 'react',
      framework: input.framework,
      entryFilePath: input.entryFilePath,
      files: input.files,
      routes,
      compileError,
    });
  } catch (err) {
    console.warn(
      '[PreviewRuntime] Failed to persist preview session:',
      err instanceof Error ? err.message : err
    );
  }
}

async function buildPreviewSessionUnlocked(
  input: PreviewSessionInput & { sessionId: string },
  options?: { skipPersist?: boolean }
): Promise<PreviewBuildResult> {
  const startedAt = Date.now();
  ensureSandboxRoot();
  const sessionId = input.sessionId;
  const sandboxDir = path.join(SANDBOX_ROOT, sessionId);
  const distDir = path.join(sandboxDir, '.dist');

  if (fs.existsSync(sandboxDir)) {
    fs.rmSync(sandboxDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 40 });
  }
  fs.mkdirSync(distDir, { recursive: true });
  pruneOldSandboxes(sessionId);

  const writtenFiles: ArtifactProjectFile[] = [];
  for (const file of input.files) {
    const safeTarget = resolveSafeSandboxFilePath(sandboxDir, file.path);
    if (!safeTarget) continue;
    fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
    fs.writeFileSync(safeTarget, file.content, 'utf8');
    writtenFiles.push(file);
  }

  const baseHref = `/p/${sessionId}/`;
  const mobileSafetyMeta = `<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />`;
  const mobileSafetyCss = `html,body{max-width:100%;overflow-x:hidden;touch-action:pan-x pan-y;}`;

  // HTML / SVG static projects: serve directly on localhost without bundler
  if (input.kind === 'html' || input.kind === 'svg') {
    const htmlFile = writtenFiles.find((f) => /\.html?$/i.test(f.path));
    const cssText = writtenFiles
      .filter((f) => /\.css$/i.test(f.path))
      .map((f) => f.content)
      .join('\n\n');
    const jsText = writtenFiles
      .filter((f) => /\.(js|mjs)$/i.test(f.path))
      .map((f) => f.content)
      .join('\n\n');

    let doc: string;
    if (input.kind === 'svg') {
      const svgContent = writtenFiles[0]?.content || '';
      doc = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
<title>${escapeHtml(input.title)}</title>
<style>html,body{margin:0;padding:24px;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;box-sizing:border-box}${mobileSafetyCss}svg{max-width:100%;max-height:85vh;height:auto}</style>
${PREVIEW_BRIDGE_INLINE}
</head>
<body>${svgContent}</body>
</html>`;
    } else {
      const rawHtml = htmlFile?.content || writtenFiles[0]?.content || '<h1>Empty HTML</h1>';
      const cssTag = `<style>\n${mobileSafetyCss}\n${cssText}\n</style>`;
      const jsTag = jsText ? `<script>\n${jsText}\n</script>` : '';
      const tailwindTag = /tailwindcss/i.test(rawHtml)
        ? ''
        : '<script src="https://cdn.tailwindcss.com"></script>';

      if (/<head[\s>]/i.test(rawHtml)) {
        doc = rawHtml.replace(/<\/head>/i, `${PREVIEW_BRIDGE_INLINE}\n${tailwindTag}\n${cssTag}\n</head>`);
      } else {
        doc = `<!doctype html><html><head><meta charset="utf-8"/>${mobileSafetyMeta}${PREVIEW_BRIDGE_INLINE}${tailwindTag}${cssTag}</head><body>${rawHtml}</body></html>`;
      }
      if (jsTag && /<\/body>/i.test(doc)) {
        doc = doc.replace(/<\/body>/i, `${jsTag}\n</body>`);
      } else if (jsTag) {
        doc += jsTag;
      }
    }

    fs.writeFileSync(path.join(distDir, 'index.html'), doc, 'utf8');
    await persistBuiltPreviewSession(input, ['/'], undefined, options);
    return {
      sessionId,
      localPort: activePreviewPort,
      relativePath: baseHref,
      routes: ['/'],
      compileTimeMs: Date.now() - startedAt,
    };
  }

  // Next.js / React project: discover routes and compile all modules locally with esbuild
  const pageFiles = writtenFiles.filter((f) =>
    /(?:^|\/)page\.(tsx|jsx|ts|js)$/i.test(f.path.replace(/\\/g, '/'))
  );
  const fallbackEntry =
    pageFiles[0] ||
    writtenFiles.find((f) => /\.(tsx|jsx)$/i.test(f.path) && !/(?:^|\/)layout\.(tsx|jsx)$/i.test(f.path)) ||
    writtenFiles.find((f) => /\.(tsx|jsx)$/i.test(f.path)) ||
    writtenFiles[0];

  const routeMapEntries: Array<{ route: string; importPath: string }> = [];
  if (pageFiles.length > 0) {
    for (const pf of pageFiles) {
      routeMapEntries.push({
        route: routePathFromPageFile(pf.path),
        importPath: `./${pf.path.replace(/\\/g, '/').replace(/\.(tsx|ts|jsx|js)$/, '')}`,
      });
    }
  } else if (fallbackEntry && /\.(tsx|jsx|ts|js)$/.test(fallbackEntry.path)) {
    routeMapEntries.push({
      route: '/',
      importPath: `./${fallbackEntry.path.replace(/\\/g, '/').replace(/\.(tsx|ts|jsx|js)$/, '')}`,
    });
  }

  const routes = routeMapEntries.map((r) => r.route);
  const importsCode = routeMapEntries
    .map((entry, idx) => `import * as PageMod_${idx} from ${JSON.stringify(entry.importPath)};`)
    .join('\n');
  const routeTableCode = routeMapEntries
    .map((entry, idx) => `  ${JSON.stringify(entry.route)}: resolvePageComponent(PageMod_${idx}),`)
    .join('\n');

  const harnessCode = `
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
${importsCode}

function resolvePageComponent(mod) {
  if (typeof mod === 'function') return mod;
  if (mod && typeof mod.default === 'function') return mod.default;
  if (mod && mod.default && typeof mod.default.default === 'function') return mod.default.default;
  for (const key of ['Home', 'HomePage', 'Page', 'App', 'Main']) {
    if (mod && typeof mod[key] === 'function') return mod[key];
  }
  if (mod && typeof mod === 'object') {
    for (const k of Object.keys(mod)) {
      if (/^[A-Z]/.test(k) && typeof mod[k] === 'function') return mod[k];
    }
  }
  return null;
}

const ROUTES = {
${routeTableCode}
};

function normalizeRoutePath(raw) {
  const clean = String(raw || '/').split('?')[0].split('#')[0];
  return ROUTES[clean] ? clean : '/';
}

class PreviewErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    window.parent && window.parent.postMessage({
      type: 'sostaai-artifact-error',
      message: error && error.message ? error.message : String(error),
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

function SandboxRouter() {
  const [route, setRoute] = useState(() => {
    const hashRoute = window.location.hash ? window.location.hash.slice(1) : '/';
    const initial = normalizeRoutePath(hashRoute);
    window.__sostaCurrentRoute = initial;
    return initial;
  });

  // Update synchronously before rendering ActivePage so usePathname() is never stale on transition
  window.__sostaCurrentRoute = route;

  useEffect(() => {
    const applyRoute = (nextHref, notifyParent) => {
      const target = normalizeRoutePath(nextHref);
      window.__sostaCurrentRoute = target;
      setRoute(target);
      try {
        const nextHash = target === '/' ? '' : '#' + target;
        if (window.location.hash !== nextHash) {
          window.location.hash = nextHash;
        }
      } catch {
        // Ignore hash mutation restrictions in opaque-origin sandboxes
      }
      if (notifyParent && window.parent) {
        window.parent.postMessage({ type: 'sostaai-preview-navigate', route: target }, '*');
      }
    };

    window.__sostaNavigate = (nextHref) => applyRoute(nextHref, true);

    const onHashChange = () => {
      const next = normalizeRoutePath(window.location.hash ? window.location.hash.slice(1) : '/');
      window.__sostaCurrentRoute = next;
      setRoute(next);
    };
    const onMessage = (ev) => {
      if (ev.data && ev.data.type === 'sostaai-canvas-navigate' && typeof ev.data.route === 'string') {
        applyRoute(ev.data.route, false);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  const ActivePage = ROUTES[route] || ROUTES['/'] || Object.values(ROUTES).find(Boolean);
  if (!ActivePage) {
    return React.createElement('div', { style: { padding: '24px', fontFamily: 'sans-serif' } }, 'No page component found.');
  }
  return React.createElement(PreviewErrorBoundary, null, React.createElement(ActivePage));
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(React.createElement(SandboxRouter));
}
`;

  const entryHarnessPath = path.join(sandboxDir, '.sosta-preview-entry.tsx');
  fs.writeFileSync(entryHarnessPath, harnessCode, 'utf8');

  const cssCombined = writtenFiles
    .filter((f) => /\.css$/i.test(f.path))
    .map((f) => cleanCssForPreview(f.content))
    .filter(Boolean)
    .join('\n\n');

  const namedImportsBySpec = collectNamedImportsBySpec(writtenFiles);

  let compileError: string | undefined;
  let bundledJs = '';

  try {
    const buildResult = await esbuild.build({
      entryPoints: [entryHarnessPath],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      nodePaths: [path.resolve(process.cwd(), 'node_modules')],
      plugins: [createNextPreviewPlugin(sandboxDir, namedImportsBySpec)],
      define: {
        'process.env.NODE_ENV': '"production"',
      },
      logLevel: 'silent',
    });

    bundledJs = buildResult.outputFiles?.[0]?.text || '';
  } catch (err) {
    compileError = err instanceof Error ? err.message : String(err);
  }

  const indexHtml = compileError
    ? `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
<title>${escapeHtml(input.title)}</title>
${PREVIEW_BRIDGE_INLINE}
</head>
<body style="margin:0;padding:16px;background:#fff;font-family:monospace">
  <div style="padding:16px 20px;border-radius:12px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:13px;line-height:1.5;white-space:pre-wrap"><strong>Preview Compile Error:</strong> ${escapeHtml(compileError)}</div>
  <script>
    window.parent && window.parent.postMessage({ type: 'sostaai-artifact-error', message: ${JSON.stringify(compileError)} }, '*');
  </script>
</body>
</html>`
    : `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${mobileSafetyMeta}
<title>${escapeHtml(input.title)}</title>
<script src="https://cdn.tailwindcss.com"></script>
<style>
  html, body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #ffffff; color: #0f172a; ${mobileSafetyCss} }
  ${cssCombined}
</style>
${PREVIEW_BRIDGE_INLINE}
</head>
<body>
<div id="root"></div>
<script src="./bundle.js?v=${Date.now()}"></script>
</body>
</html>`;

  if (bundledJs) {
    fs.writeFileSync(path.join(distDir, 'bundle.js'), bundledJs, 'utf8');
  }
  fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

  const resolvedRoutes = routes.length > 0 ? routes : ['/'];
  await persistBuiltPreviewSession(input, resolvedRoutes, compileError, options);

  return {
    sessionId,
    localPort: activePreviewPort,
    relativePath: baseHref,
    routes: resolvedRoutes,
    compileError,
    compileTimeMs: Date.now() - startedAt,
  };
}

function sendSandboxDistFile(
  targetFile: string,
  res: http.ServerResponse,
  options?: { enforceSameOriginSandbox?: boolean }
): boolean {
  const ext = path.extname(targetFile).toLowerCase();
  const contentType =
    ext === '.js' || ext === '.mjs'
      ? 'application/javascript; charset=utf-8'
      : ext === '.css'
      ? 'text/css; charset=utf-8'
      : ext === '.json'
      ? 'application/json; charset=utf-8'
      : ext === '.svg'
      ? 'image/svg+xml'
      : 'text/html; charset=utf-8';

  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };

  // Isolate user-generated HTML/SVG previews in an opaque origin when served from the app's own domain
  // so opening a preview directly in a browser tab can never read SostaAI cookies or call /api/*.
  if (options?.enforceSameOriginSandbox) {
    if (contentType.startsWith('text/html') || contentType.startsWith('image/svg+xml')) {
      headers['Content-Security-Policy'] =
        'sandbox allow-scripts allow-forms allow-modals allow-popups';
    } else {
      headers['Access-Control-Allow-Origin'] = '*';
    }
  }

  res.statusCode = 200;
  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
  const stream = fs.createReadStream(targetFile);
  stream.on('error', () => {
    if (!res.writableEnded) {
      res.end();
    }
  });
  stream.pipe(res);
  return true;
}

export async function serveSandboxDistRequestAsync(
  reqPath: string,
  res: http.ServerResponse,
  options?: { enforceSameOriginSandbox?: boolean }
): Promise<boolean> {
  // Matches /p/<sessionId>/<file?>
  const qIdx = reqPath.indexOf('?');
  const cleanPath = qIdx >= 0 ? reqPath.slice(0, qIdx) : reqPath;
  const querySuffix = qIdx >= 0 ? reqPath.slice(qIdx) : '';
  const match = /^\/p\/([a-zA-Z0-9_-]{4,48})(?:\/(.*))?$/.exec(cleanPath);
  if (!match) return false;

  const sessionId = match[1];
  // Ensure trailing slash on /p/<sessionId> so relative ./bundle.js resolves inside the session directory
  if (match[2] === undefined && !cleanPath.endsWith('/')) {
    res.writeHead(302, { Location: `${sessionId}/${querySuffix}` });
    res.end();
    return true;
  }

  const rawFilePart = (match[2] || '').replace(/\.\./g, '');
  // Resolve relative ./bundle.js even when navigated to nested SPA routes like /p/<id>/pricing/bundle.js
  const filePart =
    rawFilePart === 'bundle.js' || rawFilePart.endsWith('/bundle.js')
      ? 'bundle.js'
      : rawFilePart || 'index.html';
  const distDir = path.resolve(SANDBOX_ROOT, sessionId, '.dist');
  let targetFile = path.resolve(distDir, filePart);

  if (!targetFile.startsWith(distDir + path.sep) && targetFile !== distDir) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return true;
  }

  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexFile)) {
    const inflight = sessionBuildLocks.get(sessionId);
    if (inflight) {
      await inflight.catch(() => undefined);
    }
    if (!fs.existsSync(indexFile)) {
      const persisted = await loadPersistentPreviewSession(sessionId).catch(() => null);
      if (persisted) {
        await buildPreviewSession(
          {
            sessionId: persisted.sessionId,
            title: persisted.title,
            kind: persisted.kind,
            framework: persisted.framework,
            entryFilePath: persisted.entryFilePath,
            files: persisted.files,
          },
          { skipPersist: true }
        ).catch((err) => {
          console.warn(
            '[PreviewRuntime] Auto-rebuild failed:',
            err instanceof Error ? err.message : err
          );
        });
      }
    }
  }

  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    if (/\.(js|mjs|css|json|svg|png|ico|map)$/i.test(filePart)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return true;
    }
    // SPA fallback to index.html inside sandbox for page routes
    targetFile = indexFile;
  }
  if (!fs.existsSync(targetFile)) {
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      ...(options?.enforceSameOriginSandbox
        ? { 'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups' }
        : {}),
    });
    res.end(
      `<!doctype html><html><head><meta charset="utf-8" /></head><body style="margin:0;padding:24px;font-family:sans-serif;color:#555"><div>Preview session expired or not found. Reload from Canvas to rebuild.</div><script>try{window.parent&&window.parent.postMessage({type:'sostaai-preview-expired',sessionId:${JSON.stringify(
        sessionId
      )}},'*');}catch(e){}</script></body></html>`
    );
    return true;
  }

  return sendSandboxDistFile(targetFile, res, options);
}

export function serveSandboxDistRequest(
  reqPath: string,
  res: http.ServerResponse,
  options?: { enforceSameOriginSandbox?: boolean }
): boolean {
  // Matches /p/<sessionId>/<file?>
  const cleanPath = reqPath.split('?')[0];
  const match = /^\/p\/([a-zA-Z0-9_-]{4,48})(?:\/(.*))?$/.exec(cleanPath);
  if (!match) return false;

  const sessionId = match[1];
  const rawFilePart = (match[2] || '').replace(/\.\./g, '');
  const filePart =
    rawFilePart === 'bundle.js' || rawFilePart.endsWith('/bundle.js')
      ? 'bundle.js'
      : rawFilePart || 'index.html';
  const distDir = path.resolve(SANDBOX_ROOT, sessionId, '.dist');
  let targetFile = path.resolve(distDir, filePart);

  if (!targetFile.startsWith(distDir + path.sep) && targetFile !== distDir) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return true;
  }

  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    if (/\.(js|mjs|css|json|svg|png|ico|map)$/i.test(filePart)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return true;
    }
    targetFile = path.join(distDir, 'index.html');
  }
  if (!fs.existsSync(targetFile)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<div style="padding:24px;font-family:sans-serif;color:#555">Preview session expired or not found. Reload from Canvas to rebuild.</div>'
    );
    return true;
  }

  return sendSandboxDistFile(targetFile, res, options);
}

export function getActivePreviewPort(): number | null {
  return activePreviewPort;
}

export async function startLocalPreviewRuntimeServer(preferredPort = 3100): Promise<number> {
  if (previewHttpServer && activePreviewPort !== null) {
    return activePreviewPort;
  }
  ensureSandboxRoot();

  const tryListen = (portToTry: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const urlPath = req.url || '/';
        if (urlPath === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, service: 'sostaai-preview-runtime', port: activePreviewPort }));
          return;
        }
        void serveSandboxDistRequestAsync(urlPath, res)
          .then((handled) => {
            if (handled || res.writableEnded) return;
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              '<!doctype html><html><body style="font-family:sans-serif;padding:24px">SostaAI Local Preview Runtime Active</body></html>'
            );
          })
          .catch(() => {
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            }
            if (!res.writableEnded) {
              res.end('Preview runtime error');
            }
          });
      });

      srv.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && portToTry < preferredPort + 20) {
          resolve(tryListen(portToTry + 1));
        } else {
          reject(err);
        }
      });

      srv.listen(portToTry, '0.0.0.0', () => {
        previewHttpServer = srv;
        const addr = srv.address();
        activePreviewPort = typeof addr === 'object' && addr ? addr.port : portToTry;
        resolve(activePreviewPort);
      });
    });

  return tryListen(preferredPort);
}

export async function stopLocalPreviewRuntimeServer(): Promise<void> {
  if (!previewHttpServer) return;
  const srv = previewHttpServer;
  previewHttpServer = null;
  activePreviewPort = null;
  await new Promise<void>((resolve) => {
    srv.close(() => resolve());
  });
}
