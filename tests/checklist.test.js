import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseChecklist, serializeChecklist, validateChecklist, groupChecklist, progress, createChecklistStore } from '../js/modules/checklist.js';

const data = JSON.parse(await readFile(new URL('../data/global/checklist.json', import.meta.url), 'utf8'));
const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), map }; };

test('the base checklist is valid and has the essentials', () => {
  assert.deepEqual(validateChecklist(data), []);
  ['pasaporte', 'cargador', 'ropa-abrigo'].forEach((id) => assert.ok(data.items.some((item) => item.id === id), id));
});

test('validateChecklist reports bad ids, duplicates, unknown groups and empty texts', () => {
  const problems = validateChecklist({ groups: [{ id: 'a' }], items: [{ id: 'x', group: 'zzz', text: '' }, { id: 'x', group: 'a', text: 't' }, { id: 'Bad Id', group: 'a', text: 't' }] }).join('\n');
  assert.match(problems, /unknown group zzz/);
  assert.match(problems, /missing text/);
  assert.match(problems, /duplicate id/);
  assert.match(problems, /invalid id/);
});

test('parse is forgiving with corrupt or hostile storage', () => {
  for (const raw of [null, '', 'nope', '[]', '{"checked":"x","custom":5}', '{"custom":[{"id":1,"text":"x"},{"id":"a","text":"   "}]}']) {
    const state = parseChecklist(raw);
    assert.equal(state.checked.size, 0);
    assert.equal(state.custom.length, 0);
  }
});

test('toggle, add, remove and uncheck persist and notify', () => {
  const storage = memory();
  const store = createChecklistStore(storage, 'k', () => 'c1');
  let notified = 0;
  store.subscribe(() => { notified += 1; });
  assert.equal(store.toggle('pasaporte'), true);
  assert.deepEqual(store.add('  Cámara  '), { id: 'c1', text: 'Cámara', group: 'mis' });
  assert.equal(store.add('cámara'), null, 'no duplicates (case-insensitive)');
  assert.equal(store.add('   '), null);
  store.toggle('c1');
  assert.equal(notified, 3);
  const reloaded = createChecklistStore(storage, 'k');
  assert.ok(reloaded.state().checked.has('pasaporte') && reloaded.state().checked.has('c1'));
  reloaded.remove('c1');
  assert.equal(reloaded.state().custom.length, 0);
  assert.ok(!reloaded.state().checked.has('c1'));
  reloaded.remove('cargador');
  assert.ok(reloaded.state().removed.has('cargador'));
  assert.ok(!groupChecklist(data, reloaded.state()).flatMap((g) => g.items).some((i) => i.id === 'cargador'));
  reloaded.restoreBase();
  assert.ok(groupChecklist(data, reloaded.state()).flatMap((g) => g.items).some((i) => i.id === 'cargador'));
  reloaded.uncheckAll();
  assert.equal(reloaded.state().checked.size, 0);
});

test('progress counts checked items over visible items; custom items are capped in length', () => {
  const store = createChecklistStore(memory(), 'k', () => 'x1');
  store.toggle('pasaporte');
  store.add('x'.repeat(200));
  const groups = groupChecklist(data, store.state());
  const { done, total } = progress(groups);
  assert.equal(done, 1);
  assert.equal(total, data.items.length + 1);
  assert.equal(store.state().custom[0].text.length, 80);
});

test('serialize round-trips', () => {
  const store = createChecklistStore(memory(), 'k', () => 'c9');
  store.add('Algo'); store.toggle('sim'); store.remove('bateria');
  const back = parseChecklist(serializeChecklist(store.state()));
  assert.deepEqual([...back.checked], ['sim']);
  assert.deepEqual(back.custom.map((c) => c.text), ['Algo']);
  assert.deepEqual([...back.removed], ['bateria']);
});

const ids = (store) => groupChecklist(data, store.state()).find(({ id }) => id === 'mis').items.map((item) => item.id);
const threeItems = (storage = memory()) => {
  let next = 0;
  const store = createChecklistStore(storage, 'k', () => `c${(next += 1)}`, () => 1000);
  ['Uno', 'Dos', 'Tres'].forEach((text) => store.add(text));
  return store;
};

test('edit changes the text of an own item, keeps its tick and rejects empty or repeated texts', () => {
  const storage = memory();
  const store = threeItems(storage);
  store.toggle('c2');
  assert.equal(store.edit('c2', '  Cámara  '), 'ok');
  assert.equal(store.edit('c2', '   '), 'empty');
  assert.equal(store.edit('c2', 'uno'), 'duplicate');
  assert.equal(store.edit('c2', 'CÁMARA'), 'ok', 'its own text in another case is not a duplicate');
  assert.equal(store.edit('pasaporte', 'x'), 'missing', 'base items cannot be edited');
  const back = parseChecklist(storage.getItem('k'));
  assert.deepEqual(back.custom[1], { id: 'c2', text: 'CÁMARA', group: 'mis', updatedAt: 1000 });
  assert.ok(back.checked.has('c2'));
});

test('move reorders own items, stays inside the list and survives a reload', () => {
  const storage = memory();
  const store = threeItems(storage);
  assert.equal(store.move('c3', 0), true);
  assert.deepEqual(ids(store), ['c3', 'c1', 'c2']);
  assert.equal(store.move('c3', -4), false);
  assert.equal(store.move('c2', 99), false, 'already last');
  assert.equal(store.move('pasaporte', 0), false);
  assert.deepEqual(ids(createChecklistStore(storage, 'k')), ['c3', 'c1', 'c2']);
  store.add('Cuatro');
  assert.deepEqual(ids(store), ['c3', 'c1', 'c2', 'c4'], 'new items go to the end');
});

test('restore undoes a deletion: same place and same tick', () => {
  const store = threeItems();
  store.move('c3', 0);
  store.toggle('c1');
  const removed = store.remove('c1');
  assert.deepEqual(ids(store), ['c3', 'c2']);
  assert.equal(store.restore(removed), true);
  assert.deepEqual(ids(store), ['c3', 'c1', 'c2']);
  assert.ok(store.state().checked.has('c1'));
  assert.equal(store.restore(removed), false, 'only once');
});

test('a change starts from what is stored, so it never overwrites what the account sync brought', () => {
  const storage = memory();
  const store = threeItems(storage);
  const synced = parseChecklist(storage.getItem('k'));
  synced.custom.push({ id: 'c9', text: 'Del otro móvil', group: 'mis' });
  storage.setItem('k', serializeChecklist(synced));
  store.edit('c1', 'Uno bis');
  assert.deepEqual(parseChecklist(storage.getItem('k')).custom.map((item) => item.text), ['Uno bis', 'Dos', 'Tres', 'Del otro móvil']);
});
