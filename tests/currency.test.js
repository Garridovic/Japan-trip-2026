import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseAmount, convert, formatAmount, shortDate, validRate, readRates, writeRates, isStale, fetchRate, swapAmount, fullDate, pickRate, RATE_URL, MAX_AGE_MS } from '../js/modules/currency.js';
import { FALLBACK_RATE } from '../js/modules/currency-fallback.js';

const memoryStorage = () => { const data = {}; return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); }, data }; };
const answer = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });

test('amounts are read the Spanish way and with a dot decimal', () => {
  for (const [text, value] of [['1500', 1500], ['1.500', 1500], ['1.234.567', 1234567], ['12,50', 12.5], ['12.5', 12.5], ['1.234,5', 1234.5], ['¥ 3 000', 3000], ['20 €', 20], [',5', 0.5]]) assert.equal(parseAmount(text), value, text);
  for (const text of ['', 'abc', '-3', '1,2,3', null]) assert.equal(parseAmount(text), null, String(text));
});

test('conversion goes both ways and is formatted per currency', () => {
  assert.equal(formatAmount(convert(1750, 175, 'JPY'), 'EUR'), '10,00 €');
  assert.equal(formatAmount(convert(10, 175.17, 'EUR'), 'JPY'), '¥1.752');
  assert.equal(shortDate('2026-12-03'), '03/12');
  assert.equal(shortDate('nope'), '');
});

test('only plausible rates are accepted', () => {
  for (const rate of [50, 175.17, 1000]) assert.ok(validRate(rate));
  for (const rate of [0, 1.75, 17500, NaN, null, '175']) assert.equal(validRate(rate), false, String(rate));
});

test('the downloaded and the manual rate are kept apart; broken storage is ignored', () => {
  const storage = memoryStorage();
  assert.deepEqual(readRates(storage), { auto: null, manual: null });
  const rates = { auto: { rate: 175.17, date: '2026-12-02', fetchedAt: 5 }, manual: { rate: 170, date: '2026-12-03' } };
  writeRates(storage, rates);
  assert.deepEqual(readRates(storage), rates);
  storage.setItem('currency-rate-v1', '{"auto":{"rate":3}}');
  assert.deepEqual(readRates(storage), { auto: null, manual: null });
  storage.setItem('currency-rate-v1', 'null');
  assert.deepEqual(readRates(storage), { auto: null, manual: null });
  assert.deepEqual(readRates(null), { auto: null, manual: null });
  assert.doesNotThrow(() => writeRates(null, rates));
});

test('a rate is stale after twelve hours', () => {
  assert.ok(isStale(null));
  assert.equal(isStale({ fetchedAt: 1000 }, 1000 + MAX_AGE_MS - 1), false);
  assert.ok(isStale({ fetchedAt: 1000 }, 1000 + MAX_AGE_MS));
});

test('the download sends no user data and rejects bad answers', async () => {
  let call;
  const rate = await fetchRate({ now: 7, fetchImpl: async (url, options) => { call = { url, options }; return answer({ date: '2026-12-03', base: 'EUR', quote: 'JPY', rate: 174.88 })(); } });
  assert.deepEqual(rate, { rate: 174.88, date: '2026-12-03', fetchedAt: 7 });
  assert.equal(call.url, RATE_URL);
  assert.equal(new URL(call.url).search, '');
  assert.equal(call.options.credentials, 'omit');
  assert.equal(call.options.referrerPolicy, 'no-referrer');
  await assert.rejects(fetchRate({ fetchImpl: answer({}, false) }));
  await assert.rejects(fetchRate({ fetchImpl: answer({ date: '2026-12-03', rate: 0 }) }));
});

test('the reserve rate is plausible, dated and only used with nothing else', () => {
  assert.ok(validRate(FALLBACK_RATE.rate));
  assert.match(fullDate(FALLBACK_RATE.date), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(fullDate('2026-12-03'), '03/12/2026');
  assert.equal(fullDate('nope'), '');
  const auto = { rate: 170, date: '2026-12-02', fetchedAt: 1 };
  const manual = { rate: 160, date: '2026-12-03' };
  assert.equal(pickRate({ auto: null, manual: null }, FALLBACK_RATE).source, 'fallback');
  assert.equal(pickRate({ auto, manual: null }, FALLBACK_RATE).source, 'auto');
  assert.deepEqual(pickRate({ auto, manual }, FALLBACK_RATE), { ...manual, source: 'manual' });
});

test('inverting the direction carries the converted amount into the field', () => {
  assert.equal(swapAmount('1750', 175, 'JPY'), '10');
  assert.equal(swapAmount('1000', 175, 'JPY'), '5,71');
  assert.equal(swapAmount('12,5', 175, 'EUR'), '2188');
  assert.equal(swapAmount('', 175, 'JPY'), '');
  assert.equal(swapAmount('1000', undefined, 'JPY'), '');
});

test('the header shows the converter; the theme button is only a hidden fallback; fields are numeric', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="currency-button"/);
  assert.match(html, /id="theme-button" hidden/);
  assert.match(html, /id="currency-input" type="text" inputmode="numeric"/);
  assert.match(html, /id="currency-manual-rate" type="text" inputmode="decimal"/);
});
