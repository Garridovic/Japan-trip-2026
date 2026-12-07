// Follows a Google Maps short link so the guide can read the place's name and position (the browser cannot: no CORS).
//   GET /enlace?u=https://maps.app.goo.gl/…  → { url }  (the long Google Maps address)
// Only Google's two short-link forms are accepted, only the redirect header is read (never a page), nothing is stored or logged.
//   GET /lista?id=…  → { name, total, places: [{ name, lat, lng, cid }] }  (a shared list)
// For lists Google offers nothing public: this asks the internal address its own page uses. It can stop working without
// notice; if Google refuses, the answer is an error and nothing is done to get around it. Who made the list is dropped.

const SHORT = [/^https:\/\/maps\.app\.goo\.gl\/[A-Za-z0-9_-]{4,40}\/?(\?[A-Za-z0-9_=&.-]{0,80})?$/, /^https:\/\/goo\.gl\/maps\/[A-Za-z0-9_-]{4,40}\/?(\?[A-Za-z0-9_=&.-]{0,80})?$/];
const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;
const MAX_HOPS = 3;

export const isShort = (text) => SHORT.some((pattern) => pattern.test(text));

/** The long Maps address a redirect points to, looking through Google's consent page, or null. */
export function longAddress(location) {
  let url;
  try { url = new URL(location); } catch { return null; }
  if (url.hostname === 'consent.google.com') return longAddress(url.searchParams.get('continue') ?? '');
  return url.protocol === 'https:' && GOOGLE_HOST.test(url.hostname) && (url.hostname.startsWith('maps.') || url.pathname.startsWith('/maps')) ? url.href : null;
}

const headers = (env) => ({
  'content-type': 'application/json',
  'access-control-allow-origin': env.ALLOWED_ORIGIN,
  vary: 'origin'
});
const reply = (env, data, status = 200, cache = 'no-store') => new Response(JSON.stringify(data), { status, headers: { ...headers(env), 'cache-control': cache } });

const LIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
const MAX_LIST = 500;
export const listAddress = (id) => `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=es&gl=jp&pb=!1m4!1s${id}!2e1!3m1!1e1!2e2!3e2!4i${MAX_LIST}`;

/** What the app needs from Google's answer (arrays by position, after a «)]}'» line), or null if it is something else. */
export function parseList(text) {
  try {
    const list = JSON.parse(text.slice(text.indexOf('\n') + 1))[0];
    if (typeof list[4] !== 'string' || !(list[8] === null || Array.isArray(list[8]))) return null;
    const places = (list[8] ?? []).slice(0, MAX_LIST).map((item) => {
      const [, , lat, lng] = item?.[1]?.[5] ?? [];
      const feature = item?.[1]?.[6]?.[1]; // a signed 64-bit number; unsigned, it is the place's «cid»
      return {
        name: String(item?.[2] ?? '').slice(0, 200),
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null,
        cid: /^-?\d{1,20}$/.test(feature ?? '') ? BigInt.asUintN(64, BigInt(feature)).toString() : null
      };
    });
    return { name: list[4].slice(0, 200), total: Number.isInteger(list[12]) ? list[12] : places.length, places };
  } catch { return null; }
}

async function readList(env, id, fetchFn) {
  try {
    const response = await fetchFn(listAddress(id), { redirect: 'manual' });
    if (response.status === 404 || response.status === 400) return reply(env, { error: 'not found' }, 404);
    const list = response.status === 200 ? parseList(await response.text()) : null;
    return list ? reply(env, list) : reply(env, { error: 'unavailable' }, 502);
  } catch { return reply(env, { error: 'unavailable' }, 502); }
}

export default {
  async fetch(request, env, ctx, fetchFn = fetch) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== '/enlace' && pathname !== '/lista') return reply(env, { error: 'not found' }, 404);
    if (request.method !== 'GET') return reply(env, { error: 'method not allowed' }, 405);
    const origin = request.headers.get('origin');
    if (origin && origin !== env.ALLOWED_ORIGIN) return reply(env, { error: 'forbidden' }, 403);
    const id = searchParams.get('id') ?? '';
    let next = searchParams.get('u') ?? '';
    if (pathname === '/lista' ? !LIST_ID.test(id) : !isShort(next)) return reply(env, { error: 'bad link' }, 400);
    if (env.LIMIT && !(await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success) return reply(env, { error: 'too many' }, 429);
    if (pathname === '/lista') return readList(env, id, fetchFn);
    try {
      for (let hop = 0; hop < MAX_HOPS; hop += 1) {
        const response = await fetchFn(next, { redirect: 'manual' });
        const location = response.headers.get('location');
        if (response.status < 300 || response.status >= 400 || !location) return reply(env, { error: 'not found' }, 404);
        const url = longAddress(location);
        if (url) return reply(env, { url }, 200, 'public, max-age=86400');
        if (!isShort(location)) break; // anywhere else is not followed
        next = location;
      }
    } catch { return reply(env, { error: 'unavailable' }, 502); }
    return reply(env, { error: 'not found' }, 404);
  }
};
