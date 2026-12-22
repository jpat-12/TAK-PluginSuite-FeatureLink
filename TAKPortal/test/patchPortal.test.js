"use strict";
// patch-portal.js against small stand-ins for TAK Portal's own files. They are hand-written in
// the shape of the 1.3 and 2.x files, not copied from upstream. test/upstream/check-upstream.sh
// runs the same patcher against real TAK Portal releases.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const SCRIPT = path.join(__dirname, "..", "patch-portal.js");
const FILES = [
  "server.js",
  "services/permissions.registry.js",
  "services/portalAuth.middleware.js",
  "views/partials/sidebar.ejs",
];

function portal({ v2 = true, edit = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fl-portal-"));
  const section = v2 ? "operations" : "administration";
  const text = {
    "package.json": JSON.stringify({ version: v2 ? "2.1.12" : "1.3.40" }),
    "services/permissions.registry.js": `const PERMISSIONS = {
  pages: {
    data_package: {
      id: "page.data_package",
      section: "${section}",
    },
    plugin_manager: {
      id: "page.plugin_manager",
      section: "configuration",
${v2 ? "      editorVisible: false,\n" : ""}    },
  },
};
function required(path) {
  const p = path;
  if (p === "/plugins" || p.startsWith("/plugins/")) return [];
  if (p.startsWith("/api/plugins")) return ["page.plugin_manager"];
  return null;
}
module.exports = { PERMISSIONS, required };
`,
    "services/portalAuth.middleware.js": `module.exports = (normalizedPath, isPluginDownloadApi) => {
      const isAllowedNonAdminPath =
        normalizedPath === "/setup-my-device" ||
${v2 ? '        normalizedPath === "/map" ||\n' : ""}        isPluginDownloadApi;
      return isAllowedNonAdminPath;
};
`,
    "server.js": `const labels = [
${v2 ? '    ["/plugin-manager", "Plugin Manager"],\n' : ""}];
app.use("/api/plugins", requirePermission("page.plugin_manager"), require("./routes/plugins.routes"));

app.get("/plugin-manager", requirePermission("page.plugin_manager"), async (req, res) => {});
`,
    "views/partials/sidebar.ejs": `<%
  const canSee${v2 ? "Operations" : "Admin"}Section =
    _perm("page.data_package") ||
    canSeeMouNav;
%>
            <% if (canSeeMouNav) { %>
              <a href="/mou">MOU Documents</a>
            <% } %>
            <a href="/plugins" class="x">ATAK Plugins</a>
${v2 ? '      <% } else { %>\n        <a href="/plugins" class="x">ATAK Plugins</a>\n' : ""}`,
  };
  for (const [rel, body] of Object.entries({ ...text, ...edit })) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof body === "function" ? body(text[rel]) : body);
  }
  return dir;
}
const read = (dir) => Object.fromEntries(FILES.map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

for (const v2 of [false, true]) {
  const name = v2 ? "2.x" : "1.3";
  test(`${name}: a second run changes nothing, and --remove restores every byte`, () => {
    const dir = portal({ v2 });
    const before = read(dir);
    assert.equal(run(dir).status, 0);
    const once = read(dir);
    for (const f of FILES) assert.notEqual(once[f], before[f], f);
    assert.equal(run(dir).status, 0);
    assert.deepEqual(read(dir), once);
    assert.equal(run("--remove", dir).status, 0);
    assert.deepEqual(read(dir), before);
  });

  test(`${name}: field pages are open to any signed-in user, the admin page is not`, () => {
    const dir = portal({ v2 });
    run(dir);
    const { PERMISSIONS, required } = require(path.join(dir, "services/permissions.registry.js"));
    const allowed = require(path.join(dir, "services/portalAuth.middleware.js"));
    for (const p of ["/featurelink", "/api/featurelink/configs", "/featurelink-configs/configurator/",
      "/api/featurelink/admin/datasets", "/api/featurelink/admin/custom-icons"]) {
      assert.deepEqual(required(p), [], p);
      assert.equal(allowed(p, false), true, p);
    }
    assert.deepEqual(required("/featurelink-configs"), ["page.featurelink_configs"]);
    assert.equal(allowed("/featurelink-configs", false), false);
    // Must land in a section this version's permission editor shows.
    assert.equal(PERMISSIONS.pages.featurelink_configs.section, v2 ? "operations" : "administration");
  });
}

test("2.x: the link shows in both the admin and the field-user sidebar", () => {
  const dir = portal();
  run(dir);
  const sidebar = read(dir)["views/partials/sidebar.ejs"];
  assert.equal(sidebar.match(/<a href="\/featurelink"/g).length, 2);
});

test("one missing anchor: exit 1, every problem named, no file touched", () => {
  const dir = portal({ edit: { "views/partials/sidebar.ejs": "<nav></nav>\n" } });
  const before = read(dir);
  for (const args of [[dir], ["--check", dir]]) {
    const r = run(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /2\.1\.12.*Nothing was changed/);
    assert.match(r.stderr, /sidebar\.ejs: could not find the ATAK Plugins link/);
    assert.deepEqual(read(dir), before);
  }
});

test("--check writes nothing", () => {
  const dir = portal();
  const before = read(dir);
  assert.equal(run("--check", dir).status, 0);
  assert.deepEqual(read(dir), before);
});

test("hooks written by older installers are replaced, not doubled", () => {
  const legacy = portal({ v2: false });
  const p = (f) => path.join(legacy, f);
  const sub = (f, a, b) => fs.writeFileSync(p(f), fs.readFileSync(p(f), "utf8").replace(a, () => b));
  sub("services/permissions.registry.js", "    plugin_manager: {", `    featurelink_configs: {
      id: "page.featurelink_configs",
      label: "FeatureLink Configs",
      section: "administration",
    },
    plugin_manager: {`);
  sub("services/permissions.registry.js", '  if (p.startsWith("/api/plugins"))', `  // FeatureLink Configs module: /featurelink (browse/download) is open to any
  // logged-in user, not just admins.
  if (p.startsWith("/api/featurelink/configs")) return [];
  if (p === "/featurelink" || p.startsWith("/featurelink/")) return [];
  if (p.startsWith("/api/plugins"))`);
  sub("services/portalAuth.middleware.js", "        isPluginDownloadApi;", `        normalizedPath === "/featurelink" ||
        normalizedPath.startsWith("/api/featurelink/configs") ||
        isPluginDownloadApi;`);
  sub("server.js", 'app.get("/plugin-manager"', `app.get("/featurelink-configs", requirePermission("page.featurelink_configs"), (req, res) =>
  res.render("featurelink-configs")
);
app.get("/featurelink", (req, res) => res.render("featurelink"));

app.get("/plugin-manager"`);
  sub("server.js", '\n\napp.get(', `
app.use("/api/featurelink/admin/datasets", require("./routes/featurelinkDatasetsAdmin.routes"));
app.use("/api/featurelink", require("./routes/featurelinkBrowse.routes"));

app.get(`);
  sub("views/partials/sidebar.ejs", "\n    canSeeMouNav;", '\n    _perm("page.featurelink_configs") ||\n    canSeeMouNav;');
  sub("views/partials/sidebar.ejs", '\n            <a href="/plugins"', `
            <% if (_perm("page.featurelink_configs")) { %>
              <a href="/featurelink-configs">FeatureLink Configs</a>
            <% } %>
            <a href="/featurelink" class="x">FeatureLink</a>
            <a href="/plugins"`);
  const fresh = portal({ v2: false });
  run(legacy);
  run(fresh);
  assert.deepEqual(read(legacy), read(fresh));
});

test("CRLF files stay CRLF", () => {
  const dir = portal({ edit: { "server.js": (t) => t.replace(/\n/g, "\r\n") } });
  const before = read(dir);
  run(dir);
  assert.doesNotMatch(read(dir)["server.js"], /[^\r]\n/);
  run("--remove", dir);
  assert.deepEqual(read(dir), before);
});
