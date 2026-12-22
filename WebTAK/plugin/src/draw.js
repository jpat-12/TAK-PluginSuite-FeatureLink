// Turns ArcGIS features into plain shapes for the panel's own small map.

const FALLBACK = '#3b82f6';

function cssColor(symbol) {
  const c = symbol?.color ?? symbol?.outline?.color;
  if (!Array.isArray(c) || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return FALLBACK;
  return `rgb(${c.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n)))).join(',')})`;
}

/** The colour the layer's own symbols give a feature. Picture symbols fall back to blue. */
export function featureColor(renderer, attributes) {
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
export function project([lon, lat]) {
  const clamped = Math.max(-85.05, Math.min(85.05, lat));
  const y = Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
  return [lon, (-y * 180) / Math.PI];
}

/** { kind: 'point' | 'line' | 'area', parts: [[x, y], …][] }, or null when there is no geometry. */
export function toShape(geometry) {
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
export function viewBox(shapes) {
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
