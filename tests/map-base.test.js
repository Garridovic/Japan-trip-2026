import test from 'node:test';
import assert from 'node:assert/strict';
import { readBase, effectiveBase, defaultBase, isDark, BASE_KEY } from '../js/modules/map-base.js';
import { buildGuideStyle } from '../js/modules/map-style.js';
import { createVectorStore, cacheKey, networkFirst, SAVED_CACHE, SEEN_CACHE, MAX_SEEN } from '../js/modules/vector-store.js';
import { baseNoteText } from '../js/modules/map-view.js';

test('people start on «Fácil de leer»; the stored choice wins; nonsense is ignored', () => {
  assert.equal(defaultBase({ navigator: {} }), 'facil');
  assert.equal(defaultBase({ navigator: { webdriver: true } }), 'clasico');
  const storage = (value) => ({ getItem: (key) => (key === BASE_KEY ? value : null) });
  assert.equal(readBase(storage('foto'), 'facil'), 'foto');
  assert.equal(readBase(storage('satelite'), 'facil'), 'facil');
  assert.equal(readBase({ getItem() { throw new Error('blocked'); } }, 'facil'), 'facil');
});

test('without a connection a saved map replaces the others; a phone that cannot draw it gets «Clásico»', () => {
  assert.equal(effectiveBase({ chosen: 'foto', online: true, saved: true }), 'foto');
  assert.equal(effectiveBase({ chosen: 'foto', online: false, saved: true }), 'facil');
  assert.equal(effectiveBase({ chosen: 'clasico', online: false, saved: false }), 'clasico');
  assert.equal(effectiveBase({ chosen: 'facil', failed: true }), 'clasico');
  assert.equal(effectiveBase({ chosen: 'clasico', online: false, saved: true, failed: true }), 'clasico');
  assert.match(baseNoteText({ chosen: 'facil', shown: 'clasico', failed: true }), /no se puede mostrar/);
  assert.match(baseNoteText({ chosen: 'foto', shown: 'facil', failed: false }), /Sin conexión: ves/);
  assert.match(baseNoteText({ chosen: 'facil', shown: 'facil', failed: false }), /se guarda «Fácil de leer»/);
});

test('the dark map follows the forced theme first, then the phone', () => {
  const win = (dark) => ({ matchMedia: () => ({ matches: dark }) });
  assert.equal(isDark(win(false), { dataset: { theme: 'dark' } }), true);
  assert.equal(isDark(win(true), { dataset: { theme: 'light' } }), false);
  assert.equal(isDark(win(true), { dataset: {} }), true);
});

const base = {
  version: 8,
  sources: { ne2_shaded: { type: 'raster' }, openmaptiles: { type: 'vector', url: 'x' } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
    { id: 'relief', type: 'raster', source: 'ne2_shaded' },
    { id: 'highway-primary', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#fc0' } },
    { id: 'highway-name', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-field': ['get', 'name'], 'symbol-placement': 'line' }, paint: {} },
    { id: 'shield', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-field': ['to-string', ['get', 'ref']] } }
  ]
};

test('the guide style writes both names, adds stations, temples, ropeway and boats, and leaves the input alone', () => {
  const style = buildGuideStyle(base);
  assert.deepEqual(Object.keys(style.sources), ['openmaptiles']);
  const ids = style.layers.map(({ id }) => id);
  assert.ok(!ids.includes('relief'));
  for (const id of ['guide-rail', 'guide-transit', 'guide-aerialway', 'guide-ferry', 'guide-station', 'guide-worship']) assert.ok(ids.includes(id), id);
  assert.ok(ids.indexOf('guide-ferry') < ids.indexOf('highway-name'), 'lines go under the labels');
  const name = JSON.stringify(style.layers.find(({ id }) => id === 'highway-name').layout['text-field']);
  assert.match(name, /name:es.*name:latin.*name:nonlatin/);
  assert.deepEqual(style.layers.find(({ id }) => id === 'shield').layout['text-field'], ['to-string', ['get', 'ref']], 'road numbers stay');
  assert.equal(base.layers.length, 5);
  assert.deepEqual(base.layers[3].layout['text-field'], ['get', 'name']);
});

test('dark has its own colours instead of an inverted picture', () => {
  const style = buildGuideStyle(base, { dark: true });
  assert.equal(style.layers[0].paint['background-color'], '#18262c');
  assert.equal(style.layers.find(({ id }) => id === 'highway-name').paint['text-color'], '#dfe8ea');
  assert.equal(base.layers[0].paint['background-color'], '#fff');
});

const fakeCaches = () => {
  const named = new Map();
  return {
    named,
    open: async (name) => {
      if (!named.has(name)) named.set(name, new Map());
      const map = named.get(name);
      return { match: async (key) => map.get(key)?.clone(), put: async (key, value) => { map.set(key, value); }, keys: async () => [...map.keys()], delete: async (key) => map.delete(key) };
    }
  };
};
const TILE = 'https://tiles.openfreemap.org/planet/20261122_pt/14/1/2.pbf';

test('a tile is kept without its build date, so next week\'s address still finds it', async () => {
  assert.equal(cacheKey(TILE), 'https://tiles.openfreemap.org/planet/14/1/2.pbf');
  assert.equal(cacheKey('https://tiles.openfreemap.org/styles/bright'), 'https://tiles.openfreemap.org/styles/bright');
  const calls = [];
  let online = true;
  const store = createVectorStore({ cacheStorage: fakeCaches(), fetchFn: async (url) => { calls.push(url); if (!online) throw new Error('offline'); return new Response(url); } });
  await store.get(TILE);
  online = false;
  const again = await store.get(TILE.replace('20261122', '20261129'));
  assert.equal(await again.text(), TILE);
  assert.equal(calls.length, 1);
});

test('the style and tile index come from the network when there is one, and from the phone when not', async () => {
  const url = 'https://tiles.openfreemap.org/planet';
  assert.ok(networkFirst(url));
  assert.ok(!networkFirst(TILE));
  let answer = 'v1';
  const store = createVectorStore({ cacheStorage: fakeCaches(), fetchFn: async () => { if (!answer) throw new Error('offline'); return new Response(answer); } });
  assert.equal(await (await store.get(url)).text(), 'v1');
  answer = 'v2';
  assert.equal(await (await store.get(url)).text(), 'v2');
  answer = null;
  assert.equal(await (await store.get(url)).text(), 'v2');
});

test('what is only looked at is trimmed; what was saved is never touched', async () => {
  const caches = fakeCaches();
  const store = createVectorStore({ cacheStorage: caches, fetchFn: async (url) => new Response(url) });
  assert.equal(await store.hasSaved(), false);
  (await caches.open(SAVED_CACHE)).put('https://tiles.openfreemap.org/planet/10/1/1.pbf', new Response('saved'));
  for (let i = 0; i < MAX_SEEN + 5; i++) await store.get(`https://tiles.openfreemap.org/planet/b/14/${i}/1.pbf`);
  assert.equal(caches.named.get(SEEN_CACHE).size, MAX_SEEN);
  assert.equal(caches.named.get(SAVED_CACHE).size, 1);
  assert.equal(await store.hasSaved(), true);
});

test('a failed answer is not kept', async () => {
  const caches = fakeCaches();
  const store = createVectorStore({ cacheStorage: caches, fetchFn: async () => new Response('no', { status: 503 }) });
  await assert.rejects(store.get(TILE), /503/);
  assert.equal(caches.named.get(SEEN_CACHE)?.size ?? 0, 0);
});
