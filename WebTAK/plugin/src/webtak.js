// WebTAK's calls for drawing on its map are not published, and guessing at WebTAK calls once blanked
// the whole page (see the Video Viewer plugin). So this only LISTS what a WebTAK offers. The list
// holds names, never values, so it is safe to paste into an issue.

export function describeWebTAK(root = globalThis.window?.WebTAK) {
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
