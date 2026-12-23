/** Settings from the environment. Anything missing or unsafe stops the site from starting. */

function readConfig(env = process.env) {
  const problems = [];
  const need = (name) => {
    const v = String(env[name] || "").trim();
    if (!v) problems.push(`${name} is not set`);
    return v;
  };

  const parseUrl = (name) => {
    const raw = need(name);
    if (!raw) return null;
    try {
      const u = new URL(raw);
      const local = ["localhost", "127.0.0.1"].includes(u.hostname);
      if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
        problems.push(`${name} must start with https://`);
      }
      return u;
    } catch {
      problems.push(`${name} is not a web address`);
      return null;
    }
  };

  const publicUrl = parseUrl("FEATURELINK_PUBLIC_URL");
  if (publicUrl && publicUrl.pathname !== "/") problems.push("FEATURELINK_PUBLIC_URL must not have a path");
  const issuer = parseUrl("OIDC_ISSUER");
  const clientId = need("OIDC_CLIENT_ID");
  const clientSecret = need("OIDC_CLIENT_SECRET");

  const hours = Number(env.FEATURELINK_SESSION_HOURS || 8);
  if (!(hours > 0 && hours <= 72)) problems.push("FEATURELINK_SESSION_HOURS must be between 0 and 72");
  const portalToken = String(env.FEATURELINK_PORTAL_TOKEN || "");
  if (portalToken && portalToken.length < 32) problems.push("FEATURELINK_PORTAL_TOKEN must have at least 32 characters");

  if (problems.length) {
    const err = new Error(`FeatureLink can't start:\n  - ${problems.join("\n  - ")}`);
    err.problems = problems;
    throw err;
  }
  return {
    publicOrigin: publicUrl.origin,
    secure: publicUrl.protocol === "https:",
    issuer: issuer.href,
    clientId,
    clientSecret,
    sessionMs: hours * 60 * 60 * 1000,
    port: Number(env.PORT || 8095),
  };
}

module.exports = { readConfig };
