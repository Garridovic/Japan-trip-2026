// Two devices, one account. The second one is new and its network is slow: the app has already built its stores (with
// nothing stored) when the account arrives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync, META_KEY, SCHEMA_VERSION } from '../js/modules/cloud-sync.js';
import { createUserData } from '../js/modules/user-data.js';
import { createVisitedStore } from '../js/modules/visited.js';
import { createFavoritesStore } from '../js/modules/phrases.js';
import { createStampStore } from '../js/modules/stamps.js';
import { createOwnStore } from '../js/modules/own-places.js';
import { HIGHLIGHT_KEY } from '../js/modules/highlights.js';
import { createChecklistStore } from '../js/modules/checklist.js';
import { readFileSync } from 'node:fs';

const seed = JSON.parse(readFileSync(new URL('../data/global/checklist.json', import.meta.url)));

const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) }; };

function account() {
  const cloud = { meta: {} };
  cloud.fetch = async (url, options) => {
    if (options.method === 'PATCH') Object.assign(cloud.meta, JSON.parse(options.body).user_metadata);
    return { ok: true, status: 200, json: async () => structuredClone({ user_metadata: cloud.meta }) };
  };
  cloud.data = (key) => JSON.parse(cloud.meta[META_KEY]?.data?.[key] ?? 'null');
  return cloud;
}

function device(cloud) {
  const storage = memory();
  const userData = createUserData(storage, { setTimer: () => 1, clearTimer: () => {} });
  const sync = createCloudSync({ domain: 't.eu.auth0.com', userId: 'google-oauth2|1', userData, storage, fetchFn: cloud.fetch, getToken: async () => 'tok', setTimer: () => 1, clearTimer: () => {} });
  return { storage, userData, sync };
}

test('what one device highlights reaches a new one', async () => {
  const cloud = account();
  const phone = device(cloud);
  createVisitedStore(phone.userData.storage, HIGHLIGHT_KEY).set('kyoto', 'nishiki', true);
  await phone.sync.reconcile();
  const web = device(cloud);
  await web.sync.reconcile();
  assert.equal(createVisitedStore(web.userData.storage, HIGHLIGHT_KEY).has('kyoto', 'nishiki'), true);
});

test('highlights that arrive after the store was built are seen, and highlighting there keeps them', async () => {
  const cloud = account();
  const phone = device(cloud);
  createVisitedStore(phone.userData.storage, HIGHLIGHT_KEY).set('kyoto', 'nishiki', true);
  await phone.sync.reconcile();

  const web = device(cloud);
  const store = createVisitedStore(web.userData.storage, HIGHLIGHT_KEY); // the app did not wait for the account
  assert.equal(store.has('kyoto', 'nishiki'), false);
  await web.sync.reconcile();
  assert.equal(store.has('kyoto', 'nishiki'), true, 'the store sees what the account brought');

  store.set('kyoto', 'fushimi', true);
  await web.sync.reconcile();
  assert.deepEqual(cloud.data(HIGHLIGHT_KEY), { kyoto: ['fushimi', 'nishiki'] }, 'nothing is deleted from the account');
});

test('favourites, stamps and own places arriving late are not overwritten either', async () => {
  const cloud = account();
  const phone = device(cloud);
  createFavoritesStore(phone.userData.storage, 'japan-trip:dish-favorites').toggle('ramen');
  createStampStore(phone.userData.storage, { makeId: () => 'one' }).add({ label: 'Uno' });
  createOwnStore(phone.userData.storage).add({ city: 'kyoto', name: 'Uno', lat: 35, lng: 135.7 });
  await phone.sync.reconcile();

  const web = device(cloud);
  const dishes = createFavoritesStore(web.userData.storage, 'japan-trip:dish-favorites');
  const stamps = createStampStore(web.userData.storage, { makeId: () => 'two' });
  const own = createOwnStore(web.userData.storage);
  await web.sync.reconcile();
  assert.equal(dishes.has('ramen'), true);
  dishes.toggle('udon');
  stamps.add({ label: 'Dos' });
  own.add({ city: 'kyoto', name: 'Dos', lat: 35.1, lng: 135.8 });
  await web.sync.reconcile();
  assert.deepEqual(cloud.data('japan-trip:dish-favorites'), ['ramen', 'udon']);
  assert.deepEqual(cloud.data('stamps-v1').entries.map((e) => e.label).sort(), ['Dos', 'Uno']);
  assert.deepEqual(cloud.data('own-places-v1').entries.map((e) => e.name).sort(), ['Dos', 'Uno']);
});

test('whoever listens is told when the account changes what this device has', async () => {
  const cloud = account();
  const phone = device(cloud);
  createVisitedStore(phone.userData.storage, HIGHLIGHT_KEY).set('kyoto', 'nishiki', true);
  await phone.sync.reconcile();
  const web = device(cloud);
  let told = 0;
  web.userData.onIncoming(() => { told += 1; });
  await web.sync.reconcile();
  await web.sync.reconcile();
  assert.equal(told, 1);
});

test('a key this version does not know is left in the account, not deleted', async () => {
  const cloud = account();
  cloud.meta[META_KEY] = { v: SCHEMA_VERSION, updatedAt: 1, data: { 'something-new-v1': '["x"]' } };
  const web = device(cloud);
  createVisitedStore(web.userData.storage, HIGHLIGHT_KEY).set('kyoto', 'nishiki', true);
  await web.sync.reconcile();
  assert.equal(cloud.meta[META_KEY].data['something-new-v1'], '["x"]');
  assert.equal(web.storage.getItem('something-new-v1'), null);
});

test('a screen that is behind sends what the person asked for, never the opposite', async () => {
  const cloud = account();
  const phone = device(cloud);
  createFavoritesStore(phone.userData.storage, 'japan-trip:dish-favorites').toggle('ramen');
  createChecklistStore(seed, phone.userData.storage).toggle('pasaporte');
  await phone.sync.reconcile();

  const web = device(cloud);
  const dishes = createFavoritesStore(web.userData.storage, 'japan-trip:dish-favorites');
  const lists = createChecklistStore(seed, web.userData.storage);
  await web.sync.reconcile();
  dishes.set('ramen', true); // the star on screen was still empty
  lists.setDone('pasaporte', true); // so was the box
  await web.sync.reconcile();
  assert.deepEqual(cloud.data('japan-trip:dish-favorites'), ['ramen']);
  assert.deepEqual(cloud.data('checklists-v2').done, ['pasaporte']);
  assert.equal(lists.groups().flatMap((list) => list.items).find((item) => item.id === 'pasaporte').checked, true);
});

test('opening a screen writes nothing when there is nothing to tidy up', () => {
  const { userData } = device(account());
  createFavoritesStore(userData.storage, 'japan-trip:dish-favorites').prune(new Set(['ramen']));
  assert.deepEqual(userData.snapshot().data, {});
});
