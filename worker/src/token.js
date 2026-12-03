// Verifies an Auth0 ID token (RS256) with the tenant's public keys. Shared by the two Workers.
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
let jwks = { keys: null, at: 0 };

async function getKeys(env) {
  if (jwks.keys && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const r = await fetch(`https://${env.AUTH0_DOMAIN}/.well-known/jwks.json`);
  if (!r.ok) throw new Error('jwks');
  jwks = { keys: (await r.json()).keys, at: Date.now() };
  return jwks.keys;
}

// Verifies RS256 signature, issuer, audience (= Client ID, it is an ID token) and expiry.
export async function verify(token, env) {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) throw new Error('format');
  const header = JSON.parse(dec.decode(b64u(h)));
  if (header.alg !== 'RS256') throw new Error('alg');
  const jwk = (await getKeys(env)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error('signature');
  const c = JSON.parse(dec.decode(b64u(p)));
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (c.iss !== `https://${env.AUTH0_DOMAIN}/`) throw new Error('iss');
  if (!aud.includes(env.AUTH0_CLIENT_ID)) throw new Error('aud');
  if (!c.exp || c.exp * 1000 < Date.now()) throw new Error('expired');
  return c;
}
