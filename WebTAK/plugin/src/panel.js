import { createPliFeatureService } from '../../../CloudTAK/plugin/lib/arcgisRest.ts';
import { currentUser, getPortalUrl, getToken } from './auth.js';
import { button, confirmButton, el, labelled, run, select } from './dom.js';
import { toLonLat, wayTo, inView } from './geo.js';
import { recentItems } from './tak.js';
import { checkForUpdate } from './update.js';
import { describeWebTAK, webtakUser } from './webtak.js';

const LIST_LIMIT = 200;
const REFRESH = [[0, 'Never'], [30, '30 seconds'], [60, '1 minute'], [180, '3 minutes'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour']];
const TABS = [['layers', 'Layers'], ['add', 'Add'], ['send', 'Send'], ['position', 'Position'], ['settings', 'Settings']];
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const isPoints = (layer) => layer.data?.geometryType === 'esriGeometryPoint';

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export class LayerPanel {
  /** @param parts  { app, overlay, card, position } */
  constructor(container, parts) {
    Object.assign(this, parts);
    this.user = el('span');
    this.account = button('', () => this.toggleAccount());
    this.status = el('div', { className: 'flw-status', role: 'status' });
    this.notice = el('div', { className: 'flw-notice' });
    this.tabs = TABS.map(([id, text]) => Object.assign(button(text, () => this.show(id), 'flw-tab'), { tab: id }));
    this.page = el('div', { className: 'flw-page' });
    this.foot = el('div', { className: 'flw-foot' });
    const news = el('div', { className: 'flw-notice' });
    this.root = el('div', { className: 'flw' }, news,
      el('div', { className: 'flw-account' }, this.user, this.account),
      el('nav', { className: 'flw-tabs', 'aria-label': 'FeatureLink' }, ...this.tabs),
      this.notice, this.status, this.page, this.foot);
    container.append(this.root);
    checkForUpdate(window.__FEATURELINK_VERSION__).then((update) => {
      if (update) {
        news.append(el('a', { href: update.url, target: '_blank', rel: 'noopener',
          textContent: `FeatureLink ${update.newer} is out for WebTAK. You have ${update.installed}.` }));
      }
    });
    this.stopListening = this.app.onChange(() => this.update());
    // Distances and "updated … ago" change without anything else happening.
    this.timer = setInterval(() => this.update(), 5000);
    this.show(this.app.layers.length ? 'layers' : 'add');
  }

  say(text, isError = false) {
    this.status.textContent = text;
    this.status.classList.toggle('error', isError);
  }

  run(node, action) {
    return run(node, (...a) => this.say(...a), action);
  }

  show(id) {
    this.tab = id;
    this.refreshPage = null;
    this.say('');
    for (const tab of this.tabs) tab.setAttribute('aria-pressed', String(tab.tab === id));
    this.page.replaceChildren();
    this[`${id}Page`]();
    this.update();
  }

  update() {
    const user = currentUser();
    this.user.textContent = user ? `Signed in as ${user}` : 'Not signed in (public layers only)';
    this.account.textContent = user ? 'Sign out' : 'Sign in to ArcGIS';
    this.notice.textContent = this.overlay.problem;
    this.refreshPage?.();
  }

  async toggleAccount() {
    if (currentUser()) {
      this.position.stop();
      this.app.signOut();
      this.say('Signed out. Private layers are off the map.');
      return;
    }
    await this.run(this.account, async () => {
      await this.app.signIn();
      this.say('Signed in.');
      if (this.tab === 'add') this.show('add');
    });
  }

  // ── Layers ──

  layersPage() {
    const list = el('div');
    const rows = new Map();
    this.page.append(list);
    this.refreshPage = () => {
      const { layers } = this.app;
      for (const [layer, row] of rows) if (!layers.includes(layer)) { row.node.remove(); rows.delete(layer); }
      for (const layer of layers) {
        if (!rows.has(layer)) { rows.set(layer, this.layerRow(layer)); list.append(rows.get(layer).node); }
        rows.get(layer).update();
      }
      list.dataset.empty = layers.length ? '' : 'No layers yet. Open Add to put one on the map.';
    };
  }

  layerRow(layer) {
    const { app } = this;
    const visible = el('input', { type: 'checkbox', onchange: () => app.change(layer, { visible: visible.checked }) });
    const name = el('strong');
    const status = el('div', { className: 'flw-status' });
    const opacity = el('input', { type: 'range', min: 10, max: 100, step: 5, value: Math.round(layer.opacity * 100),
      oninput: () => app.change(layer, { opacity: opacity.value / 100 }) });
    const labels = el('input', { type: 'checkbox', checked: layer.labels, onchange: () => app.change(layer, { labels: labels.checked }) });
    const choices = REFRESH.some(([s]) => s === layer.refresh) ? REFRESH : [...REFRESH, [layer.refresh, `${layer.refresh} seconds`]];
    const refresh = select(choices, layer.refresh, { onchange: () => app.change(layer, { refresh: Number(refresh.value) }) });
    const addPoint = button('Add a point', async () => {
      this.say('Click the place on the map. Esc cancels.');
      const place = await this.overlay.pick();
      this.say(place || this.overlay.view ? '' : 'The map is not ready for that.', !place && !this.overlay.view);
      if (place) this.card.openNew(layer, place);
    });
    const fileName = `${layer.name.replace(/[^\w-]+/g, '_').slice(0, 48) || 'layer'}.featurelinkshare`;
    const features = el('details', {}, el('summary', { textContent: 'Features' }));
    features.addEventListener('toggle', () => { if (features.open) this.featureList(features, layer); });
    const more = el('details', {}, el('summary', { textContent: 'Options' }),
      labelled('How solid', opacity),
      el('label', { className: 'flw-check' }, labels, 'Show names on the map'),
      labelled('Update every', refresh),
      el('div', { className: 'flw-buttons' },
        button('Update now', () => app.load(layer)),
        button('Share file', () => { download(app.shareText(layer), fileName); this.say('Saved a file that any FeatureLink can open.'); }),
        confirmButton('Remove', 'Take it off this map?', () => app.removeLayer(layer))));
    const node = el('section', { className: 'flw-layer' },
      el('label', { className: 'flw-check' }, visible, name), status, el('div', { className: 'flw-buttons' }, addPoint), features, more);
    return {
      node,
      update: () => {
        name.textContent = layer.name;
        visible.checked = layer.visible;
        addPoint.hidden = !(isPoints(layer) && layer.data.can.create && layer.visible);
        status.textContent = this.describe(layer);
        status.classList.toggle('error', Boolean(layer.error));
      },
    };
  }

  describe(layer) {
    const { data } = layer;
    if (layer.busy && !data) return 'Loading…';
    const age = Math.round((Date.now() - layer.loadedAt) / 60000);
    const when = age < 1 ? 'just now' : `${plural(age, 'minute')} ago`;
    if (layer.error) return data ? `${layer.error} Showing what was read ${when}.` : layer.error;
    if (!data) return '';
    const parts = [`${plural(data.items.length, 'feature')}${data.truncated ? ' (there are more: only the first are shown)' : ''}, read ${when}.`];
    const { view } = this.overlay;
    const placed = data.items.filter((item) => item.shape);
    if (view && layer.visible && placed.length && !placed.some((item) => inView(view, item.shape.box))) {
      const here = this.overlay.center();
      const nearest = placed.map((item) => wayTo(here, toLonLat((item.shape.box[0] + item.shape.box[2]) / 2, (item.shape.box[1] + item.shape.box[3]) / 2)))
        .reduce((a, b) => (b.km < a.km ? b : a));
      parts.push(`None in view: the nearest is ${nearest.km < 10 ? nearest.km.toFixed(1) : Math.round(nearest.km).toLocaleString()} km ${nearest.direction}.`);
    }
    return parts.join(' ');
  }

  featureList(box, layer) {
    const list = el('ul', { className: 'flw-list' });
    const note = el('div', { className: 'flw-status' });
    const fill = () => {
      const wanted = filter.value.trim().toLowerCase();
      const found = (layer.data?.items ?? []).filter((item) => !wanted
        || Object.values(item.attributes).some((v) => String(v ?? '').toLowerCase().includes(wanted)));
      list.replaceChildren(...found.slice(0, LIST_LIMIT).map((item) => el('li', {},
        button(item.title || 'Unnamed', (event) => this.card.open(layer, item, [event.clientX, event.clientY]), 'flw-item'))));
      note.textContent = found.length > LIST_LIMIT ? `Showing ${LIST_LIMIT} of ${found.length.toLocaleString()}. Type to narrow it down.`
        : found.length ? '' : 'Nothing found.';
    };
    const filter = el('input', { type: 'search', placeholder: 'Find a feature', 'aria-label': 'Find a feature', oninput: fill });
    box.replaceChildren(box.firstElementChild, filter, list, note);
    fill();
  }

  // ── Add ──

  addPage() {
    const { app } = this;
    const results = el('ul', { className: 'flw-list' });
    const text = el('input', { type: 'search', placeholder: 'Name, or https://…/FeatureServer/0', 'aria-label': 'Layer name or address' });
    const mine = el('input', { type: 'checkbox', checked: Boolean(currentUser()), disabled: !currentUser() });
    const go = el('button', { type: 'submit', textContent: 'Find' });

    const add = async (found) => {
      const layers = found.owner === undefined ? [found] : await app.lookUp(found.url, found.itemId);
      if (layers.length > 1) {
        list(layers.map((l) => ({ ...l, name: `${found.name}: ${l.name}` })));
        this.say(`${found.name} holds ${layers.length} layers. Pick the ones you want.`);
        return;
      }
      const layer = await app.addLayer({ ...layers[0], name: found.name || layers[0].name });
      this.say(layer.error || `${layer.name} is on the map.`, Boolean(layer.error));
    };
    const list = (found) => results.replaceChildren(...found.map((f) => {
      const node = button('Add', () => this.run(node, () => add(f)));
      return el('li', { className: 'flw-result' },
        el('div', {}, el('div', { textContent: f.name || f.url }),
          f.owner ? el('div', { className: 'flw-status', textContent: `${f.owner}, ${f.access === 'public' ? 'public' : 'not public'}` }) : null), node);
    }));
    const form = el('form', {
      className: 'flw-line',
      noValidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        this.run(go, async () => {
          this.say('Looking…');
          results.replaceChildren();
          const typed = text.value.trim();
          if (/^\w+:\/\//.test(typed)) {
            const layers = await app.lookUp(typed);
            if (layers.length === 1) { await add(layers[0]); return; }
            list(layers);
            this.say(`That service holds ${layers.length} layers. Pick the ones you want.`);
          } else {
            const found = await app.search(typed, mine.checked);
            list(found);
            this.say(found.length ? '' : 'No layers found.');
          }
        });
      },
    }, text, go);

    const paste = el('textarea', { rows: 3, placeholder: 'Paste a FeatureLink config', 'aria-label': 'FeatureLink config' });
    const file = el('input', { type: 'file', accept: '.featurelinkshare,.json,.zip', 'aria-label': 'FeatureLink file' });
    const question = el('div');
    const answer = (result) => {
      question.replaceChildren();
      if (result.message) this.say(result.message);
      else if (result.positionLayer) {
        this.say('');
        question.append(el('p', { textContent: `This would send your own position to ${result.positionLayer}. Only accept it from someone you trust.` }),
          el('div', { className: 'flw-buttons' },
            button('Use it for my position', () => { this.position.stop(); app.set({ positionLayer: result.positionLayer }); this.show('position'); }),
            button('No', () => question.replaceChildren())));
      } else if (!app.layers.length) this.say('This config is only styling. Add a layer first, then open it again.', true);
      else {
        this.say('');
        const target = select(app.layers.map((l, i) => [i, l.name]), 0);
        question.append(labelled('This config is only styling. Use it on', target),
          button('Use it', () => { const layer = app.layers[target.value]; app.applyStyle(layer, result.styleOnly); question.replaceChildren(); this.say(`New styling for ${layer.name}.`); }));
      }
    };
    const open = button('Open config', () => this.run(open, async () => {
      answer(await app.importText(paste.value));
      paste.value = '';
    }));
    file.addEventListener('change', () => file.files[0] && this.run(file, async () => {
      this.say('Reading…');
      try { answer(await app.importFile(file.files[0])); } finally { file.value = ''; }
    }));
    this.page.append(el('h3', { textContent: 'Find a layer' }), form,
      el('label', { className: 'flw-check' }, mine, 'Only my own layers'), results,
      el('h3', { textContent: 'Open a config, share file or data package' }), file, paste, open, question);
  }

  // ── Send ──

  targets() {
    return this.app.layers.filter((l) => isPoints(l) && l.data.can.create);
  }

  sendPage() {
    let items = [];
    const chosen = new Set();
    const target = el('select');
    const since = select([[15, '15 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '24 hours']], 60);
    const here = el('input', { type: 'checkbox', checked: true });
    const filter = el('input', { type: 'search', placeholder: 'Find an item', 'aria-label': 'Find an item', oninput: () => fill() });
    const list = el('ul', { className: 'flw-list' });
    const send = button('Send', () => this.run(send, async () => {
      const layer = this.targets()[target.value];
      const wanted = items.filter((i) => chosen.has(i.uid));
      if (!layer) throw new Error('Add a point layer that you can add to first.');
      if (!wanted.length) throw new Error('Pick at least one item.');
      let updated = 0;
      try {
        for (const [i, item] of wanted.entries()) {
          this.say(`Sending ${i + 1} of ${wanted.length}…`);
          if (await this.app.sendItem(layer, item)) updated++;
          chosen.delete(item.uid); // after an error, only what was not sent is still ticked
          fill();
        }
      } finally { this.app.load(layer); }
      this.say(`Sent ${plural(wanted.length, 'item')} to ${layer.name}${updated ? ` (${updated} already there, now updated)` : ''}.`);
    }), '');
    const fill = () => {
      const wanted = filter.value.trim().toLowerCase();
      const found = items.filter((i) => `${i.callsign} ${i.type}`.toLowerCase().includes(wanted));
      list.replaceChildren(...found.slice(0, LIST_LIMIT).map((item) => {
        const box = el('input', { type: 'checkbox', checked: chosen.has(item.uid),
          onchange: () => { if (box.checked) chosen.add(item.uid); else chosen.delete(item.uid); count(); } });
        return el('li', {}, el('label', { className: 'flw-check' }, box, `${item.callsign} (${item.type})`));
      }));
      count();
    };
    const count = () => { send.textContent = chosen.size ? `Send ${plural(chosen.size, 'item')}` : 'Send'; };
    const look = button('Look for items', () => this.run(look, async () => {
      this.say('Asking TAK Server…');
      const bounds = here.checked ? this.overlay.bounds() : null;
      items = await recentItems(Number(since.value), bounds);
      chosen.clear();
      fill();
      this.say(items.length ? `${plural(items.length, 'item')} found.${items.length > LIST_LIMIT ? ` The list shows ${LIST_LIMIT}: type to narrow it down.` : ''}` : 'TAK Server has no items for that.');
    }), '');
    this.page.append(el('h3', { textContent: 'Copy TAK items to an ArcGIS layer' }), labelled('Heard in the last', since),
      el('label', { className: 'flw-check' }, here, 'Only what the map shows now'), look, filter, list, labelled('Send to', target), send);
    let shown = null;
    this.refreshPage = () => {
      const names = this.targets().map((l) => l.name);
      if (shown === names.join('\n')) return;
      shown = names.join('\n');
      target.replaceChildren(...(names.length ? names.map((n, i) => el('option', { value: String(i), textContent: n }))
        : [el('option', { value: '', textContent: 'No layer you can add points to' })]));
    };
    fill();
  }

  // ── Position ──

  positionPage() {
    const { app, position } = this;
    const url = el('input', { type: 'url', value: app.settings.positionLayer, placeholder: 'https://…/FeatureServer/0',
      onchange: () => { position.stop(); app.set({ positionLayer: url.value.trim() }); } });
    const callsign = el('input', { type: 'text', maxLength: 100, value: app.settings.callsign || webtakUser(),
      onchange: () => app.set({ callsign: callsign.value.trim() }) });
    const start = (node, place) => this.run(node, async () => {
      app.set({ callsign: callsign.value.trim(), positionLayer: url.value.trim() });
      this.say('');
      await position.start(place);
    });
    const auto = button('Use this computer’s position', () => start(auto, null), '');
    const manual = button('Pick my place on the map', async () => {
      this.say('Click where you are. Esc cancels.');
      const place = await this.overlay.pick();
      this.say(place || this.overlay.view ? '' : 'The map is not ready for that.', !place && !this.overlay.view);
      if (place) await start(manual, place);
    }, '');
    const stop = button('Stop sharing', () => { position.stop(); app.track = []; app.changed(); });
    const ask = button('Keep or delete my position', () => { question.hidden = false; ask.hidden = true; this.say(''); });
    const answer = (text, action) => button(text, () => { question.hidden = true; ask.hidden = false; return action?.(); });
    const remove = answer('Delete', async () => {
      this.say('Deleting…');
      try {
        this.say(await position.remove() ? 'Your position was deleted from the layer.' : 'This browser has no position on the layer.');
      } catch (error) { this.say(`Your position was NOT deleted: ${error.message}`, true); }
    });
    remove.classList.add('danger');
    const question = el('div', { hidden: true },
      el('p', { textContent: 'Both stop sending your position. Keep leaves your last position on the layer, so incident command can still see it or use it in the after action review. Delete removes every position this browser sent to the layer above with this ArcGIS account. This can’t be undone.' }),
      el('div', { className: 'flw-buttons' }, answer('Keep', () => {
        position.stop();
        app.track = [];
        app.changed();
        this.say('Sending stopped. Your last position stays on the layer.');
      }), remove, answer('Cancel')));
    const state = el('div', { className: 'flw-status', role: 'status' });
    const name = el('input', { type: 'text', placeholder: 'Team positions', maxLength: 80 });
    const create = button('Create it', () => this.run(create, async () => {
      const token = await getToken();
      if (!token) throw new Error('Sign in to ArcGIS first.');
      if (!name.value.trim()) throw new Error('Give the new layer a name.');
      this.say('Creating the layer. This can take a minute…');
      const made = await createPliFeatureService(getPortalUrl(), currentUser(), token, name.value);
      if (!made.ok) throw new Error(made.message);
      position.stop();
      url.value = made.url;
      app.set({ positionLayer: made.url });
      await app.addLayer({ url: made.url, name: name.value.trim(), refresh: 30 });
      this.say(`${made.message}. Only you can see it until you share it in ArcGIS.`);
    }));
    this.page.append(el('h3', { textContent: 'Share my position' }),
      el('p', { textContent: 'Sends your position to an ArcGIS layer every 30 seconds while WebTAK is open. Everyone who can see that layer can see you.' }),
      labelled('Layer', url), labelled('Callsign', callsign), el('div', { className: 'flw-buttons' }, auto, manual, stop, ask), question, state,
      el('h3', { textContent: 'Make a new layer for positions' }), labelled('Name', name), create);
    this.refreshPage = () => {
      auto.hidden = manual.hidden = position.on || position.deleting;
      ask.disabled = position.deleting || !app.settings.positionLayer;
      stop.hidden = !position.on;
      state.textContent = !position.on ? 'Not sharing.' : position.error
        || (position.sentAt ? `Sharing. Last sent at ${new Date(position.sentAt).toLocaleTimeString()}.` : 'Sending…');
      state.classList.toggle('error', position.on && Boolean(position.error));
    };
  }

  // ── Settings ──

  settingsPage() {
    const { app } = this;
    const tile = select([['', 'Automatic'], [256, 'Smaller map tiles (256)'], [512, 'Larger map tiles (512)']], app.settings.tile ?? '',
      { onchange: () => app.set({ tile: Number(tile.value) || null }) });
    const portal = el('input', { type: 'url', placeholder: 'https://www.arcgis.com', value: app.settings.portalUrl,
      onchange: () => app.set({ portalUrl: portal.value.trim() }) });
    const client = el('input', { type: 'text', value: app.settings.clientId, onchange: () => app.set({ clientId: client.value.trim() }) });
    const copy = button('Copy WebTAK details', () => this.run(copy, async () => {
      const { map } = this.overlay;
      const about = `Map: ${map ? `${map.element.tagName} ${map.element.className}` : 'none'}\nState: ${this.overlay.problem || 'drawing'}\n`;
      try { await navigator.clipboard.writeText(about + describeWebTAK()); } catch { throw new Error('The browser did not allow copying.'); }
      this.say('Copied. It holds names of WebTAK parts only, no places or data.');
    }));
    this.page.append(el('h3', { textContent: 'Map' }),
      el('p', { textContent: 'If layers slide away from their place when you zoom, choose the other size.' }), labelled('Map scale', tile),
      el('h3', { textContent: 'ArcGIS Enterprise' }),
      el('p', { textContent: 'Leave both empty for ArcGIS Online. Your GIS administrator has these.' }),
      labelled('Portal address', portal), labelled('App ID', client),
      el('h3', { textContent: 'Help' }), copy,
      el('p', { className: 'flw-status', textContent: `FeatureLink ${window.__FEATURELINK_VERSION__ || 'dev'} for WebTAK` }));
  }

  destroy() {
    clearInterval(this.timer);
    this.stopListening();
    this.overlay.stopPicking();
    this.root.remove();
  }
}
