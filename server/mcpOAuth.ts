import crypto from 'node:crypto';
import { validateMcpEndpointUrl } from './mcpClient';

const MCP_OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_MCP_STATES = 1000;
const MAX_CACHED_DCR_CLIENTS = 200;
const OAUTH_HTTP_TIMEOUT_MS = 10_000;

export const MCP_OAUTH_STATE_COOKIE_NAME = 'sostaai_mcp_oauth_nonce';
export const MCP_OAUTH_CALLBACK_PATH = '/auth/mcp/callback';

export interface PendingMcpOAuthState {
  nonceHash: string;
  userId: string;
  name: string;
  description: string;
  endpointUrl: string;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  codeVerifier: string;
  redirectUri: string;
  resource?: string;
  expiresAt: number;
}

interface CachedDcrClient {
  clientId: string;
  clientSecret?: string;
  createdAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __sostaMcpOAuthStates?: Map<string, PendingMcpOAuthState>;
  __sostaMcpDcrClients?: Map<string, CachedDcrClient>;
};

const pendingMcpStates = (globalStore.__sostaMcpOAuthStates ??= new Map());
const cachedDcrClients = (globalStore.__sostaMcpDcrClients ??= new Map());

export function getAppUrlForMcpOAuth(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getMcpOAuthRedirectUri(): string {
  return `${getAppUrlForMcpOAuth()}${MCP_OAUTH_CALLBACK_PATH}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function createMcpOAuthState(
  payload: Omit<PendingMcpOAuthState, 'nonceHash' | 'expiresAt'>
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingMcpStates.entries()) {
    if (entry.expiresAt <= now) pendingMcpStates.delete(key);
  }
  while (pendingMcpStates.size >= MAX_PENDING_MCP_STATES) {
    const oldest = pendingMcpStates.keys().next().value;
    if (!oldest) break;
    pendingMcpStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingMcpStates.set(state, {
    ...payload,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + MCP_OAUTH_STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeMcpOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): PendingMcpOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingMcpStates.get(incomingState);
  if (!entry) return null;
  pendingMcpStates.delete(incomingState); // Single-use strictly enforced
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }
  return entry;
}

async function fetchJsonSafe(
  rawUrl: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; headers?: Headers }> {
  const check = await validateMcpEndpointUrl(rawUrl);
  if (!check.ok) {
    return { ok: false, status: 0, data: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_HTTP_TIMEOUT_MS);
  try {
    const resp = await fetch(check.url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SostaAI-MCP-OAuth/1.0',
        ...(init?.headers || {}),
      },
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
    return { ok: resp.ok, status: resp.status, data: parsed, headers: resp.headers };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function parseResourceMetadataFromWwwAuth(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const match = headerVal.match(/resource_metadata\s*=\s*"([^"]+)"/i);
  return match?.[1]?.trim() || null;
}

export interface DiscoveredMcpOAuthMetadata {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
  resource?: string;
}

/**
 * Discovers MCP OAuth 2.1 authorization metadata using:
 * 1) HTTP 401 WWW-Authenticate resource_metadata probe
 * 2) RFC 9728 /.well-known/oauth-protected-resource (path-aware + root)
 * 3) RFC 8414 /.well-known/oauth-authorization-server & OIDC discovery
 */
export async function discoverMcpOAuthMetadata(
  endpointUrl: string
): Promise<{ ok: true; metadata: DiscoveredMcpOAuthMetadata } | { ok: false; reason: string }> {
  const check = await validateMcpEndpointUrl(endpointUrl);
  if (!check.ok) {
    return { ok: false, reason: check.error };
  }

  const parsedEndpoint = new URL(check.url);
  const origin = parsedEndpoint.origin;
  const trimmedPath = parsedEndpoint.pathname.replace(/\/+$/, '');

  const resourceMetadataCandidates: string[] = [];

  // Probe endpoint lightly to inspect WWW-Authenticate resource_metadata header (MCP 2025-06-18 spec)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const probeResp = await fetch(check.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'User-Agent': 'SostaAI-MCP-OAuth/1.0',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'oauth-probe',
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'SostaAI', version: '1.0.0' },
        },
      }),
      redirect: 'error',
      signal: controller.signal,
    });
    const wwwAuth = probeResp.headers.get('www-authenticate');
    const hintedUrl = parseResourceMetadataFromWwwAuth(wwwAuth);
    if (hintedUrl) resourceMetadataCandidates.push(hintedUrl);
  } catch {
    // Continue with standard well-known discovery
  } finally {
    clearTimeout(timer);
  }

  if (trimmedPath && trimmedPath !== '/') {
    resourceMetadataCandidates.push(`${origin}/.well-known/oauth-protected-resource${trimmedPath}`);
  }
  resourceMetadataCandidates.push(`${origin}/.well-known/oauth-protected-resource`);

  let authServerIssuers: string[] = [];
  let resourceId: string | undefined;
  let resourceScopes: string[] | undefined;

  for (const candidate of resourceMetadataCandidates) {
    const res = await fetchJsonSafe(candidate);
    if (res.ok && res.data) {
      if (typeof res.data.resource === 'string') {
        resourceId = res.data.resource;
      }
      if (Array.isArray(res.data.scopes_supported)) {
        resourceScopes = res.data.scopes_supported.filter((s): s is string => typeof s === 'string');
      }
      if (Array.isArray(res.data.authorization_servers)) {
        authServerIssuers = res.data.authorization_servers.filter(
          (s): s is string => typeof s === 'string' && s.startsWith('https://')
        );
      }
      if (authServerIssuers.length > 0) break;
    }
  }

  // Build authorization server metadata candidate URLs (RFC 8414 + OIDC)
  const asMetadataUrls: string[] = [];
  const issuersToTry = authServerIssuers.length > 0 ? authServerIssuers : [origin];

  for (const issuer of issuersToTry) {
    try {
      const u = new URL(issuer);
      const issOrigin = u.origin;
      const issPath = u.pathname.replace(/\/+$/, '');
      if (issPath && issPath !== '/') {
        asMetadataUrls.push(`${issOrigin}/.well-known/oauth-authorization-server${issPath}`);
        asMetadataUrls.push(`${issOrigin}/.well-known/openid-configuration${issPath}`);
        asMetadataUrls.push(`${issOrigin}${issPath}/.well-known/openid-configuration`);
      }
      asMetadataUrls.push(`${issOrigin}/.well-known/oauth-authorization-server`);
      asMetadataUrls.push(`${issOrigin}/.well-known/openid-configuration`);
    } catch {
      // Ignore malformed issuer URL
    }
  }

  const seen = new Set<string>();
  for (const metaUrl of asMetadataUrls) {
    if (seen.has(metaUrl)) continue;
    seen.add(metaUrl);
    const res = await fetchJsonSafe(metaUrl);
    if (!res.ok || !res.data) continue;

    const authEndpoint =
      typeof res.data.authorization_endpoint === 'string' ? res.data.authorization_endpoint : '';
    const tokenEndpoint =
      typeof res.data.token_endpoint === 'string' ? res.data.token_endpoint : '';
    const registrationEndpoint =
      typeof res.data.registration_endpoint === 'string'
        ? res.data.registration_endpoint
        : undefined;

    if (!authEndpoint || !tokenEndpoint) continue;

    // Validate discovered endpoints strictly against SSRF rules
    const [authCheck, tokenCheck] = await Promise.all([
      validateMcpEndpointUrl(authEndpoint),
      validateMcpEndpointUrl(tokenEndpoint),
    ]);
    if (!authCheck.ok || !tokenCheck.ok) continue;

    let validRegEndpoint: string | undefined;
    if (registrationEndpoint) {
      const regCheck = await validateMcpEndpointUrl(registrationEndpoint);
      if (regCheck.ok) validRegEndpoint = regCheck.url;
    }

    const scopes =
      resourceScopes && resourceScopes.length > 0
        ? resourceScopes
        : Array.isArray(res.data.scopes_supported)
        ? res.data.scopes_supported.filter((s): s is string => typeof s === 'string')
        : undefined;

    return {
      ok: true,
      metadata: {
        authorizationEndpoint: authCheck.url,
        tokenEndpoint: tokenCheck.url,
        registrationEndpoint: validRegEndpoint,
        scopesSupported: scopes,
        resource: resourceId,
      },
    };
  }

  return {
    ok: false,
    reason:
      'This MCP server did not expose automatic OAuth discovery metadata. You can connect it using a personal token or Custom MCP.',
  };
}

/**
 * Registers SostaAI dynamically with the MCP provider's RFC 7591 registration endpoint
 * (or falls back to optional server env credentials for providers without DCR).
 */
export async function resolveMcpOAuthClient(params: {
  presetId?: string;
  registrationEndpoint?: string;
  redirectUri: string;
}): Promise<{ ok: true; clientId: string; clientSecret?: string } | { ok: false; reason: string }> {
  // 1) Check optional pre-configured env credentials first (e.g. MCP_OAUTH_HUBSPOT_CLIENT_ID)
  if (params.presetId) {
    const slug = params.presetId
      .replace(/^preset-/i, '')
      .replace(/[^a-z0-9]/gi, '_')
      .toUpperCase();
    const envClientId =
      process.env[`MCP_OAUTH_${slug}_CLIENT_ID`] || process.env[`${slug}_CLIENT_ID`];
    const envClientSecret =
      process.env[`MCP_OAUTH_${slug}_CLIENT_SECRET`] || process.env[`${slug}_CLIENT_SECRET`];
    if (envClientId && envClientId.trim()) {
      return {
        ok: true,
        clientId: envClientId.trim(),
        clientSecret: envClientSecret?.trim() || undefined,
      };
    }
  }

  // 2) Perform RFC 7591 Dynamic Client Registration (supported by Notion, Linear, Stripe, Supabase, Figma, Sentry, HubSpot, Atlassian, Vercel, etc.)
  if (!params.registrationEndpoint) {
    return {
      ok: false,
      reason:
        'This provider requires a pre-registered OAuth app or personal access token to connect.',
    };
  }

  const cacheKey = `${params.registrationEndpoint}::${params.redirectUri}`;
  const cached = cachedDcrClients.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < 12 * 60 * 60 * 1000) {
    return {
      ok: true,
      clientId: cached.clientId,
      clientSecret: cached.clientSecret,
    };
  }

  const regRes = await fetchJsonSafe(params.registrationEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_name: 'SostaAI',
      client_uri: getAppUrlForMcpOAuth(),
      redirect_uris: [params.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });

  if (!regRes.ok || !regRes.data || typeof regRes.data.client_id !== 'string') {
    const errDesc =
      typeof regRes.data?.error_description === 'string'
        ? regRes.data.error_description
        : typeof regRes.data?.error === 'string'
        ? regRes.data.error
        : `HTTP ${regRes.status || 'network error'}`;
    return {
      ok: false,
      reason: `Automatic OAuth registration was declined by the provider (${errDesc}). You can still connect using a personal token.`,
    };
  }

  const clientId = regRes.data.client_id;
  const clientSecret =
    typeof regRes.data.client_secret === 'string' && regRes.data.client_secret.trim()
      ? regRes.data.client_secret.trim()
      : undefined;

  while (cachedDcrClients.size >= MAX_CACHED_DCR_CLIENTS) {
    const oldest = cachedDcrClients.keys().next().value;
    if (!oldest) break;
    cachedDcrClients.delete(oldest);
  }
  cachedDcrClients.set(cacheKey, {
    clientId,
    clientSecret,
    createdAt: Date.now(),
  });

  return { ok: true, clientId, clientSecret };
}

export async function exchangeMcpOAuthCode(params: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  codeVerifier: string;
  resource?: string;
}): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  const check = await validateMcpEndpointUrl(params.tokenEndpoint);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    code_verifier: params.codeVerifier,
  });
  if (params.clientSecret) {
    form.set('client_secret', params.clientSecret);
  }
  if (params.resource) {
    form.set('resource', params.resource);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_HTTP_TIMEOUT_MS);
  try {
    const resp = await fetch(check.url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'SostaAI-MCP-OAuth/1.0',
      },
      body: form.toString(),
      redirect: 'error',
      signal: controller.signal,
    });

    const text = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    const accessToken =
      parsed && typeof parsed.access_token === 'string' ? parsed.access_token.trim() : '';

    if (!resp.ok || !accessToken) {
      const errMsg =
        (parsed && typeof parsed.error_description === 'string' && parsed.error_description) ||
        (parsed && typeof parsed.error === 'string' && parsed.error) ||
        `Token exchange failed (HTTP ${resp.status})`;
      return { ok: false, error: errMsg };
    }

    return { ok: true, accessToken };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error during token exchange';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export function renderMcpOAuthCallbackHtml(params: {
  success: boolean;
  serverId?: string;
  serverName?: string;
  toolCount?: number;
  errorMessage?: string;
}): string {
  const payload = params.success
    ? {
        type: 'MCP_OAUTH_SUCCESS',
        serverId: params.serverId || '',
        serverName: params.serverName || '',
        toolCount: params.toolCount ?? 0,
      }
    : {
        type: 'MCP_OAUTH_ERROR',
        error: params.errorMessage || 'Authorization could not be completed.',
      };

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = params.success ? 'Connector Connected' : 'Connection Failed';
  const bodyText = params.success
    ? 'Connected successfully. Returning to SostaAI...'
    : 'Could not complete sign-in. You can close this window and try again.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${titleText}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f7f7f8; color: #111; text-align: center; padding: 24px; }
      .card { max-width: 340px; background: #fff; border: 1px solid #e5e5e7; border-radius: 20px; padding: 28px 24px; box-shadow: 0 8px 30px rgba(0,0,0,0.06); }
      h1 { font-size: 17px; margin: 0 0 8px; }
      p { font-size: 13.5px; color: #555; margin: 0; line-height: 1.45; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${titleText}</h1>
      <p>${bodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {}
          window.close();
        } else {
          setTimeout(function () { window.location.href = '/'; }, 1200);
        }
      })();
    </script>
  </body>
</html>`;
}
