import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, makeStroke, makeText, textRoom, makeImage, makeItem, transformItem, translate, plain, covers, angle, newId, changeBounds, drawOrder, MAX_STROKE_SIZE, MAX_TEXT_SIZE } from '../src/board.js';
import { readItem } from '../src/svgfile.js';

const stroke = (x, y, z = 0) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, y, 0.5, x + 10, y, 0.5], z });

test('ids are random and of a safe alphabet', () => {
  const a = newId(), b = newId();
  assert.match(a, /^[a-z0-9]{12}$/);
  assert.notEqual(a, b);
});

test('items are frozen, with a box', () => {
  const s = stroke(0, 0);
  assert.ok(Object.isFrozen(s));
  assert.ok(s.bbox[2] >= 10);
  assert.throws(() => makeStroke({ tool: 'spray', color: '#000000', size: 1, pts: [0, 0, 1] }));
});

test('translate keeps the id and moves the box', () => {
  const s = stroke(0, 0);
  const t = translate(s, 5, -3);
  assert.equal(t.id, s.id);
  assert.deepEqual(t.pts.slice(0, 2), [5, -3]);
  assert.equal(t.bbox[0], s.bbox[0] + 5);
  assert.deepEqual(Object.keys(plain(t)).sort(), ['color', 'id', 'kind', 'pts', 'size', 'tool', 'z']);
});

test('add, query bottom to top, bounds', () => {
  const b = new Board();
  const s1 = stroke(0, 0, 2), s2 = stroke(5, 0, 1), far = stroke(5000, 5000, 3);
  b.commit([], [s1, s2, far]);
  assert.deepEqual(b.query([0, -5, 20, 5]).map((i) => i.id), [s2.id, s1.id]);
  assert.deepEqual(b.all().map((i) => i.z), [1, 2, 3]);
  assert.ok(b.bounds()[2] >= 5010);
  assert.equal(b.bounds([s1.id])[2], s1.bbox[2]);
  assert.equal(new Board().bounds(), null);
  assert.equal(b.nextZ(), 4);
});

test('undo and redo add, delete and move', () => {
  const b = new Board();
  const s = stroke(0, 0);
  b.commit([], [s]);
  b.commit([s.id], [translate(s, 100, 0)]);
  assert.equal(b.get(s.id).pts[0], 100);
  b.undo();
  assert.equal(b.get(s.id).pts[0], 0);
  b.commit([s], []);
  assert.equal(b.size, 0);
  assert.ok(!b.canRedo, 'a new change drops what could be redone');
  b.undo();
  assert.equal(b.size, 1);
  b.undo();
  assert.equal(b.size, 0);
  assert.ok(!b.canUndo);
  assert.equal(b.undo(), false);
  b.redo();
  b.redo();
  assert.equal(b.size, 0);
  assert.equal(b.redo(), false);
});

test('changes in one group are undone as one', () => {
  const b = new Board();
  const [a, c, d] = [stroke(0, 0), stroke(20, 0), stroke(40, 0)];
  b.commit([], [a, c, d]);
  b.commit([a], [], 'g');
  b.commit([c], [], 'g');
  b.commit([d], [], 'other');
  assert.equal(b.size, 0);
  b.undo();
  assert.deepEqual(b.all().map((i) => i.id), [d.id]);
  b.undo();
  assert.equal(b.size, 3);
  b.redo();
  assert.equal(b.size, 1);
});

test('a group that adds and then removes what it added cancels out', () => {
  const b = new Board();
  const s = stroke(0, 0);
  b.commit([], [s], 'g');
  b.commit([s], [], 'g');
  assert.equal(b.undoStack.length, 1);
  assert.deepEqual(b.undoStack[0].before, []);
  assert.deepEqual(b.undoStack[0].after, []);
});

test('listeners hear every change, with what went and what came', () => {
  const b = new Board();
  const seen = [];
  const off = b.onChange((c) => seen.push([c.removed.length, c.added.length]));
  const s = stroke(0, 0);
  b.commit([], [s]);
  b.undo();
  b.redo();
  b.commit(['missing'], []); // nothing to do
  off();
  b.commit([s], []);
  assert.deepEqual(seen, [[0, 1], [1, 0], [0, 1]]);
  assert.deepEqual(changeBounds({ removed: [s], added: [] }), s.bbox);
});

test('history is capped', () => {
  const b = new Board();
  for (let i = 0; i < 520; i++) b.commit([], [stroke(i, 0)]);
  assert.equal(b.undoStack.length, 500);
});

test('text and pictures: boxes from their corner and size', () => {
  const t = makeText({ x: 10, y: 20, text: 'hi $x$', size: 24, color: '#000000', w: 50, h: 30 });
  // with room to spare (textRoom): maths can be drawn wider than it was measured
  assert.deepEqual(t.bbox, [10, 20, 10 + 50 + 2 + 12 + 13, 20 + 30 + 2 + 8]);
  assert.deepEqual(t.bbox, [t.x, t.y, t.x + textRoom(t)[0], t.y + textRoom(t)[1]]);
  const i = makeImage({ x: -5, y: 0, w: 100, h: 50, asset: 'a'.repeat(64) });
  assert.deepEqual(i.bbox, [-5, 0, 95, 50]);
  for (const it of [t, i, makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 1] })]) {
    const back = makeItem(plain(it));
    assert.deepEqual(back, it);
  }
  assert.equal(makeItem({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 1] }).kind, 'stroke', 'records from before kinds are strokes');
  assert.throws(() => makeItem({ kind: 'video' }));
});

test('scaling scales positions, widths, font sizes and picture sizes', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [10, 10, 0.5, 20, 10, 0.5] });
  const s2 = transformItem(s, 2, 5, 0);
  assert.deepEqual(s2.pts, [25, 20, 0.5, 45, 20, 0.5]);
  assert.equal(s2.size, 4);
  assert.equal(s2.id, s.id);
  const t2 = transformItem(makeText({ x: 10, y: 10, text: 'a', size: 20, color: '#000000', w: 10, h: 26 }), 0.5, 0, 0);
  assert.deepEqual([t2.x, t2.y, t2.size, t2.w, t2.h], [5, 5, 10, 5, 13]);
  const i2 = transformItem(makeImage({ x: 0, y: 0, w: 100, h: 50, asset: 'a'.repeat(64) }), 3, 1, 1);
  assert.deepEqual(i2.bbox, [1, 1, 301, 151]);
});

test('drawing order: as stacked, but highlighter under ink and text — not under a picture below it', () => {
  const pen = (z) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 1], z });
  const hl = (z) => makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [0, 0, 1], z });
  const txt = (z) => makeText({ x: 0, y: 0, text: 't', size: 20, color: '#000000', w: 5, h: 5, z });
  const img = (z) => makeImage({ x: 0, y: 0, w: 5, h: 5, asset: 'a'.repeat(64), z });
  const items = [pen(1), txt(2), hl(3), img(4), pen(5), hl(6), hl(7), img(8)];
  assert.deepEqual(drawOrder(items).map((i) => i.z), [3, 1, 2, 4, 6, 7, 5, 8]);
  assert.deepEqual(drawOrder([]), []);
});

test('a tile is drawn in the whole board\'s order, even with the picture that parts them far away', () => {
  const ink = makeStroke({ id: 'ink', tool: 'pen', color: '#e03131', size: 4, pts: [0, 0, 0.5, 100, 0, 0.5], z: 0 });
  const pic = makeImage({ id: 'pic', x: 1000, y: 1000, w: 50, h: 50, asset: 'a'.repeat(64), z: 1 });
  const hl = makeStroke({ id: 'hl', tool: 'highlighter', color: '#ffd43b', size: 20, pts: [50, -20, 0.5, 50, 20, 0.5], z: 2 });
  const b = new Board([ink, pic, hl]);
  assert.deepEqual(drawOrder(b.all()).map((i) => i.id), ['ink', 'pic', 'hl']);
  assert.deepEqual(b.drawQuery([0, -64, 64, 64]).map((i) => i.id), ['ink', 'hl']);
  // without the picture, the highlighter goes under the ink again
  b.commit(['pic'], []);
  assert.deepEqual(b.drawQuery([0, -64, 64, 64]).map((i) => i.id), ['hl', 'ink']);
  // any part of a board is drawn as the whole of it is
  const items = [];
  for (let z = 0; z < 60; z++) {
    const x = (z * 37) % 300, y = (z * 53) % 300;
    if (z % 7 === 3) items.push(makeImage({ x, y, w: 40, h: 30, asset: 'a'.repeat(64), z }));
    else items.push(makeStroke({ tool: z % 3 ? 'pen' : 'highlighter', color: '#000000', size: 4, pts: [x, y, 0.5, x + 20, y + 10, 0.5], z }));
  }
  const big = new Board(items);
  const whole = drawOrder(big.all());
  for (const rect of [[0, 0, 100, 100], [150, 50, 300, 120], [-10, -10, 400, 400]]) {
    const got = big.drawQuery(rect);
    const ids = new Set(got.map((i) => i.id));
    assert.deepEqual(got.map((i) => i.id), whole.filter((i) => ids.has(i.id)).map((i) => i.id));
  }
});

test('turning: text and pictures keep an angle, strokes their points; boxes go round them', () => {
  const pic = makeImage({ x: 0, y: 0, w: 100, h: 50, asset: 'a'.repeat(64) });
  const q = transformItem(pic, 1, 0, 0, 90);
  assert.equal(q.rot, 90);
  assert.deepEqual(q.bbox.map((v) => Math.round(v)), [-50, 0, 0, 100]);
  assert.equal(transformItem(q, 1, 0, 0, 270).rot, 0, 'all the way round is no turn');
  assert.equal(transformItem(pic, 1, 0, 0, -30).rot, 330);
  assert.ok(covers(q, -25, 50) && !covers(q, 25, 25));
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [10, 0, 0.5, 20, 0, 0.7] });
  assert.deepEqual(transformItem(s, 2, 1, 1, 90).pts, [1, 21, 0.5, 1, 41, 0.7]);
  // only a turned item says so in what is kept
  assert.equal('rot' in plain(pic), false);
  assert.equal(plain(q).rot, 90);
  assert.deepEqual(makeItem(plain(q)), q);
  assert.equal(angle(-0.004), 0);
  assert.equal(angle(725), 5);
});

test('undo and redo leave alone what another browser changed or deleted since', () => {
  const b = new Board([makeText({ id: 't', x: 0, y: 0, text: 'mine', size: 24, color: '#000000', w: 40, h: 30, z: 1 })]);
  b.commit([b.get('t')], [transformItem(b.get('t'), 1, 100, 0)]);
  b.applyRemote([], [makeText({ ...b.get('t'), text: 'peer edited this' })]);
  assert.equal(b.undo(), false, 'nothing of it is left to undo');
  assert.equal(b.get('t').text, 'peer edited this');
  assert.equal(b.get('t').x, 100);

  const s = stroke(0, 0, 1), u = stroke(0, 50, 2);
  const c = new Board([s, u]);
  c.commit([s, u], [translate(s, 5, 5), translate(u, 5, 5)]);
  c.applyRemote([s.id], []);
  assert.equal(c.undo(), true);
  assert.ok(!c.has(s.id), 'a deletion is not undone');
  assert.equal(c.get(u.id), u, 'the rest of the step is');
  c.applyRemote([], [translate(u, 0, 30)]);
  assert.equal(c.redo(), false, 'nor is redo once it changed again');
  assert.equal(c.get(u.id).bbox[1], u.bbox[1] + 30);

  // an entry with nothing left is passed over: the one before it is undone
  const d = new Board();
  const a = stroke(0, 0, 1), e = stroke(0, 50, 2);
  d.commit([], [a]);
  d.commit([], [e]);
  d.applyRemote([e.id], []);
  assert.equal(d.undo(), true);
  assert.equal(d.size, 0);
  assert.equal(d.canUndo, false);
});

test('an entry that replaced items by others is not undone in part once a peer changed some', () => {
  const s = stroke(0, 0, 1);
  const s1 = makeStroke({ ...s, id: undefined, pts: s.pts.slice(0, 6) }), s2 = makeStroke({ ...s, id: undefined, pts: s.pts.slice(-6) });
  const b = new Board([s]);
  b.commit([s], [s1, s2]); // the partial eraser cut it in two
  b.applyRemote([], [transformItem(s1, 1, 0, 200)]);
  assert.equal(b.undo(), false);
  assert.ok(!b.has(s.id), 'the whole stroke does not come back beside a piece of it');
  assert.deepEqual(b.all().map((it) => it.id).sort(), [s1.id, s2.id].sort());
});

test('resizing keeps items within what a board file may hold', () => {
  let h = makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 32, pts: [0, 0, 0.5, 10, 0, 0.5], z: 1 });
  let t = makeText({ x: 0, y: 0, text: 'x', size: 5000, color: '#000000', w: 10, h: 10, z: 1 });
  let im = makeImage({ x: 0, y: 0, w: 100, h: 100, asset: 'a'.repeat(64), z: 1 });
  for (let k = 0; k < 4; k++) { h = transformItem(h, 10, 0, 0); t = transformItem(t, 10, 0, 0); im = transformItem(im, 0.05, 0, 0); }
  assert.equal(h.size, MAX_STROKE_SIZE);
  assert.equal(t.size, MAX_TEXT_SIZE);
  assert.ok(im.w > 0 && im.h > 0);
  for (const it of [h, t, im]) assert.ok(readItem(plain(it), 1), `${it.kind} can be read back`);
});
