import test from 'node:test';
import assert from 'node:assert/strict';
import { gestureAxis, staysOpen, dropIndex, ACTIONS_PX } from '../js/modules/checklist-gestures.js';

test('a wobble is still a tap or a hold; sideways is a swipe; mostly vertical is a scroll', () => {
  assert.equal(gestureAxis(3, 4), null);
  assert.equal(gestureAxis(20, 5), 'swipe');
  assert.equal(gestureAxis(-20, 5), 'swipe');
  assert.equal(gestureAxis(5, -20), 'scroll');
  assert.equal(gestureAxis(12, 12), 'scroll');
});

test('a swipe opens past a third of the way and closes when pulled back a third', () => {
  assert.equal(staysOpen(ACTIONS_PX * 0.2, false), false);
  assert.equal(staysOpen(ACTIONS_PX * 0.5, false), true);
  assert.equal(staysOpen(ACTIONS_PX * 0.5, true), false);
  assert.equal(staysOpen(ACTIONS_PX * 0.9, true), true);
});

test('dropIndex follows the leading edge of the dragged row over rows of different heights', () => {
  const boxes = [{ top: 0, height: 48 }, { top: 48, height: 96 }, { top: 144, height: 48 }];
  assert.equal(dropIndex(boxes, 0, 0), 0);
  assert.equal(dropIndex(boxes, 0, 40), 0);
  assert.equal(dropIndex(boxes, 0, 60), 1);
  assert.equal(dropIndex(boxes, 0, 130), 2);
  assert.equal(dropIndex(boxes, 2, -60), 1);
  assert.equal(dropIndex(boxes, 2, -130), 0);
});
