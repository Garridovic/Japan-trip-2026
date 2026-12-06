// Interactive map, marker filters, nearby places and geolocation.
// One Leaflet map is created once; setCity() swaps in the data of the active city.
import { taxiButton } from './taxi-ui.js';
import { byId, h, externalLink, setPressed } from './dom.js';
import { cityKey } from './ids.js';
import { planCityTiles, CITY_MEGABYTES } from './tiles.js';
import { initMapBase, MAX_ZOOM } from './map-base.js';
import { initMapCredits } from './map-credits.js';
import { initMapOffline } from './map-offline.js';
import { visitedStore, isVisitable, countVisited } from './visited.js';
import { ownStore, toPoint } from './own-places.js';
import { userData } from './user-data.js';
import { highlightStore, paintPinButton, STAR_PATH } from './highlights.js';
import { distanceKm, formatDistance, formatFarDistance, distanceIfFarFromCity } from './geo.js';
import { buildMapIndex, searchPoints, isSearchable } from './map-search.js';
import { emptyFilters, toggleValue, matchesFilters, exclusionReasons, singleRouteDay, activeFilterList, describeFilters } from './map-filters.js';
import { clusteringEnabled, clusterOptions, clusterLabel, clusterName, HIT_SIZE, LOOSE_FROM_ZOOM } from './map-cluster.js';
import { visitOrder, mergeClose, groupInfo, groupTag, stepAside, markerBox, mergeBoxes, clearOf, ORDER_KEY, SPLIT_ZOOM } from './visit-order.js';

const HOTEL_COLOR = '#273d70';
const OWN_COLOR = '#ea4335'; // Google Maps red: a place brought from there
const OWN_PIN = { width: 27, height: 43 };
const OWN_PIN_SVG = '<svg viewBox="0 0 27 43"><path d="M13.5 1C6.6 1 1 6.5 1 13.3c0 9.2 12.5 28.2 12.5 28.2S26 22.5 26 13.3C26 6.5 20.4 1 13.5 1z" fill="#ea4335" stroke="#c5221f" stroke-width="1.2"/><circle cx="13.5" cy="13.4" r="4.6" fill="#b31412"/></svg>';
const FALLBACK_COLOR = '#64748b';

export function initMap({ openDetail }) {
  const mapElement = byId('city-map');
  // maxZoom is set on the map itself: the vector background has no tile layer to give it, and the groups need one.
  const map = L.map(mapElement, { scrollWheelZoom: false, maxZoom: MAX_ZOOM });
  const base = initMapBase({ map, element: mapElement });
  const credits = initMapCredits({ map, element: mapElement, base });
  const reducedMotionNow = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Nearby points join into a numbered group that splits as the map zooms in (Leaflet.markercluster, vendored for offline use).
  const clustered = clusteringEnabled() && typeof L.markerClusterGroup === 'function';
  const markerLayer = (clustered
    ? L.markerClusterGroup({
      ...clusterOptions({ reducedMotion: reducedMotionNow() }),
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        return L.divIcon({ className: 'poi-cluster', html: `<span aria-hidden="true">${clusterLabel(count)}</span>`, iconSize: [HIT_SIZE, HIT_SIZE], iconAnchor: [HIT_SIZE / 2, HIT_SIZE / 2] });
      }
    })
    : L.featureGroup()).addTo(map);
  // Booked appointments (tickets already bought) and highlighted places never hide inside a group: they live in a plain layer of their own.
  const looseLayer = L.featureGroup().addTo(map);
  const highlights = highlightStore();
  const isHighlighted = (point) => highlights.has(cityId, point.id);
  // Numbered stops never hide in a group either: a group counts places, a number says when you go.
  const layerFor = (point) => (point.booked || isHighlighted(point) || numberOf(point) ? looseLayer : markerLayer);
  const isOnMap = (point) => layerFor(point).hasLayer(markerByKey.get(cityKey(cityId, point.id)));
  if (clustered) {
    mapElement.dataset.clustered = 'true';
    markerLayer.on('animationend spiderfied unspiderfied', () => labelClusters());
    map.on('zoomend moveend', () => labelClusters());
  }
  /** Screen readers and long-press tooltips get the group's size in words. */
  function labelClusters() {
    mapElement.querySelectorAll('.poi-cluster').forEach((element) => {
      const count = Number(element.textContent.replace('+', '')) || 0;
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', clusterName(count));
      element.title = clusterName(count);
    });
  }
  const userLocationLayer = L.layerGroup().addTo(map);

  const visited = visitedStore();
  const inMapView = () => document.body.dataset.view === 'mapa';
  const routeLayer = L.layerGroup().addTo(map);
  const orderGroupLayer = L.layerGroup().addTo(map);
  const orderToggle = byId('map-order-toggle');
  let orderOn = true;
  try { orderOn = localStorage.getItem(ORDER_KEY) !== 'off'; } catch { /* blocked storage: on */ }
  let order = visitOrder();
  let merged = new Set(); // ids of the numbered stops drawn inside a merged marker
  const visitButtons = new Map(); // point id -> popup button, repainted when the mark changes
  const pinButtons = new Map(); // point id -> {popup, card} «Favorito» buttons

  // Active city state
  let cityId = null;
  let config = null;
  let points = []; // the guide's places followed by the user's own ones
  let basePoints = []; // the guide's places alone: counters and the offline map
  const own = ownStore();
  const ownPoints = () => own.forCity(cityId).map(toPoint);
  let markerByKey = new Map();
  // Map search: matches stay bright, the rest of the visible points fade (see map-search.js)
  // The query is kept, so the matches are worked out again whenever the filters change what is shown.
  let searchHits = null; // Set of point ids, or null when there is nothing to highlight
  let searchIndex = null;
  let searchQuery = '';
  let revealed = new Set(); // matches the filters leave out that are on the map as an exception, only while this search lasts
  let searchSummary = null; // {count, outside} for the pill under the field
  let filters = emptyFilters(); // several days, kinds and "solo" switches at once (see map-filters.js)

  // GPS state (the user's position belongs to the device, not to a city)
  let userLatLng = null;
  let currentAccuracy = null;
  let watchId = null;
  let followMap = false;

  const nearbyStatus = byId('nearby-status');
  const nearbyList = byId('nearby-list');
  const locateButton = byId('locate-me');
  const followButton = byId('follow-me');
  const mapFilterStatus = byId('map-filter-status');
  const kindButtons = [...document.querySelectorAll('.map-kind-filter')];
  const onlyButtons = [...document.querySelectorAll('.map-only-filter')];

  const hasAlternatives = () => points.some((point) => point.day === 'extra');
  const dayLabel = (value) => (value === 'extra' ? 'Alternativas' : config?.dayFilters.find((item) => item.value === value)?.label ?? value);

  function markerColorForPoint(point) {
    if (point.own) return OWN_COLOR;
    if (point.type === 'hotel') return HOTEL_COLOR;
    if (point.day === 'extra') {
      const categories = config.alternativeCategories;
      return (categories.find((item) => item.id === point.altCategory) ?? categories[categories.length - 1])?.color ?? FALLBACK_COLOR;
    }
    const primaryDay = String(point.day).split(',')[0];
    return config.dayFilters.find((item) => item.value === primaryDay)?.color ?? FALLBACK_COLOR;
  }

  // A place of the user's own is reached by its position; when the pin is only approximate, by name and address.
  const ownTarget = (point) => (point.approx && point.address ? encodeURIComponent(point.address) : `${point.lat},${point.lng}`);
  const googleSearchUrl = (point) => point.own
    ? point.mapsUrl ?? `https://www.google.com/maps/search/?api=1&query=${ownTarget(point)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${point.query}, ${config.queryContext}`)}`;
  const googleDirectionsUrl = (point) => point.own
    ? `https://www.google.com/maps/dir/?api=1&destination=${ownTarget(point)}&travelmode=transit`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${point.query}, ${config.queryContext}`)}&travelmode=transit`;

  function paintVisitButton(button, point) {
    const done = visited.has(cityId, point.id);
    button.setAttribute('aria-pressed', String(done));
    if (button.dataset.variant === 'card') {
      button.setAttribute('aria-label', done ? 'Visitado. Toca para quitar la marca' : 'Marcar como visitado');
      return; // the icon fills in through CSS (aria-pressed)
    }
    button.textContent = done ? '✓ Visitado · quitar marca' : 'Marcar como visitado';
  }
  function buildVisitButton(point) {
    const button = h('button', { type: 'button', class: 'popup-visit-button', onclick: () => visited.set(cityId, point.id, button.getAttribute('aria-pressed') !== 'true') });
    visitButtons.set(point.id, button);
    paintVisitButton(button, point);
    return button;
  }

  function buildPinButton(point, place) {
    const button = h('button', { type: 'button', class: 'highlight-toggle', onclick: () => highlights.set(cityId, point.id, button.getAttribute('aria-pressed') !== 'true') });
    paintPinButton(button, isHighlighted(point));
    pinButtons.set(point.id, { ...pinButtons.get(point.id), [place]: button });
    return button;
  }

  // Icons of the map card actions (static markup, no data inside).
  const ICONS = {
    go: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
    done: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    google: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    taxi: '<path d="M5 16v-5l2-5h10l2 5v5M5 16h14M7 19v-3M17 19v-3M9 3h6"/>',
    rename: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>',
    remove: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'
  };
  function cardAction(tag, props, icon, label) {
    const element = h(tag, { ...props, class: `map-card-action ${props.class ?? ''}`.trim() }, h('span', { class: 'map-card-icon', 'aria-hidden': 'true' }), h('span', { class: 'map-card-label' }, label));
    element.querySelector('.map-card-icon').innerHTML = `<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`;
    return element;
  }

  /** The small «rename» and «delete» buttons of a place of the user's own (own-places-ui.js does the work). */
  function ownButton(point, icon, event, label) {
    const button = h('button', { type: 'button', class: `own-tool is-${icon}`, 'aria-label': label, title: label, onclick: () => document.dispatchEvent(new CustomEvent(event, { detail: { id: point.id } })) });
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
    return button;
  }

  /** «Reserva · 16:00 · Entradas compradas» under the name of a booked place (the time once, even if the label has it). */
  const bookedLine = (point) => point.booked && h('div', { class: 'popup-booked' },
    ['Reserva', point.booked.label?.includes(point.booked.time) ? null : point.booked.time, point.booked.label].filter(Boolean).join(' · '));

  /** Bottom card of the full-screen map: the name (opens the place sheet), one line, and three actions with icons. */
  function buildCard(point) {
    const isRestaurant = point.type === 'restaurant';
    // A restaurant has no sheet of its own in the guide: its name opens its Google Maps page, which is its real «ficha».
    const title = point.own
      ? h('strong', { class: 'popup-title' }, point.name)
      : isRestaurant
      ? h('a', { class: 'popup-title popup-detail-link', href: point.mapsUrl ?? googleSearchUrl(point), target: '_blank', rel: 'noopener', 'aria-label': `${point.name}: ver ficha en Google Maps` }, point.name)
      : h('button', { type: 'button', class: 'popup-title popup-detail-button', 'aria-label': `${point.name}: ver ficha del lugar`, onclick: () => openDetail(point.id) }, point.name);
    let middle = null;
    if (isVisitable(point)) {
      middle = cardAction('button', { type: 'button', class: 'popup-visit-button', dataset: { variant: 'card' }, onclick: (event) => visited.set(cityId, point.id, event.currentTarget.getAttribute('aria-pressed') !== 'true') }, 'done', 'Visitado');
      visitButtons.set(point.id, middle);
      paintVisitButton(middle, point);
    } else if (point.type === 'hotel') {
      middle = taxiButton({ name: point.name, city: config.queryContext?.split(',')[0], className: 'map-card-action taxi-button', label: '' });
      middle.append(h('span', { class: 'map-card-icon', 'aria-hidden': 'true' }), h('span', { class: 'map-card-label' }, 'Taxi'));
      middle.querySelector('.map-card-icon').innerHTML = `<svg viewBox="0 0 24 24">${ICONS.taxi}</svg>`;
    }
    return h('div', { class: `map-card-content${point.own ? ' own-card' : ''}` },
      h('div', { class: 'map-card-heading' }, title, buildPinButton(point, 'card')),
      revealed.has(point.id) && h('p', { class: 'map-card-outside', dataset: { point: point.id } }, `Fuera de tus filtros (${reasonsFor(point).join(' · ')}). Solo se ve mientras buscas.`),
      bookedLine(point),
      // A booked place already says «Entradas compradas»; its price stays in the sheet.
      point.admission && !point.booked && h('div', { class: 'popup-admission', dataset: { kind: point.admission.kind } }, point.admission.label),
      point.recommended && !isRestaurant && h('div', { class: 'popup-booked popup-recommended' }, `★ ${point.recommendedBy}`),
      point.own
        ? h('div', { class: 'own-meta' }, h('span', { class: 'popup-meta' }, point.desc),
          ownButton(point, 'rename', 'own:rename', 'Cambiar nombre'), ownButton(point, 'remove', 'own:delete', 'Borrar punto'))
        : isRestaurant
        ? h('div', { class: 'popup-meta is-one-line' }, point.recommended ? `Recomendado · ${point.foodTypeLabel ?? point.desc}` : point.foodTypeLabel ?? point.desc)
        : point.desc && h('div', { class: 'popup-meta' }, point.desc),
      h('div', { class: 'map-card-actions' },
        cardAction('a', { href: googleDirectionsUrl(point), target: '_blank', rel: 'noopener', class: 'is-primary', 'aria-label': 'Cómo llegar con Google Maps' }, 'go', 'Cómo llegar'),
        middle,
        !isRestaurant && cardAction('a', { href: googleSearchUrl(point), target: '_blank', rel: 'noopener', 'aria-label': 'Ver en Google Maps' }, 'google', 'Google Maps')
      )
    );
  }

  function buildPopup(point) {
    const isRestaurant = point.type === 'restaurant';
    return h('div', {},
      h('div', { class: 'popup-title' }, point.name),
      bookedLine(point),
      point.recommended && h('div', { class: 'popup-booked popup-recommended' }, `Recomendado · ${point.recommendedBy}`),
      h('div', { class: 'popup-meta' }, point.desc),
      isRestaurant && h('div', { class: 'popup-meta' }, 'Marcador orientativo. Abre Google Maps para confirmar la entrada exacta y navegar.'),
      isVisitable(point) && buildVisitButton(point),
      buildPinButton(point, 'popup'),
      point.type === 'hotel' && taxiButton({ name: point.name, city: config.queryContext?.split(',')[0], className: 'popup-visit-button taxi-button' }),
      h('div', { class: 'popup-links' },
        !isRestaurant && !point.own && h('button', { type: 'button', class: 'popup-detail-button', onclick: () => openDetail(point.id) }, 'Ver ficha del lugar'),
        externalLink(googleSearchUrl(point), 'Ver ficha en Google Maps ↗'),
        externalLink(googleDirectionsUrl(point), 'Cómo llegar ↗')
      )
    );
  }

  /** Every point is a 44 px tap area with its shape drawn in the middle: circle (visit), bigger circle (event, hotel) or diamond (restaurant). */
  function pointIcon(point) {
    const done = point.type !== 'hotel' && visited.has(cityId, point.id);
    const state = searchState(point);
    const classes = ['poi-marker', `is-${point.own ? 'own' : point.type === 'restaurant' ? 'restaurant' : point.type === 'hotel' ? 'hotel' : point.type === 'event' ? 'event' : 'visit'}`,
      point.type === 'restaurant' ? 'restaurant-map-marker' : 'visit-map-marker'];
    if (point.own) classes.push('own-marker');
    if (point.booked) classes.push('is-booked');
    if (point.recommended) classes.push('is-recommended');
    if (done) classes.push('is-visited');
    const pinned = isHighlighted(point);
    if (pinned) classes.push('is-highlighted');
    if (state === 'hit') classes.push('is-search-hit');
    if (state === 'dim') classes.push('is-search-dim');
    const stop = numberOf(point);
    const dayTag = stop && !singleRouteDay(filters) ? `día ${stop.day}` : '';
    // The classes carry the whole look: the icon is only rebuilt when they change.
    if (stop) classes.push('is-numbered', `stop-${stop.day}-${stop.number}`);
    if (dayTag) classes.push('has-day-tag');
    if (merged.has(point.id)) classes.push('is-merged');
    if (isOffPlan(point)) classes.push('is-off-plan');
    return L.divIcon({
      className: classes.join(' '),
      // The name is data: it goes in as an element's text, never as markup.
      html: iconContent(point, { pinned, stop, dayTag }),
      iconSize: [HIT_SIZE, HIT_SIZE],
      // A pin marks the spot with its tip; every other shape with its middle.
      iconAnchor: [HIT_SIZE / 2, point.own ? OWN_PIN.height : HIT_SIZE / 2]
    });
  }
  /** «Favorito»: a yellow star on the corner of the marker (static markup). */
  const starBadge = () => {
    const badge = h('i', { class: 'poi-star' });
    badge.innerHTML = `<svg viewBox="0 0 24 24"><path d="${STAR_PATH}"/></svg>`;
    return badge;
  };
  function iconContent(point, { pinned, stop, dayTag }) {
    const style = `--marker-color:${markerColorForPoint(point)}`;
    const tag = dayTag && h('em', { class: 'poi-day-tag', style }, dayTag);
    if (point.own) {
      const pin = h('div', { class: 'poi-gpin', 'aria-hidden': 'true' });
      pin.innerHTML = OWN_PIN_SVG;
      return h('div', { 'aria-hidden': 'true' }, pin, pinned && starBadge());
    }
    if (!stop) {
      const dot = `<span style="${style}" aria-hidden="true"></span>`;
      return pinned ? dot + starBadge().outerHTML : dot;
    }
    // With one day on screen a booked stop also says its time.
    const time = !dayTag && point.booked?.time;
    return h('div', { 'aria-hidden': 'true' }, h('span', { class: 'poi-number', style }, String(stop.number)), tag,
      time && h('em', { class: 'poi-day-tag is-time' }, `Reserva ${time}`), pinned && starBadge());
  }
  const baseZ = (point) => (isHighlighted(point) ? 600 : point.type === 'hotel' ? 580 : numberOf(point) ? (point.booked ? 560 : 500) : point.booked ? 400 : point.type === 'restaurant' ? 250 : 200);

  const markerTitle = (point) => {
    const stop = numberOf(point);
    return [point.name, stop && `día ${stop.day}, parada ${stop.number}`, isHighlighted(point) && 'favorito'].filter(Boolean).join(', ');
  };

  function buildMarker(point) {
    const marker = L.marker([point.lat, point.lng], { icon: pointIcon(point), zIndexOffset: baseZ(point), title: markerTitle(point), alt: markerTitle(point) });
    // Keep popups clear of the zoom buttons (top left): they used to cover the popup text.
    marker.bindPopup(buildPopup(point), { maxWidth: 200, autoPanPaddingTopLeft: [72, 24], autoPanPaddingBottomRight: [24, 24] });
    // In the full-screen map the place goes to the bottom card instead of a popup.
    marker.on('popupopen', () => { if (inMapView()) { marker.closePopup(); selectPoint(point); revealAboveCard(point, { onlyIfCovered: true }); } });
    marker.bindTooltip(markerLabel(point), { direction: 'top', offset: [0, point.own ? -OWN_PIN.height : -12] });
    return marker;
  }

  /** Name shown on hover / long press: a booked place says its time («Reserva 16:00»). */
  const markerLabel = (point) => (point.booked?.time && !point.name.includes(point.booked.time) ? `${point.name} · Reserva ${point.booked.time}` : point.name);

  /** Visited places fade out and get a check in their label; pending ones stay as bright as before. */
  function paintMarker(point) {
    const marker = markerByKey.get(cityKey(cityId, point.id));
    if (!marker) return;
    const done = visited.has(cityId, point.id);
    marker.setTooltipContent(done ? `✓ ${markerLabel(point)}` : markerLabel(point));
    paintSearchMarker(point);
  }

  /** Search state of a point: 'hit' (matches), 'dim' (visible but does not match) or null (no search). */
  const searchState = (point) => (searchHits ? (searchHits.has(point.id) ? 'hit' : 'dim') : null);
  function paintSearchMarker(point) {
    const marker = markerByKey.get(cityKey(cityId, point.id));
    if (!marker) return;
    // Visited and search state live in the icon's classes, so a point inside a group keeps them when it comes out.
    // Only a changed look replaces the icon: rebuilding 60 icons on every refresh would slow the map's own animations.
    const icon = pointIcon(point);
    if (marker.options.icon?.options.className !== icon.options.className || marker.options.title !== markerTitle(point)) {
      marker.options.title = marker.options.alt = markerTitle(point);
      marker.setIcon(icon);
      // Leaflet reuses the element on the map and only writes the title on a new one.
      const element = marker.getElement();
      if (element) element.title = markerTitle(point);
    }
    marker.setZIndexOffset(searchState(point) === 'hit' ? 900 : baseZ(point));
  }
  const paintSearch = () => points.forEach(paintSearchMarker);

  /** Results for a query (no side effects): the matches the filters show, and the ones they leave out with the reason. */
  function computeSearch(query) {
    const found = searchIndex ? searchPoints(searchIndex, query) : null;
    if (!found) return { active: false, results: [], outside: [] };
    return { active: true, results: found.filter(isShown), outside: found.filter((point) => !isShown(point)).map((point) => ({ point, reasons: reasonsFor(point) })) };
  }
  /** Works out what the current query highlights under the current filters. */
  function matchSearch() {
    const outcome = searchQuery ? computeSearch(searchQuery) : null;
    const outsideIds = new Set(outcome?.outside.map((item) => item.point.id));
    revealed = new Set([...revealed].filter((id) => outsideIds.has(id)));
    const ids = outcome?.active ? [...outcome.results.map((point) => point.id), ...revealed] : [];
    searchHits = ids.length ? new Set(ids) : null;
    searchSummary = outcome?.active ? { count: ids.length, outside: outsideIds.size - revealed.size } : null;
    document.querySelectorAll('.map-card-outside').forEach((note) => { if (!revealed.has(note.dataset.point)) note.remove(); });
  }
  const paintAllMarkers = () => points.forEach(paintMarker);

  const isPending = (point) => isVisitable(point) && !visited.has(cityId, point.id);
  const isVisited = (point) => isVisitable(point) && visited.has(cityId, point.id);
  const isShown = (point) => matchesFilters(point, filters, isPending, isHighlighted, isVisited);
  const filteredPoints = () => points.filter(isShown);
  /** Drawn on the map: what the filters show plus the search's exceptions. Counters, nearby and route only count the former. */
  const isOnScreen = (point) => isShown(point) || revealed.has(point.id);
  const reasonsFor = (point) => exclusionReasons(point, filters, { dayLabel, isPending, isHighlighted, isVisited });

  /** The number a point shows now: { day, number }, or null (switch off, searching, or its day is filtered out). */
  function numberOf(point) {
    const stop = orderOn && !searchHits ? order.stops.get(point.id) : null;
    return stop && (!filters.days.length || filters.days.includes(stop.day)) ? stop : null;
  }
  /** With numbers on the map, what is not part of any day's plan steps back, unless a filter asks for it. */
  const isOffPlan = (point) => (point.type === 'restaurant' || point.day === 'extra')
    && orderOn && !searchHits && !filters.kinds.length && !filters.only.length && !isHighlighted(point)
    && points.some((other) => numberOf(other) && isShown(other));

  /** Line of the day (only with exactly one day filtered and all its stops on screen); a run never crosses the free afternoon. */
  function paintRoute() {
    routeLayer.clearLayers();
    const day = singleRouteDay(filters);
    const runs = day && orderOn && !searchHits ? order.runs.get(day) : null;
    if (!runs) return;
    const byPointId = new Map(points.map((point) => [point.id, point]));
    const stops = runs.flat().map((id) => byPointId.get(id));
    if (!stops.every((point) => point && isShown(point))) return;
    const color = markerColorForPoint(stops[0]);
    for (const run of runs) {
      if (run.length < 2) continue;
      const line = run.map((id) => [byPointId.get(id).lat, byPointId.get(id).lng]);
      routeLayer.addLayer(L.polyline(line, { color: '#fff', weight: 7, opacity: 0.9, interactive: false }));
      routeLayer.addLayer(L.polyline(line, { color, weight: 3.5, interactive: false, className: 'route-line' }));
    }
  }

  /** Numbers that would cover each other join in one marker until the map is close enough. */
  function paintOrderGroups() {
    orderGroupLayer.clearLayers();
    const zoom = map.getZoom();
    // Booked and highlighted places keep their own marker, as they do with the cluster groups.
    const alone = (point) => point.booked || isHighlighted(point);
    // The hotel (its card has the taxi screen) must stay tappable too.
    const obstacles = points.filter((point) => isShown(point) && (point.type === 'hotel' || (numberOf(point) && alone(point)))).map((point) => map.project([point.lat, point.lng], zoom));
    const items = zoom >= SPLIT_ZOOM ? [] : points
      .filter((point) => numberOf(point) && isShown(point) && !alone(point))
      .map((point) => ({ point, ...numberOf(point) }))
      .sort((a, b) => Number(a.day) - Number(b.day) || a.number - b.number)
      .map((item) => { const { x, y } = map.project([item.point.lat, item.point.lng], zoom); return { ...item, x, y }; });
    const singleDay = Boolean(singleRouteDay(filters));
    const groupBox = (group, spot = group[0]) => {
      if (group.length === 1) return markerBox(spot, group[0].number, `día ${group[0].day}`);
      const info = groupInfo(group);
      return markerBox(spot, info.label, groupTag(info, false));
    };
    // With «día N» labels (no single day filtered) the whole marker counts, so no label ends up hidden.
    const groups = (singleDay ? mergeClose(items) : mergeBoxes(items, groupBox)).filter((group) => group.length > 1);
    const fixed = points.filter((point) => isShown(point) && (point.type === 'hotel' || (numberOf(point) && alone(point)))).map((point) => {
      const { x, y } = map.project([point.lat, point.lng], zoom);
      return markerBox({ x, y }, numberOf(point)?.number ?? '', numberOf(point) ? `día ${numberOf(point).day}` : '');
    });
    const next = new Set(groups.flat().map((item) => item.point.id));
    const changed = [...new Set([...merged, ...next])].filter((id) => merged.has(id) !== next.has(id));
    merged = next;
    points.filter((point) => changed.includes(point.id)).forEach(paintSearchMarker);
    for (const group of groups) {
      const info = groupInfo(group);
      const color = info.day ? markerColorForPoint(group[0].point) : '#22303c';
      const tag = groupTag(info, singleDay);
      const spot = singleDay ? stepAside(group[0], obstacles, HIT_SIZE) : clearOf(group[0], (at) => groupBox(group, at), fixed);
      const marker = L.marker(map.unproject([spot.x, spot.y], zoom), {
        zIndexOffset: 650,
        title: info.name,
        icon: L.divIcon({
          className: 'order-group',
          html: `<b style="--marker-color:${color}" aria-hidden="true">${info.label}</b>${tag ? `<em style="--marker-color:${color}" aria-hidden="true">${tag}</em>` : ''}`,
          iconSize: [HIT_SIZE, HIT_SIZE],
          iconAnchor: [HIT_SIZE / 2, HIT_SIZE / 2]
        })
      });
      marker.on('click', () => map.fitBounds(L.latLngBounds(group.map((item) => [item.point.lat, item.point.lng])), { padding: [80, 80], maxZoom: SPLIT_ZOOM, animate: !reducedMotionNow() }));
      orderGroupLayer.addLayer(marker);
    }
  }
  map.on('zoomend', () => { if (points.length) paintOrderGroups(); });
  const PIN_HEAD = 56; // px from the point to the top of its marker (a pin enlarged by a search), with a little air
  const PIN_FOOT = 28; // px from the point to the bottom of its marker and day label
  /** Lowest edge of what floats over the top of the full-screen map, in map pixels. */
  const topControlsBottom = () => {
    const top = mapElement.getBoundingClientRect().top;
    return Math.max(0, ...['map-search-field', 'map-city-button', 'map-shown-pill', 'map-search-count']
      .map((id) => document.getElementById(id)?.getBoundingClientRect())
      .filter((box) => box?.height)
      .map((box) => box.bottom - top));
  };
  /**
   * Where a pin's point may sit, in map pixels: below the chips and above the card, name included. The card does not end
   * at the bottom of the map, so its real top is measured. With no room for both (narrow phone, three rows of chips),
   * the card gets shorter and scrolls.
   */
  function roomForPin(card) {
    const mapTop = mapElement.getBoundingClientRect().top;
    const cardTop = () => card.offsetParent.getBoundingClientRect().top + card.offsetTop - mapTop; // not moved by its entry animation
    const from = topControlsBottom() + PIN_HEAD;
    const missing = from + PIN_FOOT - cardTop();
    if (missing > 0) card.style.maxHeight = `${Math.ceil(card.offsetHeight - missing)}px`;
    return { from, to: Math.max(from, cardTop() - PIN_FOOT) };
  }
  /**
   * Moves the map so the chosen point sits in the free space above the bottom card (it used to end up under it).
   * zoom: the zoom to show it at (default: the current one). onlyIfCovered: leave the map alone when the point is already clear.
   */
  function revealAboveCard(point, { zoom = map.getZoom(), onlyIfCovered = false } = {}) {
    const card = document.getElementById('map-card');
    if (card) card.style.maxHeight = ''; // a previous pin may have shortened it
    const covered = card && !card.hidden ? card.offsetHeight + 16 : 0;
    const latlng = L.latLng(point.lat, point.lng);
    const size = map.getSize().y;
    let wanted = (size - covered) / 2; // where on screen the point should end up
    let clear = null; // the band a marker must stay in: a highlighted place, one of the user's pins, or one the search brought back
    if (covered && inMapView() && (isHighlighted(point) || point.own || revealed.has(point.id))) clear = roomForPin(card);
    if (clear) wanted = Math.min(Math.max(wanted, clear.from), clear.to);
    if (onlyIfCovered) {
      const y = map.latLngToContainerPoint(latlng).y;
      if (clear ? y >= clear.from && y <= clear.to : y < size - covered - 24 && y > 120) return;
    }
    const centre = map.unproject(map.project(latlng, zoom).add([0, size / 2 - wanted]), zoom);
    map.setView(centre, zoom, { animate: !reducedMotionNow() });
  }

  /** Bottom card of the full-screen map: the place, its actions and the nearest places as a carousel. */
  function selectPoint(point) {
    const nearest = points
      .filter((other) => other.id !== point.id && other.day !== 'extra')
      .map((other) => ({ other, km: distanceKm(point, other) }))
      .sort((a, b) => a.km - b.km).slice(0, 6)
      .map(({ other, km }) => ({ point: other, label: formatDistance(km) }));
    document.dispatchEvent(new CustomEvent('map:select', { detail: { point, content: buildCard(point), nearby: nearest } }));
  }

  let flyNext = false; // set by setCity({ fly }) for the one refresh that moves the map to the new city
  const reducedMotion = reducedMotionNow;

  function refreshMapPoints({ fit = true } = {}) {
    merged = new Set();
    const visiblePoints = filteredPoints();
    matchSearch();
    const onScreen = points.filter(isOnScreen);
    markerLayer.clearLayers();
    looseLayer.clearLayers();
    onScreen.forEach((point) => layerFor(point).addLayer(markerByKey.get(cityKey(cityId, point.id))));
    mapFilterStatus.textContent = describeFilters(filters, visiblePoints.length, points.length, dayLabel);
    const fitPoints = searchHits ? onScreen.filter((point) => searchHits.has(point.id)) : visiblePoints;
    paintSearch();
    if (fit && fitPoints.length) {
      const bounds = L.latLngBounds(fitPoints.map((point) => [point.lat, point.lng]));
      if (userLatLng) {
        const nearest = Math.min(...fitPoints.map((point) => distanceKm(userLatLng, point)));
        if (nearest < 15) bounds.extend([userLatLng.lat, userLatLng.lng]);
      }
      if (flyNext) map.flyToBounds(bounds.pad(0.12), { duration: 0.7 });
      else if (inMapView() && orderOn && !searchHits && singleRouteDay(filters)) {
        // A day with numbers: frame it inside the free part of the map, clear of the chips above and the button column.
        map.fitBounds(bounds, { paddingTopLeft: [30, topControlsBottom() + 30], paddingBottomRight: [90, 40] });
      } else map.fitBounds(bounds.pad(0.12), searchHits ? { maxZoom: 16 } : {});
    }
    if (userLatLng) renderNearby();
    mapElement.classList.toggle('has-visit-order', points.some((point) => numberOf(point) && isShown(point)));
    paintRoute();
    paintOrderGroups();
    announce();
  }

  const visitedSummary = byId('visited-summary');
  /** Tells the rest of the page (full-screen map chips, counters) what the map is showing. */
  function announce() {
    const count = cityId ? countVisited(visited, cityId, basePoints) : { done: 0, total: 0 };
    if (visitedSummary) {
      visitedSummary.textContent = count.total ? `${count.done} de ${count.total} lugares visitados` : '';
      visitedSummary.dataset.done = String(count.done);
    }
    document.dispatchEvent(new CustomEvent('map:state', { detail: {
      visited: count,
      filters: activeFilterList(filters, dayLabel),
      shown: filteredPoints().length,
      total: points.length,
      search: searchSummary
    } }));
  }
  visited.subscribe(({ id }) => {
    const point = points.find((item) => item.id === id);
    if (!point) return;
    paintMarker(point);
    const button = visitButtons.get(id);
    if (button) paintVisitButton(button, point);
    if (filters.only.length) refreshMapPoints(); else announce();
  });

  /** A «Tipo» chip with nothing behind it in this city (no favourites yet, no own places, no stamps…) is not offered, unless it is on. */
  const hasKind = { favoritos: isHighlighted, mios: (point) => point.own, sellos: (point) => point.stamp, recomendados: (point) => point.recommended };
  const paintHighlightSwitch = () => {
    kindButtons.forEach((button) => {
      const has = hasKind[button.dataset.mapKind];
      if (has) button.hidden = !filters.kinds.includes(button.dataset.mapKind) && !points.some(has);
    });
  };
  highlights.subscribe(({ id }) => {
    const point = points.find((item) => item.id === id);
    if (!point) return paintHighlightSwitch();
    Object.values(pinButtons.get(id) ?? {}).forEach((button) => paintPinButton(button, isHighlighted(point)));
    const marker = markerByKey.get(cityKey(cityId, id));
    const shown = markerLayer.hasLayer(marker) || looseLayer.hasLayer(marker);
    markerLayer.removeLayer(marker);
    looseLayer.removeLayer(marker);
    if (shown) layerFor(point).addLayer(marker);
    paintMarker(point);
    if (filters.kinds.includes('favoritos')) refreshMapPoints(); else announce();
    paintHighlightSwitch();
  });

  /** Every filter button shows its own state; "Todos los días" / "Todos los puntos" are on when nothing of theirs is chosen. */
  function paintFilterButtons() {
    setPressed([...document.querySelectorAll('.map-filter')], (button) => (button.dataset.mapFilter === 'todos' ? !filters.days.length : filters.days.includes(button.dataset.mapFilter)));
    setPressed(kindButtons, (button) => (button.dataset.mapKind === 'todos' ? !filters.kinds.length : filters.kinds.includes(button.dataset.mapKind)));
    setPressed(onlyButtons, (button) => filters.only.includes(button.dataset.mapOnly));
  }
  function applyFilters(next) {
    filters = { days: [...next.days], kinds: [...next.kinds], only: [...next.only] };
    paintFilterButtons();
    refreshMapPoints();
    paintHighlightSwitch();
  }
  const toggleDay = (value) => applyFilters({ ...filters, days: value === 'todos' ? [] : toggleValue(filters.days, value) });
  kindButtons.forEach((button) => button.addEventListener('click', () => {
    const kind = button.dataset.mapKind;
    // «Mis puntos» is a view on its own: choosing it drops the other types, choosing another type drops it.
    const kinds = kind === 'todos' ? [] : kind === 'mios' ? toggleValue(filters.kinds.filter((item) => item === 'mios'), kind) : toggleValue(filters.kinds.filter((item) => item !== 'mios'), kind);
    applyFilters({ ...filters, kinds });
  }));
  // «Estado» is one or the other: «Pendientes» and «Visitados» together would show nothing.
  onlyButtons.forEach((button) => button.addEventListener('click', () => applyFilters({ ...filters, only: filters.only.includes(button.dataset.mapOnly) ? [] : [button.dataset.mapOnly] })));

  const paintOrderToggle = () => orderToggle.setAttribute('aria-checked', String(orderOn));
  paintOrderToggle();
  orderToggle.addEventListener('click', () => {
    orderOn = !orderOn;
    try { localStorage.setItem(ORDER_KEY, orderOn ? 'on' : 'off'); } catch { /* private mode: for this visit only */ }
    paintOrderToggle();
    refreshMapPoints({ fit: false });
  });

  function renderDayFilters() {
    const days = [
      { value: 'todos', label: 'Todos los días' },
      ...config.dayFilters,
      ...(hasAlternatives() ? [{ value: 'extra', label: 'Alternativas', color: config.alternativeCategories?.[0]?.color }] : [])
    ];
    // The coloured dot is the day's colour on the map, so the day list is also the colour legend.
    byId('map-day-filters').replaceChildren(...days.map(({ value, label, color }) =>
      h('button', {
        class: 'filter map-filter',
        type: 'button',
        'aria-pressed': String(value === 'todos'),
        dataset: { mapFilter: value },
        onclick: () => toggleDay(value)
      }, color && h('span', { class: 'map-filter-dot', style: `--day-color:${color}`, 'aria-hidden': 'true' }), label)
    ));
  }

  function renderLegend() {
    const swatch = (props) => h('i', props);
    const item = (icon, text) => h('span', {}, icon, ` ${text}`);
    const entries = [
      ...config.dayFilters.map((day) => item(swatch({ style: `background:${day.color}` }), day.legend)),
      item(swatch({ class: 'restaurant-shape' }), 'Diamante · restaurantes y paradas gastronómicas (el color conserva la jornada)'),
      item(swatch({ class: 'visit-shape', style: 'background:#8a9699' }), 'Círculo · visitas y puntos de interés'),
      item(swatch({ class: 'hotel-shape', style: `background:${HOTEL_COLOR}` }), 'Hotel · alojamiento del grupo'),
      ...(hasAlternatives() ? config.alternativeCategories.map((category) => item(swatch({ style: `background:${category.color}` }), category.legend)) : []),
      item(swatch({ class: 'own-shape' }), 'Alfiler rojo · puntos que has añadido tú'),
      item(swatch({ class: 'highlight-shape' }), 'Estrella amarilla · lugar favorito'),
      item(swatch({ class: 'visited-shape' }), '✓ Atenuado · ya visitado'),
      item(swatch({ class: 'route-shape' }), 'Número · orden de visita de las paradas fijas (con un solo día, unidas por una línea)'),
      item(swatch({ class: 'location' }), 'Azul intenso · tu ubicación GPS'),
      item(swatch({ class: 'accuracy' }), 'Azul claro · precisión estimada del GPS')
    ];
    byId('map-legend').replaceChildren(...entries);
    byId('map-legend-summary').textContent = config.legendSummary;
  }

  function renderNearby() {
    if (!userLatLng) return;
    const ordered = filteredPoints()
      .filter((point) => point.type !== 'hotel')
      .map((point) => ({ point, distance: distanceKm(userLatLng, point) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 7);
    nearbyList.replaceChildren(...ordered.map(({ point, distance }) => {
      const button = h('button', { type: 'button', onclick: () => {
        if (!isOnMap(point)) applyFilters(emptyFilters());
        map.setView([point.lat, point.lng], Math.max(16, map.getZoom()));
        openDetail(point.id);
      } }, point.name, h('small', {}, point.desc));
      return h('li', {},
        button,
        h('span', { class: 'nearby-distance' }, formatDistance(distance)),
        externalLink(googleDirectionsUrl(point), 'Cómo llegar con Google Maps ↗', 'nearby-directions')
      );
    }));
    const far = config ? distanceIfFarFromCity(userLatLng, config.center) : null;
    const cityName = document.querySelector('[data-city-name]')?.textContent ?? 'la ciudad';
    nearbyStatus.classList.toggle('is-far', far !== null);
    nearbyStatus.textContent = `${far !== null ? `Estás a ${formatFarDistance(far)} de ${cityName}: lo que ves son los puntos de esta guía más cercanos a ti, aunque quedan lejos. ` : ''}Los ${ordered.length} lugares más próximos, ordenados por distancia en línea recta. La ruta real puede ser más larga.${currentAccuracy ? ` Precisión GPS aproximada: ${Math.round(currentAccuracy)} m.` : ''}`;
  }

  function updateUserLocation(position, centerMap) {
    userLatLng = { lat: position.coords.latitude, lng: position.coords.longitude };
    currentAccuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null;
    userLocationLayer.clearLayers();
    if (currentAccuracy && currentAccuracy > 0) {
      L.circle([userLatLng.lat, userLatLng.lng], {
        radius: currentAccuracy, color: '#2466bd', weight: 1, opacity: 0.55, fillColor: '#2466bd', fillOpacity: 0.1, interactive: false
      }).addTo(userLocationLayer);
    }
    const userIcon = L.divIcon({ className: 'user-location-marker', html: '<span aria-hidden="true"></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
    L.marker([userLatLng.lat, userLatLng.lng], { icon: userIcon, keyboard: false, zIndexOffset: 1000 })
      .bindPopup(`Tu ubicación${currentAccuracy ? ` · precisión ±${Math.round(currentAccuracy)} m` : ''}`)
      .addTo(userLocationLayer);
    if (centerMap || followMap) map.setView([userLatLng.lat, userLatLng.lng], Math.max(map.getZoom(), 15));
    renderNearby();
  }

  function geolocationError(error) {
    const messages = {
      1: 'No se ha concedido el permiso de ubicación. Revisa los permisos de Safari/Chrome y los ajustes de localización del dispositivo.',
      2: 'El dispositivo no ha podido determinar tu posición. Comprueba que la localización esté activada y vuelve a intentarlo.',
      3: 'La petición de ubicación ha tardado demasiado. Prueba de nuevo en una zona despejada.'
    };
    nearbyStatus.textContent = messages[error.code] || 'No se ha podido acceder a tu ubicación.';
    locateButton.disabled = false;
    locateButton.textContent = '⌖ Volver a intentar';
    if (followMap) stopFollowing(false);
  }

  function geolocationAvailable() {
    if (!window.isSecureContext) {
      nearbyStatus.textContent = 'La ubicación requiere una conexión segura HTTPS. Abre la guía desde su dirección de GitHub Pages.';
      return false;
    }
    if (!('geolocation' in navigator)) {
      nearbyStatus.textContent = 'Este navegador no ofrece geolocalización. Abre la guía en Safari (iPhone) o Chrome (Android).';
      return false;
    }
    return true;
  }

  function stopFollowing(updateStatus = true) {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    followMap = false;
    followButton.setAttribute('aria-pressed', 'false');
    followButton.textContent = '◎ Seguir ubicación';
    if (updateStatus) nearbyStatus.textContent = userLatLng
      ? 'Seguimiento detenido. Tu última posición sigue marcada en el mapa.'
      : 'Seguimiento detenido.';
  }

  locateButton.addEventListener('click', () => {
    if (!geolocationAvailable()) return;
    locateButton.disabled = true;
    locateButton.textContent = 'Buscando ubicación…';
    nearbyStatus.textContent = 'Solicitando tu ubicación al dispositivo…';
    navigator.geolocation.getCurrentPosition((position) => {
      updateUserLocation(position, true);
      locateButton.disabled = false;
      locateButton.textContent = '⌖ Actualizar mi ubicación';
    }, geolocationError, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  });
  followButton.addEventListener('click', () => {
    if (followMap) { stopFollowing(); return; }
    if (!geolocationAvailable()) return;
    followMap = true;
    followButton.setAttribute('aria-pressed', 'true');
    followButton.textContent = '■ Detener seguimiento';
    nearbyStatus.textContent = 'Siguiendo tu ubicación. Permite unos segundos para obtener una posición GPS precisa.';
    watchId = navigator.geolocation.watchPosition((position) => updateUserLocation(position, true), geolocationError, { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
  window.addEventListener('pagehide', () => { if (watchId !== null) navigator.geolocation.clearWatch(watchId); });

  // A place of the user's own was added, renamed or deleted: its marker and the search follow, the map stays where it is.
  const repaintOwn = () => {
    if (!cityId) return;
    points.filter((point) => point.own).forEach((point) => {
      const key = cityKey(cityId, point.id);
      markerLayer.removeLayer(markerByKey.get(key));
      looseLayer.removeLayer(markerByKey.get(key));
      markerByKey.delete(key);
    });
    points = [...basePoints, ...ownPoints()];
    points.filter((point) => point.own).forEach((point) => { markerByKey.set(cityKey(cityId, point.id), buildMarker(point)); });
    searchIndex = buildMapIndex(points);
    searchHits = null;
    refreshMapPoints({ fit: false });
    points.filter((point) => point.own).forEach(paintMarker);
    paintHighlightSwitch();
  };
  own.subscribe(repaintOwn);
  // The account brought something after the map was drawn (new device, slow connection): marks and own places follow.
  userData().onIncoming(() => {
    if (!cityId) return;
    repaintOwn();
    points.forEach((point) => {
      paintMarker(point);
      const visitButton = visitButtons.get(point.id);
      if (visitButton) paintVisitButton(visitButton, point);
      Object.values(pinButtons.get(point.id) ?? {}).forEach((button) => paintPinButton(button, isHighlighted(point)));
    });
    announce();
  });

  // "Guardar mapa": see map-offline.js (shared by every view that shows the control).
  const mapOffline = initMapOffline({ button: byId('save-offline-map'), status: byId('save-offline-status'), progress: byId('save-offline-progress') });

  return {
    base,
    /** Replaces markers, filters and legend with the data of the given city. */
    setCity(index, cityConfig, { fly = false, days = [] } = {}) {
      order = visitOrder(days);
      merged = new Set();
      orderGroupLayer.clearLayers();
      flyNext = fly && !reducedMotion();
      cityId = index.cityId;
      config = cityConfig;
      basePoints = index.points;
      points = [...basePoints, ...ownPoints()];
      mapElement.dataset.city = cityId;
      markerLayer.clearLayers();
      looseLayer.clearLayers();
      visitButtons.clear();
      pinButtons.clear();
      markerByKey = new Map(points.map((point) => [cityKey(cityId, point.id), buildMarker(point)]));
      filters = emptyFilters();
      searchHits = null;
      searchQuery = '';
      revealed = new Set();
      searchIndex = buildMapIndex(points);
      routeLayer.clearLayers();
      renderDayFilters();
      // A city with nothing recommended (Hakone) does not offer the chip: it could only answer «Ver 0 lugares» (see paintHighlightSwitch).
      paintFilterButtons();
      renderLegend();
      if (!flyNext) map.setView(config.center, config.zoom); // flying: the view stays where it is and refreshMapPoints() flies to the new city
      map.invalidateSize();
      refreshMapPoints();
      flyNext = false;
      paintAllMarkers();
      paintHighlightSwitch();
      mapOffline.setPlan(planCityTiles({ center: config.center, points: basePoints }), document.querySelector('[data-city-name]')?.textContent, CITY_MEGABYTES[cityId]);
      document.dispatchEvent(new CustomEvent('map:city')); // the search field starts empty in every city
    },
    /** Call when the guide view becomes visible again: Leaflet cannot measure a hidden container. */
    refresh() { map.invalidateSize(); },
    /** After the map moves into the full-screen view: re-measure and fit the visible points again. */
    refit() { map.invalidateSize(); refreshMapPoints(); },
    /** Opens the card of a place (used by the carousel). */
    select(id) {
      const point = points.find((item) => item.id === id);
      if (!point) return;
      selectPoint(point); // opens the card first, so its height is known
      // Street level (every group is split there) with the point above the card, never under it.
      revealAboveCard(point, { zoom: Math.min(map.getMaxZoom(), Math.max(map.getZoom(), LOOSE_FROM_ZOOM)) });
    },
    /** Is this place among the ones the filters show? */
    isShown(id) { return filteredPoints().some((point) => point.id === id); },
    /** Repaints the card of a place without moving the map. */
    reopen(id) { const point = points.find((item) => item.id === id); if (point) selectPoint(point); },
    /** Removes one active filter: key 'day' | 'kind' | 'only' and its value (without a value, the whole group). */
    clearFilter(key, value) {
      const group = { day: 'days', kind: 'kinds', only: 'only' }[key];
      if (!group) return;
      applyFilters({ ...filters, [group]: value === undefined ? [] : filters[group].filter((item) => item !== value) });
    },
    clearFilters() { applyFilters(emptyFilters()); },
    /** Results of a query, shown and left out by the filters (for the list under the search field). Changes nothing on the map. */
    previewSearch(query) { return computeSearch(query); },
    /** Highlights the matches and fades the rest; an empty or too short query clears it. Returns the same as previewSearch. */
    setSearch(query) {
      const next = isSearchable(query) ? query.trim() : '';
      if (next !== searchQuery) revealed = new Set();
      searchQuery = next;
      refreshMapPoints();
      return computeSearch(query);
    },
    /** Puts matches the filters leave out on the map while this search lasts; filters and counters stay as they are. */
    reveal(ids) {
      if (!searchQuery) return;
      ids.forEach((id) => revealed.add(id));
      refreshMapPoints();
    },
    searchActive: () => Boolean(searchHits),
    /** Replaces every filter at once, e.g. { only: ['sellos'] } from the stamp book. */
    setFilters(next) { applyFilters({ ...emptyFilters(), ...next }); },
    /** Full-screen map: zoom bottom right (under «Cerca de mí»), attribution bottom left; back to Leaflet's corners in the guide. */
    placeControls(fullScreen) {
      map.zoomControl.setPosition(fullScreen ? 'bottomright' : 'topleft');
      map.attributionControl.setPosition(fullScreen ? 'bottomleft' : 'bottomright');
      if (fullScreen) credits.start();
      else credits.stop();
    },
    announce
  };
}
