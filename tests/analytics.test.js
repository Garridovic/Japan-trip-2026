import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CLICKS, INPUTS, SUBMITS, OPENINGS, BLOCKED, QUEUE_KEY, QUEUE_LIMIT, REPEAT_MS, API_HOST, SDK_URL, isEnabled, appAddress, cleanUrl, scrub, posthogOptions, createQueue, initAnalytics } from '../js/modules/analytics.js';
import { ANALYTICS_CONFIG } from '../assets/analytics-config.js';

const ORIGIN = 'https://garridovic.github.io';
const memoryStorage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
};

test('only on with a project key, on the published host, with a person and without opt-out', () => {
  const on = { config: { key: 'phc_abc123', hosts: ['garridovic.github.io'] }, hostname: 'garridovic.github.io', webdriver: false, optedOut: false };
  assert.equal(isEnabled(on), true);
  assert.equal(isEnabled({ ...on, config: { ...on.config, key: '' } }), false);
  assert.equal(isEnabled({ ...on, config: { ...on.config, key: 'phx_personalkey' } }), false); // a personal key is a secret: never accepted
  assert.equal(isEnabled({ ...on, hostname: '127.0.0.1' }), false);
  assert.equal(isEnabled({ ...on, webdriver: true }), false);
  assert.equal(isEnabled({ ...on, optedOut: true }), false);
  assert.deepEqual(ANALYTICS_CONFIG.hosts, ['garridovic.github.io']);
  assert.ok(ANALYTICS_CONFIG.key === '' || ANALYTICS_CONFIG.key.startsWith('phc_'));
});

test('addresses of the app keep only their path and view, in strings and in keys', () => {
  const url = `${ORIGIN}/Japan-trip-2026/?city=kyoto&view=mapa&lista=SECRET&code=abc#dia12`;
  assert.equal(cleanUrl(url, ORIGIN), `${ORIGIN}/Japan-trip-2026/?view=mapa`);
  assert.equal(cleanUrl(`${ORIGIN}/Japan-trip-2026/?view=evil&q=x`, ORIGIN), `${ORIGIN}/Japan-trip-2026/`);
  assert.equal(cleanUrl('https://other.example/?q=1', ORIGIN), 'https://other.example/?q=1');
  const event = scrub({ event: '$$heatmap', timestamp: new Date(0), properties: { $current_url: url, $heatmap_data: { [url]: [1], [`${ORIGIN}/Japan-trip-2026/?view=mapa`]: [2] } } }, ORIGIN);
  assert.doesNotMatch(JSON.stringify(event), /SECRET|code=|kyoto/);
  assert.deepEqual(event.properties.$heatmap_data, { [`${ORIGIN}/Japan-trip-2026/?view=mapa`]: [1, 2] });
  assert.ok(event.timestamp instanceof Date);
});

test('the address bar keeps only what the guide uses, so nothing foreign reaches a recording', () => {
  assert.equal(appAddress(`${ORIGIN}/Japan-trip-2026/?city=kyoto&fbclid=abc&view=mapa&tab=comer&utm_source=x#dia12`),
    `${ORIGIN}/Japan-trip-2026/?city=kyoto&view=mapa&tab=comer#dia12`);
  assert.equal(appAddress(`${ORIGIN}/Japan-trip-2026/?fbclid=abc`), `${ORIGIN}/Japan-trip-2026/`);
});

test('PostHog is set up for the EU, without cookies, typed text or element texts', () => {
  const options = posthogOptions(ORIGIN);
  assert.equal(API_HOST, 'https://eu.i.posthog.com');
  assert.equal(new URL(SDK_URL).hostname, 'eu-assets.i.posthog.com');
  assert.equal(options.persistence, 'localStorage');
  assert.equal(options.session_recording.maskAllInputs, true);
  assert.equal(options.session_recording.blockSelector, BLOCKED);
  assert.equal(options.mask_all_text, true);
  assert.equal(options.capture_heatmaps, true);
  for (const name of ['aria-label', 'value', 'href']) assert.ok(options.autocapture.element_attribute_ignorelist.includes(name));
  assert.equal(options.enable_recording_console_log, false);
  assert.equal(options.before_send(null), null);
});

test('named events wait with their time while PostHog or the connection is missing, and go out once, in order', () => {
  const storage = memoryStorage();
  let time = 1000;
  let online = false;
  const first = createQueue({ storage, now: () => time, online: () => online });
  first.track('a', { c: 'kyoto' });
  first.track('b');
  const sent = [];
  first.connect((item) => sent.push(item)); // loaded, still offline
  assert.deepEqual(sent, []);
  const later = createQueue({ storage, now: () => time, online: () => true }); // the app is opened again
  later.connect((item) => sent.push(item));
  assert.deepEqual(sent, [{ n: 'a', t: 1000, c: 'kyoto' }, { n: 'b', t: 1000 }]);
  assert.equal(storage.getItem(QUEUE_KEY), null);
});

test('the same name within a few seconds counts once; the queue is bounded and survives broken storage', () => {
  let time = 0;
  const queue = createQueue({ storage: { getItem: () => '{not json', setItem: () => { throw new Error('full'); } }, now: () => time });
  queue.track('mapa/buscar');
  queue.track('mapa/buscar');
  assert.equal(queue.pending().length, 1);
  time = REPEAT_MS;
  queue.track('mapa/buscar');
  assert.equal(queue.pending().length, 2);
  for (let i = 0; i < QUEUE_LIMIT + 5; i += 1) queue.track(`n${i}`);
  assert.equal(queue.pending().length, QUEUE_LIMIT);
  createQueue({ storage: null }).track('a');
});

test('?analitica=no is remembered and nothing starts, not even the question', () => {
  const storage = memoryStorage();
  const win = (search) => ({ localStorage: storage, location: { search, hostname: 'garridovic.github.io' }, navigator: {} });
  const config = { key: 'phc_abc', hosts: ['garridovic.github.io'] };
  assert.equal(initAnalytics({ config, win: win('?analitica=no') }), false);
  assert.equal(initAnalytics({ config, win: win('') }), false);
});

test('every event name is a short fixed label and every fixed id or class still exists in the app', async () => {
  const modules = ['feedback', 'proximity-ui', 'account', 'render', 'afternoon-ui', 'phrases-ui', 'dishes-ui', 'checklist-ui', 'list-share-ui', 'lodging-ui', 'map', 'map-view', 'map-search-ui', 'progress-ui', 'search-ui', 'tips-ui', 'taxi-ui', 'today', 'tabs', 'filters', 'weather-ui', 'stamps-ui'];
  const source = (await Promise.all(['index.html', ...modules.map((name) => `js/modules/${name}.js`)].map((file) => readFile(file, 'utf8')))).join('\n');
  for (const [selector, name] of [...CLICKS, ...INPUTS, ...SUBMITS, ...OPENINGS]) {
    assert.match(name, /^[a-z-]+\/[a-z-]+$/);
    for (const [, token] of selector.replace(/\[[^\]]*\]/g, '').matchAll(/[#.]([a-z][a-z-]*)/g)) {
      const found = source.includes(token) || (token.startsWith('is-') && source.includes(token.slice(3)));
      assert.ok(found, `«${token}» (${name}) is no longer in the app`);
    }
  }
});

test('every blocked area still exists in the app', async () => {
  const files = ['index.html', ...['checklist-ui', 'feedback', 'proximity-ui', 'map', 'map-view', 'own-places-ui'].map((name) => `js/modules/${name}.js`)];
  const source = (await Promise.all(files.map((file) => readFile(file, 'utf8')))).join('\n') + await readFile('assets/vendor/leaflet/leaflet.js', 'utf8');
  for (const selector of BLOCKED.split(', ')) assert.ok(source.includes(selector.slice(1).replace(/^leaflet-overlay-pane$/, 'overlay')), `«${selector}» is no longer in the app`);
});
