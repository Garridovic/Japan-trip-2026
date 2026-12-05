// "Hay una versión nueva · Actualizar": tells the user when the deployed guide is newer than the one on screen.
// The service worker keeps the guide working offline, which also means an old copy can stay in use for days (an iPhone
// home-screen app is rarely closed). So: ask for the newest version.json (the worker never answers `?fresh` from the
// saved copy), nudge the worker to look for a new build, and offer a reload. Never blocks anything and never needs internet to work.
// The page never reloads by itself: the new worker waits, and the person decides («Actualizar», one reload). Refreshing the
// page, or closing the app and opening it again, also brings the new version (sw.js, `switchToWaiting`).
export const FRESH_PARAM = 'fresh';
export const CHECK_EVERY_MS = 5 * 60 * 1000; // coming back to the app does not re-check more often than this
export const TAKEOVER_TIMEOUT_MS = 40 * 1000; // the new worker only has to save the app itself (a few hundred KB of files), so this is generous
export const ATTEMPT_KEY = 'japan-trip:update-attempt'; // sessionStorage: "I reloaded to update at this time, towards this version"

export const HARD_PARAM = '_u'; // added to the address by a "start over" reload so the page itself never comes from a stale HTTP cache
export const TAKEOVER_FIRST_MS = 15 * 1000; // how long the normal route (new worker takes over) gets before the sure route starts
export const INSTALL_EXTRA_MS = 45 * 1000; // extra time while the new worker is still downloading (slow network)
export const WATCHDOG_MS = 75 * 1000; // whatever hangs, the page reloads after this long

/** Resolves with the promise's value, or with `fallback` after `ms` (or if it throws): one hanging browser call never blocks the rest. */
export function settle(promise, ms, fallback = undefined, win = window) {
  return new Promise((resolve) => {
    const timer = win.setTimeout(() => resolve(fallback), ms);
    Promise.resolve(promise).then((value) => { win.clearTimeout(timer); resolve(value); }, () => { win.clearTimeout(timer); resolve(fallback); });
  });
}

/**
 * The browser's own HTTP cache (GitHub Pages sends max-age=600) can still hold the previous version's files. Asking for each
 * file of the app with `reload` replaces those copies, so the page that loads next is made of new files only.
 */
export async function refreshHttpCache(win = window, { batch = 8 } = {}) {
  const manifest = await (await win.fetch('offline-manifest.json', { cache: 'reload' })).json();
  const files = [...new Set(['index.html', ...manifest.required])];
  let next = 0;
  await Promise.all(Array.from({ length: batch }, async () => {
    while (next < files.length) {
      const file = files[next++];
      await win.fetch(file, { cache: 'reload' }).then((response) => response.arrayBuffer()).catch(() => {});
    }
  }));
}

/**
 * "Start over" of last resort: delete the saved app, remove the worker, refresh the browser's cached copies. Every step has
 * its own time limit and none can throw, so the caller can always go on to reload. The saved map tiles are kept.
 */
export async function forceFreshStart(win = window) {
  const nav = win.navigator;
  await settle((async () => {
    if (win.caches) for (const name of await win.caches.keys()) if (name.startsWith('japan-guide-')) await win.caches.delete(name);
  })(), 6000, undefined, win);
  await settle((async () => {
    if (nav.serviceWorker?.getRegistrations) for (const registration of await nav.serviceWorker.getRegistrations()) await registration.unregister();
  })(), 6000, undefined, win);
  await settle(refreshHttpCache(win), 25000, undefined, win);
}

/** Reloads on a slightly different address, which no cache can answer from an old copy. */
export function reloadFresh(win = window, at = Date.now()) {
  try {
    const url = new URL(win.location.href);
    url.searchParams.set(HARD_PARAM, String(at));
    win.location.replace(url.href);
  } catch { win.location.reload(); }
}

/**
 * Asks the browser for the newest worker and waits until it controls this page.
 * Resolves 'took-over' (reload now serves the new files), 'failed' (the new worker could not install), 'installing'
 * (still downloading after the extra time: nothing is broken, try again later) or 'timeout'.
 */
export function waitForTakeover({ win = window, registration, timeoutMs = TAKEOVER_TIMEOUT_MS, extraMs = 0 } = {}) {
  const container = win.navigator.serviceWorker;
  return new Promise((resolve) => {
    let finished = false;
    let timer = null;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      win.clearTimeout(timer);
      container?.removeEventListener('controllerchange', onChange);
      resolve(result);
    };
    const onChange = () => finish('took-over');
    const downloading = () => registration?.installing?.state === 'installing';
    timer = win.setTimeout(() => {
      if (!extraMs || !downloading()) { finish('timeout'); return; }
      timer = win.setTimeout(() => finish(downloading() ? 'installing' : 'timeout'), extraMs);
    }, timeoutMs);
    container?.addEventListener('controllerchange', onChange);
    const watch = (worker) => {
      if (!worker) return;
      const look = () => {
        if (finished) return; // given up: the worker keeps waiting until the person asks again
        if (worker.state === 'redundant') finish('failed');
        else if (worker.state === 'installed') worker.postMessage?.({ type: 'skip-waiting' }); // it was waiting for this: the person asked
      };
      worker.addEventListener('statechange', look);
      look();
    };
    registration?.addEventListener?.('updatefound', () => watch(registration.installing));
    watch(registration?.installing);
    watch(registration?.waiting);
    Promise.resolve(registration?.update?.()).then(() => { watch(registration?.installing); watch(registration?.waiting); }, () => {});
    if (!registration) win.setTimeout(() => finish('failed'), 0);
  });
}

/** The build a module's own address was stamped with by the worker (sw.js, `stampPage`); null for an unstamped page. */
export const buildOf = (url) => new URL(url).searchParams.get('v');

/** Asks the worker in charge which build it serves; null if there is none or it does not answer (an older worker). */
export function workerBuild(win = window, ms = 5000) {
  const worker = win.navigator.serviceWorker?.controller;
  if (!worker) return Promise.resolve(null);
  return settle(new Promise((resolve) => {
    const channel = new win.MessageChannel();
    channel.port1.onmessage = (event) => resolve(event.data);
    worker.postMessage({ type: 'build' }, [channel.port2]);
  }), ms, null, win);
}

/** True when the code running on this screen is not the code of the files the app now has saved. */
export async function isStale(win = window, codeBuild = buildOf(import.meta.url)) {
  if (!codeBuild) return false;
  const served = await workerBuild(win);
  return Boolean(served) && served !== codeBuild;
}

/** Result of comparing the version on screen with the newest deployed one. */
export function compareVersions(running, latest) {
  if (!latest) return 'unknown';
  if (!running) return 'unknown';
  return running === latest ? 'current' : 'new';
}

export const freshVersionUrl = (base = 'data/version.json', now = Date.now()) => `${base}?${FRESH_PARAM}=${now}`;

export function describeCheck(result) {
  switch (result) {
    case 'new': return 'Hay una versión nueva de la guía.';
    case 'current': return 'Tienes la última versión.';
    case 'offline': return 'Sin conexión: no se puede comprobar ahora. La guía guardada sigue funcionando.';
    case 'checking': return 'Comprobando…';
    case 'stale': return 'Esta pantalla usa archivos de otra versión. Pulsa «Actualizar» en el aviso.';
    case 'installing': return 'La versión nueva aún se está descargando. Prueba en un momento.';
    default: return 'No se ha podido comprobar la versión. Inténtalo de nuevo con conexión.';
  }
}

export function initUpdates({ win = window, doc = document, fetchFn = (...args) => win.fetch(...args), now = () => Date.now() } = {}) {
  const banner = doc.getElementById('update-banner');
  const bannerText = doc.getElementById('update-banner-text');
  const reloadButton = doc.getElementById('update-reload');
  const laterButton = doc.getElementById('update-later');
  const versionLabel = doc.getElementById('update-version');
  const statusLabel = doc.getElementById('update-status');
  const checkButton = doc.getElementById('update-check');

  const registration = async () => { try { return (await win.navigator.serviceWorker?.getRegistration?.()) ?? null; } catch { return null; } };
  let running = null;
  let latest = null;
  let dismissed = false;
  let lastCheck = 0;
  let lastResult = 'unknown';
  let checkedAt = 0;
  let hadController = Boolean(win.navigator.serviceWorker?.controller);
  let applying = false;
  let workerChanged = false; // a new worker already took control of this page, so the next reload serves the new files
  const store = (() => { try { return win.sessionStorage; } catch { return null; } })();
  const readVersion = async (url, options) => {
    const response = await fetchFn(url, options);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).version ?? null;
  };

  function showBanner(version) {
    latest = version ?? latest;
    if (dismissed || !banner) return;
    if (bannerText) bannerText.textContent = `Hay una versión nueva${latest ? ` (${latest})` : ''}`;
    banner.hidden = false;
  }

  /** Tells the settings screen what is going on (installed, published, last check). */
  function emit(extra = {}) {
    try { doc.dispatchEvent(new win.CustomEvent('updates:status', { detail: { running, latest, result: lastResult, checkedAt, applying, ...extra } })); } catch { /* no CustomEvent in a test double */ }
  }

  function setStatus(result) {
    if (statusLabel) statusLabel.textContent = describeCheck(result);
  }

  /** The number on screen can match the published one while the code does not: offer a reload (no network needed). */
  async function checkStale({ manual = false } = {}) {
    if (!(await isStale(win))) return false;
    workerChanged = true; // «Actualizar» only has to reload
    lastResult = 'stale';
    checkedAt = now();
    showBanner(latest);
    if (!dismissed && bannerText) bannerText.textContent = 'La pantalla no está al día';
    if (manual) setStatus('stale');
    emit();
    return true;
  }

  async function checkNow({ manual = false } = {}) {
    if (await checkStale({ manual })) return 'stale';
    if (win.navigator.onLine === false) { if (manual) setStatus('offline'); return 'offline'; }
    if (manual) { setStatus('checking'); lastResult = 'checking'; emit(); }
    lastCheck = now();
    try {
      (await registration())?.update?.().catch(() => {}); // let the browser look for a new service worker in parallel
      const newest = await readVersion(freshVersionUrl('data/version.json', lastCheck), { cache: 'no-store' });
      const result = compareVersions(running, newest);
      latest = newest;
      lastResult = result;
      checkedAt = now();
      if (result === 'new') showBanner(newest);
      if (manual) setStatus(result);
      emit();
      return result;
    } catch {
      lastResult = win.navigator.onLine === false ? 'offline' : 'error';
      if (manual) setStatus(lastResult);
      emit();
      return lastResult;
    }
  }

  /**
   * Loads the new version; only ever called because the person asked. The waiting worker takes over (skipWaiting + claim)
   * and the page reloads once, on its own files.
   * If the worker cannot take over in time, the saved copy is wiped and the guide reloads from the network: the update
   * never ends with the old version still on screen. Wiping needs the network, so offline it only reports.
   */
  async function applyUpdate() {
    if (applying) return 'busy';
    applying = true;
    if (reloadButton) { reloadButton.disabled = true; reloadButton.textContent = 'Actualizando…'; }
    emit({ applying: true });
    store?.setItem(ATTEMPT_KEY, JSON.stringify({ at: now(), from: running, to: latest, hard: false }));
    const watchdog = win.setTimeout(() => reloadFresh(win, now()), WATCHDOG_MS); // nothing may leave the button stuck on "Actualizando…"
    let outcome = workerChanged ? 'took-over' : 'timeout';
    if (!workerChanged) {
      const waiting = waitForTakeover({ win, registration: await settle(registration(), 3000, null, win), timeoutMs: TAKEOVER_FIRST_MS, extraMs: INSTALL_EXTRA_MS });
      outcome = await settle(waiting, TAKEOVER_FIRST_MS + INSTALL_EXTRA_MS + 2000, 'timeout', win);
    }
    if (outcome === 'took-over') { win.clearTimeout(watchdog); win.location.reload(); return 'reloading'; }
    // Nothing is reloaded or wiped: either there is no network, or the new version is simply not downloaded yet.
    const giveUp = (result) => {
      win.clearTimeout(watchdog);
      store?.removeItem(ATTEMPT_KEY);
      applying = false;
      if (reloadButton) { reloadButton.disabled = false; reloadButton.textContent = 'Actualizar'; }
      setStatus(result);
      emit({ applying: false, result });
      return result;
    };
    if (win.navigator.onLine === false) return giveUp('offline');
    if (outcome === 'installing') {
      if (bannerText) bannerText.textContent = describeCheck('installing');
      return giveUp('installing');
    }
    store?.setItem(ATTEMPT_KEY, JSON.stringify({ at: now(), from: running, to: latest, hard: true }));
    await forceFreshStart(win);
    win.clearTimeout(watchdog);
    reloadFresh(win, now());
    return 'fresh-start';
  }

  // We reloaded to update and the screen still shows the old version: start over once (never twice), and keep checking either way.
  function verifyAfterReload() {
    let attempt = null;
    try { attempt = JSON.parse(store?.getItem(ATTEMPT_KEY) ?? 'null'); } catch { attempt = null; }
    if (!attempt) return;
    store?.removeItem(ATTEMPT_KEY);
    if (now() - attempt.at > 10 * 60 * 1000 || !attempt.to || running !== attempt.from || attempt.hard || win.navigator.onLine === false) return;
    store?.setItem(ATTEMPT_KEY, JSON.stringify({ ...attempt, at: now(), hard: true }));
    applying = true;
    forceFreshStart(win).then(() => reloadFresh(win, now()));
  }

  reloadButton?.addEventListener('click', () => applyUpdate());
  laterButton?.addEventListener('click', () => { dismissed = true; if (banner) banner.hidden = true; });
  checkButton?.addEventListener('click', () => { dismissed = false; checkNow({ manual: true }); });

  // A new worker took control while this page was open (the person updated from another tab): the files behind it changed.
  // No reload here either: whatever is being typed stays, and the banner offers it.
  win.navigator.serviceWorker?.addEventListener('controllerchange', () => {
    const replaced = hadController; // the first claim of a first visit is not an update
    hadController = true;
    if (!replaced) return;
    workerChanged = true;
    if (!applying) showBanner(latest);
  });
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') return;
    if (now() - lastCheck > CHECK_EVERY_MS) checkNow();
  });
  win.addEventListener('online', () => checkNow());

  // The "start over" reload adds ?_u=…; take it off the address again so it never stays in a bookmark or the home-screen link.
  try {
    const url = new URL(win.location.href);
    if (url.searchParams.has(HARD_PARAM)) { url.searchParams.delete(HARD_PARAM); win.history.replaceState(win.history.state, '', url.href); }
  } catch { /* ignore */ }

  // The version on screen is the one saved with the app files (the worker answers this URL from its copy).
  readVersion('data/version.json').then((version) => version, () => null).then((version) => {
    running = version;
    if (versionLabel) versionLabel.textContent = version ?? '—';
    emit();
    verifyAfterReload();
    if (!applying) win.setTimeout(() => checkNow(), 1500);
  });

  // The settings screen asks through events, so it never needs to import this module.
  doc.addEventListener('updates:request', (event) => {
    if (event.detail?.action === 'check') { dismissed = false; checkNow({ manual: true }); }
    else if (event.detail?.action === 'force') forceUpdate();
    else if (event.detail?.action === 'status') emit();
  });

  /** The sure route, on demand: wipe the saved app and load everything again from the network. */
  async function forceUpdate() {
    if (win.navigator.onLine === false) { setStatus('offline'); emit({ result: 'offline' }); return 'offline'; }
    if (applying) return 'busy';
    applying = true;
    emit({ applying: true });
    store?.setItem(ATTEMPT_KEY, JSON.stringify({ at: now(), from: running, to: latest, hard: true }));
    const watchdog = win.setTimeout(() => reloadFresh(win, now()), WATCHDOG_MS);
    await forceFreshStart(win);
    win.clearTimeout(watchdog);
    reloadFresh(win, now());
    return 'fresh-start';
  }

  return { checkNow, applyUpdate, forceUpdate, getVersions: () => ({ running, latest }) };
}
