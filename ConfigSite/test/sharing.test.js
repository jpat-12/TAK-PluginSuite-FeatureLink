/** Who sees what once an admin shares a config, on the site and through TAK Portal's API. */

const test = require("node:test");
const assert = require("node:assert");
const H = require("./helpers/siteHarness");

const DS = "/api/featurelink/admin/datasets";
const TOKEN = "t".repeat(64);
const CONFIG = { v: 2, url: "https://services.arcgis.com/abc/arcgis/rest/services/Hydrants/FeatureServer/0" };

let srv;
test.before(async () => {
  process.env.FEATURELINK_PORTAL_TOKEN = TOKEN;
  H.resetStore();
  srv = await H.listen(H.buildApp());
});
test.after(async () => {
  delete process.env.FEATURELINK_PORTAL_TOKEN;
  await srv.close();
  H.resetStore();
});

const call = (o) => H.request({ url: srv.url, csrf: H.VALID_CSRF, ...o });
const root = { as: "root", admin: true };

async function create(who, name, extra = {}) {
  const res = await call({
    ...who, method: "POST", path: DS,
    json: { name, source_type: "url", source_url: CONFIG.url, state: {}, exported_config: CONFIG, ...extra },
  });
  assert.strictEqual(res.status, 200, res.text);
  return res.json.id;
}
const share = (who, id, json) => call({ ...who, method: "PUT", path: `${DS}/${id}/sharing`, json });
const names = async (who) =>
  (await call({ ...who, path: "/api/featurelink/configs" })).json.configs.map((c) => c.name);

test("only an admin can share, and the request needs a CSRF token", async () => {
  const id = await create({ as: "alice" }, "Alice shares");
  const everyone = { everyone: true, groups: [] };
  assert.strictEqual((await share({ as: "alice" }, id, everyone)).status, 403);
  assert.strictEqual((await share({ ...root, csrf: undefined }, id, everyone)).status, 403);
  assert.ok(!(await names({ as: "bob" })).includes("Alice shares"));
  assert.strictEqual((await share(root, id, everyone)).status, 200);
  assert.ok((await names({ as: "bob" })).includes("Alice shares"));
});

test("sharing with a group reaches only its members, and stops when sharing stops", async () => {
  const id = await create(root, "Medics only");
  assert.strictEqual((await share(root, id, { everyone: false, groups: ["medics"] })).status, 200);
  const medic = { as: "mia", groups: ["medics"] };
  assert.ok((await names(medic)).includes("Medics only"));
  assert.ok(!(await names({ as: "bob", groups: ["medic"] })).includes("Medics only"));
  assert.strictEqual((await call({ as: "bob", path: `${DS}/${id}` })).status, 404);
  assert.strictEqual((await call({ as: "bob", path: `/api/featurelink/configs/${id}/download` })).status, 404);

  assert.strictEqual((await share(root, id, { everyone: false, groups: [] })).status, 200);
  assert.ok(!(await names(medic)).includes("Medics only"));
});

test("a shared config is read-only for everyone but admins, its maker included", async () => {
  const id = await create({ as: "alice" }, "Locked");
  await share(root, id, { everyone: true, groups: [] });
  for (const who of [{ as: "alice" }, { as: "bob" }]) {
    const opened = await call({ ...who, path: `${DS}/${id}` });
    assert.strictEqual(opened.status, 200);
    assert.strictEqual(opened.json.can_edit, false);
    const save = await call({ ...who, method: "POST", path: DS, json: { id, name: "Changed", source_type: "url", state: {} } });
    assert.strictEqual(save.status, 403);
    assert.strictEqual((await call({ ...who, method: "DELETE", path: `${DS}/${id}` })).status, 403);
  }
  const asBob = await call({ as: "bob", path: `${DS}/${id}` });
  assert.ok(!("created_by" in asBob.json) && !("sharing" in asBob.json));

  const byAdmin = await call({ ...root, method: "POST", path: DS, json: { id, name: "Renamed", source_type: "url", source_url: CONFIG.url, state: {}, exported_config: CONFIG } });
  assert.strictEqual(byAdmin.status, 200, byAdmin.text);
  const after = await call({ ...root, path: `${DS}/${id}` });
  assert.strictEqual(after.json.created_by, "alice", "an admin's edit must not take the config over");
  assert.strictEqual(after.json.sharing.everyone, true, "an edit must not stop the sharing");
});

test("a config can't be made shared by saving it", async () => {
  await create({ as: "alice" }, "Sneaky", { sharing: { everyone: true, groups: [] } });
  assert.ok(!(await names({ as: "bob" })).includes("Sneaky"));
});

test("an uploaded file can't be shared", async () => {
  const id = await create(root, "Roster", { source_type: "file", source_url: null, exported_config: null });
  assert.strictEqual((await share(root, id, { everyone: true, groups: [] })).status, 400);
});

test("one person's icon-set list doesn't name another person's private configs", async () => {
  await create({ as: "alice" }, "Alice's secret layer", { state: { cfg: { sym: { iconset: "Hydrants" } } } });
  const usage = await call({ as: "bob", path: "/api/featurelink/admin/custom-icons/usage" });
  assert.strictEqual(usage.status, 200);
  assert.ok(!usage.text.includes("secret layer"));
});

test("group names are listed for admins only", async () => {
  assert.strictEqual((await call({ as: "bob", path: "/api/featurelink/share-groups" })).status, 403);
  assert.strictEqual((await call({ ...root, path: "/api/featurelink/share-groups" })).status, 200);
});

const portal = (path, json, token = TOKEN) =>
  H.request({ url: srv.url, method: "POST", path: `/api/portal${path}`, origin: null, headers: { authorization: `Bearer ${token}` }, json });

test("TAK Portal gets what the named person may load, never more", async () => {
  const own = await create({ as: "carol" }, "Carol's own");
  const other = await create({ as: "dave" }, "Dave's own");
  const carol = { username: "carol", groups: [] };
  const listed = (await portal("/configs", carol)).json.configs;
  assert.ok(listed.some((c) => c.id === own && c.mine));
  assert.ok(!listed.some((c) => c.id === other));
  assert.deepStrictEqual((await portal(`/configs/${own}`, carol)).json, { name: "Carol's own", config: CONFIG });
  assert.strictEqual((await portal(`/configs/${other}`, carol)).status, 404);
  // Claiming the admin group must not open everyone's private configs.
  const asAdmin = { username: "root", groups: ["authentik Admins"] };
  assert.strictEqual((await portal(`/configs/${other}`, asAdmin)).status, 404);
});

test("TAK Portal's API refuses a wrong token, and every token when none is set", async () => {
  const body = { username: "carol", groups: [] };
  assert.strictEqual((await portal("/configs", body, "x".repeat(64))).status, 401);
  assert.strictEqual((await H.request({ url: srv.url, path: "/api/portal/configs", as: "root", admin: true })).status, 401);
  assert.strictEqual((await portal("/configs", { groups: [] })).status, 400);
  delete process.env.FEATURELINK_PORTAL_TOKEN;
  try {
    for (const t of [TOKEN, "undefined", ""]) assert.strictEqual((await portal("/configs", body, t)).status, 401);
  } finally {
    process.env.FEATURELINK_PORTAL_TOKEN = TOKEN;
  }
});
