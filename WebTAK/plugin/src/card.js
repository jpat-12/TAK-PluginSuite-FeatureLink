// The box that opens over the map for one feature: its details, and the form to change or add one.
import { formatValue } from './app.js';
import { button, confirmButton, el, labelled, run, select } from './dom.js';
import { formFields, parseValue } from './edits.js';

const pad = (n) => String(n).padStart(2, '0');
function forDateInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function inputFor(field, value) {
  const coded = field.domain?.codedValues;
  if (coded) return select([['', '(empty)'], ...coded.map((c) => [c.code, c.name])], value ?? '');
  if (field.type === 'esriFieldTypeDate') return el('input', { type: 'datetime-local', value: Number.isFinite(value) ? forDateInput(value) : '' });
  if (field.type === 'esriFieldTypeString' && (field.length > 255 || String(value ?? '').includes('\n'))) {
    return el('textarea', { rows: 3, value: value ?? '' });
  }
  return el('input', { type: 'text', value: value ?? '', inputMode: field.type === 'esriFieldTypeString' ? 'text' : 'decimal' });
}

export class Card {
  constructor(app, overlay) {
    Object.assign(this, { app, overlay });
    this.status = el('div', { className: 'flw-status', role: 'status' });
    this.body = el('div');
    this.box = el('div', { className: 'flw flw-card', role: 'dialog', 'aria-label': 'FeatureLink feature' }, this.status, this.body);
    this.box.addEventListener('keydown', (event) => { if (event.key === 'Escape') this.close(); });
    // A layer that is hidden, removed or signed out of takes its open feature with it.
    this.stopListening = app.onChange(() => {
      const { layer } = this;
      if (layer && !(app.layers.includes(layer) && layer.visible && (layer.data || layer.busy))) this.close();
    });
  }

  say(text, isError = false) {
    this.status.textContent = text;
    this.status.classList.toggle('error', isError);
  }

  open(layer, item, at = null) {
    this.overlay.stopPicking();
    Object.assign(this, { layer, item });
    this.app.selected = { layer, item };
    this.app.pending = null;
    this.say('');
    if (!this.box.isConnected) document.body.append(this.box);
    this.showDetails();
    if (at) this.keepOnScreen(at[0] + 16, at[1] + 16);
    this.app.changed();
  }

  /** The box grows when its form opens, so its place is checked again each time. */
  keepOnScreen(left = this.box.offsetLeft, top = this.box.offsetTop) {
    const { width, height } = this.box.getBoundingClientRect();
    const fit = (wanted, size, room) => `${Math.max(8, Math.min(room - size - 8, wanted))}px`;
    this.box.style.left = fit(left, width, innerWidth);
    this.box.style.top = fit(top, height, innerHeight);
  }

  /** The form for a new point at [lon, lat]. */
  openNew(layer, lonLat) {
    Object.assign(this, { layer, item: null });
    this.app.selected = null;
    this.app.pending = lonLat;
    this.say('');
    if (!this.box.isConnected) document.body.append(this.box);
    this.showForm();
    this.app.changed();
  }

  close() {
    if (!this.layer) return;
    this.overlay.stopPicking();
    this.box.remove();
    Object.assign(this, { layer: null, item: null });
    Object.assign(this.app, { selected: null, pending: null });
    this.app.changed();
  }

  head(title) {
    const close = button('×', () => this.close());
    close.setAttribute('aria-label', 'Close');
    return el('div', { className: 'flw-head' },
      el('div', {}, el('strong', { textContent: title }), el('div', { className: 'flw-status', textContent: this.layer.name })), close);
  }

  rows() {
    const { fields } = this.layer.data;
    const { attributes } = this.item;
    const chosen = this.layer.config?.popup?.flds?.filter((f) => typeof f === 'string' || Array.isArray(f));
    const list = chosen?.length
      ? chosen.map((f) => (Array.isArray(f) ? f : [f, null])).map(([name, alias]) => {
        const field = fields.find((x) => x.name === name) ?? { name };
        return { field, name: String(alias || field.alias || name) };
      })
      : fields.map((field) => ({ field, name: field.alias || field.name }));
    return list.flatMap(({ field, name }) => {
      const text = formatValue(field, attributes[field.name]);
      return text ? [el('dt', { textContent: name }), el('dd', { textContent: text })] : [];
    });
  }

  showDetails() {
    const { layer, item } = this;
    const { can } = layer.data;
    const titleField = layer.config?.popup?.t;
    const title = (titleField && String(item.attributes[titleField] ?? '')) || item.title || 'Unnamed';
    this.body.replaceChildren(this.head(title), el('dl', {}, ...this.rows()), el('div', { className: 'flw-buttons' },
      can.update ? button('Edit', () => { this.say(''); this.showForm(); }) : null,
      can.remove ? confirmButton('Delete', 'Delete for everyone?', (node) => run(node, (...a) => this.say(...a), async () => {
        this.say('Deleting…');
        await this.app.deleteFeature(layer, item);
        this.close();
      })) : null));
  }

  showForm() {
    const { layer, item } = this;
    const { data } = layer;
    const isPoint = data.geometryType === 'esriGeometryPoint';
    const before = item?.attributes ?? data.defaults;
    const inputs = formFields(data.fields).map((field) => ({ field, input: inputFor(field, before[field.name]) }));
    const starting = inputs.map(({ input }) => input.value);
    const save = el('button', { type: 'submit', textContent: item ? 'Save' : 'Add' });
    const move = button(item ? 'Move on map' : 'Change place', async () => {
      this.say('Click the new place on the map. Esc cancels.');
      const place = await this.overlay.pick();
      if (this.layer !== layer) return;
      if (place) { this.app.pending = place; this.app.changed(); }
      this.say(place ? 'The orange ring is the new place. It is not saved yet.' : '');
    });
    const form = el('form', {
      noValidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        run(save, (...a) => this.say(...a), async () => {
          const attributes = {};
          inputs.forEach(({ field, input }, i) => {
            // Only what was changed, so two people editing one feature do not undo each other.
            if (input.value !== starting[i]) attributes[field.name] = parseValue(field, input.value);
          });
          if (item && !Object.keys(attributes).length && !this.app.pending) { this.say('Nothing was changed.'); return; }
          this.say('Saving…');
          await this.app.saveFeature(layer, item, attributes, this.app.pending);
          const now = this.app.selected?.item;
          if (item && now && this.layer === layer) { this.open(layer, now); this.say('Saved.'); } else this.close();
        });
      },
    }, ...inputs.map(({ field, input }) => labelled(field.alias || field.name, input)),
    el('div', { className: 'flw-buttons' }, save, isPoint && (!item || data.can.move) ? move : null,
      button('Cancel', () => (item ? this.open(layer, item) : this.close()))));
    this.body.replaceChildren(this.head(item ? item.title || 'Edit' : 'New point'), form);
    this.keepOnScreen();
    if (!inputs.length) this.say('This layer has no columns that can be changed.');
  }

  destroy() {
    this.close();
    this.stopListening();
  }
}
