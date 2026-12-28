/**
 * "Add to my device": the configs the signed-in person can load, and their downloads. That is their
 * own configs plus the ones shared with them. An admin browsing here sees the same; the full list
 * for admins is in featurelinkDatasetsAdmin.routes.js.
 */

const router = require("express").Router();

const devices = require("../services/featurelinkDevices.service");
const datasetsSvc = require("../services/featurelinkDatasets.service");
const { toSafeApiError } = require("../services/apiErrorPayload.service");
const access = require("../services/featurelinkAccess.service");
const clientLinks = require("../services/featurelinkClientLinks.service");
const { noStore } = require("../services/featurelinkHttp.service");

router.use(noStore);

router.use((req, res, next) => {
  if (access.requireActor(req, res)) next();
});

/** What the caller may do here. Only drives what the pages offer; the routes do the real checks. */
router.get("/configs/capabilities", (req, res) => {
  const actor = access.actorOf(req);
  res.json({
    ok: true,
    username: actor.username,
    displayName: req.authentikUser.name || actor.username,
    isAdmin: actor.isAdmin,
    canEditDisplay: access.canEditDisplay(actor),
    cloudtakUrl: clientLinks.cloudtakUrl(),
    mapTiles: req.app.locals.mapTiles,
  });
});

/**
 * Group names an admin can pick from when sharing: their own groups and the ones already used.
 * It isn't every group in Authentik, so the page also takes a typed name.
 */
router.get("/share-groups", (req, res) => {
  const actor = access.requireAdmin(req, res);
  if (!actor) return;
  try {
    const names = new Set(actor.groups);
    for (const d of datasetsSvc.listDatasets()) d.sharing.groups.forEach((g) => names.add(g));
    res.json({ ok: true, groups: [...names].sort((a, b) => a.localeCompare(b)) });
  } catch (err) {
    res.status(500).json({ ok: false, error: toSafeApiError(err) });
  }
});

router.get("/configs", (req, res) => {
  try {
    res.json({ configs: devices.listFor(access.actorOf(req)) });
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

/**
 * ?as=featurelinkshare (T-53) serves the same JSON under a .featurelinkshare name, for TAKX and
 * WinTAK. The name has to be set here: browsers prefer it over a link's `download` attribute.
 */
router.get("/configs/:id/download", (req, res) => {
  try {
    const found = devices.exportFor(access.actorOf(req), req.params.id);
    if (!found) return res.status(404).json({ error: "Config not found." });
    if (!found.config) return res.status(404).json({ error: "This config has no exported display styling yet." });
    devices.sendDownload(res, found, req.query.as);
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

module.exports = router;
