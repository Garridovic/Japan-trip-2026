// «Otros lugares»: a category button only appears when it has something to show in that list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { usedCategories } from '../js/modules/filters.js';

const read = async (city, name) => JSON.parse(await readFile(new URL(`../data/cities/${city}/${name}.json`, import.meta.url), 'utf8'));

for (const city of ['tokyo', 'hakone', 'kyoto', 'osaka', 'nara']) {
  test(`[${city}] no «Otros lugares» filter leads to an empty list, and every place stays reachable`, async () => {
    const { map } = await read(city, 'city');
    const { items } = await read(city, 'extras');
    const shown = usedCategories(map.alternativeCategories ?? [], items);
    shown.forEach(({ id }) => assert.ok(items.some((item) => item.category === id), `${id} is empty`));
    assert.ok(items.every((item) => shown.some(({ id }) => id === item.category)));
    assert.ok(!shown.some(({ id }) => id === 'recomendados'), 'the friends’ picks are on the map and in «Comer», not in this list');
  });
}
