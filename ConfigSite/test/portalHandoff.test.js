/**
 * T-607 (Open in CloudTAK), T-53 (Open in TAKX / WinTAK), T-630 (config QR), T-609 (icon-set revisions) and the vendored
 * library route the QR buttons depend on.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const H = require("./helpers/siteHarness");

const ASSETS = path.join(__dirname, "..", "assets", "configurator");
const LINKS_JS = path.join(ASSETS, "featurelink-links.js");
const CAPS = "/api/featurelink/configs/capabilities";

function loadLinks() {
  const sandbox = { TextEncoder, btoa: (s) => Buffer.from(s, "binary").toString("base64") };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(LINKS_JS, "utf-8"), sandbox, { filename: "featurelink-links.js" });
  return sandbox.FeatureLinkLinks;
}

function decodeFragment(href) {
  const m = href.match(/#featurelink-import=([A-Za-z0-9_-]+)$/);
  assert.ok(m, `no import fragment in ${href}`);
  return JSON.parse(Buffer.from(m[1], "base64url").toString("utf-8"));
}

const CONFIG = {
  v: 2,
  url: "https://services.arcgis.com/abc/arcgis/rest/services/Hydrants/FeatureServer/0",
  layer: { name: "Hydrants — Nord", opacity: 1, visible: true },
  sym: { t: "s", c: "#ff0000", sh: "circle" },
  freq: { iv: 300, u: "s" },
};

// ---------------------------------------------------------------------------
// featurelink-links.js
// ---------------------------------------------------------------------------

test("cloudtakImportUrl round-trips the config through the URL fragment, including non-ASCII", () => {
  const L = loadLinks();
  const href = L.cloudtakImportUrl("https://cloudtak.example.com/", CONFIG);
  assert.ok(href.startsWith("https://cloudtak.example.com/#featurelink-import="), href);
  assert.ok(!href.includes("?"), "the config must not ride in the query string (it would reach server logs)");
  assert.deepStrictEqual(decodeFragment(href), CONFIG);
});

test("cloudtakImportUrl keeps a path prefix and refuses unusable bases or configs", () => {
  const L = loadLinks();
  assert.ok(L.cloudtakImportUrl("https://example.com/cloudtak", CONFIG).startsWith("https://example.com/cloudtak/#"));
  assert.strictEqual(L.cloudtakImportUrl("http://cloudtak.example.com", CONFIG), null);
  assert.strictEqual(L.cloudtakImportUrl("javascript:alert(1)", CONFIG), null);
  assert.strictEqual(L.cloudtakImportUrl("", CONFIG), null);
  assert.strictEqual(L.cloudtakImportUrl("https://cloudtak.example.com", { v: 2 }), null, "a config with no layer url is useless to CloudTAK");
});

test("configQrPayload is the plain JSON text and reports whether it fits a QR", () => {
  const L = loadLinks();
  const small = L.configQrPayload(CONFIG);
  assert.strictEqual(small.text, JSON.stringify(CONFIG));
  assert.strictEqual(small.bytes, Buffer.byteLength(small.text, "utf-8"));
  assert.strictEqual(small.fits, true);

  const big = L.configQrPayload({ ...CONFIG, popup: { flds: Array.from({ length: 400 }, (_, i) => `field_${i}`) } });
  assert.strictEqual(big.fits, false);
  assert.strictEqual(L.QR_BYTE_LIMIT, 2900);
});

test("TAKX is the first desktop client and the WinTAK entry recommends it", () => {
  const clients = loadLinks().DESKTOP_CLIENTS;
  assert.strictEqual(clients.map((c) => c.id).join(), "takx,wintak");
  assert.strictEqual(clients[0].label, "Open in TAKX");
  assert.match(clients[0].nextStep, /Open file/, "TAKX has no automatic import, so the page must say how to open the file");
  assert.strictEqual(clients[1].label, "Open in WinTAK");
  assert.match(clients[1].nextStep, /TAKX 5\.8 is recommended/);
});

test("the configurator has a button for every desktop client", () => {
  const html = fs.readFileSync(path.join(ASSETS, "index.html"), "utf-8");
  for (const c of loadLinks().DESKTOP_CLIENTS) assert.ok(html.includes(`id="open-${c.id}-btn"`), c.id);
});

test("the configurator's own QR byte limit matches the shared helper", () => {
  const html = fs.readFileSync(path.join(ASSETS, "index.html"), "utf-8");
  assert.match(html, /const QR_BYTE_LIMIT = 2900;/);
});

// ---------------------------------------------------------------------------
// HTTP: vendor + links scripts, capabilities
// ---------------------------------------------------------------------------

let srv;
test.before(async () => {
  delete process.env.FEATURELINK_CLOUDTAK_URL;
  H.resetStore();
  srv = await H.listen(H.buildApp());
});
test.after(async () => {
  delete process.env.FEATURELINK_CLOUDTAK_URL;
  if (srv) await srv.close();
  H.resetStore();
});

test("the vendored QR and Excel libraries are actually served (every QR button needs them)", async () => {
  for (const file of ["qrcode-1.4.4.min.js", "xlsx-0.20.3.full.min.js"]) {
    const res = await H.request({ url: srv.url, path: `/configurator/vendor/${file}`, as: "alice" });
    assert.strictEqual(res.status, 200, file);
    assert.match(res.headers["content-type"], /javascript/);
    assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
  }
  const notListed = await H.request({ url: srv.url, path: "/configurator/vendor/VENDOR.md", as: "alice" });
  assert.strictEqual(notListed.status, 404);
  const traversal = await H.request({ url: srv.url, path: "/configurator/vendor/..%2Findex.html", as: "alice" });
  assert.strictEqual(traversal.status, 404);
});

test("the shared hand-off script is served", async () => {
  const res = await H.request({ url: srv.url, path: "/configurator/featurelink-links.js", as: "alice" });
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /FeatureLinkLinks/);
});

test("every page that draws a QR or a CloudTAK link loads the scripts it uses", () => {
  const pages = {
    "views/home.html": ["qrcode-1.4.4.min.js", "featurelink-links.js"],
    "assets/configurator/index.html": ["qrcode-1.4.4.min.js", "featurelink-links.js"],
  };
  for (const [rel, scripts] of Object.entries(pages)) {
    const text = fs.readFileSync(path.join(__dirname, "..", rel), "utf-8");
    for (const s of scripts) assert.ok(text.includes(`/configurator/`) && text.includes(s), `${rel} must load ${s}`);
  }
});

test("a desktop hand-off downloads the saved config as a .featurelinkshare file", async () => {
  const L = loadLinks();
  const name = 'Hydrants — "Nord"/1';
  const saved = await H.request({
    url: srv.url, path: "/api/featurelink/admin/datasets", method: "POST", as: "root", admin: true, csrf: H.VALID_CSRF,
    json: { name, source_type: "url", source_url: CONFIG.url, state: {}, exported_config: CONFIG },
  });
  assert.strictEqual(saved.status, 200, saved.text);

  const sharing = await H.request({
    url: srv.url, path: `/api/featurelink/admin/datasets/${saved.json.id}/sharing`, method: "PUT", as: "root", admin: true, csrf: H.VALID_CSRF,
    json: { everyone: true, groups: [] },
  });
  assert.strictEqual(sharing.status, 200, sharing.text);

  const share = await H.request({ url: srv.url, path: L.shareDownloadUrl(saved.json.id), as: "alice" });
  assert.strictEqual(share.status, 200);
  assert.strictEqual(share.headers["content-disposition"], `attachment; filename="${L.shareFileName(name)}"`);
  assert.match(L.shareFileName(name), /^[A-Za-z0-9._-]+\.featurelinkshare$/);
  assert.match(share.headers["content-type"], /^application\/octet-stream/);
  assert.deepStrictEqual(JSON.parse(share.text), CONFIG);

  // The plain Download is unchanged, and an unknown value falls back to it.
  for (const q of ["", "?as=exe"]) {
    const plain = await H.request({ url: srv.url, path: `/api/featurelink/configs/${saved.json.id}/download${q}`, as: "alice" });
    assert.match(plain.headers["content-disposition"], /\.json"$/);
    assert.deepStrictEqual(plain.json, CONFIG);
  }

  const anon = await H.request({ url: srv.url, path: L.shareDownloadUrl(saved.json.id), as: null });
  assert.strictEqual(anon.status, 401);
});

test("capabilities expose no CloudTAK link until one is configured", async () => {
  const res = await H.request({ url: srv.url, path: CAPS, as: "alice" });
  assert.strictEqual(res.json.cloudtakUrl, null);
});

test("FEATURELINK_CLOUDTAK_URL is normalised; non-https values are ignored", async () => {
  process.env.FEATURELINK_CLOUDTAK_URL = "https://map.example.com/ ";
  try {
    let res = await H.request({ url: srv.url, path: CAPS, as: "alice" });
    assert.strictEqual(res.json.cloudtakUrl, "https://map.example.com");

    process.env.FEATURELINK_CLOUDTAK_URL = "http://map.example.com";
    res = await H.request({ url: srv.url, path: CAPS, as: "alice" });
    assert.strictEqual(res.json.cloudtakUrl, null);

    process.env.FEATURELINK_CLOUDTAK_URL = "https://user:pw@map.example.com";
    res = await H.request({ url: srv.url, path: CAPS, as: "alice" });
    assert.strictEqual(res.json.cloudtakUrl, null);
  } finally {
    delete process.env.FEATURELINK_CLOUDTAK_URL;
  }
});

test("the CloudTAK address can come from client-links.json in the data volume", async () => {
  const clientLinks = require("../services/featurelinkClientLinks.service");
  fs.mkdirSync(path.dirname(clientLinks.SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(clientLinks.SETTINGS_FILE, JSON.stringify({ cloudtakUrl: "https://ct.example.org/app/" }));
  try {
    const res = await H.request({ url: srv.url, path: CAPS, as: "alice" });
    assert.strictEqual(res.json.cloudtakUrl, "https://ct.example.org/app");
  } finally {
    fs.rmSync(clientLinks.SETTINGS_FILE, { force: true });
  }
});

// ---------------------------------------------------------------------------
// T-609: icon-set revisions
// ---------------------------------------------------------------------------

test("regenerating an icon set bumps its revision so open configurators reload the images", () => {
  const svc = require("../services/featurelinkCustomIcons.service");
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5e60000000049454e44ae426082", "hex");
  const admin = { username: "root", isAdmin: true };
  const args = { name: "Hydrant Icons", uid: "a".repeat(64), group: "Hydrant Icons", icons: [{ atakName: "Open.png", bytes: PNG }], actor: admin };

  const first = svc.registerArcgisSet(args);
  assert.ok(first.success, first.error);
  const second = svc.registerArcgisSet(args);
  assert.ok(second.success, second.error);

  assert.strictEqual(second.set.revision, first.set.revision + 1);
  assert.ok(second.set.updated_at, "updated_at is stamped");
  const listed = svc.listCustomIconSets().find((s) => s.name === "Hydrant Icons");
  assert.strictEqual(listed.revision, second.set.revision, "the list the configurator polls carries the revision");
});
