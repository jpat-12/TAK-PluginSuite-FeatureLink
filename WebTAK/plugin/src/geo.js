// Web Mercator on a 0..1 square (x to the right, y down), the way web maps lay out their tiles.
const RADIUS_KM = 6371;
const rad = (degrees) => (degrees * Math.PI) / 180;

export function toWorld(lon, lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + rad(clamped) / 2)) / (2 * Math.PI)];
}

export function toLonLat(x, y) {
  return [(x - Math.floor(x) - 0.5) * 360, (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90];
}

const usable = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

/**
 * An ArcGIS geometry as { kind: 'point' | 'line' | 'area', parts: [[[x, y], …], …], box }, in world
 * units. Null when there is nothing that can be placed on a map.
 */
export function toShape(geometry) {
  if (!geometry) return null;
  let kind = 'point';
  let parts = [];
  if (geometry.paths) {
    kind = 'line';
    parts = geometry.paths;
  } else if (geometry.rings) {
    kind = 'area';
    parts = geometry.rings;
  } else if (geometry.points) {
    parts = geometry.points.map((p) => [p]);
  } else {
    parts = [[[geometry.x, geometry.y]]];
  }
  const least = { point: 1, line: 2, area: 3 }[kind];
  parts = parts.map((part) => part.filter(usable).map(([lon, lat]) => toWorld(lon, lat)))
    .filter((part) => part.length >= least);
  if (!parts.length) return null;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    for (const [x, y] of part) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
  }
  return { kind, parts, box };
}

/** What the map shows: centre in world units, and how many pixels the whole world is wide. */
export function makeView([lon, lat], zoom, tile, width, height) {
  const [x, y] = toWorld(lon, lat);
  return { x, y, scale: tile * 2 ** zoom, width, height };
}

/** Which copy of the world to draw a shape on, so it does not vanish at the date line. */
export function worldShift(view, box) {
  return Math.round(view.x - (box[0] + box[2]) / 2);
}

export function toScreen(view, [x, y], shift = 0) {
  return [(x + shift - view.x) * view.scale + view.width / 2, (y - view.y) * view.scale + view.height / 2];
}

export function screenToLonLat(view, px, py) {
  return toLonLat(view.x + (px - view.width / 2) / view.scale, view.y + (py - view.height / 2) / view.scale);
}

export function inView(view, box, margin = 0) {
  const shift = worldShift(view, box);
  const [left, top] = toScreen(view, [box[0], box[1]], shift);
  const [right, bottom] = toScreen(view, [box[2], box[3]], shift);
  return right >= -margin && bottom >= -margin && left <= view.width + margin && top <= view.height + margin;
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whether a click at (px, py) is on the shape. `reach` is how far off it may be, in pixels. */
export function hits(view, shape, px, py, reach) {
  if (!inView(view, shape.box, reach)) return false;
  const shift = worldShift(view, shape.box);
  let inside = false;
  for (const part of shape.parts) {
    const points = part.map((p) => toScreen(view, p, shift));
    if (shape.kind === 'point') {
      if (Math.hypot(points[0][0] - px, points[0][1] - py) <= reach) return true;
      continue;
    }
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (distanceToSegment(px, py, a, b) <= reach) return true;
      // Counting crossings over every ring together leaves the holes out.
      if (shape.kind === 'area' && (a[1] > py) !== (b[1] > py)
        && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/** Distance in km and compass direction from one [lon, lat] to another. */
export function wayTo([lon1, lat1], [lon2, lat2]) {
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  const bearing = Math.atan2(Math.sin(dLon) * Math.cos(rad(lat2)),
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon));
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return {
    km: 2 * RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a))),
    direction: names[(Math.round((bearing * 4) / Math.PI) + 8) % 8],
  };
}
