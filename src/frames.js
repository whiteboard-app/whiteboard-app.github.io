// Frames: the board's slides.
//
// A frame is an item (board.js's makeFrame): an upright rectangle with a name, drawn as a thin
// outline under everything else, its name above its top-left corner. The slides are the
// frames in their `order` (then as stacked, then by id: the same everywhere, whatever a merge
// left). Moving a slide in the list gives the frames new orders, in one step.
//
// Its name is drawn the same size on the screen whatever the zoom; what is under the pointer
// is worked out here from an estimate of its width, so that this stays pure.
//
// Pure, tested headless.

import { makeFrame, MAX_FRAME_NAME } from './board.js';
import { fit, MAX_ZOOM } from './camera.js';

/** @typedef {import('./board.js').Frame} Frame */
/** @typedef {import('./board.js').Item} Item */

/** The name's size and room on the screen, in CSS pixels. */
export const LABEL_PX = 12;
export const LABEL_GAP_PX = 4;
export const LABEL_H_PX = 18;
/** A frame smaller than this (on the screen) when drawn is not made: it was a click. */
export const MIN_FRAME_PX = 12;
/** How far round a slide the screen shows while presenting, in CSS pixels. */
export const SLIDE_MARGIN_PX = 12;

/** The slides: the frames among `items`, in order. @param {Iterable<Item>} items @returns {Frame[]} */
export function slides(items) {
  const out = [];
  for (const it of items) if (it.kind === 'frame') out.push(it);
  return out.sort((a, b) => a.order - b.order || a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** An order after every frame's. */
export function nextOrder(items) {
  let o = 0;
  for (const it of items) if (it.kind === 'frame' && it.order > o) o = it.order;
  return Math.floor(o) + 1;
}

/** The name a new frame gets: "Slide N", N one more than there are frames, or a free one past that. */
export function defaultName(items) {
  const names = new Set();
  let n = 0;
  for (const it of items) if (it.kind === 'frame') { n++; names.add(it.name); }
  let k = n + 1;
  while (names.has(`Slide ${k}`)) k++;
  return `Slide ${k}`;
}

/** A frame's name as kept: trimmed, on one line, no longer than a board file may hold. */
export function cleanName(name) {
  return String(name).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_FRAME_NAME);
}

/**
 * Move slide `id` to place `to` (0 is first) among `items`' slides: the frames whose order
 * changes, with their new order (all are numbered 1, 2, 3… again), to replace them by.
 * @returns {Frame[]}
 */
export function reorder(items, id, to) {
  const list = slides(items);
  const from = list.findIndex((f) => f.id === id);
  if (from < 0) return [];
  to = Math.max(0, Math.min(list.length - 1, to));
  const [f] = list.splice(from, 1);
  list.splice(to, 0, f);
  const out = [];
  list.forEach((it, k) => { if (it.order !== k + 1) out.push(makeFrame({ ...it, order: k + 1 })); });
  return out;
}

/**
 * The slide to go to from slide `at` (an index; −1: none yet) of `n`: 'next', 'previous',
 * 'first' or 'last'. Stays within 0 … n − 1; −1 when there are none.
 */
export function step(at, n, how) {
  if (n <= 0) return -1;
  const to = how === 'first' ? 0 : how === 'last' ? n - 1 : how === 'previous' ? at - 1 : at + 1;
  return Math.max(0, Math.min(n - 1, to));
}

/**
 * Which of slides `list` a slide show is at, having shown slide `id`, the `at`th: that slide
 * where it is now, or, if it is gone (undone, deleted, by a peer), the one that took its
 * place (the last, if it was the last). -1 when there are none.
 */
export function slideAfter(list, id, at) {
  const k = list.findIndex((it) => it.id === id);
  return k >= 0 ? k : list.length ? Math.max(0, Math.min(at, list.length - 1)) : -1;
}

/** Whether box `b` lies wholly in frame `f`. */
export const inFrame = (f, b) => b[0] >= f.x && b[1] >= f.y && b[2] <= f.x + f.w && b[3] <= f.y + f.h;

/** What moves with frame `f` when it is dragged by its name: the items wholly inside it. */
export function contents(f, items) {
  const out = [];
  for (const it of items) if (it.id !== f.id && inFrame(f, it.bbox)) out.push(it);
  return out;
}

/** About how wide a frame's name is drawn, in CSS pixels (render.js cuts it to the frame's width). */
export const labelWidth = (name) => Math.ceil(name.length * LABEL_PX * 0.6) + 8;

/**
 * Where a frame's name is, in world coordinates at `zoom`: above its top-left corner, as wide
 * as the name (at least a little, so that an empty name can still be caught), no wider than
 * the frame. @returns {import('./geometry.js').BBox}
 */
export function labelBox(f, zoom) {
  const w = Math.min(Math.max(labelWidth(f.name), 40) / zoom, Math.max(f.w, 40 / zoom));
  return [f.x, f.y - (LABEL_GAP_PX + LABEL_H_PX) / zoom, f.x + w, f.y];
}

/** Whether frame `f`'s name is shown at `zoom`: not when the frame is too small to see it by. */
export const labelShown = (f, zoom) => f.w * zoom >= MIN_FRAME_PX;

/**
 * Name `name` cut to `room` (pixels), with "…" where it is cut: the longest start that fits,
 * found by halving (`width` measures a string, in pixels, as drawn).
 */
export function cutName(name, room, width) {
  if (width(name) <= room) return name;
  let lo = 0, hi = name.length - 1; // a start of lo characters fits (or is the least shown)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (width(`${name.slice(0, mid)}…`) <= room) lo = mid; else hi = mid - 1;
  }
  // at least a character, and never half of a surrogate pair
  let n = Math.max(lo, 1);
  if (/[\uD800-\uDBFF]/.test(name[n - 1] ?? '')) n = n > 1 ? n - 1 : n + 1;
  return `${name.slice(0, n)}…`;
}

/** The frame whose name is at world point (x, y) at `zoom`, the topmost, or null. @param {Frame[]} frames bottom to top */
export function labelAt(frames, x, y, zoom) {
  for (let k = frames.length - 1; k >= 0; k--) {
    if (!labelShown(frames[k], zoom)) continue;
    const b = labelBox(frames[k], zoom);
    if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return frames[k];
  }
  return null;
}

/**
 * The camera that shows slide `f` as big as it fits in a w × h window, a small margin round
 * it, and `top` and `bottom` pixels kept free (for the controls over it).
 */
export function slideCamera(f, w, h, { top = 0, bottom = 0 } = {}) {
  const c = fit([f.x, f.y, f.x + f.w, f.y + f.h], w, Math.max(1, h - top - bottom), SLIDE_MARGIN_PX, MAX_ZOOM);
  return { x: c.x, y: c.y - top / c.zoom, zoom: c.zoom };
}

/** Whether slide `f` is no longer where it was when a camera was fitted to it (`shown`: x, y, w, h). */
export const slideMoved = (shown, f) => !shown || shown[0] !== f.x || shown[1] !== f.y || shown[2] !== f.w || shown[3] !== f.h;

/**
 * The slide a view shows (its world rect `view`): the one holding the view's middle (the
 * smallest, if several do), or else the one it overlaps most; −1 when it shows none.
 * @param {Frame[]} list  the slides, in order
 */
export function slideIn(list, view) {
  const cx = (view[0] + view[2]) / 2, cy = (view[1] + view[3]) / 2;
  let best = -1, bestArea = Infinity;
  list.forEach((f, k) => {
    if (cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h && f.w * f.h < bestArea) { best = k; bestArea = f.w * f.h; }
  });
  if (best >= 0) return best;
  let most = 0;
  list.forEach((f, k) => {
    const ow = Math.min(view[2], f.x + f.w) - Math.max(view[0], f.x), oh = Math.min(view[3], f.y + f.h) - Math.max(view[1], f.y);
    if (ow > 0 && oh > 0 && ow * oh > most) { most = ow * oh; best = k; }
  });
  return best;
}
