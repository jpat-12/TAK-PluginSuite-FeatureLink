// How a feature looks: from an imported FeatureLink config when it has one, otherwise from the
// layer's own ArcGIS symbols.
//
//   { shape, size, color, line, lineWidth, dash, image }
//
// `color` fills points and areas, `line` is the stroke. `image` is { src, width, height, dx, dy, angle }.
import { isTokenTrustedHost } from '../../../CloudTAK/plugin/lib/arcgisUrl.ts';

const FALLBACK = '#3b82f6';
const PX_PER_PT = 4 / 3; // ArcGIS sizes are in points
const SHAPES = {
  esriSMSSquare: 'square', esriSMSDiamond: 'diamond', esriSMSTriangle: 'triangle', esriSMSCross: 'cross', esriSMSX: 'x',
};
const DASHES = { esriSLSDash: [8, 5], esriSLSDashDot: [8, 4, 2, 4], esriSLSDashDotDot: [8, 4, 2, 4, 2, 4], esriSLSDot: [2, 4] };
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'];

function cssColor(c) {
  if (!Array.isArray(c) || c.length < 3 || !c.every(Number.isFinite)) return null;
  const [r, g, b] = c.map((n) => Math.max(0, Math.min(255, Math.round(n))));
  return `rgba(${r},${g},${b},${c.length > 3 ? Math.max(0, Math.min(255, c[3])) / 255 : 1})`;
}

/** Pictures only come from inside the layer, from ArcGIS, or from the layer's own server. */
export function safeImageUrl(url, layerUrl) {
  try {
    return new URL(url).protocol === 'https:' && isTokenTrustedHost(url, layerUrl) ? url : null;
  } catch { return null; }
}

function picture(symbol, layerUrl) {
  if (symbol?.type !== 'esriPMS') return null;
  const src = symbol.imageData && IMAGE_TYPES.includes(symbol.contentType)
    ? `data:${symbol.contentType};base64,${symbol.imageData}` : safeImageUrl(symbol.url, layerUrl);
  if (!src) return null;
  const size = (n) => Math.max(4, Math.min(96, (Number(n) || 18) * PX_PER_PT));
  return {
    src,
    width: size(symbol.width),
    height: size(symbol.height),
    dx: (Number(symbol.xoffset) || 0) * PX_PER_PT,
    dy: -(Number(symbol.yoffset) || 0) * PX_PER_PT,
    angle: Number(symbol.angle) || 0,
  };
}

/** The ArcGIS symbol a layer's renderer gives a feature. */
export function symbolFor(renderer, attributes) {
  if (renderer?.type === 'uniqueValue') {
    const value = [renderer.field1, renderer.field2, renderer.field3].filter(Boolean)
      .map((f) => attributes[f] ?? '<Null>').join(renderer.fieldDelimiter || ',');
    return renderer.uniqueValueInfos?.find((info) => String(info.value) === value)?.symbol ?? renderer.defaultSymbol;
  }
  if (renderer?.type === 'classBreaks') {
    let value = attributes[renderer.field];
    if (renderer.normalizationType === 'esriNormalizeByField') value /= attributes[renderer.normalizationField];
    const hit = Number.isFinite(value) && value >= (renderer.minValue ?? -Infinity)
      && renderer.classBreakInfos?.find((info) => value <= info.classMaxValue);
    return hit ? hit.symbol : renderer.defaultSymbol;
  }
  return renderer?.symbol;
}

function fromSymbol(symbol, layerUrl) {
  const image = picture(symbol, layerUrl);
  const own = cssColor(symbol?.color);
  const edge = symbol?.type === 'esriSLS' ? symbol : symbol?.outline;
  const hollow = symbol?.type === 'esriSFS' && symbol.style === 'esriSFSNull';
  const noEdge = edge?.style === 'esriSLSNull';
  return {
    shape: SHAPES[symbol?.style] ?? 'circle',
    size: Math.max(5, Math.min(64, (Number(symbol?.size) || 9) * PX_PER_PT)),
    color: hollow ? 'transparent' : own ?? FALLBACK,
    line: noEdge ? 'transparent' : cssColor(edge?.color) ?? (symbol?.type === 'esriSMS' ? '#ffffff' : own ?? FALLBACK),
    lineWidth: Math.max(1, Math.min(20, (Number(edge?.width) || 1) * PX_PER_PT)),
    dash: DASHES[edge?.style] ?? [],
    image,
  };
}

// The configurator writes some of these as words, other FeatureLink clients as symbols.
const TESTS = {
  '=': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  contains: (a, b) => a.includes(b),
  startswith: (a, b) => a.startsWith(b),
  isempty: (a) => a === '',
  isnotempty: (a) => a !== '',
  '>': (a, b) => Number(a) > Number(b),
  '<': (a, b) => Number(a) < Number(b),
  '>=': (a, b) => Number(a) >= Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
};
const testFor = (name) => TESTS[String(name).replace(/\s+/g, '').toLowerCase().replace('≠', '!=')];

/** The part of a config's `sym` that applies to a feature: { c, sh, m, up, … }. */
export function configEntry(sym, attributes) {
  const text = (field) => String(attributes[field] ?? '');
  const byValue = (list) => list?.find((e) => String(e?.v) === text(sym.f));
  const byRule = () => (sym.rules ?? sym.r)?.find((rule) => rule
    && !(/^[<>]/.test(rule.o) && text(rule.f).trim() === '') && testFor(rule.o)?.(text(rule.f), String(rule.v ?? '')));
  switch (sym.t) {
    case 'uv': return byValue(sym.uv) ?? {};
    case 'rb': return byRule() ?? { c: sym.dc };
    case 'adv': return byValue(sym.vs) ?? byRule() ?? {};
    case 'cb': {
      const value = text(sym.f).trim() === '' ? NaN : Number(text(sym.f));
      const last = (sym.cb?.length ?? 0) - 1;
      return sym.cb?.find((b, i) => value >= b.mn && (i === last ? value <= b.mx : value < b.mx)) ?? {};
    }
    default: return {};
  }
}

const hex = (value) => (/^#[0-9a-f]{3,8}$/i.test(value) ? value : null);

/** @param icons  Map from an icon path ("uid/group/file.png") to a data: address, from imported packages. */
export function featureStyle({ url, renderer, config }, attributes, icons = new Map()) {
  const base = fromSymbol(symbolFor(config?.rendererOverride ?? renderer, attributes), url);
  const sym = config?.sym;
  if (!sym) return base;
  const entry = configEntry(sym, attributes);
  const color = hex(entry.c) ?? hex(sym.c) ?? '#3388ff';
  const wantsIcon = sym.t === 'ic' || entry.m === 'icon';
  let image = null;
  if (wantsIcon) {
    const from = sym.t === 'ic' ? sym : entry;
    const size = Math.max(12, Math.min(96, Number(sym.sz) || 28));
    const src = icons.get(from.up) ?? safeImageUrl(from.up, url);
    // An icon that never reached this browser: the layer's own picture is the next best thing.
    image = src ? { src, width: size, height: size, dx: 0, dy: 0, angle: 0 } : base.image;
  }
  return {
    shape: entry.sh ?? sym.sh ?? 'circle',
    size: Math.max(5, Math.min(64, Number(sym.sz) || 12)),
    color,
    line: hex(sym.oc) ?? '#ffffff',
    lineWidth: 1.5,
    dash: [],
    image,
    opacity: Math.max(0, Math.min(1, Number(sym.op ?? 1))),
    strokeIsColor: true, // a config has one colour, so lines and area edges use it too
  };
}
