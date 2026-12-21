import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pixelSize,
  widthAt, quantize, fmt, strokeRuns, strokeBBox, distToSegment, strokeHitsCircle,
  strokeHitsSweep, pointInPolygon, strokeInLasso, intersects, union, pointsBBox,
} from '../src/geometry.js';
import { makeStroke } from '../src/board.js';

test('a pen widens with pressure, a highlighter does not', () => {
  assert.equal(widthAt('pen', 2, 0.5), 2);
  assert.ok(widthAt('pen', 2, 1) > widthAt('pen', 2, 0.1));
  assert.equal(widthAt('pen', 2, 7), widthAt('pen', 2, 1)); // clamped
  assert.equal(widthAt('highlighter', 18, 0.1), 18);
  assert.equal(widthAt('highlighter', 18, 1), 18);
});

test('widths are rounded to steps of 8 %', () => {
  assert.equal(quantize(2), quantize(2.03));
  assert.ok(Math.abs(quantize(2) - 2) / 2 < 0.05);
  assert.notEqual(quantize(2), quantize(2.4));
});

test('numbers in path data have two decimals and no -0', () => {
  assert.equal(fmt(1.23456), '1.23');
  assert.equal(fmt(-0.001), '0');
  assert.equal(fmt(10), '10');
});

test('one point is a dot', () => {
  const runs = strokeRuns('pen', 2, [5, 5, 0.5]);
  assert.equal(runs.length, 1);
  assert.match(runs[0].d, /^M5 5L5\.01 5$/);
});

test('a stroke of even pressure is one run: a line, quadratic pieces through midpoints, a line', () => {
  const runs = strokeRuns('pen', 2, [0, 0, 0.5, 10, 0, 0.5, 20, 10, 0.5, 30, 10, 0.5]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].d, 'M0 0L5 0Q10 0 15 5Q20 10 25 10L30 10');
});

test('changing pressure cuts the stroke into runs that join end to start', () => {
  const pts = [];
  for (let i = 0; i < 20; i++) pts.push(i * 5, 0, i / 19);
  const runs = strokeRuns('pen', 2, pts);
  assert.ok(runs.length > 1);
  for (let k = 1; k < runs.length; k++) {
    const end = runs[k - 1].d.match(/([-\d.]+) ([-\d.]+)$/).slice(1).join(' ');
    const start = runs[k].d.match(/^M([-\d.]+) ([-\d.]+)/).slice(1).join(' ');
    assert.equal(start, end);
    assert.notEqual(runs[k].w, runs[k - 1].w);
  }
  assert.ok(runs[runs.length - 1].w > runs[0].w);
});

test('a highlighter is one run whatever the pressure', () => {
  const runs = strokeRuns('highlighter', 18, [0, 0, 0.1, 10, 0, 0.9, 20, 0, 0.3]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].w, quantize(18));
});

test('the box covers the ink', () => {
  const b = strokeBBox('pen', 4, [0, 0, 0.5, 100, 50, 0.5]);
  assert.ok(b[0] <= -2 && b[1] <= -2 && b[2] >= 102 && b[3] >= 52);
  assert.deepEqual(strokeBBox('pen', 2, []), [0, 0, 0, 0]);
});

test('boxes', () => {
  assert.ok(intersects([0, 0, 10, 10], [10, 10, 20, 20]));
  assert.ok(!intersects([0, 0, 10, 10], [11, 0, 20, 10]));
  assert.deepEqual(union(null, [1, 2, 3, 4]), [1, 2, 3, 4]);
  assert.deepEqual(union([0, 0, 1, 1], [-1, 2, 3, 4]), [-1, 0, 3, 4]);
  assert.deepEqual(pointsBBox([1, 5, -2, 3]), [-2, 3, 1, 5]);
  assert.equal(pointsBBox([]), null);
});

test('distance to a segment', () => {
  assert.equal(distToSegment(5, 3, 0, 0, 10, 0), 3);
  assert.equal(distToSegment(-4, 3, 0, 0, 10, 0), 5);
  assert.equal(distToSegment(3, 4, 0, 0, 0, 0), 5);
});

test('the eraser hits a stroke within its radius plus half the ink', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 0, 0.5] });
  assert.ok(strokeHitsCircle(s, 50, 5, 4.5));
  assert.ok(!strokeHitsCircle(s, 50, 10, 4.5));
  assert.ok(!strokeHitsCircle(s, 500, 0, 4.5));
  const dot = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5] });
  assert.ok(strokeHitsCircle(dot, 3, 0, 2.5));
});

test('a fast eraser does not jump over a stroke', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [50, -100, 0.5, 50, 100, 0.5] });
  assert.ok(strokeHitsSweep(s, 0, 0, 100, 0, 3));
  assert.ok(!strokeHitsSweep(s, 0, 0, 40, 0, 3));
});

test('point in polygon', () => {
  const sq = [0, 0, 10, 0, 10, 10, 0, 10];
  assert.ok(pointInPolygon(5, 5, sq));
  assert.ok(!pointInPolygon(15, 5, sq));
});

test('the lasso takes a stroke when at least half of it is inside', () => {
  const sq = [0, 0, 100, 0, 100, 100, 0, 100];
  const inside = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [10, 10, 0.5, 50, 50, 0.5, 90, 10, 0.5] });
  const half = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [50, 50, 0.5, 150, 50, 0.5] });
  const out = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [150, 50, 0.5, 200, 50, 0.5, 90, 50, 0.5] });
  assert.ok(strokeInLasso(inside, sq));
  assert.ok(strokeInLasso(half, sq));
  assert.ok(!strokeInLasso(out, sq));
});

test('far out, a stroke is drawn as a plain polyline with fewer points', async () => {
  const { simplePath } = await import('../src/geometry.js');
  const pts = [];
  for (let i = 0; i <= 100; i++) pts.push(i, 0, 0.5);
  const d = simplePath(pts, 10);
  assert.equal(d.match(/L/g).length, 10);
  assert.match(d, /^M0 0/);
  assert.match(d, /L100 0$/);
  assert.equal(simplePath([5, 5, 0.5], 10), 'M5 5L5.01 5');
  assert.equal(simplePath([], 1), '');
});

test('the partial eraser: untouched, cut, taken whole', async () => {
  const { eraseStroke, segmentDistance, itemInLasso } = await import('../src/geometry.js');
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 0, 0.5] });
  assert.equal(eraseStroke(s, 50, 50, 60, 50, 5), null);
  const pieces = eraseStroke(s, 30, -10, 30, 10, 5);
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0][pieces[0].length - 3] <= 30 - 5);
  assert.ok(pieces[1][0] >= 30 + 5);
  assert.deepEqual(eraseStroke(s, -10, 0, 110, 0, 5), []);
  assert.deepEqual(eraseStroke(s, 0, 0, 0, 0, 3).length, 1, 'erasing its end leaves the rest');
  assert.equal(segmentDistance(0, 0, 10, 10, 0, 10, 10, 0), 0);
  assert.equal(segmentDistance(0, 0, 10, 0, 0, 5, 10, 5), 5);
  const sq = [0, 0, 10, 0, 10, 10, 0, 10];
  assert.ok(itemInLasso({ kind: 'text', bbox: [2, 2, 8, 8] }, sq));
  assert.ok(!itemInLasso({ kind: 'image', bbox: [8, 8, 30, 30] }, sq));
});

test('the partial eraser adds points only near where it passes, and never more than a stroke may have', async () => {
  const { eraseStroke, nearPart, MAX_STROKE_POINTS } = await import('../src/geometry.js');
  assert.deepEqual(nearPart(0, 0, 100, 0, 50, -10, 50, 10, 5), [0.45, 0.55]);
  assert.deepEqual(nearPart(0, 0, 100, 0, 200, 0, 300, 0, 50), null);
  assert.deepEqual(nearPart(0, 0, 100, 0, 30, 3, 30, 3, 5).map((t) => Math.round(t * 1e9) / 1e9), [0.26, 0.34], 'an eraser that did not move: a disc');
  // long segments, each crossing the eraser: a zigzag 8000 wide
  const n = 1000, pts = [];
  for (let i = 0; i < n; i++) pts.push(i % 2 ? 8000 : 0, i * 0.01, 0.5);
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2.5, pts });
  const pieces = eraseStroke(s, 4000, -10, 4000, n * 0.01 + 10, 12);
  assert.equal(pieces.length, n, 'cut on every segment');
  assert.ok(pieces.reduce((a, p) => a + p.length / 3, 0) < 10 * n, 'a few points a segment, not thousands');
  for (const p of pieces.slice(1, -1)) assert.ok(Math.abs(p[0] - 4000) < 20 && Math.abs(p[p.length - 3] - 4000) < 20, 'cut at the eraser');
  // as many points as a stroke may have, every segment crossed: no more points than that come
  const many = [];
  for (let i = 0; i < MAX_STROKE_POINTS; i++) many.push(i % 2 ? 100 : 0, i * 0.001, 0.5);
  const left = eraseStroke(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: many }), 50, -10, 50, 110, 3);
  assert.ok(left.reduce((a, p) => a + p.length / 3, 0) <= 2 * MAX_STROKE_POINTS);
  // as many points as a stroke may have, cut near its end: what is left is too long for one stroke, so two
  const line = [];
  for (let i = 0; i < MAX_STROKE_POINTS; i++) line.push(i, 0, 0.5);
  line[line.length - 3] += 1000;
  const end = line[line.length - 3];
  const two = eraseStroke(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: line }), end - 500, -10, end - 500, 10, 3);
  assert.ok(two.every((p) => p.length / 3 <= MAX_STROKE_POINTS), String(two.map((p) => p.length / 3)));
  assert.equal(two.length, 3, 'two before the cut, one after');
  assert.deepEqual(two[1].slice(0, 3), two[0].slice(-3), 'the second goes on from where the first ends');
});

test('a picture of a big board is made small enough for any browser (iOS: 4096 × 4096 pixels)', () => {
  const MAX = 4096 * 4096;
  for (const [w, h, s] of [[4064, 3064, 2], [1464, 1464, 3], [2100, 2100, 2], [100000, 50, 2], [3, 3, 2]]) {
    const [W, H] = pixelSize(w, h, s, MAX, 16384);
    assert.ok(W * H <= MAX && W <= 16384 && H <= 16384, `${w}×${h}: ${W}×${H}`);
    assert.ok(Math.abs(W / H - w / h) / (w / h) < 0.05 || W === 16384 || H < 5, `${w}×${h}: ${W}×${H}`);
  }
  // a small board keeps its scale
  assert.deepEqual(pixelSize(1000, 800, 3, MAX, 16384), [3000, 2400]);
  assert.deepEqual(pixelSize(1464, 1464, 3, MAX, 16384), [4096, 4096]);
});
