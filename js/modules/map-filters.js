// Map filters, three groups:
//   days:  day values ('8', '9', 'extra'…). Empty = every day.
//   kinds: «Tipo», what to see; the chosen ones add up (union): 'visitas' (everything that is not a restaurant), 'restaurantes',
//          'favoritos' (stars of the traveller), 'mios' (only the places added by the traveller, chosen alone), 'sellos' (places with a stamp) and 'recomendados'
//          (food recommended by friends, not in the plan). Empty = everything.
//   only:  «Estado», narrows the result: 'pendientes' (visitable places not yet visited) or 'visitados' (one at a time).
// The traveller's own places are always on the map: no day, type or state hides them. «Mis puntos» is the other way round: it shows
// only them (and is chosen alone, not together with other types).
// Pure functions (no DOM, no Leaflet) so the rules can be tested on their own.

export const KIND_LABELS = { visitas: 'Visitas', restaurantes: 'Comida', favoritos: 'Favoritos', mios: 'Mis puntos', sellos: 'Con sello', recomendados: 'Recomendados' };
export const ONLY_LABELS = { pendientes: 'Pendientes', visitados: 'Visitados' };

export function emptyFilters() {
  return { days: [], kinds: [], only: [] };
}

/** Adds the value if missing, removes it if present (returns a new array). */
export function toggleValue(list, value) {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function matchesDay(point, days) {
  if (!days.length) return true;
  const pointDays = String(point.day ?? '').split(',');
  return days.some((day) => pointDays.includes(day));
}

export function matchesKind(point, kinds, isHighlighted = () => false) {
  if (!kinds.length) return true;
  if (point.own) return true;
  if (kinds.includes('mios')) return false;
  const isRestaurant = point.type === 'restaurant';
  return kinds.some((kind) => {
    if (kind === 'visitas') return !isRestaurant;
    if (kind === 'restaurantes') return isRestaurant;
    if (kind === 'favoritos') return isHighlighted(point);
    if (kind === 'sellos') return Boolean(point.stamp);
    if (kind === 'recomendados') return Boolean(point.recommended);
    return false;
  });
}

/** isPending(point): a visitable place still to visit. isVisited(point): a visitable place already visited. */
export function matchesOnly(point, only, isPending, isVisited = () => false) {
  if (only.includes('pendientes') && !isPending(point)) return false;
  if (only.includes('visitados') && !isVisited(point)) return false;
  return true;
}

export function matchesFilters(point, filters, isPending = () => true, isHighlighted = () => false, isVisited = () => false) {
  if (point.own) return true; // own places have no day, kind or state: no filter hides them
  return matchesDay(point, filters.days) && matchesKind(point, filters.kinds, isHighlighted) && matchesOnly(point, filters.only, isPending, isVisited);
}

/** Why the filters leave a point out, one short reason per filter group («No es del 9 dic», «Ya visitado»). Empty = it is shown. */
export function exclusionReasons(point, filters, { dayLabel = (value) => value, isPending = () => true, isHighlighted = () => false, isVisited = () => false } = {}) {
  const reasons = [];
  if (point.own) return reasons;
  if (!matchesDay(point, filters.days)) {
    const [day] = filters.days;
    reasons.push(filters.days.length > 1 ? 'No es de tus días' : `No es ${day === 'extra' ? 'de' : 'del'} ${dayLabel(day)}`);
  }
  if (!matchesKind(point, filters.kinds, isHighlighted)) {
    if (filters.kinds.includes('mios')) { reasons.push('No es un punto tuyo'); return reasons; }
    const basic = filters.kinds.every((kind) => kind === 'visitas' || kind === 'restaurantes');
    reasons.push(basic ? (point.type === 'restaurant' ? 'Es comida' : 'No es comida') : 'No es de los tipos elegidos');
  }
  if (filters.only.includes('pendientes') && !isPending(point)) reasons.push(point.type === 'hotel' ? 'No es una visita' : 'Ya visitado');
  if (filters.only.includes('visitados') && !isVisited(point)) reasons.push(point.type === 'hotel' ? 'No es una visita' : 'Sin visitar');
  return reasons;
}

export function countActive(filters) {
  return filters.days.length + filters.kinds.length + filters.only.length;
}

/** The day route needs exactly one real day (not "Alternativas"). */
export function singleRouteDay(filters) {
  return filters.days.length === 1 && /^\d+$/.test(filters.days[0]) ? filters.days[0] : null;
}

/** Active filters as {key, value, label}, in the order they appear in the sheet. dayLabel(value) names a day. */
export function activeFilterList(filters, dayLabel = (value) => value) {
  return [
    ...filters.days.map((value) => ({ key: 'day', value, label: dayLabel(value) })),
    ...filters.kinds.filter((value) => value in KIND_LABELS).map((value) => ({ key: 'kind', value, label: KIND_LABELS[value] })),
    ...filters.only.filter((value) => value in ONLY_LABELS).map((value) => ({ key: 'only', value, label: ONLY_LABELS[value] ?? value }))
  ];
}

/** "4 de 18 lugares" (or "18 lugares" with no filters). */
export function shownLabel(shown, total, active) {
  const noun = (n) => (n === 1 ? 'lugar' : 'lugares');
  return active ? `${shown} de ${total} ${noun(total)}` : `${total} ${noun(total)}`;
}

/** Sentence for the status line under the guide's map. */
export function describeFilters(filters, shown, total, dayLabel = (value) => value) {
  if (!countActive(filters)) return `Mostrando los ${total} puntos: visitas, alternativas, eventos y restaurantes.`;
  const parts = activeFilterList(filters, dayLabel).map((item) => item.label);
  return `Mostrando ${shown} de ${total} puntos · ${parts.join(', ')}.`;
}
