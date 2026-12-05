// Map addresses and the plan of «Guardar mapa». Only «Fácil de leer» (OpenFreeMap) is saved: its terms allow offline
// downloads of up to 3,000 tiles and 50 MB each, started by the person (https://openfreemap.org/tos/). OpenStreetMap's
// own tile servers («Clásico») forbid saving them in advance, so they are only cached as you look at them.
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const PHOTO_URL = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg';
export const RELIEF_URL = 'https://cyberjapandata.gsi.go.jp/xyz/hillshademap/{z}/{x}/{y}.png';
export const VECTOR_HOST = 'tiles.openfreemap.org';
export const STYLE_URL = `https://${VECTOR_HOST}/styles/bright`;
export const TILEJSON_URL = `https://${VECTOR_HOST}/planet`;
export const MAX_SAVED_TILES = 250;

export const tileX = (lng, zoom) => Math.floor(((lng + 180) / 360) * 2 ** zoom);
export function tileY(lat, zoom) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom);
}

/** The name a saved tile is stored under (see cacheKey in vector-store.js). */
export const tileUrl = (z, x, y) => `${TILEJSON_URL}/${z}/${x}/${y}.pbf`;

/** Tiles covering a lat/lng box at one zoom level. */
export function tilesForBox({ north, south, west, east }, zoom) {
  const tiles = [];
  for (let x = tileX(west, zoom); x <= tileX(east, zoom); x++) {
    for (let y = tileY(north, zoom); y <= tileY(south, zoom); y++) tiles.push({ z: zoom, x, y });
  }
  return tiles;
}

export function boxAround([lat, lng], km) {
  const dLat = km / 111;
  const dLng = km / (111 * Math.cos((lat * Math.PI) / 180));
  return { north: lat + dLat, south: lat - dLat, west: lng - dLng, east: lng + dLng };
}

export function boxOfPoints(points, paddingKm = 1) {
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const middleLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLat = paddingKm / 111;
  const dLng = paddingKm / (111 * Math.cos((middleLat * Math.PI) / 180));
  return { north: Math.max(...lats) + dLat, south: Math.min(...lats) - dLat, west: Math.min(...lngs) - dLng, east: Math.max(...lngs) + dLng };
}

export const AVERAGE_TILE_BYTES = 160 * 1024;
export const MIN_ZOOM = 10;
export const STREET_ZOOM = 14; // the most detailed level these tiles have; closer zooms are drawn from it

/**
 * The tiles worth keeping for a city. The vector map asks for one level less than Leaflet's zoom, and the city opens at
 * Leaflet 11–12: levels 10–13 cover the whole area of the points, and level 14 (street names at any closer zoom) is
 * kept around every point and around the centre. Capped: the most detailed tiles are dropped first.
 */
export function planCityTiles({ center, points }) {
  const area = points.length ? boxOfPoints(points, 1) : boxAround(center, 4);
  const overview = [10, 11, 12, 13].flatMap((zoom) => tilesForBox(area, zoom));
  const centre = tilesForBox(boxAround(center, 1.2), STREET_ZOOM);
  const streets = points.flatMap((point) => tilesForBox(boxAround([point.lat, point.lng], 0.5), STREET_ZOOM));
  const unique = new Map();
  for (const tile of [overview, centre, streets].flat()) unique.set(`${tile.z}/${tile.x}/${tile.y}`, tile);
  return [...unique.values()].sort((a, b) => a.z - b.z).slice(0, MAX_SAVED_TILES);
}

// Space each city takes once saved, measured against OpenFreeMap (MB, December 2026); others are estimated from the tiles.
export const CITY_MEGABYTES = { kyoto: 20, tokyo: 24, osaka: 12, nara: 3, hakone: 1 };
export const estimateMegabytes = (count) => Math.max(1, Math.round((count * AVERAGE_TILE_BYTES) / 1024 / 1024));

/**
 * Text and button for the "Guardar mapa" control.
 * state: { kind: 'none' | 'saving' | 'partial' | 'complete' | 'error', total, saved?, done?, failed? }
 */
export function describeSaveState(state, { online = true, city = 'la ciudad', megabytes } = {}) {
  const mb = megabytes ?? estimateMegabytes(state.total);
  const percent = (saved) => Math.floor((100 * saved) / Math.max(1, state.total)); // people understand «80 %», not «teselas»
  switch (state.kind) {
    case 'saving': return { text: `Guardando el mapa… ${state.done}/${state.total}`, button: 'Guardando…', disabled: true, tone: 'busy' };
    case 'complete': return {
      text: `✓ Mapa de ${city} guardado (≈ ${mb} MB): sin conexión se ve con «Fácil de leer». Fuera de las zonas del viaje, con menos detalle o en blanco.`,
      button: '✓ Mapa guardado · comprobar', disabled: !online, tone: 'ok'
    };
    case 'partial': return {
      text: online ? `Mapa guardado al ${percent(state.saved)} %. Pulsa «Completar mapa» para terminar.` : `Mapa guardado al ${percent(state.saved)} %. Con conexión podrás completarlo.`,
      button: '↻ Completar mapa', disabled: !online, tone: 'partial'
    };
    case 'error': return {
      text: `No se pudo guardar todo el mapa (${percent(state.saved)} % guardado). Comprueba la conexión y vuelve a pulsar.`,
      button: '↻ Completar mapa', disabled: !online, tone: 'error'
    };
    default: return {
      text: online ? `Mapa sin guardar. Guárdalo (≈ ${mb} MB) para ver ${city} sin conexión.` : 'Sin conexión: el mapa se podrá guardar cuando vuelvas a tener internet.',
      button: `⬇ Guardar mapa (≈ ${mb} MB)`, disabled: !online, tone: 'none'
    };
  }
}
