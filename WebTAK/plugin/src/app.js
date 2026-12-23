// The layers and what can be done with them. Lives as long as the page: closing the panel leaves the
// layers on the map.
import { ArcGISError, arcgisJson, describeError } from '../../../CloudTAK/plugin/lib/arcgisHttp.ts';
import { fetchItemRenderer, fetchServiceLayers } from '../../../CloudTAK/plugin/lib/arcgisRest.ts';
import { canonicalizeLayerUrl } from '../../../CloudTAK/plugin/lib/arcgisUrl.ts';
import { cotMappingOf, parseDisplayConfig } from '../../../CloudTAK/plugin/lib/displayConfig.ts';
import { readPackageContents } from '../../../CloudTAK/plugin/lib/packageContents.ts';
import { clampRecurrenceSeconds, freqToSeconds } from '../../../CloudTAK/plugin/lib/types.ts';
import { readLayer } from './arcgis.js';
import { currentUser, getPortalUrl, getToken, signIn, signOut } from './auth.js';
import { DEFAULT_REFRESH_SECONDS, STORAGE_KEY } from './config.js';
import { addPoint, deleteFeature, placeColumns, takAttributes, updateFeature } from './edits.js';
import { toShape } from './geo.js';
import { featureStyle } from './style.js';

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const KEPT = ['url', 'name', 'visible', 'opacity', 'labels', 'refresh', 'itemId', 'config'];

/** A value the way an operator should read it. */
export function formatValue(field, value) {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'esriFieldTypeDate' && Number.isFinite(value)) return new Date(value).toLocaleString();
  const coded = field.domain?.codedValues?.find((c) => c.code === value);
  return String(coded ? coded.name : value);
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

/** False when the browser refuses (private window, or no room left). */
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export class App {
  constructor() {
    this.listeners = new Set();
    this.revision = 0;    // goes up when the map must be redrawn
    this.selected = null; // { layer, item }
    this.pending = null;  // [lon, lat] of a place not saved yet
    this.track = [];      // own positions sent, [lon, lat]
    this.onMapClick = () => {};
    const saved = read(STORAGE_KEY, {});
    this.settings = { portalUrl: '', clientId: '', tile: null, positionLayer: '', callsign: '', ...saved.settings };
    this.icons = new Map(read(`${STORAGE_KEY}-icons`, []));
    this.layers = (Array.isArray(saved.layers) ? saved.layers : []).flatMap((raw) => {
      try { return [this.makeLayer(raw)]; } catch { return []; }
    });
  }

  get tile() { return this.settings.tile; }

  // ── telling the panel and the map ──

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed() {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }

  save() {
    const ok = write(STORAGE_KEY, {
      settings: this.settings,
      layers: this.layers.map((layer) => Object.fromEntries(KEPT.map((key) => [key, layer[key]]))),
    });
    if (!ok) console.warn('[FeatureLink] this browser did not let the layer list be saved.');
    this.changed();
  }

  set(settings) {
    Object.assign(this.settings, settings);
    this.save();
  }

  // ── signing in ──

  async signIn() {
    await signIn(this.settings);
    this.reloadAll();
  }

  /** Also takes what the account could see off the map. Public layers come straight back. */
  signOut() {
    signOut();
    this.selected = null;
    for (const layer of this.layers) layer.data = null;
    this.reloadAll();
  }

  // ── the layer list ──

  makeLayer(raw) {
    const { url } = canonicalizeLayerUrl(raw.url);
    return {
      url,
      name: String(raw.name || 'Layer'),
      visible: raw.visible !== false,
      opacity: Number.isFinite(raw.opacity) ? Math.max(0.1, Math.min(1, raw.opacity)) : 1,
      labels: raw.labels ?? Boolean(raw.config?.lbl),
      refresh: clampRecurrenceSeconds(raw.refresh ?? DEFAULT_REFRESH_SECONDS),
      itemId: String(raw.itemId ?? ''),
      config: raw.config ? parseDisplayConfig(raw.config) : null,
      data: null,
      busy: false,
      error: '',
      triedAt: 0,
      loadedAt: 0,
    };
  }

  layerAt(url) {
    return this.layers.find((layer) => layer.url === url) ?? null;
  }

  visibleLayers() {
    return this.layers.filter((layer) => layer.visible && layer.data);
  }

  /** The map layers an address stands for: one, or every layer of a service. */
  async lookUp(address, itemId = '') {
    canonicalizeLayerUrl(address); // throws a readable error
    const found = await fetchServiceLayers(address, await getToken());
    return found.map(({ url, name }) => ({ url, name, itemId }));
  }

  /** ArcGIS search: the signed-in user's own layers, or everything they may see. */
  async search(text, mine) {
    const user = currentUser();
    const query = [text.trim(), 'type:"Feature Service"', mine && user ? `owner:"${user.replace(/["\\]/g, '\\$&')}"` : '']
      .filter(Boolean).join(' AND ');
    const answer = await arcgisJson(`${getPortalUrl()}/sharing/rest/search`, {
      params: { q: query, num: '50', f: 'json', ...(!text.trim() && { sortField: 'modified', sortOrder: 'desc' }) },
      token: await getToken(),
      portalUrl: getPortalUrl(),
    });
    return (answer.results ?? []).filter((r) => r.url)
      .map(({ title, owner, access, url, id }) => ({ name: title || 'Unnamed', owner, access, url, itemId: id }));
  }

  async addLayer(raw) {
    const layer = this.makeLayer(raw);
    const existing = this.layerAt(layer.url);
    if (existing) {
      if (raw.config) {
        Object.assign(existing, { config: layer.config, labels: layer.labels });
        this.restyle(existing);
        this.save();
      }
      return existing;
    }
    this.layers.push(layer);
    this.save();
    await this.load(layer);
    return layer;
  }

  removeLayer(layer) {
    layer.request?.abort();
    this.layers = this.layers.filter((l) => l !== layer);
    if (this.selected?.layer === layer) this.selected = null;
    this.save();
  }

  change(layer, values) {
    Object.assign(layer, values);
    this.save();
  }

  // ── reading ──

  restyle(layer) {
    if (!layer.data) return;
    const { data } = layer;
    const source = { url: layer.url, renderer: data.renderer, config: layer.config };
    const names = [layer.config?.lbl?.f, ...(cotMappingOf(layer.config?.cm)?.callsignFields ?? []), 'tak_callsign', data.displayField];
    const fields = new Map(data.fields.map((f) => [f.name, f]));
    for (const item of data.items) {
      item.style = featureStyle(source, item.attributes, this.icons);
      const name = names.find((n) => n && ![undefined, null, ''].includes(item.attributes[n]));
      item.title = name ? formatValue(fields.get(name) ?? {}, item.attributes[name]) : '';
    }
  }

  async load(layer) {
    layer.request?.abort();
    const request = new AbortController();
    Object.assign(layer, { request, busy: true, triedAt: Date.now() });
    this.changed();
    try {
      const token = await getToken();
      const data = await readLayer(layer.url, { token, signal: request.signal });
      // Styling saved on the ArcGIS item is a separate document from the layer's own.
      const layerId = Number(layer.url.split('/').pop());
      data.renderer = (await fetchItemRenderer(layer.itemId, layerId, token)) ?? data.renderer;
      if (request.signal.aborted) return;
      data.items = data.features.map(({ attributes, geometry }) => ({ attributes: attributes ?? {}, shape: toShape(geometry) }));
      delete data.features;
      Object.assign(layer, { data, error: '', loadedAt: Date.now() });
      this.restyle(layer);
      if (this.selected?.layer === layer) {
        const id = this.selected.item.attributes[data.idField];
        const item = data.items.find((i) => i.attributes[data.idField] === id);
        this.selected = item ? { layer, item } : null;
      }
    } catch (error) {
      if (request.signal.aborted) return;
      const locked = error instanceof ArcGISError && error.kind === 'auth' && !currentUser();
      layer.error = locked ? 'This layer is private. Sign in to ArcGIS to see it.' : describeError(error);
    } finally {
      if (layer.request === request) {
        layer.busy = false;
        this.changed();
      }
    }
  }

  reloadAll() {
    this.changed();
    for (const layer of this.layers) this.load(layer);
  }

  /** Called every few seconds. Hidden layers and hidden tabs wait until someone looks. */
  refreshDue() {
    if (document.hidden) return;
    for (const layer of this.layers) {
      if (layer.visible && layer.refresh && !layer.busy && Date.now() - layer.triedAt >= layer.refresh * 1000) this.load(layer);
    }
  }

  // ── writing ──

  async writeTo(layer, action) {
    try {
      return await action(await getToken());
    } catch (error) {
      throw error instanceof ArcGISError ? new Error(describeError(error)) : error;
    }
  }

  async saveFeature(layer, item, changes, lonLat) {
    const { idField, fields } = layer.data;
    const attributes = { ...changes, ...placeColumns(fields, lonLat) };
    await this.writeTo(layer, (token) => (item
      ? updateFeature(layer.url, token, idField, item.attributes[idField], attributes, lonLat)
      : addPoint(layer.url, token, lonLat, { ...layer.data.defaults, ...attributes })));
    await this.load(layer);
  }

  async deleteFeature(layer, item) {
    await this.writeTo(layer, (token) => deleteFeature(layer.url, token, item.attributes[layer.data.idField]));
    if (this.selected?.item === item) this.selected = null;
    await this.load(layer);
  }

  /**
   * Puts a TAK item in a layer. An item already there (same `uid`) is updated, not added twice.
   * The caller reloads the layer after its last item.
   */
  async sendItem(layer, item) {
    const { idField, fields, items, can } = layer.data;
    const attributes = takAttributes(item, layer.data, currentUser() ?? '');
    const uidField = fields.find((f) => f.name.toLowerCase() === 'uid')?.name;
    const known = uidField && can.update && items.find((i) => i.attributes[uidField] === item.uid);
    await this.writeTo(layer, (token) => (known
      ? updateFeature(layer.url, token, idField, known.attributes[idField], attributes, [item.lon, item.lat])
      : addPoint(layer.url, token, [item.lon, item.lat], attributes)));
    return Boolean(known);
  }

  // ── configs and packages ──

  /**
   * Reads a config. Returns what to tell the operator, or a question for them:
   * { message } | { positionLayer } (would change where positions go) | { styleOnly } (names no layer).
   */
  async importText(text) {
    const config = parseDisplayConfig(text.trim());
    if (config) {
      if (!config.url) return { styleOnly: config };
      const { url } = canonicalizeLayerUrl(config.url);
      const had = this.layerAt(url);
      const layer = await this.addLayer({
        url,
        config,
        name: config.layer?.name,
        visible: config.layer?.visible,
        opacity: config.layer?.opacity,
        refresh: config.freq ? freqToSeconds(config.freq.iv, config.freq.u) : undefined,
      });
      if (!config.layer?.name && layer.data && !had) this.change(layer, { name: layer.data.name });
      return { message: had ? `New styling for ${layer.name}.` : `Added ${layer.name}.` };
    }
    let other;
    try { other = JSON.parse(text); } catch { throw new Error('That is not a FeatureLink config.'); }
    if (other?.type === 'pli_endpoint') return { positionLayer: canonicalizeLayerUrl(other.url).url };
    if (other?.type === 'layer_config') {
      const layer = await this.addLayer({ url: other.url, name: other.name });
      return { message: `Added ${layer.name}.` };
    }
    throw new Error('That is not a FeatureLink config.');
  }

  /** A .featurelinkshare or .json file, or a FeatureLink data package (.zip) with layers and icons. */
  async importFile(file) {
    if (file.size > MAX_FILE_BYTES) throw new Error('That file is too big for a FeatureLink package.');
    const buffer = await file.arrayBuffer();
    const contents = await readPackageContents(buffer);
    if (!contents) return this.importText(new TextDecoder().decode(buffer));
    if (!contents.configs.length) throw new Error('That package holds no FeatureLink layers.');
    for (const set of contents.iconsets) {
      for (const icon of set.icons) this.icons.set(`${set.uid}/${set.group}/${icon.name}`, `data:image/png;base64,${icon.imageData}`);
    }
    const kept = write(`${STORAGE_KEY}-icons`, [...this.icons]);
    const failed = [...contents.problems];
    let added = 0;
    for (const config of contents.configs) {
      try {
        // Only layers: a package can come from anyone, so it never moves where positions are sent.
        if ((await this.importText(config)).message) added++;
      } catch (error) { failed.push(error.message); }
    }
    for (const layer of this.layers) this.restyle(layer);
    this.changed();
    return {
      message: `Added ${added} layer${added === 1 ? '' : 's'} from the package.`
        + `${failed.length ? ` Skipped: ${failed.join(' ')}` : ''}`
        + `${kept ? '' : ' The icons did not fit in this browser and last until you reload.'}`,
    };
  }

  applyStyle(layer, config) {
    this.addLayer({ url: layer.url, config });
  }

  /** The same file the other FeatureLink clients share. */
  shareText(layer) {
    return JSON.stringify({
      ...(layer.config ?? { v: 2 }),
      url: layer.url,
      layer: { name: layer.name, opacity: layer.opacity, visible: true },
      freq: layer.refresh ? { iv: layer.refresh, u: 's' } : undefined,
    }, null, 2);
  }
}
