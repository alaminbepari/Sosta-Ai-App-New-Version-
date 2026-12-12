import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTotpUri,
  generateTotpCode,
  generateTotpSecret,
  maskEmailForLog,
  verifyAdminAccessPin,
  verifyTotpCode,
} from './adminSecurity';
import {
  normalizeAdminPortalPath,
  validateStrongAdminPassword,
} from '../shared/billingLogic';
import { isAllowedSameOrigin, isSecureHttpRequest, verifySameOriginMutation } from './security';

test('TOTP RFC 6238 generates and verifies 6-digit codes across +-1 window', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 26, 'Base32 secret should be at least 26 chars');

  const now = 1_760_000_000_000;
  const codeNow = generateTotpCode(secret, now);
  assert.match(codeNow, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, codeNow, now), true);

  // Code from 30 seconds earlier should still validate within +-1 step drift
  const codePrev = generateTotpCode(secret, now - 30_000);
  assert.equal(verifyTotpCode(secret, codePrev, now), true);

  // Code from 3 minutes ago must fail
  const codeStale = generateTotpCode(secret, now - 180_000);
  assert.equal(verifyTotpCode(secret, codeStale, now), false);

  // Malformed or wrong code must fail
  assert.equal(verifyTotpCode(secret, 'abcdef', now), false);
  assert.equal(verifyTotpCode(secret, '12345', now), false);

  const uri = buildTotpUri({
    secret,
    accountName: 'owner@example.com',
    issuer: 'Zelora AI Admin',
  });
  assert.ok(uri.startsWith('otpauth://totp/'));
  assert.ok(uri.includes(`secret=${secret}`));
});

test('validateStrongAdminPassword enforces 12+ chars with upper, lower, number, symbol', () => {
  assert.equal(validateStrongAdminPassword('Short1!').valid, false);
  assert.equal(validateStrongAdminPassword('alllowercase123!').valid, false);
  assert.equal(validateStrongAdminPassword('ALLUPPERCASE123!').valid, false);
  assert.equal(validateStrongAdminPassword('NoDigitsHere!!').valid, false);
  assert.equal(validateStrongAdminPassword('NoSymbolsHere123').valid, false);
  assert.equal(validateStrongAdminPassword('Strong#Admin2026!').valid, true);
});

test('normalizeAdminPortalPath validates custom slugs and blocks reserved paths', () => {
  const valid = normalizeAdminPortalPath('Ops-Panel-92/');
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized, '/ops-panel-92');

  assert.equal(normalizeAdminPortalPath('/api').valid, false);
  assert.equal(normalizeAdminPortalPath('/assets').valid, false);
  assert.equal(normalizeAdminPortalPath('/ab').valid, false);
  assert.equal(normalizeAdminPortalPath('/bad path!').valid, false);
});

test('maskEmailForLog redacts local part safely without leaking full email', () => {
  assert.equal(maskEmailForLog('alaminislambepari7@gmail.com'), 'a***7@gmail.com');
  assert.equal(maskEmailForLog('a@b.com'), '***');
  assert.equal(maskEmailForLog(''), '***');
});

test('verifyAdminAccessPin checks ADMIN_ACCESS_PIN with constant-time comparison', () => {
  const prev = process.env.ADMIN_ACCESS_PIN;
  try {
    delete process.env.ADMIN_ACCESS_PIN;
    assert.equal(verifyAdminAccessPin(undefined), true);

    process.env.ADMIN_ACCESS_PIN = 'SecPin#9081';
    assert.equal(verifyAdminAccessPin(undefined), false);
    assert.equal(verifyAdminAccessPin('wrong'), false);
    assert.equal(verifyAdminAccessPin('SecPin#9081'), true);
  } finally {
    if (prev === undefined) {
      delete process.env.ADMIN_ACCESS_PIN;
    } else {
      process.env.ADMIN_ACCESS_PIN = prev;
    }
  }
});

test('isSecureHttpRequest detects HTTPS even when Nginx overrides X-Forwarded-Proto to http', () => {
  // Plain local dev stays non-secure so HTTP localhost cookies work
  assert.equal(
    isSecureHttpRequest({
      secureFlag: false,
      forwardedProto: '',
      origin: 'http://localhost:3000',
      referer: 'http://localhost:3000/zelora-admin',
      forwardedHost: '',
      appUrl: 'https://ais-dev-example.run.app',
    }),
    false
  );

  // Behind Cloud Run + Nginx (X-Forwarded-Proto overwritten to http, but Origin/APP_URL is https)
  assert.equal(
    isSecureHttpRequest({
      secureFlag: false,
      forwardedProto: 'http',
      origin: 'https://ais-dev-example.run.app',
      forwardedHost: 'ais-dev-example.run.app',
      appUrl: 'https://ais-dev-example.run.app',
    }),
    true
  );

  // GET request with no Origin header, only Referer or X-Forwarded-Host + HTTPS APP_URL
  assert.equal(
    isSecureHttpRequest({
      secureFlag: false,
      forwardedProto: 'http',
      forwardedHost: 'ais-dev-example.run.app',
      appUrl: 'https://ais-dev-example.run.app',
    }),
    true
  );
});

test('isAllowedSameOrigin normalizes default ports, allows APP_URL, and blocks cross-origin attackers', () => {
  assert.equal(
    isAllowedSameOrigin({
      origin: 'https://ais-dev-example.run.app',
      hostHeader: 'localhost:3000',
      forwardedHost: 'ais-dev-example.run.app:443',
    }),
    true
  );

  assert.equal(
    isAllowedSameOrigin({
      origin: 'https://ais-dev-example.run.app',
      hostHeader: 'localhost:3000',
      forwardedHost: '',
      appUrl: 'https://ais-dev-example.run.app',
    }),
    true
  );

  assert.equal(
    isAllowedSameOrigin({
      origin: 'https://evil.example',
      hostHeader: 'localhost:3000',
      forwardedHost: 'ais-dev-example.run.app',
      appUrl: 'https://ais-dev-example.run.app',
    }),
    false
  );
});

test('getClientIp prefers trusted Express req.ip over spoofed leading X-Forwarded-For entries', async () => {
  const { getClientIp } = await import('./adminSecurity');
  assert.equal(
    getClientIp({
      ip: '::ffff:203.0.113.10',
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.10' },
      socket: { remoteAddress: '127.0.0.1' },
    }),
    '203.0.113.10'
  );
  // Without req.ip, uses rightmost proxy-appended XFF entry instead of spoofable index 0
  assert.equal(
    getClientIp({
      headers: { 'x-forwarded-for': '9.9.9.9, 198.51.100.42' },
      socket: { remoteAddress: '127.0.0.1' },
    }),
    '198.51.100.42'
  );
});

test('verifySameOriginMutation allows iframe same-origin POST even when Sec-Fetch-Site is cross-site, and blocks cross-origin attacks', () => {
  const runMiddleware = (method: string, headers: Record<string, string>) => {
    let nextCalled = false;
    let statusCode = 200;
    let body: unknown = null;
    const req = { method, headers } as never;
    const res = {
      setHeader() {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    } as never;
    verifySameOriginMutation(req, res, () => {
      nextCalled = true;
    });
    return { nextCalled, statusCode, body };
  };

  // Embedded inside AI Studio preview iframe: Origin matches app host, while Sec-Fetch-Site is cross-site
  const iframeSameOrigin = runMiddleware('POST', {
    host: 'ais-dev-example.run.app',
    origin: 'https://ais-dev-example.run.app',
    'sec-fetch-site': 'cross-site',
  });
  assert.equal(iframeSameOrigin.nextCalled, true);
  assert.equal(iframeSameOrigin.statusCode, 200);

  // Genuine cross-origin CSRF POST must be rejected with 403
  const crossOriginAttack = runMiddleware('POST', {
    host: 'ais-dev-example.run.app',
    origin: 'https://evil.example',
    'sec-fetch-site': 'cross-site',
  });
  assert.equal(crossOriginAttack.nextCalled, false);
  assert.equal(crossOriginAttack.statusCode, 403);

  // Missing Origin & Referer with Sec-Fetch-Site: cross-site must be rejected with 403
  const headerlessCrossSite = runMiddleware('POST', {
    host: 'ais-dev-example.run.app',
    'sec-fetch-site': 'cross-site',
  });
  assert.equal(headerlessCrossSite.nextCalled, false);
  assert.equal(headerlessCrossSite.statusCode, 403);
});
