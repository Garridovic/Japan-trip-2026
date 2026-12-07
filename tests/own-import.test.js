import test from 'node:test';
import assert from 'node:assert/strict';
import { planImport, countByCity } from '../js/modules/own-import.js';
import { listId, readList, readSharedPlace, createOwnStore, LIST_API, MAX_PLACES } from '../js/modules/own-places.js';
import worker, { parseList, listAddress } from '../worker-mapa/src/index.js';

const ID = 'AbCdEfGhIjKlMnOpQrStUv';
const SHORT = 'https://maps.app.goo.gl/listaDeEjemplo1';
const LONG = `https://www.google.com/maps/@/data=!4m3!11m2!2s${ID}!3e3`;
const env = { ALLOWED_ORIGIN: 'https://garridovic.github.io' };

// Invented data with the shape of Google's answer: arrays by position.
const entry = (name, lat, lng, feature) => [null, [null, null, '', null, 'Dirección', [null, null, lat, lng], ['1', feature]], name, ''];
const answer = (items, total = items.length) => `)]}'\n${JSON.stringify([[[ID], 4, [], ['Autora Inventada', 'foto'], 'Comida', '', null, null, items, [], null, null, total]])}`;
const GOOGLE = answer([entry('Uno', 34.66, 135.49, '-1'), entry('Sin sitio', null, null, '5')], 3);

test('a list address carries its id; a place address does not', () => {
  assert.equal(listId(LONG), ID);
  assert.equal(listId(`https://www.google.com/maps/placelists/list/${ID}`), ID);
  assert.equal(listId('https://www.google.com/maps/place/A/data=!3d34.6!4d135.5'), null);
});

test('the Worker keeps the places and drops who made the list', () => {
  const list = parseList(GOOGLE);
  assert.deepEqual(list, { name: 'Comida', total: 3, places: [
    { name: 'Uno', lat: 34.66, lng: 135.49, cid: '18446744073709551615' },
    { name: 'Sin sitio', lat: null, lng: null, cid: '5' }] });
  assert.ok(!JSON.stringify(list).includes('Autora'));
  assert.equal(parseList('<html>sorry</html>'), null);
  assert.deepEqual(parseList(answer(null, 0)).places, []);
});

test('Worker /lista: asks only Google for a valid id; a refusal is an error, not followed', async () => {
  const call = (query, fetchFn) => worker.fetch(new Request(`https://w.dev/lista?${query}`), env, {}, fetchFn);
  let asked = '';
  const ok = await call(`id=${ID}`, async (url) => { asked = url; return new Response(GOOGLE); });
  assert.equal(asked, listAddress(ID));
  assert.equal((await ok.json()).name, 'Comida');
  assert.equal((await call('id=../x', async () => { throw new Error('not asked'); })).status, 400);
  let calls = 0;
  const blocked = await call(`id=${ID}`, async () => { calls += 1; return new Response('', { status: 302, headers: { location: 'https://www.google.com/sorry' } }); });
  assert.deepEqual([blocked.status, calls], [502, 1]);
});

test('one link: a short link to a list reads the list through the Worker', async () => {
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url);
    return new Response(JSON.stringify(url.startsWith(LIST_API) ? parseList(GOOGLE) : { url: LONG }));
  };
  const outcome = await readSharedPlace(SHORT, { online: () => true, fetchFn });
  assert.equal(asked[1], `${LIST_API}?id=${ID}`);
  assert.deepEqual(outcome.list.places, [{ name: 'Uno', lat: 34.66, lng: 135.49, url: 'https://maps.google.com/?cid=18446744073709551615' }]);
  assert.deepEqual(outcome.list.unplaced.map((item) => item.name), ['Sin sitio']);
  assert.equal(outcome.list.total, 3);
  const reason = async (status, body = '{}') => (await readList(ID, { online: () => true, fetchFn: async () => new Response(body, { status }) })).reason;
  assert.equal(await reason(404), 'listnotfound');
  assert.equal(await reason(502), 'listunavailable');
  assert.equal(await reason(200, '{"places":[]}'), 'listempty');
});

test('the plan sets each city, leaves repeated and far places unticked; saving is one write up to the limit', () => {
  const cities = [{ id: 'tokyo', name: 'Tokio', center: [35.69, 139.77] }, { id: 'osaka', name: 'Osaka', center: [34.675, 135.505] }];
  const here = { name: 'A', lat: 34.67, lng: 135.5 };
  const rows = planImport([here, here, { name: 'B', lat: 35.7, lng: 139.7 }, { name: 'Madrid', lat: 40.4, lng: -3.7 }], [], cities);
  assert.deepEqual(rows.map((row) => row.status), ['new', 'repeated', 'new', 'far']);
  assert.equal(countByCity(['Tokio', 'Osaka', 'Osaka']), '2 en Osaka y 1 en Tokio');
  const data = new Map();
  let writes = 0;
  const store = createOwnStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { writes += 1; data.set(k, v); } });
  const many = Array.from({ length: MAX_PLACES + 3 }, (_, i) => ({ city: 'osaka', name: `P${i}`, lat: 34 + i / 1000, lng: 135.5 }));
  const result = store.addMany(many);
  assert.deepEqual([result.added.length, result.full, writes], [MAX_PLACES, 3, 1]);
  assert.equal(new Set(store.all().map((item) => item.id)).size, MAX_PLACES);
  assert.deepEqual(store.forCity('osaka').slice(0, 2).map((item) => item.name), ['P0', 'P1']);
});

test('places of a list are told apart by their «cid», not by the address before it', () => {
  const store = createOwnStore((() => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }; })());
  const place = (name, lat, cid) => ({ city: 'tokyo', name, lat, lng: 139.7, url: `https://maps.google.com/?cid=${cid}` });
  assert.equal(store.addMany([place('A', 35.6, 1), place('B', 35.7, 2)]).added.length, 2);
  assert.deepEqual(planImport([place('A', 35.6, 1), place('C', 35.8, 3)], store.all(), [{ id: 'tokyo', name: 'Tokio', center: [35.69, 139.77] }]).map((row) => row.status), ['repeated', 'new']);
});
