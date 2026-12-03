// The converter sheet opened by the header button. Works offline with the last saved rate.
import { byId, h, setPressed } from './dom.js';
import { openOverlay, releaseOverlay } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { localISO } from './trip-status.js';
import { parseAmount, convert, formatAmount, formatRate, shortDate, fullDate, pickRate, readRates, writeRates, isStale, fetchRate, validRate, swapAmount } from './currency.js';
import { FALLBACK_RATE } from './currency-fallback.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';

const NAMES = { JPY: { label: 'Yenes', symbol: '¥', other: 'EUR', mode: 'numeric', quick: [500, 1000, 3000, 10000] }, EUR: { label: 'Euros', symbol: '€', other: 'JPY', mode: 'decimal', quick: [5, 10, 20, 50] } };
const FROM_KEY = 'currency-from';
const START_DELAY_MS = 2500; // the first download waits until the guide has drawn

export function initCurrency({ win = window } = {}) {
  const button = byId('currency-button');
  const sheet = byId('currency-sheet');
  if (!button || !sheet) return;
  const scrim = byId('currency-scrim');
  const input = byId('currency-input');
  const manualForm = byId('currency-manual');
  const manualInput = byId('currency-manual-rate');
  const status = byId('currency-status');
  let storage = null;
  try { storage = win.localStorage; } catch { /* blocked */ }
  let rates = readRates(storage);
  let from = 'JPY';
  try { if (storage?.getItem(FROM_KEY) === 'EUR') from = 'EUR'; } catch { /* ignore */ }
  let manualOpen = false;
  let loading = null;
  let failed = false; // the last attempt did not bring a rate: the button offers to retry
  let swapped = null; // { shown, original }: inverting twice gives back exactly what was typed

  const active = () => pickRate(rates, FALLBACK_RATE);
  const hasOwnRate = () => Boolean(rates.manual ?? rates.auto);
  const online = () => win.navigator.onLine !== false;

  function renderResult() {
    const amount = parseAmount(input.value);
    const { rate } = active();
    const to = NAMES[from].other;
    byId('currency-result').textContent = amount === null ? '—' : formatAmount(convert(amount, rate, from), to);
    setPressed([...byId('currency-quick').children], (chip) => Number(chip.dataset.amount) === amount);
  }

  function render() {
    const here = NAMES[from];
    const there = NAMES[here.other];
    byId('currency-from').textContent = `${here.label} (${here.symbol})`;
    byId('currency-symbol').textContent = here.symbol;
    byId('currency-to').textContent = `${there.label} (${there.symbol})`;
    byId('currency-swap').setAttribute('aria-label', `Invertir: ${there.symbol} → ${here.symbol}`);
    input.setAttribute('inputmode', here.mode);
    byId('currency-quick').replaceChildren(...here.quick.map((amount) => h('button', {
      type: 'button', class: 'filter', dataset: { amount }, 'aria-pressed': 'false',
      onclick: () => { input.value = String(amount); input.blur(); renderResult(); }
    }, formatAmount(amount, from).replace(',00', ''))));
    const rate = active();
    const line = byId('currency-rate-line');
    const value = `1 € = ¥${formatRate(rate.rate)}`;
    line.textContent = rate.source === 'fallback'
      ? `${value} · tasa aproximada de reserva (${fullDate(rate.date)}), sin actualizar`
      : `${value} · ${rate.source === 'manual' ? 'tasa a mano del' : 'tasa de'} ${shortDate(rate.date)}`;
    line.classList.toggle('is-fallback', rate.source === 'fallback');
    byId('currency-use-auto').hidden = !(rates.manual && rates.auto);
    byId('currency-manual-toggle').setAttribute('aria-expanded', String(manualOpen));
    manualForm.hidden = !manualOpen;
    byId('currency-refresh').disabled = Boolean(loading);
    byId('currency-refresh').textContent = loading ? 'Actualizando…' : failed ? 'Reintentar' : 'Actualizar tasa';
    renderResult();
  }

  const inUse = () => (rates.manual ? 'tu tasa a mano' : rates.auto ? 'la tasa guardada' : 'la tasa aproximada de reserva');

  /** Downloads the rate. `asked` = the person pressed the button, so say what happened. A manual rate stays in charge. */
  function refresh({ asked = false } = {}) {
    if (!online()) {
      failed = true;
      if (asked || !hasOwnRate()) status.textContent = `Sin conexión: se usa ${inUse()}.${hasOwnRate() ? '' : ' Reintenta con internet.'}`;
      render();
      return Promise.resolve();
    }
    loading ??= fetchRate().then((auto) => {
      rates = { ...rates, auto };
      writeRates(storage, rates);
      return true;
    }, () => false).finally(() => { loading = null; });
    const request = loading;
    render();
    return request.then((ok) => {
      failed = !ok;
      if (ok) status.textContent = asked ? (rates.manual ? 'Tasa descargada. Sigue en uso la tuya.' : 'Tasa actualizada.') : '';
      else if (asked || !hasOwnRate()) status.textContent = `No se ha podido descargar la tasa: se usa ${inUse()}.`;
      render();
    });
  }

  keepAboveKeyboard(sheet, { win });

  function open() {
    rates = readRates(storage);
    manualOpen = false;
    failed = false;
    status.textContent = '';
    sheet.hidden = false; scrim.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    win.document.body.classList.add('has-weather-sheet');
    openOverlay('currency', () => close({ fromHistory: true }));
    render();
    byId('currency-close').focus();
    if (isStale(rates.auto)) refresh();
  }
  function close({ fromHistory = false } = {}) {
    if (sheet.hidden) return;
    sheet.hidden = true; scrim.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    win.document.body.classList.remove('has-weather-sheet');
    if (!fromHistory) releaseOverlay('currency');
    button.focus();
  }

  button.addEventListener('click', () => (sheet.hidden ? open() : close()));
  byId('currency-close').addEventListener('click', () => close());
  scrim.addEventListener('click', () => close());
  win.document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !sheet.hidden) close(); });
  enableSheetDrag(sheet, { close: () => close(), regions: [sheet.querySelector('.weather-sheet-head')] });
  input.addEventListener('input', renderResult);
  byId('currency-form').addEventListener('submit', (event) => { event.preventDefault(); input.blur(); });
  byId('currency-swap').addEventListener('click', () => {
    const typed = input.value;
    const shown = swapped?.shown === typed ? swapped.original : swapAmount(typed, active().rate, from);
    swapped = { shown, original: typed };
    from = NAMES[from].other;
    try { storage?.setItem(FROM_KEY, from); } catch { /* ignore */ }
    input.value = shown;
    render();
  });
  byId('currency-refresh').addEventListener('click', () => refresh({ asked: true }));
  byId('currency-manual-toggle').addEventListener('click', () => { manualOpen = !manualOpen; render(); if (manualOpen) manualInput.focus(); });
  manualForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const rate = parseAmount(manualInput.value);
    if (!validRate(rate)) { status.textContent = 'Escribe cuántos yenes es 1 euro, por ejemplo 175.'; return; }
    rates = { ...rates, manual: { rate, date: localISO(new Date()) } };
    writeRates(storage, rates);
    manualInput.value = '';
    manualInput.blur();
    manualOpen = false;
    status.textContent = 'Tasa guardada en este dispositivo.';
    render();
  });
  byId('currency-use-auto').addEventListener('click', () => {
    rates = { ...rates, manual: null };
    writeRates(storage, rates);
    status.textContent = '';
    render();
    if (isStale(rates.auto)) refresh();
  });

  // Save a rate early, so there is one when the connection is gone.
  const warm = () => { rates = readRates(storage); if (online() && isStale(rates.auto)) refresh(); };
  win.setTimeout(warm, START_DELAY_MS);
  win.addEventListener('online', warm);
}
