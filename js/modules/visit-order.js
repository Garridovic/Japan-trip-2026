// Visit order on the map («Orden de visita»): which places are fixed stops of a day and in what order.
// The data is `mapOrder` in each day of itinerary.json: a list of runs of place ids. A new run starts after the free
// afternoon, and the line on the map never joins two runs. Afternoon options and «si hay tiempo» are not listed.
// Pure (no DOM, no Leaflet) so the rules can be tested on their own.

export const ORDER_KEY = 'map-visit-order'; // 'off' when the traveller switches the numbers off (they are on by default)
export const MERGE_DISTANCE = 30; // px: two numbers closer than this would hide each other
export const SPLIT_ZOOM = 17; // from here on every number is drawn on its own

/** Map id → { day, number } and Map day → runs of ids, from the itinerary days. */
export function visitOrder(days = []) {
  const stops = new Map();
  const runs = new Map();
  for (const day of days) {
    if (!day.mapOrder?.length) continue;
    runs.set(day.key, day.mapOrder);
    day.mapOrder.flat().forEach((id, index) => stops.set(id, { day: day.key, number: index + 1 }));
  }
  return { stops, runs };
}

/** Groups items ({x, y}) whose first member is closer than `distance`; every item ends up in exactly one group. */
export function mergeClose(items, distance = MERGE_DISTANCE) {
  const groups = [];
  for (const item of items) {
    const group = groups.find(([first]) => Math.hypot(first.x - item.x, first.y - item.y) < distance);
    if (group) group.push(item); else groups.push([item]);
  }
  return groups;
}

/** Moves a merged marker ({x, y}) off the markers that never merge (booked, highlighted), so it stays tappable. */
export function stepAside(spot, obstacles, distance = MERGE_DISTANCE) {
  let { x, y } = spot;
  for (const obstacle of obstacles) {
    const gap = Math.hypot(x - obstacle.x, y - obstacle.y);
    if (gap >= distance) continue;
    const [dx, dy] = gap ? [(x - obstacle.x) / gap, (y - obstacle.y) / gap] : [0, 1];
    x = obstacle.x + dx * distance;
    y = obstacle.y + dy * distance;
  }
  return { x, y };
}

const range = (numbers) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const run = sorted.every((value, index) => !index || value === sorted[index - 1] + 1);
  return run && sorted.length > 1 ? `${sorted[0]}–${sorted.at(-1)}` : sorted.join('·');
};

/** Text and accessible name of a merged marker: stops of one day show their numbers, several days show the days. */
export function groupInfo(members) {
  const days = [...new Set(members.map((member) => member.day))].sort((a, b) => Number(a) - Number(b));
  if (days.length > 1) return { day: null, label: days.join('·'), name: `Paradas de los días ${days.join(', ')}. Toca para acercar` };
  const label = range(members.map((member) => member.number));
  return { day: days[0], label, name: `Paradas ${label.replace('–', ' a ').replaceAll('·', ', ')} del día ${days[0]}. Toca para acercar` };
}
