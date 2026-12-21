// Stroke geometry: how a stroke's points become the path that is drawn, its bounding box,
// and the hit tests the eraser and the lasso use.
//
// A stroke is a list of points [x, y, p, x, y, p, …] in world units, p being the pen's
// pressure (0..1). It is drawn as a smooth curve through the midpoints of its points
// (quadratic pieces, each with a point as its control point), stroked with round caps and
// joins. A pen's width follows the pressure: the curve is cut into runs of one width each
// (widths rounded to steps of 8 %), so that the whole stroke is a handful of stroked paths
// rather than a polygon per point — the same paths in the canvas (Path2D takes SVG path
// data) and in the exported SVG. A highlighter has one width.
//
// Pure: no DOM, tested headless.

/** @typedef {[number, number, number, number]} BBox  minX, minY, maxX, maxY */

export const TOOLS = ['pen', 'highlighter'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The width of a stroke drawn with `tool` of nominal `size` at pressure `p`. */
export function widthAt(tool, size, p) {
  if (tool === 'highlighter') return size;
  return size * (0.4 + 1.2 * clamp(p, 0, 1));
}

const STEP = Math.log(1.08);
/** Widths come in steps of 8 %, so that neighbouring points share a run. */
export function quantize(w) {
  const q = Math.exp(Math.round(Math.log(Math.max(w, 0.01)) / STEP) * STEP);
  return Math.round(q * 1000) / 1000;
}

/** A number for path data: at most two decimals, no "-0". */
export function fmt(v) {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

/**
 * The paths a stroke is drawn with: runs of one width, each as SVG path data.
 * @param {string} tool
 * @param {number} size
 * @param {ArrayLike<number>} pts
 * @returns {{w: number, d: string}[]}
 */
export function strokeRuns(tool, size, pts) {
  const n = Math.floor(pts.length / 3);
  if (n === 0) return [];
  const X = (i) => pts[3 * i], Y = (i) => pts[3 * i + 1];
  const W = (i) => quantize(widthAt(tool, size, pts[3 * i + 2]));
  // one point: a dot (a zero-length line is not drawn everywhere)
  if (n === 1) return [{ w: W(0), d: `M${fmt(X(0))} ${fmt(Y(0))}L${fmt(X(0) + 0.01)} ${fmt(Y(0))}` }];
  const MX = (i) => (X(i) + X(i + 1)) / 2, MY = (i) => (Y(i) + Y(i + 1)) / 2;
  // piece 0: p0 → m0; piece k: m(k-1) → m(k) around p(k); last piece: m(n-2) → p(n-1)
  const runs = [];
  let cur = null;
  for (let k = 0; k < n; k++) {
    const w = W(k);
    let seg;
    if (k === 0) seg = `L${fmt(MX(0))} ${fmt(MY(0))}`;
    else if (k === n - 1) seg = `L${fmt(X(k))} ${fmt(Y(k))}`;
    else seg = `Q${fmt(X(k))} ${fmt(Y(k))} ${fmt(MX(k))} ${fmt(MY(k))}`;
    if (!cur || cur.w !== w) {
      const sx = k === 0 ? X(0) : MX(k - 1), sy = k === 0 ? Y(0) : MY(k - 1);
      cur = { w, d: `M${fmt(sx)} ${fmt(sy)}` };
      runs.push(cur);
    }
    cur.d += seg;
  }
  return runs;
}

/**
 * The box a stroke's ink stays in. The curve keeps within its points' hull, and the ink
 * within half the widest width of that.
 * @returns {BBox}
 */
export function strokeBBox(tool, size, pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, w = 0;
  for (let i = 0; i + 2 < pts.length; i += 3) {
    const x = pts[i], y = pts[i + 1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    w = Math.max(w, quantize(widthAt(tool, size, pts[i + 2])));
  }
  if (x0 === Infinity) return [0, 0, 0, 0];
  const pad = w / 2 + 0.5;
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** @param {BBox} a @param {BBox} b */
export const intersects = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** @param {BBox|null} a @param {BBox} b @returns {BBox} */
export const union = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [...b]);

/** @param {BBox} b */
export const contains = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

/** @param {BBox} b @returns {BBox} */
export const inflate = (b, d) => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];

/** The box around flat points [x, y, x, y, …] (stride 2) or [x, y, p, …] (stride 3). */
export function pointsBBox(pts, stride = 2) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < pts.length; i += stride) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  return x0 === Infinity ? null : /** @type {BBox} */ ([x0, y0, x1, y1]);
}

/** Distance from (px, py) to the segment (ax, ay)–(bx, by). */
export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Does a circle of radius r at (cx, cy) touch the stroke's ink? */
export function strokeHitsCircle(item, cx, cy, r) {
  const { pts, tool, size } = item;
  const b = item.bbox;
  if (cx < b[0] - r || cx > b[2] + r || cy < b[1] - r || cy > b[3] + r) return false;
  const n = Math.floor(pts.length / 3);
  if (n === 1) return Math.hypot(cx - pts[0], cy - pts[1]) <= r + widthAt(tool, size, pts[2]) / 2;
  for (let i = 0; i + 1 < n; i++) {
    const half = Math.max(widthAt(tool, size, pts[3 * i + 2]), widthAt(tool, size, pts[3 * i + 5])) / 2;
    if (distToSegment(cx, cy, pts[3 * i], pts[3 * i + 1], pts[3 * i + 3], pts[3 * i + 4]) <= r + half) return true;
  }
  return false;
}

/** Does the segment (x0, y0)–(x1, y1), swept by a circle of radius r, touch the stroke? */
export function strokeHitsSweep(item, x0, y0, x1, y1, r) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len / Math.max(r, 1e-9)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    if (strokeHitsCircle(item, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r)) return true;
  }
  return false;
}

/** Is (x, y) inside the polygon [x, y, x, y, …]? (even–odd) */
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Does the lasso [x, y, …] take the stroke? It does when at least half its points are inside. */
export function strokeInLasso(item, poly) {
  const n = Math.floor(item.pts.length / 3);
  let inside = 0;
  for (let i = 0; i < n; i++) if (pointInPolygon(item.pts[3 * i], item.pts[3 * i + 1], poly)) inside++;
  return n > 0 && inside * 2 >= n;
}

/**
 * A plain polyline through the stroke for drawing it small (zoomed far out): points closer
 * than `minLen` to the last one kept are skipped, the ends are kept, and the width is the
 * nominal one. Tiny on screen, it looks the same and costs a fraction.
 * @returns {string} SVG path data
 */
export function simplePath(pts, minLen) {
  const n = Math.floor(pts.length / 3);
  if (n === 0) return '';
  let d = `M${fmt(pts[0])} ${fmt(pts[1])}`;
  let lx = pts[0], ly = pts[1], kept = 0;
  for (let i = 1; i < n; i++) {
    const x = pts[3 * i], y = pts[3 * i + 1];
    if (i < n - 1 && Math.hypot(x - lx, y - ly) < minLen) continue;
    d += `L${fmt(x)} ${fmt(y)}`;
    lx = x; ly = y; kept++;
  }
  if (!kept) d += `L${fmt(pts[0] + 0.01)} ${fmt(pts[1])}`;
  return d;
}

/** Do the segments a–b and c–d cross? */
function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) && o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by);
}

/** Distance between the segments a–b and c–d. */
export function segmentDistance(ax, ay, bx, by, cx, cy, dx, dy) {
  if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    distToSegment(ax, ay, cx, cy, dx, dy), distToSegment(bx, by, cx, cy, dx, dy),
    distToSegment(cx, cy, ax, ay, bx, by), distToSegment(dx, dy, ax, ay, bx, by),
  );
}

/** the most points a stroke may have (readItem takes no more) */
export const MAX_STROKE_POINTS = 100000;

/**
 * The part [t0, t1] of the segment a–b (a + t·(b − a), t in 0..1) that lies within d of the
 * segment c–e, or null if none does. Within d of c–e is a convex shape (a rectangle and two
 * discs), so the part is one interval: the widest of what each piece gives.
 */
export function nearPart(ax, ay, bx, by, cx, cy, ex, ey, d) {
  const ux = bx - ax, uy = by - ay;
  const uu = ux * ux + uy * uy;
  if (uu === 0) return null;
  let lo = Infinity, hi = -Infinity;
  const take = (t0, t1) => { if (t0 <= t1) { lo = Math.min(lo, t0); hi = Math.max(hi, t1); } };
  for (const [px, py] of [[cx, cy], [ex, ey]]) {
    // |a + t·u − p|² ≤ d²
    const wx = ax - px, wy = ay - py;
    const b = (ux * wx + uy * wy) / uu, c = (wx * wx + wy * wy - d * d) / uu;
    const disc = b * b - c;
    if (disc >= 0) take(-b - Math.sqrt(disc), -b + Math.sqrt(disc));
  }
  const L = Math.hypot(ex - cx, ey - cy);
  if (L > 0) {
    // along c–e within 0..L, across it within ±d: each a linear bound on t
    const fx = (ex - cx) / L, fy = (ey - cy) / L;
    let t0 = -Infinity, t1 = Infinity;
    for (const [o, s, min, max] of [[(ax - cx) * fx + (ay - cy) * fy, ux * fx + uy * fy, 0, L], [(ax - cx) * -fy + (ay - cy) * fx, ux * -fy + uy * fx, -d, d]]) {
      if (s === 0) { if (o < min || o > max) t0 = Infinity; continue; }
      const p = (min - o) / s, q = (max - o) / s;
      t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
    }
    take(t0, t1);
  }
  lo = Math.max(lo, 0); hi = Math.min(hi, 1);
  return lo <= hi ? [lo, hi] : null;
}

/**
 * The partial eraser: what is left of a stroke after an eraser of radius r swept from
 * (x0, y0) to (x1, y1). null when it did not touch the stroke; otherwise the pieces left, as
 * point lists (none when it took everything). Where the eraser passes, the stroke is first
 * cut into short steps, so that the cut follows the eraser's edge: only the part of a
 * segment near the sweep (a long segment gains points only where it passes), at most
 * `MAX_STROKE_POINTS` in all; a piece longer than a stroke may be is cut in two.
 * @returns {number[][] | null}
 */
export function eraseStroke(item, x0, y0, x1, y1, r) {
  const { pts, tool, size } = item;
  const n = Math.floor(pts.length / 3);
  const b = item.bbox;
  if (Math.max(x0, x1) < b[0] - r || Math.min(x0, x1) > b[2] + r || Math.max(y0, y1) < b[1] - r || Math.min(y0, y1) > b[3] + r) return null;
  const half = (p) => widthAt(tool, size, p) / 2;
  const maxHalf = widthAt(tool, size, 1) / 2;
  const step = Math.max(Math.min(r, maxHalf * 2) / 3, 0.05);
  let room = MAX_STROKE_POINTS;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const ax = pts[3 * i], ay = pts[3 * i + 1], ap = pts[3 * i + 2];
    dense.push(ax, ay, ap);
    if (i === n - 1) break;
    const bx = pts[3 * i + 3], by = pts[3 * i + 4], bp = pts[3 * i + 5];
    if (room <= 0) continue;
    const near = nearPart(ax, ay, bx, by, x0, y0, x1, y1, r + maxHalf);
    if (!near) continue;
    // a step more on each side, so that the points either side of the cut are outside it
    const len = Math.hypot(bx - ax, by - ay);
    const t0 = Math.max(0, near[0] - step / len), t1 = Math.min(1, near[1] + step / len);
    const k = Math.min(2000, room, Math.ceil((t1 - t0) * len / step));
    for (let j = 0; j <= k; j++) {
      const t = t0 + (t1 - t0) * j / k;
      if (!(t > 0 && t < 1)) continue;
      if (room-- <= 0) break;
      dense.push(Math.round((ax + (bx - ax) * t) * 100) / 100, Math.round((ay + (by - ay) * t) * 100) / 100, Math.round((ap + (bp - ap) * t) * 100) / 100);
    }
  }
  const pieces = [];
  let cur = [];
  let erased = false;
  for (let i = 0; i < dense.length; i += 3) {
    const gone = distToSegment(dense[i], dense[i + 1], x0, y0, x1, y1) <= r + half(dense[i + 2]);
    if (gone) {
      erased = true;
      if (cur.length) pieces.push(cur);
      cur = [];
    } else {
      // a piece too long for a stroke goes on as another, from where it ends
      if (cur.length === 3 * MAX_STROKE_POINTS) { pieces.push(cur); cur = cur.slice(-3); }
      cur.push(dense[i], dense[i + 1], dense[i + 2]);
    }
  }
  if (cur.length) pieces.push(cur);
  if (!erased) return null;
  // a lone point left at a cut is a crumb, not a dot someone drew
  return pieces.filter((p) => p.length > 3);
}

/**
 * Does the lasso take the item? A stroke by its points, text and images by their middle, a
 * frame only when it goes round all four corners (a lasso drawn inside a slide takes what is
 * on it, not the slide).
 */
export function itemInLasso(item, poly) {
  if (item.kind === 'stroke' || !item.kind) return strokeInLasso(item, poly);
  const b = item.bbox;
  if (item.kind === 'frame') return [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].every(([x, y]) => pointInPolygon(x, y, poly));
  return pointInPolygon((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, poly);
}

/**
 * The size in pixels of a picture of something w × h at `scale` pixels per unit, made
 * smaller where it must be: at most `maxArea` pixels in all and `maxSide` a side.
 * @returns {[number, number]}
 */
export function pixelSize(w, h, scale, maxArea, maxSide) {
  const s = Math.min(scale, Math.sqrt(maxArea / (w * h)), maxSide / w, maxSide / h);
  // rounded down, so that it stays within both
  return [Math.max(1, Math.floor(w * s)), Math.max(1, Math.floor(h * s))];
}
