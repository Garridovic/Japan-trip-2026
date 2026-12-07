// Several places at once for the «+» of the map: pasted links, or a file exported from Google (My Maps KML/KMZ, Takeout
// GeoJSON and CSV, also zipped). Pure logic (no DOM): own-places-ui.js decides between one place and a list.
import { cleanName, findRepeated, nearestCity, parseMapsUrl, readSharedPlace } from './own-places.js';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_LINKS = 30; // the link Worker allows 30 a minute
export const FAR_IMPORT_KM = 100; // further than this from every city of the trip: left unticked
const MAX_ITEMS = 1000;
const MAX_UNZIPPED = 20 * 1024 * 1024;
const MAX_URL = 150; // the account profile is small: a long address is not kept (the map searches by name instead)
const PAUSE_MS = 1100; // between links that needed the open geocoder: one request a second

export const IMPORT_ERRORS = {
  badfile: 'No se ha podido leer el archivo. Sirven KML, KMZ, GeoJSON, CSV o el ZIP de Google Takeout.',
  toobig: 'El archivo es demasiado grande (máximo 5 MB).',
  empty: 'En ese archivo no hay ningún sitio.',
  networklink: 'Ese KML solo apunta al mapa de Google, no trae los sitios. Expórtalo sin «mantener actualizado».',
  noneplaced: (count) => `El archivo trae ${count === 1 ? 'un sitio' : `${count} sitios`}, pero sin posición (pasa con el CSV de Takeout). Añádelos uno a uno con «Compartir → Copiar».`
};

// ---------- common ----------
const shortUrl = (url) => (typeof url === 'string' && /^https?:\/\//.test(url) && url.length <= MAX_URL ? url.replace(/^http:/, 'https:') : null);
const validPosition = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** { name, lat?, lng?, url } → added to places when it has a position, else to unplaced. */
function collect(items) {
  const places = [];
  const unplaced = [];
  for (const item of items.slice(0, MAX_ITEMS)) {
    const fromUrl = item.url ? parseMapsUrl(item.url) : null;
    let { lat, lng } = item;
    if (!validPosition(lat, lng)) ({ lat, lng } = fromUrl ?? {});
    const name = cleanName(item.name) || fromUrl?.name || '';
    if (validPosition(lat, lng)) places.push({ name: name || 'Punto sin nombre', lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), url: shortUrl(item.url) });
    else if (name || item.url) unplaced.push({ name: name || 'Sitio sin nombre', url: /^https:\/\//.test(item.url ?? '') ? item.url : null });
  }
  return { places, unplaced };
}

// ---------- KML ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text) => String(text).replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, cdata, entity) => {
  if (cdata !== undefined) return cdata;
  if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? whole;
  const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

/** Only points: routes and areas drawn on the map are not places. */
export function parseKml(text) {
  const items = [];
  for (const [, body] of text.matchAll(/<(?:\w+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Placemark>/g)) {
    const point = body.match(/<(?:\w+:)?Point\b[\s\S]*?<(?:\w+:)?coordinates>\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/);
    if (!point) continue;
    const name = body.match(/<(?:\w+:)?name>([\s\S]*?)<\/(?:\w+:)?name>/)?.[1] ?? '';
    items.push({ name: unescapeXml(name), lat: Number(point[2]), lng: Number(point[1]) });
  }
  return items;
}

// ---------- GeoJSON (Takeout «Saved Places.json», and any FeatureCollection of points) ----------
export function parseGeoJson(data) {
  const features = Array.isArray(data?.features) ? data.features : [];
  return features.filter((feature) => !feature?.geometry || feature.geometry.type === 'Point').map((feature) => {
    const properties = feature?.properties ?? {};
    const location = properties.location ?? properties.Location ?? {};
    const [lng, lat] = feature?.geometry?.coordinates ?? [];
    return {
      name: properties.name ?? location.name ?? location['Business Name'] ?? properties.Title ?? location.address ?? location.Address ?? '',
      lat: Number(lat ?? NaN),
      lng: Number(lng ?? NaN),
      url: properties.google_maps_url ?? properties['Google Maps URL'] ?? null
    };
  });
}

// ---------- CSV (Takeout «Saved» lists: Title,Note,URL,… in the account's language, usually with no coordinates) ----------
export function csvRows(text, separator = ',') {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) { row.push(cell); cell = ''; } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((cells) => cells.some((value) => value.trim()));
}

const NAME_HEADERS = /^(?:title|t[ií]tulo|titel|titre|titolo|name|nombre)$/i;
const URL_HEADERS = /^(?:url|google maps url|enlace|link)$/i;
const LAT_HEADERS = /^(?:lat|latitude|latitud)$/i;
const LNG_HEADERS = /^(?:lng|lon|long|longitude|longitud)$/i;

/** The header may come after a few lines (a list's description). Null when this is not a list of places. */
export function parseCsv(text) {
  for (const separator of [',', ';', '\t']) {
    const rows = csvRows(text, separator);
    for (let start = 0; start < Math.min(rows.length, 6); start += 1) {
      const header = rows[start].map((value) => value.trim());
      const find = (pattern) => header.findIndex((value) => pattern.test(value));
      const url = find(URL_HEADERS);
      const lat = find(LAT_HEADERS);
      const lng = find(LNG_HEADERS);
      if (header.length < 2 || (url < 0 && (lat < 0 || lng < 0))) continue;
      const name = Math.max(find(NAME_HEADERS), 0);
      const number = (value) => (value?.trim() ? Number(value.trim().replace(',', '.')) : NaN);
      return rows.slice(start + 1)
        .map((cells) => ({ name: cells[name] ?? '', url: cells[url]?.trim() || null, lat: number(cells[lat]), lng: number(cells[lng]) }))
        .filter((item) => item.url || Number.isFinite(item.lat));
    }
  }
  return null;
}

// ---------- ZIP (KMZ and Takeout) ----------
const inflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());

/** [{ name, bytes }] of the wanted entries, read from the central directory. Throws on anything unexpected. */
export async function unzip(bytes, wanted = () => true) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip');
  const files = [];
  let at = view.getUint32(end + 16, true);
  let total = 0;
  for (let i = 0; i < view.getUint16(end + 10, true); i += 1) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const real = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!wanted(name)) continue;
    total += real;
    if (total > MAX_UNZIPPED) throw new Error('too big');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error('unknown compression');
    files.push({ name, bytes: method === 0 ? data : await inflate(data) });
  }
  return files;
}

// ---------- a file ----------
/** The raw items of one text file, recognised by what it holds rather than its name. Null: not a list of places. */
function parseText(text) {
  const start = text.trimStart();
  if (start.startsWith('<')) {
    if (!/<(?:\w+:)?kml\b/.test(text)) return null;
    const items = parseKml(text);
    return { items, networkLink: !items.length && /<NetworkLink\b/.test(text) };
  }
  if (start.startsWith('{')) {
    try {
      const data = JSON.parse(start);
      return Array.isArray(data?.features) ? { items: parseGeoJson(data) } : null;
    } catch { return null; }
  }
  const items = parseCsv(text);
  return items ? { items } : null;
}

/** File bytes → { ok, places, unplaced } or { ok: false, reason, count? }. */
export async function readImportFile(bytes) {
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, reason: 'toobig' };
  let texts;
  try {
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const files = zipped ? await unzip(bytes, (name) => /\.(?:kml|csv|json|geojson)$/i.test(name)) : [{ bytes }];
    texts = files.map((file) => new TextDecoder().decode(file.bytes).replace(/^﻿/, ''));
  } catch { return { ok: false, reason: 'badfile' }; }
  const parsed = texts.map(parseText).filter(Boolean);
  if (!parsed.length) return { ok: false, reason: 'badfile' };
  const { places, unplaced } = collect(parsed.flatMap((file) => file.items));
  if (places.length) return { ok: true, places, unplaced };
  if (unplaced.length) return { ok: false, reason: 'noneplaced', count: unplaced.length };
  return { ok: false, reason: parsed.some((file) => file.networkLink) ? 'networklink' : 'empty' };
}

// ---------- several links ----------
/** Each link goes through the same reading as a single one, in order. */
export async function readSharedPlaces(links, { onProgress = () => {}, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), read = readSharedPlace, stopped = () => false, ...options } = {}) {
  const places = [];
  const unplaced = [];
  const reasons = [];
  const list = links.slice(0, MAX_LINKS);
  for (const [index, link] of list.entries()) {
    if (stopped()) break;
    onProgress(index + 1, list.length);
    const outcome = await read(link.url, options);
    if (outcome.ok) places.push({ ...outcome, name: outcome.name || 'Punto sin nombre' });
    else { unplaced.push({ name: `Enlace ${index + 1}`, url: link.url }); reasons.push(outcome.reason); }
    if ((outcome.approx || outcome.reason === 'noposition') && index < list.length - 1) await wait(PAUSE_MS);
  }
  if (places.length) return { ok: true, places, unplaced, left: links.length - list.length };
  return { ok: false, reason: reasons[0] ?? 'unavailable' };
}

// ---------- what would be saved ----------
/**
 * One row per place: its city and whether it is new, already kept (or twice in the file) or far from the whole trip.
 * Only the new ones start ticked.
 */
export function planImport(places, existing, cities) {
  const seen = [...existing];
  return places.map((place) => {
    const city = nearestCity(place, cities);
    const status = findRepeated(place, seen) ? 'repeated' : city.km > FAR_IMPORT_KM ? 'far' : 'new';
    if (status !== 'repeated') seen.push(place);
    return { place, city, status };
  });
}

/** «3 en Osaka y 2 en Tokio» (the cities with most places first). */
export function countByCity(cities) {
  const counts = new Map();
  for (const name of cities) counts.set(name, (counts.get(name) ?? 0) + 1);
  const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${count} en ${name}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}` : parts[0] ?? '';
}
