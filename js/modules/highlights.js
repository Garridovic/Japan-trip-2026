// Places the traveller highlights («Destacar») to find them on the map: a red pin that never hides inside a group and
// shows its name from neighbourhood zoom. Stored like the visited marks ({ "kyoto": ["nishiki"] }) and synced with the account.
import { createVisitedStore } from './visited.js';
import { userStorage } from './user-data.js';

export const HIGHLIGHT_KEY = 'highlights-v1';
export const LABEL_FROM_ZOOM = 14; // further out the names would pile on top of each other

/** Hotels already have a marker of their own. */
export const isHighlightable = (point) => point.type !== 'hotel';

/** The name on the map, without what follows « · », «:», « (» or « «» (CSS cuts what is still too long). */
export const pinLabel = (name) => String(name ?? '').split(/ · |: | \(| «/)[0].trim();

/** Accessible name of every «Destacar» button. */
export const highlightLabel = (on) => (on ? 'Quitar destacado del mapa' : 'Destacar en el mapa');

const PIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

/** Draws the small round pin button in its current state. */
export function paintPinButton(button, on) {
  if (!button.firstElementChild) button.innerHTML = PIN_ICON;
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
