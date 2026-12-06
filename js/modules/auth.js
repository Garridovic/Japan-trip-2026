// Thin wrapper around auth0-spa-js (Authorization Code + PKCE, refresh tokens). Loaded only when sign-in is enabled,
// and always through a dynamic import so that a failure here can never break the guide itself.
// The SDK is vendored (assets/vendor) so it is part of the offline cache and no CDN is involved.
export const SDK_URL = new URL('../../assets/vendor/auth0-spa-js.production.esm.js', import.meta.url).href;
const SCOPE = 'openid profile email offline_access read:current_user update:current_user_metadata';

/** Custom claim (an Action in Auth0 copies the user's roles into the ID token). Auth0 needs a URL-shaped name; it does not have to resolve. */
export const ROLES_CLAIM = 'https://japan-trip-2026/roles';
export const ADMIN_ROLE = 'administrador';
const ADMIN_ROLE_NAMES = new Set([ADMIN_ROLE, 'admin']);
/** Role names are typed by hand in Auth0: ignore case, accents and stray spaces («Administrador», «ADMIN»). */
const normalizeRole = (role) => String(role ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Does the signed-in user carry the administrator role? UI only: anyone can edit this code in their own browser, so a real admin action must be checked on a server that verifies the token. */
export function isAdmin(user) {
  const roles = user?.[ROLES_CLAIM];
  return Array.isArray(roles) && roles.some((role) => ADMIN_ROLE_NAMES.has(normalizeRole(role)));
}

/** Why a renewal failed: the session really is gone (no refresh token, revoked or expired) or there is just no connection. */
const SESSION_ERRORS = new Set(['missing_refresh_token', 'invalid_grant', 'login_required', 'consent_required', 'interaction_required']);
export function classifyAuthError(error) {
  const code = String(error?.error ?? error?.message ?? error ?? '');
  if (SESSION_ERRORS.has(error?.error) || [...SESSION_ERRORS].some((name) => code.includes(name))) return { reason: 'session', code: error?.error ?? code };
  if (error instanceof TypeError || /failed to fetch|network|load failed|timeout/i.test(code) || error?.error === 'request_error' || error?.error === 'timeout') return { reason: 'offline', code };
  return { reason: 'unknown', code };
}
const EXPIRY_MARGIN_S = 60;

export const isConfigured = (config) => Boolean(config?.enabled && config.domain && config.clientId);
export const managementAudience = (domain) => `https://${domain}/api/v2/`;

/** Does this URL look like Auth0 coming back (success or error)? */
export function isRedirectCallback(search) {
  const params = new URLSearchParams(search);
  return params.has('state') && (params.has('code') || params.has('error'));
}

/** Where to go after the callback: only paths inside the app (no open redirect). */
export function safeReturnTo(value, base) {
  try {
    const target = new URL(value, base);
    const root = new URL(base);
    return target.origin === root.origin && target.pathname.startsWith(root.pathname) ? `${target.pathname}${target.search}${target.hash}` : root.pathname;
  } catch { return new URL(base).pathname; }
}

export async function createAuth(config, { loadSdk = () => import(SDK_URL), win = window } = {}) {
  if (!isConfigured(config)) return null;
  const { Auth0Client } = await loadSdk();
  const root = new URL(win.document.baseURI);
  const redirectUri = `${root.origin}${root.pathname.replace(/[^/]*$/, '')}`;
  const audience = managementAudience(config.domain);
  const client = new Auth0Client({
    domain: config.domain,
    clientId: config.clientId,
    cacheLocation: 'localstorage',
    useRefreshTokens: true,
    useRefreshTokensFallback: false,
    authorizationParams: { redirect_uri: redirectUri, audience, scope: SCOPE }
  });
  let user = null;
  let callbackError = null;
  let renewal = null;
  let lost = null; // set when Auth0 says the stored refresh token is dead: asking again only repeats the failure (and Auth0's log fills up)
  const guard = async (work) => {
    if (lost) throw Object.assign(new Error('session lost'), lost);
    try { return await work(); } catch (error) {
      const info = classifyAuthError(error);
      if (info.reason === 'session') lost = info;
      throw Object.assign(new Error(error?.message ?? 'auth'), info);
    }
  };

  async function init() {
    if (isRedirectCallback(win.location.search)) {
      try {
        const result = await client.handleRedirectCallback();
        win.history.replaceState({}, '', safeReturnTo(result?.appState?.returnTo, redirectUri));
      } catch (error) {
        callbackError = error;
        win.history.replaceState({}, '', new URL(redirectUri).pathname);
      }
    }
    try { user = (await client.isAuthenticated()) ? await client.getUser() ?? null : null; } catch { user = null; }
    return user;
  }

  return {
    init,
    get user() { return user; },
    get callbackError() { return callbackError; },
    isAuthenticated: () => Boolean(user),
    login: (returnTo = `${win.location.pathname}${win.location.search}`) => client.loginWithRedirect({ authorizationParams: { connection: 'google-oauth2' }, appState: { returnTo } }),
    /** Without `connection`: Auth0's own login page shows every connection enabled for this client (user and password, Google...). */
    loginWithPrompt: (returnTo = `${win.location.pathname}${win.location.search}`) => client.loginWithRedirect({ appState: { returnTo } }),
    logout: () => client.logout({ logoutParams: { returnTo: redirectUri } }),
    /** A Management API access token for the signed-in user. Rejects when offline or when the session is gone. */
    getToken: () => guard(() => client.getTokenSilently({ authorizationParams: { audience, scope: SCOPE } })),
    /** The ID token (a signed JWT with the roles claim). The notices Worker verifies it; the Management API token is for another audience. */
    /** The cached ID token is reused only while it has more than a minute left (it is not renewed by getTokenSilently while the access token is still valid); otherwise one shared refresh-token exchange renews it. Failures carry `reason` ('session' or 'offline') and `code`. */
    getIdToken: ({ fresh = false } = {}) => guard(async () => {
      if (!fresh) {
        const cached = await client.getIdTokenClaims();
        if (cached?.__raw && cached.exp * 1000 > Date.now() + EXPIRY_MARGIN_S * 1000) return cached.__raw;
      }
      renewal ??= client.getTokenSilently({ authorizationParams: { audience, scope: SCOPE }, cacheMode: 'off' }).finally(() => { renewal = null; });
      await renewal;
      return (await client.getIdTokenClaims())?.__raw ?? null;
    }),
    audience
  };
}
