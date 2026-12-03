// The views of the list sheet that share a checklist and bring one in. The sheet itself belongs to checklist-ui.js.
import { h } from './dom.js';
import { toast } from './feedback.js';
import { copy } from './afternoon-ui.js';
import { MAX_NAME } from './checklist.js';
import { createShare, deleteShare, fetchShare, findCode, looksSensitive, parseLines, shareLink, shareRegistry, shareText, SHARE_ERRORS, MAX_SHARE_ITEMS, MAX_PASTE } from './list-share.js';

const UNDO_MS = 7000;
const NEW = '';
const plural = (total, one, many) => (total === 1 ? `1 ${one}` : `${total} ${many}`);
const things = (total) => plural(total, 'cosa', 'cosas');
const day = (time) => new Date(time).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

export function createShareViews({ store, sheet, button, account, storage, reveal, onChange = () => {}, nav = navigator, doc = document }) {
  const links = shareRegistry(storage);
  const cancel = (label = 'Cancelar') => button('cancel', label, () => sheet.close());
  const note = (text) => h('p', {}, text);
  const preview = (texts) => h('ul', { class: 'share-preview', tabindex: '0' }, texts.map((text) => h('li', {}, text)));
  const signedIn = () => Boolean(account?.user);

  async function copyText(text, done) {
    const area = h('textarea', { class: 'visually-hidden', 'aria-hidden': 'true', tabindex: '-1' });
    area.value = text;
    doc.getElementById('list-sheet').append(area);
    const ok = await copy(text, area, doc, nav);
    area.remove();
    toast(ok ? done : 'No se ha podido copiar.');
  }
  /** The share sheet of the phone; where there is none, the clipboard. */
  async function send(payload, fallback, done) {
    if (nav.share) {
      try { await nav.share(payload); return; } catch (error) { if (error?.name === 'AbortError') return; }
    }
    await copyText(fallback, done);
  }

  async function withdraw(entry, after) {
    if (!signedIn()) { toast('Entra en tu cuenta para dejar de compartir.'); return; }
    const result = await deleteShare(entry.code, { getIdToken: account.getIdToken });
    if (!result.ok) { toast(SHARE_ERRORS[result.reason]); return; }
    links.remove(entry.code);
    toast('Enlace retirado. Puede tardar un minuto en dejar de abrirse.');
    after();
  }

  function linkPart(group) {
    const entry = links.forList(group.id);
    if (!entry) return [button('link', 'Crear enlace…', () => confirmLink(group))];
    const url = shareLink(entry.code, doc.baseURI);
    return [
      note(`Enlace creado, caduca el ${day(entry.expires)}. Lleva la lista como estaba al crearlo.`),
      h('input', { type: 'text', readonly: true, value: url, 'aria-label': 'Enlace de la lista' }),
      button('send-link', 'Compartir enlace', () => send({ title: group.label, url }, url, 'Enlace copiado.')),
      button('copy-link', 'Copiar enlace', () => copyText(url, 'Enlace copiado.')),
      button('delete', 'Dejar de compartir', () => withdraw(entry, () => { openShare(group.id); onChange(); }))
    ];
  }

  function openShare(listId) {
    const group = store.groups().find((entry) => entry.id === listId);
    if (!group) return;
    const pending = h('input', { type: 'checkbox' });
    const text = () => shareText(group.items, { pendingOnly: pending.checked });
    const sendText = (action) => () => { if (!text()) { toast('No hay nada que compartir.'); return; } action(text()); };
    sheet.view(`Compartir «${group.label}»`, group.items.length ? [
      h('h3', {}, 'Como texto'),
      note('Una cosa por línea. En Notas: pega, selecciona y toca el botón de lista. En Keep: pega y toca «Casillas».'),
      h('label', { class: 'share-check' }, pending, h('span', {}, 'Solo lo pendiente')),
      button('send-text', 'Compartir texto', sendText((value) => send({ title: group.label, text: value }, value, 'Texto copiado.'))),
      button('copy-text', 'Copiar texto', sendText((value) => copyText(value, 'Texto copiado.'))),
      h('h3', {}, 'Como enlace'),
      ...linkPart(group),
      cancel('Cerrar')
    ] : [note('La lista está vacía.'), cancel('Cerrar')]);
    sheet.focus('button');
  }

  function confirmLink(group) {
    const texts = group.items.map((item) => item.text);
    const back = button('cancel', 'Volver', () => openShare(group.id));
    if (!signedIn()) {
      sheet.view('Crear enlace', [
        note(account ? 'Para crear un enlace hay que entrar en tu cuenta. Quien lo reciba no la necesita.' : 'Ahora no se puede entrar en la cuenta, así que no se pueden crear enlaces. Comparte la lista como texto.'),
        account ? button('confirm', 'Entrar con Google', () => account.signIn()) : null,
        back
      ]);
      sheet.focus('button');
      return;
    }
    if (texts.length > MAX_SHARE_ITEMS) {
      sheet.view('Crear enlace', [note(`Un enlace admite hasta ${MAX_SHARE_ITEMS} cosas y esta lista tiene ${texts.length}.`), back]);
      return;
    }
    const error = h('p', { class: 'share-warning', role: 'alert', hidden: true });
    const create = button('confirm', 'Subir y crear enlace', async () => {
      create.disabled = true;
      create.textContent = 'Creando…';
      error.hidden = true;
      const result = await createShare({ name: group.label, items: texts }, { getIdToken: account.getIdToken });
      if (result.ok) links.add(result.code, { list: group.id, name: group.label, expires: result.expires });
      if (!current()) return;
      if (result.ok) { openShare(group.id); sheet.focus('.is-send-link'); return; }
      create.disabled = false;
      create.textContent = 'Subir y crear enlace';
      error.textContent = SHARE_ERRORS[result.reason];
      error.hidden = false;
    });
    const current = sheet.view('Crear enlace', [
      note(`Se subirá «${group.label}» con ${things(texts.length)}. Cualquiera que tenga el enlace podrá verla durante 30 días.`),
      preview(texts),
      h('p', { class: looksSensitive([group.label, ...texts]) ? 'share-warning' : '' }, looksSensitive([group.label, ...texts]) ? 'Ojo: parece que hay un PIN, una contraseña o un número de reserva. Quítalo antes de compartir.' : 'No compartas PINs, contraseñas ni datos de reservas.'),
      error,
      create,
      back
    ]);
    sheet.focus('.is-cancel');
  }

  /**
   * Where the things go: a new list with its name, or an existing one. For an existing one (chosen, or with the same name)
   * the user decides: add only what is missing, keeping the ticks, or reset it to what comes in.
   */
  function importForm(entries, { suggested = '', summary = [] } = {}) {
    const groups = store.groups();
    const named = (label) => store.groups().find((group) => group.label.toLowerCase() === label.trim().toLowerCase());
    const select = h('select', {}, h('option', { value: NEW }, 'Lista nueva'), ...groups.map((group) => h('option', { value: group.id }, group.label)));
    select.value = named(suggested)?.id ?? NEW;
    const name = h('input', { type: 'text', maxlength: String(MAX_NAME), autocomplete: 'off', value: named(suggested) ? '' : suggested });
    const nameField = h('label', { 'data-keep-visible': '' }, h('span', {}, 'Nombre de la lista'), name);
    const mode = (value, title) => {
      const radio = h('input', { type: 'radio', name: 'share-mode', value, checked: value === 'add' });
      const detail = h('small', {});
      return { radio, detail, label: h('label', { class: 'share-check' }, radio, h('span', {}, title, detail)) };
    };
    const addMode = mode('add', 'Añadir solo lo nuevo');
    const resetMode = mode('reset', 'Restablecer la lista');
    const choice = h('fieldset', { class: 'share-mode' }, h('legend', {}), addMode.label, resetMode.label);
    const error = h('p', { class: 'share-warning', role: 'alert', hidden: true });
    const info = h('p', { role: 'status' });
    const target = () => (select.value ? store.groups().find((group) => group.id === select.value) : named(name.value)) ?? null;
    const fail = (code) => {
      error.textContent = { empty: 'Ponle un nombre a la lista.', duplicate: 'Ya tienes una lista con ese nombre.', full: 'No cabe: borra algo antes de importar.', missing: 'Esa lista ya no está.' }[code];
      error.hidden = false;
    };
    const done = (message, undo) => { sheet.close(); if (undo) toast(message, { actionLabel: 'Deshacer', duration: UNDO_MS, onAction: undo }); else toast(message); };
    const add = button('confirm', '', () => {
      const existing = target();
      if (existing && resetMode.radio.checked) {
        const result = store.replaceList(existing.id, entries());
        if (result.error) { fail(result.error); return; }
        reveal(existing.id);
        done(`«${existing.label}» restablecida con ${things(result.count)}.`, () => store.restore(result));
        return;
      }
      const result = store.addMany(entries(), existing ? { listId: existing.id } : { name: name.value });
      if (result.error) { fail(result.error); return; }
      reveal(result.list);
      const skipped = [result.repeated ? plural(result.repeated, 'ya estaba', 'ya estaban') : '', result.left ? plural(result.left, 'no cabe', 'no caben') : ''].filter(Boolean).join(', ');
      const message = `${result.added.length === 1 ? 'Añadida 1 cosa' : `Añadidas ${result.added.length} cosas`}${skipped ? ` (${skipped})` : ''}.`;
      done(message, result.added.length || result.created ? () => store.discard(result) : null);
    });
    const update = () => {
      const incoming = entries();
      const existing = target();
      nameField.hidden = select.value !== NEW;
      choice.hidden = !existing;
      let label = incoming.length ? `Añadir ${things(incoming.length)}` : 'Añadir';
      let disabled = !incoming.length;
      if (existing) {
        const present = new Set(existing.items.map((item) => item.text.toLowerCase()));
        const coming = new Set(incoming.map((entry) => entry.text.toLowerCase()));
        const fresh = incoming.filter((entry) => !present.has(entry.text.toLowerCase())).length;
        const dropped = existing.items.filter((item) => !coming.has(item.text.toLowerCase())).length;
        choice.firstChild.textContent = `Ya tienes «${existing.label}»`;
        addMode.detail.textContent = `${fresh === 1 ? '1 nueva' : `${fresh} nuevas`}. Se mantiene lo marcado.`;
        resetMode.detail.textContent = `Queda con ${things(incoming.length)}${dropped ? ` y se quitan ${dropped}` : ''}. Se pierde lo marcado.`;
        if (resetMode.radio.checked) label = 'Restablecer la lista';
        else { label = fresh ? `Añadir ${things(fresh)}` : 'No hay nada nuevo'; disabled = !fresh; }
      }
      add.disabled = disabled;
      add.textContent = label;
      info.textContent = summary.map((part) => part()).filter(Boolean).join(' · ');
      error.hidden = true;
    };
    for (const control of [select, addMode.radio, resetMode.radio]) control.addEventListener('change', update);
    name.addEventListener('input', update);
    update();
    return { nodes: [h('label', {}, h('span', {}, 'Añadir en'), select), nameField, choice, info, error, add], update };
  }

  function showReceived(list) {
    const form = importForm(() => list.items.map((text) => ({ text, done: false })), { suggested: list.name });
    sheet.view(`Lista «${list.name}»`, [note(`Te han compartido ${things(list.items.length)}.`), preview(list.items), ...form.nodes, cancel()]);
    sheet.focus('select');
  }

  async function openReceived(code, opener = '.checklist-paste') {
    sheet.open(opener);
    const current = sheet.view('Lista compartida', [h('p', { role: 'status' }, 'Buscando la lista…'), cancel()]);
    sheet.focus('button');
    const result = await fetchShare(code);
    if (!current()) return;
    if (result.ok) { showReceived(result); return; }
    sheet.view('Lista compartida', [h('p', { role: 'alert' }, SHARE_ERRORS[result.reason]), button('confirm', 'Reintentar', () => openReceived(code, opener)), cancel('Cerrar')]);
    sheet.focus('button');
  }

  function openPaste() {
    const area = h('textarea', { rows: '5', maxlength: String(MAX_PASTE), placeholder: 'Una cosa por línea, o un enlace compartido', 'aria-label': 'Texto o enlace de la lista' });
    let parsed = parseLines('');
    const fromLink = button('open-link', 'Ver la lista del enlace', () => openReceived(findCode(area.value)));
    const form = importForm(() => parsed.items, {
      summary: [() => (parsed.repeated ? plural(parsed.repeated, 'repetida', 'repetidas') : ''), () => (parsed.cut ? plural(parsed.cut, 'recortada a 80 letras', 'recortadas a 80 letras') : '')]
    });
    const box = h('div', { class: 'list-sheet-body' }, ...form.nodes);
    const update = () => {
      const code = findCode(area.value);
      parsed = parseLines(code ? '' : area.value);
      fromLink.hidden = !code;
      box.hidden = Boolean(code);
      form.update();
    };
    area.addEventListener('input', update);
    sheet.open('.checklist-paste');
    sheet.view('Pegar lista', [h('label', { 'data-keep-visible': '' }, area), fromLink, box, cancel()]);
    update();
    area.focus({ preventScroll: true }); // inside the tap, so iOS opens the keyboard
  }

  /** Links whose list is gone from this phone: they can still be withdrawn, from «Opciones». */
  function orphanLinks() {
    const alive = new Set(store.groups().map((group) => group.id));
    const lost = links.all().filter((entry) => !alive.has(entry.list));
    if (!lost.length) return [];
    return [h('h3', {}, 'Enlaces compartidos'), h('ul', { class: 'checklist-deleted' }, lost.map((entry) => h('li', {}, h('span', {}, entry.name, h('small', {}, `caduca el ${day(entry.expires)}`)),
      h('button', { type: 'button', class: 'filter', 'aria-label': `Dejar de compartir «${entry.name}»`, onclick: () => withdraw(entry, onChange) }, 'Dejar de compartir'))))];
  }

  return { openShare, openPaste, openReceived, orphanLinks };
}
