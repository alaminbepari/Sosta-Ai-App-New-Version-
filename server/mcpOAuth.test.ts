import assert from 'node:assert/strict';
import test from 'node:test';
import {
  consumeMcpOAuthState,
  createMcpOAuthState,
  generatePkcePair,
  renderMcpOAuthCallbackHtml,
} from './mcpOAuth';

test('generatePkcePair produces valid RFC 7636 S256 verifier and challenge', () => {
  const pair = generatePkcePair();
  assert.ok(pair.codeVerifier.length >= 43);
  assert.ok(pair.codeChallenge.length >= 43);
  assert.notEqual(pair.codeVerifier, pair.codeChallenge);
  assert.ok(!/[+/=]/.test(pair.codeChallenge));
});

test('createMcpOAuthState and consumeMcpOAuthState enforce browser-bound single-use state', () => {
  const { state, nonce } = createMcpOAuthState({
    userId: 'usr-123',
    name: 'HubSpot',
    description: 'CRM connector',
    endpointUrl: 'https://mcp.hubspot.com/mcp',
    tokenEndpoint: 'https://api.hubapi.com/oauth/v1/token',
    clientId: 'cid-1',
    codeVerifier: 'verifier-abc',
    redirectUri: 'https://example.run.app/auth/mcp/callback',
  });

  // Wrong nonce must fail and consume state
  const bad = consumeMcpOAuthState(state, 'wrong-nonce');
  assert.equal(bad, null);

  // Replay of already-consumed state must fail even with valid nonce
  const replay = consumeMcpOAuthState(state, nonce);
  assert.equal(replay, null);

  // Fresh state + matching nonce succeeds exactly once
  const fresh = createMcpOAuthState({
    userId: 'usr-456',
    name: 'Notion',
    description: 'Workspace docs',
    endpointUrl: 'https://mcp.notion.com/mcp',
    tokenEndpoint: 'https://mcp.notion.com/token',
    clientId: 'cid-2',
    codeVerifier: 'verifier-def',
    redirectUri: 'https://example.run.app/auth/mcp/callback',
  });
  const ok = consumeMcpOAuthState(fresh.state, fresh.nonce);
  assert.ok(ok);
  assert.equal(ok.userId, 'usr-456');
  assert.equal(ok.name, 'Notion');

  // Second consumption fails
  assert.equal(consumeMcpOAuthState(fresh.state, fresh.nonce), null);
});

test('renderMcpOAuthCallbackHtml safely escapes angle brackets and targets same origin', () => {
  const html = renderMcpOAuthCallbackHtml({
    success: false,
    errorMessage: '</script><script>alert(1)</script>',
  });
  assert.ok(!html.includes('</script><script>alert(1)'));
  assert.ok(html.includes('window.location.origin'));
  assert.ok(html.includes('MCP_OAUTH_ERROR'));
});
