// Short links for sharing one checklist. Creating and deleting need a signed-in user (Auth0 ID token); reading is public.
//   POST   /listas        { name, items: [text] }  → { code, expires }
//   GET    /listas/:code                            → { name, items, expires }
//   DELETE /listas/:code  (only whoever created it)
// Only the list name and the texts of its things are stored, for 30 days (KV deletes them by itself).
// KV is eventually consistent: a new link can take a minute to be seen elsewhere, and the daily limit is approximate.
import { verify } from '../../worker/src/token.js';

export const MAX_ITEMS = 200;
export const MAX_TEXT = 80;
export const MAX_NAME = 40;
export const MAX_BODY = 64 * 1024;
export const PER_DAY = 20;
export const TTL_SECONDS = 30 * 86400;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{10}$/;

const headers = (env) => ({
  'content-type': 'application/json',
  'cache-control': 'no-store',
  'access-control-allow-origin': env.ALLOWED_ORIGIN,
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
  vary: 'origin'
});
const reply = (env, data, status = 200) => new Response(JSON.stringify(data), { status, headers: headers(env) });

const makeCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map((byte) => ALPHABET[byte % ALPHABET.length]).join('');
const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** The name and the texts, trimmed and cut; null when the request is not a list. Nothing else is kept. */
export function cleanList(body) {
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, MAX_NAME) : '';
  if (!name || !Array.isArray(body.items) || body.items.length > MAX_ITEMS) return null;
  const items = body.items.filter((text) => typeof text === 'string').map((text) => text.trim().slice(0, MAX_TEXT)).filter(Boolean);
  return items.length ? { name, items } : null;
}

/** The signed-in user as an opaque id (the account id itself is never stored), or null. */
async function owner(request, env) {
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
  try {
    const claims = await verify(token, env);
    return claims.sub ? await hash(claims.sub) : null;
  } catch { return null; }
}

async function create(request, env, now) {
  const who = await owner(request, env);
  if (!who) return reply(env, { error: 'invalid token' }, 401);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply(env, { error: 'too large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return reply(env, { error: 'invalid JSON' }, 400); }
  const list = cleanList(body);
  if (!list) return reply(env, { error: 'invalid list' }, 400);
  const counter = `n:${who}:${new Date(now).toISOString().slice(0, 10)}`;
  const used = Number(await env.LISTAS.get(counter)) || 0;
  if (used >= PER_DAY) return reply(env, { error: 'daily limit' }, 429);
  const code = makeCode();
  const expires = now + TTL_SECONDS * 1000;
  try {
    await env.LISTAS.put(counter, String(used + 1), { expirationTtl: 2 * 86400 });
    await env.LISTAS.put(`l:${code}`, JSON.stringify({ ...list, expires, owner: who }), { expirationTtl: TTL_SECONDS });
  } catch { return reply(env, { error: 'unavailable' }, 503); } // daily KV quota, or two writes in the same second
  return reply(env, { code, expires }, 201);
}

export default {
  async fetch(request, env, ctx, now = Date.now()) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(env) });
    if (pathname === '/listas') return request.method === 'POST' ? create(request, env, now) : reply(env, { error: 'method not allowed' }, 405);
    const code = pathname.startsWith('/listas/') ? pathname.slice('/listas/'.length) : '';
    if (!CODE_PATTERN.test(code)) return reply(env, { error: 'not found' }, 404);
    if (request.method !== 'GET' && request.method !== 'DELETE') return reply(env, { error: 'method not allowed' }, 405);
    let who = null;
    if (request.method === 'DELETE') {
      who = await owner(request, env);
      if (!who) return reply(env, { error: 'invalid token' }, 401);
    }
    const saved = await env.LISTAS.get(`l:${code}`, { type: 'json' });
    if (!saved || saved.expires <= now) return reply(env, { error: 'not found' }, 404);
    if (request.method === 'GET') return reply(env, { name: saved.name, items: saved.items, expires: saved.expires });
    if (saved.owner !== who) return reply(env, { error: 'not yours' }, 403);
    await env.LISTAS.delete(`l:${code}`);
    return reply(env, { ok: true });
  }
};
