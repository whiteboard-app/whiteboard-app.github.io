// Shapes: a hand-drawn stroke recognised as a straight line, an arrow, a rectangle, an
// ellipse (or circle) or a triangle, and the clean shape drawn as an ordinary stroke.
//
// The pen held still at the end of a stroke asks for this (editor.js): `recognize` takes the
// stroke's points and says which shape fits, if one fits well enough, and `shapePoints` makes
// the points of a stroke that draws it. Shapes stay strokes [x, y, p, …], so files, sync and
// merging know nothing of them. A corner is a point given twice: the curve through the
// midpoints (geometry.js) then turns there sharply instead of rounding it.
//
// How it fits: the stroke is resampled to evenly spaced points and smoothed a little. An open
// stroke is a line when it keeps close to the line fitted through it, and an arrow when it goes straight to its
// farthest point and then turns back near it on both sides (the head). A closed stroke (one
// that comes back near its start) is fitted both as an ellipse and as a polygon (its corners
// found by Douglas–Peucker, each side then fitted as a line); the one that keeps closer wins,
// if it keeps close enough, and a polygon must have three corners or four square ones.
// Nearly level lines and rectangles, and nearly round ellipses, are made exact.
//
// Pure: no DOM, tested headless.

/** How long the pen is held still (ms) before the stroke becomes a shape. */
export const HOLD_MS = 500;

const N = 96; // points the stroke is resampled to
const LINE_DEV = 0.06; // a line keeps this close to the line fitted to it (of its length)
const CLOSE_GAP = 0.2; // a closed stroke ends this close to its start (of its box's diagonal)
const FIT_ERR = 0.03; // a polygon keeps this close on average (of its box's diagonal)
const FIT_MAX = 0.12; // … and never farther than this
const ELLIPSE_ERR = 0.065; // an ellipse keeps this close on average (of its mean radius)
const ELLIPSE_MAX = 0.18; // … and never farther than this
const LEVEL_DEG = 5; // lines and rectangles this close to level (or 45° for lines) are made so
const SQUARE_DEG = 15; // a four-sided loop is a rectangle when its sides are this close to square
const ROUND = 0.9; // an ellipse whose axes are this close is made a circle
const ARROW_DEG = 28; // the angle of an arrow's head to its shaft

const deg = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * @typedef {{kind: 'line', a: number[], b: number[]}
 *   | {kind: 'arrow', a: number[], b: number[], head: number[][]}
 *   | {kind: 'rect' | 'triangle', corners: number[][]}
 *   | {kind: 'ellipse', cx: number, cy: number, rx: number, ry: number, rot: number}} Shape
 *   points as [x, y]; rot in radians
 */

/** [x, y] pairs of a stroke's points [x, y, p, …], without repeats. */
function pairs(pts) {
  const out = [];
  for (let i = 0; i + 2 < pts.length; i += 3) {
    const last = out[out.length - 1];
    if (!last || last[0] !== pts[i] || last[1] !== pts[i + 1]) out.push([pts[i], pts[i + 1]]);
  }
  return out;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pathLength(p, closed = false) {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += dist(p[i - 1], p[i]);
  return closed && p.length > 1 ? L + dist(p[p.length - 1], p[0]) : L;
}

/** `n` points evenly spaced along the polyline `p`, its ends included. */
export function resample(p, n) {
  const L = pathLength(p);
  if (p.length < 2 || L === 0) return [];
  const step = L / (n - 1);
  const out = [p[0].slice()];
  let acc = 0;
  for (let i = 1; i < p.length && out.length < n; i++) {
    let [ax, ay] = p[i - 1];
    const [bx, by] = p[i];
    let d = Math.hypot(bx - ax, by - ay);
    while (acc + d >= step && out.length < n) {
      const t = (step - acc) / d;
      ax += (bx - ax) * t; ay += (by - ay) * t;
      out.push([ax, ay]);
      d = Math.hypot(bx - ax, by - ay);
      acc = 0;
    }
    acc += d;
  }
  while (out.length < n) out.push(p[p.length - 1].slice());
  return out;
}

/** Each point moved to the mean of it and its neighbours, but the ends. */
function smooth(p) {
  return p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [(p[i - 1][0] + 2 * q[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * q[1] + p[i + 1][1]) / 4]));
}

function bbox(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

/** The line that fits points best: through their middle, along `dir` (a unit vector). */
function fitLine(p) {
  let mx = 0, my = 0;
  for (const [x, y] of p) { mx += x; my += y; }
  mx /= p.length; my /= p.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of p) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { c: [mx, my], dir: [Math.cos(a), Math.sin(a)], angle: a, sxx, syy, sxy };
}

/** Distance from p to the line through a and b. */
function lineDist(p, a, b) {
  const L = dist(a, b);
  if (L === 0) return dist(p, a);
  return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / L;
}

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Turn the angle `a` (radians) to the nearest multiple of `step` when within `tol`. */
function snap(a, step, tol) {
  const near = Math.round(a / step) * step;
  return Math.abs(a - near) <= tol ? near : a;
}

const rotate = ([x, y], [cx, cy], a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)];
};

/**
 * The end of a straight line from `a` toward `p`, at a multiple of `stepDeg` degrees: where
 * `p` falls on that line (Shift while drawing).
 */
export function straightEnd(a, p, stepDeg = 15) {
  const dx = p[0] - a[0], dy = p[1] - a[1];
  if (!dx && !dy) return [a[0], a[1]];
  const ang = Math.round(Math.atan2(dy, dx) / (stepDeg * deg)) * stepDeg * deg;
  const c = Math.cos(ang), s = Math.sin(ang);
  const t = dx * c + dy * s;
  return [a[0] + t * c, a[1] + t * s];
}

// ---- open strokes ----------------------------------------------------------------

/** A line through the points from first to last, or null when they stray from it. */
function asLine(p) {
  const a = p[0], b = p[p.length - 1];
  // the line that fits them all, between where the ends fall on it
  const { c, dir } = fitLine(p);
  const along = (q) => (q[0] - c[0]) * dir[0] + (q[1] - c[1]) * dir[1];
  let lo = Infinity, hi = -Infinity, dev = 0;
  for (const q of p) {
    const t = along(q);
    lo = Math.min(lo, t); hi = Math.max(hi, t);
    dev = Math.max(dev, Math.abs((q[0] - c[0]) * -dir[1] + (q[1] - c[1]) * dir[0]));
  }
  // straight, without zigzags, and from one end to the other (not there and back)
  const len = hi - lo;
  if (dev > LINE_DEV * len || pathLength(p) > 1.25 * len || Math.abs(along(b) - along(a)) < 0.8 * len) return null;
  let A = [c[0] + dir[0] * along(a), c[1] + dir[1] * along(a)];
  let B = [c[0] + dir[0] * along(b), c[1] + dir[1] * along(b)];
  [A, B] = level(A, B);
  return { kind: 'line', a: A, b: B };
}

/** A line nearly level, upright or at 45° made exactly so, turned about its middle. */
function level(A, B) {
  const m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  const a = Math.atan2(B[1] - A[1], B[0] - A[0]);
  const d = snap(a, 45 * deg, LEVEL_DEG * deg) - a;
  return d ? [rotate(A, m, d), rotate(B, m, d)] : [A, B];
}

/**
 * An arrow drawn in one go: straight from the start to the farthest point (the tip), then a
 * head drawn back near the tip, reaching to both sides of the shaft.
 */
function asArrow(p) {
  const A = p[0];
  let far = 0;
  for (const q of p) far = Math.max(far, dist(q, A));
  // the first time it gets there (a head drawn back and forth comes back to the tip)
  let t = p.findIndex((q) => dist(q, A) >= 0.97 * far);
  while (t + 1 < p.length && dist(p[t + 1], A) > dist(p[t], A)) t++;
  if (t < p.length * 0.4 || t > p.length * 0.95) return null;
  const B = p[t];
  const len = dist(A, B);
  const shaft = p.slice(0, t + 1);
  for (const q of shaft) if (lineDist(q, A, B) > LINE_DEV * len) return null;
  const head = p.slice(t);
  const u = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
  let reach = 0, left = 0, right = 0;
  for (const q of head) {
    const dx = q[0] - B[0], dy = q[1] - B[1];
    reach = Math.max(reach, Math.hypot(dx, dy));
    const side = dx * -u[1] + dy * u[0];
    left = Math.max(left, side); right = Math.max(right, -side);
    if (dx * u[0] + dy * u[1] > 0.1 * len) return null; // past the tip
  }
  if (reach < 0.05 * len || reach > 0.6 * len) return null;
  if (left < 0.25 * reach || right < 0.25 * reach) return null; // a head has two sides
  let [a, b] = level(A, B);
  const h = clamp(reach, 0.08 * len, 0.4 * len);
  const back = Math.atan2(a[1] - b[1], a[0] - b[0]);
  const barb = (s) => [b[0] + h * Math.cos(back + s * ARROW_DEG * deg), b[1] + h * Math.sin(back + s * ARROW_DEG * deg)];
  return { kind: 'arrow', a, b, head: [barb(1), barb(-1)] };
}

// ---- closed strokes --------------------------------------------------------------

/** Douglas–Peucker: the indices of the corners of p[i..j] that stray more than eps. */
function corners(p, i, j, eps, out) {
  let far = -1, fd = eps;
  for (let k = i + 1; k < j; k++) {
    const d = lineDist(p[k], p[i], p[j]);
    if (d > fd) { fd = d; far = k; }
  }
  if (far < 0) return;
  corners(p, i, far, eps, out);
  out.push(far);
  corners(p, far, j, eps, out);
}

/** Where the lines (c1, d1) and (c2, d2) cross, or null when they are (nearly) parallel. */
function cross(l1, l2) {
  const det = l1.dir[0] * l2.dir[1] - l1.dir[1] * l2.dir[0];
  if (Math.abs(det) < 1e-6) return null;
  const t = ((l2.c[0] - l1.c[0]) * l2.dir[1] - (l2.c[1] - l1.c[1]) * l2.dir[0]) / det;
  return [l1.c[0] + t * l1.dir[0], l1.c[1] + t * l1.dir[1]];
}

/** Mean and largest distance of the points to the closed polygon `poly`. */
function polygonError(p, poly) {
  let sum = 0, max = 0;
  for (const q of p) {
    let d = Infinity;
    for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(q, poly[i], poly[(i + 1) % poly.length]));
    sum += d; max = Math.max(max, d);
  }
  return [sum / p.length, max];
}

/** The ellipse that fits a closed loop: its axes those of the points' spread. */
function fitEllipse(p) {
  const { c, angle } = fitLine(p);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const local = p.map(([x, y]) => [(x - c[0]) * cos + (y - c[1]) * sin, -(x - c[0]) * sin + (y - c[1]) * cos]);
  const [u0, v0, u1, v1] = bbox(local);
  // the middle of its extent, which a lopsided drawing does not pull as the mean does
  const mu = (u0 + u1) / 2, mv = (v0 + v1) / 2;
  let rx = (u1 - u0) / 2, ry = (v1 - v0) / 2;
  let rot = angle;
  const cx = c[0] + mu * cos - mv * sin, cy = c[1] + mu * sin + mv * cos;
  if (Math.min(rx, ry) / Math.max(rx, ry) >= ROUND) rx = ry = (rx + ry) / 2;
  if (rx === ry) rot = 0;
  else {
    // nearly level made level
    const s = snap(rot, 90 * deg, LEVEL_DEG * deg);
    if (s !== rot) { rot = 0; if (Math.round(s / (90 * deg)) % 2) [rx, ry] = [ry, rx]; }
  }
  const e = { kind: /** @type {'ellipse'} */ ('ellipse'), cx, cy, rx, ry, rot };
  // distance from each point to the ellipse, along the ray from its middle
  let sum = 0, max = 0;
  const C = Math.cos(rot), S = Math.sin(rot);
  for (const [x, y] of p) {
    const dx = x - cx, dy = y - cy;
    const u = dx * C + dy * S, v = -dx * S + dy * C;
    const r = Math.hypot(u / rx, v / ry);
    const d = r === 0 ? Math.min(rx, ry) : Math.hypot(u, v) * Math.abs(1 - 1 / r);
    sum += d; max = Math.max(max, d);
  }
  // measured against its size (the mean radius): a box's diagonal would let a pentagon pass
  const r = Math.sqrt(rx * ry), mean = sum / p.length;
  return { shape: e, mean, ok: mean <= ELLIPSE_ERR * r && max <= ELLIPSE_MAX * r };
}

/** How well the closed polygon `poly` fits the loop `p` whose box has diagonal `diag`. */
function polygonFit(shape, p, diag) {
  const [mean, max] = polygonError(p, shape.corners);
  return { shape, mean, ok: mean <= FIT_ERR * diag && max <= FIT_MAX * diag };
}

/** The polygon that fits a closed loop, its sides fitted as lines: a triangle or a rectangle. */
function fitPolygon(p, diag) {
  // start from the point farthest from the middle: surely a corner, if there are any
  const [x0, y0, x1, y1] = bbox(p);
  const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
  let s = 0;
  for (let i = 1; i < p.length; i++) if (dist(p[i], mid) > dist(p[s], mid)) s = i;
  const loop = [...p.slice(s), ...p.slice(0, s), p[s]];
  const idx = [0];
  corners(loop, 0, loop.length - 1, 0.06 * diag, idx);
  idx.push(loop.length - 1);
  // drop corners where the outline barely turns
  for (let changed = true; changed && idx.length > 3;) {
    changed = false;
    for (let k = 1; k < idx.length - 1; k++) {
      const a = loop[idx[k - 1]], b = loop[idx[k]], c = loop[idx[k + 1]];
      const turn = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
      if (turn < 30 * deg) { idx.splice(k, 1); changed = true; break; }
    }
  }
  const n = idx.length - 1;
  if (n !== 3 && n !== 4) return null;
  // each side: the line through its middle part (the corners themselves are drawn loosely)
  const sides = [];
  for (let k = 0; k < n; k++) {
    const i = idx[k], j = idx[k + 1], m = Math.round((j - i) * 0.2);
    const part = loop.slice(i + m, j - m + 1);
    if (part.length < 2) return null;
    sides.push({ ...fitLine(part), part });
  }
  if (n === 3) {
    const cs = [0, 1, 2].map((k) => cross(sides[(k + 2) % 3], sides[k]));
    if (cs.some((c) => !c)) return null;
    return polygonFit({ kind: /** @type {'triangle'} */ ('triangle'), corners: cs }, p, diag);
  }
  // four sides: a rectangle, if opposite sides are about parallel (not a trapezoid, nor a
  // kite), the corners about square and every side about along an axis; turned as its sides
  // are on average
  const apart = (a, b) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };
  if (apart(sides[0].angle, sides[2].angle) > SQUARE_DEG * deg || apart(sides[1].angle, sides[3].angle) > SQUARE_DEG * deg) return null;
  if (Math.abs(apart(sides[0].angle, sides[1].angle) - Math.PI / 2) > SQUARE_DEG * deg) return null; // nor leaning
  let sx = 0, sy = 0;
  for (const sd of sides) {
    const w = sd.part.length;
    sx += w * Math.cos(4 * sd.angle); sy += w * Math.sin(4 * sd.angle);
  }
  let rot = snap(Math.atan2(sy, sx) / 4, 90 * deg, LEVEL_DEG * deg);
  const C = Math.cos(rot), S = Math.sin(rot);
  const across = [], down = [];
  for (const sd of sides) {
    // the angle between the side and the rectangle's first axis
    const d = Math.abs(Math.cos(sd.angle - rot));
    if (d > Math.cos(SQUARE_DEG * deg)) down.push(sd.c[0] * -S + sd.c[1] * C); // runs along u: fixes v
    else if (d < Math.sin(SQUARE_DEG * deg)) across.push(sd.c[0] * C + sd.c[1] * S); // runs along v: fixes u
    else return null; // not square
  }
  if (across.length !== 2 || down.length !== 2) return null;
  const [ua, ub] = across.sort((a, b) => a - b), [va, vb] = down.sort((a, b) => a - b);
  const at = (u, v) => [u * C - v * S, u * S + v * C];
  const cs = [at(ua, va), at(ub, va), at(ub, vb), at(ua, vb)];
  return polygonFit({ kind: /** @type {'rect'} */ ('rect'), corners: cs }, p, diag);
}

/** The sum of the turns along a closed loop (radians, signed): ±2π for a simple loop. */
function winding(p) {
  let w = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
    w += Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]));
  }
  return w;
}

// ---- recognising -----------------------------------------------------------------

/**
 * The shape the stroke's points [x, y, p, …] were meant as, or null when none fits well
 * enough.
 * @param {ArrayLike<number>} pts
 * @returns {Shape | null}
 */
export function recognize(pts) {
  const raw = pairs(pts);
  if (raw.length < 4) return null;
  const L = pathLength(raw);
  const [x0, y0, x1, y1] = bbox(raw);
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (!(L > 0) || !(diag > 0)) return null;
  // evenly spaced, and the hand's shake smoothed away (the ends stay where they are)
  const p = smooth(resample(raw, N));
  // closed: it comes back near its start (perhaps past it: then it is cut there)
  let end = -1, gap = Infinity;
  for (let i = Math.floor(N * 0.6); i < N; i++) {
    const d = dist(p[i], p[0]);
    if (d < gap) { gap = d; end = i; }
  }
  if (gap < CLOSE_GAP * diag && L > 2 * diag * 0.9) {
    const loop = resample(p.slice(0, end + 1), N).slice(0, -1);
    const turns = Math.abs(winding(loop)) / (2 * Math.PI);
    if (turns < 0.75 || turns > 1.4) return null; // a figure eight, or round twice
    const [lx0, ly0, lx1, ly1] = bbox(loop);
    const ld = Math.hypot(lx1 - lx0, ly1 - ly0);
    const fits = [fitEllipse(loop), fitPolygon(loop, ld)].filter(Boolean);
    let best = null;
    for (const f of fits) if (f.ok && (!best || f.mean < best.mean)) best = f;
    return best?.shape ?? null;
  }
  return asLine(p) ?? asArrow(p);
}

// ---- drawing ---------------------------------------------------------------------

/**
 * The points of a stroke that draws `shape`: [x, y, p, …] with pressure `p`, a point every
 * `step` or so along straight sides (so that the lasso and the eraser find them), corners
 * given twice so that they stay sharp.
 * @param {Shape} shape
 * @returns {number[]}
 */
export function shapePoints(shape, p, step) {
  const out = [];
  const put = ([x, y]) => out.push(r2(x), r2(y), p);
  // a side from a to b, both ends included: where two sides meet, the corner comes twice
  const side = (a, b) => {
    const k = Math.max(1, Math.min(200, Math.ceil(dist(a, b) / step)));
    for (let i = 0; i <= k; i++) put([a[0] + ((b[0] - a[0]) * i) / k, a[1] + ((b[1] - a[1]) * i) / k]);
  };
  switch (shape.kind) {
    case 'line':
      side(shape.a, shape.b);
      break;
    case 'arrow': {
      const [l, r] = shape.head;
      side(shape.a, shape.b); side(shape.b, l); side(l, shape.b); side(shape.b, r);
      break;
    }
    case 'rect': case 'triangle': {
      const cs = shape.corners;
      for (let i = 0; i < cs.length; i++) side(cs[i], cs[(i + 1) % cs.length]);
      break;
    }
    case 'ellipse': {
      const { cx, cy, rx, ry, rot } = shape;
      // evenly in angle: closest at the ends of the long axis, farthest at the short one's
      const k = clamp(Math.ceil((2 * Math.PI * Math.max(rx, ry)) / step), 32, 400);
      const C = Math.cos(rot), S = Math.sin(rot);
      for (let i = 0; i <= k; i++) {
        const t = (2 * Math.PI * i) / k;
        const u = rx * Math.cos(t), v = ry * Math.sin(t);
        put([cx + u * C - v * S, cy + u * S + v * C]);
      }
      break;
    }
  }
  return out;
}
