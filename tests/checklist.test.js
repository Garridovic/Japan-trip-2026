import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseChecklist, serializeChecklist, validateChecklist, groupChecklist, deletedThings, progress, createChecklistStore,
  migrateChecklist, upgradeData, MAX_OWN_ITEMS, MAX_LISTS, MAX_CHARS, MAX_DELETED_OWN
} from '../js/modules/checklist.js';

const data = JSON.parse(await readFile(new URL('../data/global/checklist.json', import.meta.url), 'utf8'));
const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), map }; };
const setup = (storage = memory()) => {
  let next = 0;
  const store = createChecklistStore(data, storage, { key: 'k', makeId: (prefix) => `${prefix}${(next += 1)}`, now: () => 1000 });
  return { storage, store };
};
const reload = (storage) => createChecklistStore(data, storage, { key: 'k' });
const list = (store, id) => store.groups().find((group) => group.id === id);
const texts = (store, id) => list(store, id).items.map((item) => item.text);
const ids = (store, id) => list(store, id).items.map((item) => item.id);
const labels = (store) => store.groups().map((group) => group.label);
const FACTORY = labels(setup().store);

// Ids already published: ticks and edits are stored against them, so they can never disappear or be reused.
const PUBLISHED = ['pasaporte', 'visit-japan-web', 'seguro', 'reservas-offline', 'tarjeta', 'efectivo', 'cargador', 'adaptador', 'bateria', 'ropa-abrigo', 'calzado', 'paraguas', 'medicinas', 'bolsa-basura', 'sim', 'descargar-guia', 'mapas-offline', 'avisar-banco', 'tarjeta-ic', 'sellos', 'efectivo-templos', 'cargar-moviles'];

test('the app lists are valid, keep every published id and split the luggage in three', () => {
  assert.deepEqual(validateChecklist(data), []);
  PUBLISHED.forEach((id) => assert.ok(data.items.some((item) => item.id === id), id));
  assert.deepEqual(FACTORY, ['Documentos y dinero', 'Mochila personal', 'Maleta de cabina', 'Maleta facturada', 'Antes de salir', 'Durante el viaje', 'Mis cosas']);
  const { store } = setup();
  assert.ok(ids(store, 'mochila').includes('bateria'), 'a power bank never goes in the hold');
  ['mochila', 'cabina', 'facturada'].forEach((id) => assert.ok(list(store, id).items.length >= 6, id));
});

test('validateChecklist reports bad ids, duplicates, unknown groups and empty texts', () => {
  const problems = validateChecklist({ groups: [{ id: 'a', label: 'A' }], items: [{ id: 'x', group: 'zzz', text: '' }, { id: 'x', group: 'a', text: 't' }, { id: 'Bad Id', group: 'a', text: 't' }] }).join('\n');
  assert.match(problems, /unknown group zzz/);
  assert.match(problems, /missing text/);
  assert.match(problems, /duplicate id/);
  assert.match(problems, /invalid id/);
});

test('parse is forgiving with corrupt or hostile storage', () => {
  for (const raw of [null, '', 'nope', '[]', '{"done":"x","items":5,"lists":[]}', '{"items":{"a":{"own":true,"text":"  "},"b":null},"lists":{"__proto__":{"name":"x"}}}']) {
    const state = parseChecklist(raw);
    assert.equal(state.done.size, 0);
    assert.deepEqual(Object.keys(state.items), []);
    assert.deepEqual(Object.keys(state.lists), []);
  }
});

test('nothing is stored about the app lists until the user changes them', () => {
  const { storage, store } = setup();
  store.toggle('pasaporte');
  assert.deepEqual(JSON.parse(storage.getItem('k')), { lists: {}, items: {}, done: ['pasaporte'] });
  assert.deepEqual(progress(store.groups()), { done: 1, total: data.items.length });
});

test('add works in any list, without repeats inside it, and survives a reload', () => {
  const { storage, store } = setup();
  assert.deepEqual(store.add('  Cámara  '), { id: 'c1', text: 'Cámara', list: 'mis' });
  assert.deepEqual(store.add('cámara'), { error: 'duplicate' });
  assert.deepEqual(store.add('   '), { error: 'empty' });
  assert.equal(store.add('Cámara', 'documentos').list, 'documentos', 'the same text can live in another list');
  assert.equal(texts(reload(storage), 'documentos').at(-1), 'Cámara');
  store.add('x'.repeat(200), 'facturada');
  assert.equal(texts(store, 'facturada').at(-1).length, 80);
});

test('app items can be edited, moved to another list, deleted, recovered and restored; the tick stays', () => {
  const { storage, store } = setup();
  store.toggle('sim');
  assert.equal(store.edit('sim', { text: 'eSIM activada' }), 'ok');
  assert.equal(store.edit('sim', { text: '  ' }), 'empty');
  assert.equal(store.edit('sim', { text: 'avisar al banco del viaje' }), 'duplicate');
  assert.equal(store.edit('sim', { list: 'mochila' }), 'ok');
  assert.equal(texts(reload(storage), 'mochila').at(-1), 'eSIM activada');
  assert.equal(list(store, 'mochila').items.at(-1).changed, true);
  store.remove('sim');
  assert.deepEqual(store.deleted().map((thing) => [thing.id, thing.listLabel]), [['sim', 'Mochila personal']]);
  store.recover('sim');
  assert.ok(list(store, 'mochila').items.find((item) => item.id === 'sim').checked);
  store.revert('sim');
  assert.equal(ids(store, 'antes')[0], 'sim');
  assert.equal(texts(store, 'antes')[0], 'SIM o eSIM contratada');
  assert.deepEqual(JSON.parse(storage.getItem('k')).items, {});
});

test('going back to the app text or list leaves no change stored', () => {
  const { storage, store } = setup();
  store.edit('sim', { text: 'Otra', list: 'mis' });
  store.edit('sim', { text: 'SIM o eSIM contratada', list: 'antes' });
  assert.deepEqual(JSON.parse(storage.getItem('k')).items, {});
});

test('items move inside their list, app and own ones together', () => {
  const { storage, store } = setup();
  store.add('Mía', 'antes');
  assert.equal(store.move('c1', 0), true);
  assert.equal(ids(store, 'antes')[0], 'c1');
  assert.equal(store.move('c1', -3), false);
  store.move('sim', 99);
  assert.deepEqual(ids(reload(storage), 'antes'), ['c1', 'descargar-guia', 'mapas-offline', 'avisar-banco', 'sim']);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('k')).items).sort(), ['c1', 'sim'], 'only the moved ones are stored');
});

test('moving many times into the same gap renumbers instead of colliding', () => {
  const { store } = setup();
  for (let turn = 0; turn < 80; turn += 1) store.move(ids(store, 'documentos')[2], 1);
  const positions = list(store, 'documentos').items.map((item) => item.pos);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.equal(new Set(positions).size, positions.length);
});

test('lists can be created, renamed, reordered, deleted, recovered and restored', () => {
  const { storage, store } = setup();
  assert.deepEqual(store.addList('Regalos'), { id: 'l1', label: 'Regalos' });
  assert.deepEqual(store.addList('regalos'), { error: 'duplicate' });
  assert.deepEqual(store.addList(' '), { error: 'empty' });
  store.add('Té', 'l1');
  assert.equal(store.renameList('antes', 'Pendientes'), 'ok');
  assert.equal(store.renameList('antes', 'Regalos'), 'duplicate');
  assert.equal(store.renameList('antes', ''), 'empty');
  assert.equal(store.moveList('l1', 0), true);
  assert.deepEqual(labels(reload(storage)).slice(0, 2), ['Regalos', 'Documentos y dinero']);
  store.toggle('pasaporte');
  store.removeList('documentos');
  store.removeList('mis');
  assert.ok(!labels(store).includes('Documentos y dinero') && !labels(store).includes('Mis cosas'));
  assert.equal(progress(store.groups()).done, 0, 'a deleted list does not count');
  assert.deepEqual(store.deleted().map((thing) => [thing.kind, thing.id]), [['list', 'documentos'], ['list', 'mis']]);
  store.recoverList('documentos');
  assert.equal(progress(store.groups()).done, 1);
  store.revertList('antes');
  assert.ok(labels(store).includes('Antes de salir'));
  store.removeList('l1');
  assert.equal(store.deleted().find((thing) => thing.id === 'l1').items, 1);
});

test('«restore the original lists» undoes every change to the app ones and keeps the user\'s', () => {
  const { store } = setup();
  store.addList('Regalos');
  store.add('Té', 'l1');
  store.add('Mía', 'antes');
  store.toggle('sim');
  store.renameList('antes', 'Pendientes');
  store.removeList('durante');
  store.edit('sim', { text: 'Otra' });
  store.remove('pasaporte');
  store.moveList('mis', 0);
  store.restoreAll();
  assert.deepEqual(labels(store), [...FACTORY, 'Regalos']);
  assert.deepEqual(texts(store, 'antes'), ['SIM o eSIM contratada', 'Guía descargada para usar sin conexión (Viaje → estado sin conexión)', 'Mapa de cada ciudad guardado sin conexión', 'Avisar al banco del viaje', 'Mía']);
  assert.ok(ids(store, 'documentos').includes('pasaporte'));
  assert.ok(list(store, 'antes').items[0].checked);
  assert.deepEqual(texts(store, 'l1'), ['Té']);
});

test('every list can be deleted and the app still shows a consistent state', () => {
  const { store } = setup();
  store.groups().forEach((group) => store.removeList(group.id));
  assert.deepEqual(store.groups(), []);
  assert.deepEqual(progress(store.groups()), { done: 0, total: 0 });
  store.restoreAll();
  assert.deepEqual(labels(store), FACTORY);
});

test('a newer app version reaches what the user did not change', () => {
  const newer = {
    groups: [...data.groups, { id: 'regreso', label: 'Al volver' }],
    items: [...data.items.map((item) => (item.id === 'sim' || item.id === 'seguro' ? { ...item, text: `${item.text} (nuevo)` } : item.id === 'efectivo' || item.id === 'tarjeta' ? { ...item, retired: true } : item)), { id: 'nuevo', group: 'antes', text: 'Nuevo' }]
  };
  const state = parseChecklist(JSON.stringify({ items: { seguro: { text: 'Mi seguro', t: 1 }, tarjeta: { text: 'Mi tarjeta', t: 1 } }, done: ['efectivo'] }));
  const groups = groupChecklist(newer, state);
  const all = Object.fromEntries(groups.flatMap((group) => group.items).map((item) => [item.id, item.text]));
  assert.equal(all.sim, 'SIM o eSIM contratada (nuevo)');
  assert.equal(all.seguro, 'Mi seguro');
  assert.equal(all.nuevo, 'Nuevo');
  assert.equal(all.tarjeta, 'Mi tarjeta', 'a retired item the user changed stays');
  assert.equal(all.efectivo, undefined, 'a retired item nobody changed goes away');
  assert.equal(groups.at(-1).label, 'Al volver');
  assert.deepEqual(deletedThings(newer, state), []);
});

test('limits: own items, lists and total size', () => {
  const { store } = setup();
  let added = 0;
  while (!store.add(`cosa ${added}`).error) added += 1;
  assert.ok(added <= MAX_OWN_ITEMS && added >= 150, String(added));
  assert.deepEqual(store.add('una más'), { error: 'full' });
  const big = setup().store;
  let long = 0;
  while (!big.add(`${long} ${'x'.repeat(76)}`).error) long += 1;
  assert.ok(serializeChecklist(big.state()).length < MAX_CHARS + 200);
  const many = setup().store;
  let n = 0;
  while (!many.addList(`Lista ${n}`).error) n += 1;
  assert.equal(many.groups().length, MAX_LISTS);
});

test('deleted own things are kept only up to a limit', () => {
  let clock = 0;
  let next = 0;
  const store = createChecklistStore(data, memory(), { makeId: () => `c${(next += 1)}`, now: () => (clock += 1) });
  for (let n = 0; n < MAX_DELETED_OWN + 5; n += 1) { store.add(`cosa ${n}`); store.remove(`c${n + 1}`); }
  assert.equal(store.deleted().length, MAX_DELETED_OWN);
  assert.ok(!store.state().items.c1);
});

test('a change starts from what is stored, so it never overwrites what the account sync brought', () => {
  const { storage, store } = setup();
  store.add('Uno');
  const synced = parseChecklist(storage.getItem('k'));
  synced.items.c9 = { own: true, list: 'mis', text: 'Del otro móvil', pos: 99999 };
  storage.setItem('k', serializeChecklist(synced));
  store.edit('c1', { text: 'Uno bis' });
  assert.deepEqual(texts(reload(storage), 'mis'), ['Uno bis', 'Del otro móvil']);
});

test('migration keeps ticks, hidden items, own items and their order, and is repeatable', () => {
  const old = JSON.stringify({
    checked: ['pasaporte', 'cargador', 'c2'],
    removed: ['seguro'],
    custom: [{ id: 'c1', text: 'Uno', group: 'mis' }, { id: 'c2', text: 'Dos', group: 'mis', updatedAt: 7 }, { id: 'c3', text: 'En maleta', group: 'maleta' }],
    order: ['c2', 'c1', 'c3'], orderAt: 9
  });
  const converted = migrateChecklist(old);
  assert.equal(migrateChecklist(old), converted);
  const state = parseChecklist(converted);
  const groups = groupChecklist(data, state);
  const find = (id) => groups.find((group) => group.id === id);
  assert.deepEqual(find('mis').items.map((item) => [item.text, item.checked]), [['Dos', true], ['Uno', false]]);
  assert.equal(find('mochila').items.at(-1).text, 'En maleta');
  assert.ok(find('mochila').items.find((item) => item.id === 'cargador').checked);
  assert.ok(!find('documentos').items.some((item) => item.id === 'seguro'));
  assert.deepEqual(deletedThings(data, state).map((thing) => thing.id), ['seguro']);
  assert.equal(migrateChecklist('{bad'), null);
  assert.deepEqual(upgradeData({ 'checklist-v1': old, other: 'x' }), { other: 'x', 'checklists-v2': converted });
  assert.deepEqual(upgradeData({ 'checklist-v1': old, 'checklists-v2': 'newer' }), { 'checklists-v2': 'newer' });
});
