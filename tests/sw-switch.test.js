import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Runs the real sw.js against a minimal fake browser and asks it for the page, as a refresh does.
function worker({ waiting = true, pages = 1, onLine = true } = {}) {
  const listeners = {};
  const messages = [];
  const clock = { now: 1_000_000 };
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    navigator: { onLine },
    location: { origin: 'https://example.com' },
    registration: { scope: 'https://example.com/app/', waiting: waiting ? { postMessage: (m) => messages.push(m) } : null },
    clients: { matchAll: async () => Array.from({ length: pages }, () => ({})) }
  };
  const memory = new Map(); // what survives a restart of the worker
  const caches = {
    open: async (name) => name === 'japan-switch'
      ? { match: async (url) => memory.has(url) ? new Response(memory.get(url)) : undefined, put: async (url, response) => { memory.set(url, await response.text()); } }
      : { match: async () => new Response('saved page') }
  };
  const start = () => vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, caches, URL, Response, fetch, setTimeout, Date: { now: () => clock.now } });
  start();
  const load = () => {
    let answer;
    listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.com/app/?view=mapa' }, respondWith: (promise) => { answer = promise; } });
    return answer;
  };
  return { load, messages, clock, restart: start };
}

const isSwitchPage = (text) => text.includes('location.reload()');

test('a page load with a waiting version activates it and answers with the page that waits and reloads', async () => {
  const { load, messages } = worker();
  const text = await (await load()).text();
  assert.ok(isSwitchPage(text));
  assert.match(text, /registration\.waiting/);
  assert.deepEqual(messages.map((m) => m.type), ['skip-waiting']);
});

test('the very next load gets the app, even after a restart of the worker, so it can never loop', async () => {
  const { load, messages, clock, restart } = worker();
  await load();
  restart();
  assert.equal(await (await load()).text(), 'saved page');
  assert.equal(messages.length, 1);
  clock.now += 11_000;
  assert.ok(isSwitchPage(await (await load()).text()));
});

test('no switch without a waiting version, with other pages open, or offline', async () => {
  for (const options of [{ waiting: false }, { pages: 2 }, { onLine: false }]) {
    const { load, messages } = worker(options);
    assert.equal(await (await load()).text(), 'saved page', JSON.stringify(options));
    assert.deepEqual(messages, []);
  }
});
