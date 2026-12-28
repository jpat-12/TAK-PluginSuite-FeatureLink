/** The map on the setup page: how its settings and library reach the browser, and which names it shows. */

const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const H = require("./helpers/siteHarness");
const { extractFunction, extractConst } = require("./helpers/scriptExtract");
const { createApp } = require("../src/app");
const { USGS_TILES } = require("../src/config");

const ROOT = path.join(__dirname, "..");
const SRC = fs.readFileSync(path.join(ROOT, "public", "setup-map.js"), "utf-8");
const PAGE = fs.readFileSync(path.join(ROOT, "assets", "configurator", "index.html"), "utf-8");

function load() {
  const sandbox = {};
  vm.createContext(sandbox);
  const functions = ["drawnSize", "labelLook", "namesThatFit", "noPositionText"];
  vm.runInContext([
    extractConst(SRC, "LABEL_GAP"),
    ...functions.map((n) => extractFunction(SRC, n)),
    `globalThis.api = { ${functions.join(", ")} };`,
  ].join("\n\n"), sandbox);
  return sandbox.api;
}

const auth = { router: require("express").Router(), requireSession(req, res, next) { req.authentikUser = { username: "alice", groups: [] }; next(); } };

test("the tile address reaches the page only with the signed-in capabilities answer", async () => {
  for (const mapTiles of [USGS_TILES, ""]) {
    const srv = await H.listen(createApp({ mapTiles }, { auth }));
    try {
      const res = await H.request({ url: srv.url, path: "/api/featurelink/configs/capabilities" });
      assert.strictEqual(res.json.mapTiles, mapTiles);
    } finally {
      await srv.close();
    }
  }
  assert.doesNotMatch(PAGE + SRC, /https:\/\/[^\s"'`]*\{z\}/, "no tile address is written into the page");
});

test("Leaflet comes from this site, as the files VENDOR.md records", async () => {
  const vendor = path.join(ROOT, "assets", "configurator", "vendor");
  const notes = fs.readFileSync(path.join(vendor, "VENDOR.md"), "utf-8");
  const srv = await H.listen(H.buildApp());
  try {
    for (const [file, type] of [["leaflet-1.9.4.min.js", /javascript/], ["leaflet-1.9.4.css", /text\/css/]]) {
      const res = await H.request({ url: srv.url, path: `/configurator/vendor/${file}`, as: "alice" });
      assert.strictEqual(res.status, 200);
      assert.match(res.headers["content-type"], type);
      assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
      const digest = crypto.createHash("sha256").update(fs.readFileSync(path.join(vendor, file))).digest("hex");
      assert.ok(notes.includes(`\`${digest}\``), `${file} is not the recorded file`);
      assert.ok(PAGE.includes(`"/configurator/vendor/${file}"`));
    }
  } finally {
    await srv.close();
  }
});

test("the map writes layer data as text only, and tiles get no referrer", () => {
  assert.doesNotMatch(SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|bindPopup|bindTooltip|divIcon/);
  assert.match(SRC, /asking\.referrerPolicy = "no-referrer"/);
  assert.match(SRC, /L\.tileLayer\([^;]*referrerPolicy: "no-referrer"/);
});

test("names: hidden where they would touch a marker or an earlier name", () => {
  const { namesThatFit } = load();
  const spot = (x, y, width = 80) => ({ x, y, r: 10, width });
  const fit = (...spots) => [...namesThatFit(spots, 18)];
  assert.deepStrictEqual(fit(spot(0, 0), spot(0, 100)), [true, true]);
  assert.deepStrictEqual(fit(spot(0, 0), spot(50, 0)), [false, true], "a marker in the way");
  assert.deepStrictEqual(fit(spot(0, 0), spot(-5, 15)), [true, false], "the earlier name wins");
  assert.deepStrictEqual(fit(spot(0, 0, 0), spot(500, 0, 0)), [false, false], "no name, nothing to show");
  assert.deepStrictEqual(fit(spot(-5000, -70), spot(-5000, -40), spot(-4930, -70)), [false, true, true], "left of and above zero too");
});

test("names: 5,000 in one spot stay quick", () => {
  const { namesThatFit } = load();
  const started = performance.now();
  const shown = namesThatFit(Array.from({ length: 5000 }, (_, i) => ({ x: (i * 37) % 300, y: (i * 91) % 300, r: 13, width: 90 })), 18);
  assert.ok(shown.filter(Boolean).length < 100);
  assert.ok(performance.now() - started < 2000);
});

test("sizes and label look", () => {
  const { drawnSize, labelLook } = load();
  assert.strictEqual(drawnSize({ mode: "shape", size: 8 }), 26);
  assert.strictEqual(drawnSize({ mode: "icon", size: 8 }), 24, "an icon is never a speck");
  assert.strictEqual(drawnSize({ mode: "icon", size: 40 }), 40);
  assert.strictEqual(labelLook(null).size, 15);
  const own = labelLook({ fontSize: 12, bold: true, italic: true, color: "#fff", haloColor: "#000", haloSize: 0 });
  assert.match(own.font, /^italic 800 16px /);
  assert.strictEqual(own.haloWidth, 0);
});

test("a layer without points says why", () => {
  const { noPositionText } = load();
  assert.match(noPositionText([{ _geometry_type: "Polygon" }]), /lines or areas\. The map shows points only\./);
  assert.match(noPositionText([{ _geometry_type: "Point" }, { a: 1 }]), /no position/);
});
