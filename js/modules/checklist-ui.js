// Checklist section in the Viaje view. State lives in the shared user-data storage.
import { byId, h } from './dom.js';
import { createChecklistStore, groupChecklist, progress, validateChecklist } from './checklist.js';
import { userStorage } from './user-data.js';
import { toast } from './feedback.js';
import { enableRowGestures } from './checklist-gestures.js';

const UNDO_MS = 7000;
const ICONS = {
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5'
};
const EDIT_ERRORS = { empty: 'Escribe algo antes de guardar.', duplicate: 'Ya tienes otra cosa con ese texto.' };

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
  const store = createChecklistStore(storage);
  const list = byId('checklist-groups');
  const count = byId('checklist-count');
  const bar = byId('checklist-bar');
  const input = byId('checklist-input');
  const openGroups = new Set(['documentos']);

  const live = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  section.append(live);
  let editing = null; // { id, draft, error } of the item whose text is being changed
  let openId = null; // the row swiped open (only one at a time)

  const rowOf = (id) => list.querySelector(`.checklist-item[data-item-id="${CSS.escape(id)}"]`);

  function removeItem(item) {
    const removed = store.remove(item.id);
    if (!item.custom) return;
    openGroups.add(item.group);
    toast(`Borrado «${item.text}»`, { actionLabel: 'Deshacer', duration: UNDO_MS, onAction: () => { openGroups.add(item.group); store.restore(removed); } });
  }

  // Swiping shows and hides the buttons without repainting the list, so the row can slide.
  function setOpen(id) {
    openId = id;
    list.querySelectorAll('.checklist-item.is-custom').forEach((node) => node.classList.toggle('is-open', node.dataset.itemId === id));
  }

  function moveItem(item, toIndex) {
    if (!store.move(item.id, toIndex)) return false;
    const siblings = groupChecklist(data, store.state()).find(({ id }) => id === item.group).items.filter(({ custom }) => custom);
    live.textContent = `«${item.text}», posición ${siblings.findIndex(({ id }) => id === item.id) + 1} de ${siblings.length}`;
    return true;
  }

  function startEdit(item) {
    openId = null;
    editing = { id: item.id, draft: item.text, error: '' };
    render();
    rowOf(item.id)?.querySelector('input')?.focus(); // inside the tap, so iOS opens the keyboard
  }

  function stopEdit() {
    const id = editing?.id;
    editing = null;
    render();
    if (id) rowOf(id)?.querySelector('input[type="checkbox"]')?.focus({ preventScroll: true });
  }

  function editRow(item) {
    const input = h('input', { type: 'text', maxlength: '80', 'aria-label': `Nuevo texto para «${item.text}»`, autocomplete: 'off', enterkeyhint: 'done' });
    input.value = editing.draft;
    input.addEventListener('input', () => { editing.draft = input.value; });
    const form = h('form', { class: 'checklist-edit-form', novalidate: true },
      input,
      editing.error ? h('p', { class: 'checklist-error', role: 'alert' }, editing.error) : null,
      h('div', { class: 'checklist-edit-actions' },
        h('button', { type: 'button', class: 'filter', onclick: stopEdit }, 'Cancelar'),
        h('button', { type: 'submit', class: 'filter checklist-save' }, 'Guardar')));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const id = item.id;
      const draft = input.value;
      editing = null; // saving repaints the list, which must already show the row again
      const result = store.edit(id, draft);
      if (EDIT_ERRORS[result]) { editing = { id, draft, error: EDIT_ERRORS[result] }; render(); rowOf(id)?.querySelector('input')?.focus(); return; }
      render();
      rowOf(id)?.querySelector('input[type="checkbox"]')?.focus({ preventScroll: true });
    });
    form.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); stopEdit(); } });
    return h('li', { class: 'checklist-item is-custom is-renaming', dataset: { itemId: item.id } }, form);
  }

  function row(item, index) {
    if (item.custom && editing?.id === item.id) return editRow(item);
    const id = `ck-${item.id}`;
    const box = h('input', { type: 'checkbox', id, checked: item.checked });
    box.checked = item.checked;
    box.addEventListener('change', () => { store.toggle(item.id); if (navigator.vibrate) navigator.vibrate(10); });
    const label = h('label', { for: id }, box, h('span', {}, item.text));
    const classes = `checklist-item${item.checked ? ' is-done' : ''}`;
    if (!item.custom) {
      return h('li', { class: classes, dataset: { itemId: item.id } }, label,
        h('button', { type: 'button', class: 'checklist-remove', 'aria-label': `Quitar «${item.text}» de la lista`, onclick: () => removeItem(item) }, '✕'));
    }
    // The user's own item: the row slides right to uncover «Editar» and «Borrar»; press and hold to move it.
    const action = (name, text, short, onclick) => h('button', { type: 'button', class: `checklist-action is-${name}`, 'aria-label': text, onclick, dataset: { action: name } }, icon(name), h('span', {}, short));
    const actions = h('div', { class: 'checklist-actions' },
      action('edit', `Editar «${item.text}»`, 'Editar', () => startEdit(item)),
      action('trash', `Borrar «${item.text}»`, 'Borrar', () => removeItem(item)));
    const front = h('div', { class: 'checklist-front' }, label);
    const li = h('li', { class: `${classes} is-custom${openId === item.id ? ' is-open' : ''}`, dataset: { itemId: item.id } }, actions, front);
    enableRowGestures(li, front, { isOpen: () => openId === item.id, setOpen: (open) => setOpen(open ? item.id : null), onDrop: (to) => moveItem(item, to) });
    // Without a finger: the buttons show when they get the focus, and Alt + arrows move the item.
    actions.addEventListener('focusin', () => setOpen(item.id));
    actions.addEventListener('focusout', (event) => { if (!actions.contains(event.relatedTarget) && openId === item.id) setOpen(null); });
    box.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(null);
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      if (moveItem(item, index + (event.key === 'ArrowUp' ? -1 : 1))) rowOf(item.id)?.querySelector('input')?.focus({ preventScroll: true });
    });
    return li;
  }

  function render() {
    const groups = groupChecklist(data, store.state());
    const { done, total } = progress(groups);
    count.textContent = `${done} de ${total} listos`;
    bar.style.setProperty('--progress', `${total ? Math.round((done / total) * 100) : 0}%`);
    bar.setAttribute('aria-valuenow', String(done));
    bar.setAttribute('aria-valuemax', String(total));
    list.replaceChildren(...groups.map((group) => {
      const groupDone = group.items.filter(({ checked }) => checked).length;
      const details = h('details', { class: 'checklist-group', dataset: { group: group.id }, open: openGroups.has(group.id) },
        h('summary', {}, h('span', {}, group.label), h('span', { class: 'tips-count' }, `${groupDone}/${group.items.length}`)),
        h('ul', { class: 'checklist-items' }, group.items.map((item) => row(item, group.items.filter(({ custom }) => custom).indexOf(item)))),
        group.items.some(({ custom }) => custom) ? h('p', { class: 'checklist-hint' }, 'Desliza a la derecha para editar o borrar. Mantén pulsado para mover.') : null);
      details.addEventListener('toggle', () => { if (details.open) openGroups.add(group.id); else openGroups.delete(group.id); });
      return details;
    }));
  }
  store.subscribe(render);
  document.addEventListener('pointerdown', (event) => { if (openId && !rowOf(openId)?.contains(event.target)) setOpen(null); });

  byId('checklist-form').addEventListener('submit', (event) => {
    event.preventDefault();
    openGroups.add('mis'); // open before adding: the store re-renders as soon as it saves
    if (store.add(input.value)) input.value = ''; else render();
    input.focus();
  });
  // Deleting is a separate mode: the ✕ next to every task made it easy to delete one while ticking it.
  const editButton = byId('checklist-edit');
  editButton.addEventListener('click', () => {
    const editing = !section.classList.contains('is-editing');
    section.classList.toggle('is-editing', editing);
    editButton.setAttribute('aria-pressed', String(editing));
    editButton.textContent = editing ? 'Listo' : 'Editar';
  });
  byId('checklist-reset').addEventListener('click', () => { if (window.confirm('¿Quitar todas las marcas? Tus cosas añadidas se quedan.')) store.uncheckAll(); });
  render();
  return { store };
}
