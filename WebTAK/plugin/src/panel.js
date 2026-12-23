import { readLayer } from './arcgis.js';
import { currentToken, currentUser, signIn, signOut } from './auth.js';
import { featureColor, toShape, viewBox } from './draw.js';
import { addStyles } from './styles.js';
import { describeWebTAK } from './webtak.js';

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

export class LayerPanel {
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
