// Reads one ArcGIS feature layer. Searching, creating layers and the request rules (token only to
// the signed-in portal, errors inside a 200 answer, time-outs) are CloudTAK's.
import { arcgisJson } from '../../../CloudTAK/plugin/lib/arcgisHttp.ts';
import { canonicalizeLayerUrl, isPlainHttp } from '../../../CloudTAK/plugin/lib/arcgisUrl.ts';
import { getPortalUrl } from './auth.js';
import { MAX_FEATURES } from './config.js';

function editing(info) {
  const can = String(info.capabilities ?? '').toLowerCase().split(',').map((s) => s.trim());
  const any = can.includes('editing') && !['create', 'update', 'delete'].some((c) => can.includes(c));
  return {
    create: any || can.includes('create'),
    update: any || can.includes('update'),
    remove: any || can.includes('delete'),
    move: info.allowGeometryUpdates !== false,
  };
}

/**
 * The one form of a layer's address used everywhere here. Throws a readable error for anything else.
 * CloudTAK also takes http://, which it reads through its own server; a browser blocks that in WebTAK.
 */
export function layerAddress(address) {
  const { url } = canonicalizeLayerUrl(address);
  if (isPlainHttp(url)) throw new Error('WebTAK can only use layers with an https:// address.');
  return url;
}

/** Downloads a layer's description and its features in WGS84, page by page, up to `max`. */
export async function readLayer(url, { token = null, signal, max = MAX_FEATURES } = {}) {
  const ask = (address, params) => arcgisJson(address, {
    params: { f: 'json', ...params }, token, portalUrl: getPortalUrl(), signal,
  });
  const info = await ask(url, {});
  if (!info.geometryType) throw new Error('That address is a table or a group, not a map layer.');
  const idField = info.objectIdField ?? info.fields?.find((f) => f.type === 'esriFieldTypeOID')?.name;
  const canPage = info.advancedQueryCapabilities?.supportsPagination === true && Boolean(idField);

  const features = [];
  let more = true;
  while (more && features.length < max) {
    const page = await ask(`${url}/query`, {
      where: '1=1',
      outFields: '*',
      outSR: '4326',
      returnGeometry: 'true',
      ...(canPage && {
        orderByFields: idField,
        resultOffset: String(features.length),
        resultRecordCount: String(Math.min(info.maxRecordCount || 1000, max - features.length)),
      }),
    });
    const sr = page.spatialReference;
    if (sr && (sr.latestWkid ?? sr.wkid) !== 4326) {
      throw new Error('This server ignored the requested coordinates, so its features would land in the wrong place.');
    }
    const got = page.features ?? [];
    for (const feature of got) features.push(feature);
    more = page.exceededTransferLimit === true;
    if (!canPage || got.length === 0) break;
  }
  return {
    name: info.name || 'Layer',
    geometryType: info.geometryType,
    idField,
    fields: info.fields ?? [],
    displayField: info.displayField || idField,
    renderer: info.drawingInfo?.renderer ?? null,
    defaults: info.templates?.[0]?.prototype?.attributes ?? {},
    can: editing(info),
    features: features.slice(0, max),
    truncated: more || features.length > max,
  };
}
