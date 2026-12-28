/**
 * Talks to the FeatureLink config site (ConfigSite/), which is where configs are made and kept.
 * This portal only shows a person the configs they can add to a device.
 *
 * ConfigSite/install.sh writes the address and the shared token to site.json in this portal's data
 * volume. It is read on every call, so linking the portal needs no restart.
 */

const fs = require("fs");
const path = require("path");

const SETTINGS_FILE = path.join(__dirname, "..", "data", "featurelink-configs", "site.json");
const TIMEOUT_MS = 8000;

function webUrl(raw, protocols) {
  try {
    const u = new URL(raw);
    return protocols.includes(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
}

/** @returns {{siteUrl: string, apiUrl: string, token: string}|null} null until the site is linked */
function settings() {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
  } catch {
    return null;
  }
  const siteUrl = webUrl(raw.siteUrl, ["https:"]);
  if (!siteUrl || typeof raw.token !== "string" || !raw.token) return null;
  // Plain http is only for the private Docker network the two share on one server.
  return { siteUrl, apiUrl: webUrl(raw.apiUrl, ["http:", "https:"]) || siteUrl, token: raw.token };
}

class SiteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Asks the site on behalf of a signed-in portal user. `pathPart` starts with "/configs". */
async function ask(user, pathPart) {
  const s = settings();
  if (!s) throw new SiteError(503, "FeatureLink isn't connected to this portal yet. Ask your admin to run its installer.");
  let r;
  try {
    r = await fetch(`${s.apiUrl}/api/portal${pathPart}`, {
      method: "POST",
      headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
      body: JSON.stringify({ username: user.username, groups: Array.isArray(user.groups) ? user.groups : [] }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[featurelink] config site didn't answer:", (err.cause && err.cause.message) || err.message);
    throw new SiteError(502, "The FeatureLink site didn't answer. Try again in a minute.");
  }
  if (r.status === 404) throw new SiteError(404, "Config not found.");
  if (!r.ok) {
    console.error(`[featurelink] config site answered ${r.status} to ${pathPart}`);
    throw new SiteError(502, "The FeatureLink site refused this portal. Ask your admin to run its installer again.");
  }
  return r.json();
}

module.exports = { settings, ask, SiteError, SETTINGS_FILE };
