// Checklist section in the Viaje view. State lives in the shared user-data storage.
import { byId, h } from './dom.js';
import { createChecklistStore, progress, validateChecklist, MAX_TEXT, MAX_NAME } from './checklist.js';
import { userData, userStorage } from './user-data.js';
import { toast } from './feedback.js';
import { enableRowGestures } from './checklist-gestures.js';
import { openOverlay, releaseOverlay } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';
import { createShareViews } from './list-share-ui.js';
import { findCode } from './list-share.js';

const UNDO_MS = 7000;
const ICONS = {
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  more: 'M5 12h.01M12 12h.01M19 12h.01'
};
const ITEM_ERRORS = { empty: 'Escribe algo antes de guardar.', duplicate: 'Esa lista ya tiene una cosa con ese texto.', full: 'No caben más cosas. Borra alguna para añadir otra.' };
const LIST_ERRORS = { empty: 'Ponle un nombre a la lista.', duplicate: 'Ya tienes una lista con ese nombre.', full: 'No caben más listas.' };

function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export async function initChecklist(data, { storage = userStorage(), account = null } = {}) {
  const section = byId('checklist');
  if (!data?.items?.length) { section.hidden = true; return null; }
  validateChecklist(data).forEach((problem) => console.warn(`[checklist] ${problem}`));
  section.hidden = false;
  byId('checklist-title').textContent = data.title;
  const store = createChecklistStore(data, storage);
  const list = byId('checklist-groups');
  const footer = byId('checklist-footer');
  const count = byId('checklist-count');
  const bar = byId('checklist-bar');
  const openGroups = new Set(['documentos']);
  const drafts = new Map(); // what is typed in each «Añadir…» field survives a repaint

  const live = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  section.append(live);
  let editing = null; // { kind: 'item' | 'list' | 'new-list', id, draft, list?, error }
  let openKey = null; // the item swiped open ('item:id'), one at a time
  let options = false; // the «Opciones» panel

  const rowOf = (id) => list.querySelector(`.checklist-item[data-item-id="${CSS.escape(id)}"]`);
  const blockOf = (id) => list.querySelector(`.checklist-block[data-list-id="${CSS.escape(id)}"]`);
  const swipeable = () => list.querySelectorAll('[data-swipe]');

  // Swiping shows and hides the buttons without repainting the list, so the row can slide.
  function setOpen(key) {
    openKey = key;
    swipeable().forEach((node) => node.classList.toggle('is-open', node.dataset.swipe === key));
  }

  const undoToast = (text, undo) => toast(text, { actionLabel: 'Deshacer', duration: UNDO_MS, onAction: undo });

  function removeItem(item) {
    openKey = null;
    openGroups.add(item.list);
    store.remove(item.id);
    undoToast(`Borrado «${item.text}»`, () => { openGroups.add(item.list); store.recover(item.id); });
  }

  const thingCount = (total) => (total === 1 ? '1 cosa' : `${total} cosas`);

  // ---------- the sheet behind «⋯»: what can be done with a whole list ----------
  const sheetTitle = h('h2', { id: 'list-sheet-title' });
  const sheetBody = h('div', { class: 'list-sheet-body' });
  const sheetHead = h('div', { class: 'weather-sheet-head' }, sheetTitle);
  const scrim = h('div', { class: 'weather-scrim', id: 'list-scrim', hidden: true });
  const sheet = h('section', { class: 'weather-sheet list-sheet', id: 'list-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'list-sheet-title', hidden: true },
    h('div', { class: 'weather-grab', 'aria-hidden': 'true' }), sheetHead, sheetBody);
  document.body.append(scrim, sheet);
  let sheetList = null; // id of the list the open sheet is about
  let sheetOpener = null; // where the focus goes back when the sheet is not about a list
  let sheetTurn = 0; // answers that arrive after the sheet has moved on are ignored

  function closeSheet({ fromHistory = false } = {}) {
    if (sheet.hidden) return;
    const id = sheetList;
    sheetList = null;
    sheetTurn += 1;
    sheet.hidden = true; scrim.hidden = true;
    document.body.classList.remove('has-weather-sheet');
    if (!fromHistory) releaseOverlay('list-actions');
    (blockOf(id)?.querySelector('.checklist-more') ?? footer.parentElement.querySelector(sheetOpener))?.focus({ preventScroll: true });
  }

  const sheetButton = (name, label, onclick) => h('button', { type: 'button', class: `filter list-sheet-button is-${name}`, onclick }, label);

  function showActions(group) {
    sheetTitle.textContent = group.label;
    sheetBody.replaceChildren(
      sheetButton('share', 'Compartir enlace', () => share.shareList(group.id)),
      ...(share.isShared(group.id) ? [sheetButton('unshare', 'Dejar de compartir', () => { closeSheet(); share.stopSharing(group.id); })] : []),
      sheetButton('rename', 'Renombrar', () => { closeSheet(); startEdit({ kind: 'list', id: group.id, draft: group.label }); }),
      sheetButton('delete', 'Borrar lista…', () => confirmRemoval(group)),
      sheetButton('cancel', 'Cancelar', () => closeSheet()));
  }

  function confirmRemoval(group) {
    const total = group.items.length;
    const things = total === 1 ? 'su única cosa' : `sus ${total} cosas`;
    sheetTitle.textContent = `¿Borrar «${group.label}»?`;
    sheetBody.replaceChildren(
      h('p', {}, `Se borra la lista${total ? ` con ${things}` : ''}. Podrás recuperarla en «Opciones».`),
      sheetButton('confirm', total ? `Borrar lista y ${thingCount(total)}` : 'Borrar lista', () => { closeSheet(); removeList(group); }),
      sheetButton('cancel', 'Cancelar', () => closeSheet()));
    sheetBody.querySelector('.is-cancel').focus({ preventScroll: true });
  }

  function showSheet() {
    setOpen(null);
    sheet.hidden = false; scrim.hidden = false;
    document.body.classList.add('has-weather-sheet');
    openOverlay('list-actions', () => closeSheet({ fromHistory: true }));
  }

  function openSheet(id) {
    const group = store.groups().find((entry) => entry.id === id);
    if (!group) return;
    sheetList = id;
    showActions(group);
    showSheet();
    sheetBody.querySelector('button').focus({ preventScroll: true });
  }

  /** The same sheet for sharing and pasting (list-share-ui.js fills it). `view` replaces what it shows. */
  const shareSheet = {
    view(title, nodes) {
      sheetTurn += 1;
      const turn = sheetTurn;
      sheetTitle.textContent = title;
      sheetBody.replaceChildren(...nodes.filter(Boolean));
      sheet.scrollTop = 0;
      return () => turn === sheetTurn && !sheet.hidden;
    },
    open(opener) { if (sheet.hidden) { sheetList = null; sheetOpener = opener; showSheet(); } },
    close: () => closeSheet(),
    focus: (selector) => sheetBody.querySelector(selector)?.focus({ preventScroll: true })
  };
  keepAboveKeyboard(sheet);
  const share = createShareViews({ store, sheet: shareSheet, button: sheetButton, account, storage, reveal: (id) => { openGroups.add(id); render(); }, onChange: () => renderFooter() });

  scrim.addEventListener('click', () => closeSheet());
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !sheet.hidden) closeSheet(); });
  enableSheetDrag(sheet, { close: () => closeSheet(), regions: [sheetHead] });

  function removeList(group) {
    openKey = null;
    if (!store.removeList(group.id)) return;
    undoToast(`Borrada la lista «${group.label}»`, () => store.recoverList(group.id));
  }

  function moveItem(item, toIndex) {
    if (!store.move(item.id, toIndex)) return false;
    const siblings = store.groups().find(({ id }) => id === item.list).items;
    live.textContent = `«${item.text}», posición ${siblings.findIndex(({ id }) => id === item.id) + 1} de ${siblings.length}`;
    return true;
  }

  function moveList(group, toIndex) {
    if (!store.moveList(group.id, toIndex)) return false;
    const all = store.groups();
    live.textContent = `Lista «${group.label}», posición ${all.findIndex(({ id }) => id === group.id) + 1} de ${all.length}`;
    return true;
  }

  function startEdit(next) {
    openKey = null;
    editing = { error: '', ...next };
    render();
    list.querySelector('.checklist-edit-form input')?.focus(); // inside the tap, so iOS opens the keyboard
  }

  function stopEdit() {
    const last = editing;
    editing = null;
    render();
    if (last?.kind === 'item') rowOf(last.id)?.querySelector('input[type="checkbox"]')?.focus({ preventScroll: true });
    if (last?.kind === 'list') blockOf(last.id)?.querySelector('summary')?.focus({ preventScroll: true });
    if (last?.kind === 'new-list') list.querySelector('.checklist-new-list')?.focus({ preventScroll: true });
  }

  /** The inline form used to edit an item, rename a list or name a new one. `save` returns an error code or ''. */
  function editForm({ label, maxlength, extra = [], revert, save }) {
    const input = h('input', { type: 'text', maxlength: String(maxlength), 'aria-label': label, autocomplete: 'off', enterkeyhint: 'done' });
    input.value = editing.draft;
    input.addEventListener('input', () => { editing.draft = input.value; });
    const form = h('form', { class: 'checklist-edit-form', novalidate: true },
      input,
      ...extra,
      editing.error ? h('p', { class: 'checklist-error', role: 'alert' }, editing.error) : null,
      revert ? h('button', { type: 'button', class: 'checklist-revert', onclick: revert.run }, revert.label) : null,
      h('div', { class: 'checklist-edit-actions' },
        h('button', { type: 'button', class: 'filter', onclick: stopEdit }, 'Cancelar'),
        h('button', { type: 'submit', class: 'filter checklist-save' }, 'Guardar')));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const current = { ...editing, draft: input.value };
      editing = null; // saving repaints the list, which must already show the row again
      const error = save(current);
      editing = current;
      if (error) { editing.error = error; render(); list.querySelector('.checklist-edit-form input')?.focus(); return; }
      stopEdit();
    });
    form.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); stopEdit(); } });
    return form;
  }

  function itemEditRow(item, groups) {
    const select = h('select', {}, ...groups.map((group) => h('option', { value: group.id }, group.label)));
    select.value = editing.list;
    select.addEventListener('change', () => { editing.list = select.value; });
    const form = editForm({
      label: `Nuevo texto para «${item.text}»`,
      maxlength: MAX_TEXT,
      extra: [h('label', { class: 'checklist-move' }, h('span', {}, 'Lista'), select)],
      revert: item.changed && !item.custom ? { label: 'Volver al original', run: () => { editing = null; store.revert(item.id); render(); } } : null,
      save: ({ id, draft, list: target }) => {
        openGroups.add(target);
        return ITEM_ERRORS[store.edit(id, { text: draft, list: target })] ?? '';
      }
    });
    return h('li', { class: 'checklist-item is-renaming', dataset: { itemId: item.id } }, form);
  }

  const action = (name, text, short, onclick) => h('button', { type: 'button', class: `checklist-action is-${name}`, 'aria-label': text, onclick, dataset: { action: name } }, icon(name), h('span', {}, short));

  /** Without a finger: the buttons show when they get the focus. */
  function showOnFocus(actions, key) {
    actions.addEventListener('focusin', () => setOpen(key));
    actions.addEventListener('focusout', (event) => { if (!actions.contains(event.relatedTarget) && openKey === key) setOpen(null); });
  }

  const altArrow = (event) => (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') ? (event.key === 'ArrowUp' ? -1 : 1) : 0);

  function row(item, index, groups) {
    if (editing?.kind === 'item' && editing.id === item.id) return itemEditRow(item, groups);
    const id = `ck-${item.id}`;
    const key = `item:${item.id}`;
    const box = h('input', { type: 'checkbox', id, checked: item.checked, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' });
    box.checked = item.checked;
    box.addEventListener('change', () => { store.setDone(item.id, box.checked); if (navigator.vibrate) navigator.vibrate(10); });
    const actions = h('div', { class: 'checklist-actions' },
      action('edit', `Editar «${item.text}»`, 'Editar', () => startEdit({ kind: 'item', id: item.id, draft: item.text, list: item.list })),
      action('trash', `Borrar «${item.text}»`, 'Borrar', () => removeItem(item)));
    const front = h('div', { class: 'checklist-front' }, h('label', { for: id }, box, h('span', {}, item.text)));
    const classes = `checklist-item is-swipeable${item.custom ? ' is-custom' : ''}${item.checked ? ' is-done' : ''}${openKey === key ? ' is-open' : ''}`;
    const li = h('li', { class: classes, dataset: { itemId: item.id, swipe: key } }, actions, front);
    enableRowGestures(li, front, { isOpen: () => openKey === key, setOpen: (open) => setOpen(open ? key : null), onDrop: (to) => moveItem(item, to) });
    showOnFocus(actions, key);
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(null);
      const step = altArrow(event);
      if (!step) return;
      event.preventDefault();
      if (moveItem(item, index + step)) rowOf(item.id)?.querySelector('input')?.focus({ preventScroll: true });
    });
    return li;
  }

  function addForm(group) {
    const input = h('input', { type: 'text', maxlength: String(MAX_TEXT), 'aria-label': `Añadir a «${group.label}»`, placeholder: 'Añadir algo…', autocomplete: 'off', enterkeyhint: 'done' });
    input.value = drafts.get(group.id) ?? '';
    input.addEventListener('input', () => drafts.set(group.id, input.value));
    const form = h('form', { class: 'checklist-form', novalidate: true }, input, h('button', { type: 'submit', class: 'filter' }, 'Añadir'));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = input.value;
      openGroups.add(group.id);
      drafts.delete(group.id); // before adding: the store repaints as soon as it saves
      const result = store.add(text, group.id);
      if (result.error) {
        drafts.set(group.id, text);
        if (result.error !== 'empty') toast(ITEM_ERRORS[result.error]);
        render();
      }
      blockOf(group.id)?.querySelector('.checklist-form input')?.focus();
    });
    return form;
  }

  function listBlock(group, index, groups) {
    const done = group.items.filter(({ checked }) => checked).length;
    const summary = h('summary', { 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' }, h('span', {}, group.label), h('span', { class: 'tips-count' }, `${done}/${group.items.length}`));
    const renaming = editing?.kind === 'list' && editing.id === group.id;
    const details = h('details', { class: 'checklist-group', dataset: { group: group.id }, open: openGroups.has(group.id) || renaming },
      summary,
      renaming ? h('div', { class: 'checklist-list-edit' }, editForm({
        label: `Nuevo nombre para «${group.label}»`,
        maxlength: MAX_NAME,
        revert: !group.own ? {
          label: 'Restaurar lista original',
          run: () => {
            if (!window.confirm(`¿Dejar «${group.label}» como venía con la app? Tus cosas añadidas y las marcas se quedan.`)) return;
            editing = null; store.revertList(group.id); render();
          }
        } : null,
        save: ({ id, draft }) => LIST_ERRORS[store.renameList(id, draft)] ?? ''
      })) : null,
      group.note ? h('p', { class: 'checklist-note' }, group.note) : null,
      h('ul', { class: 'checklist-items' }, group.items.map((item, position) => row(item, position, groups))),
      h('div', { class: 'checklist-add' }, addForm(group)));
    details.addEventListener('toggle', () => { if (!details.isConnected) return; if (details.open) openGroups.add(group.id); else openGroups.delete(group.id); });
    // «⋯» sits over the right end of the header (not inside it: a summary cannot hold a button). Shown only while open.
    const more = renaming ? null : h('button', { type: 'button', class: 'checklist-more', 'aria-label': `Acciones de la lista «${group.label}»`, 'aria-haspopup': 'dialog', onclick: () => openSheet(group.id) }, icon('more'));
    const block = h('div', { class: 'checklist-block', dataset: { listId: group.id } }, details, more);
    enableRowGestures(block, summary, {
      swipe: false,
      isOpen: () => false,
      setOpen: () => {},
      onDrop: (to) => moveList(group, to),
      peers: () => [...list.querySelectorAll('.checklist-block')]
    });
    summary.addEventListener('keydown', (event) => {
      const step = altArrow(event);
      if (!step) return;
      event.preventDefault();
      if (moveList(group, index + step)) blockOf(group.id)?.querySelector('summary')?.focus({ preventScroll: true });
    });
    return block;
  }

  function newList() {
    if (editing?.kind !== 'new-list') return h('button', { type: 'button', class: 'filter checklist-new-list', onclick: () => startEdit({ kind: 'new-list', draft: '' }) }, '+ Nueva lista');
    return h('div', { class: 'checklist-new' }, editForm({
      label: 'Nombre de la lista nueva',
      maxlength: MAX_NAME,
      save: ({ draft }) => {
        const result = store.addList(draft);
        if (result.error) return LIST_ERRORS[result.error];
        openGroups.add(result.id);
        return '';
      }
    }));
  }

  function renderFooter() {
    const deleted = store.deleted();
    const panel = h('div', { class: 'checklist-options', id: 'checklist-options', hidden: !options },
      h('h3', {}, 'Eliminados'),
      deleted.length
        ? h('ul', { class: 'checklist-deleted' }, deleted.map((thing) => {
          const what = thing.kind === 'list' ? `Lista «${thing.text}»` : thing.text;
          return h('li', {}, h('span', {}, what, h('small', {}, thing.kind === 'list' ? `${thing.items} ${thing.items === 1 ? 'cosa' : 'cosas'}` : thing.listLabel)),
            h('button', { type: 'button', class: 'filter', 'aria-label': `Recuperar ${thing.kind === 'list' ? 'la lista ' : ''}«${thing.text}»`, onclick: () => { if (thing.kind === 'list') store.recoverList(thing.id); else { openGroups.add(thing.list); store.recover(thing.id); } } }, 'Recuperar'));
        }))
        : h('p', { class: 'muted small' }, 'No has borrado nada.'),
      ...share.orphanLinks(),
      h('button', { type: 'button', class: 'filter', onclick: () => { if (window.confirm('¿Dejar las listas de la app como venían? Tus listas, tus cosas añadidas y las marcas se quedan.')) store.restoreAll(); } }, 'Restaurar las listas originales'),
      h('button', { type: 'button', class: 'filter', onclick: () => { if (window.confirm('¿Quitar todas las marcas? Tus listas y cosas se quedan.')) store.uncheckAll(); } }, 'Quitar todas las marcas'),
      h('p', { class: 'muted small' }, 'Tus listas se guardan en este móvil y, si entras con tu cuenta, también en ella. No escribas PINs ni datos de reservas.'));
    footer.replaceChildren(
      h('button', { type: 'button', class: 'filter checklist-options-toggle', 'aria-expanded': String(options), 'aria-controls': 'checklist-options', onclick: () => { options = !options; renderFooter(); footer.querySelector('.checklist-options-toggle').focus({ preventScroll: true }); } }, `Opciones${deleted.length ? ` · ${deleted.length} ${deleted.length === 1 ? 'eliminado' : 'eliminados'}` : ''}`),
      panel);
  }

  function render() {
    const groups = store.groups();
    const { done, total } = progress(groups);
    count.textContent = `${done} de ${total} listos`;
    bar.style.setProperty('--progress', `${total ? Math.round((done / total) * 100) : 0}%`);
    bar.setAttribute('aria-valuenow', String(done));
    bar.setAttribute('aria-valuemax', String(total));
    list.replaceChildren(
      ...groups.map((group, index) => listBlock(group, index, groups)),
      ...(groups.length ? [] : [h('p', { class: 'muted' }, 'No tienes ninguna lista. Crea una o recupera las originales en «Opciones».')]),
      h('div', { class: 'checklist-more-lists' }, newList(), h('button', { type: 'button', class: 'filter checklist-paste', 'aria-haspopup': 'dialog', onclick: () => share.openPaste() }, 'Pegar lista')));
    renderFooter();
  }
  store.subscribe(render);
  // The account arrived after the lists were drawn. While something is being typed the repaint waits: it would close the keyboard.
  const typing = () => list.contains(document.activeElement) && document.activeElement.matches('input[type="text"], select');
  let waiting = false;
  userData().onIncoming(() => { if (typing()) waiting = true; else render(); });
  list.addEventListener('focusout', () => { if (waiting) setTimeout(() => { if (waiting && !typing()) { waiting = false; render(); } }, 300); });
  document.addEventListener('pointerdown', (event) => {
    if (openKey && !event.target.closest?.(`[data-swipe="${CSS.escape(openKey)}"]`)) setOpen(null);
  });
  render();
  /** `?lista=CODE`: someone shared a list. The parameter leaves the address at once so a reload does not ask again. */
  function openSharedFromUrl(win = window) {
    const url = new URL(win.location.href);
    if (!url.searchParams.has('lista')) return;
    const code = findCode(url.search);
    url.searchParams.delete('lista');
    win.history.replaceState(win.history.state, '', url);
    if (code) share.openReceived(code);
  }
  return { store, openSharedFromUrl };
}
