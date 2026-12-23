// ArcGIS sign-in (OAuth 2 with PKCE) through the same relay page as the CloudTAK plugin.
//
// This does not use or need a TAK certificate. Both tokens are kept in this variable only: closing or
// reloading the tab signs out, so nothing is left behind on a shared computer.
import { ARCGIS_OAUTH_CLIENT_ID, ARCGIS_OAUTH_RELAY_URL, DEFAULT_PORTAL_URL } from '../../../CloudTAK/plugin/lib/config.ts';
import { assertAllowedPortal, buildAuthUrl, exchangeCode, generatePkce, refreshAccessToken } from '../../../CloudTAK/plugin/lib/oauth.ts';

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const EARLY_MS = 60 * 1000;
let session = null;
let refreshing = null;

export function getPortalUrl() {
  return session?.portalUrl ?? DEFAULT_PORTAL_URL;
}

export function currentUser() {
  return session?.username ?? null;
}

export function signOut() {
  session = null;
}

/** ArcGIS refused the token: the next getToken() asks for a new one. */
export function invalidateAccessToken() {
  if (session) session.expiresAt = 0;
}

function keep(tokens, base) {
  return {
    ...base,
    token: tokens.accessToken,
    refreshToken: tokens.refreshToken ?? base.refreshToken ?? null,
    username: tokens.username ?? base.username ?? 'ArcGIS user',
    expiresAt: Date.now() + tokens.expiresInSeconds * 1000,
  };
}

async function refresh(old) {
  try {
    const tokens = await refreshAccessToken(old.portalUrl, old.clientId, old.refreshToken);
    if (session === old) session = keep(tokens, old);
  } catch (error) {
    console.warn('[FeatureLink] the ArcGIS sign-in could not be renewed:', error);
    if (session === old && session.expiresAt <= Date.now()) session = null;
  }
}

/** The current token, renewed when it is about to run out. Null when signed out. */
export async function getToken() {
  if (session && session.expiresAt - EARLY_MS <= Date.now()) {
    if (session.refreshToken) {
      refreshing ??= refresh(session).finally(() => { refreshing = null; });
      await refreshing;
    } else if (session.expiresAt <= Date.now()) {
      session = null;
    }
  }
  return session?.token ?? null;
}

/** Resolves with the relay's message for `state`; ignores any other origin, window or sign-in. */
export function waitForRelay(popup, state, win = window) {
  const relayOrigin = new URL(ARCGIS_OAUTH_RELAY_URL).origin;
  return new Promise((resolve, reject) => {
    const finish = (action, value) => {
      win.removeEventListener('message', onMessage);
      clearInterval(poll);
      clearTimeout(timer);
      action(value);
    };
    const onMessage = (event) => {
      if (event.origin !== relayOrigin || event.source !== popup) return;
      if (event.data?.source !== 'featurelink-oauth-relay' || event.data.state !== state) return;
      finish(resolve, event.data);
    };
    const poll = setInterval(() => {
      if (popup.closed) {
        finish(reject, new Error('Sign-in did not finish. If the window said you were signed in, ask your '
          + `administrator to add ${win.location.origin} to the FeatureLink sign-in page.`));
      }
    }, 1000);
    const timer = setTimeout(() => finish(reject, new Error('Sign-in timed out.')), SIGN_IN_TIMEOUT_MS);
    win.addEventListener('message', onMessage);
  });
}

/** Must be called from a click, or the browser blocks the sign-in window. */
export async function signIn({ portalUrl, clientId } = {}) {
  const portal = assertAllowedPortal(portalUrl || DEFAULT_PORTAL_URL);
  const app = clientId || ARCGIS_OAUTH_CLIENT_ID;
  const popup = window.open('', 'featurelink-sign-in', 'width=520,height=680');
  if (!popup) throw new Error('The browser blocked the sign-in window. Allow pop-ups for this page.');
  try {
    const { codeVerifier, codeChallenge } = await generatePkce();
    const state = crypto.randomUUID();
    popup.location.href = buildAuthUrl(portal, app, codeChallenge, state);
    const answer = await waitForRelay(popup, state);
    if (!answer.code) throw new Error(answer.errorDescription || 'ArcGIS sign-in was cancelled.');
    const tokens = await exchangeCode(portal, app, answer.code, codeVerifier);
    session = keep(tokens, { portalUrl: portal, clientId: app });
  } finally {
    if (!popup.closed) popup.close();
  }
}

/** CloudTAK relays plain http:// layers through its own server. WebTAK has no such relay. */
export function getCloudTakToken() {
  throw new Error('WebTAK can only use layers with an https:// address.');
}
