// Reads one ArcGIS feature layer. Every request is a GET: nothing here can change a layer.
import { MAX_FEATURES, PORTAL_URL } from './config.js';

/** Turns a pasted layer address into https://…/FeatureServer/<n>, or throws a readable error. */
export function layerUrl(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { throw new Error('That is not a web address.'); }
  if (url.protocol !== 'https:') throw new Error('The layer address must start with https://');
  if (url.username || url.password) throw new Error('The layer address must not contain a password.');
  const match = url.pathname.match(/^(.*\/(?:FeatureServer|MapServer))(?:\/(\d+))?\/?$/i);
  if (!match) throw new Error('The layer address must end in FeatureServer or FeatureServer/0.');
  // The query string is dropped on purpose: pasted addresses can carry a token.
  return `${url.origin}${match[1]}/${match[2] ?? 0}`;
}

/** The sign-in token only ever goes to ArcGIS Online, where it came from. */
export function mayReceiveToken(target, portal = PORTAL_URL) {
  const url = new URL(target);
  const portalHost = new URL(portal).host;
  if (url.protocol !== 'https:') return false;
  if (url.host === portalHost) return true;
  return portalHost.endsWith('.arcgis.com') && url.host.endsWith('.arcgis.com');
}

async function getJson(url, params, { token, signal, fetchImpl }) {
  const headers = {};
  if (token && mayReceiveToken(url)) headers['X-Esri-Authorization'] = `Bearer ${token}`;
  const response = await fetchImpl(`${url}?${new URLSearchParams({ f: 'json', ...params })}`, {
    headers, signal, credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  let body;
  try { body = await response.json(); } catch { body = null; }
  // ArcGIS reports most failures as HTTP 200 with an error object inside.
  const code = body?.error?.code ?? (response.ok ? null : response.status);
  if ([401, 403, 498, 499].includes(code)) {
    throw new Error(token
      ? 'Your ArcGIS account cannot open this layer, or the sign-in has expired.'
      : 'This layer is private. Sign in to ArcGIS first.');
  }
  if (code !== null || !body) {
    throw new Error(`ArcGIS could not answer: ${body?.error?.message ?? `HTTP ${response.status}`}`);
  }
  return body;
}

/** Downloads the layer's features in WGS84, page by page, up to `max`. */
export async function readLayer(input, { token = null, signal, fetchImpl = fetch, max = MAX_FEATURES } = {}) {
  const url = layerUrl(input);
  const request = { token, signal, fetchImpl };
  const info = await getJson(url, {}, request);
  if (!info.geometryType) throw new Error('That address is a table or a group, not a map layer.');
  const idField = info.objectIdField
    ?? info.fields?.find((f) => f.type === 'esriFieldTypeOID')?.name;
  const canPage = info.advancedQueryCapabilities?.supportsPagination === true && Boolean(idField);

  const features = [];
  let more = true;
  while (more && features.length < max) {
    const page = await getJson(`${url}/query`, {
      where: '1=1',
      outFields: '*',
      outSR: '4326',
      returnGeometry: 'true',
      ...(canPage && {
        orderByFields: idField,
        resultOffset: String(features.length),
        resultRecordCount: String(Math.min(info.maxRecordCount || 1000, max - features.length)),
      }),
    }, request);
    const got = page.features ?? [];
    features.push(...got);
    more = page.exceededTransferLimit === true;
    if (!canPage || got.length === 0) break;
  }
  return {
    name: info.name || 'Layer',
    fields: info.fields ?? [],
    displayField: info.displayField || idField,
    renderer: info.drawingInfo?.renderer ?? null,
    features: features.slice(0, max),
    truncated: more || features.length > max,
  };
}
