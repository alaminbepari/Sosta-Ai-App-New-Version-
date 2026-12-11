import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldAcceptPolishedDraft } from './writingAgent';

test('shouldAcceptPolishedDraft accepts valid editorial refinements and rejects truncated output', () => {
  const draft =
    'Artificial intelligence is transforming modern software teams by automating repetitive coding and writing tasks while keeping humans in control of final decisions.';

  assert.equal(shouldAcceptPolishedDraft(draft, ''), false);
  assert.equal(shouldAcceptPolishedDraft(draft, 'Too short.'), false);
  assert.equal(
    shouldAcceptPolishedDraft(
      draft,
      'Artificial intelligence is reshaping modern software teams—automating repetitive workflows while keeping humans firmly in charge of architecture and final decisions.'
    ),
    true
  );
});
