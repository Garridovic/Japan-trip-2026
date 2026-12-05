// Trip checklists: the lists the app ships with (data/global/checklist.json) plus a layer with only what the user changed.
// Pure logic (no DOM). Stored under one key as
//   { lists: { id: { own?, name?, pos?, del?, t } }, items: { id: { own?, text?, list?, pos?, del?, t } }, done: [ids] }
// A record holds just the fields that differ from the app's list, so «restore» is dropping them and a newer app version
// still reaches everything the user did not touch. `pos` orders lists and items (gaps of 1024, midpoints when moving).
// Factory ids are never reused; an item the app drops stays in the json as `retired: true`.
export const MAX_OWN_ITEMS = 200;
export const MAX_LISTS = 20;
export const MAX_TEXT = 80;
export const MAX_NAME = 40;
export const MAX_CHARS = 32000; // the account's metadata is small and shared with visited places, stamps…
export const MAX_DELETED_OWN = 50; // own deleted things kept so they can be recovered
export const STORE_KEY = 'checklists-v2';
export const LEGACY_KEY = 'checklist-v1';
const STEP = 1024;
const OWN_START = 1000 * STEP; // where the user's items of the previous format go: after every factory item

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function cleanRecords(raw, textField, max) {
  const out = {};
  if (!isObject(raw)) return out;
  for (const [id, source] of Object.entries(raw)) {
    if (!isObject(source) || id === '__proto__') continue;
    const record = {};
    if (source.own === true) record.own = true;
    if (source.del === true) record.del = true;
    if (typeof source[textField] === 'string' && source[textField].trim()) record[textField] = source[textField].trim().slice(0, max);
    if (typeof source.list === 'string' && textField === 'text') record.list = source.list;
    if (Number.isFinite(source.pos)) record.pos = source.pos;
    if (record.own && !record[textField]) continue;
    if (!Object.keys(record).length) continue;
    if (Number(source.t) > 0) record.t = Number(source.t);
    out[id] = record;
  }
  return out;
}

export function parseChecklist(raw) {
  let parsed = null;
  try { parsed = JSON.parse(raw ?? '{}'); } catch { /* corrupt: start clean */ }
  if (!isObject(parsed)) parsed = {};
  return {
    lists: cleanRecords(parsed.lists, 'name', MAX_NAME),
    items: cleanRecords(parsed.items, 'text', MAX_TEXT),
    done: new Set((Array.isArray(parsed.done) ? parsed.done : []).filter((id) => typeof id === 'string'))
  };
}

const sorted = (records) => Object.fromEntries(Object.entries(records).sort(([a], [b]) => a.localeCompare(b)));
export const serializeChecklist = (state) => JSON.stringify({ lists: sorted(state.lists), items: sorted(state.items), done: [...state.done].sort() });

/**
 * The previous format ({ checked, custom, removed, order }) as the new one. Deterministic (dates come from the data), so
 * two phones that convert the same thing get the same result. Returns null when there is nothing readable.
 */
export function migrateChecklist(raw) {
  let old = null;
  try { old = JSON.parse(raw); } catch { return null; }
  if (!isObject(old)) return null;
  const strings = (list) => (Array.isArray(list) ? list.filter((value) => typeof value === 'string') : []);
  const state = { lists: {}, items: {}, done: new Set(strings(old.checked)) };
  for (const id of strings(old.removed)) state.items[id] = { del: true, t: 1 };
  const order = new Map(strings(old.order).map((id, index) => [id, index]));
  const custom = (Array.isArray(old.custom) ? old.custom : []).filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && item.text.trim());
  [...custom].sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size)).forEach((item, index) => {
    const group = typeof item.group === 'string' ? item.group : 'mis';
    state.items[item.id] = { own: true, list: group === 'maleta' ? 'mochila' : group, text: item.text.trim().slice(0, MAX_TEXT), pos: OWN_START + index * STEP, t: Number(item.updatedAt) || 1 };
  });
  return serializeChecklist(state);
}

/** A synced data object ({ key: rawString }) with the previous checklist converted; the old key is left out. */
export function upgradeData(data = {}) {
  if (typeof data[LEGACY_KEY] !== 'string') return data;
  const { [LEGACY_KEY]: legacy, ...rest } = data;
  if (typeof rest[STORE_KEY] !== 'string') {
    const converted = migrateChecklist(legacy);
    if (converted !== null) rest[STORE_KEY] = converted;
  }
  return rest;
}

export function validateChecklist(data) {
  const problems = [];
  const groups = new Set();
  (data?.groups ?? []).forEach(({ id, label }) => {
    if (!/^[a-z0-9-]+$/.test(id ?? '')) problems.push(`group ${id}: invalid id`);
    if (groups.has(id)) problems.push(`group ${id}: duplicate id`);
    if (typeof label !== 'string' || !label.trim()) problems.push(`group ${id}: missing label`);
    groups.add(id);
  });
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

const byPos = (a, b) => a.pos - b.pos || a.id.localeCompare(b.id);

/** Every list and item, factory and own, with the user's changes applied (deleted ones included, flagged). */
function resolve(data, state) {
  const lists = new Map();
  data.groups.forEach((group, index) => {
    const record = state.lists[group.id] ?? {};
    lists.set(group.id, { id: group.id, label: record.name ?? group.label, note: group.note, pos: record.pos ?? (index + 1) * STEP, own: false, deleted: Boolean(record.del), changed: Boolean(record.name || record.pos !== undefined) });
  });
  for (const [id, record] of Object.entries(state.lists)) {
    if (record.own && !lists.has(id)) lists.set(id, { id, label: record.name, pos: record.pos ?? OWN_START, own: true, deleted: Boolean(record.del), changed: false });
  }
  const fallback = lists.has('mis') ? 'mis' : [...lists.keys()][0];
  const items = [];
  const count = new Map();
  const seed = new Set();
  for (const item of data.items) {
    seed.add(item.id);
    const index = count.get(item.group) ?? 0;
    count.set(item.group, index + 1);
    const record = state.items[item.id];
    if (item.retired && !record) continue;
    const list = record?.list && lists.has(record.list) ? record.list : item.group;
    items.push({ id: item.id, list, text: record?.text ?? item.text, pos: record?.pos ?? (index + 1) * STEP, custom: false, deleted: Boolean(record?.del), changed: Boolean(record && (record.text || record.list || record.pos !== undefined)) });
  }
  for (const [id, record] of Object.entries(state.items)) {
    if (!record.own || seed.has(id)) continue;
    items.push({ id, list: lists.has(record.list) ? record.list : fallback, text: record.text, pos: record.pos ?? OWN_START, custom: true, deleted: Boolean(record.del), changed: false });
  }
  return { lists: [...lists.values()].sort(byPos), items: items.sort(byPos).map((item) => ({ ...item, checked: state.done.has(item.id) })) };
}

/** The lists shown, in order, each with its items. */
export function groupChecklist(data, state) {
  const all = resolve(data, state);
  return all.lists.filter((list) => !list.deleted).map((list) => ({ ...list, items: all.items.filter((item) => item.list === list.id && !item.deleted) }));
}

/** What the user deleted and can bring back: whole lists, and items of lists that are still there. */
export function deletedThings(data, state) {
  const all = resolve(data, state);
  const alive = new Map(all.lists.filter((list) => !list.deleted).map((list) => [list.id, list.label]));
  return [
    ...all.lists.filter((list) => list.deleted).map((list) => ({ kind: 'list', id: list.id, text: list.label, items: all.items.filter((item) => item.list === list.id && !item.deleted).length })),
    ...all.items.filter((item) => item.deleted && alive.has(item.list)).map((item) => ({ kind: 'item', id: item.id, text: item.text, list: item.list, listLabel: alive.get(item.list) }))
  ];
}

export const progress = (groups) => {
  const items = groups.flatMap(({ items: list }) => list);
  return { done: items.filter(({ checked }) => checked).length, total: items.length };
};

const randomId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createChecklistStore(data, storage, { key = STORE_KEY, makeId = randomId, now = () => Date.now() } = {}) {
  let raw = storage?.getItem(key) ?? null;
  let state = parseChecklist(raw);
  const listeners = new Set();
  // The account sync writes the storage behind this store's back; every change starts from what is stored now.
  const refresh = () => {
    const stored = storage?.getItem(key) ?? null;
    if (stored !== null && stored !== raw) { raw = stored; state = parseChecklist(stored); }
  };
  const save = () => {
    try { storage?.setItem(key, serializeChecklist(state)); raw = storage?.getItem(key) ?? null; } catch { /* memory only */ }
    listeners.forEach((listener) => listener());
  };
  const clean = (text, max = MAX_TEXT) => String(text ?? '').trim().slice(0, max).trim();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const seedItem = (id) => data.items.find((item) => item.id === id);
  const seedList = (id) => data.groups.find((group) => group.id === id);
  const groups = () => groupChecklist(data, state);
  const findItem = (id) => resolve(data, state).items.find((item) => item.id === id);
  const full = () => serializeChecklist(state).length >= MAX_CHARS;

  /** Writes fields of a record; `undefined` drops a field (back to the app's value). An empty record disappears. */
  const patch = (kind, id, fields) => {
    const record = { ...state[kind][id], ...fields };
    for (const [name, value] of Object.entries(record)) if (value === undefined) delete record[name];
    if (Object.keys(record).every((name) => name === 't')) delete state[kind][id];
    else state[kind][id] = { ...record, t: now() };
  };
  const repeated = (text, listId, exceptId) => groups().find((list) => list.id === listId)?.items.some((item) => item.id !== exceptId && same(item.text, text));
  const repeatedList = (name, exceptId) => groups().some((list) => list.id !== exceptId && same(list.label, name));
  const endOf = (entries) => entries.reduce((max, entry) => Math.max(max, entry.pos), 0) + STEP;

  /** Moves `id` to `toIndex` among `entries` (already in order). Only the moved one changes unless the gap is used up. */
  const reorder = (kind, entries, id, toIndex) => {
    const from = entries.findIndex((entry) => entry.id === id);
    const to = Math.max(0, Math.min(entries.length - 1, toIndex));
    if (from < 0 || to === from) return false;
    const next = [...entries];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const before = next[to - 1]?.pos ?? next[to + 1].pos - STEP * 2;
    const after = next[to + 1]?.pos ?? before + STEP * 2;
    if (after - before > 1e-6) patch(kind, id, { pos: (before + after) / 2 });
    else next.forEach((entry, index) => patch(kind, entry.id, { pos: (index + 1) * STEP }));
    return true;
  };

  const forgetOldDeleted = (kind) => {
    const gone = Object.entries(state[kind]).filter(([, record]) => record.own && record.del).sort(([, a], [, b]) => (b.t ?? 0) - (a.t ?? 0));
    gone.slice(MAX_DELETED_OWN).forEach(([id]) => { delete state[kind][id]; state.done.delete(id); });
  };

  return {
    state: () => { refresh(); return state; },
    groups: () => { refresh(); return groups(); },
    deleted: () => { refresh(); return deletedThings(data, state); },
    toggle(id) { refresh(); if (state.done.has(id)) state.done.delete(id); else state.done.add(id); save(); return state.done.has(id); },
    /** The tick the person asked for: a box that is behind can never undo what the account has. */
    setDone(id, done) { refresh(); if (state.done.has(id) === done) return done; if (done) state.done.add(id); else state.done.delete(id); save(); return done; },
    /** Returns the new item, or { error: 'empty' | 'duplicate' | 'full' }. */
    add(text, listId = 'mis') {
      refresh();
      const value = clean(text);
      const list = groups().find((entry) => entry.id === listId);
      if (!value || !list) return { error: 'empty' };
      if (repeated(value, listId)) return { error: 'duplicate' };
      if (full() || Object.values(state.items).filter((record) => record.own && !record.del).length >= MAX_OWN_ITEMS) return { error: 'full' };
      const id = makeId('c');
      const everything = resolve(data, state).items.filter((item) => item.list === listId);
      patch('items', id, { own: true, list: listId, text: value, pos: endOf(everything) });
      save();
      return { id, text: value, list: listId };
    },
    /**
     * Many things at once (pasted or received): into `listId`, or into a new list called `name`. Things already there and
     * what does not fit are left out. Returns { list, added: [ids], repeated, left, created } or { error }.
     */
    addMany(entries, { listId = null, name = '' } = {}) {
      refresh();
      const value = clean(name, MAX_NAME);
      const created = !listId;
      if (created) {
        if (!value) return { error: 'empty' };
        if (repeatedList(value)) return { error: 'duplicate' };
        if (full() || groups().length >= MAX_LISTS) return { error: 'full' };
      } else if (!groups().some((list) => list.id === listId)) return { error: 'missing' };
      const target = created ? makeId('l') : listId;
      if (created) patch('lists', target, { own: true, name: value, pos: endOf(resolve(data, state).lists) });
      const everything = resolve(data, state).items.filter((item) => item.list === target);
      const present = new Set(everything.filter((item) => !item.deleted).map((item) => item.text.toLowerCase()));
      let own = Object.values(state.items).filter((record) => record.own && !record.del).length;
      let pos = endOf(everything);
      const added = [];
      let repeatedCount = 0;
      let left = 0;
      for (const entry of entries) {
        const text = clean(entry.text);
        if (!text) continue;
        if (present.has(text.toLowerCase())) { repeatedCount += 1; continue; }
        if (own >= MAX_OWN_ITEMS || full()) { left += 1; continue; }
        const id = makeId('c');
        patch('items', id, { own: true, list: target, text, pos });
        if (entry.done) state.done.add(id);
        present.add(text.toLowerCase());
        added.push(id);
        own += 1;
        pos += STEP;
      }
      if (added.length || created) save();
      return { list: target, added, repeated: repeatedCount, left, created };
    },
    /**
     * The list becomes exactly what comes in: same things in that order, ticks as they arrive, the rest deleted (recoverable).
     * Returns { list, count, removed, before } for `restore`, or { error: 'missing' | 'empty' | 'full' } with nothing changed.
     */
    replaceList(listId, entries) {
      refresh();
      if (!groups().some((list) => list.id === listId)) return { error: 'missing' };
      const wanted = new Map();
      for (const entry of entries) {
        const text = clean(entry.text);
        if (text && !wanted.has(text.toLowerCase())) wanted.set(text.toLowerCase(), { text, done: Boolean(entry.done) });
      }
      if (!wanted.size) return { error: 'empty' };
      const previous = serializeChecklist(state);
      const everything = resolve(data, state).items.filter((item) => item.list === listId);
      const before = new Map();
      const keep = (id) => before.set(id, { record: state.items[id] ? { ...state.items[id] } : null, done: state.done.has(id) });
      const used = new Set();
      let pos = STEP;
      for (const [lower, { text, done }] of wanted) {
        const match = everything.find((item) => !used.has(item.id) && !item.deleted && same(item.text, lower)) ?? everything.find((item) => !used.has(item.id) && same(item.text, lower));
        const id = match?.id ?? makeId('c');
        keep(id);
        used.add(id);
        const seed = seedItem(id);
        patch('items', id, match ? { text: seed && seed.text === text ? undefined : text, pos, del: undefined } : { own: true, list: listId, text, pos });
        if (done) state.done.add(id); else state.done.delete(id);
        pos += STEP;
      }
      const gone = everything.filter((item) => !item.deleted && !used.has(item.id));
      for (const { id } of gone) {
        keep(id);
        patch('items', id, { del: true });
        state.done.delete(id);
      }
      const own = Object.values(state.items).filter((record) => record.own && !record.del).length;
      if (own > MAX_OWN_ITEMS || serializeChecklist(state).length >= MAX_CHARS) {
        state = parseChecklist(previous);
        return { error: 'full' };
      }
      forgetOldDeleted('items');
      save();
      return { list: listId, count: wanted.size, removed: gone.length, before };
    },
    /** Takes back a replaceList: only the things it touched go back to how they were. */
    restore({ before }) {
      refresh();
      for (const [id, { record, done }] of before) {
        if (record) state.items[id] = { ...record }; else delete state.items[id];
        if (done) state.done.add(id); else state.done.delete(id);
      }
      save();
    },
    /** Takes back an addMany: those things (and the list it created, if nothing else is in it) leave without a trace. */
    discard({ list, added, created }) {
      refresh();
      added.forEach((id) => { delete state.items[id]; state.done.delete(id); });
      if (created && !Object.values(state.items).some((record) => record.list === list)) delete state.lists[list];
      save();
    },
    /** New text and/or list for any item. Returns 'ok', 'empty', 'duplicate' or 'missing'. */
    edit(id, { text, list } = {}) {
      refresh();
      const item = findItem(id);
      if (!item || item.deleted) return 'missing';
      const value = text === undefined ? item.text : clean(text);
      const target = list ?? item.list;
      if (!value) return 'empty';
      if (!groups().some((entry) => entry.id === target)) return 'missing';
      if (repeated(value, target, id)) return 'duplicate';
      if (value === item.text && target === item.list) return 'ok';
      const seed = seedItem(id);
      const fields = { text: seed && seed.text === value ? undefined : value };
      if (target !== item.list) {
        // Back in its own list an app item takes its original place; anywhere else it goes to the end.
        const home = seed && seed.group === target;
        fields.list = home ? undefined : target;
        fields.pos = home ? undefined : endOf(resolve(data, state).items.filter((entry) => entry.list === target));
      }
      patch('items', id, fields);
      save();
      return 'ok';
    },
    move(id, toIndex) {
      refresh();
      const item = findItem(id);
      const list = groups().find((entry) => entry.id === item?.list);
      if (!list || !reorder('items', list.items, id, toIndex)) return false;
      save();
      return true;
    },
    /** Deletes an item (it can be recovered; its tick is kept). */
    remove(id) {
      refresh();
      if (!findItem(id)) return false;
      patch('items', id, { del: true });
      forgetOldDeleted('items');
      save();
      return true;
    },
    recover(id) { refresh(); if (!state.items[id]?.del) return false; patch('items', id, { del: undefined }); save(); return true; },
    /** An app item back to its original text, list and place. */
    revert(id) {
      refresh();
      if (!seedItem(id)) return false;
      delete state.items[id];
      save();
      return true;
    },
    addList(name) {
      refresh();
      const value = clean(name, MAX_NAME);
      if (!value) return { error: 'empty' };
      if (repeatedList(value)) return { error: 'duplicate' };
      if (full() || groups().length >= MAX_LISTS) return { error: 'full' };
      const id = makeId('l');
      patch('lists', id, { own: true, name: value, pos: endOf(resolve(data, state).lists) });
      save();
      return { id, label: value };
    },
    renameList(id, name) {
      refresh();
      const value = clean(name, MAX_NAME);
      if (!groups().some((list) => list.id === id)) return 'missing';
      if (!value) return 'empty';
      if (repeatedList(value, id)) return 'duplicate';
      patch('lists', id, { name: seedList(id)?.label === value ? undefined : value });
      save();
      return 'ok';
    },
    moveList(id, toIndex) {
      refresh();
      if (!reorder('lists', groups(), id, toIndex)) return false;
      save();
      return true;
    },
    removeList(id) {
      refresh();
      if (!groups().some((list) => list.id === id)) return false;
      patch('lists', id, { del: true });
      forgetOldDeleted('lists');
      save();
      return true;
    },
    recoverList(id) { refresh(); if (!state.lists[id]?.del) return false; patch('lists', id, { del: undefined }); save(); return true; },
    /** An app list back to its name, place and original items. The user's own items and the ticks stay. */
    revertList(id) {
      refresh();
      if (!seedList(id)) return false;
      delete state.lists[id];
      data.items.filter((item) => item.group === id).forEach((item) => { delete state.items[item.id]; });
      save();
      return true;
    },
    /** Every app list and item as shipped. Own lists, own items and ticks stay. */
    restoreAll() {
      refresh();
      data.groups.forEach(({ id }) => { delete state.lists[id]; });
      data.items.forEach(({ id }) => { delete state.items[id]; });
      save();
    },
    uncheckAll() { refresh(); state.done = new Set(); save(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };
}
