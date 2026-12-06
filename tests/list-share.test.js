import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findCode, parseLines, shareLink, looksSensitive, cleanShared, createShare, deleteShare, fetchShare, shareRegistry } from '../js/modules/list-share.js';
import { createChecklistStore, MAX_OWN_ITEMS } from '../js/modules/checklist.js';
import { mergeValue } from '../js/modules/sync-merge.js';

const data = JSON.parse(readFileSync(new URL('../data/global/checklist.json', import.meta.url), 'utf8'));
const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) }; };
let count = 0;
const makeStore = (storage = memory()) => createChecklistStore(data, storage, { makeId: (p) => `${p}${count += 1}`, now: () => 1000 + count });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const CODE = 'ABCDEFGH23';

test('pasted text: one thing per line; bullets, numbers and boxes go; ticks stay', () => {
  const { items, repeated, cut } = parseLines('## Maleta\n- [ ] Adaptador\n- [x] Cargador\n• Toalla\n1. Gorra\n☑ Mapa\n✅ Guía\n\n  * toalla \n3 yenes\n[] Llaves\r\n' + 'a'.repeat(99));
  assert.deepEqual(items.map((i) => i.text), ['Adaptador', 'Cargador', 'Toalla', 'Gorra', 'Mapa', 'Guía', '3 yenes', 'Llaves', 'a'.repeat(80)]);
  assert.deepEqual(items.filter((i) => i.done).map((i) => i.text), ['Cargador', 'Mapa', 'Guía']);
  assert.equal(repeated, 1);
  assert.equal(cut, 1);
});

test('the link opens Viaje with the code, and the code is found inside a whole message', () => {
  const url = shareLink(CODE, 'https://garridovic.github.io/Japan-trip-2026/index.html?city=kyoto');
  assert.equal(url, `https://garridovic.github.io/Japan-trip-2026/?view=viaje&lista=${CODE}`);
  assert.equal(findCode(`Mira: ${url} 👍`), CODE);
  for (const bad of ['lista de la compra', CODE, '?lista=abc', `?lista=${CODE}XY`]) assert.equal(findCode(bad), null, bad);
});

test('a hint for things that look like a PIN, a password or a booking', () => {
  assert.equal(looksSensitive(['PIN 4821']), true);
  assert.equal(looksSensitive(['Reserva 123456']), true);
  assert.equal(looksSensitive(['Pasaporte en vigor', 'Reservar mesa', 'Pinzas']), false);
  assert.equal(looksSensitive(data.items.map((i) => i.text)), false, 'the lists of the app raise no warning');
});

test('what arrives from a link is trimmed and checked', () => {
  assert.deepEqual(cleanShared({ name: ' Compras ', items: [' a ', 3, '', 'b'], owner: 'x' }), { name: 'Compras', items: ['a', 'b'] });
  assert.equal(cleanShared({ name: '', items: ['a'] }), null);
  assert.equal(cleanShared({ name: 'x', items: [] }), null);
});

test('creating sends only name and texts with the session token, renewing a rejected one once', async () => {
  const calls = [];
  const fetchFn = async (url, options) => { calls.push(options); return calls.length === 1 ? json({}, 401) : json({ code: CODE, expires: 99 }, 201); };
  const result = await createShare({ name: 'L', items: ['a'] }, { getIdToken: async ({ fresh }) => (fresh ? 'new' : 'old'), fetchFn });
  assert.deepEqual(result, { ok: true, code: CODE, expires: 99 });
  assert.deepEqual(calls.map((c) => c.headers.authorization), ['Bearer old', 'Bearer new']);
  assert.deepEqual(JSON.parse(calls[0].body), { name: 'L', items: ['a'] });
});

test('failures have a reason; withdrawing something already gone is fine', async () => {
  const getIdToken = async () => 't';
  const offline = async () => { throw new TypeError('offline'); };
  assert.equal((await createShare({ name: 'L', items: ['a'] }, { getIdToken, fetchFn: async () => json({}, 429) })).reason, 'limit');
  assert.equal((await createShare({ name: 'L', items: ['a'] }, { getIdToken: async () => { throw new Error('login_required'); }, fetchFn: offline })).reason, 'login');
  const lost = await createShare({ name: 'L', items: ['a'] }, { getIdToken: async () => { throw Object.assign(new Error('x'), { reason: 'session', code: 'invalid_grant' }); }, fetchFn: offline });
  assert.deepEqual([lost.reason, lost.detail], ['login', 'invalid_grant']);
  assert.equal((await createShare({ name: 'L', items: ['a'] }, { getIdToken: async () => { throw Object.assign(new Error('x'), { reason: 'offline' }); }, fetchFn: offline })).reason, 'offline');
  assert.equal((await fetchShare(CODE, { fetchFn: offline })).reason, 'offline');
  assert.equal((await fetchShare(CODE, { fetchFn: async () => json({}, 404) })).reason, 'missing');
  assert.equal((await deleteShare(CODE, { getIdToken, fetchFn: async () => json({}, 404) })).ok, true);
  assert.equal((await deleteShare(CODE, { getIdToken, fetchFn: async () => json({}, 403) })).reason, 'owner');
});

test('the phone remembers its links until they expire', () => {
  let time = 10;
  const links = shareRegistry(memory(), { now: () => time });
  links.add(CODE, { list: 'mis', name: 'Mis cosas', expires: 50 });
  assert.equal(links.forList('mis').code, CODE);
  time = 60;
  assert.equal(links.forList('mis'), null);
});

test('adding many: new or existing list, no repeats, ticks, and a clean undo', () => {
  const store = makeStore();
  const before = store.groups();
  const made = store.addMany([{ text: 'Uno', done: false }, { text: 'Dos', done: true }, { text: 'uno', done: false }], { name: 'Pegada' });
  assert.equal(made.added.length, 2);
  assert.equal(made.repeated, 1);
  assert.deepEqual(store.groups().at(-1).items.map((i) => [i.text, i.checked]), [['Uno', false], ['Dos', true]]);
  assert.equal(store.addMany([{ text: 'x' }], { name: 'pegada' }).error, 'duplicate');
  assert.equal(store.addMany([{ text: 'x' }], { name: ' ' }).error, 'empty');
  const merged = store.addMany([{ text: 'DOS' }, { text: 'Tres' }], { listId: made.list });
  assert.deepEqual([merged.added.length, merged.repeated], [1, 1]);
  store.discard(merged);
  store.discard(made);
  assert.deepEqual(store.groups(), before);
  assert.equal(store.deleted().length, 0);
});

test('adding many stops at the limit and says how many did not fit', () => {
  const store = makeStore();
  const result = store.addMany(Array.from({ length: MAX_OWN_ITEMS + 5 }, (_, i) => ({ text: `c${i}` })), { name: 'Grande' });
  assert.equal(result.added.length, MAX_OWN_ITEMS);
  assert.equal(result.left, 5);
});

test('an undone paste does not come back from the account', () => {
  const storage = memory();
  const store = makeStore(storage);
  store.toggle('pasaporte');
  const made = store.addMany([{ text: 'Temporal', done: true }], { name: 'Pegada' });
  const synced = storage.getItem('checklists-v2');
  store.discard(made);
  const merged = JSON.parse(mergeValue('checklists-v2', synced, storage.getItem('checklists-v2'), synced));
  assert.deepEqual([merged.lists, merged.items, merged.done], [{}, {}, ['pasaporte']]);
});

test('resetting a list: exactly what comes in, in order, without the old ticks, and undo puts it back', () => {
  const storage = memory();
  const store = makeStore(storage);
  store.add('Mía', 'mochila');
  const mochila = () => store.groups().find((list) => list.id === 'mochila').items;
  const factory = mochila()[0];
  store.toggle(factory.id);
  store.toggle('pasaporte');
  const before = mochila();
  const result = store.replaceList('mochila', [{ text: 'Nueva' }, { text: factory.text.toUpperCase() }, { text: 'nueva' }]);
  assert.equal(result.count, 2);
  assert.equal(result.removed, before.length - 1);
  assert.deepEqual(mochila().map((i) => [i.text, i.checked]), [['Nueva', false], [factory.text.toUpperCase(), false]]);
  assert.equal(mochila()[1].id, factory.id, 'a thing with the same text keeps its identity');
  assert.ok(store.state().done.has('pasaporte'), 'other lists keep their ticks');
  const synced = storage.getItem('checklists-v2');
  store.restore(result);
  assert.deepEqual(mochila(), before);
  const merged = mergeValue('checklists-v2', synced, storage.getItem('checklists-v2'), synced);
  const other = memory();
  other.setItem('checklists-v2', merged);
  assert.deepEqual(makeStore(other).groups(), store.groups(), 'the undo survives the account sync');
});

test('a reset that does not fit changes nothing', () => {
  const store = makeStore();
  store.addMany(Array.from({ length: MAX_OWN_ITEMS - 1 }, (_, i) => ({ text: `c${i}` })), { name: 'Grande' });
  const before = store.groups();
  assert.equal(store.replaceList('mis', [{ text: 'a' }, { text: 'b' }]).error, 'full');
  assert.deepEqual(store.groups(), before);
  assert.equal(store.replaceList('mis', []).error, 'empty');
});
