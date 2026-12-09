import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognize, shapePoints, straightEnd, resample } from '../src/shapes.js';
import { strokeRuns } from '../src/geometry.js';
import { readItem } from '../src/svgfile.js';

// ---- hand-drawn fixtures -----------------------------------------------------------

/** A small seeded random number generator (mulberry32), so that the fixtures are fixed. */
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A hand-drawn version of the polyline `path` ([x, y] points): sampled unevenly, wobbling
 * slowly by `wobble` and shaking by `jitter` (both in units), as a stroke [x, y, p, …].
 */
function hand(path, { seed = 1, wobble = 2, jitter = 0.6, step = 4 } = {}) {
  const r = rng(seed);
  const ph = [r() * 6.3, r() * 6.3, r() * 6.3, r() * 6.3];
  const fine = [];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (step * (0.5 + r()))));
    for (let j = 0; j < k; j++) fine.push([ax + ((bx - ax) * j) / k, ay + ((by - ay) * j) / k]);
  }
  fine.push(path[path.length - 1]);
  const pts = [];
  fine.forEach(([x, y], i) => {
    const t = (i / fine.length) * Math.PI * 2;
    pts.push(
      x + wobble * (Math.sin(2 * t + ph[0]) + 0.5 * Math.sin(5 * t + ph[1])) + jitter * (r() - 0.5) * 2,
      y + wobble * (Math.sin(3 * t + ph[2]) + 0.5 * Math.sin(4 * t + ph[3])) + jitter * (r() - 0.5) * 2,
      0.4 + 0.2 * r(),
    );
  });
  return pts;
}

const turn = (pts, deg, [cx, cy] = [0, 0]) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return pts.map(([x, y]) => [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)]);
};

/** A closed polygon's outline, from part way along its first side, round and a little past. */
function around(corners, { from = 0.3, over = 0.08 } = {}) {
  const n = corners.length;
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // corners drawn a little round: cut each one short
  const out = [lerp(corners[0], corners[1], from)];
  for (let i = 1; i <= n; i++) {
    const p = corners[(i - 1) % n], c = corners[i % n], q = corners[(i + 1) % n];
    out.push(lerp(c, p, 0.04), lerp(c, q, 0.04));
  }
  out.push(lerp(corners[0], corners[1], from + over));
  return out;
}

function ellipse(cx, cy, rx, ry, rotDeg = 0, { from = 0, over = 0.06 } = {}) {
  const out = [];
  for (let i = 0; i <= 120 * (1 + over); i++) {
    const t = from + (2 * Math.PI * i) / 120;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return rotDeg ? turn(out, rotDeg, [cx, cy]) : out;
}

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≉ ${b}`);
const angleOf = (a, b) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
const side = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// ---- lines -------------------------------------------------------------------------

test('a wobbly line becomes a straight one between its ends', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const s = recognize(hand([[0, 0], [300, 110]], { seed }));
    assert.equal(s?.kind, 'line', `seed ${seed}`);
    close(s.a[0], 0, 6); close(s.a[1], 0, 6);
    close(s.b[0], 300, 6); close(s.b[1], 110, 6);
  }
});

test('a nearly level, upright or diagonal line is made exactly so', () => {
  const lvl = recognize(hand([[0, 0], [400, 12]]));
  assert.equal(lvl.kind, 'line');
  close(lvl.a[1], lvl.b[1], 1e-9, 'level');
  const up = recognize(hand([[100, 0], [108, 300]], { seed: 3 }));
  close(up.a[0], up.b[0], 1e-9, 'upright');
  const diag = recognize(hand([[0, 0], [200, 212]], { seed: 4 }));
  close(Math.abs(angleOf(diag.a, diag.b)), 45, 1e-9, 'diagonal');
  // further off, the angle is kept
  const free = recognize(hand([[0, 0], [300, 60]]));
  close(angleOf(free.a, free.b), (Math.atan2(60, 300) * 180) / Math.PI, 2);
});

test('a curve, a corner or a scribble is not a line', () => {
  const arc = ellipse(0, 0, 100, 100, 0, { over: -0.6 }); // two fifths of a circle
  assert.equal(recognize(hand(arc)), null);
  assert.equal(recognize(hand([[0, 0], [200, 0], [200, 150]])), null); // an L
  assert.equal(recognize(hand([[0, 0], [60, 120], [200, -30]])), null); // a tick
  const r = rng(7);
  const walk = [[0, 0]];
  for (let i = 0; i < 40; i++) walk.push([walk[i][0] + (r() - 0.5) * 80, walk[i][1] + (r() - 0.5) * 80]);
  assert.equal(recognize(hand(walk, { seed: 7 })), null);
  const zigzag = Array.from({ length: 12 }, (_, i) => [i * 30, i % 2 ? 40 : 0]);
  assert.equal(recognize(hand(zigzag)), null);
});

// ---- arrows ------------------------------------------------------------------------

test('an arrow drawn in one go: shaft, then the head back and forth', () => {
  for (const [deg, seed] of [[0, 1], [33, 2], [-120, 3], [200, 4]]) {
    // shaft to the tip, one barb, back to the tip, the other barb
    const raw = [[0, 0], [300, 0], [255, -25], [300, 0], [255, 25]];
    const s = recognize(hand(turn(raw, deg), { seed, wobble: 1.5 }));
    assert.equal(s?.kind, 'arrow', `${deg}°`);
    const tip = turn([[300, 0]], deg)[0];
    close(s.b[0], tip[0], 8); close(s.b[1], tip[1], 8);
    close(side(s.a, s.b), 300, 10);
    // the head: two barbs as long, either side of the shaft, behind the tip
    const [l, r] = s.head;
    close(side(s.b, l), side(s.b, r), 1e-6);
    const len = side(s.b, l);
    assert.ok(len > 30 && len < 90, `barb ${len}`);
  }
});

test('an arrow whose head is drawn as a triangle, and one barely off level', () => {
  const tri = recognize(hand([[0, 0], [250, 0], [215, -22], [215, 22], [250, 0]], { seed: 5, wobble: 1 }));
  assert.equal(tri?.kind, 'arrow');
  const lvl = recognize(hand([[0, 0], [300, 8], [260, -20], [300, 8], [262, 32]], { seed: 6, wobble: 1 }));
  assert.equal(lvl?.kind, 'arrow');
  close(lvl.a[1], lvl.b[1], 1e-9, 'level');
});

test('a hook, half a head or a head far from the tip is not an arrow', () => {
  assert.equal(recognize(hand([[0, 0], [300, 0], [260, -30]], { wobble: 1 })), null); // one barb
  assert.equal(recognize(hand([[0, 0], [300, 0], [100, -40], [100, 40]], { wobble: 1 })), null);
});

// ---- closed shapes -----------------------------------------------------------------

test('a hand-drawn rectangle becomes a rectangle, level when nearly so', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const corners = turn([[0, 0], [320, 0], [320, 180], [0, 180]], seed % 2 ? 2 : -3, [160, 90]);
    const s = recognize(hand(around(corners, { from: 0.1 * seed }), { seed }));
    assert.equal(s?.kind, 'rect', `seed ${seed}`);
    const [a, b, c, d] = s.corners;
    assert.equal(a[1], b[1]); assert.equal(c[1], d[1]); // level
    assert.equal(a[0], d[0]); assert.equal(b[0], c[0]);
    const xs = s.corners.map((p) => p[0]), ys = s.corners.map((p) => p[1]);
    close(Math.max(...xs) - Math.min(...xs), 320, 12);
    close(Math.max(...ys) - Math.min(...ys), 180, 12);
  }
});

test('a turned rectangle stays turned, and its corners are square', () => {
  for (const [deg, seed] of [[30, 1], [-20, 2], [45, 3], [70, 4]]) {
    const corners = turn([[0, 0], [260, 0], [260, 140], [0, 140]], deg, [130, 70]);
    const s = recognize(hand(around(corners), { seed }));
    assert.equal(s?.kind, 'rect', `${deg}°`);
    const [a, b, c, d] = s.corners;
    const sides = [side(a, b), side(b, c), side(c, d), side(d, a)].sort((x, y) => x - y);
    close(sides[0], 140, 10); close(sides[3], 260, 10);
    close(side(a, c), side(b, d), 1e-6, 'diagonals'); // a rectangle
    // turned as drawn (a rectangle's turn is known up to quarter turns)
    const t = (((angleOf(a, b) - deg) % 90) + 135) % 90 - 45;
    close(t, 0, 4, `${deg}°`);
  }
});

test('a square drawn quickly, with few points, is still a rectangle', () => {
  const s = recognize(hand(around([[0, 0], [100, 0], [100, 100], [0, 100]]), { step: 12, seed: 9 }));
  assert.equal(s?.kind, 'rect');
});

test('a trapezoid or a parallelogram is not made a rectangle', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const trap = recognize(hand(around([[50, 0], [150, 0], [200, 120], [0, 120]]), { seed }));
    assert.notEqual(trap?.kind, 'rect', `trapezoid, seed ${seed}`);
    const lean = recognize(hand(around([[0, 0], [200, 0], [260, 150], [60, 150]]), { seed }));
    assert.notEqual(lean?.kind, 'rect', `parallelogram, seed ${seed}`);
  }
});

test('a hand-drawn circle becomes a circle, an ellipse an ellipse', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const s = recognize(hand(ellipse(500, 300, 120, 115, 0, { from: seed }), { seed, wobble: 3 }));
    assert.equal(s?.kind, 'ellipse', `seed ${seed}`);
    assert.equal(s.rx, s.ry, 'round');
    close(s.cx, 500, 8); close(s.cy, 300, 8); close(s.rx, 118, 8);
  }
  const e = recognize(hand(ellipse(0, 0, 200, 90), { seed: 2 }));
  assert.equal(e?.kind, 'ellipse');
  assert.equal(e.rot, 0);
  close(e.rx, 200, 10); close(e.ry, 90, 10);
  // upright: made level, with its axes swapped
  const u = recognize(hand(ellipse(0, 0, 200, 90, 87), { seed: 3 }));
  assert.equal(u.rot, 0);
  close(u.rx, 90, 10); close(u.ry, 200, 10);
});

test('a turned ellipse stays turned', () => {
  const s = recognize(hand(ellipse(0, 0, 220, 100, 35), { seed: 4 }));
  assert.equal(s?.kind, 'ellipse');
  const rot = ((((s.rot * 180) / Math.PI - 35) % 180) + 270) % 180 - 90;
  close(rot, 0, 4);
  close(Math.max(s.rx, s.ry), 220, 12); close(Math.min(s.rx, s.ry), 100, 12);
});

test('a hand-drawn triangle becomes a triangle with its corners where they were', () => {
  const shapes = [
    [[0, 200], [120, 0], [260, 200]],
    turn([[0, 0], [300, 0], [80, 160]], 25),
    [[0, 0], [0, 240], [180, 240]],
  ];
  shapes.forEach((corners, k) => {
    const s = recognize(hand(around(corners), { seed: k + 1 }));
    assert.equal(s?.kind, 'triangle', `triangle ${k}`);
    for (const c of corners) {
      const near = Math.min(...s.corners.map((q) => side(q, c)));
      assert.ok(near < 14, `corner ${c} is ${near} away`);
    }
  });
});

test('scribbles, figure eights, loops drawn twice and lopsided blobs are not shapes', () => {
  const eight = [];
  for (let i = 0; i <= 120; i++) { const t = (2 * Math.PI * i) / 120; eight.push([150 * Math.sin(t), 80 * Math.sin(2 * t)]); }
  assert.equal(recognize(hand(eight)), null);
  assert.equal(recognize(hand(ellipse(0, 0, 100, 100, 0, { over: 1 }))), null); // twice round
  const r = rng(3);
  for (let k = 0; k < 5; k++) {
    // a closed scribble: a loop whose radius wanders a lot
    const blob = [];
    const f = [r() * 3, r() * 3];
    for (let i = 0; i <= 120; i++) {
      const t = (2 * Math.PI * i) / 120;
      const rad = 100 * (1 + 0.35 * Math.sin(3 * t + f[0]) + 0.25 * Math.sin(5 * t + f[1]));
      blob.push([rad * Math.cos(t), rad * Math.sin(t)]);
    }
    assert.equal(recognize(hand(blob, { seed: k })), null, `blob ${k}`);
  }
  // a star: five corners
  const star = [];
  for (let i = 0; i < 5; i++) star.push([100 * Math.cos((i * 4 * Math.PI) / 5), 100 * Math.sin((i * 4 * Math.PI) / 5)]);
  assert.equal(recognize(hand(around(star))), null);
  // a pentagon, a parallelogram
  const pent = Array.from({ length: 5 }, (_, i) => [100 * Math.cos((i * 2 * Math.PI) / 5), 100 * Math.sin((i * 2 * Math.PI) / 5)]);
  assert.equal(recognize(hand(around(pent))), null);
  assert.equal(recognize(hand(around([[0, 0], [200, 0], [300, 120], [100, 120]]))), null);
  // too little to go by
  assert.equal(recognize([0, 0, 0.5, 1, 1, 0.5]), null);
  assert.equal(recognize([5, 5, 0.5, 5, 5, 0.5, 5, 5, 0.5, 5, 5, 0.5, 5, 5, 0.5]), null);
});

// ---- the strokes they make -----------------------------------------------------------

test('a shape is drawn as an ordinary stroke of even pressure, its corners sharp', () => {
  const rect = { kind: 'rect', corners: [[0, 0], [100, 0], [100, 50], [0, 50]] };
  const pts = shapePoints(rect, 0.5, 10);
  assert.equal(pts.length % 3, 0);
  for (let i = 2; i < pts.length; i += 3) assert.equal(pts[i], 0.5);
  assert.deepEqual(pts.slice(0, 2), [0, 0]);
  assert.deepEqual(pts.slice(-3, -1), [0, 0]); // closed
  // each corner comes twice in a row
  const at = [];
  for (let i = 0; i < pts.length; i += 3) at.push(`${pts[i]},${pts[i + 1]}`);
  for (const c of ['100,0', '100,50', '0,50']) assert.ok(at.some((v, i) => v === c && at[i + 1] === c), c);
  // the drawn path goes through the corners: one run of one width
  const runs = strokeRuns('pen', 2, pts);
  assert.equal(runs.length, 1);
  assert.match(runs[0].d, /Q100 0 100 0/);
  // and the file format takes it as any stroke
  assert.ok(readItem({ kind: 'stroke', id: 'a', tool: 'pen', color: '#000000', size: 2, pts, z: 0 }));
});

test('every shape makes points along its whole outline', () => {
  const step = 5;
  const shapes = [
    { kind: 'line', a: [0, 0], b: [100, 0] },
    { kind: 'arrow', a: [0, 0], b: [100, 0], head: [[80, -10], [80, 10]] },
    { kind: 'triangle', corners: [[0, 0], [100, 0], [50, 80]] },
    { kind: 'ellipse', cx: 0, cy: 0, rx: 100, ry: 40, rot: 0.3 },
  ];
  for (const s of shapes) {
    const pts = shapePoints(s, 0.3, step);
    for (let i = 3; i < pts.length; i += 3) {
      assert.ok(Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]) <= step + 0.02, s.kind);
    }
  }
  const e = shapePoints(shapes[3], 0.3, step);
  assert.deepEqual(e.slice(0, 2), e.slice(-3, -1)); // closed
  // round: every point on the ellipse
  const { rx, ry, rot } = shapes[3];
  for (let i = 0; i < e.length; i += 3) {
    const u = e[i] * Math.cos(rot) + e[i + 1] * Math.sin(rot), v = -e[i] * Math.sin(rot) + e[i + 1] * Math.cos(rot);
    close(Math.hypot(u / rx, v / ry), 1, 0.01);
  }
});

test('a recognised stroke redrawn is recognised as the same shape', () => {
  for (const s of [
    recognize(hand(around([[0, 0], [300, 0], [300, 200], [0, 200]]))),
    recognize(hand(ellipse(0, 0, 150, 80))),
    recognize(hand(around([[0, 200], [120, 0], [260, 200]]))),
  ]) assert.equal(recognize(shapePoints(s, 0.5, 4))?.kind, s.kind);
});

// ---- Shift: straight lines -----------------------------------------------------------

test('Shift draws a straight line in 15° steps, to where the pointer falls on it', () => {
  assert.deepEqual(straightEnd([0, 0], [100, 3]).map(Math.round), [100, 0]);
  const e = straightEnd([10, 10], [110, 60]); // 26.6°: 30°
  close(angleOf([10, 10], e), 30, 1e-9);
  close(side([10, 10], e), Math.hypot(100, 50) * Math.cos((3.4 * Math.PI) / 180), 0.5);
  const up = straightEnd([0, 0], [-2, -100]);
  close(up[0], 0, 1e-9); close(up[1], -100, 1e-9);
  assert.deepEqual(straightEnd([5, 5], [5, 5]), [5, 5]);
});

test('resample spaces points evenly and keeps the ends', () => {
  const p = resample([[0, 0], [10, 0], [10, 30]], 9);
  assert.equal(p.length, 9);
  assert.deepEqual(p[0], [0, 0]);
  close(p[8][0], 10, 1e-9); close(p[8][1], 30, 1e-9);
  for (let i = 1; i < 9; i++) close(side(p[i - 1], p[i]), 5, 1e-9);
});
