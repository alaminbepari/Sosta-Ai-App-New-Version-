import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatProxyRecoveryError,
  isMethodDowngradedApiPath,
  shouldRetryRedirectedMutation,
} from './apiRetryUtils';

test('shouldRetryRedirectedMutation retries POST downgraded by proxy redirect or 405 recovery code', () => {
  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 405,
      errorCode: 'METHOD_DOWNGRADED_RETRY',
    }),
    true
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 404,
      redirected: true,
      errorMessage: 'API endpoint not found.',
    }),
    true
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 404,
      redirected: false,
      errorMessage: 'API endpoint not found.',
    }),
    true
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 200,
      redirected: true,
      contentType: 'text/html; charset=utf-8',
      isHtmlResponse: true,
    }),
    true
  );
});

test('shouldRetryRedirectedMutation never retries GET or standard API errors', () => {
  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'GET',
      status: 404,
      redirected: true,
      errorMessage: 'API endpoint not found.',
    }),
    false
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 404,
      redirected: false,
      errorMessage: 'Conversation not found.',
    }),
    false
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 401,
      redirected: false,
      errorMessage: 'Session expired.',
    }),
    false
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 402,
      redirected: false,
      errorMessage: 'Insufficient credits.',
    }),
    false
  );

  assert.equal(
    shouldRetryRedirectedMutation({
      method: 'POST',
      status: 500,
      redirected: false,
      errorMessage: 'Internal server error.',
    }),
    false
  );
});

test('isMethodDowngradedApiPath identifies GET requests to POST-only API endpoints', () => {
  assert.equal(isMethodDowngradedApiPath('GET', '/chat/stream'), true);
  assert.equal(isMethodDowngradedApiPath('GET', '/chat/guest-stream/'), true);
  assert.equal(isMethodDowngradedApiPath('GET', '/voice/transcribe'), true);
  assert.equal(isMethodDowngradedApiPath('GET', '/auth/session/refresh'), true);
  assert.equal(isMethodDowngradedApiPath('POST', '/chat/stream'), false);
  assert.equal(isMethodDowngradedApiPath('GET', '/unknown-route'), false);
});

test('formatProxyRecoveryError turns raw proxy 404/405 errors into clear user-friendly guidance', () => {
  assert.match(
    formatProxyRecoveryError('API endpoint not found.'),
    /Connection refreshed after inactivity/i
  );
  assert.match(
    formatProxyRecoveryError('Method Not Allowed', 'METHOD_DOWNGRADED_RETRY'),
    /Connection refreshed after inactivity/i
  );
  assert.equal(
    formatProxyRecoveryError('Insufficient credits.'),
    'Insufficient credits.'
  );
});
