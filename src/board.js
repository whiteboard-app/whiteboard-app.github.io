// The board: its items, the index that finds them by place, and undo / redo.
//
// Items are frozen values. A change replaces some items by others (adding is replacing
// nothing, deleting is replacing by nothing, moving is replacing an item by a moved copy with
// the same id), so one kind of history entry, {before, after}, undoes them all. Changes made
// in one gesture (all the strokes one eraser drag takes) share a `group` and are undone as one.
//
// Pure, tested headless.

import { Grid } from './spatial.js';
import { strokeBBox, intersects, union, TOOLS } from './geometry.js';

/** @typedef {import('./geometry.js').BBox} BBox */
/**
 * @typedef {Readonly<{kind: 'stroke', id: string, tool: 'pen'|'highlighter', color: string,
 *   size: number, pts: number[], z: number, bbox: BBox}>} Stroke
 * @typedef {Readonly<{kind: 'text', id: string, x: number, y: number, text: string, size: number,
 *   color: string, w: number, h: number, rot: number, z: number, bbox: BBox}>} Text
 *   (x, y) its top-left corner; w × h as measured when it was last edited; turned by `rot`
 *   degrees (clockwise on screen) about that corner
 * @typedef {Readonly<{kind: 'image', id: string, x: number, y: number, w: number, h: number,
 *   rot: number, asset: string, z: number, bbox: BBox}>} Image
 *   `asset`: the SHA-256 of the picture's bytes, kept apart (store.js); `rot` as for text
 * @typedef {Readonly<{kind: 'frame', id: string, x: number, y: number, w: number, h: number,
 *   name: string, order: number, z: number, bbox: BBox}>} Frame
 *   a slide (frames.js): (x, y) its top-left corner, never turned; `order` places it among the
 *   slides
 * @typedef {Readonly<{kind: 'pages', id: string, x: number, y: number, w: number, h: number,
 *   n: number, z: number, bbox: BBox}>} Pages
 *   a board of pages (pages.js): `n` pages of w × h, one under another, the first one's
 *   corner at (x, y); not in the index (nothing finds it by place), never drawn as an item,
 *   never selected or moved
 * @typedef {Stroke | Text | Image | Frame | Pages} Item
 */

const HISTORY = 500;
/** between two pages of a board of pages (units): pages.js's NOTEBOOK_GAP */
export const PAGES_GAP = 40;

// What a board file may hold (svgfile.js's readItem checks them, so peers and files take only
// items within them): every change made here keeps to them too.
export const MAX_STROKE_SIZE = 1000;
export const MAX_TEXT_SIZE = 10000;
export const MAX_TEXT = 20000;
export const MAX_FRAME_SIZE = 1e6;
export const MAX_FRAME_NAME = 200;
/**
 * The highest (and, below 0, the lowest) z an item may have: a peer or a file with a higher
 * one is not taken (sync.js, svgfile.js). A z made here keeps within it, even over an item
 * at the limit, so that the others always take what is made here.
 */
export const MAX_Z = 1e12;
export const clampZ = (z) => Math.max(-MAX_Z, Math.min(MAX_Z, z));
const MIN_SIZE = 0.01;

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
/** A random id: 12 characters, about 62 bits. */
export function newId(len = 12) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 36];
  return s;
}

const r2 = (v) => Math.round(v * 100) / 100;
/** A size scaled by f, kept within [MIN_SIZE, max]. */
const scaled = (v, f, max) => (f === 1 ? v : Math.min(max, r2(v * f) || MIN_SIZE));

/** @returns {Stroke} */
export function makeStroke({ id = newId(), tool, color, size, pts, z = 0 }) {
  if (!TOOLS.includes(tool)) throw new Error(`unknown tool ${tool}`);
  return Object.freeze({ kind: 'stroke', id, tool, color, size, pts, z, bbox: strokeBBox(tool, size, pts) });
}

/** @returns {Text} */
export function makeText({ id = newId(), x, y, text, size, color, w = 0, h = 0, rot = 0, z = 0 }) {
  rot = angle(rot);
  const [rw, rh] = textRoom({ size, w, h });
  return Object.freeze({ kind: 'text', id, x, y, text, size, color, w, h, rot, z, bbox: turnedBox(x, y, rw, rh, rot) });
}

/** An angle in degrees as kept: in [0, 360), to a hundredth. */
export function angle(deg) {
  const a = Math.round((((deg % 360) + 360) % 360) * 100) / 100;
  return a >= 360 ? 0 : a;
}

/** The corners of a w × h box at (x, y), turned by `rot` degrees about (x, y). */
export function turnedCorners(x, y, w, h, rot) {
  if (!rot) return [x, y, x + w, y, x + w, y + h, x, y + h];
  const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
  const out = [];
  for (const [u, v] of [[0, 0], [w, 0], [w, h], [0, h]]) out.push(x + c * u - s * v, y + s * u + c * v);
  return out;
}

/** The box around a w × h box at (x, y) turned by `rot` degrees about (x, y). */
function turnedBox(x, y, w, h, rot) {
  if (!rot) return [x, y, x + w, y + h];
  const p = turnedCorners(x, y, w, h, rot);
  const xs = [p[0], p[2], p[4], p[6]], ys = [p[1], p[3], p[5], p[7]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** The box a text box or picture is drawn in, before it is turned: [w, h]. */
export const drawnSize = (it) => (it.kind === 'text' ? textRoom(it) : [it.w, it.h]);

/** Whether world point (px, py) is within `pad` of what a text box or picture covers. */
export function covers(it, px, py, pad = 0) {
  const [w, h] = drawnSize(it);
  const a = (-(it.rot || 0) * Math.PI) / 180;
  const dx = px - it.x, dy = py - it.y;
  const u = Math.cos(a) * dx - Math.sin(a) * dy, v = Math.sin(a) * dx + Math.cos(a) * dy;
  return u >= -pad && v >= -pad && u <= w + pad && v <= h + pad;
}

/**
 * The room a text box is drawn in: its measured size, and some to spare. Maths can come out
 * wider when drawn than when measured (another maths font: Brave, for one, keeps fonts from
 * the page that it lets an image use; or a board measured on another computer), and what
 * does not fit is cut off; so the box is drawn with room to the right and below.
 * @returns {[number, number]} width, height
 */
export function textRoom({ size, w, h }) {
  return [Math.ceil(w + 2 + size * 0.5 + w * 0.25), Math.ceil(h + 2 + size * 0.3)];
}

/** @returns {Image} */
export function makeImage({ id = newId(), x, y, w, h, asset, rot = 0, z = 0 }) {
  rot = angle(rot);
  return Object.freeze({ kind: 'image', id, x, y, w, h, rot, asset, z, bbox: turnedBox(x, y, w, h, rot) });
}

/** @returns {Frame} */
export function makeFrame({ id = newId(), x, y, w, h, name = '', order = 0, z = 0 }) {
  return Object.freeze({ kind: 'frame', id, x, y, w, h, name, order, z, bbox: [x, y, x + w, y + h] });
}

/** @returns {Pages} */
export function makePages({ id = newId(), x, y, w, h, n, z = 0 }) {
  const bottom = y + n * (h + PAGES_GAP) - PAGES_GAP;
  return Object.freeze({ kind: 'pages', id, x, y, w, h, n, z, bbox: [x, y, x + w, bottom] });
}

/** An item of any kind from its fields (a stored record has no `kind` if it is a stroke). */
export function makeItem(r) {
  switch (r.kind ?? 'stroke') {
    case 'stroke': return makeStroke(r);
    case 'text': return makeText(r);
    case 'image': return makeImage(r);
    case 'frame': return makeFrame(r);
    case 'pages': return makePages(r);
  }
  throw new Error(`unknown kind of item ${r.kind}`);
}

/**
 * The item scaled by `f`, turned by `rot` degrees and moved by (tx, ty): each point p goes to
 * f·R(rot)·p + t. Strokes get thicker and text bigger with the scale. A frame stays upright:
 * its middle goes where the change takes it, and its size is scaled. Keeps the id.
 * @template {Item} T @param {T} item @returns {T}
 */
export function transformItem(item, f, tx, ty, rot = 0) {
  const r = (rot * Math.PI) / 180;
  const c = rot ? Math.cos(r) * f : f, s = rot ? Math.sin(r) * f : 0;
  const X = (x, y) => r2(c * x - s * y + tx), Y = (x, y) => r2(s * x + c * y + ty);
  switch (item.kind) {
    case 'stroke': {
      const pts = item.pts.slice();
      for (let i = 0; i + 1 < pts.length; i += 3) { const [x, y] = [pts[i], pts[i + 1]]; pts[i] = X(x, y); pts[i + 1] = Y(x, y); }
      return /** @type {T} */ (makeStroke({ ...item, pts, size: scaled(item.size, f, MAX_STROKE_SIZE) }));
    }
    case 'text':
      return /** @type {T} */ (makeText({ ...item, x: X(item.x, item.y), y: Y(item.x, item.y), rot: item.rot + rot, size: scaled(item.size, f, MAX_TEXT_SIZE), w: r2(item.w * f), h: r2(item.h * f) }));
    case 'image':
      return /** @type {T} */ (makeImage({ ...item, x: X(item.x, item.y), y: Y(item.x, item.y), rot: item.rot + rot, w: r2(item.w * f) || MIN_SIZE, h: r2(item.h * f) || MIN_SIZE }));
    case 'frame': {
      const w = Math.min(MAX_FRAME_SIZE, r2(item.w * f) || MIN_SIZE), h = Math.min(MAX_FRAME_SIZE, r2(item.h * f) || MIN_SIZE);
      const cx = item.x + item.w / 2, cy = item.y + item.h / 2;
      return /** @type {T} */ (makeFrame({ ...item, x: r2(X(cx, cy) - w / 2), y: r2(Y(cx, cy) - h / 2), w, h }));
    }
  }
  return item;
}

/** The item moved by (dx, dy), keeping its id. */
export const translate = (item, dx, dy) => transformItem(item, 1, dx, dy);

/** What is stored of an item (its box is computed again when it is read). */
export function plain(it) {
  switch (it.kind) {
    // `rot` only when turned: what was not turned is kept as before
    case 'text': { const { id, x, y, text, size, color, w, h, rot, z } = it; return { kind: 'text', id, x, y, text, size, color, w, h, ...(rot && { rot }), z }; }
    case 'image': { const { id, x, y, w, h, rot, asset, z } = it; return { kind: 'image', id, x, y, w, h, ...(rot && { rot }), asset, z }; }
    case 'frame': { const { id, x, y, w, h, name, order, z } = it; return { kind: 'frame', id, x, y, w, h, name, order, z }; }
    case 'pages': { const { id, x, y, w, h, n, z } = it; return { kind: 'pages', id, x, y, w, h, n, z }; }
    default: { const { id, tool, color, size, pts, z } = it; return { kind: 'stroke', id, tool, color, size, pts, z }; }
  }
}

const byZ = (a, b) => a.z - b.z;

export class Board {
  /** @param {Item[]} items */
  constructor(items = []) {
    /** @type {Map<string, Item>} */
    this.items = new Map();
    this.index = new Grid();
    this.maxZ = 0;
    /** @type {{before: Item[], after: Item[], group?: string}[]} */
    this.undoStack = [];
    this.redoStack = [];
    /** @type {Set<(change: {removed: Item[], added: Item[], remote: boolean}) => void>} */
    this.listeners = new Set();
    /** a board seen through a view link: nothing can change it from here */
    this.readOnly = false;
    /** counts the changes: what is worked out from the items holds while it is the same */
    this.version = 0;
    for (const it of items) this.#put(it);
  }

  /** the pictures' z, in order (for drawQuery), or null when they changed */
  #pictureZs = null;
  /** the frames, or null when they changed */
  #frames = null;
  /** the pages (pages.js's notebookOf), undefined when they changed */
  #pages = undefined;

  get size() { return this.items.size; }
  get(id) { return this.items.get(id); }
  has(id) { return this.items.has(id); }
  /** All items, bottom to top. */
  all() { return [...this.items.values()].sort(byZ); }
  /** The frames (slides: frames.js), bottom to top. @returns {Frame[]} */
  frames() { return (this.#frames ??= [...this.items.values()].filter((it) => it.kind === 'frame').sort(byZ)); }
  /** The board's pages, or null on an infinite board: of two, the one with the smallest id. @returns {Pages|null} */
  pages() {
    if (this.#pages === undefined) {
      this.#pages = null;
      for (const it of this.items.values()) if (it.kind === 'pages' && (!this.#pages || it.id < this.#pages.id)) this.#pages = it;
    }
    return this.#pages;
  }

  /** The items whose box meets `rect`, bottom to top. @param {BBox} rect */
  query(rect) {
    return this.index.query(rect).map((id) => this.items.get(id)).sort(byZ);
  }

  /**
   * The items whose box meets `rect`, in the order the whole board is drawn in (drawOrder of
   * all items): drawOrder of just these could differ, as a picture far away still parts the
   * highlighter beneath it from the ink above it. @param {BBox} rect
   */
  drawQuery(rect) {
    // drawOrder's runs are parted by pictures: an item's run is how many pictures are below it
    const zs = (this.#pictureZs ??= [...this.items.values()].filter((it) => it.kind === 'image').map((it) => it.z).sort((a, b) => a - b));
    const run = (z) => { let lo = 0, hi = zs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (zs[m] < z) lo = m + 1; else hi = m; } return lo; };
    // in a run: highlighter, then ink and text, then the picture that ends it; frames first of all
    const kind = (it) => (it.kind === 'image' ? 2 : it.kind === 'stroke' && it.tool === 'highlighter' ? 0 : 1);
    const key = new Map(this.query(rect).map((it) => [it, it.kind === 'frame' ? -1 : run(it.z) * 3 + kind(it)]));
    return [...key.keys()].sort((a, b) => key.get(a) - key.get(b) || a.z - b.z);
  }

  /** The box around every item, or null for an empty board. @returns {BBox|null} */
  bounds(ids = null) {
    let b = null;
    for (const it of ids ? [...ids].map((id) => this.items.get(id)).filter(Boolean) : this.items.values()) if (it.kind !== 'pages') b = union(b, it.bbox);
    return b;
  }

  /**
   * The items wholly below the line y = `at` (axis 'y': their box's top at or below it), or
   * wholly right of x = `at` (axis 'x'), bottom to top: what inserting space there moves.
   * A turned item counts by the box around it as turned.
   */
  beyond(axis, at) {
    const k = axis === 'x' ? 0 : 1;
    const out = [];
    for (const it of this.items.values()) if (it.kind !== 'pages' && it.bbox[k] >= at) out.push(it);
    return out.sort(byZ);
  }

  /** A z above every item so far. */
  nextZ() { return (this.maxZ = clampZ(this.maxZ + 1)); }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /**
   * Changes from another browser: applied as they are, outside the history (undo undoes
   * only what was done here). @param {string[]} removeIds @param {Item[]} add
   */
  applyRemote(removeIds, add) {
    const removed = removeIds.map((id) => this.items.get(id)).filter(Boolean);
    const replaced = add.map((it) => this.items.get(it.id)).filter(Boolean);
    if (!removed.length && !add.length) return;
    this.#apply([...removed, ...replaced], add, true);
  }

  /**
   * Replace the items `remove` (items or ids) by `add`, as one step of the history (or as part
   * of the last step, when both carry the same `group`). Nothing, if the board is read-only.
   */
  commit(remove, add, group = undefined) {
    if (this.readOnly) return;
    const before = remove.map((r) => this.items.get(typeof r === 'string' ? r : r.id)).filter(Boolean);
    if (!before.length && !add.length) return;
    this.#apply(before, add);
    const redo = this.redoStack;
    this.redoStack = [];
    const top = this.undoStack[this.undoStack.length - 1];
    if (group !== undefined && top && top.group === group) {
      const madeHere = new Set(top.after.map((i) => i.id));
      const goneNow = new Set(before.map((i) => i.id));
      top.before = [...top.before, ...before.filter((i) => !madeHere.has(i.id))];
      top.after = [...top.after.filter((i) => !goneNow.has(i.id)), ...add];
      return;
    }
    // a gesture's step keeps what could be redone before it, for takeBack to give back
    this.undoStack.push(group !== undefined && redo.length ? { before, after: add, group, redo } : { before, after: add, group });
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
  }

  /**
   * Take back the last step if it is `group`'s, and leave no trace of it in the history: a
   * gesture undone as if it never was (redo cannot bring it back, and what could be redone
   * before it can be again). True if there was one.
   */
  takeBack(group) {
    const top = this.undoStack[this.undoStack.length - 1];
    if (this.readOnly || group === undefined || top?.group !== group) return false;
    this.undoStack.pop();
    this.redoStack = top.redo ?? [];
    return this.#step([top], [], true);
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() { return this.#step(this.undoStack, this.redoStack, true); }
  redo() { return this.#step(this.redoStack, this.undoStack, false); }

  /**
   * Undo (or redo) the last entry of `from` and move it to `to`. Only the items still as that
   * entry left them are put back: what another browser has changed or deleted since stays as
   * it is now. An entry with nothing left is passed over, and so is one that would come apart:
   * one that replaced items by others (an erased stroke by its pieces) and of which a peer has
   * changed something, since putting back only the rest would show some ink twice.
   */
  #step(from, to, back) {
    if (this.readOnly) return false;
    for (let op; (op = from.pop());) {
      const now = back ? op.after : op.before;
      const mine = new Map(now.map((it) => [it.id, it]));
      const keep = ({ id }) => (mine.has(id) ? this.items.get(id) === mine.get(id) : !this.items.has(id));
      const { redo, ...rest } = op;
      const kept = { ...rest, before: op.before.filter(keep), after: op.after.filter(keep) };
      if (!kept.before.length && !kept.after.length) continue;
      if ((kept.before.length < op.before.length || kept.after.length < op.after.length) && !whole(op)) continue;
      // on the other stack first: those told of the change see what can be undone and redone
      to.push(kept);
      this.#apply(back ? kept.after : kept.before, back ? kept.before : kept.after);
      return true;
    }
    return false;
  }

  #put(it) {
    this.version++;
    if (it.kind === 'image') this.#pictureZs = null;
    if (it.kind === 'frame') this.#frames = null;
    this.items.set(it.id, it);
    if (it.kind === 'pages') this.#pages = undefined;
    else this.index.insert(it.id, it.bbox);
    if (it.z > this.maxZ) this.maxZ = it.z;
  }

  #apply(removed, added, remote = false) {
    this.version++;
    for (const it of removed) {
      if (it.kind === 'image') this.#pictureZs = null;
      if (it.kind === 'frame') this.#frames = null;
      if (it.kind === 'pages') this.#pages = undefined;
      this.items.delete(it.id); this.index.remove(it.id);
    }
    for (const it of added) this.#put(it);
    for (const fn of this.listeners) fn({ removed, added, remote });
  }
}

/**
 * Whether a history entry can be undone item by item: it changed items in place (moves,
 * recolours, edits), or only added or only removed some.
 */
function whole({ before, after }) {
  if (!before.length || !after.length) return true;
  const ids = new Set(before.map((it) => it.id));
  return ids.size === after.length && after.every((it) => ids.has(it.id));
}

/**
 * The order to draw items in (they come bottom to top): frames first, under everything; then
 * as stacked, except that highlighter goes under ink and text — between two pictures, the
 * highlighter strokes first. So a highlight never covers writing, but does cover a picture
 * beneath it.
 * @param {Item[]} items  bottom to top
 */
export function drawOrder(items) {
  const out = items.filter((it) => it.kind === 'frame');
  let marks = [], rest = [];
  const flush = () => { out.push(...marks, ...rest); marks = []; rest = []; };
  for (const it of items) {
    if (it.kind === 'frame' || it.kind === 'pages') continue; // the pages are no item to draw
    if (it.kind === 'image') { flush(); out.push(it); }
    else if (it.kind === 'stroke' && it.tool === 'highlighter') marks.push(it);
    else rest.push(it);
  }
  flush();
  return out;
}

/** The box around a change (for redrawing). @returns {BBox|null} */
export function changeBounds({ removed, added }) {
  let b = null;
  for (const it of [...removed, ...added]) b = union(b, it.bbox);
  return b;
}

export { intersects };
