import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { planCityTiles, describeMapsState, describeCity, missingMegabytes, estimateMegabytes, tileX, tileY, tileUrl, MAX_SAVED_TILES, TILEJSON_URL, STYLE_URL } from '../js/modules/tiles.js';
import { createMapSaver, loadCityTiles, pauseScale, styleAssets } from '../js/modules/map-offline.js';
import { describe as describeOffline } from '../js/modules/offline.js';
import { storageLine } from '../js/modules/maps-offline-ui.js';
import { SAVED_CACHE } from '../js/modules/vector-store.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = async (city) => {
  const [info, places] = await Promise.all(['city', 'places'].map(async (name) => JSON.parse(await readFile(`${root}data/cities/${city}/${name}.json`, 'utf8'))));
  return { center: info.map.center, zoom: info.map.zoom, points: places };
};

const zooms = (plan) => [...new Set(plan.map(({ z }) => z))].sort((a, b) => a - b);

test('the plan covers the levels the vector map asks for, for every city, inside the provider limit', async () => {
  for (const city of ['kyoto', 'tokyo', 'osaka', 'nara', 'hakone']) {
    const { center, points } = await load(city);
    const plan = planCityTiles({ center, points });
    const keys = new Set(plan.map(({ z, x, y }) => `${z}/${x}/${y}`));
    assert.ok(plan.length > 10 && plan.length < MAX_SAVED_TILES, `${city}: ${plan.length} tiles, nothing dropped`);
    assert.deepEqual(zooms(plan), [10, 11, 12, 13, 14], `${city}: zoom levels`);
    for (const z of zooms(plan)) assert.ok(keys.has(`${z}/${tileX(center[1], z)}/${tileY(center[0], z)}`), `${city}: centre tile at zoom ${z}`);
    for (const point of points) for (const z of zooms(plan)) assert.ok(keys.has(`${z}/${tileX(point.lng, z)}/${tileY(point.lat, z)}`), `${city}/${point.id} at zoom ${z}`);
    assert.deepEqual(plan.map(({ z }) => z), [...plan.map(({ z }) => z)].sort((a, b) => a - b), 'overview tiles come first, so a cap drops the detail');
  }
});

test('a far visit keeps street detail only where there is something to see', () => {
  const center = [35.005, 135.765];
  const points = [{ id: 'a', lat: 35.005, lng: 135.765 }, { id: 'far', lat: 34.8929, lng: 135.7842 }];
  const keys = new Set(planCityTiles({ center, points }).map(({ z, x, y }) => `${z}/${x}/${y}`));
  assert.ok(keys.has(`14/${tileX(135.7842, 14)}/${tileY(34.8929, 14)}`));
  assert.ok(!keys.has(`14/${tileX(135.775, 14)}/${tileY(34.95, 14)}`), 'no street tiles halfway');
  const huge = planCityTiles({ center, points: [{ lat: 30, lng: 130 }, { lat: 40, lng: 141 }] });
  assert.equal(huge.length, MAX_SAVED_TILES, 'a huge area is capped');
});

test('the style files saved with the tiles: both icon files for the screen, the fonts and the tile index', () => {
  const sharp = styleAssets(3);
  assert.ok(sharp.includes(STYLE_URL) && sharp.includes(TILEJSON_URL));
  assert.ok(sharp.some((url) => url.endsWith('ofm@2x.png')) && sharp.some((url) => url.endsWith('ofm@2x.json')));
  assert.ok(styleAssets(1).some((url) => url.endsWith('/ofm.png')));
  assert.ok(sharp.some((url) => url.includes('Noto%20Sans%20Bold/256-511.pbf')));
  assert.ok(sharp.every((url) => url.startsWith('https://tiles.openfreemap.org/')));
});

const cityState = (id, saved, total) => ({ id, name: id, saved, total, complete: saved === total });

test('texts say what is saved, how big the rest is and where to download it', () => {
  const cities = [cityState('kyoto', 85, 85), cityState('tokyo', 0, 74), cityState('osaka', 0, 40)];
  const none = describeMapsState({ kind: 'none', cities: cities.map((c) => cityState(c.id, 0, c.total)), assetsSaved: false });
  assert.match(none.status, /Mapas sin guardar\. Descárgalos \(≈ \d+ MB\) en «Todo guardado»/);
  assert.match(none.button, /^⬇ Descargar los mapas \(≈ \d+ MB\)$/);
  assert.equal(none.link, 'Mapas sin guardar · abrir «Todo guardado»');
  const partial = describeMapsState({ kind: 'partial', cities, assetsSaved: true });
  assert.match(partial.status, /Faltan los mapas de tokyo y osaka\. Descárgalos en «Todo guardado» \(≈ 36 MB\)/);
  assert.equal(partial.button, '↻ Descargar los mapas que faltan (≈ 36 MB)');
  assert.match(describeMapsState({ kind: 'partial', cities: [cityState('kyoto', 1, 1), ...['a', 'b', 'c', 'd'].map((id) => cityState(id, 0, 10))], assetsSaved: true }).status, /Faltan los mapas de a, b y 2 más/);
  assert.equal(describeMapsState({ kind: 'saving', done: 5, total: 100, cities, assetsSaved: false }).status, 'Descargando los mapas… 5/100');
  assert.equal(describeMapsState({ kind: 'saving', done: 5, total: 100, cities, assetsSaved: false }).disabled, true);
  const done = describeMapsState({ kind: 'complete', cities: [cityState('kyoto', 1, 1)], assetsSaved: true });
  assert.match(done.status, /^✓ Mapas de todas las ciudades guardados/);
  assert.equal(done.tone, 'ok');
  assert.match(describeMapsState({ kind: 'error', cities, assetsSaved: true }).status, /No se pudieron guardar todos los mapas \(faltan tokyo y osaka\)/);
  const offline = describeMapsState({ kind: 'none', cities, assetsSaved: false }, { online: false });
  assert.match(offline.status, /Sin conexión: los mapas se podrán guardar/);
  assert.equal(offline.disabled, true);
  assert.equal(estimateMegabytes(1), 1);
  assert.equal(missingMegabytes({ cities: [cityState('kyoto', 0, 1)], assetsSaved: false }), 22, 'a whole city plus the shared style files');
  assert.deepEqual(describeCity(cityState('kyoto', 85, 85)), { name: 'kyoto', mb: '20 MB', tag: '✓ guardado', tone: 'ok' });
  assert.equal(describeCity(cityState('kyoto', 17, 85)).tag, '20 %');
  assert.equal(describeCity(cityState('kyoto', 0, 85)).tag, 'falta');
});

// A fake browser for the saver: Cache API, fetch and the storage API.
function harness({ failing = new Set(), online = true, persist = true, plans } = {}) {
  const store = new Map();
  const cache = { match: async (url) => store.get(url) ?? undefined, put: async (url, response) => { store.set(url, response); } };
  const storage = { persistCalls: 0, persist: async () => { storage.persistCalls += 1; return persist; }, persisted: async () => storage.persistCalls > 0 && persist };
  const fakeWindow = { navigator: { onLine: online, storage }, devicePixelRatio: 1 };
  const calls = [];
  const fetchFn = async (url) => {
    if (url === TILEJSON_URL) return { ok: true, status: 200, json: async () => ({ tiles: [`${TILEJSON_URL}/build/{z}/{x}/{y}.pbf`] }) };
    calls.push(url);
    const key = url.replace('/planet/build/', '/planet/');
    return failing.has(key) ? { ok: false, status: 500 } : { ok: true, status: 200, body: url };
  };
  const cities = [{ id: 'kyoto', name: 'Kioto' }, { id: 'tokyo', name: 'Tokio' }];
  const loadTiles = async (id) => (plans ?? { kyoto: [{ z: 11, x: 1, y: 1 }, { z: 12, x: 2, y: 2 }], tokyo: [{ z: 11, x: 5, y: 5 }, { z: 12, x: 6, y: 6 }, { z: 12, x: 2, y: 2 }] })[id];
  const saver = createMapSaver({ cities, loadTiles, win: fakeWindow, assets: ['https://tiles.openfreemap.org/styles/bright'], cacheStorage: { open: async (name) => { assert.equal(name, SAVED_CACHE); return cache; } }, fetchFn, pause: async () => {} });
  return { saver, store, calls, storage, fakeWindow };
}

test('one press saves the style and the maps of every city, reports progress per file and ends complete', async () => {
  const { saver, store, calls, storage } = harness();
  const seen = [];
  saver.subscribe((state) => seen.push(state.kind === 'saving' ? `${state.done}/${state.total}` : state.kind));
  assert.equal((await saver.refresh()).kind, 'none');
  await saver.save();
  assert.equal(saver.getState().kind, 'complete');
  assert.equal(store.size, 1 + 2 + 3 - 1, 'a tile shared by two cities is stored once');
  assert.equal(calls.length, 5);
  assert.ok(seen.includes('0/5') && seen.includes('5/5'), seen.join());
  assert.deepEqual(saver.getState().cities.map((city) => city.complete), [true, true]);
  assert.equal(storage.persistCalls, 1, 'the browser is asked not to clear the saved data, in the same press');
  assert.equal(saver.getState().persisted, true);
});

test('what is missing is listed per city, and pressing again downloads only that', async () => {
  const { saver, store, calls } = harness();
  store.set('https://tiles.openfreemap.org/styles/bright', {});
  store.set(tileUrl(11, 1, 1), {});
  store.set(tileUrl(12, 2, 2), {}); // Kioto complete (and one tile of Tokio)
  const state = await saver.refresh();
  assert.equal(state.kind, 'partial');
  assert.deepEqual(state.cities.map(({ complete, saved, total }) => [complete, saved, total]), [[true, 2, 2], [false, 1, 3]]);
  assert.equal(state.assetsSaved, true);
  await saver.save();
  assert.equal(calls.length, 2, 'only Tokio\'s two missing tiles');
  assert.equal(saver.getState().kind, 'complete');
});

test('failed tiles are retried once, then reported honestly and can be completed later', async () => {
  const bad = tileUrl(12, 6, 6);
  const { saver, calls } = harness({ failing: new Set([bad]) });
  await saver.save();
  assert.equal(calls.filter((url) => url.endsWith('/12/6/6.pbf')).length, 2, 'one retry');
  const state = saver.getState();
  assert.equal(state.kind, 'error');
  assert.deepEqual(state.cities.map((city) => city.complete), [true, false]);
  assert.match(describeMapsState(state).status, /faltan Tokio/);
});

test('offline, nothing is requested; a city whose data cannot be read keeps the state «unknown»', async () => {
  const offline = harness({ online: false });
  await offline.saver.save();
  assert.equal(offline.calls.length, 0);
  assert.equal(offline.storage.persistCalls, 0);
  const broken = harness({ plans: { kyoto: [{ z: 11, x: 1, y: 1 }] } });
  assert.equal((await broken.saver.refresh()).kind, 'unknown');
  await broken.saver.save();
  assert.equal(broken.calls.length, 0, 'nothing is half-downloaded when a plan is missing');
});

test('no Cache API: nothing to refresh or save', async () => {
  const saver = createMapSaver({ cities: [{ id: 'kyoto', name: 'Kioto' }], loadTiles: async () => [], win: { navigator: { onLine: true } }, cacheStorage: undefined, fetchFn: async () => ({}) });
  assert.equal((await saver.refresh()).kind, 'unknown');
  assert.equal((await saver.save()).kind, 'unknown');
});

test('the tile plan of a city comes from its own data files (places and restaurants)', async () => {
  const json = { 'data/cities/x/city.json': { map: { center: [35, 135] } }, 'data/cities/x/places.json': [{ lat: 35, lng: 135 }], 'data/cities/x/restaurants.json': [{ lat: 35.01, lng: 135.01 }, { id: 'no-coordinates' }] };
  const plan = await loadCityTiles('x', async (path) => json[path]);
  assert.ok(plan.length > 10 && plan.every((tile) => Number.isInteger(tile.x)));
  const without = await loadCityTiles('x', async (path) => { if (path.endsWith('restaurants.json')) throw new Error('404'); return json[path]; });
  assert.ok(without.length > 10, 'a city without restaurants still has a plan');
});

test('«Todo guardado» does not claim everything is saved while a map is missing', () => {
  assert.equal(describeOffline({ kind: 'ready' }, null, { mapsMissing: 0 }).summary, 'Todo guardado para usar sin internet ✓');
  const missing = describeOffline({ kind: 'ready' }, null, { mapsMissing: 2 });
  assert.equal(missing.summary, 'Guía guardada · faltan mapas');
  assert.match(missing.detail, /descárgalos abajo/);
  assert.equal(describeOffline({ kind: 'essentials' }, null, { mapsMissing: 2 }).download, true);
});

test('the storage line says whether the browser promised to keep the data', () => {
  assert.match(storageLine(true), /^✓ El navegador no borrará/);
  assert.match(storageLine(false), /Añade la guía a la pantalla de inicio/);
  assert.doesNotMatch(storageLine(false, { standalone: true }), /Añade la guía/);
  assert.equal(storageLine(null), null);
});

test('the test-only pause scale defaults to 1 and only accepts non-negative numbers', () => {
  assert.equal(pauseScale({}), 1);
  assert.equal(pauseScale({ __tilePauseScale: 0 }), 0);
  assert.equal(pauseScale({ __tilePauseScale: 0.25 }), 0.25);
  assert.equal(pauseScale({ __tilePauseScale: -1 }), 1);
  assert.equal(pauseScale({ __tilePauseScale: '0' }), 1);
});
