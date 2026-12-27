import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSkipOrAssumePrompt,
  needsPreBuildClarification,
  parseClarifyResponse,
} from './clarifyProtocol';

test('parseClarifyResponse extracts structured clarify JSON block cleanly and strips raw JSON from prose', () => {
  const raw = [
    'কাজ শুরু করার আগে আপনার থেকে কয়েকটি তথ্য দরকার:',
    '',
    '```clarify',
    JSON.stringify({
      kind: 'questions',
      questions: [
        {
          id: 'q1',
          question: 'ল্যাণ্ডিং পেজটি কিসের জন্য?',
          options: ['অনলাইন শপ', 'সার্ভিস / এজেন্সি', 'পোর্টফোলিও'],
        },
        {
          id: 'q2',
          question: 'ভিজিটর এসে মূলত কী করবে?',
          options: ['পণ্য কিনবে', 'মেসেজ / কল করবে', 'ফর্ম পূরণ করবে'],
        },
      ],
      allowCustom: true,
      allowSkip: true,
    }),
    '```',
  ].join('\n');

  const parsed = parseClarifyResponse(raw, false);
  assert.equal(parsed.hasOpenClarifyFence, false);
  assert.equal(parsed.prose, 'কাজ শুরু করার আগে আপনার থেকে কয়েকটি তথ্য দরকার:');
  assert.ok(parsed.clarify);
  assert.equal(parsed.clarify?.kind, 'questions');
  assert.equal(parsed.clarify?.questions.length, 2);
  assert.deepEqual(parsed.clarify?.questions[0].options, [
    'অনলাইন শপ',
    'সার্ভিস / এজেন্সি',
    'পোর্টফোলিও',
  ]);
  assert.equal(parsed.clarify?.allowCustom, true);
  assert.equal(parsed.clarify?.allowSkip, true);
});

test('parseClarifyResponse masks incomplete clarify fence while streaming', () => {
  const partial = 'আগে কিছু প্রশ্ন করি:\n\n```clarify\n{"questions":[{"id":"q1"';
  const parsed = parseClarifyResponse(partial, true);
  assert.equal(parsed.hasOpenClarifyFence, true);
  assert.equal(parsed.prose, 'আগে কিছু প্রশ্ন করি:');
  assert.equal(parsed.clarify, null);
});

test('parseClarifyResponse caps maximum questions to 4 and supports fallback markdown extraction', () => {
  const markdownFallback = [
    'শুরু করার আগে নিচের বিষয়গুলো জানান:',
    '1. পেজটি কিসের জন্য?',
    '- ই-কমার্স স্টোর',
    '- ডিজিটাল এজেন্সি',
    '2. ভিজিটর এসে কী করবে?',
    '- অর্ডার করবে',
    '- ফর্ম পূরণ করবে',
  ].join('\n');

  const parsed = parseClarifyResponse(markdownFallback, false);
  assert.ok(parsed.clarify);
  assert.equal(parsed.clarify?.questions.length, 2);
  assert.equal(parsed.clarify?.questions[0].question, 'পেজটি কিসের জন্য?');
  assert.deepEqual(parsed.clarify?.questions[0].options, [
    'ই-কমার্স স্টোর',
    'ডিজিটাল এজেন্সি',
  ]);
});

test('needsPreBuildClarification asks first on vague landing page requests, skips on "tomar moto banao" or plan approval', () => {
  assert.equal(
    needsPreBuildClarification({
      prompt: 'Amar ekta landing page banau',
      mode: 'chat',
      history: [],
    }),
    true
  );

  assert.equal(isSkipOrAssumePrompt('Skip kore tomar moto kore banao'), true);
  assert.equal(
    needsPreBuildClarification({
      prompt: 'Tomar moto banao',
      mode: 'coding',
      history: [{ role: 'assistant', content: '```clarify\n{}\n```' }],
    }),
    false
  );

  assert.equal(
    needsPreBuildClarification({
      prompt: 'হ্যাঁ, বানানো শুরু করো',
      mode: 'coding',
      history: [
        { role: 'user', content: 'Amar ekta landing page banau' },
        { role: 'assistant', content: 'Plan summary...\n```clarify\n{"kind":"plan_confirm"}\n```' },
      ],
    }),
    false
  );

  assert.equal(
    needsPreBuildClarification({
      prompt: 'Write a quick JS function to sort numbers',
      mode: 'coding',
      history: [],
    }),
    false
  );
});
