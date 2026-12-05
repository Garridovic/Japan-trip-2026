// The «+» of the full-screen map: a bottom sheet to add a place from a Google Maps link, and to rename one.
// Deleting is immediate with «Deshacer». The map itself paints the places (map.js); this only edits the store.
import { byId, h } from './dom.js';
import { toast } from './feedback.js';
import { openOverlay, releaseOverlay, whenOverlaySettled } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';
import { ownStore, readSharedPlace, findMapsLink, nearestCity, samePlace, findRepeated, cleanName, LINK_ERRORS, MAX_NAME, MAX_PLACES } from './own-places.js';

const FAR_KM = 40; // further than this from the city's centre, say so
const UNDO_MS = 7000;

export function initOwnPlaces({ map, mapView, loadCities, goToCity, guidePoints, activeCity, store = ownStore(), doc = document, nav = navigator }) {
  const addButton = byId('map-add-button');
  if (!addButton) return;

  const title = h('h2', { id: 'own-sheet-title' });
  const body = h('div', { class: 'list-sheet-body' });
  const head = h('div', { class: 'weather-sheet-head' }, title);
  const scrim = h('div', { class: 'weather-scrim', id: 'own-scrim', hidden: true });
  const sheet = h('section', { class: 'weather-sheet list-sheet own-sheet', id: 'own-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'own-sheet-title', hidden: true },
    h('div', { class: 'weather-grab', 'aria-hidden': 'true' }), head, body);
  doc.body.append(scrim, sheet);
  let turn = 0; // answers that arrive after the sheet has moved on are ignored

  function close({ fromHistory = false } = {}) {
    if (sheet.hidden) return;
    turn += 1;
    sheet.hidden = true; scrim.hidden = true;
    doc.body.classList.remove('has-weather-sheet');
    if (!fromHistory) releaseOverlay('own-place');
  }
  function view(heading, nodes) {
    turn += 1;
    title.textContent = heading;
    body.replaceChildren(...nodes.filter(Boolean));
    sheet.scrollTop = 0;
    if (sheet.hidden) {
      mapView.hideCard();
      sheet.hidden = false; scrim.hidden = false;
      doc.body.classList.add('has-weather-sheet');
      openOverlay('own-place', () => close({ fromHistory: true }));
    }
  }
  const button = (name, label, props = {}) => h('button', { type: 'button', class: `filter list-sheet-button is-${name}`, ...props }, label);
  const cancel = () => button('cancel', 'Cancelar', { onclick: () => close() });

  /** Shows a place of the user on the map, changing city (and dropping filters) when it takes that. */
  async function show(entry) {
    close();
    await whenOverlaySettled();
    if (entry.city !== activeCity()) {
      const arrived = new Promise((resolve) => doc.addEventListener('map:city', resolve, { once: true }));
      await goToCity(entry.city);
      await arrived;
    }
    if (!map.isShown(entry.id)) map.clearFilters();
    map.select(entry.id);
  }

  function showAdd() {
    const status = h('p', { class: 'own-status', role: 'status' });
    const field = h('input', { type: 'text', inputmode: 'url', id: 'own-link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'https://maps.app.goo.gl/…' });
    const submit = h('button', { type: 'submit', class: 'filter list-sheet-button is-read' }, 'Leer enlace');
    let busy = false;
    async function read(text) {
      if (busy) return;
      busy = true;
      const mine = turn;
      status.classList.remove('is-error');
      status.textContent = findMapsLink(text) ? 'Leyendo el enlace…' : '';
      const outcome = await readSharedPlace(text, { online: () => nav.onLine !== false });
      const cities = outcome.ok ? await loadCities().catch(() => null) : null;
      busy = false;
      if (mine !== turn || sheet.hidden) return;
      if (!outcome.ok || !cities?.length) {
        status.textContent = LINK_ERRORS[outcome.ok ? 'unavailable' : outcome.reason];
        status.classList.add('is-error');
        return;
      }
      await showConfirm(outcome, nearestCity(outcome, cities));
    }
    const paste = nav.clipboard?.readText ? button('confirm', 'Pegar enlace', {
      onclick: async () => {
        let text = '';
        try { text = await nav.clipboard.readText(); } catch { status.textContent = 'No se ha podido pegar solo. Pégalo en el campo de abajo.'; field.focus(); return; }
        field.value = findMapsLink(text)?.url ?? '';
        read(text);
      }
    }) : null;
    field.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text') ?? '';
      if (!findMapsLink(text)) return;
      event.preventDefault();
      field.value = findMapsLink(text).url;
      field.blur();
      read(text);
    });
    view('Añadir un punto', [
      h('p', {}, 'En Google Maps abre el sitio, toca «Compartir» y «Copiar».'),
      paste,
      h('form', { class: 'list-sheet-body', onsubmit: (event) => { event.preventDefault(); read(field.value); } },
        h('label', { for: 'own-link' }, 'Enlace de Google Maps', field),
        submit),
      status,
      cancel()
    ]);
    (paste ?? sheet.querySelector('.is-cancel')).focus({ preventScroll: true });
  }

  const nameField = (value) => h('input', { type: 'text', id: 'own-name', maxlength: String(MAX_NAME), autocomplete: 'off', enterkeyhint: 'done', value, required: true });
  const nameForm = (field, label, onSave) => h('form', { class: 'list-sheet-body', onsubmit: (event) => { event.preventDefault(); if (cleanName(field.value)) onSave(cleanName(field.value)); else field.focus(); } },
    h('label', { for: 'own-name' }, 'Nombre', field),
    h('button', { type: 'submit', class: 'filter list-sheet-button is-confirm' }, label));

  async function showConfirm(place, city) {
    const mine = store.all();
    const repeated = findRepeated(place, mine);
    if (repeated) {
      view('Ya lo tienes', [
        h('p', {}, `«${repeated.name}» ya está en tu mapa.`),
        button('confirm', 'Ver en el mapa', { onclick: () => show(repeated) }),
        cancel()
      ]);
      return;
    }
    const inGuide = place.approx ? null : samePlace(place, await guidePoints(city.id).catch(() => []));
    const field = nameField(place.name);
    const status = h('p', { class: 'own-status is-error', role: 'status' });
    view('Nuevo punto', [
      h('p', {}, city.km > FAR_KM ? `Se guarda en ${city.name}, a ${Math.round(city.km)} km del centro.` : `Se guarda en ${city.name}.`),
      place.approx ? h('p', { class: 'own-approx' }, 'El pin será aproximado: no se ha podido leer la posición exacta. «Cómo llegar» usará el nombre y la dirección.') : null,
      inGuide ? h('p', {}, `En ese sitio la guía ya tiene «${inGuide.name}».`) : null,
      nameForm(field, 'Guardar', (name) => {
        const result = store.add({ city: city.id, name, lat: place.lat, lng: place.lng, url: place.url, approx: place.approx, address: place.address });
        if (!result.ok) { status.textContent = result.reason === 'full' ? `Ya tienes ${MAX_PLACES} puntos, que es el máximo. Borra alguno.` : 'No se ha podido guardar.'; return; }
        toast(`Guardado en ${city.name}`);
        show(result.entry);
      }),
      status,
      cancel()
    ]);
    if (!place.name) field.focus({ preventScroll: true });
  }

  function showRename(id) {
    const entry = store.all().find((item) => item.id === id);
    if (!entry) return;
    const field = nameField(entry.name);
    view('Cambiar nombre', [
      nameForm(field, 'Guardar', async (name) => {
        store.rename(id, name);
        close();
        await whenOverlaySettled();
        map.reopen(id);
      }),
      cancel()
    ]);
    field.focus({ preventScroll: true });
  }

  function remove(id) {
    const gone = store.remove(id);
    if (!gone) return;
    mapView.hideCard();
    toast(`Borrado «${gone.name}»`, { actionLabel: 'Deshacer', duration: UNDO_MS, onAction: () => store.restore(gone) });
  }

  addButton.addEventListener('click', showAdd);
  doc.addEventListener('own:rename', (event) => showRename(event.detail.id));
  doc.addEventListener('own:delete', (event) => remove(event.detail.id));
  doc.addEventListener('map:leave', () => close());
  scrim.addEventListener('click', () => close());
  doc.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !sheet.hidden) close(); });
  enableSheetDrag(sheet, { close: () => close(), regions: [head] });
  keepAboveKeyboard(sheet);
}
