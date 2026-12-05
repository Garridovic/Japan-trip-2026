// Search field of the full-screen map: highlights the matching points, fades the rest and lists the best matches
// under the field. Matches the filters leave out are listed too, with the reason, and can be shown without touching the
// filters. Only the field's ✕ clears the search. The matching itself is in map-search.js; the painting is map.setSearch().
import { byId, h } from './dom.js';
import { isSearchable } from './map-search.js';

export const MAX_ROWS = 4;
const APPLY_DELAY = 250; // ms of pause before the map refits, so it does not jump on every letter
const SUGGESTIONS = ['templo', 'santuario', 'ramen', 'hotel'];

/** Text of the pill under the field (it reopens the list). */
export function pillLabel({ count, outside }) {
  if (count) return `${count} ${count === 1 ? 'resultado' : 'resultados'} · Ver lista`;
  return outside ? `${outside} fuera de tus filtros` : 'Sin resultados';
}

export function initMapSearch({ map, doc = document }) {
  const input = byId('map-search-input');
  const clearButton = byId('map-search-clear');
  const drop = byId('map-search-drop');
  const count = byId('map-search-count');
  const controls = input?.closest('.map-view-controls');
  if (!input || !controls) return { clear() {} };

  let timer = null;
  let rows = [];
  let active = -1;
  let expanded = false; // «N más fuera de tus filtros» opened

  const closeDrop = () => {
    drop.hidden = true;
    drop.replaceChildren();
    rows = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const trimmed = () => input.value.trim();

  function apply() {
    clearTimeout(timer);
    map.setSearch(input.value);
  }
  function clear({ touchMap = true } = {}) {
    clearTimeout(timer);
    input.value = '';
    expanded = false;
    clearButton.hidden = true;
    closeDrop();
    count.hidden = true;
    if (touchMap) map.setSearch('');
  }
  const done = () => { closeDrop(); input.blur(); };
  const pick = (point, outside = false) => {
    apply();
    if (outside) map.reveal([point.id]);
    done();
    map.select(point.id);
  };

  function setActive(next) {
    rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === next)));
    active = next;
    if (next >= 0) input.setAttribute('aria-activedescendant', rows[next].id); else input.removeAttribute('aria-activedescendant');
  }

  function addRow(point, reasons = null) {
    const row = h('button', { type: 'button', class: `map-search-row-item${reasons ? ' is-outside' : ''}`, role: 'option', id: `map-search-option-${rows.length}`, 'aria-selected': 'false', onclick: () => pick(point, Boolean(reasons)) },
      h('span', { class: 'map-search-pt', 'aria-hidden': 'true' }),
      h('span', { class: 'map-search-text' }, h('strong', {}, point.name),
        h('small', {}, reasons ? [h('b', {}, reasons.join(' · ')), point.desc ? ` · ${point.desc}` : ''] : point.desc ?? '')));
    rows.push(row);
    drop.append(row);
  }
  const addFoot = (label, onclick, extra = '') => drop.append(h('button', { type: 'button', class: `map-search-foot${extra}`, onclick }, label));

  /** Nothing anywhere: say so and offer searches that do find something here. The ✕ of the field is the way back. */
  function renderNothing() {
    const city = byId('map-city-name')?.textContent;
    const words = SUGGESTIONS.filter((word) => { const found = map.previewSearch(word); return found.results.length + found.outside.length; });
    drop.append(h('div', { class: 'map-search-empty', role: 'status' },
      h('strong', {}, `Sin resultados para «${trimmed()}»${city ? ` en ${city}` : ''}`),
      words.length ? h('p', {}, 'Prueba con:') : null,
      h('div', { class: 'map-search-empty-actions' }, words.map((word) => h('button', { type: 'button', class: 'map-search-action', onclick: () => {
        input.value = word;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      } }, word)))));
  }

  /** Matches the filters leave out, each with its reason; the foot shows them all at once. */
  function renderOutside(outside, onlyOutside) {
    drop.append(h('p', { class: 'map-search-section', role: 'presentation' }, 'Fuera de tus filtros'));
    outside.slice(0, MAX_ROWS).forEach(({ point, reasons }) => addRow(point, reasons));
    const total = outside.length;
    const label = onlyOutside ? (total === 1 ? 'Ver en el mapa' : `Ver los ${total} en el mapa`) : (total === 1 ? 'Ver también en el mapa' : `Ver también estos ${total} en el mapa`);
    addFoot(label, () => { apply(); map.reveal(outside.map((item) => item.point.id)); done(); });
  }

  function renderDrop() {
    if (!isSearchable(input.value)) { closeDrop(); return; }
    const { results, outside } = map.previewSearch(input.value);
    drop.replaceChildren();
    rows = [];
    active = -1;
    input.removeAttribute('aria-activedescendant');
    if (results.length) {
      results.slice(0, MAX_ROWS).forEach((point) => addRow(point));
      addFoot(results.length === 1 ? 'Ver en el mapa' : `Ver los ${results.length} en el mapa`, () => { apply(); done(); });
      if (outside.length) {
        if (expanded) renderOutside(outside, false);
        else addFoot(`${outside.length} más fuera de tus filtros ›`, () => { expanded = true; renderDrop(); }, ' is-more');
      }
    } else if (outside.length) {
      drop.append(h('p', { class: 'map-search-note', role: 'status' }, `Nada para «${trimmed()}» con tus filtros.`));
      renderOutside(outside, true);
    } else {
      renderNothing();
    }
    drop.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  input.addEventListener('input', () => {
    expanded = false;
    clearButton.hidden = !input.value;
    renderDrop();
    clearTimeout(timer);
    timer = setTimeout(apply, APPLY_DELAY);
  });
  input.addEventListener('focus', () => { if (isSearchable(input.value)) renderDrop(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!rows.length) return;
      event.preventDefault();
      setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active >= 0) { rows[active].click(); return; }
      const outcome = isSearchable(input.value) ? map.previewSearch(input.value) : null;
      if (outcome?.results.length === 1) pick(outcome.results[0]);
      else { apply(); done(); }
    } else if (event.key === 'Escape') {
      event.preventDefault(); // a type=search field would also empty itself
      if (!drop.hidden) { event.stopPropagation(); closeDrop(); } else if (input.value) { event.stopPropagation(); clear(); }
    }
  });
  clearButton.addEventListener('click', () => { clear(); input.focus(); });
  count.addEventListener('click', () => { apply(); renderDrop(); });
  doc.addEventListener('pointerdown', (event) => { if (!drop.hidden && !controls.contains(event.target)) closeDrop(); });
  controls.querySelectorAll('[data-map-sheet]').forEach((button) => button.addEventListener('click', closeDrop));

  // The pill under the field says what the search found; tapping it opens the list again.
  doc.addEventListener('map:state', (event) => {
    const { search } = event.detail;
    count.hidden = !search;
    if (search) count.textContent = pillLabel(search);
  });
  doc.addEventListener('map:select', () => { closeDrop(); input.blur(); });
  doc.addEventListener('map:city', () => clear({ touchMap: false }));
  doc.addEventListener('map:leave', () => clear());
  return { clear };
}
