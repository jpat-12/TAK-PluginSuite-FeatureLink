/**
 * FeatureLink access control: one place that decides who is calling and what they may touch.
 *
 *   Anyone signed in    creates configs, and edits or deletes their own.
 *   A shared config     can be opened and used by everyone it is shared with. Only admins can change
 *                       it, including when a non-admin made it: an edit reaches every device it was
 *                       shared to.
 *   A FeatureLink admin sees, edits, shares and deletes everything.
 *
 * "Admin" means being in one of the Authentik groups named in FEATURELINK_ADMIN_GROUPS. The groups
 * come from the ID token Authentik signed at sign-in (src/auth.js), never from a request header.
 *
 * Everything fails closed: no user means 401, and a record without an owner is admin-only (C-03).
 */

const DEFAULT_ADMIN_GROUPS = "authentik Admins";

function adminGroups() {
  const raw = process.env.FEATURELINK_ADMIN_GROUPS;
  return String(raw === undefined || raw.trim() === "" ? DEFAULT_ADMIN_GROUPS : raw)
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean);
}

/** @returns {{username: string|null, groups: string[], isAdmin: boolean}} */
function actorOf(req) {
  const user = (req && req.authentikUser) || {};
  const groups = Array.isArray(user.groups) ? user.groups.filter((g) => typeof g === "string") : [];
  const admins = adminGroups();
  return {
    username: user.username || null,
    groups,
    isAdmin: !!user.username && groups.some((g) => admins.includes(g)),
  };
}

/** Resolves the caller, or sends 401 and returns null. */
function requireActor(req, res) {
  const actor = actorOf(req);
  if (!actor.username) {
    res.status(401).json({ ok: false, error: "Not signed in." });
    return null;
  }
  return actor;
}

/** Resolves the caller and requires a FeatureLink admin. Sends 401 or 403 and returns null if not. */
function requireAdmin(req, res) {
  const actor = requireActor(req, res);
  if (!actor) return null;
  if (!actor.isAdmin) {
    res.status(403).json({ ok: false, error: "Only FeatureLink admins can share configs." });
    return null;
  }
  return actor;
}

function isOwner(actor, record) {
  return !!(actor && actor.username && record && record.created_by && record.created_by === actor.username);
}

function sharingOf(record) {
  const s = (record && record.sharing) || {};
  return {
    everyone: s.everyone === true,
    groups: Array.isArray(s.groups) ? s.groups.filter((g) => typeof g === "string") : [],
  };
}

function isShared(record) {
  const s = sharingOf(record);
  return s.everyone || s.groups.length > 0;
}

/** Owner or admin. Covers everything in the record, including the uploaded file. */
function canAccessRecord(actor, record) {
  if (!actor || !record) return false;
  return !!actor.isAdmin || isOwner(actor, record);
}

/** May open and use this config: its owner, an admin, or someone it is shared with. */
function canViewRecord(actor, record) {
  if (canAccessRecord(actor, record)) return true;
  if (!actor || !actor.username || !record) return false;
  // Uploaded files are never shared: only a live layer has anything a device can load.
  if (record.source_type !== "url") return false;
  const s = sharingOf(record);
  return s.everyone || s.groups.some((g) => (actor.groups || []).includes(g));
}

/** May change or delete this config. */
function canEditRecord(actor, record) {
  if (!canAccessRecord(actor, record)) return false;
  return !!actor.isAdmin || !isShared(record);
}

const SHARED_LOCKED =
  "This config is shared, so only a FeatureLink admin can change it. Open it and save to make your own copy.";

/**
 * Who may save configs and icon sets: everyone signed in (default), or admins only with
 * FEATURELINK_DISPLAY_EDITORS=admins. A value that isn't recognised means admins only.
 */
function displayEditPolicy() {
  const raw = String(process.env.FEATURELINK_DISPLAY_EDITORS || "").trim().toLowerCase();
  return raw === "" || raw === "everyone" ? "everyone" : "admins";
}

function canEditDisplay(actor) {
  if (!actor || !actor.username) return false;
  return !!actor.isAdmin || displayEditPolicy() === "everyone";
}

const DISPLAY_EDIT_DENIED =
  "Only FeatureLink admins can change layer display settings. Ask an admin to make this change.";

/** Resolves the caller and requires save rights. Sends 401 or 403 and returns null when refused. */
function requireDisplayEditor(req, res) {
  const actor = requireActor(req, res);
  if (!actor) return null;
  if (!canEditDisplay(actor)) {
    res.status(403).json({ ok: false, error: DISPLAY_EDIT_DENIED });
    return null;
  }
  return actor;
}

module.exports = {
  adminGroups,
  actorOf,
  requireActor,
  requireAdmin,
  isOwner,
  sharingOf,
  isShared,
  canAccessRecord,
  canViewRecord,
  canEditRecord,
  SHARED_LOCKED,
  displayEditPolicy,
  canEditDisplay,
  requireDisplayEditor,
  DISPLAY_EDIT_DENIED,
};
