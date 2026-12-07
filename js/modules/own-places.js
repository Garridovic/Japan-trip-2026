// The traveller's own places, added from a Google Maps «Compartir» link. They belong to no day: only the map shows them.
// Stored as { entries: [{ id, city, name, lat, lng, url?, createdAt, updatedAt }] } and synced with the account
// (sync-merge.js merges them one by one, like the stamps). Pure logic and the link Worker call (no DOM).
import { userStorage } from './user-data.js';
import { distanceKm } from './geo.js';

export const OWN_KEY = 'own-places-v1';
export const OWN_PREFIX = 'mio-'; // never collides with a guide id, and lets the progress counters leave these out
export const MAX_PLACES = 100; // the account profile is small: see cloud-sync.js
export const MAX_NAME = 80;
export const LINK_API = 'https://japon-mapa.garridovic.workers.dev/enlace';
export const TIMEOUT_MS = 12000;
export const POSTCODE_API = 'https://zipcloud.ibsnet.co.jp/api/search'; // Japan Post data: postcode → prefecture, city, town
export const ADDRESS_API = 'https://msearch.gsi.go.jp/address-search/AddressSearch'; // GSI (Japan's mapping agency): address → building
export const GEOCODE_API = 'https://nominatim.openstreetmap.org/search'; // only on the user's own action, one request a second
export const MAX_ADDRESS = 200;
const GEOCODE_PAUSE_MS = 1100;
const NEAR_POSTCODE_KM = 1.5;
const SAME_PLACE_KM = 0.03;

export const isOwnId = (id) => String(id).startsWith(OWN_PREFIX);
export const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();

// ---------- what was pasted ----------
const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;

export const isShortLink = (url) => (url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9_-]{4,40}\/?$/.test(url.pathname))
  || (url.hostname === 'goo.gl' && /^\/maps\/[A-Za-z0-9_-]{4,40}\/?$/.test(url.pathname));
const isLongLink = (url) => GOOGLE_HOST.test(url.hostname) && (url.hostname.startsWith('maps.') || url.pathname.startsWith('/maps'));

/**
 * Every Google Maps link inside whatever was pasted (whole messages are fine): [{ url, short }], without repeats.
 * A one-line field drops the line breaks of a pasted list, so a new «http» also starts a new link.
 */
export function findMapsLinks(text) {
  const links = new Map();
  for (const [candidate] of String(text ?? '').slice(0, 20000).matchAll(/https?:\/\/(?:(?!https?:\/\/)[^\s<>"«»])+/g)) {
    let url;
    try { url = new URL(candidate); } catch { continue; }
    url.protocol = 'https:';
    const short = isShortLink(url);
    if (short || isLongLink(url)) links.set(url.href.split('?g_st=')[0], { url: url.href, short });
  }
  return [...links.values()];
}
/** The first one, or null. */
export const findMapsLink = (text) => findMapsLinks(text)[0] ?? null;

/** The address of a shared list (several places), which cannot be read: only a place's own page can. */
export const isListLink = (href) => /\/maps\/placelists\/|!11m\d+!2s[A-Za-z0-9_-]{10,}/.test(String(href));

const decode = (text) => { const spaced = text.replace(/\+/g, ' '); try { return decodeURIComponent(spaced); } catch { return spaced; } };
const PAIR = /^\s*(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)\s*$/;
const position = (lat, lng) => (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } : { lat: null, lng: null });

/**
 * Name and position carried by a long Google Maps address. The position is the place's own (!3d…!4d, or a dropped pin);
 * the «@lat,lng» of the address is only where the camera looks, hundreds of metres off, so it is never used.
 */
export function parseMapsUrl(href) {
  let url;
  try { url = new URL(href); } catch { return { name: '', lat: null, lng: null }; }
  const place = url.pathname.match(/\/maps\/place\/([^/@]+)/)?.[1];
  const query = url.searchParams.get('q') ?? url.searchParams.get('query') ?? '';
  let name = place ? decode(place) : PAIR.test(query) ? '' : query.split(',')[0];
  if (/^-?\d+(?:\.\d+)?°|^-?\d+\.\d+\s*,/.test(name)) name = ''; // a dropped pin is «named» after its coordinates
  const pins = [...url.href.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  const pair = pins.at(-1)
    ?? decode(url.pathname.match(/\/maps\/search\/([^/@]+)/)?.[1] ?? '').match(PAIR)
    ?? query.match(PAIR)
    ?? (url.searchParams.get('ll') ?? '').match(PAIR);
  const address = PAIR.test(query) ? '' : query.replace(/\s+/g, ' ').trim().slice(0, MAX_ADDRESS); // «Name, street, city»
  return { name: cleanName(name), ...(pair ? position(Number(pair[1]), Number(pair[2])) : { lat: null, lng: null }), ...(address ? { address } : {}) };
}

/** Follows a short link through our Worker (the browser cannot: Google sends no CORS header). Only the link leaves the phone. */
export async function expandLink(shortUrl, { fetchFn = (...args) => fetch(...args), online = () => navigator.onLine !== false, timeoutMs = TIMEOUT_MS } = {}) {
  if (!online()) return { ok: false, reason: 'offline' };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetchFn(`${LINK_API}?u=${encodeURIComponent(shortUrl)}`, { signal: abort.signal });
    if (response.status === 404 || response.status === 400) return { ok: false, reason: 'notfound' };
    if (!response.ok) return { ok: false, reason: 'unavailable' };
    const body = await response.json();
    const url = body?.url;
    if (typeof body?.url !== 'string') return { ok: false, reason: 'unavailable' };
    return { ok: true, url: body.url };
  } catch { return { ok: false, reason: online() ? 'unavailable' : 'offline' }; } finally { clearTimeout(timer); }
}

export const LINK_ERRORS = {
  nolink: 'Ahí no hay un enlace de Google Maps. En Google Maps toca «Compartir» y «Copiar».',
  offline: 'Sin conexión. Los enlaces de Google Maps necesitan internet para leerse.',
  notfound: 'Google Maps no reconoce ese enlace. Vuelve a copiarlo.',
  unavailable: 'No se ha podido leer el enlace. Inténtalo dentro de un momento.',
  noposition: 'No se ha podido situar ese sitio. Comparte la ficha del lugar, no una búsqueda.',
  sharedlist: 'Ese enlace es de una lista compartida y todavía no se puede leer. Sube un archivo o pega los enlaces de cada sitio.'
};

const WIDE = (text) => String(text).replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/[−‐－ー]/g, '-');
const KANJI_DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const kanjiNumber = (n) => (n < 10 ? KANJI_DIGITS[n] : n < 20 ? `十${n % 10 ? KANJI_DIGITS[n % 10] : ''}` : `${KANJI_DIGITS[Math.floor(n / 10)]}十${n % 10 ? KANJI_DIGITS[n % 10] : ''}`);
const fullWidth = (text) => String(text).replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));

/**
 * The block numbers of a Japanese address as Google writes it in English («4 Chome-12-15 Ginza», «1-chōme-4-15»), or in
 * Japanese («銀座4丁目12-15»): { chome, rest: ['12', '15'] }, or null.
 */
export function blockNumbers(address) {
  const text = WIDE(address).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const english = text.match(/\b(\d{1,2})[ -]?chome-(\d{1,4})(?:-(\d{1,4}))?/i);
  if (english) return { chome: english[1], rest: [english[2], english[3]].filter(Boolean) };
  const japanese = text.match(/(\d{1,2})丁目\s*(\d{1,4})(?:[-番]\s*(\d{1,4}))?/);
  return japanese ? { chome: japanese[1], rest: [japanese[2], japanese[3]].filter(Boolean) } : null;
}

/**
 * Exact position from the address the link carries (links shared from the iPhone app bring no coordinates). Official open data:
 * the postcode gives the town in Japanese (Japan Post), and GSI places «town + chōme-block-number» on the building, about 10 m off.
 * Only accepted when GSI found that very block; otherwise null and the caller falls back to an approximate pin.
 */
export async function addressPosition(address, { fetchFn = (...args) => fetch(...args), timeoutMs = TIMEOUT_MS } = {}) {
  const postcode = WIDE(address).match(/\b(\d{3})-(\d{4})\b/);
  const numbers = blockNumbers(address);
  if (!postcode || !numbers) return null;
  const json = async (url) => {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? response.json() : null;
  };
  try {
    const town = (await json(`${POSTCODE_API}?zipcode=${postcode[1]}${postcode[2]}`))?.results?.[0];
    if (!town?.address1) return null;
    const area = `${town.address1}${town.address2 ?? ''}${(town.address3 ?? '').replace(/（.*$/, '')}`;
    const query = `${area}${numbers.chome}-${numbers.rest.join('-')}`;
    const found = await json(`${ADDRESS_API}?${new URLSearchParams({ q: query })}`);
    const block = `${kanjiNumber(Number(numbers.chome))}丁目${fullWidth(numbers.rest[0])}番`;
    const hit = (Array.isArray(found) ? found : []).find((item) => String(item?.properties?.title ?? '').includes(block));
    const [lng, lat] = hit?.geometry?.coordinates ?? [];
    return Number.isFinite(lat) && Number.isFinite(lng) ? position(lat, lng) : null;
  } catch { return null; }
}

/**
 * Fallback when the exact position cannot be read: open data places the pin from what the link says. First the name, trusted
 * only if it falls near the postcode (or is the only answer when there is none), else the postcode itself.
 */
export async function approximatePosition({ name, address }, { fetchFn = (...args) => fetch(...args), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), timeoutMs = TIMEOUT_MS } = {}) {
  const search = async (q) => {
    try {
      const response = await fetchFn(`${GEOCODE_API}?${new URLSearchParams({ q, format: 'jsonv2', limit: '3', countrycodes: 'jp' })}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return [];
      return (await response.json()).map((item) => position(Number(item.lat), Number(item.lon))).filter((item) => item.lat !== null);
    } catch { return []; }
  };
  const postcode = String(address ?? '').match(/\b\d{3}-\d{4}\b/)?.[0];
  const area = postcode ? (await search(`${postcode}, Japan`))[0] : null;
  if (postcode && name) await wait(GEOCODE_PAUSE_MS);
  const named = name ? await search(name) : [];
  if (area) return named.find((item) => distanceKm(item, area) <= NEAR_POSTCODE_KM) ?? area;
  return named.length === 1 ? named[0] : null;
}

/** Pasted text → { ok, name, lat, lng, url, approx?, address? } with the place, or { ok: false, reason }. */
export async function readSharedPlace(text, options = {}) {
  const link = findMapsLink(text);
  if (!link) return { ok: false, reason: 'nolink' };
  let long = link.url;
  if (link.short) {
    const expanded = await expandLink(link.url, options);
    if (!expanded.ok) return expanded;
    long = expanded.url;
  }
  if (isListLink(long)) return { ok: false, reason: 'sharedlist' };
  const place = parseMapsUrl(long);
  const online = options.online?.() ?? navigator.onLine !== false;
  if (place.lat === null && place.address && online) {
    const exact = await addressPosition(place.address, options.geocode);
    if (exact) Object.assign(place, exact);
  }
  let approx = false;
  if (place.lat === null) {
    const near = place.address && online ? await approximatePosition(place, options.geocode) : null;
    if (!near) return { ok: false, reason: 'noposition' };
    Object.assign(place, near);
    approx = true;
  }
  // Some share texts carry the name on the line above the link.
  const before = cleanName(String(text).split(/https?:\/\//)[0]);
  return { ok: true, name: place.name || before, lat: place.lat, lng: place.lng, url: link.short ? link.url : null, ...(approx ? { approx, address: place.address } : {}) };
}

/** The city of the trip nearest to a place: { id, name, km }. cities = [{ id, name, center: [lat, lng] }]. */
export function nearestCity(place, cities) {
  return cities
    .map(({ id, name, center }) => ({ id, name, km: distanceKm(place, { lat: center[0], lng: center[1] }) }))
    .sort((a, b) => a.km - b.km)[0] ?? null;
}

/** A point of `points` that is the same spot as `place`, or null. */
export const samePlace = (place, points) => points.find((point) => distanceKm(place, point) <= SAME_PLACE_KM) ?? null;

const bare = (url) => String(url ?? '').split('?')[0];
/** The place already kept: the same link, or the same name at the same spot (approximate pins of two places can coincide). */
export const findRepeated = (place, entries) => entries.find((entry) => (place.url && bare(entry.url) === bare(place.url))
  || (cleanName(entry.name).toLowerCase() === cleanName(place.name).toLowerCase() && distanceKm(entry, place) <= SAME_PLACE_KM)) ?? null;

/** The shape the map works with. */
export const toPoint = (entry) => ({
  id: entry.id, name: entry.name, lat: entry.lat, lng: entry.lng, mapsUrl: entry.url ?? undefined,
  own: true, type: 'own', day: '', query: entry.name,
  // An approximate pin never guides anyone: directions go to the name and address the link carried.
  ...(entry.approx ? { approx: true, address: entry.address, desc: 'Tu punto · posición aproximada' } : { desc: 'Tu punto' })
});

// ---------- the store ----------
const valid = (entry) => entry && typeof entry.id === 'string' && isOwnId(entry.id) && typeof entry.city === 'string'
  && typeof entry.name === 'string' && Number.isFinite(entry.lat) && Number.isFinite(entry.lng);

export function parseOwn(raw) {
  try {
    const entries = JSON.parse(raw ?? '{}')?.entries;
    return Array.isArray(entries) ? entries.filter(valid) : [];
  } catch { return []; }
}

/** Reads the storage on every call, so what arrives from the account is seen without reloading the store. */
export function createOwnStore(storage, { key = OWN_KEY, now = () => Date.now(), random = () => Math.random() } = {}) {
  const listeners = new Set();
  const all = () => { try { return parseOwn(storage?.getItem(key)); } catch { return []; } };
  const save = (entries, change) => {
    try { storage?.setItem(key, JSON.stringify({ entries })); } catch { /* private mode */ }
    listeners.forEach((listener) => listener(change));
  };
  return {
    all,
    forCity: (cityId) => all().filter((entry) => entry.city === cityId).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)),
    add({ city, name, lat, lng, url = null, approx = false, address = '' }) {
      const entries = all();
      const duplicate = findRepeated({ name, lat, lng, url }, entries);
      if (duplicate) return { ok: false, reason: 'duplicate', entry: duplicate };
      if (entries.length >= MAX_PLACES) return { ok: false, reason: 'full' };
      const time = now();
      const entry = { id: `${OWN_PREFIX}${time.toString(36)}-${Math.floor(random() * 36 ** 4).toString(36)}`, city, name: cleanName(name), lat, lng, ...(url ? { url } : {}), ...(approx ? { approx: true, address: String(address).slice(0, MAX_ADDRESS) } : {}), createdAt: time, updatedAt: time };
      if (!entry.name || !valid(entry)) return { ok: false, reason: 'invalid' };
      save([...entries, entry], { id: entry.id, type: 'add' });
      return { ok: true, entry };
    },
    rename(id, name) {
      const clean = cleanName(name);
      const entries = all();
      if (!clean || !entries.some((entry) => entry.id === id && entry.name !== clean)) return false;
      save(entries.map((entry) => (entry.id === id ? { ...entry, name: clean, updatedAt: now() } : entry)), { id, type: 'rename' });
      return true;
    },
    remove(id) {
      const entries = all();
      const gone = entries.find((entry) => entry.id === id);
      if (gone) save(entries.filter((entry) => entry.id !== id), { id, type: 'remove' });
      return gone ?? null;
    },
    restore(entry) {
      const entries = all();
      if (!valid(entry) || entries.some((other) => other.id === entry.id)) return;
      save([...entries, { ...entry, updatedAt: now() }], { id: entry.id, type: 'add' });
    },
    /** Several at once, saved (and announced) a single time. Repeated ones and those over the limit are left out. */
    addMany(places) {
      const entries = all();
      const added = [];
      let full = 0;
      const time = now();
      places.forEach(({ city, name, lat, lng, url = null, approx = false, address = '' }, index) => {
        if (findRepeated({ name, lat, lng, url }, entries)) return;
        if (entries.length >= MAX_PLACES) { full += 1; return; }
        const entry = { id: `${OWN_PREFIX}${time.toString(36)}-${index.toString(36)}-${Math.floor(random() * 36 ** 4).toString(36)}`, city, name: cleanName(name), lat, lng, ...(url ? { url } : {}), ...(approx ? { approx: true, address: String(address).slice(0, MAX_ADDRESS) } : {}), createdAt: time + index, updatedAt: time };
        if (!entry.name || !valid(entry)) return;
        entries.push(entry);
        added.push(entry);
      });
      if (added.length) save(entries, { type: 'add' });
      return { added, full };
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };
}

let shared = null;
export function ownStore() {
  if (!shared) shared = createOwnStore(userStorage());
  return shared;
}
