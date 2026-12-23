// Writes to a layer. Each call changes one feature and only the columns it names.
import { arcgisJson } from '../../../CloudTAK/plugin/lib/arcgisHttp.ts';
import { getPortalUrl } from './auth.js';

const WHOLE = { esriFieldTypeSmallInteger: 32767, esriFieldTypeInteger: 2147483647, esriFieldTypeBigInteger: Number.MAX_SAFE_INTEGER };
const DECIMAL = ['esriFieldTypeSingle', 'esriFieldTypeDouble'];
const KNOWN = [...Object.keys(WHOLE), ...DECIMAL, 'esriFieldTypeString', 'esriFieldTypeDate'];

export function editableFields(fields) {
  return fields.filter((f) => f.editable !== false && KNOWN.includes(f.type));
}

// FeatureLink's own layers repeat the place in two columns and keep the original TAK message.
const isFeatureLinkLayer = (fields) => fields.some((f) => f.name.toLowerCase() === 'tak_callsign');
const PLACE = { latitude: 1, longitude: 0 };

/** The columns worth showing in a form: the place is changed on the map, and the message is not for people. */
export function formFields(fields) {
  const hidden = isFeatureLinkLayer(fields) ? [...Object.keys(PLACE), 'raw_cot_xml'] : [];
  return editableFields(fields).filter((f) => !hidden.includes(f.name.toLowerCase()));
}

/** The place columns that go with [lon, lat], so they never disagree with the point on the map. */
export function placeColumns(fields, lonLat) {
  if (!lonLat || !isFeatureLinkLayer(fields)) return {};
  return Object.fromEntries(editableFields(fields).filter((f) => f.name.toLowerCase() in PLACE)
    .map((f) => [f.name, lonLat[PLACE[f.name.toLowerCase()]]]));
}

/** What an operator typed, as the value ArcGIS wants. Throws a readable error. */
export function parseValue(field, text) {
  const name = field.alias || field.name;
  if (text.trim() === '') {
    if (field.nullable === false) throw new Error(`${name} cannot be empty.`);
    return null;
  }
  const coded = field.domain?.codedValues?.find((c) => String(c.code) === text);
  if (coded) return coded.code;
  if (field.type === 'esriFieldTypeDate') {
    const time = new Date(text).getTime();
    if (Number.isNaN(time)) throw new Error(`${name} is not a date.`);
    return time;
  }
  if (field.type === 'esriFieldTypeString') {
    if (field.length && text.length > field.length) throw new Error(`${name} can hold ${field.length} characters.`);
    return text;
  }
  const number = Number(text);
  if (!Number.isFinite(number)) throw new Error(`${name} must be a number.`);
  const limit = WHOLE[field.type];
  if (limit && (!Number.isInteger(number) || Math.abs(number) > limit)) throw new Error(`${name} must be a whole number.`);
  const [low, high] = field.domain?.range ?? [-Infinity, Infinity];
  if (number < low || number > high) throw new Error(`${name} must be from ${low} to ${high}.`);
  return number;
}

async function applyEdits(url, token, edit, resultKey) {
  const answer = await arcgisJson(`${url}/applyEdits`, {
    method: 'POST', form: { f: 'json', ...edit }, token, portalUrl: getPortalUrl(),
  });
  const result = answer[resultKey]?.[0];
  if (result?.success !== true) {
    throw new Error(`ArcGIS did not save it: ${result?.error?.description ?? 'no reason given'}`);
  }
  return result.objectId ?? null;
}

const point = ([x, y]) => ({ x, y, spatialReference: { wkid: 4326 } });

export function addPoint(url, token, lonLat, attributes) {
  return applyEdits(url, token, { adds: JSON.stringify([{ geometry: point(lonLat), attributes }]) }, 'addResults');
}

export function updateFeature(url, token, idField, id, attributes, lonLat = null) {
  const feature = { attributes: { ...attributes, [idField]: id }, ...(lonLat && { geometry: point(lonLat) }) };
  return applyEdits(url, token, { updates: JSON.stringify([feature]) }, 'updateResults');
}

export function deleteFeature(url, token, id) {
  return applyEdits(url, token, { deletes: String(id) }, 'deleteResults');
}

/** Deletes every row with this `uid`, including ones left behind by a failed send. Returns how many. */
export async function deleteByUid(url, token, uid) {
  const answer = await arcgisJson(`${url}/deleteFeatures`, {
    method: 'POST', form: { f: 'json', where: `uid = '${uid.replace(/'/g, "''")}'` }, token, portalUrl: getPortalUrl(),
  });
  const results = answer.deleteResults ?? [];
  const refused = results.find((r) => r.success !== true);
  if (refused) throw new Error(refused.error?.description ?? 'ArcGIS gave no reason');
  return results.length;
}

/**
 * A TAK item as a layer's columns. Uses the FeatureLink column names the other clients write, and
 * leaves out every column this layer does not have. A layer with none of them gets the name only.
 */
export function takAttributes(item, layer, sentBy) {
  const now = Date.now();
  const all = {
    uid: item.uid, source_system: 'WebTAK', cot_type: item.type, tak_callsign: item.callsign, tak_icon: item.icon,
    tak_remarks: item.remarks, group_name: item.team, group_role: item.role, latitude: item.lat, longitude: item.lon,
    hae: item.hae, ce: item.ce, le: item.le, time: item.time, start_time: item.start, stale_time: item.stale,
    sent_tofl_time: now, sent_by_user: sentBy, how: item.how, sync_status: 'synced', last_synced: now, raw_cot_xml: item.xml,
  };
  const out = {};
  for (const field of editableFields(layer.fields)) {
    let value = all[field.name.toLowerCase()];
    if (value === undefined || value === null || value === '') continue;
    if (field.type === 'esriFieldTypeString') {
      value = String(value);
      if (field.length && value.length > field.length) {
        if (field.name.toLowerCase() === 'raw_cot_xml') continue; // half a document is no use to anyone
        value = value.slice(0, field.length);
      }
    } else if (!Number.isFinite(value)) continue;
    out[field.name] = value;
  }
  if (!Object.keys(out).length) {
    const title = editableFields(layer.fields).find((f) => f.name === layer.displayField && f.type === 'esriFieldTypeString');
    if (title) out[title.name] = item.callsign.slice(0, title.length || 255);
  }
  return out;
}
