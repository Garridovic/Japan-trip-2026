// «Descargar los mapas»: saves the «Fácil de leer» map of EVERY city at once (style, icons, letters and a plan of
// tiles per city, see tiles.js), only when the person presses the button (OpenFreeMap's terms: each download is started
// by the user), and always says what is saved per city. The button lives in «Todo guardado» (offline.js, maps-offline-ui.js).
import { tileUrl, planCityTiles, VECTOR_HOST, STYLE_URL, TILEJSON_URL } from './tiles.js';
import { SAVED_CACHE } from './vector-store.js';

const PAUSE_MS = 60; // one file at a time, politely
const FONTS = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'];
// Latin, Latin with macrons (ō, ū), punctuation and Japanese punctuation. Kanji and kana use the phone's own font.
const GLYPH_RANGES = ['0-255', '256-511', '7680-7935', '8192-8447', '8448-8703', '12288-12543', '65280-65535'];

/** Everything the style needs besides tiles. Sharp screens use the double-size icons. */
export function styleAssets(pixelRatio = 1) {
  const sprite = `https://${VECTOR_HOST}/sprites/ofm_f384/ofm${pixelRatio > 1 ? '@2x' : ''}`;
  return [STYLE_URL, TILEJSON_URL, `${sprite}.json`, `${sprite}.png`,
    ...FONTS.flatMap((font) => GLYPH_RANGES.map((range) => `https://${VECTOR_HOST}/fonts/${encodeURIComponent(font)}/${range}.pbf`))];
}

/**
 * Pauses are multiplied by window.__tilePauseScale when a test sets it (e.g. 0 so a browser test does not wait
 * minutes). Nothing sets it in the app, so in production the pauses are exactly PAUSE_MS.
 */
export const pauseScale = (win) => (typeof win.__tilePauseScale === 'number' && win.__tilePauseScale >= 0 ? win.__tilePauseScale : 1);


/** The tiles to save for a city: the same plan the map used to make when it was opened, from the city's own data files. */
export async function loadCityTiles(cityId, getJson) {
  const [city, places, restaurants] = await Promise.all([
    getJson(`data/cities/${cityId}/city.json`), getJson(`data/cities/${cityId}/places.json`), getJson(`data/cities/${cityId}/restaurants.json`).catch(() => [])
  ]);
  const points = [...places, ...restaurants].filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
  return planCityTiles({ center: city.map.center, points });
}

const readJson = (win) => async (path) => {
  const response = await win.fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

/**
 * cities: [{id, name}]. loadTiles(id) gives the tile plan of a city. The state:
 *   { kind: 'unknown' | 'none' | 'saving' | 'partial' | 'complete' | 'error', cities: [{id, name, saved, total, complete}], assetsSaved, done?, total?, persisted }
 * `persisted` is true/false once the browser answered «keep my data» (navigator.storage.persist), null before or when unsupported.
 */
export function createMapSaver({ cities, loadTiles, assets, win = window, cacheStorage = win.caches, fetchFn = (...args) => win.fetch(...args), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms * pauseScale(win))) }) {
  const files = () => (assets ?? styleAssets(win.devicePixelRatio)).map((url) => ({ key: url, url }));
  const plans = new Map(); // city id -> [{key, tile}], loaded once
  let state = { kind: 'unknown', cities: cities.map(({ id, name }) => ({ id, name, saved: 0, total: 0, complete: false })), assetsSaved: false, persisted: null };
  let running = false;
  const listeners = new Set();
  const online = () => win.navigator.onLine !== false;
  const publish = (next) => { state = { ...state, ...next }; listeners.forEach((listener) => listener(state)); };

  async function loadPlans() {
    await Promise.all(cities.map(async ({ id }) => {
      if (plans.has(id)) return;
      try { plans.set(id, (await loadTiles(id)).map((tile) => ({ key: tileUrl(tile.z, tile.x, tile.y), tile }))); } catch { /* the city stays «unknown» until the next refresh */ }
    }));
  }

  async function readPersisted() {
    try { return (await win.navigator.storage?.persisted?.()) ?? null; } catch { return null; }
  }

  async function refresh() {
    if (running || !cacheStorage) return state;
    await loadPlans();
    const cache = await cacheStorage.open(SAVED_CACHE);
    const have = async (key) => Boolean(await cache.match(key));
    let assetsSaved = true;
    for (const { key } of files()) if (!(await have(key))) { assetsSaved = false; break; }
    const rows = [];
    for (const { id, name } of cities) {
      const plan = plans.get(id);
      if (!plan) { rows.push({ id, name, saved: 0, total: 0, complete: false }); continue; }
      let saved = 0;
      for (const { key } of plan) if (await have(key)) saved += 1;
      rows.push({ id, name, saved, total: plan.length, complete: saved === plan.length });
    }
    const known = rows.every((row) => row.total > 0);
    const anything = rows.some((row) => row.saved > 0);
    const kind = !known ? 'unknown' : rows.every((row) => row.complete) && assetsSaved ? 'complete' : anything || assetsSaved ? 'partial' : 'none';
    publish({ kind, cities: rows, assetsSaved, persisted: await readPersisted(), done: undefined, total: undefined });
    return state;
  }

  async function save() {
    if (running || !cacheStorage || !online()) return state;
    await loadPlans();
    if (!cities.every(({ id }) => plans.has(id))) return refresh();
    running = true;
    // Asking the browser not to clear this site's data happens in the same tap that starts the download (it may refuse).
    let persisted = null;
    try { persisted = (await win.navigator.storage?.persist?.()) ?? null; } catch { persisted = null; }
    const cache = await cacheStorage.open(SAVED_CACHE);
    const wanted = new Map(); // assets first (the map cannot be drawn without them), then city by city; a tile shared by two cities is saved once
    for (const item of files()) wanted.set(item.key, item);
    for (const { id } of cities) for (const item of plans.get(id)) if (!wanted.has(item.key)) wanted.set(item.key, item);
    const missing = [];
    for (const item of wanted.values()) if (!(await cache.match(item.key))) missing.push(item);
    let template = null; // today's address of the tiles
    const tileTemplate = async () => {
      if (!template) {
        const response = await fetchFn(TILEJSON_URL, { mode: 'cors' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        template = (await response.json()).tiles[0];
      }
      return template;
    };
    const attempt = async ({ key, url, tile }) => {
      try {
        const from = url ?? (await tileTemplate()).replace('{z}', tile.z).replace('{x}', tile.x).replace('{y}', tile.y);
        const response = await fetchFn(from, { mode: 'cors' });
        if (!response.ok) return false;
        await cache.put(key, response);
        return true;
      } catch { return false; }
    };
    const total = missing.length;
    let done = 0;
    publish({ kind: 'saving', done, total, persisted });
    const retry = [];
    for (const item of missing) { // one file at a time, politely (OpenFreeMap allows up to 4 at once)
      if (!(await attempt(item))) retry.push(item);
      done += 1;
      publish({ kind: 'saving', done, total });
      await pause(PAUSE_MS);
    }
    for (const item of retry) { // one more try for the files that failed, after a longer pause
      await pause(PAUSE_MS * 4);
      await attempt(item);
    }
    running = false;
    const after = await refresh();
    if (after.kind !== 'complete') publish({ kind: 'error' });
    return state;
  }

  return { refresh, save, getState: () => state, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}

export const createDefaultMapSaver = (cities, win = window) => createMapSaver({ cities: cities.map(({ id, name }) => ({ id, name })), loadTiles: (id) => loadCityTiles(id, readJson(win)), win });
