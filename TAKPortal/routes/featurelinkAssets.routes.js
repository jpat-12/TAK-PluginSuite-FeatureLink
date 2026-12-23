/** The two scripts the FeatureLink page loads: the QR library and the hand-off helpers. */

const path = require("path");
const router = require("express").Router();

const DIR = path.join(__dirname, "..", "assets", "featurelink");
const FILES = new Set(["qrcode-1.4.4.min.js", "featurelink-links.js"]);

router.get("/:file", (req, res) => {
  if (!FILES.has(req.params.file)) return res.status(404).end();
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.type("application/javascript");
  res.sendFile(path.join(DIR, req.params.file), (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

module.exports = router;
