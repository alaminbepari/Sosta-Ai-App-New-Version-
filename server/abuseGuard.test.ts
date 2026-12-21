import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeEmailForAbuse,
  isDisposableEmailDomain,
} from './abuseGuard';

test('canonicalizeEmailForAbuse normalizes Gmail dots, plus tags, and googlemail domain', () => {
  assert.equal(canonicalizeEmailForAbuse('R.a.h.i.m+free1@gmail.com'), 'rahim@gmail.com');
  assert.equal(canonicalizeEmailForAbuse('rahim+test@googlemail.com'), 'rahim@gmail.com');
  assert.equal(canonicalizeEmailForAbuse('user.name+tag@outlook.com'), 'user.name@outlook.com');
});

test('isDisposableEmailDomain flags temporary email providers and allows normal domains', () => {
  assert.equal(isDisposableEmailDomain('abc@mailinator.com'), true);
  assert.equal(isDisposableEmailDomain('xyz@yopmail.com'), true);
  assert.equal(isDisposableEmailDomain('user@gmail.com'), false);
});
