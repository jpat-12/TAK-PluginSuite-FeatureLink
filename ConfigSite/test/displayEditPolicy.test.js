/**
 * Who may save: everyone signed in by default, admins only with FEATURELINK_DISPLAY_EDITORS=admins.
 *
 * Users: alice is an ordinary signed-in user; root is a FeatureLink admin.
 */

const test = require("node:test");
const assert = require("node:assert");

const H = require("./helpers/siteHarness");
const DS = "/api/featurelink/admin/datasets";
const ICONS = "/api/featurelink/admin/custom-icons";
const CAPS = "/api/featurelink/configs/capabilities";
const CSRF = H.VALID_CSRF;

let srv;

test.before(async () => {
  process.env.FEATURELINK_DISPLAY_EDITORS = "admins";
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

test("admins policy: a non-admin cannot save a display config", async () => {
  const res = await saveAs("alice", false, "Alice tries");
  assert.strictEqual(res.status, 403);
  assert.match(res.json.error, /admins/i);
  // Nothing was written.
  const list = await H.request({ url: srv.url, path: DS, as: "root", admin: true });
  assert.ok(!list.json.datasets.some((d) => d.name === "Alice tries"));
});

test("admins policy: an admin can save and delete", async () => {
  const saved = await saveAs("root", true, "Admin layer");
  assert.strictEqual(saved.status, 200, saved.text);
  const del = await H.request({ url: srv.url, method: "DELETE", path: `${DS}/${saved.json.id}`, as: "root", admin: true, csrf: CSRF });
  assert.strictEqual(del.status, 200);
});

test("admins policy: a non-admin cannot delete, even a config they created before the policy changed", async () => {
  process.env.FEATURELINK_DISPLAY_EDITORS = "everyone";
  const created = await saveAs("alice", false, "Alice legacy");
  assert.strictEqual(created.status, 200, created.text);
  process.env.FEATURELINK_DISPLAY_EDITORS = "admins";

  const del = await H.request({ url: srv.url, method: "DELETE", path: `${DS}/${created.json.id}`, as: "alice", csrf: CSRF });
  assert.strictEqual(del.status, 403);
  // Reading their own record is still allowed: only changes are admin-only.
  const read = await H.request({ url: srv.url, path: `${DS}/${created.json.id}`, as: "alice" });
  assert.strictEqual(read.status, 200);
});

test("admins policy: a non-admin cannot upload, generate or delete icon sets", async () => {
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

test("admins policy: reading stays open to every logged-in user", async () => {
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

test("without a setting, everyone signed in can save; an unknown value means admins only", async () => {
  try {
    delete process.env.FEATURELINK_DISPLAY_EDITORS;
    assert.strictEqual((await saveAs("alice", false, "Alice allowed")).status, 200);
    process.env.FEATURELINK_DISPLAY_EDITORS = "evryone";
    assert.strictEqual((await saveAs("alice", false, "Alice typo")).status, 403);
  } finally {
    process.env.FEATURELINK_DISPLAY_EDITORS = "admins";
  }
});

test("capabilities tell the page whether to offer Save", async () => {
  const asUser = await H.request({ url: srv.url, path: CAPS, as: "alice" });
  assert.strictEqual(asUser.status, 200);
  assert.strictEqual(asUser.json.canEditDisplay, false);

  const asAdmin = await H.request({ url: srv.url, path: CAPS, as: "root", admin: true });
  assert.strictEqual(asAdmin.json.canEditDisplay, true);

  const anon = await H.request({ url: srv.url, path: CAPS, as: null });
  assert.strictEqual(anon.status, 401);
});
