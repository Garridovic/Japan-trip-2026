import test from 'node:test';
import assert from 'node:assert/strict';
import { HIGHLIGHT_KEY, isHighlightable, pinLabel, highlightLabel } from '../js/modules/highlights.js';
import { createVisitedStore, VISITED_KEY } from '../js/modules/visited.js';
import { emptyFilters, matchesFilters, activeFilterList } from '../js/modules/map-filters.js';
import { mergeData } from '../js/modules/sync-merge.js';
import { SYNCED_KEYS } from '../js/modules/user-data.js';

test('highlighted places are stored apart from the visited ones', () => {
  const data = {};
  const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  const store = createVisitedStore(storage, HIGHLIGHT_KEY);
  assert.equal(store.toggle('kyoto', 'nishiki'), true);
  assert.deepEqual(JSON.parse(data[HIGHLIGHT_KEY]), { kyoto: ['nishiki'] });
  assert.equal(data[VISITED_KEY], undefined);
  assert.equal(createVisitedStore(storage, HIGHLIGHT_KEY).has('kyoto', 'nishiki'), true);
});

test('hotels are not highlighted and the name on the pin drops the details', () => {
  assert.equal(isHighlightable({ type: 'hotel' }), false);
  assert.equal(isHighlightable({ type: 'restaurant' }), true);
  assert.equal(pinLabel('Teatro Kabukiza · kabuki 14:30'), 'Teatro Kabukiza');
  assert.equal(pinLabel('Isetatsu (papel chiyogami)'), 'Isetatsu');
  assert.equal(pinLabel('Yanaka: Tennō-ji y cementerio'), 'Yanaka');
  assert.equal(pinLabel('MEGA Don Quijote Shibuya («Donki»)'), 'MEGA Don Quijote Shibuya');
  assert.equal(pinLabel('Daienji'), 'Daienji');
  assert.notEqual(highlightLabel(true), highlightLabel(false));
});

test('«Solo destacados» keeps only the highlighted places', () => {
  const points = [{ id: 'a' }, { id: 'b' }];
  const filters = { ...emptyFilters(), only: ['destacados'] };
  assert.deepEqual(points.filter((p) => matchesFilters(p, filters, () => true, (x) => x.id === 'b')), [{ id: 'b' }]);
  assert.deepEqual(activeFilterList(filters).map((item) => item.label), ['Destacados']);
});

test('highlights from two devices are merged, and removing one removes it', () => {
  const json = JSON.stringify;
  const merged = mergeData(SYNCED_KEYS, {}, { [HIGHLIGHT_KEY]: json({ kyoto: ['a'] }) }, { [HIGHLIGHT_KEY]: json({ tokyo: ['b'] }) });
  assert.deepEqual(JSON.parse(merged[HIGHLIGHT_KEY]), { kyoto: ['a'], tokyo: ['b'] });
  const base = { [HIGHLIGHT_KEY]: json({ kyoto: ['a', 'c'] }) };
  const after = mergeData(SYNCED_KEYS, base, { [HIGHLIGHT_KEY]: json({ kyoto: ['c'] }) }, base);
  assert.deepEqual(JSON.parse(after[HIGHLIGHT_KEY]), { kyoto: ['c'] });
});
