/**
 * "Add to my device": the API behind the FeatureLink page, for any signed-in portal user.
 *
 * Everything comes from the FeatureLink config site, asked for the person who is signed in here
 * (req.authentikUser, set by portalAuth.middleware.js). The site decides what they may see: their
 * own configs and the ones shared with them.
 */

const router = require("express").Router();
const site = require("../services/featurelinkSite.service");

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.authentikUser && req.authentikUser.username) return next();
  res.status(401).json({ error: "Not signed in." });
});

function fail(res, err) {
  if (!(err instanceof site.SiteError)) console.error("[featurelink]", err);
  res.status(err.status || 500).json({ error: err instanceof site.SiteError ? err.message : "Something went wrong." });
}

router.get("/configs", async (req, res) => {
  try {
    const { configs, cloudtakUrl } = await site.ask(req.authentikUser, "/configs");
    res.json({ configs, cloudtakUrl, siteUrl: site.settings().siteUrl });
  } catch (err) {
    fail(res, err);
  }
});

/** ?as=featurelinkshare names the file for TAKX and WinTAK; the JSON inside is the same. */
router.get("/configs/:id/download", async (req, res) => {
  try {
    if (!/^[a-f0-9]{1,64}$/i.test(req.params.id)) return res.status(404).json({ error: "Config not found." });
    const { name, config } = await site.ask(req.authentikUser, `/configs/${req.params.id}`);
    const safeName = String(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    const share = req.query.as === "featurelinkshare";
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.${share ? "featurelinkshare" : "json"}"`);
    if (!share) return res.json(config);
    res.type("application/octet-stream");
    res.send(Buffer.from(JSON.stringify(config), "utf8"));
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
