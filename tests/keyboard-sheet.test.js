import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardInset } from '../js/modules/keyboard-sheet.js';

test('the covered part of a sheet is what lies below the visible viewport', () => {
  assert.equal(keyboardInset(844, { height: 508, offsetTop: 0, scale: 1 }), 336);
  assert.equal(keyboardInset(844, { height: 508, offsetTop: 200, scale: 1 }), 136); // Safari scrolled to the field
});

test('no keyboard: full height, a toolbar moving, pinch zoom or no visualViewport', () => {
  assert.equal(keyboardInset(844, { height: 844, offsetTop: 0, scale: 1 }), 0);
  assert.equal(keyboardInset(844, { height: 790, offsetTop: 0, scale: 1 }), 0);
  assert.equal(keyboardInset(844, { height: 422, offsetTop: 100, scale: 2 }), 0);
  assert.equal(keyboardInset(844, null), 0);
});
