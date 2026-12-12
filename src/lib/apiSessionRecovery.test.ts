import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  getAuthToken,
  isSessionActive,
  recoverSessionTokenSingleFlight,
  setAuthToken,
  setOnUnauthorizedHandler,
  setSessionActive,
  setSessionRecoveryHandler,
  streamChatRequest,
} from './api';

function makeSseResponse(events: Array<{ event: string; data: unknown }>): Response {
  const payload = events
    .map((ev) => `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`)
    .join('');
  return new Response(payload, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

test('streamChatRequest proactively restores in-memory Bearer token when cookie session is active', async () => {
  const originalFetch = globalThis.fetch;
  const seenAuthHeaders: Array<string | null> = [];
  let unauthorizedCalls = 0;
  let recoveryCalls = 0;

  try {
    setSessionActive(true);
    assert.equal(getAuthToken(), null);
    setOnUnauthorizedHandler(() => {
      unauthorizedCalls += 1;
    });
    setSessionRecoveryHandler(async () => {
      recoveryCalls += 1;
      return 'fresh-bearer-token-12345';
    });

    globalThis.fetch = (async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('Authorization'));
      return makeSseResponse([
        { event: 'chunk', data: { text: 'Hello!' } },
        {
          event: 'done',
          data: {
            conversationId: 'conv-1',
            assistantMessageId: 'msg-1',
            inputTokens: 4,
            outputTokens: 2,
            creditsUsed: 0,
            creditsBalance: 100,
            latencyMs: 12,
          },
        },
      ]);
    }) as typeof fetch;

    let fullText = '';
    let doneCount = 0;
    const controller = new AbortController();
    await streamChatRequest(
      {
        modelId: 'mdl-6fc742b2-2d8',
        mode: 'chat',
        content: 'Assalamualaikum',
      },
      {
        onChunk: (d) => {
          fullText += d;
        },
        onDone: () => {
          doneCount += 1;
        },
        onError: (msg) => {
          assert.fail(`Unexpected stream error: ${msg}`);
        },
      },
      controller.signal
    );

    assert.equal(recoveryCalls, 1);
    assert.equal(unauthorizedCalls, 0);
    assert.deepEqual(seenAuthHeaders, ['Bearer fresh-bearer-token-12345']);
    assert.equal(fullText, 'Hello!');
    assert.equal(doneCount, 1);
    assert.equal(getAuthToken(), 'fresh-bearer-token-12345');
  } finally {
    globalThis.fetch = originalFetch;
    setSessionRecoveryHandler(null);
    setOnUnauthorizedHandler(null);
    setSessionActive(false);
  }
});

test('streamChatRequest silently recovers from a 401 SESSION_INVALID and retries once without logging out', async () => {
  const originalFetch = globalThis.fetch;
  const seenAuthHeaders: Array<string | null> = [];
  let unauthorizedCalls = 0;
  let recoveryCalls = 0;
  let fetchCalls = 0;

  try {
    setAuthToken('stale-token-00000001');
    setOnUnauthorizedHandler(() => {
      unauthorizedCalls += 1;
    });
    setSessionRecoveryHandler(async () => {
      recoveryCalls += 1;
      return 'recovered-token-99999';
    });

    globalThis.fetch = (async (_input, init) => {
      fetchCalls += 1;
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('Authorization'));
      if (fetchCalls === 1) {
        return new Response(
          JSON.stringify({ code: 'SESSION_INVALID', error: 'Invalid or expired session.' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      return makeSseResponse([
        { event: 'chunk', data: { text: 'Recovered reply' } },
        {
          event: 'done',
          data: {
            conversationId: 'conv-2',
            assistantMessageId: 'msg-2',
            inputTokens: 5,
            outputTokens: 3,
            creditsUsed: 0,
            creditsBalance: 100,
            latencyMs: 15,
          },
        },
      ]);
    }) as typeof fetch;

    let doneConv = '';
    const controller = new AbortController();
    await streamChatRequest(
      {
        modelId: 'mdl-6fc742b2-2d8',
        mode: 'chat',
        content: 'Tell me about Bangladesh',
      },
      {
        onChunk: () => {},
        onDone: (summary) => {
          doneConv = summary.conversationId;
        },
        onError: (msg) => {
          assert.fail(`Expected recovery retry to succeed, got error: ${msg}`);
        },
      },
      controller.signal
    );

    assert.equal(fetchCalls, 2);
    assert.equal(recoveryCalls, 1);
    assert.equal(unauthorizedCalls, 0);
    assert.deepEqual(seenAuthHeaders, [
      'Bearer stale-token-00000001',
      'Bearer recovered-token-99999',
    ]);
    assert.equal(doneConv, 'conv-2');
    assert.equal(isSessionActive(), true);
  } finally {
    globalThis.fetch = originalFetch;
    setSessionRecoveryHandler(null);
    setOnUnauthorizedHandler(null);
    setSessionActive(false);
  }
});

test('requestJson deduplicates concurrent 401 session recovery and invokes unauthorized handler only when recovery fails', async () => {
  const originalFetch = globalThis.fetch;
  let recoveryCalls = 0;
  let unauthorizedCalls = 0;

  try {
    setAuthToken('stale-token-concurrent');
    setOnUnauthorizedHandler(() => {
      unauthorizedCalls += 1;
    });
    setSessionRecoveryHandler(async () => {
      recoveryCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return 'single-flight-token-777';
    });

    globalThis.fetch = (async (_input, init) => {
      const authHeader = new Headers(init?.headers).get('Authorization');
      if (authHeader === 'Bearer stale-token-concurrent') {
        return new Response(
          JSON.stringify({ code: 'SESSION_INVALID', error: 'Authentication required.' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const [p1, p2] = await Promise.all([api.getProjects(), api.getProjects()]);
    assert.deepEqual(p1, { projects: [] });
    assert.deepEqual(p2, { projects: [] });
    assert.equal(recoveryCalls, 1);
    assert.equal(unauthorizedCalls, 0);

    // Now test genuine unrecoverable session expiration
    setSessionRecoveryHandler(async () => null);
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ code: 'SESSION_INVALID', error: 'Session expired. Please sign in again.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(() => api.getProjects(), /Session expired/i);
    assert.equal(unauthorizedCalls, 1);
    assert.equal(getAuthToken(), null);
    assert.equal(isSessionActive(), false);
  } finally {
    globalThis.fetch = originalFetch;
    setSessionRecoveryHandler(null);
    setOnUnauthorizedHandler(null);
    setSessionActive(false);
  }
});

test('recoverSessionTokenSingleFlight returns null safely when no handler is registered', async () => {
  setSessionRecoveryHandler(null);
  assert.equal(await recoverSessionTokenSingleFlight(), null);
});
