// «Tarde a elegir»: the theme chips of a day, the places of the chosen theme, and the «Pedir ideas a una IA» sheet
// (an editable text that is copied to paste into Gemini, ChatGPT or Claude; the app never calls an AI itself).
import { byId, h } from './dom.js';
import { buildPrompt } from './afternoon.js';
import { openOverlay, releaseOverlay, whenOverlaySettled } from './overlay-history.js';
import { enableSheetDrag } from './sheet-drag.js';
import { keepAboveKeyboard } from './keyboard-sheet.js';

export const COPIED_KEY = 'ai-ideas-copied'; // once something was copied, the 1·2·3 steps are no longer shown
const readFlag = () => { try { return localStorage.getItem(COPIED_KEY) === '1'; } catch { return false; } };
const writeFlag = () => { try { localStorage.setItem(COPIED_KEY, '1'); } catch { /* blocked */ } };
const HINT = 'Pégalo en Gemini o ChatGPT con la búsqueda web activada. Comprobad los horarios en los enlaces oficiales.';
let sheet = null; // { open(context) } once initAiSheet ran

function themePanel(theme) {
  return h('div', { class: 'afternoon-panel' },
    theme.recommended && h('p', { class: 'afternoon-rec' }, 'Recomendada para hoy'),
    theme.warning && h('p', { class: 'afternoon-warning' }, theme.warning),
    h('ul', { class: 'afternoon-options' }, theme.options.map((option) =>
      h('li', {}, h('strong', {}, option.name), h('span', {}, option.text), option.hours && h('span', { class: 'afternoon-hours' }, option.hours)))));
}

/** The body of an afternoon stop: chips (one per theme, the recommended one first and chosen), its places and the AI button. */
export function renderAfternoon(stop, { itinerary, day }) {
  const themes = stop.afternoon.themes;
  let chosen = Math.max(0, themes.findIndex((theme) => theme.recommended));
  const panel = h('div', { class: 'afternoon-panel-box' });
  const chips = h('div', { class: 'afternoon-chips', role: 'group', 'aria-label': 'Temáticas de la tarde' });
  const draw = () => {
    chips.replaceChildren(...themes.map((theme, index) => h('button', {
      type: 'button', class: `afternoon-chip${theme.recommended ? ' is-recommended' : ''}`, 'aria-pressed': String(index === chosen),
      onclick: () => { chosen = index; draw(); }
    }, theme.name, theme.recommended && h('span', { class: 'afternoon-star', 'aria-hidden': 'true' }, '★'), theme.recommended && h('span', { class: 'visually-hidden' }, ' (recomendada)'))));
    panel.replaceChildren(themePanel(themes[chosen]));
  };
  draw();
  return h('div', { class: 'afternoon' },
    chips,
    panel,
    h('button', { type: 'button', class: 'ai-button', onclick: (event) => sheet?.open({ itinerary, day, theme: themes[chosen], from: event.currentTarget }) }, 'Pedir ideas a una IA'));
}

/**
 * Copies the text. First the Clipboard API (needs https and the tap that called us); if the browser refuses, the classic way that
 * iOS Safari also accepts: the field, made read-only so no keyboard opens, is selected from start to end and copied with execCommand.
 */
export async function copy(text, area, doc = document, nav = navigator) {
  try {
    if (!nav.clipboard?.writeText) throw new Error('no clipboard');
    await nav.clipboard.writeText(text);
    return true;
  } catch {
    const wasReadOnly = area.readOnly;
    try {
      area.readOnly = true;
      area.focus({ preventScroll: true });
      area.setSelectionRange(0, area.value.length);
      return doc.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.readOnly = wasReadOnly; // the text stays selected, so a long press can still copy it if everything failed
    }
  }
}

/** Wires the sheet of index.html once. */
export function initAiSheet() {
  const box = byId('ai-sheet');
  const scrim = byId('ai-scrim');
  const idea = byId('ai-idea');
  const area = byId('ai-prompt');
  const hint = byId('ai-hint');
  let context = null;
  let opener = null;
  const fill = () => { area.value = buildPrompt({ ...context, idea: idea.value }); };
  function close({ fromHistory = false } = {}) {
    if (box.hidden) return;
    box.hidden = true; scrim.hidden = true;
    document.body.classList.remove('has-weather-sheet');
    if (!fromHistory) releaseOverlay('ai');
    const back = opener;
    back?.focus({ preventScroll: true });
    whenOverlaySettled().then(() => setTimeout(() => back?.focus({ preventScroll: true }), 0)); // the Back that removes the sheet's history entry drops the focus
  }
  sheet = {
    open(next) {
      context = next;
      opener = next.from ?? null;
      byId('ai-sheet-title').textContent = 'Pedir ideas a una IA';
      byId('ai-sheet-sub').textContent = `${next.day.quick.date} · ${next.theme ? next.theme.name : 'Tarde'}`;
      idea.value = '';
      hint.textContent = HINT;
      byId('ai-steps').hidden = readFlag();
      document.querySelectorAll('#ai-copy, #ai-copy-top').forEach((button) => { if (button.dataset.label) button.textContent = button.dataset.label; });
      fill();
      const wasHidden = box.hidden;
      box.hidden = false; scrim.hidden = false;
      document.body.classList.add('has-weather-sheet');
      if (wasHidden) openOverlay('ai', () => close({ fromHistory: true }));
      byId('ai-close').focus();
    }
  };
  idea.addEventListener('input', fill); // «Mi idea» takes the place of the theme; it rewrites the text
  let resetLabels = null;
  const onCopy = async () => {
    const copied = await copy(area.value, area);
    hint.textContent = copied ? 'Copiado. Ahora pégalo en Gemini o ChatGPT.' : 'No se ha podido copiar: el texto está seleccionado, cópialo a mano.';
    if (!copied) return;
    writeFlag(); // the steps stay this time and are gone the next one
    for (const button of copyButtons) button.textContent = 'Copiado ✓';
    clearTimeout(resetLabels);
    resetLabels = setTimeout(() => { copyButtons.forEach((button) => { button.textContent = button.dataset.label; }); }, 2500);
  };
  const copyButtons = [byId('ai-copy-top'), byId('ai-copy')];
  copyButtons.forEach((button) => { button.dataset.label = button.textContent; button.addEventListener('click', onCopy); });
  byId('ai-close').addEventListener('click', () => close());
  scrim.addEventListener('click', () => close());
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !box.hidden) close(); });
  enableSheetDrag(box, { close: () => close(), regions: [box.querySelector('.weather-sheet-head')] });
  keepAboveKeyboard(box);
}
