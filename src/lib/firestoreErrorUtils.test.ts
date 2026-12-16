import test from 'node:test';
import assert from 'node:assert/strict';
import { serverTimestamp } from 'firebase/firestore';
import {
  classifyFirestoreConfigProbeStatus,
  isBrowserOffline,
  isFirestoreOfflineError,
  isFirestorePermissionError,
  normalizeUsageLogMode,
  shouldReportFirestoreError,
  stripUndefinedDeep,
} from './firestoreErrorUtils.ts';

test('isFirestoreOfflineError detects client-offline and unavailable errors', () => {
  assert.equal(
    isFirestoreOfflineError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isFirestoreOfflineError({
      code: 'unavailable',
      message: 'Could not reach Cloud Firestore backend. Backend didn\'t respond within 10 seconds.',
    }),
    true
  );
  assert.equal(
    isFirestoreOfflineError({
      code: 'deadline-exceeded',
      message: 'Request timed out',
    }),
    true
  );
});

test('isFirestorePermissionError always wins and is always reported', () => {
  const permErr = {
    code: 'permission-denied',
    message: 'Missing or insufficient permissions.',
  };
  assert.equal(isFirestorePermissionError(permErr), true);
  assert.equal(isFirestoreOfflineError(permErr), false);
  assert.equal(shouldReportFirestoreError(permErr), true);

  const rawPermErr = new Error('FirebaseError: Missing or insufficient permissions.');
  assert.equal(isFirestorePermissionError(rawPermErr), true);
  assert.equal(shouldReportFirestoreError(rawPermErr), true);
});

test('shouldReportFirestoreError suppresses transient offline errors but reports unknown errors', () => {
  assert.equal(
    shouldReportFirestoreError(new Error('Failed to get document because the client is offline.')),
    false
  );
  assert.equal(
    shouldReportFirestoreError({ code: 'invalid-argument', message: 'Unsupported field value: undefined' }),
    true
  );
  assert.equal(shouldReportFirestoreError(new Error('Unexpected schema mismatch')), true);
});

test('isBrowserOffline checks navigator.onLine safely', () => {
  assert.equal(isBrowserOffline({ onLine: false }), true);
  assert.equal(isBrowserOffline({ onLine: true }), false);
  assert.equal(isBrowserOffline({}), false);
  assert.equal(isBrowserOffline(null), false);
});

test('normalizeUsageLogMode enforces allowed Firestore usageLog modes', () => {
  assert.equal(normalizeUsageLogMode('chat'), 'chat');
  assert.equal(normalizeUsageLogMode('CODING'), 'coding');
  assert.equal(normalizeUsageLogMode('image'), 'image');
  assert.equal(normalizeUsageLogMode('video'), 'video');
  assert.equal(normalizeUsageLogMode('unknown-mode'), 'chat');
  assert.equal(normalizeUsageLogMode(undefined), 'chat');
});

test('classifyFirestoreConfigProbeStatus distinguishes valid, misconfigured, and transient responses', () => {
  assert.equal(classifyFirestoreConfigProbeStatus(200), 'valid');
  assert.equal(classifyFirestoreConfigProbeStatus(403), 'valid');
  assert.equal(classifyFirestoreConfigProbeStatus(401), 'valid');
  assert.equal(
    classifyFirestoreConfigProbeStatus(
      404,
      '{"error":{"code":404,"message":"Document \\"projects/p/databases/d/documents/appConfig/settings\\" not found.","status":"NOT_FOUND"}}'
    ),
    'valid'
  );
  assert.equal(
    classifyFirestoreConfigProbeStatus(
      404,
      '{"error":{"code":404,"message":"Database projects/p/databases/d does not exist."}}'
    ),
    'invalid-config'
  );
  assert.equal(classifyFirestoreConfigProbeStatus(404), 'invalid-config');
  assert.equal(classifyFirestoreConfigProbeStatus(400), 'invalid-config');
  assert.equal(classifyFirestoreConfigProbeStatus(503), 'transient');
  assert.equal(classifyFirestoreConfigProbeStatus(429), 'transient');
  assert.equal(classifyFirestoreConfigProbeStatus(0), 'transient');
});

test('stripUndefinedDeep removes undefined keys while preserving Firestore FieldValue instances like serverTimestamp()', () => {
  const ts = serverTimestamp();
  const payload = stripUndefinedDeep({
    siteName: 'SostaAI',
    optional: undefined,
    nested: { a: 1, b: undefined, arr: [1, undefined, { x: 'ok', y: undefined }] },
    updatedAt: ts,
  });

  assert.equal(payload.siteName, 'SostaAI');
  assert.equal('optional' in payload, false);
  assert.deepEqual(payload.nested, { a: 1, arr: [1, { x: 'ok' }] });
  assert.equal(payload.updatedAt, ts);
  assert.equal(Object.getPrototypeOf(payload.updatedAt), Object.getPrototypeOf(ts));
});
