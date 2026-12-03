// The converter sheet opened by the header button. Works offline with the last saved rate.
import { byId, h, setPressed } from './dom.js';
import { openOverlay, releaseOverlay } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { localISO } from './trip-status.js';
import { parseAmount, convert, formatAmount, formatRate, shortDate, readRates, writeRates, isStale, fetchRate, validRate, keyboardInset } from './currency.js';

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

  const active = () => rates.manual ?? rates.auto;
  const online = () => win.navigator.onLine !== false;

  function renderResult() {
    const amount = parseAmount(input.value);
    const rate = active()?.rate;
    const to = NAMES[from].other;
    byId('currency-result').textContent = amount === null || !rate ? '—' : formatAmount(convert(amount, rate, from), to);
    setPressed([...byId('currency-quick').children], (chip) => Number(chip.dataset.amount) === amount);
  }

  function render() {
    const here = NAMES[from];
    const there = NAMES[here.other];
    byId('currency-from').textContent = `${here.label} (${here.symbol})`;
    byId('currency-symbol').textContent = here.symbol;
    byId('currency-to').textContent = `${there.label} (${there.symbol})`;
    byId('currency-swap-label').textContent = `Invertir: ${there.symbol} → ${here.symbol}`;
    input.setAttribute('inputmode', here.mode);
    byId('currency-quick').replaceChildren(...here.quick.map((amount) => h('button', {
      type: 'button', class: 'filter', dataset: { amount }, 'aria-pressed': 'false',
      onclick: () => { input.value = String(amount); input.blur(); renderResult(); }
    }, formatAmount(amount, from).replace(',00', ''))));
    const rate = active();
    byId('currency-rate-line').textContent = rate
      ? `1 € = ¥${formatRate(rate.rate)} · ${rates.manual ? 'tasa a mano del' : 'tasa de'} ${shortDate(rate.date)}`
      : 'Aún no hay ninguna tasa guardada.';
    byId('currency-use-auto').hidden = !(rates.manual && rates.auto);
    byId('currency-manual-toggle').hidden = !rate;
    byId('currency-manual-toggle').setAttribute('aria-expanded', String(manualOpen));
    manualForm.hidden = Boolean(rate) && !manualOpen;
    byId('currency-refresh').disabled = Boolean(loading);
    byId('currency-refresh').textContent = loading ? 'Actualizando…' : 'Actualizar tasa';
    renderResult();
  }

  /** Downloads the rate. `asked` = the person pressed the button, so say what happened. A manual rate stays in charge. */
  function refresh({ asked = false } = {}) {
    if (!online()) {
      if (asked || !active()) status.textContent = active() ? 'Sin conexión: se usa la tasa guardada.' : 'Sin conexión. Pon la tasa a mano o vuelve a intentarlo con internet.';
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
      if (ok) status.textContent = asked ? (rates.manual ? 'Tasa descargada. Sigue en uso la tuya.' : 'Tasa actualizada.') : '';
      else if (asked || !active()) status.textContent = 'No se ha podido descargar la tasa.';
      render();
    });
  }

  // iOS draws the keyboard over the page: lift the sheet by its height while it is open.
  const viewport = win.visualViewport;
  function fit() {
    const inset = sheet.hidden ? 0 : keyboardInset(win.innerHeight, viewport);
    sheet.style.bottom = inset ? `${inset}px` : '';
    sheet.style.maxHeight = inset ? `${Math.round(viewport.height) - 8}px` : '';
  }
  viewport?.addEventListener('resize', fit);
  viewport?.addEventListener('scroll', fit);

  function open() {
    rates = readRates(storage);
    manualOpen = false;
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
    fit();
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
    from = NAMES[from].other;
    try { storage?.setItem(FROM_KEY, from); } catch { /* ignore */ }
    input.value = '';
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
