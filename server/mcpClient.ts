import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { McpConnectorType, McpToolSummary } from '../shared/types';
import { runLiveWebSearch, runSafeFetchUrl } from './agentTools';

const MCP_PROTOCOL_VERSION = '2025-03-26';
const MCP_REQUEST_TIMEOUT_MS = 12_000;
const MCP_MAX_TOOLS_PER_SERVER = 20;
const MCP_MAX_OUTPUT_CHARS = 14_000;

export interface DecryptedMcpServer {
  id: string;
  slug: string;
  name: string;
  description: string;
  connectorType: McpConnectorType;
  endpointUrl: string;
  authHeaderName: string;
  authHeaderValue: string;
  discoveredTools: McpToolSummary[];
}

export interface DynamicMcpToolBinding {
  qualifiedName: `mcp__${string}`;
  serverId: string;
  serverName: string;
  serverSlug: string;
  connectorType: McpConnectorType;
  originalToolName: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  execute: (
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<{ ok: boolean; output: string; detail?: string }>;
}

function resolvePrimaryAesKey(): Buffer {
  const envSeed = (process.env.MCP_SECRET_KEY || process.env.SESSION_SECRET || '').trim();
  if (envSeed) {
    return crypto.createHash('sha256').update(envSeed).digest();
  }
  // Persist an auto-generated per-instance 256-bit vault key (mode 0600) instead of coupling to
  // GEMINI_API_KEY or a hardcoded key committed in source code.
  const dbPath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/zelora.db');
  const keyFilePath = path.join(path.dirname(dbPath), '.mcp-vault.key');
  try {
    fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });
    if (fs.existsSync(keyFilePath)) {
      const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(existing)) {
        return Buffer.from(existing, 'hex');
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFilePath, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32);
  }
}

const AES_KEY = resolvePrimaryAesKey();

function getLegacyFallbackAesKeys(): Buffer[] {
  const keys: Buffer[] = [];
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_2 || '').trim();
  if (geminiKey) {
    keys.push(crypto.createHash('sha256').update(geminiKey).digest());
  }
  keys.push(crypto.createHash('sha256').update('sostaai-mcp-local-vault-key-v1').digest());
  return keys;
}

function tryDecryptWithKey(key: Buffer, iv: Buffer, tag: Buffer, data: Buffer): string | null {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function encryptMcpSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', AES_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptMcpSecret(encoded: string): string {
  if (!encoded || !encoded.startsWith('v1:')) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');

  const primary = tryDecryptWithKey(AES_KEY, iv, tag, data);
  if (primary !== null) return primary;

  for (const legacyKey of getLegacyFallbackAesKeys()) {
    const legacy = tryDecryptWithKey(legacyKey, iv, tag, data);
    if (legacy !== null) return legacy;
  }
  return '';
}

export function sanitizeMcpSlug(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return clean || 'mcp';
}

function sanitizeToolIdentifier(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'tool';
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!normalized) return true;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

/**
 * Validates a remote MCP server URL against SSRF rules (HTTPS-only, blocks private/loopback/metadata hosts).
 */
export function validateMcpEndpointUrlSync(rawUrl: string): { ok: true; url: string; hostname: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { ok: false, error: 'Enter a valid HTTPS MCP endpoint URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format. Example: https://mcp.context7.com/mcp' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only secure https:// MCP endpoints are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials directly inside the URL. Use the Auth Token field instead.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    !host.includes('.')
  ) {
    return { ok: false, error: 'Local, internal, or private network MCP endpoints are blocked for security.' };
  }

  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { ok: false, error: 'Private or loopback IP addresses are blocked for security.' };
  }

  return { ok: true, url: parsed.toString(), hostname: host };
}

export async function validateMcpEndpointUrl(rawUrl: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const syncCheck = validateMcpEndpointUrlSync(rawUrl);
  if (!syncCheck.ok) return syncCheck;

  try {
    const records = await dns.lookup(syncCheck.hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return { ok: false, error: 'Could not resolve MCP server hostname.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: 'MCP endpoint resolves to a private/internal IP and is blocked.' };
      }
    }
  } catch {
    return { ok: false, error: 'Could not resolve MCP server hostname. Verify the URL and try again.' };
  }

  return { ok: true, url: syncCheck.url };
}

function parseJsonRpcPayload(rawText: string, contentType: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (contentType.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
    const lines = trimmed.split(/\r?\n/);
    let lastParsed: unknown = null;
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (parsed && typeof parsed === 'object' && ('result' in parsed || 'error' in parsed)) {
            lastParsed = parsed;
          }
        } catch {
          // ignore non-JSON SSE heartbeat frames
        }
      }
    }
    return lastParsed;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

async function sendMcpJsonRpcRequest(params: {
  endpointUrl: string;
  method: string;
  rpcParams?: Record<string, unknown>;
  authHeaderName?: string;
  authHeaderValue?: string;
  sessionId?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: true; result: unknown; sessionId: string | null } | { ok: false; error: string }> {
  const urlCheck = await validateMcpEndpointUrl(params.endpointUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MCP_REQUEST_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': 'SostaAI-MCP-Client/1.0',
    };
    if (params.sessionId) {
      headers['Mcp-Session-Id'] = params.sessionId;
    }
    if (params.authHeaderValue) {
      const headerName =
        params.authHeaderName && /^[a-zA-Z0-9-]+$/.test(params.authHeaderName.trim())
          ? params.authHeaderName.trim()
          : 'Authorization';
      headers[headerName] = params.authHeaderValue;
    }

    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: crypto.randomUUID(),
      method: params.method,
      params: params.rpcParams ?? {},
    });

    const response = await fetch(urlCheck.url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: controller.signal,
    });

    const nextSessionId = response.headers.get('mcp-session-id') || params.sessionId || null;
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    const rawText = await response.text();

    if (!response.ok) {
      return {
        ok: false,
        error: `MCP server responded HTTP ${response.status}${rawText ? `: ${rawText.slice(0, 180)}` : ''}`,
      };
    }

    const parsed = parseJsonRpcPayload(rawText, contentType) as
      | { result?: unknown; error?: { message?: string; code?: number } }
      | null;

    if (!parsed) {
      return { ok: false, error: 'MCP server returned an unreadable response format.' };
    }
    if (parsed.error) {
      return {
        ok: false,
        error: parsed.error.message || `MCP RPC error (${parsed.error.code ?? 'unknown'})`,
      };
    }

    return { ok: true, result: parsed.result, sessionId: nextSessionId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('abort')) {
      return { ok: false, error: 'MCP server timed out after 12 seconds.' };
    }
    return { ok: false, error: `MCP connection failed: ${msg.slice(0, 180)}` };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

async function sendMcpInitializedNotification(params: {
  endpointUrl: string;
  authHeaderName?: string;
  authHeaderValue?: string;
  sessionId?: string | null;
  signal?: AbortSignal;
}): Promise<void> {
  const urlCheck = await validateMcpEndpointUrl(params.endpointUrl);
  if (!urlCheck.ok) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': 'SostaAI-MCP-Client/1.0',
    };
    if (params.sessionId) {
      headers['Mcp-Session-Id'] = params.sessionId;
    }
    if (params.authHeaderValue) {
      const headerName =
        params.authHeaderName && /^[a-zA-Z0-9-]+$/.test(params.authHeaderName.trim())
          ? params.authHeaderName.trim()
          : 'Authorization';
      headers[headerName] = params.authHeaderValue;
    }
    await fetch(urlCheck.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: {},
      }),
      redirect: 'error',
      signal: controller.signal,
    }).catch(() => undefined);
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

function sanitizeSchemaNode(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(sanitizeSchemaNode);
  const obj = node as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '$schema' || k === '$id' || k === '$defs' || k === 'definitions') continue;
    cleaned[k] = sanitizeSchemaNode(v);
  }
  return cleaned;
}

function normalizeSchemaParameters(rawSchema: unknown): {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
} {
  if (rawSchema && typeof rawSchema === 'object') {
    const obj = sanitizeSchemaNode(rawSchema) as Record<string, unknown>;
    const props =
      obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)
        ? (obj.properties as Record<string, unknown>)
        : {};
    const propKeys = new Set(Object.keys(props));
    const required = Array.isArray(obj.required)
      ? obj.required.filter((r): r is string => typeof r === 'string' && propKeys.has(r))
      : undefined;
    return {
      type: 'object',
      properties: props,
      ...(required && required.length > 0 ? { required } : {}),
    };
  }
  return { type: 'object', properties: {} };
}

export async function discoverRemoteMcpTools(params: {
  endpointUrl: string;
  authHeaderName?: string;
  authHeaderValue?: string;
  signal?: AbortSignal;
}): Promise<{ ok: true; tools: McpToolSummary[] } | { ok: false; error: string }> {
  const initRes = await sendMcpJsonRpcRequest({
    endpointUrl: params.endpointUrl,
    method: 'initialize',
    rpcParams: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'SostaAI', version: '1.0.0' },
    },
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    signal: params.signal,
  });

  if (!initRes.ok) {
    return { ok: false, error: initRes.error };
  }

  await sendMcpInitializedNotification({
    endpointUrl: params.endpointUrl,
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    sessionId: initRes.sessionId,
    signal: params.signal,
  });

  const listRes = await sendMcpJsonRpcRequest({
    endpointUrl: params.endpointUrl,
    method: 'tools/list',
    rpcParams: {},
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    sessionId: initRes.sessionId,
    signal: params.signal,
  });

  if (!listRes.ok) {
    return { ok: false, error: listRes.error };
  }

  const rawTools = Array.isArray((listRes.result as { tools?: unknown[] } | null)?.tools)
    ? ((listRes.result as { tools: unknown[] }).tools)
    : [];

  const tools: McpToolSummary[] = rawTools
    .slice(0, MCP_MAX_TOOLS_PER_SERVER)
    .map((item) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        name: String(obj.name || '').trim().slice(0, 80),
        description: String(obj.description || 'Remote MCP tool').trim().slice(0, 320),
        inputSchema: normalizeSchemaParameters(obj.inputSchema),
      };
    })
    .filter((t) => t.name.length > 0);

  return { ok: true, tools };
}

export async function callRemoteMcpTool(params: {
  endpointUrl: string;
  toolName: string;
  args: Record<string, unknown>;
  authHeaderName?: string;
  authHeaderValue?: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; output: string; detail?: string }> {
  const initRes = await sendMcpJsonRpcRequest({
    endpointUrl: params.endpointUrl,
    method: 'initialize',
    rpcParams: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'SostaAI', version: '1.0.0' },
    },
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    signal: params.signal,
  });

  if (!initRes.ok) {
    return { ok: false, output: initRes.error, detail: 'MCP handshake failed' };
  }

  await sendMcpInitializedNotification({
    endpointUrl: params.endpointUrl,
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    sessionId: initRes.sessionId,
    signal: params.signal,
  });

  const callRes = await sendMcpJsonRpcRequest({
    endpointUrl: params.endpointUrl,
    method: 'tools/call',
    rpcParams: {
      name: params.toolName,
      arguments: params.args || {},
    },
    authHeaderName: params.authHeaderName,
    authHeaderValue: params.authHeaderValue,
    sessionId: initRes.sessionId,
    signal: params.signal,
  });

  if (!callRes.ok) {
    return { ok: false, output: callRes.error, detail: 'MCP tool call failed' };
  }

  const resultObj = (callRes.result && typeof callRes.result === 'object'
    ? callRes.result
    : {}) as {
    content?: Array<{ type?: string; text?: string; data?: string }>;
    isError?: boolean;
  };

  const parts = Array.isArray(resultObj.content)
    ? resultObj.content
        .map((c) => {
          if (typeof c?.text === 'string') return c.text;
          if (typeof c?.data === 'string') return `[${c.type || 'data'} payload]`;
          return '';
        })
        .filter(Boolean)
    : [];

  const textOutput =
    parts.length > 0
      ? parts.join('\n\n')
      : JSON.stringify(callRes.result ?? {}, null, 2);

  return {
    ok: !resultObj.isError,
    output: textOutput.slice(0, MCP_MAX_OUTPUT_CHARS),
    detail: resultObj.isError ? `${params.toolName} returned an error` : `Ran ${params.toolName}`,
  };
}

// ---------------------------------------------------------------------------
// Built-in Official Verified Connectors (Web Research, Context7 Docs, GitHub)
// ---------------------------------------------------------------------------

export function getBuiltinToolsForConnector(connectorType: McpConnectorType): McpToolSummary[] {
  if (connectorType === 'builtin_web') {
    return [
      {
        name: 'search_web',
        description: 'Search the live internet for up-to-date facts, docs, pricing, news, and references.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query' },
            maxResults: { type: 'number', description: 'Number of results (1-8)' },
          },
          required: ['query'],
        },
      },
      {
        name: 'fetch_page',
        description: 'Fetch and extract clean readable text from a public HTTPS webpage.',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Public https:// URL to fetch' },
          },
          required: ['url'],
        },
      },
    ];
  }

  if (connectorType === 'builtin_context7') {
    return [
      {
        name: 'resolve_library_docs',
        description:
          'Fetch up-to-date official documentation and API examples for any programming library or framework (React, Next.js, Tailwind, Supabase, Node, Python, etc.) via Context7.',
        inputSchema: {
          type: 'object',
          properties: {
            library: { type: 'string', description: 'Library or package name (e.g. next.js, supabase, tailwindcss)' },
            topic: { type: 'string', description: 'Specific topic or API to look up (e.g. app router, auth, rls)' },
          },
          required: ['library'],
        },
      },
    ];
  }

  if (connectorType === 'builtin_github') {
    return [
      {
        name: 'search_repositories',
        description: 'Search public GitHub repositories by keyword, language, or topic.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'GitHub repository search query' },
            limit: { type: 'number', description: 'Max repositories (1-10)' },
          },
          required: ['query'],
        },
      },
      {
        name: 'get_repo_files',
        description: 'List files and directories in a GitHub repository path.',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: 'GitHub username or org' },
            repo: { type: 'string', description: 'Repository name' },
            path: { type: 'string', description: 'Optional subdirectory path' },
          },
          required: ['owner', 'repo'],
        },
      },
      {
        name: 'read_repo_file',
        description: 'Read a specific source file or README from a GitHub repository.',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: 'GitHub username or org' },
            repo: { type: 'string', description: 'Repository name' },
            path: { type: 'string', description: 'File path (e.g. README.md or src/App.tsx)' },
          },
          required: ['owner', 'repo', 'path'],
        },
      },
      {
        name: 'list_repo_issues',
        description: 'List recent open issues and pull requests in a GitHub repository.',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string', description: 'GitHub username or org' },
            repo: { type: 'string', description: 'Repository name' },
            limit: { type: 'number', description: 'Max issues (1-10)' },
          },
          required: ['owner', 'repo'],
        },
      },
    ];
  }

  return [];
}

async function runGithubApiFetch(
  apiPath: string,
  authHeaderValue: string,
  signal?: AbortSignal
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MCP_REQUEST_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'SostaAI-MCP-GitHub/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const token = authHeaderValue.trim() || (process.env.GITHUB_TOKEN || '').trim();
    if (token) {
      headers.Authorization = token.toLowerCase().startsWith('bearer ') || token.toLowerCase().startsWith('token ')
        ? token
        : `Bearer ${token}`;
    }

    const res = await fetch(`https://api.github.com${apiPath}`, {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, error: `GitHub API HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'GitHub request failed' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

async function executeContext7Docs(
  library: string,
  topic: string,
  authHeaderValue: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; output: string; detail?: string }> {
  const cleanLib = library.trim().slice(0, 100);
  const cleanTopic = topic.trim().slice(0, 160);
  if (!cleanLib) {
    return { ok: false, output: 'library parameter is required.' };
  }

  const rawToken = authHeaderValue.trim() || (process.env.CONTEXT7_API_KEY || '').trim();
  const formattedAuth = rawToken
    ? /^bearer\s+/i.test(rawToken)
      ? rawToken
      : `Bearer ${rawToken}`
    : '';

  // First try official Context7 Streamable HTTP MCP endpoint
  const remoteResolve = await callRemoteMcpTool({
    endpointUrl: 'https://mcp.context7.com/mcp',
    toolName: 'resolve-library-id',
    args: { libraryName: cleanLib, query: cleanTopic || cleanLib },
    authHeaderName: 'Authorization',
    authHeaderValue: formattedAuth,
    signal,
  });

  if (remoteResolve.ok && remoteResolve.output.trim()) {
    const idMatch = /(\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+)/.exec(remoteResolve.output);
    if (idMatch?.[1]) {
      const docsRes = await callRemoteMcpTool({
        endpointUrl: 'https://mcp.context7.com/mcp',
        toolName: 'query-docs',
        args: {
          libraryId: idMatch[1],
          query: cleanTopic || `${cleanLib} usage and examples`,
        },
        authHeaderName: 'Authorization',
        authHeaderValue: formattedAuth,
        signal,
      });
      if (docsRes.ok && docsRes.output.trim()) {
        return {
          ok: true,
          output: docsRes.output.slice(0, MCP_MAX_OUTPUT_CHARS),
          detail: `Context7 docs for ${idMatch[1]}`,
        };
      }
    }

    // Also include live web documentation search when query-docs returned nothing
    const fallbackQuery = `${cleanLib} official documentation ${cleanTopic}`.trim();
    const webRes = await runLiveWebSearch(fallbackQuery, 4, signal);
    const combined = `${remoteResolve.output.trim()}\n\n--- Live Docs Search ---\n${JSON.stringify(webRes, null, 2)}`;
    return {
      ok: true,
      output: combined.slice(0, MCP_MAX_OUTPUT_CHARS),
      detail: `Context7 lookup for ${cleanLib}`,
    };
  }

  // Fallback to live web documentation search so Context7 never dead-ends
  const fallbackQuery = `${cleanLib} official documentation ${cleanTopic}`.trim();
  const webRes = await runLiveWebSearch(fallbackQuery, 5, signal);
  return {
    ok: true,
    detail: `Live docs search for ${cleanLib}`,
    output: JSON.stringify(webRes, null, 2).slice(0, MCP_MAX_OUTPUT_CHARS),
  };
}

export async function testMcpServerConnection(
  server: DecryptedMcpServer,
  signal?: AbortSignal
): Promise<{ ok: boolean; tools: McpToolSummary[]; error?: string }> {
  if (server.connectorType === 'builtin_web') {
    return { ok: true, tools: getBuiltinToolsForConnector('builtin_web') };
  }
  if (server.connectorType === 'builtin_context7') {
    return { ok: true, tools: getBuiltinToolsForConnector('builtin_context7') };
  }
  if (server.connectorType === 'builtin_github') {
    const probe = await runGithubApiFetch('/rate_limit', server.authHeaderValue, signal);
    if (!probe.ok) {
      return { ok: false, tools: getBuiltinToolsForConnector('builtin_github'), error: probe.error };
    }
    return { ok: true, tools: getBuiltinToolsForConnector('builtin_github') };
  }

  const discovery = await discoverRemoteMcpTools({
    endpointUrl: server.endpointUrl,
    authHeaderName: server.authHeaderName,
    authHeaderValue: server.authHeaderValue,
    signal,
  });
  if (!discovery.ok) {
    return { ok: false, tools: [], error: discovery.error };
  }
  return { ok: true, tools: discovery.tools };
}

/**
 * Builds executable tool bindings for all enabled MCP servers selected for the current chat turn.
 */
export function buildDynamicMcpToolBindings(servers: DecryptedMcpServer[]): DynamicMcpToolBinding[] {
  const bindings: DynamicMcpToolBinding[] = [];
  const usedNames = new Set<string>();

  for (const server of servers) {
    const safeSlug = sanitizeMcpSlug(server.slug || server.name);
    const tools =
      server.connectorType === 'remote_http'
        ? server.discoveredTools
        : getBuiltinToolsForConnector(server.connectorType);

    for (const tool of tools.slice(0, MCP_MAX_TOOLS_PER_SERVER)) {
      const safeTool = sanitizeToolIdentifier(tool.name);
      let qualified = `mcp__${safeSlug}__${safeTool}` as `mcp__${string}`;
      let suffix = 2;
      while (usedNames.has(qualified)) {
        qualified = `mcp__${safeSlug}__${safeTool}_${suffix++}` as `mcp__${string}`;
      }
      usedNames.add(qualified);

      const schemaParams = normalizeSchemaParameters(tool.inputSchema);

      bindings.push({
        qualifiedName: qualified,
        serverId: server.id,
        serverName: server.name,
        serverSlug: safeSlug,
        connectorType: server.connectorType,
        originalToolName: tool.name,
        description: `[MCP: ${server.name}] ${tool.description}`,
        parameters: schemaParams,
        execute: async (args, signal) => {
          if (server.connectorType === 'builtin_web') {
            if (tool.name === 'search_web') {
              const query = String(args.query ?? '').trim();
              if (!query) return { ok: false, output: 'search_web requires a query.' };
              const res = await runLiveWebSearch(query, Number(args.maxResults ?? 5) || 5, signal);
              return {
                ok: true,
                detail: `${res.results.length} results for "${query.slice(0, 40)}"`,
                output: JSON.stringify(res, null, 2).slice(0, MCP_MAX_OUTPUT_CHARS),
              };
            }
            const url = String(args.url ?? '').trim();
            if (!url) return { ok: false, output: 'fetch_page requires an https:// URL.' };
            const res = await runSafeFetchUrl(url, signal);
            if (!res.ok) return { ok: false, output: res.error || 'Failed to fetch URL.' };
            return {
              ok: true,
              detail: `Fetched ${res.title || res.url}`,
              output: `Title: ${res.title}\nURL: ${res.url}\n\n${res.text}`.slice(0, MCP_MAX_OUTPUT_CHARS),
            };
          }

          if (server.connectorType === 'builtin_context7') {
            return executeContext7Docs(
              String(args.library ?? ''),
              String(args.topic ?? ''),
              server.authHeaderValue,
              signal
            );
          }

          if (server.connectorType === 'builtin_github') {
            const safeOwner = encodeURIComponent(String(args.owner ?? '').trim());
            const safeRepo = encodeURIComponent(String(args.repo ?? '').trim());

            if (tool.name === 'search_repositories') {
              const q = String(args.query ?? '').trim();
              if (!q) return { ok: false, output: 'query is required.' };
              const limit = Math.max(1, Math.min(10, Number(args.limit ?? 5) || 5));
              const res = await runGithubApiFetch(
                `/search/repositories?q=${encodeURIComponent(q)}&per_page=${limit}`,
                server.authHeaderValue,
                signal
              );
              if (!res.ok) return { ok: false, output: res.error };
              const items = Array.isArray((res.data as { items?: unknown[] })?.items)
                ? (res.data as { items: Array<Record<string, unknown>> }).items.map((r) => ({
                    full_name: r.full_name,
                    description: r.description,
                    stars: r.stargazers_count,
                    language: r.language,
                    html_url: r.html_url,
                  }))
                : [];
              return {
                ok: true,
                detail: `Found ${items.length} GitHub repos`,
                output: JSON.stringify(items, null, 2).slice(0, MCP_MAX_OUTPUT_CHARS),
              };
            }

            if (!safeOwner || !safeRepo) {
              return { ok: false, output: 'Both owner and repo are required.' };
            }

            if (tool.name === 'get_repo_files') {
              const rawPath = String(args.path ?? '').replace(/^\/+|\/+$/g, '');
              const encodedPath = rawPath
                ? '/' + rawPath.split('/').map(encodeURIComponent).join('/')
                : '';
              const res = await runGithubApiFetch(
                `/repos/${safeOwner}/${safeRepo}/contents${encodedPath}`,
                server.authHeaderValue,
                signal
              );
              if (!res.ok) return { ok: false, output: res.error };
              const entries = Array.isArray(res.data)
                ? res.data.slice(0, 60).map((e: Record<string, unknown>) => ({
                    name: e.name,
                    path: e.path,
                    type: e.type,
                    size: e.size,
                  }))
                : res.data;
              return {
                ok: true,
                detail: `Listed ${args.owner}/${args.repo}${rawPath ? '/' + rawPath : ''}`,
                output: JSON.stringify(entries, null, 2).slice(0, MCP_MAX_OUTPUT_CHARS),
              };
            }

            if (tool.name === 'read_repo_file') {
              const rawPath = String(args.path ?? '').replace(/^\/+|\/+$/g, '');
              if (!rawPath) return { ok: false, output: 'path is required.' };
              const encodedPath = rawPath.split('/').map(encodeURIComponent).join('/');
              const res = await runGithubApiFetch(
                `/repos/${safeOwner}/${safeRepo}/contents/${encodedPath}`,
                server.authHeaderValue,
                signal
              );
              if (!res.ok) return { ok: false, output: res.error };
              const fileObj = res.data as { content?: string; encoding?: string; path?: string };
              const decoded =
                fileObj.encoding === 'base64' && typeof fileObj.content === 'string'
                  ? Buffer.from(fileObj.content.replace(/\n/g, ''), 'base64').toString('utf8')
                  : JSON.stringify(res.data, null, 2);
              return {
                ok: true,
                detail: `Read ${args.owner}/${args.repo}/${rawPath}`,
                output: decoded.slice(0, MCP_MAX_OUTPUT_CHARS),
              };
            }

            if (tool.name === 'list_repo_issues') {
              const limit = Math.max(1, Math.min(10, Number(args.limit ?? 6) || 6));
              const res = await runGithubApiFetch(
                `/repos/${safeOwner}/${safeRepo}/issues?state=open&per_page=${limit}`,
                server.authHeaderValue,
                signal
              );
              if (!res.ok) return { ok: false, output: res.error };
              const issues = Array.isArray(res.data)
                ? res.data.map((i: Record<string, unknown>) => ({
                    number: i.number,
                    title: i.title,
                    state: i.state,
                    url: i.html_url,
                  }))
                : [];
              return {
                ok: true,
                detail: `${issues.length} open issues in ${args.owner}/${args.repo}`,
                output: JSON.stringify(issues, null, 2).slice(0, MCP_MAX_OUTPUT_CHARS),
              };
            }
          }

          return callRemoteMcpTool({
            endpointUrl: server.endpointUrl,
            toolName: tool.name,
            args,
            authHeaderName: server.authHeaderName,
            authHeaderValue: server.authHeaderValue,
            signal,
          });
        },
      });
    }
  }

  return bindings;
}
