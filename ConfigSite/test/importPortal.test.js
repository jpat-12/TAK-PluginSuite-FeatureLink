/** Moving saved configs over from the TAK Portal module. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const H = require("./helpers/siteHarness");
const { importPortal } = require("../scripts/import-portal");
const datasets = require("../services/featurelinkDatasets.service");

const LIVE = "a1".repeat(16);
const FILE = "b2".repeat(16);
let from;

test.before(() => {
  H.resetStore();
  from = fs.mkdtempSync(path.join(os.tmpdir(), "fl-import-"));
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(from, rel)), { recursive: true });
    fs.writeFileSync(path.join(from, rel), typeof body === "string" ? body : JSON.stringify(body));
  };
  put(`datasets/${LIVE}/record.json`, { id: LIVE, name: "Hydrants", created_by: "alice", source_type: "url", state: {}, exported_config: { v: 2, url: "https://example.org/0" } });
  put(`datasets/${FILE}/record.json`, { id: FILE, name: "Roster", created_by: "alice", source_type: "file", state: {} });
  put(`datasets/${FILE}/data.bin`, "a,b\n1,2\n");
  put(`datasets/${"c3".repeat(16)}/record.json`, "{ broken");
  put("datasets/not-an-id/record.json", { name: "x" });
  put("custom-icons/manifest.json", [{ name: "Local Set", uid: "u" }, { name: "../../evil", uid: "e" }]);
  put("custom-icons/Local Set/a.png", "png");
});
test.after(() => {
  H.resetStore();
  fs.rmSync(from, { recursive: true, force: true });
});

test("configs keep their id and maker; only the ones devices could load become shared", (t) => {
  t.mock.method(console, "error", () => {});
  assert.deepStrictEqual(importPortal(from), { configs: 2, iconSets: 1 });
  const live = datasets.loadDataset(LIVE);
  assert.strictEqual(live.created_by, "alice");
  assert.deepStrictEqual(live.sharing, { everyone: true, groups: [] });
  assert.strictEqual(datasets.loadDataset(FILE).sharing.everyone, false);
  assert.strictEqual(fs.readFileSync(datasets.getDatasetFilePath(FILE), "utf8"), "a,b\n1,2\n");
});

test("a second run leaves later changes alone", (t) => {
  t.mock.method(console, "error", () => {});
  datasets.setSharing(LIVE, { everyone: false, groups: ["medics"] });
  assert.deepStrictEqual(importPortal(from), { configs: 0, iconSets: 0 });
  assert.deepStrictEqual(datasets.loadDataset(LIVE).sharing, { everyone: false, groups: ["medics"] });
});
