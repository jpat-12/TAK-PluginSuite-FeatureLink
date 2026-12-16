/**
 * Where other TAK clients live, so the portal can hand a saved config straight to them (T-607).
 *
 * TAK Portal has no way to know the CloudTAK address on its own. It is read from, in order:
 *   1. the FEATURELINK_CLOUDTAK_URL environment variable of the TAK Portal container;
 *   2. `cloudtakUrl` in data/featurelink-configs/client-links.json (inside the tak_portal_data
 *      volume, so it survives rebuilds and needs no docker-compose edit).
 * With neither set, the "Open in CloudTAK" buttons are simply not shown.
 *
 * Only an https origin (optionally with a path prefix) is accepted: the value ends up in an href
 * that carries a whole display config, so a javascript:, data: or plain-http target is refused.
 */

const fs = require("fs");
const path = require("path");

const SETTINGS_FILE = path.join(__dirname, "..", "data", "featurelink-configs", "client-links.json");

/**
 * @param {unknown} raw
 * @returns {string|null} normalised https URL without query, fragment or trailing slash
 */
function normaliseCloudtakUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch (_) {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const pathPart = u.pathname.replace(/\/+$/, "");
  return `${u.origin}${pathPart}`;
}

function readSettingsFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

/** The configured CloudTAK base URL, or null when none (or an unusable one) is configured. */
function cloudtakUrl() {
  const fromEnv = normaliseCloudtakUrl(process.env.FEATURELINK_CLOUDTAK_URL);
  if (fromEnv) return fromEnv;
  return normaliseCloudtakUrl(readSettingsFile().cloudtakUrl);
}

module.exports = { cloudtakUrl, normaliseCloudtakUrl, SETTINGS_FILE };
