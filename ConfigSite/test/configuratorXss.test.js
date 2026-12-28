/**
 * C-05 regression suite for the two Display Configurator copies and the two EJS views.
 *
 * These are 4,000-line single-file apps with no module system, so there is no unit under test to
 * import. What IS mechanically checkable, and what actually failed before the fix, is:
 *   (a) the inline scripts still parse (the patches are large and hand-applied);
 *   (b) the specific injection sinks the audit identified no longer appear in the shipped files;
 *   (c) the escaping helper the replacements depend on is actually defined in each file;
 *   (d) the escaping helper itself neutralises the audit's proof-of-concept payloads.
 *
 * Appendix D §5 asks for a headless-browser assertion that no handler fires. That needs a browser
 * engine this repo does not have and this machine cannot install offline; it is recorded as an
 * outstanding gap in docs/remediation/wp4-server.md rather than faked here.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.join(__dirname, "..", "..");
const PORTAL_HTML = path.join(REPO, "ConfigSite", "assets", "configurator", "index.html");
const INFRA_HTML = path.join(REPO, "Infra-TAK", "featurelink_displayconfig_assets", "index.html");
const BROWSE_EJS = path.join(REPO, "TAKPortal", "views", "featurelink.ejs");

const COPIES = [
  ["FeatureLink site configurator", PORTAL_HTML],
  ["Infra-TAK configurator", INFRA_HTML],
];

function inlineScripts(file) {
  // Strip HTML comments first: these files carry comments that mention a <script> tag in prose,
  // which a naive tag regex would otherwise treat as the start of a script body.
  const html = fs.readFileSync(file, "utf-8").replace(/<!--[\s\S]*?-->/g, "");
  // Only <script> tags with no src attribute carry code.
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

for (const [label, file] of COPIES) {
  test(`${label}: every inline script still parses`, () => {
    const bodies = inlineScripts(file);
    assert.ok(bodies.length > 0, "expected at least one inline script");
    bodies.forEach((body, i) => {
      assert.doesNotThrow(() => new vm.Script(body, { filename: `${path.basename(file)}#${i}` }));
    });
  });

  test(`${label}: the C-05 injection sinks are gone`, () => {
    const html = fs.readFileSync(file, "utf-8");
    const sinks = [
      // column name straight into an inline handler — `a');alert(1);('` executed on click
      [`onclick="sortBy('\${c}')"`, "sortBy inline handler with a raw column name"],
      [`onclick="selectField('\${f.name}')"`, "selectField inline handler with a raw field name"],
      [`id="fi-\${f.name}"`, "field name interpolated into an element id"],
      // cell value straight into innerHTML and into a title attribute
      ["${isNull ? 'null' : v}", "unescaped cell value in innerHTML"],
      [`title="\${isNull?'':v}"`, "unescaped cell value in a title attribute"],
      [`title="\${name}"`, "unescaped filename in a title attribute"],
      [`title="\${f.name}"`, "unescaped field name in a title attribute"],
      [`title="\${uv.value}"`, "unescaped unique value in a title attribute"],
      // third-party error strings into innerHTML
      ["${err.message}", "third-party error message in innerHTML"],
    ];
    for (const [needle, why] of sinks) {
      assert.ok(!html.includes(needle), `${why} still present: ${needle}`);
    }
  });

  test(`${label}: the escaping helpers are defined exactly once`, () => {
    const html = fs.readFileSync(file, "utf-8");
    assert.strictEqual((html.match(/function flEsc\b/g) || []).length, 1);
    assert.strictEqual((html.match(/function flBind\b/g) || []).length, 1);
  });

  test(`${label}: no external CDN script remains (C-38)`, () => {
    const html = fs.readFileSync(file, "utf-8");
    const remoteScripts = [...html.matchAll(/<script[^>]*\bsrc="(https?:)?\/\/[^"]+"/g)].map((m) => m[0]);
    assert.deepStrictEqual(remoteScripts, [], "all browser libraries must be served from this origin");
  });
}

test("flEsc neutralises the audit's proof-of-concept payloads", () => {
  // Lift the shipped helper out of the file and run it, rather than reimplementing it here.
  const html = fs.readFileSync(PORTAL_HTML, "utf-8");
  const src = html.match(/function flEsc\b[\s\S]*?\n}\n/)[0];
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(src + "\n", sandbox);
  const flEsc = sandbox.flEsc;

  const payloads = [
    ["a');alert(1);('", "column name from a crafted CSV"],
    ["<img src=x onerror=alert(1)>", "cell value"],
    ['x" onmouseover="alert(1)', "attribute breakout"],
    ["<svg onload=alert(1)>.csv", "filename"],
    ["</script><script>alert(1)</script>", "script breakout"],
  ];
  for (const [payload, why] of payloads) {
    const out = flEsc(payload);
    assert.ok(!/[<>"']/.test(out), `${why}: dangerous characters survived escaping -> ${out}`);
  }
  assert.strictEqual(flEsc(null), "");
  assert.strictEqual(flEsc(undefined), "");
  assert.strictEqual(flEsc("plain text 123 _-"), "plain text 123 _-");
});

test("the FeatureLink site configurator has no inline handlers: values only travel in data-* attributes", () => {
  const html = fs.readFileSync(PORTAL_HTML, "utf-8");
  const handlers = [...html.matchAll(/<[a-z][^<>]*\son[a-z]+\s*=\s*["'][^>]*>/gi)].map((m) => m[0]);
  assert.deepStrictEqual(handlers, []);
  assert.doesNotMatch(html, /insertAdjacentHTML|document\.write/);
});

test("the home page keeps its scripts in files and builds rows with DOM nodes", () => {
  const html = fs.readFileSync(path.join(REPO, "ConfigSite", "views", "home.html"), "utf-8");
  const js = fs.readFileSync(path.join(REPO, "ConfigSite", "public", "home.js"), "utf-8");
  // Its Content-Security-Policy refuses both of these, so they would fail silently in a browser.
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /\son\w+=/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(js, /X-FeatureLink-CSRF/i);
});

test("TAK Portal's page interpolates nothing server-side and loads no remote script", () => {
  const ejs = fs.readFileSync(BROWSE_EJS, "utf-8");
  for (const [, body] of ejs.matchAll(/<%-([\s\S]*?)%>/g)) assert.match(body.trim(), /^include\(/);
  assert.doesNotMatch(ejs, /<script[^>]*\bsrc="(https?:)?\/\//);
});
