// The background of the map and the «Capas» choice: «Fácil de leer» (OpenFreeMap vector, drawn by MapLibre),
// «Clásico» (OpenStreetMap), «Foto aérea» (GSI, the Japanese national map agency) and «Relieve» on top of any of them.
// Markers, routes and groups stay in Leaflet and do not care which one is underneath.
import { TILE_URL, PHOTO_URL, RELIEF_URL, VECTOR_HOST, STYLE_URL } from './tiles.js';
import { createVectorStore } from './vector-store.js';
import { buildGuideStyle } from './map-style.js';

export const BASES = ['facil', 'clasico', 'foto'];
export const BASE_KEY = 'map-base';
export const RELIEF_KEY = 'map-relief';
export const MAX_ZOOM = 19;

const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
const OSM_CREDIT = `&copy; ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`;
export const ATTRIBUTION = {
  facil: `${link('https://openfreemap.org', 'OpenFreeMap')} &copy; ${link('https://www.openmaptiles.org/', 'OpenMapTiles')} ${OSM_CREDIT}`,
  clasico: OSM_CREDIT,
  gsi: link('https://maps.gsi.go.jp/development/ichiran.html', '地理院タイル')
};

/** Automated browsers (tests) start on «Clásico», plain image tiles they can count, unless they choose another one. */
export const defaultBase = (win) => (win.navigator?.webdriver ? 'clasico' : 'facil');

export function readBase(storage, fallback) {
  try {
    const value = storage?.getItem(BASE_KEY);
    return BASES.includes(value) ? value : fallback;
  } catch { return fallback; }
}

/**
 * The background really shown. Only «Fácil de leer» can be saved, so without a connection it replaces the others when
 * there is a saved map. If it cannot be drawn on this phone, «Clásico» takes its place.
 */
export function effectiveBase({ chosen, online = true, saved = false, failed = false }) {
  let base = chosen;
  if (!online && saved && base !== 'facil') base = 'facil';
  if (base === 'facil' && failed) base = 'clasico';
  return base;
}

export const isDark = (win, root) => {
  const forced = root?.dataset?.theme;
  if (forced) return forced === 'dark';
  return Boolean(win.matchMedia?.('(prefers-color-scheme: dark)').matches);
};

export function hasWebGL(doc) {
  try {
    const canvas = doc.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch { return false; }
}

const loadScript = (doc, src) => new Promise((resolve, reject) => {
  const script = doc.createElement('script');
  script.src = src;
  script.onload = resolve;
  script.onerror = () => { script.remove(); reject(new Error(`No se pudo cargar ${src}`)); };
  doc.head.appendChild(script);
});

let library = null;
/** MapLibre weighs about 1 MB: it is only loaded when «Fácil de leer» is going to be seen. */
function loadLibrary(win, doc) {
  library ??= (async () => {
    if (!win.maplibregl) await loadScript(doc, 'assets/vendor/maplibre/maplibre-gl.js');
    if (!win.L.maplibreGL) await loadScript(doc, 'assets/vendor/maplibre/leaflet-maplibre-gl.js');
  })().catch((error) => { library = null; throw error; });
  return library;
}

export function initMapBase({ map, element, win = window, doc = document, L = win.L }) {
  map.attributionControl?.setPrefix(false); // the credits of the map need the room
  let storage = null;
  try { storage = win.localStorage; } catch { /* blocked: the choice lasts this visit */ }
  const store = createVectorStore({ cacheStorage: win.caches, fetchFn: (...args) => win.fetch(...args) });
  let chosen = readBase(storage, defaultBase(win));
  let relief = false;
  try { relief = storage?.getItem(RELIEF_KEY) === 'on'; } catch { /* off */ }
  let failed = false;
  let webgl = null; // asked once: phones only allow a few drawing contexts
  let shown = null; // {base, layer}
  let vectorDark = null;
  let visible = typeof win.IntersectionObserver !== 'function';
  let turn = 0;
  const listeners = new Set();

  map.createPane('basemap-gl').style.zIndex = 150; // under the image tiles' pane, never colour-inverted
  const reliefPane = map.createPane('relief');
  reliefPane.style.zIndex = 250;
  reliefPane.style.pointerEvents = 'none';
  const reliefLayer = L.tileLayer(RELIEF_URL, { pane: 'relief', minZoom: 5, maxNativeZoom: 16, maxZoom: MAX_ZOOM, attribution: ATTRIBUTION.gsi, crossOrigin: 'anonymous' });
  const raster = {
    clasico: () => L.tileLayer(TILE_URL, { maxZoom: MAX_ZOOM, attribution: ATTRIBUTION.clasico, crossOrigin: 'anonymous' }),
    foto: () => L.tileLayer(PHOTO_URL, { maxZoom: MAX_ZOOM, maxNativeZoom: 18, attribution: ATTRIBUTION.gsi, crossOrigin: 'anonymous' })
  };

  const state = () => ({ chosen, shown: shown?.base ?? null, relief, failed });
  const emit = () => listeners.forEach((listener) => listener(state()));

  async function styleNow(dark) {
    const response = await store.get(STYLE_URL);
    return buildGuideStyle(await response.json(), { dark });
  }

  async function createVector() {
    webgl ??= hasWebGL(doc);
    if (!webgl) throw new Error('Este navegador no tiene WebGL');
    await loadLibrary(win, doc);
    const gl = win.maplibregl;
    // MapLibre asks for «ofm://host/…», answered here from the phone or the network.
    gl.addProtocol('ofm', async (params, abort) => {
      const response = await store.get(`https://${params.url.slice('ofm://'.length)}`, { signal: abort?.signal });
      return { data: params.type === 'json' ? await response.json() : await response.arrayBuffer() };
    });
    const dark = isDark(win, doc.documentElement);
    const layer = L.maplibreGL({
      style: await styleNow(dark),
      pane: 'basemap-gl',
      attributionControl: { customAttribution: ATTRIBUTION.facil },
      localIdeographFontFamily: '"Hiragino Sans", "Noto Sans JP", sans-serif',
      transformRequest: (url) => ({ url: url.startsWith(`https://${VECTOR_HOST}/`) ? `ofm://${url.slice('https://'.length)}` : url })
    });
    vectorDark = dark;
    return layer;
  }

  function remove() {
    if (!shown) return;
    map.removeLayer(shown.layer);
    shown = null;
  }

  async function apply() {
    if (!visible || !map._loaded) return;
    const mine = ++turn;
    const online = win.navigator.onLine !== false;
    const saved = online ? false : await store.hasSaved();
    const base = effectiveBase({ chosen, online, saved, failed });
    if (relief && !map.hasLayer(reliefLayer)) reliefLayer.addTo(map);
    if (!relief && map.hasLayer(reliefLayer)) map.removeLayer(reliefLayer);
    if (mine !== turn) return;
    if (shown?.base === base) { emit(); return; }
    let layer;
    try {
      layer = base === 'facil' ? await createVector() : raster[base]();
      if (mine !== turn) return;
      remove();
      layer.addTo(map);
    } catch (error) {
      if (base !== 'facil') throw error;
      console.warn('Mapa «Fácil de leer» no disponible', error);
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
      failed = true;
      apply();
      return;
    }
    shown = { base, layer };
    element.dataset.base = base;
    delete element.dataset.drawn;
    if (base === 'facil') {
      const gl = layer.getMaplibreMap();
      gl.on('error', (event) => console.debug('Mapa:', event.error?.message)); // a tile that is not saved, offline
      // The base style asks for a few icons its sheet does not have: an empty one keeps the console quiet.
      gl.on('styleimagemissing', (event) => { if (!gl.hasImage(event.id)) gl.addImage(event.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
      gl.once('idle', () => { element.dataset.drawn = 'true'; }); // for tests
    }
    emit();
  }

  async function repaintTheme() {
    if (shown?.base !== 'facil') return;
    const dark = isDark(win, doc.documentElement);
    if (dark === vectorDark) return;
    vectorDark = dark;
    try { shown.layer.getMaplibreMap().setStyle(await styleNow(dark), { diff: false }); } catch { vectorDark = !dark; }
  }

  if (typeof win.MutationObserver === 'function') new win.MutationObserver(repaintTheme).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  win.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', repaintTheme);
  win.addEventListener('online', () => { failed = false; apply(); });
  win.addEventListener('offline', () => apply());
  if (typeof win.IntersectionObserver === 'function') {
    const observer = new win.IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      visible = true;
      observer.disconnect();
      apply();
    }, { rootMargin: '300px' });
    observer.observe(element);
  }
  map.whenReady(() => apply());

  return {
    state,
    onChange(listener) { listeners.add(listener); listener(state()); },
    choose(base) {
      if (!BASES.includes(base)) return;
      chosen = base;
      failed = false;
      try { storage?.setItem(BASE_KEY, base); } catch { /* this visit only */ }
      emit();
      apply();
    },
    setRelief(on) {
      relief = Boolean(on);
      try { storage?.setItem(RELIEF_KEY, relief ? 'on' : 'off'); } catch { /* this visit only */ }
      emit();
      apply();
    }
  };
}
