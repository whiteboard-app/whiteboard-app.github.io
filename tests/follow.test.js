import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readView, viewField, Presenters } from '../src/follow.js';
import { fit, viewRect } from '../src/camera.js';

test('a presenter\'s view is checked: four finite numbers, a sane size, a sane age', () => {
  assert.deepEqual(readView({ r: [0, 0, 800, 600], age: 1500 }), { rect: [0, 0, 800, 600], age: 1500, id: null });
  assert.deepEqual(readView({ r: [-10, -20, 10, 20] }), { rect: [-10, -20, 10, 20], age: 0, id: null }, 'no age: just started');
  assert.equal(readView({ r: [-10, -20, 10, 20], age: -5 }).age, 0);
  assert.equal(readView({ r: [-10, -20, 10, 20], age: 1e300 }).age, 7 * 24 * 3600 * 1000);
  assert.equal(readView({ r: [-10, -20, 10, 20], age: 'old' }).age, 0);
  for (const bad of [
    null, undefined, 7, 'view', [], {}, { r: null }, { r: [0, 0, 10] }, { r: [0, 0, 10, 10, 5] },
    { r: [0, 0, '10', 10] }, { r: [0, 0, NaN, 10] }, { r: [0, 0, Infinity, 10] },
    { r: [10, 0, 0, 10] }, { r: [0, 0, 10, 0] }, { r: [0, 0, 1e-6, 1e-6] },
    { r: [0, 0, 1e8, 10] }, { r: [2e9, 0, 2e9 + 10, 10] },
  ]) assert.equal(readView(bad), null, JSON.stringify(bad));
});

test('the field sent: the view rounded, the age in whole milliseconds; it reads back', () => {
  const f = viewField([0.123456, -5.5551, 800.001, 600], 1000, 3500.4);
  assert.deepEqual(f, { r: [0.12, -5.56, 800, 600], age: 2500 });
  assert.deepEqual(readView(JSON.parse(JSON.stringify(f))), { rect: f.r, age: 2500, id: null });
  assert.equal(viewField([0, 0, 1, 1], 10, 5).age, 0, 'never negative');
});

test('the presenter is the last to start; a start is counted from the age, once', () => {
  const p = new Presenters();
  assert.equal(p.current(), null);
  p.seen('a', { r: [0, 0, 100, 100], age: 5000 }, 10000); // started at 5000
  p.seen('b', { r: [0, 0, 50, 50], age: 1000 }, 10000); // started at 9000
  assert.equal(p.current().peer, 'b');
  // b goes on: its start stays, its view moves
  p.seen('b', { r: [10, 10, 60, 60], age: 99999 }, 20000);
  assert.equal(p.current().start, 9000);
  assert.deepEqual(p.current().rect, [10, 10, 60, 60]);
  // this browser starts later than both
  assert.equal(p.current({ peer: 'me', start: 12000 }).peer, 'me');
  assert.equal(p.current({ peer: 'me', start: 8000 }).peer, 'b');
  // b stops presenting (awareness without a view), then a is the one
  p.seen('b', { c: [1, 2] }, 21000);
  assert.equal(p.current().peer, 'a');
  // nonsense is no view
  p.seen('a', { r: [0, 0, Infinity, 1] }, 22000);
  assert.equal(p.current(), null);
});

test('ties go the same way everywhere; those who leave are forgotten', () => {
  const p = new Presenters();
  p.seen('x', { r: [0, 0, 1, 1], age: 0 }, 100);
  p.seen('y', { r: [0, 0, 1, 1], age: 0 }, 100);
  assert.equal(p.current().peer, 'y');
  assert.equal(p.current({ peer: 'z', start: 100 }).peer, 'z');
  p.keepOnly(new Map([['x', {}]]));
  assert.equal(p.current().peer, 'x');
  p.drop('x');
  assert.equal(p.current(), null);
});

test('a follower sees the presenter\'s view whole, whatever its window', () => {
  const shown = viewRect({ x: 100, y: 50, zoom: 2 }, 1600, 900); // 800 × 450 world units
  for (const [w, h] of [[1600, 900], [800, 1000], [3000, 900], [400, 300]]) {
    const r = viewRect(fit(shown, w, h, 0, Infinity), w, h);
    assert.ok(r[0] <= shown[0] + 1e-6 && r[1] <= shown[1] + 1e-6 && r[2] >= shown[2] - 1e-6 && r[3] >= shown[3] - 1e-6, `${w}×${h}`);
    // and no more than needed: one side fits exactly
    assert.ok(Math.abs((r[2] - r[0]) - 800) < 1e-6 || Math.abs((r[3] - r[1]) - 450) < 1e-6, `${w}×${h}`);
  }
  assert.equal(fit(shown, 1600, 900, 0, Infinity).zoom, 2, 'the same window: the same zoom, more than 100 %');
  assert.equal(fit(shown, 1600, 900).zoom, 1, 'fit is still at most 100 % by default');
});

test('two who start about together: the same one presents on both sides, whatever the latency', () => {
  const rect = [0, 0, 100, 100];
  // A starts at 0, B at 30 (in a common time); messages take 80 ms
  const atA = new Presenters(), atB = new Presenters();
  atB.seen('A', viewField(rect, 0, 0), 80);
  atA.seen('B', viewField(rect, 30, 30), 110);
  const winA = atA.current({ peer: 'A', start: 0 }).peer, winB = atB.current({ peer: 'B', start: 30 }).peer;
  assert.equal(winA, winB);
  assert.equal(winA, 'B', 'the greater id');
  // well apart, the later one still wins
  const p = new Presenters();
  p.seen('B', viewField(rect, 0, 0), 0);
  assert.equal(p.current({ peer: 'A', start: 2000 }).peer, 'A');
});

test('a presentation keeps its id, and a new id is a new presentation', () => {
  const rect = [0, 0, 100, 100];
  const f = new Presenters();
  assert.equal(readView(viewField(rect, 0, 10, 'abc')).id, 'abc');
  assert.equal(readView({ r: rect, id: '<b>' }).id, null);
  assert.equal(readView({ r: rect, id: 7 }).id, null);
  f.seen('P', viewField(rect, 0, 5000, 'pres1'), 5040.3);
  const first = f.current();
  f.keepOnly(new Set()); // not heard from for a while
  f.seen('P', viewField(rect, 0, 60000, 'pres1'), 60071.9);
  assert.equal(f.current().id, first.id, 'the same presentation, though its start is counted anew');
  f.seen('P', viewField(rect, 70000, 70000, 'pres2'), 70050);
  assert.equal(f.current().start, 70050, 'a new one starts anew');
});
