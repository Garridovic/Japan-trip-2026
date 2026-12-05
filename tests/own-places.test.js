import test from 'node:test';
import assert from 'node:assert/strict';
import { readClipboardText, findMapsLink, parseMapsUrl, blockNumbers, addressPosition, expandLink, readSharedPlace, nearestCity, samePlace, createOwnStore, toPoint, isOwnId, OWN_KEY, MAX_PLACES, LINK_API } from '../js/modules/own-places.js';
import { mergeData } from '../js/modules/sync-merge.js';
import { SYNCED_KEYS } from '../js/modules/user-data.js';
import { matchesFilters, emptyFilters, exclusionReasons } from '../js/modules/map-filters.js';
import { buildMapIndex, searchPoints } from '../js/modules/map-search.js';
import { computeProgress } from '../js/modules/progress.js';
import worker, { isShort, longAddress } from '../worker-mapa/src/index.js';

// What a real hotel short link redirected to (the position is !3d/!4d; «@» is only the camera, 240 m off).
const LONG = 'https://www.google.com/maps/place/The+Bridge+Hotel+Shinsaibashi/@34.673856,135.4955477,893m/data=!3m1!1e3!4m9!3m8!1s0x6000e71aa00f2d8d:0xb8967af0fcec3e!5m2!4m1!1i2!8m2!3d34.673856!4d135.498128!16s%2Fg%2F11c1s74s81?entry=tts';
const SHORT = 'https://maps.app.goo.gl/ohmM1sY272qXbuhj7';
const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }; };

test('the Google Maps link is found inside a whole shared message; other links are ignored', () => {
  assert.deepEqual(findMapsLink(`Mira esto\n${SHORT}?g_st=ic`), { url: `${SHORT}?g_st=ic`, short: true });
  assert.deepEqual(findMapsLink(LONG), { url: LONG, short: false });
  for (const text of ['', 'hola', 'https://example.com/maps', 'https://maps.app.goo.gl.evil.com/abcdef', 'https://evil.com/?u=maps.app.goo.gl/abcdef', 'https://google.com.evil.com/maps']) assert.equal(findMapsLink(text), null, text);
});

test('name and position come from the place itself, never from the camera', () => {
  assert.deepEqual(parseMapsUrl(LONG), { name: 'The Bridge Hotel Shinsaibashi', lat: 34.673856, lng: 135.498128 });
  assert.equal(parseMapsUrl('https://www.google.com/maps/place/%E4%B8%80%E8%98%AD/data=!3d34.6!4d135.5').name, '一蘭');
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/search/35.01,+135.76?entry=tts'), { name: '', lat: 35.01, lng: 135.76 });
  assert.deepEqual(parseMapsUrl('https://maps.google.com/?q=35.01,135.76'), { name: '', lat: 35.01, lng: 135.76 });
  assert.equal(parseMapsUrl('https://www.google.com/maps/place/Sitio/@35.0,135.0,17z').lat, null);
  assert.deepEqual(parseMapsUrl('https://maps.google.com/?q=Mizuno,+Osaka&ftid=0x1:0x2'), { name: 'Mizuno', lat: null, lng: null, address: 'Mizuno, Osaka' });
});

test('a short link is expanded by the Worker; every failure says why', async () => {
  let asked = '';
  const ok = await readSharedPlace(SHORT, { online: () => true, fetchFn: async (url) => { asked = url; return new Response(JSON.stringify({ url: LONG })); } });
  assert.equal(asked, `${LINK_API}?u=${encodeURIComponent(SHORT)}`);
  assert.deepEqual(ok, { ok: true, name: 'The Bridge Hotel Shinsaibashi', lat: 34.673856, lng: 135.498128, url: SHORT });
  assert.equal((await expandLink(SHORT, { online: () => false })).reason, 'offline');
  assert.equal((await expandLink(SHORT, { online: () => true, fetchFn: async () => new Response('{}', { status: 404 }) })).reason, 'notfound');
  assert.equal((await expandLink(SHORT, { online: () => true, fetchFn: async () => { throw new Error('x'); } })).reason, 'unavailable');
  assert.equal((await readSharedPlace('nada')).reason, 'nolink');
  assert.equal((await readSharedPlace('https://www.google.com/maps/place/Sitio/@35,135,17z')).reason, 'noposition');
  assert.equal((await readSharedPlace(LONG, { online: () => false })).ok, true, 'a long link needs no network');
});

test('the nearest city of the trip and the same spot', () => {
  const cities = [{ id: 'tokyo', name: 'Tokio', center: [35.69, 139.77] }, { id: 'osaka', name: 'Osaka', center: [34.675, 135.505] }];
  assert.equal(nearestCity({ lat: 34.67, lng: 135.5 }, cities).id, 'osaka');
  assert.ok(samePlace({ lat: 34.67, lng: 135.5 }, [{ lat: 34.6701, lng: 135.5 }]));
  assert.equal(samePlace({ lat: 34.67, lng: 135.5 }, [{ lat: 34.671, lng: 135.5 }]), null);
});

test('store: add, rename, delete, undo, no duplicates and a limit', () => {
  const store = createOwnStore(memory(), { now: () => 1000 });
  const { entry } = store.add({ city: 'osaka', name: '  Mizuno   Okonomiyaki ', lat: 34.66, lng: 135.5, url: SHORT });
  assert.ok(isOwnId(entry.id));
  assert.equal(entry.name, 'Mizuno Okonomiyaki');
  assert.equal(store.add({ city: 'osaka', name: 'mizuno okonomiyaki', lat: 34.66, lng: 135.5 }).reason, 'duplicate');
  assert.equal(store.add({ city: 'osaka', name: 'Otro nombre', lat: 34.7, lng: 135.4, url: `${SHORT}?g_st=ic` }).reason, 'duplicate', 'the same link');
  assert.equal(store.rename(entry.id, 'Cena'), true);
  assert.equal(store.forCity('osaka')[0].name, 'Cena');
  const gone = store.remove(entry.id);
  assert.equal(store.all().length, 0);
  store.restore(gone);
  assert.equal(store.all().length, 1);
  for (let i = 1; i < MAX_PLACES; i += 1) store.add({ city: 'kyoto', name: `P${i}`, lat: 35 + i / 100, lng: 135 });
  assert.equal(store.add({ city: 'kyoto', name: 'Uno más', lat: 37, lng: 135 }).reason, 'full');
});

test('two phones keep both places, and a deletion stays deleted', () => {
  const entry = (id, name) => ({ id, city: 'kyoto', name, lat: 35, lng: 135, createdAt: 1, updatedAt: 1 });
  const raw = (...entries) => JSON.stringify({ entries });
  const both = mergeData(SYNCED_KEYS, {}, { [OWN_KEY]: raw(entry('mio-a', 'A')) }, { [OWN_KEY]: raw(entry('mio-b', 'B')) });
  assert.deepEqual(JSON.parse(both[OWN_KEY]).entries.map((e) => e.id), ['mio-a', 'mio-b']);
  const after = mergeData(SYNCED_KEYS, both, { [OWN_KEY]: raw(entry('mio-b', 'B')) }, both);
  assert.deepEqual(JSON.parse(after[OWN_KEY]).entries.map((e) => e.id), ['mio-b']);
});

test('own places: searchable by their Google name, outside day and kind filters, with their own switch', () => {
  const mine = toPoint({ id: 'mio-a', city: 'osaka', name: 'Okonomiyaki Mizuno', lat: 34.66, lng: 135.5 });
  const guide = { id: 'castle', name: 'Castillo', day: '16', type: 'itinerary' };
  assert.deepEqual(searchPoints(buildMapIndex([guide, mine]), 'mizuno'), [mine]);
  const shown = (extra) => [guide, mine].filter((p) => matchesFilters(p, { ...emptyFilters(), ...extra })).map((p) => p.id);
  assert.deepEqual(shown({}), ['castle', 'mio-a']);
  assert.deepEqual(shown({ days: ['16'] }), ['castle']);
  assert.deepEqual(shown({ kinds: ['visitas'] }), ['castle']);
  assert.deepEqual(shown({ only: ['mios'] }), ['mio-a']);
  assert.deepEqual(exclusionReasons(mine, { ...emptyFilters(), kinds: ['restaurantes'] }, {}), ['Es un punto tuyo']);
  assert.deepEqual(exclusionReasons(guide, { ...emptyFilters(), only: ['mios'] }, { isPending: () => true }), ['No es tuyo']);
});

test('visiting a place of your own does not move the trip counters', () => {
  const progress = (ids) => computeProgress({ cities: [{ id: 'kyoto' }, { id: 'osaka' }], cityId: 'kyoto', totals: { osaka: { visitable: 5, stamps: 0 } }, visited: new Map([['osaka', new Set(ids)]]) });
  assert.deepEqual(progress(['castle', 'mio-a']), progress(['castle']));
});

test('Worker: only Google short links, only the redirect, consent page looked through', async () => {
  assert.ok(isShort(`${SHORT}?g_st=ic`));
  for (const bad of ['https://example.com/x', 'http://maps.app.goo.gl/abcdef', 'https://maps.app.goo.gl@evil.com/abcdef', LONG]) assert.equal(isShort(bad), false, bad);
  assert.equal(longAddress(`https://consent.google.com/ml?continue=${encodeURIComponent(LONG)}`), LONG);
  assert.equal(longAddress('https://evil.com/maps/x'), null);
  const env = { ALLOWED_ORIGIN: 'https://garridovic.github.io' };
  const ask = (u, fetchFn, origin = env.ALLOWED_ORIGIN) => worker.fetch(new Request(`https://w.test/enlace?u=${encodeURIComponent(u)}`, { headers: { origin } }), env, {}, fetchFn);
  const seen = [];
  const good = await ask(SHORT, async (url, init) => { seen.push([url, init.redirect]); return new Response(null, { status: 302, headers: { location: LONG } }); });
  assert.deepEqual(await good.json(), { url: LONG });
  assert.deepEqual(seen, [[SHORT, 'manual']]);
  assert.equal(good.headers.get('access-control-allow-origin'), env.ALLOWED_ORIGIN);
  const never = async () => assert.fail('nothing else is fetched');
  assert.equal((await ask('https://example.com/', never)).status, 400);
  assert.equal((await ask(SHORT, never, 'https://evil.com')).status, 403);
  assert.equal((await ask(SHORT, async () => new Response(null, { status: 302, headers: { location: 'https://evil.com/' } }))).status, 404);
  assert.equal((await ask(SHORT, async () => new Response('x'))).status, 404);
});

// What two links shared from the iPhone app redirected to: name and address, no position.
const FTID = '0x60188be74819406d:0x1e8b565e11fc118';
const IPHONE = `https://maps.google.com?q=Kabuki-za,+4+Chome-12-15+Ginza,+Chuo+City,+Tokyo+104-0061,+Japan&ftid=${FTID}&entry=gps&g_st=ic`;

// GSI and Japan Post answers for the Kabuki-za address (real titles, shortened).
const ZIP = { results: [{ address1: '東京都', address2: '中央区', address3: '銀座' }] };
const GSI = [{ geometry: { coordinates: [139.767755, 35.66957] }, properties: { title: '東京都中央区銀座四丁目１２番１５号' } }];
const geo = (zip = ZIP, gsi = GSI, asked = []) => ({ fetchFn: async (url) => { asked.push(url); return new Response(JSON.stringify(url.includes('zipcloud') ? zip : url.includes('gsi.go.jp') ? gsi : [])); }, wait: async () => {} });

test('block numbers in the ways Google writes Japanese addresses', () => {
  assert.deepEqual(blockNumbers('Kabuki-za, 4 Chome-12-15 Ginza, Chuo City'), { chome: '4', rest: ['12', '15'] });
  assert.deepEqual(blockNumbers('1-chōme-4-15 Dōtonbori'), { chome: '1', rest: ['4', '15'] });
  assert.deepEqual(blockNumbers('〒542-0071 大阪府大阪市中央区道頓堀１丁目４−１５'), { chome: '1', rest: ['4', '15'] });
  assert.equal(blockNumbers('Nakagyo Ward, Kyoto, 604-8152'), null);
});

test('an iPhone link is placed on its building from the address; postcode and block go to the official services', async () => {
  const asked = [];
  assert.deepEqual(await addressPosition('Kabuki-za, 4 Chome-12-15 Ginza, Chuo City, Tokyo 104-0061, Japan', geo(ZIP, GSI, asked)), { lat: 35.66957, lng: 139.767755 });
  assert.match(asked[0], /zipcloud.*zipcode=1040061/);
  assert.equal(new URL(asked[1]).searchParams.get('q'), '東京都中央区銀座4-12-15');
  const onlyTown = [{ geometry: { coordinates: [139.76, 35.67] }, properties: { title: '東京都中央区銀座四丁目' } }];
  assert.equal(await addressPosition('4 Chome-12-15 Ginza, 104-0061', geo(ZIP, onlyTown)), null, 'only the town is not exact');
  assert.equal(await addressPosition('Ginza, Tokyo', geo()), null);
});

test('exact from the address first; otherwise an approximate pin from postcode and name, with directions by address', async () => {
  const expand = async () => new Response(JSON.stringify({ url: IPHONE }));
  const exact = await readSharedPlace(SHORT, { online: () => true, fetchFn: expand, geocode: geo() });
  assert.deepEqual([exact.name, exact.lat, exact.lng, exact.approx], ['Kabuki-za', 35.66957, 139.767755, undefined]);

  const answers = (byName, byPostcode) => ({ wait: async () => {}, fetchFn: async (url) => new Response(JSON.stringify(url.includes('zipcloud') ? { results: null } : new URL(url).searchParams.get('q').startsWith('104-0061') ? byPostcode : byName)) });
  const read = (geocode) => readSharedPlace(SHORT, { online: () => true, fetchFn: expand, geocode });
  const area = [{ lat: '35.6720', lon: '139.7650' }];
  const named = await read(answers([{ lat: '35.6697', lon: '139.7681' }], area));
  assert.deepEqual([named.lat, named.approx], [35.6697, true]);
  assert.match(named.address, /^Kabuki-za, 4 Chome/);
  assert.equal((await read(answers([{ lat: '34.0', lon: '135.0' }], area))).lat, 35.672, 'a namesake far from the postcode is ignored');
  assert.equal((await read(answers([], []))).reason, 'noposition');

  const store = createOwnStore(memory());
  const { entry } = store.add({ city: 'tokyo', ...named, url: SHORT });
  assert.equal(toPoint(entry).desc, 'Tu punto · posición aproximada');
  assert.equal(toPoint(entry).address, named.address);
});

test('the clipboard is read whole: a URL item counts, plain text too, readText only without read()', async () => {
  const item = (types) => ({ types: Object.keys(types), getType: async (type) => new Blob([types[type]]) });
  assert.equal(await readClipboardText({ read: async () => [item({ 'text/uri-list': SHORT })] }), SHORT);
  assert.equal(await readClipboardText({ read: async () => [item({ 'text/plain': 'hola' }), item({ 'text/plain': `Mira ${SHORT}` })] }), `Mira ${SHORT}`);
  assert.equal(await readClipboardText({ read: async () => [item({ 'image/png': 'x' })] }), '');
  assert.equal(await readClipboardText({ readText: async () => 'solo texto' }), 'solo texto');
  await assert.rejects(readClipboardText({ read: async () => { throw new Error('NotAllowedError'); }, readText: async () => assert.fail('no second bubble') }));
});
