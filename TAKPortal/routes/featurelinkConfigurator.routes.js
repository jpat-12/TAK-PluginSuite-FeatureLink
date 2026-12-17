/**
 * Serves the ported FeatureLink Display Configurator (assets/featurelink-configurator/).
 *
 * NOTE (Appendix D §1.3): the previous comment here claimed this asset is the same file
 * Infra-TAK serves "except for its three hardcoded URL references". That is false — the two
 * copies diverge by roughly 2,000 lines (the Portal fork adds the staged wizard, Web Map bulk
 * import, the Icon Sets manager and auto-symbology). Treat them as two products; a fix to one
 * does NOT reach the other.
 *
 * C-10: this route issues the double-submit CSRF cookie the configurator's own fetch() calls
 * echo back in X-FeatureLink-CSRF.
 */

const express = require("express");
const path = require("path");

const router = express.Router();
const { issueCsrfCookie } = require("../services/featurelinkCsrf.service");
const { pageSecurityHeaders } = require("../services/featurelinkHttp.service");
const { rateLimit } = require("../services/featurelinkRateLimit.service");
const ASSETS_DIR = path.join(__dirname, "..", "assets", "featurelink-configurator");

router.get(["/", ""], pageSecurityHeaders, issueCsrfCookie, (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.sendFile(path.join(ASSETS_DIR, "index.html"));
});

// The icon tree is immutable content addressed by name; the parent page is no-store, but these
// 3,771 files must be cacheable or every picker open re-downloads a 208 KB manifest plus icons.
router.use(
  "/icons",
  express.static(path.join(ASSETS_DIR, "icons"), {
    maxAge: "7d",
    dotfiles: "deny",
    index: false,
    setHeaders(res) {
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  })
);

// The vendored browser libraries (qrcode, xlsx — see vendor/VENDOR.md). The configurator and the
// admin hub page load them from /featurelink-configs/configurator/vendor/, but nothing served
// that path, so every QR code threw "QRCode is not defined" and Excel import failed. Only the
// pinned .js files are served; VENDOR.md and anything else in the folder stays private.
const VENDOR_FILES = new Set(["qrcode-1.4.4.min.js", "xlsx-0.20.3.full.min.js"]);
// Generous per-user limit: a page load needs a handful of these, and the browser caches them.
const assetLimit = rateLimit("configurator-assets", 300, 60_000);

router.get("/vendor/:file", assetLimit, (req, res) => {
  if (!VENDOR_FILES.has(req.params.file)) return res.status(404).end();
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=604800, immutable");
  res.type("application/javascript");
  res.sendFile(path.join(ASSETS_DIR, "vendor", req.params.file), (err) => {
    if (err && !res.headersSent) res.status(404).end();
    else if (err) res.destroy();
  });
});

// Shared hand-off helpers ("Open in CloudTAK" links, config QR payloads) used by the configurator
// and both portal pages. Short cache: it changes with the module, unlike the pinned vendor files.
router.get("/featurelink-links.js", assetLimit, (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.type("application/javascript");
  res.sendFile(path.join(ASSETS_DIR, "featurelink-links.js"), (err) => {
    if (err && !res.headersSent) res.status(404).end();
    else if (err) res.destroy();
  });
});

module.exports = router;
