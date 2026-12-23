// ArcGIS sign-in (OAuth 2 with PKCE) through the same relay page as the CloudTAK plugin.
//
// This does not use or need a TAK certificate, so WebTAK's inability to present one does not
// matter here. The token is kept in this variable only: closing or reloading the tab signs out.
import { OAUTH_CLIENT_ID, OAUTH_RELAY_URL, PORTAL_URL } from './config.js';

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
let session = null;

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function pkcePair() {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

export function currentToken() {
  if (session && session.expiresAt <= Date.now()) session = null;
  return session?.token ?? null;
}

export function currentUser() {
  return currentToken() ? session.username : null;
}

export function signOut() {
  session = null;
}

/** Resolves with the relay's message for `state`; ignores any other origin, window or sign-in. */
export function waitForRelay(popup, state, win = window) {
  const relayOrigin = new URL(OAUTH_RELAY_URL).origin;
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
export async function signIn() {
  const popup = window.open('', 'featurelink-sign-in', 'width=520,height=680');
  if (!popup) throw new Error('The browser blocked the sign-in window. Allow pop-ups for this page.');
  try {
    const { verifier, challenge } = await pkcePair();
    const state = crypto.randomUUID();
    popup.location.href = `${PORTAL_URL}/sharing/rest/oauth2/authorize?${new URLSearchParams({
      client_id: OAUTH_CLIENT_ID,
      response_type: 'code',
      redirect_uri: OAUTH_RELAY_URL,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    })}`;
    const answer = await waitForRelay(popup, state);
    if (!answer.code) throw new Error(answer.errorDescription || 'ArcGIS sign-in was cancelled.');

    const response = await fetch(`${PORTAL_URL}/sharing/rest/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: OAUTH_CLIENT_ID,
        code: answer.code,
        redirect_uri: OAUTH_RELAY_URL,
        code_verifier: verifier,
      }),
    });
    const tokens = await response.json().catch(() => ({}));
    if (!tokens.access_token || !(tokens.expires_in > 0)) {
      throw new Error(tokens.error_description || 'ArcGIS sign-in failed.');
    }
    session = {
      token: tokens.access_token,
      username: tokens.username || 'ArcGIS user',
      expiresAt: Date.now() + tokens.expires_in * 1000,
    };
  } finally {
    if (!popup.closed) popup.close();
  }
}
