// A board of pages, like a notebook: a column of equal pages, one under another.
//
// The pages are one item on the board (board.js's `makePages`: where the first page is, the
// pages' size and how many there are), so that adding, deleting and moving pages is a change
// like any other: undone in one step with what it moved, shared, merged and kept in files. A
// board without one is infinite. Ink is kept only on the pages (a stroke is cut at their
// edges, `clipToPages`); what lies outside them (put there before the board had pages, or
// moved there) stays, but is shown faded. The view keeps near the pages (`limitView`).
//
// Pure, tested headless.

import { PAGES_GAP } from './board.js';
import { MAX_ZOOM } from './camera.js';

/** a page of A4, in board units (a CSS pixel: 96 an inch): 210 × 297 mm */
export const A4 = Object.freeze({ w: 793.7, h: 1122.52 });
/** the page sizes offered: portrait and landscape */
export const PAGE_FORMATS = Object.freeze({ a4: [A4.w, A4.h], 'a4-landscape': [A4.h, A4.w] });
/** between two pages (units) */
export const NOTEBOOK_GAP = PAGES_GAP;
/** the most pages a board may have */
export const MAX_PAGES = 1000;
/** the least width and height of a page (units): smaller ones, from a file or a peer, are refused */
export const MIN_PAGE_SIZE = 10;
/** around a page fitted to the window (screen pixels) */
const FIT_MARGIN = 16;

const r2 = (v) => Math.round(v * 100) / 100;

/** @typedef {import('./board.js').Pages} Pages */
/** @typedef {import('./geometry.js').BBox} BBox */

/**
 * The board's pages, or null on an infinite board. Should two be there (two peers turned
 * the board into pages at once), the one with the smallest id: the same everywhere.
 * @param {Iterable<import('./board.js').Item>} items @returns {Pages|null}
 */
export function notebookOf(items) {
  let nb = null;
  for (const it of items) if (it.kind === 'pages' && (!nb || it.id < nb.id)) nb = it;
  return nb;
}

/** The format a notebook's pages are in ('a4', 'a4-landscape'), or null if none fits. */
export function formatOf(nb) {
  if (!nb) return null;
  for (const [name, [w, h]] of Object.entries(PAGE_FORMATS)) if (Math.abs(nb.w - w) < 0.5 && Math.abs(nb.h - h) < 0.5) return name;
  return null;
}

const step = (nb) => nb.h + NOTEBOOK_GAP;

/** Page k's rectangle. @returns {BBox} */
export function pageRect(nb, k) {
  const y = nb.y + k * step(nb);
  return [nb.x, y, nb.x + nb.w, y + nb.h];
}

/** All the pages' rectangles, top to bottom. @returns {BBox[]} */
export function pageRects(nb) {
  return Array.from({ length: nb.n }, (_, k) => pageRect(nb, k));
}

/** The box around all the pages. @returns {BBox} */
export function columnBox(nb) {
  return [nb.x, nb.y, nb.x + nb.w, nb.y + nb.n * step(nb) - NOTEBOOK_GAP];
}

/** The page nearest to height `wy` (whatever x): the page a thing there belongs to. */
export function pageIndexAt(nb, wy) {
  // a page owns the half of the gap on either side of it
  const k = Math.floor((wy - nb.y + NOTEBOOK_GAP / 2) / step(nb));
  return Math.max(0, Math.min(nb.n - 1, k));
}

/**
 * The page in view, for a window showing world y0 to y1: the one most of which is in sight
 * (the upper of two showing as much), or the one nearest the window's middle if none shows.
 */
export function pageInView(nb, y0, y1) {
  const mid = pageIndexAt(nb, (y0 + y1) / 2);
  let best = mid, most = 0;
  for (let k = Math.max(0, mid - 1); k <= Math.min(nb.n - 1, mid + 1); k++) {
    const top = nb.y + k * step(nb);
    const seen = Math.min(y1, top + nb.h) - Math.max(y0, top);
    if (seen > most + 1e-6 * nb.h) { best = k; most = seen; }
  }
  return best;
}

/** The page world point (wx, wy) is on, or -1 if it is on none. */
export function pageAt(nb, wx, wy) {
  const k = pageIndexAt(nb, wy);
  const [x0, y0, x1, y1] = pageRect(nb, k);
  return wx >= x0 && wx <= x1 && wy >= y0 && wy <= y1 ? k : -1;
}

/** The point on a page nearest to (wx, wy) (the point itself if it is on one). */
export function ontoPage(nb, wx, wy) {
  const [x0, y0, x1, y1] = pageRect(nb, pageIndexAt(nb, wy));
  return [Math.max(x0, Math.min(x1, wx)), Math.max(y0, Math.min(y1, wy))];
}

/** The page an item belongs to: the one its middle is nearest. */
export function itemPage(nb, it) {
  return pageIndexAt(nb, (it.bbox[1] + it.bbox[3]) / 2);
}

/**
 * A stroke's points `[x, y, p, …]` cut to the pages: the pieces that lie on them, each
 * `[x, y, p, …]`, ended where the stroke crosses a page's edge (the pressure there taken
 * between its neighbours'). A dot is kept if it is on a page.
 * @returns {number[][]}
 */
export function clipToPages(pts, nb) {
  const n = pts.length / 3;
  if (!n) return [];
  if (n === 1) return pageAt(nb, pts[0], pts[1]) >= 0 ? [pts.slice()] : [];
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < pts.length; i += 3) { lo = Math.min(lo, pts[i]); hi = Math.max(hi, pts[i]); }
  const out = [];
  for (let k = pageIndexAt(nb, lo); k <= pageIndexAt(nb, hi); k++) {
    const [x0, y0, x1, y1] = pageRect(nb, k);
    let run = null;
    for (let i = 0; i + 1 < n; i++) {
      const a = 3 * i, b = a + 3;
      const seg = clipSegment(pts[a], pts[a + 1], pts[b], pts[b + 1], x0, y0, x1, y1);
      if (!seg) { if (run) { out.push(run); run = null; } continue; }
      const [t0, t1] = seg;
      const at = (t) => [r2(pts[a] + (pts[b] - pts[a]) * t), r2(pts[a + 1] + (pts[b + 1] - pts[a + 1]) * t), r2(pts[a + 2] + (pts[b + 2] - pts[a + 2]) * t)];
      if (!run || t0 > 0) { if (run) out.push(run); run = at(t0); }
      run.push(...at(t1));
      if (t1 < 1) { out.push(run); run = null; }
    }
    if (run) out.push(run);
  }
  // a piece that is one point twice is a dot
  return out.map((p) => (p.length === 6 && p[0] === p[3] && p[1] === p[4] ? p.slice(0, 3) : p));
}

/** The part [t0, t1] of segment (ax, ay)–(bx, by) within the rectangle, or null (Liang–Barsky). */
function clipSegment(ax, ay, bx, by, x0, y0, x1, y1) {
  const dx = bx - ax, dy = by - ay;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [t0, t1];
}

/**
 * The camera, kept on the pages: zoomed out no further than a page as wide as the window
 * (`fitPage`'s zoom, about the window's middle), and moved so that the window shows nothing
 * past the pages' sides (beyond `FIT_MARGIN`), nor more than `above` screen pixels above the
 * first or `below` below the last (room for the ＋ there, ui.js); if the pages are narrower or
 * shorter than the window, they are in its middle that way. `vw` × `vh`: the window, in screen
 * pixels.
 */
export function limitView(c, nb, vw, vh, { above = FIT_MARGIN, below = FIT_MARGIN } = {}) {
  const [x0, y0, x1, y1] = columnBox(nb);
  const zoom = Math.max(c.zoom, leastZoom(nb, vw));
  const cx = c.x + vw / 2 / c.zoom, cy = c.y + vh / 2 / c.zoom;
  const m = FIT_MARGIN / zoom;
  const within = (v, lo, hi, half) => (hi - lo <= 2 * half ? (lo + hi) / 2 : Math.max(lo + half, Math.min(hi - half, v)));
  const nx = within(cx, x0 - m, x1 + m, vw / 2 / zoom), ny = within(cy, y0 - above / zoom, y1 + below / zoom, vh / 2 / zoom);
  return nx === cx && ny === cy && zoom === c.zoom ? c : { x: nx - vw / 2 / zoom, y: ny - vh / 2 / zoom, zoom };
}

/**
 * A camera for the part of the window right of its `left` pixels (as if that part were the
 * window), showing what `c` shows there; `outOfArea` is the way back.
 */
export const intoArea = (c, left) => (left ? { ...c, x: c.x + left / c.zoom } : c);
export const outOfArea = (c, left) => (left ? { ...c, x: c.x - left / c.zoom } : c);

/** The pages world box `box` reaches, [first, last] (those nearest it, if it is off them). */
export function pagesOf(nb, box) {
  return [pageIndexAt(nb, box[1]), pageIndexAt(nb, box[3])];
}

/**
 * The least zoom on pages: a page as wide as a window `vw` pixels wide, but for the margins.
 * Never past `MAX_ZOOM`, so that a narrow page cannot hold the view zoomed in further than
 * one can zoom.
 */
export function leastZoom(nb, vw) {
  return Math.min(MAX_ZOOM, Math.max(0.05, (vw - 2 * FIT_MARGIN) / nb.w));
}

/**
 * A camera showing page k as wide as the window allows (`most` zoom at most), its top at the
 * top of the window if `top`, else about where the window's middle is now (`cy`, world).
 */
export function fitPage(nb, k, vw, vh, { top = true, cy = 0, most = 4 } = {}) {
  const [x0, y0, x1, y1] = pageRect(nb, k);
  const zoom = Math.min(most, leastZoom(nb, vw));
  const x = (x0 + x1) / 2 - vw / 2 / zoom;
  if (top) return { x, y: y0 - FIT_MARGIN / zoom, zoom };
  const mid = Math.max(y0, Math.min(y1, cy));
  return { x, y: mid - vh / 2 / zoom, zoom };
}

/**
 * Pages for a board that has none, around what is on it (`box`, null if nothing): the first
 * page's corner a little above and left of it, as many pages as its height needs.
 * @returns {{x: number, y: number, w: number, h: number, n: number}}
 */
export function pagesAround(box, format = 'a4') {
  const [w, h] = PAGE_FORMATS[format] ?? PAGE_FORMATS.a4;
  if (!box) return { x: r2(-w / 2), y: r2(-h / 2), w, h, n: 1 };
  const m = 48;
  const n = Math.max(1, Math.min(MAX_PAGES, Math.ceil((box[3] - box[1] + 2 * m + NOTEBOOK_GAP) / (h + NOTEBOOK_GAP))));
  return { x: r2(box[0] - m), y: r2(box[1] - m), w, h, n };
}

/**
 * Add a page after page `after` (-1: before the first): what lies on the pages after it moves
 * down a page. Returns the change, `{remove, add}`, for one commit; `move(it, dx, dy)` moves
 * an item (board.js's translate), `remake(fields)` makes the pages anew.
 */
export function addPage(nb, after, items, { move, remake }) {
  if (nb.n >= MAX_PAGES) return null;
  const moved = items.filter((it) => it.kind !== 'pages' && itemPage(nb, it) > after);
  return { remove: [nb, ...moved], add: [remake({ ...nb, n: nb.n + 1 }), ...moved.map((it) => move(it, 0, step(nb)))] };
}

/**
 * Delete page k with what is on it; what lies after it moves up a page. The last page is not
 * deleted: its things are, and it stays. On page k is what reaches across it and has its
 * middle within half a gap of it, up or down: what is off the pages, beside page k or above
 * the first or below the last however far, is not taken with it (it is kept on purpose).
 */
export function deletePage(nb, k, items, { move, remake }) {
  const mine = [], below = [];
  const half = NOTEBOOK_GAP / 2;
  for (const it of items) {
    if (it.kind === 'pages') continue;
    // as pageIndexAt, but not kept to the pages
    const p = Math.floor(((it.bbox[1] + it.bbox[3]) / 2 - nb.y + half) / step(nb));
    if (p === k) { if (it.bbox[2] >= nb.x - half && it.bbox[0] <= nb.x + nb.w + half) mine.push(it); }
    else if (p > k) below.push(it);
  }
  if (nb.n === 1) return mine.length ? { remove: mine, add: [] } : null;
  return { remove: [nb, ...mine, ...below], add: [remake({ ...nb, n: nb.n - 1 }), ...below.map((it) => move(it, 0, -step(nb)))] };
}

/** Move page k to place `to` (what is on the pages between moves up or down a page). */
export function movePage(nb, k, to, items, { move }) {
  to = Math.max(0, Math.min(nb.n - 1, to));
  if (to === k) return null;
  const remove = [], add = [];
  for (const it of items) {
    if (it.kind === 'pages') continue;
    const p = itemPage(nb, it);
    let d = 0;
    if (p === k) d = to - k;
    else if (to > k && p > k && p <= to) d = -1;
    else if (to < k && p >= to && p < k) d = 1;
    if (d) { remove.push(it); add.push(move(it, 0, d * step(nb))); }
  }
  return remove.length ? { remove, add } : null;
}
