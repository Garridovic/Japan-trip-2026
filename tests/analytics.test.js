import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CLICKS, INPUTS, SUBMITS, OPENINGS, QUEUE_KEY, QUEUE_LIMIT, REPEAT_MS, countUrl, isEnabled, createTracker, initAnalytics } from '../js/modules/analytics.js';
import { ANALYTICS_CONFIG } from '../assets/analytics-config.js';

const memoryStorage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
};
const setup = ({ storage = memoryStorage(), ...rest } = {}) => {
  const sent = [];
  const state = { online: true, failing: false, time: 0 };
  const tracker = createTracker({
    code: 'prueba', storage, now: () => state.time, wait: async () => {}, online: () => state.online,
    send: async (url) => { if (state.failing) throw new Error('blocked'); sent.push(new URL(url).searchParams.get('p')); },
    ...rest
  });
  return { tracker, sent, state, storage };
};

test('a count carries only the event name, the event and every-use flags and a cache buster', () => {
  const url = new URL(countUrl('prueba', 'taxi/abrir', 'abc'));
  assert.equal(url.origin + url.pathname, 'https://prueba.goatcounter.com/count');
  assert.deepEqual(Object.fromEntries(url.searchParams), { p: 'taxi/abrir', e: 'true', ns: 'true', rnd: 'abc' });
});

test('counting is only on with a site code, on the published host, with a person and without opt-out', () => {
  const on = { config: { code: 'prueba', hosts: ['garridovic.github.io'] }, hostname: 'garridovic.github.io', webdriver: false, optedOut: false };
  assert.equal(isEnabled(on), true);
  assert.equal(isEnabled({ ...on, config: { ...on.config, code: '' } }), false);
  assert.equal(isEnabled({ ...on, config: { ...on.config, code: 'evil.example/x' } }), false);
  assert.equal(isEnabled({ ...on, hostname: '127.0.0.1' }), false);
  assert.equal(isEnabled({ ...on, webdriver: true }), false);
  assert.equal(isEnabled({ ...on, optedOut: true }), false);
  assert.deepEqual(ANALYTICS_CONFIG.hosts, ['garridovic.github.io']);
});

test('offline or blocked, the names wait on the device and go out later, in order', async () => {
  const { tracker, sent, state, storage } = setup();
  state.online = false;
  await tracker.track('a');
  await tracker.track('b');
  assert.deepEqual(sent, []);
  state.online = true;
  state.failing = true;
  await tracker.flush();
  assert.deepEqual(JSON.parse(storage.getItem(QUEUE_KEY)), ['a', 'b']);
  state.failing = false;
  const later = setup({ storage }); // the app is opened again
  await later.tracker.flush();
  assert.deepEqual(later.sent, ['a', 'b']);
  assert.deepEqual(later.tracker.pending(), []);
});

test('the same name within a few seconds counts once; the queue is bounded', async () => {
  const { tracker, state } = setup();
  state.online = false;
  await tracker.track('mapa/buscar');
  await tracker.track('mapa/buscar');
  assert.equal(tracker.pending().length, 1);
  state.time = REPEAT_MS;
  await tracker.track('mapa/buscar');
  assert.equal(tracker.pending().length, 2);
  for (let i = 0; i < QUEUE_LIMIT + 5; i += 1) await tracker.track(`n${i}`);
  assert.equal(tracker.pending().length, QUEUE_LIMIT);
  assert.equal(tracker.pending().at(-1), `n${QUEUE_LIMIT + 4}`);
});

test('blocked or damaged storage never breaks the sender', async () => {
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
  const { tracker, sent } = setup({ storage: broken });
  await tracker.track('a');
  await setup({ storage: null }).tracker.track('a');
  assert.deepEqual(sent, ['a']);
});

test('?analitica=no is remembered and nothing starts', () => {
  const storage = memoryStorage();
  const win = (search) => ({ localStorage: storage, location: { search, hostname: 'garridovic.github.io' }, navigator: {} });
  const config = { code: 'prueba', hosts: ['garridovic.github.io'] };
  assert.equal(initAnalytics({ config, win: win('?analitica=no') }), null);
  assert.equal(initAnalytics({ config, win: win('') }), null);
});

test('every event name is a short fixed label and every fixed id or class still exists in the app', async () => {
  const modules = ['render', 'afternoon-ui', 'phrases-ui', 'dishes-ui', 'checklist-ui', 'list-share-ui', 'lodging-ui', 'map', 'map-view', 'map-search-ui', 'progress-ui', 'search-ui', 'tips-ui', 'taxi-ui', 'today', 'tabs', 'filters', 'weather-ui', 'stamps-ui'];
  const source = (await Promise.all(['index.html', ...modules.map((name) => `js/modules/${name}.js`)].map((file) => readFile(file, 'utf8')))).join('\n');
  for (const [selector, name] of [...CLICKS, ...INPUTS, ...SUBMITS, ...OPENINGS]) {
    assert.match(name, /^[a-z-]+\/[a-z-]+$/);
    for (const [, token] of selector.replace(/\[[^\]]*\]/g, '').matchAll(/[#.]([a-z][a-z-]*)/g)) {
      const found = source.includes(token) || (token.startsWith('is-') && source.includes(token.slice(3)));
      assert.ok(found, `«${token}» (${name}) is no longer in the app`);
    }
  }
});
