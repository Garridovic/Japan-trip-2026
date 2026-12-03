// Yen <-> euro: parsing, conversion, the saved rate and its download. No DOM here (see currency-ui.js).
// The rate is "how many yen is 1 euro". It comes from Frankfurter (free, no key, CORS open); the request carries no user data.
// Two rates are kept on the device: the last downloaded one and, optionally, one typed by hand (which wins until removed).
// With neither, the reserve rate shipped with the code (currency-fallback.js) is used; it is never saved.

export const RATE_URL = 'https://api.frankfurter.dev/v2/rate/EUR/JPY';
export const RATE_KEY = 'currency-rate-v1';
export const MAX_AGE_MS = 12 * 60 * 60 * 1000; // the published rate changes once a day
const TIMEOUT_MS = 8000;

export const validRate = (value) => Number.isFinite(value) && value >= 50 && value <= 1000; // rejects typos and broken answers

/** Reads what a person types: "1500", "1.500", "12,50", "12.5". Returns null when it is not an amount. */
export function parseAmount(text) {
  let value = String(text ?? '').replace(/[\s¥€]/g, '');
  if (value.includes(',')) value = value.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  return /^(\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : null;
}

/** `from` is the currency of `amount`: 'JPY' gives euros, 'EUR' gives yen. */
export const convert = (amount, rate, from) => (from === 'JPY' ? amount / rate : amount * rate);

const formats = {
  JPY: new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: 'always' }),
  EUR: new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' })
};
export const formatAmount = (value, currency) => (currency === 'JPY' ? `¥${formats.JPY.format(value)}` : `${formats.EUR.format(value)} €`);
export const formatRate = (rate) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(rate);

/** "2026-12-03" -> "03/12" */
export const shortDate = (iso) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? ''); return m ? `${m[2]}/${m[1]}` : ''; };

/** "2026-12-03" -> "03/12/2026" */
export const fullDate = (iso) => (shortDate(iso) ? `${shortDate(iso)}/${iso.slice(0, 4)}` : '');

/** The rate to convert with: typed by hand, else downloaded, else the reserve one. `source` says which. */
export function pickRate({ auto, manual }, fallback) {
  if (manual) return { ...manual, source: 'manual' };
  if (auto) return { ...auto, source: 'auto' };
  return { ...fallback, source: 'fallback' };
}

const entry = (value) => (value && validRate(value.rate) && typeof value.date === 'string' ? value : null);

export function readRates(storage) {
  try {
    const saved = JSON.parse(storage.getItem(RATE_KEY) ?? '{}');
    return { auto: entry(saved.auto), manual: entry(saved.manual) };
  } catch { return { auto: null, manual: null }; }
}

export function writeRates(storage, rates) {
  try { storage.setItem(RATE_KEY, JSON.stringify(rates)); } catch { /* private mode: the rate lasts this visit */ }
}

export const isStale = (auto, now = Date.now()) => !auto || !(now - auto.fetchedAt < MAX_AGE_MS);

export async function fetchRate({ fetchImpl = fetch, now = Date.now() } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(RATE_URL, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`rate: HTTP ${response.status}`);
    const body = await response.json();
    if (!validRate(body?.rate) || !shortDate(body.date)) throw new Error('rate: unexpected answer');
    return { rate: body.rate, date: body.date, fetchedAt: now };
  } finally { clearTimeout(timer); }
}

/** The text for the field after inverting the direction: the converted amount, written as a person would type it. */
export function swapAmount(text, rate, from) {
  const amount = parseAmount(text);
  if (amount === null || !rate) return '';
  const value = convert(amount, rate, from);
  return from === 'JPY' ? value.toFixed(2).replace(/\.00$/, '').replace('.', ',') : String(Math.round(value));
}
