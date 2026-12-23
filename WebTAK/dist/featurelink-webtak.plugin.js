/* FeatureLink for WebTAK. Made by WebTAK/build.js: edit plugin/ instead. */
(function () {
'use strict';
window.__FEATURELINK_VERSION__ = '2.12.14';
// CloudTAK/plugin/lib/config.ts
const $lib_config = (() => {
// Deployment-specific constants.

const DEFAULT_PORTAL_URL = 'https://www.arcgis.com';

// ArcGIS OAuth application client ID. Reuses the same ArcGIS Application item as the ATAK
// plugin's CLIENT_ID (ArcGISAuthManager.java) — this works unmodified for every CloudTAK
// deployment (see ARCGIS_OAUTH_RELAY_URL below for how).
const ARCGIS_OAUTH_CLIENT_ID = 'RXtGmClVuYd1Sp7d';

// Fixed OAuth redirect_uri, the same for every CloudTAK deployment. ArcGIS requires an exact
// pre-registered redirect URI per app (no wildcards) — rather than every CloudTAK hostname
// needing its own registration, they all redirect to this one static relay page
// (docs/featurelink-oauth-relay.html in this repo, published via GitHub Pages), which forwards
// the auth result back to whichever origin actually opened the sign-in popup. Sign-in only
// requires this ONE URI to ever be registered on the ArcGIS OAuth app, regardless of how many
// CloudTAK instances use it.
const ARCGIS_OAUTH_RELAY_URL = 'https://jpat-12.github.io/TAK-PluginSuite-FeatureLink/featurelink-oauth-relay.html';
return { DEFAULT_PORTAL_URL, ARCGIS_OAUTH_CLIENT_ID, ARCGIS_OAUTH_RELAY_URL };
})();

// CloudTAK/plugin/lib/types.ts
const $lib_types = (() => {
// Canonical data model — ported from the ATAK FeatureLink plugin's
// arcgis/ArcGISLayer.java and DisplayConfig.java.

// ArcGIS portal sharing scope for a "My ArcGIS Layers" item: 'public' (shared to Everyone),
// 'org', or 'private'. Only meaningful for layers returned by arcgisRest.searchUserLayers() —
// layers added by URL or received via a share default to 'org' since there's no portal item to
// ask. Mirrors ArcGISLayer.java's `access` field.

                                

                                                                                         
                           

                                                               

                                                   

                                                              

function newLayer(name        , url        , type           , access              = 'org', ownedByMe = false)              {
    return {
        name, url, type, access, ownedByMe,
        itemId: '',
        geometryType: '',
        layerId: 0,
        featureCount: 0,
        lastSync: 0,
        downloadEnabled: false,
        recurrenceInterval: 180,
        recurrenceUnit: 's',
        isPliLayer: false,
        visible: true,
        truncated: false,
        stylingStatus: 'unknown',
        stylingMessage: '',
    };
}

// Fills in fields absent from a layer persisted by an older build. The store's `{...defaults(),
// ...JSON.parse(raw)}` merge is shallow, so legacy layer objects arrived with `undefined` fields:
// `visible === undefined` is falsy, which silently rendered every legacy layer as hidden
// (Appendix B §7.2).
function migrateLayer(raw                                                        )                     {
    if (typeof raw?.url !== 'string' || raw.url === '') return null;
    const base = newLayer(raw.name ?? 'Unnamed', raw.url, raw.type === 'public' ? 'public' : 'private', raw.access ?? 'org', raw.ownedByMe === true);
    return {
        ...base,
        ...raw,
        name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : base.name,
        geometryType: typeof raw.geometryType === 'string' ? raw.geometryType : '',
        layerId: typeof raw.layerId === 'number' ? raw.layerId : 0,
        featureCount: typeof raw.featureCount === 'number' ? raw.featureCount : 0,
        lastSync: typeof raw.lastSync === 'number' ? raw.lastSync : 0,
        // Normalised to seconds (T-613). A legacy {5, 'min'} used to be clamped as if it were 5
        // SECONDS (to 30) while keeping 'min', so it ran every 30 minutes and the row showed "30 s".
        recurrenceInterval: freqToSeconds(raw.recurrenceInterval, raw.recurrenceUnit),
        recurrenceUnit: 's',
        visible: raw.visible !== false,
        truncated: raw.truncated === true,
        stylingStatus: raw.stylingStatus ?? 'unknown',
        stylingMessage: typeof raw.stylingMessage === 'string' ? raw.stylingMessage : '',
    };
}

// Minimum auto-refresh period. A shared config could previously carry `{iv: 1, u: 's'}` and install
// a 1-second refresh loop against the org's ArcGIS service — a self-inflicted DoS and a fast route
// to API-credit exhaustion (Appendix B §8.2). 0 still means "off".
const MIN_RECURRENCE_SECONDS = 30;
const MAX_RECURRENCE_SECONDS = 86_400;

function clampRecurrenceSeconds(v         )         {
    const n = typeof v === 'number' ? v : Number(v);
    // NaN reached the store unvalidated, persisted as `null` (JSON.stringify(NaN) === 'null'), and
    // on reload `null <= 0` is true — auto-refresh turned itself permanently off while the UI still
    // showed the bogus value (Appendix B §5.2).
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(MAX_RECURRENCE_SECONDS, Math.max(MIN_RECURRENCE_SECONDS, Math.round(n)));
}

/**
 * A refresh interval in any of the units a config or an older saved layer may carry, as the
 * clamped whole seconds the layer row edits (T-613). 0 = off. TAK Portal exports `freq` as
 * {iv, u} with u in s/min/hr; the scheduler and the row only work in seconds.
 */
function freqToSeconds(value         , unit         )         {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const factor = unit === 'hr' ? 3_600 : unit === 'min' ? 60 : 1;
    return clampRecurrenceSeconds(n * factor);
}

// Auto-refresh period in ms, or 0 if disabled. Ported from ArcGISLayer.recurrenceMillis() —
// the UI only ever writes "s" now, but "min"/"hr" values carried over from older saved layers
// must still resolve correctly.
function recurrenceMillis(layer             )         {
    if (layer.recurrenceInterval <= 0) return 0;
    switch (layer.recurrenceUnit) {
        case 's':   return layer.recurrenceInterval * 1_000;
        case 'hr':  return layer.recurrenceInterval * 3_600_000;
        default:    return layer.recurrenceInterval * 60_000;
    }
}

// ── DisplayConfig — styling rules for a downloaded layer (ported from DisplayConfig.java) ──

// Stroke + fill styling for a polyline/polygon feature — only ever populated by the on-device
// auto-symbology path (autoIconset.ts's generateAutoIconset via displayConfig.ts's
// buildShapeStyleFields), never round-tripped through the QR/TAK-Portal "sym" schema, which has
// no polyline/polygon styling concept (yet). Ported from DisplayConfig.java's ShapeStyle.

                                                                        

                                                 

// ── Feature download (mirrors ArcGISRestClient.DownloadedFeature / CotFieldMapping) ──

// Result of a paged layer download (C-06). `truncated` must be surfaced in the UI — reporting a
// capped `features.length` as the layer's feature count is a false negative on real-world objects.

// ── PLI / send-to-layer payload (mirrors ArcGISRestClient.buildPliAttributes) ──

                                                                  

// ── Generic operational JSON payload types (kept for paste/upload import — the ATAK
// version's QR "credentials"/"pli_config" variants carried a plaintext ArcGIS password,
// which doesn't fit this plugin's OAuth-only sign-in; dropped rather than ported). ──
return { newLayer, migrateLayer, MIN_RECURRENCE_SECONDS, MAX_RECURRENCE_SECONDS, clampRecurrenceSeconds, freqToSeconds, recurrenceMillis };
})();

// CloudTAK/plugin/lib/arcgisUrl.ts
const $lib_arcgisUrl = (() => {
// ArcGIS URL canonicalization + request-target trust.
//
// Two jobs, both previously spread across the codebase in incompatible forms:
//
//  1. Canonicalization. `arcgisRest.ensureLayerIndex()` hard-appended `/0` to anything matching
//     /FeatureServer$/ and did nothing at all for a MapServer root, while `autoIconset.canonicalizeUrl()`
//     handled both plus an explicit `/{layerId}`. Two different URL contracts in one plugin
//     (C-08, Appendix B RC-3). There is now one implementation; autoIconset re-exports it.
//
//  2. Request-target trust (C-33 / Appendix B §8.1, §9.7). An ingested config could name any host
//     and mark it `private`, which made `downloadLayer` attach the operator's ArcGIS OAuth token to
//     that host. A token is now only ever attached to a host that belongs to the portal the user is
//     actually signed in to — see isTokenTrustedHost().

// ── Canonicalization ─────────────────────────────────────────────────────────

function isWebMapLink(url        )          {
    return /\/home\/item\.html/i.test(url) || /\/sharing\/rest\/content\/items\//i.test(url);
}

const SERVICE_PATH_RE = /^(.*\/(?:FeatureServer|MapServer))(?:\/(\d+))?$/i;

                                                                      

/**
 * AUTO-ICONSET-SPEC §2.1–§2.2. Scheme+host lowercased, path case preserved, query/fragment/
 * trailing slash stripped, a bare service root defaulting to layer 0. Throws on a Web Map link
 * (§2.3 is not implemented — rejecting beats hashing a raw web-map URL into a UID that matches
 * nothing on any other platform) and on anything that is not a Feature/MapServer layer.
 */
function canonicalizeLayerUrl(sourceUrl        )                 {
    const raw = (sourceUrl || '').trim();
    if (!raw) throw new Error('A FeatureServer layer URL is required.');
    if (isWebMapLink(raw)) {
        throw new Error(
            "Web Map links aren't resolved yet — paste the FeatureServer layer URL "
            + '(…/FeatureServer/0). See AUTO-ICONSET-SPEC.md §2.3.',
        );
    }

    let u     ;
    try { u = new URL(raw); }
    catch { throw new Error(`Not a valid URL: ${raw}`); }

    // http:// is allowed (owner decision, 2026-12-23). A browser blocks it as mixed content inside an
    // https CloudTAK, so arcgisHttp.ts sends those requests through CloudTAK's own plugin proxy.
    const scheme = u.protocol.toLowerCase().replace(/:$/, '');
    if (scheme !== 'https' && scheme !== 'http') {
        throw new Error(`Only http:// and https:// service URLs are supported (got ${scheme}://).`);
    }

    const host = u.host.toLowerCase();
    const path = u.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');

    const m = SERVICE_PATH_RE.exec(path);
    if (!m || !m[1]) {
        throw new Error(
            `URL does not point at a FeatureServer/MapServer layer: ${raw} `
            + '(expected …/FeatureServer or …/FeatureServer/{layerId}).',
        );
    }
    const base = m[1];
    const explicit = m[2];
    const layerId = explicit === undefined ? 0 : Number(explicit);
    return {
        url: `${scheme}://${host}${base}/${layerId}`,
        serviceRoot: `${scheme}://${host}${base}`,
        layerId,
        layerIdAssumed: explicit === undefined,
    };
}

/**
 * Fail-soft variant for the many call sites that only need "the URL I should query". Returns the
 * input trimmed of a trailing slash when the URL cannot be canonicalized, so a malformed URL
 * produces an ArcGIS error the response guard can report rather than a thrown TypeError deep in a
 * scheduler tick.
 */
function layerQueryUrl(sourceUrl        )         {
    try { return canonicalizeLayerUrl(sourceUrl).url; }
    catch { return (sourceUrl ?? '').trim().replace(/\/+$/, ''); }
}

/** Service root for a layer URL, or null if it is not a recognizable service URL. */
function serviceRootOf(sourceUrl        )                {
    try { return canonicalizeLayerUrl(sourceUrl).serviceRoot; }
    catch { return null; }
}

// ── Request-target trust ─────────────────────────────────────────────────────

/** True for a plain-HTTP URL: nothing sent to or read from it is encrypted. */
function isPlainHttp(url        )          {
    try { return new URL(url).protocol === 'http:'; } catch { return false; }
}

function hostOf(url        )                {
    try { return new URL(url).host.toLowerCase(); } catch { return null; }
}

function registrableSuffixMatch(host        , portalHost        )          {
    // ArcGIS Online splits the portal (www.arcgis.com) from the data tier
    // (services7.arcgis.com, tiles.arcgis.com, …), so an exact host match is too strict for
    // AGOL and an "endsWith any suffix" rule is far too loose for Enterprise. Only the
    // arcgis.com family gets the sibling-host allowance; everything else must match exactly.
    if (host === portalHost) return true;
    if (portalHost === 'arcgis.com' || portalHost.endsWith('.arcgis.com')) {
        return host === 'arcgis.com' || host.endsWith('.arcgis.com');
    }
    return false;
}

/**
 * True when `targetUrl` belongs to the same ArcGIS deployment as `portalUrl` — the only case in
 * which the operator's access token may be attached to a request.
 *
 * C-33: an imported `.featurelinkshare` could previously set `"private": true` plus an arbitrary
 * `"url"`, and the download path would send the token to that host as a query parameter. With this
 * check the flag can no longer move the token off the portal's own deployment even if the consent
 * dialog is accepted.
 */
function isTokenTrustedHost(targetUrl        , portalUrl        )          {
    const target = hostOf(targetUrl);
    const portal = hostOf(portalUrl) ?? 'www.arcgis.com';
    if (!target) return false;
    // Never over plain HTTP, even to the portal's own host: the token would be readable in transit.
    if (new URL(targetUrl).protocol !== 'https:') return false;
    return registrableSuffixMatch(target, portal);
}

/** Redacts `token=`/`code=` values so a URL can safely be logged (C-21). */
function redactUrl(url        )         {
    return url
        .replace(/([?&](?:token|code|refresh_token|access_token)=)[^&#]*/gi, '$1[REDACTED]');
}
return { canonicalizeLayerUrl, layerQueryUrl, serviceRootOf, isPlainHttp, isTokenTrustedHost, redactUrl };
})();

// CloudTAK/plugin/lib/oauth.ts
const $lib_oauth = (() => {
// ArcGIS OAuth2 PKCE flow — port of the ATAK plugin's OAuthHelper.java. The web version's
// redirect_uri is a fixed relay page (see ARCGIS_OAUTH_RELAY_URL in config.ts) rather than
// this deployment's own origin, so it works on every CloudTAK hostname with zero per-deployment
// ArcGIS app registration — see arcgisAuth.ts's beginSignIn() for how the popup + relay page
// gets the result back to this origin.

const { ARCGIS_OAUTH_RELAY_URL } = $lib_config;

function base64UrlEncode(bytes            )         {
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function redirectUri()         {
    return ARCGIS_OAUTH_RELAY_URL;
}

async function generatePkce()                                                           {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const codeVerifier = base64UrlEncode(bytes);

    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    const codeChallenge = base64UrlEncode(new Uint8Array(digest));

    return { codeVerifier, codeChallenge };
}

function normalizePortal(url        )         {
    return (url || 'https://www.arcgis.com').replace(/\/+$/, '');
}

/**
 * The portal is a persisted value that anything able to write localStorage could set, and it is
 * interpolated straight into the token endpoint — so an unvalidated portal directs the OAuth code
 * exchange, carrying the authorization code and PKCE verifier, to an arbitrary host (§10.7).
 * Only https ArcGIS Online, or an explicit Enterprise portal path, is accepted.
 */
function assertAllowedPortal(url        )         {
    const normalized = normalizePortal(url);
    let u     ;
    try { u = new URL(normalized); }
    catch { throw new Error(`Not a valid portal URL: ${url}`); }
    if (u.protocol !== 'https:') throw new Error('The ArcGIS portal URL must use https.');
    const host = u.host.toLowerCase();
    const isAgol = host === 'arcgis.com' || host.endsWith('.arcgis.com');
    // ArcGIS Enterprise portals live at https://<host>/<webadaptor> — require that shape rather
    // than accepting any bare hostname.
    const isEnterprise = /^\/[A-Za-z0-9._-]+$/.test(u.pathname.replace(/\/+$/, '') || '/');
    if (!isAgol && !isEnterprise) {
        throw new Error(`Refusing to use "${host}" as an ArcGIS portal — expected arcgis.com or an Enterprise portal URL.`);
    }
    return normalized;
}

function buildAuthUrl(portalUrl        , clientId        , codeChallenge        , state        )         {
    const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri(),
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
    });
    return `${normalizePortal(portalUrl)}/sharing/rest/oauth2/authorize?${params.toString()}`;
}

async function postForTokens(endpoint        , body                 )                       {
    const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
        signal: AbortSignal.timeout(30_000),
    });

    // `res.json()` was called unconditionally: a 400 with an HTML body threw
    // "SyntaxError: Unexpected token <", which AccountView rendered verbatim to the operator on
    // the single most important failure path in the plugin (§10.7).
    let json               ;
    try {
        json = await res.json()                 ;
    } catch {
        throw new Error(
            res.ok
                ? 'ArcGIS returned an unreadable response from the token endpoint.'
                : `ArcGIS sign-in failed (HTTP ${res.status} ${res.statusText}).`,
        );
    }

    if (json.error) throw new Error(json.error_description ?? json.error);
    if (!res.ok) throw new Error(`ArcGIS sign-in failed (HTTP ${res.status}).`);
    if (!json.access_token) throw new Error('OAuth token endpoint returned no access_token');
    // A fabricated 1-hour lifetime for a token that was really shorter means every request in the
    // gap fails with 498 — and, before C-22, that failure was read as data (§10.7).
    if (typeof json.expires_in !== 'number' || json.expires_in <= 0) {
        throw new Error('ArcGIS did not report a token lifetime (expires_in) — refusing to guess one.');
    }

    return {
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? null,
        username: json.username ?? null,
        expiresInSeconds: json.expires_in,
    };
}

async function exchangeCode(portalUrl        , clientId        , code        , codeVerifier        )                       {
    const endpoint = `${assertAllowedPortal(portalUrl)}/sharing/rest/oauth2/token`;
    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri(),
        code_verifier: codeVerifier,
    });
    return postForTokens(endpoint, body);
}

async function refreshAccessToken(portalUrl        , clientId        , refreshToken        )                       {
    const endpoint = `${assertAllowedPortal(portalUrl)}/sharing/rest/oauth2/token`;
    const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
    });
    return postForTokens(endpoint, body);
}
return { redirectUri, generatePkce, assertAllowedPortal, buildAuthUrl, exchangeCode, refreshAccessToken };
})();

// src/config.js
const $config = (() => {
const PLUGIN_ID = 'featurelink-viewer'; // unchanged, so installing over the old viewer replaces it
const STORAGE_KEY = 'featurelink-webtak';

// A browser tab slows down well before ArcGIS runs out of features.
const MAX_FEATURES = 10000;

const DEFAULT_REFRESH_SECONDS = 180;
return { PLUGIN_ID, STORAGE_KEY, MAX_FEATURES, DEFAULT_REFRESH_SECONDS };
})();

// src/auth.js
const $auth = (() => {
// ArcGIS sign-in (OAuth 2 with PKCE) through the same relay page as the CloudTAK plugin.
//
// This does not use or need a TAK certificate. Both tokens are kept in this variable only: closing or
// reloading the tab signs out, so nothing is left behind on a shared computer.
const { ARCGIS_OAUTH_CLIENT_ID, ARCGIS_OAUTH_RELAY_URL, DEFAULT_PORTAL_URL } = $lib_config;
const { assertAllowedPortal, buildAuthUrl, exchangeCode, generatePkce, refreshAccessToken } = $lib_oauth;

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const EARLY_MS = 60 * 1000;
let session = null;
let refreshing = null;

function getPortalUrl() {
  return session?.portalUrl ?? DEFAULT_PORTAL_URL;
}

function currentUser() {
  return session?.username ?? null;
}

function signOut() {
  session = null;
}

/** ArcGIS refused the token: the next getToken() asks for a new one. */
function invalidateAccessToken() {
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
async function getToken() {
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
function waitForRelay(popup, state, win = window) {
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
async function signIn({ portalUrl, clientId } = {}) {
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
function getCloudTakToken() {
  throw new Error('WebTAK can only use layers with an https:// address.');
}
return { getPortalUrl, currentUser, signOut, invalidateAccessToken, getToken, waitForRelay, signIn, getCloudTakToken };
})();

// CloudTAK/plugin/lib/arcgisHttp.ts
const $lib_arcgisHttp = (() => {
// The single ArcGIS request/response guard for the whole plugin (C-22, C-21, C-33).
//
// Before this module every parse site did `res.json()` directly:
//   * `readJson()` never checked `res.ok`, so a 401/403/404/500 HTML error page was treated as
//     data — `queryFeatureCount` returned 0 for a 403 ("no features" instead of "access denied"),
//     `fetchLayerInfo` returned a layer named "Unknown Layer" for a 404.
//   * ArcGIS returns `{"error":{"code":498,"message":"Invalid token"}}` with **HTTP 200**, and
//     only 4 of ~14 sites checked for it, so an expired token also rendered as "0 features".
//   * The access token was placed in the URL query string, leaking it into ArcGIS/proxy/CDN access
//     logs, `Referer` headers, and any HAR export handed to support.
//   * No call had a timeout or an AbortController, so one hung endpoint stalled a scheduler tick
//     forever and every other layer stopped refreshing.
//
// Everything now goes through arcgisJson(): transport status AND `json.error` are both checked, a
// typed error is thrown, the token travels in a header and only to a host on the signed-in
// portal's own deployment, and every request has a deadline.

const { isPlainHttp, isTokenTrustedHost, redactUrl } = $lib_arcgisUrl;
const { getCloudTakToken } = $auth;
const { invalidateAccessToken } = $auth;

const DEFAULT_TIMEOUT_MS = 30_000;

                                            

                     // 2xx with a body that is not the JSON we asked for

class ArcGISError extends Error {
             kind                 ;
             status               ;
             code               ;
             url        ;
             details          ;

    constructor(kind                 , message        , opts

     ) {
        super(message);
        this.name = 'ArcGISError';
        this.kind = kind;
        this.status = opts.status ?? null;
        this.code = opts.code ?? null;
        this.url = redactUrl(opts.url);
        this.details = opts.details ?? [];
    }

    /** A message safe to show an operator: never contains a token, always names a cause. */
    get userMessage()         {
        switch (this.kind) {
            case 'auth':     return `ArcGIS rejected the request: ${this.message}. Sign in again and retry.`;
            case 'notfound': return `ArcGIS could not find that layer: ${this.message}`;
            case 'network':  return `Could not reach ArcGIS: ${this.message}`;
            case 'http':     return `ArcGIS returned HTTP ${this.status ?? '?'}: ${this.message}`;
            case 'malformed':return `ArcGIS returned an unreadable response: ${this.message}`;
            default:         return `ArcGIS error: ${this.message}`;
        }
    }
}

/** ArcGIS `error` envelope, which ships with HTTP 200. */

const AUTH_CODES = new Set([498, 499, 403]);
const NOTFOUND_CODES = new Set([400, 404]);

function classify(code               , message        )                  {
    if (code !== null && AUTH_CODES.has(code)) return 'auth';
    if (code !== null && NOTFOUND_CODES.has(code) && /invalid url|does not exist|not found/i.test(message)) {
        return 'notfound';
    }
    return 'service';
}

function buildUrl(base        , params                                    )         {
    if (!params || Object.keys(params).length === 0) return base;
    const u = new URL(base);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
}

/**
 * Attaches the token as a header rather than `?token=` (C-21). ArcGIS Online and Enterprise both
 * accept `X-Esri-Authorization: Bearer <token>`; `Authorization` is sent alongside it because some
 * Enterprise reverse proxies forward only the standard header. Returns `{}` — dropping the token
 * entirely — when the target is not on the portal's deployment (C-33).
 */
function authHeaders(url        , token                           , portalUrl                    )                         {
    if (!token) return {};
    const portal = portalUrl ?? 'https://www.arcgis.com';
    if (!isTokenTrustedHost(url, portal)) {
        console.warn(
            '[featurelink] refusing to send the ArcGIS token to an untrusted host:',
            redactUrl(url), '— portal is', portal,
        );
        return {};
    }
    return {
        'X-Esri-Authorization': `Bearer ${token}`,
        Authorization: `Bearer ${token}`,
    };
}

function combineSignals(timeoutMs        , external                         )              {
    const timeout = AbortSignal.timeout(timeoutMs);
    if (!external) return timeout;
    // AbortSignal.any is ES2024-era but present in every browser that has DecompressionStream,
    // which this plugin already requires (zipReader.ts).
    return AbortSignal.any([timeout, external]);
}

/** CloudTAK 14's server-side proxy. It only reaches origins the CloudTAK admin has listed. */
const PLUGIN_PROXY_PATH = '/api/proxy';

/** A browser refuses http:// from an https page, so those requests have to go through CloudTAK. */
function needsPluginProxy(url        )          {
    return isPlainHttp(url) && globalThis.location?.protocol === 'https:';
}

/**
 * Sends one request through CloudTAK's plugin proxy and rebuilds the upstream response, so the
 * caller checks it exactly like a direct one. Failures of the proxy itself throw here, because they
 * need a different fix (a CloudTAK setting) from an ArcGIS failure.
 */
async function fetchViaPluginProxy(
    url        , method        , headers                        , body                      , signal             ,
)                    {
    const origin = new URL(url).origin;
    if (body !== undefined && typeof body !== 'string') {
        throw new ArcGISError('network', 'files cannot be sent to a plain http:// layer from CloudTAK', { url });
    }
    const session = getCloudTakToken();
    if (!session) throw new ArcGISError('network', 'sign in to CloudTAK again to use an http:// layer', { url });

    const res = await fetch(PLUGIN_PROXY_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
        body: JSON.stringify({ url, method, headers, ...(body === undefined ? {} : { body }) }),
        signal,
    });
    if (!res.ok) {
        const reason = await res.json().then((j                      ) => j?.message, () => undefined);
        if (res.status === 403 || res.status === 404) {
            throw new ArcGISError('network',
                `${origin} is plain http://, so it has to go through CloudTAK's plugin proxy. Ask your CloudTAK `
                + `admin to turn on Plugin Proxy (CloudTAK 14) and add ${origin} to its allowed origins`
                + (reason ? ` (CloudTAK said: ${reason})` : ''), { url, status: res.status });
        }
        throw new ArcGISError('network', reason ?? `CloudTAK's plugin proxy returned HTTP ${res.status}`, { url, status: res.status });
    }
    const upstream = await res.json()                                                        ;
    const text = typeof upstream.body === 'string' ? upstream.body : JSON.stringify(upstream.body);
    // A Response may not carry a body on these statuses.
    const empty = [204, 205, 304].includes(upstream.status);
    return new Response(empty ? null : text, { status: upstream.status });
}

/**
 * Performs one ArcGIS request and returns its parsed JSON, throwing an `ArcGISError` for every
 * failure mode — transport, envelope, or malformed body. This is the ONLY place in the plugin
 * that is allowed to call `res.json()` on an ArcGIS response.
 */
async function arcgisJson   (baseUrl        , opts                       = {})             {
    const method = opts.method ?? 'GET';
    const url = buildUrl(baseUrl, opts.params);
    const headers                         = {
        Accept: 'application/json',
        ...authHeaders(url, opts.token, opts.portalUrl),
    };

    // Whether the token was actually ATTACHED, not merely supplied: authHeaders() drops it for an
    // untrusted host, and public layers are fetched with no token at all. A 403 on a request that
    // carried no token means "this layer is not public", not "your token is dead" — invalidating
    // there would force a pointless refresh on every public-layer permission error.
    const tokenAttached = 'Authorization' in headers;

    let body                      ;
    if (opts.formData) {
        body = opts.formData;
    } else if (opts.form) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(opts.form).toString();
    }

    let res          ;
    try {
        const signal = combineSignals(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal);
        res = needsPluginProxy(url)
            ? await fetchViaPluginProxy(url, method, headers, body, signal)
            : await fetch(url, { method, headers, ...(body === undefined ? {} : { body }), signal });
    } catch (e) {
        if (e instanceof ArcGISError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        throw new ArcGISError('network', msg, { url });
    }

    if (!res.ok) {
        // ArcGIS normally reports an invalid token as a 200 + `error` envelope, handled below. A
        // bearer token rejected by the portal's own gateway or an Enterprise reverse proxy never
        // gets that far and comes back as a transport 401 — same meaning, so treat it the same.
        if (tokenAttached && res.status === 401) {
            invalidateAccessToken();
            throw new ArcGISError('auth', res.statusText || 'HTTP 401', { url, status: res.status });
        }
        throw new ArcGISError('http', res.statusText || `HTTP ${res.status}`, { url, status: res.status });
    }

    let json         ;
    try {
        json = await res.json();
    } catch (e) {
        // The classic symptom: an HTML error/login page served with 200 produces
        // "Unexpected token <". Report it as a service problem, not as empty data.
        const msg = e instanceof Error ? e.message : String(e);
        throw new ArcGISError('malformed', msg, { url, status: res.status });
    }

    if (typeof json !== 'object' || json === null) {
        throw new ArcGISError('malformed', 'response body was not a JSON object', { url, status: res.status });
    }

    const envelope = json                       ;
    if (envelope.error) {
        const code = typeof envelope.error.code === 'number' ? envelope.error.code : null;
        const message = envelope.error.message ?? 'unspecified ArcGIS error';
        const kind = classify(code, message);
        // REACTIVE invalidation. The expiry clock in arcgisAuth is an estimate from `expires_in`;
        // a 498/499 is ArcGIS saying that estimate is wrong. Drop the cached token here so the very
        // next getToken() refreshes, instead of re-presenting the rejected token until our own clock
        // catches up. Parity with ATAK's describeFailure() → authManager.invalidateAccessToken().
        if (kind === 'auth' && tokenAttached) invalidateAccessToken();
        throw new ArcGISError(kind, message, {
            url, status: res.status, code, details: envelope.error.details ?? [],
        });
    }

    return json     ;
}

/** Human-readable cause for any thrown value, with tokens redacted. */
function describeError(e         )         {
    if (e instanceof ArcGISError) return e.userMessage;
    if (e instanceof Error) return redactUrl(e.message);
    return redactUrl(String(e));
}
return { DEFAULT_TIMEOUT_MS, ArcGISError, arcgisJson, describeError };
})();

// CloudTAK/plugin/lib/arcgisRest.ts
const $lib_arcgisRest = (() => {
// ArcGIS REST client — fetch-based port of the ATAK plugin's arcgis/ArcGISRestClient.java.
//
// Every request in this file goes through arcgisHttp.arcgisJson(), which is the single place that
// checks transport status AND the ArcGIS `{"error":{…}}` envelope that ships with HTTP 200 (C-22),
// carries the token in a header instead of the query string (C-21), refuses to send that token to a
// host outside the signed-in portal's deployment (C-33), and applies a timeout (C-26).

const { newLayer } = $lib_types;

const { arcgisJson, ArcGISError } = $lib_arcgisHttp;
const { canonicalizeLayerUrl, layerQueryUrl, redactUrl } = $lib_arcgisUrl;
const { getPortalUrl } = $auth;

function normalizePortalUrl(portalUrl        )         {
    return (portalUrl?.trim() || 'https://www.arcgis.com').replace(/\/+$/, '');
}

// ── Layer metadata, fetched once ──────────────────────────────────────────────
//
// RC-3: `fetchLayerInfo`, `fetchGeometryType` and `generateAutoIconset` each issued their own
// `?f=json` against the same layer endpoint — the same document fetched three times, with the
// `drawingInfo.renderer` it contains read zero times. One cached fetch now serves all three, and
// the renderer is retained so the download path can resolve symbology from it (C-07 / FIX-1).

const META_TTL_MS = 5 * 60_000;
const metaCache = new Map                    ();

/** Drops cached metadata — call after anything that could change a service definition. */
function invalidateLayerMeta(serviceUrl         )       {
    if (serviceUrl === undefined) { metaCache.clear(); return; }
    metaCache.delete(layerQueryUrl(serviceUrl));
}

async function fetchLayerMeta(serviceUrl        , token               )                     {
    const url = layerQueryUrl(serviceUrl);
    const cached = metaCache.get(url);
    if (cached && Date.now() - cached.at < META_TTL_MS) return cached.meta;

    const raw = await arcgisJson              (url, {
        params: { f: 'json' }, token, portalUrl: getPortalUrl(),
    });

    const meta            = {
        name: raw.name || raw.serviceDescription || 'Unknown Layer',
        geometryType: raw.geometryType ?? '',
        objectIdField: raw.objectIdField ?? 'OBJECTID',
        // ArcGIS caps every query at the service's maxRecordCount; 1000 is the AGOL default and
        // the right conservative page size when the service does not declare one.
        maxRecordCount: typeof raw.maxRecordCount === 'number' && raw.maxRecordCount > 0 ? raw.maxRecordCount : 1000,
        renderer: raw.drawingInfo?.renderer ?? null,
        drawingInfo: raw.drawingInfo ?? null,
        capabilities: raw.capabilities ?? '',
    };
    metaCache.set(url, { at: Date.now(), meta });
    return meta;
}

/**
 * The renderer an operator configured on the portal item's **Visualization** tab.
 *
 * ArcGIS stores this as an item-level override at `/sharing/rest/content/items/{itemId}/data`,
 * under `layers[].layerDefinition.drawingInfo.renderer`. It is a DIFFERENT document from the
 * service's own `{serviceUrl}/{layerId}?f=json`, and saving it does not modify the service. A layer
 * published with one default symbol and then styled by unique value in the web UI therefore still
 * reports a `simple` renderer at the service endpoint, which is why such layers rendered as a
 * single repeated marker.
 *
 * Returns null when the item has no data, no layer override, or cannot be read — the caller falls
 * back to the service renderer. Never throws: an item without an override is entirely normal.
 */
async function fetchItemRenderer(
    itemId        , layerId        , token               ,
)                                   {
    if (!itemId) return null;
    const portal = normalizePortalUrl(getPortalUrl());
    try {
        const data = await arcgisJson              (
            `${portal}/sharing/rest/content/items/${encodeURIComponent(itemId)}/data`,
            { params: { f: 'json' }, token, portalUrl: portal },
        );
        for (const l of data.layers ?? []) {
            // One item can override several sublayers independently, so match the index when the
            // entry declares one; an entry without an id is accepted as the only candidate.
            if (layerId >= 0 && typeof l.id === 'number' && l.id !== layerId) continue;
            const renderer = l.layerDefinition?.drawingInfo?.renderer;
            if (renderer) return renderer;
        }
    } catch (e) {
        console.debug('[featurelink] no item-level renderer for item', itemId, e);
    }
    return null;
}

// ── Sublayer enumeration (C-08) ───────────────────────────────────────────────
//
// `ensureLayerIndex` used to hard-append `/0`, and a portal search returns the *service root*, so a
// FeatureServer exposing layers 0/1/2 collapsed to a single row pinned at layer 0. If the operator's
// symbology lived on layer 1 it was never seen — and neither were its features.

/**
 * Lists a service's queryable sublayers. Returns a single entry for a URL that already names an
 * explicit layer index. Group layers (`subLayerIds` non-null) are skipped — they hold no features.
 */
async function fetchServiceLayers(serviceUrl        , token               )                         {
    let canonical;
    try { canonical = canonicalizeLayerUrl(serviceUrl); }
    catch { return []; }

    if (!canonical.layerIdAssumed) {
        const meta = await fetchLayerMeta(canonical.url, token);
        return [{ id: canonical.layerId, name: meta.name, geometryType: meta.geometryType, url: canonical.url }];
    }

    const root = await arcgisJson                 (canonical.serviceRoot, {
        params: { f: 'json' }, token, portalUrl: getPortalUrl(),
    });

    const out                = [];
    for (const l of root.layers ?? []) {
        if (typeof l.id !== 'number') continue;
        if (l.subLayerIds !== undefined && l.subLayerIds !== null) continue; // group layer
        out.push({
            id: l.id,
            name: l.name ?? `Layer ${l.id}`,
            geometryType: l.geometryType ?? '',
            url: `${canonical.serviceRoot}/${l.id}`,
        });
    }
    // A service that reports no `layers[]` at all (older MapServers, or a root that is really a
    // single layer) still has to be addressable — fall back to the assumed layer 0.
    if (out.length === 0) {
        out.push({ id: canonical.layerId, name: '', geometryType: '', url: canonical.url });
    }
    return out;
}

// ── Layer search ──────────────────────────────────────────────────────────────

/** Escapes a value for the portal search DSL so a username cannot alter the query (§9.1). */
function quoteSearchTerm(v        )         {
    return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const SEARCH_PAGE = 100;
const SEARCH_MAX_PAGES = 20; // 2,000 owned services is far beyond any realistic account

/**
 * All Feature Services owned by `username`, paged to exhaustion (`nextStart`), with each service's
 * sublayers enumerated so a multi-layer FeatureServer yields one selectable row per layer (C-08).
 *
 * Errors propagate: a portal outage used to be swallowed into `[]`, which the UI rendered as the
 * actively misleading "No layers found in your ArcGIS account" (Appendix B §3.2).
 */
async function searchUserLayers(portalUrl        , token        , username        )                         {
    const portal = normalizePortalUrl(portalUrl);
    const q = `type:"Feature Service" AND owner:${quoteSearchTerm(username)}`;

    const items                                                                    = [];
    let start = 1;
    for (let page = 0; page < SEARCH_MAX_PAGES; page++) {
        const json = await arcgisJson                (`${portal}/sharing/rest/search`, {
            params: { q, num: String(SEARCH_PAGE), start: String(start), f: 'json' },
            token, portalUrl: portal,
        });
        for (const item of json.results ?? []) {
            if (!item.url) continue;
            // Portal item "access": "public" (shared to Everyone), "org", or "private" — decides
            // which on-device section this layer lands in once downloaded.
            const access = item.access === 'public' || item.access === 'org' || item.access === 'private'
                ? item.access : 'private';
            items.push({ title: item.title ?? 'Unnamed', url: item.url, access, id: item.id ?? '' });
        }
        const next = json.nextStart ?? -1;
        if (next <= 0) break;
        start = next;
    }

    // Enumerate sublayers with bounded concurrency — an account with 100 services must not fire
    // 100 simultaneous requests (ArcGIS Online rate-limits at 429, §10.5).
    const out                = [];
    const CONCURRENCY = 5;
    for (let i = 0; i < items.length; i += CONCURRENCY) {
        const batch = items.slice(i, i + CONCURRENCY);
        const resolved = await Promise.all(batch.map(async (item) => {
            try { return { item, subs: await fetchServiceLayers(item.url, token) }; }
            catch (e) {
                // One unreachable service must not lose the whole list; represent it as its root.
                console.warn('[featurelink] sublayer enumeration failed for', redactUrl(item.url), e);
                return { item, subs: []                  };
            }
        }));
        for (const { item, subs } of resolved) {
            if (subs.length === 0) {
                const only = newLayer(item.title, layerQueryUrl(item.url), 'private', item.access, true);
                only.itemId = item.id;
                out.push(only);
                continue;
            }
            for (const sub of subs) {
                // A multi-layer service needs the sublayer name in the row or the three rows are
                // indistinguishable; a single-layer service keeps the portal item's title.
                const name = subs.length > 1 && sub.name ? `${item.title} — ${sub.name}` : item.title;
                const layer = newLayer(name, sub.url, 'private', item.access, true);
                layer.itemId = item.id;
                layer.layerId = sub.id;
                layer.geometryType = sub.geometryType;
                out.push(layer);
            }
        }
    }
    return out;
}

// ── Feature count ─────────────────────────────────────────────────────────────

async function queryFeatureCount(serviceUrl        , token               )                  {
    const json = await arcgisJson                    (`${layerQueryUrl(serviceUrl)}/query`, {
        params: { where: '1=1', returnCountOnly: 'true', f: 'json' },
        token, portalUrl: getPortalUrl(),
    });
    return json.count ?? 0;
}

// ── Layer info ─────────────────────────────────────────────────────────────────

/**
 * Layer model built from the layer's own metadata. `null` is returned only when the layer genuinely
 * cannot be described; the reason is available on the thrown `ArcGISError` via fetchLayerInfoStrict.
 */
async function fetchLayerInfo(serviceUrl        , token                = null)                              {
    try {
        return await fetchLayerInfoStrict(serviceUrl, token);
    } catch (e) {
        console.error('[featurelink] fetchLayerInfo failed for', redactUrl(serviceUrl), e);
        return null;
    }
}

async function fetchLayerInfoStrict(serviceUrl        , token                = null)                       {
    const meta = await fetchLayerMeta(serviceUrl, token);
    const canonical = layerQueryUrl(serviceUrl);
    const layer = newLayer(meta.name, canonical, 'public');
    layer.geometryType = meta.geometryType;
    try { layer.layerId = canonicalizeLayerUrl(canonical).layerId; } catch { /* keep default */ }
    return layer;
}

/** Backfill for a layer whose geometryType was never resolved. Fail-soft: '' on any error. */
async function fetchGeometryType(serviceUrl        , token               )                  {
    try {
        return (await fetchLayerMeta(serviceUrl, token)).geometryType;
    } catch (e) {
        console.warn('[featurelink] fetchGeometryType failed for', redactUrl(serviceUrl), e);
        return '';
    }
}

// ── Feature download → CoT-shaped features for map injection ──────────────────

function resolveField(attrs                         , candidates          , fallbackField        )         {
    return resolveFieldNamed(attrs, candidates, fallbackField).value;
}

/** As resolveField, plus WHICH attribute supplied the value ('' when none did). */
function resolveFieldNamed(
    attrs                         , candidates          , fallbackField        ,
)                                   {
    for (const field of candidates) {
        const v = attrs[field];
        if (v !== undefined && v !== null && String(v) !== '') return { value: String(v), field };
    }
    const fb = attrs[fallbackField];
    return fb !== undefined && fb !== null ? { value: String(fb), field: fallbackField } : { value: '', field: '' };
}

function finite(v         )              {
    return typeof v === 'number' && Number.isFinite(v);
}

function extractParts(parts         )               {
    if (!Array.isArray(parts)) return [];
    const result               = [];
    for (const part of parts) {
        if (!Array.isArray(part)) continue;
        const vertices             = [];
        for (const pt of part) {
            if (!Array.isArray(pt) || pt.length < 2) continue;
            const x = pt[0], y = pt[1];
            if (!finite(x) || !finite(y)) continue;
            vertices.push([x, y]);
        }
        if (vertices.length) result.push(vertices);
    }
    return result;
}

function extractFirstVertex(geom                         )                          {
    for (const key of ['paths', 'rings']         ) {
        const parts = extractParts(geom[key]);
        const first = parts[0]?.[0];
        // `paths[0][0][0]` used to be read without any guard: an existing-but-empty part yielded
        // `undefined` coordinates, and `Number.isNaN(undefined)` is **false**, so the old validity
        // check passed them straight through to the CoT database (§9.4).
        if (first && finite(first[0]) && finite(first[1])) return [first[0], first[1]];
    }
    return null;
}

/** WGS84 is the only spatial reference the CoT path can consume (C-34). */
function assertWgs84(sr         , url        )       {
    if (sr === undefined || sr === null) return; // no SR declared on an empty result set
    const wkid = (sr                                          ).latestWkid
        ?? (sr                     ).wkid;
    if (wkid === 4326) return;
    throw new ArcGISError(
        'service',
        `service returned spatial reference ${String(wkid)} instead of the requested 4326 — `
        + 'coordinates would be plotted at nonsense locations, so the download was rejected',
        { url },
    );
}

/** Hard ceiling so a mis-configured service cannot pull an unbounded result set into the tab. */
const MAX_DOWNLOAD_FEATURES = 50_000;

/**
 * Downloads every feature of a layer, paging on `resultOffset`/`resultRecordCount` until the
 * service stops reporting `exceededTransferLimit` (C-06).
 *
 * Before this, one query with no paging parameters was issued and whatever ArcGIS capped it at
 * (commonly 1,000–2,000) was reported as the complete layer — the UI then *confirmed* the wrong
 * feature count. The result now carries `truncated`, which the UI renders as an explicit warning.
 */
async function downloadLayerAsCoT(
    serviceUrl        , token               , mapping                         = null,
)                               {
    const layerUrl = layerQueryUrl(serviceUrl);
    const portalUrl = getPortalUrl();

    let pageSize = 1000;
    let objectIdField = 'OBJECTID';
    try {
        const meta = await fetchLayerMeta(serviceUrl, token);
        pageSize = Math.min(meta.maxRecordCount, 2000);
        objectIdField = meta.objectIdField;
    } catch (e) {
        // Metadata is an optimization here; a service that hides it can still be queried.
        console.warn('[featurelink] layer metadata unavailable, using default page size', e);
    }

    const results                      = [];
    let skipped = 0;
    let truncated = false;
    let offset = 0;

    for (;;) {
        const json = await arcgisJson               (`${layerUrl}/query`, {
            params: {
                where: '1=1', outFields: '*', outSR: '4326', f: 'json',
                resultOffset: String(offset), resultRecordCount: String(pageSize),
                // Without a deterministic order ArcGIS does not guarantee page stability, so a
                // paged download could duplicate and drop rows between pages (§9.5).
                orderByFields: objectIdField,
                returnGeometry: 'true',
            },
            token, portalUrl,
        });

        assertWgs84(json.spatialReference, layerUrl);

        const page = json.features ?? [];
        for (const feat of page) {
            const parsed = toDownloadedFeature(feat, mapping, objectIdField, results.length);
            if (parsed) results.push(parsed); else skipped++;
        }

        const exceeded = json.exceededTransferLimit === true || json.properties?.exceededTransferLimit === true;
        if (!exceeded || page.length === 0) break;
        offset += page.length;
        if (results.length + skipped >= MAX_DOWNLOAD_FEATURES) { truncated = true; break; }
    }

    if (skipped > 0) {
        console.warn('[featurelink] skipped', skipped, 'features with unusable geometry from', redactUrl(layerUrl));
    }
    return { features: results, truncated, skipped };
}

function toDownloadedFeature(
    feat                                                                              ,
    mapping                        ,
    objectIdField        ,
    index        ,
)                           {
    const geom = feat.geometry;
    if (!geom) return null;

    const paths = extractParts(geom.paths);
    const rings = extractParts(geom.rings);
    let lat = NaN, lon = NaN;
    if (finite(geom.x) && finite(geom.y)) {
        lon = geom.x; lat = geom.y;
    } else {
        const v = extractFirstVertex(geom);
        if (v) { lon = v[0]; lat = v[1]; }
    }
    // Range check as well as NaN: latitudes outside ±90 and longitudes outside ±180 used to pass
    // straight through to the map (§9.4).
    if (!finite(lat) || !finite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

    const attrs = feat.attributes ?? {};
    const attrMap                         = {};
    for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) attrMap[k] = String(v);
    }

    let uid = resolveField(attrs, mapping?.uidFields ?? [], 'uid');
    let cotType = resolveField(attrs, mapping?.typeFields ?? [], 'cot_type');
    const callsignSource = resolveFieldNamed(attrs, mapping?.callsignFields ?? [], 'tak_callsign');
    let callsign = callsignSource.value;
    const remarks = resolveField(attrs, mapping?.remarksFields ?? [], 'tak_remarks');
    const hae = finite(attrs.hae) ? attrs.hae : NaN;

    // A synthesized UID must be STABLE across downloads: the old `FL-${i}-${Date.now()}` changed
    // every refresh, so every marker was torn down and re-added on every scheduler tick (§9.5).
    // The ObjectID is the service's own stable row identity.
    const oid = attrs[objectIdField];
    if (!uid) uid = oid !== undefined && oid !== null ? `FL-oid-${String(oid)}` : `FL-idx-${index}`;
    // 'a-f-G' is FRIENDLY ground. An unclassified feature must not be presented as friendly on a
    // tactical display (§9.5) — unknown is the honest default.
    if (!cotType) cotType = 'a-u-G';
    if (!callsign) callsign = oid !== undefined && oid !== null ? `Feature-${String(oid)}` : `Feature-${index}`;

    return {
        uid, cotType, callsign, remarks, lat, lon, hae, attributes: attrMap, paths, rings,
        // Kept so an edited marker can be written back to this exact row (T-608).
        objectId: typeof oid === 'number' && Number.isFinite(oid) ? oid : undefined,
        objectIdField,
        callsignField: callsignSource.field || undefined,
    };
}

// ── Add / update PLI-style features (applyEdits) ───────────────────────────────

function safeNumber(v        )                {
    return Number.isFinite(v) ? v : null;
}

function buildPliAttributes(input                 )                          {
    const now = Date.now();
    return {
        uid: input.uid ?? '',
        source_system: 'CloudTAK',
        source_layer: input.sourceLayer ?? '',
        source_objectid: input.sourceObjectId ?? '',
        cot_type: input.cotType ?? '',
        tak_callsign: input.callsign ?? '',
        tak_icon: input.iconPath ?? '',
        tak_remarks: input.remarks ?? '',
        group_name: input.groupName ?? '',
        group_role: input.groupRole ?? '',
        latitude: safeNumber(input.lat),
        longitude: safeNumber(input.lon),
        hae: safeNumber(input.hae),
        ce: safeNumber(input.ce),
        le: safeNumber(input.le),
        time: input.timeMs,
        start_time: input.startMs,
        stale_time: input.staleMs,
        sent_toFL_time: now,
        sent_by_user: input.sentByUser ?? '',
        how: input.how ?? '',
        sync_status: 'synced',
        last_synced: now,
        raw_cot_xml: input.rawCotXml ?? '',
    };
}

function buildPliGeometry(lat        , lon        ) {
    return { x: lon, y: lat, spatialReference: { wkid: 4326 } };
}

const oidFieldCache = new Map                ();

/**
 * The layer's ObjectID field name. Previously re-fetched on *every* PLI update (every 30 s) with no
 * token, so on a secured layer it always failed and silently fell back to the literal 'OBJECTID' —
 * and on a service whose OID field is named anything else, every update then failed and the
 * scheduler added a brand-new row every 30 seconds forever (§9.3).
 */
async function fetchObjectIdField(serviceUrl        , token               )                  {
    const key = layerQueryUrl(serviceUrl);
    const cached = oidFieldCache.get(key);
    if (cached) return cached;
    const field = (await fetchLayerMeta(serviceUrl, token)).objectIdField;
    oidFieldCache.set(key, field);
    return field;
}

function readEditResult(entry                             )                {
    if (!entry) return { ok: false, objectId: -1, error: 'ArcGIS returned no edit result' };
    if (entry.success !== true) {
        return { ok: false, objectId: -1, error: entry.error?.description ?? 'ArcGIS rejected the edit' };
    }
    // success === true with no objectId is NOT a failure — reporting it as -1 previously made the
    // scheduler add a fresh row on every subsequent tick (§10.6).
    return { ok: true, objectId: entry.objectId ?? -1, error: null };
}

async function addPliFeature(
    serviceUrl        , token               , input                 ,
)                         {
    const layerUrl = layerQueryUrl(serviceUrl);
    const feature = { geometry: buildPliGeometry(input.lat, input.lon), attributes: buildPliAttributes(input) };
    const json = await arcgisJson              (`${layerUrl}/applyEdits`, {
        method: 'POST',
        form: { adds: JSON.stringify([feature]), f: 'json' },
        token, portalUrl: getPortalUrl(),
    });
    return readEditResult(json.addResults?.[0]);
}

async function updatePliFeature(
    serviceUrl        , token               , objectId        , input                 ,
)                         {
    const layerUrl = layerQueryUrl(serviceUrl);
    const objectIdField = await fetchObjectIdField(serviceUrl, token);
    const attributes = { ...buildPliAttributes(input), [objectIdField]: objectId };
    const feature = { geometry: buildPliGeometry(input.lat, input.lon), attributes };
    const json = await arcgisJson              (`${layerUrl}/applyEdits`, {
        method: 'POST',
        form: { updates: JSON.stringify([feature]), f: 'json' },
        token, portalUrl: getPortalUrl(),
    });
    return readEditResult(json.updateResults?.[0]);
}

/** Deletes every row with this `uid`, including ones left behind by a failed send. Returns how many. */
async function deletePliFeatures(serviceUrl        , token               , uid        )                  {
    const json = await arcgisJson              (`${layerQueryUrl(serviceUrl)}/deleteFeatures`, {
        method: 'POST',
        form: { where: `uid = '${uid.replace(/'/g, "''")}'`, f: 'json' },
        token, portalUrl: getPortalUrl(),
    });
    const results = json.deleteResults ?? [];
    const refused = results.map(readEditResult).find(r => !r.ok);
    if (refused) throw new Error(refused.error ?? 'ArcGIS refused the delete');
    return results.length;
}

/**
 * Writes an edited feature back to its own row (T-608): `applyEdits` with one `updates` entry.
 * `attributes` must already carry the layer's ObjectID field; only the attributes given are
 * changed, so a geometry-only edit leaves every other column untouched.
 */
async function applyFeatureUpdate(
    serviceUrl        , token               ,
    feature                                                                                                                 ,
)                         {
    const layerUrl = layerQueryUrl(serviceUrl);
    const json = await arcgisJson              (`${layerUrl}/applyEdits`, {
        method: 'POST',
        form: { updates: JSON.stringify([feature]), f: 'json' },
        token, portalUrl: getPortalUrl(),
    });
    return readEditResult(json.updateResults?.[0]);
}

/** Recovers a PLI row's ObjectID by its `uid` attribute — used when an add succeeded without echoing one. */
async function findPliObjectId(serviceUrl        , token               , uid        )                  {
    const layerUrl = layerQueryUrl(serviceUrl);
    const objectIdField = await fetchObjectIdField(serviceUrl, token);
    const json = await arcgisJson                                                           (`${layerUrl}/query`, {
        params: {
            where: `uid = '${uid.replace(/'/g, "''")}'`,
            outFields: objectIdField, returnGeometry: 'false', f: 'json',
            orderByFields: `${objectIdField} DESC`, resultRecordCount: '1',
        },
        token, portalUrl: getPortalUrl(),
    });
    const oid = json.features?.[0]?.attributes?.[objectIdField];
    return typeof oid === 'number' ? oid : -1;
}

/** Probes a candidate PLI endpoint: reachable, a layer, and carrying the fields PLI writes (§4.2). */
const PLI_REQUIRED_FIELDS = ['uid', 'latitude', 'longitude', 'cot_type', 'tak_callsign', 'raw_cot_xml'];

async function validatePliEndpoint(
    serviceUrl        , token               ,
)                                                        {
    let url        ;
    try { url = canonicalizeLayerUrl(serviceUrl).url; }
    catch (e) { return { ok: false, reason: e instanceof Error ? e.message : String(e) }; }

    let raw                                                         ;
    try {
        raw = await arcgisJson                                                         (url, {
            params: { f: 'json' }, token, portalUrl: getPortalUrl(),
        });
    } catch (e) {
        return { ok: false, reason: e instanceof ArcGISError ? e.userMessage : String(e) };
    }

    const names = new Set((raw.fields ?? []).map(f => (f.name ?? '').toLowerCase()));
    const missing = PLI_REQUIRED_FIELDS.filter(f => !names.has(f));
    if (missing.length) {
        return { ok: false, reason: `that layer is missing the PLI fields: ${missing.join(', ')}` };
    }
    if (!/create/i.test(raw.capabilities ?? '')) {
        return { ok: false, reason: 'that layer does not allow feature creation (no Create capability)' };
    }
    return { ok: true };
}

// ── Create a hosted PLI Feature Service from a CSV schema template ─────────────

const SCHEMA_CSV =
    'uid,source_system,source_layer,source_objectid,cot_type,tak_callsign,tak_icon,' +
    'tak_remarks,latitude,longitude,hae,ce,le,time,start_time,stale_time,' +
    'sent_toFL_time,sent_by_user,how,sync_status,last_synced,raw_cot_xml\n' +
    'SCHEMA_TEMPLATE,CloudTAK,,,a-f-G-U-C,EXAMPLE,,Schema row,' +
    '34.052235,-117.307899,285.4,9.0,2.0,' +
    '2025-01-01T00:00:00Z,2025-01-01T00:00:00Z,2025-01-01T00:00:30Z,' +
    '2025-01-01T00:00:00Z,admin,m-g,synced,2025-01-01T00:00:00Z,\n';

function schemaField(name        , type        , alias        , length = -1) {
    const f                          = { name, type, alias, nullable: true };
    if (length > 0) f.length = length;
    return f;
}

async function uploadCsvItem(portal        , username        , token        , title        )                  {
    const form = new FormData();
    form.set('title', title);
    form.set('type', 'CSV');
    form.set('tags', 'FeatureLink,CloudTAK,PLI');
    form.set('description', 'FeatureLink PLI schema — created by CloudTAK FeatureLink plugin');
    form.set('f', 'json');
    // ArcGIS refuses a second item with the same file name in one account, so
    // each upload needs its own.
    form.set('file', new Blob([SCHEMA_CSV], { type: 'text/csv' }), `featurelink_schema_${crypto.randomUUID()}.csv`);

    const json = await arcgisJson                 (
        `${portal}/sharing/rest/content/users/${encodeURIComponent(username)}/addItem`,
        { method: 'POST', formData: form, token, portalUrl: portal },
    );
    if (!json.id) throw new ArcGISError('service', 'addItem returned no item id', { url: portal });
    return json.id;
}

async function deleteItem(portal        , username        , token        , itemId        )                {
    try {
        await arcgisJson(`${portal}/sharing/rest/content/users/${encodeURIComponent(username)}/items/${encodeURIComponent(itemId)}/delete`, {
            method: 'POST', form: { f: 'json' }, token, portalUrl: portal,
        });
    } catch (e) {
        console.warn('[featurelink] could not clean up orphaned CSV item', itemId, e);
    }
}

async function publishCsvItem(
    portal        , username        , token        , itemId        , name        ,
)                                                                                      {
    const fields = [
        schemaField('uid', 'esriFieldTypeString', 'UID', 100),
        schemaField('source_system', 'esriFieldTypeString', 'Source System', 100),
        schemaField('source_layer', 'esriFieldTypeString', 'Source Layer', 255),
        schemaField('source_objectid', 'esriFieldTypeString', 'Source Object ID', 50),
        schemaField('cot_type', 'esriFieldTypeString', 'CoT Type', 100),
        schemaField('tak_callsign', 'esriFieldTypeString', 'TAK Callsign', 255),
        schemaField('tak_icon', 'esriFieldTypeString', 'TAK Icon', 512),
        schemaField('tak_remarks', 'esriFieldTypeString', 'TAK Remarks', 1000),
        schemaField('latitude', 'esriFieldTypeDouble', 'Latitude'),
        schemaField('longitude', 'esriFieldTypeDouble', 'Longitude'),
        schemaField('hae', 'esriFieldTypeDouble', 'HAE (m)'),
        schemaField('ce', 'esriFieldTypeDouble', 'CE (m)'),
        schemaField('le', 'esriFieldTypeDouble', 'LE (m)'),
        schemaField('time', 'esriFieldTypeDate', 'Time'),
        schemaField('start_time', 'esriFieldTypeDate', 'Start Time'),
        schemaField('stale_time', 'esriFieldTypeDate', 'Stale Time'),
        schemaField('sent_toFL_time', 'esriFieldTypeDate', 'Sent to FL Time'),
        schemaField('sent_by_user', 'esriFieldTypeString', 'Sent By User', 255),
        schemaField('how', 'esriFieldTypeString', 'How', 50),
        schemaField('sync_status', 'esriFieldTypeString', 'Sync Status', 50),
        schemaField('last_synced', 'esriFieldTypeDate', 'Last Synced'),
        schemaField('raw_cot_xml', 'esriFieldTypeString', 'Raw CoT XML', 32000),
    ];

    const safeName = (name.replace(/[^a-zA-Z0-9 _]/g, '').trim()) || 'FeatureLink PLI';
    const publishParams = {
        name: safeName,
        locationType: 'coordinates',
        latitudeFieldName: 'latitude',
        longitudeFieldName: 'longitude',
        coordinateFieldType: 'LatLong',
        hasStaticData: false,
        maxRecordCount: 2000,
        capabilities: 'Create,Delete,Query,Update,Editing',
        layerInfo: { fields },
    };

    const json = await arcgisJson

      (`${portal}/sharing/rest/content/users/${encodeURIComponent(username)}/publish`, {
        method: 'POST',
        form: { itemId, filetype: 'csv', publishParameters: JSON.stringify(publishParams), f: 'json' },
        token, portalUrl: portal,
    });

    const svc = json.services?.[0];
    const serviceUrl = svc?.serviceurl ?? svc?.encodedServiceURL;
    if (!svc || !serviceUrl) {
        throw new ArcGISError('service', 'publish response contained no service URL', { url: portal });
    }
    return { serviceItemId: svc.serviceItemId ?? null, serviceUrl: serviceUrl.replace(/\/+$/, ''), jobId: svc.jobId ?? null };
}

async function waitForPublishJob(
    portal        , username        , token        , serviceItemId               , jobId               ,
)                   {
    if (!serviceItemId || !jobId) return true;
    const statusUrl = `${portal}/sharing/rest/content/users/${encodeURIComponent(username)}/items/${encodeURIComponent(serviceItemId)}/status`;
    for (let i = 0; i < 30; i++) {
        // Check first, then sleep — the old order added a guaranteed 2 s to every publish (§9.6).
        try {
            const json = await arcgisJson                     (statusUrl, {
                params: { jobId, jobType: 'publish', f: 'json' }, token, portalUrl: portal,
            });
            if (json.status === 'completed') return true;
            if (json.status === 'failed' || json.status === 'cancelled') return false;
        } catch { /* transient — keep polling until the attempt budget runs out */ }
        await new Promise(r => setTimeout(r, 2000));
    }
    return false;
}

async function enableEditing(featureServerUrl        , token        , portal        )                   {
    try {
        const def = { capabilities: 'Create,Delete,Query,Update,Editing', hasStaticData: false, allowGeometryUpdates: true };
        await arcgisJson(`${featureServerUrl}/updateDefinition`, {
            method: 'POST', form: { updateDefinition: JSON.stringify(def), f: 'json' },
            token, portalUrl: portal,
        });
        return true;
    } catch (e) {
        // Not fatal, but no longer silent: without editing every later PLI send fails forever.
        console.warn('[featurelink] enableEditing failed', e);
        return false;
    }
}

/** Deletes the SCHEMA_TEMPLATE row the CSV publish creates, so no phantom "EXAMPLE" contact remains (§9.6). */
async function deleteSchemaRow(layerUrl        , token        , portal        )                {
    try {
        await arcgisJson(`${layerUrl}/applyEdits`, {
            method: 'POST',
            form: { deletes: '', where: "uid = 'SCHEMA_TEMPLATE'", f: 'json' },
            token, portalUrl: portal,
        });
    } catch (e) {
        console.warn('[featurelink] could not remove the PLI schema template row', e);
    }
}

/**
 * Creates a hosted Feature Layer by uploading the schema CSV then publishing it. Every distinct
 * failure now carries the ArcGIS message instead of collapsing to `null` (§4.2), and a failed
 * publish deletes the orphaned CSV item instead of littering the operator's ArcGIS content.
 */
async function createPliFeatureService(
    portalUrl        , username        , token        , layerName               ,
)                           {
    const portal = normalizePortalUrl(portalUrl);
    const displayName = layerName?.trim() || `FeatureLink PLI ${username}`;

    let itemId        ;
    try {
        itemId = await uploadCsvItem(portal, username, token, displayName);
    } catch (e) {
        return { ok: false, url: null, message: `Could not upload the schema: ${describe(e)}` };
    }

    let svcInfo;
    try {
        svcInfo = await publishCsvItem(portal, username, token, itemId, displayName);
    } catch (e) {
        await deleteItem(portal, username, token, itemId);
        return { ok: false, url: null, message: `Could not publish the service: ${describe(e)}` };
    }

    if (svcInfo.jobId) {
        const ok = await waitForPublishJob(portal, username, token, svcInfo.serviceItemId, svcInfo.jobId);
        if (!ok) {
            return {
                ok: false, url: null,
                message: 'ArcGIS did not finish publishing the service within 60 s — check your ArcGIS content before retrying',
            };
        }
    }

    const editable = await enableEditing(svcInfo.serviceUrl, token, portal);
    // §9.6: the published layer is not always index 0. Ask the service which layers it has.
    let layerUrl = `${svcInfo.serviceUrl}/0`;
    try {
        const subs = await fetchServiceLayers(svcInfo.serviceUrl, token);
        if (subs[0]) layerUrl = subs[0].url;
    } catch { /* fall back to /0 */ }

    await deleteSchemaRow(layerUrl, token, portal);

    return {
        ok: true, url: layerUrl,
        message: editable
            ? `Created: ${displayName}`
            : `Created: ${displayName} — WARNING: editing could not be enabled, PLI sends may fail`,
    };
}

function describe(e         )         {
    return e instanceof ArcGISError ? e.userMessage : (e instanceof Error ? redactUrl(e.message) : String(e));
}
return { invalidateLayerMeta, fetchLayerMeta, fetchItemRenderer, fetchServiceLayers, searchUserLayers, queryFeatureCount, fetchLayerInfo, fetchLayerInfoStrict, fetchGeometryType, MAX_DOWNLOAD_FEATURES, downloadLayerAsCoT, addPliFeature, updatePliFeature, deletePliFeatures, applyFeatureUpdate, findPliObjectId, PLI_REQUIRED_FIELDS, validatePliEndpoint, createPliFeatureService };
})();

// CloudTAK/plugin/lib/displayConfig.ts
const $lib_displayConfig = (() => {
// Port of the ATAK plugin's DisplayConfig.java — parses the styling-rule JSON produced by
// TAK Portal's configurator (Mode 1/2 compact schema, or Mode 3 full Esri-renderer schema)
// and resolves per-feature color / iconset path / label / remarks from it. QR/deep-link
// transport is dropped (see plan); the JSON schema itself is unchanged so existing configs
// still paste/upload correctly.

// ── Parsing ──────────────────────────────────────────────────────────────────

function asStringArray(v                               )           {
    if (!v) return [];
    return Array.isArray(v) ? v : [v];
}

function cotMappingOf(cm                        )                         {
    if (!cm) return null;
    return {
        uidFields: asStringArray(cm.uf),
        typeFields: asStringArray(cm.tf),
        callsignFields: asStringArray(cm.cf),
        remarksFields: asStringArray(cm.rf),
    };
}

function clampByte(n         )         {
    // `n` comes straight from JSON with no integer check: 12.7 used to render as 'c.b333…',
    // producing a malformed hex string. autoSymbology.ts:74 already rounds — these two files
    // disagreed about the same Esri colour (§10.2).
    const v = typeof n === 'number' && Number.isFinite(n) ? n : 0;
    return Math.max(0, Math.min(255, Math.round(v)));
}

function esriColorToHex(c                      )                     {
    if (!c || c.length < 3) return undefined;
    return `#${[c[0], c[1], c[2]].map(n => clampByte(n).toString(16).padStart(2, '0')).join('')}`;
}

function shapeStyleFromEsri(style                    )         {
    switch (style) {
        case 'esriSMSSquare':   return 'square';
        case 'esriSMSDiamond':  return 'diamond';
        case 'esriSMSTriangle': return 'triangle';
        case 'esriSMSCross':    return 'cross';
        case 'esriSMSX':        return 'x';
        default:                return 'circle';
    }
}

function symFromEsriSymbol(sym                        )                         {
    if (!sym) return {};
    if (sym.type === 'esriPMS' && sym.url) return { m: 'icon', up: sym.url };
    return { c: esriColorToHex(sym.color), sh: shapeStyleFromEsri(sym.style) };
}

function fromMode3(raw           )                {
    const r = raw.symbology;
    let sym                       ;
    if (r) {
        const base = symFromEsriSymbol(r.symbol ?? r.defaultSymbol);
        if (r.type === 'uniqueValue' || r.type === 'uniqueValueInfos') {
            sym = {
                t: 'uv', f: r.field1, c: base.c, sh: base.sh,
                uv: (r.uniqueValueInfos ?? []).map(e => ({ v: e.value ?? '', ...symFromEsriSymbol(e.symbol) })),
            };
        } else if (r.type === 'classBreaks' || r.type === 'classBreakInfos') {
            sym = {
                t: 'cb', f: r.field1, c: base.c, sh: base.sh,
                cb: (r.classBreakInfos ?? []).map(e => ({
                    mn: e.classMinValue ?? -Infinity, mx: e.classMaxValue ?? Infinity,
                    c: esriColorToHex((e.symbol ?? {}).color) ?? base.c ?? '#3388ff',
                })),
            };
        } else if (base.m === 'icon') {
            sym = { t: 'ic', up: base.up };
        } else {
            sym = { t: 's', c: base.c, sh: base.sh };
        }
    }

    return {
        v: 3,
        url: raw.featureLayerUrl,
        layer: raw.layer,
        sym,
        lbl: raw.labels?.enabled && raw.labels.field
            ? { f: raw.labels.field, sz: raw.labels.fontSize, c: raw.labels.color, b: raw.labels.bold, i: raw.labels.italic }
            : undefined,
        popup: raw.popup?.enabled
            ? { t: raw.popup.title, flds: (raw.popup.fields ?? []).map(f => (f.a ? [f.f, f.a] : f.f)) }
            : undefined,
        cm: raw.cotMapping
            ? { uf: raw.cotMapping.uidFields, tf: raw.cotMapping.typeFields, cf: raw.cotMapping.callsignFields, rf: raw.cotMapping.remarksFields }
            : undefined,
        freq: raw.updateFrequency?.enabled
            ? { iv: raw.updateFrequency.intervalValue ?? 0, u: raw.updateFrequency.intervalUnit ?? 's' }
            : undefined,
    };
}

// Parses a pasted/uploaded config JSON string or object. Returns null if it doesn't look
// like a DisplayConfig at all (caller falls back to the generic OperationalPayload dispatch).
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Rejects a parsed object that carries prototype-pollution keys anywhere in its tree.
 * `store.displayConfigs[url] = config` writes an ATTACKER-CONTROLLED string as a key on a plain
 * object, so a share config with `"url": "__proto__"` mutated `Object.prototype` for the entire
 * CloudTAK tab (§7.3). The store now also uses a null-prototype map, but rejecting the input is
 * the cheaper, earlier guard.
 */
function hasDangerousKeys(value         , depth = 0)          {
    if (depth > 32 || typeof value !== 'object' || value === null) return false;
    if (Array.isArray(value)) return value.some(v => hasDangerousKeys(v, depth + 1));
    for (const [k, v] of Object.entries(value)) {
        if (DANGEROUS_KEYS.has(k)) return true;
        if (hasDangerousKeys(v, depth + 1)) return true;
    }
    return false;
}

/**
 * Minimal structural validation. `parseDisplayConfig` used to `return obj as unknown as DisplayConfig`
 * — a raw attacker object with an asserted type — and every downstream consumer then indexed into
 * it assuming the declared shape: `sym.uv?.find(...)` on a non-array throws, `popup.flds` as a
 * string iterates characters (§8.1).
 */
function looksLikeDisplayConfig(obj                         )          {
    if (obj.sym !== undefined && (typeof obj.sym !== 'object' || obj.sym === null || Array.isArray(obj.sym))) return false;
    const sym = obj.sym                                       ;
    if (sym) {
        for (const arrayKey of ['uv', 'vs', 'rules', 'r', 'cb']) {
            const v = sym[arrayKey];
            if (v !== undefined && !Array.isArray(v)) return false;
        }
    }
    const popup = obj.popup                                       ;
    if (popup !== undefined) {
        if (typeof popup !== 'object' || popup === null || Array.isArray(popup)) return false;
        if (popup.flds !== undefined && !Array.isArray(popup.flds)) return false;
    }
    if (obj.url !== undefined && typeof obj.url !== 'string') return false;
    if (obj.shapeStyleByValue !== undefined
        && (typeof obj.shapeStyleByValue !== 'object' || obj.shapeStyleByValue === null || Array.isArray(obj.shapeStyleByValue))) {
        return false;
    }
    return true;
}

function parseDisplayConfig(input         )                       {
    let raw          = input;
    if (typeof input === 'string') {
        try { raw = JSON.parse(input); } catch { return null; }
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const obj = raw                           ;
    if (hasDangerousKeys(obj)) return null;

    // A discriminating `type` wins over every structural guess. `{v:1,type:'pli_endpoint',url}` has
    // both `v` and `url`, so the old ordering matched it as a DisplayConfig and added the shared PLI
    // endpoint as a *layer* — the entire "Share PLI Endpoint" round trip was broken (§4.2).
    if (typeof obj.type === 'string') return null;

    if ('symbology' in obj || 'featureLayerUrl' in obj) {
        return fromMode3(obj             );
    }
    if ('sym' in obj || ('v' in obj && ('url' in obj || 'layer' in obj))) {
        if (!looksLikeDisplayConfig(obj)) return null;
        return obj                            ;
    }
    return null;
}

// ── Resolution (per-feature, given the downloaded attribute map) ──────────────

function blendOpacity(hex        , opacity                    )         {
    if (opacity === undefined || opacity >= 1) return hex;
    const alpha = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
    return hex + alpha.toString(16).padStart(2, '0');
}

function matchesRule(fieldVal        , op       , ruleVal        )          {
    switch (op) {
        case '=':            return fieldVal === ruleVal;
        case '!=':            return fieldVal !== ruleVal;
        case 'contains':      return fieldVal.includes(ruleVal);
        case 'startswith':    return fieldVal.startsWith(ruleVal);
        case 'isempty':       return fieldVal === '';
        case 'isnotempty':    return fieldVal !== '';
        case '>': case '<': case '>=': case '<=': {
            const a = parseFloat(fieldVal), b = parseFloat(ruleVal);
            if (Number.isNaN(a) || Number.isNaN(b)) return false;
            if (op === '>') return a > b;
            if (op === '<') return a < b;
            if (op === '>=') return a >= b;
            return a <= b;
        }
        default: return false;
    }
}

/** `parseFloat('12abc')` returns 12, silently accepting garbage as a class-break value (§10.2). */
function strictNumber(v                    )         {
    if (v === undefined || v.trim() === '') return NaN;
    return Number(v);
}

const DEFAULT_COLOR = '#3388ff';

function resolveColor(config               , attrs                        )         {
    const sym = config.sym;
    if (!sym) return DEFAULT_COLOR;
    const base = blendOpacity(sym.c ?? DEFAULT_COLOR, sym.op);

    switch (sym.t) {
        case 's': case 'ic':
            return base;
        case 'uv': {
            const val = sym.f ? attrs[sym.f] ?? '' : '';
            const hit = sym.uv?.find(e => e.v === val);
            return hit?.c ? blendOpacity(hit.c, sym.op) : base;
        }
        case 'rb': {
            const rules = sym.rules ?? sym.r ?? [];
            for (const rule of rules) {
                const val = attrs[rule.f] ?? '';
                if (matchesRule(val, rule.o, rule.v)) return rule.c ? blendOpacity(rule.c, sym.op) : base;
            }
            return sym.dc ? blendOpacity(sym.dc, sym.op) : base;
        }
        case 'cb': {
            const val = sym.f ? strictNumber(attrs[sym.f]) : NaN;
            if (!Number.isNaN(val)) {
                const breaks = sym.cb ?? [];
                const last = breaks.length - 1;
                // The final break is INCLUSIVE of its maximum: `val >= mn && val < mx` let a value
                // exactly equal to the last break's max fall through to the base colour (§10.2).
                const bucket = breaks.find((b, i) => val >= b.mn && (i === last ? val <= b.mx : val < b.mx));
                if (bucket) return blendOpacity(bucket.c, sym.op);
            }
            return base;
        }
        case 'adv': {
            const val = sym.f ? attrs[sym.f] ?? '' : '';
            const valHit = sym.vs?.find(e => e.v === val);
            if (valHit?.c) return blendOpacity(valHit.c, sym.op);
            const rules = sym.rules ?? sym.r ?? [];
            for (const rule of rules) {
                const rv = attrs[rule.f] ?? '';
                if (matchesRule(rv, rule.o, rule.v) && rule.c) return blendOpacity(rule.c, sym.op);
            }
            return base;
        }
        default:
            return base;
    }
}

// Prefers server-resolved `up` (exact "<iconset-uid>/<group>/<file>") over the legacy
// `is + "/" + ic` concat, which never resolved to a valid iconset path on its own.
function pickIconPath(entry                                                              )                {
    if (!entry) return null;
    if (entry.up) return entry.up;
    if (entry.is && entry.ic) return `${entry.is}/${entry.ic}`;
    return null;
}

function resolveIconsetPath(config               , attrs                        )                {
    const sym = config.sym;
    if (!sym) return null;

    if (sym.t === 'ic') return pickIconPath(sym);

    if (sym.t === 'adv') {
        const val = sym.f ? attrs[sym.f] ?? '' : '';
        const valHit = sym.vs?.find(e => e.v === val && e.m === 'icon');
        if (valHit) return pickIconPath(valHit);
        const rules = sym.rules ?? sym.r ?? [];
        for (const rule of rules) {
            const rv = attrs[rule.f] ?? '';
            if (rule.m === 'icon' && matchesRule(rv, rule.o, rule.v)) return pickIconPath(rule);
        }
    }
    return null;
}

/** Max characters of an attribute value allowed into a callsign — a 10 KB attribute became a 10 KB callsign (§10.2). */
const MAX_LABEL_CHARS = 120;
const MAX_REMARKS_CHARS = 4000;

/**
 * Strips control characters and the three XML metacharacters before an attribute value reaches
 * `callsign`/`remarks`. CoT XML serialization is owned by node-cot's normalize_geojson and this
 * plugin cannot verify its escaping, so attribute-driven content is sanitized at the source
 * rather than trusting a downstream contract it does not control (§10.2).
 */
function sanitizeAttrText(v        , max        )         {
    // Character-by-character rather than a control-character regex: the class is easier to
    // read, and it keeps newlines/tabs (which remarks legitimately use) while dropping every
    // other C0 control and DEL.
    let cleaned = '';
    for (const ch of v) {
        const code = ch.codePointAt(0) ?? 0;
        if (code === 0x7f) continue;
        if (code < 0x20 && code !== 10 && code !== 9) continue; // keep LF and TAB
        cleaned += (ch === '<' || ch === '>' || ch === '&') ? ' ' : ch;
    }
    return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

function resolveLabel(config               , attrs                        , fallback        )         {
    const field = config.lbl?.f;
    if (!field) return fallback;
    const v = attrs[field];
    return v && v !== '' ? sanitizeAttrText(v, MAX_LABEL_CHARS) : fallback;
}

function buildRemarks(config               , attrs                        )         {
    const flds = config.popup?.flds;
    if (!Array.isArray(flds) || flds.length === 0) return '';
    const lines           = [];
    for (const f of flds) {
        const [field, alias] = Array.isArray(f) ? [f[0] ?? '', f[1] ?? f[0] ?? ''] : [f, f];
        if (typeof field !== 'string' || field === '') continue;
        const v = attrs[field];
        if (v && v !== '') lines.push(`${sanitizeAttrText(String(alias), 64)}: ${sanitizeAttrText(v, 512)}`);
    }
    // Each line is already sanitized; only the total length is capped here (re-sanitizing would
    // strip the separators this just added).
    const joined = lines.join('\n');
    return joined.length > MAX_REMARKS_CHARS ? `${joined.slice(0, MAX_REMARKS_CHARS)}…` : joined;
}

// ── Shape styling (polyline/polygon) — ported from DisplayConfig.java's ShapeStyle /
// combineShapeStyle / resolveShapeStyle. Only ever populated by the on-device auto-symbology
// path (see buildShapeStyleFields, called from autoIconset.ts's generateAutoIconset) — never
// round-tripped through the QR/TAK-Portal "sym" schema. ──

// Merges a renderer entry's stroke (esriSLS) and fill (esriSFS, whose own outline is also an
// esriSLS) into one ShapeStyle — a polygon's outline can come from either the fill symbol's
// outline or a separate line symbol depending on how the renderer is authored, so the fill's
// outline is preferred when there's no standalone stroke. Returns null if neither a stroke nor a
// fill was extracted (e.g. an esriPMS/esriSMS-only renderer).
function combineShapeStyle(stroke                    , fill                  )                    {
    if (!stroke && !fill) return null;
    const outline = fill?.outline ?? null;
    return {
        strokeColor:   stroke?.color   ?? outline?.color   ?? '#3388ff',
        strokeOpacity: stroke?.opacity ?? outline?.opacity ?? 1,
        strokeWidthPx: stroke?.widthPx ?? outline?.widthPx ?? 2,
        strokeDash:    stroke?.dash    ?? outline?.dash    ?? 'solid',
        fillColor:   fill?.color ?? '#000000',
        fillOpacity: fill && fill.style !== 'none' ? fill.opacity : 0,
        fillStyle:   fill?.style ?? 'none',
    };
}

// Builds the shapeField/singleShapeStyle/shapeStyleByValue fields of a DisplayConfig from an
// AutoSymbologyResult — the TS equivalent of DisplayConfig.forAutoIcons()'s shape-folding logic.
function buildShapeStyleFields(
    shapeResult                            ,
)                                                                               {
    if (!shapeResult) return {};
    const singleShapeStyle = combineShapeStyle(shapeResult.singleStroke, shapeResult.singleFill) ?? undefined;

    const shapeStyleByValue                             = {};
    const values = new Set        ([...shapeResult.strokeByValue.keys(), ...shapeResult.fillByValue.keys()]);
    for (const v of values) {
        const s = combineShapeStyle(shapeResult.strokeByValue.get(v) ?? null, shapeResult.fillByValue.get(v) ?? null);
        if (s) shapeStyleByValue[v] = s;
    }

    return { shapeField: shapeResult.field, singleShapeStyle, shapeStyleByValue };
}

// Returns the stroke/fill style for a feature given its raw attribute map, or null if this
// config has no shape styling (e.g. a point layer, or one with no esriSLS/esriSFS symbology) —
// callers should fall back to a sensible default (CloudTAK's default blue stroke, no fill).
function resolveShapeStyle(config               , attrs                        )                    {
    // C-24 — PRECEDENCE. This used to check `singleShapeStyle` FIRST and return it, so
    // `shapeStyleByValue` was consulted only when a uniqueValue renderer had no `defaultSymbol`.
    // Every uniqueValue renderer that declares a default — the common case — therefore painted
    // every feature with the default style and discarded all per-value styling. The per-value
    // lookup is the specific answer; the single style is the FALLBACK.
    if (config.shapeStyleByValue && config.shapeField) {
        const val = attrs[config.shapeField] ?? '';
        const s = config.shapeStyleByValue[val];
        if (s) return s;
    }
    if (config.singleShapeStyle) return config.singleShapeStyle;
    return null;
}
return { cotMappingOf, parseDisplayConfig, resolveColor, resolveIconsetPath, resolveLabel, buildRemarks, buildShapeStyleFields, resolveShapeStyle };
})();

// CloudTAK/plugin/lib/zipReader.ts
const $lib_zipReader = (() => {
// Minimal read-only ZIP reader: finds one entry by filename suffix and returns its decompressed
// text. Deliberately dependency-free (no jszip/fflate) — this plugin can't add its own runtime
// npm dependencies (see package.json's comment: it only compiles against CloudTAK's own,
// pre-existing dependencies at build time), so this parses the ZIP Central Directory by hand and
// decompresses with the browser's native DecompressionStream('deflate-raw') instead.

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;

/**
 * Limits for packages this plugin reads. A FeatureLink share is a few hundred bytes of JSON in a
 * package with a handful of entries; the caps leave plenty of room for that while stopping a
 * hostile package (it arrives from any TAK user) from exhausting the browser tab.
 */
const MAX_ZIP_ENTRIES = 1000;
const MAX_ENTRY_BYTES = 1024 * 1024;

function findEocd(view          )         {
    // EOCD is near the end of the file, but a trailing per-archive comment (up to 65535 bytes)
    // can push it earlier — scan backward from the end for the signature.
    const searchStart = Math.max(0, view.byteLength - 22 - 65535);
    for (let i = view.byteLength - 22; i >= searchStart; i--) {
        if (view.getUint32(i, true) === EOCD_SIG) return i;
    }
    throw new Error('Not a valid ZIP file (End Of Central Directory not found)');
}

function listEntries(buf             )             {
    const view = new DataView(buf);
    const eocd = findEocd(view);
    const totalEntries = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    if (totalEntries > MAX_ZIP_ENTRIES) {
        throw new Error(`ZIP has ${totalEntries} entries — more than the ${MAX_ZIP_ENTRIES} allowed`);
    }

    const entries             = [];
    let p = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
        if (p + 46 > buf.byteLength) break; // truncated central directory
        if (view.getUint32(p, true) !== CD_SIG) break; // corrupt/unexpected — stop rather than misread
        const method = view.getUint16(p + 10, true);
        const compressedSize = view.getUint32(p + 20, true);
        const nameLen = view.getUint16(p + 28, true);
        const extraLen = view.getUint16(p + 30, true);
        const commentLen = view.getUint16(p + 32, true);
        const localHeaderOffset = view.getUint32(p + 42, true);
        if (p + 46 + nameLen > buf.byteLength) break;
        const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));

        entries.push({ name, localHeaderOffset, compressedSize, method });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

async function readEntryBytes(buf             , entry          , max = MAX_ENTRY_BYTES)                       {
    const view = new DataView(buf);
    // The local file header's own name/extra-field lengths can differ slightly from the Central
    // Directory's copy — read them fresh to find exactly where compressed data starts.
    const localNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);
    const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + entry.compressedSize > buf.byteLength) throw new Error('ZIP entry runs past the end of the file');
    const compressed = new Uint8Array(buf, dataStart, entry.compressedSize);

    if (entry.method === 0) {
        if (compressed.byteLength > max) throw new Error('ZIP entry is too large');
        return compressed.slice().buffer; // stored, no compression
    }
    if (entry.method === 8) {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return await readCapped(stream, max);
    }
    throw new Error(`Unsupported ZIP compression method: ${entry.method}`);
}

/**
 * Reads a decompressing stream, stopping as soon as the OUTPUT passes `max` bytes. The sizes in a
 * ZIP header are whatever the sender wrote, so they are not trusted: a few KB of deflate can expand
 * to gigabytes, and `Response.text()` would buffer all of it.
 */
async function readCapped(stream                            , max        )                       {
    const reader = stream.getReader();
    const chunks               = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > max) {
                await reader.cancel().catch(() => undefined);
                throw new Error(`ZIP entry expands past the ${max}-byte limit`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
    return out.buffer;
}

async function readEntryText(buf             , entry          )                  {
    return new TextDecoder().decode(await readEntryBytes(buf, entry));
}

/** A ZIP opened once, so a package's entries can be read by name without re-parsing it. */

/** Opens a ZIP for reading by entry name, or returns null when the buffer is not a ZIP. */
function openZip(zipBuf             )                    {
    let entries            ;
    try {
        entries = listEntries(zipBuf);
    } catch {
        return null;
    }
    const byName = new Map(entries.map(e => [e.name, e]));
    const get = (name        )           => {
        const entry = byName.get(name);
        if (!entry) throw new Error(`No "${name}" in the ZIP`);
        return entry;
    };
    return {
        names: entries.map(e => e.name),
        text: name => readEntryText(zipBuf, get(name)),
        bytes: (name, max) => readEntryBytes(zipBuf, get(name), max),
    };
}

// Returns the text content of the first entry whose name ends with `suffix`, or null if none
// match (including if `zipBuf` isn't a valid ZIP at all — callers treat that as "not ours").
async function findZipEntryText(zipBuf             , suffix        )                         {
    let entries            ;
    try {
        entries = listEntries(zipBuf);
    } catch {
        return null;
    }
    const match = entries.find(e => e.name.endsWith(suffix));
    if (!match) return null;
    return readEntryText(zipBuf, match);
}

/**
 * Entry names in a ZIP, for reporting what a package actually contained when the entry we wanted
 * was not in it. Never throws — a buffer that is not a ZIP yields an empty list.
 */
function listZipEntryNames(zipBuf             )           {
    try {
        return listEntries(zipBuf).map(e => e.name);
    } catch {
        return [];
    }
}
return { MAX_ZIP_ENTRIES, MAX_ENTRY_BYTES, openZip, findZipEntryText, listZipEntryNames };
})();

// src/png.js
const $png = (() => {
const MAX_ICON_CHARS = 2 * 1024 * 1024;

/** True when base64 text is a PNG of a sane size. Same rule as CloudTAK's autoIconset.ts. */
function isPlausiblePng(base64) {
  if (base64.length > MAX_ICON_CHARS) return false;
  try {
    const head = atob(base64.slice(0, 16));
    return head.charCodeAt(0) === 0x89 && head.slice(1, 4) === 'PNG';
  } catch { return false; }
}
return { isPlausiblePng };
})();

// CloudTAK/plugin/lib/packageContents.ts
const $lib_packageContents = (() => {
// Reads a FeatureLink data package (docs/DATA-PACKAGE-FORMAT.md) into what the ingest needs: every
// layer config, and every iconset with its icon images.
//
// Both package shapes are read, because both reach CloudTAK:
//   standard  — iconsets ZIPPED at the package root (what ATAK needs; sent by ATAK, and by older
//               WinTAK builds). CloudTAK's own importer cannot install these at all.
//   cloudtak  — iconsets EXPANDED: iconsets/<uid>.xml plus <Group>/<file>.png (what WinTAK sends a
//               CloudTAK contact). CloudTAK's importer installs these, but never regenerates the
//               spritesheet the map draws from, and matches icons to files by bare file name — so
//               the ingest re-registers them either way.

const { openZip,                 } = $lib_zipReader;
const { isPlausiblePng } = $png;

/** A zipped iconset holds many icons, so it gets more room than a single entry. */
const MAX_ICONSET_ZIP_BYTES = 10 * 1024 * 1024;
/** All icon images in one package together. The package can come from any TAK user. */
const MAX_PACKAGE_ICON_BYTES = 20 * 1024 * 1024;

const CONFIG_SUFFIX = '.featurelinkshare';

function toBase64(buf             )         {
    const bytes = new Uint8Array(buf);
    let binary = '';
    // Chunked: String.fromCharCode(...hugeArray) overflows the call stack on a large icon.
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

function parseIconsetXml(xml        )                    {
    let doc          ;
    try { doc = new DOMParser().parseFromString(xml, 'application/xml'); }
    catch { return null; }
    const root = doc.documentElement;
    if (!root || root.nodeName !== 'iconset') return null;

    const uid = root.getAttribute('uid')?.trim();
    const group = (root.getAttribute('defaultGroup') || root.getAttribute('name'))?.trim();
    if (!uid || !group) return null;

    const iconNames = Array.from(root.getElementsByTagName('icon'))
        .map(icon => icon.getAttribute('name')?.trim() ?? '')
        .filter(Boolean);
    return { uid, group, iconNames };
}

/** Collects an iconset's images from `zip`, where each lives at `<group>/<icon name>`. */
async function collectIcons(zip            , parsed            , budget                  )                           {
    const icons                 = [];
    for (const name of parsed.iconNames) {
        const path = `${parsed.group}/${name}`;
        if (!zip.names.includes(path)) continue;   // listed but absent: skip rather than upload nothing
        const image = await zip.bytes(path);
        budget.left -= image.byteLength;
        if (budget.left < 0) throw new Error('the package holds too much icon data');
        const imageData = toBase64(image);
        if (isPlausiblePng(imageData)) icons.push({ name, imageData });
    }
    return { uid: parsed.uid, group: parsed.group, icons };
}

/**
 * Null when the buffer is not a ZIP. `withIconsets: false` reads the layer configs only, for the
 * polls after a package's iconsets have been installed.
 */
async function readPackageContents(
    zipBuf             , { withIconsets = true } = {},
)                                  {
    const zip = openZip(zipBuf);
    if (!zip) return null;

    const configNames = zip.names.filter(n => n.endsWith(CONFIG_SUFFIX));
    const configs           = [];
    for (const name of configNames) configs.push(await zip.text(name));

    const iconsets                    = [];
    const problems           = [];
    const seen = new Set        ();
    const budget = { left: MAX_PACKAGE_ICON_BYTES };

    for (const name of withIconsets ? zip.names : []) {
        const lower = name.toLowerCase();
        try {
            let source                    = null;
            let xmlName = '';
            if (lower.endsWith('.zip')) {
                // Standard shape: the iconset is a zip within the zip.
                source = openZip(await zip.bytes(name, MAX_ICONSET_ZIP_BYTES));
                xmlName = 'iconset.xml';
            } else if (lower.endsWith('.xml') && !lower.startsWith('manifest/')) {
                // CloudTAK shape: iconsets/<uid>.xml, with the PNGs at the package root.
                source = zip;
                xmlName = name;
            }
            if (!source?.names.includes(xmlName)) continue;
            const parsed = parseIconsetXml(await source.text(xmlName));
            if (!parsed || seen.has(parsed.uid)) continue;
            seen.add(parsed.uid);
            iconsets.push(await collectIcons(source, parsed, budget));
        } catch (e) {
            problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    return { configNames, configs, iconsets, problems, entryNames: zip.names };
}
return { CONFIG_SUFFIX, readPackageContents };
})();

// src/geo.js
const $geo = (() => {
// Web Mercator on a 0..1 square (x to the right, y down), the way web maps lay out their tiles.
const RADIUS_KM = 6371;
const rad = (degrees) => (degrees * Math.PI) / 180;

function toWorld(lon, lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + rad(clamped) / 2)) / (2 * Math.PI)];
}

function toLonLat(x, y) {
  return [(x - Math.floor(x) - 0.5) * 360, (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90];
}

const usable = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

/**
 * An ArcGIS geometry as { kind: 'point' | 'line' | 'area', parts: [[[x, y], …], …], box }, in world
 * units. Null when there is nothing that can be placed on a map.
 */
function toShape(geometry) {
  if (!geometry) return null;
  let kind = 'point';
  let parts = [];
  if (geometry.paths) {
    kind = 'line';
    parts = geometry.paths;
  } else if (geometry.rings) {
    kind = 'area';
    parts = geometry.rings;
  } else if (geometry.points) {
    parts = geometry.points.map((p) => [p]);
  } else {
    parts = [[[geometry.x, geometry.y]]];
  }
  const least = { point: 1, line: 2, area: 3 }[kind];
  parts = parts.map((part) => part.filter(usable).map(([lon, lat]) => toWorld(lon, lat)))
    .filter((part) => part.length >= least);
  if (!parts.length) return null;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    for (const [x, y] of part) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
  }
  return { kind, parts, box };
}

/** What the map shows: centre in world units, and how many pixels the whole world is wide. */
function makeView([lon, lat], zoom, tile, width, height) {
  const [x, y] = toWorld(lon, lat);
  return { x, y, scale: tile * 2 ** zoom, width, height };
}

/** Which copy of the world to draw a shape on, so it does not vanish at the date line. */
function worldShift(view, box) {
  return Math.round(view.x - (box[0] + box[2]) / 2);
}

function toScreen(view, [x, y], shift = 0) {
  return [(x + shift - view.x) * view.scale + view.width / 2, (y - view.y) * view.scale + view.height / 2];
}

function screenToLonLat(view, px, py) {
  return toLonLat(view.x + (px - view.width / 2) / view.scale, view.y + (py - view.height / 2) / view.scale);
}

function inView(view, box, margin = 0) {
  const shift = worldShift(view, box);
  const [left, top] = toScreen(view, [box[0], box[1]], shift);
  const [right, bottom] = toScreen(view, [box[2], box[3]], shift);
  return right >= -margin && bottom >= -margin && left <= view.width + margin && top <= view.height + margin;
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whether a click at (px, py) is on the shape. `reach` is how far off it may be, in pixels. */
function hits(view, shape, px, py, reach) {
  if (!inView(view, shape.box, reach)) return false;
  const shift = worldShift(view, shape.box);
  let inside = false;
  for (const part of shape.parts) {
    const points = part.map((p) => toScreen(view, p, shift));
    if (shape.kind === 'point') {
      if (Math.hypot(points[0][0] - px, points[0][1] - py) <= reach) return true;
      continue;
    }
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (distanceToSegment(px, py, a, b) <= reach) return true;
      // Counting crossings over every ring together leaves the holes out.
      if (shape.kind === 'area' && (a[1] > py) !== (b[1] > py)
        && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/** Distance in km and compass direction from one [lon, lat] to another. */
function wayTo([lon1, lat1], [lon2, lat2]) {
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  const bearing = Math.atan2(Math.sin(dLon) * Math.cos(rad(lat2)),
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon));
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return {
    km: 2 * RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a))),
    direction: names[(Math.round((bearing * 4) / Math.PI) + 8) % 8],
  };
}
return { toWorld, toLonLat, toShape, makeView, worldShift, toScreen, screenToLonLat, inView, hits, wayTo };
})();

// src/style.js
const $style = (() => {
// How a feature looks: from an imported FeatureLink config when it has one, otherwise from the
// layer's own ArcGIS symbols.
//
//   { shape, size, color, line, lineWidth, dash, image }
//
// `color` fills points and areas, `line` is the stroke. `image` is { src, width, height, dx, dy, angle }.
const { isTokenTrustedHost } = $lib_arcgisUrl;

const FALLBACK = '#3b82f6';
const PX_PER_PT = 4 / 3; // ArcGIS sizes are in points
const SHAPES = {
  esriSMSSquare: 'square', esriSMSDiamond: 'diamond', esriSMSTriangle: 'triangle', esriSMSCross: 'cross', esriSMSX: 'x',
};
const DASHES = { esriSLSDash: [8, 5], esriSLSDashDot: [8, 4, 2, 4], esriSLSDashDotDot: [8, 4, 2, 4, 2, 4], esriSLSDot: [2, 4] };
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'];

function cssColor(c) {
  if (!Array.isArray(c) || c.length < 3 || !c.every(Number.isFinite)) return null;
  const [r, g, b] = c.map((n) => Math.max(0, Math.min(255, Math.round(n))));
  return `rgba(${r},${g},${b},${c.length > 3 ? Math.max(0, Math.min(255, c[3])) / 255 : 1})`;
}

/** Pictures only come from inside the layer, from ArcGIS, or from the layer's own server. */
function safeImageUrl(url, layerUrl) {
  try {
    return new URL(url).protocol === 'https:' && isTokenTrustedHost(url, layerUrl) ? url : null;
  } catch { return null; }
}

function picture(symbol, layerUrl) {
  if (symbol?.type !== 'esriPMS') return null;
  const src = symbol.imageData && IMAGE_TYPES.includes(symbol.contentType)
    ? `data:${symbol.contentType};base64,${symbol.imageData}` : safeImageUrl(symbol.url, layerUrl);
  if (!src) return null;
  const size = (n) => Math.max(4, Math.min(96, (Number(n) || 18) * PX_PER_PT));
  return {
    src,
    width: size(symbol.width),
    height: size(symbol.height),
    dx: (Number(symbol.xoffset) || 0) * PX_PER_PT,
    dy: -(Number(symbol.yoffset) || 0) * PX_PER_PT,
    angle: Number(symbol.angle) || 0,
  };
}

/** The ArcGIS symbol a layer's renderer gives a feature. */
function symbolFor(renderer, attributes) {
  if (renderer?.type === 'uniqueValue') {
    const value = [renderer.field1, renderer.field2, renderer.field3].filter(Boolean)
      .map((f) => attributes[f] ?? '<Null>').join(renderer.fieldDelimiter || ',');
    return renderer.uniqueValueInfos?.find((info) => String(info.value) === value)?.symbol ?? renderer.defaultSymbol;
  }
  if (renderer?.type === 'classBreaks') {
    let value = attributes[renderer.field];
    if (renderer.normalizationType === 'esriNormalizeByField') value /= attributes[renderer.normalizationField];
    const hit = Number.isFinite(value) && value >= (renderer.minValue ?? -Infinity)
      && renderer.classBreakInfos?.find((info) => value <= info.classMaxValue);
    return hit ? hit.symbol : renderer.defaultSymbol;
  }
  return renderer?.symbol;
}

function fromSymbol(symbol, layerUrl) {
  const image = picture(symbol, layerUrl);
  const own = cssColor(symbol?.color);
  const edge = symbol?.type === 'esriSLS' ? symbol : symbol?.outline;
  const hollow = symbol?.type === 'esriSFS' && symbol.style === 'esriSFSNull';
  const noEdge = edge?.style === 'esriSLSNull';
  return {
    shape: SHAPES[symbol?.style] ?? 'circle',
    size: Math.max(5, Math.min(64, (Number(symbol?.size) || 9) * PX_PER_PT)),
    color: hollow ? 'transparent' : own ?? FALLBACK,
    line: noEdge ? 'transparent' : cssColor(edge?.color) ?? (symbol?.type === 'esriSMS' ? '#ffffff' : own ?? FALLBACK),
    lineWidth: Math.max(1, Math.min(20, (Number(edge?.width) || 1) * PX_PER_PT)),
    dash: DASHES[edge?.style] ?? [],
    image,
  };
}

// The configurator writes some of these as words, other FeatureLink clients as symbols.
const TESTS = {
  '=': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  contains: (a, b) => a.includes(b),
  startswith: (a, b) => a.startsWith(b),
  isempty: (a) => a === '',
  isnotempty: (a) => a !== '',
  '>': (a, b) => Number(a) > Number(b),
  '<': (a, b) => Number(a) < Number(b),
  '>=': (a, b) => Number(a) >= Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
};
const testFor = (name) => TESTS[String(name).replace(/\s+/g, '').toLowerCase().replace('≠', '!=')];

/** The part of a config's `sym` that applies to a feature: { c, sh, m, up, … }. */
function configEntry(sym, attributes) {
  const text = (field) => String(attributes[field] ?? '');
  const byValue = (list) => list?.find((e) => String(e?.v) === text(sym.f));
  const byRule = () => (sym.rules ?? sym.r)?.find((rule) => rule
    && !(/^[<>]/.test(rule.o) && text(rule.f).trim() === '') && testFor(rule.o)?.(text(rule.f), String(rule.v ?? '')));
  switch (sym.t) {
    case 'uv': return byValue(sym.uv) ?? {};
    case 'rb': return byRule() ?? { c: sym.dc };
    case 'adv': return byValue(sym.vs) ?? byRule() ?? {};
    case 'cb': {
      const value = text(sym.f).trim() === '' ? NaN : Number(text(sym.f));
      const last = (sym.cb?.length ?? 0) - 1;
      return sym.cb?.find((b, i) => value >= b.mn && (i === last ? value <= b.mx : value < b.mx)) ?? {};
    }
    default: return {};
  }
}

const hex = (value) => (/^#[0-9a-f]{3,8}$/i.test(value) ? value : null);

/** @param icons  Map from an icon path ("uid/group/file.png") to a data: address, from imported packages. */
function featureStyle({ url, renderer, config }, attributes, icons = new Map()) {
  const base = fromSymbol(symbolFor(config?.rendererOverride ?? renderer, attributes), url);
  const sym = config?.sym;
  if (!sym) return base;
  const entry = configEntry(sym, attributes);
  const color = hex(entry.c) ?? hex(sym.c) ?? '#3388ff';
  const wantsIcon = sym.t === 'ic' || entry.m === 'icon';
  let image = null;
  if (wantsIcon) {
    const from = sym.t === 'ic' ? sym : entry;
    const size = Math.max(12, Math.min(96, Number(sym.sz) || 28));
    const src = icons.get(from.up) ?? safeImageUrl(from.up, url);
    // An icon that never reached this browser: the layer's own picture is the next best thing.
    image = src ? { src, width: size, height: size, dx: 0, dy: 0, angle: 0 } : base.image;
  }
  return {
    shape: entry.sh ?? sym.sh ?? 'circle',
    size: Math.max(5, Math.min(64, Number(sym.sz) || 12)),
    color,
    line: hex(sym.oc) ?? '#ffffff',
    lineWidth: 1.5,
    dash: [],
    image,
    opacity: Math.max(0, Math.min(1, Number(sym.op ?? 1))),
    strokeIsColor: true, // a config has one colour, so lines and area edges use it too
  };
}
return { safeImageUrl, symbolFor, configEntry, featureStyle };
})();

// src/arcgis.js
const $arcgis = (() => {
// Reads one ArcGIS feature layer. Searching, creating layers and the request rules (token only to
// the signed-in portal, errors inside a 200 answer, time-outs) are CloudTAK's.
const { arcgisJson } = $lib_arcgisHttp;
const { canonicalizeLayerUrl, isPlainHttp } = $lib_arcgisUrl;
const { getPortalUrl } = $auth;
const { MAX_FEATURES } = $config;

function editing(info) {
  const can = String(info.capabilities ?? '').toLowerCase().split(',').map((s) => s.trim());
  const any = can.includes('editing') && !['create', 'update', 'delete'].some((c) => can.includes(c));
  return {
    create: any || can.includes('create'),
    update: any || can.includes('update'),
    remove: any || can.includes('delete'),
    move: info.allowGeometryUpdates !== false,
  };
}

/**
 * The one form of a layer's address used everywhere here. Throws a readable error for anything else.
 * CloudTAK also takes http://, which it reads through its own server; a browser blocks that in WebTAK.
 */
function layerAddress(address) {
  const { url } = canonicalizeLayerUrl(address);
  if (isPlainHttp(url)) throw new Error('WebTAK can only use layers with an https:// address.');
  return url;
}

/** Downloads a layer's description and its features in WGS84, page by page, up to `max`. */
async function readLayer(url, { token = null, signal, max = MAX_FEATURES } = {}) {
  const ask = (address, params) => arcgisJson(address, {
    params: { f: 'json', ...params }, token, portalUrl: getPortalUrl(), signal,
  });
  const info = await ask(url, {});
  if (!info.geometryType) throw new Error('That address is a table or a group, not a map layer.');
  const idField = info.objectIdField ?? info.fields?.find((f) => f.type === 'esriFieldTypeOID')?.name;
  const canPage = info.advancedQueryCapabilities?.supportsPagination === true && Boolean(idField);

  const features = [];
  let more = true;
  while (more && features.length < max) {
    const page = await ask(`${url}/query`, {
      where: '1=1',
      outFields: '*',
      outSR: '4326',
      returnGeometry: 'true',
      ...(canPage && {
        orderByFields: idField,
        resultOffset: String(features.length),
        resultRecordCount: String(Math.min(info.maxRecordCount || 1000, max - features.length)),
      }),
    });
    const sr = page.spatialReference;
    if (sr && (sr.latestWkid ?? sr.wkid) !== 4326) {
      throw new Error('This server ignored the requested coordinates, so its features would land in the wrong place.');
    }
    const got = page.features ?? [];
    for (const feature of got) features.push(feature);
    more = page.exceededTransferLimit === true;
    if (!canPage || got.length === 0) break;
  }
  return {
    name: info.name || 'Layer',
    geometryType: info.geometryType,
    idField,
    fields: info.fields ?? [],
    displayField: info.displayField || idField,
    renderer: info.drawingInfo?.renderer ?? null,
    defaults: info.templates?.[0]?.prototype?.attributes ?? {},
    can: editing(info),
    features: features.slice(0, max),
    truncated: more || features.length > max,
  };
}
return { layerAddress, readLayer };
})();

// src/edits.js
const $edits = (() => {
// Writes to a layer. Each call changes one feature and only the columns it names.
const { arcgisJson } = $lib_arcgisHttp;
const { getPortalUrl } = $auth;

const WHOLE = { esriFieldTypeSmallInteger: 32767, esriFieldTypeInteger: 2147483647, esriFieldTypeBigInteger: Number.MAX_SAFE_INTEGER };
const DECIMAL = ['esriFieldTypeSingle', 'esriFieldTypeDouble'];
const KNOWN = [...Object.keys(WHOLE), ...DECIMAL, 'esriFieldTypeString', 'esriFieldTypeDate'];

function editableFields(fields) {
  return fields.filter((f) => f.editable !== false && KNOWN.includes(f.type));
}

// FeatureLink's own layers repeat the place in two columns and keep the original TAK message.
const isFeatureLinkLayer = (fields) => fields.some((f) => f.name.toLowerCase() === 'tak_callsign');
const PLACE = { latitude: 1, longitude: 0 };

/** The columns worth showing in a form: the place is changed on the map, and the message is not for people. */
function formFields(fields) {
  const hidden = isFeatureLinkLayer(fields) ? [...Object.keys(PLACE), 'raw_cot_xml'] : [];
  return editableFields(fields).filter((f) => !hidden.includes(f.name.toLowerCase()));
}

/** The place columns that go with [lon, lat], so they never disagree with the point on the map. */
function placeColumns(fields, lonLat) {
  if (!lonLat || !isFeatureLinkLayer(fields)) return {};
  return Object.fromEntries(editableFields(fields).filter((f) => f.name.toLowerCase() in PLACE)
    .map((f) => [f.name, lonLat[PLACE[f.name.toLowerCase()]]]));
}

/** What an operator typed, as the value ArcGIS wants. Throws a readable error. */
function parseValue(field, text) {
  const name = field.alias || field.name;
  if (text.trim() === '') {
    if (field.nullable === false) throw new Error(`${name} cannot be empty.`);
    return null;
  }
  const coded = field.domain?.codedValues?.find((c) => String(c.code) === text);
  if (coded) return coded.code;
  if (field.type === 'esriFieldTypeDate') {
    const time = new Date(text).getTime();
    if (Number.isNaN(time)) throw new Error(`${name} is not a date.`);
    return time;
  }
  if (field.type === 'esriFieldTypeString') {
    if (field.length && text.length > field.length) throw new Error(`${name} can hold ${field.length} characters.`);
    return text;
  }
  const number = Number(text);
  if (!Number.isFinite(number)) throw new Error(`${name} must be a number.`);
  const limit = WHOLE[field.type];
  if (limit && (!Number.isInteger(number) || Math.abs(number) > limit)) throw new Error(`${name} must be a whole number.`);
  const [low, high] = field.domain?.range ?? [-Infinity, Infinity];
  if (number < low || number > high) throw new Error(`${name} must be from ${low} to ${high}.`);
  return number;
}

async function applyEdits(url, token, edit, resultKey) {
  const answer = await arcgisJson(`${url}/applyEdits`, {
    method: 'POST', form: { f: 'json', ...edit }, token, portalUrl: getPortalUrl(),
  });
  const result = answer[resultKey]?.[0];
  if (result?.success !== true) {
    throw new Error(`ArcGIS did not save it: ${result?.error?.description ?? 'no reason given'}`);
  }
  return result.objectId ?? null;
}

const point = ([x, y]) => ({ x, y, spatialReference: { wkid: 4326 } });

function addPoint(url, token, lonLat, attributes) {
  return applyEdits(url, token, { adds: JSON.stringify([{ geometry: point(lonLat), attributes }]) }, 'addResults');
}

function updateFeature(url, token, idField, id, attributes, lonLat = null) {
  const feature = { attributes: { ...attributes, [idField]: id }, ...(lonLat && { geometry: point(lonLat) }) };
  return applyEdits(url, token, { updates: JSON.stringify([feature]) }, 'updateResults');
}

function deleteFeature(url, token, id) {
  return applyEdits(url, token, { deletes: String(id) }, 'deleteResults');
}

/**
 * A TAK item as a layer's columns. Uses the FeatureLink column names the other clients write, and
 * leaves out every column this layer does not have. A layer with none of them gets the name only.
 */
function takAttributes(item, layer, sentBy) {
  const now = Date.now();
  const all = {
    uid: item.uid, source_system: 'WebTAK', cot_type: item.type, tak_callsign: item.callsign, tak_icon: item.icon,
    tak_remarks: item.remarks, group_name: item.team, group_role: item.role, latitude: item.lat, longitude: item.lon,
    hae: item.hae, ce: item.ce, le: item.le, time: item.time, start_time: item.start, stale_time: item.stale,
    sent_tofl_time: now, sent_by_user: sentBy, how: item.how, sync_status: 'synced', last_synced: now, raw_cot_xml: item.xml,
  };
  const out = {};
  for (const field of editableFields(layer.fields)) {
    let value = all[field.name.toLowerCase()];
    if (value === undefined || value === null || value === '') continue;
    if (field.type === 'esriFieldTypeString') {
      value = String(value);
      if (field.length && value.length > field.length) {
        if (field.name.toLowerCase() === 'raw_cot_xml') continue; // half a document is no use to anyone
        value = value.slice(0, field.length);
      }
    } else if (!Number.isFinite(value)) continue;
    out[field.name] = value;
  }
  if (!Object.keys(out).length) {
    const title = editableFields(layer.fields).find((f) => f.name === layer.displayField && f.type === 'esriFieldTypeString');
    if (title) out[title.name] = item.callsign.slice(0, title.length || 255);
  }
  return out;
}
return { editableFields, formFields, placeColumns, parseValue, addPoint, updateFeature, deleteFeature, takAttributes };
})();

// src/tak.js
const $tak = (() => {
// TAK items as TAK Server has them. WebTAK does not say how a plugin can read its map items, but TAK
// Server's own web API does, and a page inside WebTAK is already signed in to it. TAK Server only
// answers with items from the channels this user may see.
// Source: CotApi.java (GET /Marti/api/cot/sa) in the public TAK Server repository.
const number = (text) => { const n = Number(text); return text !== null && text !== '' && Number.isFinite(n) ? n : null; };
const UNKNOWN = 9999999; // CoT's way of saying "not known"

function readEvent(event) {
  const point = event.querySelector('point');
  const [lat, lon] = [number(point?.getAttribute('lat') ?? null), number(point?.getAttribute('lon') ?? null)];
  const uid = event.getAttribute('uid');
  if (!uid || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const known = (name) => { const n = number(point.getAttribute(name)); return n === null || n >= UNKNOWN ? null : n; };
  const time = (name) => { const t = Date.parse(event.getAttribute(name)); return Number.isNaN(t) ? null : t; };
  const detail = (selector, name) => event.querySelector(`detail > ${selector}`)?.getAttribute(name) ?? '';
  return {
    uid, lat, lon,
    type: event.getAttribute('type') ?? '',
    how: event.getAttribute('how') ?? '',
    callsign: detail('contact', 'callsign') || uid,
    icon: detail('usericon', 'iconsetpath'),
    team: detail('__group', 'name'),
    role: detail('__group', 'role'),
    remarks: event.querySelector('detail > remarks')?.textContent ?? '',
    hae: known('hae'), ce: known('ce'), le: known('le'),
    time: time('time'), start: time('start'), stale: time('stale'),
    xml: new XMLSerializer().serializeToString(event),
  };
}

/** Items heard in the last `minutes`, newest report of each, in `bounds` ([west, south, east, north]). */
async function recentItems(minutes, bounds = null) {
  const end = new Date();
  const params = new URLSearchParams({ start: new Date(end - minutes * 60000).toISOString(), end: end.toISOString() });
  if (bounds) ['left', 'bottom', 'right', 'top'].forEach((side, i) => params.set(side, String(bounds[i])));
  const response = await fetch(`/Marti/api/cot/sa?${params}`, { headers: { Accept: 'application/xml' }, signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return []; // TAK Server's answer when nothing matches
  if (!response.ok) throw new Error(`TAK Server did not give its items (HTTP ${response.status}).`);
  const doc = new DOMParser().parseFromString(await response.text(), 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.nodeName !== 'events') {
    throw new Error('TAK Server gave an answer that is not a list of items. Reload WebTAK and sign in again.');
  }
  const newest = new Map();
  for (const event of doc.querySelectorAll('event')) {
    const item = readEvent(event);
    // Chat, deletions and requests are events too, but they are not things on a map.
    if (!item || !/^[abu]-/.test(item.type)) continue;
    if ((newest.get(item.uid)?.time ?? -Infinity) <= (item.time ?? 0)) newest.set(item.uid, item);
  }
  return [...newest.values()].sort((a, b) => a.callsign.localeCompare(b.callsign));
}
return { readEvent, recentItems };
})();

// src/webtak.js
const $webtak = (() => {
// Everything this plugin asks of WebTAK's map.
//
// WebTAK does not publish calls for drawing on its map, and guessing at WebTAK calls once blanked the
// whole page (see the Video Viewer plugin). So nothing is added to WebTAK's map. FeatureLink lays its own
// see-through canvas over it, and only reads where the map is: WebTAK.map.getMapProperties() returns
// { center: [lon, lat], zoom, mapMode, … }, as seen in a real WebTAK 4.10 by the CrowdCAD plugin.
const { makeView } = $geo;

const MAPS = '.ol-viewport, .maplibregl-map, .mapboxgl-map, .leaflet-container';
const OWN = 'flw-overlay';

function pick(object, name) {
  if (object?.[name] !== undefined) return object[name];
  return typeof object?.get === 'function' ? object.get(name) : undefined;
}

function area(node) {
  const { width, height } = node.getBoundingClientRect();
  return width * height;
}

const largest = (nodes) => nodes.reduce((best, node) => (area(node) > (best ? area(best) : 0) ? node : best), null);

/** The element WebTAK draws its map in, and the node our canvas goes right after. Null without a map. */
function findMap(doc = document) {
  const known = largest([...doc.querySelectorAll(MAPS)]);
  if (known) return { element: known, after: known.querySelector('.ol-layers, .maplibregl-canvas-container, .mapboxgl-canvas-container') };
  const canvas = largest([...doc.querySelectorAll('canvas')].filter((c) => !c.classList.contains(OWN) && c.parentElement));
  return canvas && area(canvas) > 40000 ? { element: canvas.parentElement, after: canvas } : null;
}

/** @returns {{ view: object } | { problem: string }}  `tile` is 256, 512, or null to go by the kind of map. */
function readView(map, tile, root = window.WebTAK) {
  if (!map) return { problem: 'WebTAK\'s map was not found on this page.' };
  let props;
  try { props = root.map.getMapProperties(); } catch { return { problem: 'This WebTAK does not say where its map is.' }; }
  let center = pick(props, 'center');
  if (typeof center?.toArray === 'function') center = center.toArray();
  const zoom = Number(pick(props, 'zoom') ?? NaN);
  const [lon, lat] = Array.isArray(center) ? center.map(Number) : [];
  if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) || !Number.isFinite(zoom)) {
    return { problem: 'This WebTAK does not say where its map is.' };
  }
  // A layer in the wrong place is worse than no layer, so anything but a flat, north-up map is refused.
  if (/3d|globe|cesium|perspective/i.test(String(pick(props, 'mapMode') ?? ''))) {
    return { problem: 'Layers are hidden in 3D. Switch WebTAK to its 2D map.' };
  }
  if (['rotation', 'bearing', 'pitch', 'tilt'].some((name) => Math.abs(Number(pick(props, name)) || 0) > 1e-6)) {
    return { problem: 'Layers are hidden while the map is turned. Point it north up.' };
  }
  const { width, height } = map.element.getBoundingClientRect();
  if (!width || !height) return { problem: 'WebTAK\'s map is not on screen.' };
  const usual = map.element.matches('.maplibregl-map, .mapboxgl-map') ? 512 : 256;
  return { view: makeView([lon, lat], zoom, tile ?? usual, width, height) };
}

/** The signed-in user's name, for a first guess at a callsign. */
function webtakUser(root = window.WebTAK) {
  try {
    const user = root.user.getUser();
    const name = user.callsign || user.username || user.name;
    return typeof name === 'string' ? name.trim().slice(0, 100) : '';
  } catch { return ''; }
}

/** What to send when the map does not line up. The list holds names, never values, so it is safe to share. */
function describeWebTAK(root = window.WebTAK) {
  if (!root) return 'WebTAK was not found on this page.';
  const lines = [];
  const seen = new Set();
  const walk = (object, path, depth) => {
    if (seen.has(object)) return;
    seen.add(object);
    const names = new Set();
    for (let o = object; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      Object.getOwnPropertyNames(o).forEach((name) => names.add(name));
    }
    names.delete('constructor');
    for (const name of [...names].sort()) {
      let value;
      try { value = object[name]; } catch { continue; }
      if (typeof value === 'function') {
        lines.push(`${path}.${name}()`);
      } else if (value && typeof value === 'object' && !Array.isArray(value) && depth < 2) {
        lines.push(`${path}.${name}`);
        walk(value, `${path}.${name}`, depth + 1);
      }
    }
  };
  walk(root, 'WebTAK', 0);
  return lines.join('\n') || 'WebTAK offers nothing to plugins on this page.';
}
return { findMap, readView, webtakUser, describeWebTAK };
})();

// src/overlay.js
const $overlay = (() => {
// The see-through canvas over WebTAK's map. It redraws whenever the map or a layer changed, and lets
// every click through to WebTAK.
const { hits, inView, screenToLonLat, toScreen, toWorld, worldShift } = $geo;
const { findMap, readView } = $webtak;

const MAX_LABELS = 300;
const CLICK_REACH = 8;
const ORDER = ['area', 'line', 'point'];

function trace(ctx, view, shape) {
  const shift = worldShift(view, shape.box);
  ctx.beginPath();
  for (const part of shape.parts) {
    let last = null;
    part.forEach((p, i) => {
      const at = toScreen(view, p, shift);
      // Vertices closer than half a pixel cannot be seen, and detailed layers have thousands of them.
      if (last && i < part.length - 1 && Math.abs(at[0] - last[0]) + Math.abs(at[1] - last[1]) < 0.5) return;
      if (last) ctx.lineTo(at[0], at[1]); else ctx.moveTo(at[0], at[1]);
      last = at;
    });
    if (shape.kind === 'area') ctx.closePath();
  }
}

function drawMarker(ctx, [x, y], style, images) {
  const image = style.image && images.get(style.image.src);
  if (image) {
    const { width, height, dx, dy, angle } = style.image;
    ctx.save();
    ctx.translate(x + dx, y + dy);
    if (angle) ctx.rotate((angle * Math.PI) / 180);
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    ctx.restore();
    return;
  }
  // Thousands of features share a handful of looks, and copying a picture is much faster than drawing it.
  const sprite = spriteFor(style);
  ctx.drawImage(sprite, x - sprite.half, y - sprite.half, 2 * sprite.half, 2 * sprite.half);
}

const sprites = new Map();
function spriteFor(style) {
  const ratio = window.devicePixelRatio || 1;
  const key = [style.shape, style.size, style.color, style.line, style.lineWidth, ratio].join();
  let sprite = sprites.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.half = Math.ceil(style.size / 2 + style.lineWidth + 1);
    sprite.width = sprite.height = Math.ceil(2 * sprite.half * ratio);
    const ctx = sprite.getContext('2d');
    ctx.scale(sprite.width / (2 * sprite.half), sprite.height / (2 * sprite.half));
    drawSymbol(ctx, sprite.half, sprite.half, style);
    if (sprites.size > 500) sprites.clear();
    sprites.set(key, sprite);
  }
  return sprite;
}

function drawSymbol(ctx, x, y, style) {
  const r = style.size / 2;
  ctx.beginPath();
  if (style.shape === 'square') ctx.rect(x - r, y - r, 2 * r, 2 * r);
  else if (style.shape === 'diamond') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
  else if (style.shape === 'triangle') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
  else if (style.shape === 'cross') { ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); }
  else if (style.shape === 'x') { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); }
  else ctx.arc(x, y, r, 0, 2 * Math.PI);
  const open = style.shape === 'cross' || style.shape === 'x';
  if (!open) { ctx.fillStyle = style.color; ctx.fill(); }
  ctx.strokeStyle = open ? style.color : style.line;
  ctx.lineWidth = open ? 2 : style.lineWidth;
  ctx.stroke();
}

class Overlay {
  /** @param app  { visibleLayers(), revision, tile, selected, pending, track, onMapClick(hit, event) } */
  constructor(app) {
    this.app = app;
    this.images = new Map(); // src -> loaded image, or null while loading or broken
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'flw-overlay';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.view = null;
    this.problem = '';
    this.picking = null;
    this.onDown = (event) => { this.down = [event.clientX, event.clientY]; };
    this.onClick = (event) => this.click(event);
    this.onKey = (event) => { if (event.key === 'Escape' && this.picking) this.stopPicking(); };
    document.addEventListener('pointerdown', this.onDown, true);
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('keydown', this.onKey, true);
    this.frame = requestAnimationFrame(() => this.tick());
  }

  tick() {
    this.frame = requestAnimationFrame(() => this.tick());
    try { this.update(); } catch (error) {
      // One bad frame must not stop the loop or reach WebTAK, but it must not fill the console either.
      if (this.lastError !== String(error)) console.warn('[FeatureLink] could not draw:', error);
      this.lastError = String(error);
    }
  }

  update() {
    if (!this.map?.element.isConnected || (this.map.after && !this.map.after.isConnected)) {
      // Looking through the page costs time, so without a map it is done twice a second.
      if (Date.now() - (this.lookedAt ?? 0) < 500) return;
      this.lookedAt = Date.now();
      this.map = findMap();
    }
    const { view = null, problem = '' } = readView(this.map, this.app.tile);
    if (problem !== this.problem) { this.problem = problem; this.app.changed(); }
    const key = view ? [view.x, view.y, view.scale, view.width, view.height, devicePixelRatio, this.app.revision].join() : '';
    if (key === this.key && (!view || this.canvas.isConnected)) return;
    this.key = key;
    this.view = view;
    if (!view) { this.canvas.remove(); return; }
    if (!this.canvas.isConnected) {
      if (this.map.after) this.map.after.after(this.canvas); else this.map.element.append(this.canvas);
    }
    this.draw(view);
  }

  image(src) {
    if (this.images.has(src)) return;
    this.images.set(src, null);
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.onload = () => { this.images.set(src, image); this.app.revision++; };
    image.src = src;
  }

  draw(view) {
    const { canvas } = this;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(view.width * ratio);
    canvas.height = Math.round(view.height * ratio);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const layers = this.app.visibleLayers();
    const labels = [];
    for (const kind of ORDER) {
      for (const layer of layers) {
        for (const item of layer.data.items) {
          if (item.shape?.kind !== kind || !inView(view, item.shape.box, 60)) continue;
          ctx.globalAlpha = layer.opacity * (item.style.opacity ?? 1);
          this.drawItem(ctx, view, item);
          if (layer.labels && item.title && labels.length < MAX_LABELS) labels.push({ item, layer });
        }
      }
    }
    ctx.globalAlpha = 1;
    for (const { item, layer } of labels) this.drawLabel(ctx, view, item, layer);
    if (this.app.selected?.item.shape) this.highlight(ctx, view, this.app.selected.item);
    if (this.app.track.length > 1) this.drawTrack(ctx, view, this.app.track);
    if (this.app.pending) this.drawPending(ctx, view, this.app.pending);
  }

  drawItem(ctx, view, { shape, style }) {
    if (shape.kind === 'point') {
      if (style.image) this.image(style.image.src);
      const shift = worldShift(view, shape.box);
      for (const part of shape.parts) drawMarker(ctx, toScreen(view, part[0], shift), style, this.images);
      return;
    }
    trace(ctx, view, shape);
    if (shape.kind === 'area') {
      ctx.fillStyle = style.color;
      const before = ctx.globalAlpha;
      if (style.strokeIsColor) ctx.globalAlpha = before * 0.35;
      ctx.fill('evenodd');
      ctx.globalAlpha = before;
    }
    ctx.strokeStyle = style.strokeIsColor ? style.color : style.line;
    ctx.lineWidth = style.strokeIsColor ? 3 : style.lineWidth;
    ctx.setLineDash(style.dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  anchor(view, { shape, style }) {
    if (shape.kind === 'point') {
      const [x, y] = toScreen(view, shape.parts[0][0], worldShift(view, shape.box));
      return [x, y + (style.image ? style.image.height : style.size) / 2 + 3];
    }
    return toScreen(view, [(shape.box[0] + shape.box[2]) / 2, (shape.box[1] + shape.box[3]) / 2], worldShift(view, shape.box));
  }

  drawLabel(ctx, view, item, layer) {
    const [x, y] = this.anchor(view, item);
    const look = layer.config?.lbl ?? {};
    const size = Math.max(9, Math.min(28, Number(look.sz) || 12));
    ctx.font = `${look.i ? 'italic ' : ''}${look.b ? 'bold ' : ''}${size}px 'Segoe UI', system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,.8)';
    ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(look.c) ? look.c : '#ffffff';
    const text = item.title.length > 40 ? `${item.title.slice(0, 39)}…` : item.title;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }

  highlight(ctx, view, item) {
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 3;
    if (item.shape.kind !== 'point') { trace(ctx, view, item.shape); ctx.stroke(); return; }
    const r = (item.style.image ? Math.max(item.style.image.width, item.style.image.height) : item.style.size) / 2 + 5;
    for (const part of item.shape.parts) {
      const [x, y] = toScreen(view, part[0], worldShift(view, item.shape.box));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }

  drawTrack(ctx, view, track) {
    const points = track.map(([lon, lat]) => toWorld(lon, lat));
    const xs = points.map((p) => p[0]);
    trace(ctx, view, { kind: 'line', parts: [points], box: [Math.min(...xs), 0, Math.max(...xs), 1] });
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawPending(ctx, view, [lon, lat]) {
    const [wx, wy] = toWorld(lon, lat);
    const [x, y] = toScreen(view, [wx, wy], worldShift(view, [wx, wy, wx, wy]));
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffb300';
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, 2 * Math.PI);
    ctx.moveTo(x - 17, y); ctx.lineTo(x + 17, y);
    ctx.moveTo(x, y - 17); ctx.lineTo(x, y + 17);
    ctx.stroke();
  }

  /** The next click on the map answers with [lon, lat]. Escape, or picking again, answers null. */
  pick() {
    this.stopPicking();
    if (!this.view) return Promise.resolve(null);
    document.body.classList.add('flw-picking');
    return new Promise((resolve) => { this.picking = resolve; });
  }

  stopPicking(answer = null) {
    const done = this.picking;
    this.picking = null;
    document.body.classList.remove('flw-picking');
    done?.(answer);
  }

  click(event) {
    if (!this.view || !this.map.element.contains(event.target)) return;
    // The end of a drag is a click too.
    if (this.down && Math.hypot(event.clientX - this.down[0], event.clientY - this.down[1]) > 5) return;
    const box = this.map.element.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    if (this.picking) { this.stopPicking(screenToLonLat(this.view, x, y)); return; }
    this.app.onMapClick(this.itemAt(x, y), event);
  }

  /** The topmost feature at a place on the map: points win over lines, lines over areas. */
  itemAt(x, y) {
    for (const kind of [...ORDER].reverse()) {
      for (const layer of [...this.app.visibleLayers()].reverse()) {
        for (let i = layer.data.items.length - 1; i >= 0; i--) {
          const item = layer.data.items[i];
          if (item.shape?.kind !== kind) continue;
          const size = item.style.image ? Math.max(item.style.image.width, item.style.image.height) : item.style.size;
          if (hits(this.view, item.shape, x, y, kind === 'point' ? Math.max(CLICK_REACH, size / 2 + 2) : CLICK_REACH)) {
            return { layer, item };
          }
        }
      }
    }
    return null;
  }

  /** [lon, lat] of the map's centre, or null. */
  center() {
    return this.view && screenToLonLat(this.view, this.view.width / 2, this.view.height / 2);
  }

  /** [west, south, east, north] of what the map shows; null when that crosses the date line. */
  bounds() {
    if (!this.view) return null;
    const [west, north] = screenToLonLat(this.view, 0, 0);
    const [east, south] = screenToLonLat(this.view, this.view.width, this.view.height);
    if (this.view.width >= this.view.scale || west > east) return null;
    return [west, south, east, north];
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.stopPicking();
    document.removeEventListener('pointerdown', this.onDown, true);
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('keydown', this.onKey, true);
    this.canvas.remove();
  }
}
return { Overlay };
})();

// src/app.js
const $app = (() => {
// The layers and what can be done with them. Lives as long as the page: closing the panel leaves the
// layers on the map.
const { ArcGISError, arcgisJson, describeError } = $lib_arcgisHttp;
const { fetchItemRenderer, fetchServiceLayers } = $lib_arcgisRest;
const { cotMappingOf, parseDisplayConfig } = $lib_displayConfig;
const { readPackageContents } = $lib_packageContents;
const { clampRecurrenceSeconds, freqToSeconds } = $lib_types;
const { layerAddress, readLayer } = $arcgis;
const { currentUser, getPortalUrl, getToken, signIn, signOut } = $auth;
const { DEFAULT_REFRESH_SECONDS, STORAGE_KEY } = $config;
const { addPoint, deleteFeature, placeColumns, takAttributes, updateFeature } = $edits;
const { toShape } = $geo;
const { featureStyle } = $style;

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const KEPT = ['url', 'name', 'visible', 'opacity', 'labels', 'refresh', 'itemId', 'config'];

/** A value the way an operator should read it. */
function formatValue(field, value) {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'esriFieldTypeDate' && Number.isFinite(value)) return new Date(value).toLocaleString();
  const coded = field.domain?.codedValues?.find((c) => c.code === value);
  return String(coded ? coded.name : value);
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

/** False when the browser refuses (private window, or no room left). */
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

class App {
  constructor() {
    this.listeners = new Set();
    this.revision = 0;    // goes up when the map must be redrawn
    this.selected = null; // { layer, item }
    this.pending = null;  // [lon, lat] of a place not saved yet
    this.track = [];      // own positions sent, [lon, lat]
    this.onMapClick = () => {};
    const saved = read(STORAGE_KEY, {});
    this.settings = { portalUrl: '', clientId: '', tile: null, positionLayer: '', callsign: '', ...saved.settings };
    this.icons = new Map(read(`${STORAGE_KEY}-icons`, []));
    this.layers = (Array.isArray(saved.layers) ? saved.layers : []).flatMap((raw) => {
      try { return [this.makeLayer(raw)]; } catch { return []; }
    });
  }

  get tile() { return this.settings.tile; }

  // ── telling the panel and the map ──

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed() {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }

  save() {
    const ok = write(STORAGE_KEY, {
      settings: this.settings,
      layers: this.layers.map((layer) => Object.fromEntries(KEPT.map((key) => [key, layer[key]]))),
    });
    if (!ok) console.warn('[FeatureLink] this browser did not let the layer list be saved.');
    this.changed();
  }

  set(settings) {
    Object.assign(this.settings, settings);
    this.save();
  }

  // ── signing in ──

  async signIn() {
    await signIn(this.settings);
    this.reloadAll();
  }

  /** Also takes what the account could see off the map. Public layers come straight back. */
  signOut() {
    signOut();
    this.selected = null;
    for (const layer of this.layers) layer.data = null;
    this.reloadAll();
  }

  // ── the layer list ──

  makeLayer(raw) {
    const url = layerAddress(raw.url);
    return {
      url,
      name: String(raw.name || 'Layer'),
      visible: raw.visible !== false,
      opacity: Number.isFinite(raw.opacity) ? Math.max(0.1, Math.min(1, raw.opacity)) : 1,
      labels: raw.labels ?? Boolean(raw.config?.lbl),
      refresh: clampRecurrenceSeconds(raw.refresh ?? DEFAULT_REFRESH_SECONDS),
      itemId: String(raw.itemId ?? ''),
      config: raw.config ? parseDisplayConfig(raw.config) : null,
      data: null,
      busy: false,
      error: '',
      triedAt: 0,
      loadedAt: 0,
    };
  }

  layerAt(url) {
    return this.layers.find((layer) => layer.url === url) ?? null;
  }

  visibleLayers() {
    return this.layers.filter((layer) => layer.visible && layer.data);
  }

  /** The map layers an address stands for: one, or every layer of a service. */
  async lookUp(address, itemId = '') {
    layerAddress(address); // throws a readable error
    const found = await fetchServiceLayers(address, await getToken());
    return found.map(({ url, name }) => ({ url, name, itemId }));
  }

  /** ArcGIS search: the signed-in user's own layers, or everything they may see. */
  async search(text, mine) {
    const user = currentUser();
    const query = [text.trim(), 'type:"Feature Service"', mine && user ? `owner:"${user.replace(/["\\]/g, '\\$&')}"` : '']
      .filter(Boolean).join(' AND ');
    const answer = await arcgisJson(`${getPortalUrl()}/sharing/rest/search`, {
      params: { q: query, num: '50', f: 'json', ...(!text.trim() && { sortField: 'modified', sortOrder: 'desc' }) },
      token: await getToken(),
      portalUrl: getPortalUrl(),
    });
    return (answer.results ?? []).filter((r) => r.url)
      .map(({ title, owner, access, url, id }) => ({ name: title || 'Unnamed', owner, access, url, itemId: id }));
  }

  async addLayer(raw) {
    const layer = this.makeLayer(raw);
    const existing = this.layerAt(layer.url);
    if (existing) {
      if (raw.config) {
        Object.assign(existing, { config: layer.config, labels: layer.labels });
        this.restyle(existing);
        this.save();
      }
      return existing;
    }
    this.layers.push(layer);
    this.save();
    await this.load(layer);
    return layer;
  }

  removeLayer(layer) {
    layer.request?.abort();
    this.layers = this.layers.filter((l) => l !== layer);
    if (this.selected?.layer === layer) this.selected = null;
    this.save();
  }

  change(layer, values) {
    Object.assign(layer, values);
    this.save();
  }

  // ── reading ──

  restyle(layer) {
    if (!layer.data) return;
    const { data } = layer;
    const source = { url: layer.url, renderer: data.renderer, config: layer.config };
    const names = [layer.config?.lbl?.f, ...(cotMappingOf(layer.config?.cm)?.callsignFields ?? []), 'tak_callsign', data.displayField];
    const fields = new Map(data.fields.map((f) => [f.name, f]));
    for (const item of data.items) {
      item.style = featureStyle(source, item.attributes, this.icons);
      const name = names.find((n) => n && ![undefined, null, ''].includes(item.attributes[n]));
      item.title = name ? formatValue(fields.get(name) ?? {}, item.attributes[name]) : '';
    }
  }

  async load(layer) {
    layer.request?.abort();
    const request = new AbortController();
    Object.assign(layer, { request, busy: true, triedAt: Date.now() });
    this.changed();
    try {
      const token = await getToken();
      const data = await readLayer(layer.url, { token, signal: request.signal });
      // Styling saved on the ArcGIS item is a separate document from the layer's own.
      const layerId = Number(layer.url.split('/').pop());
      data.renderer = (await fetchItemRenderer(layer.itemId, layerId, token)) ?? data.renderer;
      if (request.signal.aborted) return;
      data.items = data.features.map(({ attributes, geometry }) => ({ attributes: attributes ?? {}, shape: toShape(geometry) }));
      delete data.features;
      Object.assign(layer, { data, error: '', loadedAt: Date.now() });
      this.restyle(layer);
      if (this.selected?.layer === layer) {
        const id = this.selected.item.attributes[data.idField];
        const item = data.items.find((i) => i.attributes[data.idField] === id);
        this.selected = item ? { layer, item } : null;
      }
    } catch (error) {
      if (request.signal.aborted) return;
      const locked = error instanceof ArcGISError && error.kind === 'auth' && !currentUser();
      layer.error = locked ? 'This layer is private. Sign in to ArcGIS to see it.' : describeError(error);
    } finally {
      if (layer.request === request) {
        layer.busy = false;
        this.changed();
      }
    }
  }

  reloadAll() {
    this.changed();
    for (const layer of this.layers) this.load(layer);
  }

  /** Called every few seconds. Hidden layers and hidden tabs wait until someone looks. */
  refreshDue() {
    if (document.hidden) return;
    for (const layer of this.layers) {
      if (layer.visible && layer.refresh && !layer.busy && Date.now() - layer.triedAt >= layer.refresh * 1000) this.load(layer);
    }
  }

  // ── writing ──

  async writeTo(layer, action) {
    try {
      return await action(await getToken());
    } catch (error) {
      throw error instanceof ArcGISError ? new Error(describeError(error)) : error;
    }
  }

  async saveFeature(layer, item, changes, lonLat) {
    const { idField, fields } = layer.data;
    const attributes = { ...changes, ...placeColumns(fields, lonLat) };
    await this.writeTo(layer, (token) => (item
      ? updateFeature(layer.url, token, idField, item.attributes[idField], attributes, lonLat)
      : addPoint(layer.url, token, lonLat, { ...layer.data.defaults, ...attributes })));
    await this.load(layer);
  }

  async deleteFeature(layer, item) {
    await this.writeTo(layer, (token) => deleteFeature(layer.url, token, item.attributes[layer.data.idField]));
    if (this.selected?.item === item) this.selected = null;
    await this.load(layer);
  }

  /**
   * Puts a TAK item in a layer. An item already there (same `uid`) is updated, not added twice.
   * The caller reloads the layer after its last item.
   */
  async sendItem(layer, item) {
    const { idField, fields, items, can } = layer.data;
    const attributes = takAttributes(item, layer.data, currentUser() ?? '');
    const uidField = fields.find((f) => f.name.toLowerCase() === 'uid')?.name;
    const known = uidField && can.update && items.find((i) => i.attributes[uidField] === item.uid);
    await this.writeTo(layer, (token) => (known
      ? updateFeature(layer.url, token, idField, known.attributes[idField], attributes, [item.lon, item.lat])
      : addPoint(layer.url, token, [item.lon, item.lat], attributes)));
    return Boolean(known);
  }

  // ── configs and packages ──

  /**
   * Reads a config. Returns what to tell the operator, or a question for them:
   * { message } | { positionLayer } (would change where positions go) | { styleOnly } (names no layer).
   */
  async importText(text) {
    const config = parseDisplayConfig(text.trim());
    if (config) {
      if (!config.url) return { styleOnly: config };
      const url = layerAddress(config.url);
      const had = this.layerAt(url);
      const layer = await this.addLayer({
        url,
        config,
        name: config.layer?.name,
        visible: config.layer?.visible,
        opacity: config.layer?.opacity,
        refresh: config.freq ? freqToSeconds(config.freq.iv, config.freq.u) : undefined,
      });
      if (!config.layer?.name && layer.data && !had) this.change(layer, { name: layer.data.name });
      return { message: had ? `New styling for ${layer.name}.` : `Added ${layer.name}.` };
    }
    let other;
    try { other = JSON.parse(text); } catch { throw new Error('That is not a FeatureLink config.'); }
    if (other?.type === 'pli_endpoint') return { positionLayer: layerAddress(other.url) };
    if (other?.type === 'layer_config') {
      const layer = await this.addLayer({ url: other.url, name: other.name });
      return { message: `Added ${layer.name}.` };
    }
    throw new Error('That is not a FeatureLink config.');
  }

  /** A .featurelinkshare or .json file, or a FeatureLink data package (.zip) with layers and icons. */
  async importFile(file) {
    if (file.size > MAX_FILE_BYTES) throw new Error('That file is too big for a FeatureLink package.');
    const buffer = await file.arrayBuffer();
    const contents = await readPackageContents(buffer);
    if (!contents) return this.importText(new TextDecoder().decode(buffer));
    if (!contents.configs.length) throw new Error('That package holds no FeatureLink layers.');
    for (const set of contents.iconsets) {
      for (const icon of set.icons) this.icons.set(`${set.uid}/${set.group}/${icon.name}`, `data:image/png;base64,${icon.imageData}`);
    }
    const kept = write(`${STORAGE_KEY}-icons`, [...this.icons]);
    const failed = [...contents.problems];
    let added = 0;
    for (const config of contents.configs) {
      try {
        // Only layers: a package can come from anyone, so it never moves where positions are sent.
        if ((await this.importText(config)).message) added++;
      } catch (error) { failed.push(error.message); }
    }
    for (const layer of this.layers) this.restyle(layer);
    this.changed();
    return {
      message: `Added ${added} layer${added === 1 ? '' : 's'} from the package.`
        + `${failed.length ? ` Skipped: ${failed.join(' ')}` : ''}`
        + `${kept ? '' : ' The icons did not fit in this browser and last until you reload.'}`,
    };
  }

  applyStyle(layer, config) {
    this.addLayer({ url: layer.url, config });
  }

  /** The same file the other FeatureLink clients share. */
  shareText(layer) {
    return JSON.stringify({
      ...(layer.config ?? { v: 2 }),
      url: layer.url,
      layer: { name: layer.name, opacity: layer.opacity, visible: true },
      freq: layer.refresh ? { iv: layer.refresh, u: 's' } : undefined,
    }, null, 2);
  }
}
return { formatValue, App };
})();

// src/position.js
const $position = (() => {
// Sends the operator's own position to a layer every 30 seconds.
//
// WebTAK does not say how a plugin can read its own marker, so the position comes from the browser, or
// from a place the operator picks. A computer without GPS is often placed by its internet address, which
// can be a city off, so anything vaguer than MAX_ERROR_M is not sent.
const { deletePliFeatures, findPliObjectId, validatePliEndpoint } = $lib_arcgisRest;
const { describeError } = $lib_arcgisHttp;
const { currentUser, getToken } = $auth;
const { STORAGE_KEY } = $config;
const { addPoint, takAttributes, updateFeature } = $edits;
const { layerAddress, readLayer } = $arcgis;

const EVERY_MS = 30000;
const MAX_ERROR_M = 1000;
const MAX_TRACK = 500;

function deviceId() {
  const key = `${STORAGE_KEY}-device`;
  try {
    let id = localStorage.getItem(key);
    if (!id) localStorage.setItem(key, id = crypto.randomUUID().slice(0, 8));
    return id;
  } catch { return 'browser'; }
}

const ownUid = () => `webtak-self-${currentUser()}-${deviceId()}`;

function browserPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser cannot tell where it is.')); return; }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (coords.accuracy > MAX_ERROR_M) {
        reject(new Error(`This computer only knows its position to ${(coords.accuracy / 1000).toFixed(0)} km. `
          + 'Nothing was sent. Pick your place on the map instead.'));
        return;
      }
      resolve({ lon: coords.longitude, lat: coords.latitude, hae: coords.altitude, ce: coords.accuracy, how: 'm-g' });
    }, (error) => reject(new Error(error.code === error.PERMISSION_DENIED
      ? 'The browser may not share its position with WebTAK. Allow it for this site, or pick your place on the map.'
      : 'The browser could not find its position.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
}

class PositionSharing {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.place = null; // [lon, lat] picked by the operator; null means ask the browser
    this.error = '';
    this.sentAt = 0;
  }

  async start(place = null) {
    if (!this.app.settings.positionLayer) throw new Error('Choose a layer for positions first.');
    const url = layerAddress(this.app.settings.positionLayer);
    const token = await getToken();
    if (!token) throw new Error('Sign in to ArcGIS first.');
    const check = await validatePliEndpoint(url, token);
    if (!check.ok) throw new Error(`Positions cannot go to that layer: ${check.reason}.`);
    this.stop();
    Object.assign(this, { on: true, place, rowId: null, error: '', sentAt: 0, url });
    const layer = await readLayer(url, { token, max: 1 });
    this.layer = { fields: layer.fields, displayField: layer.displayField, idField: layer.idField };
    this.app.track = [];
    await this.tick();
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    this.app.changed();
  }

  /** Stops, then deletes what this browser sent to the chosen layer. Returns how many rows. */
  async remove() {
    this.stop();
    const url = layerAddress(this.app.settings.positionLayer);
    this.deleting = true;
    try {
      await this.sending?.catch(() => {}); // a send on its way would put the row back afterwards
      const token = await getToken();
      if (!token) throw new Error('Sign in to ArcGIS first.');
      const count = await deletePliFeatures(url, token, ownUid());
      this.rowId = null;
      this.app.track = [];
      const shown = this.app.layerAt(url);
      if (shown) this.app.load(shown);
      return count;
    } finally {
      this.deleting = false;
      this.app.changed();
    }
  }

  async tick() {
    const run = this.run = {}; // a later start() or stop() makes this one out of date
    try {
      this.sending = this.send();
      await this.sending;
      Object.assign(this, { error: '', sentAt: Date.now() });
    } catch (error) {
      this.error = describeError(error);
    }
    if (!this.on || this.run !== run) return;
    this.timer = setTimeout(() => this.tick(), EVERY_MS);
    this.app.changed();
  }

  async send() {
    const token = await getToken();
    if (!token) throw new Error('You are signed out of ArcGIS, so your position is not being sent.');
    const at = this.place ? { lon: this.place[0], lat: this.place[1], how: 'h-e' } : await browserPosition();
    const now = Date.now();
    const uid = ownUid();
    const attributes = takAttributes({
      ...at, uid, type: 'a-f-G-U-C', callsign: this.app.settings.callsign || currentUser(), time: now, start: now, stale: now + 4 * EVERY_MS,
    }, this.layer, currentUser());
    // The row from an earlier visit is used again, so one browser never leaves two of itself behind.
    if (this.rowId === null) {
      const found = await findPliObjectId(this.url, token, uid);
      this.rowId = found >= 0 ? found : null;
    }
    if (!this.on) return;
    if (this.rowId === null) {
      this.rowId = await addPoint(this.url, token, [at.lon, at.lat], attributes);
    } else {
      const { rowId } = this;
      this.rowId = null; // if this fails the row may be gone: look for it again next time
      await updateFeature(this.url, token, this.layer.idField, rowId, attributes, [at.lon, at.lat]);
      this.rowId = rowId;
    }
    this.app.track = [...this.app.track, [at.lon, at.lat]].slice(-MAX_TRACK);
  }
}
return { PositionSharing };
})();

// src/styles.js
const $styles = (() => {
const CSS = `
.flw { display: flex; flex-direction: column; gap: 10px; height: 100%; padding: 14px; overflow: auto;
  background: #111114; color: #e8ebf2; font: 13px/1.45 'Segoe UI', system-ui, sans-serif; text-align: left; }
.flw * { box-sizing: border-box; }
.flw [hidden] { display: none !important; }
.flw h3 { margin: 10px 0 0; font-size: 14px; font-weight: 600; color: inherit; }
.flw p { margin: 0; color: #aab3c5; }
.flw input:not([type=checkbox], [type=range]), .flw select, .flw textarea { width: 100%; min-width: 0; margin: 0; padding: 8px 10px;
  background: #0b0b0e; color: #e8ebf2; border: 1px solid #3a3a42; border-radius: 6px; font: inherit; color-scheme: dark; }
.flw input[type=range] { width: 100%; margin: 4px 0; }
.flw input[type=checkbox] { width: 16px; height: 16px; margin: 0; flex: none; }
.flw button { padding: 8px 12px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
.flw button.quiet { background: transparent; border: 1px solid #3a3a42; color: #cfd6e6; }
.flw button.danger { color: #ff9b9b; }
.flw button:disabled { opacity: .5; cursor: default; }
.flw :focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
.flw-account, .flw-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw-tabs { display: flex; border-bottom: 1px solid #2a2a30; }
.flw .flw-tab { flex: 1; padding: 8px 2px; background: none; border-radius: 0; color: #aab3c5; border-bottom: 2px solid transparent; }
.flw .flw-tab[aria-pressed=true] { color: #fff; border-color: #60a5fa; }
.flw-page { display: flex; flex-direction: column; gap: 10px; }
.flw-page > button { align-self: flex-start; }
.flw-status { color: #aab3c5; overflow-wrap: anywhere; }
.flw-status.error { color: #ff9b9b; }
.flw-notice { padding: 8px 10px; background: #3a2c07; color: #ffd98a; border-radius: 6px; }
.flw-notice a { color: inherit; }
.flw-status:empty, .flw-notice:empty { display: none; }
.flw-line { display: flex; gap: 8px; }
.flw-field { display: flex; flex-direction: column; gap: 4px; }
.flw-field label { color: #aab3c5; }
.flw-check { display: flex; align-items: center; gap: 8px; cursor: pointer; overflow-wrap: anywhere; }
.flw-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.flw-buttons:not(:has(> :not([hidden]))) { display: none; }
.flw [data-empty]:empty::after { content: attr(data-empty); color: #aab3c5; }
.flw-layer { display: flex; flex-direction: column; gap: 8px; padding: 10px 0; border-bottom: 1px solid #2a2a30; }
.flw-layer details > :not(summary) { margin-top: 8px; }
.flw summary { cursor: pointer; color: #cfd6e6; }
.flw-list { list-style: none; margin: 0; padding: 0; max-height: 40vh; overflow: auto; }
.flw-list li { padding: 6px 4px; border-bottom: 1px solid #242424; }
.flw-result { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw .flw-item { width: 100%; padding: 2px 0; background: none; color: inherit; text-align: left; border-radius: 0; }
.flw dl { display: grid; grid-template-columns: minmax(80px, auto) 1fr; gap: 4px 12px; margin: 10px 0; }
.flw dt { color: #aab3c5; }
.flw dd { margin: 0; overflow-wrap: anywhere; }
.flw form:not(.flw-line) { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
.flw-foot { margin-top: auto; }
.flw-foot:empty { display: none; }
.flw-overlay { position: absolute; left: 0; top: 0; pointer-events: none; }
body.flw-picking * { cursor: crosshair !important; }
.flw-card { position: fixed; left: 72px; top: 72px; z-index: 10000; width: min(320px, calc(100vw - 16px)); height: auto;
  max-height: min(460px, calc(100vh - 16px)); border: 1px solid #3a3a42; border-radius: 8px; box-shadow: 0 6px 24px rgba(0,0,0,.5); }
.flw-float { position: fixed; right: 16px; bottom: 16px; z-index: 9999; width: min(380px, calc(100vw - 32px));
  height: min(640px, calc(100vh - 32px)); border: 1px solid #3a3a42; border-radius: 8px; overflow: hidden; }
.flw-launch { position: fixed; right: 16px; bottom: 16px; z-index: 9998; padding: 10px 14px; border: 0;
  border-radius: 8px; background: #1d4ed8; color: #fff; font: 13px system-ui, sans-serif; cursor: pointer; }
`;

function addStyles() {
  if (document.getElementById('flw-styles')) return;
  const style = document.createElement('style');
  style.id = 'flw-styles';
  style.textContent = CSS;
  document.head.append(style);
}
return { addStyles };
})();

// src/update.js
const $update = (() => {
// Looks for a newer WebTAK version in the latest FeatureLink release on GitHub. One release holds every
// app, and its notes name each app's own version, such as `webtak 2.12.14`. The request holds nothing
// about the user. CloudTAK's twin is updateCheck.ts.
const REPO = 'jpat-12/TAK-PluginSuite-FeatureLink';

/** WebTAK's version in GitHub's answer, or null if it is not newer than `have`. */
function newerVersion(release, have) {
  const found = release.match(/`webtak (\d+\.\d+\.\d+)`/)?.[1];
  return found && found.localeCompare(have, 'en', { numeric: true }) > 0 ? found : null;
}

async function ask(installed) {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(15000) });
    const newer = response.ok ? newerVersion(await response.text(), installed) : null;
    return newer && { newer, installed, url: `https://github.com/${REPO}/releases/latest` };
  } catch {
    return null;
  }
}

let answer;
/** Asks once per page load. Null when up to date, offline or blocked. */
function checkForUpdate(installed) {
  answer ??= ask(installed);
  return answer;
}
return { newerVersion, checkForUpdate };
})();

// src/dom.js
const $dom = (() => {
// Layer data is written by other people, so it only ever goes in as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key.includes('-') || key === 'role' || key === 'for') node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

const button = (text, onclick, className = 'quiet') => el('button', { type: 'button', className, textContent: text, onclick });

function select(options, value, props = {}) {
  const node = el('select', props, ...options.map(([v, text]) => el('option', { value: String(v), textContent: text })));
  node.value = String(value);
  return node;
}

let fields = 0;
/** A label above its input. */
function labelled(text, input) {
  input.id ||= `flw-field-${++fields}`;
  return el('div', { className: 'flw-field' }, el('label', { for: input.id, textContent: text }), input);
}

/** Turns a button off while it works, and gives its error to `say`. */
async function run(node, say, action) {
  node.disabled = true;
  try { return await action(); } catch (error) {
    console.warn('[FeatureLink]', error);
    say(error.message, true);
    return undefined;
  } finally { node.disabled = false; }
}

/** A button that has to be pressed twice, for steps that cannot be taken back. */
function confirmButton(text, question, action) {
  const node = button(text, async () => {
    if (node.dataset.asked) { delete node.dataset.asked; node.textContent = text; await action(node); return; }
    node.dataset.asked = '1';
    node.textContent = question;
    setTimeout(() => { delete node.dataset.asked; node.textContent = text; }, 5000);
  });
  node.classList.add('danger');
  return node;
}
return { el, button, select, labelled, run, confirmButton };
})();

// src/card.js
const $card = (() => {
// The box that opens over the map for one feature: its details, and the form to change or add one.
const { formatValue } = $app;
const { button, confirmButton, el, labelled, run, select } = $dom;
const { formFields, parseValue } = $edits;

const pad = (n) => String(n).padStart(2, '0');
function forDateInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function inputFor(field, value) {
  const coded = field.domain?.codedValues;
  if (coded) return select([['', '(empty)'], ...coded.map((c) => [c.code, c.name])], value ?? '');
  if (field.type === 'esriFieldTypeDate') return el('input', { type: 'datetime-local', value: Number.isFinite(value) ? forDateInput(value) : '' });
  if (field.type === 'esriFieldTypeString' && (field.length > 255 || String(value ?? '').includes('\n'))) {
    return el('textarea', { rows: 3, value: value ?? '' });
  }
  return el('input', { type: 'text', value: value ?? '', inputMode: field.type === 'esriFieldTypeString' ? 'text' : 'decimal' });
}

class Card {
  constructor(app, overlay) {
    Object.assign(this, { app, overlay });
    this.status = el('div', { className: 'flw-status', role: 'status' });
    this.body = el('div');
    this.box = el('div', { className: 'flw flw-card', role: 'dialog', 'aria-label': 'FeatureLink feature' }, this.status, this.body);
    this.box.addEventListener('keydown', (event) => { if (event.key === 'Escape') this.close(); });
    // A layer that is hidden, removed or signed out of takes its open feature with it.
    this.stopListening = app.onChange(() => {
      const { layer } = this;
      if (layer && !(app.layers.includes(layer) && layer.visible && (layer.data || layer.busy))) this.close();
    });
  }

  say(text, isError = false) {
    this.status.textContent = text;
    this.status.classList.toggle('error', isError);
  }

  open(layer, item, at = null) {
    this.overlay.stopPicking();
    Object.assign(this, { layer, item });
    this.app.selected = { layer, item };
    this.app.pending = null;
    this.say('');
    if (!this.box.isConnected) document.body.append(this.box);
    this.showDetails();
    if (at) this.keepOnScreen(at[0] + 16, at[1] + 16);
    this.app.changed();
  }

  /** The box grows when its form opens, so its place is checked again each time. */
  keepOnScreen(left = this.box.offsetLeft, top = this.box.offsetTop) {
    const { width, height } = this.box.getBoundingClientRect();
    const fit = (wanted, size, room) => `${Math.max(8, Math.min(room - size - 8, wanted))}px`;
    this.box.style.left = fit(left, width, innerWidth);
    this.box.style.top = fit(top, height, innerHeight);
  }

  /** The form for a new point at [lon, lat]. */
  openNew(layer, lonLat) {
    Object.assign(this, { layer, item: null });
    this.app.selected = null;
    this.app.pending = lonLat;
    this.say('');
    if (!this.box.isConnected) document.body.append(this.box);
    this.showForm();
    this.app.changed();
  }

  close() {
    if (!this.layer) return;
    this.overlay.stopPicking();
    this.box.remove();
    Object.assign(this, { layer: null, item: null });
    Object.assign(this.app, { selected: null, pending: null });
    this.app.changed();
  }

  head(title) {
    const close = button('×', () => this.close());
    close.setAttribute('aria-label', 'Close');
    return el('div', { className: 'flw-head' },
      el('div', {}, el('strong', { textContent: title }), el('div', { className: 'flw-status', textContent: this.layer.name })), close);
  }

  rows() {
    const { fields } = this.layer.data;
    const { attributes } = this.item;
    const chosen = this.layer.config?.popup?.flds?.filter((f) => typeof f === 'string' || Array.isArray(f));
    const list = chosen?.length
      ? chosen.map((f) => (Array.isArray(f) ? f : [f, null])).map(([name, alias]) => {
        const field = fields.find((x) => x.name === name) ?? { name };
        return { field, name: String(alias || field.alias || name) };
      })
      : fields.map((field) => ({ field, name: field.alias || field.name }));
    return list.flatMap(({ field, name }) => {
      const text = formatValue(field, attributes[field.name]);
      return text ? [el('dt', { textContent: name }), el('dd', { textContent: text })] : [];
    });
  }

  showDetails() {
    const { layer, item } = this;
    const { can } = layer.data;
    const titleField = layer.config?.popup?.t;
    const title = (titleField && String(item.attributes[titleField] ?? '')) || item.title || 'Unnamed';
    this.body.replaceChildren(this.head(title), el('dl', {}, ...this.rows()), el('div', { className: 'flw-buttons' },
      can.update ? button('Edit', () => { this.say(''); this.showForm(); }) : null,
      can.remove ? confirmButton('Delete', 'Delete for everyone?', (node) => run(node, (...a) => this.say(...a), async () => {
        this.say('Deleting…');
        await this.app.deleteFeature(layer, item);
        this.close();
      })) : null));
  }

  showForm() {
    const { layer, item } = this;
    const { data } = layer;
    const isPoint = data.geometryType === 'esriGeometryPoint';
    const before = item?.attributes ?? data.defaults;
    const inputs = formFields(data.fields).map((field) => ({ field, input: inputFor(field, before[field.name]) }));
    const starting = inputs.map(({ input }) => input.value);
    const save = el('button', { type: 'submit', textContent: item ? 'Save' : 'Add' });
    const move = button(item ? 'Move on map' : 'Change place', async () => {
      this.say('Click the new place on the map. Esc cancels.');
      const place = await this.overlay.pick();
      if (this.layer !== layer) return;
      if (place) { this.app.pending = place; this.app.changed(); }
      this.say(place ? 'The orange ring is the new place. It is not saved yet.' : '');
    });
    const form = el('form', {
      noValidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        run(save, (...a) => this.say(...a), async () => {
          const attributes = {};
          inputs.forEach(({ field, input }, i) => {
            // Only what was changed, so two people editing one feature do not undo each other.
            if (input.value !== starting[i]) attributes[field.name] = parseValue(field, input.value);
          });
          if (item && !Object.keys(attributes).length && !this.app.pending) { this.say('Nothing was changed.'); return; }
          this.say('Saving…');
          await this.app.saveFeature(layer, item, attributes, this.app.pending);
          const now = this.app.selected?.item;
          if (item && now && this.layer === layer) { this.open(layer, now); this.say('Saved.'); } else this.close();
        });
      },
    }, ...inputs.map(({ field, input }) => labelled(field.alias || field.name, input)),
    el('div', { className: 'flw-buttons' }, save, isPoint && (!item || data.can.move) ? move : null,
      button('Cancel', () => (item ? this.open(layer, item) : this.close()))));
    this.body.replaceChildren(this.head(item ? item.title || 'Edit' : 'New point'), form);
    this.keepOnScreen();
    if (!inputs.length) this.say('This layer has no columns that can be changed.');
  }

  destroy() {
    this.close();
    this.stopListening();
  }
}
return { Card };
})();

// src/panel.js
const $panel = (() => {
const { createPliFeatureService } = $lib_arcgisRest;
const { currentUser, getPortalUrl, getToken } = $auth;
const { button, confirmButton, el, labelled, run, select } = $dom;
const { toLonLat, wayTo, inView } = $geo;
const { recentItems } = $tak;
const { checkForUpdate } = $update;
const { describeWebTAK, webtakUser } = $webtak;

const LIST_LIMIT = 200;
const REFRESH = [[0, 'Never'], [30, '30 seconds'], [60, '1 minute'], [180, '3 minutes'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour']];
const TABS = [['layers', 'Layers'], ['add', 'Add'], ['send', 'Send'], ['position', 'Position'], ['settings', 'Settings']];
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const isPoints = (layer) => layer.data?.geometryType === 'esriGeometryPoint';

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

class LayerPanel {
  /** @param parts  { app, overlay, card, position } */
  constructor(container, parts) {
    Object.assign(this, parts);
    this.user = el('span');
    this.account = button('', () => this.toggleAccount());
    this.status = el('div', { className: 'flw-status', role: 'status' });
    this.notice = el('div', { className: 'flw-notice' });
    this.tabs = TABS.map(([id, text]) => Object.assign(button(text, () => this.show(id), 'flw-tab'), { tab: id }));
    this.page = el('div', { className: 'flw-page' });
    this.foot = el('div', { className: 'flw-foot' });
    const news = el('div', { className: 'flw-notice' });
    this.root = el('div', { className: 'flw' }, news,
      el('div', { className: 'flw-account' }, this.user, this.account),
      el('nav', { className: 'flw-tabs', 'aria-label': 'FeatureLink' }, ...this.tabs),
      this.notice, this.status, this.page, this.foot);
    container.append(this.root);
    checkForUpdate(window.__FEATURELINK_VERSION__).then((update) => {
      if (update) {
        news.append(el('a', { href: update.url, target: '_blank', rel: 'noopener',
          textContent: `FeatureLink ${update.newer} is out for WebTAK. You have ${update.installed}.` }));
      }
    });
    this.stopListening = this.app.onChange(() => this.update());
    // Distances and "updated … ago" change without anything else happening.
    this.timer = setInterval(() => this.update(), 5000);
    this.show(this.app.layers.length ? 'layers' : 'add');
  }

  say(text, isError = false) {
    this.status.textContent = text;
    this.status.classList.toggle('error', isError);
  }

  run(node, action) {
    return run(node, (...a) => this.say(...a), action);
  }

  show(id) {
    this.tab = id;
    this.refreshPage = null;
    this.say('');
    for (const tab of this.tabs) tab.setAttribute('aria-pressed', String(tab.tab === id));
    this.page.replaceChildren();
    this[`${id}Page`]();
    this.update();
  }

  update() {
    const user = currentUser();
    this.user.textContent = user ? `Signed in as ${user}` : 'Not signed in (public layers only)';
    this.account.textContent = user ? 'Sign out' : 'Sign in to ArcGIS';
    this.notice.textContent = this.overlay.problem;
    this.refreshPage?.();
  }

  async toggleAccount() {
    if (currentUser()) {
      this.position.stop();
      this.app.signOut();
      this.say('Signed out. Private layers are off the map.');
      return;
    }
    await this.run(this.account, async () => {
      await this.app.signIn();
      this.say('Signed in.');
      if (this.tab === 'add') this.show('add');
    });
  }

  // ── Layers ──

  layersPage() {
    const list = el('div');
    const rows = new Map();
    this.page.append(list);
    this.refreshPage = () => {
      const { layers } = this.app;
      for (const [layer, row] of rows) if (!layers.includes(layer)) { row.node.remove(); rows.delete(layer); }
      for (const layer of layers) {
        if (!rows.has(layer)) { rows.set(layer, this.layerRow(layer)); list.append(rows.get(layer).node); }
        rows.get(layer).update();
      }
      list.dataset.empty = layers.length ? '' : 'No layers yet. Open Add to put one on the map.';
    };
  }

  layerRow(layer) {
    const { app } = this;
    const visible = el('input', { type: 'checkbox', onchange: () => app.change(layer, { visible: visible.checked }) });
    const name = el('strong');
    const status = el('div', { className: 'flw-status' });
    const opacity = el('input', { type: 'range', min: 10, max: 100, step: 5, value: Math.round(layer.opacity * 100),
      oninput: () => app.change(layer, { opacity: opacity.value / 100 }) });
    const labels = el('input', { type: 'checkbox', checked: layer.labels, onchange: () => app.change(layer, { labels: labels.checked }) });
    const choices = REFRESH.some(([s]) => s === layer.refresh) ? REFRESH : [...REFRESH, [layer.refresh, `${layer.refresh} seconds`]];
    const refresh = select(choices, layer.refresh, { onchange: () => app.change(layer, { refresh: Number(refresh.value) }) });
    const addPoint = button('Add a point', async () => {
      this.say('Click the place on the map. Esc cancels.');
      const place = await this.overlay.pick();
      this.say(place || this.overlay.view ? '' : 'The map is not ready for that.', !place && !this.overlay.view);
      if (place) this.card.openNew(layer, place);
    });
    const fileName = `${layer.name.replace(/[^\w-]+/g, '_').slice(0, 48) || 'layer'}.featurelinkshare`;
    const features = el('details', {}, el('summary', { textContent: 'Features' }));
    features.addEventListener('toggle', () => { if (features.open) this.featureList(features, layer); });
    const more = el('details', {}, el('summary', { textContent: 'Options' }),
      labelled('How solid', opacity),
      el('label', { className: 'flw-check' }, labels, 'Show names on the map'),
      labelled('Update every', refresh),
      el('div', { className: 'flw-buttons' },
        button('Update now', () => app.load(layer)),
        button('Share file', () => { download(app.shareText(layer), fileName); this.say('Saved a file that any FeatureLink can open.'); }),
        confirmButton('Remove', 'Take it off this map?', () => app.removeLayer(layer))));
    const node = el('section', { className: 'flw-layer' },
      el('label', { className: 'flw-check' }, visible, name), status, el('div', { className: 'flw-buttons' }, addPoint), features, more);
    return {
      node,
      update: () => {
        name.textContent = layer.name;
        visible.checked = layer.visible;
        addPoint.hidden = !(isPoints(layer) && layer.data.can.create && layer.visible);
        status.textContent = this.describe(layer);
        status.classList.toggle('error', Boolean(layer.error));
      },
    };
  }

  describe(layer) {
    const { data } = layer;
    if (layer.busy && !data) return 'Loading…';
    const age = Math.round((Date.now() - layer.loadedAt) / 60000);
    const when = age < 1 ? 'just now' : `${plural(age, 'minute')} ago`;
    if (layer.error) return data ? `${layer.error} Showing what was read ${when}.` : layer.error;
    if (!data) return '';
    const parts = [`${plural(data.items.length, 'feature')}${data.truncated ? ' (there are more: only the first are shown)' : ''}, read ${when}.`];
    const { view } = this.overlay;
    const placed = data.items.filter((item) => item.shape);
    if (view && layer.visible && placed.length && !placed.some((item) => inView(view, item.shape.box))) {
      const here = this.overlay.center();
      const nearest = placed.map((item) => wayTo(here, toLonLat((item.shape.box[0] + item.shape.box[2]) / 2, (item.shape.box[1] + item.shape.box[3]) / 2)))
        .reduce((a, b) => (b.km < a.km ? b : a));
      parts.push(`None in view: the nearest is ${nearest.km < 10 ? nearest.km.toFixed(1) : Math.round(nearest.km).toLocaleString()} km ${nearest.direction}.`);
    }
    return parts.join(' ');
  }

  featureList(box, layer) {
    const list = el('ul', { className: 'flw-list' });
    const note = el('div', { className: 'flw-status' });
    const fill = () => {
      const wanted = filter.value.trim().toLowerCase();
      const found = (layer.data?.items ?? []).filter((item) => !wanted
        || Object.values(item.attributes).some((v) => String(v ?? '').toLowerCase().includes(wanted)));
      list.replaceChildren(...found.slice(0, LIST_LIMIT).map((item) => el('li', {},
        button(item.title || 'Unnamed', (event) => this.card.open(layer, item, [event.clientX, event.clientY]), 'flw-item'))));
      note.textContent = found.length > LIST_LIMIT ? `Showing ${LIST_LIMIT} of ${found.length.toLocaleString()}. Type to narrow it down.`
        : found.length ? '' : 'Nothing found.';
    };
    const filter = el('input', { type: 'search', placeholder: 'Find a feature', 'aria-label': 'Find a feature', oninput: fill });
    box.replaceChildren(box.firstElementChild, filter, list, note);
    fill();
  }

  // ── Add ──

  addPage() {
    const { app } = this;
    const results = el('ul', { className: 'flw-list' });
    const text = el('input', { type: 'search', placeholder: 'Name, or https://…/FeatureServer/0', 'aria-label': 'Layer name or address' });
    const mine = el('input', { type: 'checkbox', checked: Boolean(currentUser()), disabled: !currentUser() });
    const go = el('button', { type: 'submit', textContent: 'Find' });

    const add = async (found) => {
      const layers = found.owner === undefined ? [found] : await app.lookUp(found.url, found.itemId);
      if (layers.length > 1) {
        list(layers.map((l) => ({ ...l, name: `${found.name}: ${l.name}` })));
        this.say(`${found.name} holds ${layers.length} layers. Pick the ones you want.`);
        return;
      }
      const layer = await app.addLayer({ ...layers[0], name: found.name || layers[0].name });
      this.say(layer.error || `${layer.name} is on the map.`, Boolean(layer.error));
    };
    const list = (found) => results.replaceChildren(...found.map((f) => {
      const node = button('Add', () => this.run(node, () => add(f)));
      return el('li', { className: 'flw-result' },
        el('div', {}, el('div', { textContent: f.name || f.url }),
          f.owner ? el('div', { className: 'flw-status', textContent: `${f.owner}, ${f.access === 'public' ? 'public' : 'not public'}` }) : null), node);
    }));
    const form = el('form', {
      className: 'flw-line',
      noValidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        this.run(go, async () => {
          this.say('Looking…');
          results.replaceChildren();
          const typed = text.value.trim();
          if (/^\w+:\/\//.test(typed)) {
            const layers = await app.lookUp(typed);
            if (layers.length === 1) { await add(layers[0]); return; }
            list(layers);
            this.say(`That service holds ${layers.length} layers. Pick the ones you want.`);
          } else {
            const found = await app.search(typed, mine.checked);
            list(found);
            this.say(found.length ? '' : 'No layers found.');
          }
        });
      },
    }, text, go);

    const paste = el('textarea', { rows: 3, placeholder: 'Paste a FeatureLink config', 'aria-label': 'FeatureLink config' });
    const file = el('input', { type: 'file', accept: '.featurelinkshare,.json,.zip', 'aria-label': 'FeatureLink file' });
    const question = el('div');
    const answer = (result) => {
      question.replaceChildren();
      if (result.message) this.say(result.message);
      else if (result.positionLayer) {
        this.say('');
        question.append(el('p', { textContent: `This would send your own position to ${result.positionLayer}. Only accept it from someone you trust.` }),
          el('div', { className: 'flw-buttons' },
            button('Use it for my position', () => { this.position.stop(); app.set({ positionLayer: result.positionLayer }); this.show('position'); }),
            button('No', () => question.replaceChildren())));
      } else if (!app.layers.length) this.say('This config is only styling. Add a layer first, then open it again.', true);
      else {
        this.say('');
        const target = select(app.layers.map((l, i) => [i, l.name]), 0);
        question.append(labelled('This config is only styling. Use it on', target),
          button('Use it', () => { const layer = app.layers[target.value]; app.applyStyle(layer, result.styleOnly); question.replaceChildren(); this.say(`New styling for ${layer.name}.`); }));
      }
    };
    const open = button('Open config', () => this.run(open, async () => {
      answer(await app.importText(paste.value));
      paste.value = '';
    }));
    file.addEventListener('change', () => file.files[0] && this.run(file, async () => {
      this.say('Reading…');
      try { answer(await app.importFile(file.files[0])); } finally { file.value = ''; }
    }));
    this.page.append(el('h3', { textContent: 'Find a layer' }), form,
      el('label', { className: 'flw-check' }, mine, 'Only my own layers'), results,
      el('h3', { textContent: 'Open a config, share file or data package' }), file, paste, open, question);
  }

  // ── Send ──

  targets() {
    return this.app.layers.filter((l) => isPoints(l) && l.data.can.create);
  }

  sendPage() {
    let items = [];
    const chosen = new Set();
    const target = el('select');
    const since = select([[15, '15 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '24 hours']], 60);
    const here = el('input', { type: 'checkbox', checked: true });
    const filter = el('input', { type: 'search', placeholder: 'Find an item', 'aria-label': 'Find an item', oninput: () => fill() });
    const list = el('ul', { className: 'flw-list' });
    const send = button('Send', () => this.run(send, async () => {
      const layer = this.targets()[target.value];
      const wanted = items.filter((i) => chosen.has(i.uid));
      if (!layer) throw new Error('Add a point layer that you can add to first.');
      if (!wanted.length) throw new Error('Pick at least one item.');
      let updated = 0;
      try {
        for (const [i, item] of wanted.entries()) {
          this.say(`Sending ${i + 1} of ${wanted.length}…`);
          if (await this.app.sendItem(layer, item)) updated++;
          chosen.delete(item.uid); // after an error, only what was not sent is still ticked
          fill();
        }
      } finally { this.app.load(layer); }
      this.say(`Sent ${plural(wanted.length, 'item')} to ${layer.name}${updated ? ` (${updated} already there, now updated)` : ''}.`);
    }), '');
    const fill = () => {
      const wanted = filter.value.trim().toLowerCase();
      const found = items.filter((i) => `${i.callsign} ${i.type}`.toLowerCase().includes(wanted));
      list.replaceChildren(...found.slice(0, LIST_LIMIT).map((item) => {
        const box = el('input', { type: 'checkbox', checked: chosen.has(item.uid),
          onchange: () => { if (box.checked) chosen.add(item.uid); else chosen.delete(item.uid); count(); } });
        return el('li', {}, el('label', { className: 'flw-check' }, box, `${item.callsign} (${item.type})`));
      }));
      count();
    };
    const count = () => { send.textContent = chosen.size ? `Send ${plural(chosen.size, 'item')}` : 'Send'; };
    const look = button('Look for items', () => this.run(look, async () => {
      this.say('Asking TAK Server…');
      const bounds = here.checked ? this.overlay.bounds() : null;
      items = await recentItems(Number(since.value), bounds);
      chosen.clear();
      fill();
      this.say(items.length ? `${plural(items.length, 'item')} found.${items.length > LIST_LIMIT ? ` The list shows ${LIST_LIMIT}: type to narrow it down.` : ''}` : 'TAK Server has no items for that.');
    }), '');
    this.page.append(el('h3', { textContent: 'Copy TAK items to an ArcGIS layer' }), labelled('Heard in the last', since),
      el('label', { className: 'flw-check' }, here, 'Only what the map shows now'), look, filter, list, labelled('Send to', target), send);
    let shown = null;
    this.refreshPage = () => {
      const names = this.targets().map((l) => l.name);
      if (shown === names.join('\n')) return;
      shown = names.join('\n');
      target.replaceChildren(...(names.length ? names.map((n, i) => el('option', { value: String(i), textContent: n }))
        : [el('option', { value: '', textContent: 'No layer you can add points to' })]));
    };
    fill();
  }

  // ── Position ──

  positionPage() {
    const { app, position } = this;
    const url = el('input', { type: 'url', value: app.settings.positionLayer, placeholder: 'https://…/FeatureServer/0',
      onchange: () => { position.stop(); app.set({ positionLayer: url.value.trim() }); } });
    const callsign = el('input', { type: 'text', maxLength: 100, value: app.settings.callsign || webtakUser(),
      onchange: () => app.set({ callsign: callsign.value.trim() }) });
    const start = (node, place) => this.run(node, async () => {
      app.set({ callsign: callsign.value.trim(), positionLayer: url.value.trim() });
      this.say('');
      await position.start(place);
    });
    const auto = button('Use this computer’s position', () => start(auto, null), '');
    const manual = button('Pick my place on the map', async () => {
      this.say('Click where you are. Esc cancels.');
      const place = await this.overlay.pick();
      this.say(place || this.overlay.view ? '' : 'The map is not ready for that.', !place && !this.overlay.view);
      if (place) await start(manual, place);
    }, '');
    const stop = button('Stop sharing', () => { position.stop(); app.track = []; app.changed(); });
    const ask = button('Keep or delete my position', () => { question.hidden = false; ask.hidden = true; this.say(''); });
    const answer = (text, action) => button(text, () => { question.hidden = true; ask.hidden = false; return action?.(); });
    const remove = answer('Delete', async () => {
      this.say('Deleting…');
      try {
        this.say(await position.remove() ? 'Your position was deleted from the layer.' : 'This browser has no position on the layer.');
      } catch (error) { this.say(`Your position was NOT deleted: ${error.message}`, true); }
    });
    remove.classList.add('danger');
    const question = el('div', { hidden: true },
      el('p', { textContent: 'Both stop sending your position. Keep leaves your last position on the layer, so incident command can still see it or use it in the after action review. Delete removes every position this browser sent to the layer above with this ArcGIS account. This can’t be undone.' }),
      el('div', { className: 'flw-buttons' }, answer('Keep', () => {
        position.stop();
        app.track = [];
        app.changed();
        this.say('Sending stopped. Your last position stays on the layer.');
      }), remove, answer('Cancel')));
    const state = el('div', { className: 'flw-status', role: 'status' });
    const name = el('input', { type: 'text', placeholder: 'Team positions', maxLength: 80 });
    const create = button('Create it', () => this.run(create, async () => {
      const token = await getToken();
      if (!token) throw new Error('Sign in to ArcGIS first.');
      if (!name.value.trim()) throw new Error('Give the new layer a name.');
      this.say('Creating the layer. This can take a minute…');
      const made = await createPliFeatureService(getPortalUrl(), currentUser(), token, name.value);
      if (!made.ok) throw new Error(made.message);
      position.stop();
      url.value = made.url;
      app.set({ positionLayer: made.url });
      await app.addLayer({ url: made.url, name: name.value.trim(), refresh: 30 });
      this.say(`${made.message}. Only you can see it until you share it in ArcGIS.`);
    }));
    this.page.append(el('h3', { textContent: 'Share my position' }),
      el('p', { textContent: 'Sends your position to an ArcGIS layer every 30 seconds while WebTAK is open. Everyone who can see that layer can see you.' }),
      labelled('Layer', url), labelled('Callsign', callsign), el('div', { className: 'flw-buttons' }, auto, manual, stop, ask), question, state,
      el('h3', { textContent: 'Make a new layer for positions' }), labelled('Name', name), create);
    this.refreshPage = () => {
      auto.hidden = manual.hidden = position.on || position.deleting;
      ask.disabled = position.deleting || !app.settings.positionLayer;
      stop.hidden = !position.on;
      state.textContent = !position.on ? 'Not sharing.' : position.error
        || (position.sentAt ? `Sharing. Last sent at ${new Date(position.sentAt).toLocaleTimeString()}.` : 'Sending…');
      state.classList.toggle('error', position.on && Boolean(position.error));
    };
  }

  // ── Settings ──

  settingsPage() {
    const { app } = this;
    const tile = select([['', 'Automatic'], [256, 'Smaller map tiles (256)'], [512, 'Larger map tiles (512)']], app.settings.tile ?? '',
      { onchange: () => app.set({ tile: Number(tile.value) || null }) });
    const portal = el('input', { type: 'url', placeholder: 'https://www.arcgis.com', value: app.settings.portalUrl,
      onchange: () => app.set({ portalUrl: portal.value.trim() }) });
    const client = el('input', { type: 'text', value: app.settings.clientId, onchange: () => app.set({ clientId: client.value.trim() }) });
    const copy = button('Copy WebTAK details', () => this.run(copy, async () => {
      const { map } = this.overlay;
      const about = `Map: ${map ? `${map.element.tagName} ${map.element.className}` : 'none'}\nState: ${this.overlay.problem || 'drawing'}\n`;
      try { await navigator.clipboard.writeText(about + describeWebTAK()); } catch { throw new Error('The browser did not allow copying.'); }
      this.say('Copied. It holds names of WebTAK parts only, no places or data.');
    }));
    this.page.append(el('h3', { textContent: 'Map' }),
      el('p', { textContent: 'If layers slide away from their place when you zoom, choose the other size.' }), labelled('Map scale', tile),
      el('h3', { textContent: 'ArcGIS Enterprise' }),
      el('p', { textContent: 'Leave both empty for ArcGIS Online. Your GIS administrator has these.' }),
      labelled('Portal address', portal), labelled('App ID', client),
      el('h3', { textContent: 'Help' }), copy,
      el('p', { className: 'flw-status', textContent: `FeatureLink ${window.__FEATURELINK_VERSION__ || 'dev'} for WebTAK` }));
  }

  destroy() {
    clearInterval(this.timer);
    this.stopListening();
    this.overlay.stopPicking();
    this.root.remove();
  }
}
return { LayerPanel };
})();

// index.js
const $index = (() => {
// Adds FeatureLink to WebTAK: a side drawer when WebTAK offers one, otherwise a floating button.
// The Tool, Drawer and Plugin calls are the ones the WebTAK Channels plugin uses on WebTAK 4.10.
const { App } = $app;
const { Card } = $card;
const { PLUGIN_ID } = $config;
const { Overlay } = $overlay;
const { LayerPanel } = $panel;
const { PositionSharing } = $position;
const { addStyles } = $styles;

const ICON = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
  + '<path fill="#D5D5D5" d="M12 2 1 8l11 6 11-6zM3.5 12 1 13.4l11 6 11-6L20.5 12 12 16.6z"/></svg>')}`;

// One set for the page: the layers stay on the map when the panel is closed.
let parts = null;
function openPanel(container) {
  return new LayerPanel(container, parts);
}

function startLayers() {
  addStyles();
  const app = new App();
  const overlay = new Overlay(app);
  const card = new Card(app, overlay);
  app.onMapClick = (hit, event) => {
    if (hit) card.open(hit.layer, hit.item, [event.clientX, event.clientY]);
  };
  parts = { app, overlay, card, position: new PositionSharing(app) };
  setInterval(() => app.refreshDue(), 5000);
  app.reloadAll();
}

function registerWithWebTAK() {
  try {
    const { tool, drawer, plugin } = window.WebTAK ?? {};
    if (!tool || !drawer || !plugin) return false;
    if (plugin.hasPlugin(PLUGIN_ID)) return true;
    let panel = null;
    const side = new drawer.models.Drawer({
      name: PLUGIN_ID,
      displayName: 'FeatureLink',
      orientation: 'side',
      mount: (container) => { panel = openPanel(container); },
      unmount: () => { panel?.destroy(); panel = null; },
    });
    const button = new tool.models.Tool({
      category: 'other',
      iconUrl: ICON,
      name: PLUGIN_ID,
      title: 'FeatureLink',
      deviceTypes: 'all',
      onClick: () => side.open(),
    });
    plugin.registerPlugin(new plugin.models.Plugin({
      name: PLUGIN_ID,
      description: 'ArcGIS feature layers on the map: view, style, edit and share.',
      version: window.__FEATURELINK_VERSION__ || 'dev',
      tools: [button],
      drawers: [side],
    }));
    return plugin.hasPlugin(PLUGIN_ID);
  } catch (error) {
    // An error that escapes here blanks WebTAK's whole page.
    console.warn('[FeatureLink] could not add a WebTAK drawer, using a floating button:', error);
    return false;
  }
}

function addFloatingButton() {
  const launch = Object.assign(document.createElement('button'), { className: 'flw-launch', textContent: 'FeatureLink' });
  launch.addEventListener('click', () => {
    const box = Object.assign(document.createElement('div'), { className: 'flw-float' });
    const panel = openPanel(box);
    const close = Object.assign(document.createElement('button'), { className: 'quiet', textContent: 'Close' });
    close.addEventListener('click', () => {
      panel.destroy();
      box.remove();
      launch.hidden = false;
      launch.focus();
    });
    panel.foot.append(' ', close);
    document.body.append(box);
    launch.hidden = true;
  });
  document.body.append(launch);
}

function boot() {
  try {
    startLayers();
    if (!registerWithWebTAK()) addFloatingButton();
  } catch (error) {
    console.error('[FeatureLink] could not start:', error); // again: never let it reach WebTAK
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
return {  };
})();
})();
