/** The FeatureLink site: puts sign-in in front of the home page, the configurator and their APIs. */

const path = require("path");
const express = require("express");
const { createAuth } = require("./auth");
const { pageHeaders } = require("./headers");
const { message } = require("./pages");
const { issueCsrfCookie } = require("../services/featurelinkCsrf.service");

const ROOT = path.join(__dirname, "..");
// A 25 MB upload as base64 plus the 8 MB of state the datasets service accepts.
const SAVE_BODY_LIMIT = "42mb";

function createApp(config, { auth = createAuth(config) } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.locals.mapTiles = config.mapTiles || "";

  app.get("/healthz", (req, res) => res.type("text").send("ok"));
  app.use("/static", express.static(path.join(ROOT, "public"), { index: false, maxAge: "5m" }));
  app.use("/auth", auth.router);
  app.use("/api/portal", require("../routes/featurelinkPortal.routes"));

  app.use(auth.requireSession);

  app.get("/", issueCsrfCookie, (req, res) => {
    pageHeaders(res);
    res.sendFile(path.join(ROOT, "views", "home.html"));
  });
  app.use("/configurator", require("../routes/featurelinkConfigurator.routes"));
  app.use("/api/featurelink/admin/datasets", express.json({ limit: SAVE_BODY_LIMIT }), require("../routes/featurelinkDatasetsAdmin.routes"));
  app.use("/api/featurelink/admin/custom-icons", express.json({ limit: "10mb" }), require("../routes/featurelinkCustomIcons.routes"));
  app.use("/api/featurelink", require("../routes/featurelinkBrowse.routes"));

  app.use((req, res) => {
    if (req.path.startsWith("/api/")) return res.status(404).json({ ok: false, error: "not found" });
    message(res, 404, "Page not found", "", "Go to FeatureLink");
  });
  app.use((err, req, res, _next) => {
    if (res.headersSent) return res.destroy();
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error("[featurelink]", err);
    const text = { 413: "That is too large to save.", 500: "Something went wrong on the server." };
    res.status(status).json({ ok: false, error: text[status] || "That request isn't valid." });
  });
  return app;
}

module.exports = { createApp };
