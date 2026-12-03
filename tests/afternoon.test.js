// Fixed mornings and afternoons to choose (V14.22): the data follows the rule, and «Pedir ideas a una IA» builds its text from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildPrompt, seenPlaces, dateWords, afternoonStop } from '../js/modules/afternoon.js';
import { parseStartMinutes, stopPlace } from '../js/modules/today.js';

const read = async (city) => JSON.parse(await readFile(new URL(`../data/cities/${city}/itinerary.json`, import.meta.url), 'utf8'));
const cities = Object.fromEntries(await Promise.all(['tokyo', 'hakone', 'kyoto', 'osaka', 'nara'].map(async (id) => [id, await read(id)])));
const day = (city, key) => cities[city].days.find((entry) => entry.key === key);
const THEMED = { tokyo: ['19', '20', '21', '22'], kyoto: ['11', '12', '13', '14'], osaka: ['15', '16'], nara: ['17'], hakone: [] };

test('city days have one «Tarde a elegir»; travel days keep a fixed plan (the 15th arrives in Osaka at 10:00, so it has one)', () => {
  for (const [city, itinerary] of Object.entries(cities)) {
    for (const entry of itinerary.days.filter((item) => item.detail)) {
      const count = entry.detail.stops.filter((stop) => stop.afternoon).length;
      assert.equal(count, THEMED[city].includes(entry.key) ? 1 : 0, `${city} ${entry.key}`);
    }
  }
});

test('every afternoon has 2–6 themes, exactly one recommended, and places with a line each', () => {
  for (const [city, keys] of Object.entries(THEMED)) {
    for (const key of keys) {
      const { afternoon, title, text } = afternoonStop(day(city, key));
      assert.equal(title, 'Tarde a elegir');
      assert.ok(text && afternoon.area, `${city} ${key}: text and area`);
      assert.ok(afternoon.themes.length >= 2 && afternoon.themes.length <= 6, `${city} ${key}: ${afternoon.themes.length} themes`);
      assert.equal(afternoon.themes.filter((theme) => theme.recommended).length, 1, `${city} ${key}: one recommended theme`);
      afternoon.themes.forEach((theme) => {
        assert.ok(theme.name && theme.options.length >= 2 && theme.options.length <= 5, `${city} ${key} «${theme.name}»`);
        theme.options.forEach((option) => assert.ok(option.name && option.text, `${city} ${key} «${theme.name}»: ${option.name}`));
      });
    }
  }
});

test('each aquarium is an afternoon theme on the day that fits it, with its December hours', () => {
  for (const [city, key, name] of [['tokyo', '19', 'Sunshine'], ['tokyo', '22', 'Sumida'], ['kyoto', '13', 'Acuario de Kioto'], ['osaka', '15', 'Kaiyukan'], ['osaka', '16', 'Kaiyukan']]) {
    const theme = afternoonStop(day(city, key)).afternoon.themes.find((item) => /^Acuario/.test(item.name));
    assert.ok(theme && !theme.recommended, `${city} ${key}: an optional aquarium theme`);
    assert.match(theme.options[0].name, new RegExp(name));
    assert.match(theme.options[0].hours, /\d{1,2}:\d{2}–\d{2}:\d{2}/);
  }
});

test('the morning is fixed until 13:00 with lunch; booked days and arrivals are the exceptions', () => {
  const regular = { tokyo: ['19', '20', '22'], kyoto: ['12', '13'], osaka: ['15'] };
  for (const [city, keys] of Object.entries(regular)) {
    for (const key of keys) {
      const stops = day(city, key).detail.stops;
      const index = stops.indexOf(afternoonStop(day(city, key)));
      assert.equal(parseStartMinutes(stops[index].time), 13 * 60, `${city} ${key}: the afternoon starts at 13:00`);
      assert.match(stops[index - 1].title, /^(Comida|Curry)/, `${city} ${key}: lunch closes the morning`);
      assert.ok(parseStartMinutes(stops[0].time) >= 8 * 60, `${city} ${key}: nothing before 8:00`);
    }
  }
  // Exceptions: the booked appointment (14, 21) and the arrival from Hakone (11) move the afternoon; the 9th has no afternoon to choose.
  assert.equal(afternoonStop(day('tokyo', '9')), null, 'the 9th follows the shared itinerary: a fixed afternoon');
  assert.equal(parseStartMinutes(afternoonStop(day('tokyo', '21')).time), 17 * 60 + 30);
  assert.equal(parseStartMinutes(afternoonStop(day('kyoto', '14')).time), 14 * 60);
  assert.equal(parseStartMinutes(afternoonStop(day('kyoto', '11')).time), 16 * 60 + 30);
});

test('a military-museums theme where Victor asked for it, with its warning', () => {
  const themes = (city, key) => afternoonStop(day(city, key)).afternoon.themes;
  for (const [city, key] of [['tokyo', '19'], ['tokyo', '20'], ['tokyo', '22'], ['kyoto', '12'], ['osaka', '16']]) {
    const military = themes(city, key).find((theme) => /militar/i.test(theme.name));
    assert.ok(military, `${city} ${key}`);
    assert.ok(military.warning, `${city} ${key}: the warning explains the point of view`);
  }
});

test('dates in words follow the calendar, not the phone', () => {
  assert.deepEqual(dateWords('2026-12-20'), { weekday: 'domingo', long: '20 de diciembre de 2026' });
  assert.equal(dateWords('2026-12-09').weekday, 'miércoles');
});

test('the AI text carries the day, the afternoon, the booking and the plan of other days, and nothing private', () => {
  const tokyo = cities.tokyo;
  const d21 = day('tokyo', '21');
  const theme = afternoonStop(d21).afternoon.themes[0];
  const text = buildPrompt({ itinerary: tokyo, day: d21, theme });
  assert.match(text, /^Actúa como guía local en Tokio\. Somos 6 adultos/);
  assert.match(text, /Hoy es lunes 21 de diciembre de 2026\./);
  assert.match(text, /Esta mañana: Meiji Jingu, Harajuku, Shibuya/);
  assert.match(text, /Quedamos libres desde las 17:30, en Ginza/);
  assert.match(text, /Dormimos en Asakusa\./);
  assert.match(text, /Cita fija que no podemos mover: Kabuki en el Kabukiza a las 14:30 \(en la puerta a las 14:00\)\./);
  assert.match(text, new RegExp(`Esta tarde queremos: ${theme.name.toLowerCase()}`));
  assert.match(text, /anochece hacia las 16:30/);
  assert.match(text, /Es lunes: la mayoría de los museos cierran\./);
  assert.match(text, /no lo repitas: .*Jimbocho/);
  assert.ok(!/no lo repitas: [^\n]*Meiji Jingu/.test(text), 'the same day is not listed as seen');
  assert.ok(!/PIN|localizador|código de reserva/i.test(text));
  const withIdea = buildPrompt({ itinerary: tokyo, day: d21, theme, idea: '  una tienda de cuchillos  ' });
  assert.match(withIdea, /Esta tarde queremos: una tienda de cuchillos\./);
  const d12 = day('kyoto', '12');
  assert.match(buildPrompt({ itinerary: cities.kyoto, day: d12, theme: afternoonStop(d12).afternoon.themes[0] }), /A las 17:00 tenemos: Kōdai-ji · iluminación nocturna\./);
});

test('seen places skip the hotel and the afternoon placeholder', () => {
  const seen = seenPlaces(cities.tokyo, '19');
  assert.ok(seen.includes('Meiji Jingu') && !seen.includes('Jimbocho'));
  assert.ok(!seen.some((name) => /^(Hotel|Tarde a elegir)/.test(name)));
});

test('«Cómo llegar» from the Hoy card goes to the first place of the recommended theme', () => {
  assert.equal(stopPlace(afternoonStop(day('kyoto', '11'))), 'Mercado Nishiki');
  assert.equal(stopPlace(afternoonStop(day('kyoto', '13'))), 'Kinkaku-ji');
});

test('copying: the Clipboard API first, then the select-and-copy way iOS accepts, and false only when both fail', async () => {
  const { copy } = await import('../js/modules/afternoon-ui.js');
  const field = () => ({ value: 'hola', readOnly: false, calls: [], focus() { this.calls.push('focus'); }, setSelectionRange(a, b) { this.calls.push(`select ${a}-${b}`); } });
  const doc = (result) => ({ execCommand: (command) => { if (result instanceof Error) throw result; return command === 'copy' && result; } });
  let written = '';
  assert.equal(await copy('hola', field(), doc(false), { clipboard: { writeText: async (text) => { written = text; } } }), true);
  assert.equal(written, 'hola');
  const area = field();
  assert.equal(await copy('hola', area, doc(true), { clipboard: { writeText: async () => { throw new Error('denied'); } } }), true);
  assert.deepEqual(area.calls, ['focus', 'select 0-4']);
  assert.equal(area.readOnly, false, 'the field is editable again');
  assert.equal(await copy('hola', field(), doc(true), {}), true, 'no Clipboard API at all (old iOS): the classic way');
  assert.equal(await copy('hola', field(), doc(false), {}), false);
  assert.equal(await copy('hola', field(), doc(new Error('no')), {}), false);
});
