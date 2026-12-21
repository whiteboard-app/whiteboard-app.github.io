// Drawing the board on the canvas.
//
// The board is drawn in tiles of 256 × 256 device pixels, kept between frames: panning only
// pastes tiles, and a change redraws just the tiles it touches. Tiles come in zoom levels
// (powers of two); a frame uses the level at or just above the screen's resolution and
// scales it down by at most half, so ink stays sharp. A tile that is missing (and cannot be
// drawn within this frame's time) is stood in for by a coarser one, or by its old self, or by
// the finer ones under it.
//
// Over the tiles go the paper's pattern (beneath, in fact: tiles are transparent) and what
// the editor draws live: the stroke in progress, the lasso, the selection, space being put in
// or taken out, the eraser, the laser. Frames (slides) are not in the tiles: they are drawn
// every frame between the pattern and the tiles, so that they are under everything, their
// lines and names the same size on the screen whatever the zoom.
//
// Items are drawn in drawOrder (board.js): as stacked, highlighter under ink. Text boxes are
// drawn as pictures too: each is an SVG whose <foreignObject> holds its HTML and MathML (the
// same markup as in the exported file), which the browser draws as an image — once per zoom
// level, kept by its look (text, colour, size, and the board's LaTeX macros the box uses:
// math.js's macrosUsed), so that a box moved keeps its image, and a changed definition draws
// again only the boxes that use it.
//
// Browser only (canvas); the geometry it draws is tested in geometry.test.js, what it keeps
// in render.test.js (with the browser stood in for).

import { strokeRuns, simplePath, intersects, pointsBBox } from './geometry.js';
import { viewRect } from './camera.js';
import { HIGHLIGHT_OPACITY, textXHTML, TEXT_CSS, TEXT_FONT, FRAME_LABEL } from './svgfile.js';
import { lookOf, inkOn, highlightOn, highlightSplit } from './surface.js';
import { drawOrder, textRoom } from './board.js';
import { pageRect, pageIndexAt } from './pages.js';
import { macrosUsed } from './math.js';
import { LASER_FADE_MS } from './editor.js';
import { thumbFit, THUMB_W, THUMB_H } from './boardlist.js';
import { labelBox, labelShown, cutName, LABEL_PX, LABEL_GAP_PX } from './frames.js';
import { jpegInfo } from './pdf.js';

const TILE = 256;
const MAX_TILES = 320; // ~80 MB of pixels at most, besides those on screen now
const BUDGET_MS = 10; // tile drawing per frame; the rest waits for the next frame
/** how much of the desk's colour covers what lies off the pages of a board of pages */
const OFF_PAGE_VEIL = 0.75;
const PICTURE_BYTES = 256 * 2 ** 20; // decoded pictures kept, besides those just drawn
const TEXT_BYTES = 128 * 2 ** 20; // text boxes' images kept, besides those just drawn
// The biggest picture decoded. Pictures put on a board here are at most 4096 a side (ui.js's
// MAX_SIDE); one from a file or a peer may claim anything, and a few hundred KB of PNG can
// say 40000 × 40000, gigabytes once decoded (browsers decode it whole before making it
// smaller). Bigger ones, or ones whose size cannot be read, are drawn as missing.
export const MAX_PICTURE_SIDE = 8192;
export const MAX_PICTURE_PIXELS = 2 ** 25; // 32 MP: 128 MB decoded

/** @typedef {import('./board.js').Item} Item */

const pathCache = new WeakMap();
function runsOf(item) {
  let r = pathCache.get(item);
  if (!r) {
    r = strokeRuns(item.tool, item.size, item.pts).map(({ w, d }) => ({ w, p: new Path2D(d) }));
    pathCache.set(item, r);
  }
  return r;
}

function hexAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Below this many device pixels per world unit, strokes are drawn as plain polylines.
const DETAIL_SCALE = 0.35;
const simpleCache = new WeakMap();
const thumbTextCache = new WeakMap();
const usesCache = new WeakMap();

/** The images of a text box kept in `cache` (key → {img}), as drawn with the macros it uses now. */
function textEntries(cache, it, macros) {
  const uses = usesOf(it, macros);
  let m = cache.get(it);
  if (!m || m.uses !== uses) cache.set(it, (m = { uses, images: new Map() }));
  return m.images;
}

// frames' names as cut to the room they have (in pixels: the name is the same size on the
// screen at any zoom): name → room → what is drawn
const labelCache = new Map();

/** Frame name `name` cut to `room` pixels (frames.js's cutName), in `ctx`'s font for `zoom`. */
function labelText(ctx, name, room, zoom) {
  let m = labelCache.get(name);
  if (!m) {
    if (labelCache.size > 2000) labelCache.clear();
    labelCache.set(name, (m = new Map()));
  }
  let cut = m.get(room);
  if (cut === undefined && m.size > 64) m.clear();
  if (cut === undefined) m.set(room, (cut = cutName(name, room, (s) => ctx.measureText(s).width * zoom)));
  return cut;
}

/** What of `macros` text box `it` uses (macrosUsed), kept for the last macros asked about. */
function usesOf(it, macros) {
  return textLook(it, macros).uses;
}

/**
 * What decides how text box `it` looks with `macros` (its place, turn and z do not): `look`,
 * and `kin`, the same but for its size (a box scaled looks as it did, bigger or smaller).
 * @returns {{uses: string, look: string, kin: string}}
 */
function textLook(it, macros) {
  const hit = usesCache.get(it);
  if (hit?.macros === macros) return hit;
  let uses = '';
  // macrosUsed does not throw; but should anything, one box must not stop the board's drawing
  try { uses = macrosUsed(it.text, macros); } catch { /* drawn as it is */ }
  const kin = JSON.stringify([it.text, it.color, uses]);
  const look = JSON.stringify([it.text, it.color, uses, it.size, it.w, it.h]);
  const out = { macros, uses, look, kin };
  usesCache.set(it, out);
  return out;
}
/**
 * The item as a plain polyline for drawing at `scale`, kept for the power of two at or above
 * it: a scale that changes every frame (a selection being scaled) does not add a path each time.
 */
function simpleOf(item, scale) {
  scale = 2 ** Math.ceil(Math.log2(scale));
  let m = simpleCache.get(item);
  if (!m) simpleCache.set(item, (m = new Map()));
  let r = m.get(scale);
  if (!r) {
    r = [{ w: item.size, p: new Path2D(simplePath(item.pts, 1.5 / scale)) }];
    m.set(scale, r);
  }
  return r;
}

/** the fewest pixels a text box's image has on its long side (textScale) */
const TEXT_MIN_PX = 64;

/**
 * The pixels a unit a text box's image is drawn at for `scale` device pixels a unit: the
 * power of two at or above it, but none bigger than 4096 pixels a side for a box of `room`,
 * and none smaller than 64 on its long side: zoomed out further, that image is drawn smaller
 * rather than the box laid out again at every level.
 */
export function textScale(scale, [w, h]) {
  const long = Math.max(w, h, 1);
  const least = 2 ** Math.ceil(Math.log2(TEXT_MIN_PX / long));
  return Math.min(Math.max(2 ** Math.ceil(Math.log2(scale)), least), 2 ** Math.floor(Math.log2(4096 / long)));
}

/**
 * A picture's size as shown (a JPEG turned by its Exif orientation) from the first bytes of
 * its file: a PNG, GIF, WebP or JPEG. Null if it cannot be read from them.
 */
export function pictureSize(b) {
  const u16 = (i) => b[i] | (b[i + 1] << 8), u24 = (i) => u16(i) | (b[i + 2] << 16);
  const tag = (i, t) => String.fromCharCode(...b.subarray(i, i + t.length)) === t;
  let size = null;
  if (b.length >= 24 && tag(1, 'PNG') && tag(12, 'IHDR')) {
    const be = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    size = { width: be(16), height: be(20) };
  } else if (b.length >= 10 && tag(0, 'GIF8')) size = { width: u16(6), height: u16(8) };
  else if (b.length >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8 ')) size = { width: u16(26) & 0x3fff, height: u16(28) & 0x3fff };
    else if (tag(12, 'VP8L')) {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      size = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    } else if (tag(12, 'VP8X')) size = { width: u24(24) + 1, height: u24(27) + 1 };
  } else {
    const j = jpegInfo(b);
    if (j) size = j.orientation >= 5 && j.orientation <= 8 ? { width: j.height, height: j.width } : { width: j.width, height: j.height };
    else size = jpegFrame(b);
  }
  return size?.width > 0 && size.height > 0 ? size : null;
}

/** A JPEG's size from its frame header, however it is coded (jpegInfo takes only some). */
function jpegFrame(b) {
  if (!(b.length > 4) || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: (b[i + 7] << 8) | b[i + 8], height: (b[i + 5] << 8) | b[i + 6] };
    if (m === 0xd9 || m === 0xda) return null;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

/** Is a picture of this size (`pictureSize`'s; null: unknown) one to decode? */
export function pictureFits(size) {
  return !!size && size.width <= MAX_PICTURE_SIDE && size.height <= MAX_PICTURE_SIDE && size.width * size.height <= MAX_PICTURE_PIXELS;
}

/** The size of the picture in `blob` (pictureSize), read from as much of it as that takes. */
export async function blobPictureSize(blob) {
  const head = pictureSize(new Uint8Array(await blob.slice(0, 2 ** 18).arrayBuffer()));
  // a JPEG may have more than that before its frame header
  return head ?? (blob.size > 2 ** 18 ? pictureSize(new Uint8Array(await blob.arrayBuffer())) : null);
}

/**
 * How many times a picture of `w` × `h` pixels can be halved and still have a pixel for each
 * device pixel when item `it` is drawn at `scale` device pixels a unit (0: as it is).
 */
export function pictureHalvings(w, h, it, scale) {
  const k = Math.floor(Math.log2(Math.min(w / (it.w * scale), h / (it.h * scale))));
  return k > 0 ? Math.min(k, Math.floor(Math.log2(Math.min(w, h)))) : 0;
}

/**
 * Draw one stroke (an item, or the one being drawn) with the context's current transform, as
 * it is shown on `surface` (surface.js). `clear`: drawn on a tile, transparent where nothing
 * is drawn yet, so a highlighter's colour comes already mixed with the surface. `minWidth`:
 * no line is thinner (in world units), for small pictures of the board.
 */
export function drawStroke(ctx, s, runs = runsOf(s), surface = 'paper', clear = false, minWidth = 0, split = null) {
  const hl = s.tool === 'highlighter';
  const paint = (op, color) => {
    ctx.globalCompositeOperation = op;
    ctx.strokeStyle = color;
    for (const { w, p } of runs) {
      ctx.lineWidth = Math.max(w, minWidth);
      ctx.stroke(p);
    }
    ctx.globalCompositeOperation = 'source-over';
  };
  if (!hl) { paint('source-over', inkOn(s.color, surface)); return; }
  const color = hexAlpha(clear ? highlightOn(s.color, surface) : s.color, HIGHLIGHT_OPACITY);
  if (!split) { paint(lookOf(surface).blend, color); return; }
  // over pictures, multiplied as on paper (they are drawn beneath, even on a tile)…
  ctx.save();
  ctx.beginPath();
  for (const q of split.quads) quadPath(ctx, q);
  ctx.clip();
  paint('multiply', hexAlpha(s.color, HIGHLIGHT_OPACITY));
  ctx.restore();
  // …and elsewhere as the surface has it: cut out of each picture in turn
  ctx.save();
  const [x0, y0, x1, y1] = split.box;
  for (const q of split.quads) {
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    quadPath(ctx, q);
    ctx.clip('evenodd');
  }
  paint(lookOf(surface).blend, color);
  ctx.restore();
}

function quadPath(ctx, q) {
  ctx.moveTo(q[0], q[1]);
  for (let i = 2; i < q.length; i += 2) ctx.lineTo(q[i], q[i + 1]);
  ctx.closePath();
}

function prepare(ctx) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/**
 * An SVG document (svgfile.js's toSVG) drawn on a new canvas `width` × `height` pixels, for
 * a .png. Loaded from a data: URL: a picture made from a blob: URL and holding text
 * boxes (a <foreignObject>) would leave the canvas unreadable in Chrome.
 */
export async function rasterize(svg, width, height) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // a canvas bigger than the browser allows has no context (iOS: over 4096 × 4096 pixels)
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`a picture of ${width} × ${height} pixels is too big for this browser`);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

/** A text box as an SVG image of `s` pixels a unit, as shown on `surface` under `macros`. */
function textSVG(it, surface, macros, s) {
  const [w, h] = textRoom(it);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w * s)}" height="${Math.ceil(h * s)}" viewBox="0 0 ${w} ${h}">` +
    `<style>${TEXT_CSS}</style><foreignObject x="0" y="0" width="${w}" height="${h}">${textXHTML(it, inkOn(it.color, surface), macros)}</foreignObject></svg>`;
}

const PDF_TEXT_SCALE = 4; // a text box in a .pdf: four pixels a unit…
const PDF_TEXT_SIDE = 8192; // …and no more than this a side…
const PDF_TEXT_PIXELS = 4096 * 4096; // …nor in all: the most a canvas can hold on iOS

/** The pixels a unit a text box of room `[w, h]` (textRoom) is drawn at for a .pdf. */
export function pdfTextScale([w, h]) {
  let s = Math.min(PDF_TEXT_SCALE, PDF_TEXT_SIDE / Math.max(w, h, 1), Math.sqrt(PDF_TEXT_PIXELS / Math.max(1, w * h)));
  // the canvas is whole pixels, rounded up
  while (Math.ceil(w * s) * Math.ceil(h * s) > PDF_TEXT_PIXELS) s *= 0.999;
  return s;
}

/** The pixels of a canvas: {width, height, rgba}. */
function pixelsOf(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`a picture of ${canvas.width} × ${canvas.height} pixels is too big for this browser`);
  return { width: canvas.width, height: canvas.height, rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
}

/**
 * A text box's pixels for a .pdf (pdf.js), drawn over its textRoom as on the board, on
 * nothing (see-through). From a data: URL, as `rasterize`: a blob: one leaves the canvas
 * unreadable in Chrome.
 */
export async function textPixels(it, surface, macros) {
  const [w, h] = textRoom(it);
  const s = pdfTextScale([w, h]);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(textSVG(it, surface, macros, s))}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * s));
  canvas.height = Math.max(1, Math.ceil(h * s));
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return pixelsOf(canvas);
}

/**
 * A frame's name for a .pdf, as the .svg writes it (FRAME_LABEL units, the label colour):
 * its pixels and its size in board units, the baseline FRAME_LABEL below its top.
 */
export function labelPixels(name, surface) {
  const s = PDF_TEXT_SCALE;
  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d');
  const font = `${FRAME_LABEL * s}px ${TEXT_FONT}`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(name).width / s) + 2, h = Math.ceil(FRAME_LABEL * 1.3);
  canvas.width = Math.min(PDF_TEXT_SIDE, w * s);
  canvas.height = h * s;
  ctx = canvas.getContext('2d');
  ctx.font = font;
  ctx.fillStyle = lookOf(surface).label;
  ctx.fillText(name, 0, FRAME_LABEL * s);
  return { ...pixelsOf(canvas), w: canvas.width / s, h };
}

/**
 * A picture's pixels (a PNG, GIF or WebP: its first frame), made smaller if a side is over
 * `max`; null if it is too big to decode (pictureFits).
 */
export async function picturePixels(blob, max) {
  if (!pictureFits(await blobPictureSize(blob))) return null;
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * k));
  canvas.height = Math.max(1, Math.round(bmp.height * k));
  canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return pixelsOf(canvas);
}

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./editor.js').Editor} editor
   */
  constructor(canvas, editor) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.editor = editor;
    this.dpr = 1;
    this.background = 'dots';
    this.surface = 'paper'; // or 'blackboard' (surface.js)
    this.accent = '#a1155b';
    /** whether frames' names are drawn (not while presenting) */
    this.labels = true;
    /** @type {Map<string, {canvas: HTMLCanvasElement|null, rect: number[], stale: boolean}>} */
    this.tiles = new Map();
    this.frame = 0; // counts draw()s: a tile's `used` is the last frame that showed it
    this.pending = false;
    this.spare = [];
    /**
     * pictures: asset id → {state: 'loading', 'ready' or 'missing', w, h: its size, 0 if
     * unknown, minK: the fewest halvings it decodes at, if one more failed}
     */
    this.pictures = new Map();
    /**
     * pictures decoded, least recently drawn first: `${id}/${halvings}` → {bitmap (null while
     * it is decoded), bytes, used: the last frame that drew it}; PICTURE_BYTES at most, besides
     * those just drawn
     */
    this.bitmaps = new Map();
    this.bitmapBytes = 0;
    /**
     * text boxes' images, least recently drawn first, by look (textLook), not by item: a box
     * moved, turned or restacked is a new item that looks the same, drawn at once from them.
     * look → {images: `${surface}:${scale}` → {img (null while it is drawn), surface, s, bytes},
     * bytes, used: the last frame that drew it}; TEXT_BYTES at most, besides those just drawn
     */
    this.texts = new Map();
    this.textBytes = 0;
    /** text box id → its look last drawn, which stands in while the box scaled is drawn again */
    this.textLooks = new Map();
    /** `loadAsset` (set by ui.js) fetches a picture's bytes */
    /** @type {(id: string) => Promise<Blob|undefined>} */
    this.loadAsset = async () => undefined;
    /** the board's LaTeX macros (math.js's collectMacros) */
    this.macros = new Map();
  }

  /** The board's macros changed: draw again the text boxes whose look they change. */
  setMacros(macros) {
    const old = this.macros;
    this.macros = macros;
    for (const it of this.editor.board.items.values()) {
      if (it.kind === 'text' && usesOf(it, old) !== usesOf(it, macros)) this.invalidate(it.bbox);
    }
  }

  /**
   * A picture's bitmap for drawing item `it` at `scale` device pixels a unit, decoded no
   * bigger than that needs (pictureHalvings), or null while it is loaded (its tiles are drawn
   * again then). Meanwhile another size of it stands in, if one is decoded. `done`: it is the
   * one asked for, or the picture is missing.
   * @returns {{bitmap: ImageBitmap|null, done: boolean}}
   */
  pictureFor(it, scale) {
    const id = it.asset;
    const p = this.pictures.get(id) ?? this.#readPicture(id);
    if (p.state !== 'ready') return { bitmap: null, done: p.state === 'missing' };
    const k = Math.max(p.minK ?? 0, p.w ? pictureHalvings(p.w, p.h, it, scale) : 0);
    const key = `${id}/${k}`;
    let b = this.bitmaps.get(key);
    if (b) {
      this.bitmaps.delete(key);
      this.bitmaps.set(key, b);
      b.used = Math.max(b.used, this.frame);
    } else b = this.#decode(id, p, k);
    if (b.bitmap) return { bitmap: b.bitmap, done: true };
    for (let d = 1; d <= 30; d++) {
      for (const o of [this.bitmaps.get(`${id}/${k - d}`), this.bitmaps.get(`${id}/${k + d}`)]) {
        if (o?.bitmap) { o.used = Math.max(o.used, this.frame); return { bitmap: o.bitmap, done: false }; }
      }
    }
    return { bitmap: null, done: false };
  }

  /** Start reading the size of picture `id` (from the first bytes of its file, pictureSize). */
  #readPicture(id) {
    const p = { state: 'loading', w: 0, h: 0 };
    this.pictures.set(id, p);
    this.loadAsset(id)
      .then(async (blob) => {
        if (this.pictures.get(id) !== p) return;
        const size = blob && await blobPictureSize(blob);
        // too big to decode, or of a size that cannot be read (so it might be): not drawn
        if (!pictureFits(size)) { p.state = 'missing'; return; }
        p.w = size.width;
        p.h = size.height;
        p.state = 'ready';
      })
      .catch(() => { p.state = 'missing'; })
      .finally(() => { if (this.pictures.get(id) === p) this.#redrawAsset(id); });
    return p;
  }

  /** Start decoding picture `id` (`p` in this.pictures) halved `k` times. */
  #decode(id, p, k) {
    const key = `${id}/${k}`;
    const b = { bitmap: null, bytes: 0, used: this.frame };
    this.bitmaps.set(key, b);
    const opts = k && p.w
      ? { resizeWidth: Math.max(1, Math.round(p.w / 2 ** k)), resizeHeight: Math.max(1, Math.round(p.h / 2 ** k)), resizeQuality: 'high' }
      : {};
    let bytes = false;
    this.loadAsset(id)
      .then((blob) => { bytes = !!blob; return blob ? createImageBitmap(blob, opts) : null; })
      .then((bmp) => {
        // forgotten meanwhile (another board): not kept
        if (this.bitmaps.get(key) !== b) { bmp?.close?.(); return; }
        if (!bmp) throw new Error('no bytes');
        b.bitmap = bmp;
        b.bytes = bmp.width * bmp.height * 4;
        // kept through the frame that draws it
        b.used = this.frame + 1;
        this.bitmapBytes += b.bytes;
        if (!p.w) { p.w = bmp.width; p.h = bmp.height; }
        this.#redrawAsset(id);
      })
      .catch(() => {
        if (this.bitmaps.get(key) !== b) return;
        this.bitmaps.delete(key);
        // not at this size (out of memory, say: a big photo on an iPad): smaller, while it can be
        if (bytes && p.w && 2 ** (k + 1) <= Math.max(p.w, p.h)) p.minK = Math.max(p.minK ?? 0, k + 1);
        else p.state = 'missing';
        this.#redrawAsset(id);
      });
    return b;
  }

  /** Close the least recently drawn pictures beyond PICTURE_BYTES (they are decoded again when drawn). */
  #trimBitmaps() {
    for (const [key, b] of this.bitmaps) {
      if (this.bitmapBytes <= PICTURE_BYTES) break;
      if (!b.bitmap || b.used >= this.frame) continue; // being decoded, or just drawn
      b.bitmap.close?.();
      this.bitmapBytes -= b.bytes;
      this.bitmaps.delete(key);
    }
  }

  /** Draw the pictures of asset `id` again. */
  #redrawAsset(id) {
    for (const it of this.editor.board.items.values()) if (it.kind === 'image' && it.asset === id) this.invalidate(it.bbox);
  }

  /** Let go of picture `id`'s bitmaps. */
  #dropBitmaps(id) {
    for (const [key, b] of this.bitmaps) {
      if (!key.startsWith(`${id}/`)) continue;
      b.bitmap?.close?.();
      this.bitmapBytes -= b.bytes;
      this.bitmaps.delete(key);
    }
  }

  /** A picture whose bytes have just been stored (from another browser, a file): load it again where it is used. */
  forgetBitmap(id) {
    if (this.pictures.get(id)?.state === 'ready') return;
    this.pictures.delete(id);
    this.#dropBitmaps(id);
    this.#redrawAsset(id);
  }

  /** Another board is opened: let go of the pictures decoded so far (they are loaded again when drawn). */
  forgetBitmaps() {
    for (const b of this.bitmaps.values()) b.bitmap?.close?.();
    this.bitmaps.clear();
    this.bitmapBytes = 0;
    this.pictures.clear();
    // text images are kept by look (another board may have the same), but not by id
    this.textLooks.clear();
  }

  /** A picture just made: no need to load it. */
  addBitmap(id, bitmap) {
    this.#dropBitmaps(id);
    this.pictures.set(id, { state: 'ready', w: bitmap.width, h: bitmap.height });
    const bytes = bitmap.width * bitmap.height * 4;
    this.bitmaps.set(`${id}/0`, { bitmap, bytes, used: this.frame + 1 });
    this.bitmapBytes += bytes;
  }

  /**
   * Draw a picture item at `scale` device pixels a unit (a grey box while it loads, a crossed
   * one if it is missing). Whether it is drawn as it will stay (pictureFor's `done`).
   */
  drawImageItem(ctx, it, scale) {
    const { bitmap, done } = this.pictureFor(it, scale);
    if (bitmap) { ctx.drawImage(bitmap, 0, 0, it.w, it.h); return done; }
    ctx.fillStyle = '#e9ecef';
    ctx.fillRect(0, 0, it.w, it.h);
    if (this.pictures.get(it.asset)?.state === 'missing') {
      ctx.strokeStyle = '#adb5bd';
      ctx.lineWidth = Math.max(it.w, it.h) / 100;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(it.w, it.h);
      ctx.moveTo(it.w, 0); ctx.lineTo(0, it.h);
      ctx.stroke();
    }
    return done;
  }

  /**
   * A text box as an image drawn for `scale` device pixels per world unit (textScale). While
   * the browser draws it, the image for another scale stands in, or null if there is none (its
   * tiles are drawn again once it is drawn).
   */
  textImage(it, scale) {
    const room = textRoom(it);
    const s = textScale(scale, room);
    const { look, kin } = textLook(it, this.macros);
    let m = this.texts.get(look);
    if (m) this.texts.delete(look);
    else m = { images: new Map(), bytes: 0, used: 0 };
    this.texts.set(look, m);
    m.used = this.frame;
    const key = `${this.surface}:${s}`;
    const hit = m.images.get(key);
    if (hit?.img) { this.textLooks.set(it.id, { look, kin }); return hit.img; }
    if (!hit) {
      const entry = { img: null, surface: this.surface, s, bytes: 0 };
      m.images.set(key, entry);
      const svg = textSVG(it, this.surface, this.macros, s);
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      const img = new Image();
      img.src = url;
      img.decode()
        .then(() => {
          entry.img = img;
          if (this.texts.get(look) === m) {
            entry.bytes = Math.ceil(room[0] * s) * Math.ceil(room[1] * s) * 4;
            m.bytes += entry.bytes;
            this.textBytes += entry.bytes;
            // kept through the frame that draws it
            m.used = this.frame + 1;
          }
          this.#redrawText(look, it);
        })
        .catch((err) => console.warn('text box not drawn:', err))
        .finally(() => URL.revokeObjectURL(url));
    }
    // meanwhile, the one drawn for the nearest scale, if any (blurrier or sharper, but there);
    // else, for a box just scaled, the one it was drawn with before
    const near = this.#nearText(m, s);
    if (near) { this.textLooks.set(it.id, { look, kin }); return near; }
    const was = this.textLooks.get(it.id);
    if (was && was.look !== look && was.kin === kin) {
      const old = this.texts.get(was.look);
      if (old) { old.used = this.frame; return this.#nearText(old, s); }
    }
    return null;
  }

  /** Of text images `m` (this.texts), the one on this surface drawn for the scale nearest `s`. */
  #nearText(m, s) {
    let near = null;
    for (const e of m.images.values()) {
      if (e.img && e.surface === this.surface && (!near || Math.abs(Math.log2(e.s / s)) < Math.abs(Math.log2(near.s / s)))) near = e;
    }
    return near?.img ?? null;
  }

  /** Draw again the text boxes that look `look` (and `it`, which asked for it). */
  #redrawText(look, it) {
    this.invalidate(it.bbox);
    for (const o of this.editor.board.items.values()) {
      if (o.kind === 'text' && o !== it && textLook(o, this.macros).look === look) this.invalidate(o.bbox);
    }
  }

  /** Let go of the least recently drawn text images beyond TEXT_BYTES (they are drawn again when needed). */
  #trimTexts() {
    for (const [look, m] of this.texts) {
      if (this.textBytes <= TEXT_BYTES) break;
      if (m.used >= this.frame) continue; // just drawn
      this.textBytes -= m.bytes;
      this.texts.delete(look);
    }
  }

  /**
   * A text box as an image for board pictures, or null while the browser draws it. Not the
   * screen's (textImage): one from a blob: URL holding a <foreignObject> leaves a canvas
   * unreadable in Chrome, so this one is loaded from a data: URL, as `rasterize` does.
   */
  #thumbText(it) {
    const m = textEntries(thumbTextCache, it, this.macros);
    const hit = m.get(this.surface);
    if (hit) return hit.img;
    const entry = { img: null };
    m.set(this.surface, entry);
    const s = Math.min(2, 1024 / Math.max(...textRoom(it), 1));
    const svg = textSVG(it, this.surface, this.macros, s);
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    img.decode().then(() => { entry.img = img; }).catch((err) => console.warn('text box not drawn:', err));
    return null;
  }

  /**
   * A small picture of the board (boardlist.js's THUMB_W × THUMB_H, at `dpr` pixels each) for
   * the boards panel: its items fitted in, on its surface's fill, no paper pattern. Pictures
   * not loaded yet are grey boxes; text boxes are left out until their images are drawn, and
   * altogether without `text` (for a browser that will not let a canvas holding them be
   * read). `complete`: nothing was left out for being still loading (it is being loaded now,
   * for the next picture).
   * `box`, `w` × `h`, `pad`: another part of the board (a page, for the pages pane), at
   * another size; `canvas`: drawn on that one (made that size) rather than a new one.
   * @returns {{canvas: HTMLCanvasElement, complete: boolean}}
   */
  thumbnail({ dpr = 2, text = true, box = null, w = THUMB_W, h = THUMB_H, pad = undefined, canvas = document.createElement('canvas') } = {}) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = lookOf(this.surface).fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const { board } = this.editor;
    // a board of pages: its first page
    const nb = board.pages();
    box ??= nb ? pageRect(nb, 0) : board.bounds();
    const fit = thumbFit(box, w, h, pad);
    if (!fit) return { canvas, complete: true };
    const s = fit.scale * dpr;
    ctx.setTransform(s, 0, 0, s, fit.tx * dpr, fit.ty * dpr);
    prepare(ctx);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // a power of two for the stroke cache (simpleOf), never more than drawn
    const level = 2 ** Math.floor(Math.log2(s));
    let complete = true;
    for (const it of board.drawQuery(box)) {
      if (it.kind === 'frame') { this.drawFrame(ctx, it, s, false); continue; }
      // strokes at least a device pixel wide, or a board seen from afar is hardly there
      if (it.kind === 'stroke') { drawStroke(ctx, it, level >= DETAIL_SCALE ? runsOf(it) : simpleOf(it, level), this.surface, false, 1.2 / s, this.splitOf(it)); continue; }
      if (it.kind === 'image') {
        // a picture no bigger than the thumbnail needs
        ctx.save();
        ctx.translate(it.x, it.y);
        if (it.rot) ctx.rotate((it.rot * Math.PI) / 180);
        if (!this.drawImageItem(ctx, it, s)) complete = false;
        ctx.restore();
        continue;
      }
      if (!text) continue;
      const img = this.#thumbText(it);
      if (!img) { complete = false; continue; }
      ctx.save();
      ctx.translate(it.x, it.y);
      if (it.rot) ctx.rotate((it.rot * Math.PI) / 180);
      ctx.drawImage(img, 0, 0, ...textRoom(it));
      ctx.restore();
    }
    return { canvas, complete };
  }

  /**
   * Draw a frame at `zoom` (screen pixels per world unit): a thin rounded outline, and its
   * name above its top-left corner (cut to the frame's width), in the surface's quiet colours.
   */
  drawFrame(ctx, f, zoom, label = true) {
    const look = lookOf(this.surface);
    ctx.save();
    ctx.lineWidth = 1.25 / zoom;
    ctx.strokeStyle = look.frame;
    ctx.beginPath();
    ctx.roundRect(f.x, f.y, f.w, f.h, Math.min(8 / zoom, f.w / 4, f.h / 4));
    ctx.stroke();
    if (label && f.name && labelShown(f, zoom)) {
      ctx.font = `500 ${LABEL_PX / zoom}px ${TEXT_FONT}`;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = look.label;
      ctx.fillText(labelText(ctx, f.name, Math.floor((labelBox(f, zoom)[2] - f.x) * zoom), zoom), f.x, f.y - LABEL_GAP_PX / zoom);
    }
    ctx.restore();
  }

  /** The frames in `view` (but those drawn live), under the tiles. */
  #drawFrames(view, zoom) {
    const { board, hidden } = this.editor;
    const pad = 30 / zoom; // their names, above them
    for (const f of board.frames()) {
      if (hidden.has(f.id) || !intersects([f.bbox[0], f.bbox[1] - pad, f.bbox[2], f.bbox[3]], view)) continue;
      this.drawFrame(this.ctx, f, zoom, this.labels);
    }
  }

  /**
   * How highlighter `it` is blended over the pictures under it (highlightSplit): those on the
   * board, or among `items` (a selection being moved, whose pictures move with it).
   */
  splitOf(it, items = null) {
    if (it.tool !== 'highlighter' || lookOf(this.surface).blend !== 'screen') return null;
    const b = it.bbox ?? pointsBBox(it.pts ?? [], 3); // the stroke being drawn has no box yet
    if (!b) return null;
    return highlightSplit(it, items ?? this.editor.board.query(b), this.surface);
  }

  /**
   * Draw an item of the board at `scale` device pixels per world unit; `clear`: on a tile
   * (drawStroke); `among`: the items it is drawn with, if not the board's.
   */
  drawItem(ctx, it, scale, clear = false, among = null) {
    if (it.kind === 'frame') { this.drawFrame(ctx, it, scale / this.dpr); return; }
    if (it.kind === 'stroke') { drawStroke(ctx, it, scale >= DETAIL_SCALE ? runsOf(it) : simpleOf(it, scale), this.surface, clear, 0, this.splitOf(it, among)); return; }
    // text and pictures: drawn from their corner, turned about it
    ctx.save();
    ctx.translate(it.x, it.y);
    if (it.rot) ctx.rotate((it.rot * Math.PI) / 180);
    if (it.kind === 'image') this.drawImageItem(ctx, it, scale);
    else {
      const img = this.textImage(it, scale);
      if (img) ctx.drawImage(img, 0, 0, ...textRoom(it));
    }
    ctx.restore();
  }

  resize(width, height, dpr) {
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    // shown exactly the size it is drawn for: in CSS units a canvas could be stretched to (100vh
    // is the height without Safari's bars on an iPad), what is drawn would sit off the pointer,
    // the more so the further down
    if (this.canvas.style) {
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }
    this.request();
  }

  /** The board's items in `box` changed: their tiles must be drawn again. */
  invalidate(box) {
    for (const t of this.tiles.values()) if (!t.stale && intersects(t.rect, box)) t.stale = true;
    this.request();
  }

  /** A different board (or a different look): no tile is any good. */
  invalidateAll() {
    for (const t of this.tiles.values()) if (t.canvas && this.spare.length < 32) this.spare.push(t.canvas);
    this.tiles.clear();
    this.request();
  }

  request() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  #renderTile(level, i, j) {
    const s = 2 ** level;
    const size = TILE / s;
    const rect = [i * size, j * size, (i + 1) * size, (j + 1) * size];
    const { board, hidden } = this.editor;
    // in the order of the whole board: drawOrder of just these could differ
    const items = board.drawQuery(rect).filter((it) => !hidden.has(it.id) && it.kind !== 'frame');
    let canvas = null;
    if (items.length) {
      canvas = this.spare.pop() ?? document.createElement('canvas');
      canvas.width = canvas.height = TILE;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, TILE, TILE);
      ctx.setTransform(s, 0, 0, s, -i * TILE, -j * TILE);
      prepare(ctx);
      ctx.imageSmoothingQuality = 'high';
      for (const it of items) this.drawItem(ctx, it, s, true);
    }
    const key = `${level}/${i}/${j}`;
    const old = this.tiles.get(key);
    if (old?.canvas && old.canvas !== canvas && this.spare.length < 32) this.spare.push(old.canvas);
    this.tiles.delete(key);
    const t = { canvas, rect, stale: false, used: this.frame };
    this.tiles.set(key, t);
    return t;
  }

  #evict() {
    // Map order is use order: the first are the least recently used, and once one is on
    // screen now, so are all after it — those are kept, however many there are
    for (const [k, t] of this.tiles) {
      if (this.tiles.size <= MAX_TILES || t.used === this.frame) break;
      if (t.canvas && this.spare.length < 32) this.spare.push(t.canvas);
      this.tiles.delete(k);
    }
  }

  #use(key) {
    const t = this.tiles.get(key);
    if (t) { this.tiles.delete(key); this.tiles.set(key, t); t.used = this.frame; }
    return t;
  }

  draw() {
    const { ctx, dpr, editor } = this;
    const { camera: c } = editor;
    const W = this.canvas.width, H = this.canvas.height;
    const scale = c.zoom * dpr; // device pixels per world unit
    this.frame++;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    const nb = editor.board.pages();
    const look = lookOf(this.surface);
    // a board of pages: the sheets in sight, and the paper's pattern only on them
    const sheets = nb ? this.#sheets(nb, viewRect(c, W / dpr, H / dpr)) : null;
    ctx.fillStyle = nb ? look.desk : look.fill;
    ctx.fillRect(0, 0, W, H);
    if (sheets) {
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, -c.x * scale, -c.y * scale);
      ctx.beginPath();
      for (const [x0, y0, x1, y1] of sheets) ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.fillStyle = look.fill;
      ctx.fill();
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.#drawBackground(scale);
      ctx.restore();
    } else this.#drawBackground(scale);

    // the board, in tiles
    const level = Math.ceil(Math.log2(scale) - 1e-9);
    const s = 2 ** level;
    const size = TILE / s;
    const view = viewRect(c, W / dpr, H / dpr);
    // the frames, under everything
    ctx.setTransform(scale, 0, 0, scale, -c.x * scale, -c.y * scale);
    this.#drawFrames(view, c.zoom);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const i0 = Math.floor(view[0] / size), i1 = Math.floor(view[2] / size);
    const j0 = Math.floor(view[1] / size), j1 = Math.floor(view[3] / size);
    const start = performance.now();
    let more = false;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const px = (wx) => Math.round((wx - c.x) * scale), py = (wy) => Math.round((wy - c.y) * scale);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const key = `${level}/${i}/${j}`;
        let t = this.#use(key);
        if (!t || t.stale) {
          if (performance.now() - start < BUDGET_MS) t = this.#renderTile(level, i, j);
          else {
            more = true;
            if (!t) { this.#fallback(level, i, j, size, px, py); continue; }
          }
        }
        if (t.canvas) {
          const x0 = px(i * size), y0 = py(j * size);
          ctx.drawImage(t.canvas, x0, y0, px((i + 1) * size) - x0, py((j + 1) * size) - y0);
        }
      }
    }
    this.#evict();

    ctx.setTransform(scale, 0, 0, scale, -c.x * scale, -c.y * scale);
    // off the pages, what is there shows faded; the pages' edges
    if (sheets) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(view[0] - 1, view[1] - 1, view[2] - view[0] + 2, view[3] - view[1] + 2);
      for (const [x0, y0, x1, y1] of sheets) ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.globalAlpha = OFF_PAGE_VEIL;
      ctx.fillStyle = look.desk;
      ctx.fill('evenodd');
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = look.frame;
      ctx.lineWidth = dpr / scale;
      for (const [x0, y0, x1, y1] of sheets) ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }
    // on top: what is being done
    prepare(ctx);
    this.#drawLive(c.zoom);
    if (this.editor.pruneLasers(performance.now())) more = true;
    this.#trimBitmaps();
    this.#trimTexts();
    if (more) this.request();
  }

  /** The pages that `view` (world) shows, as rectangles. */
  #sheets(nb, view) {
    const out = [];
    for (let k = pageIndexAt(nb, view[1]); k <= pageIndexAt(nb, view[3]); k++) out.push(pageRect(nb, k));
    return out;
  }

  /**
   * Stand in for a tile not drawn yet with a coarser one that is, else with the finer ones
   * that are (just zoomed out: the coarser are not drawn yet, the finer still kept).
   */
  #fallback(level, i, j, size, px, py) {
    for (let up = 1; up <= 4; up++) {
      const f = 2 ** up;
      const pi = Math.floor(i / f), pj = Math.floor(j / f);
      const t = this.#use(`${level - up}/${pi}/${pj}`);
      if (!t) continue;
      if (!t.canvas) return; // empty there, so empty here
      const sub = TILE / f;
      const sx = (i - pi * f) * sub, sy = (j - pj * f) * sub;
      const x0 = px(i * size), y0 = py(j * size);
      this.ctx.drawImage(t.canvas, sx, sy, sub, sub, x0, y0, px((i + 1) * size) - x0, py((j + 1) * size) - y0);
      return;
    }
    // its four quarters, one level finer (one not kept is left blank, as the tile was)
    const half = size / 2;
    for (let b = 0; b < 2; b++) {
      for (let a = 0; a < 2; a++) {
        const ci = 2 * i + a, cj = 2 * j + b;
        const t = this.#use(`${level + 1}/${ci}/${cj}`);
        if (!t?.canvas) continue;
        const x0 = px(ci * half), y0 = py(cj * half);
        this.ctx.drawImage(t.canvas, x0, y0, px((ci + 1) * half) - x0, py((cj + 1) * half) - y0);
      }
    }
  }

  #drawBackground(scale) {
    const kind = this.background;
    if (kind === 'none') return;
    const { ctx } = this;
    const c = this.editor.camera;
    const W = this.canvas.width, H = this.canvas.height;
    let step = 24; // world units between dots or lines
    while (step * scale < 14 * this.dpr) step *= 4;
    const sp = step * scale;
    const ox = -((c.x * scale) % sp + sp) % sp, oy = -((c.y * scale) % sp + sp) % sp;
    if (kind === 'dots') {
      ctx.fillStyle = lookOf(this.surface).dots;
      const r = Math.max(1, 1.1 * this.dpr);
      for (let y = oy; y < H + sp; y += sp) {
        for (let x = ox; x < W + sp; x += sp) ctx.fillRect(Math.round(x - r / 2), Math.round(y - r / 2), r, r);
      }
      return;
    }
    ctx.fillStyle = lookOf(this.surface)[kind === 'grid' ? 'grid' : 'lines'];
    const lw = Math.max(1, Math.round(this.dpr));
    for (let y = oy; y < H + sp; y += sp) ctx.fillRect(0, Math.round(y), W, lw);
    if (kind === 'grid') for (let x = ox; x < W + sp; x += sp) ctx.fillRect(Math.round(x), 0, lw, H);
  }

  #drawLive(zoom) {
    const { ctx } = this;
    const live = this.editor.live();
    if (live.space) this.#drawSpace(live.space, zoom);
    if (live.moving) {
      ctx.save();
      const { f, tx, ty, rot = 0 } = live.moving;
      const r = (rot * Math.PI) / 180;
      ctx.transform(f * Math.cos(r), f * Math.sin(r), -f * Math.sin(r), f * Math.cos(r), tx, ty);
      for (const it of drawOrder(live.moving.items)) this.drawItem(ctx, it, this.editor.camera.zoom * this.dpr * f, false, live.moving.items);
      ctx.restore();
    }
    if (live.stroke) {
      const runs = strokeRuns(live.stroke.tool, live.stroke.size, live.stroke.pts).map(({ w, d }) => ({ w, p: new Path2D(d) }));
      drawStroke(ctx, live.stroke, runs, this.surface, false, 0, this.splitOf(live.stroke));
    }
    ctx.lineWidth = 1.25 / zoom;
    if (live.frame) {
      // a frame being drawn: dashed, with the name it will have
      const [x0, y0, x1, y1] = live.frame.box;
      ctx.fillStyle = hexAlpha(this.accent, 0.04);
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.strokeStyle = this.accent;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.setLineDash([]);
      ctx.font = `500 ${LABEL_PX / zoom}px ${TEXT_FONT}`;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = this.accent;
      ctx.fillText(live.frame.name, x0, y0 - LABEL_GAP_PX / zoom);
    }
    if (live.lasso && live.lasso.length >= 4) {
      const p = new Path2D();
      p.moveTo(live.lasso[0], live.lasso[1]);
      for (let k = 2; k < live.lasso.length; k += 2) p.lineTo(live.lasso[k], live.lasso[k + 1]);
      p.closePath();
      ctx.fillStyle = hexAlpha(this.accent, 0.06);
      ctx.fill(p);
      ctx.setLineDash([5 / zoom, 4 / zoom]);
      ctx.strokeStyle = this.accent;
      ctx.stroke(p);
      ctx.setLineDash([]);
    }
    if (live.turning) {
      // the selection's box and its turning handle go round with it
      ctx.save();
      const [cx, cy] = live.turning.centre;
      ctx.translate(cx, cy);
      ctx.rotate((live.turning.rot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }
    if (live.selection) {
      const pad = 5 / zoom;
      const [x0, y0, x1, y1] = live.selection;
      ctx.fillStyle = hexAlpha(this.accent, 0.04);
      ctx.fillRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.strokeStyle = this.accent;
      ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
      ctx.setLineDash([]);
    }
    if (live.turnHandle) {
      const [x, y, h, top] = live.turnHandle;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, y + h * 0.75);
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = 1.25 / zoom;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, h * 0.75, 0, 2 * Math.PI);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5 / zoom;
      ctx.stroke();
      // a little arrow going round
      ctx.beginPath();
      ctx.arc(x, y, h * 0.4, -Math.PI * 0.9, Math.PI * 0.45);
      ctx.lineWidth = 1.25 / zoom;
      ctx.stroke();
    }
    if (live.turning) ctx.restore();
    ctx.lineWidth = 1.25 / zoom;
    if (live.eraser) {
      const [x, y, r] = live.eraser;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fill();
      ctx.strokeStyle = '#6b7785';
      ctx.stroke();
    }
    if (live.handle) {
      const [x, y, h] = live.handle;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - h * 0.6, y - h * 0.6, h * 1.2, h * 1.2);
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeRect(x - h * 0.6, y - h * 0.6, h * 1.2, h * 1.2);
    }
    this.#drawLasers(live.lasers, zoom);
    this.#drawPeers(zoom);
  }

  /**
   * Space being put in or taken out: the line it starts from, across the window, and the band
   * between it and where what moves has got to (shaded; struck through when it is closed).
   */
  #drawSpace({ axis, at, d }, zoom) {
    const { ctx } = this;
    const v = viewRect(this.editor.camera, this.canvas.width / this.dpr, this.canvas.height / this.dpr);
    const y = axis !== 'x';
    // a band [a, b] across the window, the other way along the line
    const band = (a, b) => (y ? [v[0], a, v[2] - v[0], b - a] : [a, v[1], b - a, v[3] - v[1]]);
    const rule = (p) => {
      ctx.beginPath();
      if (y) { ctx.moveTo(v[0], p); ctx.lineTo(v[2], p); } else { ctx.moveTo(p, v[1]); ctx.lineTo(p, v[3]); }
      ctx.stroke();
    };
    ctx.save();
    ctx.lineWidth = 1.25 / zoom;
    if (d) {
      const lo = Math.min(at, at + d), hi = Math.max(at, at + d);
      ctx.fillStyle = d > 0 ? hexAlpha(this.accent, 0.08) : 'rgba(201, 42, 42, 0.12)';
      ctx.fillRect(...band(lo, hi));
      if (d < 0) {
        // what is closed: struck through
        ctx.save();
        ctx.beginPath();
        ctx.rect(...band(lo, hi));
        ctx.clip();
        ctx.strokeStyle = 'rgba(201, 42, 42, 0.35)';
        const step = 12 / zoom, span = y ? [v[0], v[2]] : [v[1], v[3]];
        ctx.beginPath();
        for (let s = Math.floor((span[0] - (hi - lo)) / step) * step; s < span[1]; s += step) {
          if (y) { ctx.moveTo(s, hi); ctx.lineTo(s + (hi - lo), lo); } else { ctx.moveTo(hi, s); ctx.lineTo(lo, s + (hi - lo)); }
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.strokeStyle = d > 0 ? this.accent : '#c92a2a';
      rule(at + d);
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = d < 0 ? '#c92a2a' : this.accent;
    rule(at);
    ctx.restore();
  }

  /** Where the others point: an arrow in their colour, with their name (in `ink`, which reads on it). */
  #drawPeers(zoom) {
    if (!this.peers?.size) return;
    const { ctx } = this;
    ctx.save();
    ctx.font = `${12 / zoom}px ${TEXT_FONT}`;
    ctx.textBaseline = 'top';
    for (const v of this.peers.values()) {
      if (!v.cursor) continue;
      const [x, y] = v.cursor, u = 1 / zoom;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 16 * u);
      ctx.lineTo(x + 4.5 * u, y + 12 * u);
      ctx.lineTo(x + 11 * u, y + 12 * u);
      ctx.closePath();
      ctx.fillStyle = v.color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5 * u;
      ctx.stroke();
      const name = (v.name || 'Guest').slice(0, 40);
      const w = ctx.measureText(name).width;
      ctx.fillRect(x + 10 * u, y + 16 * u, w + 8 * u, 17 * u);
      ctx.fillStyle = v.ink ?? '#ffffff';
      ctx.fillText(name, x + 14 * u, y + 18.5 * u);
    }
    ctx.restore();
  }

  /** The laser: a red line with a glow, fading once the pen is lifted. */
  #drawLasers(trails, zoom) {
    if (!trails.length) return;
    const { ctx } = this;
    const now = performance.now();
    for (const t of trails) {
      const alpha = t.end === null ? 1 : Math.max(0, 1 - (now - t.end) / LASER_FADE_MS);
      if (!alpha || t.pts.length < 2) continue;
      // a smooth curve through the midpoints, as a pen's stroke is drawn
      const q = t.pts, n = q.length / 2;
      const p = new Path2D();
      p.moveTo(q[0], q[1]);
      if (n === 1) p.lineTo(q[0] + 0.01 / zoom, q[1]);
      for (let k = 1; k < n - 1; k++) p.quadraticCurveTo(q[2 * k], q[2 * k + 1], (q[2 * k] + q[2 * k + 2]) / 2, (q[2 * k + 1] + q[2 * k + 3]) / 2);
      if (n > 1) p.lineTo(q[2 * n - 2], q[2 * n - 1]);
      ctx.globalAlpha = alpha;
      // another's laser glows in their colour (people.js: #rrggbb), this browser's red
      const c = typeof t.color === 'string' && /^#[0-9a-f]{6}$/.test(t.color) ? t.color : null;
      ctx.shadowColor = c ? hexAlpha(c, 0.9) : 'rgba(255, 40, 40, 0.9)';
      ctx.shadowBlur = 12 * this.dpr;
      ctx.strokeStyle = c ? hexAlpha(c, 0.85) : 'rgba(255, 60, 60, 0.85)';
      ctx.lineWidth = 7 / zoom;
      ctx.stroke(p);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 235, 235, 0.95)';
      ctx.lineWidth = 2.5 / zoom;
      ctx.stroke(p);
    }
    ctx.globalAlpha = 1;
  }
}
