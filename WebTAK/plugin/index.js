// Adds FeatureLink to WebTAK: a side drawer when WebTAK offers one, otherwise a floating button.
// The Tool, Drawer and Plugin calls are the ones the WebTAK Channels plugin uses on WebTAK 4.10.
import { App } from './src/app.js';
import { Card } from './src/card.js';
import { PLUGIN_ID } from './src/config.js';
import { Overlay } from './src/overlay.js';
import { LayerPanel } from './src/panel.js';
import { PositionSharing } from './src/position.js';
import { addStyles } from './src/styles.js';

const ICON = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
  + '<path fill="#D5D5D5" d="M12 2 1 8l11 6 11-6zM3.5 12 1 13.4l11 6 11-6L20.5 12 12 16.6z"/></svg>')}`;

// One set for the page: the layers stay on the map when the panel is closed.
let parts = null;
function openPanel(container) {
  return new LayerPanel(container, parts);
}

function startLayers() {
  addStyles();
  const app = new App();
  const overlay = new Overlay(app);
  const card = new Card(app, overlay);
  app.onMapClick = (hit, event) => {
    if (hit) card.open(hit.layer, hit.item, [event.clientX, event.clientY]);
  };
  parts = { app, overlay, card, position: new PositionSharing(app) };
  setInterval(() => app.refreshDue(), 5000);
  app.reloadAll();
}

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
      mount: (container) => { panel = openPanel(container); },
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
      description: 'ArcGIS feature layers on the map: view, style, edit and share.',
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
  const launch = Object.assign(document.createElement('button'), { className: 'flw-launch', textContent: 'FeatureLink' });
  launch.addEventListener('click', () => {
    const box = Object.assign(document.createElement('div'), { className: 'flw-float' });
    const panel = openPanel(box);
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
  try {
    startLayers();
    if (!registerWithWebTAK()) addFloatingButton();
  } catch (error) {
    console.error('[FeatureLink] could not start:', error); // again: never let it reach WebTAK
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
