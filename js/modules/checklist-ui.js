// Checklist section in the Viaje view. State lives in the shared user-data storage.
import { byId, h } from './dom.js';
import { createChecklistStore, progress, validateChecklist, MAX_TEXT, MAX_NAME } from './checklist.js';
import { userStorage } from './user-data.js';
import { toast } from './feedback.js';
import { enableRowGestures } from './checklist-gestures.js';

const UNDO_MS = 7000;
const ICONS = {
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5'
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

export async function initChecklist(data, { storage = userStorage() } = {}) {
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
  let openKey = null; // the row swiped open ('item:id' or 'list:id'), one at a time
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

  function removeList(group) {
    const things = group.items.length === 1 ? 'su única cosa' : `sus ${group.items.length} cosas`;
    if (!window.confirm(`¿Borrar la lista «${group.label}»${group.items.length ? ` y ${things}` : ''}? Podrás recuperarla en «Opciones».`)) { setOpen(null); return; }
    openKey = null;
    store.removeList(group.id);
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
    box.addEventListener('change', () => { store.toggle(item.id); if (navigator.vibrate) navigator.vibrate(10); });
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
    const key = `list:${group.id}`;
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
    const actions = h('div', { class: 'checklist-actions' },
      action('edit', `Renombrar la lista «${group.label}»`, 'Renombrar', () => startEdit({ kind: 'list', id: group.id, draft: group.label })),
      action('trash', `Borrar la lista «${group.label}»`, 'Borrar', () => removeList(group)));
    const block = h('div', { class: `checklist-block${openKey === key ? ' is-open' : ''}`, dataset: { listId: group.id, swipe: key } }, actions, details);
    enableRowGestures(block, summary, {
      isOpen: () => openKey === key,
      setOpen: (open) => setOpen(open ? key : null),
      onDrop: (to) => moveList(group, to),
      peers: () => [...list.querySelectorAll('.checklist-block')]
    });
    showOnFocus(actions, key);
    summary.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(null);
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
      newList());
    renderFooter();
  }
  store.subscribe(render);
  document.addEventListener('pointerdown', (event) => {
    if (openKey && !event.target.closest?.(`[data-swipe="${CSS.escape(openKey)}"]`)) setOpen(null);
  });
  render();
  return { store };
}
