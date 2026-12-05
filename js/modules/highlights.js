// Places the traveller highlights («Destacar») to find them on the map: a small yellow star on their marker, which never
// hides inside a group. Stored like the visited marks ({ "kyoto": ["nishiki"] }) and synced with the account.
import { createVisitedStore } from './visited.js';
import { userStorage } from './user-data.js';

export const HIGHLIGHT_KEY = 'highlights-v1';
/** Accessible name of every «Destacar» button. */
export const highlightLabel = (on) => (on ? 'Quitar destacado del mapa' : 'Destacar en el mapa');

export const STAR_PATH = 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.8-5.3-2.8-5.3 2.8 1.1-5.8-4.3-4.1 5.9-.8z';
const STAR_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`;

/** Draws the small round star button in its current state. */
export function paintPinButton(button, on) {
  if (!button.firstElementChild) button.innerHTML = STAR_ICON;
  button.setAttribute('aria-pressed', String(on));
  button.setAttribute('aria-label', highlightLabel(on));
  button.title = highlightLabel(on);
}

let shared = null;
/** One store for the whole page (map and place sheet share it). */
export function highlightStore() {
  if (!shared) shared = createVisitedStore(userStorage(), HIGHLIGHT_KEY);
  return shared;
}
