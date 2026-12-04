// Which features are used, and how often. One GoatCounter event per use, named from the fixed lists below.
// Nothing typed, no names, no places, no URL, no screen size and no referrer leave the phone: only the event name.
// No third-party script is loaded. Everything here is best effort: it listens to the page and never changes it.
// Without a connection (or with GoatCounter blocked) the names wait in a short queue on the device.
import { VIEWS } from './views.js';
import { GUIDE_TABS } from './guide-tabs.js';

export const QUEUE_KEY = 'analytics-queue';
export const OPT_OUT_KEY = 'analytics-off';
export const OPT_PARAM = 'analitica'; // ?analitica=no stops counting on this browser, ?analitica=si starts again
export const QUEUE_LIMIT = 200;
export const REPEAT_MS = 10_000; // the same name again within this time counts once (typing, repeated taps)
const SPACING_MS = 400; // GoatCounter accepts 4 requests a second
const TIMEOUT_MS = 8000;

// [selector, event]: a tap or click by the person (never one made by the code).
export const CLICKS = [
  ['#search-button', 'buscador/abrir'],
  ['.search-result', 'buscador/resultado'],
  ['#map-filters-button', 'mapa/abrir-filtros'],
  ['#map-nearby-button', 'mapa/cerca-de-mi'],
  ['#map-offline-button', 'mapa/abrir-sin-conexion'],
  ['#save-offline-map', 'mapa/guardar'],
  ['#locate-me, #follow-me', 'mapa/ubicacion'],
  ['.map-filter, .map-kind-filter, .map-only-filter', 'mapa/filtrar'],
  ['#map-route-button', 'mapa/ruta-del-dia'],
  ['.map-city-card, .city-tabs [data-city]', 'ciudad/elegir'],
  ['a.map-card-action.is-primary', 'mapa/como-llegar'],
  ['[data-taxi]', 'taxi/abrir'],
  ['#currency-button', 'conversor/abrir'],
  ['.phrase-card .phrase-btn.is-primary', 'frases/mostrar'],
  ['.phrase-card .phrase-fav', 'frases/favorita'],
  ['.phrase-audio', 'frases/escuchar'],
  ['.dish-open', 'platos/mostrar'],
  ['#dish-show .phrase-btn', 'platos/escuchar'],
  ['.dish-fav', 'platos/favorito'],
  ['.dish-tried, #dish-show [aria-label^="Lo probé"]', 'platos/probado'],
  ['#food-day-filters button, #food-type-filters button', 'comer/filtrar'],
  ['#extras-toolbar button', 'otros-lugares/filtrar'],
  ['.afternoon-chip', 'tarde/tematica'],
  ['.ai-button', 'ia/abrir'],
  ['#ai-copy, #ai-copy-top', 'ia/copiar'],
  ['#poi-visited, .popup-visit-button', 'visitado/marcar'],
  ['#weather-strip button', 'tiempo/por-horas'],
  ['.progress-open', 'diario/abrir'],
  ['.checklist-paste', 'checklist/pegar-lista'],
  ['.list-sheet-button.is-share', 'checklist/compartir'],
  ['.lodging-copy', 'alojamiento/copiar-direccion'],
  ['#lodging-pdf', 'alojamiento/pdf'],
  ['#theme-button', 'ajustes/apariencia'],
  ['#offline-chip', 'ajustes/sin-conexion'],
  ['#account-button', 'ajustes/cuenta']
];

// [selector of the field, event]: the person types in it. What they type is never read.
export const INPUTS = [
  ['#search-input', 'buscador/escribir'],
  ['#map-search-input', 'mapa/buscar'],
  ['#phrases-search', 'frases/buscar'],
  ['#dishes-search', 'platos/buscar'],
  ['#currency-input', 'conversor/usar'],
  ['#ai-idea', 'ia/idea-propia']
];

export const SUBMITS = [
  ['.checklist-form', 'checklist/anadir'],
  ['#stamp-form', 'sellos/anadir']
];

// A <details> the person opens (the tap on its summary while it is closed).
export const OPENINGS = [
  ['.day-detail', 'dia/abrir'],
  ['.tips-group', 'consejos/abrir'],
  ['.checklist-group', 'checklist/abrir-lista']
];

/** Where one count is sent. Only the name, the «it is an event» flag, «count every use» and a cache buster. */
export function countUrl(code, name, random = Math.random().toString(36).slice(2, 7)) {
  const query = new URLSearchParams({ p: name, e: 'true', ns: 'true', rnd: random });
  return `https://${code}.goatcounter.com/count?${query}`;
}

export function isEnabled({ config, hostname, webdriver, optedOut }) {
  return /^[a-z0-9-]+$/i.test(config?.code ?? '') && (config.hosts ?? []).includes(hostname) && !webdriver && !optedOut;
}

const readQueue = (storage) => {
  try {
    const list = JSON.parse(storage?.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((name) => typeof name === 'string') : [];
  } catch { return []; }
};

/** The sender: remembers what is pending and sends it one at a time while there is a connection. */
export function createTracker({ code, storage, send, online = () => true, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const lastAt = new Map();
  let memory = readQueue(storage); // used as it is when storage is blocked
  let flushing = null;
  const save = () => { try { storage?.setItem(QUEUE_KEY, JSON.stringify(memory)); } catch { /* full or blocked */ } };

  async function drain() {
    while (memory.length && online()) {
      try { await send(countUrl(code, memory[0])); } catch { return; } // kept for the next chance
      memory.shift();
      save();
      if (memory.length) await wait(SPACING_MS);
    }
  }
  const flush = () => {
    flushing ??= drain().finally(() => { flushing = null; });
    return flushing;
  };
  return {
    flush,
    pending: () => [...memory],
    track(name) {
      const time = now();
      if (time - (lastAt.get(name) ?? -Infinity) < REPEAT_MS) return Promise.resolve();
      lastAt.set(name, time);
      memory.push(name);
      if (memory.length > QUEUE_LIMIT) memory = memory.slice(-QUEUE_LIMIT);
      save();
      return flush();
    }
  };
}

/** Fails when there is no connection or the domain is blocked; any answer of the server counts as delivered. */
const sendWithFetch = (win) => (url) => win.fetch(url, {
  mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', keepalive: true,
  signal: win.AbortSignal?.timeout?.(TIMEOUT_MS)
});

/** Connects the listeners and observers to `track`. They only read the page. */
export function watch(doc, win, track) {
  const match = (target, table) => table.filter(([selector]) => target?.closest?.(selector)).map(([, name]) => name);
  const listen = (type, handler) => doc.addEventListener(type, (event) => {
    try { handler(event); } catch (error) { console.warn('[analytics]', error); }
  }, { capture: true, passive: true });

  listen('click', (event) => {
    if (!event.isTrusted) return; // the app clicks some buttons by itself
    match(event.target, CLICKS).forEach(track);
    const summary = event.target.closest?.('summary');
    if (summary && !summary.parentElement.open) OPENINGS.filter(([selector]) => summary.parentElement.matches(selector)).forEach(([, name]) => track(name));
  });
  listen('input', (event) => match(event.target, INPUTS).forEach(track));
  listen('submit', (event) => match(event.target, SUBMITS).forEach(track));
  listen('change', (event) => {
    if (event.target.matches?.('.checklist-item input[type="checkbox"]')) track('checklist/marcar');
  });
  doc.addEventListener('map:select', () => { if (doc.body.dataset.view === 'mapa') track('mapa/tocar-lugar'); });

  // Views, guide tabs and the place sheet change by taps, links, swipes or Back: watch the result, not each way in.
  const guide = doc.getElementById('city-view');
  const detail = doc.getElementById('poi-modal');
  let view = null;
  let tab = null;
  let detailOpen = false;
  const look = () => {
    const nextView = doc.body.dataset.view;
    if (nextView !== view && VIEWS.includes(nextView)) { view = nextView; track(`vista/${view}`); }
    const nextTab = guide?.dataset.guideTab;
    if (view === 'guia' && nextTab !== tab && GUIDE_TABS.includes(nextTab)) { tab = nextTab; track(`pestana/${tab}`); }
    const open = Boolean(detail) && !detail.hidden;
    if (open && !detailOpen) track('ficha/abrir');
    detailOpen = open;
  };
  if (win.MutationObserver) {
    const observer = new win.MutationObserver(look);
    observer.observe(doc.body, { attributes: true, attributeFilter: ['data-view'] });
    if (guide) observer.observe(guide, { attributes: true, attributeFilter: ['data-guide-tab'] });
    if (detail) observer.observe(detail, { attributes: true, attributeFilter: ['hidden'] });
  }
  look();
}

function readOptOut(win, storage) {
  try {
    const choice = new URLSearchParams(win.location.search).get(OPT_PARAM);
    if (choice === 'no') storage.setItem(OPT_OUT_KEY, '1');
    if (choice === 'si') storage.removeItem(OPT_OUT_KEY);
    return storage.getItem(OPT_OUT_KEY) === '1';
  } catch { return false; }
}

export function initAnalytics({ config, win = window } = {}) {
  let storage = null;
  try { storage = win.localStorage; } catch { /* blocked */ }
  const optedOut = readOptOut(win, storage);
  if (!isEnabled({ config, hostname: win.location.hostname, webdriver: win.navigator.webdriver, optedOut })) return null;
  const tracker = createTracker({ code: config.code, storage, send: sendWithFetch(win), online: () => win.navigator.onLine !== false });
  tracker.track('app/abrir');
  if (win.matchMedia?.('(display-mode: standalone)').matches || win.navigator.standalone) tracker.track('app/abrir-instalada');
  watch(win.document, win, (name) => tracker.track(name));
  win.addEventListener('online', () => tracker.flush());
  return tracker;
}
