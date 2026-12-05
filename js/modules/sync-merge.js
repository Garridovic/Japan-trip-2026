// Pure three-way merge of the user's synced data (no DOM, no storage). Used by cloud-sync.js.
//   base   : the last version both sides agreed on (empty on the first login, which makes the merge a plain union)
//   local  : what this device has now
//   remote : what the account has now
// Rule: result = (base + added by either side) - removed by either side. Without a base (first login) nothing counts as
// removed, so the merge is a union and nothing is lost.
// Values are the raw strings that user-data.js stores (JSON). Unreadable values are left exactly as they are.

const SEP = '\u0000';

const mergeSets = (base, local, remote) => {
  const result = new Set([...base, ...local, ...remote]);
  // Removed = in the base but gone from a side. A side that merely kept an item cannot bring it back,
  // and an item that only appears on one side (an addition) was never in the base, so it always survives.
  for (const side of [local, remote]) for (const item of base) if (!side.has(item)) result.delete(item);
  return result;
};

const asStrings = (list) => new Set((Array.isArray(list) ? list : []).filter((value) => typeof value === 'string'));
const parse = (raw) => { try { return raw == null ? null : JSON.parse(raw); } catch { return undefined; } };

// ---- visited: { "kyoto": ["id", ...], ... } ----
const flattenVisited = (value) => {
  const out = new Set();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [city, ids] of Object.entries(value)) for (const id of asStrings(ids)) out.add(`${city}${SEP}${id}`);
  }
  return out;
};
const unflattenVisited = (set) => {
  const by = {};
  for (const entry of set) { const [city, id] = entry.split(SEP); (by[city] ??= []).push(id); }
  for (const city of Object.keys(by)) by[city].sort();
  return JSON.stringify(Object.fromEntries(Object.entries(by).sort(([a], [b]) => a.localeCompare(b))));
};

// ---- favourites: ["id", ...] ----
const favouritesValue = (value) => asStrings(value);
const serializeFavourites = (set) => JSON.stringify([...set].sort());

// ---- checklists: { lists: { id: record }, items: { id: record }, done: [ids] } ----
// A record holds only what differs from the app's list (see checklist.js). Each field merges on its own against the base:
// the side that changed it wins; when both did, the record with the newest `t`. A missing record is "no changes".
const records = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function mergeRecords(base, local, remote) {
  const out = {};
  const ids = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  for (const id of [...ids].sort()) {
    const [o, a, b] = [records(base[id]), records(local[id]), records(remote[id])];
    const newer = (Number(b.t) || 0) > (Number(a.t) || 0) ? b : a;
    const record = {};
    for (const field of new Set([...Object.keys(o), ...Object.keys(a), ...Object.keys(b)])) {
      if (field === 't') continue;
      const value = equal(a[field], o[field]) ? b[field] : equal(b[field], o[field]) ? a[field] : newer[field];
      if (value !== undefined) record[field] = value;
    }
    if (!Object.keys(record).length) continue;
    const t = Math.max(Number(a.t) || 0, Number(b.t) || 0);
    out[id] = t ? { ...record, t } : record;
  }
  return out;
}

function mergeChecklist(base, local, remote) {
  const merge = (name) => mergeRecords(records(base?.[name]), records(local?.[name]), records(remote?.[name]));
  const done = mergeSets(asStrings(base?.done), asStrings(local?.done), asStrings(remote?.done));
  return JSON.stringify({ lists: merge('lists'), items: merge('items'), done: [...done].sort() });
}

// ---- stamp book: { entries: [{ id, label, place?, date, updatedAt }] } ----
function mergeStamps(baseValue, localValue, remoteValue) {
  const byId = (value) => new Map((Array.isArray(value?.entries) ? value.entries : []).filter((e) => e && typeof e.id === 'string').map((e) => [e.id, e]));
  const [base, local, remote] = [byId(baseValue), byId(localValue), byId(remoteValue)];
  const ids = mergeSets(new Set(base.keys()), new Set(local.keys()), new Set(remote.keys()));
  const entries = [...ids].map((id) => {
    const a = local.get(id);
    const b = remote.get(id);
    return a && b ? ((Number(b.updatedAt) || 0) > (Number(a.updatedAt) || 0) ? b : a) : (a ?? b ?? base.get(id));
  }).sort((x, y) => x.id.localeCompare(y.id));
  return JSON.stringify({ entries });
}

const mergePlaces = (b, l, r) => unflattenVisited(mergeSets(flattenVisited(b), flattenVisited(l), flattenVisited(r)));

const CODECS = {
  'visited-v1': { merge: mergePlaces },
  'highlights-v1': { merge: mergePlaces }, // same shape: places per city
  'japan-trip:phrase-favorites': { merge: (b, l, r) => serializeFavourites(mergeSets(favouritesValue(b), favouritesValue(l), favouritesValue(r))) },
  'japan-trip:dish-favorites': { merge: (b, l, r) => serializeFavourites(mergeSets(favouritesValue(b), favouritesValue(l), favouritesValue(r))) },
  'japan-trip:dish-tried': { merge: (b, l, r) => serializeFavourites(mergeSets(favouritesValue(b), favouritesValue(l), favouritesValue(r))) },
  'checklists-v2': { merge: mergeChecklist },
  'stamps-v1': { merge: mergeStamps },
  'own-places-v1': { merge: mergeStamps } // same shape: entries with id and updatedAt
};

/** Merges one key. Returns the raw string to store, or `undefined` to leave the key out. */
export function mergeValue(key, baseRaw, localRaw, remoteRaw) {
  if (localRaw == null && remoteRaw == null) return baseRaw ?? undefined;
  if (localRaw === remoteRaw) return localRaw;
  const codec = CODECS[key];
  const [base, local, remote] = [parse(baseRaw), parse(localRaw), parse(remoteRaw)];
  // Unknown key or unreadable data: never invent anything. Keep the side that is readable (local first).
  if (!codec || local === undefined || remote === undefined || base === undefined) return localRaw ?? remoteRaw;
  return codec.merge(base ?? {}, local ?? {}, remote ?? {});
}

/** Merges two data objects { key: rawString } with a base. Only keys in `keys` are touched. */
export function mergeData(keys, base = {}, local = {}, remote = {}) {
  const merged = {};
  for (const key of keys) {
    const value = mergeValue(key, base[key], local[key], remote[key]);
    if (typeof value === 'string') merged[key] = value;
  }
  return merged;
}

const sortKeys = (value) => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
};

/** One spelling per content: merging a value with itself puts its sets in order, then object keys are sorted. */
function canonical(key, raw) {
  const value = parse(raw);
  if (value === undefined || value === null) return raw;
  const codec = CODECS[key];
  const ordered = codec ? JSON.parse(codec.merge(value, value, value)) : value;
  return JSON.stringify(sortKeys(ordered));
}

/**
 * Same content however it is written. The stores and the merge order ids and fields differently, and taking that for a
 * change told the user that something had come from the account after every action of their own.
 */
export function sameData(keys, a = {}, b = {}) {
  return keys.every((key) => a[key] === b[key] || canonical(key, a[key]) === canonical(key, b[key]));
}
