import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(
  process.cwd(),
  fs.existsSync(path.resolve(process.cwd(), 'firestore.rules'))
    ? 'firestore.rules'
    : 'DRAFT_firestore.rules'
);
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('Rules enforce rules_version 2 and default-deny catch-all first', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match\s*\/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;\s*\}/);
});

test('Every blueprint collection has an explicit match block in Firestore rules', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.length >= 6);
  for (const collectionPath of paths) {
    const normalized = collectionPath.replace(/^\/+/, '');
    const segment = normalized.split('/').slice(-2).join('/');
    assert.ok(
      rulesText.includes(`match /${segment}`) || rulesText.includes(`match /${normalized}`),
      `Missing match block for blueprint path ${collectionPath} (segment /${segment})`
    );
  }
});

test('Dirty Dozen Guard #1 & #10: Shadow updates & value poisoning blocked via hasOnly + isValid helpers on updates', () => {
  assert.ok(rulesText.includes('function isValidUserProfile('));
  assert.ok(rulesText.includes('function isValidProject('));
  assert.ok(rulesText.includes('function isValidConversation('));
  assert.ok(rulesText.includes('function isValidMessage('));
  assert.ok(rulesText.includes('function isValidImageHistory('));
  assert.ok(rulesText.includes('.affectedKeys().hasOnly('));
});

test('Dirty Dozen Guard #2: Email spoofing blocked by mandatory email_verified == true check', () => {
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
  assert.ok(rulesText.includes('isVerifiedUser()'));
});

test('Dirty Dozen Guard #3 & #4: PII isolated — no blanket isSignedIn() reads or unguarded lists', () => {
  assert.doesNotMatch(rulesText, /allow\s+(read|get|list)\s*:\s*if\s+isSignedIn\(\)\s*;/);
  assert.match(rulesText, /allow\s+list\s*:\s*if\s+isVerifiedOwner\(userId\)\s*&&\s*resource\.data\.userId\s*==\s*request\.auth\.uid/);
});

test('Dirty Dozen Guard #6: Path variable ID poisoning blocked by isValidId regex & size guard', () => {
  assert.ok(rulesText.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  assert.ok(rulesText.includes('id.size() <= 128'));
});

test('Dirty Dozen Guard #8 & #11: Strict server timestamps and immutable messages/imageHistory', () => {
  assert.ok(rulesText.includes('incoming().createdAt == request.time'));
  assert.ok(rulesText.includes('incoming().updatedAt == request.time'));
  const updateFalseCount = (rulesText.match(/allow update:\s*if false;/g) || []).length;
  assert.ok(updateFalseCount >= 3, 'Expected admins, messages, and imageHistory to disallow updates');
});

test('Bootstrapped Firestore admin email matches project owner and excludes stale emails', () => {
  assert.ok(rulesText.includes("request.auth.token.email == 'shuvoniloy7@gmail.com'"));
  assert.ok(!rulesText.includes('alaminislambepari7@gmail.com'));
});

test('AppConfig and AdminVault enforce validation helpers and strict admin isolation', () => {
  assert.ok(rulesText.includes('function isValidAppConfigDoc('));
  assert.ok(rulesText.includes('function isValidAdminVaultDoc('));
  assert.ok(rulesText.includes('function isValidUsageLog('));
  assert.ok(rulesText.includes("docId == 'usage'"));
  assert.match(rulesText, /match\s+\/adminVault\/\{docId\}\s*\{[\s\S]*?allow\s+get:\s*if\s+isValidId\(docId\)[\s\S]*?isAdmin\(\);/);
  assert.match(rulesText, /match\s+\/adminVault\/\{docId\}\s*\{[\s\S]*?allow\s+list:\s*if\s+false;/);
});

test('User custom skills enforce isValidSkill bounds, owner isolation, and field allowlists', () => {
  assert.ok(rulesText.includes('function isValidSkill('));
  assert.ok(rulesText.includes('data.instructions.size() <= 24000'));
  assert.match(rulesText, /match\s+\/users\/\{userId\}\/skills\/\{skillId\}/);
});


