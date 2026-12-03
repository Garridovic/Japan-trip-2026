import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { opensKeyboard } from '../js/modules/keyboard-sheet.js';

const css = async () => (await Promise.all(['styles', 'theme'].map((name) => readFile(new URL(`../assets/${name}.css`, import.meta.url), 'utf8')))).join('\n');

test('every focus ring takes the shared colour: no blue left, in any rule', async () => {
  const rules = (await css()).split('\n').filter((line) => /:focus(-visible|-within)?[^{]*\{[^}]*outline:/.test(line));
  assert.ok(rules.length > 10);
  for (const rule of rules) assert.match(rule, /outline: ?([23]px solid (var\(--focus-ring\)|transparent))/, rule);
});

test('there is a default ring, so no control falls back to the blue of the browser, and an inner one for fields', async () => {
  const text = await css();
  assert.match(text, /--focus-ring: var\(--accent\)/);
  assert.match(text, /^:where\(:focus-visible\) \{ outline: 3px solid var\(--focus-ring\)/m);
  assert.match(text, /textarea, select\):focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
});

test('only fields that are typed in open the keyboard', () => {
  const input = (type, extra = {}) => ({ tagName: 'INPUT', type, ...extra });
  for (const type of ['text', 'search', 'email', 'password', 'number', 'tel', 'url']) assert.equal(opensKeyboard(input(type)), true, type);
  for (const type of ['checkbox', 'radio', 'file', 'range', 'button', 'submit']) assert.equal(opensKeyboard(input(type)), false, type);
  assert.equal(opensKeyboard({ tagName: 'TEXTAREA' }), true);
  assert.equal(opensKeyboard({ tagName: 'TEXTAREA', readOnly: true }), false); // «copiar» selects a read-only text
  assert.equal(opensKeyboard({ tagName: 'SELECT' }), false);
  assert.equal(opensKeyboard({ tagName: 'BUTTON' }), false);
  assert.equal(opensKeyboard(null), false);
});
