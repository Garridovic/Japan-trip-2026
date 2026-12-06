// Usage statistics with PostHog Cloud EU, only after the person accepts them: which features are used (events named from
// the fixed lists below), where the screen is touched (heatmaps, autocapture) and session recordings.
// Nothing typed is sent: fields are masked, element texts are not captured, private areas are blocked from recordings
// and page addresses lose everything but the view. Without consent PostHog is not even downloaded.
// Best effort: it listens to the page and never changes it.
import { VIEWS } from './views.js';
import { GUIDE_TABS } from './guide-tabs.js';
import { h } from './dom.js';

export const QUEUE_KEY = 'analytics-queue';
export const CONSENT_KEY = 'analytics-consent'; // 'yes' | 'no' | absent = not asked yet
export const OPT_OUT_KEY = 'analytics-off';
export const OPT_PARAM = 'analitica'; // ?analitica=no: this browser never counts (QA), ?analitica=si undoes it
export const QUEUE_LIMIT = 200;
export const REPEAT_MS = 10_000; // the same name again within this time counts once (typing, repeated taps)
export const API_HOST = 'https://eu.i.posthog.com';
export const SDK_URL = 'https://eu-assets.i.posthog.com/static/array.js';
const LOAD_DELAY_MS = 1500; // the download waits until the guide has drawn

// Areas with personal content (names, own lists, stamps, private lodging data, what was searched, where the person is).
// Recordings show an empty box in their place.
export const BLOCKED = [
  '#account-button', '#account-popover', '#account-greeting', '#account-invite',
  '#viaje', '#checklist-groups', '#checklist-footer', '#sellos', '#list-sheet', '.toast-region',
  '#search-results', '#map-search-drop', '#nearby-list', '.proximity-card', '.user-location-marker', '.leaflet-overlay-pane',
  '#own-sheet', '.own-card', '.own-chip', '.own-marker', '.leaflet-tooltip'
].join(', ');

// [selector, event]: a tap or click by the person (never one made by the code).
export const CLICKS = [
  ['#search-button', 'buscador/abrir'],
  ['.search-result', 'buscador/resultado'],
  ['#map-filters-button', 'mapa/abrir-filtros'],
  ['#map-nearby-button', 'mapa/cerca-de-mi'],
  ['#map-add-button', 'mapa/anadir-punto'],
  ['#map-offline-button', 'mapa/abrir-sin-conexion'],
  ['#save-offline-map', 'mapa/abrir-todo-guardado'],
  ['#offline-maps-download', 'ajustes/descargar-mapas'],
  ['#map-layers-button', 'mapa/capas'],
  ['[data-map-base="facil"]', 'mapa/fondo-facil'],
  ['[data-map-base="clasico"]', 'mapa/fondo-clasico'],
  ['[data-map-base="foto"]', 'mapa/fondo-foto'],
  ['#map-relief', 'mapa/relieve'],
  ['#locate-me, #follow-me', 'mapa/ubicacion'],
  ['.map-filter, .map-kind-filter, .map-only-filter', 'mapa/filtrar'],
  ['#map-order-toggle', 'mapa/orden-de-visita'],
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
  ['.highlight-toggle', 'mapa/destacar'],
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

export function isEnabled({ config, hostname, webdriver, optedOut }) {
  return /^phc_[A-Za-z0-9]+$/.test(config?.key ?? '') && (config.hosts ?? []).includes(hostname) && !webdriver && !optedOut;
}

/** An address of this site keeps only its path and the view (never share codes, sign-in codes, searches or anchors). */
export function cleanUrl(text, origin) {
  if (typeof text !== 'string' || !(text === origin || text.startsWith(`${origin}/`))) return text;
  try {
    const url = new URL(text);
    const view = url.searchParams.get('view');
    return `${url.origin}${url.pathname}${VIEWS.includes(view) && view !== 'guia' ? `?view=${view}` : ''}`;
  } catch { return origin; }
}

const APP_PARAMS = ['city', 'view', 'tab']; // the only things the guide itself keeps in the address

/**
 * The address without anything foreign to the app (tracking tags added by whoever shared the link, codes…). Recordings
 * keep the page's links, which carry the address bar's query inside compressed data that `before_send` cannot reach,
 * so the address bar itself is cleaned before PostHog reads it.
 */
export function appAddress(href) {
  const url = new URL(href);
  for (const key of [...url.searchParams.keys()]) if (!APP_PARAMS.includes(key)) url.searchParams.delete(key);
  return url.href;
}

/** cleanUrl on every string and key of an event (heatmap data is grouped by address, so keys matter). */
export function scrub(value, origin) {
  if (typeof value === 'string') return cleanUrl(value, origin);
  if (Array.isArray(value)) return value.map((item) => scrub(item, origin));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    const name = cleanUrl(key, origin);
    const next = scrub(item, origin);
    result[name] = Array.isArray(result[name]) && Array.isArray(next) ? [...result[name], ...next] : next;
  }
  return result;
}

export function posthogOptions(origin) {
  return {
    api_host: API_HOST,
    ui_host: 'https://eu.posthog.com',
    persistence: 'localStorage', // no cookies
    person_profiles: 'identified_only',
    autocapture: {
      dom_event_allowlist: ['click', 'change', 'submit'],
      element_attribute_ignorelist: ['aria-label', 'title', 'alt', 'value', 'placeholder', 'href', 'src', 'data-taxi-name', 'data-taxi-city', 'data-label', 'data-swipe']
    },
    mask_all_text: true,
    capture_pageview: false, // sent here, one per view
    capture_pageleave: true, // needed for scroll maps
    capture_heatmaps: true,
    capture_performance: false,
    capture_exceptions: false,
    capture_dead_clicks: false,
    enable_recording_console_log: false,
    disable_surveys: true,
    disable_web_experiments: true,
    advanced_disable_feature_flags: true,
    session_recording: {
      maskAllInputs: true,
      blockSelector: BLOCKED,
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: (request) => ({ ...request, name: cleanUrl(request.name, origin) })
    },
    before_send: (event) => event && scrub(event, origin)
  };
}

const read = (storage, key) => { try { return storage?.getItem(key) ?? null; } catch { return null; } };
const write = (storage, key, value) => {
  try { if (value === null) storage?.removeItem(key); else storage?.setItem(key, value); } catch { /* full or blocked */ }
};
const readQueue = (storage) => {
  try {
    const list = JSON.parse(read(storage, QUEUE_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item) => typeof item?.n === 'string' && Number.isFinite(item.t)) : [];
  } catch { return []; }
};

/**
 * Named events wait here, with their time, until PostHog is loaded and there is a connection (so the ones made
 * offline are not lost when the app is closed). `deliver` is null until then.
 */
export function createQueue({ storage, online = () => true, now = Date.now }) {
  const lastAt = new Map();
  let memory = readQueue(storage); // used as it is when storage is blocked
  let deliver = null;
  const save = () => write(storage, QUEUE_KEY, memory.length ? JSON.stringify(memory) : null);
  function flush() {
    while (deliver && memory.length && online()) {
      try { deliver(memory[0]); } catch { break; }
      memory.shift();
    }
    save();
  }
  return {
    flush,
    pending: () => memory.map((item) => item.n),
    connect(next) { deliver = next; flush(); },
    track(name, extra = {}) {
      const time = now();
      if (time - (lastAt.get(name) ?? -Infinity) < REPEAT_MS) return;
      lastAt.set(name, time);
      memory.push({ n: name, t: time, ...extra });
      if (memory.length > QUEUE_LIMIT) memory = memory.slice(-QUEUE_LIMIT);
      flush();
    }
  };
}

/** PostHog's own loader reads `window.posthog._i` when its script arrives. */
function loadPosthog(win, key, options) {
  return new Promise((resolve, reject) => {
    const stub = [];
    stub._i = [[key, { ...options, loaded: resolve }, 'posthog']];
    stub.__SV = 1;
    win.posthog = stub;
    const script = win.document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => { script.remove(); reject(new Error('PostHog not reachable')); };
    win.document.head.append(script);
  });
}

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
  const choice = new URLSearchParams(win.location.search).get(OPT_PARAM);
  if (choice === 'no') write(storage, OPT_OUT_KEY, '1');
  if (choice === 'si') write(storage, OPT_OUT_KEY, null);
  return choice === 'no' || read(storage, OPT_OUT_KEY) === '1';
}

/** Starts counting (only ever called with consent). */
function start({ config, userId, win, storage }) {
  const queue = createQueue({ storage, online: () => win.navigator.onLine !== false });
  const city = () => new URLSearchParams(win.location.search).get('city');
  const track = (name) => {
    const at = city();
    queue.track(name, at && /^[a-z-]{1,20}$/.test(at) ? { c: at } : {});
  };
  let loading = false;
  let posthog = null;
  const cleanAddress = () => {
    const clean = appAddress(win.location.href);
    if (clean !== win.location.href) win.history.replaceState(win.history.state, '', clean);
  };
  win.addEventListener('popstate', cleanAddress); // an older history entry may still carry them
  const load = () => {
    if (posthog || loading || win.navigator.onLine === false) return;
    loading = true;
    cleanAddress();
    loadPosthog(win, config.key, posthogOptions(win.location.origin)).then((client) => {
      posthog = client;
      if (read(storage, CONSENT_KEY) !== 'yes') return; // withdrawn while it was downloading
      if (userId) client.identify(userId); // the account's opaque id: no name, no e-mail
      else if (client.get_property?.('$user_state') === 'identified') client.reset();
      let view = null;
      const pageview = () => {
        if (win.document.body.dataset.view === view) return;
        view = win.document.body.dataset.view;
        client.capture('$pageview');
      };
      new win.MutationObserver(pageview).observe(win.document.body, { attributes: true, attributeFilter: ['data-view'] });
      pageview();
      queue.connect(({ n, t, c }) => client.capture(n, c ? { ciudad: c } : {}, { timestamp: new Date(t) }));
    }, (error) => console.warn('[analytics]', error.message)).finally(() => { loading = false; });
  };
  track('app/abrir');
  if (win.matchMedia?.('(display-mode: standalone)').matches || win.navigator.standalone) track('app/abrir-instalada');
  watch(win.document, win, track);
  win.addEventListener('online', () => { load(); queue.flush(); });
  win.setTimeout(load, LOAD_DELAY_MS);
  return () => { // withdraw
    try { posthog?.opt_out_capturing(); posthog?.reset(); } catch { /* never mind */ }
    write(storage, QUEUE_KEY, null);
  };
}

/** The question the first time, and a switch to change the answer later (account screen, or «Apariencia» without accounts). */
function consentUi({ win, storage, accept, withdraw, addSetting }) {
  const doc = win.document;
  const on = () => read(storage, CONSENT_KEY) === 'yes';
  let repaint = () => {};
  const setting = () => {
    const state = h('p', { class: 'muted small' });
    const toggle = h('button', { type: 'button', class: 'filter analytics-toggle', onclick: () => answer(!on()) });
    repaint = () => {
      state.textContent = on() ? 'Activadas: se registra cómo usas la guía, sin lo que escribes.' : 'Desactivadas.';
      toggle.textContent = on() ? 'Desactivar estadísticas' : 'Activar estadísticas';
    };
    repaint();
    return h('div', { class: 'analytics-setting' }, state, toggle);
  };
  const banner = h('div', { class: 'consent-banner', id: 'consent-banner', role: 'region', 'aria-label': 'Estadísticas de uso' },
    h('p', {}, h('strong', {}, '¿Nos ayudas a mejorar la guía? '),
      'Si aceptas, se registra qué usas, dónde tocas y grabaciones de la pantalla (sin lo que escribes, tus listas ni tus datos). Va a PostHog, en la UE, y se asocia a tu cuenta si has entrado.'),
    h('div', { class: 'consent-actions' },
      h('button', { type: 'button', class: 'filter', id: 'consent-no', onclick: () => answer(false) }, 'No, gracias'),
      h('button', { type: 'button', class: 'filter', id: 'consent-yes', onclick: () => answer(true) }, 'Aceptar')));
  function answer(yes) {
    const was = read(storage, CONSENT_KEY);
    write(storage, CONSENT_KEY, yes ? 'yes' : 'no');
    banner.remove();
    repaint();
    if (yes && was !== 'yes') accept();
    if (!yes && was === 'yes') withdraw();
  }
  if (addSetting) addSetting('Estadísticas de uso', setting);
  else doc.getElementById('theme-popover')?.append(h('h2', {}, 'Estadísticas de uso'), setting());
  if (read(storage, CONSENT_KEY) !== null) return;
  doc.body.append(banner);
  // Room at the end of every screen, so the last links can be scrolled above the question (theme.css).
  if (win.ResizeObserver) new win.ResizeObserver(() => doc.body.style.setProperty('--consent-height', `${banner.offsetHeight}px`)).observe(banner);
}

export function initAnalytics({ config, userId = null, addSetting = null, win = window } = {}) {
  let storage = null;
  try { storage = win.localStorage; } catch { /* blocked */ }
  const optedOut = readOptOut(win, storage);
  if (!isEnabled({ config, hostname: win.location.hostname, webdriver: win.navigator.webdriver, optedOut })) return false;
  let stop = null;
  const accept = () => { stop = start({ config, userId, win, storage }); };
  // Turning it off reloads the page: the surest way to leave nothing of PostHog running.
  const withdraw = () => { stop?.(); win.location.reload(); };
  if (read(storage, CONSENT_KEY) === 'yes') accept();
  consentUi({ win, storage, accept, withdraw, addSetting });
  return true;
}
