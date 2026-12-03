// The share Worker (worker-listas/src/index.js) run in Node with a real RS256 key, a stand-in for Auth0's JWKS and an in-memory KV.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { PER_DAY, TTL_SECONDS, CODE_PATTERN } from '../worker-listas/src/index.js';
import { findCode } from '../js/modules/list-share.js';

const memoryKV = () => {
  const data = new Map();
  const ttl = new Map();
  return {
    data, ttl,
    get: async (k, options) => { const v = data.get(k) ?? null; return v !== null && options?.type === 'json' ? JSON.parse(v) : v; },
    put: async (k, v, options) => { data.set(k, v); ttl.set(k, options?.expirationTtl); },
    delete: async (k) => { data.delete(k); }
  };
};
const env = (kv = memoryKV()) => ({ AUTH0_DOMAIN: 't.eu.auth0.com', AUTH0_CLIENT_ID: 'cid', ALLOWED_ORIGIN: 'https://garridovic.github.io', LISTAS: kv });
const b64u = (input) => Buffer.from(input).toString('base64url');
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
async function token(sub = 'google-oauth2|1', claims = {}) {
  const payload = { iss: 'https://t.eu.auth0.com/', aud: 'cid', sub, exp: Math.floor(Date.now() / 1000) + 600, ...claims };
  const head = `${b64u(JSON.stringify({ alg: 'RS256', kid: 'k1' }))}.${b64u(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head));
  return `${head}.${Buffer.from(sig).toString('base64url')}`;
}
const req = (path, { method = 'GET', bearer, body } = {}) => new Request(`https://w.test${path}`, { method, headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
const post = (e, bearer, body = { name: 'Compras', items: ['Matcha', 'Palillos'] }) => worker.fetch(req('/listas', { method: 'POST', bearer, body }), e);

test('creating needs a session; reading is public and returns only the list', async () => {
  const kv = memoryKV();
  const e = env(kv);
  assert.equal((await post(e)).status, 401);
  assert.equal((await post(e, await token('x', { exp: 1 }))).status, 401);
  const made = await post(e, await token(), { name: ' Compras ', items: [' Matcha ', '', 7], pin: '1234' });
  assert.equal(made.status, 201);
  const { code, expires } = await made.json();
  assert.match(code, CODE_PATTERN);
  assert.equal(findCode(`?lista=${code}`), code, 'the app recognises the codes the Worker makes');
  assert.equal(kv.ttl.get(`l:${code}`), TTL_SECONDS);
  assert.doesNotMatch(kv.data.get(`l:${code}`), /pin|1234|google-oauth2/);
  const read = await worker.fetch(req(`/listas/${code}`), e);
  assert.deepEqual(await read.json(), { name: 'Compras', items: ['Matcha'], expires });
  assert.equal(read.headers.get('access-control-allow-origin'), 'https://garridovic.github.io');
});

test('only the creator can delete; gone and expired links are 404', async () => {
  const e = env();
  const mine = await token('google-oauth2|1');
  const { code, expires } = await (await post(e, mine)).json();
  const del = (bearer) => worker.fetch(req(`/listas/${code}`, { method: 'DELETE', bearer }), e);
  assert.equal((await del()).status, 401);
  assert.equal((await del(await token('google-oauth2|2'))).status, 403);
  assert.equal((await worker.fetch(req(`/listas/${code}`), e, {}, expires + 1)).status, 404);
  assert.equal((await del(mine)).status, 200);
  assert.equal((await worker.fetch(req(`/listas/${code}`), e)).status, 404);
});

test('limits: 20 a day per person, 200 things, size, shape, methods and paths', async () => {
  const e = env();
  const one = await token('google-oauth2|1');
  for (let i = 0; i < PER_DAY; i += 1) assert.equal((await post(e, one)).status, 201);
  assert.equal((await post(e, one)).status, 429);
  const two = await token('google-oauth2|2');
  assert.equal((await post(e, two)).status, 201);
  assert.equal((await post(e, two, { name: 'x', items: Array(201).fill('a') })).status, 400);
  assert.equal((await post(e, two, { name: '', items: ['a'] })).status, 400);
  assert.equal((await post(e, two, 'no json')).status, 400);
  assert.equal((await post(e, two, 'x'.repeat(70000))).status, 413);
  assert.equal((await worker.fetch(req('/listas'), e)).status, 405);
  assert.equal((await worker.fetch(req('/listas/n:abc'), e)).status, 404, 'the daily counters cannot be read');
  assert.equal((await worker.fetch(req('/otra'), e)).status, 404);
});

test('when KV refuses to write (daily quota), it says unavailable', async () => {
  const kv = memoryKV();
  kv.put = async () => { throw new Error('quota'); };
  assert.equal((await post(env(kv), await token())).status, 503);
});
