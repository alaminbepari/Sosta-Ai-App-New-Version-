import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDynamicMcpToolBindings,
  decryptMcpSecret,
  encryptMcpSecret,
  isPrivateOrReservedIp,
  validateMcpEndpointUrlSync,
} from './mcpClient';
import { DEFAULT_AUTO_MCP_IDS, getDefaultMcpIdsForPlan } from '../src/lib/mcpPreferences';

test('validateMcpEndpointUrlSync blocks non-HTTPS, localhost, metadata, and private IPs', () => {
  assert.equal(validateMcpEndpointUrlSync('https://mcp.context7.com/mcp').ok, true);
  assert.equal(validateMcpEndpointUrlSync('http://mcp.context7.com/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://localhost:3000/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://127.0.0.1/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://192.168.1.10/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://10.0.0.5/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://metadata.google.internal/mcp').ok, false);
  assert.equal(validateMcpEndpointUrlSync('https://user:pass@example.com/mcp').ok, false);
});

test('isPrivateOrReservedIp classifies private IPv4 and IPv6 ranges accurately', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
});

test('encryptMcpSecret and decryptMcpSecret round-trip cleanly without storing plaintext', () => {
  const token = 'Bearer ghp_superSecretToken12345';
  const encrypted = encryptMcpSecret(token);
  assert.ok(encrypted.startsWith('v1:'));
  assert.ok(!encrypted.includes('ghp_superSecretToken'));
  assert.equal(decryptMcpSecret(encrypted), token);
});

test('DEFAULT_AUTO_MCP_IDS includes Web Search and Context7 Live Docs by default, while Free plan defaults OFF', () => {
  assert.ok(DEFAULT_AUTO_MCP_IDS.includes('mcp-builtin-web'));
  assert.ok(DEFAULT_AUTO_MCP_IDS.includes('mcp-builtin-context7'));
  assert.deepEqual(getDefaultMcpIdsForPlan('free'), []);
  assert.deepEqual(getDefaultMcpIdsForPlan('starter'), ['mcp-builtin-web', 'mcp-builtin-context7']);
  assert.deepEqual(getDefaultMcpIdsForPlan('pro'), ['mcp-builtin-web', 'mcp-builtin-context7']);
});

test('buildDynamicMcpToolBindings namespaces built-in and remote MCP tools without collisions and sanitizes schemas', () => {
  const bindings = buildDynamicMcpToolBindings([
    {
      id: 'mcp-web',
      slug: 'web_research',
      name: 'Web Search & Fetch',
      description: 'Live web tools',
      connectorType: 'builtin_web',
      endpointUrl: '',
      authHeaderName: 'Authorization',
      authHeaderValue: '',
      discoveredTools: [],
    },
    {
      id: 'mcp-context7',
      slug: 'context7',
      name: 'Context7 Live Docs',
      description: 'Context7 official docs',
      connectorType: 'builtin_context7',
      endpointUrl: 'https://mcp.context7.com/mcp',
      authHeaderName: 'Authorization',
      authHeaderValue: '',
      discoveredTools: [],
    },
    {
      id: 'mcp-gh',
      slug: 'github',
      name: 'GitHub Explorer',
      description: 'GitHub tools',
      connectorType: 'builtin_github',
      endpointUrl: '',
      authHeaderName: 'Authorization',
      authHeaderValue: '',
      discoveredTools: [],
    },
    {
      id: 'mcp-custom',
      slug: 'supabase',
      name: 'Supabase MCP',
      description: 'Custom remote MCP',
      connectorType: 'remote_http',
      endpointUrl: 'https://mcp.supabase.com/mcp',
      authHeaderName: 'Authorization',
      authHeaderValue: '',
      discoveredTools: [
        {
          name: 'list-tables',
          description: 'List SQL tables',
          inputSchema: {
            $schema: 'http://json-schema.org/draft-07/schema#',
            type: 'object',
            properties: { schema: { type: 'string' } },
            required: ['schema', 'non_existent_prop'],
          } as { type: 'object'; properties?: Record<string, unknown>; required?: string[] },
        },
      ],
    },
  ]);

  const names = bindings.map((b) => b.qualifiedName);
  assert.ok(names.includes('mcp__web_research__search_web'));
  assert.ok(names.includes('mcp__web_research__fetch_page'));
  assert.ok(names.includes('mcp__context7__resolve_library_docs'));
  assert.ok(names.includes('mcp__github__search_repositories'));
  assert.ok(names.includes('mcp__github__read_repo_file'));
  assert.ok(names.includes('mcp__supabase__list_tables'));

  const supabaseBinding = bindings.find((b) => b.qualifiedName === 'mcp__supabase__list_tables');
  assert.ok(supabaseBinding);
  assert.equal('$schema' in supabaseBinding.parameters, false);
  assert.deepEqual(supabaseBinding.parameters.required, ['schema']);
});
