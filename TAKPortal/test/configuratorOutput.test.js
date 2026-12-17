/**
 * T-629: the Display Configurator's OUTPUT, which every client consumes.
 *
 * `exported_config` (what Download, Open in ATAK, Open in CloudTAK and the config QR serve) is
 * built in the browser by buildUrlConfigExport() and stored verbatim by the server, so nothing
 * server-side ever checked its shape. These tests run the real builders, extracted from the
 * shipped index.html, against a known configurator state and pin the wire format described in
 * CONFIG-FORMAT.md (Mode 2 "v":2 compact config) and the Mode 3 "Export Config JSON" document.
 */

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const vm = require("node:vm");

const { mainScript, extractFunction, extractConst } = require("./helpers/scriptExtract");

const HTML = path.join(__dirname, "..", "assets", "featurelink-configurator", "index.html");
const SRC = mainScript(HTML);

const FUNCTIONS = [
  "resolveUsericonPath", "hexToRgba", "buildSymbologyExport", "buildCotMappingCompact",
  "buildFreqCompact", "buildUrlConfigExport", "buildQRPayload", "buildExportPayload",
  "pickerExtractFeatureLayers", "pickerSelectedLayers", "customIconsetVersion", "customIconsetsSignature",
];
const CONSTS = ["SHAPE_TO_ESRI_SMS", "QR_BYTE_LIMIT", "state"];

/** A fresh sandbox per test: the builders read the page-global `state` and `iconManifest`. */
function load() {
  const parts = [
    ...CONSTS.map((n) => extractConst(SRC, n)),
    "let iconManifest = null;",
    ...FUNCTIONS.map((n) => extractFunction(SRC, n)),
    `globalThis.api = {
      get state() { return state; },
      setManifest(m) { iconManifest = m; },
      ${FUNCTIONS.join(", ")}, QR_BYTE_LIMIT,
    };`,
  ];
  const sandbox = { window: { location: { origin: "https://portal.example.com" } }, console };
  vm.createContext(sandbox);
  vm.runInContext(parts.join("\n\n"), sandbox, { filename: "configurator-extract.js" });
  return sandbox.api;
}

/** JSON round trip: strips the vm realm's prototypes so deepStrictEqual compares plain data. */
const plain = (v) => JSON.parse(JSON.stringify(v));

const LAYER_URL = "https://services.arcgis.com/abc/arcgis/rest/services/Hydrants/FeatureServer/0";
const MANIFEST = {
  iconsets: [
    { name: "Fire", uid: "f".repeat(64), defaultGroup: "Fire Icons", icons: ["Open.png", "Closed.png"], groups: { "Closed.png": "Closed Group" } },
    { name: "TAK-UserIcons", icons: ["x.png"] }, // no uid: not an ATAK custom iconset
    { name: "Uploaded", uid: "u".repeat(8), defaultGroup: "Other", icons: ["a_b.png"], atakNames: { "a_b.png": "a b.png" }, custom: true },
  ],
};

function withLayer(api) {
  const s = api.state;
  s.featureLayerUrl = LAYER_URL;
  s.fileName = "Hydrants";
  s.rows = [{ STATUS: "Open" }, { STATUS: "Closed" }];
  s.fields = [{ name: "STATUS", type: "string" }, { name: "NAME", type: "string" }];
  s.cfg.layer.name = "Hydrants";
  s.cfg.popup.title = "NAME";
  s.cfg.popup.fields = [
    { name: "STATUS", alias: "Status", visible: true },
    { name: "NAME", alias: "NAME", visible: true },
    { name: "SECRET", alias: "SECRET", visible: false },
  ];
  return s;
}

// ---------------------------------------------------------------------------
// The extraction itself
// ---------------------------------------------------------------------------

test("every builder under test is found in the shipped page and parses on its own", () => {
  for (const n of FUNCTIONS) assert.doesNotThrow(() => new vm.Script(extractFunction(SRC, n)), n);
  for (const n of CONSTS) assert.doesNotThrow(() => new vm.Script(extractConst(SRC, n)), n);
});

// ---------------------------------------------------------------------------
// Mode 2 (exported_config) — what every client imports
// ---------------------------------------------------------------------------

test("a fresh layer exports the documented Mode 2 defaults", () => {
  const api = load();
  withLayer(api);
  const out = plain(api.buildUrlConfigExport());
  assert.deepStrictEqual(out, {
    v: 2,
    url: LAYER_URL,
    layer: { name: "Hydrants", opacity: 1, visible: true },
    // New datasets start on the Advanced renderer with no field, values or rules.
    sym: { t: "adv", f: "", vs: [], r: [] },
    lbl: null,
    // Aliases equal to the field name collapse to the bare name; hidden fields are left out.
    popup: { t: "NAME", flds: [["STATUS", "Status"], "NAME"] },
    // 180 s is the configurator's default recommended refresh.
    freq: { iv: 180, u: "s" },
  });
});

test("Advanced renderer: values and rules carry the resolved ATAK usericon path", () => {
  const api = load();
  api.setManifest(MANIFEST);
  const s = withLayer(api);
  s.cfg.symbology.advanced.field = "STATUS";
  s.cfg.symbology.advanced.valueSymbols = [
    { value: "Open", count: 1, symbol: { mode: "icon", iconset: "Fire", icon: "Open.png", color: "#00ff00", shape: "circle" } },
    { value: "Closed", count: 1, symbol: { mode: "icon", iconset: "Fire", icon: "Closed.png", color: "#ff0000", shape: "square" } },
    { value: "Unknown", count: 0, symbol: { mode: "shape", iconset: "", icon: "", color: "#888888", shape: "x" } },
  ];
  s.cfg.symbology.advanced.rules = [
    { field: "NAME", op: "contains", value: "Main", label: "", symbol: { mode: "icon", iconset: "Uploaded", icon: "a_b.png", color: "#123456", shape: "circle" } },
  ];
  const sym = plain(api.buildUrlConfigExport().sym);
  assert.deepStrictEqual(sym, {
    t: "adv",
    f: "STATUS",
    vs: [
      { v: "Open", c: "#00ff00", sh: "circle", m: "icon", is: "Fire", ic: "Open.png", up: `${"f".repeat(64)}/Fire Icons/Open.png` },
      // A per-file group overrides the set's default group.
      { v: "Closed", c: "#ff0000", sh: "square", m: "icon", is: "Fire", ic: "Closed.png", up: `${"f".repeat(64)}/Closed Group/Closed.png` },
      { v: "Unknown", c: "#888888", sh: "x", m: "shape", is: "", ic: "", up: null },
    ],
    // A custom set's stored (sanitised) file name maps back to the name ATAK registered.
    r: [{ f: "NAME", o: "contains", v: "Main", c: "#123456", sh: "circle", m: "icon", is: "Uploaded", ic: "a_b.png", up: "uuuuuuuu/Other/a b.png" }],
  });
});

test("Advanced renderer: exported_config keeps 40 values (the QR-only compact mode keeps 20)", () => {
  const api = load();
  const s = withLayer(api);
  s.cfg.symbology.advanced.field = "STATUS";
  s.cfg.symbology.advanced.valueSymbols = Array.from({ length: 55 }, (_, i) => ({
    value: `v${i}`, count: 1, symbol: { mode: "shape", color: "#000000", shape: "circle", iconset: "", icon: "" },
  }));
  assert.strictEqual(api.buildUrlConfigExport().sym.vs.length, 40);
  s.featureLayerUrl = null; // compact mode is the file-source QR
  assert.strictEqual(JSON.parse(api.buildQRPayload("compact")).sym.vs.length, 20);
});

test("an icon with no ATAK uid (bundled TAK-UserIcons) exports up:null so clients fall back", () => {
  const api = load();
  api.setManifest(MANIFEST);
  const s = withLayer(api);
  s.cfg.symbology.type = "icon";
  s.cfg.symbology.icon = { iconset: "TAK-UserIcons", icon: "x.png", size: 32, opacity: 0.5 };
  assert.deepStrictEqual(plain(api.buildUrlConfigExport().sym), { t: "ic", is: "TAK-UserIcons", ic: "x.png", up: null, sz: 32, op: 0.5 });
});

test("legacy renderer types keep their compact shapes", () => {
  const api = load();
  const s = withLayer(api);
  const sym = () => plain(api.buildUrlConfigExport().sym);

  s.cfg.symbology.type = "simple";
  assert.deepStrictEqual(sym(), { t: "s", c: "#0078d4", oc: "#ffffff", sz: 8, sh: "circle", op: 0.85 });

  s.cfg.symbology.type = "uniqueValue";
  s.cfg.symbology.field = "STATUS";
  s.cfg.symbology.uniqueValues = Array.from({ length: 35 }, (_, i) => ({ value: `u${i}`, color: "#111111" }));
  assert.strictEqual(sym().uv.length, 30, "unique values are capped at 30");
  assert.deepStrictEqual(sym().uv[0], { v: "u0", c: "#111111" });

  s.cfg.symbology.type = "classBreaks";
  s.cfg.symbology.classBreaks = [{ min: 0, max: 10, color: "#00ff00" }];
  assert.deepStrictEqual(sym(), { t: "cb", f: "STATUS", cb: [{ mn: 0, mx: 10, c: "#00ff00" }] });

  s.cfg.symbology.type = "rulesBased";
  s.cfg.symbology.rulesBased.rules = [{ field: "STATUS", op: "=", value: "Open", color: "#00ff00", shape: "star" }];
  assert.deepStrictEqual(sym(), { t: "rb", rules: [{ f: "STATUS", o: "=", v: "Open", c: "#00ff00", sh: "star" }], dc: "#888888" });
});

test("labels, CoT mapping and refresh are emitted only when set", () => {
  const api = load();
  const s = withLayer(api);
  s.cfg.updateFrequency.intervalValue = 0;
  let out = plain(api.buildUrlConfigExport());
  assert.ok(!("cm" in out), "an untouched CoT mapping adds nothing");
  assert.ok(!("freq" in out), "refresh off is omitted, not sent as 0");
  assert.strictEqual(out.lbl, null);

  s.cfg.labels = { ...s.cfg.labels, enabled: true, field: "NAME", fontSize: 14, color: "#ffff00", bold: true, italic: false };
  s.cfg.cotMapping = { uidFields: ["GLOBALID"], typeFields: [], callsignFields: ["NAME", "STATUS"], remarksFields: [] };
  s.cfg.updateFrequency = { intervalValue: 5, intervalUnit: "min" };
  out = plain(api.buildUrlConfigExport());
  assert.deepStrictEqual(out.lbl, { f: "NAME", sz: 14, c: "#ffff00", b: true, i: false });
  assert.deepStrictEqual(out.cm, { uf: ["GLOBALID"], cf: ["NAME", "STATUS"] });
  assert.deepStrictEqual(out.freq, { iv: 5, u: "min" });
});

test("a Web Map renderer override travels with the config", () => {
  const api = load();
  const s = withLayer(api);
  s.rendererOverrideForExport = { renderer: { type: "simple" }, uid: "abc", group: "Hydrants Icons" };
  assert.deepStrictEqual(plain(api.buildUrlConfigExport().rendererOverride), s.rendererOverrideForExport);
});

// ---------------------------------------------------------------------------
// QR payload modes
// ---------------------------------------------------------------------------

test("QR 'URL + Config' is exactly the stored exported_config", () => {
  const api = load();
  withLayer(api);
  assert.strictEqual(api.buildQRPayload("urlcfg"), JSON.stringify(api.buildUrlConfigExport()));
});

test("QR modes fall back when their source is missing", () => {
  const api = load();
  const s = withLayer(api);
  assert.strictEqual(api.buildQRPayload("link"), api.buildQRPayload("compact"), "no saved id: link falls back to compact");
  s.savedDatasetId = "0123abcd";
  assert.strictEqual(api.buildQRPayload("link"), "https://portal.example.com/featurelink-configs/configurator?load=0123abcd");
  s.featureLayerUrl = null;
  assert.strictEqual(api.buildQRPayload("urlcfg"), api.buildQRPayload("compact"), "no layer URL: url+config falls back to compact");
  assert.strictEqual(JSON.parse(api.buildQRPayload("compact")).v, 1);
});

test("a default layer config fits comfortably inside one QR code", () => {
  const api = load();
  withLayer(api);
  assert.ok(Buffer.byteLength(api.buildQRPayload("urlcfg"), "utf-8") < api.QR_BYTE_LIMIT);
});

// ---------------------------------------------------------------------------
// Mode 3 (Export Config JSON)
// ---------------------------------------------------------------------------

test("Export Config JSON carries the Esri renderer translation and the refresh flag", () => {
  const api = load();
  const s = withLayer(api);
  s.cfg.symbology.advanced.field = "STATUS";
  s.cfg.symbology.advanced.rules = [
    { field: "COUNT", op: ">=", value: "10", label: "", symbol: { mode: "shape", color: "#ff0000", shape: "diamond", size: 10, opacity: 1 } },
    { field: "NAME", op: "≠", value: "x", label: "Not x", symbol: { mode: "shape", color: "#00ff00", shape: "square", size: 6, opacity: 0.5 } },
  ];
  const out = plain(api.buildExportPayload());
  assert.strictEqual(out._version, "1.1");
  assert.strictEqual(out.featureLayerUrl, LAYER_URL);
  assert.deepStrictEqual(out.updateFrequency, { enabled: true, intervalValue: 180, intervalUnit: "s" });
  assert.deepStrictEqual(out.popup.fields, [{ field: "STATUS", alias: "Status" }, { field: "NAME", alias: "NAME" }]);

  const r = out.symbology;
  assert.strictEqual(r.type, "rule-based");
  assert.strictEqual(r.rules[0].where, "COUNT >= 10", "numeric values are not quoted");
  assert.deepStrictEqual(r.rules[0].symbol, { type: "esriSMS", color: [255, 0, 0, 255], size: 10, style: "esriSMSDiamond" });
  assert.strictEqual(r.rules[1].where, "NAME <> 'x'", "≠ becomes SQL <>");
  assert.strictEqual(r.rules[1].label, "Not x");
  assert.deepStrictEqual(r.rules[1].symbol.color, [0, 255, 0, 128]);
});

test("hexToRgba scales opacity to 0-255", () => {
  const api = load();
  assert.deepStrictEqual(plain(api.hexToRgba("#0078d4", 0.85)), [0, 120, 212, 217]);
});

// ---------------------------------------------------------------------------
// T-627 / T-609 helpers
// ---------------------------------------------------------------------------

test("Web Map dissect: only the ticked layers are brought over, in map order", () => {
  const api = load();
  const layers = plain(api.pickerExtractFeatureLayers({
    operationalLayers: [
      { title: "Roads", url: "https://x.example.com/arcgis/rest/services/R/FeatureServer/0" },
      { title: "Group", layers: [
        { title: "Hydrants", url: "https://x.example.com/arcgis/rest/services/H/FeatureServer/2/" },
        { title: "Tiles", layerType: "ArcGISTiledMapServiceLayer", url: "https://x.example.com/arcgis/rest/services/T/MapServer" },
      ] },
      { title: "Parcels", url: "https://x.example.com/arcgis/rest/services/P/MapServer/1",
        layerDefinition: { drawingInfo: { renderer: { type: "simple" } } } },
    ],
  }));
  assert.deepStrictEqual(layers.map((l) => l.title), ["Roads", "Hydrants", "Parcels"]);
  assert.strictEqual(layers[1].url.endsWith("/FeatureServer/2"), true, "trailing slash trimmed");

  assert.deepStrictEqual(plain(api.pickerSelectedLayers(layers, [2, 0])).map((l) => l.title), ["Roads", "Parcels"]);
  assert.deepStrictEqual(plain(api.pickerSelectedLayers(layers, [])), []);
  assert.deepStrictEqual(plain(api.pickerSelectedLayers(layers, [7, -1, 1.5])), [], "out-of-range indexes are ignored");
});

test("icon-set watch: the signature changes only when a set is added, removed or revised", () => {
  const api = load();
  const a = { name: "A", icons: ["1.png"], revision: 1, updated_at: "2026-01-01T00:00:00.000Z" };
  const b = { name: "B", icons: ["1.png", "2.png"], revision: 3, updated_at: "2026-01-02T00:00:00.000Z" };
  const sig = api.customIconsetsSignature([a, b]);
  assert.strictEqual(api.customIconsetsSignature([b, a]), sig, "order does not matter");
  assert.notStrictEqual(api.customIconsetsSignature([a, { ...b, revision: 4 }]), sig, "a regenerate is a change");
  assert.notStrictEqual(api.customIconsetsSignature([a]), sig, "a delete is a change");
  assert.strictEqual(api.customIconsetVersion({}), "", "sets from an older module have no version");
});
