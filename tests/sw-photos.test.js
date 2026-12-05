import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

// Runs the real sw.js against a minimal fake browser: photos live in their own cache, survive a new version, and a saved
// copy answers when the network is slow or not needed.
const SCOPE = 'https://example.com/app/';
const abs = (path) => new URL(path, SCOPE).href;
const sha = (text) => createHash('sha1').update(text).digest('hex').slice(0, 12);
const A = 'assets/images/a-960.webp';
const B = 'assets/images/b-480.webp';

function browser({ manifest, network = async () => { throw new TypeError('offline'); } }) {
  const stores = new Map();
  const requests = [];
  const listeners = {};
  const urlOf = (key) => (typeof key === 'string' ? key : key.url);
  const caches = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        match: async (key) => store.get(urlOf(key))?.clone(),
        put: async (key, response) => { store.set(urlOf(key), response); },
        delete: async (key) => store.delete(urlOf(key)),
        keys: async () => [...store.keys()].map((url) => ({ url }))
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name)
  };
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    location: { origin: 'https://example.com' },
    navigator: { onLine: true },
    registration: { scope: SCOPE },
    clients: { matchAll: async () => [], claim: async () => {} }
  };
  const fetch = async (input) => {
    const url = urlOf(input);
    requests.push(url.replace(SCOPE, ''));
    if (url === abs('offline-manifest.json')) return new Response(JSON.stringify(manifest));
    return network(url);
  };
  // Waits are shortened so «too slow» does not take three real seconds.
  const quick = (fn, ms) => setTimeout(fn, Math.min(ms, 20));
  const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const version = source.match(/const VERSION = '([^']*)'/)[1];
  vm.runInNewContext(source, { self, caches, fetch, URL, Response, Headers, crypto, setTimeout: quick });
  const run = async (type) => { let work; listeners[type]({ waitUntil: (promise) => { work = promise; } }); await work; };
  const image = (path) => { let answer; listeners.fetch({ request: { method: 'GET', mode: 'no-cors', url: abs(path) }, respondWith: (promise) => { answer = promise; } }); return answer; };
  const seed = async (name, path, body) => (await caches.open(name)).put(abs(path), new Response(body));
  const has = async (name, path) => Boolean(await (await caches.open(name)).match(abs(path)));
  return { run, image, seed, has, stores, requests, app: `japan-guide-${version}` };
}

const manifestOf = (photos) => ({ required: [], optional: [B], warm: [A], sizes: {}, photos });

test('a new version keeps the saved photos without downloading them, and drops the old app cache', async () => {
  const { run, seed, has, requests, stores } = browser({ manifest: manifestOf({ [A]: sha('a'), [B]: sha('b') }) });
  await seed('japan-guide-old', A, 'a');
  await seed('japan-guide-old', B, 'b');
  await run('install');
  await run('activate');
  assert.ok(await has('japan-photos-v1', A));
  assert.ok(await has('japan-photos-v1', B));
  assert.ok(!stores.has('japan-guide-old'));
  assert.deepEqual(requests.filter((url) => url.startsWith('assets/')), []);
});

test('only a photo whose content changed is downloaded again; one no longer published is dropped', async () => {
  const { run, seed, has, requests } = browser({ manifest: manifestOf({ [A]: sha('a'), [B]: sha('b2') }), network: async () => new Response('b2') });
  await seed('japan-photos-v1', 'assets/images/gone-480.webp', 'x');
  await seed('japan-guide-old', A, 'a');
  await seed('japan-guide-old', B, 'b');
  await run('install');
  await run('activate');
  await new Promise((resolve) => setTimeout(resolve, 100)); // the small photos are fetched after activating
  assert.deepEqual(requests.filter((url) => url.startsWith('assets/')), [B]);
  assert.ok(!(await has('japan-photos-v1', 'assets/images/gone-480.webp')));
});

test('a saved 960 px photo answers for the 1600 px one without touching the network', async () => {
  const { run, seed, image, requests } = browser({ manifest: manifestOf({ [A]: sha('a'), 'assets/images/a-1600.webp': sha('big') }) });
  await seed('japan-guide-old', A, 'a');
  await run('install');
  const before = requests.length;
  assert.equal(await (await image('assets/images/a-1600.webp')).text(), 'a');
  assert.equal(requests.length, before);
});

test('with a hanging network the smaller saved copy is shown instead of a blank photo', async () => {
  const { run, seed, image } = browser({ manifest: manifestOf({}), network: () => new Promise(() => {}) });
  await seed('japan-guide-old', B, 'unused');
  await run('install');
  await seed('japan-photos-v1', 'assets/images/c-480.webp', 'small');
  assert.equal(await (await image('assets/images/c-1600.webp')).text(), 'small');
});

test('a photo with no saved copy comes from the network and is saved for the next time', async () => {
  const { image, has } = browser({ manifest: manifestOf({}), network: async () => new Response('fresh') });
  assert.equal(await (await image('assets/images/d-1600.webp')).text(), 'fresh');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(await has('japan-photos-v1', 'assets/images/d-1600.webp'));
});
