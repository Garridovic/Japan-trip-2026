// Route review of 29 nov 2026: the days where one city hands over to the next must agree on the times,
// and the fixed visits must fit their closing times.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseStartMinutes, parseEndMinutes } from '../js/modules/today.js';
import { routeLegs } from '../js/modules/filters.js';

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

test('15 dic: an early train, in Osaka at 10:00; the Kioto visits of that morning are offered on other days', () => {
  const morning = stops(kyoto, '15');
  assert.deepEqual(morning.map(({ title }) => title.split(' · ')[0]), ['Desayuno y check-out', 'Agora Kyoto Karasuma']);
  const arrival = parseStartMinutes(stops(osaka, '15')[0].time);
  assert.equal(arrival, 10 * 60);
  assert.equal(parseEndMinutes(morning.at(-1).time), arrival);
  assert.match(offered(kyoto, '12', 'Sanjūsangen-dō').hours, /última entrada 15:30/);
  assert.ok(offered(kyoto, '11', 'Mercado Nishiki'));
  assert.match(find(stops(kyoto, '13'), 'Regreso al hotel').suggestion, /Nishiki/);
});

test('17 dic: straight from Osaka to Nara at 9:00, with Kasuga Taisha and Nigatsu-dō in daylight', () => {
  assert.equal(parseEndMinutes(stops(osaka, '17').at(-1).time), 9 * 60);
  assert.equal(parseStartMinutes(stops(nara, '17')[0].time), 9 * 60);
  assert.ok(find(stops(osaka, '15'), 'Sumiyoshi Taisha'), 'Sumiyoshi moved to the 15th');
  assert.ok(!stops(osaka, '17').some(({ title, text }) => /Sumiyoshi/.test(title + text)));
  assert.ok(parseEndMinutes(find(stops(nara, '17'), 'Tōdai-ji').time) <= 17 * 60);
  for (const words of ['Kasuga Taisha', 'Nigatsu-dō']) assert.ok(offered(nara, '17', words), `${words} is in the afternoon themes`);
  assert.equal(find(stops(nara, '18'), 'Salida hacia Tokio').time, '09:00');
});

test('17 dic: the On-matsuri fits — lunch ends before the 12:00 parade, then Ichi-no-torii, the afternoon and the Otabisho', () => {
  const day = stops(nara, '17');
  const parade = find(day, 'On-matsuri · desfile');
  assert.equal(parseStartMinutes(parade.time), 12 * 60);
  assert.ok(parseEndMinutes(find(day, 'Comida temprana').time) <= 12 * 60);
  assert.equal(parseStartMinutes(find(day, 'Ichi-no-torii').time), 13 * 60);
  assert.ok(parseStartMinutes(day.find((stop) => stop.afternoon).time) >= parseEndMinutes(find(day, 'Ichi-no-torii').time));
  assert.match(find(day, 'danzas y hogueras').text, /22:30/);
  assert.match(parade.suggestion, /14 dic a las 17:30/);
  assert.equal(day.filter(({ title }) => title.startsWith('Festival On-matsuri · ')).length, 3);
  assert.equal(nara.days[0].quick.route.filter((name) => name.startsWith('Festival:')).length, 2);
  // «Abrir recorrido» ends at the Otabisho (Ichi-no-torii), where the night dances are.
  const route = new URL(nara.days[0].detail.mapUrl);
  assert.equal(route.searchParams.get('destination'), '34.68208,135.8355');
  assert.match(route.searchParams.get('waypoints'), /Nigatsudo/);
});

test('12 and 13 dic: the morning starts at Fushimi Inari (then Kiyomizu) and at the bamboo grove', () => {
  assert.match(stops(kyoto, '12')[1].title, /^Fushimi Inari/);
  assert.ok(stops(kyoto, '12').findIndex(({ title }) => title === 'Kiyomizu-dera') > 1);
  assert.equal(stops(kyoto, '13')[1].title, 'Bosque de bambú');
  assert.match(offered(kyoto, '13', 'Ryoan-ji').hours, /última entrada 16:00/);
});

test('crowd avoidance: 12 dic Fushimi Inari before 8:30; Kinkaku-ji before Ryoan-ji; Osaka 16 dic Kuromon before noon and before Namba Yasaka', () => {
  assert.ok(parseStartMinutes(find(stops(kyoto, '12'), 'Fushimi Inari Taisha').time) <= 8 * 60 + 30);
  const options = kyoto.days.find(({ key }) => key === '13').detail.stops.find((stop) => stop.afternoon).afternoon.themes.find((theme) => theme.recommended).options;
  assert.ok(options.findIndex(({ name }) => /Kinkaku/.test(name)) < options.findIndex(({ name }) => /Ryoan-ji/.test(name)));
  assert.match(kyoto.days.find(({ key }) => key === '12').detail.lead, /evitar multitudes/);
  assert.match(kyoto.days.find(({ key }) => key === '13').detail.lead, /evitar multitudes/);
  const kuromon = find(stops(osaka, '16'), 'Kuromon y comida');
  assert.ok(parseStartMinutes(kuromon.time) <= 11 * 60);
  assert.ok(parseStartMinutes(kuromon.time) < parseStartMinutes(find(stops(osaka, '16'), 'Santuario Namba Yasaka').time));
  assert.match(osaka.days.find(({ key }) => key === '16').detail.lead, /evitar multitudes/);
});

test('9 and 14 dic: lunch before the Pokémon Forest and the museum door at 15:50', () => {
  const day9 = stops(tokyo, '9'); // exactly the shared Tokyo itinerary of 29 Nov
  assert.deepEqual(day9.map(({ time, title }) => `${time} ${title}`), [
    '7:30 Desayuno en Asakusa', '8:45 Salida hacia PokéPark Kanto (Yomiuriland)', '11:00–11:30 Sedge Town', '11:30–12:00 Comida temprana en el parque',
    '12:00–13:00 Pokémon Forest', '13:15–14:45 Vuelta a Nippori', '15:00–16:30 Yanaka → santuario Nezu', '16:30–17:30 Yanaka Ginza al anochecer',
    '18:00 Ameyoko y Akihabara', 'Opcional Si hay tiempo'
  ]);
  const yanaka = find(day9, 'Yanaka → santuario Nezu').text;
  const order = ['Tennō-ji', 'cementerio de Yanaka', 'Kannon-ji', 'SCAI the Bathhouse', 'Kayaba Coffee', 'Daienji', 'santuario Nezu', 'Otome Inari'].map((words) => yanaka.indexOf(words));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), `stops in the itinerary order: ${order}`);
  assert.match(find(day9, 'Salida hacia PokéPark').text, /30 min antes de que abra el parque/);
  assert.match(find(day9, 'Ameyoko y Akihabara').suggestion, /CoCo Ichibanya, Hidakaya/);
  assert.match(find(day9, 'Ameyoko y Akihabara').suggestion, /Ichiran, en Ueno y en Akihabara/);
  assert.match(find(day9, 'Si hay tiempo').text, /goshuin-cho/);
  const day14 = stops(kyoto, '14');
  assert.deepEqual(day14.slice(3, 7).map(({ title }) => title), ['Nagitsuji → Uji', 'Comida en Uji', 'Tarde a elegir', 'JR Uji → JR Ogura']);
  assert.ok(offered(kyoto, '14', 'Byōdō-in'));
});

test('the suitcases travel ahead twice: Tokio → Kioto on the 9th and Osaka → Tokio on the 16th', () => {
  assert.match(tokyo.days.find(({ key }) => key === '9').detail.highlight.text, /maletas grandes .* hotel de Kioto/);
  assert.match(stops(osaka, '16').at(-1).suggestion, /maletas grandes .* hotel de Tokio/);
  assert.match(tips.items.find(({ title }) => title.includes('equipaje')).text, /takkyūbin/);
});

test('8 and 22 dic: Skyliner and two taxis with the suitcases', () => {
  assert.match(stops(tokyo, '8')[1].text, /^Skyliner/);
  assert.match(find(stops(tokyo, '22'), 'Recoger maletas').text, /Skyliner a Narita/);
});

test('12 dic: lunch options are in Higashiyama and the map route follows the order of the day', async () => {
  const read = async (name) => JSON.parse(await readFile(new URL(`../data/cities/kyoto/${name}.json`, import.meta.url), 'utf8'));
  const stopIds = (await read('places')).filter(({ day }) => day === '12').map(({ id }) => id);
  assert.deepEqual(stopIds, ['fushimi', 'kiyomizu', 'sannenzaka', 'tofukuji', 'sanjusangen', 'yasaka', 'kodaiji']);
  // «Abrir recorrido»: every stop in the same order, from the hotel, within the 9 waypoints Google Maps accepts.
  const route = new URL((await read('itinerary')).days.find(({ key }) => key === '12').detail.mapUrl);
  const names = [...route.searchParams.get('waypoints').split('|'), route.searchParams.get('destination')];
  assert.deepEqual(names.map((name) => name.split(/[ ,-]/)[0]), ['Fushimi', 'Kiyomizu', 'Sannenzaka', 'Tofukuji', 'Sanjusangendo', 'Yasaka', 'Kodaiji']);
  assert.ok(names.length - 1 <= 9);
  const food = (await read('restaurants')).filter(({ day }) => day === '12');
  assert.ok(food.every(({ lat }) => lat > 34.99), 'nothing for the day is down by Inari');
  assert.equal(food.filter(({ dayLabel }) => dayLabel === '12 dic · Higashiyama').length, 2);
});

test('«Abrir recorrido»: a day with intermediate stops offers one link per leg, public transport or walking, never waypoints', () => {
  const days = Object.entries({ tokyo, hakone, kyoto, osaka, nara }).flatMap(([city, itinerary]) => itinerary.days.filter((day) => day.detail).map((day) => ({ city, ...day })));
  const withStops = days.filter(({ detail }) => new URL(detail.mapUrl).searchParams.has('waypoints'));
  assert.deepEqual(withStops.map(({ city, key }) => `${city} ${key}`), ['hakone 11', 'kyoto 11', 'kyoto 12', 'kyoto 13', 'kyoto 14', 'osaka 15', 'osaka 16', 'nara 17']);
  for (const { city, key, detail } of days) {
    const params = new URL(detail.mapUrl).searchParams;
    const waypoints = params.get('waypoints')?.split('|') ?? [];
    const legs = routeLegs(detail);
    assert.equal(legs.length, waypoints.length ? waypoints.length + 1 : 0, `${city} ${key}: one name and mode per leg`);
    const stops = [params.get('origin'), ...waypoints, params.get('destination')];
    legs.forEach((leg, index) => {
      const url = new URL(leg.url);
      assert.equal(url.searchParams.get('origin'), stops[index]);
      assert.equal(url.searchParams.get('destination'), stops[index + 1]);
      assert.equal(url.searchParams.get('travelmode'), leg.mode);
      assert.ok(!url.searchParams.has('waypoints'));
      assert.ok(leg.to && ['transit', 'walking'].includes(leg.mode), `${city} ${key} leg ${index + 1}`);
    });
  }
  assert.ok(routeLegs(nara.days[0].detail).every(({ mode }) => mode === 'walking'));
});

test('11 dic: the lake cruise is optional everywhere it appears, and its leg says the link shows the bus', async () => {
  const day = hakone.days.find(({ key }) => key === '11');
  const leg = routeLegs(day.detail)[1];
  assert.equal(leg.modeLabel, 'Crucero opcional (o autobús)');
  assert.equal(leg.note, 'El enlace muestra el autobús.');
  assert.equal(leg.mode, 'transit');
  assert.ok(day.quick.route.includes('Crucero (opcional)'));
  assert.match(find(day.detail.stops, 'lago Ashi').title, /^Crucero opcional/);
  for (const text of [day.detail.summary, day.detail.transport]) assert.match(text, /opcional/);
  const places = await read('cities/hakone/places');
  for (const id of ['togendai', 'motohakone']) assert.match(places.find((place) => place.id === id).desc, /crucero opcional/i);
});
