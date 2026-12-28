/** The site starts, and every route answers. */

const test = require("node:test");
const assert = require("node:assert");

const H = require("./helpers/siteHarness");

test("the app boots and every mounted route answers (no missing import, no hang)", async () => {
  H.resetStore();
  const app = H.buildApp();
  const srv = await H.listen(app);
  try {
    const probes = [
      ["GET", "/", [200]],
      ["GET", "/healthz", [200]],
      ["GET", "/static/home.js", [200]],
      ["GET", "/static/site.css", [200]],
      ["GET", "/static/look.css", [200]],
      ["GET", "/static/setup.css", [200]],
      ["GET", "/api/nothing", [404]],
      ["GET", "/api/featurelink/configs", [200]],
      ["GET", "/api/featurelink/configs/deadbeef/download", [404]],
      ["GET", "/api/featurelink/admin/datasets", [200]],
      ["GET", "/api/featurelink/admin/datasets/deadbeef", [404]],
      ["GET", "/api/featurelink/admin/datasets/deadbeef/file", [404]],
      ["GET", "/api/featurelink/admin/custom-icons", [200]],
      ["GET", "/api/featurelink/admin/custom-icons/usage", [200]],
      ["GET", "/api/featurelink/admin/custom-icons/by-uid/" + "0".repeat(64), [404]],
      ["GET", "/api/featurelink/admin/custom-icons/NoSuchSet/download", [404]],
      ["GET", "/api/featurelink/admin/custom-icons/NoSuchSet/x.png", [404]],
    ];
    for (const [method, p, ok] of probes) {
      const res = await H.request({ url: srv.url, method, path: p, as: "alice" });
      assert.ok(ok.includes(res.status), `${method} ${p} -> ${res.status} (expected one of ${ok})`);
    }
  } finally {
    await srv.close();
  }
});

test("the configurator page is served and issues the CSRF cookie (C-10)", async () => {
  const app = H.buildApp();
  const srv = await H.listen(app);
  try {
    const res = await H.request({ url: srv.url, path: "/configurator/", as: "alice" });
    assert.strictEqual(res.status, 200);
    const setCookie = [].concat(res.headers["set-cookie"] || []).join("; ");
    assert.match(setCookie, /fl_csrf=[a-f0-9]{64}/, "must issue a 64-hex CSRF token");
    assert.match(setCookie, /SameSite=Lax/, "cookie must be SameSite=Lax at minimum");
    assert.match(setCookie, /Path=\//);
    assert.match(res.headers["x-frame-options"] || "", /SAMEORIGIN/);
    assert.match(res.headers["x-content-type-options"] || "", /nosniff/);
  } finally {
    await srv.close();
  }
});

test("authenticated JSON is never cacheable", async () => {
  const app = H.buildApp();
  const srv = await H.listen(app);
  try {
    const res = await H.request({ url: srv.url, path: "/api/featurelink/admin/datasets", as: "alice" });
    assert.match(res.headers["cache-control"] || "", /no-store/);
    assert.match(res.headers["x-content-type-options"] || "", /nosniff/);
  } finally {
    await srv.close();
  }
});

test("the font comes from this site, with its licence, and the home page's CSP allows only that", async () => {
  const srv = await H.listen(H.buildApp());
  try {
    const font = await H.request({ url: srv.url, path: "/static/fonts/overpass-latin-wght-normal.woff2", as: "alice" });
    assert.strictEqual(font.status, 200);
    assert.match(font.headers["content-type"], /^font\/woff2/);
    const licence = await H.request({ url: srv.url, path: "/static/fonts/OFL.txt", as: "alice" });
    assert.match(licence.text, /SIL OPEN FONT LICENSE/i);
    const css = await H.request({ url: srv.url, path: "/static/look.css", as: "alice" });
    assert.doesNotMatch(css.text, /@import|url\(\s*["']?(https?:)?\/\//);
    const home = await H.request({ url: srv.url, path: "/", as: "alice" });
    const csp = home.headers["content-security-policy"];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /font-src 'self';/);
    assert.match(csp, /style-src 'self';/);
  } finally {
    await srv.close();
  }
});
