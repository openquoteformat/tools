import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tweenAt } from '../src/ui/tween.js';

test('the price animation never leaves the range between the old and the new price', () => {
  // a frame time slightly before the start (seen on slow devices) must not overshoot
  for (const elapsed of [-500, -1, 0, 100, 320, 900]) {
    const v = tweenAt(613, 722.08, elapsed, 320);
    assert.ok(v >= 613 && v <= 722.08, `${elapsed} ms -> ${v}`);
  }
  assert.equal(tweenAt(613, 722.08, -50, 320), 613);
  assert.equal(tweenAt(613, 722.08, 400, 320), 722.08);
});
