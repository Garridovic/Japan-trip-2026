// "Visited" marks for places of interest. They belong to the device (localStorage), per city, and never leave it.
// Shape in storage: { "kyoto": ["fushimi", "nishiki"], "osaka": [...] }.
import { userStorage } from './user-data.js';
export const VISITED_KEY = 'visited-v1';

/** Hotels are where you sleep, not something to tick off. */
export const isVisitable = (point) => point.type !== 'hotel';

export function parseVisited(raw) {
  const data = new Map();
  try {
    const parsed = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [cityId, ids] of Object.entries(parsed)) {
        if (Array.isArray(ids)) data.set(cityId, new Set(ids.filter((id) => typeof id === 'string')));
      }
    }
  } catch { /* corrupt or missing: start empty */ }
  return data;
}

export function serializeVisited(data) {
  return JSON.stringify(Object.fromEntries([...data].filter(([, ids]) => ids.size).map(([cityId, ids]) => [cityId, [...ids].sort()])));
}

/** Done / total over the visitable points of one city. Ids that no longer exist in the data are ignored. */
export function countVisited(store, cityId, points) {
  const visitable = points.filter(isVisitable);
  return { done: visitable.filter((point) => store.has(cityId, point.id)).length, total: visitable.length };
}

export function createVisitedStore(storage, key = VISITED_KEY) {
  let data = new Map();
  let raw;
  // The account sync writes the storage behind this store's back: every read and every change starts from what is stored now.
  const refresh = () => {
    let stored;
    try { stored = storage?.getItem(key) ?? null; } catch { return; }
    if (stored !== raw) { raw = stored; data = parseVisited(stored); }
  };
  refresh();
  const listeners = new Set();
  const persist = () => { try { storage?.setItem(key, serializeVisited(data)); raw = storage?.getItem(key) ?? null; } catch { /* private mode: kept for this visit only */ } };
  const notify = (change) => listeners.forEach((listener) => listener(change));
  return {
    has(cityId, id) { refresh(); return data.get(cityId)?.has(id) ?? false; },
    set(cityId, id, visited) {
      refresh();
      const ids = data.get(cityId) ?? new Set();
      if (ids.has(id) === visited) return;
      if (visited) ids.add(id); else ids.delete(id);
      data.set(cityId, ids);
      persist();
      notify({ cityId, id, visited });
    },
    toggle(cityId, id) { this.set(cityId, id, !this.has(cityId, id)); return this.has(cityId, id); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };
}

let shared = null;
/** One store for the whole page (map, place sheet and counters share it). */
export function visitedStore() {
  if (!shared) {
    shared = createVisitedStore(userStorage()); // through the single user-data layer
  }
  return shared;
}
