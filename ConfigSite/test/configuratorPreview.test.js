/**
 * What the setup page tells its preview about each row: name, position and symbol. Runs the real
 * functions from index.html, as configuratorOutput.test.js does. All data is made up.
 */

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const vm = require("node:vm");

const { mainScript, extractFunction, extractConst } = require("./helpers/scriptExtract");

const SRC = mainScript(path.join(__dirname, "..", "assets", "configurator", "index.html"));
const FUNCTIONS = ["iconUrl", "markerName", "popupFor", "rowPosition", "matchesRule", "symbolResolver", "wkidOf"];
const CONSTS = ["state", "ICONS_BASE", "CUSTOM_ICONS_BASE", "VALUES_SENT", "NO_MATCH_COLOR", "isBlank"];

function load() {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext([
    ...CONSTS.map((n) => extractConst(SRC, n)),
    "let iconManifest = null;",
    ...FUNCTIONS.map((n) => extractFunction(SRC, n)),
    `globalThis.api = { state, ${FUNCTIONS.join(", ")} };`,
  ].join("\n\n"), sandbox);
  return sandbox.api;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("position: Web Mercator, WGS 84, GeoJSON and named columns", () => {
  const api = load();
  const near = (p, lat, lon) => assert.ok(p && Math.abs(p.lat - lat) < 1e-6 && Math.abs(p.lon - lon) < 1e-6, JSON.stringify(p));
  api.state.wkid = 3857;
  near(api.rowPosition({ _x: -9914792.898943, _y: 4865942.279503 }), 40, -89.0661);
  api.state.wkid = 4326;
  near(api.rowPosition({ _x: -89.5, _y: 40.25 }), 40.25, -89.5);
  api.state.wkid = null;
  near(api.rowPosition({ _longitude: -89.5, _latitude: 40.25 }), 40.25, -89.5);
  near(api.rowPosition({ Latitude: "40.25", LONG: "-89.5" }), 40.25, -89.5);
});

test("position: null rather than a guess", () => {
  const api = load();
  assert.strictEqual(api.rowPosition({ name: "no coordinates" }), null);
  assert.strictEqual(api.rowPosition({ lat: "", lon: "" }), null, "blank is not 0,0");
  assert.strictEqual(api.rowPosition({ lat: "n/a", lon: "-89" }), null);
  assert.strictEqual(api.rowPosition({ lat: 400, lon: 10 }), null);
  api.state.wkid = 26916; // a UTM zone
  assert.strictEqual(api.rowPosition({ _x: 300000, _y: 4400000 }), null);
  assert.strictEqual(api.wkidOf({ spatialReference: { wkid: 102100, latestWkid: 3857 } }), 3857);
  assert.strictEqual(api.wkidOf({}), null);
});

test("name: the first chosen column with a value, then tak_callsign, else nothing", () => {
  const api = load();
  api.state.cfg.cotMapping.callsignFields = ["a", "b"];
  assert.strictEqual(api.markerName({ a: "", b: 0, tak_callsign: "T" }), "0");
  assert.strictEqual(api.markerName({ a: null, tak_callsign: "T" }), "T");
  assert.strictEqual(api.markerName({}), "");
});

test("popup: the marker's name and the shown columns, a picked title, and nothing when popups are off", () => {
  const api = load();
  api.state.fields = [{ name: "id" }, { name: "n" }, { name: "crew" }];
  api.state.cfg.cotMapping.callsignFields = ["n"];
  Object.assign(api.state.cfg.popup, { title: "id", fields: [
    { name: "id", alias: "id", visible: false }, { name: "n", alias: "", visible: true }, { name: "crew", alias: "Team", visible: true },
  ] });
  const row = { id: 7, n: "<b>One</b>", crew: null };
  assert.deepStrictEqual(plain(api.popupFor(row)), { title: "<b>One</b>", ownHtml: false, lines: [{ name: "n", value: "<b>One</b>" }, { name: "Team", value: "" }] });
  api.state.cfg.popup.title = "crew";
  assert.strictEqual(api.popupFor(row).title, "<b>One</b>", "an empty title column falls back to the name");
  assert.strictEqual(api.popupFor({ ...row, crew: "Crew 2" }).title, "Crew 2");
  api.state.cfg.popup.enabled = false;
  assert.strictEqual(api.popupFor(row), null);
});

test("symbol per value: values win over rules, and values TAK isn't sent use the rest", () => {
  const api = load();
  const adv = api.state.cfg.symbology.advanced;
  adv.field = "kind";
  adv.valueSymbols = Array.from({ length: 45 }, (_, i) => ({ value: `v${i}`, symbol: { mode: "shape", color: "#111111", shape: "star" } }));
  adv.valueSymbols[1].symbol = { mode: "icon", iconset: "My set", icon: "a b.png", size: 30, opacity: 0.5 };
  adv.rules = [{ field: "n", op: ">=", value: "5", symbol: { mode: "shape", color: "#222222", shape: "x" } }];
  const at = api.symbolResolver();
  assert.deepStrictEqual(plain(at({ kind: "v0", n: 9 })), { mode: "shape", shape: "star", color: "#111111", outlineColor: "#ffffff", size: 8, opacity: 0.85 });
  assert.deepStrictEqual(plain(at({ kind: "v1" })), { mode: "icon", src: "/configurator/icons/My%20set/a%20b.png", size: 30, opacity: 0.5 });
  assert.strictEqual(at({ kind: "other", n: 5 }).color, "#222222");
  assert.strictEqual(at({ kind: "v41" }).color, "#888888");
});

test("symbol for the other kinds", () => {
  const api = load();
  const s = api.state.cfg.symbology;
  s.type = "classBreaks";
  s.field = "n";
  s.classBreaks = [{ min: 0, max: 5, color: "#000001" }, { min: 5, max: 9, color: "#000002" }];
  let at = api.symbolResolver();
  assert.deepStrictEqual([0, 5, 9, 10, ""].map((n) => at({ n }).color), ["#000001", "#000002", "#000002", "#888888", "#888888"]);
  s.type = "uniqueValue";
  s.uniqueValues = [{ value: 7, color: "#000003" }];
  at = api.symbolResolver();
  assert.deepStrictEqual([at({ n: "7" }).color, at({ n: 8 }).color], ["#000003", "#888888"]);
  s.type = "rulesBased";
  s.rulesBased.rules = [{ field: "t", op: "contains", value: "ire", color: "#000004", shape: "cross", size: 9, opacity: 1 }];
  at = api.symbolResolver();
  assert.deepStrictEqual([at({ t: "Fire" }).shape, at({ t: "Smoke" }).shape], ["cross", "circle"]);
  s.type = "simple";
  assert.strictEqual(api.symbolResolver()({}).color, "#0078d4");
});

test("rules compare like the plugins do", () => {
  const { matchesRule } = load();
  assert.ok(matchesRule("5.0", "=", "5"));
  assert.ok(!matchesRule("5.0", "≠", 5));
  assert.ok(matchesRule(null, "is empty", ""));
  assert.ok(matchesRule("abc", "starts with", "ab"));
  assert.ok(!matchesRule("", "<", "5"), "blank is not a number");
  assert.ok(!matchesRule("x", "unknown", "x"));
});
