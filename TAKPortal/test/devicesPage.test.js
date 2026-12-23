"use strict";
// The page's API, against a stand-in for the FeatureLink site.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const ejs = require("ejs");
const express = require("express");

const site = require("../services/featurelinkSite.service");
const CONFIG = { v: 2, url: "https://services.arcgis.com/x/arcgis/rest/services/y/FeatureServer/0" };
const TOKEN = "t".repeat(64);

let fake, portal, url, asked, answer;
const listen = (h) => new Promise((r) => { const s = http.createServer(h); s.listen(0, "127.0.0.1", () => r(s)); });
const link = (over = {}) => {
  fs.mkdirSync(path.dirname(site.SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(site.SETTINGS_FILE, JSON.stringify({
    siteUrl: "https://featurelink.example.org", apiUrl: `http://127.0.0.1:${fake.address().port}`, token: TOKEN, ...over,
  }));
};
const get = (p, user = "sam") => fetch(url + p, { headers: user ? { "x-user": user } : {}, redirect: "manual" });

before(async (t) => {
  fake = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; }).on("end", () => {
      asked = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
      res.writeHead(answer.status || 200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body || {}));
    });
  });
  const app = express();
  app.use((req, res, next) => {
    if (req.headers["x-user"]) req.authentikUser = { username: req.headers["x-user"], groups: ["Medics"] };
    next();
  });
  app.use("/api/featurelink", require("../routes/featurelinkDevices.routes"));
  app.use("/featurelink/assets", require("../routes/featurelinkAssets.routes"));
  portal = await listen(app);
  url = `http://127.0.0.1:${portal.address().port}`;
});
after(() => {
  fake.close();
  portal.close();
  fs.rmSync(path.join(__dirname, "..", "data"), { recursive: true, force: true });
});
beforeEach((t) => {
  t.mock.method(console, "error", () => {});
  asked = null;
  answer = {};
  link();
});

test("the list is asked for the signed-in person, and the token stays on the server", async () => {
  answer = { body: { configs: [{ id: "ab", name: "Hydrants" }], cloudtakUrl: null } };
  const res = await get("/api/featurelink/configs");
  const text = await res.text();
  assert.deepEqual(asked, { url: "/api/portal/configs", auth: `Bearer ${TOKEN}`, body: { username: "sam", groups: ["Medics"] } });
  assert.deepEqual(JSON.parse(text), { configs: [{ id: "ab", name: "Hydrants" }], cloudtakUrl: null, siteUrl: "https://featurelink.example.org" });
  assert.ok(!text.includes(TOKEN));
  assert.match(res.headers.get("cache-control"), /no-store/);
});

test("nobody signed in gets nothing, and the site isn't asked", async () => {
  assert.equal((await get("/api/featurelink/configs", null)).status, 401);
  assert.equal(asked, null);
});

test("a download keeps its name safe and its content exact", async () => {
  answer = { body: { name: 'Hydrants "Nord"/1', config: CONFIG } };
  const share = await get("/api/featurelink/configs/ab12/download?as=featurelinkshare");
  assert.equal(share.headers.get("content-disposition"), 'attachment; filename="Hydrants__Nord__1.featurelinkshare"');
  assert.match(share.headers.get("content-type"), /octet-stream/);
  assert.deepEqual(JSON.parse(await share.text()), CONFIG);
  const plain = await get("/api/featurelink/configs/ab12/download");
  assert.match(plain.headers.get("content-disposition"), /\.json"$/);
  assert.deepEqual(await plain.json(), CONFIG);
});

test("an id can't reach another address on the site", async () => {
  assert.equal((await get("/api/featurelink/configs/..%2F..%2Fadmin/download")).status, 404);
  assert.equal(asked, null);
});

test("not linked, refused, missing and unreachable each say what to do", async () => {
  fs.rmSync(site.SETTINGS_FILE);
  let res = await get("/api/featurelink/configs");
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /isn't connected/);

  link();
  answer = { status: 401 };
  res = await get("/api/featurelink/configs");
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /installer again/);

  answer = { status: 404 };
  assert.equal((await get("/api/featurelink/configs/ab12/download")).status, 404);

  link({ apiUrl: "http://127.0.0.1:1" });
  res = await get("/api/featurelink/configs");
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /didn't answer/);
});

test("the site's address must be https", () => {
  link({ siteUrl: "http://featurelink.example.org" });
  assert.equal(site.settings(), null);
  link({ siteUrl: "javascript:alert(1)" });
  assert.equal(site.settings(), null);
});

test("the page renders, and every script it loads is served", async () => {
  const file = path.join(__dirname, "..", "views", "featurelink.ejs");
  const html = ejs.render(fs.readFileSync(file, "utf8").replace(/<%- include\(.*?\) %>/g, ""));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2);
  for (const s of scripts) assert.equal((await get(s)).status, 200, s);
  assert.equal((await get("/featurelink/assets/..%2F..%2Fpackage.json")).status, 404);
});

test("its two scripts are the same files the FeatureLink site uses", () => {
  const ours = path.join(__dirname, "..", "assets", "featurelink");
  const theirs = path.join(__dirname, "..", "..", "ConfigSite", "assets", "configurator");
  for (const [a, b] of [["featurelink-links.js", "featurelink-links.js"], ["qrcode-1.4.4.min.js", "vendor/qrcode-1.4.4.min.js"]]) {
    assert.ok(fs.readFileSync(path.join(ours, a)).equals(fs.readFileSync(path.join(theirs, b))), `${a} differs: copy it from ConfigSite`);
  }
});
