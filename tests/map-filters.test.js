import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyFilters, toggleValue, matchesFilters, countActive, singleRouteDay, activeFilterList, shownLabel, describeFilters, exclusionReasons
} from '../js/modules/map-filters.js';
import { filtersButtonLabel, OFFLINE_LABELS } from '../js/modules/map-view.js';

const points = [
  { id: 'sensoji', day: '8', type: 'visit', stamp: { name: 'Sensō-ji' } },
  { id: 'kappabashi', day: '8', type: 'restaurant' },
  { id: 'ueno', day: '9', type: 'visit' },
  { id: 'meiji', day: '19', type: 'visit', stamp: { name: 'Meiji' } },
  { id: 'shared', day: '9,19', type: 'visit' },
  { id: 'hotel', day: 'hotel', type: 'hotel' },
  { id: 'teamlab', day: 'extra', type: 'visit' }
];
const ids = (filters, isPending) => points.filter((point) => matchesFilters(point, filters, isPending)).map((point) => point.id);

test('no filters shows every point', () => {
  assert.deepEqual(ids(emptyFilters()), points.map((point) => point.id));
  assert.equal(countActive(emptyFilters()), 0);
});

test('several days add up, and a point planned for two days shows with either', () => {
  assert.deepEqual(ids({ ...emptyFilters(), days: ['8', '19'] }), ['sensoji', 'kappabashi', 'meiji', 'shared']);
  assert.deepEqual(ids({ ...emptyFilters(), days: ['9'] }), ['ueno', 'shared']);
  assert.deepEqual(ids({ ...emptyFilters(), days: ['extra'] }), ['teamlab']);
});

test('kinds: visits and food can be chosen together; visits are everything that is not a restaurant', () => {
  assert.deepEqual(ids({ ...emptyFilters(), kinds: ['restaurantes'] }), ['kappabashi']);
  assert.ok(!ids({ ...emptyFilters(), kinds: ['visitas'] }).includes('kappabashi'));
  assert.equal(ids({ ...emptyFilters(), kinds: ['visitas', 'restaurantes'] }).length, points.length);
});

test('«Tipo» chips add up (union); «Estado» narrows and combines with days', () => {
  const pending = (point) => point.type === 'visit' && point.id !== 'ueno';
  assert.deepEqual(ids({ ...emptyFilters(), kinds: ['sellos'] }), ['sensoji', 'meiji']);
  assert.deepEqual(ids({ ...emptyFilters(), kinds: ['sellos', 'restaurantes'] }), ['sensoji', 'kappabashi', 'meiji']);
  assert.deepEqual(ids({ days: ['9'], kinds: [], only: ['pendientes'] }, pending), ['shared']);
  assert.deepEqual(ids({ days: ['8', '19'], kinds: ['sellos'], only: ['pendientes'] }, pending), ['sensoji', 'meiji']);
  const visited = (point) => point.id === 'ueno';
  const shown = (filters) => points.filter((point) => matchesFilters(point, filters, pending, () => false, visited)).map((point) => point.id);
  assert.deepEqual(shown({ ...emptyFilters(), only: ['visitados'] }), ['ueno']);
});

test('toggleValue adds and removes without touching the original list', () => {
  const list = ['8'];
  assert.deepEqual(toggleValue(list, '9'), ['8', '9']);
  assert.deepEqual(toggleValue(list, '8'), []);
  assert.deepEqual(list, ['8']);
});

test('the day route needs exactly one real day', () => {
  assert.equal(singleRouteDay({ ...emptyFilters(), days: ['19'] }), '19');
  assert.equal(singleRouteDay({ ...emptyFilters(), days: ['19', '20'] }), null);
  assert.equal(singleRouteDay({ ...emptyFilters(), days: ['extra'] }), null);
  assert.equal(singleRouteDay(emptyFilters()), null);
});

test('active filters are listed with their labels, and counted one by one', () => {
  const filters = { days: ['19', 'extra'], kinds: ['restaurantes', 'sellos'], only: ['visitados'] };
  const label = (value) => (value === 'extra' ? 'Alternativas' : `${value} dic`);
  assert.deepEqual(activeFilterList(filters, label).map((item) => item.label), ['19 dic', 'Alternativas', 'Comida', 'Con sello', 'Visitados']);
  assert.equal(countActive(filters), 5);
});

test('the map pill and the status line say how many places are shown', () => {
  assert.equal(shownLabel(4, 18, 3), '4 de 18 lugares');
  assert.equal(shownLabel(18, 18, 0), '18 lugares');
  assert.equal(shownLabel(1, 1, 1), '1 de 1 lugar');
  assert.match(describeFilters(emptyFilters(), 18, 18), /Mostrando los 18 puntos/);
  assert.equal(describeFilters({ days: ['19'], kinds: [], only: ['pendientes'] }, 2, 18, (value) => `${value} dic`), 'Mostrando 2 de 18 puntos · 19 dic, Pendientes.');
});

test('the round Filtros button and the cloud have spoken names', () => {
  assert.equal(filtersButtonLabel(0), 'Filtros');
  assert.equal(filtersButtonLabel(1), 'Filtros, 1 activo');
  assert.equal(filtersButtonLabel(5), 'Filtros, 5 activos');
  assert.equal(OFFLINE_LABELS.complete, 'Mapa guardado sin conexión');
  assert.equal(OFFLINE_LABELS.none, 'Mapa sin guardar');
});

test('«Recomendados» (a «Tipo» chip) is the food recommended by friends and adds to the other kinds', () => {
  const withRecommended = [...points, { id: 'torikizoku', day: 'extra', type: 'restaurant', recommended: true }];
  const pick = (filters) => withRecommended.filter((point) => matchesFilters(point, filters)).map((point) => point.id);
  assert.deepEqual(pick({ ...emptyFilters(), kinds: ['recomendados'] }), ['torikizoku']);
  assert.ok(pick({ ...emptyFilters(), kinds: ['visitas', 'recomendados'] }).includes('torikizoku'));
  assert.deepEqual(activeFilterList({ ...emptyFilters(), kinds: ['recomendados'] }).map((item) => item.label), ['Recomendados']);
});

test('every point the filters leave out says why, and a shown one has no reason', () => {
  const dayLabel = (value) => (value === 'extra' ? 'Alternativas' : `${value} dic`);
  const hotel = { id: 'hotel', day: 'base', type: 'hotel' };
  const why = (point, filters, more) => exclusionReasons(point, { ...emptyFilters(), ...filters }, { dayLabel, ...more });
  assert.deepEqual(why(hotel, {}), []);
  assert.deepEqual(why(hotel, { days: ['9'] }), ['No es del 9 dic']);
  assert.deepEqual(why(hotel, { days: ['extra'] }), ['No es de Alternativas']);
  assert.deepEqual(why(hotel, { days: ['9', '10'] }), ['No es de tus días']);
  assert.deepEqual(why(hotel, { kinds: ['restaurantes'] }), ['No es comida']);
  assert.deepEqual(why({ type: 'restaurant' }, { kinds: ['visitas'] }), ['Es comida']);
  assert.deepEqual(why(hotel, { kinds: ['sellos', 'favoritos'], only: ['pendientes'] }, { isPending: () => false, isHighlighted: () => false }),
    ['No es de los tipos elegidos', 'No es una visita']);
  assert.deepEqual(why({ type: 'visit' }, { only: ['visitados'] }, { isVisited: () => false }), ['Sin visitar']);
  assert.deepEqual(why({ type: 'visit' }, { only: ['pendientes'] }, { isPending: () => false }), ['Ya visitado']);
  for (const point of points) {
    const filters = { ...emptyFilters(), days: ['9'], kinds: ['visitas'] };
    assert.equal(exclusionReasons(point, filters).length === 0, matchesFilters(point, filters), point.id);
  }
});
