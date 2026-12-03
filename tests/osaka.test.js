import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = async (file) => JSON.parse(await readFile(`${root}data/cities/osaka/${file}.json`, 'utf8'));
const [city, places, restaurants, details, itinerary, food, extras, catalog] = await Promise.all(
  ['city', 'places', 'restaurants', 'details', 'itinerary', 'food', 'extras', 'image-catalog'].map(read));
const journey = JSON.parse(await readFile(`${root}data/journey.json`, 'utf8'));
const day = (key) => itinerary.days.find((entry) => entry.key === key);
const stops = (key) => day(key).detail.stops;

test('Osaka is enabled in the journey, between Kioto and the connection note', () => {
  const entry = journey.cities.find(({ id }) => id === 'osaka');
  assert.equal(entry.enabled, true);
  assert.deepEqual([entry.arrivalDate, entry.departureDate], ['2026-12-15', '2026-12-17']);
  const order = journey.cities.map(({ id }) => id);
  assert.equal(order.indexOf('osaka'), order.indexOf('kyoto') + 1);
  const connection = journey.connections.find(({ from, to }) => from === 'kyoto' && to === 'osaka');
  assert.match(connection.note, /Shinsaibashi/);
  assert.match(connection.note, /JR Special Rapid/);
});

test('the hotel marker is The Bridge Hotel Shinsaibashi at verified OpenStreetMap coordinates', () => {
  const hotel = places.find(({ type }) => type === 'hotel');
  assert.equal(hotel.name, 'The Bridge Hotel Shinsaibashi');
  assert.ok(Math.abs(hotel.lat - 34.67377) < 0.0002 && Math.abs(hotel.lng - 135.49813) < 0.0002);
  assert.equal(city.hero.hotel.name, hotel.name);
  assert.equal(city.hero.hotel.mapUrl, 'https://maps.app.goo.gl/ohmM1sY272qXbuhj7');
});

test('every place is in Osaka (coordinates inside the city) and every dated stop is on the map', () => {
  [...places, ...restaurants].forEach(({ id, lat, lng }) => {
    assert.ok(lat > 34.55 && lat < 34.75 && lng > 135.4 && lng < 135.6, `${id} is outside Osaka`);
  });
  const ids = new Set(places.map(({ id }) => id));
  ['dotonbori', 'hozenji', 'shinsaibashisuji', 'osakajo', 'nambayasaka', 'kuromon', 'nipponbashi', 'shinsekai', 'umeda', 'nakanoshima', 'sumiyoshi'].forEach((id) => assert.ok(ids.has(id), id));
});

test("the 15th: arrival at 10:00, then Victor's evening plan kept exactly from 17:00", () => {
  assert.deepEqual(stops('15').map(({ time, title }) => `${time} ${title.split(' · ')[0].split('.')[0]}`), [
    '10:00–10:30 Llegada desde Kioto, hotel y dejar equipaje',
    '10:30–12:15 Sumiyoshi Taisha',
    '12:15–13:00 Comida en Namba',
    '13:00–17:00 Tarde a elegir',
    '17:00–17:30 Paseo hacia Dotonbori',
    '17:30–18:15 Dotonbori',
    '18:15–18:45 Hozenji Yokocho',
    '18:45–19:30 Shinsaibashi-suji',
    '19:30–21:00 Cena por Dotonbori y paseo nocturno'
  ]);
});

test("Victor's plan for the 16th: castle first, Kuromon before the lunch rush, his afternoon as the recommended theme", () => {
  assert.deepEqual(stops('16').map(({ time }) => time), [
    '08:30–09:00', '09:00–10:30', '10:30–11:00', '11:00–12:15', '12:15–12:35', '12:35–13:05', '13:15–19:00', '19:00 en adelante'
  ]);
  assert.deepEqual(stops('16').slice(0, 6).map(({ title }) => title.replace(/^\d\. /, '')), [
    'Desayuno y traslado al castillo', 'Castillo de Osaka', 'Traslado a Kuromon', 'Mercado Kuromon y comida', 'Paseo hasta Namba Yasaka', 'Santuario Namba Yasaka'
  ]);
  const afternoon = stops('16')[6].afternoon;
  const recommended = afternoon.themes.find((theme) => theme.recommended);
  assert.match(recommended.name, /plan de Victor/);
  assert.deepEqual(recommended.options.map(({ name }) => name.split(' · ')[0]), ['Nipponbashi', 'Shinsekai y torre Tsutenkaku', 'Umeda Sky Building', 'Nakanoshima']);
  assert.match(stops('16')[1].text, /1\.200 yenes/);
  assert.match(stops('16')[1].text, /17:30/);
  assert.match(recommended.options[2].hours, /22:30/);
});

test('problems with the plan are shown as visible suggestions, never applied silently', () => {
  const suggestions = [...stops('15'), ...stops('16')].filter((stop) => stop.suggestion);
  assert.ok(suggestions.length >= 5);
  assert.ok(stops('16').some(({ suggestion }) => /Visita extra opcional, Nakanoshima/.test(suggestion ?? '')));
});

test('the extra visits have a clear verdict and are marked optional', () => {
  const byName = Object.fromEntries(extras.items.map((item) => [item.name, item]));
  assert.match(byName['Nakanoshima y Hikari-Renaissance'].desc, /^Cabe/);
  assert.equal(byName['Sumiyoshi Taisha'], undefined, 'it is part of the 15th now');
  assert.equal(places.find(({ id }) => id === 'sumiyoshi').day, '15');
  assert.match(places.find(({ id }) => id === 'nakanoshima').name, /visita extra/);
  assert.match(day('17').detail.lead, /Borrador/);
});

test('uncertain data is flagged as unverified, and no city keeps a sources list (removed in V14.13.0)', async () => {
  details.forEach(({ id, sources, verificationNote }) => {
    assert.equal(sources, undefined, `${id}: sources are no longer shown`);
    assert.ok(verificationNote, `${id}: say what is not verified`);
  });
  const { readdir } = await import('node:fs/promises');
  for (const cityId of await readdir(`${root}data/cities`)) assert.ok(!(await readdir(`${root}data/cities/${cityId}`)).includes('sources.json'), `${cityId}/sources.json`);
  assert.match(food.note.text, /no he confirmado horarios/i);
});

test('restaurants never invent hours or addresses and mark approximate pins', () => {
  restaurants.forEach((restaurant) => {
    assert.ok(restaurant.links.length > 0, `${restaurant.id} needs a source link`);
    assert.doesNotMatch(JSON.stringify(restaurant), /\d{3}-\d{4}-\d{4}/, 'no invented phone numbers');
    assert.ok(restaurant.note, restaurant.id);
  });
  const approximate = restaurants.filter(({ pinApproximate }) => pinApproximate).map(({ id }) => id);
  assert.deepEqual(approximate.sort(), ['food-02', 'food-05', 'food-06', 'food-08', 'food-09', 'food-10', 'food-11', 'food-12', 'food-13', 'food-14', 'food-15']);
  assert.deepEqual([...new Set(restaurants.map(({ foodCategory }) => foodCategory))].sort(), ['dulces', 'kushikatsu', 'mercado', 'oden', 'okonomiyaki', 'takoyaki', 'varios']);
});

test('photos come from the image pipeline: free licences with credits, hotel and Den Den Town without photo', async () => {
  const credits = JSON.parse(await readFile(`${root}data/cities/osaka/image-credits.json`, 'utf8'));
  credits.forEach((credit) => assert.match(credit.license, /public domain|cc0|cc by/i));
  const withPhotos = details.filter(({ photos }) => photos.length);
  assert.ok(withPhotos.length >= 8);
  assert.equal(details.find(({ id }) => id === 'hotel').photos.length, 0);
  assert.equal(credits.length, details.reduce((sum, { photos }) => sum + photos.length, 0));
  for (const { photos } of withPhotos) for (const photo of photos) await access(`${root}${photo.src}`);
  assert.equal(catalog.places.find(({ id }) => id === 'osakajo').files.length, 2);
  assert.ok(!credits.some(({ fileTitle }) => /Azuchi|Tokugawa|近江/.test(fileTitle)), 'wrong castle photos were discarded');
});
