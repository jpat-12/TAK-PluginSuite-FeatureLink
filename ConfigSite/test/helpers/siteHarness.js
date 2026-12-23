/**
 * Runs the real site (src/app.js) with the sign-in step swapped for request headers, so a test can
 * be any user, an admin or nobody. Sign-in itself is covered by auth.test.js.
 */

const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const express = require("express");

const audit = require("../../services/auditLog.service");
const { createApp } = require("../../src/app");

const auditEvents = [];
audit.logEvent = (event) => auditEvents.push(event);

/** Nobody signed in still reaches the routes, to prove each one refuses by itself. */
const headerAuth = {
  router: express.Router(),
  requireSession(req, res, next) {
    const username = req.headers["x-test-user"];
    if (username) {
      const groups = String(req.headers["x-test-groups"] || "").split(",").filter(Boolean);
      req.authentikUser = req.headers["x-test-no-groups"] ? { username } : { username, groups };
    }
    next();
  },
};

const buildApp = () => createApp({}, { auth: headerAuth });

/** Starts the app on an ephemeral port. Returns {url, close}. */
function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

/**
 * Minimal request helper. `as` selects the identity; `csrf` supplies the double-submit pair.
 * @param {object} o
 * @param {string} o.url base url
 * @param {string} o.method
 * @param {string} o.path
 * @param {string|null} [o.as]        username, or null for anonymous
 * @param {boolean} [o.admin]
 * @param {string[]} [o.groups]       Authentik groups besides the admin one
 * @param {boolean} [o.noGroups]      a session without any groups claim
 * @param {object} [o.headers]        extra request headers
 * @param {string} [o.csrf]           token used for BOTH the cookie and the header
 * @param {string} [o.csrfCookie]     cookie token, when it must differ from the header
 * @param {string} [o.csrfHeader]     header token, when it must differ from the cookie
 * @param {string|null} [o.origin]    Origin header; null omits it entirely
 * @param {object} [o.json]           JSON body
 */
function request(o) {
  const u = new URL(o.path, o.url);
  const headers = { ...o.headers };
  if (o.as) headers["x-test-user"] = o.as;
  headers["x-test-groups"] = [...(o.groups || []), ...(o.admin ? ["authentik Admins"] : [])].join(",");
  if (o.noGroups) headers["x-test-no-groups"] = "1";

  const cookieTok = o.csrfCookie !== undefined ? o.csrfCookie : o.csrf;
  const headerTok = o.csrfHeader !== undefined ? o.csrfHeader : o.csrf;
  if (cookieTok) headers.cookie = `fl_csrf=${cookieTok}`;
  if (headerTok) headers["x-featurelink-csrf"] = headerTok;

  if (o.origin !== null) headers.origin = o.origin || o.url;

  let body;
  if (o.json !== undefined) {
    body = Buffer.from(JSON.stringify(o.json), "utf-8");
    headers["content-type"] = "application/json";
    headers["content-length"] = body.length;
  }

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: u.hostname, port: u.port, path: u.pathname + u.search, method: o.method || "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) { /* not JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * The services resolve their storage from __dirname at require time, so tests operate on the
 * module's real data root. It is gitignored; this wipes it between suites. Because every
 * suite shares that one directory, package.json runs the test files one at a time
 * (--test-concurrency=1); in parallel, one file's reset deleted records another was using.
 */
const DATA_ROOT = path.join(__dirname, "..", "..", "data");
function resetStore() {
  try {
    fs.rmSync(path.join(DATA_ROOT, "featurelink-configs"), { recursive: true, force: true });
    fs.rmSync(path.join(DATA_ROOT, "uploads"), { recursive: true, force: true });
  } catch (_) { /* first run */ }
}

const VALID_CSRF = "a".repeat(64);

module.exports = { buildApp, listen, request, resetStore, auditEvents, DATA_ROOT, VALID_CSRF };
