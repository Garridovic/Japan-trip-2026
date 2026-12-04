// Renders the content of the active city (and the shared global content) into the static page shell.
import { taxiButton } from './taxi-ui.js';
import { byId, h, externalLink } from './dom.js';
import { connectionsFrom } from './journey.js';
import { renderFood, renderExtras, routeLegs } from './filters.js';
import { tripStatus, nightsLabel, dateRange } from './trip-status.js';
import { nearestPlaces, stayLodging } from './hotel-card.js';
import { renderAfternoon } from './afternoon-ui.js';

const setSectionVisible = (id, visible) => {
  byId(id).hidden = !visible;
  document.querySelector(`[data-nav-section="${id}"]`)?.toggleAttribute('hidden', !visible);
};

function renderStays(stays, activeIndex, onStay) {
  const box = byId('hero-stays');
  box.hidden = stays.length < 2;
  box.replaceChildren(...(stays.length < 2 ? [] : stays.map((stay, index) =>
    h('button', { type: 'button', class: `stay-chip${index === activeIndex ? ' is-active' : ''}`, 'aria-pressed': String(index === activeIndex), onclick: () => onStay(index) }, dateRange(stay.arrival, stay.departure)))));
}

/** Empties the header while another city loads, so the previous city never shows behind the loading skeleton. */
export function resetHero() {
  byId('hero-title').textContent = '…';
  byId('hero-eyebrow').textContent = 'Tu viaje';
  byId('hero-range').textContent = '';
  byId('hero-status').hidden = true;
  byId('hero-hotel-slide').hidden = true;
  byId('hero-hotel').replaceChildren();
  byId('hero-stays').hidden = true;
  byId('hero-stays').replaceChildren();
  byId('today-card').hidden = true;
}

function renderHero(journey, cityEntry, city, { stay, stays, stayIndex, onStay, places = [], lodging = [] }) {
  const status = tripStatus({ arrival: stay.arrival, departure: stay.departure });
  renderStays(stays, stayIndex, onStay);
  byId('hero-eyebrow').textContent = status.kind === 'during' ? `Ahora en ${cityEntry.name}` : 'Tu viaje';
  byId('hero-title').textContent = cityEntry.name;
  byId('hero-subtitle').textContent = city.hero.subtitle;
  byId('hero-meta').replaceChildren(...city.hero.meta.map((text) => h('span', {}, text)));
  // Dates and nights come from journey.json; test cities without dates fall back to the text written in the city data.
  byId('hero-range').textContent = stays.length > 1 && status.range ? `Estancia ${stayIndex + 1} de ${stays.length} · ${status.range} · ${nightsLabel(status.nights)}` : status.range ? `${status.range} · ${nightsLabel(status.nights)}` : (city.hero.meta ?? []).slice(0, 2).join(' · ');
  const badge = byId('hero-status');
  badge.textContent = status.label;
  badge.hidden = !status.label;
  const hotel = byId('hero-hotel');
  byId('hero-hotel-slide').hidden = !city.hero.hotel;
  hotel.replaceChildren();
  if (city.hero.hotel) {
    const record = stayLodging(lodging, cityEntry.id, stay.arrival);
    const near = nearestPlaces(places, 2);
    hotel.replaceChildren(
      h('span', { class: 'hotel-text' },
        h('span', { class: 'slide-kicker' }, 'Alojamiento'),
        h('strong', {}, city.hero.hotel.name),
        record?.nameJa && h('span', { class: 'hotel-ja', lang: 'ja' }, record.nameJa),
        near.length > 0 && h('span', { class: 'hotel-near' }, near.map((place) => `${place.name} ${place.text}`).join(' · '))),
      h('span', { class: 'hotel-actions' },
        taxiButton({ name: city.hero.hotel.name, city: cityEntry.name, label: 'Taxi', className: 'taxi-chip taxi-button is-primary' }),
        externalLink(city.hero.hotel.mapUrl, 'Ir', 'taxi-chip', { 'aria-label': 'Cómo llegar al hotel' }))
    );
  }
  document.querySelectorAll('[data-city-name]').forEach((node) => { node.textContent = cityEntry.name; });
  byId('poi-kicker').textContent = `GUÍA DE ${cityEntry.name.toUpperCase()}`;
  document.title = city.pageTitle;
  document.querySelector('meta[name="description"]')?.setAttribute('content', city.description);
}

function renderRoute(stops) {
  const route = h('p', { class: 'route' });
  stops.forEach((stop, index) => {
    if (index > 0) route.append(' ', h('span', {}, '→'), ' ');
    route.append(stop);
  });
  return route;
}

/**
 * One stop of «Día a día». A booked stop (PokéPark, Museo Nintendo, kabuki) is a notice card: «Cita fija» and when to be there.
 * The «Tarde a elegir» stop holds the afternoon themes and the «Pedir ideas a una IA» button.
 */
function renderStop(stop, context) {
  const booked = stop.booked && h('p', { class: 'stop-booked' },
    h('span', { class: 'stop-booked-label' }, stop.booked.label),
    stop.booked.arrive && h('span', { class: 'stop-booked-arrive' }, stop.booked.arrive));
  return h('div', { class: `stop${stop.booked ? ' is-booked' : ''}${stop.afternoon ? ' is-afternoon' : ''}` },
    h('span', { class: 'time' }, stop.time),
    h('div', {}, booked, h('strong', {}, stop.title),
      stop.visit && h('p', { class: 'stop-visit' }, h('strong', {}, stop.visit.label), ` ${stop.visit.text}`),
      h('p', {}, stop.text),
      stop.afternoon && renderAfternoon(stop, context),
      stop.suggestion && h('p', { class: 'stop-suggestion' }, h('strong', {}, 'Sugerencia: '), stop.suggestion)));
}

/** «Abrir recorrido»: a single link, or a button that unfolds one link per leg (see routeLegs). */
function renderRouteLink(key, detail) {
  const legs = routeLegs(detail);
  if (!legs.length) return externalLink(detail.mapUrl, 'Abrir recorrido ↗', 'map-link');
  const list = h('ol', { class: 'route-legs', id: `tramos${key}`, hidden: true }, legs.map((leg) =>
    h('li', {}, externalLink(leg.url, [
      h('span', { class: 'route-leg-name' }, `${leg.from} → ${leg.to}`),
      h('span', { class: 'route-leg-mode' }, `${leg.modeLabel} ↗`),
      leg.note && h('span', { class: 'route-leg-mode' }, leg.note)
    ], 'route-leg'))));
  const toggle = h('button', { type: 'button', class: 'map-link route-toggle', 'aria-expanded': 'false', 'aria-controls': list.id, onclick: () => {
    list.hidden = !list.hidden;
    toggle.setAttribute('aria-expanded', String(!list.hidden));
  } }, `Abrir recorrido · ${legs.length} tramos`);
  return [toggle, list];
}

function renderItinerary(itinerary) {
  const days = itinerary.days.filter((day) => day.quick && day.detail);
  byId('quick-grid').replaceChildren(...days.map(({ key, quick }) =>
    h('article', { class: 'quick-card' },
      h('div', { class: 'quick-top' }, h('span', { class: 'date' }, quick.date), h('span', { class: 'zone' }, quick.zone)),
      h('h3', {}, quick.title),
      renderRoute(quick.route),
      h('div', { class: 'quick-foot' }, h('small', {}, quick.note), h('a', { class: 'text-link', href: `#dia${key}` }, 'Ver detalle'))
    )
  ));
  const note = byId('quick-note');
  note.hidden = !itinerary.summaryNote;
  note.textContent = itinerary.summaryNote ?? '';

  byId('day-list').replaceChildren(...days.map((day) => { const { key, detail } = day; return (
    h('details', { class: 'day-detail', id: `dia${key}` },
      h('summary', {},
        h('span', { class: 'day-number' }, key, h('small', {}, detail.dayOfWeek)),
        h('span', { class: 'summary-copy' }, h('h3', {}, detail.title), h('span', { class: 'muted' }, detail.summary)),
        h('span', { class: 'chevron' }, '⌄')
      ),
      h('div', { class: 'detail-body' },
        h('p', { class: 'detail-lead' }, detail.lead),
        h('div', { class: 'stops' }, detail.stops.map((stop) => renderStop(stop, { itinerary, day }))),
        detail.highlight && h('div', { class: 'highlight' }, h('strong', {}, detail.highlight.label), ` ${detail.highlight.text}`),
        h('div', { class: 'detail-bottom' },
          h('span', { class: 'transport' }, h('strong', {}, 'Desplazamientos:'), ` ${detail.transport}`),
          renderRouteLink(key, detail)
        )
      )
    )
  ); }));
}

function renderConnections(journey, cityId) {
  byId('connection-notes').replaceChildren(...connectionsFrom(journey, cityId).map((connection) =>
    h('div', { class: 'note-card connection-card' }, h('h3', {}, connection.title), h('p', {}, connection.note))
  ));
}

function renderTips(tips) {
  setSectionVisible('practico', Boolean(tips?.items?.length));
  if (!tips?.items?.length) return byId('notes-grid').replaceChildren();
  byId('tips-title').textContent = tips.title;
  byId('notes-grid').replaceChildren(...tips.items.map((tip) =>
    h('article', { class: 'note-card' }, h('h3', {}, tip.title), h('p', {}, tip.text))
  ));
}

function renderFooter(city) {
  byId('footer-label').textContent = city.footerLabel;
  byId('footer-kml').hidden = !city.kml;
  if (city.kml) byId('footer-kml-link').setAttribute('href', city.kml);
}

export function renderCity({ journey, cityEntry, bundle, global, stay, stays, stayIndex = 0, onStay = () => {} }) {
  renderHero(journey, cityEntry, bundle.city, { stay, stays, stayIndex, onStay, places: bundle.places, lodging: global.lodging?.stays });
  renderItinerary(bundle.itinerary);
  renderConnections(journey, cityEntry.id);
  renderFood(bundle.food, bundle.restaurants, bundle.city.map.queryContext);
  setSectionVisible('comer', Boolean(bundle.food && bundle.restaurants.length));
  renderExtras(bundle.extras, bundle.city.map.alternativeCategories ?? [], bundle.city.map.queryContext);
  setSectionVisible('alternativas', Boolean(bundle.extras?.items?.length));
  renderTips(global.tips);
  renderFooter(bundle.city);
}
