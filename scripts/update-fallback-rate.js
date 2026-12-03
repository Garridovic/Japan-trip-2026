// Refreshes the built-in reserve rate (js/modules/currency-fallback.js) with today's rate. Run `npm run build:offline` afterwards.
import { readFile, writeFile } from 'node:fs/promises';
import { fetchRate } from '../js/modules/currency.js';

const file = new URL('../js/modules/currency-fallback.js', import.meta.url);
const { rate, date } = await fetchRate();
const source = await readFile(file, 'utf8');
await writeFile(file, source.replace(/Object\.freeze\(\{[^}]*\}\)/, `Object.freeze({ rate: ${rate}, date: '${date}' })`));
console.log(`Reserve rate: 1 EUR = ${rate} JPY (${date}).`);
