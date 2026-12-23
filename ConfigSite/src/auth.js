/**
 * Sign-in through Authentik with OpenID Connect (authorization code, PKCE, state and nonce).
 *
 * The site is its own Authentik application, so it doesn't rely on headers from a proxy that
 * something else on the server could forge. The username and groups come from the signed ID token.
 *
 * Sessions live in this process: the cookie holds only a random id. A restart signs everyone out,
 * and Authentik usually signs them straight back in without asking.
 */

const crypto = require("crypto");
const express = require("express");
const { parseCookies } = require("../services/featurelinkHttp.service");
const { requireCsrf } = require("../services/featurelinkCsrf.service");
const { message } = require("./pages");

const LOGIN_MS = 10 * 60 * 1000;
const MAX_PENDING_LOGINS = 2000;
const MAX_SESSIONS = 20000;

/** A Map whose entries expire, with a cap so unauthenticated traffic can't grow it without limit. */
class ExpiringMap {
  constructor(max) {
    this.max = max;
    this.map = new Map();
  }

  add(value, ttlMs) {
    const now = Date.now();
    if (this.map.size >= this.max) {
      for (const [k, v] of this.map) if (v.expires <= now) this.map.delete(k);
      if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    }
    const id = crypto.randomBytes(32).toString("base64url");
    this.map.set(id, { value, expires: now + ttlMs });
    return id;
  }

  get(id) {
    const hit = id && this.map.get(id);
    if (!hit) return null;
    if (hit.expires <= Date.now()) {
      this.map.delete(id);
      return null;
    }
    return hit.value;
  }

  take(id) {
    const v = this.get(id);
    this.map.delete(id);
    return v;
  }
}

/** A path on this site to return to after sign-in, or "/" for anything else. */
function safeReturnTo(raw, origin) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 2048) return "/";
  try {
    const u = new URL(raw, origin);
    return u.origin === origin && !u.pathname.startsWith("/auth/") ? u.pathname + u.search : "/";
  } catch {
    return "/";
  }
}

function createAuth(config) {
  // __Host- makes the browser refuse the cookie unless it is Secure, host-only and Path=/.
  const prefix = config.secure ? "__Host-" : "";
  const SESSION = `${prefix}fl_session`;
  const LOGIN = `${prefix}fl_login`;
  const cookieOptions = { httpOnly: true, sameSite: "lax", secure: config.secure, path: "/" };
  const redirectUri = `${config.publicOrigin}/auth/callback`;

  const sessions = new ExpiringMap(MAX_SESSIONS);
  const logins = new ExpiringMap(MAX_PENDING_LOGINS);

  // Looked up at the first sign-in, not at startup, so this can start before Authentik is ready.
  let discovery = null;
  async function client() {
    const oidc = await import("openid-client");
    if (!discovery) {
      // By default the library trusts the connection and skips the ID token's signature.
      const execute = [oidc.enableNonRepudiationChecks];
      if (config.issuer.startsWith("http:")) execute.push(oidc.allowInsecureRequests);
      discovery = oidc.discovery(new URL(config.issuer), config.clientId, config.clientSecret, undefined, { execute });
      discovery.catch(() => { discovery = null; });
    }
    return { oidc, server: await discovery };
  }

  function unavailable(res, err) {
    console.error("[featurelink] sign-in service problem:", err && err.message, (err && err.cause) || "");
    message(res, 502, "Sign-in isn't available", "The sign-in service (Authentik) didn't answer. Try again in a minute.");
  }

  const router = express.Router();

  router.get("/login", async (req, res) => {
    try {
      const { oidc, server } = await client();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const id = logins.add(
        { verifier, state, nonce, returnTo: safeReturnTo(req.query.to, config.publicOrigin) },
        LOGIN_MS
      );
      res.cookie(LOGIN, id, { ...cookieOptions, maxAge: LOGIN_MS });
      res.redirect(oidc.buildAuthorizationUrl(server, {
        redirect_uri: redirectUri,
        scope: "openid profile email",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
        state,
        nonce,
      }).href);
    } catch (err) {
      unavailable(res, err);
    }
  });

  router.get("/callback", async (req, res) => {
    const login = logins.take(parseCookies(req)[LOGIN]);
    res.clearCookie(LOGIN, cookieOptions);
    if (!login) {
      return message(res, 400, "Sign-in expired", "This sign-in took too long or was already used. Start again.");
    }
    try {
      const { oidc, server } = await client();
      const tokens = await oidc.authorizationCodeGrant(
        server,
        new URL(req.originalUrl, config.publicOrigin),
        { pkceCodeVerifier: login.verifier, expectedState: login.state, expectedNonce: login.nonce, idTokenExpected: true }
      );
      const claims = tokens.claims();
      const username = typeof claims.preferred_username === "string" ? claims.preferred_username.trim() : "";
      if (!username) {
        return message(res, 403, "No username", "Authentik didn't send a username. An admin needs to add the profile scope to FeatureLink in Authentik.");
      }
      const id = sessions.add({
        user: {
          username,
          name: typeof claims.name === "string" && claims.name ? claims.name : username,
          groups: Array.isArray(claims.groups) ? claims.groups.filter((g) => typeof g === "string") : [],
        },
        idToken: tokens.id_token,
      }, config.sessionMs);
      res.cookie(SESSION, id, { ...cookieOptions, maxAge: config.sessionMs });
      res.redirect(login.returnTo);
    } catch (err) {
      if (err && err.error === "access_denied") {
        return message(res, 403, "Sign-in was refused", "Authentik didn't let this account use FeatureLink. Ask your admin for access.");
      }
      console.error("[featurelink] sign-in failed:", err && err.code, err && err.message);
      message(res, 400, "Sign-in failed", "Start again. If it keeps happening, tell your admin; the server log says why.");
    }
  });

  /** Ends the session here and returns Authentik's own sign-out page for the browser to open. */
  router.post("/logout", requireCsrf, async (req, res) => {
    const session = sessions.take(parseCookies(req)[SESSION]);
    res.clearCookie(SESSION, cookieOptions);
    let next = "/auth/signed-out";
    try {
      const { oidc, server } = await client();
      if (session && server.serverMetadata().end_session_endpoint) {
        next = oidc.buildEndSessionUrl(server, { id_token_hint: session.idToken }).href;
      }
    } catch { /* the local session is gone either way */ }
    res.json({ ok: true, next });
  });

  router.get("/signed-out", (req, res) => message(res, 200, "You're signed out", "", "Sign in"));

  /** Lets signed-in people through; sends pages to sign-in and answers API calls with 401. */
  function requireSession(req, res, next) {
    const session = sessions.get(parseCookies(req)[SESSION]);
    if (session) {
      req.authentikUser = session.user;
      return next();
    }
    if (req.path.startsWith("/api/") || req.method !== "GET") {
      return res.status(401).json({ ok: false, error: "Your sign-in ended. Open FeatureLink in a new tab to sign in, then try again here." });
    }
    res.redirect(`/auth/login?to=${encodeURIComponent(req.originalUrl)}`);
  }

  return { router, requireSession };
}

module.exports = { createAuth, safeReturnTo, ExpiringMap };
