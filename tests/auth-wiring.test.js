import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUTH_CONFIG } from '../assets/auth-config.js';
import { classifyAuthError, createAuth, isConfigured, isRedirectCallback, safeReturnTo, managementAudience, isAdmin, ROLES_CLAIM, ADMIN_ROLE } from '../js/modules/auth.js';
import { greetingName, statusText, RESETS } from '../js/modules/account.js';
import { SYNCED_KEYS } from '../js/modules/user-data.js';
import { VISITED_KEY } from '../js/modules/visited.js';
import { HIGHLIGHT_KEY } from '../js/modules/highlights.js';
import { parseVisited } from '../js/modules/visited.js';
import { FAVORITES_STORAGE_KEY } from '../js/modules/phrases.js';
import { DISH_FAVORITES_KEY } from '../js/modules/dishes.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the public sign-in config holds only domain and client id (no secrets)', () => {
  assert.equal(AUTH_CONFIG.enabled, true);
  assert.deepEqual(Object.keys(AUTH_CONFIG).sort(), ['clientId', 'domain', 'enabled']);
  assert.equal(isConfigured(AUTH_CONFIG), true);
  assert.equal(isConfigured({ enabled: true, domain: 'a.eu.auth0.com', clientId: 'x' }), true);
  assert.equal(isConfigured({ enabled: true, domain: '', clientId: 'x' }), false);
});

test('the service worker never touches Auth0 or Google (it only handles its own scope and map tiles)', () => {
  const worker = read('sw.js');
  assert.ok(!/auth0|accounts\.google/i.test(worker));
  assert.ok(worker.includes('url.href.startsWith(self.registration.scope)'));
});

test('the offline manifest carries the sign-in modules and the vendored SDK', () => {
  const manifest = JSON.parse(read('offline-manifest.json'));
  for (const file of ['assets/auth-config.js', 'assets/vendor/auth0-spa-js.production.esm.js', 'js/modules/account.js', 'js/modules/auth.js', 'js/modules/cloud-sync.js', 'js/modules/sync-merge.js', 'js/modules/notices.js', 'js/modules/onboarding.js']) {
    assert.ok(manifest.required.includes(file), `${file} is cached for offline use`);
  }
});

test('redirect detection and safe return paths', () => {
  assert.ok(isRedirectCallback('?code=a&state=b'));
  assert.ok(isRedirectCallback('?error=access_denied&state=b'));
  assert.ok(!isRedirectCallback('?view=mapa'));
  const base = 'https://garridovic.github.io/Japan-trip-2026/';
  assert.equal(safeReturnTo('/Japan-trip-2026/?view=mapa', base), '/Japan-trip-2026/?view=mapa');
  assert.equal(safeReturnTo('https://evil.example/x', base), '/Japan-trip-2026/');
  assert.equal(safeReturnTo('/other/', base), '/Japan-trip-2026/');
  assert.equal(managementAudience('t.eu.auth0.com'), 'https://t.eu.auth0.com/api/v2/');
});

test('greeting and status texts', () => {
  assert.equal(greetingName({ given_name: 'Alex', name: 'Alex García' }), 'Alex');
  assert.equal(greetingName({ name: 'José Luis Pérez' }), 'José');
  assert.equal(greetingName(null), '');
  assert.match(statusText('pending', { online: false }), /Sin internet/);
  assert.equal(statusText('synced', { lastSyncAt: 1000, now: 1000 + 5 * 60000 }), 'Sincronizado · hace 5 min');
});

test('the individual resets target the real storage keys and store an empty value of the right shape', () => {
  assert.deepEqual(RESETS.map((item) => item.key), [VISITED_KEY, FAVORITES_STORAGE_KEY, DISH_FAVORITES_KEY, HIGHLIGHT_KEY]);
  for (const item of RESETS) assert.ok(SYNCED_KEYS.includes(item.key));
  assert.equal(parseVisited(RESETS[0].empty).size, 0);
  assert.deepEqual(JSON.parse(RESETS[1].empty), []);
  assert.deepEqual(JSON.parse(RESETS[2].empty), []);
  assert.equal(parseVisited(RESETS[3].empty).size, 0);
});

test('the administrator role is read only from the roles claim in the ID token', () => {
  assert.equal(ROLES_CLAIM, 'https://japan-trip-2026/roles');
  assert.equal(ADMIN_ROLE, 'administrador');
  assert.equal(isAdmin({ [ROLES_CLAIM]: ['administrador'] }), true);
  assert.equal(isAdmin({ [ROLES_CLAIM]: ['otro', 'administrador'] }), true);
  assert.equal(isAdmin({ [ROLES_CLAIM]: [] }), false);
  for (const name of ['Administrador', 'ADMINISTRADOR', ' administrador ', 'admin', 'Admin']) assert.equal(isAdmin({ [ROLES_CLAIM]: [name] }), true, name);
  for (const name of ['administradores', 'editor', '', null, 7]) assert.equal(isAdmin({ [ROLES_CLAIM]: [name] }), false, String(name));
  assert.equal(isAdmin({ [ROLES_CLAIM]: 'administrador' }), false);
  assert.equal(isAdmin({ roles: ['administrador'] }), false);
  assert.equal(isAdmin({ user_metadata: { roles: ['administrador'] } }), false);
  assert.equal(isAdmin({}), false);
  assert.equal(isAdmin(null), false);
});

test('«Entrar con Google» sends the Google connection; «Entrar» sends none, so Auth0 shows its normal login page', async () => {
  const calls = [];
  class Auth0Client { async loginWithRedirect(options) { calls.push(options); } }
  const win = { document: { baseURI: 'https://garridovic.github.io/Japan-trip-2026/' }, location: { pathname: '/Japan-trip-2026/', search: '?view=mapa' } };
  const auth = await createAuth({ enabled: true, domain: 't.eu.auth0.com', clientId: 'x' }, { loadSdk: async () => ({ Auth0Client }), win });
  await auth.login();
  await auth.loginWithPrompt();
  assert.deepEqual(calls[0].authorizationParams, { connection: 'google-oauth2' });
  assert.equal(calls[1].authorizationParams, undefined);
  assert.deepEqual(calls[1].appState, { returnTo: '/Japan-trip-2026/?view=mapa' });
});

const exp = (seconds) => Math.floor(Date.now() / 1000) + seconds;
async function authWith(client) {
  class Auth0Client { constructor() { Object.assign(this, client); } }
  const win = { document: { baseURI: 'https://garridovic.github.io/Japan-trip-2026/' }, location: { pathname: '/Japan-trip-2026/', search: '' } };
  return createAuth({ enabled: true, domain: 't.eu.auth0.com', clientId: 'x' }, { loadSdk: async () => ({ Auth0Client }), win });
}

test('the SDK is set up with refresh tokens in localStorage and offline_access', async () => {
  let options;
  class Auth0Client { constructor(o) { options = o; } }
  const win = { document: { baseURI: 'https://garridovic.github.io/Japan-trip-2026/' }, location: { pathname: '/', search: '' } };
  await createAuth({ enabled: true, domain: 't.eu.auth0.com', clientId: 'x' }, { loadSdk: async () => ({ Auth0Client }), win });
  assert.equal(options.useRefreshTokens, true);
  assert.equal(options.cacheLocation, 'localstorage');
  assert.match(options.authorizationParams.scope, /offline_access/);
});

test('getIdToken reuses a cached ID token with time left and does not touch the network', async () => {
  let renewals = 0;
  const auth = await authWith({ getIdTokenClaims: async () => ({ __raw: 'cached', exp: exp(3600) }), getTokenSilently: async () => { renewals += 1; } });
  assert.equal(await auth.getIdToken(), 'cached');
  assert.equal(renewals, 0);
});

test('an expired (or nearly expired) cached ID token is renewed with the refresh token before use; concurrent calls share one renewal', async () => {
  let renewals = 0, current = { __raw: 'old', exp: exp(-5) };
  const options = [];
  const auth = await authWith({
    getIdTokenClaims: async () => current,
    getTokenSilently: async (o) => { renewals += 1; options.push(o); await new Promise((r) => setTimeout(r, 5)); current = { __raw: 'new', exp: exp(3600) }; }
  });
  const [a, b] = await Promise.all([auth.getIdToken(), auth.getIdToken({ fresh: true })]);
  assert.deepEqual([a, b], ['new', 'new']);
  assert.equal(renewals, 1);
  assert.equal(options[0].cacheMode, 'off');
  current = { __raw: 'soon', exp: exp(30) };
  assert.equal(await auth.getIdToken(), 'new');
  assert.equal(renewals, 2);
});

test('renewal failures say whether the session is gone or there is just no connection', async () => {
  const gone = await authWith({ getIdTokenClaims: async () => null, getTokenSilently: async () => { throw Object.assign(new Error('Missing Refresh Token'), { error: 'missing_refresh_token' }); } });
  await assert.rejects(gone.getIdToken(), { reason: 'session', code: 'missing_refresh_token' });
  const revoked = await authWith({ getIdTokenClaims: async () => null, getTokenSilently: async () => { throw Object.assign(new Error('Unknown or invalid refresh token.'), { error: 'invalid_grant' }); } });
  await assert.rejects(revoked.getIdToken({ fresh: true }), { reason: 'session', code: 'invalid_grant' });
  const offline = await authWith({ getIdTokenClaims: async () => null, getTokenSilently: async () => { throw new TypeError('Load failed'); } });
  await assert.rejects(offline.getIdToken(), { reason: 'offline' });
  assert.equal(classifyAuthError(new Error('boom')).reason, 'unknown');
});

test('once Auth0 says the refresh token is dead, no further request is made until the user signs in again', async () => {
  let calls = 0;
  const auth = await authWith({ getIdTokenClaims: async () => null, getTokenSilently: async () => { calls += 1; throw Object.assign(new Error('Token could not be decoded or is missing in DB'), { error: 'invalid_grant' }); } });
  await assert.rejects(auth.getToken(), { reason: 'session' });
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(auth.getIdToken({ fresh: true }), { reason: 'session', code: 'invalid_grant' });
    await assert.rejects(auth.getToken(), { reason: 'session' });
  }
  assert.equal(calls, 1);
});

test('a network failure is not remembered: the next try asks Auth0 again', async () => {
  let calls = 0;
  const auth = await authWith({ getIdTokenClaims: async () => null, getTokenSilently: async () => { calls += 1; if (calls === 1) throw new TypeError('Load failed'); } });
  await assert.rejects(auth.getToken(), { reason: 'offline' });
  await auth.getToken();
  assert.equal(calls, 2);
});
