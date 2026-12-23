// All layers, addresses, tokens and items here are made up. The tests load the modules the way
// build.js joins them, so what is tested is what WebTAK runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { loadModules } = createRequire(import.meta.url)('../build.js');
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
globalThis.document = { hidden: false };
const m = loadModules();
const LAYER = 'https://services1.arcgis.com/abc/arcgis/rest/services/Demo/FeatureServer/0';
const INFO = {
  name: 'Demo', geometryType: 'esriGeometryPoint', objectIdField: 'OBJECTID', displayField: 'NAME', maxRecordCount: 2,
  capabilities: 'Query,Create,Update', advancedQueryCapabilities: { supportsPagination: true },
  fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID', editable: false }, { name: 'NAME', type: 'esriFieldTypeString', length: 10 },
    { name: 'uid', type: 'esriFieldTypeString', length: 100 }],
};
const ROWS = [1, 2, 3, 4, 5].map((n) => ({ attributes: { OBJECTID: n, NAME: `N${n}`, uid: `u${n}` }, geometry: { x: n, y: n } }));

/** Replaces fetch. `info` and `rows` can be changed between calls. */
function fakeArcGIS(info = INFO, rows = ROWS) {
  const server = { info, rows, calls: [], posts: [] };
  globalThis.fetch = async (address, options = {}) => {
    const url = new URL(address);
    server.calls.push({ url, options });
    let body = server.info;
    if (options.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(options.body));
      server.posts.push(form);
      body = server.edit ?? { addResults: [{ success: true, objectId: 9 }], updateResults: [{ success: true }], deleteResults: [{ success: true }] };
    } else if (url.pathname.endsWith('/query') && !server.info.error) {
      const start = Number(url.searchParams.get('resultOffset') ?? 0);
      const size = Math.min(Number(url.searchParams.get('resultRecordCount') ?? Infinity), server.info.maxRecordCount);
      body = { features: server.rows.slice(start, start + size), exceededTransferLimit: start + size < server.rows.length, spatialReference: server.sr };
    } else if (url.pathname.endsWith('/FeatureServer')) {
      body = { layers: [{ id: 0, name: 'Demo' }, { id: 3, name: 'Other' }] };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  return server;
}
const newApp = () => { store.clear(); return new m.app.App(); };

test('the token goes to the signed-in portal only, in a header', async () => {
  const server = fakeArcGIS();
  await m.arcgis.readLayer(LAYER, { token: 'T' });
  assert.ok(server.calls.length && server.calls.every((c) => c.options.headers['X-Esri-Authorization'] === 'Bearer T'));
  for (const other of ['https://gis.example.org/x/FeatureServer/0', 'https://evil-arcgis.com/x/FeatureServer/0', 'https://arcgis.com.example.org/x/FeatureServer/0']) {
    server.calls.length = 0;
    await m.arcgis.readLayer(other, { token: 'T' });
    assert.ok(server.calls.length && server.calls.every((c) => !('X-Esri-Authorization' in c.options.headers) && !('Authorization' in c.options.headers)), other);
    assert.ok(server.calls.every((c) => !c.url.href.includes('token')));
  }
});

test('reads every page and stops at the limit', async () => {
  const server = fakeArcGIS();
  const all = await m.arcgis.readLayer(LAYER);
  assert.deepEqual(all.features.map((f) => f.attributes.OBJECTID), [1, 2, 3, 4, 5]);
  assert.equal(all.truncated, false);
  const some = await m.arcgis.readLayer(LAYER, { max: 3 });
  assert.deepEqual([some.features.length, some.truncated], [3, true]);
  server.info = { ...INFO, advancedQueryCapabilities: {} };
  const cut = await m.arcgis.readLayer(LAYER);
  assert.deepEqual([cut.features.length, cut.truncated], [2, true]);
});

test('refuses coordinates in the wrong system and errors inside a 200 answer', async () => {
  const server = fakeArcGIS();
  server.sr = { wkid: 102100, latestWkid: 3857 };
  await assert.rejects(m.arcgis.readLayer(LAYER), /wrong place/);
  fakeArcGIS({ error: { code: 400, message: 'Invalid URL' } });
  await assert.rejects(m.arcgis.readLayer(LAYER), /Invalid URL/);
});

test('sign-in ignores other origins, other windows and other sign-ins', async () => {
  let listener;
  const win = { location: { origin: 'https://tak.example.org' }, addEventListener: (_, fn) => { listener = fn; }, removeEventListener() {} };
  const popup = { closed: false };
  const waiting = m.auth.waitForRelay(popup, 'mine', win);
  const good = { origin: 'https://jpat-12.github.io', source: popup, data: { source: 'featurelink-oauth-relay', state: 'mine', code: 'right' } };
  listener({ ...good, origin: 'https://example.org', data: { ...good.data, code: 'wrong' } });
  listener({ ...good, source: {}, data: { ...good.data, code: 'wrong' } });
  listener({ ...good, data: { ...good.data, state: 'other', code: 'wrong' } });
  listener(good);
  assert.equal((await waiting).code, 'right');
});

test('places on the map: there and back, over the date line, and hits', () => {
  const { makeView, toScreen, toWorld, screenToLonLat, worldShift, toShape, hits } = m.geo;
  const view = makeView([-89.65, 39.8], 11, 256, 800, 600);
  assert.deepEqual(toScreen(view, toWorld(-89.65, 39.8)).map(Math.round), [400, 300]);
  const [lon, lat] = screenToLonLat(view, ...toScreen(view, toWorld(-89.5, 39.9)));
  assert.ok(Math.abs(lon + 89.5) < 1e-9 && Math.abs(lat - 39.9) < 1e-9);

  const east = makeView([179.9, 0], 8, 256, 800, 600);
  const over = toShape({ x: -179.9, y: 0 });
  const [x] = toScreen(east, over.parts[0][0], worldShift(east, over.box));
  assert.ok(x > 400 && x < 800);

  const flat = makeView([0, 0], 5, 256, 800, 600);
  const area = toShape({ rings: [[[-5, -5], [-5, 5], [5, 5], [5, -5], [-5, -5]], [[-2, -2], [2, -2], [2, 2], [-2, 2], [-2, -2]]] });
  assert.equal(hits(flat, area, 400 + 80, 300, 2), true);
  assert.equal(hits(flat, area, 400, 300, 2), false, 'the hole is not part of the area');
  for (const bad of [null, {}, { x: 'NaN', y: 'NaN' }, { x: 500, y: 1 }, { paths: [[]] }]) assert.equal(toShape(bad), null);
});

test('draws only on a flat, north-up map it can place', () => {
  const map = { element: { getBoundingClientRect: () => ({ width: 800, height: 600 }), matches: () => false } };
  const read = (props) => m.webtak.readView(map, null, { map: { getMapProperties: () => props } });
  const good = { center: [-89, 39], zoom: 8.5, mapMode: '2D' };
  assert.equal(read(good).view.scale, 256 * 2 ** 8.5);
  assert.ok(read({ get: (k) => good[k] }).view, 'also when the properties are behind get()');
  for (const bad of [null, {}, { ...good, center: [999, 0] }, { ...good, zoom: undefined }, { ...good, mapMode: '3D' }, { ...good, rotation: 0.4 }]) {
    assert.ok(read(bad).problem, JSON.stringify(bad));
  }
  assert.ok(m.webtak.readView(map, null, {}).problem);
  assert.ok(m.webtak.readView(null, null, {}).problem);
});

test('styles: ArcGIS symbols', () => {
  const { featureStyle, symbolFor } = m.style;
  const renderer = {
    type: 'uniqueValue', field1: 'KIND', defaultSymbol: { type: 'esriSMS', color: [1, 2, 3, 255] },
    uniqueValueInfos: [{ value: 'A', symbol: { type: 'esriSMS', style: 'esriSMSSquare', color: [255, 0, 0, 255], size: 9 } }],
  };
  const a = featureStyle({ url: LAYER, renderer }, { KIND: 'A' });
  assert.deepEqual([a.color, a.shape, a.size], ['rgba(255,0,0,1)', 'square', 12]);
  assert.equal(featureStyle({ url: LAYER, renderer }, { KIND: 'B' }).color, 'rgba(1,2,3,1)');
  assert.equal(featureStyle({ url: LAYER, renderer: { symbol: { color: ['red;', 0, 0] } } }, {}).color, '#3b82f6');
  const breaks = { type: 'classBreaks', field: 'N', minValue: 0, defaultSymbol: 'none', classBreakInfos: [{ classMaxValue: 5, symbol: 'low' }, { classMaxValue: 9, symbol: 'high' }] };
  assert.deepEqual([-1, 5, 6, 10, null].map((N) => symbolFor(breaks, { N })), ['none', 'low', 'high', 'none', 'none']);
  const from = (url) => featureStyle({ url: LAYER, renderer: { symbol: { type: 'esriPMS', url } } }, {}).image;
  assert.ok(from('https://static.arcgis.com/a.png'));
  assert.equal(from('https://tracker.example.org/a.png'), null, 'pictures do not come from strangers');
  assert.equal(from('http://static.arcgis.com/a.png'), null);
});

test('styles: FeatureLink configs, with either spelling of the rules', () => {
  const { featureStyle } = m.style;
  const color = (sym, attributes) => featureStyle({ url: LAYER, config: { sym } }, attributes).color;
  const uv = { t: 'uv', f: 'K', c: '#111111', uv: [{ v: 'A', c: '#aa0000' }] };
  assert.deepEqual([color(uv, { K: 'A' }), color(uv, { K: 'B' })], ['#aa0000', '#111111']);
  for (const o of ['starts with', 'startswith']) {
    assert.equal(color({ t: 'rb', dc: '#222222', rules: [{ f: 'K', o, v: 'Al', c: '#00bb00' }] }, { K: 'Alpha' }), '#00bb00');
  }
  assert.equal(color({ t: 'rb', dc: '#222222', rules: [{ f: 'K', o: '≠', v: 'A', c: '#00bb00' }] }, { K: 'A' }), '#222222');
  assert.equal(color({ t: 'rb', dc: '#222222', rules: [{ f: 'K', o: '<', v: '5', c: '#00bb00' }] }, {}), '#222222', 'blank is not zero');
  assert.equal(color({ t: 'cb', f: 'N', c: '#111111', cb: [{ mn: 0, mx: 5, c: '#00cc00' }] }, { N: 5 }), '#00cc00');
  const icons = new Map([['u/g/a.png', 'data:image/png;base64,AAAA']]);
  const icon = { url: LAYER, config: { sym: { t: 'ic', up: 'u/g/a.png' } } };
  assert.equal(featureStyle(icon, {}, icons).image.src, 'data:image/png;base64,AAAA');
  assert.equal(featureStyle(icon, {}).image, null);
});

test('values typed by an operator', () => {
  const { parseValue } = m.edits;
  const whole = { name: 'N', type: 'esriFieldTypeInteger', domain: { range: [0, 10] } };
  assert.equal(parseValue(whole, '7'), 7);
  assert.equal(parseValue(whole, ' '), null);
  for (const bad of ['7.5', 'x', '11']) assert.throws(() => parseValue(whole, bad), Error, bad);
  assert.throws(() => parseValue({ ...whole, nullable: false }, ''));
  assert.throws(() => parseValue({ name: 'T', type: 'esriFieldTypeString', length: 2 }, 'abc'));
  const coded = { name: 'C', type: 'esriFieldTypeInteger', domain: { codedValues: [{ code: 3, name: 'Three' }] } };
  assert.equal(parseValue(coded, '3'), 3);
});

test('edits change one feature and only the named columns', async () => {
  const server = fakeArcGIS();
  const app = newApp();
  const layer = await app.addLayer({ url: LAYER });
  await app.saveFeature(layer, layer.data.items[1], { NAME: 'New' }, null);
  assert.deepEqual(JSON.parse(server.posts[0].updates), [{ attributes: { NAME: 'New', OBJECTID: 2 } }]);
  await app.deleteFeature(layer, layer.data.items[0]);
  assert.equal(server.posts[1].deletes, '1');
  server.edit = { updateResults: [{ success: false, error: { description: 'Locked' } }] };
  await assert.rejects(app.saveFeature(layer, layer.data.items[1], { NAME: 'x' }, null), /Locked/);
});

test('a TAK item is added once, then updated, and only fills columns the layer has', async () => {
  const server = fakeArcGIS();
  const app = newApp();
  const layer = await app.addLayer({ url: LAYER });
  const item = { uid: 'new', callsign: 'ALPHA', type: 'a-f-G', lat: 1, lon: 2, xml: '<event/>' };
  assert.equal(await app.sendItem(layer, item), false);
  assert.deepEqual(JSON.parse(server.posts[0].adds), [{ geometry: { x: 2, y: 1, spatialReference: { wkid: 4326 } }, attributes: { uid: 'new' } }]);
  assert.equal(await app.sendItem(layer, { ...item, uid: 'u3' }), true);
  assert.equal(JSON.parse(server.posts[1].updates)[0].attributes.OBJECTID, 3);
  const plain = { fields: [{ name: 'NAME', type: 'esriFieldTypeString', length: 3 }], displayField: 'NAME' };
  assert.deepEqual(m.edits.takAttributes(item, plain, ''), { NAME: 'ALP' });
});

test('moving a point in a FeatureLink layer moves its place columns too', () => {
  const double = (name) => ({ name, type: 'esriFieldTypeDouble' });
  const ours = [{ name: 'tak_callsign', type: 'esriFieldTypeString' }, double('latitude'), double('longitude')];
  assert.deepEqual(m.edits.placeColumns(ours, [2, 1]), { latitude: 1, longitude: 2 });
  assert.deepEqual(m.edits.formFields(ours).map((f) => f.name), ['tak_callsign']);
  assert.deepEqual(m.edits.placeColumns(ours, null), {});
  assert.deepEqual(m.edits.placeColumns(ours.slice(1), [2, 1]), {}, 'other layers may mean something else by it');
});

test('layers are remembered without tokens, and one bad entry does not lose the rest', async () => {
  fakeArcGIS();
  const app = newApp();
  await app.addLayer({ url: `${LAYER}?token=secret`, name: 'Mine', refresh: 1 });
  assert.doesNotMatch([...store.values()].join(), /secret/);
  const saved = JSON.parse(store.get('featurelink-webtak'));
  store.set('featurelink-webtak', JSON.stringify({ ...saved, layers: [{ url: 'javascript:alert(1)' }, null, ...saved.layers] }));
  const again = new m.app.App();
  assert.deepEqual(again.layers.map((l) => [l.url, l.name, l.refresh]), [[LAYER, 'Mine', 30]]);
});

test('a failed refresh keeps the last features and says so; signing out takes them away', async () => {
  const server = fakeArcGIS();
  const app = newApp();
  const layer = await app.addLayer({ url: LAYER });
  server.info = { error: { code: 499, message: 'Token Required' } };
  await app.load(layer);
  assert.equal(layer.data.items.length, 5);
  assert.match(layer.error, /private/);
  app.signOut();
  assert.equal(layer.data, null);
});

test('configs: add, restyle, ask before moving positions, refuse the rest', async () => {
  fakeArcGIS();
  const app = newApp();
  const config = { v: 2, url: LAYER, layer: { name: 'Shared', opacity: 0.5 }, sym: { t: 's', c: '#123456' }, lbl: { f: 'NAME' }, freq: { iv: 5, u: 'min' } };
  assert.match((await app.importText(JSON.stringify(config))).message, /Added Shared/);
  const [layer] = app.layers;
  assert.deepEqual([layer.opacity, layer.refresh, layer.labels, layer.data.items[0].style.color, layer.data.items[0].title], [0.5, 300, true, '#123456', 'N1']);
  await app.importText(JSON.stringify({ ...config, sym: { t: 's', c: '#654321' } }));
  assert.deepEqual([app.layers.length, layer.data.items[0].style.color], [1, '#654321']);
  assert.deepEqual(JSON.parse(app.shareText(layer)).sym, { t: 's', c: '#654321' });

  assert.deepEqual(await app.importText(JSON.stringify({ v: 1, type: 'pli_endpoint', url: LAYER })), { positionLayer: LAYER });
  assert.equal(app.settings.positionLayer, '');
  assert.ok((await app.importText('{"v":1,"layer":{},"sym":{"t":"s"}}')).styleOnly);
  for (const bad of ['', '[]', '{"a":1}', '{"v":2,"url":"http://x.example.org/FeatureServer/0"}', '{"v":1,"type":"pli_endpoint","url":"http://x.example.org/FeatureServer/0"}', `{"v":2,"url":"${LAYER}","__proto__":{"a":1}}`]) {
    await assert.rejects(app.importText(bad), Error, bad);
  }
});

test('says when a newer WebTAK release is out, and nothing otherwise', async () => {
  const { newerVersion, checkForUpdate } = m.update;
  const release = (...apps) => JSON.stringify({ tag_name: 'v9.0.0', body: apps.map((app) => `- \`${app}\``).join('\n') });
  assert.equal(newerVersion(release('cloudtak 9.0.0', 'webtak 2.12.15'), '2.12.9'), '2.12.15');
  for (const same of [release('webtak 2.12.14', 'cloudtak 9.0.0'), release('webtak 2.9.0'), release('cloudtak 9.0.0')]) {
    assert.equal(newerVersion(same, '2.12.14'), null);
  }
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  assert.equal(await checkForUpdate('2.12.14'), null);
});

test('deleting my position needs a sign-in, removes only my rows and reports a refusal', async () => {
  const server = fakeArcGIS();
  const app = newApp();
  app.set({ positionLayer: LAYER });
  const position = new m.position.PositionSharing(app);
  await assert.rejects(position.remove(), /Sign in/);
  assert.equal(server.posts.length, 0);

  server.edit = { deleteResults: [{ objectId: 1, success: true }, { objectId: 2, success: true }] };
  assert.equal(await m.lib_arcgisRest.deletePliFeatures(LAYER, 't', "webtak-self-o'brien-1"), 2);
  assert.equal(server.posts[0].where, "uid = 'webtak-self-o''brien-1'");
  server.edit = { deleteResults: [{ success: false, error: { description: 'Delete is not allowed' } }] };
  await assert.rejects(m.lib_arcgisRest.deletePliFeatures(LAYER, 't', 'x'), /not allowed/);
});

test('a plain http address is refused before anything is sent', async () => {
  const server = fakeArcGIS();
  const app = newApp();
  const address = LAYER.replace('https:', 'http:');
  await assert.rejects(app.lookUp(address), /https/);
  await assert.rejects(app.addLayer({ url: address }), /https/);
  app.set({ positionLayer: address });
  await assert.rejects(new m.position.PositionSharing(app).start([1, 2]), /https/);
  assert.equal(server.calls.length, 0);
});

test('an address without a number offers every layer of the service', async () => {
  fakeArcGIS();
  const found = await newApp().lookUp(LAYER.replace(/\/0$/, ''));
  assert.deepEqual(found.map((l) => l.url), [LAYER, LAYER.replace(/0$/, '3')]);
});

test('WebTAK details list names and never values', () => {
  const root = { user: { name: 'private callsign', getUser() {} }, map: { addLayer() {} } };
  root.self = root;
  const text = m.webtak.describeWebTAK(root);
  assert.match(text, /WebTAK\.map\.addLayer\(\)/);
  assert.doesNotMatch(text, /callsign/);
});

test('dist/ matches the source and VERSION', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../build.js', import.meta.url)), '--check']);
});
