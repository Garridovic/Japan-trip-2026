// Service worker: makes the guide work without a connection after the first visit.
// VERSION is stamped by scripts/build-offline.js; a new version installs a fresh cache and removes the old one.
const VERSION = 'fc9a926135';
const APP_CACHE = `japan-guide-${VERSION}`;
const TILE_CACHE = 'japan-tiles-v1';
const MAX_TILES = 700;
const TILE_HOST = 'tile.openstreetmap.org';
const INSTALLED_KEY = '__installed';

const abs = (path) => new URL(path, self.registration.scope).href;
const loadManifest = async () => (await fetch(abs('offline-manifest.json'), { cache: 'reload' })).json();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Downloads one file into the cache; a flaky connection gets three tries before the file counts as missing. */
async function fetchInto(cache, path, { tries = 3 } = {}) {
  try {
    const response = await fetch(abs(path), { cache: 'reload' });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    await cache.put(abs(path), response);
  } catch (error) {
    if (tries <= 1) throw error;
    await wait(400);
    return fetchInto(cache, path, { tries: tries - 1 });
  }
}

async function inBatches(items, size, task) {
  for (let i = 0; i < items.length; i += size) await Promise.allSettled(items.slice(i, i + size).map(task));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const manifest = await loadManifest();
    const cache = await caches.open(APP_CACHE);
    // The app itself must be complete, otherwise the install fails and the previous version keeps working.
    const missing = [];
    await inBatches(manifest.required, 8, (path) => fetchInto(cache, path).catch((error) => { missing.push(error.message); }));
    if (missing.length) throw new Error(`Offline install incomplete: ${missing.join(', ')}`);
    await cache.put(abs(INSTALLED_KEY), new Response(JSON.stringify({ at: Date.now(), version: VERSION }), { headers: { 'content-type': 'application/json' } }));
    await cache.put(abs('offline-manifest.json'), new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/json' } }));
    // No skipWaiting here: a new version waits until the person presses «Actualizar» (the page sends 'skip-waiting'),
    // loads the page again (`switchToWaiting`) or closes the app, so a page is never reloaded, nor its files replaced, while it is being used. A first install has
    // nothing to wait for and activates by itself. The small photos (optional) are NOT downloaded here: the install only
    // saves the app so the new version is ready in seconds; they are fetched once the worker is active (`fillInBackground`).
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('japan-guide-') && name !== APP_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
    // Not awaited on purpose (activation must finish quickly); the page also asks for it ('fill') if the worker is stopped first.
    fillInBackground();
    // The page asks again with a message (which keeps the worker alive until the photos are in): activation itself must finish quickly,
    // so a download started here alone can be cut short when the browser stops the idle worker.
    broadcast({ type: 'offline-resume' });
  })());
});

// An empty page that waits until the new version is in charge and then loads the same address again: the person's own
// refresh, finished by the new version. It must wait: asking again at once reaches the old worker (or hangs the browser).
const SWITCH_PAGE = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title></title>
<script>(async () => {
  const until = Date.now() + 5000;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    while (Date.now() < until && (registration.waiting || registration.active?.state !== 'activated')) await new Promise((done) => setTimeout(done, 50));
  } finally {
    location.reload();
  }
})();</script>`;
const SWITCH_CACHE = 'japan-switch'; // remembers the last attempt even if the browser restarts the worker in between
const SWITCH_AGAIN_MS = 10 * 1000;

/**
 * A plain refresh does not activate a waiting version by itself: the browser keeps the old worker while a page is open.
 * So when the person loads the page and a downloaded version is waiting, it takes over before anything is painted.
 * Not with two or more pages open (the others are in use) nor offline (activating drops the old copy, photos included,
 * and the new ones could not be downloaded). Tried once in a while only, so it can never loop.
 */
async function switchToWaiting() {
  const next = self.registration.waiting;
  if (!next || self.navigator.onLine === false) return false;
  if ((await self.clients.matchAll({ type: 'window' })).length > 1) return false;
  const memory = await caches.open(SWITCH_CACHE);
  const last = await memory.match(abs('__last-switch'));
  if (last && Date.now() - Number(await last.text()) < SWITCH_AGAIN_MS) return false;
  await memory.put(abs('__last-switch'), new Response(String(Date.now())));
  next.postMessage({ type: 'skip-waiting' });
  return true;
}

/**
 * Gives every script and stylesheet of the page an address that carries this version. Safari (WebKit) keeps scripts in
 * memory and reuses them on a reload without asking the worker, so the new version's number was shown while the old code
 * ran. A new address cannot be answered from that memory. The import map does the same for the imports inside modules
 * (the worker finds the file ignoring `?v=`).
 */
function stampPage(html, files) {
  const stamp = (path) => `${path}?v=${VERSION}`;
  const imports = Object.fromEntries(files.filter((file) => file.endsWith('.js')).map((file) => [`./${file}`, `./${stamp(file)}`]));
  return html
    .replace(/(<script\b[^>]*?\ssrc="|<link\b[^>]*?\srel="(?:stylesheet|modulepreload)"[^>]*?\shref=")([^":?]+)"/g, (_all, start, path) => `${start}${stamp(path)}"`)
    .replace(/<meta charset="utf-8">/i, (meta) => `${meta}\n  <script type="importmap">${JSON.stringify({ imports })}</script>`);
}

async function appPage(cache) {
  const saved = await cache.match(abs('index.html'));
  if (!saved) return null;
  const { required } = await cachedManifest(cache);
  return new Response(stampPage(await saved.text(), required), { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function navigationResponse(request) {
  if (await switchToWaiting().catch(() => false)) {
    return new Response(SWITCH_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const cache = await caches.open(APP_CACHE);
  return (await appPage(cache).catch(() => cache.match(abs('index.html')))) ?? fetch(request);
}

async function assetResponse(request) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  // A response saved from the plain address keeps that address, and a module would take it as its own. A fresh Response has
  // none, so the module keeps the stamped one it asked for (updates.js reads its build from it).
  if (cached) return new URL(request.url).searchParams.has('v') ? new Response(cached.body, cached) : cached;
  try {
    const response = await fetch(request);
    if (response.ok && /\/(assets|data)\//.test(request.url)) cache.put(request, response.clone());
    return response;
  } catch (error) {
    // A photo that was never stored: show the next smaller copy instead of nothing (1600 -> 960 -> 480).
    const smaller = [['-1600.webp', '-960.webp'], ['-960.webp', '-480.webp']].find(([from]) => request.url.endsWith(from));
    if (smaller) {
      const fallback = await cache.match(request.url.replace(smaller[0], smaller[1])) ?? await cache.match(request.url.replace(smaller[0], '-480.webp'));
      if (fallback) return fallback;
    }
    // A data file that was never saved does not exist (every real dataset is in the precache): answer 404 like the
    // server would, so optional datasets (for example a city without events.json) are simply skipped offline.
    if (/\/data\//.test(request.url)) return new Response('Not found', { status: 404 });
    throw error;
  }
}

async function trimTiles(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(key);
}

async function tileResponse(request) {
  const cache = await caches.open(TILE_CACHE);
  const cached = await cache.match(request.url);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type !== 'opaque') {
    await cache.put(request.url, response.clone());
    trimTiles(cache);
  }
  return response;
}

/** version.json?fresh=...: the newest deployed version, straight from the network; the saved copy only when there is no network. */
async function freshResponse(request) {
  try {
    return await fetch(request.url, { cache: 'no-store' });
  } catch (error) {
    const cache = await caches.open(APP_CACHE);
    return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname.endsWith('/data/version.json') && url.searchParams.has('fresh')) {
    event.respondWith(freshResponse(request));
    return;
  }
  if (url.hostname === TILE_HOST) event.respondWith(tileResponse(request));
  else if (url.origin === self.location.origin && url.href.startsWith(self.registration.scope)) {
    event.respondWith(request.mode === 'navigate' ? navigationResponse(request) : assetResponse(request));
  }
});

async function broadcast(message) {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true })) client.postMessage(message);
}

async function cachedManifest(cache) {
  const stored = await cache.match(abs('offline-manifest.json'));
  return stored ? stored.json() : loadManifest();
}

/** Checks the cache against the manifest, file by file: "installed" is not the same as "complete". */
async function buildReport() {
  const cache = await caches.open(APP_CACHE);
  const manifest = await cachedManifest(cache);
  const have = new Set((await cache.keys()).map((request) => request.url));
  const missing = (list) => list.filter((path) => !have.has(abs(path)));
  // A copy that is complete but has no «saved on» stamp (an interrupted install, an older version) gets one now, so the date is never «—».
  if (!have.has(abs(INSTALLED_KEY)) && missing(manifest.required).length === 0) {
    await cache.put(abs(INSTALLED_KEY), new Response(JSON.stringify({ at: Date.now(), version: VERSION }), { headers: { 'content-type': 'application/json' } }));
  }
  const installed = await cache.match(abs(INSTALLED_KEY));
  // The map saved with «Guardar mapa» (written by the page, see vector-store.js).
  const tiles = (await (await caches.open('japan-map-saved-v1')).keys()).length;
  return {
    type: 'offline-report',
    version: VERSION,
    installedAt: installed ? (await installed.json()).at : null,
    missing: { required: missing(manifest.required).length, optional: missing(manifest.optional).length, warm: missing(manifest.warm).length },
    totals: { required: manifest.required.length, optional: manifest.optional.length, warm: manifest.warm.length },
    sizes: manifest.sizes,
    tiles
  };
}

async function fetchMissing(lists) {
  const cache = await caches.open(APP_CACHE);
  const manifest = await cachedManifest(cache);
  const pending = [];
  for (const name of lists) for (const path of manifest[name]) if (!(await cache.match(abs(path)))) pending.push(path);
  let done = 0;
  await inBatches(pending, 4, async (path) => {
    await fetchInto(cache, path).catch(() => {});
    done += 1;
    if (done % 8 === 0 || done === pending.length) await broadcast({ type: 'offline-progress', done, total: pending.length });
  });
}

let filling = null;
/** Downloads the optional photos of the active version; safe to call several times at once. */
function fillInBackground() {
  if (!filling) filling = fetchMissing(['optional']).catch(() => {}).finally(() => { filling = null; });
  return filling;
}

async function reply(source) {
  const report = await buildReport();
  if (source) source.postMessage(report);
  else await broadcast(report);
}

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'skip-waiting') self.skipWaiting();
  else if (type === 'build') event.ports?.[0]?.postMessage(VERSION); // which files this worker serves (updates.js compares)
  else if (type === 'warm') event.waitUntil(fetchMissing(['required', 'optional', 'warm']).then(() => reply(null)));
  else if (type === 'fill') event.waitUntil(fillInBackground().then(() => reply(null)));
  else if (type === 'repair') event.waitUntil(fetchMissing(['required', 'optional']).then(() => reply(null)));
  else if (type === 'verify' || type === 'status') event.waitUntil(reply(event.source));
});
