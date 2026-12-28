/**
 * Read-only API for TAK Portal's "add to my device" section (TAKPortal/ in this repository).
 *
 * TAK Portal's server calls it, never a browser. It proves itself with FEATURELINK_PORTAL_TOKEN and
 * names the person it is asking for, whom TAK Portal has already signed in through Authentik. The
 * token can read what any person could load on a device. It can't change anything, can't see a
 * private config without naming its owner, and never gets admin reach.
 */

const crypto = require("crypto");
const express = require("express");

const devices = require("../services/featurelinkDevices.service");
const clientLinks = require("../services/featurelinkClientLinks.service");
const { toSafeApiError } = require("../services/apiErrorPayload.service");
const { noStore } = require("../services/featurelinkHttp.service");
const { rateLimit } = require("../services/featurelinkRateLimit.service");

const router = express.Router();
const MIN_TOKEN_LENGTH = 32;

function tokenMatches(req) {
  const expected = process.env.FEATURELINK_PORTAL_TOKEN || "";
  const sent = /^Bearer (.+)$/.exec(req.headers.authorization || "");
  if (expected.length < MIN_TOKEN_LENGTH || !sent) return false;
  const digest = (s) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(digest(sent[1]), digest(expected));
}

router.use(noStore);
router.use((req, res, next) => {
  if (tokenMatches(req)) return next();
  res.status(401).json({ error: "Not authorized." });
});
router.use(express.json({ limit: "64kb" }));
router.use((req, res, next) => {
  const { username, groups } = req.body || {};
  if (typeof username !== "string" || !username || !Array.isArray(groups)) {
    return res.status(400).json({ error: "username and groups are required." });
  }
  req.authentikUser = { username, groups: groups.filter((g) => typeof g === "string") };
  req.deviceUser = devices.asDeviceUser(req.authentikUser);
  next();
});
router.use(rateLimit("portal", 300, 60_000));

router.post("/configs", (req, res) => {
  try {
    res.json({ configs: devices.listFor(req.deviceUser), cloudtakUrl: clientLinks.cloudtakUrl() });
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

router.post("/configs/:id", (req, res) => {
  try {
    const found = devices.exportFor(req.deviceUser, req.params.id);
    if (!found || !found.config) return res.status(404).json({ error: "Config not found." });
    res.json(found);
  } catch (err) {
    res.status(500).json({ error: toSafeApiError(err) });
  }
});

module.exports = router;
