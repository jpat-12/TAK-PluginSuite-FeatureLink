/** Registering the site in Authentik, against a stand-in for its API. */

const test = require("node:test");
const assert = require("node:assert");
const { main } = require("../scripts/setup-authentik");

const ENV = { AUTHENTIK_URL: "https://tak.example.org", AUTHENTIK_API_TOKEN: "t", FEATURELINK_PUBLIC_URL: "https://featurelink.example.org" };

function fakeAuthentik(t, { apps = [], providers = [], keys = [{ pk: "key", name: "authentik Self-signed Certificate" }] } = {}) {
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    const path = url.pathname.replace("/api/v3/", "");
    const reply = (o) => new Response(JSON.stringify(o));
    if (method !== "GET") {
      writes.push({ method, path, body: JSON.parse(body) });
      return reply({ pk: 7, client_id: "id", client_secret: "secret" });
    }
    const lists = {
      "flows/instances/": [{ pk: "other", slug: "other" }, { pk: "implicit", slug: "default-provider-authorization-implicit-consent" }],
      "propertymappings/provider/scope/": ["openid", "profile", "email"].map((s) => ({ pk: s, scope_name: s, managed: `goauthentik.io/providers/oauth2/scope-${s}` })),
      "crypto/certificatekeypairs/": keys,
      "core/applications/": apps,
      "providers/oauth2/": providers,
    };
    return reply({ results: lists[path] });
  });
  return writes;
}

test("a first run creates a provider that can sign people in, and its application", async (t) => {
  const writes = fakeAuthentik(t);
  const out = await main(ENV);
  assert.deepStrictEqual(out, {
    OIDC_ISSUER: "https://tak.example.org/application/o/featurelink/", OIDC_CLIENT_ID: "id", OIDC_CLIENT_SECRET: "secret",
  });
  const [provider, app] = writes;
  assert.strictEqual(provider.method, "POST");
  assert.deepStrictEqual(provider.body.grant_types, ["authorization_code"]);
  assert.strictEqual(provider.body.signing_key, "key");
  assert.deepStrictEqual(provider.body.redirect_uris, [{ matching_mode: "strict", url: "https://featurelink.example.org/auth/callback" }]);
  assert.deepStrictEqual([app.method, app.body.slug, app.body.provider], ["POST", "featurelink", 7]);
});

test("a second run updates them and keeps what an admin added", async (t) => {
  const own = { matching_mode: "strict", url: "https://old.example.org/auth/callback" };
  const writes = fakeAuthentik(t, {
    apps: [{ slug: "featurelink", provider: 7 }],
    providers: [{ pk: 7, name: "Renamed", signing_key: "chosen", redirect_uris: [own] }],
  });
  await main(ENV);
  assert.deepStrictEqual(writes.map((w) => `${w.method} ${w.path}`), ["PATCH providers/oauth2/7/", "PATCH core/applications/featurelink/"]);
  assert.strictEqual(writes[0].body.signing_key, "chosen");
  assert.ok(writes[0].body.redirect_uris.some((u) => u.url === own.url));
  assert.ok(!("name" in writes[0].body));
});

test("no key to sign with stops it before anything is written", async (t) => {
  const writes = fakeAuthentik(t, { keys: [] });
  await assert.rejects(main(ENV), /no certificate/);
  assert.deepStrictEqual(writes, []);
});
