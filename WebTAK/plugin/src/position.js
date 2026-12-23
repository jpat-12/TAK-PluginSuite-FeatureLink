// Sends the operator's own position to a layer every 30 seconds.
//
// WebTAK does not say how a plugin can read its own marker, so the position comes from the browser, or
// from a place the operator picks. A computer without GPS is often placed by its internet address, which
// can be a city off, so anything vaguer than MAX_ERROR_M is not sent.
import { deletePliFeatures, findPliObjectId, validatePliEndpoint } from '../../../CloudTAK/plugin/lib/arcgisRest.ts';
import { describeError } from '../../../CloudTAK/plugin/lib/arcgisHttp.ts';
import { currentUser, getToken } from './auth.js';
import { STORAGE_KEY } from './config.js';
import { addPoint, takAttributes, updateFeature } from './edits.js';
import { layerAddress, readLayer } from './arcgis.js';

const EVERY_MS = 30000;
const MAX_ERROR_M = 1000;
const MAX_TRACK = 500;

function deviceId() {
  const key = `${STORAGE_KEY}-device`;
  try {
    let id = localStorage.getItem(key);
    if (!id) localStorage.setItem(key, id = crypto.randomUUID().slice(0, 8));
    return id;
  } catch { return 'browser'; }
}

const ownUid = () => `webtak-self-${currentUser()}-${deviceId()}`;

function browserPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser cannot tell where it is.')); return; }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (coords.accuracy > MAX_ERROR_M) {
        reject(new Error(`This computer only knows its position to ${(coords.accuracy / 1000).toFixed(0)} km. `
          + 'Nothing was sent. Pick your place on the map instead.'));
        return;
      }
      resolve({ lon: coords.longitude, lat: coords.latitude, hae: coords.altitude, ce: coords.accuracy, how: 'm-g' });
    }, (error) => reject(new Error(error.code === error.PERMISSION_DENIED
      ? 'The browser may not share its position with WebTAK. Allow it for this site, or pick your place on the map.'
      : 'The browser could not find its position.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
}

export class PositionSharing {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.place = null; // [lon, lat] picked by the operator; null means ask the browser
    this.error = '';
    this.sentAt = 0;
  }

  async start(place = null) {
    if (!this.app.settings.positionLayer) throw new Error('Choose a layer for positions first.');
    const url = layerAddress(this.app.settings.positionLayer);
    const token = await getToken();
    if (!token) throw new Error('Sign in to ArcGIS first.');
    const check = await validatePliEndpoint(url, token);
    if (!check.ok) throw new Error(`Positions cannot go to that layer: ${check.reason}.`);
    this.stop();
    Object.assign(this, { on: true, place, rowId: null, error: '', sentAt: 0, url });
    const layer = await readLayer(url, { token, max: 1 });
    this.layer = { fields: layer.fields, displayField: layer.displayField, idField: layer.idField };
    this.app.track = [];
    await this.tick();
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    this.app.changed();
  }

  /** Stops, then deletes what this browser sent to the chosen layer. Returns how many rows. */
  async remove() {
    this.stop();
    const url = layerAddress(this.app.settings.positionLayer);
    this.deleting = true;
    try {
      await this.sending?.catch(() => {}); // a send on its way would put the row back afterwards
      const token = await getToken();
      if (!token) throw new Error('Sign in to ArcGIS first.');
      const count = await deletePliFeatures(url, token, ownUid());
      this.rowId = null;
      this.app.track = [];
      const shown = this.app.layerAt(url);
      if (shown) this.app.load(shown);
      return count;
    } finally {
      this.deleting = false;
      this.app.changed();
    }
  }

  async tick() {
    const run = this.run = {}; // a later start() or stop() makes this one out of date
    try {
      this.sending = this.send();
      await this.sending;
      Object.assign(this, { error: '', sentAt: Date.now() });
    } catch (error) {
      this.error = describeError(error);
    }
    if (!this.on || this.run !== run) return;
    this.timer = setTimeout(() => this.tick(), EVERY_MS);
    this.app.changed();
  }

  async send() {
    const token = await getToken();
    if (!token) throw new Error('You are signed out of ArcGIS, so your position is not being sent.');
    const at = this.place ? { lon: this.place[0], lat: this.place[1], how: 'h-e' } : await browserPosition();
    const now = Date.now();
    const uid = ownUid();
    const attributes = takAttributes({
      ...at, uid, type: 'a-f-G-U-C', callsign: this.app.settings.callsign || currentUser(), time: now, start: now, stale: now + 4 * EVERY_MS,
    }, this.layer, currentUser());
    // The row from an earlier visit is used again, so one browser never leaves two of itself behind.
    if (this.rowId === null) {
      const found = await findPliObjectId(this.url, token, uid);
      this.rowId = found >= 0 ? found : null;
    }
    if (!this.on) return;
    if (this.rowId === null) {
      this.rowId = await addPoint(this.url, token, [at.lon, at.lat], attributes);
    } else {
      const { rowId } = this;
      this.rowId = null; // if this fails the row may be gone: look for it again next time
      await updateFeature(this.url, token, this.layer.idField, rowId, attributes, [at.lon, at.lat]);
      this.rowId = rowId;
    }
    this.app.track = [...this.app.track, [at.lon, at.lat]].slice(-MAX_TRACK);
  }
}
