// All layers, addresses and tokens here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { layerUrl, mayReceiveToken, readLayer } from '../plugin/src/arcgis.js';
import { waitForRelay } from '../plugin/src/auth.js';
import { featureColor, toShape, viewBox } from '../plugin/src/draw.js';
import { describeWebTAK } from '../plugin/src/webtak.js';

const LAYER = 'https://services1.arcgis.com/abc/arcgis/rest/services/Demo/FeatureServer/0';

function fakeArcGIS(info, rows) {
  const calls = [];
  const fetchImpl = async (address, options) => {
    const url = new URL(address);
    calls.push({ url, options });
    let body = info;
    if (url.pathname.endsWith('/query') && !info.error) {
      const start = Number(url.searchParams.get('resultOffset') ?? 0);
      const size = Math.min(Number(url.searchParams.get('resultRecordCount') ?? Infinity), info.maxRecordCount);
      body = { features: rows.slice(start, start + size), exceededTransferLimit: start + size < rows.length };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  return { calls, fetchImpl };
}
const INFO = {
  name: 'Demo', geometryType: 'esriGeometryPoint', objectIdField: 'OBJECTID', maxRecordCount: 2,
  advancedQueryCapabilities: { supportsPagination: true },
};
const ROWS = [1, 2, 3, 4, 5].map((n) => ({ attributes: { OBJECTID: n }, geometry: { x: n, y: n } }));

test('layer addresses: picks layer 0, drops tokens, refuses anything else', () => {
  assert.equal(layerUrl(` ${LAYER}?token=secret `), LAYER);
  assert.equal(layerUrl(LAYER.replace(/\/0$/, '')), LAYER);
  for (const bad of ['', 'demo', LAYER.replace('https', 'http'), 'https://a:b@example.org/x/FeatureServer/0',
    'https://example.org/', 'javascript:alert(1)//FeatureServer/0']) {
    assert.throws(() => layerUrl(bad), Error, bad);
  }
});

test('the token goes to ArcGIS Online only', async () => {
  assert.ok(mayReceiveToken(LAYER));
  for (const url of ['https://example.org/FeatureServer/0', 'https://evil-arcgis.com/FeatureServer/0',
    'https://arcgis.com.example.org/FeatureServer/0', LAYER.replace('https', 'http')]) {
    assert.equal(mayReceiveToken(url), false, url);
  }
  const own = fakeArcGIS(INFO, ROWS);
  await readLayer(LAYER, { token: 'T', fetchImpl: own.fetchImpl });
  const other = fakeArcGIS(INFO, ROWS);
  await readLayer('https://gis.example.org/x/FeatureServer/0', { token: 'T', fetchImpl: other.fetchImpl });
  assert.ok(own.calls.every((c) => c.options.headers['X-Esri-Authorization'] === 'Bearer T'));
  assert.ok(other.calls.every((c) => Object.keys(c.options.headers).length === 0));
  assert.ok([...own.calls, ...other.calls].every((c) => !c.url.href.includes('token')));
});

test('reads every page, only with GET, and stops at the limit', async () => {
  const { calls, fetchImpl } = fakeArcGIS(INFO, ROWS);
  const all = await readLayer(LAYER, { fetchImpl });
  assert.deepEqual(all.features.map((f) => f.attributes.OBJECTID), [1, 2, 3, 4, 5]);
  assert.equal(all.truncated, false);
  assert.ok(calls.every((c) => c.options.method === undefined));
  const some = await readLayer(LAYER, { fetchImpl, max: 3 });
  assert.equal(some.features.length, 3);
  assert.equal(some.truncated, true);
});

test('says so when a layer that cannot page is cut short', async () => {
  const { fetchImpl } = fakeArcGIS({ ...INFO, advancedQueryCapabilities: {} }, ROWS);
  const layer = await readLayer(LAYER, { fetchImpl });
  assert.equal(layer.features.length, 2);
  assert.equal(layer.truncated, true);
});

test('an ArcGIS error inside a 200 answer is an error, not an empty layer', async () => {
  const locked = fakeArcGIS({ error: { code: 499, message: 'Token Required' } }, []);
  await assert.rejects(readLayer(LAYER, { fetchImpl: locked.fetchImpl }), /Sign in to ArcGIS first/);
  const broken = fakeArcGIS({ error: { code: 400, message: 'Invalid URL' } }, []);
  await assert.rejects(readLayer(LAYER, { fetchImpl: broken.fetchImpl }), /Invalid URL/);
});

test('sign-in ignores other origins, other windows and other sign-ins', async () => {
  let listener;
  const win = { location: { origin: 'https://tak.example.org' }, addEventListener: (_, fn) => { listener = fn; }, removeEventListener() {} };
  const popup = { closed: false };
  const waiting = waitForRelay(popup, 'mine', win);
  const good = { origin: 'https://jpat-12.github.io', source: popup, data: { source: 'featurelink-oauth-relay', state: 'mine', code: 'right' } };
  listener({ ...good, origin: 'https://example.org', data: { ...good.data, code: 'wrong' } });
  listener({ ...good, source: {}, data: { ...good.data, code: 'wrong' } });
  listener({ ...good, data: { ...good.data, state: 'other', code: 'wrong' } });
  listener(good);
  assert.equal((await waiting).code, 'right');
});

test('shapes, colours and the map window', () => {
  assert.equal(toShape(null), null);
  assert.equal(toShape({ x: 'NaN', y: 'NaN' }), null);
  assert.equal(toShape({ rings: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }).kind, 'area');
  const box = viewBox([toShape({ x: 10, y: 0 })]);
  assert.ok(box.size > 0 && box.x < 10 && box.x + box.size > 10);
  assert.equal(viewBox([]), null);
  const renderer = {
    type: 'uniqueValue', field1: 'KIND', defaultSymbol: { color: [1, 2, 3, 255] },
    uniqueValueInfos: [{ value: 'A', symbol: { color: [255, 0, 0, 255] } }],
  };
  assert.equal(featureColor(renderer, { KIND: 'A' }), 'rgb(255,0,0)');
  assert.equal(featureColor(renderer, { KIND: 'B' }), 'rgb(1,2,3)');
  assert.equal(featureColor({ type: 'simple', symbol: { color: ['red;', 0, 0] } }, {}), '#3b82f6');
});

test('WebTAK details list names and never values', () => {
  const root = { user: { name: 'private callsign', getUser() {} }, map: { addLayer() {} } };
  root.self = root;
  const text = describeWebTAK(root);
  assert.match(text, /WebTAK\.map\.addLayer\(\)/);
  assert.doesNotMatch(text, /callsign/);
});

test('dist/ matches the source and the version', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../build.js', import.meta.url)), '--check']);
});
