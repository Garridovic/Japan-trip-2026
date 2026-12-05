// "Guardar mapa para usar sin conexión": saves the «Fácil de leer» map of the city (style, icons, letters and a plan of
// tiles, see tiles.js) and always says what is saved. Reused by any view that shows the same control.
import { tileUrl, describeSaveState, estimateMegabytes, VECTOR_HOST, STYLE_URL, TILEJSON_URL } from './tiles.js';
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

export function initMapOffline({ button, status, progress, assets, win = window, cacheStorage = win.caches, fetchFn = (...args) => win.fetch(...args), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms * pauseScale(win))) }) {
  let plan = []; // {key, url?, tile?}: url is missing for tiles until the tile index says where they live today
  let city = 'la ciudad';
  let megabytes;
  let state = { kind: 'none', total: 0 };
  let running = false;

  const online = () => win.navigator.onLine !== false;
  const render = () => {
    const view = describeSaveState(state, { online: online(), city, megabytes });
    status.textContent = plan.length ? view.text : '';
    button.textContent = view.button;
    button.disabled = view.disabled || !plan.length;
    button.dataset.state = state.kind;
    if (progress) {
      progress.hidden = state.kind !== 'saving';
      progress.max = Math.max(1, state.total ?? 1);
      progress.value = state.done ?? 0;
    }
  };

  async function coverage() {
    if (!cacheStorage || !plan.length) return 0;
    const cache = await cacheStorage.open(SAVED_CACHE);
    let saved = 0;
    for (const { key } of plan) if (await cache.match(key)) saved += 1;
    return saved;
  }

  async function refresh() {
    if (running) return;
    const saved = await coverage();
    state = saved === 0 ? { kind: 'none', total: plan.length }
      : saved === plan.length ? { kind: 'complete', total: plan.length }
        : { kind: 'partial', saved, total: plan.length };
    render();
  }

  async function save() {
    if (running || !plan.length || !online()) return;
    running = true;
    const cache = await cacheStorage.open(SAVED_CACHE);
    let done = 0;
    let failed = 0;
    const missing = [];
    for (const item of plan) if (!(await cache.match(item.key))) missing.push(item);
    const alreadySaved = plan.length - missing.length;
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
    state = { kind: 'saving', done: alreadySaved, total: plan.length };
    render();
    const retry = [];
    for (const tile of missing) {
      if (!(await attempt(tile))) retry.push(tile);
      done += 1;
      state = { kind: 'saving', done: alreadySaved + done, total: plan.length };
      render();
      await pause(PAUSE_MS);
    }
    for (const tile of retry) { // one more try for the tiles that failed, after a longer pause
      await pause(PAUSE_MS * 4);
      if (!(await attempt(tile))) failed += 1;
    }
    running = false;
    const saved = await coverage();
    state = failed === 0 && saved === plan.length ? { kind: 'complete', total: plan.length }
      : { kind: 'error', total: plan.length, saved, failed: plan.length - saved };
    render();
  }

  button.addEventListener('click', save);
  win.addEventListener('online', refresh);
  win.addEventListener('offline', render);
  button.hidden = !cacheStorage;
  render();

  return {
    /** Called when the active city (and so its tile plan) changes. */
    async setPlan(tiles, cityName, size) {
      const files = (assets ?? styleAssets(win.devicePixelRatio)).map((url) => ({ key: url, url }));
      plan = tiles.length ? [...files, ...tiles.map((tile) => ({ key: tileUrl(tile.z, tile.x, tile.y), tile }))] : [];
      city = cityName ?? city;
      megabytes = size ?? (tiles.length ? estimateMegabytes(tiles.length) : undefined);
      await refresh();
    },
    refresh,
    save,
    getState: () => state
  };
}
