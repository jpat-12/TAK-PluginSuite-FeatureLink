/* FeatureLink viewer for WebTAK. Made by WebTAK/build.js: edit plugin/ instead. */
(function () {
'use strict';
window.__FEATURELINK_VERSION__ = '2.12.14';
// src/config.js
const PLUGIN_ID = 'featurelink-viewer';
const PORTAL_URL = 'https://www.arcgis.com';

// The same ArcGIS app and sign-in page as the CloudTAK plugin (CloudTAK/plugin/lib/config.ts).
const OAUTH_CLIENT_ID = 'RXtGmClVuYd1Sp7d';
const OAUTH_RELAY_URL =
  'https://jpat-12.github.io/TAK-PluginSuite-FeatureLink/featurelink-oauth-relay.html';

// A browser tab slows down well before ArcGIS runs out of features.
const MAX_FEATURES = 5000;

// src/arcgis.js
// Reads one ArcGIS feature layer. Every request is a GET: nothing here can change a layer.

/** Turns a pasted layer address into https://…/FeatureServer/<n>, or throws a readable error. */
function layerUrl(input) {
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
function mayReceiveToken(target, portal = PORTAL_URL) {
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
async function readLayer(input, { token = null, signal, fetchImpl = fetch, max = MAX_FEATURES } = {}) {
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

// src/auth.js
// ArcGIS sign-in (OAuth 2 with PKCE) through the same relay page as the CloudTAK plugin.
//
// This does not use or need a TAK certificate, so WebTAK's inability to present one does not
// matter here. The token is kept in this variable only: closing or reloading the tab signs out.

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
let session = null;

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function pkcePair() {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function currentToken() {
  if (session && session.expiresAt <= Date.now()) session = null;
  return session?.token ?? null;
}

function currentUser() {
  return currentToken() ? session.username : null;
}

function signOut() {
  session = null;
}

/** Resolves with the relay's message for `state`; ignores any other origin, window or sign-in. */
function waitForRelay(popup, state, win = window) {
  const relayOrigin = new URL(OAUTH_RELAY_URL).origin;
  return new Promise((resolve, reject) => {
    const finish = (action, value) => {
      win.removeEventListener('message', onMessage);
      clearInterval(poll);
      clearTimeout(timer);
      action(value);
    };
    const onMessage = (event) => {
      if (event.origin !== relayOrigin || event.source !== popup) return;
      if (event.data?.source !== 'featurelink-oauth-relay' || event.data.state !== state) return;
      finish(resolve, event.data);
    };
    const poll = setInterval(() => {
      if (popup.closed) {
        finish(reject, new Error('Sign-in did not finish. If the window said you were signed in, ask your '
          + `administrator to add ${win.location.origin} to the FeatureLink sign-in page.`));
      }
    }, 1000);
    const timer = setTimeout(() => finish(reject, new Error('Sign-in timed out.')), SIGN_IN_TIMEOUT_MS);
    win.addEventListener('message', onMessage);
  });
}

/** Must be called from a click, or the browser blocks the sign-in window. */
async function signIn() {
  const popup = window.open('', 'featurelink-sign-in', 'width=520,height=680');
  if (!popup) throw new Error('The browser blocked the sign-in window. Allow pop-ups for this page.');
  try {
    const { verifier, challenge } = await pkcePair();
    const state = crypto.randomUUID();
    popup.location.href = `${PORTAL_URL}/sharing/rest/oauth2/authorize?${new URLSearchParams({
      client_id: OAUTH_CLIENT_ID,
      response_type: 'code',
      redirect_uri: OAUTH_RELAY_URL,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    })}`;
    const answer = await waitForRelay(popup, state);
    if (!answer.code) throw new Error(answer.errorDescription || 'ArcGIS sign-in was cancelled.');

    const response = await fetch(`${PORTAL_URL}/sharing/rest/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: OAUTH_CLIENT_ID,
        code: answer.code,
        redirect_uri: OAUTH_RELAY_URL,
        code_verifier: verifier,
      }),
    });
    const tokens = await response.json().catch(() => ({}));
    if (!tokens.access_token || !(tokens.expires_in > 0)) {
      throw new Error(tokens.error_description || 'ArcGIS sign-in failed.');
    }
    session = {
      token: tokens.access_token,
      username: tokens.username || 'ArcGIS user',
      expiresAt: Date.now() + tokens.expires_in * 1000,
    };
  } finally {
    if (!popup.closed) popup.close();
  }
}

// src/draw.js
// Turns ArcGIS features into plain shapes for the panel's own small map.

const FALLBACK = '#3b82f6';

function cssColor(symbol) {
  const c = symbol?.color ?? symbol?.outline?.color;
  if (!Array.isArray(c) || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return FALLBACK;
  return `rgb(${c.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n)))).join(',')})`;
}

/** The colour the layer's own symbols give a feature. Picture symbols fall back to blue. */
function featureColor(renderer, attributes) {
  if (renderer?.type === 'uniqueValue') {
    const value = [renderer.field1, renderer.field2, renderer.field3].filter(Boolean)
      .map((f) => attributes?.[f] ?? '').join(renderer.fieldDelimiter || ',');
    const hit = renderer.uniqueValueInfos?.find((info) => String(info.value) === value);
    return cssColor(hit?.symbol ?? renderer.defaultSymbol);
  }
  if (renderer?.type === 'classBreaks') {
    const value = attributes?.[renderer.field];
    const hit = Number.isFinite(value)
      && renderer.classBreakInfos?.find((info) => value <= info.classMaxValue);
    return cssColor((hit || undefined)?.symbol ?? renderer.defaultSymbol);
  }
  return cssColor(renderer?.symbol);
}

/** Web Mercator, so shapes look the same as on the TAK map. y grows downwards, as in SVG. */
function project([lon, lat]) {
  const clamped = Math.max(-85.05, Math.min(85.05, lat));
  const y = Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
  return [lon, (-y * 180) / Math.PI];
}

/** { kind: 'point' | 'line' | 'area', parts: [[x, y], …][] }, or null when there is no geometry. */
function toShape(geometry) {
  if (!geometry) return null;
  let kind;
  let parts;
  if (Number.isFinite(geometry.x) && Number.isFinite(geometry.y)) {
    kind = 'point';
    parts = [[[geometry.x, geometry.y]]];
  } else if (geometry.points?.length) {
    kind = 'point';
    parts = geometry.points.map((p) => [p]);
  } else if (geometry.paths?.length) {
    kind = 'line';
    parts = geometry.paths;
  } else if (geometry.rings?.length) {
    kind = 'area';
    parts = geometry.rings;
  } else {
    return null;
  }
  return { kind, parts: parts.map((part) => part.map(project)) };
}

/** A square around every shape, with a margin and never zero-sized. */
function viewBox(shapes) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const shape of shapes) {
    for (const [x, y] of shape.parts.flat()) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  if (minX === Infinity) return null;
  const size = Math.max(maxX - minX, maxY - minY, 0.002) * 1.15;
  return { x: (minX + maxX - size) / 2, y: (minY + maxY - size) / 2, size };
}

// src/styles.js
const CSS = `
.flw { display: flex; flex-direction: column; gap: 10px; height: 100%; padding: 14px; overflow: auto;
  background: #111114; color: #e8ebf2; font: 13px/1.45 'Segoe UI', system-ui, sans-serif; }
.flw * { box-sizing: border-box; }
.flw form { display: flex; gap: 8px; }
.flw input { flex: 1; min-width: 0; padding: 8px 10px; background: #0b0b0e; color: inherit;
  border: 1px solid #3a3a42; border-radius: 6px; font: inherit; }
.flw button { padding: 8px 12px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px;
  font: inherit; cursor: pointer; }
.flw button.quiet { background: transparent; border: 1px solid #3a3a42; color: #cfd6e6; }
.flw button:disabled { opacity: .5; cursor: default; }
.flw :focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
.flw-account { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw-status { color: #aab3c5; }
.flw-status.error { color: #ff9b9b; }
.flw-map { display: block; width: 100%; aspect-ratio: 1; max-height: 45vh; background: #0b0b0e;
  border: 1px solid #2a2a30; border-radius: 6px; margin-bottom: 10px; }
.flw-map .selected { stroke: #fff; }
.flw-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid #242424; }
.flw-list li { border-bottom: 1px solid #242424; }
.flw-list summary { padding: 8px 4px; cursor: pointer; }
.flw-list dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 0; padding: 0 4px 10px; }
.flw-list dt { color: #aab3c5; }
.flw-list dd { margin: 0; overflow-wrap: anywhere; }
.flw-foot { margin-top: auto; }
.flw-float { position: fixed; right: 16px; bottom: 16px; z-index: 9999; width: min(380px, calc(100vw - 32px));
  height: min(640px, calc(100vh - 32px)); border: 1px solid #3a3a42; border-radius: 8px; overflow: hidden; }
.flw-launch { position: fixed; right: 16px; bottom: 16px; z-index: 9998; padding: 10px 14px; border: 0;
  border-radius: 8px; background: #1d4ed8; color: #fff; font: 13px system-ui, sans-serif; cursor: pointer; }
`;

function addStyles() {
  if (document.getElementById('flw-styles')) return;
  const style = document.createElement('style');
  style.id = 'flw-styles';
  style.textContent = CSS;
  document.head.append(style);
}

// src/webtak.js
// WebTAK's calls for drawing on its map are not published, and guessing at WebTAK calls once blanked
// the whole page (see the Video Viewer plugin). So this only LISTS what a WebTAK offers. The list
// holds names, never values, so it is safe to paste into an issue.

function describeWebTAK(root = globalThis.window?.WebTAK) {
  if (!root) return 'WebTAK was not found on this page.';
  const lines = [];
  const seen = new Set();
  const walk = (object, path, depth) => {
    if (seen.has(object)) return;
    seen.add(object);
    const names = new Set();
    for (let o = object; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      Object.getOwnPropertyNames(o).forEach((name) => names.add(name));
    }
    names.delete('constructor');
    for (const name of [...names].sort()) {
      let value;
      try { value = object[name]; } catch { continue; }
      if (typeof value === 'function') {
        lines.push(`${path}.${name}()`);
      } else if (value && typeof value === 'object' && !Array.isArray(value) && depth < 2) {
        lines.push(`${path}.${name}`);
        walk(value, `${path}.${name}`, depth + 1);
      }
    }
  };
  walk(root, 'WebTAK', 0);
  return lines.join('\n') || 'WebTAK offers nothing to plugins on this page.';
}

// src/panel.js

const SVG = 'http://www.w3.org/2000/svg';
const LIST_LIMIT = 200;

// Layer data is written by other people, so it only ever goes in as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function formatValue(field, value) {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'esriFieldTypeDate' && Number.isFinite(value)) return new Date(value).toLocaleString();
  const coded = field.domain?.codedValues?.find((c) => c.code === value);
  return String(coded ? coded.name : value);
}

class LayerPanel {
  constructor(container) {
    addStyles();
    this.input = el('input', { type: 'url', placeholder: 'https://…/FeatureServer/0' });
    this.input.setAttribute('aria-label', 'ArcGIS layer address');
    this.show = el('button', { type: 'submit', textContent: 'Show' });
    const form = el('form', { noValidate: true }, this.input, this.show);
    form.addEventListener('submit', (event) => { event.preventDefault(); this.load(); });
    this.user = el('span');
    this.account = el('button', { type: 'button', className: 'quiet' });
    this.account.addEventListener('click', () => this.toggleAccount());
    this.status = el('div', { className: 'flw-status' });
    this.status.setAttribute('role', 'status');
    this.result = el('div');
    const copy = el('button', { type: 'button', className: 'quiet', textContent: 'Copy WebTAK details' });
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(describeWebTAK());
        this.say('Copied. It holds the names of WebTAK functions only, no data.');
      } catch { this.say('The browser did not allow copying.', true); }
    });
    this.foot = el('div', { className: 'flw-foot' }, copy);
    this.root = el('div', { className: 'flw' },
      el('div', { className: 'flw-account' }, this.user, this.account),
      form, this.status, this.result, this.foot);
    container.append(this.root);
    this.say('Paste an ArcGIS layer address. Viewing never changes the layer.');
    this.showAccount();
  }

  say(text, isError = false) {
    this.status.textContent = text;
    this.status.classList.toggle('error', isError);
  }

  showAccount() {
    const user = currentUser();
    this.user.textContent = user ? `Signed in as ${user}` : 'Not signed in (public layers only)';
    this.account.textContent = user ? 'Sign out' : 'Sign in to ArcGIS';
  }

  async toggleAccount() {
    if (currentUser()) {
      signOut();
      this.request?.abort();
      this.result.replaceChildren();
      this.say('Signed out.');
      this.showAccount();
      return;
    }
    this.account.disabled = true;
    try {
      await signIn();
      this.say('Signed in.');
    } catch (error) {
      this.say(error.message, true);
    } finally {
      this.account.disabled = false;
      this.showAccount();
    }
  }

  async load() {
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    this.show.disabled = true;
    this.result.replaceChildren();
    this.say('Loading…');
    try {
      const layer = await readLayer(this.input.value, { token: currentToken(), signal: request.signal });
      if (!request.signal.aborted) this.render(layer);
    } catch (error) {
      if (request.signal.aborted) return;
      this.say(error instanceof TypeError ? 'The layer could not be reached.' : error.message, true);
      this.showAccount();
    } finally {
      if (this.request === request) this.show.disabled = false;
    }
  }

  render(layer) {
    const count = layer.features.length;
    this.say(`${layer.name}: ${count} feature${count === 1 ? '' : 's'}.`
      + `${layer.truncated ? ' There are more: only the first ones are shown.' : ''}`);
    const paths = this.drawMap(layer);
    this.listFeatures(layer, paths);
  }

  drawMap(layer) {
    const paths = new Map();
    const drawn = layer.features
      .map((feature) => ({ feature, shape: toShape(feature.geometry) }))
      .filter((d) => d.shape);
    const box = viewBox(drawn.map((d) => d.shape));
    if (!box) return paths;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'flw-map');
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.size} ${box.size}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Outline of ${layer.name}`);
    for (const { feature, shape } of drawn) {
      const path = document.createElementNS(SVG, 'path');
      const color = featureColor(layer.renderer, feature.attributes);
      // A zero-length line with round ends draws a dot whose size does not depend on the zoom.
      path.setAttribute('d', shape.parts.map((part) => (shape.kind === 'point'
        ? `M${part[0]}h0` : `M${part.join('L')}${shape.kind === 'area' ? 'Z' : ''}`)).join(''));
      path.setAttribute('fill', shape.kind === 'area' ? color : 'none');
      path.setAttribute('fill-opacity', '0.35');
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', shape.kind === 'point' ? '8' : '2');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(path);
      paths.set(feature, path);
    }
    this.result.append(svg);
    return paths;
  }

  listFeatures(layer, paths) {
    const list = el('ul', { className: 'flw-list' });
    const titleField = layer.fields.find((f) => f.name === layer.displayField) ?? { name: layer.displayField };
    for (const feature of layer.features.slice(0, LIST_LIMIT)) {
      const attributes = feature.attributes ?? {};
      const title = formatValue(titleField, attributes[titleField.name]) || 'Unnamed';
      const details = el('details', {}, el('summary', { textContent: title }));
      details.addEventListener('toggle', () => {
        paths.get(feature)?.classList.toggle('selected', details.open);
        if (!details.open || details.childElementCount > 1) return;
        const rows = layer.fields.flatMap((field) => {
          const text = formatValue(field, attributes[field.name]);
          return text ? [el('dt', { textContent: field.alias || field.name }), el('dd', { textContent: text })] : [];
        });
        details.append(el('dl', {}, ...rows));
      });
      list.append(el('li', {}, details));
    }
    this.result.append(list);
    if (layer.features.length > LIST_LIMIT) {
      this.result.append(el('div', { className: 'flw-status', textContent: `The list shows the first ${LIST_LIMIT}.` }));
    }
  }

  destroy() {
    this.request?.abort();
    this.root.remove();
  }
}

// index.js
// Adds FeatureLink to WebTAK: a side drawer when WebTAK offers one, otherwise a floating button.
// The Tool, Drawer and Plugin calls are the ones the WebTAK Channels plugin uses on WebTAK 4.10.

const ICON = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
  + '<path fill="#D5D5D5" d="M12 2 1 8l11 6 11-6zM3.5 12 1 13.4l11 6 11-6L20.5 12 12 16.6z"/></svg>')}`;

function registerWithWebTAK() {
  try {
    const { tool, drawer, plugin } = window.WebTAK ?? {};
    if (!tool || !drawer || !plugin) return false;
    if (plugin.hasPlugin(PLUGIN_ID)) return true;
    let panel = null;
    const side = new drawer.models.Drawer({
      name: PLUGIN_ID,
      displayName: 'FeatureLink',
      orientation: 'side',
      mount: (container) => { panel = new LayerPanel(container); },
      unmount: () => { panel?.destroy(); panel = null; },
    });
    const button = new tool.models.Tool({
      category: 'other',
      iconUrl: ICON,
      name: PLUGIN_ID,
      title: 'FeatureLink',
      deviceTypes: 'all',
      onClick: () => side.open(),
    });
    plugin.registerPlugin(new plugin.models.Plugin({
      name: PLUGIN_ID,
      description: 'View an ArcGIS feature layer. Read-only.',
      version: window.__FEATURELINK_VERSION__ || 'dev',
      tools: [button],
      drawers: [side],
    }));
    return plugin.hasPlugin(PLUGIN_ID);
  } catch (error) {
    // An error that escapes here blanks WebTAK's whole page.
    console.warn('[FeatureLink] could not add a WebTAK drawer, using a floating button:', error);
    return false;
  }
}

function addFloatingButton() {
  addStyles();
  const launch = Object.assign(document.createElement('button'), { className: 'flw-launch', textContent: 'FeatureLink' });
  launch.addEventListener('click', () => {
    const box = Object.assign(document.createElement('div'), { className: 'flw-float' });
    const panel = new LayerPanel(box);
    const close = Object.assign(document.createElement('button'), { className: 'quiet', textContent: 'Close' });
    close.addEventListener('click', () => {
      panel.destroy();
      box.remove();
      launch.hidden = false;
      launch.focus();
    });
    panel.foot.append(' ', close);
    document.body.append(box);
    launch.hidden = true;
  });
  document.body.append(launch);
}

function boot() {
  if (!registerWithWebTAK()) addFloatingButton();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
})();
