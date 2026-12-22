import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBanglishPrompt } from './banglishNormalizer';

test('normalizeBanglishPrompt fixes common Banglish verb typos without altering valid text', () => {
  assert.equal(
    normalizeBanglishPrompt('amk ekta pdf make korea dau interiro kaj er autocad shortcut'),
    'amk ekta pdf make kore dau interior kaj er autocad shortcut'
  );
  assert.equal(
    normalizeBanglishPrompt('South Korea interior design trends'),
    'South Korea interior design trends'
  );
  assert.equal(
    normalizeBanglishPrompt('tmi ki korba ekhon?'),
    'tmi ki korba ekhon?'
  );
  assert.equal(
    normalizeBanglishPrompt('ata ektu korba dau'),
    'ata ektu kore dau'
  );
});
