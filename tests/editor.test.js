import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Editor, followEdit, LASER_POINTS } from '../src/editor.js';
import { Board, makeStroke, makeText, makeImage, makeFrame, makeItem, drawOrder, plain, MAX_STROKE_SIZE, MAX_TEXT } from '../src/board.js';
import { readItem } from '../src/svgfile.js';
import { toScreen } from '../src/camera.js';

function setup(items = []) {
  const ed = new Editor(new Board(items));
  ed.setViewport(1000, 800);
  ed.setCamera({ x: 0, y: 0, zoom: 1 });
  return ed;
}

/** drag the pointer through screen points */
function drag(ed, pts, extra = {}) {
  let t = 0;
  ed.pointerDown({ x: pts[0][0], y: pts[0][1], pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1, time: t, ...extra });
  for (const [x, y] of pts.slice(1)) ed.pointerMove({ x, y, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16), ...extra });
  const [x, y] = pts[pts.length - 1];
  ed.pointerUp({ x, y, pressure: 0, pointerType: 'mouse', button: 0, buttons: 0, time: t + 16, ...extra });
}

const line = (x0, y0, x1, y1, n = 20) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
const pen = (x, y, w = 10) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, y, 0.5, x + w, y, 0.5], z: 1 });

test('drawing with the pen makes one stroke, in world coordinates, ending where the pointer ended', () => {
  const ed = setup();
  ed.setCamera({ x: 100, y: 50, zoom: 2 });
  drag(ed, line(0, 0, 200, 100));
  const [s] = ed.board.all();
  assert.equal(ed.board.size, 1);
  assert.equal(s.tool, 'pen');
  assert.deepEqual(s.pts.slice(0, 2), [100, 50]);
  assert.deepEqual(s.pts.slice(-3, -1), [200, 100]);
  assert.ok(ed.board.canUndo);
});

test('a click makes a dot', () => {
  const ed = setup();
  drag(ed, [[10, 10]]);
  assert.equal(ed.board.all()[0].pts.length, 3);
});

test('points closer than a pixel are dropped', () => {
  const ed = setup();
  drag(ed, line(0, 0, 5, 0, 50));
  assert.ok(ed.board.all()[0].pts.length / 3 <= 8);
});

test('a pen\'s pressure is kept; a mouse\'s is made up and stays moderate', () => {
  const ed = setup();
  let t = 0;
  ed.pointerDown({ x: 0, y: 0, pressure: 0.9, pointerType: 'pen', button: 0, buttons: 1, time: 0 });
  for (let i = 1; i < 20; i++) ed.pointerMove({ x: i * 5, y: 0, pressure: 0.9, pointerType: 'pen', buttons: 1, time: (t += 8) });
  ed.pointerUp({ x: 100, y: 0, pressure: 0.9, pointerType: 'pen', button: 0, time: t + 8 });
  const p = ed.board.all()[0].pts;
  assert.ok(p[p.length - 1] > 0.8);
  ed.setTool('highlighter');
  ed.setTool('pen');
  drag(ed, line(0, 50, 400, 50, 10)); // fast
  const q = ed.board.all()[1].pts;
  for (let i = 2; i < q.length; i += 3) assert.ok(q[i] >= 0.3 && q[i] <= 0.62);
});

test('the highlighter uses its own colour and width', () => {
  const ed = setup();
  ed.setTool('highlighter');
  ed.setStyle('highlighter', { color: '#8ce99a' });
  drag(ed, line(0, 0, 100, 0));
  const s = ed.board.all()[0];
  assert.equal(s.tool, 'highlighter');
  assert.equal(s.color, '#8ce99a');
  assert.equal(s.size, ed.styles.highlighter.size);
});

test('the eraser takes the strokes it touches, undone as one step', () => {
  const ed = setup([pen(0, 0), pen(0, 100), pen(0, 500)]);
  ed.setTool('eraser');
  drag(ed, line(5, -20, 5, 120));
  assert.deepEqual(ed.board.all().map((s) => s.pts[1]), [500]);
  ed.undo();
  assert.equal(ed.board.size, 3);
});

test('a pen\'s eraser end erases whatever the tool', () => {
  const ed = setup([pen(0, 0)]);
  drag(ed, line(5, -20, 5, 20), { pointerType: 'pen', button: 5, buttons: 32 });
  assert.equal(ed.board.size, 0);
});

test('the lasso selects, a drag inside moves, undo moves back', () => {
  const a = pen(10, 10), b = pen(300, 300);
  const ed = setup([a, b]);
  ed.setTool('lasso');
  drag(ed, [[0, 0], [50, 0], [50, 50], [0, 50], [0, 0]]);
  assert.deepEqual([...ed.selection], [a.id]);
  drag(ed, line(15, 10, 115, 60));
  assert.deepEqual(ed.board.get(a.id).pts.slice(0, 2), [110, 60]);
  assert.deepEqual(ed.board.get(b.id).pts.slice(0, 2), [300, 300]);
  assert.deepEqual([...ed.selection], [a.id], 'still selected after the move');
  assert.equal(ed.hidden.size, 0);
  ed.undo();
  assert.deepEqual(ed.board.get(a.id).pts.slice(0, 2), [10, 10]);
});

test('during a move the selection is hidden from the board and drawn live', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.setTool('lasso');
  ed.setSelection([a.id]);
  const boxes = [];
  ed.on((k, d) => { if (k === 'hidden') boxes.push(d); });
  ed.pointerDown({ x: 15, y: 10, button: 0 });
  ed.pointerMove({ x: 45, y: 10 });
  assert.ok(ed.hidden.has(a.id));
  const live = ed.live();
  assert.deepEqual([live.moving.f, live.moving.tx, live.moving.ty], [1, 30, 0]);
  assert.equal(live.selection[0], a.bbox[0] + 30);
  ed.pointerUp({ x: 45, y: 10 });
  assert.equal(boxes.length, 2);
});

test('a lasso around nothing clears the selection; a click outside it too', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.setTool('lasso');
  ed.setSelection([a.id]);
  drag(ed, [[500, 500], [600, 500], [600, 600]]);
  assert.equal(ed.selection.size, 0);
});

test('delete, copy and paste, cut, duplicate, select all, recolour', () => {
  const a = pen(10, 10), b = pen(10, 40);
  const ed = setup([a, b]);
  ed.selectAll();
  assert.equal(ed.tool, 'lasso');
  assert.equal(ed.selection.size, 2);
  ed.recolorSelection('#c62f2f');
  assert.ok(ed.board.all().every((s) => s.color === '#c62f2f'));
  ed.copy();
  ed.paste();
  assert.equal(ed.board.size, 4);
  assert.equal(ed.selection.size, 2, 'the copies are selected');
  assert.ok(![...ed.selection].includes(a.id));
  ed.duplicate();
  assert.equal(ed.board.size, 6);
  ed.deleteSelection();
  assert.equal(ed.board.size, 4);
  ed.setSelection([a.id]);
  ed.cut();
  assert.equal(ed.board.size, 3);
  ed.paste();
  const back = ed.board.get([...ed.selection][0]);
  assert.deepEqual(back.pts.slice(0, 2), [10, 10], 'a cut pastes back in place');
});

test('the selected items, bottom to top, for a picture of the selection', () => {
  const a = pen(10, 10), b = { ...pen(10, 40), z: 5 }, c = { ...pen(10, 80), z: 3 };
  const ed = setup([a, b, c].map(Object.freeze));
  assert.deepEqual(ed.selectedItems(), []);
  ed.setSelection([b.id, c.id]);
  assert.deepEqual(ed.selectedItems().map((it) => it.id), [c.id, b.id]);
  ed.deleteSelection();
  assert.deepEqual(ed.selectedItems(), [], 'nothing once it is gone');
});

test('undo takes away what was selected from the selection', () => {
  const ed = setup();
  drag(ed, line(0, 0, 50, 0));
  ed.selectAll();
  ed.undo();
  assert.equal(ed.selection.size, 0);
});

test('switching to a drawing tool drops the selection', () => {
  const a = pen(10, 10);
  const ed = setup([a]);
  ed.selectAll();
  ed.setTool('pen');
  assert.equal(ed.selection.size, 0);
});

test('panning: the hand, the middle button, Space', () => {
  const ed = setup();
  ed.setTool('pan');
  drag(ed, [[100, 100], [150, 130]]);
  assert.deepEqual([ed.camera.x, ed.camera.y], [-50, -30]);
  ed.setTool('pen');
  drag(ed, [[100, 100], [100, 200]], { button: 1 });
  assert.equal(ed.camera.y, -130);
  ed.spacePan = true;
  drag(ed, [[0, 0], [10, 0]]);
  assert.equal(ed.camera.x, -60);
  assert.equal(ed.board.size, 0, 'nothing drawn while panning');
});

test('the wheel pans; with Ctrl it zooms around the pointer', () => {
  const ed = setup();
  ed.wheel({ x: 0, y: 0, dx: 0, dy: 100 });
  assert.equal(ed.camera.y, 100);
  ed.wheel({ x: 0, y: 0, dy: 50, shift: true });
  assert.equal(ed.camera.x, 50);
  ed.wheel({ x: 500, y: 400, dy: -100, ctrl: true });
  assert.ok(ed.camera.zoom > 1);
});

test('zoom to fit shows the board, or the selection', () => {
  const ed = setup([pen(0, 0), pen(5000, 5000)]);
  ed.zoomToFit();
  assert.ok(ed.camera.zoom < 0.2);
  ed.setSelection([ed.board.all()[0].id]);
  ed.zoomToFit();
  assert.equal(ed.camera.zoom, 1);
  ed.zoomTo(2);
  assert.equal(ed.camera.zoom, 2);
});

test('a right click does nothing', () => {
  const ed = setup();
  drag(ed, line(0, 0, 50, 0), { button: 2 });
  assert.equal(ed.board.size, 0);
});

test('the eraser\'s ring follows the pointer', () => {
  const ed = setup();
  ed.setTool('eraser');
  ed.pointerMove({ x: 30, y: 40 });
  assert.deepEqual(ed.live().eraser.slice(0, 2), [30, 40]);
});

test('the partial eraser cuts a stroke in two, and undo makes it whole', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 0, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('eraser');
  ed.setEraser({ mode: 'partial', size: 6 });
  drag(ed, line(50, -20, 50, 20));
  const pieces = ed.board.all();
  assert.equal(pieces.length, 2);
  const [left, right] = pieces.sort((a, b) => a.pts[0] - b.pts[0]);
  assert.equal(left.pts[0], 0);
  assert.ok(left.pts[left.pts.length - 3] < 50 - 6);
  assert.ok(right.pts[0] > 50 + 6);
  assert.equal(right.pts[right.pts.length - 3], 100);
  ed.undo();
  assert.deepEqual(ed.board.all().map((i) => i.id), [s.id]);
});

test('the eraser leaves text and pictures alone', () => {
  const t = makeText({ x: 0, y: 0, text: 'a', size: 20, color: '#000000', w: 100, h: 30, z: 1 });
  const i = makeImage({ x: 0, y: 100, w: 100, h: 100, asset: 'a'.repeat(64), z: 2 });
  const ed = setup([t, i]);
  ed.setTool('eraser');
  drag(ed, line(50, -10, 50, 250));
  ed.setEraser({ mode: 'partial' });
  drag(ed, line(50, -10, 50, 250));
  assert.equal(ed.board.size, 2);
});

test('the selection\'s handle resizes it about its other corner', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 100, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('lasso');
  ed.setSelection([s.id]);
  const h = ed.live().handle;
  assert.ok(h);
  drag(ed, [[h[0], h[1]], [h[0] + 50, h[1] + 50], [h[0] + 100, h[1] + 100]]);
  const big = ed.board.get(s.id);
  const [x0, y0] = s.bbox, [bx0, by0] = big.bbox;
  assert.ok(Math.abs(bx0 - x0) < 1 && Math.abs(by0 - y0) < 1, 'the top-left corner stays');
  assert.ok(big.size > 3.5 && big.size < 4.5, `about twice as thick: ${big.size}`);
  assert.equal(ed.hidden.size, 0);
  ed.undo();
  assert.equal(ed.board.get(s.id).size, 2);
});

test('the text tool asks to write: a new box where clicked, or the box clicked on', () => {
  const t = makeText({ x: 100, y: 100, text: 'hello', size: 24, color: '#000000', w: 60, h: 30, z: 1 });
  const ed = setup([t]);
  const asked = [];
  ed.on((k, d) => { if (k === 'edit') asked.push(d); });
  ed.setTool('text');
  drag(ed, [[120, 110]]);
  drag(ed, [[400, 400]]);
  assert.equal(asked[0].item, t);
  assert.ok(asked[1].x === 400 && asked[1].y < 400);
  assert.equal(ed.board.size, 1, 'clicking makes nothing by itself');
});

test('committing text adds, changes, keeps unchanged, and deletes when emptied', () => {
  const ed = setup();
  const t = ed.commitText(null, { x: 0, y: 0, text: 'a', size: 24, color: '#000000', w: 10, h: 30 });
  assert.equal(ed.board.size, 1);
  const t2 = ed.commitText(t, { x: 0, y: 0, text: 'ab', size: 24, color: '#000000', w: 20, h: 30 });
  assert.equal(t2.id, t.id);
  assert.equal(ed.board.get(t.id).text, 'ab');
  const steps = ed.board.undoStack.length;
  ed.commitText(t2, { x: 0, y: 0, text: 'ab', size: 24, color: '#000000', w: 20, h: 30 });
  assert.equal(ed.board.undoStack.length, steps, 'no change, no history');
  ed.commitText(t2, { x: 0, y: 0, text: '  ', size: 24, color: '#000000', w: 0, h: 0 });
  assert.equal(ed.board.size, 0);
  assert.equal(ed.commitText(null, { x: 0, y: 0, text: '', size: 24, color: '#000000', w: 0, h: 0 }), null);
  assert.equal(ed.board.size, 0);
});

test('a text box committed with others it changed (measured again for its macros) is one step', () => {
  const ed = setup();
  const user = ed.commitText(null, { x: 0, y: 100, text: '$\\R$', size: 24, color: '#000000', w: 10, h: 30 });
  const steps = ed.board.undoStack.length;
  const def = ed.commitText(null, { x: 0, y: 0, text: '$\\newcommand{\\R}{\\mathbb{R}}$', size: 24, color: '#000000', w: 200, h: 20 }, [makeText({ ...user, w: 14 })]);
  assert.equal(ed.board.undoStack.length, steps + 1);
  assert.equal(ed.board.get(user.id).w, 14);
  ed.board.undo();
  assert.equal(ed.board.get(user.id).w, 10);
  assert.ok(!ed.board.get(def.id));
});

test('pictures go in the middle of the view, at most most of the window, and are selected', () => {
  const ed = setup();
  const [a, b] = ed.insertImages([{ asset: 'a'.repeat(64), w: 4000, h: 2000 }, { asset: 'b'.repeat(64), w: 100, h: 100 }]);
  assert.ok(a.w <= 600 && Math.abs(a.w / a.h - 2) < 0.01);
  assert.equal(b.w, 100);
  assert.ok(b.x > a.x + a.w, 'side by side');
  assert.equal(ed.tool, 'lasso');
  assert.deepEqual([...ed.selection].sort(), [a.id, b.id].sort());
  const mid = (a.x + b.x + b.w) / 2;
  assert.ok(Math.abs(mid - 500) < 1);
});

test('the lasso takes text and pictures by their middle; recolouring skips pictures', () => {
  const t = makeText({ x: 10, y: 10, text: 'x', size: 20, color: '#000000', w: 20, h: 20, z: 1 });
  const i = makeImage({ x: 10, y: 40, w: 20, h: 20, asset: 'a'.repeat(64), z: 2 });
  const ed = setup([t, i]);
  ed.setTool('lasso');
  drag(ed, [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]);
  assert.equal(ed.selection.size, 2);
  ed.recolorSelection('#c62f2f');
  assert.equal(ed.board.get(t.id).color, '#c62f2f');
  assert.equal(ed.board.get(i.id).asset, 'a'.repeat(64));
  ed.copy();
  ed.paste();
  assert.equal(ed.board.size, 4);
});

test('the laser leaves a trail that fades, and nothing on the board', () => {
  const ed = setup();
  ed.setTool('laser');
  drag(ed, line(0, 0, 100, 0, 5));
  assert.equal(ed.board.size, 0);
  assert.equal(ed.board.canUndo, false);
  assert.equal(ed.live().lasers.length, 1);
  const end = ed.lasers[0].end;
  assert.ok(ed.pruneLasers(end + 100));
  assert.ok(!ed.pruneLasers(end + 5000));
  assert.equal(ed.live().lasers.length, 0);
});

test('a laser trail keeps only its last points: it is sent whole, many times a second', () => {
  const ed = setup();
  ed.setTool('laser');
  const pts = [];
  for (let i = 0; i < 3000; i++) pts.push([i % 500, Math.floor(i / 500)]);
  drag(ed, pts);
  const q = ed.lasers[0].pts;
  assert.equal(q.length, 2 * LASER_POINTS);
  const [x, y] = pts.at(-1);
  assert.deepEqual(q.slice(-2), [x, y], 'the newest kept');
});

test('restacking: to the front and back, and one step past what it overlaps', () => {
  const at = (x, z) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, 0, 0.5, x + 10, 0, 0.5], z });
  const a = at(0, 1), b = at(5, 2), far = at(500, 3), c = at(3, 4);
  const ed = setup([a, b, far, c]);
  const order = () => ed.board.all().map((i) => i.id);
  ed.setSelection([a.id]);
  ed.restack('forward');
  assert.deepEqual(order(), [b.id, a.id, far.id, c.id], 'past b only');
  ed.restack('forward');
  assert.deepEqual(order(), [b.id, far.id, c.id, a.id], 'past c: far does not overlap, so it does not count');
  ed.restack('forward');
  assert.deepEqual(order(), [b.id, far.id, c.id, a.id], 'already on top');
  ed.restack('back');
  assert.deepEqual(order(), [a.id, b.id, far.id, c.id]);
  ed.restack('backward');
  assert.equal(order()[0], a.id, 'already at the bottom');
  ed.setSelection([a.id, b.id]);
  ed.restack('front');
  assert.deepEqual(order(), [far.id, c.id, a.id, b.id], 'the selection keeps its own order');
  ed.undo();
  assert.deepEqual(order(), [a.id, b.id, far.id, c.id]);
});

test('the text box being edited is hidden, and stays hidden through a move', () => {
  const t = makeText({ x: 0, y: 0, text: 'x', size: 20, color: '#000000', w: 20, h: 20, z: 1 });
  const ed = setup([t]);
  ed.setEditing(t.id);
  assert.ok(ed.hidden.has(t.id));
  ed.setEditing(null);
  assert.equal(ed.hidden.size, 0);
});

test('the lasso grabs a text box or a picture at once and drags it; a stroke needs the lasso', () => {
  const s = pen(200, 200);
  const t = makeText({ x: 10, y: 10, text: 'x', size: 20, color: '#000000', w: 40, h: 20, z: 2 });
  const i = makeImage({ x: 100, y: 10, w: 50, h: 50, asset: 'a'.repeat(64), z: 3 });
  const ed = setup([s, t, i]);
  ed.setTool('lasso');
  drag(ed, line(20, 20, 70, 120));
  assert.deepEqual([ed.board.get(t.id).x, ed.board.get(t.id).y], [60, 110]);
  assert.deepEqual([...ed.selection], [t.id], 'left selected: the handle resizes it');
  drag(ed, line(120, 30, 120, 330));
  assert.equal(ed.board.get(i.id).y, 310);
  assert.deepEqual([...ed.selection], [i.id]);
  // a press on a stroke starts a lasso, it does not move the stroke
  drag(ed, line(205, 200, 260, 260));
  assert.deepEqual(ed.board.get(s.id).pts.slice(0, 2), [200, 200]);
  assert.equal(ed.selection.size, 0);
  ed.undo();
  assert.equal(ed.board.get(i.id).y, 10);
});

test('the topmost of a picture and a text box over it is grabbed', () => {
  const i = makeImage({ x: 0, y: 0, w: 100, h: 100, asset: 'a'.repeat(64), z: 1 });
  const t = makeText({ x: 20, y: 20, text: 'x', size: 20, color: '#000000', w: 40, h: 20, z: 2 });
  const ed = setup([i, t]);
  assert.equal(ed.movableAt(30, 30).id, t.id);
  assert.equal(ed.movableAt(80, 80).id, i.id);
  assert.equal(ed.movableAt(300, 300), null);
});

test('with the text tool, a click on a text box edits it, a drag moves it', () => {
  const t = makeText({ x: 10, y: 10, text: 'x', size: 20, color: '#000000', w: 40, h: 20, z: 1 });
  const i = makeImage({ x: 100, y: 100, w: 50, h: 50, asset: 'a'.repeat(64), z: 2 });
  const ed = setup([t, i]);
  ed.setTool('text');
  const asked = [];
  ed.on((k, d) => { if (k === 'edit') asked.push(d); });
  drag(ed, [[20, 20], [21, 21]]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].item.id, t.id);
  assert.equal(ed.board.get(t.id).x, 10, 'a wobble is not a move');
  drag(ed, line(20, 20, 220, 20));
  assert.equal(asked.length, 1, 'a drag does not edit');
  assert.equal(ed.board.get(t.id).x, 210);
  assert.equal(ed.selection.size, 0, 'nothing is left selected');
  assert.equal(ed.hidden.size, 0);
  // a picture moves too; a click on it starts a new text box there
  drag(ed, line(120, 120, 120, 220));
  assert.equal(ed.board.get(i.id).y, 200);
  drag(ed, [[120, 220]]);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].item, undefined);
  assert.equal(asked[1].x, 120);
});

test('the turning handle turns the selection about its middle, snapping to quarters', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [100, 200, 0.5, 300, 200, 0.5], z: 1 });
  const pic = makeImage({ x: 150, y: 150, w: 100, h: 40, asset: 'a'.repeat(64), z: 2 });
  const ed = setup([s, pic]);
  ed.setTool('lasso');
  ed.setSelection([s.id, pic.id]);
  const [hx, hy] = ed.live().turnHandle;
  const box = ed.selectionBox();
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  assert.equal(ed.handleAt(hx, hy), 'turn');
  // from above the middle round to its right (nearly): a quarter turn, clockwise on screen
  drag(ed, [[hx, hy], [cx + 50, cy - 50], [cx + 80, cy + 2]]);
  const turned = ed.board.get(s.id);
  // a quarter clockwise about c: (x, y) ↦ (cx − (y − cy), cy + (x − cx))
  const want = [cx - (200 - cy), cy + (100 - cx), cx - (200 - cy), cy + (300 - cx)];
  turned.pts.filter((_, i) => i % 3 !== 2).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.02, `${v} ≈ ${want[i]}`));
  const p = ed.board.get(pic.id);
  assert.equal(p.rot, 90);
  assert.equal(ed.hidden.size, 0);
  ed.undo();
  assert.equal(ed.board.get(s.id), s);
  assert.equal(ed.board.get(pic.id).rot, 0);
});

test('a free turn, or in 15° steps with shift', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [100, 200, 0.5, 300, 200, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('lasso');
  ed.setSelection([s.id]);
  const [hx, hy] = ed.live().turnHandle;
  const [cx, cy] = [200, 200];
  const at = (deg) => [cx + 100 * Math.sin((deg * Math.PI) / 180), cy - 100 * Math.cos((deg * Math.PI) / 180)];
  // the handle is right above the middle: aiming at 33° turns it by 33°
  drag(ed, [[hx, hy], at(20), at(33)]);
  const a = ed.board.get(s.id).pts;
  assert.ok(Math.abs(Math.atan2(a[4] - a[1], a[3] - a[0]) * 180 / Math.PI - 33) < 0.2);
  ed.undo();
  ed.setSelection([s.id]);
  drag(ed, [[hx, hy], at(20), at(33)], { shift: true });
  const b = ed.board.get(s.id).pts;
  assert.ok(Math.abs(Math.atan2(b[4] - b[1], b[3] - b[0]) * 180 / Math.PI - 30) < 0.2);
});

test('a turned text box is hit where it is drawn, and keeps its turn when edited', () => {
  const t = makeText({ x: 100, y: 100, text: 'hello', size: 24, color: '#000000', w: 100, h: 30, rot: 90, z: 1 });
  const ed = setup([t]);
  // turned a quarter about its corner: it goes down from (100, 100), to the left of x = 100
  assert.equal(ed.textAt(85, 150)?.id, t.id);
  assert.equal(ed.textAt(150, 115), null);
  const edited = ed.commitText(t, { x: t.x, y: t.y, text: 'hello there', size: 24, color: '#000000', w: 150, h: 30 });
  assert.equal(edited.rot, 90);
});

test('a text box moved, scaled or turned by a peer while it is written stays where the peer put it', () => {
  const t = makeText({ id: 'box1', x: 0, y: 0, text: 'hello', size: 24, color: '#000000', w: 50, h: 30, z: 1 });
  const ed = setup([t]);
  const editing = { item: t, x: t.x, y: t.y, size: t.size, color: t.color, rot: 0 };
  ed.board.applyRemote([], [makeText({ ...t, x: 30, y: 500, size: 48, rot: 90 })]);
  // the editor follows the box: its new place, turn and size
  const e = followEdit(editing, ed.board.get('box1'));
  assert.deepEqual([e.x, e.y, e.rot, e.size, e.color], [30, 500, 90, 48, '#000000']);
  assert.equal(followEdit(e, ed.board.get('box1')), e); // nothing new: the same
  // a size or colour chosen in the editor stays
  const own = followEdit({ ...editing, size: 40, color: '#1f5fbf' }, ed.board.get('box1'));
  assert.deepEqual([own.size, own.color], [40, '#1f5fbf']);
  // and even with the place it had when editing started, the box is not moved back
  const done = ed.commitText(t, { x: 0, y: 0, text: 'hello world', size: 48, color: '#000000', w: 90, h: 30 });
  assert.deepEqual([done.x, done.y, done.rot], [30, 500, 90]);
  assert.equal(ed.board.get('box1').y, 500);
});

test('the handle cannot make a stroke thicker than a board file may hold, nor a picture vanish', () => {
  const s = makeStroke({ id: 'h', tool: 'highlighter', color: '#ffd43b', size: 32, pts: [0, 0, 0.5, 10, 0, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('lasso');
  ed.setSelection(['h']);
  for (let k = 0; k < 3; k++) {
    const b = ed.selectionBox(), [hx, hy] = [b[2] + 5, b[3] + 5];
    ed.pointerDown({ x: hx, y: hy, button: 0 });
    ed.pointerUp({ x: hx + 400, y: hy + 400 });
  }
  const it = ed.board.get('h');
  assert.ok(it.size <= MAX_STROKE_SIZE && it.size > 900, `${it.size}`);
  assert.ok(readItem(plain(it), 1));

  const ed2 = setup([makeImage({ id: 'i', x: 0, y: 0, w: 100, h: 100, asset: 'a'.repeat(64), z: 1 })]);
  ed2.setTool('lasso');
  for (let k = 0; k < 6; k++) {
    ed2.setSelection(['i']);
    const b = ed2.selectionBox(), [hx, hy] = [b[2] + 5, b[3] + 5];
    ed2.pointerDown({ x: hx, y: hy, button: 0 });
    ed2.pointerUp({ x: hx - 1000, y: hy - 1000 });
  }
  const im = ed2.board.get('i');
  assert.ok(im.w >= 0.01 && im.h >= 0.01 && Math.abs(im.w - im.h) < 0.01, `${im.w} × ${im.h}`);
  assert.ok(readItem(plain(im), 1));
});

test('with the text tool, a press let go far away with no move between moves the item', () => {
  const ed = setup([makeText({ id: 't', x: 0, y: 0, text: 'hi', size: 24, color: '#000000', w: 40, h: 30, z: 1 })]);
  const asked = [];
  ed.on((k) => { if (k === 'edit') asked.push(k); });
  ed.setTool('text');
  ed.pointerDown({ x: 10, y: 10, button: 0 });
  ed.pointerUp({ x: 200, y: 200 });
  assert.equal(ed.board.get('t').x, 190);
  assert.equal(ed.hidden.size, 0);
  assert.equal(ed.selection.size, 0);
  assert.equal(asked.length, 0);
  // a press taken away opens no editor
  ed.pointerDown({ x: 200, y: 200, button: 0 });
  ed.pointerCancel();
  assert.equal(asked.length, 0);
  assert.equal(ed.gesture, null);
});

test('text is kept no longer than a board file may hold', () => {
  const ed = setup();
  const t = ed.commitText(null, { x: 0, y: 0, text: 'a'.repeat(MAX_TEXT + 5), size: 16, color: '#000000', w: 100, h: 20 });
  assert.equal(t.text.length, MAX_TEXT);
  assert.ok(readItem(plain(t), 1));
});

// ---- shapes -------------------------------------------------------------------

/** press, move through screen points (16 ms apart), and leave the pointer down */
function press(ed, pts, extra = {}) {
  let t = 0;
  ed.pointerDown({ x: pts[0][0], y: pts[0][1], pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1, time: t, ...extra });
  for (const [x, y] of pts.slice(1)) ed.pointerMove({ x, y, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16), ...extra });
  return t;
}
const lift = (ed, [x, y], time, extra = {}) => ed.pointerUp({ x, y, pressure: 0, pointerType: 'mouse', button: 0, buttons: 0, time, ...extra });
const wobbly = (pts) => pts.map(([x, y], i) => [x + Math.sin(i * 1.7) * 1.5, y + Math.cos(i * 2.3) * 1.5]);
const rectPath = (x0, y0, x1, y1) => [...line(x0, y0, x1, y0), ...line(x1, y0, x1, y1), ...line(x1, y1, x0, y1), ...line(x0, y1, x0, y0 + 4)];

test('holding the pen still at the end of a stroke makes it a shape, shown before it is lifted', async () => {
  const { HOLD_MS } = await import('../src/shapes.js');
  const ed = setup();
  ed.setCamera({ x: -100, y: -100, zoom: 2 });
  const path = wobbly(rectPath(100, 100, 400, 300));
  const t = press(ed, path);
  const end = path[path.length - 1];
  assert.equal(ed.holdDue(), t + HOLD_MS);
  assert.equal(ed.hold(t + HOLD_MS - 50), false); // not yet
  const before = ed.live().stroke.pts;
  assert.ok(ed.hold(t + HOLD_MS));
  const shown = ed.live().stroke.pts;
  assert.notDeepEqual(shown, before);
  assert.equal(ed.holdDue(), null);
  // a little shake does not undo it; lifting keeps the shape
  ed.pointerMove({ x: end[0] + 2, y: end[1] + 1, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: t + HOLD_MS + 20 });
  lift(ed, [end[0] + 2, end[1] + 1], t + HOLD_MS + 40);
  const [s] = ed.board.all();
  assert.deepEqual(s.pts, shown);
  // in world coordinates: a level rectangle from (−50, −50) to (100, 50)
  const xs = s.pts.filter((_, i) => i % 3 === 0), ys = s.pts.filter((_, i) => i % 3 === 1);
  assert.ok(Math.abs(Math.min(...xs) + 50) < 3 && Math.abs(Math.max(...xs) - 100) < 3, `${Math.min(...xs)} ${Math.max(...xs)}`);
  assert.ok(Math.abs(Math.min(...ys) + 50) < 3 && Math.abs(Math.max(...ys) - 50) < 3);
  assert.equal(new Set(s.pts.filter((_, i) => i % 3 === 2)).size, 1); // even pressure
  // one undo step takes it away
  ed.undo();
  assert.equal(ed.board.size, 0);
});

test('a stroke goes on as drawn when nothing fits, when it is lifted at once, or when the pen moves on', () => {
  const ed = setup();
  // a scribble: nothing fits
  const scribble = wobbly([[0, 0], [80, 120], [160, 10], [200, 200], [40, 160], [260, 40]].flatMap(([x, y], i, a) => (i ? line(a[i - 1][0], a[i - 1][1], x, y, 8) : [])));
  let t = press(ed, scribble);
  assert.equal(ed.hold(t + 600), false);
  const raw = ed.live().stroke.pts;
  lift(ed, scribble[scribble.length - 1], t + 620);
  assert.deepEqual(ed.board.all()[0].pts, raw);
  // a line lifted without holding stays as drawn
  const wl = wobbly(line(0, 300, 400, 320, 40));
  t = press(ed, wl);
  lift(ed, wl[wl.length - 1], t + 16);
  assert.ok(ed.board.all()[1].pts.length / 3 > 20);
  // made a line, then drawn on: the shape is dropped and the stroke goes on
  t = press(ed, wl);
  assert.ok(ed.hold(t + 500));
  assert.ok(ed.live().stroke.pts.length / 3 < 70);
  const more = line(400, 320, 400, 500, 10);
  for (const [x, y] of more) ed.pointerMove({ x, y, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16) });
  assert.equal(ed.live().stroke.pts, ed.gesture.pts);
  assert.equal(ed.holdDue(), t + 500); // and it can be held again
  lift(ed, [400, 500], t + 16);
  const last = ed.board.all()[2].pts;
  assert.deepEqual(last.slice(-3, -1), [400, 500]);
});

test('a tiny stroke is not made a shape, and other tools do not hold', () => {
  const ed = setup();
  const t = press(ed, wobbly(rectPath(10, 10, 18, 16)));
  assert.equal(ed.hold(t + 1000), false);
  lift(ed, [10, 14], t + 1010);
  ed.setTool('lasso');
  press(ed, line(0, 0, 100, 100));
  assert.equal(ed.holdDue(), null);
  assert.equal(ed.hold(1e6), false);
});

test('the highlighter makes shapes too', () => {
  const ed = setup();
  ed.setTool('highlighter');
  const t = press(ed, wobbly(line(0, 0, 300, 4, 30)));
  assert.ok(ed.hold(t + 500));
  lift(ed, [300, 4], t + 520);
  const [s] = ed.board.all();
  assert.equal(s.tool, 'highlighter');
  assert.equal(s.pts[1], s.pts[s.pts.length - 2]); // made level
});

test('Shift draws a straight line from where the stroke began, in 15° steps', () => {
  const ed = setup();
  const path = wobbly(line(100, 100, 300, 220, 20));
  const t = press(ed, path, { shift: true });
  const live = ed.live().stroke.pts;
  assert.deepEqual(live.slice(0, 2), ed.gesture.pts.slice(0, 2));
  assert.equal(ed.holdDue(), null); // already straight
  lift(ed, [300, 220], t + 16, { shift: true });
  const [s] = ed.board.all();
  const [x0, y0] = s.pts, [x1, y1] = s.pts.slice(-3);
  assert.ok(Math.abs((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI - 30) < 0.5);
  // every point on that line
  for (let i = 0; i < s.pts.length; i += 3) {
    const d = Math.abs((x1 - x0) * (y0 - s.pts[i + 1]) - (x0 - s.pts[i]) * (y1 - y0)) / Math.hypot(x1 - x0, y1 - y0);
    assert.ok(d < 0.05, `${d}`);
  }
});

test('Shift let go while drawing goes back to the stroke as drawn', () => {
  const ed = setup();
  const path = wobbly(line(0, 0, 200, 50, 20));
  let t = press(ed, path, { shift: true });
  assert.notEqual(ed.live().stroke.pts, ed.gesture.pts);
  ed.pointerMove({ x: 210, y: 60, pressure: 0.5, pointerType: 'mouse', buttons: 1, time: (t += 16), shift: false });
  assert.equal(ed.live().stroke.pts, ed.gesture.pts);
  lift(ed, [210, 60], t + 16);
  assert.ok(ed.board.all()[0].pts.length / 3 > 15);
});

test('a shape made by holding still ends where the pen is, not where the stroke trails it', () => {
  const ed = setup();
  // a fast mouse line: ten long steps
  const path = Array.from({ length: 11 }, (_, i) => [100 + i * 40, 100]);
  const t = press(ed, path);
  assert.ok(ed.gesture.pts.at(-3) < 480, 'the stroke trails the pointer');
  assert.ok(ed.hold(t + 500));
  lift(ed, [500, 100], t + 520);
  const [s] = ed.board.all();
  const xs = s.pts.filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.max(...xs) - 500) < 1, `${Math.max(...xs)}`);
  assert.ok(Math.abs(Math.min(...xs) - 100) < 1, `${Math.min(...xs)}`);
});

test('Shift back at the start makes no empty line: the stroke stays as drawn', () => {
  const ed = setup();
  const t = press(ed, [[300, 300], [340, 300], [300, 300]], { shift: true });
  lift(ed, [300, 300], t + 16, { shift: true });
  const [s] = ed.board.all();
  const xs = s.pts.filter((_, i) => i % 3 === 0);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 1, 'something is drawn');
});

test('insert space: a drag down moves what lies wholly below the line, as one step', () => {
  const above = pen(10, 50), crossed = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [10, 90, 0.5, 10, 120, 0.5], z: 2 });
  const below = pen(300, 200), mark = makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [10, 400, 0.5, 90, 400, 0.5], z: 3 });
  const text = makeText({ x: 500, y: 150, text: 'hi', size: 24, color: '#000000', w: 30, h: 30, z: 4 });
  const pic = makeImage({ x: 600, y: 300, w: 40, h: 40, asset: 'a'.repeat(64), z: 5 });
  const ed = setup([above, crossed, below, mark, text, pic]);
  ed.setTool('space');
  const steps = ed.board.undoStack.length;
  drag(ed, line(400, 100, 402, 160));
  assert.equal(ed.board.undoStack.length, steps + 1, 'one step');
  assert.deepEqual(ed.board.get(above.id).pts, above.pts, 'above the line: stays');
  assert.deepEqual(ed.board.get(crossed.id).pts, crossed.pts, 'crossed by the line: stays');
  assert.deepEqual(ed.board.get(below.id).pts.slice(0, 2), [300, 260]);
  assert.deepEqual(ed.board.get(mark.id).pts.slice(0, 2), [10, 460]);
  assert.deepEqual([ed.board.get(text.id).x, ed.board.get(text.id).y], [500, 210]);
  assert.deepEqual([ed.board.get(pic.id).x, ed.board.get(pic.id).y], [600, 360]);
  assert.equal(ed.hidden.size, 0);
  ed.undo();
  assert.deepEqual(ed.board.get(below.id).pts, below.pts);
  assert.equal(ed.board.get(text.id).y, 150);
});

test('remove space: a drag up moves them up; sideways, what is right of the line moves', () => {
  const left = pen(10, 300), right = pen(300, 10);
  const ed = setup([left, right]);
  ed.setTool('space');
  drag(ed, line(200, 200, 201, 150));
  assert.deepEqual(ed.board.get(right.id).pts.slice(0, 2), [300, 10], 'above: stays');
  assert.deepEqual(ed.board.get(left.id).pts.slice(0, 2), [10, 250], 'below: up by 50');
  ed.undo();
  // mostly sideways: an upright line, and the drag goes only sideways
  drag(ed, line(200, 200, 280, 220));
  assert.deepEqual(ed.board.get(right.id).pts.slice(0, 2), [380, 10]);
  assert.deepEqual(ed.board.get(left.id).pts.slice(0, 2), [10, 300]);
  // leftwards closes the gap
  drag(ed, line(200, 200, 150, 195));
  assert.deepEqual(ed.board.get(right.id).pts.slice(0, 2), [330, 10]);
});

test('insert space: the first pixels choose the way; a click does nothing', () => {
  const a = pen(300, 300);
  const ed = setup([a]);
  ed.setTool('space');
  const steps = ed.board.undoStack.length;
  drag(ed, [[100, 100], [101, 101], [100, 100]]);
  assert.equal(ed.board.undoStack.length, steps, 'a click: no step');
  // down first, then far sideways: still a level line, moved only down
  ed.pointerDown({ x: 100, y: 100, button: 0 });
  assert.equal(ed.live().space, null, 'no line before the way is known');
  ed.pointerMove({ x: 101, y: 106 });
  ed.pointerMove({ x: 400, y: 130 });
  const live = ed.live();
  assert.deepEqual(live.space, { axis: 'y', at: 100, d: 30 });
  assert.deepEqual([live.moving.tx, live.moving.ty], [0, 30]);
  assert.deepEqual(live.moving.items.map((it) => it.id), [a.id]);
  assert.ok(ed.hidden.has(a.id), 'drawn live, not from the tiles');
  // back where it began: nothing to do
  ed.pointerUp({ x: 400, y: 100 });
  assert.equal(ed.board.undoStack.length, steps);
  assert.equal(ed.hidden.size, 0);
});

test('insert space: only what is in sight is drawn live; taken back, nothing moves', () => {
  const near = pen(100, 300), far = pen(100, 5000);
  const ed = setup([near, far]);
  ed.setTool('space');
  ed.pointerDown({ x: 100, y: 200, button: 0 });
  ed.pointerMove({ x: 100, y: 260 });
  assert.deepEqual(ed.live().moving.items.map((it) => it.id), [near.id]);
  assert.ok(ed.hidden.has(far.id));
  ed.abort();
  assert.equal(ed.hidden.size, 0);
  assert.deepEqual(ed.board.get(near.id).pts, near.pts);
  assert.equal(ed.board.undoStack.length, 0);
});

test('a turned item counts by its turned box', () => {
  // a picture at (0, 100) turned a quarter back: it reaches up to y = 60
  const pic = makeImage({ x: 0, y: 100, w: 40, h: 20, rot: -90, asset: 'b'.repeat(64), z: 1 });
  const ed = setup([pic]);
  assert.deepEqual(ed.board.beyond('y', 80), []);
  assert.deepEqual(ed.board.beyond('y', 59.9).map((it) => it.id), [pic.id]);
});

test('copied text takes the definitions of the macros it uses to another board, not onto its own', () => {
  const def = makeText({ x: 500, y: 500, text: '$\\newcommand{\\R}{\\mathbb{R}}$', size: 16, color: '#000000', w: 100, h: 20, z: 1 });
  const use = makeText({ x: 10, y: 10, text: '$x \\in \\R$', size: 16, color: '#000000', w: 100, h: 20, z: 2 });
  const ed = setup([def, use]);
  ed.setSelection([use.id]);
  ed.copy();
  ed.paste();
  assert.equal(ed.board.size, 3, 'on its own board, only the copy');
  ed.setBoard(new Board([]));
  ed.paste();
  const texts = ed.board.all().map((it) => it.text);
  assert.deepEqual(texts, [def.text, use.text], 'on another, the definition too, below it');
  assert.equal(ed.selection.size, 2);
  const [d2, u2] = ed.board.all();
  assert.deepEqual([u2.x - d2.x, u2.y - d2.y], [use.x - def.x, use.y - def.y], 'where they were to each other');
  ed.setBoard(new Board([makeText({ x: 0, y: 0, text: '$\\newcommand{\\R}{\\mathbb{R}}$', size: 16, color: '#000000', w: 100, h: 20, z: 1 })]));
  ed.paste();
  assert.equal(ed.board.size, 2, 'nor onto a board that defines it the same');
});

test('restacking forward or backward skips steps that would not show: past a frame, highlighter past ink', () => {
  const ink = (z, tool = 'pen') => makeStroke({ tool, color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 100, 0.5], z });
  const a = ink(1);
  const f = makeFrame({ x: -10, y: -10, w: 200, h: 200, name: 'A', order: 1, z: 2 });
  const pic = makeImage({ x: 0, y: 0, w: 50, h: 50, asset: 'a'.repeat(64), z: 3 });
  const ed = setup([a, f, pic]);
  const order = () => drawOrder(ed.board.all()).map((i) => i.id);
  ed.setSelection([a.id]);
  const steps = ed.board.undoStack.length;
  ed.restack('forward');
  assert.deepEqual(order(), [f.id, pic.id, a.id], 'past the picture at once');
  assert.equal(ed.board.undoStack.length, steps + 1);
  ed.restack('backward');
  assert.deepEqual(order(), [f.id, a.id, pic.id]);
  ed.restack('backward');
  assert.deepEqual(order(), [f.id, a.id, pic.id], 'nothing shows below the frame: no step');
  assert.equal(ed.board.undoStack.length, steps + 2);
  // highlighter stays under ink between two pictures: it goes past the picture at once
  const h = ink(1, 'highlighter'), p = ink(2), q = makeImage({ x: 0, y: 0, w: 50, h: 50, asset: 'b'.repeat(64), z: 3 });
  const ed2 = setup([h, p, q]);
  ed2.setSelection([h.id]);
  ed2.restack('forward');
  assert.deepEqual(drawOrder(ed2.board.all()).map((i) => i.id), [p.id, q.id, h.id]);
});

test('restacking a highlighter forward past many ink strokes is quick, whether a picture ends the run or not', () => {
  const N = 3000;
  const strokes = Array.from({ length: N }, (_, i) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [i % 100, -5, 0.5, i % 100, 5, 0.5], z: i + 1 }));
  const h = makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [0, 0, 0.5, 100, 0, 0.5], z: 0 });
  const ed = setup([h, ...strokes]);
  ed.setSelection([h.id]);
  let t = performance.now();
  ed.restack('forward');
  assert.ok(performance.now() - t < 300, 'no sort of the board per stroke');
  assert.equal(ed.board.get(h.id).z, 0, 'it shows under ink whatever its z: no step');
  // a picture far off splits the run: past the stroke after it, the highlighter shows over the ones before
  const far = makeImage({ x: 5000, y: 5000, w: 10, h: 10, asset: 'a'.repeat(64), z: N - 0.5 });
  const ed2 = setup([h, ...strokes, far]);
  ed2.setSelection([h.id]);
  t = performance.now();
  ed2.restack('forward');
  assert.ok(performance.now() - t < 300);
  assert.ok(ed2.board.get(h.id).z > N, 'past the stroke above the picture');
});

test('the selection\'s box follows the board: a move, an undo, a change from a peer', () => {
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 10, 0, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('lasso');
  ed.setSelection([s.id]);
  const box = ed.selectionBox();
  assert.equal(ed.selectionBox(), box, 'kept while nothing changes');
  drag(ed, [[5, 0], [25, 0], [45, 0]]);
  assert.equal(ed.selectionBox()[0], box[0] + 40);
  ed.undo();
  assert.deepEqual(ed.selectionBox(), box);
  ed.board.applyRemote([], [makeItem({ ...s, pts: [100, 100, 0.5, 110, 100, 0.5] })]);
  assert.equal(ed.selectionBox()[0], box[0] + 100);
  assert.equal(ed.selectedItems()[0].pts[0], 100);
  ed.board.applyRemote([s.id], []);
  assert.equal(ed.selectionBox(), null);
  assert.equal(ed.framesOnly(), false);
});

test('on a view-only board, pasting, duplicating, selecting all or writing text changes neither the board nor the tool', () => {
  const s = makeStroke({ id: 's', tool: 'pen', color: '#000000', size: 2, pts: [10, 10, 0.5, 50, 50, 0.5], z: 1 });
  const ed = setup([s]);
  ed.setTool('lasso');
  ed.setSelection(['s']);
  ed.copy();
  ed.board.readOnly = true;
  ed.setTool('pan');
  ed.paste();
  ed.selectAll();
  assert.deepEqual(ed.insertImages([{ asset: 'a'.repeat(64), w: 10, h: 10 }]), []);
  assert.equal(ed.commitText(null, { x: 0, y: 0, text: 'hi', size: 24, color: '#000000', w: 10, h: 30 }), null);
  assert.equal(ed.tool, 'pan');
  assert.equal(ed.selection.size, 0);
  assert.deepEqual([...ed.board.items.keys()], ['s']);
});

test('a pen stroke goes where the pen went; a mouse stroke trails it, to steady it', () => {
  // a quick small loop at 60 points a second (iPad Safari): a stroke that trailed it would be
  // pixels inside it
  const loop = Array.from({ length: 10 }, (_, k) => [300 + 15 * Math.cos(k * Math.PI / 5), 300 + 15 * Math.sin(k * Math.PI / 5)]);
  const off = (pointerType) => {
    const ed = setup();
    ed.setTool('pen');
    const at = (k) => ({ x: loop[k % 10][0], y: loop[k % 10][1], pressure: 0.5, pointerType, button: 0, buttons: 1, time: 16 * k });
    ed.pointerDown(at(0));
    for (let k = 1; k < 10; k++) ed.pointerMove(at(k));
    ed.pointerUp({ ...at(10), buttons: 0, pressure: 0 });
    const [s] = ed.board.all();
    let worst = 0;
    for (let i = 0; i < s.pts.length; i += 3) {
      const [x, y] = toScreen(ed.camera, s.pts[i], s.pts[i + 1]);
      worst = Math.max(worst, Math.abs(Math.hypot(x - 300, y - 300) - 15));
    }
    return worst;
  };
  assert.ok(off('pen') < 0.05, `pen: ${off('pen')} px off`);
  assert.ok(off('mouse') > 1, `mouse: ${off('mouse')} px off`);
});
