// Colour theme: "auto" follows the phone (prefers-color-scheme), "light" / "dark" force it.
// The choice lives in localStorage ("theme"). An inline script in index.html applies it before the first paint (no flash);
// The choice is made in «Cuenta y ajustes» (see setting()). Only when there is no account panel does the header show its own
// button with a popover (see showButton()). Colours themselves live in assets/theme.css.
import { h } from './dom.js';
import { enableSheetDrag } from './sheet-drag.js';

export const THEME_KEY = 'theme';
export const THEMES = ['auto', 'light', 'dark'];
export const THEME_LABELS = { auto: 'automática', light: 'clara', dark: 'oscura' };
export const THEME_COLORS = { light: '#F7F5F0', dark: '#0E1A21' };

export const normalizeTheme = (value) => (value === 'light' || value === 'dark' ? value : 'auto');

export function readTheme(storage) {
  try { return normalizeTheme(storage.getItem(THEME_KEY)); } catch { return 'auto'; }
}

export function writeTheme(storage, theme) {
  try {
    if (normalizeTheme(theme) === 'auto') storage.removeItem(THEME_KEY);
    else storage.setItem(THEME_KEY, theme);
  } catch { /* private mode: the choice still applies to this visit */ }
}

/** Sets or clears <html data-theme>. Returns the normalized theme. */
export function applyTheme(root, theme) {
  const value = normalizeTheme(theme);
  if (value === 'auto') delete root.dataset.theme;
  else root.dataset.theme = value;
  return value;
}

export function initTheme({ win = window, doc = document } = {}) {
  const root = doc.documentElement;
  const button = doc.getElementById('theme-button');
  const popover = doc.getElementById('theme-popover');
  if (!button || !popover) return null;
  const options = [...popover.querySelectorAll('[data-theme-choice]')];
  const metas = [...doc.querySelectorAll('meta[name="theme-color"]')];
  const original = metas.map((meta) => meta.getAttribute('content'));
  let storage = null;
  try { storage = win.localStorage; } catch { /* blocked */ }

  let current = 'auto';
  let settingNode = null;
  function show(theme) {
    current = theme;
    applyTheme(root, theme);
    metas.forEach((meta, index) => meta.setAttribute('content', theme === 'auto' ? original[index] : THEME_COLORS[theme]));
    options.forEach((option) => option.setAttribute('aria-checked', String(option.dataset.themeChoice === theme)));
    button.setAttribute('aria-label', `Apariencia: ${THEME_LABELS[theme]}`);
    const icon = popover.querySelector(`[data-theme-choice="${theme}"] svg`);
    const target = doc.getElementById('theme-button-icon');
    if (icon && target) target.innerHTML = icon.innerHTML;
  }
  const setOpen = (open) => {
    popover.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) popover.querySelector('[aria-checked="true"]')?.focus();
    else button.focus();
  };

  enableSheetDrag(popover, { close: () => setOpen(false), win });
  show(storage ? readTheme(storage) : normalizeTheme(root.dataset.theme));
  button.addEventListener('click', () => setOpen(popover.hidden));
  const wire = (option) => option.addEventListener('click', () => {
    const theme = normalizeTheme(option.dataset.themeChoice);
    if (storage) writeTheme(storage, theme);
    show(theme);
  });
  options.forEach(wire);
  /** The same three choices as one node for the account panel (always the same node, kept in step). */
  function setting() {
    if (settingNode) return settingNode;
    const group = popover.querySelector('.theme-options').cloneNode(true);
    const copies = [...group.querySelectorAll('[data-theme-choice]')];
    copies.forEach(wire);
    options.push(...copies);
    settingNode = h('div', { class: 'theme-setting' }, group, popover.querySelector('p').cloneNode(true));
    show(current);
    return settingNode;
  }
  doc.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !popover.hidden) setOpen(false); });
  doc.addEventListener('click', (event) => {
    if (!popover.hidden && !popover.contains(event.target) && !button.contains(event.target)) { popover.hidden = true; button.setAttribute('aria-expanded', 'false'); }
  });
  return { show, setting, showButton() { button.hidden = false; } };
}
