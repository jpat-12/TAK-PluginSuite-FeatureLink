/** Sign-in, against a small stand-in for Authentik that signs real ID tokens. */

const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const http = require("node:http");

const { createApp } = require("../src/app");
const { readConfig, USGS_TILES } = require("../src/config");
const { safeReturnTo, ExpiringMap } = require("../src/auth");

const good = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

let idp, site, issuer, origin;
let next = {}; // what the stand-in puts in the following ID token

function sign(claims, key) {
  const body = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64(claims)}`;
  return `${body}.${crypto.sign("sha256", Buffer.from(body), key.privateKey).toString("base64url")}`;
}

const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));

test.before(async () => {
  idp = http.createServer((req, res) => {
    const json = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (req.url.endsWith("openid-configuration")) {
      return json({
        issuer, authorization_endpoint: `${issuer}authorize`, token_endpoint: `${issuer}token`, jwks_uri: `${issuer}jwks`,
        end_session_endpoint: `${issuer}end`, response_types_supported: ["code"], id_token_signing_alg_values_supported: ["RS256"],
        subject_types_supported: ["public"], code_challenge_methods_supported: ["S256"],
      });
    }
    if (req.url.endsWith("jwks")) return json({ keys: [{ ...good.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
    const now = Math.floor(Date.now() / 1000);
    json({
      access_token: "a", token_type: "Bearer", expires_in: 300,
      id_token: sign({ iss: issuer, aud: "client", sub: "1", iat: now, exp: now + 300, preferred_username: "alice", ...next.claims }, next.key || good),
    });
  });
  issuer = `${await listen(idp)}/application/o/featurelink/`;
  site = http.createServer();
  origin = await listen(site);
  process.env.FEATURELINK_PUBLIC_URL = origin;
  site.on("request", createApp(readConfig({
    FEATURELINK_PUBLIC_URL: origin, OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "client", OIDC_CLIENT_SECRET: "test",
  })));
});
test.after(() => {
  delete process.env.FEATURELINK_PUBLIC_URL;
  idp.close();
  site.close();
});

const get = (path, cookie = "") => fetch(origin + path, { redirect: "manual", headers: { cookie } });
const cookieOf = (res, name) => (res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) || "").split(";")[0];

async function signIn({ claims = {}, key, state, to = "/configurator?load=ab" } = {}) {
  const start = await get(`/auth/login?to=${encodeURIComponent(to)}`);
  const asked = new URL(start.headers.get("location")).searchParams;
  assert.strictEqual(asked.get("code_challenge_method"), "S256");
  assert.strictEqual(asked.get("redirect_uri"), `${origin}/auth/callback`);
  next = { claims: { nonce: asked.get("nonce"), ...claims }, key };
  const login = cookieOf(start, "fl_login");
  const back = await get(`/auth/callback?code=c&state=${state || asked.get("state")}`, login);
  return { back, login, state: asked.get("state"), session: cookieOf(back, "fl_session") };
}

test("a page asks for sign-in and an API call answers 401", async () => {
  const page = await get("/configurator?load=ab");
  assert.strictEqual(page.status, 302);
  assert.strictEqual(page.headers.get("location"), "/auth/login?to=%2Fconfigurator%3Fload%3Dab");
  assert.strictEqual((await get("/api/featurelink/configs")).status, 401);
  // Headers a proxy might set must mean nothing here.
  const forged = await fetch(`${origin}/api/featurelink/configs`, { headers: { "x-authentik-username": "root", "x-authentik-groups": "authentik Admins" } });
  assert.strictEqual(forged.status, 401);
});

test("signing in returns to the page and takes the groups from the token", async () => {
  const { back, session } = await signIn({ claims: { groups: ["authentik Admins"] } });
  assert.strictEqual(back.status, 302);
  assert.strictEqual(back.headers.get("location"), "/configurator?load=ab");
  const me = await (await get("/api/featurelink/configs/capabilities", session)).json();
  assert.strictEqual(me.username, "alice");
  assert.strictEqual(me.isAdmin, true);
});

test("the callback works once", async () => {
  const { login, state } = await signIn();
  assert.strictEqual((await get(`/auth/callback?code=c&state=${state}`, login)).status, 400);
  assert.strictEqual((await get(`/auth/callback?code=c&state=${state}`)).status, 400);
});

test("a wrong state, nonce, audience, signature or a missing username signs nobody in", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const bad of [
    { state: "other" },
    { claims: { nonce: "other" } },
    { claims: { aud: "another-app" } },
    { claims: { exp: 1000 } },
    { key: stranger },
    { claims: { preferred_username: "" } },
  ]) {
    const { back, session } = await signIn(bad);
    assert.ok(back.status === 400 || back.status === 403, `${JSON.stringify(bad)} answered ${back.status}`);
    assert.strictEqual(session, "");
  }
});

test("signing out ends the session here and points to Authentik's sign-out", async () => {
  const { session } = await signIn();
  const csrf = "a".repeat(64);
  const post = (headers) => fetch(`${origin}/auth/logout`, { method: "POST", headers: { cookie: `${session}; fl_csrf=${csrf}`, ...headers } });
  assert.strictEqual((await post({ origin: "https://evil.example" })).status, 403);
  const out = await (await post({ origin, "x-featurelink-csrf": csrf })).json();
  assert.ok(out.next.startsWith(`${issuer}end`));
  assert.strictEqual((await get("/api/featurelink/configs", session)).status, 401);
});

test("safeReturnTo only goes to pages on this site", () => {
  const o = "https://featurelink.example.org";
  assert.strictEqual(safeReturnTo("/configurator?load=ab", o), "/configurator?load=ab");
  for (const bad of ["https://evil.example/", "//evil.example/", "/\\evil.example", "/auth/logout", "javascript:alert(1)", undefined, ["/a"]]) {
    assert.strictEqual(safeReturnTo(bad, o), "/", String(bad));
  }
});

test("sessions expire, and the store never grows past its cap", () => {
  const m = new ExpiringMap(2);
  assert.strictEqual(m.get(m.add("old", -1)), null);
  const first = m.add("a", 1000);
  m.add("b", 1000);
  m.add("c", 1000);
  assert.strictEqual(m.get(first), null);
  assert.ok(m.map.size <= 2);
});

test("the site refuses to start with missing or unsafe settings", () => {
  const ok = { FEATURELINK_PUBLIC_URL: "https://fl.example.org", OIDC_ISSUER: "https://tak.example.org/application/o/featurelink/", OIDC_CLIENT_ID: "a", OIDC_CLIENT_SECRET: "b" };
  assert.strictEqual(readConfig(ok).secure, true);
  for (const bad of [
    { OIDC_CLIENT_SECRET: "" },
    { FEATURELINK_PUBLIC_URL: "http://fl.example.org" },
    { FEATURELINK_PUBLIC_URL: "https://fl.example.org/sub" },
    { OIDC_ISSUER: "http://tak.example.org/" },
    { FEATURELINK_PORTAL_TOKEN: "short" },
    { FEATURELINK_SESSION_HOURS: "0" },
    { FEATURELINK_MAP_TILES: "http://tiles.example.org/{z}/{x}/{y}.png" },
  ]) assert.throws(() => readConfig({ ...ok, ...bad }), /can't start/, JSON.stringify(bad));
});

test("the background map setting: USGS by default, off, or an https tile address", () => {
  const tiles = (v) => readConfig({
    FEATURELINK_PUBLIC_URL: "https://fl.example.org", OIDC_ISSUER: "https://tak.example.org/", OIDC_CLIENT_ID: "a", OIDC_CLIENT_SECRET: "b", FEATURELINK_MAP_TILES: v,
  }).mapTiles;
  assert.strictEqual(tiles(undefined), USGS_TILES);
  assert.strictEqual(tiles("  "), USGS_TILES);
  assert.strictEqual(tiles("off"), "");
  assert.strictEqual(tiles("OFF"), "");
  for (const good of [USGS_TILES, "https://tiles.example.org:8443/a/{z}/{x}/{y}.png", "https://tiles.example.org/t?x={x}&y={y}&z={z}"]) {
    assert.strictEqual(tiles(` ${good} `), good);
  }
  for (const bad of [
    "on", "http://localhost/{z}/{x}/{y}", "//tiles.example.org/{z}/{x}/{y}", "javascript:alert(1)//{z}/{x}/{y}", "data:image/png,{z}{x}{y}",
    "https://tiles.example.org/{z}/{x}.png", "https://tiles.example.org/{z}/{x}/{y}/{y}", "https://tiles.example.org/{z}/{x}/{y}/{key}",
    "https://{x}.example.org/{z}/{x}/{y}", "https://user:pw@tiles.example.org/{z}/{x}/{y}", "https://tiles.example.org/{z}/{x}/{y}\" onload=x", "https:///{z}/{x}/{y}",
  ]) assert.throws(() => tiles(bad), /FEATURELINK_MAP_TILES/, bad);
});
