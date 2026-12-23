/**
 * Brings configs and icon sets over from the TAK Portal module this site replaces.
 *
 *   node scripts/import-portal.js <copy of the portal's data/featurelink-configs>
 *
 * Ids and owners stay the same. Every signed-in user of TAK Portal could load every config, so an
 * imported config that devices can load is shared with everyone; an admin can narrow it afterwards.
 * Anything that is already here is left alone, so running it twice changes nothing.
 */

const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data", "featurelink-configs");
const ID = /^[a-f0-9]{8,64}$/i;
const SET_NAME = /^[a-zA-Z0-9 _-]{1,80}$/;

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);

function importDatasets(from) {
  const source = path.join(from, "datasets");
  let added = 0;
  for (const id of fs.existsSync(source) ? fs.readdirSync(source) : []) {
    const target = path.join(DATA, "datasets", id);
    if (!ID.test(id) || fs.existsSync(target)) continue;
    let record;
    try {
      record = readJson(path.join(source, id, "record.json"), null);
    } catch {
      console.error(`Skipped ${id}: its record.json can't be read.`);
      continue;
    }
    if (!record) continue;
    record.sharing = { everyone: record.source_type === "url" && !!record.exported_config, groups: [] };
    // Built under another name and renamed, so an interrupted import never leaves half a config.
    const partial = `${target}.importing`;
    fs.rmSync(partial, { recursive: true, force: true });
    fs.mkdirSync(partial, { recursive: true });
    const file = path.join(source, id, "data.bin");
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(partial, "data.bin"));
    fs.writeFileSync(path.join(partial, "record.json"), JSON.stringify(record));
    fs.renameSync(partial, target);
    added += 1;
  }
  return added;
}

function importIconSets(from) {
  const source = path.join(from, "custom-icons");
  const target = path.join(DATA, "custom-icons");
  const sets = readJson(path.join(source, "manifest.json"), []);
  const manifest = path.join(target, "manifest.json");
  const have = readJson(manifest, []);
  const names = new Set(have.map((s) => s.name));
  let added = 0;
  for (const set of sets) {
    if (!SET_NAME.test(set.name || "") || names.has(set.name) || !fs.existsSync(path.join(source, set.name))) continue;
    fs.cpSync(path.join(source, set.name), path.join(target, set.name), { recursive: true });
    have.push(set);
    added += 1;
  }
  if (added) {
    fs.writeFileSync(`${manifest}.importing`, JSON.stringify(have, null, 2));
    fs.renameSync(`${manifest}.importing`, manifest);
  }
  return added;
}

function importPortal(from) {
  const result = { configs: importDatasets(from), iconSets: importIconSets(from) };
  const links = path.join(from, "client-links.json");
  const linksTarget = path.join(DATA, "client-links.json");
  if (fs.existsSync(links) && !fs.existsSync(linksTarget)) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.copyFileSync(links, linksTarget);
  }
  return result;
}

module.exports = { importPortal };
if (require.main === module) {
  const from = process.argv[2];
  if (!from || !fs.existsSync(from)) {
    console.error("usage: node scripts/import-portal.js <folder>");
    process.exitCode = 2;
  } else {
    const r = importPortal(from);
    console.log(`Brought over ${r.configs} config(s) and ${r.iconSets} icon set(s) from TAK Portal.`);
  }
}
