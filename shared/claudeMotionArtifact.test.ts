import assert from 'node:assert/strict';
import test from 'node:test';
import { rebalanceMotionSceneTiming } from './claudeMotionArtifact';

test('rebalanceMotionSceneTiming scales scenes seamlessly to total duration and assigns SFX cues', () => {
  const scenes = rebalanceMotionSceneTiming(
    [
      { id: 's1', title: 'Intro', startSec: 0, endSec: 2, visualBeat: 'Hook', caption: 'Hello' },
      { id: 's2', title: 'Body', startSec: 2, endSec: 6, visualBeat: 'Demo', caption: 'World' },
      { id: 's3', title: 'Outro', startSec: 6, endSec: 9, visualBeat: 'CTA', caption: 'Bye' },
    ],
    15
  );
  assert.equal(scenes.length, 3);
  assert.equal(scenes[0].startSec, 0);
  assert.equal(scenes[2].endSec, 15);
  assert.ok(scenes.every((s) => Boolean(s.sfxCue) && s.endSec > s.startSec));
});
