import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAdminLoginPolicy,
  formatPaymentAmount,
  isGuestEligibleModel,
  validateStudioModelAvailability,
} from '../../shared/billingLogic';
import { parseBase64DataUrl, parseByteRangeHeader } from '../../server/mediaUtils';
import {
  parseStoredTheme,
  parseStoredThemePreference,
  resolveEffectiveTheme,
  resolveInitialTheme,
} from './themeUtils';
import { shouldAutoScrollOnStreamUpdate } from './viewportUtils';

test('parseBase64DataUrl decodes valid video/image data URLs and rejects invalid inputs', () => {
  const sample = Buffer.from('zelora-video-bytes').toString('base64');
  const parsed = parseBase64DataUrl(`data:video/mp4;base64,${sample}`);
  assert.ok(parsed);
  assert.equal(parsed.mimeType, 'video/mp4');
  assert.equal(parsed.buffer.toString('utf8'), 'zelora-video-bytes');

  assert.equal(parseBase64DataUrl('not-a-data-url'), null);
  assert.equal(parseBase64DataUrl('data:video/mp4;base64,'), null);
});

test('parseByteRangeHeader handles full, partial, suffix, and invalid HTTP ranges', () => {
  assert.deepEqual(parseByteRangeHeader(undefined, 1000), {
    kind: 'full',
    start: 0,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=0-499', 1000), {
    kind: 'partial',
    start: 0,
    end: 499,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=500-', 1000), {
    kind: 'partial',
    start: 500,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=-200', 1000), {
    kind: 'partial',
    start: 800,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=1500-2000', 1000), {
    kind: 'invalid',
  });
});

test('themeUtils parses and resolves persisted themes safely', () => {
  assert.equal(parseStoredTheme('dark'), 'dark');
  assert.equal(parseStoredTheme('light'), 'light');
  assert.equal(parseStoredTheme('invalid'), null);
  assert.equal(resolveInitialTheme('dark'), 'dark');
  assert.equal(resolveInitialTheme(null, 'light'), 'light');
  assert.equal(resolveInitialTheme('unknown', 'dark'), 'dark');

  assert.equal(parseStoredThemePreference('system'), 'system');
  assert.equal(parseStoredThemePreference('dark'), 'dark');
  assert.equal(parseStoredThemePreference('light'), 'light');
  assert.equal(parseStoredThemePreference('invalid'), null);
  assert.equal(resolveEffectiveTheme('system', 'dark'), 'dark');
  assert.equal(resolveEffectiveTheme('system', 'light'), 'light');
  assert.equal(resolveEffectiveTheme('light', 'dark'), 'light');
  assert.equal(resolveEffectiveTheme('dark', 'light'), 'dark');
});

test('shouldAutoScrollOnStreamUpdate respects manual scroll-up during streaming', () => {
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: true, isNewUserMessage: false }),
    true
  );
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: false, isNewUserMessage: false }),
    false
  );
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: false, isNewUserMessage: true }),
    true
  );
});

test('evaluateAdminLoginPolicy enforces adminGoogleOnly, 2FA, and Access PIN boundaries', () => {
  // Regular user unaffected
  assert.equal(
    evaluateAdminLoginPolicy({
      isAdmin: false,
      method: 'password',
      viaAdminPortal: false,
      adminGoogleOnly: true,
      totpEnabled: true,
      accessPinRequired: true,
    }).allowed,
    true
  );

  // Admin password/OTP blocked when Google-only is enabled
  assert.equal(
    evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'password',
      viaAdminPortal: true,
      adminGoogleOnly: true,
      totpEnabled: false,
      accessPinRequired: false,
    }).allowed,
    false
  );
  assert.equal(
    evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'otp',
      viaAdminPortal: false,
      adminGoogleOnly: true,
      totpEnabled: false,
      accessPinRequired: false,
    }).allowed,
    false
  );

  // Admin with 2FA or PIN cannot bypass via standard login routes
  const blocked2fa = evaluateAdminLoginPolicy({
    isAdmin: true,
    method: 'google',
    viaAdminPortal: false,
    adminGoogleOnly: true,
    totpEnabled: true,
    accessPinRequired: false,
  });
  assert.equal(blocked2fa.allowed, false);
  assert.equal(blocked2fa.requiresPortal, true);

  // Admin Portal Google sign-in allowed to proceed to PIN/TOTP verification
  assert.equal(
    evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'google',
      viaAdminPortal: true,
      adminGoogleOnly: true,
      totpEnabled: true,
      accessPinRequired: true,
    }).allowed,
    true
  );
});

test('isGuestEligibleModel only allows active Free-tier chat models', () => {
  assert.equal(
    isGuestEligibleModel({
      isActive: true,
      providerActive: true,
      minPlanTier: 0,
      capabilities: ['chat', 'writing'],
    }),
    true
  );
  assert.equal(
    isGuestEligibleModel({
      isActive: true,
      providerActive: true,
      minPlanTier: 1,
      capabilities: ['chat'],
    }),
    false
  );
  assert.equal(
    isGuestEligibleModel({
      isActive: true,
      providerActive: true,
      minPlanTier: 0,
      capabilities: ['image'],
    }),
    false
  );
  assert.equal(
    isGuestEligibleModel({
      isActive: false,
      providerActive: true,
      minPlanTier: 0,
      capabilities: ['chat'],
    }),
    false
  );
});

test('validateStudioModelAvailability enforces active status and studio capabilities', () => {
  const activeImageModel = {
    isActive: true,
    providerActive: true,
    providerName: 'Google',
    displayName: 'Nano Banana',
    capabilities: ['image'] as const,
  };
  assert.equal(validateStudioModelAvailability({ ...activeImageModel, capabilities: ['image'] }, 'image').valid, true);
  assert.equal(validateStudioModelAvailability({ ...activeImageModel, capabilities: ['image'] }, 'chat').valid, false);
  assert.equal(validateStudioModelAvailability({ ...activeImageModel, capabilities: ['image'] }, 'video').valid, false);
  assert.equal(
    validateStudioModelAvailability(
      { ...activeImageModel, isActive: false, capabilities: ['image'] },
      'image'
    ).status,
    503
  );
  assert.equal(
    validateStudioModelAvailability(
      { ...activeImageModel, providerActive: false, capabilities: ['image'] },
      'image'
    ).status,
    503
  );
});

test('formatPaymentAmount formats USD and BDT amounts accurately', () => {
  assert.equal(formatPaymentAmount(19, 'USD'), '$19.00 USD');
  assert.equal(formatPaymentAmount(19, 'BDT'), '৳2,280 BDT ($19.00)');
});

