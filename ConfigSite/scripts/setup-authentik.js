/**
 * Creates (or updates) the FeatureLink application in Authentik and prints its client id and secret
 * as KEY=value lines for install.sh to put in .env. Safe to run again: it keeps the existing secret.
 *
 *   AUTHENTIK_URL, AUTHENTIK_API_TOKEN, FEATURELINK_PUBLIC_URL   from the environment
 *
 * No policy is bound to the application, so everyone who has an Authentik account can sign in.
 */

const NAME = "FeatureLink";
const SLUG = "featurelink";
const SCOPES = ["openid", "profile", "email"];

async function main(env) {
  const base = new URL("/api/v3/", env.AUTHENTIK_URL);
  const redirect = new URL("/auth/callback", env.FEATURELINK_PUBLIC_URL).href;

  async function api(method, path, body) {
    const r = await fetch(new URL(path, base), {
      method,
      headers: { authorization: `Bearer ${env.AUTHENTIK_API_TOKEN}`, "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Authentik answered ${r.status} to ${method} ${path}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  const list = async (path) => (await api("GET", path)).results;

  const flow = async (designation, preferred) => {
    const flows = await list(`flows/instances/?designation=${designation}&page_size=100`);
    const hit = flows.find((f) => f.slug === preferred) || flows[0];
    if (!hit) throw new Error(`Authentik has no ${designation} flow yet. If it was just installed, wait a minute and try again.`);
    return hit.pk;
  };
  const settings = {
    name: NAME,
    client_type: "confidential",
    // Newer Authentik versions allow no sign-in at all until this is set. Older ones ignore it.
    grant_types: ["authorization_code"],
    authorization_flow: await flow("authorization", "default-provider-authorization-implicit-consent"),
    invalidation_flow: await flow("invalidation", "default-provider-invalidation-flow"),
    include_claims_in_id_token: true,
    issuer_mode: "per_provider",
  };

  const mappings = await list("propertymappings/provider/scope/?page_size=200");
  settings.property_mappings = SCOPES.map((scope) => {
    const managed = `goauthentik.io/providers/oauth2/scope-${scope}`;
    const hit = mappings.find((m) => m.managed === managed) || mappings.find((m) => m.scope_name === scope);
    if (!hit) throw new Error(`Authentik has no "${scope}" scope mapping yet. If it was just installed, wait a minute and try again.`);
    return hit.pk;
  });

  // Without a signing key Authentik signs with the client secret, which the site doesn't accept.
  const keys = await list("crypto/certificatekeypairs/?has_key=true&page_size=100");
  const key = keys.find((k) => k.name === "authentik Self-signed Certificate") || keys[0];
  if (!key) throw new Error("Authentik has no certificate with a private key to sign with.");
  settings.signing_key = key.pk;

  const app = (await list(`core/applications/?slug=${SLUG}&superuser_full_list=true`)).find((a) => a.slug === SLUG);
  const providers = await list(`providers/oauth2/?search=${NAME}&page_size=100`);
  const existing = app ? providers.find((p) => p.pk === app.provider) : providers.find((p) => p.name === NAME);

  const uris = ((existing && existing.redirect_uris) || []).filter((u) => u.url !== redirect);
  settings.redirect_uris = [{ matching_mode: "strict", url: redirect }, ...uris];
  if (existing) {
    // Keep a signing key someone chose on purpose.
    if (existing.signing_key) settings.signing_key = existing.signing_key;
    delete settings.name;
  }
  const provider = existing
    ? await api("PATCH", `providers/oauth2/${existing.pk}/`, settings)
    : await api("POST", "providers/oauth2/", settings);

  const appSettings = { provider: provider.pk, meta_launch_url: new URL("/", env.FEATURELINK_PUBLIC_URL).href };
  if (app) await api("PATCH", `core/applications/${SLUG}/`, appSettings);
  else await api("POST", "core/applications/", { name: NAME, slug: SLUG, ...appSettings });

  return {
    OIDC_ISSUER: new URL(`/application/o/${SLUG}/`, env.AUTHENTIK_URL).href,
    OIDC_CLIENT_ID: provider.client_id,
    OIDC_CLIENT_SECRET: provider.client_secret,
  };
}

module.exports = { main };
if (require.main === module) {
  main(process.env)
    .then((out) => { for (const [k, v] of Object.entries(out)) console.log(`${k}=${v}`); })
    .catch((err) => {
      console.error(`ERROR: ${err.message}${err.cause ? ` (${err.cause.message})` : ""}`);
      process.exitCode = 1;
    });
}
