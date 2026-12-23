// Everything this plugin asks of WebTAK's map.
//
// WebTAK does not publish calls for drawing on its map, and guessing at WebTAK calls once blanked the
// whole page (see the Video Viewer plugin). So nothing is added to WebTAK's map. FeatureLink lays its own
// see-through canvas over it, and only reads where the map is: WebTAK.map.getMapProperties() returns
// { center: [lon, lat], zoom, mapMode, … }, as seen in a real WebTAK 4.10 by the CrowdCAD plugin.
import { makeView } from './geo.js';

const MAPS = '.ol-viewport, .maplibregl-map, .mapboxgl-map, .leaflet-container';
const OWN = 'flw-overlay';

function pick(object, name) {
  if (object?.[name] !== undefined) return object[name];
  return typeof object?.get === 'function' ? object.get(name) : undefined;
}

function area(node) {
  const { width, height } = node.getBoundingClientRect();
  return width * height;
}

const largest = (nodes) => nodes.reduce((best, node) => (area(node) > (best ? area(best) : 0) ? node : best), null);

/** The element WebTAK draws its map in, and the node our canvas goes right after. Null without a map. */
export function findMap(doc = document) {
  const known = largest([...doc.querySelectorAll(MAPS)]);
  if (known) return { element: known, after: known.querySelector('.ol-layers, .maplibregl-canvas-container, .mapboxgl-canvas-container') };
  const canvas = largest([...doc.querySelectorAll('canvas')].filter((c) => !c.classList.contains(OWN) && c.parentElement));
  return canvas && area(canvas) > 40000 ? { element: canvas.parentElement, after: canvas } : null;
}

/** @returns {{ view: object } | { problem: string }}  `tile` is 256, 512, or null to go by the kind of map. */
export function readView(map, tile, root = window.WebTAK) {
  if (!map) return { problem: 'WebTAK\'s map was not found on this page.' };
  let props;
  try { props = root.map.getMapProperties(); } catch { return { problem: 'This WebTAK does not say where its map is.' }; }
  let center = pick(props, 'center');
  if (typeof center?.toArray === 'function') center = center.toArray();
  const zoom = Number(pick(props, 'zoom') ?? NaN);
  const [lon, lat] = Array.isArray(center) ? center.map(Number) : [];
  if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) || !Number.isFinite(zoom)) {
    return { problem: 'This WebTAK does not say where its map is.' };
  }
  // A layer in the wrong place is worse than no layer, so anything but a flat, north-up map is refused.
  if (/3d|globe|cesium|perspective/i.test(String(pick(props, 'mapMode') ?? ''))) {
    return { problem: 'Layers are hidden in 3D. Switch WebTAK to its 2D map.' };
  }
  if (['rotation', 'bearing', 'pitch', 'tilt'].some((name) => Math.abs(Number(pick(props, name)) || 0) > 1e-6)) {
    return { problem: 'Layers are hidden while the map is turned. Point it north up.' };
  }
  const { width, height } = map.element.getBoundingClientRect();
  if (!width || !height) return { problem: 'WebTAK\'s map is not on screen.' };
  const usual = map.element.matches('.maplibregl-map, .mapboxgl-map') ? 512 : 256;
  return { view: makeView([lon, lat], zoom, tile ?? usual, width, height) };
}

/** The signed-in user's name, for a first guess at a callsign. */
export function webtakUser(root = window.WebTAK) {
  try {
    const user = root.user.getUser();
    const name = user.callsign || user.username || user.name;
    return typeof name === 'string' ? name.trim().slice(0, 100) : '';
  } catch { return ''; }
}

/** What to send when the map does not line up. The list holds names, never values, so it is safe to share. */
export function describeWebTAK(root = window.WebTAK) {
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
