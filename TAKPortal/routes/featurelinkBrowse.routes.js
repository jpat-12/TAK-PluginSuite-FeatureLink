/**
 * FeatureLink Datasets — field-user browse/download API, backing the
 * /featurelink Onboarding page. Any logged-in TAK Portal user can reach this
 * (not just admins) — portalAuth.middleware.js's isAllowedNonAdminPath list
 * and permissions.registry.js's carve-outs are what let a non-admin user
 * through; by the time these handlers run, req.authentikUser is already
 * guaranteed set. No separate token/auth of our own — the user's normal
 * portal session (Authentik-backed) is the only gate.
 *
 * Reads the same dataset store the ported FeatureLink Display Configurator
 * (Administration → FeatureLink Configs) saves to. Serves each dataset's
 * exported_config verbatim — the Mode 3 plugin-ready JSON the configurator
 * already built at save time — no server-side re-derivation.
 */

const router = require("express").Router();

const datasetsSvc = require("../services/featurelinkDatasets.service");
const { toSafeApiError } = require("../services/apiErrorPayload.service");
const access = require("../services/featurelinkAccess.service");
const clientLinks = require("../services/featurelinkClientLinks.service");
const { noStore } = require("../services/featurelinkHttp.service");

router.use(noStore);

/**
 * Appendix D §2.1: the header comment asserted `req.authentikUser` "is already guaranteed set",
 * but no handler in this file ever read or asserted it — a future mount-order change would have
 * served every saved config anonymously. Asserted for real now.
 */
router.use((req, res, next) => {
  if (!access.requireActor(req, res)) return;
  next();
});

/**
 * GET /api/featurelink/configs/capabilities
 * What the calling user may do here, and which other clients the portal can hand a config to.
 * The pages use it to hide Save/Delete for users who cannot change layer display (T-632) and to
 * show "Open in CloudTAK" only when a CloudTAK address is configured (T-607). The server-side
 * checks in the admin routes stay the real guard; this only drives the UI.
 */
router.get("/configs/capabilities", (req, res) => {
  const actor = access.actorOf(req, res);
  res.json({
    ok: true,
    canEditDisplay: access.canEditDisplay(actor),
    displayEditors: access.displayEditPolicy(),
    cloudtakUrl: clientLinks.cloudtakUrl(),
  });
});

/** GET /api/featurelink/configs */
router.get("/configs", (req, res) => {
  try {
    const configs = datasetsSvc.listDatasets().map((d) => ({
      id: d.id,
      name: d.name,
      sourceType: d.source_type,
      updatedAt: d.updated_at,
      hasLiveLayer: !!d.has_export,
      fieldCount: d.field_count,
      featureCount: d.feature_count,
    }));
    res.json({ configs });
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

/**
 * GET /api/featurelink/configs/:id/download
 * Returns the saved exported_config (Mode 3 plugin-ready JSON) verbatim.
 *
 * ?as=featurelinkshare (T-53) serves the same JSON under a .featurelinkshare name, for "Open in
 * TAKX" / "Open in WinTAK". The name has to be set here: browsers prefer it over a link's
 * `download` attribute. octet-stream stops a browser from "correcting" the extension to .json.
 */
router.get("/configs/:id/download", (req, res) => {
  try {
    const record = datasetsSvc.loadDataset(req.params.id);
    if (!record) {
      return res.status(404).json({ error: "Config not found." });
    }
    if (!record.exported_config) {
      return res.status(404).json({ error: "This config has no exported display styling yet." });
    }
    const safeName = (record.name || "config").replace(/[^a-zA-Z0-9._-]/g, "_");
    if (req.query.as === "featurelinkshare") {
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}.featurelinkshare"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.type("application/octet-stream");
      return res.send(Buffer.from(JSON.stringify(record.exported_config), "utf-8"));
    }
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.json"`);
    res.json(record.exported_config);
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

module.exports = router;
