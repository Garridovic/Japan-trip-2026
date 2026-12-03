import { verify } from './token.js';

const cors = (env) => ({
  'access-control-allow-origin': env.ALLOWED_ORIGIN,
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
  vary: 'origin'
});
const reply = (env, data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...cors(env), ...extra } });

// Same rule as the app: role names are typed by hand, so ignore case, accents and stray spaces; «admin» also counts.
const norm = (role) => String(role ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const isAdminRole = (roles, env) => Array.isArray(roles) && roles.some((r) => [norm(env.ADMIN_ROLE), 'admin'].includes(norm(r)));

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function clean(list) {
  if (!Array.isArray(list) || list.length > 20) return null;
  return list.map((a) => ({
    id: str(a?.id, 40), tipo: ['novedad', 'aviso', 'coach', 'tour'].includes(a?.tipo) ? a.tipo : 'novedad',
    titulo: str(a?.titulo, 80), texto: str(a?.texto, 400), destino: str(a?.destino, 60),
    urgente: a?.urgente === true, caduca: Number(a?.caduca) || 0, desdeVersion: str(a?.desdeVersion, 20), ts: Date.now()
  })).filter((a) => a.id && a.titulo);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    if (url.pathname !== '/avisos') return reply(env, { error: 'not found' }, 404);

    if (request.method === 'GET') {
      const saved = await env.AVISOS.get('avisos');
      return new Response(saved ?? '{"avisos":[]}', {
        headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60', ...cors(env) }
      });
    }

    if (request.method === 'PUT') {
      const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
      let claims;
      try { claims = await verify(token, env); } catch { return reply(env, { error: 'invalid token' }, 401); }
      const roles = claims[env.ROLES_CLAIM];
      if (!isAdminRole(roles, env)) return reply(env, { error: 'administrator only' }, 403);
      let body;
      try { body = await request.json(); } catch { return reply(env, { error: 'invalid JSON' }, 400); }
      const avisos = clean(body?.avisos);
      if (!avisos) return reply(env, { error: 'invalid avisos' }, 400);
      await env.AVISOS.put('avisos', JSON.stringify({ avisos }));
      return reply(env, { ok: true, total: avisos.length });
    }
    return reply(env, { error: 'method not allowed' }, 405);
  }
};
