/** Settings from the environment. Anything missing or unsafe stops the site from starting. */

// Public domain, the United States only.
const USGS_TILES = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}";

/** The setup page's background map: a tile address, "" for none, or null when the setting can't be used. */
function readMapTiles(raw) {
  const value = String(raw || "").trim();
  if (!value) return USGS_TILES;
  if (value.toLowerCase() === "off") return "";
  // {z}, {x} and {y} once each, after the host name, and no other braces.
  const filled = value.replace("{z}", "0").replace("{x}", "0").replace("{y}", "0");
  const complete = ["{z}", "{x}", "{y}"].every((name) => value.includes(name)) && !/[{}]/.test(filled);
  const safe = /^https:\/\/[^/?#{}@\\]+\/[^\s<>"'`\\]*$/i.test(value) && URL.canParse(filled);
  return complete && safe ? value : null;
}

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

  const mapTiles = readMapTiles(env.FEATURELINK_MAP_TILES);
  if (mapTiles === null) problems.push('FEATURELINK_MAP_TILES must be "off" or an https:// address with {z}, {x} and {y} in it');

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
    mapTiles,
  };
}

module.exports = { readConfig, readMapTiles, USGS_TILES };
