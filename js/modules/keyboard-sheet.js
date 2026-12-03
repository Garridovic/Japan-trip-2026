// Bottom sheets with text fields vs. the on-screen keyboard (iOS draws it over the page without resizing it).
// The sheet stays anchored to the bottom of the screen and only gains bottom padding as tall as the keyboard, so its
// background reaches the keyboard even when Safari's numbers are off: lifting the whole box left a see-through gap there.

const MIN_KEYBOARD = 80; // px; less than this is a browser toolbar moving, not a keyboard
const FIELD = 'input, textarea, select';

/** How many px of a sheet ending at `layoutBottom` are behind the keyboard. Pinch zoom is not a keyboard. */
export function keyboardInset(layoutBottom, viewport) {
  if (!viewport || viewport.scale > 1.01) return 0;
  const inset = Math.round(layoutBottom - viewport.height - viewport.offsetTop);
  return inset >= MIN_KEYBOARD ? inset : 0;
}

/**
 * Keeps a `position: fixed; bottom: 0` sheet usable while the keyboard is open: its content scrolls above the keyboard and
 * the focused field (or its `[data-keep-visible]` block, e.g. a field with its button) is scrolled into sight.
 */
export function keepAboveKeyboard(sheet, { win = window } = {}) {
  const viewport = win.visualViewport;
  if (!viewport) return;
  let inset = 0;

  function reveal() {
    const field = sheet.ownerDocument.activeElement;
    if (!inset || !sheet.contains(field) || !field.matches(FIELD)) return;
    const block = (field.closest('[data-keep-visible]') ?? field).getBoundingClientRect();
    const box = sheet.getBoundingClientRect();
    const top = box.top + 8;
    const bottom = box.bottom - inset - 8;
    if (block.bottom > bottom) sheet.scrollTop += Math.min(block.bottom - bottom, block.top - top); // never push its top out
    else if (block.top < top) sheet.scrollTop -= top - block.top;
  }

  function fit() {
    // offsetTop + offsetHeight is where the sheet really ends in the layout viewport (transforms do not count).
    inset = sheet.hidden ? 0 : keyboardInset(sheet.offsetTop + sheet.offsetHeight, viewport);
    sheet.classList.toggle('is-keyboard', Boolean(inset));
    if (inset) sheet.style.setProperty('--keyboard', `${inset}px`);
    else sheet.style.removeProperty('--keyboard');
    sheet.style.maxHeight = inset ? `${Math.round(viewport.height) - 8 + inset}px` : '';
  }

  const resized = () => { fit(); reveal(); };
  viewport.addEventListener('resize', resized);
  viewport.addEventListener('scroll', fit); // no reveal: it would fight the finger
  sheet.addEventListener('focusin', () => win.requestAnimationFrame(reveal));
  new win.MutationObserver(resized).observe(sheet, { attributes: true, attributeFilter: ['hidden'] });
}

// ---- The bottom bar vs. the keyboard: iOS leaves a `position: fixed` bar floating over the middle of the page ----
const NOT_TYPED = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'];

/** Does focusing this element open the on-screen keyboard? */
export function opensKeyboard(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
  return el.tagName === 'INPUT' && !NOT_TYPED.includes(el.type) && !el.readOnly && !el.disabled;
}

/**
 * Marks <body> with `is-typing` while a text field has the focus on a touch screen. Focus, not the viewport size, decides:
 * it is immediate and Safari's keyboard numbers are not reliable. Coming back waits a moment, so that going from one field
 * to the next (or «Añadir», which gives the focus back) does not flash the bar under the finger.
 */
export function hideBarWhileTyping({ win = window, delay = 120 } = {}) {
  const doc = win.document;
  const touch = win.matchMedia('(pointer: coarse)');
  let timer = 0;
  const typing = () => touch.matches && opensKeyboard(doc.activeElement);
  function sync() {
    win.clearTimeout(timer);
    if (typing()) doc.body.classList.add('is-typing');
    else if (doc.body.classList.contains('is-typing')) timer = win.setTimeout(() => doc.body.classList.toggle('is-typing', typing()), delay);
  }
  doc.addEventListener('focusin', sync);
  doc.addEventListener('focusout', sync);
  // Safari sends no focusout when the focused field is removed (a list repaints): these catch it.
  doc.addEventListener('click', () => win.setTimeout(sync, 0), true);
  win.visualViewport?.addEventListener('resize', sync);
}
