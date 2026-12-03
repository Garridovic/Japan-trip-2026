// Entrance fee of a place (places.json `admission`): { kind: 'free'|'paid'|'unverified', label, note?, source?, checked }.
import { h } from './dom.js';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const SOURCES = { official: 'en la web oficial', guides: 'en guías, no en la web oficial', public: 'lugar sin entrada' };

/** «Comprobado el 3 dic 2026 en la web oficial». An unverified price says so instead of naming a source. */
export function checkedText({ kind, source, checked }) {
  const [year, month, day] = checked.split('-').map(Number);
  const date = `${day} ${MONTHS[month - 1]} ${year}`;
  if (kind === 'unverified') return `Revisado el ${date}: sin confirmar`;
  if (source === 'public') return `Revisado el ${date}: ${SOURCES.public}`;
  return `Comprobado el ${date} ${SOURCES[source]}`;
}

/** Block of the place sheet; null when the place has no admission data (hotel, offices). */
export const admissionBlock = (admission) => admission && [
  h('strong', { class: 'poi-admission-label' }, admission.label),
  admission.note && h('p', {}, admission.note),
  h('small', {}, checkedText(admission))
].filter(Boolean);
