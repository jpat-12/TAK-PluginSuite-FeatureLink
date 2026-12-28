/**
 * Serves the Display Configurator (assets/configurator/) and the pinned libraries both pages use.
 * It issues the CSRF cookie the configurator's own requests echo back.
 *
 * Infra-TAK/ has an older, separate copy of the configurator. A fix here does not reach it.
 */

const express = require("express");
const path = require("path");

const router = express.Router();
const { issueCsrfCookie } = require("../services/featurelinkCsrf.service");
const { pageSecurityHeaders } = require("../services/featurelinkHttp.service");
const { rateLimit } = require("../services/featurelinkRateLimit.service");
const ASSETS_DIR = path.join(__dirname, "..", "assets", "configurator");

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

// Only the pinned libraries are served; VENDOR.md and anything else in the folder is not.
const VENDOR_FILES = new Set(["leaflet-1.9.4.css", "leaflet-1.9.4.min.js", "qrcode-1.4.4.min.js", "xlsx-0.20.3.full.min.js"]);
// Generous per-user limit: a page load needs a handful of these, and the browser caches them.
const assetLimit = rateLimit("configurator-assets", 300, 60_000);

router.get("/vendor/:file", assetLimit, (req, res) => {
  if (!VENDOR_FILES.has(req.params.file)) return res.status(404).end();
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=604800, immutable");
  res.type(req.params.file.endsWith(".css") ? "text/css" : "application/javascript");
  res.sendFile(path.join(ASSETS_DIR, "vendor", req.params.file), (err) => {
    if (err && !res.headersSent) res.status(404).end();
    else if (err) res.destroy();
  });
});

// Shared hand-off helpers ("Open in CloudTAK" links, config QR payloads) used by the configurator
// and the home page. Short cache: it changes with the module, unlike the pinned vendor files.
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
