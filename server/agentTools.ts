import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { isAllowedProviderBaseUrl } from '../shared/billingLogic';
import type { AgentToolName } from '../shared/agentPipeline';
import { db } from './db';
import { executeSandboxedCode } from './powerFeaturesService';
import { buildPreviewSession, validateWorkspaceSourceFiles } from './previewRuntime';
import {
  inferLanguageFromPath,
  normalizeProjectFilePath,
  type ArtifactProjectFile,
} from '../src/lib/nextjsProjectBuilder';
import {
  inspectPreviewSession,
  interactWithPreviewSession,
  type VisualInteractAction,
  type VisualViewportMode,
} from './visualBrowser';

export interface WorkspaceFileEntry {
  path: string;
  language: string;
  content: string;
}

export interface ToolImageAttachment {
  mimeType: string;
  dataBase64: string;
  label?: string;
}

export interface AgentToolExecutionResult {
  ok: boolean;
  output: string;
  detail?: string;
  targetPath?: string;
  images?: ToolImageAttachment[];
}

export interface AgentToolDefinition {
  name: AgentToolName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['.git', 'node_modules', '.dist', '.next']);

/**
 * Normalizes and validates a relative workspace file path, blocking path traversal and secrets.
 */
export function sanitizeWorkspaceFilePath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  const clean = normalizeProjectFilePath(rawPath);
  if (!clean || clean.includes('\0') || clean.length > 180) return null;
  const parts = clean.split('/');
  if (
    parts.some(
      (p) =>
        !p ||
        p === '.' ||
        p === '..' ||
        FORBIDDEN_PATH_SEGMENTS.has(p.toLowerCase()) ||
        p.toLowerCase().startsWith('.env')
    )
  ) {
    return null;
  }
  return clean;
}

/**
 * Extracts path-tagged fenced code blocks from prior assistant messages so legacy chats
 * automatically populate the editable agent workspace.
 */
export function extractFencedFilesFromMarkdown(markdown: string): WorkspaceFileEntry[] {
  const results = new Map<string, WorkspaceFileEntry>();
  const fenceRegex = /```([^\n`]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const info = (match[1] || '').trim();
    const code = (match[2] || '').trim();
    if (!info || !code) continue;

    let candidatePath: string | undefined;
    let language = 'tsx';

    const colonMatch = /^([a-zA-Z0-9_-]+):([^\s]+)$/.exec(info);
    if (colonMatch) {
      language = colonMatch[1].toLowerCase();
      candidatePath = colonMatch[2];
    } else {
      const tokens = info.split(/\s+/);
      const pathToken = tokens.find((t) => /\.(tsx|ts|jsx|js|mjs|css|html|json|md|svg)$/i.test(t));
      if (pathToken) {
        candidatePath = pathToken;
        language = tokens[0]?.toLowerCase() || inferLanguageFromPath(pathToken);
      }
    }

    if (!candidatePath) continue;
    const safePath = sanitizeWorkspaceFilePath(candidatePath);
    if (!safePath) continue;

    results.set(safePath, {
      path: safePath,
      language: inferLanguageFromPath(safePath, language),
      content: code,
    });
  }
  return Array.from(results.values());
}

/**
 * Holds editable virtual project files for a single agent turn and syncs them with SQLite.
 */
export class AgentWorkspaceStore {
  private files = new Map<string, WorkspaceFileEntry>();
  public lastPreviewSessionId?: string;
  public lastCompileOk: boolean | null = null;
  public lastCompileError?: string;
  public projectTitle = 'SostaAI App';

  constructor(initialFiles: WorkspaceFileEntry[] = []) {
    for (const f of initialFiles) {
      const clean = sanitizeWorkspaceFilePath(f.path);
      if (clean) {
        this.files.set(clean, {
          path: clean,
          language: inferLanguageFromPath(clean, f.language),
          content: f.content,
        });
      }
    }
  }

  async seedFromDatabase(conversationId?: string, priorAssistantContents: string[] = []): Promise<void> {
    if (conversationId) {
      const rows = await db
        .prepare(
          'SELECT file_path, language, content FROM workspace_files WHERE conversation_id = ? ORDER BY file_path ASC'
        )
        .all(conversationId) as Array<{ file_path: string; language: string; content: string }>;
      for (const r of rows) {
        const clean = sanitizeWorkspaceFilePath(r.file_path);
        if (clean) {
          this.files.set(clean, {
            path: clean,
            language: r.language || inferLanguageFromPath(clean),
            content: r.content,
          });
        }
      }
    }

    if (this.files.size === 0 && priorAssistantContents.length > 0) {
      for (let i = priorAssistantContents.length - 1; i >= 0; i--) {
        const extracted = extractFencedFilesFromMarkdown(priorAssistantContents[i]);
        if (extracted.length > 0) {
          for (const entry of extracted) {
            this.files.set(entry.path, entry);
          }
          break;
        }
      }
    }
  }

  async persistToDatabase(conversationId?: string): Promise<void> {
    if (!conversationId) return;
    const nowIso = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.prepare('DELETE FROM workspace_files WHERE conversation_id = ?').run(conversationId);
      const insertStmt = tx.prepare(`
        INSERT INTO workspace_files (id, conversation_id, file_path, language, content, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const f of this.files.values()) {
        await insertStmt.run(
          'wf-' + crypto.randomUUID().slice(0, 12),
          conversationId,
          f.path,
          f.language,
          f.content,
          nowIso
        );
      }
    });
  }

  listFiles(): WorkspaceFileEntry[] {
    return Array.from(this.files.values()).sort((a, b) => a.path.localeCompare(b.path));
  }

  getFile(rawPath: string): WorkspaceFileEntry | null {
    const clean = sanitizeWorkspaceFilePath(rawPath);
    if (!clean) return null;
    return this.files.get(clean) || null;
  }

  setFile(rawPath: string, content: string): { ok: true; entry: WorkspaceFileEntry } | { ok: false; error: string } {
    const clean = sanitizeWorkspaceFilePath(rawPath);
    if (!clean) {
      return { ok: false, error: `Invalid or unsafe workspace file path: "${rawPath}".` };
    }
    const entry: WorkspaceFileEntry = {
      path: clean,
      language: inferLanguageFromPath(clean),
      content: String(content ?? ''),
    };
    this.files.set(clean, entry);
    this.lastCompileOk = null;
    return { ok: true, entry };
  }

  editFile(
    rawPath: string,
    target: string,
    replacement: string
  ): { ok: true; entry: WorkspaceFileEntry; replacements: number } | { ok: false; error: string } {
    const existing = this.getFile(rawPath);
    if (!existing) {
      return {
        ok: false,
        error: `File "${rawPath}" does not exist in workspace. Call list_files or write_file first.`,
      };
    }
    if (!target) {
      return { ok: false, error: 'edit_file requires a non-empty target string.' };
    }
    if (!existing.content.includes(target)) {
      return {
        ok: false,
        error: `Target text was not found in ${existing.path}. Call read_file to inspect exact lines before editing.`,
      };
    }
    const count = existing.content.split(target).length - 1;
    const updatedContent = existing.content.split(target).join(replacement);
    const updated: WorkspaceFileEntry = {
      ...existing,
      content: updatedContent,
    };
    this.files.set(existing.path, updated);
    this.lastCompileOk = null;
    return { ok: true, entry: updated, replacements: count };
  }

  deleteFile(rawPath: string): boolean {
    const clean = sanitizeWorkspaceFilePath(rawPath);
    if (!clean) return false;
    const deleted = this.files.delete(clean);
    if (deleted) this.lastCompileOk = null;
    return deleted;
  }

  toArtifactProjectFiles(): ArtifactProjectFile[] {
    return this.listFiles().map((f) => ({
      path: f.path,
      language: f.language,
      content: f.content,
    }));
  }
}

export function getAgentToolDefinitions(options: {
  includeWorkspaceTools: boolean;
  includeWebTools: boolean;
  includeVisualBrowser?: boolean;
}): AgentToolDefinition[] {
  const tools: AgentToolDefinition[] = [];

  if (options.includeWorkspaceTools) {
    tools.push(
      {
        name: 'list_files',
        description:
          'List all files currently stored in the project workspace along with line counts and sizes.',
        parameters: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'read_file',
        description: 'Read a file from the project workspace with optional 1-based line range.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative workspace file path (e.g. app/page.tsx).' },
            startLine: { type: 'number', description: 'Optional 1-based start line.' },
            endLine: { type: 'number', description: 'Optional 1-based end line.' },
          },
          required: ['path'],
        },
      },
      {
        name: 'write_file',
        description:
          'Create or completely replace a project file (e.g. components/Navbar.tsx or app/page.tsx). Always write complete code without placeholders.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path inside the project.' },
            content: { type: 'string', description: 'Complete file contents.' },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'edit_file',
        description:
          'Make a targeted replacement inside an existing workspace file without rewriting the whole file.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Existing relative file path.' },
            target: { type: 'string', description: 'Exact existing text snippet to replace.' },
            replacement: { type: 'string', description: 'Replacement snippet.' },
          },
          required: ['path', 'target', 'replacement'],
        },
      },
      {
        name: 'delete_file',
        description: 'Remove an unneeded file from the project workspace.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path to delete.' },
          },
          required: ['path'],
        },
      },
      {
        name: 'verify_preview',
        description:
          'Compile and bundle the current workspace with esbuild to verify there are zero TypeScript, JSX, CSS, or import errors before finishing.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short app title for the preview browser tab.' },
          },
        },
      }
    );
    if (options.includeVisualBrowser) {
      tools.push(
        {
          name: 'browser_inspect',
          description:
            'Open the compiled preview app in a real headless Chromium browser to inspect desktop and mobile layouts, detect console/runtime errors, horizontal overflow, blank screens, broken images, and view real screenshots.',
          parameters: {
            type: 'object',
            properties: {
              route: {
                type: 'string',
                description: 'App route to inspect (default "/").',
              },
              viewport: {
                type: 'string',
                enum: ['desktop', 'mobile', 'both'],
                description: 'Viewport to capture: "desktop" (1280x800), "mobile" (390x844), or "both" (recommended after building).',
              },
            },
          },
        },
        {
          name: 'browser_interact',
          description:
            'Click buttons/tabs, fill inputs, scroll, or press keys inside the live headless Chromium preview to test interactive flows and capture an updated screenshot + console check.',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['click', 'fill', 'scroll', 'press_key', 'hover', 'select_option', 'wait_for', 'back', 'forward'],
                description: 'Interaction type to perform.',
              },
              elementIndex: {
                type: 'integer',
                description: '1-based interactive element index from browser_inspect diagnostics (e.g. 1, 2, 3). Preferred when selector is unknown.',
              },
              selector: {
                type: 'string',
                description: 'CSS or Playwright selector (e.g., button:has-text("Save"), #email). Optional if elementIndex is provided.',
              },
              text: {
                type: 'string',
                description: 'Text to type when action is "fill".',
              },
              key: {
                type: 'string',
                description: 'Key name when action is "press_key" (e.g., "Enter", "Escape").',
              },
              route: {
                type: 'string',
                description: 'Optional route path (default "/").',
              },
              viewport: {
                type: 'string',
                enum: ['desktop', 'mobile'],
                description: 'Viewport size (default "desktop").',
              },
            },
            required: ['action'],
          },
        }
      );
    }
  }

  if (options.includeWebTools) {
    tools.push(
      {
        name: 'web_search',
        description:
          'Search the live public web for up-to-date information, documentation, packages, pricing, or facts. Returns ranked results with URLs.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Concise search query.' },
            maxResults: { type: 'number', description: 'Max results to return (1-8, default 5).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'fetch_url',
        description:
          'Fetch and read readable text content from a specific public HTTPS URL (documentation, articles, APIs).',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Public https:// URL to read.' },
          },
          required: ['url'],
        },
      }
    );
  }

  tools.push({
    name: 'run_code',
    description:
      'Execute Python or JavaScript code in an isolated sandbox to compute exact math, analyze data, verify algorithms, or generate charts/files.',
    parameters: {
      type: 'object',
      properties: {
        language: {
          type: 'string',
          enum: ['python', 'javascript'],
          description: 'Runtime language ("python" or "javascript").',
        },
        code: { type: 'string', description: 'Source code to execute.' },
      },
      required: ['language', 'code'],
    },
  });

  return tools;
}

function stripHtmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = (titleMatch?.[1] || '')
    .replace(/\s+/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return { title, text: cleaned.slice(0, 12000) };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function extractDuckDuckGoUrl(rawHref: string): string {
  const clean = decodeHtmlEntities(rawHref).trim();
  if (clean.includes('uddg=')) {
    try {
      const full = clean.startsWith('//') ? `https:${clean}` : clean.startsWith('/') ? `https://html.duckduckgo.com${clean}` : clean;
      const u = new URL(full);
      const target = u.searchParams.get('uddg');
      if (target) return target;
    } catch {
      // Fallback below
    }
  }
  return clean.startsWith('//') ? `https:${clean}` : clean;
}

export async function runLiveWebSearch(
  query: string,
  maxResults = 5,
  signal?: AbortSignal
): Promise<{
  source: string;
  results: Array<{ title: string; url: string; snippet: string }>;
}> {
  const cleanQuery = query.trim();
  const limit = Math.max(1, Math.min(8, Math.floor(maxResults || 5)));

  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey && tavilyKey.length > 6 && !tavilyKey.startsWith('MY_')) {
    try {
      const resp = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: tavilyKey,
          query: cleanQuery,
          max_results: limit,
          search_depth: 'basic',
        }),
        signal: signal ?? AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        const items = (data.results || []).slice(0, limit).map((r) => ({
          title: String(r.title || 'Result'),
          url: String(r.url || ''),
          snippet: String(r.content || '').slice(0, 320),
        }));
        if (items.length > 0) {
          return { source: 'tavily', results: items };
        }
      }
    } catch {
      // Fall back to public search providers below
    }
  }

  // Primary zero-key public search via DuckDuckGo HTML endpoint (with concise query retry)
  const ddgQueries = [cleanQuery];
  const conciseQuery = cleanQuery
    .replace(/[?!.,;:'"()[\]{}]/g, ' ')
    .replace(/\b(?:please|tell|me|what|is|the|how|can|you|bolo|ajker|latest)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (conciseQuery && conciseQuery.toLowerCase() !== cleanQuery.toLowerCase() && conciseQuery.split(' ').length >= 2) {
    ddgQueries.push(conciseQuery);
  }

  for (const ddgQuery of ddgQueries) {
    try {
      const resp = await fetch(
        `https://html.duckduckgo.com/html/?q=${encodeURIComponent(ddgQuery)}`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html',
          },
          signal: signal ?? AbortSignal.timeout(9000),
        }
      );
      if (resp.ok) {
        const html = await resp.text();
        const results: Array<{ title: string; url: string; snippet: string }> = [];
        const titleRe =
          /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const snippetRe =
          /<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;

        const snippets: string[] = [];
        let sMatch: RegExpExecArray | null;
        while ((sMatch = snippetRe.exec(html)) !== null) {
          snippets.push(decodeHtmlEntities(sMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
        }

        let tMatch: RegExpExecArray | null;
        let idx = 0;
        while ((tMatch = titleRe.exec(html)) !== null && results.length < limit) {
          const href = extractDuckDuckGoUrl(tMatch[1]);
          const title = decodeHtmlEntities(tMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
          const snippet = snippets[idx] || '';
          idx += 1;
          if (title && /^https?:\/\//i.test(href)) {
            results.push({ title, url: href, snippet: snippet.slice(0, 320) });
          }
        }

        if (results.length > 0) {
          return { source: 'duckduckgo', results };
        }
      }
    } catch {
      // Try next query / fallback search providers
    }
  }

  // Secondary zero-key fallback: DuckDuckGo Instant Answer JSON API
  try {
    const iaUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(conciseQuery || cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
    const resp = await fetch(iaUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'SostaAI-Agent/1.0' },
      signal: signal ?? AbortSignal.timeout(7000),
    });
    if (resp.ok) {
      const ia = (await resp.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      const items: Array<{ title: string; url: string; snippet: string }> = [];
      if (ia.AbstractText && ia.AbstractURL) {
        items.push({
          title: ia.Heading || cleanQuery,
          url: ia.AbstractURL,
          snippet: ia.AbstractText.slice(0, 320),
        });
      }
      for (const topic of ia.RelatedTopics || []) {
        if (items.length >= limit) break;
        if (topic.Text && topic.FirstURL) {
          items.push({
            title: topic.Text.split(' - ')[0].slice(0, 90) || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text.slice(0, 320),
          });
        }
      }
      if (items.length > 0) {
        return { source: 'duckduckgo-instant', results: items };
      }
    }
  } catch {
    // Fall back to Wikipedia opensearch
  }

  // Fallback: Wikipedia API
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(cleanQuery)}&limit=${limit}&namespace=0&format=json`;
    const resp = await fetch(wikiUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'SostaAI-Agent/1.0' },
      signal: signal ?? AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as [string, string[], string[], string[]];
      const titles = data[1] || [];
      const descs = data[2] || [];
      const urls = data[3] || [];
      const items = titles
        .map((t, i) => ({
          title: t,
          url: urls[i] || '',
          snippet: descs[i] || 'Wikipedia reference entry.',
        }))
        .filter((x) => x.title && x.url);
      if (items.length > 0) {
        return { source: 'wikipedia', results: items };
      }
    }
  } catch {
    // Ignore fallback error
  }

  return { source: 'none', results: [] };
}

function isPrivateOrReservedAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!normalized) return true;
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('ff')
    );
  }
  return true;
}

async function verifyPublicHostnameDns(rawUrl: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return { ok: false, error: 'Invalid target hostname.' };
    if (net.isIP(host)) {
      return isPrivateOrReservedAddress(host)
        ? { ok: false, error: 'Blocked private or reserved IP address.' }
        : { ok: true };
    }
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, error: 'Unable to resolve target hostname.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedAddress(rec.address)) {
        return { ok: false, error: 'Target hostname resolves to a private or internal network address.' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Failed to verify target hostname DNS.' };
  }
}

export async function runSafeFetchUrl(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; url: string; title?: string; text?: string; error?: string }> {
  const urlCheck = isAllowedProviderBaseUrl(rawUrl);
  if (!urlCheck.valid) {
    return {
      ok: false,
      url: rawUrl,
      error: urlCheck.error || 'Only public HTTPS URLs are permitted.',
    };
  }

  try {
    let currentUrl = rawUrl.trim();
    let response: Response | null = null;
    const maxRedirects = 5;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (!isAllowedProviderBaseUrl(currentUrl).valid) {
        return {
          ok: false,
          url: rawUrl,
          error: 'Blocked redirect to non-public or non-HTTPS address.',
        };
      }
      const dnsCheck = await verifyPublicHostnameDns(currentUrl);
      if (!dnsCheck.ok) {
        return {
          ok: false,
          url: rawUrl,
          error: dnsCheck.error || 'Blocked private or internal network target.',
        };
      }
      const nextResp = await fetch(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'SostaAI-Agent/1.0 (+https://sostaai.local)',
          Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5',
        },
        redirect: 'manual',
        signal: signal ?? AbortSignal.timeout(10000),
      });

      if (nextResp.status >= 300 && nextResp.status < 400) {
        const location = nextResp.headers.get('location');
        if (!location || hop === maxRedirects) {
          return {
            ok: false,
            url: rawUrl,
            error: 'Too many redirects or missing redirect target.',
          };
        }
        try {
          currentUrl = new URL(location, currentUrl).toString();
        } catch {
          return {
            ok: false,
            url: rawUrl,
            error: 'Invalid redirect URL.',
          };
        }
        continue;
      }

      response = nextResp;
      break;
    }

    if (!response) {
      return { ok: false, url: rawUrl, error: 'Unable to fetch URL.' };
    }

    if (!response.ok) {
      return {
        ok: false,
        url: rawUrl,
        error: `HTTP ${response.status} while fetching URL.`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    const rawBody = (await response.text()).slice(0, 250_000);

    if (contentType.includes('application/json') || contentType.includes('text/plain')) {
      return {
        ok: true,
        url: response.url || rawUrl,
        title: rawUrl,
        text: rawBody.slice(0, 12000),
      };
    }

    const { title, text } = stripHtmlToReadableText(rawBody);
    return {
      ok: true,
      url: response.url || rawUrl,
      title: title || rawUrl,
      text: text || '(Page loaded but no readable text body was found.)',
    };
  } catch (err) {
    return {
      ok: false,
      url: rawUrl,
      error: err instanceof Error ? err.message : 'Failed to fetch URL.',
    };
  }
}

function inferPreviewKind(files: WorkspaceFileEntry[]): {
  kind: 'nextjs' | 'react' | 'html';
  framework: string;
  entryFilePath: string;
} {
  const hasAppPage = files.some((f) => /^(?:src\/)?app\/page\.(?:tsx|jsx|ts|js)$/i.test(f.path));
  if (hasAppPage) {
    const entry =
      files.find((f) => /^(?:src\/)?app\/page\.(?:tsx|jsx)$/i.test(f.path))?.path || 'app/page.tsx';
    return { kind: 'react', framework: 'nextjs', entryFilePath: entry };
  }
  const hasTsx = files.some((f) => /\.(tsx|jsx)$/i.test(f.path));
  if (hasTsx) {
    const entry = files.find((f) => /\.(tsx|jsx)$/i.test(f.path))?.path || files[0].path;
    return { kind: 'react', framework: 'react', entryFilePath: entry };
  }
  const entry = files.find((f) => /\.html?$/i.test(f.path))?.path || files[0]?.path || 'index.html';
  return { kind: 'html', framework: 'html', entryFilePath: entry };
}

export async function executeAgentTool(
  toolName: AgentToolName,
  args: Record<string, unknown>,
  ctx: {
    workspace: AgentWorkspaceStore;
    signal?: AbortSignal;
    includeWorkspaceTools: boolean;
    includeWebTools: boolean;
    includeVisualBrowser?: boolean;
    visualChecksUsed?: { count: number; max: number };
  }
): Promise<AgentToolExecutionResult> {
  const { workspace } = ctx;

  if (
    ['list_files', 'read_file', 'write_file', 'edit_file', 'delete_file', 'verify_preview'].includes(
      toolName
    ) &&
    !ctx.includeWorkspaceTools
  ) {
    return { ok: false, output: `Tool "${toolName}" is not enabled in this mode.` };
  }

  if (
    ['browser_inspect', 'browser_interact'].includes(toolName) &&
    (!ctx.includeWorkspaceTools || !ctx.includeVisualBrowser)
  ) {
    return {
      ok: false,
      output: `Tool "${toolName}" is not enabled for this plan or request.`,
    };
  }

  if (['web_search', 'fetch_url'].includes(toolName) && !ctx.includeWebTools) {
    return { ok: false, output: `Tool "${toolName}" is not enabled in this request.` };
  }

  switch (toolName) {
    case 'list_files': {
      const files = workspace.listFiles();
      if (files.length === 0) {
        return {
          ok: true,
          output: 'Workspace is currently empty (0 files). Use write_file to create app files.',
          detail: '0 files in workspace',
        };
      }
      const summary = files.map((f) => ({
        path: f.path,
        language: f.language,
        lines: f.content.split('\n').length,
        bytes: Buffer.byteLength(f.content, 'utf8'),
      }));
      return {
        ok: true,
        output: JSON.stringify(summary, null, 2),
        detail: `${files.length} workspace file${files.length === 1 ? '' : 's'}`,
      };
    }

    case 'read_file': {
      const filePath = String(args.path ?? '');
      const entry = workspace.getFile(filePath);
      if (!entry) {
        return {
          ok: false,
          targetPath: filePath,
          output: `File "${filePath}" not found in workspace.`,
        };
      }
      const lines = entry.content.split('\n');
      const start = Math.max(1, Number(args.startLine ?? 1) || 1);
      const end = Math.min(lines.length, Number(args.endLine ?? lines.length) || lines.length);
      const slice = lines
        .slice(start - 1, Math.min(end, start + 399))
        .map((line, i) => `${start + i}: ${line}`)
        .join('\n')
        .slice(0, 24000);
      return {
        ok: true,
        targetPath: entry.path,
        output: `File: ${entry.path} (${lines.length} lines, showing ${start}-${Math.min(end, start + 399)})\n\n${slice}`,
        detail: `Read ${entry.path} (${lines.length}L)`,
      };
    }

    case 'write_file': {
      if (args.__truncatedJson) {
        return {
          ok: false,
          output:
            'write_file failed because the JSON tool arguments were truncated mid-response. Keep each file focused and modular, or split large components into smaller files, and call write_file cleanly for one file at a time.',
        };
      }
      const filePath = String(args.path ?? '');
      const content = String(args.content ?? '');
      if (!content.trim()) {
        return {
          ok: false,
          targetPath: filePath,
          output: `write_file failed: content for "${filePath}" was empty.`,
        };
      }
      const res = workspace.setFile(filePath, content);
      if (!res.ok) {
        return { ok: false, targetPath: filePath, output: res.error };
      }
      const lines = res.entry.content.split('\n').length;
      return {
        ok: true,
        targetPath: res.entry.path,
        output: `Wrote ${res.entry.path} (${lines} lines). Remember to call verify_preview once all edits are finished.`,
        detail: `${res.entry.path} (${lines}L)`,
      };
    }

    case 'edit_file': {
      if (args.__truncatedJson) {
        return {
          ok: false,
          output:
            'edit_file arguments were truncated. Pass a smaller, exact target/replacement block.',
        };
      }
      const filePath = String(args.path ?? '');
      const target = String(args.target ?? '');
      const replacement = String(args.replacement ?? '');
      const res = workspace.editFile(filePath, target, replacement);
      if (!res.ok) {
        return { ok: false, targetPath: filePath, output: res.error };
      }
      const lines = res.entry.content.split('\n').length;
      return {
        ok: true,
        targetPath: res.entry.path,
        output: `Updated ${res.entry.path} (${res.replacements} replacement${res.replacements === 1 ? '' : 's'}, now ${lines} lines). Call verify_preview to confirm compilation.`,
        detail: `Edited ${res.entry.path}`,
      };
    }

    case 'delete_file': {
      const filePath = String(args.path ?? '');
      const ok = workspace.deleteFile(filePath);
      return ok
        ? { ok: true, targetPath: filePath, output: `Deleted ${filePath}.`, detail: `Deleted ${filePath}` }
        : { ok: false, targetPath: filePath, output: `File "${filePath}" not found.` };
    }

    case 'verify_preview': {
      const files = workspace.listFiles();
      if (files.length === 0) {
        return {
          ok: false,
          output: 'Cannot verify preview: workspace has 0 files. Write at least app/page.tsx first.',
        };
      }
      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim().slice(0, 80)
          : workspace.projectTitle;
      workspace.projectTitle = title;

      const meta = inferPreviewKind(files);
      const artifactFiles = files.map((f) => ({ path: f.path, language: f.language, content: f.content }));

      const hasRunnableEntry = files.some((f) =>
        /^(?:(?:src\/)?app\/page\.(?:tsx|jsx|ts|js)|(?:src\/)?App\.(?:tsx|jsx|ts|js)|.*\.html?)$/i.test(
          f.path
        )
      );
      if (!hasRunnableEntry) {
        workspace.lastCompileOk = false;
        workspace.lastCompileError = 'Missing runnable entrypoint app/page.tsx.';
        return {
          ok: false,
          detail: 'Missing app/page.tsx',
          output:
            'Workspace Validation Errors: Missing required runnable entrypoint `app/page.tsx` (or `index.html`). Write a complete interactive `app/page.tsx` importing your components before calling `verify_preview`.',
        };
      }

      if (meta.kind === 'react') {
        const moduleIssues = await validateWorkspaceSourceFiles(artifactFiles);
        if (moduleIssues.length > 0) {
          workspace.lastCompileOk = false;
          workspace.lastCompileError = moduleIssues.join('\n');
          return {
            ok: false,
            detail: `${moduleIssues.length} module/syntax error${moduleIssues.length === 1 ? '' : 's'} — self-fixing`,
            output: `Workspace Validation Errors:\n${moduleIssues.join('\n')}\n\nFix these exact issues with edit_file or write_file, then call verify_preview again.`,
          };
        }
      }

      const result = await buildPreviewSession({
        sessionId: workspace.lastPreviewSessionId,
        title,
        kind: meta.kind === 'react' ? 'react' : 'html',
        framework: meta.framework,
        files: artifactFiles,
        entryFilePath: meta.entryFilePath,
      });

      workspace.lastPreviewSessionId = result.sessionId;
      if (result.compileError) {
        workspace.lastCompileOk = false;
        workspace.lastCompileError = result.compileError;
        return {
          ok: false,
          detail: 'Compile error found — self-fixing',
          output: `Preview Compile Error:\n${result.compileError}\n\nFix the exact syntax, import, or JSX error above using edit_file or write_file, then call verify_preview again.`,
        };
      }

      workspace.lastCompileOk = true;
      workspace.lastCompileError = undefined;
      return {
        ok: true,
        detail: `Compiled ${files.length} files in ${result.compileTimeMs}ms (port ${result.localPort || 3100})`,
        output: JSON.stringify({
          ok: true,
          sessionId: result.sessionId,
          routes: result.routes,
          compileTimeMs: result.compileTimeMs,
        }),
      };
    }

    case 'browser_inspect':
    case 'browser_interact': {
      const tracker = ctx.visualChecksUsed;
      if (tracker && tracker.count >= tracker.max) {
        return {
          ok: false,
          detail: 'Visual check limit reached',
          output: `Visual browser check limit (${tracker.max}) reached for this turn. Summarize your verified results now.`,
        };
      }
      if (!workspace.lastPreviewSessionId || workspace.lastCompileOk !== true) {
        const verifyFirst = await executeAgentTool(
          'verify_preview',
          { title: workspace.projectTitle },
          {
            workspace,
            signal: ctx.signal,
            includeWorkspaceTools: true,
            includeWebTools: ctx.includeWebTools,
          }
        );
        if (!verifyFirst.ok || !workspace.lastPreviewSessionId) {
          return {
            ok: false,
            detail: 'Build failed before visual check',
            output: `Cannot open visual browser because verify_preview failed:\n${verifyFirst.output}`,
          };
        }
      }

      if (tracker) tracker.count += 1;

      if (toolName === 'browser_inspect') {
        const route = typeof args.route === 'string' && args.route.trim() ? args.route.trim() : '/';
        const rawVp = typeof args.viewport === 'string' ? args.viewport.toLowerCase() : 'both';
        const viewport: VisualViewportMode =
          rawVp === 'desktop' || rawVp === 'mobile' || rawVp === 'both' ? rawVp : 'both';

        const res = await inspectPreviewSession({
          sessionId: workspace.lastPreviewSessionId,
          route,
          viewport,
          signal: ctx.signal,
        });
        return {
          ok: res.ok,
          output: res.summary,
          detail: res.detail,
          targetPath: route,
          images: res.screenshots.map((s) => ({
            mimeType: s.mimeType,
            dataBase64: s.dataBase64,
            label: s.label,
          })),
        };
      }

      const rawAction = typeof args.action === 'string' ? args.action.toLowerCase() : 'click';
      const allowedActions: VisualInteractAction[] = [
        'click',
        'fill',
        'scroll',
        'press_key',
        'hover',
        'select_option',
        'wait_for',
        'back',
        'forward',
      ];
      const action: VisualInteractAction = allowedActions.includes(rawAction as VisualInteractAction)
        ? (rawAction as VisualInteractAction)
        : 'click';
      const route = typeof args.route === 'string' && args.route.trim() ? args.route.trim() : undefined;
      const rawVp = typeof args.viewport === 'string' ? args.viewport.toLowerCase() : 'desktop';
      const viewport = rawVp === 'mobile' ? 'mobile' : 'desktop';

      const res = await interactWithPreviewSession({
        sessionId: workspace.lastPreviewSessionId,
        route,
        action,
        selector: typeof args.selector === 'string' ? args.selector : undefined,
        elementIndex: typeof args.elementIndex === 'number' ? args.elementIndex : undefined,
        text: typeof args.text === 'string' ? args.text : undefined,
        key: typeof args.key === 'string' ? args.key : undefined,
        viewport,
        signal: ctx.signal,
      });
      return {
        ok: res.ok,
        output: res.summary,
        detail: res.detail,
        targetPath: typeof args.selector === 'string' ? args.selector : route,
        images: res.screenshots.map((s) => ({
          mimeType: s.mimeType,
          dataBase64: s.dataBase64,
          label: s.label,
        })),
      };
    }

    case 'web_search': {
      const query = String(args.query ?? '').trim();
      if (!query) {
        return { ok: false, output: 'web_search requires a non-empty query.' };
      }
      const maxResults = Number(args.maxResults ?? 5) || 5;
      const res = await runLiveWebSearch(query, maxResults, ctx.signal);
      if (res.results.length === 0) {
        return {
          ok: true,
          detail: `No live matches for "${query}"`,
          output: `No search results returned for "${query}". Answer carefully using verified knowledge or try a simpler query.`,
        };
      }
      return {
        ok: true,
        detail: `${res.results.length} results via ${res.source}`,
        output: JSON.stringify(res, null, 2),
      };
    }

    case 'fetch_url': {
      const url = String(args.url ?? '').trim();
      if (!url) {
        return { ok: false, output: 'fetch_url requires a valid https:// URL.' };
      }
      const res = await runSafeFetchUrl(url, ctx.signal);
      if (!res.ok) {
        return { ok: false, targetPath: url, output: res.error || 'Failed to read URL.' };
      }
      return {
        ok: true,
        targetPath: res.url,
        detail: `Read ${res.title || res.url}`,
        output: `Title: ${res.title}\nURL: ${res.url}\n\n${res.text}`,
      };
    }

    case 'run_code': {
      if (process.env.ENABLE_HOST_CODE_EXECUTION !== 'true') {
        return {
          ok: false,
          output:
            'Server-side code execution is currently disabled until an isolated sandbox runner is enabled.',
        };
      }
      const language = String(args.language ?? 'python').toLowerCase() === 'javascript' ? 'javascript' : 'python';
      const code = String(args.code ?? '');
      if (!code.trim()) {
        return { ok: false, output: 'run_code requires non-empty code.' };
      }
      const res = await executeSandboxedCode({
        userId: 'sandbox-agent',
        conversationId: null,
        language,
        code,
      });
      const images: ToolImageAttachment[] = res.artifacts
        .filter((a) => a.mimeType.startsWith('image/') && !a.mimeType.includes('svg'))
        .map((a) => ({ mimeType: a.mimeType, dataBase64: a.dataBase64, label: a.name }));
      return {
        ok: res.exitCode === 0,
        detail: `${language} exited ${res.exitCode} in ${res.durationMs}ms`,
        output: JSON.stringify(
          {
            exitCode: res.exitCode,
            durationMs: res.durationMs,
            stdout: res.stdout,
            stderr: res.stderr,
            artifacts: res.artifacts.map((a) => a.name),
          },
          null,
          2
        ),
        images: images.length > 0 ? images : undefined,
      };
    }

    default:
      return { ok: false, output: `Unknown tool "${toolName}".` };
  }
}
