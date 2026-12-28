/** What a person can load on a device. Used by the site's own page and by TAK Portal's section. */

const datasetsSvc = require("./featurelinkDatasets.service");
const access = require("./featurelinkAccess.service");

/** Their own configs and the ones shared with them. Being an admin doesn't widen this list. */
function asDeviceUser(actor) {
  return { username: actor.username, groups: actor.groups || [], isAdmin: false };
}

function listFor(actor) {
  const user = asDeviceUser(actor);
  return datasetsSvc
    .listDatasets()
    .filter((d) => access.canViewRecord(user, d))
    .map((d) => ({
      id: d.id,
      name: d.name,
      sourceType: d.source_type,
      updatedAt: d.updated_at,
      hasLiveLayer: !!d.has_export,
      fieldCount: d.field_count,
      featureCount: d.feature_count,
      mine: access.isOwner(user, d),
      shared: access.isShared(d),
    }));
}

/** @returns {{name: string, config: object|null}|null} null when it doesn't exist or isn't theirs. */
function exportFor(actor, id) {
  const record = datasetsSvc.loadDataset(id);
  if (!record || !access.canViewRecord(actor, record)) return null;
  return { name: record.name || "config", config: record.exported_config || null };
}

function sendDownload(res, { name, config }, as) {
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (as === "featurelinkshare") {
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.featurelinkshare"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Not JSON: that would let a browser "correct" the extension.
    res.type("application/octet-stream");
    return res.send(Buffer.from(JSON.stringify(config), "utf-8"));
  }
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}.json"`);
  return res.json(config);
}

module.exports = { asDeviceUser, listFor, exportFor, sendDownload };
