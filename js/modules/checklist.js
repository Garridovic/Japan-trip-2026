// Trip checklist: base items from data/global/checklist.json plus the user's own. Pure logic (no DOM).
// Stored under one key as { checked: [ids], custom: [{id,text,group,updatedAt?}], removed: [baseIds hidden by the user],
// order?: [custom ids in the user's order], orderAt?: when it was last reordered }. The order is its own field (with its
// own date) because the account merge sorts `custom` by id, and so that reordering never competes with a text edit.
export const MAX_CUSTOM = 100;
export const MAX_TEXT = 80;

export function parseChecklist(raw) {
  const empty = { checked: new Set(), custom: [], removed: new Set() };
  try {
    const parsed = JSON.parse(raw ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const strings = (list) => (Array.isArray(list) ? list.filter((value) => typeof value === 'string') : []);
    const custom = (Array.isArray(parsed.custom) ? parsed.custom : [])
      .filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && item.text.trim())
      .slice(0, MAX_CUSTOM)
      .map((item) => ({ id: item.id, text: item.text.trim().slice(0, MAX_TEXT), group: typeof item.group === 'string' ? item.group : 'mis', ...(Number(item.updatedAt) > 0 ? { updatedAt: Number(item.updatedAt) } : {}) }));
    const order = strings(parsed.order);
    return { checked: new Set(strings(parsed.checked)), custom, removed: new Set(strings(parsed.removed)), ...(order.length ? { order, orderAt: Number(parsed.orderAt) || 0 } : {}) };
  } catch { return empty; }
}

export const serializeChecklist = (state) => JSON.stringify({ checked: [...state.checked].sort(), custom: state.custom, removed: [...state.removed].sort(), ...(state.order?.length ? { order: state.order, orderAt: state.orderAt ?? 0 } : {}) });

/** The user's own items in their order; ids the order does not know yet (new ones) stay at the end, as stored. */
export function orderCustom(custom, order = []) {
  const position = new Map(order.map((id, index) => [id, index]));
  return [...custom].sort((a, b) => (position.get(a.id) ?? order.length) - (position.get(b.id) ?? order.length));
}

export function validateChecklist(data) {
  const problems = [];
  const groups = new Set((data?.groups ?? []).map(({ id }) => id));
  if (!groups.size) problems.push('checklist: no groups');
  const seen = new Set();
  (data?.items ?? []).forEach((item, index) => {
    const label = item?.id ?? `#${index}`;
    if (!/^[a-z0-9-]+$/.test(item?.id ?? '')) problems.push(`item ${label}: invalid id`);
    if (seen.has(item?.id)) problems.push(`item ${label}: duplicate id`);
    seen.add(item?.id);
    if (!groups.has(item?.group)) problems.push(`item ${label}: unknown group ${item?.group}`);
    if (typeof item?.text !== 'string' || !item.text.trim()) problems.push(`item ${label}: missing text`);
  });
  if (!data?.items?.length) problems.push('checklist: no items');
  return problems;
}

/** Items shown, grouped: base (minus removed) then custom, each with its checked flag. */
export function groupChecklist(data, state) {
  const groups = [...data.groups, { id: 'mis', label: 'Mis cosas' }];
  return groups.map((group) => ({
    ...group,
    items: [
      ...data.items.filter((item) => item.group === group.id && !state.removed.has(item.id)).map((item) => ({ ...item, custom: false, checked: state.checked.has(item.id) })),
      ...orderCustom(state.custom, state.order).filter((item) => item.group === group.id).map((item) => ({ ...item, custom: true, checked: state.checked.has(item.id) }))
    ]
  })).filter((group) => group.items.length || group.id === 'mis');
}

export const progress = (groups) => {
  const items = groups.flatMap(({ items: list }) => list);
  return { done: items.filter(({ checked }) => checked).length, total: items.length };
};

export function createChecklistStore(storage, key = 'checklist-v1', makeId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, now = () => Date.now()) {
  let raw = storage?.getItem(key) ?? null;
  let state = parseChecklist(raw);
  const listeners = new Set();
  // The account sync writes the storage behind this store's back; every change starts from what is stored now,
  // so an edit or a reorder never overwrites what another device added.
  const refresh = () => {
    const stored = storage?.getItem(key) ?? null;
    if (stored !== null && stored !== raw) { raw = stored; state = parseChecklist(stored); }
  };
  const save = () => {
    try { storage?.setItem(key, serializeChecklist(state)); raw = storage?.getItem(key) ?? null; } catch { /* memory only */ }
    listeners.forEach((listener) => listener());
  };
  const clean = (text) => String(text ?? '').trim().slice(0, MAX_TEXT);
  const repeated = (text, exceptId) => state.custom.some((item) => item.id !== exceptId && item.text.toLowerCase() === text.toLowerCase());
  return {
    state: () => state,
    toggle(id) { refresh(); if (state.checked.has(id)) state.checked.delete(id); else state.checked.add(id); save(); return state.checked.has(id); },
    add(text, group = 'mis') {
      refresh();
      const value = clean(text);
      if (!value || state.custom.length >= MAX_CUSTOM || repeated(value)) return null;
      const item = { id: makeId(), text: value, group };
      state.custom.push(item);
      save();
      return item;
    },
    /** New text for one of the user's items. Returns 'ok', 'empty', 'duplicate' or 'missing'. */
    edit(id, text) {
      refresh();
      const item = state.custom.find((entry) => entry.id === id);
      const value = clean(text);
      if (!item) return 'missing';
      if (!value) return 'empty';
      if (repeated(value, id)) return 'duplicate';
      if (value !== item.text) { item.text = value; item.updatedAt = now(); save(); }
      return 'ok';
    },
    /** Moves one of the user's items to a position among the others of its group. Returns whether it moved. */
    move(id, toIndex) {
      refresh();
      const ordered = orderCustom(state.custom, state.order);
      const item = ordered.find((entry) => entry.id === id);
      if (!item) return false;
      const group = ordered.filter((entry) => entry.group === item.group);
      const from = group.indexOf(item);
      const to = Math.max(0, Math.min(group.length - 1, toIndex));
      if (to === from) return false;
      group.splice(to, 0, ...group.splice(from, 1));
      let next = 0;
      state.order = ordered.map((entry) => (entry.group === item.group ? group[next++] : entry).id);
      state.orderAt = now();
      save();
      return true;
    },
    /** Deletes the user's item (or hides a base one). Returns what `restore` needs to undo it. */
    remove(id) {
      refresh();
      const index = state.custom.findIndex((item) => item.id === id);
      const removed = { id, item: state.custom[index] ?? null, index, checked: state.checked.has(id) };
      if (index >= 0) state.custom.splice(index, 1);
      else state.removed.add(id);
      state.checked.delete(id);
      save();
      return removed;
    },
    /** Undo of `remove` for the user's own item: same id, place and tick. */
    restore({ item, index, checked }) {
      refresh();
      if (!item || state.custom.some((entry) => entry.id === item.id) || state.custom.length >= MAX_CUSTOM) return false;
      state.custom.splice(index, 0, item);
      if (checked) state.checked.add(item.id);
      save();
      return true;
    },
    uncheckAll() { refresh(); state.checked = new Set(); save(); },
    restoreBase() { refresh(); state.removed = new Set(); save(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };
}
