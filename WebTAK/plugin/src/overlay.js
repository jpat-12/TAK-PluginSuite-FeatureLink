// The see-through canvas over WebTAK's map. It redraws whenever the map or a layer changed, and lets
// every click through to WebTAK.
import { hits, inView, screenToLonLat, toScreen, toWorld, worldShift } from './geo.js';
import { findMap, readView } from './webtak.js';

const MAX_LABELS = 300;
const CLICK_REACH = 8;
const ORDER = ['area', 'line', 'point'];

function trace(ctx, view, shape) {
  const shift = worldShift(view, shape.box);
  ctx.beginPath();
  for (const part of shape.parts) {
    let last = null;
    part.forEach((p, i) => {
      const at = toScreen(view, p, shift);
      // Vertices closer than half a pixel cannot be seen, and detailed layers have thousands of them.
      if (last && i < part.length - 1 && Math.abs(at[0] - last[0]) + Math.abs(at[1] - last[1]) < 0.5) return;
      if (last) ctx.lineTo(at[0], at[1]); else ctx.moveTo(at[0], at[1]);
      last = at;
    });
    if (shape.kind === 'area') ctx.closePath();
  }
}

function drawMarker(ctx, [x, y], style, images) {
  const image = style.image && images.get(style.image.src);
  if (image) {
    const { width, height, dx, dy, angle } = style.image;
    ctx.save();
    ctx.translate(x + dx, y + dy);
    if (angle) ctx.rotate((angle * Math.PI) / 180);
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    ctx.restore();
    return;
  }
  // Thousands of features share a handful of looks, and copying a picture is much faster than drawing it.
  const sprite = spriteFor(style);
  ctx.drawImage(sprite, x - sprite.half, y - sprite.half, 2 * sprite.half, 2 * sprite.half);
}

const sprites = new Map();
function spriteFor(style) {
  const ratio = window.devicePixelRatio || 1;
  const key = [style.shape, style.size, style.color, style.line, style.lineWidth, ratio].join();
  let sprite = sprites.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.half = Math.ceil(style.size / 2 + style.lineWidth + 1);
    sprite.width = sprite.height = Math.ceil(2 * sprite.half * ratio);
    const ctx = sprite.getContext('2d');
    ctx.scale(sprite.width / (2 * sprite.half), sprite.height / (2 * sprite.half));
    drawSymbol(ctx, sprite.half, sprite.half, style);
    if (sprites.size > 500) sprites.clear();
    sprites.set(key, sprite);
  }
  return sprite;
}

function drawSymbol(ctx, x, y, style) {
  const r = style.size / 2;
  ctx.beginPath();
  if (style.shape === 'square') ctx.rect(x - r, y - r, 2 * r, 2 * r);
  else if (style.shape === 'diamond') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
  else if (style.shape === 'triangle') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
  else if (style.shape === 'cross') { ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); }
  else if (style.shape === 'x') { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); }
  else ctx.arc(x, y, r, 0, 2 * Math.PI);
  const open = style.shape === 'cross' || style.shape === 'x';
  if (!open) { ctx.fillStyle = style.color; ctx.fill(); }
  ctx.strokeStyle = open ? style.color : style.line;
  ctx.lineWidth = open ? 2 : style.lineWidth;
  ctx.stroke();
}

export class Overlay {
  /** @param app  { visibleLayers(), revision, tile, selected, pending, track, onMapClick(hit, event) } */
  constructor(app) {
    this.app = app;
    this.images = new Map(); // src -> loaded image, or null while loading or broken
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'flw-overlay';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.view = null;
    this.problem = '';
    this.picking = null;
    this.onDown = (event) => { this.down = [event.clientX, event.clientY]; };
    this.onClick = (event) => this.click(event);
    this.onKey = (event) => { if (event.key === 'Escape' && this.picking) this.stopPicking(); };
    document.addEventListener('pointerdown', this.onDown, true);
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('keydown', this.onKey, true);
    this.frame = requestAnimationFrame(() => this.tick());
  }

  tick() {
    this.frame = requestAnimationFrame(() => this.tick());
    try { this.update(); } catch (error) {
      // One bad frame must not stop the loop or reach WebTAK, but it must not fill the console either.
      if (this.lastError !== String(error)) console.warn('[FeatureLink] could not draw:', error);
      this.lastError = String(error);
    }
  }

  update() {
    if (!this.map?.element.isConnected || (this.map.after && !this.map.after.isConnected)) {
      // Looking through the page costs time, so without a map it is done twice a second.
      if (Date.now() - (this.lookedAt ?? 0) < 500) return;
      this.lookedAt = Date.now();
      this.map = findMap();
    }
    const { view = null, problem = '' } = readView(this.map, this.app.tile);
    if (problem !== this.problem) { this.problem = problem; this.app.changed(); }
    const key = view ? [view.x, view.y, view.scale, view.width, view.height, devicePixelRatio, this.app.revision].join() : '';
    if (key === this.key && (!view || this.canvas.isConnected)) return;
    this.key = key;
    this.view = view;
    if (!view) { this.canvas.remove(); return; }
    if (!this.canvas.isConnected) {
      if (this.map.after) this.map.after.after(this.canvas); else this.map.element.append(this.canvas);
    }
    this.draw(view);
  }

  image(src) {
    if (this.images.has(src)) return;
    this.images.set(src, null);
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.onload = () => { this.images.set(src, image); this.app.revision++; };
    image.src = src;
  }

  draw(view) {
    const { canvas } = this;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(view.width * ratio);
    canvas.height = Math.round(view.height * ratio);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const layers = this.app.visibleLayers();
    const labels = [];
    for (const kind of ORDER) {
      for (const layer of layers) {
        for (const item of layer.data.items) {
          if (item.shape?.kind !== kind || !inView(view, item.shape.box, 60)) continue;
          ctx.globalAlpha = layer.opacity * (item.style.opacity ?? 1);
          this.drawItem(ctx, view, item);
          if (layer.labels && item.title && labels.length < MAX_LABELS) labels.push({ item, layer });
        }
      }
    }
    ctx.globalAlpha = 1;
    for (const { item, layer } of labels) this.drawLabel(ctx, view, item, layer);
    if (this.app.selected?.item.shape) this.highlight(ctx, view, this.app.selected.item);
    if (this.app.track.length > 1) this.drawTrack(ctx, view, this.app.track);
    if (this.app.pending) this.drawPending(ctx, view, this.app.pending);
  }

  drawItem(ctx, view, { shape, style }) {
    if (shape.kind === 'point') {
      if (style.image) this.image(style.image.src);
      const shift = worldShift(view, shape.box);
      for (const part of shape.parts) drawMarker(ctx, toScreen(view, part[0], shift), style, this.images);
      return;
    }
    trace(ctx, view, shape);
    if (shape.kind === 'area') {
      ctx.fillStyle = style.color;
      const before = ctx.globalAlpha;
      if (style.strokeIsColor) ctx.globalAlpha = before * 0.35;
      ctx.fill('evenodd');
      ctx.globalAlpha = before;
    }
    ctx.strokeStyle = style.strokeIsColor ? style.color : style.line;
    ctx.lineWidth = style.strokeIsColor ? 3 : style.lineWidth;
    ctx.setLineDash(style.dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  anchor(view, { shape, style }) {
    if (shape.kind === 'point') {
      const [x, y] = toScreen(view, shape.parts[0][0], worldShift(view, shape.box));
      return [x, y + (style.image ? style.image.height : style.size) / 2 + 3];
    }
    return toScreen(view, [(shape.box[0] + shape.box[2]) / 2, (shape.box[1] + shape.box[3]) / 2], worldShift(view, shape.box));
  }

  drawLabel(ctx, view, item, layer) {
    const [x, y] = this.anchor(view, item);
    const look = layer.config?.lbl ?? {};
    const size = Math.max(9, Math.min(28, Number(look.sz) || 12));
    ctx.font = `${look.i ? 'italic ' : ''}${look.b ? 'bold ' : ''}${size}px 'Segoe UI', system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,.8)';
    ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(look.c) ? look.c : '#ffffff';
    const text = item.title.length > 40 ? `${item.title.slice(0, 39)}…` : item.title;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }

  highlight(ctx, view, item) {
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 3;
    if (item.shape.kind !== 'point') { trace(ctx, view, item.shape); ctx.stroke(); return; }
    const r = (item.style.image ? Math.max(item.style.image.width, item.style.image.height) : item.style.size) / 2 + 5;
    for (const part of item.shape.parts) {
      const [x, y] = toScreen(view, part[0], worldShift(view, item.shape.box));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }

  drawTrack(ctx, view, track) {
    const points = track.map(([lon, lat]) => toWorld(lon, lat));
    const xs = points.map((p) => p[0]);
    trace(ctx, view, { kind: 'line', parts: [points], box: [Math.min(...xs), 0, Math.max(...xs), 1] });
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawPending(ctx, view, [lon, lat]) {
    const [wx, wy] = toWorld(lon, lat);
    const [x, y] = toScreen(view, [wx, wy], worldShift(view, [wx, wy, wx, wy]));
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffb300';
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, 2 * Math.PI);
    ctx.moveTo(x - 17, y); ctx.lineTo(x + 17, y);
    ctx.moveTo(x, y - 17); ctx.lineTo(x, y + 17);
    ctx.stroke();
  }

  /** The next click on the map answers with [lon, lat]. Escape, or picking again, answers null. */
  pick() {
    this.stopPicking();
    if (!this.view) return Promise.resolve(null);
    document.body.classList.add('flw-picking');
    return new Promise((resolve) => { this.picking = resolve; });
  }

  stopPicking(answer = null) {
    const done = this.picking;
    this.picking = null;
    document.body.classList.remove('flw-picking');
    done?.(answer);
  }

  click(event) {
    if (!this.view || !this.map.element.contains(event.target)) return;
    // The end of a drag is a click too.
    if (this.down && Math.hypot(event.clientX - this.down[0], event.clientY - this.down[1]) > 5) return;
    const box = this.map.element.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    if (this.picking) { this.stopPicking(screenToLonLat(this.view, x, y)); return; }
    this.app.onMapClick(this.itemAt(x, y), event);
  }

  /** The topmost feature at a place on the map: points win over lines, lines over areas. */
  itemAt(x, y) {
    for (const kind of [...ORDER].reverse()) {
      for (const layer of [...this.app.visibleLayers()].reverse()) {
        for (let i = layer.data.items.length - 1; i >= 0; i--) {
          const item = layer.data.items[i];
          if (item.shape?.kind !== kind) continue;
          const size = item.style.image ? Math.max(item.style.image.width, item.style.image.height) : item.style.size;
          if (hits(this.view, item.shape, x, y, kind === 'point' ? Math.max(CLICK_REACH, size / 2 + 2) : CLICK_REACH)) {
            return { layer, item };
          }
        }
      }
    }
    return null;
  }

  /** [lon, lat] of the map's centre, or null. */
  center() {
    return this.view && screenToLonLat(this.view, this.view.width / 2, this.view.height / 2);
  }

  /** [west, south, east, north] of what the map shows; null when that crosses the date line. */
  bounds() {
    if (!this.view) return null;
    const [west, north] = screenToLonLat(this.view, 0, 0);
    const [east, south] = screenToLonLat(this.view, this.view.width, this.view.height);
    if (this.view.width >= this.view.scale || west > east) return null;
    return [west, south, east, north];
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.stopPicking();
    document.removeEventListener('pointerdown', this.onDown, true);
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('keydown', this.onKey, true);
    this.canvas.remove();
  }
}
