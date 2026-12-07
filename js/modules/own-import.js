// What a shared list would save, for the list screen of own-places-ui.js. Pure logic (no DOM).
import { findRepeated, nearestCity } from './own-places.js';

export const FAR_IMPORT_KM = 100; // further than this from every city of the trip: left unticked

/**
 * One row per place: its city and whether it is new, already kept (or twice in the list) or far from the whole trip.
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
