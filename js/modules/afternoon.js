// Afternoons to choose (V14.22): a day keeps a fixed morning (8:00–13:00, lunch included) and one «Tarde a elegir» stop with themes.
// This file is pure: it builds the text that «Pedir ideas a una IA» copies, from the itinerary data alone (works offline,
// no AI is called, nothing private: only what is already in the public repository).

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Stops that only move the group around: they say nothing about what the morning was. */
const LOGISTICS = /^(Desayuno|Salida|Check-out|Dos taxis|Taxis|Traslado|Hacia|Vuelta|Regreso|Metro|Mita|JR|Línea|Llegada|Hotel|Agora|Cena|Paseo hasta)|→/i;

/** «2026-12-20» → { weekday: 'domingo', long: '20 de diciembre de 2026' } (the calendar date, whatever the phone's zone). */
export function dateWords(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return { weekday, long: `${day} de ${MONTHS[month - 1]} de ${year}` };
}

/** «13:00–17:00» → «13:00»; «Tras la función (≈17:30)» → null. */
const startOf = (time) => /^\s*(\d{1,2}:\d{2})/.exec(time ?? '')?.[1] ?? null;

/** The stop of a day that holds the afternoon themes, or null. */
export const afternoonStop = (day) => day?.detail?.stops?.find((stop) => stop.afternoon) ?? null;

/** Places of the other days (the names on their summary cards), so the AI does not suggest them again. */
export function seenPlaces(itinerary, dayKey) {
  const names = itinerary.days.filter((day) => day.key !== dayKey && day.quick)
    .flatMap((day) => day.quick.route)
    .filter((name) => !/^(Hotel|Apartamento|Ryokan|Llegada|Salida|Tren|Viaje|Comida|Estación|Tarde a elegir)/i.test(name));
  return [...new Set(names)];
}

/**
 * The text to paste into Gemini, ChatGPT or Claude.
 * @param {object} context { itinerary, day, theme (one of the afternoon themes) or null, idea (free text) }
 */
export function buildPrompt({ itinerary, day, theme = null, idea = '' }) {
  const stop = afternoonStop(day);
  const stops = day.detail.stops;
  const index = stops.indexOf(stop);
  const { weekday, long } = dateWords(day.date);
  const morning = stops.slice(0, index).filter((item) => !LOGISTICS.test(item.title)).map((item) => item.title.split(' · ')[0]);
  const booked = stops.find((item) => item.booked);
  const after = stops.slice(index + 1).find((item) => startOf(item.time) && !/^Cena/i.test(item.title));
  const area = stop.afternoon.area;
  const from = startOf(stop.time);
  const want = idea.trim() || (theme ? `${theme.name.toLowerCase()} (ideas de nuestra guía: ${theme.options.map((option) => option.name).join('; ')})` : 'lo que nos recomiendes');
  const lines = [
    `Actúa como guía local en ${itinerary.trip}. Somos 6 adultos de España y viajamos juntos. Respóndenos en español.`,
    `Hoy es ${weekday} ${long}. ${morning.length ? `Esta mañana: ${morning.join(', ')}. ` : ''}Quedamos libres ${from ? `desde las ${from}` : stop.time.toLowerCase()}, en ${area}. Dormimos en ${itinerary.base}.`,
    booked && `Cita fija que no podemos mover: ${booked.title} a las ${startOf(booked.time) ?? booked.time}${booked.booked.arrive ? ` (${booked.booked.arrive.toLowerCase()})` : ''}.`,
    after && `A las ${startOf(after.time)} tenemos: ${after.title}.`,
    `Esta tarde queremos: ${want}.`,
    `Ten en cuenta: en diciembre anochece hacia las ${itinerary.sunset}; los museos suelen cerrar a las 17:00 y los templos entre las 16:30 y las 17:00; cenamos entre las 18:00 y las 20:00.${stop.afternoon.closedNote ? ` ${stop.afternoon.closedNote}` : ''}`,
    `Ya lo tenemos en el plan otros días, no lo repitas: ${seenPlaces(itinerary, day.key).join(', ')}.`,
    `Propón 3 planes, del más cercano al más lejano. Para cada uno: qué es en una frase, cómo llegar desde ${area} y cuánto se tarda, horario de hoy y última entrada, precio aproximado, si hace falta reservar para 6 y el enlace a la web oficial.`,
    `Si no puedes comprobar un horario, dilo. Avísanos si algo cierra por ser ${weekday} o por las fechas de fin de año.`
  ];
  return lines.filter(Boolean).join('\n\n');
}
