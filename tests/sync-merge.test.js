import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeData, mergeValue, sameData } from '../js/modules/sync-merge.js';
import { SYNCED_KEYS } from '../js/modules/user-data.js';

const V = 'visited-v1';
const F = 'japan-trip:phrase-favorites';
const C = 'checklists-v2';
const json = (value) => JSON.stringify(value);

test('first login (empty base) is a plain union: nothing is lost on either side', () => {
  const merged = mergeData(SYNCED_KEYS, {}, { [V]: json({ kyoto: ['a', 'b'] }), [F]: json(['x']) }, { [V]: json({ kyoto: ['b', 'c'], osaka: ['d'] }), [F]: json(['y']) });
  assert.deepEqual(JSON.parse(merged[V]), { kyoto: ['a', 'b', 'c'], osaka: ['d'] });
  assert.deepEqual(JSON.parse(merged[F]), ['x', 'y']);
});

test('a removal on one side is honoured when the other side did not touch the item', () => {
  const base = { [V]: json({ kyoto: ['a', 'b'] }) };
  const local = { [V]: json({ kyoto: ['a'] }) }; // unmarked b here
  const remote = { [V]: json({ kyoto: ['a', 'b'] }) };
  assert.deepEqual(JSON.parse(mergeData(SYNCED_KEYS, base, local, remote)[V]), { kyoto: ['a'] });
  assert.deepEqual(JSON.parse(mergeData(SYNCED_KEYS, base, remote, local)[V]), { kyoto: ['a'] });
});

test('removed on one side stays removed; removed on both sides is gone; never-seen items are kept', () => {
  assert.deepEqual(JSON.parse(mergeValue(F, json(['x']), json([]), json(['x']))), []);
  assert.deepEqual(JSON.parse(mergeValue(F, json(['x']), json([]), json([]))), []);
  // an item added on one side while the other removed a different one
  assert.deepEqual(JSON.parse(mergeValue(F, json(['x']), json(['x', 'n']), json([]))), ['n']);
});

test('additions on both sides are combined with a non-empty base', () => {
  assert.deepEqual(JSON.parse(mergeValue(F, json(['a']), json(['a', 'b']), json(['a', 'c']))), ['a', 'b', 'c']);
});

const lists = (value = {}) => json({ lists: {}, items: {}, done: [], ...value });
const own = (text, extra = {}) => ({ own: true, list: 'mis', text, pos: 1, t: 1, ...extra });
const both = (base, a, b) => [JSON.parse(mergeValue(C, base, a, b)), JSON.parse(mergeValue(C, base, b, a))];

test('checklists: ticks, new things and deletions from both phones are combined', () => {
  const base = lists({ done: ['pasaporte'] });
  const local = lists({ done: ['pasaporte', 'cargador'], items: { c1: own('Una') } });
  const remote = lists({ done: ['sim'], items: { c2: own('Otra'), seguro: { del: true, t: 2 } }, lists: { l1: { own: true, name: 'Regalos', t: 2 } } });
  for (const merged of both(base, local, remote)) {
    assert.deepEqual(merged.done, ['cargador', 'sim']);
    assert.deepEqual(Object.keys(merged.items), ['c1', 'c2', 'seguro']);
    assert.equal(merged.lists.l1.name, 'Regalos');
  }
});

test('checklists: different changes to the same thing both survive; the same field goes to the newest', () => {
  const base = lists({ items: { c1: own('Una') }, lists: { antes: { name: 'A', t: 1 } } });
  const local = lists({ items: { c1: own('Una', { pos: 5, t: 9 }) }, lists: { antes: { name: 'Local', t: 3 } } });
  const remote = lists({ items: { c1: own('Una bis', { t: 4 }) }, lists: { antes: { name: 'Remota', t: 8 } } });
  for (const merged of both(base, local, remote)) {
    assert.deepEqual(merged.items.c1, own('Una bis', { pos: 5, t: 9 }));
    assert.equal(merged.lists.antes.name, 'Remota');
  }
});

test('checklists: deleting wins over editing, and restoring an app thing reaches the other phone', () => {
  const base = lists({ items: { sim: { text: 'eSIM', t: 1 } }, lists: { antes: { name: 'A', t: 1 } } });
  const edited = lists({ items: { sim: { text: 'eSIM nueva', t: 9 } }, lists: { antes: { name: 'A', t: 1 } } });
  const deleted = lists({ items: { sim: { text: 'eSIM', del: true, t: 5 } }, lists: { antes: { name: 'A', t: 1 } } });
  for (const merged of both(base, edited, deleted)) assert.deepEqual(merged.items.sim, { text: 'eSIM nueva', del: true, t: 9 });
  for (const merged of both(base, base, lists())) assert.deepEqual([merged.items, merged.lists], [{}, {}]);
});

test('corrupt or unknown data is never invented or overwritten', () => {
  assert.equal(mergeValue(V, undefined, '{bad', json({ kyoto: ['a'] })), '{bad');
  assert.equal(mergeValue('other-key', undefined, 'L', 'R'), 'L');
  assert.equal(mergeValue(V, undefined, null, json({ kyoto: ['a'] })), json({ kyoto: ['a'] }));
});

test('only the requested keys are merged and lodging notes never appear', () => {
  const merged = mergeData(SYNCED_KEYS, {}, { 'japan-trip:lodging-private': 'PIN', [F]: json(['a']) }, {});
  assert.deepEqual(Object.keys(merged), [F]);
});

test('sameData ignores key order and whitespace', () => {
  assert.ok(sameData([V], { [V]: '{"a":["x"]}' }, { [V]: '{ "a": ["x"] }' }));
  assert.ok(!sameData([V], { [V]: '{"a":["x"]}' }, { [V]: '{"a":["y"]}' }));
});
