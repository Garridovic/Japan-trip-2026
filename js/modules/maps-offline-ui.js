// The maps of every city in «Todo guardado» (one download button, one row per city) and the small control under the map,
// which only says what is saved and opens «Todo guardado». State and download: map-offline.js.
import { describeMapsState, describeCity, missingMegabytes } from './tiles.js';

/** Line about the browser keeping the saved data (navigator.storage.persist). null while unknown or unsupported. */
export function storageLine(persisted, { standalone = false } = {}) {
  if (persisted === true) return '✓ El navegador no borrará lo guardado si falta espacio.';
  if (persisted === false) return standalone ? 'El móvil podría borrar lo guardado si le falta espacio. Con wifi, vuelve a pulsar «Comprobar» y revisa.' : 'El móvil podría borrar lo guardado si le falta espacio. Añade la guía a la pantalla de inicio para protegerla mejor.';
  return null;
}

export function initMapsUi({ saver, doc = document, win = window }) {
  const $ = (id) => doc.getElementById(id);
  const link = $('save-offline-map');
  const status = $('save-offline-status');
  const progress = $('save-offline-progress');
  const section = $('offline-maps');
  const list = $('offline-maps-list');
  const note = $('offline-maps-note');
  const download = $('offline-maps-download');
  const bar = $('offline-maps-progress');
  const storage = $('offline-maps-storage');
  const online = () => win.navigator.onLine !== false;
  const standalone = () => Boolean(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator.standalone);

  function paint() {
    const state = saver.getState();
    const view = describeMapsState(state, { online: online() });
    if (link) { link.textContent = view.link; link.dataset.state = state.kind; }
    if (status) status.textContent = view.status;
    const busy = state.kind === 'saving';
    for (const element of [progress, bar]) {
      if (!element) continue;
      element.hidden = !busy;
      element.max = Math.max(1, state.total ?? 1);
      element.value = state.done ?? 0;
    }
    if (!section) return;
    section.hidden = state.kind === 'unknown';
    note.textContent = state.kind === 'complete' ? 'Los mapas de las 5 ciudades están en este dispositivo.' : busy ? `${view.status} Deja la guía abierta con la pantalla encendida.` : state.kind === 'error' ? view.status : `Sin los mapas, fuera de internet verás en blanco lo que no hayas mirado antes. Hazlo con wifi: son ≈ ${missingMegabytes(state)} MB.`;
    list.replaceChildren(...state.cities.map((city) => {
      const row = describeCity(city);
      const item = doc.createElement('li');
      item.dataset.city = city.id;
      item.dataset.tone = row.tone;
      for (const [tag, className, text] of [['strong', 'offline-city-name', row.name], ['span', 'offline-city-mb', row.mb], ['span', 'offline-city-tag', row.tag]]) {
        const part = doc.createElement(tag);
        part.className = className;
        part.textContent = text;
        item.append(part);
      }
      return item;
    }));
    download.textContent = view.button;
    download.disabled = view.disabled;
    download.dataset.state = state.kind;
    const line = storageLine(state.persisted, { standalone: standalone() });
    storage.hidden = !line;
    storage.textContent = line ?? '';
  }

  saver.subscribe(paint);
  download?.addEventListener('click', () => (saver.getState().kind === 'complete' ? saver.refresh() : saver.save()));
  // After the click has finished bubbling: offline.js closes its window on any click outside it, which would close it again at once.
  link?.addEventListener('click', () => win.setTimeout(() => { if ($('offline-popover')?.hidden) $('offline-chip')?.click(); }, 0));
  win.addEventListener('online', () => { saver.refresh(); paint(); });
  win.addEventListener('offline', paint);
  // What is saved is read the first time the map (its control or its cloud button) is on screen, not at start-up: the data of the
  // other cities is only requested once the person looks at the maps.
  const watched = [link, $('map-offline-button')].filter(Boolean);
  if (watched.length && typeof win.IntersectionObserver === 'function') {
    const observer = new win.IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); saver.refresh(); } });
    watched.forEach((element) => observer.observe(element));
  }
  // Opening «Todo guardado» re-reads what is really in the phone.
  $('offline-chip')?.addEventListener('click', () => { saver.refresh(); });
  paint();
  return { paint };
}
