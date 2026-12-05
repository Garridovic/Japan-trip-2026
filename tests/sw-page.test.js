import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { moduleGraph } from '../scripts/preload-hints.js';
import { buildOf, isStale } from '../js/modules/updates.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The page exactly as the real sw.js answers a navigation, from a cache holding the real index.html and manifest. */
async function servedPage() {
  const listeners = {};
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    navigator: { onLine: true },
    location: { origin: 'https://example.com' },
    registration: { scope: 'https://example.com/app/', waiting: null },
    clients: { matchAll: async () => [] }
  };
  const saved = { 'index.html': read('index.html'), 'offline-manifest.json': read('offline-manifest.json') };
  const caches = { open: async () => ({ match: async (url) => { const body = saved[String(url).split('/app/')[1]]; return body === undefined ? undefined : new Response(body); } }) };
  vm.runInNewContext(read('sw.js'), { self, caches, URL, Response, fetch, setTimeout });
  let answer;
  listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.com/app/' }, respondWith: (promise) => { answer = promise; } });
  return (await answer).text();
}
const VERSION = /const VERSION = '([^']*)'/.exec(read('sw.js'))[1];

test('every local script and stylesheet of the served page carries the version, so none can come from the browser memory', async () => {
  const html = await servedPage();
  const urls = [...html.matchAll(/<(?:script\b[^>]*?\ssrc|link\b[^>]*?rel="(?:stylesheet|modulepreload)"[^>]*?\shref)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length > 50);
  for (const url of urls) assert.ok(url.endsWith(`?v=${VERSION}`), url);
});

test('the import map sends every module of the app to the same versioned address, and comes before any module', async () => {
  const html = await servedPage();
  const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)[1]).imports;
  for (const file of await moduleGraph()) assert.equal(map[`./${file}`], `./${file}?v=${VERSION}`, file);
  for (const lazy of ['js/modules/account.js', 'js/modules/analytics.js', 'js/modules/notices.js', 'js/modules/onboarding.js']) assert.ok(map[`./${lazy}`], lazy);
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('rel="modulepreload"'));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
});

const winServing = (build) => ({
  setTimeout, clearTimeout,
  MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { answer: (data) => this.port1.onmessage({ data }) }; } },
  navigator: { serviceWorker: { controller: { postMessage: (_message, [port]) => { if (build) port.answer(build); } } } }
});

test('a screen whose code is not the one the app has saved is stale; without both versions nothing is claimed', async () => {
  assert.equal(buildOf('https://example.com/js/modules/updates.js?v=abc'), 'abc');
  assert.equal(buildOf('https://example.com/js/modules/updates.js'), null);
  assert.equal(await isStale(winServing('new'), 'old'), true);
  assert.equal(await isStale(winServing('same'), 'same'), false);
  assert.equal(await isStale(winServing('new'), null), false);
  assert.equal(await isStale({ ...winServing('x'), navigator: {} }, 'old'), false);
});
