import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, makeFrame, makeStroke, makeText, makeImage, makeItem, plain, transformItem, drawOrder, MAX_FRAME_SIZE } from '../src/board.js';
import { slides, nextOrder, defaultName, cleanName, reorder, step, slideAfter, contents, labelBox, labelAt, labelShown, cutName, slideCamera, slideIn, inFrame, slideMoved } from '../src/frames.js';
import { readItem, toSVG, fromSVG } from '../src/svgfile.js';
import { Replica, checkItem } from '../src/sync.js';
import { merge3, fingerprint } from '../src/merge.js';
import { itemInLasso } from '../src/geometry.js';
import { Editor } from '../src/editor.js';
import { LOOK, contrast } from '../src/surface.js';
import { toScreen } from '../src/camera.js';

const frame = (x, y, w, h, name, order, z = 1, id = undefined) => makeFrame({ id, x, y, w, h, name, order, z });
const pen = (x, y, w = 10, z = 2) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, y, 0.5, x + w, y, 0.5], z });

function setup(items = []) {
  const ed = new Editor(new Board(items));
  ed.setViewport(1000, 800);
  ed.setCamera({ x: 0, y: 0, zoom: 1 });
  return ed;
}

function drag(ed, pts) {
  let t = 0;
  ed.pointerDown({ x: pts[0][0], y: pts[0][1], pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1, time: t });
  for (const [x, y] of pts.slice(1)) ed.pointerMove({ x, y, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16) });
  const [x, y] = pts[pts.length - 1];
  ed.pointerUp({ x, y, pressure: 0, pointerType: 'mouse', button: 0, buttons: 0, time: t + 16 });
}

test('a frame is an upright box with a name and an order, kept as plain fields', () => {
  const f = frame(10, 20, 300, 200, 'Intro', 3, 5);
  assert.deepEqual(f.bbox, [10, 20, 310, 220]);
  assert.deepEqual(plain(f), { kind: 'frame', id: f.id, x: 10, y: 20, w: 300, h: 200, name: 'Intro', order: 3, z: 5 });
  assert.deepEqual(makeItem(plain(f)), f);
});

test('a frame moves and scales; turned, it stays upright and its middle goes round', () => {
  const f = frame(0, 0, 100, 50, 'A', 1);
  assert.deepEqual(transformItem(f, 1, 5, 7).bbox, [5, 7, 105, 57]);
  assert.deepEqual(transformItem(f, 2, 0, 0).bbox, [0, 0, 200, 100]);
  const t = transformItem(f, 1, 0, 0, 90);
  assert.equal(t.w, 100);
  assert.equal(t.h, 50);
  // the middle (50, 25) turned by 90° about the origin is (−25, 50)
  assert.deepEqual([t.x + t.w / 2, t.y + t.h / 2], [-25, 50]);
  assert.equal(t.name, 'A');
  assert.equal(t.order, 1);
});

test('frames are drawn first, under everything', () => {
  const s = pen(0, 0, 10, 1), f = frame(0, 0, 50, 50, 'A', 1, 2);
  assert.deepEqual(drawOrder([s, f]).map((it) => it.kind), ['frame', 'stroke']);
  const b = new Board([s, f, makeImage({ x: 0, y: 0, w: 5, h: 5, asset: 'a'.repeat(64), z: 3 })]);
  assert.equal(b.drawQuery([0, 0, 100, 100])[0].kind, 'frame');
  assert.deepEqual(b.frames(), [f]);
  b.commit([f], []);
  assert.deepEqual(b.frames(), []);
});

test('the slides are the frames by order, then as stacked, then by id', () => {
  const a = frame(0, 0, 10, 10, 'a', 2, 1, 'a'), b = frame(0, 0, 10, 10, 'b', 1, 9, 'b');
  const c = frame(0, 0, 10, 10, 'c', 2, 1, 'c'), d = frame(0, 0, 10, 10, 'd', 2, 0, 'd');
  assert.deepEqual(slides([a, pen(0, 0), b, c, d]).map((f) => f.name), ['b', 'd', 'a', 'c']);
  assert.equal(nextOrder([a, b]), 3);
  assert.equal(nextOrder([pen(0, 0)]), 1);
});

test('a new frame is "Slide N", N one past how many there are, or the next free one', () => {
  assert.equal(defaultName([]), 'Slide 1');
  assert.equal(defaultName([frame(0, 0, 1, 1, 'Intro', 1)]), 'Slide 2');
  assert.equal(defaultName([frame(0, 0, 1, 1, 'Slide 2', 1)]), 'Slide 3');
  assert.equal(cleanName('  a\nb\t '), 'a b');
  assert.equal(cleanName('x'.repeat(300)).length, 200);
});

test('reordering numbers the slides again and gives only those that changed', () => {
  const fs = [frame(0, 0, 1, 1, 'a', 1, 1, 'a'), frame(0, 0, 1, 1, 'b', 2, 2, 'b'), frame(0, 0, 1, 1, 'c', 3, 3, 'c')];
  const moved = reorder(fs, 'c', 0);
  assert.deepEqual(moved.map((f) => [f.id, f.order]), [['c', 1], ['a', 2], ['b', 3]]);
  const b = new Board(fs);
  b.commit(moved.map((f) => f.id), moved);
  assert.deepEqual(slides(b.all()).map((f) => f.id), ['c', 'a', 'b']);
  assert.deepEqual(reorder(fs, 'a', 0), []);
  assert.deepEqual(reorder(fs, 'nope', 0), []);
  // equal orders (from a merge) are put right too
  const tie = [frame(0, 0, 1, 1, 'a', 1, 1, 'a'), frame(0, 0, 1, 1, 'b', 1, 2, 'b')];
  assert.deepEqual(reorder(tie, 'b', 0).map((f) => [f.id, f.order]), [['a', 2]]);
});

test('stepping through slides stays within them', () => {
  assert.equal(step(0, 3, 'next'), 1);
  assert.equal(step(2, 3, 'next'), 2);
  assert.equal(step(0, 3, 'previous'), 0);
  assert.equal(step(1, 3, 'first'), 0);
  assert.equal(step(0, 3, 'last'), 2);
  assert.equal(step(-1, 3, 'next'), 0);
  assert.equal(step(0, 0, 'next'), -1);
});

test('when the slide shown goes, the show goes to the one in its place, or ends', () => {
  const list = ['a', 'b', 'c'].map((id) => ({ id }));
  assert.equal(slideAfter(list, 'b', 1), 1, 'still there');
  assert.equal(slideAfter(list, 'b', 2), 1, 'moved in the list');
  assert.equal(slideAfter(list, 'x', 1), 1, 'gone: the next, now in its place');
  assert.equal(slideAfter(list, 'x', 3), 2, 'gone as the last: the last');
  assert.equal(slideAfter([], 'x', 0), -1, 'none left');
});

test('what a frame holds is what lies wholly inside it', () => {
  const f = frame(0, 0, 100, 100, 'A', 1);
  const inside = pen(10, 10), across = pen(90, 50, 30), out = pen(200, 200);
  assert.deepEqual(contents(f, [f, inside, across, out]), [inside]);
  assert.ok(inFrame(f, [0, 0, 100, 100]));
});

test('a frame\'s name is above its corner, the same size on the screen at any zoom', () => {
  const f = frame(100, 100, 400, 300, 'Intro', 1);
  const b1 = labelBox(f, 1), b2 = labelBox(f, 2);
  assert.equal(b1[3], 100);
  assert.ok(b1[1] < 100 && b1[1] > 70);
  assert.ok(Math.abs((b1[3] - b1[1]) - 2 * (b2[3] - b2[1])) < 1e-9);
  assert.equal(labelAt([f], 110, 90, 1), f);
  assert.equal(labelAt([f], 110, 150, 1), null);
  // no wider than the frame
  const thin = frame(0, 0, 50, 50, 'a very long name indeed, longer than the frame', 1);
  assert.ok(labelBox(thin, 1)[2] <= 50);
});

test('a long name is cut to the room it has, with few measurements; a tiny frame shows none', () => {
  let calls = 0;
  const width = (s) => { calls++; return [...s].length * 7; };
  assert.equal(cutName('Slide 1', 100, width), 'Slide 1');
  calls = 0;
  const cut = cutName('W'.repeat(2000), 100, width);
  assert.equal(cut, `${'W'.repeat(13)}…`, 'the longest start that fits');
  assert.ok(calls < 20, `${calls} measurements`);
  assert.equal(cutName('WWW', 1, width), 'W…', 'at least a character');
  assert.equal(cutName('ab😀cdef', 4 * 7, (s) => s.length * 7), 'ab…', 'never half of a pair');
  const f = makeFrame({ x: 0, y: 0, w: 100, h: 50, name: 'A', order: 1, z: 1 });
  assert.ok(labelShown(f, 1) && !labelShown(f, 0.1));
  assert.equal(labelAt([f], 1, -5, 1), f);
  assert.equal(labelAt([f], 1, -50, 0.1), null, 'nor caught there');
});

test('a slide is shown as big as it fits, between the controls', () => {
  const f = frame(0, 0, 1600, 900, 'A', 1);
  const c = slideCamera(f, 1000, 800, { top: 60, bottom: 60 });
  const [x0, y0] = toScreen(c, 0, 0), [x1, y1] = toScreen(c, 1600, 900);
  assert.ok(x0 >= 0 && x1 <= 1000 && y0 >= 60 && y1 <= 740);
  assert.ok(Math.abs(x1 - x0 - (1000 - 24)) < 1e-6, 'the width fills the window but the margin');
  // a small slide is zoomed in
  assert.ok(slideCamera(frame(0, 0, 100, 50, 'B', 1), 1000, 800).zoom > 5);
});

test('a slide shown is fitted again once it is moved or resized (an undo, a peer), not for a new name', () => {
  const f = frame(0, 0, 1600, 900, 'A', 1);
  const shown = [f.x, f.y, f.w, f.h];
  assert.equal(slideMoved(shown, f), false);
  assert.equal(slideMoved(shown, frame(0, 0, 1600, 900, 'B', 1)), false);
  assert.equal(slideMoved(shown, transformItem(f, 1, 400, 0)), true);
  assert.equal(slideMoved(shown, frame(0, 0, 800, 900, 'A', 1)), true);
  assert.equal(slideMoved(undefined, f), true);
});

test('the slide a view shows: the one holding its middle, or the one it overlaps most', () => {
  const a = frame(0, 0, 100, 100, 'a', 1), b = frame(200, 0, 100, 100, 'b', 2), big = frame(-1000, -1000, 5000, 5000, 'big', 3);
  assert.equal(slideIn([a, b], [200, 0, 300, 100]), 1);
  assert.equal(slideIn([a, b, big], [0, 0, 100, 100]), 0);
  assert.equal(slideIn([a, b], [50, 0, 190, 100]), 0);
  assert.equal(slideIn([a, b], [1000, 1000, 1100, 1100]), -1);
});

test('a file and a peer take a frame only when it is sound', () => {
  const ok = { kind: 'frame', x: 1, y: 2, w: 3, h: 4, name: 'N', order: 2 };
  assert.equal(readItem(ok, 7).kind, 'frame');
  assert.equal(readItem({ ...ok, order: undefined }, 7).order, 0);
  for (const bad of [{ w: 0 }, { h: -1 }, { w: MAX_FRAME_SIZE * 2 }, { x: Infinity }, { x: '1' }, { name: 5 }, { name: 'x'.repeat(201) }, { order: NaN }, { order: '1' }, { h: undefined }]) {
    assert.equal(readItem({ ...ok, ...bad }, 1), null, JSON.stringify(bad));
  }
  assert.equal(checkItem({ ...ok, z: 3 }, 'abc').id, 'abc');
  const r = new Replica('p');
  const got = r.remote([{ id: 'f1', v: [1, 'q'], item: { ...ok, z: 1 } }]);
  assert.equal(got.added[0].name, 'N');
});

test('frames go through a file and back, drawn as outlines with their names', () => {
  const f = frame(0, 0, 400, 300, 'Intro <&>', 2, 1);
  const s = pen(10, 10, 20, 2);
  const svg = toSVG([f, s], { name: 'b' });
  assert.match(svg, /<rect x="0" y="0" width="400" height="300" rx="8" fill="none" stroke="#9aa5b1"/);
  assert.match(svg, /<text [^>]*>Intro &lt;&amp;&gt;<\/text>/);
  // under the ink
  assert.ok(svg.indexOf('<rect x="0" y="0" width="400"') < svg.indexOf('<path'));
  const back = fromSVG(svg, { keep: true });
  assert.deepEqual(back.items.map(plain), [plain(f), plain(s)]);
  const dark = toSVG([f], { surface: 'blackboard' });
  assert.match(dark, new RegExp(`stroke="${LOOK.blackboard.frame}"`));
});

test('frames read on either surface', () => {
  for (const s of ['paper', 'blackboard']) {
    assert.ok(contrast(LOOK[s].frame, LOOK[s].fill) >= 2.2, `${s}: the outline`);
    assert.ok(contrast(LOOK[s].label, LOOK[s].fill) >= 4.5, `${s}: the name`);
  }
});

test('merging with GitHub sees a frame like any item: a rename here, a move there', () => {
  const f = frame(0, 0, 100, 100, 'A', 1, 1, 'f1');
  const base = fingerprint([f]);
  const here = makeFrame({ ...f, name: 'B' });
  const m = merge3(base, [here], [f]);
  assert.deepEqual(m.items, [here]);
  const there = transformItem(f, 1, 10, 0);
  assert.deepEqual(merge3(base, [f], [there]).items, [there]);
});

test('the lasso takes a frame only when it goes round it wholly', () => {
  const f = frame(0, 0, 100, 100, 'A', 1);
  assert.ok(itemInLasso(f, [-10, -10, 110, -10, 110, 110, -10, 110]));
  assert.ok(!itemInLasso(f, [10, 10, 90, 10, 90, 90, 10, 90]));
  assert.ok(!itemInLasso(f, [-10, -10, 60, -10, 60, 110, -10, 110]));
});

test('the frame tool draws a frame, named and ordered next, and selects it; a click makes none', () => {
  const ed = setup([frame(0, 0, 10, 10, 'Slide 1', 1, 1)]);
  ed.setTool('frame');
  drag(ed, [[300, 300], [310, 310]].concat([[600, 500]]));
  const f = ed.board.frames().at(-1);
  assert.deepEqual([f.x, f.y, f.w, f.h, f.name, f.order], [300, 300, 300, 200, 'Slide 2', 2]);
  assert.deepEqual([...ed.selection], [f.id]);
  const n = ed.board.size;
  drag(ed, [[700, 700], [702, 701]]);
  assert.equal(ed.board.size, n);
  ed.undo();
  assert.equal(ed.board.frames().length, 1);
});

test('dragging a frame by its name moves it with what is wholly inside it, as one step', () => {
  const f = frame(100, 100, 300, 200, 'A', 1, 1);
  const inside = pen(150, 150, 20, 2), across = pen(380, 150, 50, 3), outside = pen(600, 600, 10, 4);
  const ed = setup([f, inside, across, outside]);
  ed.setTool('lasso');
  drag(ed, [[110, 90], [130, 110], [160, 140]]);
  assert.deepEqual(ed.board.get(f.id).bbox, [150, 150, 450, 350]);
  assert.deepEqual(ed.board.get(inside.id).pts.slice(0, 2), [200, 200]);
  assert.deepEqual(ed.board.get(across.id), across);
  assert.deepEqual(ed.board.get(outside.id), outside);
  // the frame alone stays selected
  assert.deepEqual([...ed.selection], [f.id]);
  ed.undo();
  assert.deepEqual(ed.board.get(f.id), f);
  assert.deepEqual(ed.board.get(inside.id), inside);
});

test('a click on a frame\'s name selects it and asks for a new name', () => {
  const f = frame(100, 100, 300, 200, 'A', 1, 1);
  for (const tool of ['lasso', 'frame']) {
    const ed = setup([f]);
    ed.setTool(tool);
    let asked = null;
    ed.on((kind, data) => { if (kind === 'rename') asked = data.item; });
    drag(ed, [[110, 90]]);
    assert.equal(asked?.id, f.id, tool);
    assert.deepEqual([...ed.selection], [f.id]);
    ed.renameFrame(f.id, '  Intro\n');
    assert.equal(ed.board.get(f.id).name, 'Intro');
    ed.undo();
    assert.equal(ed.board.get(f.id).name, 'A');
  }
});

test('a selected frame\'s handle resizes it alone, and it has no turning handle', () => {
  const f = frame(100, 100, 300, 200, 'A', 1, 1);
  const inside = pen(150, 150, 20, 2);
  const ed = setup([f, inside]);
  ed.setTool('frame');
  ed.setSelection([f.id]);
  const live = ed.live();
  assert.ok(live.handle);
  assert.equal(live.turnHandle, null);
  const [hx, hy] = live.handle;
  drag(ed, [[hx, hy], [hx + 50, hy + 20], [hx + 100, hy + 40]]);
  assert.deepEqual(ed.board.get(f.id).bbox, [100, 100, 500, 340]);
  assert.deepEqual(ed.board.get(inside.id), inside);
  ed.setTool('lasso');
  assert.equal(ed.live().turnHandle, null);
});

test('inside a selected frame the lasso takes what is on it; the eraser leaves frames alone', () => {
  const f = frame(0, 0, 500, 500, 'A', 1, 1);
  const s = pen(100, 100, 20, 2);
  const ed = setup([f, s]);
  ed.setTool('lasso');
  ed.setSelection([f.id]);
  drag(ed, [[50, 50], [200, 50], [200, 200], [50, 200], [50, 60]]);
  assert.deepEqual([...ed.selection], [s.id]);
  ed.setTool('eraser');
  drag(ed, [[0, 250], [500, 250], [250, 0], [250, 500]]);
  assert.ok(ed.board.has(f.id));
  // nor is a frame grabbed like a text box
  assert.equal(ed.movableAt(250, 250), null);
});

test('pasted and duplicated frames come last among the slides', () => {
  const f = frame(0, 0, 100, 100, 'A', 1, 1), g = frame(200, 0, 100, 100, 'B', 2, 2);
  const ed = setup([f, g]);
  ed.setTool('lasso');
  ed.setSelection([f.id]);
  ed.duplicate();
  const list = slides(ed.board.all());
  assert.deepEqual(list.map((it) => it.name), ['A', 'B', 'A']);
  assert.equal(list[2].order, 3);
  ed.moveSlide(list[2].id, 0);
  assert.deepEqual(slides(ed.board.all()).map((it) => it.order), [1, 2, 3]);
  assert.equal(slides(ed.board.all())[0].id, list[2].id);
  ed.undo();
  assert.equal(slides(ed.board.all())[2].id, list[2].id);
});

test('text boxes are still grabbed inside a frame', () => {
  const f = frame(0, 0, 500, 500, 'A', 1, 1);
  const t = makeText({ x: 100, y: 100, text: 'hi', size: 20, color: '#000000', w: 40, h: 26, z: 2 });
  const ed = setup([f, t]);
  assert.equal(ed.movableAt(110, 110)?.id, t.id);
});

test('with the lasso, a picture or text box over a frame\'s name is taken, not the frame', () => {
  const f = frame(100, 100, 300, 200, 'A', 1, 1);
  const pic = makeImage({ x: 80, y: 40, w: 200, h: 120, asset: 'a'.repeat(64), z: 2 });
  const ed = setup([f, pic]);
  ed.setTool('lasso');
  let asked = null;
  ed.on((kind, data) => { if (kind === 'rename') asked = data.item; });
  assert.ok(ed.frameLabelAt(110, 90), 'the name is under the picture');
  assert.equal(ed.lassoTarget(110, 90)?.item?.id, pic.id);
  drag(ed, [[110, 90]]);
  assert.equal(asked, null);
  assert.deepEqual([...ed.selection], [pic.id]);
  ed.clearSelection();
  drag(ed, [[110, 90], [150, 90], [200, 90]]);
  assert.equal(ed.board.get(pic.id).x, 170);
  assert.deepEqual(ed.board.get(f.id), f);
});

test('with the lasso, a press in the selection\'s box over a frame\'s name moves the selection', () => {
  const f = frame(100, 100, 300, 200, 'A', 1, 1);
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [105, 40, 0.5, 200, 200, 0.5], z: 2 });
  const ed = setup([f, s]);
  ed.setTool('lasso');
  ed.setSelection([s.id]);
  assert.ok(ed.frameLabelAt(110, 90));
  assert.deepEqual(ed.lassoTarget(110, 90), { selection: true });
  drag(ed, [[110, 90], [140, 90], [160, 90]]);
  assert.deepEqual(ed.board.get(s.id).pts.slice(0, 2), [155, 40]);
  assert.deepEqual(ed.board.get(f.id), f);
  assert.deepEqual([...ed.selection], [s.id]);
  // a selected frame alone is still moved and renamed by its name
  ed.setSelection([f.id]);
  assert.equal(ed.lassoTarget(110, 90)?.frame?.id, f.id);
});
