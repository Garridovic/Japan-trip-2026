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

/*
 * With no single day filtered every number also carries «día N» under it, so markers collide by the room they really
 * take (badge and label), not by the distance between their centres.
 */
const BADGE = { char: 8.5, pad: 17, min: 28 };
const TAG = { char: 6.2, pad: 11 };

/** Screen box of a marker anchored at `spot`: the badge centred on it and, if any, the label hanging below. */
export function markerBox(spot, label, tag = '') {
  const width = Math.max(BADGE.min, String(label).length * BADGE.char + BADGE.pad, tag ? tag.length * TAG.char + TAG.pad : 0);
  return { left: spot.x - width / 2, right: spot.x + width / 2, top: spot.y - 14, bottom: spot.y + (tag ? 30 : 14) };
}

export const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Joins items until no two markers cover each other; boxOf(group) says the room a group takes. */
export function mergeBoxes(items, boxOf) {
  const groups = items.map((item) => [item]);
  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      if (!overlaps(boxOf(groups[i]), boxOf(groups[j]))) continue;
      groups[i].push(...groups.splice(j, 1)[0]);
      i = -1; // the joined marker is another size: look at every pair again
      break;
    }
  }
  return groups;
}

/** Moves a spot up or down until its box is clear of the fixed ones (booked, highlighted, hotel): the shortest move. */
export function clearOf(spot, boxAt, fixed) {
  const free = (candidate) => !fixed.some((box) => overlaps(boxAt(candidate), box));
  for (let step = 0; step <= 120; step += 4) {
    for (const y of [spot.y + step, spot.y - step]) {
      if (free({ x: spot.x, y })) return { x: spot.x, y };
    }
  }
  return { x: spot.x, y: spot.y };
}

const range = (numbers) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const run = sorted.every((value, index) => !index || value === sorted[index - 1] + 1);
  return run && sorted.length > 1 ? `${sorted[0]}–${sorted.at(-1)}` : sorted.join('·');
};

/** The small label under a merged marker (a day filtered on its own needs none). */
export const groupTag = (info, singleDay) => (!info.day ? (info.label.endsWith('días') ? '' : 'días') : singleDay ? '' : `día ${info.day}`);

/** Text and accessible name of a merged marker: stops of one day show their numbers, several days show the days. */
export function groupInfo(members) {
  const days = [...new Set(members.map((member) => member.day))].sort((a, b) => Number(a) - Number(b));
  // More than three days would make a very wide marker: it says how many instead (the name lists them).
  if (days.length > 1) return { day: null, label: days.length > 3 ? `${days.length} días` : days.join('·'), name: `Paradas de los días ${days.join(', ')}. Toca para acercar` };
  const label = range(members.map((member) => member.number));
  return { day: days[0], label, name: `Paradas ${label.replace('–', ' a ').replaceAll('·', ', ')} del día ${days[0]}. Toca para acercar` };
}
