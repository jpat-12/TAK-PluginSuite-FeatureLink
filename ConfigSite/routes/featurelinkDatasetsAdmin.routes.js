/**
 * The API behind the Display Configurator and the home page: list, save, open, share and delete
 * configs. Who may do what is decided in featurelinkAccess.service.js. A config the caller may not
 * see answers 404, not 403, so ids can't be probed (C-03).
 */

const router = require("express").Router();

const datasetsSvc = require("../services/featurelinkDatasets.service");
const auditSvc = require("../services/auditLog.service");
const { toSafeApiError } = require("../services/apiErrorPayload.service");
const access = require("../services/featurelinkAccess.service");
const { requireCsrf } = require("../services/featurelinkCsrf.service");
const { noStore } = require("../services/featurelinkHttp.service");
const { rateLimit } = require("../services/featurelinkRateLimit.service");

// A Web Map import saves one config per layer in quick succession, so the burst is generous.
const saveLimit = rateLimit("config-save", 120, 60_000);
const MAX_CONFIGS_PER_USER = 200;

router.use(noStore);

function auditUserOf(req) {
  return req.authentikUser;
}

/** GET /api/featurelink/admin/datasets: the caller's own configs, or everyone's for an admin. */
router.get("/", (req, res) => {
  const actor = access.requireActor(req, res);
  if (!actor) return;
  try {
    const visible = datasetsSvc.listDatasets().filter((d) => access.canAccessRecord(actor, d));
    res.json({
      ok: true,
      datasets: visible.map((d) => (actor.isAdmin ? d : { ...d, created_by: undefined })),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: toSafeApiError(err) });
  }
});

/**
 * POST /api/featurelink/admin/datasets — body: { id?, name, source_type, source_url,
 *   file_name, state, exported_config?, file_content_b64? }
 */
router.post("/", requireCsrf, saveLimit, (req, res) => {
  const actor = access.requireDisplayEditor(req, res);
  if (!actor) return;
  try {
    const data = req.body || {};
    if (!String(data.name || "").trim()) {
      return res.status(400).json({ ok: false, error: "name is required" });
    }

    const existingId = data.id ? String(data.id).trim() : "";
    if (existingId) {
      const existing = datasetsSvc.loadDataset(existingId);
      if (!existing) {
        // Appendix D §2.1: a client-chosen id for a record that does not exist used to skip the
        // ownership branch entirely and create the record at that id — letting a user pre-squat
        // the id another user's already-shared QR link will later resolve to.
        return res.status(400).json({
          ok: false,
          error: "Unknown config id. Omit `id` to create a new config; ids are assigned by the server.",
        });
      }
      if (!access.canAccessRecord(actor, existing)) {
        return res.status(403).json({ ok: false, error: "Only the creator (or an admin) can edit this config." });
      }
      if (!access.canEditRecord(actor, existing)) {
        return res.status(403).json({ ok: false, error: access.SHARED_LOCKED });
      }
    } else if (!actor.isAdmin) {
      const owned = datasetsSvc.listDatasets().filter((d) => access.isOwner(actor, d)).length;
      if (owned >= MAX_CONFIGS_PER_USER) {
        return res.status(409).json({ ok: false, error: `You have ${owned} configs, which is the limit. Delete some first.` });
      }
    }

    const record = datasetsSvc.saveDataset(data, actor.username);

    auditSvc.logEvent({
      actor: auditUserOf(req),
      request: { method: req.method, path: req.originalUrl || req.path, ip: req.ip },
      action: "FEATURELINK_DATASET_SAVED",
      targetType: "featurelink_dataset",
      targetId: record.id,
      details: { name: record.name, sourceType: record.source_type },
    });

    res.json(record);
  } catch (err) {
    // Was `err.message` verbatim, which leaked absolute container paths and errno detail out of
    // the fs layer — the only handler in the file that did not use toSafeApiError.
    res.status(400).json({ ok: false, error: toSafeApiError(err) });
  }
});

/**
 * GET /api/featurelink/admin/datasets/:id — full record (state + exported_config)
 * DELETE /api/featurelink/admin/datasets/:id
 */
router.get("/:id", (req, res) => {
  const actor = access.requireActor(req, res);
  if (!actor) return;
  try {
    const record = datasetsSvc.loadDataset(req.params.id);
    if (!record) return res.status(404).json({ ok: false, error: "not found" });
    if (!access.canViewRecord(actor, record)) return res.status(404).json({ ok: false, error: "not found" });
    // can_edit tells the configurator whether Save updates this config or makes the caller's own copy.
    const canEdit = access.canEditRecord(actor, record);
    if (!access.canAccessRecord(actor, record)) {
      delete record.created_by;
      delete record.sharing;
    }
    res.json({ ...record, can_edit: canEdit });
  } catch (err) {
    res.status(500).json({ ok: false, error: toSafeApiError(err) });
  }
});

router.delete("/:id", requireCsrf, (req, res) => {
  const actor = access.requireDisplayEditor(req, res);
  if (!actor) return;
  try {
    const record = datasetsSvc.loadDataset(req.params.id);
    if (!record) return res.status(404).json({ ok: false, error: "not found" });
    if (!access.canAccessRecord(actor, record)) {
      return res.status(403).json({ ok: false, error: "Only the creator (or an admin) can delete this config." });
    }
    if (!access.canEditRecord(actor, record)) {
      return res.status(403).json({ ok: false, error: access.SHARED_LOCKED });
    }

    datasetsSvc.deleteDataset(req.params.id);

    auditSvc.logEvent({
      actor: auditUserOf(req),
      request: { method: req.method, path: req.originalUrl || req.path, ip: req.ip },
      action: "FEATURELINK_DATASET_DELETED",
      targetType: "featurelink_dataset",
      targetId: req.params.id,
      details: {},
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: toSafeApiError(err) });
  }
});

/**
 * PUT /api/featurelink/admin/datasets/:id/sharing, admins only. Body: { everyone, groups }.
 * { everyone: false, groups: [] } stops sharing.
 */
router.put("/:id/sharing", requireCsrf, (req, res) => {
  const actor = access.requireAdmin(req, res);
  if (!actor) return;
  try {
    if (!datasetsSvc.loadDataset(req.params.id)) return res.status(404).json({ ok: false, error: "not found" });
    const record = datasetsSvc.setSharing(req.params.id, req.body || {});
    auditSvc.logEvent({
      actor: auditUserOf(req),
      request: { method: req.method, path: req.originalUrl || req.path, ip: req.ip },
      action: "FEATURELINK_DATASET_SHARED",
      targetType: "featurelink_dataset",
      targetId: record.id,
      details: record.sharing,
    });
    res.json({ ok: true, sharing: record.sharing });
  } catch (err) {
    res.status(400).json({ ok: false, error: toSafeApiError(err) });
  }
});

/**
 * GET /api/featurelink/admin/datasets/:id/file — raw uploaded file bytes (file-sourced datasets)
 */
router.get("/:id/file", (req, res) => {
  const actor = access.requireActor(req, res);
  if (!actor) return;
  try {
    const record = datasetsSvc.loadDataset(req.params.id);
    if (!record) return res.status(404).end();
    if (!access.canAccessRecord(actor, record)) return res.status(404).end();

    const filePath = datasetsSvc.getDatasetFilePath(req.params.id);
    if (!filePath) return res.status(404).end();

    // Was `inline; filename="${record.file_name}"` with no sanitization: a `"` in the stored name
    // spoofed the download filename and a CR/LF threw ERR_INVALID_CHAR inside sendFile() for a
    // trivially reachable unhandled 500. Serving it `inline` with no nosniff also made a stored
    // HTML payload same-origin XSS on a sniffing browser.
    const safeName = String(record.file_name || "dataset").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "dataset";
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "application/octet-stream");

    // sendFile() reports errors asynchronously to next(err), outside any surrounding try/catch,
    // which on a portal with no error middleware is a hanging request. Handle it here.
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) res.status(500).json({ ok: false, error: toSafeApiError(err) });
      else if (err) res.destroy();
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: toSafeApiError(err) });
  }
});

module.exports = router;
