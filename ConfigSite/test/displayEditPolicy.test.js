/**
 * T-632: only admins change layer display, unless the operator opts back into the older
 * "owners" policy with FEATURELINK_DISPLAY_EDITORS=owners.
 *
 * Users: alice is an ordinary logged-in portal user; root holds page.featurelink_configs.
 */

const test = require("node:test");
const assert = require("node:assert");

const H = require("./helpers/portalHarness");
const DS = "/api/featurelink/admin/datasets";
const ICONS = "/api/featurelink/admin/custom-icons";
const CAPS = "/api/featurelink/configs/capabilities";
const CSRF = H.VALID_CSRF;

let srv;

test.before(async () => {
  delete process.env.FEATURELINK_DISPLAY_EDITORS;
  H.resetStore();
  srv = await H.listen(H.buildApp());
});
test.after(async () => {
  delete process.env.FEATURELINK_DISPLAY_EDITORS;
  if (srv) await srv.close();
  H.resetStore();
});

function saveAs(who, admin, name, extra = {}) {
  return H.request({
    url: srv.url, method: "POST", path: DS, as: who, admin, csrf: CSRF,
    json: { name, source_type: "file", state: { cfg: {} }, ...extra },
  });
}

test("default policy: a non-admin cannot save a display config", async () => {
  const res = await saveAs("alice", false, "Alice tries");
  assert.strictEqual(res.status, 403);
  assert.match(res.json.error, /admins/i);
  // Nothing was written.
  const list = await H.request({ url: srv.url, path: DS, as: "root", admin: true });
  assert.ok(!list.json.datasets.some((d) => d.name === "Alice tries"));
});

test("default policy: an admin can save and delete", async () => {
  const saved = await saveAs("root", true, "Admin layer");
  assert.strictEqual(saved.status, 200, saved.text);
  const del = await H.request({ url: srv.url, method: "DELETE", path: `${DS}/${saved.json.id}`, as: "root", admin: true, csrf: CSRF });
  assert.strictEqual(del.status, 200);
});

test("default policy: a non-admin cannot delete, even a config they created under the old policy", async () => {
  process.env.FEATURELINK_DISPLAY_EDITORS = "owners";
  const created = await saveAs("alice", false, "Alice legacy");
  assert.strictEqual(created.status, 200, created.text);
  delete process.env.FEATURELINK_DISPLAY_EDITORS;

  const del = await H.request({ url: srv.url, method: "DELETE", path: `${DS}/${created.json.id}`, as: "alice", csrf: CSRF });
  assert.strictEqual(del.status, 403);
  // Reading their own record is still allowed: only changes are admin-only.
  const read = await H.request({ url: srv.url, path: `${DS}/${created.json.id}`, as: "alice" });
  assert.strictEqual(read.status, 200);
});

test("default policy: a non-admin cannot upload, generate or delete icon sets", async () => {
  // Upload is refused before multer runs, so no multipart body is needed to prove it.
  const upload = await H.request({ url: srv.url, method: "POST", path: ICONS, as: "alice", csrf: CSRF });
  assert.strictEqual(upload.status, 403);

  const gen = await H.request({
    url: srv.url, method: "POST", path: `${ICONS}/from-arcgis`, as: "alice", csrf: CSRF,
    json: { url: "https://services.arcgis.com/x/arcgis/rest/services/y/FeatureServer/0" },
  });
  assert.strictEqual(gen.status, 403);

  const del = await H.request({ url: srv.url, method: "DELETE", path: `${ICONS}/Anything`, as: "alice", csrf: CSRF });
  assert.strictEqual(del.status, 403);
});

test("default policy: reading stays open to every logged-in user", async () => {
  const icons = await H.request({ url: srv.url, path: ICONS, as: "alice" });
  assert.strictEqual(icons.status, 200);
  const configs = await H.request({ url: srv.url, path: "/api/featurelink/configs", as: "alice" });
  assert.strictEqual(configs.status, 200);
});

test("CSRF is still checked first: a non-admin without a token gets 403 from CSRF, not a policy hint", async () => {
  const res = await H.request({ url: srv.url, method: "POST", path: DS, as: "alice", json: { name: "x" } });
  assert.strictEqual(res.status, 403);
  assert.doesNotMatch(String(res.json && res.json.error), /admins/i);
});

test("FEATURELINK_DISPLAY_EDITORS=owners restores the older behaviour", async () => {
  process.env.FEATURELINK_DISPLAY_EDITORS = "owners";
  try {
    const res = await saveAs("alice", false, "Alice allowed");
    assert.strictEqual(res.status, 200, res.text);
  } finally {
    delete process.env.FEATURELINK_DISPLAY_EDITORS;
  }
});

test("an unrecognised policy value fails closed to admins only", async () => {
  process.env.FEATURELINK_DISPLAY_EDITORS = "everyone";
  try {
    const res = await saveAs("alice", false, "Alice typo");
    assert.strictEqual(res.status, 403);
  } finally {
    delete process.env.FEATURELINK_DISPLAY_EDITORS;
  }
});

test("capabilities tell the page whether to offer Save", async () => {
  const asUser = await H.request({ url: srv.url, path: CAPS, as: "alice" });
  assert.strictEqual(asUser.status, 200);
  assert.strictEqual(asUser.json.canEditDisplay, false);
  assert.strictEqual(asUser.json.displayEditors, "admins");

  const asAdmin = await H.request({ url: srv.url, path: CAPS, as: "root", admin: true });
  assert.strictEqual(asAdmin.json.canEditDisplay, true);

  const anon = await H.request({ url: srv.url, path: CAPS, as: null });
  assert.strictEqual(anon.status, 401);
});

test("a missing res.locals.perm never grants edit rights", async () => {
  const res = await H.request({
    url: srv.url, method: "POST", path: DS, as: "root", admin: true, permMissing: true, csrf: CSRF,
    json: { name: "No perm fn" },
  });
  assert.strictEqual(res.status, 403);
});
