// Route review of 29 nov 2026: the days where one city hands over to the next must agree on the times,
// and the fixed visits must fit their closing times.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseStartMinutes, parseEndMinutes } from '../js/modules/today.js';

const read = async (file) => JSON.parse(await readFile(new URL(`../data/${file}.json`, import.meta.url), 'utf8'));
const [tokyo, hakone, kyoto, osaka, nara, tips] = await Promise.all(
  ['cities/tokyo/itinerary', 'cities/hakone/itinerary', 'cities/kyoto/itinerary', 'cities/osaka/itinerary', 'cities/nara/itinerary', 'global/tips'].map(read));
const stops = (itinerary, key) => itinerary.days.find((entry) => entry.key === key).detail.stops;
const find = (list, words) => list.find(({ title }) => title.includes(words));
/** Every place offered in the afternoon themes of a day. */
const themed = (itinerary, key) => stops(itinerary, key).filter((stop) => stop.afternoon).flatMap((stop) => stop.afternoon.themes.flatMap((theme) => theme.options));
const offered = (itinerary, key, words) => themed(itinerary, key).find(({ name }) => name.includes(words));

test('11 dic: Hakone and Kioto agree on the Hikari of 12:15, and Nijō starts before its 16:00 last entry', () => {
  const train = find(stops(hakone, '11'), 'Hikari');
  assert.equal(train.time, '12:15');
  assert.equal(parseStartMinutes(stops(kyoto, '11')[0].time), parseStartMinutes(train.time));
  const nijo = find(stops(kyoto, '11'), 'Castillo Nijō');
  assert.ok(parseStartMinutes(nijo.time) < 16 * 60);
  assert.ok(!stops(hakone, '11').some(({ title }) => title.includes('Onshi')), 'the Onshi park does not fit the midday train');
});

test('15 dic: a Kioto morning that ends with the train, before the Osaka arrival at 15:00', () => {
  const morning = stops(kyoto, '15');
  assert.deepEqual(morning.map(({ title }) => title.split(' · ')[0]), ['Check-out y taxis a Sanjūsangen-dō', 'Sanjūsangen-dō', 'Mercado Nishiki', 'Comida cerca del hotel', 'Agora Kyoto Karasuma']);
  assert.ok(parseEndMinutes(morning.at(-1).time) <= parseStartMinutes(stops(osaka, '15')[0].time));
  assert.match(kyoto.days.find(({ key }) => key === '15').detail.lead, /Nijō cierra los martes/);
});

test('17 dic: straight from Osaka to Nara at 9:00, with Kasuga Taisha and Nigatsu-dō in daylight', () => {
  assert.equal(parseEndMinutes(stops(osaka, '17').at(-1).time), 9 * 60);
  assert.equal(parseStartMinutes(stops(nara, '17')[0].time), 9 * 60);
  assert.ok(!stops(osaka, '17').some(({ title, text }) => /Sumiyoshi/.test(title + text)));
  assert.ok(parseEndMinutes(find(stops(nara, '17'), 'Tōdai-ji').time) <= 17 * 60);
  for (const words of ['Kasuga Taisha', 'Nigatsu-dō']) assert.ok(offered(nara, '17', words), `${words} is in the afternoon themes`);
  assert.equal(find(stops(nara, '18'), 'Salida hacia Tokio').time, '09:00');
});

test('12 and 13 dic: the busiest places go first (Kiyomizu, then the bamboo grove)', () => {
  assert.match(stops(kyoto, '12')[1].title, /^Kiyomizu-dera/);
  assert.ok(parseStartMinutes(find(stops(kyoto, '12'), 'Fushimi Inari').time) > parseStartMinutes(stops(kyoto, '12')[1].time));
  assert.equal(stops(kyoto, '13')[1].title, 'Bosque de bambú');
  assert.match(offered(kyoto, '13', 'Ryoan-ji').hours, /última entrada 16:00/);
});

test('9 and 14 dic: lunch before the Pokémon Forest and the museum door at 15:50', () => {
  const day9 = stops(tokyo, '9'); // the shared Tokyo itinerary: early lunch in the park, then Yanaka → Nezu, Ameyoko and Akihabara
  assert.ok(day9.indexOf(find(day9, 'Comida temprana')) < day9.indexOf(find(day9, 'Pokémon Forest')));
  assert.equal(find(day9, 'Salida hacia PokéPark').time, '8:45');
  assert.equal(themed(tokyo, '9')[0].name, 'Tennō-ji y cementerio de Yanaka');
  assert.ok(offered(tokyo, '9', 'Santuario Nezu') && offered(tokyo, '9', 'Yanaka Ginza'));
  assert.ok(day9.indexOf(find(day9, 'Ameyoko y Akihabara')) > day9.indexOf(day9.find((stop) => stop.afternoon)));
  const day14 = stops(kyoto, '14');
  assert.deepEqual(day14.slice(3, 7).map(({ title }) => title), ['Nagitsuji → Uji', 'Comida en Uji', 'Tarde a elegir', 'JR Uji → JR Ogura']);
  assert.ok(offered(kyoto, '14', 'Byōdō-in'));
});

test('the suitcases travel ahead twice: Tokio → Kioto on the 9th and Osaka → Tokio on the 16th', () => {
  assert.match(find(stops(tokyo, '9'), 'Vuelta al hotel').suggestion, /maletas grandes .* hotel de Kioto/);
  assert.match(stops(osaka, '16').at(-1).suggestion, /maletas grandes .* hotel de Tokio/);
  assert.match(tips.items.find(({ title }) => title.includes('equipaje')).text, /takkyūbin/);
});

test('8 and 22 dic: Skyliner and two taxis with the suitcases', () => {
  assert.match(stops(tokyo, '8')[1].text, /^Skyliner/);
  assert.match(find(stops(tokyo, '22'), 'Recoger maletas').text, /Skyliner a Narita/);
});
