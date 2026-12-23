#!/usr/bin/env node
"use strict";
/**
 * patch-portal.js: adds (or removes) FeatureLink's hooks in a TAK Portal checkout.
 *
 *   node patch-portal.js [--check|--remove] /path/to/TAK-Portal
 *
 * --check   says whether this TAK Portal version can be patched; writes nothing.
 * --remove  takes every FeatureLink hook out again.
 *
 * Every edit is worked out in memory first. If one anchor is missing, nothing is written, so a
 * TAK Portal release that moved something can't leave the portal half patched. Each insertion
 * sits between "featurelink:begin" / "featurelink:end" comments, so a re-run or a removal finds
 * exactly what was added. Hooks from older installers (which had no markers) are stripped first.
 *
 * Anchors match the shape of the line, not a whole block: matching whole blocks is what broke
 * the installer on TAK Portal 1.3.74 and on every 2.x release.
 */
const fs = require("fs");
const path = require("path");

const js = {
  begin: (id) => `// featurelink:begin ${id}`,
  end: (id) => `// featurelink:end ${id}`,
};
const ejs = {
  begin: (id) => `<%# featurelink:begin ${id} %>`,
  end: (id) => `<%# featurelink:end ${id} %>`,
};

/** Insert `body` (array of lines) before/after every match of `anchor` (a whole-line regex). */
function insert({ id, style, where, anchor, body, all = false, optional = false, needs }) {
  return (src) => {
    const re = new RegExp(anchor.source, all ? "gm" : "m");
    let hits = 0;
    const out = src.replace(re, (line, ...groups) => {
      hits += 1;
      const indent = /^[ \t]*/.exec(line)[0];
      const lines = typeof body === "function" ? body(src, groups) : body;
      const block = [style.begin(id), ...lines, style.end(id)].map((l) => indent + l).join("\n");
      return where === "before" ? `${block}\n${line}` : `${line}\n${block}`;
    });
    if (!hits && !optional) throw new Error(`could not find ${needs}`);
    return out;
  };
}

/** Links made before the config site existed (QR codes, bookmarks) still lead to the same config. */
const OLD_PAGES = [
  'app.get(["/featurelink-configs", "/featurelink-configs/configurator"], (req, res) => {',
  '  const link = require("./services/featurelinkSite.service").settings();',
  '  if (!link) return res.redirect("/featurelink");',
  '  const load = /^[a-f0-9]{1,64}$/i.test(req.query.load || "") ? "/configurator?load=" + req.query.load : "/";',
  "  res.redirect(link.siteUrl + load);",
  "});",
];

const FILES = {
  "services/permissions.registry.js": [
    insert({
      // Goes first in the function so no later, broader /api rule can answer instead.
      id: "access-rules", style: js, where: "before",
      anchor: /^[ \t]*if \(p === "\/plugins" \|\| p\.startsWith\("\/plugins\/"\)\) return \[\];/,
      needs: "the /plugins access rule",
      body: [
        "// Open to any signed-in user. The FeatureLink site decides which configs they see.",
        'if (p === "/featurelink" || p.startsWith("/featurelink/")) return [];',
        'if (p.startsWith("/api/featurelink/configs")) return [];',
        'if (p === "/featurelink-configs" || p.startsWith("/featurelink-configs/")) return [];',
      ],
    }),
  ],
  "services/portalAuth.middleware.js": [
    insert({
      id: "non-admin-paths", style: js, where: "after",
      anchor: /^[ \t]*const isAllowedNonAdminPath =[ \t]*$/,
      needs: "isAllowedNonAdminPath",
      body: [
        '  normalizedPath === "/featurelink" ||',
        '  normalizedPath.startsWith("/featurelink/") ||',
        '  normalizedPath.startsWith("/api/featurelink/configs") ||',
        '  normalizedPath.startsWith("/featurelink-configs") ||',
      ],
    }),
  ],
  "server.js": [
    insert({
      id: "routes", style: js, where: "before",
      anchor: /^app\.use\("\/api\/plugins",/,
      needs: "the /api/plugins mount",
      body: [
        'app.use("/api/featurelink", require("./routes/featurelinkDevices.routes"));',
        'app.use("/featurelink/assets", require("./routes/featurelinkAssets.routes"));',
      ],
    }),
    insert({
      id: "pages", style: js, where: "before",
      anchor: /^app\.get\("\/plugin-manager",/,
      needs: "the /plugin-manager page",
      body: [
        'app.get("/featurelink", (req, res) => res.render("featurelink"));',
        ...OLD_PAGES,
      ],
    }),
    insert({
      // Browser tab titles. Only newer versions have this table, so it is optional.
      id: "titles", style: js, where: "before", optional: true,
      anchor: /^[ \t]*\["\/plugin-manager", "Plugin Manager"\],/,
      body: ['["/featurelink", "FeatureLink"],'],
    }),
  ],
  "views/partials/sidebar.ejs": [
    insert({
      // 1.4 and later show this link in two places: one for admins, one for everyone else.
      id: "user-link", style: ejs, where: "after", all: true,
      anchor: /^[ \t]*<a href="\/plugins" .*$/,
      needs: "the ATAK Plugins link",
      body: [`<a href="/featurelink" class="<%= isActive('/featurelink') ? 'active' : '' %>">FeatureLink</a>`],
    }),
  ],
};

/** Take out marked blocks. */
function stripMarked(src) {
  return src
    .replace(/^[ \t]*\/\/ featurelink:begin (\S+)\n(?:.*\n)*?[ \t]*\/\/ featurelink:end \1\n/gm, "")
    .replace(/^[ \t]*<%# featurelink:begin (\S+) %>\n(?:.*\n)*?[ \t]*<%# featurelink:end \1 %>\n/gm, "");
}

/** Take out what installers up to 2.12.14 wrote, which had no markers. */
function stripLegacy(src) {
  return src
    // permissions.registry.js
    .replace(/^[ \t]*featurelink_configs: \{\n(?:[ \t]+\w+: .*\n)+[ \t]*\},\n/gm, "")
    .replace(/^[ \t]*\/\/ FeatureLink Configs module: .*\n(?:[ \t]*\/\/ .*\n)*/gm, "")
    .replace(/^[ \t]*if \(p(?: === |\.startsWith\()"\/(?:api\/)?featurelink.*\n/gm, "")
    // portalAuth.middleware.js
    .replace(/^[ \t]*normalizedPath(?: === |\.startsWith\()"\/(?:api\/)?featurelink.*\n/gm, "")
    // server.js
    .replace(/^app\.use\("\/(?:api\/)?featurelink.*\n/gm, "")
    .replace(/^app\.get\("\/featurelink-configs".*\n[ \t]*res\.render\("featurelink-configs"\)\n\);\n/gm, "")
    .replace(/^app\.get\("\/featurelink", .*\n\n?/gm, "")
    // sidebar.ejs
    .replace(/^[ \t]*<% if \(_perm\("page\.featurelink_configs"\)\) \{ %>\n.*\n[ \t]*<% \} %>\n/gm, "")
    .replace(/^[ \t]*_perm\("page\.featurelink_configs"\) \|\|\n/gm, "")
    .replace(/^[ \t]*<a href="\/featurelink".*\n/gm, "");
}

const strip = (src) => stripLegacy(stripMarked(src));

/** Returns { file: newText } for every file, or throws listing everything that doesn't fit. */
function plan(portalDir, { remove = false } = {}) {
  const result = {};
  const problems = [];
  for (const [rel, edits] of Object.entries(FILES)) {
    const file = path.join(portalDir, rel);
    if (!fs.existsSync(file)) {
      problems.push(`${rel}: file not found`);
      continue;
    }
    // Work in LF and put the file's own line endings back at the end.
    const raw = fs.readFileSync(file, "utf8");
    const crlf = raw.includes("\r\n");
    const before = raw.replace(/\r\n/g, "\n");
    let after = strip(before);
    if (!remove) {
      for (const edit of edits) {
        try {
          after = edit(after);
        } catch (err) {
          problems.push(`${rel}: ${err.message}`);
        }
      }
    }
    if (after !== before) result[file] = crlf ? after.replace(/\n/g, "\r\n") : after;
  }
  if (problems.length) {
    const err = new Error(problems.join("\n"));
    err.problems = problems;
    throw err;
  }
  return result;
}

function main(argv) {
  const flags = argv.filter((a) => a.startsWith("--"));
  const portalDir = argv.find((a) => !a.startsWith("--"));
  const unknown = flags.filter((f) => f !== "--check" && f !== "--remove");
  if (!portalDir || unknown.length) {
    console.error("usage: node patch-portal.js [--check|--remove] /path/to/TAK-Portal");
    return 2;
  }
  let version = "unknown";
  try {
    version = JSON.parse(fs.readFileSync(path.join(portalDir, "package.json"), "utf8")).version;
  } catch { /* only used in messages */ }

  const remove = flags.includes("--remove");
  let changes;
  try {
    changes = plan(portalDir, { remove });
  } catch (err) {
    if (!err.problems) throw err;
    console.error(`ERROR: FeatureLink does not fit this TAK Portal (${version}). Nothing was changed.`);
    for (const p of err.problems) console.error(`    - ${p}`);
    return 1;
  }
  const names = Object.keys(changes).map((f) => path.relative(portalDir, f));
  if (flags.includes("--check")) {
    console.log(`    = TAK Portal ${version} can be patched`);
    return 0;
  }
  for (const [file, text] of Object.entries(changes)) fs.writeFileSync(file, text, "utf8");
  console.log(names.length
    ? names.map((n) => `    ${remove ? "- removed FeatureLink from" : "+ patched"} ${n}`).join("\n")
    : `    = nothing to ${remove ? "remove" : "patch"}`);
  return 0;
}

module.exports = { plan, strip, FILES };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
