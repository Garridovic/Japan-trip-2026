// The «+» of the full-screen map: a bottom sheet to add places from Google Maps (one link, several, or a file), and to
// rename one. The same sheet serves both: what was pasted or chosen decides between one place and a list.
// Deleting is immediate with «Deshacer». The map itself paints the places (map.js); this only edits the store.
import { byId, h } from './dom.js';
import { toast } from './feedback.js';
import { openOverlay, releaseOverlay, whenOverlaySettled } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';
import { ownStore, readSharedPlace, findMapsLinks, nearestCity, samePlace, findRepeated, cleanName, LINK_ERRORS, MAX_NAME, MAX_PLACES } from './own-places.js';
import { readImportFile, readSharedPlaces, planImport, countByCity, IMPORT_ERRORS, MAX_FILE_BYTES } from './own-import.js';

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

  /** Two steps: copy in Google Maps, paste in the field and tap «Añadir» (or choose a file). Nothing is read until then. */
  function showAdd() {
    const status = h('p', { class: 'own-status', role: 'status' });
    const field = h('input', { type: 'text', inputmode: 'url', id: 'own-link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'Pega aquí el enlace', 'aria-label': 'Enlaces de Google Maps' });
    const submit = h('button', { type: 'submit', class: 'filter list-sheet-button is-confirm' }, 'Añadir');
    // No «accept»: iPhone greys out KML and KMZ files when it filters by extension.
    const file = h('input', { type: 'file', id: 'own-file', hidden: true });
    const choose = h('button', { type: 'button', class: 'own-choose-file', onclick: () => file.click() }, 'o sube un archivo (KML, CSV…)');
    let busy = false;
    const fail = (text) => { status.textContent = text; status.classList.add('is-error'); };
    /** Runs one reading at a time and drops its answer if the sheet has moved on. */
    async function run(message, work) {
      if (busy) return;
      busy = true;
      submit.disabled = true; choose.disabled = true;
      const mine = turn;
      const gone = () => mine !== turn || sheet.hidden;
      status.classList.remove('is-error');
      status.textContent = message;
      const outcome = await work({ gone, progress: (text) => { if (!gone()) status.textContent = text; } });
      const cities = outcome.ok ? await loadCities().catch(() => null) : null;
      busy = false;
      submit.disabled = false; choose.disabled = false;
      if (gone()) return;
      if (!outcome.ok) fail(outcome.message);
      else if (!cities?.length) fail(LINK_ERRORS.unavailable);
      else await decide(outcome, cities);
    }
    const online = () => nav.onLine !== false;
    function readText(text) {
      const links = findMapsLinks(text);
      if (!links.length) { fail(LINK_ERRORS.nolink); return; }
      if (links.length === 1) {
        run('Leyendo el enlace…', async () => {
          const place = await readSharedPlace(text, { online });
          return place.ok ? { ok: true, places: [place], unplaced: [] } : { ok: false, message: LINK_ERRORS[place.reason] };
        });
        return;
      }
      run(`Leyendo ${links.length} enlaces…`, async ({ gone, progress }) => {
        const found = await readSharedPlaces(links, { online, stopped: gone, onProgress: (n, total) => progress(`Leyendo el enlace ${n} de ${total}…`) });
        return found.ok ? found : { ok: false, message: LINK_ERRORS[found.reason] };
      });
    }
    function readFile(chosen) {
      run('Leyendo el archivo…', async () => {
        if (chosen.size > MAX_FILE_BYTES) return { ok: false, message: IMPORT_ERRORS.toobig };
        const found = await chosen.arrayBuffer().then((buffer) => readImportFile(new Uint8Array(buffer))).catch(() => ({ ok: false, reason: 'badfile' }));
        if (found.ok) return found;
        return { ok: false, message: found.reason === 'noneplaced' ? IMPORT_ERRORS.noneplaced(found.count) : IMPORT_ERRORS[found.reason] };
      });
    }
    file.addEventListener('change', () => {
      const [chosen] = file.files;
      file.value = ''; // the same file can be chosen again
      if (chosen) readFile(chosen);
    });
    field.addEventListener('input', () => { if (status.classList.contains('is-error')) { status.textContent = ''; status.classList.remove('is-error'); } });
    view('Añadir puntos', [
      h('ol', { class: 'own-steps' },
        h('li', {}, h('span', {}, 'En Google Maps abre el sitio y toca ', h('b', {}, 'Compartir → Copiar'), '.'),
          h('a', { class: 'own-open-maps', href: 'https://maps.google.com/', target: '_blank', rel: 'noopener' }, 'Abrir Google Maps ↗')),
        h('li', {}, h('span', {}, 'Pega aquí uno o varios enlaces y toca ', h('b', {}, 'Añadir'), '.'))),
      h('form', { class: 'list-sheet-body own-form', onsubmit: (event) => { event.preventDefault(); field.blur(); readText(field.value); } }, field, submit),
      choose, file,
      status
    ]);
  }

  /** One place goes to its own confirmation (name editable); more than that, to the list. */
  async function decide({ places, unplaced, left = 0 }, cities) {
    if (places.length === 1 && !unplaced.length) await showConfirm(places[0], nearestCity(places[0], cities));
    else showList(planImport(places, store.all(), cities), unplaced, left);
  }

  function showList(rows, unplaced, left) {
    const room = MAX_PLACES - store.all().length;
    const note = (row) => (row.status === 'repeated' ? 'Ya lo tienes'
      : row.status === 'far' ? `Fuera del viaje: a ${Math.round(row.city.km)} km de ${row.city.name}`
        : `${row.city.name}${row.place.approx ? ' · posición aproximada' : ''}`);
    const checks = rows.map((row) => h('input', { type: 'checkbox', checked: row.status === 'new', disabled: row.status === 'repeated' }));
    const items = rows.map((row, index) => h('li', {}, h('label', { class: 'share-check' }, checks[index],
      h('span', {}, h('span', { class: 'own-item-name' }, row.place.name), h('small', {}, note(row))))));
    const status = h('p', { class: 'own-status is-error', role: 'status' });
    const save = h('button', { type: 'button', class: 'filter list-sheet-button is-confirm' });
    const chosen = () => rows.filter((row, index) => checks[index].checked && row.status !== 'repeated');
    const paint = () => {
      const count = chosen().length;
      save.textContent = count === 1 ? 'Guardar 1 punto' : `Guardar ${count} puntos`;
      save.disabled = !count || count > room;
      status.textContent = count > room ? `Solo caben ${room} puntos más (máximo ${MAX_PLACES}). Desmarca alguno.` : '';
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
      left ? h('p', {}, `Se han leído los primeros ${rows.length + unplaced.length} enlaces; quedan ${left}.`) : null,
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
