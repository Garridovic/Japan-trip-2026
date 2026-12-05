// «Orden de visita»: the data of every day and the pure rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { visitOrder, mergeClose, groupInfo, stepAside, markerBox, mergeBoxes, clearOf, overlaps, groupTag } from '../js/modules/visit-order.js';

const CITIES = ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara'];
const read = async (city, file) => JSON.parse(await readFile(new URL(`../data/cities/${city}/${file}.json`, import.meta.url), 'utf8'));

test('every stop of mapOrder is a visit of that day and city, listed once', async () => {
  for (const city of CITIES) {
    const places = new Map((await read(city, 'places')).map((place) => [place.id, place]));
    const { days } = await read(city, 'itinerary');
    const all = days.flatMap((day) => (day.mapOrder ?? []).flat());
    assert.equal(new Set(all).size, all.length, `${city}: a place has a single number`);
    for (const day of days) {
      for (const id of (day.mapOrder ?? []).flat()) {
        const place = places.get(id);
        assert.ok(place, `${city} ${day.key}: ${id} is not a place`);
        assert.ok(String(place.day).split(',').includes(day.key), `${city} ${day.key}: ${id} is not of that day`);
        assert.ok(place.type !== 'restaurant' && place.type !== 'hotel', `${city} ${day.key}: ${id}`);
      }
    }
  }
});

test('the order follows the itinerary, not the places file, and leaves optional places out', async () => {
  const runs = async (city, key) => (await read(city, 'itinerary')).days.find((day) => day.key === key).mapOrder;
  assert.deepEqual(await runs('tokyo', '9'), [['pokepark', 'yanaka', 'scai', 'daienji', 'nezu', 'yanakaginza', 'ameyoko', 'akihabara']]);
  assert.deepEqual(await runs('kyoto', '12'), [['fushimi', 'kiyomizu', 'sannenzaka'], ['kodaiji']]);
  assert.deepEqual(await runs('kyoto', '13'), [['bamboo', 'tenryuji', 'togetsu'], ['toji']]);
  assert.deepEqual(await runs('osaka', '16'), [['osakajo', 'kuromon', 'nambayasaka']]);
});

test('visitOrder numbers the stops of a day across the free afternoon', () => {
  const { stops, runs } = visitOrder([{ key: '1', mapOrder: [['a', 'b'], ['c']] }, { key: '2' }]);
  assert.deepEqual(stops.get('c'), { day: '1', number: 3 });
  assert.equal(runs.has('2'), false);
});

test('numbers that touch merge; one day shows its numbers and several days show the days', () => {
  const groups = mergeClose([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 100, y: 0 }]);
  assert.deepEqual(groups.map((group) => group.length), [2, 1]);
  assert.equal(groupInfo([{ day: '9', number: 3 }, { day: '9', number: 2 }, { day: '9', number: 4 }]).label, '2–4');
  assert.equal(groupInfo([{ day: '9', number: 2 }, { day: '9', number: 5 }]).label, '2·5');
  assert.equal(groupInfo([{ day: '21', number: 1 }, { day: '18', number: 3 }]).label, '18·21');
});

test('a merged marker steps off a booked or highlighted one', () => {
  assert.deepEqual(stepAside({ x: 0, y: 0 }, [{ x: 0, y: 0 }], 44), { x: 0, y: 44 });
  assert.deepEqual(stepAside({ x: 10, y: 0 }, [{ x: 0, y: 0 }], 44), { x: 44, y: 0 });
  assert.deepEqual(stepAside({ x: 100, y: 0 }, [{ x: 0, y: 0 }], 44), { x: 100, y: 0 });
});

test('with day labels, markers merge by the room they take', () => {
  const box = (group) => markerBox(group[0], group.length, 'día 9');
  // 36 px apart vertically: the numbers do not touch, but the label of the first would be hidden.
  assert.equal(mergeBoxes([{ x: 0, y: 0 }, { x: 0, y: 36 }], box).length, 1);
  assert.equal(mergeBoxes([{ x: 0, y: 0 }, { x: 0, y: 50 }], box).length, 2);
});

test('a labelled group moves clear of a booked marker, and many days are summed up', () => {
  const fixed = [markerBox({ x: 0, y: 0 }, '1', 'día 21')];
  const boxAt = (spot) => markerBox(spot, '18·21', 'días');
  assert.ok(!overlaps(boxAt(clearOf({ x: 0, y: 10 }, boxAt, fixed)), fixed[0]));
  const info = groupInfo(['9', '18', '19', '22'].map((day) => ({ day, number: 1 })));
  assert.equal(info.label, '4 días');
  assert.equal(groupTag(info, false), '');
  assert.match(info.name, /9, 18, 19, 22/);
});
