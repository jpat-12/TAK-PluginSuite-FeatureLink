/**
 * The map on the setup page: the layer's markers as chosen so far, over a background map.
 *
 * Everything it draws comes from window.FeatureLinkPreview (index.html). Markers and names go on one
 * canvas, because thousands of elements would make panning slow. Names and values come from the
 * layer, so they only reach the page as canvas text or through textContent.
 *
 * A wide window shows the map or the rows, by the switch in the corner. A narrow one shows the map as
 * a strip on top of Names and Symbols. The strip takes no gestures, so a finger on it scrolls the
 * page; a tap opens the bigger map.
 */

const L = window.L;
const preview = window.FeatureLinkPreview;
const byId = (id) => document.getElementById(id);
const wide = matchMedia("(min-width: 1000px)");
const finger = matchMedia("(pointer: coarse)");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

const PLAIN = { mode: "shape", shape: "circle", color: "#56646b", outlineColor: "#ffffff", size: 8, opacity: 1 };
const FIT_ZOOM = 15; // one marker alone still shows some of its surroundings
const TILE_LEVELS = 16; // the last level USGS has; beyond it tiles are stretched
const GIVE_UP_AFTER = 6; // failed tiles in a row
const CHOICE_KEY = "fl-setup-preview";

let map = null;
let markers = []; // { row, name, position, symbol, x, y, r, width }, only rows with a position
let firstRow = null; // tells a new layer from a changed setting
let rowsWithoutPosition = "";
let bounds = null;
let laidOut = null; // zoom the markers' x and y are for
let shown = []; // whether each name fits at that zoom
let look = null; // font and colors of the names
let canvasLayer = null;
let openRow = null; // the row whose card is open
let popup = null;
let placing = false; // true while this file, not the person, moves the map
let moved = false;

// ── Which view ───────────────────────────────────────────────────────────────
function chosenView() {
  try { return sessionStorage.getItem(CHOICE_KEY); } catch { return null; }
}

function choose(view) {
  try { sessionStorage.setItem(CHOICE_KEY, view); } catch { /* private window: the choice lasts until the next change */ }
  arrange(view);
}

function arrange(view = chosenView() || (markers.length ? "map" : "rows")) {
  const hasLayer = firstRow !== null;
  byId("view-switch").hidden = !hasLayer;
  preview.container.classList.toggle("as-map", hasLayer && view === "map");
  byId("view-map").setAttribute("aria-pressed", String(view === "map"));
  byId("view-rows").setAttribute("aria-pressed", String(view !== "map"));
  document.body.classList.toggle("map-strip", markers.length > 0 && ["names", "symbols"].includes(preview.step()));
  byId("map-empty").hidden = markers.length > 0;
  byId("map-empty").textContent = rowsWithoutPosition;
  for (const id of ["map", "map-tools", "map-keys"]) byId(id).hidden = !markers.length;
}

const isBig = () => document.body.classList.contains("show-map");
const isStrip = () => !wide.matches && !isBig();

function setBig(on) {
  document.body.classList.toggle("show-map", on);
  resized();
  byId(on ? "map-close" : "map-bigger").focus();
}

function noPositionText(rows) {
  const drawn = rows.some((r) => r._geometry_type && !/point/i.test(r._geometry_type));
  return drawn ? "This layer has lines or areas. The map shows points only." : "The rows of this layer have no position the map can show.";
}

// ── The markers ──────────────────────────────────────────────────────────────
function refresh() {
  const all = preview.getMarkers();
  const first = all.length ? all[0].row : null;
  const isNew = first !== firstRow;
  firstRow = first;
  const plain = preview.step() === "names";
  markers = all.filter((m) => m.position);
  for (const m of markers) {
    if (plain) m.symbol = PLAIN;
    m.r = drawnSize(m.symbol) / 2;
  }
  byId("view-rows-count").textContent = `${all.length.toLocaleString()} row${all.length === 1 ? "" : "s"}`;
  rowsWithoutPosition = markers.length ? "" : noPositionText(all.map((m) => m.row));
  look = labelLook(preview.labels());
  laidOut = null;
  if (isNew) {
    bounds = null;
    moved = false;
    closeCard();
  }
  arrange();
  if (!markers.length) stopBackground();
  // The size observer starts the map when it first gets room, and is late for a map that has it.
  if (byId("map").clientWidth && markers.length) {
    if (!map) start();
    else if (isNew) place();
    else canvasLayer.redraw();
    showBackground(isNew);
    refreshCard();
  }
}

/**
 * Pixels across: at the usual size 8 a shape is as big as in the list of symbols. An icon picked for a
 * value starts with the 8 of the shape it replaces, which would be a speck, so icons have a smallest size.
 */
function drawnSize(symbol) {
  return symbol.mode === "icon" ? Math.max(24, symbol.size) : Math.max(10, symbol.size * 3.25);
}

/** Names look like the ones on a paper map until someone turns on labels of their own. Sizes are in points. */
function labelLook(labels) {
  if (!labels) return { font: '600 15px Overpass, "Highway Gothic", Arial, sans-serif', size: 15, color: "#12262e", halo: "#ffffff", haloWidth: 4 };
  const size = Math.max(1, labels.fontSize) * 4 / 3;
  const weight = `${labels.italic ? "italic " : ""}${labels.bold ? 800 : 500}`;
  return {
    font: `${weight} ${size}px Overpass, "Highway Gothic", Arial, sans-serif`,
    size, color: labels.color, halo: labels.haloColor, haloWidth: labels.haloSize * 8 / 3,
  };
}

const LABEL_GAP = 6;
const widths = new Map(); // of each name in the font below; measuring thousands is slow
let measuredFont = "";
const shortName = (name) => (name.length > 32 ? name.slice(0, 31).trimEnd() + "…" : name);

/**
 * Which names fit. `spots` are { x, y, r, width }: a marker of radius r with its name to the right.
 * A name is left out where it would touch another marker or a name that comes before it.
 */
function namesThatFit(spots, height) {
  const CELL = 64;
  const cells = new Map();
  const eachCell = (b, fn) => {
    for (let cx = Math.floor(b.left / CELL); cx <= Math.floor(b.right / CELL); cx++) {
      for (let cy = Math.floor(b.top / CELL); cy <= Math.floor(b.bottom / CELL); cy++) {
        if (fn(cx * 0x1000000 + cy)) return true;
      }
    }
    return false;
  };
  const add = (b) => eachCell(b, (key) => {
    if (cells.has(key)) cells.get(key).push(b);
    else cells.set(key, [b]);
  });
  const touches = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  spots.forEach((s, i) => add({ left: s.x - s.r, right: s.x + s.r, top: s.y - s.r, bottom: s.y + s.r, of: i }));
  return spots.map((s, i) => {
    if (!s.width) return false;
    const left = s.x + s.r + LABEL_GAP;
    const box = { left, right: left + s.width, top: s.y - height / 2, bottom: s.y + height / 2, of: i };
    if (eachCell(box, (key) => (cells.get(key) || []).some((other) => other.of !== i && touches(box, other)))) return false;
    add(box);
    return true;
  });
}

function layOut(ctx) {
  const zoom = map.getZoom();
  if (laidOut === zoom) return;
  laidOut = zoom;
  ctx.font = look.font;
  if (measuredFont !== look.font) widths.clear();
  measuredFont = look.font;
  for (const m of markers) {
    const p = map.project([m.position.lat, m.position.lon], zoom);
    m.x = p.x;
    m.y = p.y;
    m.label = shortName(m.name);
    if (!widths.has(m.label)) widths.set(m.label, m.label && ctx.measureText(m.label).width);
    m.width = widths.get(m.label);
  }
  shown = namesThatFit(markers, look.size * 1.2);
}

const pictures = new Map(); // icon address -> <img>
const shapes = new Map(); // drawn shapes by everything that decides how they look

function picture(src) {
  if (!pictures.has(src)) {
    const img = new Image();
    img.onload = () => canvasLayer.redrawSoon();
    img.src = src;
    pictures.set(src, img);
  }
  return pictures.get(src);
}

/** Canvas ignores a color it can't read and would draw the marker black. */
const readableColor = (color, fallback) => (CSS.supports("color", color) ? color : fallback);

function shapeImage(symbol, scale) {
  const px = drawnSize(symbol);
  const key = [symbol.shape, symbol.color, symbol.outlineColor, px, scale].join("|");
  if (!shapes.has(key)) {
    const c = document.createElement("canvas");
    c.width = c.height = Math.ceil(px * scale);
    const ctx = c.getContext("2d");
    ctx.scale(c.width / 28, c.width / 28);
    const path = new Path2D(preview.shapePath(symbol.shape));
    ctx.fillStyle = readableColor(symbol.color, "#888888");
    ctx.strokeStyle = readableColor(symbol.outlineColor, "#ffffff");
    ctx.lineWidth = 2.4;
    ctx.lineJoin = "round";
    ctx.fill(path);
    ctx.stroke(path);
    shapes.set(key, c);
  }
  return shapes.get(key);
}

function drawMarker(ctx, m, scale, opacity) {
  ctx.globalAlpha = Math.min(1, Math.max(0, m.symbol.opacity * opacity));
  let { symbol } = m;
  if (symbol.mode === "icon") {
    const img = picture(symbol.src);
    if (img.naturalWidth) {
      const fit = drawnSize(symbol) / Math.max(img.naturalWidth, img.naturalHeight);
      const w = img.naturalWidth * fit, h = img.naturalHeight * fit;
      ctx.drawImage(img, m.x - w / 2, m.y - h / 2, w, h);
      return;
    }
    if (!img.complete) return;
    symbol = PLAIN; // the icon is gone
  }
  const px = drawnSize(symbol);
  ctx.drawImage(shapeImage(symbol, scale), m.x - px / 2, m.y - px / 2, px, px);
}

/** L.Renderer (pinned with Leaflet) keeps the canvas in place while the map moves and zooms. */
function makeCanvasLayer() {
  const base = L.Renderer.prototype;
  const Markers = L.Renderer.extend({
    options: { padding: 0.2 },
    getEvents() { return { ...base.getEvents.call(this), move: this._cover }; },
    _initContainer() { this._container = document.createElement("canvas"); },
    _updatePaths() {},
    /** A long drag can pass the canvas's edge before it ends. */
    _cover() {
      if (this._map.getZoom() !== this._zoom) return;
      const min = this._map.containerPointToLayerPoint([0, 0]);
      if (!this._bounds.contains(L.bounds(min, min.add(this._map.getSize())))) this._update();
    },
    _update() {
      if (this._map._animatingZoom && this._bounds) return;
      base._update.call(this);
      this.redraw();
    },
    redrawSoon() {
      if (!this._frame) this._frame = requestAnimationFrame(() => { this._frame = 0; this.redraw(); });
    },
    redraw() {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      const size = this._bounds.getSize();
      const c = this._container;
      L.DomUtil.setPosition(c, this._bounds.min);
      c.width = size.x * scale;
      c.height = size.y * scale;
      c.style.width = size.x + "px";
      c.style.height = size.y + "px";
      const ctx = c.getContext("2d");
      layOut(ctx);
      const min = this._bounds.min.add(this._map.getPixelOrigin());
      const max = min.add(size);
      ctx.scale(scale, scale);
      ctx.translate(-min.x, -min.y);
      const opacity = preview.opacity();
      const inView = (m, i) => m.x + m.r > min.x - (shown[i] ? m.width + LABEL_GAP : 0) && m.x - m.r < max.x && m.y + m.r > min.y && m.y - m.r < max.y;
      markers.forEach((m, i) => { if (inView(m, i)) drawMarker(ctx, m, scale, opacity); });

      ctx.font = look.font;
      ctx.lineJoin = "round";
      ctx.lineWidth = look.haloWidth;
      ctx.strokeStyle = look.halo;
      ctx.fillStyle = look.color;
      ctx.globalAlpha = opacity;
      markers.forEach((m, i) => {
        if (!shown[i] || !inView(m, i)) return;
        const x = m.x + m.r + LABEL_GAP, y = m.y + look.size * 0.34;
        if (look.haloWidth) ctx.strokeText(m.label, x, y);
        ctx.fillText(m.label, x, y);
      });
    },
  });
  return new Markers();
}

// ── The map ──────────────────────────────────────────────────────────────────
function start() {
  map = L.map("map", {
    attributionControl: false, zoomControl: false, minZoom: 2, maxZoom: 19,
    inertia: !still, zoomAnimation: !still, fadeAnimation: !still, markerZoomAnimation: !still,
  });
  if (still) map.panBy = (offset, options) => L.Map.prototype.panBy.call(map, offset, { ...options, animate: false });
  map.on("movestart", () => { if (!placing) moved = true; });
  map.on("zoomend", () => {
    byId("map-in").disabled = map.getZoom() >= map.getMaxZoom();
    byId("map-out").disabled = map.getZoom() <= map.getMinZoom();
  });
  map.on("click", (e) => {
    const m = markerAt(e.latlng);
    if (isStrip()) setBig(true);
    if (m) openCard(m);
  });
  map.on("mousemove", (e) => { map.getContainer().style.cursor = isStrip() || markerAt(e.latlng) ? "pointer" : ""; });
  map.on("popupclose", () => { openRow = null; });
  popup = L.popup({ closeButton: false, closeOnEscapeKey: false, maxWidth: 340, minWidth: 300, autoPanPaddingTopLeft: [16, 84], autoPanPaddingBottomRight: [16, 44] });
  canvasLayer = makeCanvasLayer();
  place();
  canvasLayer.addTo(map);
  setGestures();
  // The names are measured, so they are drawn again once the font is there.
  document.fonts.load(look.font).then(() => { laidOut = null; measuredFont = ""; canvasLayer.redrawSoon(); }, () => {});
}

/**
 * Shows every marker, with room for the switch on top and for names on the right. In the strip they
 * would lie on top of each other, so it looks one level closer, around the marker in the middle.
 */
function place() {
  const at = (m) => L.latLng(m.position.lat, m.position.lon);
  bounds = bounds || L.latLngBounds(markers.map(at));
  placing = true;
  if (isStrip()) {
    const zoom = Math.min(FIT_ZOOM, map.getBoundsZoom(bounds) + 1);
    const middle = bounds.getCenter();
    const away = (m) => (m.position.lat - middle.lat) ** 2 + (m.position.lon - middle.lng) ** 2;
    map.setView(at(markers.reduce((a, b) => (away(b) < away(a) ? b : a))), zoom, { animate: false });
  } else {
    map.fitBounds(bounds, { paddingTopLeft: [32, 88], paddingBottomRight: [96, 48], maxZoom: FIT_ZOOM, animate: false });
  }
  placing = false;
}

function setGestures() {
  const on = !isStrip();
  for (const name of ["dragging", "touchZoom", "doubleClickZoom", "scrollWheelZoom", "boxZoom", "keyboard"]) {
    if (map[name]) map[name][on ? "enable" : "disable"]();
  }
  map.getContainer().tabIndex = on ? 0 : -1;
}

function resized() {
  const el = byId("map");
  if (!el.clientWidth || !markers.length) return;
  if (!map) { start(); showBackground(); return; }
  if (isStrip()) closeCard();
  setGestures();
  placing = true;
  map.invalidateSize({ animate: false });
  placing = false;
  if (!moved || !bounds || !map.getBounds().intersects(bounds)) place();
  else canvasLayer.redraw(); // settings may have changed while the map was hidden
  refreshCard();
  showBackground();
}

// ── The background ───────────────────────────────────────────────────────────
let background = null;
let asking = null; // the one tile that is tried before the rest
let gaveUp = false;
let slow = 0;

function backgroundNote(on) {
  byId("map-note").hidden = !on;
  byId("map-credit").hidden = !background || !/^https:\/\/basemap\.nationalmap\.gov\//.test(preview.tiles());
}

/** Tries one tile first: without a connection that is one failed request, not a screen full. */
function showBackground(again = false) {
  const address = preview.tiles();
  if (again) gaveUp = false;
  if (!address || background || asking || gaveUp) return;
  const z = Math.min(TILE_LEVELS, map.getZoom());
  const at = map.project(map.getCenter(), z).divideBy(256).floor();
  const last = 2 ** z - 1;
  const clamp = (n) => Math.min(last, Math.max(0, n));
  asking = new Image();
  asking.referrerPolicy = "no-referrer";
  asking.onload = () => { stopAsking(); addBackground(address); };
  asking.onerror = () => { stopAsking(); gaveUp = true; backgroundNote(true); };
  slow = setTimeout(() => backgroundNote(true), 10_000);
  asking.src = L.Util.template(address, { z, x: clamp(at.x), y: clamp(at.y) });
}

function stopAsking() {
  clearTimeout(slow);
  if (asking) asking.onload = asking.onerror = null;
  asking = null;
}

function addBackground(address) {
  let failed = 0;
  background = L.tileLayer(address, { maxNativeZoom: TILE_LEVELS, maxZoom: 19, noWrap: true, opacity: 0.75, referrerPolicy: "no-referrer" });
  background.on("tileload", () => { failed = 0; });
  background.on("tileerror", () => {
    if (++failed < GIVE_UP_AFTER || !background) return;
    stopBackground();
    gaveUp = true;
    backgroundNote(true);
  });
  background.addTo(map);
  backgroundNote(false);
}

function stopBackground() {
  stopAsking();
  if (background) background.remove();
  background = null;
  backgroundNote(false);
}

// ── What a tap shows ─────────────────────────────────────────────────────────
function markerAt(latlng) {
  const p = map.project(latlng, laidOut);
  const reach = finger.matches ? 22 : 12;
  let best = null, nearest = Infinity;
  for (const m of markers) {
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d <= Math.max(m.r, reach) && d <= nearest) { best = m; nearest = d; }
  }
  return best;
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function cardFor(m, info) {
  const card = element("div", "card");
  card.tabIndex = -1;
  card.setAttribute("role", "group");
  card.setAttribute("aria-labelledby", "card-title");
  card.style.maxHeight = Math.max(150, Math.min(400, map.getSize().y - 180)) + "px";
  const title = element("h2", "card-title", info.title || "No name");
  title.id = "card-title";
  const close = element("button", "card-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.append(document.querySelector("#map-close svg").cloneNode(true));
  close.addEventListener("click", closeCard);
  card.append(title, close);
  if (info.ownHtml) card.append(element("p", "card-hint", "Your own HTML shows in TAK, not here."));
  else {
    const list = element("dl", "card-lines");
    for (const line of info.lines) list.append(element("dt", "", line.name), element("dd", "", line.value || "empty"));
    card.append(list);
  }
  card.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    openCard(markers[(markers.indexOf(m) + step + markers.length) % markers.length]);
  });
  return card;
}

function openCard(m, focus = true) {
  const info = preview.popupFor(m.row);
  if (!info) return;
  const card = cardFor(m, info);
  popup.options.offset = [0, -m.r - 4];
  popup.setLatLng([m.position.lat, m.position.lon]).setContent(card);
  popup.openOn(map);
  openRow = m.row;
  if (focus) card.focus({ preventScroll: true });
}

/** Keeps an open card in step with the settings, without taking the keyboard from them. */
function refreshCard() {
  if (!openRow) return;
  const m = markers.find((x) => x.row === openRow);
  if (m && preview.popupFor(m.row)) openCard(m, byId("map").contains(document.activeElement));
  else closeCard();
}

function closeCard() {
  if (!openRow) return;
  const el = map.getContainer();
  const hadFocus = el.contains(document.activeElement);
  map.closePopup(popup);
  if (hadFocus) el.focus({ preventScroll: true });
}

// ── Buttons and keys ─────────────────────────────────────────────────────────
byId("view-map").addEventListener("click", () => choose("map"));
byId("view-rows").addEventListener("click", () => choose("rows"));
byId("map-in").addEventListener("click", () => map.zoomIn());
byId("map-out").addEventListener("click", () => map.zoomOut());
byId("map-all").addEventListener("click", () => { moved = false; place(); });
byId("map-bigger").addEventListener("click", () => setBig(true));
byId("map-close").addEventListener("click", () => setBig(false));
byId("map-retry").addEventListener("click", () => {
  backgroundNote(false);
  stopAsking();
  showBackground(true);
  byId("map").focus({ preventScroll: true });
});
byId("map").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target !== e.currentTarget || isStrip()) return;
  const c = map.project(map.getCenter(), laidOut);
  openCard(markers.reduce((a, b) => (Math.hypot(b.x - c.x, b.y - c.y) < Math.hypot(a.x - c.x, a.y - c.y) ? b : a)));
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (openRow) closeCard();
  else if (isBig()) setBig(false);
});

if (L) {
  new ResizeObserver(resized).observe(byId("map"));
  preview.onChange(refresh);
  refresh();
}
