// The «+» of the full-screen map: a bottom sheet to add a place (or a shared list) from one Google Maps link, and to
// rename one. What the link turns out to be decides between the single place and the list.
// Deleting is immediate with «Deshacer». The map itself paints the places (map.js); this only edits the store.
import { byId, h } from './dom.js';
import { toast } from './feedback.js';
import { openOverlay, releaseOverlay, whenOverlaySettled } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';
import { ownStore, readSharedPlace, findMapsLink, nearestCity, samePlace, findRepeated, cleanName, LINK_ERRORS, MAX_NAME, MAX_PLACES } from './own-places.js';
import { planImport, countByCity } from './own-import.js';

const FAR_KM = 40; // further than this from the city's centre, say so
const UNDO_MS = 7000;

export function initOwnPlaces({ map, mapView, loadCities, goToCity, guidePoints, activeCity, store = ownStore(), doc = document, nav = navigator }) {
  const addButton = byId('map-add-button');
  if (!addButton) return;

  const title = h('h2', { id: 'own-sheet-title' });
  const body = h('div', { class: 'list-sheet-body' });
  const closeButton = h('button', { type: 'button', class: 'own-close', 'aria-label': 'Cerrar' });
  closeButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const head = h('div', { class: 'weather-sheet-head' }, title, closeButton);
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

  /** Two steps: copy in Google Maps, paste in the field and tap «Añadir». Nothing is read until that tap. */
  function showAdd() {
    const status = h('p', { class: 'own-status', role: 'status' });
    const field = h('input', { type: 'text', inputmode: 'url', id: 'own-link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'Pega aquí el enlace', 'aria-label': 'Enlace de Google Maps' });
    const submit = h('button', { type: 'submit', class: 'filter list-sheet-button is-confirm' }, 'Añadir');
    let busy = false;
    const fail = (text) => { status.textContent = text; status.classList.add('is-error'); };
    async function read(text) {
      if (busy) return;
      if (!findMapsLink(text)) { fail(LINK_ERRORS.nolink); return; }
      busy = true;
      submit.disabled = true;
      const mine = turn;
      status.classList.remove('is-error');
      status.textContent = 'Leyendo el enlace…';
      const outcome = await readSharedPlace(text, { online: () => nav.onLine !== false });
      const cities = outcome.ok ? await loadCities().catch(() => null) : null;
      busy = false;
      submit.disabled = false;
      if (mine !== turn || sheet.hidden) return;
      if (!outcome.ok || !cities?.length) { fail(LINK_ERRORS[outcome.ok ? 'unavailable' : outcome.reason]); return; }
      if (!outcome.list) await showConfirm(outcome, nearestCity(outcome, cities));
      else await showShared(outcome.list, cities);
    }
    field.addEventListener('input', () => { if (status.classList.contains('is-error')) { status.textContent = ''; status.classList.remove('is-error'); } });
    view('Añadir un punto', [
      h('ol', { class: 'own-steps' },
        h('li', {}, h('span', {}, 'En Google Maps abre el sitio o la lista y toca ', h('b', {}, 'Compartir → Copiar'), '.'),
          h('a', { class: 'own-open-maps', href: 'https://maps.google.com/', target: '_blank', rel: 'noopener' }, 'Abrir Google Maps ↗')),
        h('li', {}, h('span', {}, 'Pega el enlace aquí y toca ', h('b', {}, 'Añadir'), '.'))),
      h('form', { class: 'list-sheet-body own-form', onsubmit: (event) => { event.preventDefault(); field.blur(); read(field.value); } }, field, submit),
      status
    ]);
  }

  /** A shared list: with a single place it is treated as that place; else, one list to tick. */
  async function showShared({ name, places, unplaced, total }, cities) {
    if (places.length === 1 && total === 1) { await showConfirm(places[0], nearestCity(places[0], cities)); return; }
    const missing = total - places.length - unplaced.length;
    showList(planImport(places, store.all(), cities), unplaced, [
      name ? `Lista «${name}»` : null,
      missing > 0 ? `Solo se han podido leer ${places.length + unplaced.length} de ${total} sitios.` : null
    ].filter(Boolean));
  }

  function showList(rows, unplaced, notes) {
    const room = MAX_PLACES - store.all().length;
    const note = (row) => (row.status === 'repeated' ? 'Ya lo tienes'
      : row.status === 'far' ? `Fuera del viaje: a ${Math.round(row.city.km)} km de ${row.city.name}`
        : `${row.city.name}${row.place.approx ? ' · posición aproximada' : ''}`);
    let free = room; // new places start ticked while they fit
    const checks = rows.map((row) => h('input', { type: 'checkbox', checked: row.status === 'new' && free-- > 0, disabled: row.status === 'repeated' }));
    const items = rows.map((row, index) => h('li', {}, h('label', { class: 'share-check' }, checks[index],
      h('span', {}, h('span', { class: 'own-item-name' }, row.place.name), h('small', {}, note(row))))));
    const status = h('p', { class: 'own-status is-error', role: 'status' });
    const save = h('button', { type: 'button', class: 'filter list-sheet-button is-confirm' });
    const chosen = () => rows.filter((row, index) => checks[index].checked && row.status !== 'repeated');
    const paint = () => {
      const count = chosen().length;
      save.textContent = count === 1 ? 'Guardar 1 punto' : `Guardar ${count} puntos`;
      save.disabled = !count || count > room;
      const over = count > room || rows.filter((row) => row.status === 'new').length > room;
      status.textContent = over ? `Solo caben ${Math.max(room, 0)} puntos más (máximo ${MAX_PLACES}).${count > room ? ' Desmarca alguno.' : ''}` : '';
    };
    checks.forEach((check) => check.addEventListener('change', paint));
    save.addEventListener('click', () => {
      const picked = chosen();
      const { added } = store.addMany(picked.map(({ place, city }) => ({ ...place, city: city.id })));
      if (!added.length) { status.textContent = 'No se ha podido guardar.'; return; }
      const names = new Map(picked.map(({ city }) => [city.id, city.name]));
      toast(`Guardados: ${countByCity(added.map((entry) => names.get(entry.city)))}`);
      // Stay in the current city if something landed there; else go where most did.
      const here = added.find((entry) => entry.city === activeCity());
      const amount = (id) => added.filter((entry) => entry.city === id).length;
      show(here ?? [...added].sort((a, b) => amount(b.city) - amount(a.city))[0]);
    });
    paint();
    view(rows.length === 1 ? 'Añadir 1 punto' : `Añadir ${rows.length} puntos`, [
      h('ul', { class: 'own-list' }, ...items),
      unplaced.length ? h('details', { class: 'own-unplaced' },
        h('summary', {}, unplaced.length === 1 ? '1 sitio sin posición no se añade' : `${unplaced.length} sitios sin posición no se añaden`),
        h('ul', {}, ...unplaced.map(({ name, url }) => h('li', {}, url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, `${name} ↗`) : name)))) : null,
      ...notes.map((text) => h('p', {}, text)),
      save,
      status
    ]);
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
        button('confirm', 'Ver en el mapa', { onclick: () => show(repeated) })
      ]);
      return;
    }
    const inGuide = place.approx ? null : samePlace(place, await guidePoints(city.id).catch(() => []));
    const field = nameField(place.name);
    const status = h('p', { class: 'own-status is-error', role: 'status' });
    view(`Añadir a ${city.name}`, [
      city.km > FAR_KM ? h('p', {}, `Está a ${Math.round(city.km)} km del centro de ${city.name}.`) : null,
      place.approx ? h('p', { class: 'own-approx' }, 'El pin será aproximado: no se ha podido leer la posición exacta. «Cómo llegar» usará el nombre y la dirección.') : null,
      inGuide ? h('p', {}, `En ese sitio la guía ya tiene «${inGuide.name}».`) : null,
      nameForm(field, 'Guardar', (name) => {
        const result = store.add({ city: city.id, name, lat: place.lat, lng: place.lng, url: place.url, approx: place.approx, address: place.address });
        if (!result.ok) { status.textContent = result.reason === 'full' ? `Ya tienes ${MAX_PLACES} puntos, que es el máximo. Borra alguno.` : 'No se ha podido guardar.'; return; }
        toast(`Guardado en ${city.name}`);
        show(result.entry);
      }),
      status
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
      })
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
  closeButton.addEventListener('click', () => close());
  doc.addEventListener('own:rename', (event) => showRename(event.detail.id));
  doc.addEventListener('own:delete', (event) => remove(event.detail.id));
  doc.addEventListener('map:leave', () => close());
  scrim.addEventListener('click', () => close());
  doc.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !sheet.hidden) close(); });
  enableSheetDrag(sheet, { close: () => close(), regions: [head] });
  keepAboveKeyboard(sheet);
}
