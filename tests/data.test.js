import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidId, cityKey } from '../js/modules/ids.js';
import { validateJourney, enabledCities } from '../js/modules/journey.js';
import { REQUIRED_CITY_DATASETS, OPTIONAL_CITY_DATASETS } from '../js/modules/data.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const exists = (path) => access(resolve(root, path)).then(() => true, () => false);

const journey = await readJson('data/journey.json');
const version = await readJson('data/version.json');
const packageJson = await readJson('package.json');
const tips = await readJson('data/global/tips.json');
const cities = enabledCities(journey);

const loadCityData = async (cityId) => {
  const names = [...REQUIRED_CITY_DATASETS, ...OPTIONAL_CITY_DATASETS, 'image-catalog'];
  const entries = await Promise.all(names.map(async (name) => {
    const path = `data/cities/${cityId}/${name}.json`;
    return [name, (await exists(path)) ? await readJson(path) : null];
  }));
  return Object.fromEntries(entries);
};
const cityData = new Map(await Promise.all(cities.map(async ({ id }) => [id, await loadCityData(id)])));

const isValidCoordinate = (lat, lng) =>
  Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180;

// ---------- journey ----------

test('the journey manifest is valid and has at least one enabled city', () => {
  assert.deepEqual(validateJourney(journey), []);
  assert.ok(cities.length >= 1);
});

test('journey connections reference cities that exist in the journey', () => {
  const ids = new Set(journey.cities.map(({ id }) => id));
  journey.connections.forEach(({ from, to, date, title }) => {
    assert.ok(ids.has(from), `unknown origin ${from}`);
    assert.ok(ids.has(to), `unknown destination ${to}`);
    assert.notEqual(from, to);
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(title);
  });
});

test('only enabled cities become tabs; disabled cities need no content', () => {
  assert.deepEqual(cities.map(({ id }) => id), journey.cities.filter(({ enabled }) => enabled).map(({ id }) => id));
  journey.cities.filter(({ enabled }) => !enabled).forEach(({ id }) => {
    assert.ok(!cities.some((city) => city.id === id), `${id} must not have a tab`);
  });
});

test('data folders exist only for cities declared in the journey', async () => {
  const folders = await readdir(resolve(root, 'data/cities'));
  const declared = new Set(journey.cities.map(({ id }) => id));
  folders.forEach((folder) => assert.ok(declared.has(folder), `data/cities/${folder} is not in journey.json`));
});

// ---------- per-city integrity ----------

for (const { id: cityId } of cities) {
  const data = cityData.get(cityId);

  test(`[${cityId}] has every required dataset and valid metadata`, () => {
    REQUIRED_CITY_DATASETS.forEach((name) => assert.ok(data[name], `missing ${name}.json`));
    assert.equal(data.city.id, cityId);
    assert.ok(data.city.pageTitle && data.city.description && data.city.hero?.subtitle);
    assert.ok(Array.isArray(data.city.hero.meta) && data.city.hero.meta.length > 0);
    const { center, zoom, queryContext, dayFilters, alternativeCategories } = data.city.map;
    assert.ok(isValidCoordinate(center[0], center[1]));
    assert.ok(Number.isInteger(zoom) && zoom > 0 && zoom <= 19);
    assert.ok(queryContext);
    dayFilters.forEach(({ value, label, short, color, legend }) => {
      assert.ok(value && label && short && legend);
      assert.match(color, /^#[0-9a-f]{6}$/i);
    });
    alternativeCategories.forEach(({ id, label, color, legend }) => {
      assert.ok(id && label && legend);
      assert.match(color, /^#[0-9a-f]{6}$/i);
    });
  });

  test(`[${cityId}] local ids are unique and composite keys cannot collide`, () => {
    const ids = [...data.places, ...data.restaurants].map(({ id }) => id);
    assert.equal(ids.length, new Set(ids).size);
    ids.forEach((id) => assert.ok(isValidId(id), `invalid id ${id}`));
    const keys = ids.map((id) => cityKey(cityId, id));
    assert.equal(keys.length, new Set(keys).size);
  });

  test(`[${cityId}] all places and restaurants have valid coordinates and display fields`, () => {
    [...data.places, ...data.restaurants].forEach(({ id, name, lat, lng, type, desc, query }) => {
      assert.ok(isValidCoordinate(lat, lng), `Invalid coordinates for ${id}`);
      assert.ok(id && name && type && desc && query, `Missing required fields for ${id}`);
    });
  });

  test(`[${cityId}] every place has a detail record of its own city`, () => {
    const detailIds = data.details.map(({ id }) => id);
    assert.equal(detailIds.length, new Set(detailIds).size);
    data.places.forEach(({ id }) => assert.ok(detailIds.includes(id), `Missing details for ${id}`));
    data.details.forEach(({ id, photos }) => assert.ok(Array.isArray(photos), `Photos must be an array for ${id}`));
  });

  test(`[${cityId}] booked appointments have a time and are dated visits of the plan`, () => {
    data.places.filter(({ booked }) => booked).forEach(({ id, booked, day, keywords }) => {
      assert.match(booked.time, /^([01]\d|2[0-3]):[0-5]\d$/, `${id}: booked.time must be HH:MM`);
      assert.ok(!booked.label || typeof booked.label === 'string', `${id}: booked.label must be text`);
      assert.ok(day !== 'extra' && !day.startsWith('base'), `${id}: a booking belongs to a day of the plan`);
      assert.ok(typeof keywords === 'string' && keywords.trim(), `${id}: a booking needs search keywords`);
    });
  });

  test(`[${cityId}] map day filters and alternative categories cover the points`, () => {
    const dayValues = new Set(data.city.map.dayFilters.map(({ value }) => value));
    const categoryIds = new Set(data.city.map.alternativeCategories.map(({ id }) => id));
    [...data.places, ...data.restaurants].forEach(({ id, day, altCategory }) => {
      if (day === 'extra') return assert.ok(categoryIds.has(altCategory), `${id}: unknown alternative category ${altCategory}`);
      // «base» is the hotel; it may also name the days it is a stop of («base,8»).
      day.split(',').filter((value) => value !== 'base').forEach((value) => assert.ok(dayValues.has(value), `${id}: no map filter for day ${value}`));
    });
  });

  test(`[${cityId}] itinerary days are complete and fall inside the journey dates`, () => {
    const entry = journey.cities.find(({ id }) => id === cityId);
    const keys = data.itinerary.days.map(({ key }) => key);
    assert.equal(keys.length, new Set(keys).size);
    data.itinerary.days.forEach((day) => {
      assert.ok(day.date >= entry.arrivalDate, `${day.date} is before arrival`);
      if (entry.departureDate) assert.ok(day.date <= entry.departureDate, `${day.date} is after departure`);
      if (!day.quick && !day.detail) return;
      assert.ok(day.quick?.title && day.quick.route.length > 0 && day.quick.date && day.quick.zone && day.quick.note);
      assert.ok(day.detail?.title && day.detail.lead && day.detail.transport && day.detail.mapUrl && day.detail.stops.length > 0);
      day.detail.stops.forEach((stop) => assert.ok(stop.time && stop.title && stop.text));
      assert.ok(data.city.map.dayFilters.some(({ value }) => value === day.key), `day ${day.key} has no map filter`);
    });
  });

  test(`[${cityId}] events reference their own places`, () => {
    const eventPlaces = data.places.filter(({ type }) => type === 'event');
    if (!data.events) return assert.equal(eventPlaces.length, 0, 'event places need events.json');
    assert.ok(data.events.start && data.events.finish);
    assert.ok(Array.isArray(data.events.routeStops) && data.events.routeStops.length > 0);
    const placeIds = new Set(data.places.map(({ id }) => id));
    data.events.routeStops.forEach(({ id }) => assert.ok(placeIds.has(id), `event stop ${id} is not a place of ${cityId}`));
  });

  test(`[${cityId}] restaurant cards are fully described and match the filters`, () => {
    if (!data.food) return assert.equal(data.restaurants.length, 0);
    const dayValues = new Set(data.food.dayFilters.map(({ value }) => value));
    const typeValues = new Set(data.food.typeFilters.map(({ value }) => value));
    assert.ok(data.food.title && data.food.intro && data.food.note.label && data.food.note.text);
    data.restaurants.forEach(({ id, foodCategory, day, foodTypeLabel, dayLabel, note, mapsUrl, links = [] }) => {
      assert.ok(typeValues.has(foodCategory), `${id}: no food type filter ${foodCategory}`);
      assert.ok(dayValues.has(day), `${id}: no food day filter ${day}`);
      assert.ok(foodTypeLabel && dayLabel && note, `${id}: incomplete card`);
      assert.ok(mapsUrl.startsWith('https://www.google.com/maps/'), `${id}: bad maps url`);
      links.forEach((link) => assert.ok(link.label && /^https?:\/\//.test(link.url)));
    });
  });

  test(`[${cityId}] recommended food is marked, sourced and kept out of the day plan`, () => {
    data.restaurants.filter(({ recommended }) => recommended).forEach(({ id, day, altCategory, recommendedBy, links = [], pinApproximate, type }) => {
      assert.equal(type, 'restaurant', id);
      assert.equal(day, 'extra', `${id}: recommended food is not part of a day`);
      assert.equal(altCategory, 'recomendados', id);
      assert.ok(recommendedBy, `${id}: say who recommended it`);
      assert.ok(links.length > 0, `${id}: needs a source link`);
      assert.equal(pinApproximate, true, `${id}: the pin comes from an address, not from the door`);
    });
  });

  test(`[${cityId}] detail links are https with a label`, () => {
    data.details.forEach(({ id, links = [] }) => links.forEach((link) => assert.ok(link.label && /^https:\/\//.test(link.url), `${id}: bad detail link`)));
  });

  test(`[${cityId}] extra places use declared categories`, () => {
    if (!data.extras) return;
    const categoryIds = new Set(data.city.map.alternativeCategories.map(({ id }) => id));
    data.extras.items.forEach(({ category, tag, name, desc }) => {
      assert.ok(categoryIds.has(category), `${name}: unknown category ${category}`);
      assert.ok(tag && name && desc);
    });
  });

  test(`[${cityId}] optional files referenced by the city exist`, async () => {
    if (data.city.kml) assert.ok(await exists(data.city.kml), `${data.city.kml} is missing`);
  });
}

test('composite keys are unique across all enabled cities', () => {
  const keys = cities.flatMap(({ id }) => [...cityData.get(id).places, ...cityData.get(id).restaurants].map((point) => cityKey(id, point.id)));
  assert.equal(keys.length, new Set(keys).size);
});

// ---------- global content ----------

test('global tips are well formed and not duplicated inside city datasets', () => {
  assert.ok(tips.kicker && tips.title && tips.items.length > 0);
  tips.items.forEach(({ title, text }) => assert.ok(title && text));
  const cityText = JSON.stringify([...cityData.values()]);
  tips.items.forEach(({ text }) => assert.ok(!cityText.includes(text), `Global tip is duplicated in a city dataset: ${text.slice(0, 40)}`));
});

test('the page shell contains no hand-written city content', async () => {
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  ['Nishiki', 'Fushimi', 'Kinkaku', 'Agora Kyoto'].forEach((word) => assert.ok(!html.includes(word), `index.html still hard-codes "${word}"`));
});

test('application code does not use pre-V11 fixed data paths', async () => {
  const files = [...(await readdir(resolve(root, 'js/modules'))).map((name) => `js/modules/${name}`), 'js/main.js'];
  for (const file of files) {
    const source = await readFile(resolve(root, file), 'utf8');
    assert.ok(!/data\/(places|restaurants|details|events)\.json/.test(source), `${file} reads a pre-V11 data path`);
  }
});

// ---------- version ----------

test('application version metadata is consistent', () => {
  assert.match(version.version, /^V\d+\.\d+\.\d+$/);
  assert.ok(version.updated);
  assert.equal(`V${packageJson.version}`, version.version, 'package.json version must match data/version.json');
});

// ---------- images (committed by `npm run prepare:images`) ----------

test('all generated place photos use local responsive assets with credits', async () => {
  let photosChecked = 0;

  for (const { id: cityId } of cities) {
    const data = cityData.get(cityId);
    if (!data['image-catalog']) continue;
    const credits = await readJson(`data/cities/${cityId}/image-credits.json`);
    const photoRecords = data.details.flatMap(({ id, photos }) => photos.map((photo) => ({ id, photo })));
    photosChecked += photoRecords.length;
    assert.equal(photoRecords.length, credits.length, `${cityId}: every photo must have a credit record`);

    for (const { id, photo } of photoRecords) {
      assert.equal(typeof photo, 'object', `Photo for ${cityId}/${id} must contain responsive image metadata`);
      assert.ok(photo.src.startsWith(`assets/images/${cityId}/`), `Photo for ${cityId}/${id} must be local to its city`);
      assert.ok(photo.srcSet.includes('480w') && photo.srcSet.includes('960w') && photo.srcSet.includes('1600w'));
      await access(resolve(root, photo.src));
      for (const source of photo.srcSet.split(', ')) {
        const [assetPath] = source.split(' ');
        assert.ok(assetPath.startsWith(`assets/images/${cityId}/`));
        await access(resolve(root, assetPath));
      }
    }
    credits.forEach(({ author, license, sourcePage }) => {
      assert.ok(author, 'Every image must have an author or credited source');
      assert.ok(license, 'Every image must have a license');
      assert.ok(sourcePage.startsWith('https://commons.wikimedia.org/'));
    });
  }
  assert.ok(photosChecked > 0, 'the committed photos and credits are missing: run npm run prepare:images');
});

test('journey optionalData lists exactly the optional files each city has, so no 404s are requested', async () => {
  for (const city of cities) {
    const present = [];
    for (const name of [...OPTIONAL_CITY_DATASETS, 'tips']) if (await exists(`data/cities/${city.id}/${name}.json`)) present.push(name);
    assert.deepEqual([...(city.optionalData ?? [])].sort(), present.sort(), `optionalData of ${city.id}`);
  }
});

test('the four appointments already booked are on the map at their time', async () => {
  const places = async (city) => JSON.parse(await readFile(new URL(`../data/cities/${city}/places.json`, import.meta.url), 'utf8'));
  const booked = (list, id) => list.find((place) => place.id === id)?.booked?.time;
  const tokyo = await places('tokyo');
  const kyoto = await places('kyoto');
  assert.equal(booked(tokyo, 'pokepark'), '12:00'); // 9 dic, Pokémon Forest 12:00–13:00
  assert.equal(booked(kyoto, 'nintendo'), '16:00'); // 14 dic, Uji
  assert.equal(booked(tokyo, 'kabukiza'), '14:30'); // 21 dic, Ginza
  assert.equal(booked(tokyo, 'okta'), '17:00'); // 18 dic, Shibuya Hikarie 30F
  assert.equal(tokyo.find(({ id }) => id === 'pokepark').day, '9');
  assert.equal(kyoto.find(({ id }) => id === 'nintendo').day, '14');
  assert.equal(tokyo.find(({ id }) => id === 'kabukiza').day, '21');
  assert.equal(tokyo.find(({ id }) => id === 'okta').day, '18');
});

test('booked stops of «Día a día» are notices: «Cita fija» and when to be there', async () => {
  const itinerary = async (city) => JSON.parse(await readFile(new URL(`../data/cities/${city}/itinerary.json`, import.meta.url), 'utf8'));
  const booked = (data, key) => data.days.find((entry) => entry.key === key).detail.stops.filter((stop) => stop.booked);
  const tokyo = await itinerary('tokyo');
  const kyoto = await itinerary('kyoto');
  const [forest] = booked(tokyo, '9');
  const [nintendo] = booked(kyoto, '14');
  const [kabuki] = booked(tokyo, '21');
  const [okta, dinner] = booked(tokyo, '18');
  assert.deepEqual([forest.time, forest.booked.label, forest.booked.arrive], ['12:00–13:00', 'Cita fija', 'Franja de 12:00 a 13:00']);
  assert.deepEqual([nintendo.time, nintendo.booked.arrive], ['16:00', 'En la puerta a las 15:50']);
  assert.deepEqual([kabuki.time, kabuki.title, kabuki.booked.arrive], ['14:30', 'Kabuki en el Kabukiza', 'En la puerta a las 14:00']);
  assert.deepEqual([okta.time, okta.title, okta.booked.label, okta.booked.arrive], ['17:00–17:30', 'Cita en las oficinas de Okta', 'Cita fija', 'En Hikarie a las 16:45']);
  assert.deepEqual([dinner.title, dinner.booked.label, dinner.booked.arrive], ['Cena en Yakitori Tsukada (Shibuya)', 'Cena fija', 'Mesa y hora por confirmar']);
  assert.match(dinner.text, /sin confirmar/, 'address and table are not verified: say so');
  assert.ok(!(await itinerary('tokyo')).days.find((entry) => entry.key === '18').detail.stops.some((stop) => /Hoppy|Ichikawa|Shinpachi/.test(stop.title)), 'the old Asakusa dinner is gone from the 18th');
  for (const city of ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara']) {
    (await itinerary(city)).days.flatMap((entry) => entry.detail?.stops ?? []).filter((stop) => stop.booked)
      .forEach((stop) => assert.ok(stop.booked.label && typeof stop.booked.label === 'string', `${city} ${stop.title}: booked needs a label`));
  }
});

test('the map of the 9th has a point for every place of the shared itinerary', async () => {
  const tokyo = JSON.parse(await readFile(new URL('../data/cities/tokyo/places.json', import.meta.url), 'utf8'));
  const ninth = tokyo.filter(({ day }) => String(day).split(',').includes('9')).map(({ id }) => id).sort();
  assert.deepEqual(ninth, ['akihabara', 'ameyoko', 'asakura', 'daienji', 'isetatsu', 'kandamyojin', 'montbell', 'nezu', 'pokepark', 'scai', 'superpotato', 'yanaka', 'yanakaginza']);
});

test('9 dic: Montbell Okachimachi is an optional timed visit with its own pin', async () => {
  const read = async (name) => JSON.parse(await readFile(new URL(`../data/cities/tokyo/${name}.json`, import.meta.url), 'utf8'));
  const visit = (await read('itinerary')).days.find(({ key }) => key === '9').detail.stops.find(({ time }) => time === 'Opcional').visit;
  assert.match(visit.label, /18:10–18:55 · Montbell Okachimachi/);
  assert.match(visit.text, /10:00 a 21:00/);
  const store = (await read('places')).find(({ id }) => id === 'montbell');
  assert.deepEqual([store.day, store.lat, store.lng, store.pinApproximate], ['9', 35.7065, 139.7738, true]);
});

test('Yakitori Tsukada (18 dic dinner) is on the food list with its Dogenzaka address and pin', async () => {
  const food = JSON.parse(await readFile(new URL('../data/cities/tokyo/restaurants.json', import.meta.url), 'utf8'));
  const place = food.find(({ name }) => /Yakitori Tsukada/.test(name));
  assert.ok(place, 'the dinner has a card');
  assert.equal(place.day, '18');
  assert.equal(place.pinApproximate, true);
  assert.match(place.desc, /1-6-8 Dogenzaka/);
  assert.deepEqual([place.lat, place.lng], [35.657852, 139.698959]);
});

test('every place says whether it has an entrance fee, with the check date (the hotel and the Okta offices have none)', async () => {
  const { admissionBlock, checkedText } = await import('../js/modules/admission.js');
  for (const city of ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara']) {
    const places = JSON.parse(await readFile(new URL(`../data/cities/${city}/places.json`, import.meta.url), 'utf8'));
    for (const { id, type, admission, booked } of places) {
      const where = `${city}/${id}`;
      if (type === 'hotel' || id === 'okta') { assert.equal(admission, undefined, where); continue; }
      assert.ok(['free', 'paid', 'unverified'].includes(admission?.kind), where);
      assert.match(admission.checked, /^\d{4}-\d{2}-\d{2}$/, where);
      assert.ok(admission.label.length <= 34, `${where}: label too long for the map card`);
      if (admission.kind === 'unverified') assert.equal(admission.label, 'Precio sin verificar', where);
      else assert.ok(['official', 'guides', 'public'].includes(admission.source), where);
      if (booked && id !== 'okta') assert.match(admission.label, /entradas compradas/, where);
    }
  }
  assert.equal(checkedText({ kind: 'paid', source: 'official', checked: '2026-12-03' }), 'Comprobado el 3 dic 2026 en la web oficial');
  assert.equal(checkedText({ kind: 'unverified', checked: '2026-12-03' }), 'Revisado el 3 dic 2026: sin confirmar');
  assert.equal(admissionBlock(undefined), undefined);
});

test('summaries and map cards agree with the checked figures: teamLab 3.800 ¥, the 8:46 train on the 15th, Meiji checked on the official site', async () => {
  const json = async (path) => JSON.parse(await readFile(new URL(`../data/cities/${path}.json`, import.meta.url), 'utf8'));
  const places = await json('tokyo/places');
  const all = JSON.stringify([places, await json('tokyo/details'), await json('tokyo/extras'), await json('tokyo/itinerary')]);
  assert.doesNotMatch(all, /3\.600 ¥/);
  assert.match(places.find(({ id }) => id === 'teamlab').desc, /3\.800 ¥/);
  const { summaryNote } = await json('kyoto/itinerary');
  assert.match(summaryNote, /Mar 15: tren de las 8:46 a Osaka, para llegar a las 10:00/);
  assert.doesNotMatch(summaryNote, /13:15/);
  const meiji = places.find(({ id }) => id === 'meiji').admission;
  assert.deepEqual([meiji.source, meiji.checked], ['official', '2026-12-04']);
});

test('8 dic is only arrival: its map filter shows the hotel and nothing else', async () => {
  const [places, restaurants, city] = await Promise.all(['places', 'restaurants', 'city']
    .map(async (name) => JSON.parse(await readFile(new URL(`../data/cities/tokyo/${name}.json`, import.meta.url), 'utf8'))));
  const ofDay = (value) => [...places, ...restaurants].filter(({ day }) => day.split(',').includes(value)).map(({ id }) => id);
  assert.deepEqual(ofDay('8'), ['hotel']);
  ['kaminarimon', 'sensoji', 'asakusajinja'].forEach((id) => assert.equal(places.find((place) => place.id === id).day, '18'));
  assert.equal(city.map.dayFilters.find(({ value }) => value === '8').legend, '8 dic · llegada y hotel');
});
