// Where the pieces of the «Fácil de leer» map come from: the phone first, the network second. Two caches:
// the SAVED one («Descargar los mapas», never trimmed) and the SEEN one (what has been looked at, trimmed to MAX_SEEN).
// The page itself does this (not the service worker), so it behaves the same in every browser.
import { VECTOR_HOST, TILEJSON_URL } from './tiles.js';

export const SAVED_CACHE = 'japan-map-saved-v1';
export const SEEN_CACHE = 'japan-map-seen-v1';
export const MAX_SEEN = 300;
const NETWORK_WAIT_MS = 4000;

/**
 * OpenFreeMap puts the date of its weekly build in every tile address. A saved tile must still be found after the next
 * build, so tiles are stored under the address without it.
 */
export const cacheKey = (url) => url.replace(/^(https:\/\/[^/]+\/planet)\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '$1/$2');

/** The style and the tile index change over time: ask the network first. Everything else is used from the phone. */
export const networkFirst = (url) => url === TILEJSON_URL || url.startsWith(`https://${VECTOR_HOST}/styles/`);

export function createVectorStore({ cacheStorage, fetchFn, wait = NETWORK_WAIT_MS }) {
  const open = async (name) => (cacheStorage ? cacheStorage.open(name).catch(() => null) : null);
  async function stored(key) {
    for (const name of [SAVED_CACHE, SEEN_CACHE]) {
      const hit = await (await open(name))?.match(key);
      if (hit) return hit;
    }
    return null;
  }
  async function keep(key, response) {
    try {
      const saved = await open(SAVED_CACHE);
      if (saved && await saved.match(key)) { await saved.put(key, response); return; }
      const seen = await open(SEEN_CACHE);
      if (!seen) return;
      await seen.put(key, response);
      const keys = await seen.keys?.() ?? [];
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_SEEN))) await seen.delete(old);
    } catch { /* storage full: the map still works from the network */ }
  }
  async function fromNetwork(url, key, signal) {
    const response = await fetchFn(url, { mode: 'cors', signal });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    await keep(key, response.clone());
    return response;
  }
  return {
    async get(url, { signal } = {}) {
      const key = cacheKey(url);
      if (!networkFirst(url)) return (await stored(key)) ?? fromNetwork(url, key, signal);
      const copy = await stored(key);
      if (!copy) return fromNetwork(url, key, signal);
      const limit = new AbortController();
      const timer = setTimeout(() => limit.abort(), wait);
      try { return await fromNetwork(url, key, limit.signal); } catch { return copy; } finally { clearTimeout(timer); }
    },
    /** Whether «Descargar los mapas» has stored anything: then the map works without a connection. */
    async hasSaved() {
      const saved = await open(SAVED_CACHE);
      return Boolean((await saved?.keys?.())?.length);
    }
  };
}
