// Follows a Google Maps short link so the guide can read the place's name and position (the browser cannot: no CORS).
//   GET /enlace?u=https://maps.app.goo.gl/…  → { url }  (the long Google Maps address)
// Only Google's two short-link forms are accepted, only the redirect header is read (never a page), nothing is stored or logged.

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

export default {
  async fetch(request, env, ctx, fetchFn = fetch) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== '/enlace') return reply(env, { error: 'not found' }, 404);
    if (request.method !== 'GET') return reply(env, { error: 'method not allowed' }, 405);
    const origin = request.headers.get('origin');
    if (origin && origin !== env.ALLOWED_ORIGIN) return reply(env, { error: 'forbidden' }, 403);
    let next = searchParams.get('u') ?? '';
    if (!isShort(next)) return reply(env, { error: 'bad link' }, 400);
    if (env.LIMIT && !(await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success) return reply(env, { error: 'too many' }, 429);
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
