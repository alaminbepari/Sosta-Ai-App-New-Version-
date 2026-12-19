import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildManualGatewaySessionKey,
  calculateManualBdtAmount,
  getManualTransferActionLabel,
  isManualMethodReady,
  normalizeBdMobileNumber,
  normalizeTrxId,
  parseManualPaymentMetadata,
  validateBdMobileNumber,
  validateTrxId,
} from './manualPaymentLogic';
import type { ManualPaymentConfig } from './types';

test('normalizeBdMobileNumber and validateBdMobileNumber handle BD formats accurately', () => {
  assert.equal(normalizeBdMobileNumber('+880 1712-345678'), '01712345678');
  assert.equal(normalizeBdMobileNumber('8801812345678'), '01812345678');
  assert.equal(normalizeBdMobileNumber('01912 345 678'), '01912345678');

  assert.equal(validateBdMobileNumber('01712345678').valid, true);
  assert.equal(validateBdMobileNumber('+8801612345678').normalized, '01612345678');
  assert.equal(validateBdMobileNumber('01212345678').valid, false);
  assert.equal(validateBdMobileNumber('0171234').valid, false);
  assert.equal(validateBdMobileNumber('').valid, false);
});

test('normalizeTrxId and validateTrxId enforce clean alphanumeric Transaction IDs', () => {
  assert.equal(normalizeTrxId('  8n7a 5k2p9q '), '8N7A5K2P9Q');
  const ok = validateTrxId('bk9x2234ab');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, 'BK9X2234AB');

  assert.equal(validateTrxId('12345').valid, false);
  assert.equal(validateTrxId('INVALID$TRX!').valid, false);
});

test('calculateManualBdtAmount computes exact rounded BDT totals with safe rate fallback', () => {
  assert.equal(calculateManualBdtAmount(9, 120), 1080);
  assert.equal(calculateManualBdtAmount(29, 122), 3538);
  assert.equal(calculateManualBdtAmount(10, 0), 1200);
});

test('buildManualGatewaySessionKey and getManualTransferActionLabel return deterministic strings', () => {
  assert.equal(buildManualGatewaySessionKey('bkash', '8n7a5k2p'), 'MANUAL:BKASH:8N7A5K2P');
  assert.equal(buildManualGatewaySessionKey('nagad', '72345678'), 'MANUAL:NAGAD:72345678');
  assert.equal(getManualTransferActionLabel('personal'), 'Send Money');
  assert.equal(getManualTransferActionLabel('merchant'), 'Make Payment');
  assert.equal(getManualTransferActionLabel('agent'), 'Cash Out');
});

test('isManualMethodReady checks master toggle, method toggle, and valid BD receiver number', () => {
  const cfg: ManualPaymentConfig = {
    enabled: true,
    bkashEnabled: true,
    bkashNumber: '01712345678',
    bkashAccountType: 'personal',
    nagadEnabled: true,
    nagadNumber: '',
    nagadAccountType: 'personal',
    bdtRate: 120,
    instructions: '',
  };
  assert.equal(isManualMethodReady(cfg, 'bkash'), true);
  assert.equal(isManualMethodReady(cfg, 'nagad'), false);
  assert.equal(isManualMethodReady({ ...cfg, enabled: false }, 'bkash'), false);
});

test('parseManualPaymentMetadata safely parses valid JSON and ignores non-manual metadata', () => {
  const parsed = parseManualPaymentMetadata(
    JSON.stringify({
      manualMethod: 'nagad',
      senderNumber: '01812345678',
      trxId: 'NGD998877',
      bdtAmount: 1080,
      bdtRate: 120,
      receiverNumber: '01711112222',
      accountType: 'merchant',
      note: 'Starter plan',
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.manualMethod, 'nagad');
  assert.equal(parsed.trxId, 'NGD998877');
  assert.equal(parsed.accountType, 'merchant');
  assert.equal(parseManualPaymentMetadata('{}'), null);
  assert.equal(parseManualPaymentMetadata('not-json'), null);
});
