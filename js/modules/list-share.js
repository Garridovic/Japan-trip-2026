// Passing one checklist to someone else: as text (Notes, Keep, Messages), as a short link (japon-listas Worker), and back from
// pasted text or a link. Pure logic and the Worker calls (no DOM). Only the list name and the texts of its things ever leave.
import { MAX_NAME, MAX_TEXT } from './checklist.js';

export const SHARE_API = 'https://japon-listas.garridovic.workers.dev/listas';
export const SHARES_KEY = 'list-shares'; // the links made on this phone, so they can be withdrawn
export const MAX_SHARE_ITEMS = 200;
export const MAX_PASTE = 20000;
export const TIMEOUT_MS = 8000;
const CODE = '[A-HJKMNP-Z2-9]{10}';

export const shareLink = (code, base) => `${new URL('.', base).href}?view=viaje&lista=${code}`;

/** The code of a shared list inside whatever was pasted (a whole message is fine), or null. */
export const findCode = (text) => String(text ?? '').match(new RegExp(`[?&]lista=(${CODE})(?![A-Za-z0-9])`))?.[1] ?? null;

/** One thing per line: what Notes and Keep need to turn the lines into a checklist. */
export const shareText = (items, { pendingOnly = false } = {}) => items.filter((item) => !pendingOnly || !item.checked).map((item) => item.text).join('\n');

/** Pasted text as things: bullets, numbers and Markdown or unicode boxes are removed; a ticked box arrives ticked. */
export function parseLines(text) {
  const items = [];
  const seen = new Set();
  let repeated = 0;
  let cut = 0;
  for (let line of String(text ?? '').slice(0, MAX_PASTE).split(/\r\n?|\n/)) {
    line = line.trim();
    if (!line || /^#{1,6}\s/.test(line)) continue;
    const box = line.match(/^(?:[-*+•]\s*)?\[([ xX]?)\]\s*(.*)$/) ?? line.match(/^([☐☑☒✅✓✔])️?\s*(.*)$/);
    let done = false;
    if (box) { done = /[xX☑☒✅✓✔]/.test(box[1]); line = box[2]; } else line = line.replace(/^(?:[-*+•◦‣–]|\d{1,3}[.)])\s+/, '');
    line = line.trim();
    if (!line) continue;
    if (line.length > MAX_TEXT) { cut += 1; line = line.slice(0, MAX_TEXT).trim(); }
    const key = line.toLowerCase();
    if (seen.has(key)) { repeated += 1; continue; }
    seen.add(key);
    items.push({ text: line, done });
  }
  return { items, repeated, cut };
}

/** A hint, not a guarantee: words and long numbers that look like a PIN, a password or a booking. */
export const looksSensitive = (texts) => texts.some((text) => /\b(pin|contraseña|password|clave|localizador|código de acceso)\b|\d{5,}/i.test(text));

/** Whatever the server sends is checked before it is shown. */
export function cleanShared(data) {
  const name = typeof data?.name === 'string' ? data.name.trim().slice(0, MAX_NAME) : '';
  const items = (Array.isArray(data?.items) ? data.items : []).filter((text) => typeof text === 'string').map((text) => text.trim().slice(0, MAX_TEXT)).filter(Boolean).slice(0, MAX_SHARE_ITEMS);
  return name && items.length ? { name, items } : null;
}

export const SHARE_ERRORS = {
  offline: 'No hay conexión con el servicio de enlaces. Inténtalo más tarde o comparte la lista como texto.',
  login: 'La sesión ha caducado. Vuelve a entrar en tu cuenta.',
  limit: 'Has creado 20 enlaces hoy. Mañana podrás crear más.',
  missing: 'No se encuentra esa lista: el enlace ha caducado, se ha retirado o es muy reciente. Si te lo acaban de mandar, prueba en un minuto.',
  owner: 'Ese enlace se creó con otra cuenta.',
  server: 'El servicio de enlaces no está disponible ahora. Comparte la lista como texto.'
};
const reason = (status) => ({ 401: 'login', 403: 'owner', 404: 'missing', 429: 'limit' }[status] ?? 'server');

async function call(url, options, fetchFn) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try { return await fetchFn(url, { ...options, signal: controller.signal, cache: 'no-store' }); } finally { clearTimeout(timer); }
}

/** A call that needs the session; a rejected token is renewed once. Returns { ok, status, data, reason }. */
async function signed(url, options, { getIdToken, fetchFn }) {
  for (const fresh of [false, true]) {
    let token;
    try { token = await getIdToken({ fresh }); } catch { return { ok: false, reason: 'login' }; }
    if (!token) return { ok: false, reason: 'login' };
    let response;
    try { response = await call(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } }, fetchFn); } catch { return { ok: false, reason: 'offline' }; }
    if (response.status === 401 && !fresh) continue;
    const data = await response.json().catch(() => null);
    return response.ok ? { ok: true, data } : { ok: false, status: response.status, reason: reason(response.status) };
  }
  return { ok: false, reason: 'login' };
}

export async function createShare({ name, items }, { getIdToken, fetchFn = (...args) => fetch(...args) }) {
  const result = await signed(SHARE_API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, items }) }, { getIdToken, fetchFn });
  if (result.ok && !findCode(`?lista=${result.data?.code}`)) return { ok: false, reason: 'server' };
  return result.ok ? { ok: true, code: result.data.code, expires: Number(result.data.expires) || 0 } : result;
}

export async function deleteShare(code, { getIdToken, fetchFn = (...args) => fetch(...args) }) {
  const result = await signed(`${SHARE_API}/${code}`, { method: 'DELETE', headers: {} }, { getIdToken, fetchFn });
  return result.reason === 'missing' ? { ok: true } : result; // already gone
}

export async function fetchShare(code, { fetchFn = (...args) => fetch(...args) } = {}) {
  let response;
  try { response = await call(`${SHARE_API}/${code}`, {}, fetchFn); } catch { return { ok: false, reason: 'offline' }; }
  if (!response.ok) return { ok: false, reason: reason(response.status) };
  const list = cleanShared(await response.json().catch(() => null));
  return list ? { ok: true, ...list } : { ok: false, reason: 'server' };
}

/** The links this phone made and that have not expired: { code: { list, name, expires } }. Not synced. */
export function shareRegistry(storage, { now = () => Date.now() } = {}) {
  const read = () => {
    let stored = null;
    try { stored = JSON.parse(storage?.getItem(SHARES_KEY) ?? '{}'); } catch { /* corrupt */ }
    return Object.fromEntries(Object.entries(stored && typeof stored === 'object' ? stored : {}).filter(([, entry]) => Number(entry?.expires) > now()));
  };
  const write = (all) => { try { storage?.setItem(SHARES_KEY, JSON.stringify(all)); } catch { /* full or blocked */ } };
  return {
    all: () => Object.entries(read()).map(([code, entry]) => ({ code, ...entry })),
    forList(list) { return this.all().filter((entry) => entry.list === list).sort((a, b) => b.expires - a.expires)[0] ?? null; },
    add(code, entry) { write({ ...read(), [code]: entry }); },
    remove(code) { const all = read(); delete all[code]; write(all); }
  };
}
