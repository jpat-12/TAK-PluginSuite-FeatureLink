/**
 * CSRF protection for every request that changes something (C-10). Two checks, both required:
 *
 *   1. Origin (or Referer) must be this site.
 *   2. A random token from the fl_csrf cookie must come back in the X-FeatureLink-CSRF header. The
 *      cookie is readable by the page's own script on purpose; another site can't read it.
 */

const crypto = require("crypto");
const { parseCookies, isSecureRequest } = require("./featurelinkHttp.service");

const COOKIE_NAME = "fl_csrf";
const HEADER_NAME = "x-featurelink-csrf";
const TOKEN_BYTES = 32;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function newToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString("hex");
}

function timingSafeEqual(a, b) {
  const ab = Buffer.from(String(a || ""), "utf-8");
  const bb = Buffer.from(String(b || ""), "utf-8");
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** Adds a Set-Cookie without replacing one that is already queued. */
function appendSetCookie(res, value) {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) res.setHeader("Set-Cookie", value);
  else res.setHeader("Set-Cookie", [].concat(existing, value));
}

/**
 * Middleware for the HTML page routes: makes sure the browser holds a token cookie, and exposes
 * it to the template as `res.locals.flCsrfToken`.
 */
function issueCsrfCookie(req, res, next) {
  const cookies = parseCookies(req);
  let token = cookies[COOKIE_NAME];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = newToken();
    const attrs = [
      `${COOKIE_NAME}=${token}`,
      "Path=/",
      "SameSite=Lax",
      `Max-Age=${12 * 60 * 60}`,
    ];
    if (isSecureRequest(req)) attrs.push("Secure");
    appendSetCookie(res, attrs.join("; "));
  }
  res.locals.flCsrfToken = token;
  next();
}

/** Host (incl. port) of this site: the configured address, or the one the request came in on. */
function expectedHost(req) {
  const configured = originHost(process.env.FEATURELINK_PUBLIC_URL);
  if (configured) return configured;
  const fwd = req.headers["x-forwarded-host"];
  const host = (fwd ? String(fwd).split(",")[0] : req.headers.host) || "";
  return host.trim().toLowerCase();
}

function originHost(value) {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch (_) {
    return null;
  }
}

/**
 * Middleware for every mutating verb. Safe methods pass through untouched.
 */
function requireCsrf(req, res, next) {
  if (SAFE_METHODS.has((req.method || "GET").toUpperCase())) return next();

  // 1. Origin / Referer
  const want = expectedHost(req);
  const got = originHost(req.headers.origin) || originHost(req.headers.referer);
  if (!want || !got || got !== want) {
    return res.status(403).json({
      ok: false,
      error: "Request blocked: cross-site or missing Origin. Reload the page and try again.",
    });
  }

  // 2. Double-submit token
  const cookies = parseCookies(req);
  const cookieToken = cookies[COOKIE_NAME];
  const headerToken = req.headers[HEADER_NAME] || (req.body && req.body._csrf);
  if (!cookieToken || !headerToken || !timingSafeEqual(cookieToken, headerToken)) {
    return res.status(403).json({
      ok: false,
      error: "Request blocked: missing or invalid CSRF token. Reload the page and try again.",
    });
  }

  return next();
}

module.exports = {
  COOKIE_NAME,
  HEADER_NAME,
  issueCsrfCookie,
  requireCsrf,
  newToken,
  // exported for tests
  _timingSafeEqual: timingSafeEqual,
};
