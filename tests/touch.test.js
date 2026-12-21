import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Touches, TAKE_BACK_MS, TAP_MS, PALM_BEFORE_MS } from '../src/touch.js';
import { Editor } from '../src/editor.js';
import { Board, makeStroke, makePages } from '../src/board.js';
import * as cam from '../src/camera.js';

const finger = (id, x, y, time) => ({ id, type: 'touch', x, y, time });
const kinds = (actions) => actions.map((a) => a.type);

test('one finger goes to the editor, like the mouse', () => {
  const t = new Touches();
  assert.deepEqual(kinds(t.down(finger(1, 10, 10, 0))), ['down']);
  assert.deepEqual(kinds(t.move(finger(1, 50, 10, 20))), ['move']);
  assert.deepEqual(kinds(t.up(finger(1, 50, 10, 40))), ['up']);
  assert.equal(t.touching, false);
});

test('a second finger soon after the first takes its gesture back, and the two pinch', () => {
  const t = new Touches();
  t.down(finger(1, 100, 100, 0));
  t.move(finger(1, 140, 100, 50)); // moved, but young
  assert.deepEqual(kinds(t.down(finger(2, 300, 100, 100))), ['abort']);
  // apart, to twice the distance (160 → 320), about the middle (300, 100): zoom ×2 about it
  const [v] = t.move(finger(2, 460, 100, 150));
  assert.equal(v.type, 'view');
  assert.equal(v.f, 2);
  assert.deepEqual([v.x, v.y, v.dx], [300, 100, 80]);
  // both move right: in all, a pan with no zoom
  const [a] = t.move(finger(1, 160, 100, 200));
  const [b] = t.move(finger(2, 480, 100, 210));
  assert.equal(a.dx + b.dx, 20);
  assert.ok(Math.abs(a.f * b.f - 1) < 1e-12);
  // lifting one does not give the other to the editor
  assert.deepEqual(t.up(finger(1, 160, 100, 300)), []);
  assert.deepEqual(t.move(finger(2, 520, 100, 320)), []);
  assert.deepEqual(t.up(finger(2, 520, 100, 340)), []);
  // and the next finger draws again
  assert.deepEqual(kinds(t.down(finger(3, 0, 0, 1000))), ['down']);
});

test('a finger that has hardly moved is taken back however long it waited', () => {
  const t = new Touches();
  t.down(finger(1, 100, 100, 0));
  t.move(finger(1, 103, 100, 500));
  assert.deepEqual(kinds(t.down(finger(2, 300, 100, 1000))), ['abort']);
});

test('a stroke well under way is kept, ended where the finger is, and then the pinch takes over', () => {
  const t = new Touches();
  t.down(finger(1, 100, 100, 0));
  t.move(finger(1, 200, 100, TAKE_BACK_MS));
  const [up] = t.down(finger(2, 300, 300, TAKE_BACK_MS + 50));
  assert.equal(up.type, 'up');
  assert.equal(up.id, 1);
  assert.deepEqual([up.at.x, up.at.y], [200, 100]);
  assert.equal(t.mode, 'pinch');
  // a quick lift is no tap then: what was kept is not undone
  assert.deepEqual(t.up(finger(1, 200, 100, TAKE_BACK_MS + 60)), []);
  assert.deepEqual(t.up(finger(2, 300, 300, TAKE_BACK_MS + 70)), []);
});

test('a quick tap of two fingers is undo, of three redo; a slow or moving one is not', () => {
  const tap = (n, ms, move = 0) => {
    const t = new Touches();
    const out = [];
    for (let i = 0; i < n; i++) out.push(...t.down(finger(i, 100 * i, 0, i * 10)));
    if (move) out.push(...t.move(finger(0, move, 0, 50)));
    for (let i = 0; i < n; i++) out.push(...t.up(finger(i, i ? 100 * i : move, 0, ms)));
    return kinds(out).filter((k) => k !== 'view');
  };
  assert.deepEqual(tap(2, 150), ['down', 'abort', 'undo']);
  assert.deepEqual(tap(3, 150), ['down', 'abort', 'redo']);
  assert.deepEqual(tap(2, TAP_MS + 50), ['down', 'abort']);
  assert.deepEqual(tap(2, 150, 40), ['down', 'abort']);
  assert.deepEqual(tap(1, 100), ['down', 'up']);
});

test('a third finger keeps the pinch; lifting one of three pinches on with the other two', () => {
  const t = new Touches();
  t.down(finger(1, 0, 0, 0));
  t.down(finger(2, 100, 0, 10));
  t.down(finger(3, 200, 0, 20));
  assert.deepEqual(t.move(finger(3, 300, 0, 400)), []); // not one of the pair
  t.up(finger(1, 0, 0, 500));
  assert.deepEqual(t.pinch.ids, [2, 3]);
  const [v] = t.move(finger(3, 500, 0, 600));
  assert.equal(v.f, 2);
});

test('after a pen, one finger pans and the pen takes back what a finger began', () => {
  const t = new Touches();
  t.down(finger(1, 0, 0, 0)); // the hand, before the pen
  assert.deepEqual(kinds(t.down({ id: 9, type: 'pen', x: 5, y: 5, time: 10 })), ['abort', 'down']);
  // while the pen is down, fingers are not heard
  assert.deepEqual(t.move(finger(1, 50, 0, 20)), []);
  assert.deepEqual(t.down(finger(2, 0, 0, 30)), []);
  assert.deepEqual(kinds(t.up({ id: 9, type: 'pen', x: 5, y: 5, time: 40 })), ['up']);
  t.up(finger(1, 50, 0, 50));
  t.up(finger(2, 0, 0, 60));
  // a finger just after the pen is lifted is the hand: not heard
  assert.deepEqual(t.down(finger(3, 100, 100, 100)), []);
  assert.deepEqual(t.move(finger(3, 130, 90, 120)), []);
  assert.deepEqual(t.up(finger(3, 130, 90, 130)), []);
  // later, one finger pans
  assert.deepEqual(t.down(finger(6, 100, 100, 700)), []);
  const [m, v] = t.move(finger(6, 130, 90, 720));
  assert.equal(m.type, 'mark', 'the view as it was, before it moves');
  assert.deepEqual([v.type, v.dx, v.dy, v.f], ['view', 30, -10, 1]);
  assert.deepEqual(t.up(finger(6, 130, 90, 730)), []);
  // and two still pinch
  t.down(finger(4, 0, 0, 1000));
  t.down(finger(5, 100, 0, 1010));
  assert.equal(t.move(finger(5, 200, 0, 1100))[0].f, 2);
});

test('the mouse is not taken over by fingers, nor fingers by the mouse', () => {
  const t = new Touches();
  assert.deepEqual(kinds(t.down({ id: 1, type: 'mouse', x: 0, y: 0, time: 0 })), ['down']);
  assert.deepEqual(t.down(finger(2, 0, 0, 10)), []);
  assert.deepEqual(kinds(t.up({ id: 1, type: 'mouse', x: 0, y: 0, time: 20 })), ['up']);
  t.up(finger(2, 0, 0, 30));
  t.down(finger(3, 0, 0, 40));
  assert.deepEqual(t.down({ id: 1, type: 'mouse', x: 0, y: 0, time: 50 }), []);
  assert.deepEqual(t.move({ id: 1, type: 'mouse', x: 5, y: 0, time: 60 }), []);
});

test('a finger the editor took no gesture from has nothing to finish, but is still taken back', () => {
  const t = new Touches();
  t.down(finger(1, 0, 0, 0));
  t.release(1);
  assert.deepEqual(t.move(finger(1, 5, 0, 10)), []);
  assert.deepEqual(kinds(t.down(finger(2, 100, 0, 20))), ['abort']);
});

// ---- the editor's side: a gesture taken back ----

function setup(items = []) {
  const ed = new Editor(new Board(items));
  ed.setViewport(1000, 800);
  ed.setCamera({ x: 0, y: 0, zoom: 1 });
  return ed;
}
const at = (x, y, time = 0) => ({ x, y, pressure: 0.5, pointerType: 'touch', button: 0, buttons: 1, time });
const pen = (x, y) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, y, 0.5, x + 10, y, 0.5], z: 1 });

test('a stroke taken back is not kept, and leaves no undo step', () => {
  const ed = setup([pen(500, 500)]);
  ed.board.commit([], [pen(600, 600)]);
  ed.pointerDown(at(10, 10));
  ed.pointerMove(at(60, 10, 16));
  ed.abort();
  assert.equal(ed.gesture, null);
  assert.equal(ed.board.size, 2);
  assert.equal(ed.board.undoStack.length, 1);
  assert.equal(ed.live().stroke, null);
});

test('what an eraser drag took is put back, with no trace in the history; a tap-undo then undoes what came before', () => {
  const a = pen(10, 10), b = pen(10, 50);
  const ed = setup([a, b]);
  const c = pen(300, 300);
  ed.board.commit([], [c]);
  ed.setTool('eraser');
  ed.pointerDown(at(15, 10));
  ed.pointerMove(at(15, 50, 16));
  assert.equal(ed.board.size, 1);
  ed.abort();
  assert.equal(ed.board.size, 3);
  assert.ok(ed.board.has(a.id) && ed.board.has(b.id));
  assert.equal(ed.board.canRedo, false);
  ed.undo();
  assert.equal(ed.board.has(c.id), false);
  assert.equal(ed.board.size, 2);
  assert.equal(ed.board.canUndo, false);
});

test('a partial eraser drag taken back leaves the stroke whole', () => {
  const a = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 100, 0, 0.5, 200, 0, 0.5], z: 1 });
  const ed = setup([a]);
  ed.setTool('eraser');
  ed.setEraser({ mode: 'partial' });
  ed.pointerDown(at(100, -20));
  ed.pointerMove(at(100, 20, 16));
  assert.notEqual(ed.board.get(a.id), a);
  ed.abort();
  assert.deepEqual(ed.board.all(), [a]);
  assert.equal(ed.board.canUndo, false);
});

test('a move taken back moves nothing, and the selection is as it was', () => {
  const a = pen(100, 100);
  const ed = setup([a]);
  ed.setTool('lasso');
  ed.setSelection([a.id]);
  ed.pointerDown(at(105, 100));
  ed.pointerMove(at(205, 100, 16));
  ed.abort();
  assert.equal(ed.board.get(a.id), a);
  assert.equal(ed.hidden.size, 0);
  assert.deepEqual([...ed.selection], [a.id]);
  assert.equal(ed.board.canUndo, false);
});

test('a lasso taken back selects nothing new and gives back the old selection', () => {
  const a = pen(100, 100), b = pen(400, 400);
  const ed = setup([a, b]);
  ed.setTool('lasso');
  ed.setSelection([b.id]);
  ed.pointerDown(at(50, 50));
  for (const [x, y] of [[200, 50], [200, 200], [50, 200]]) ed.pointerMove(at(x, y, 16));
  ed.abort();
  assert.deepEqual([...ed.selection], [b.id]);
  assert.equal(ed.live().lasso, null);
});

test('a laser trail taken back is gone at once', () => {
  const ed = setup();
  ed.setTool('laser');
  ed.pointerDown(at(10, 10));
  ed.pointerMove(at(60, 10, 16));
  ed.abort();
  assert.deepEqual(ed.lasers, []);
});

test('fingers move the view within the zoom limits, keeping the point between them in place', () => {
  const ed = setup();
  ed.moveView(10, 0, 500, 400, 2);
  // the world point under (490, 400) before is under the fingers' middle (500, 400) after
  assert.deepEqual(ed.camera, { x: 240, y: 200, zoom: 2 });
  ed.moveView(0, 0, 500, 400, 1e6);
  assert.equal(ed.camera.zoom, cam.MAX_ZOOM);
  ed.moveView(0, 0, 500, 400, 1e-9);
  assert.equal(ed.camera.zoom, cam.MIN_ZOOM);
});

test('a tap does not move the view: what its jitter did is held back and dropped', () => {
  const t = new Touches();
  const out = [];
  out.push(...t.down(finger(1, 500, 500, 0)));
  out.push(...t.down(finger(2, 540, 520, 40)));
  out.push(...t.move(finger(1, 503, 502, 80)));
  out.push(...t.move(finger(2, 538, 521, 120)));
  out.push(...t.up(finger(1, 503, 502, 150)));
  out.push(...t.up(finger(2, 538, 521, 200)));
  assert.deepEqual(kinds(out), ['down', 'abort', 'undo']);
  // the same after a pen, where fingers pan
  const p = new Touches();
  p.down({ id: 9, type: 'pen', x: 0, y: 0, time: 0 });
  p.up({ id: 9, type: 'pen', x: 0, y: 0, time: 10 });
  const out2 = [];
  out2.push(...p.down(finger(1, 500, 500, 1000)));
  out2.push(...p.move(finger(1, 503, 501, 1030)));
  out2.push(...p.down(finger(2, 540, 520, 1040)));
  out2.push(...p.move(finger(2, 537, 522, 1080)));
  out2.push(...p.up(finger(1, 503, 501, 1150)));
  out2.push(...p.up(finger(2, 537, 522, 1200)));
  assert.deepEqual(kinds(out2), ['undo']);
});

test('once it is no tap, what was held back of the view is sent as one, and the same in all', () => {
  const ed = setup(), direct = setup();
  const steps = [finger(1, 503, 502, 60), finger(2, 545, 518, 90), finger(1, 506, 500, 110), finger(2, 600, 540, 150), finger(1, 480, 470, 170)];
  const t = new Touches(), u = new Touches();
  for (const x of [t, u]) { x.down(finger(1, 500, 500, 0)); x.down(finger(2, 540, 520, 40)); }
  const got = [];
  for (const s of steps) got.push(...t.move(s));
  // the first three are held back (a tap is still possible), the fourth moves too far
  assert.deepEqual(got.map((v) => v.type), ['view', 'view']);
  for (const v of got) ed.moveView(v.dx, v.dy, v.x, v.y, v.f);
  // as if every move had been sent at once
  u.tap.ok = false;
  for (const s of steps) for (const v of u.move(s)) direct.moveView(v.dx, v.dy, v.x, v.y, v.f);
  for (const k of ['x', 'y', 'zoom']) assert.ok(Math.abs(ed.camera[k] - direct.camera[k]) < 1e-9, k);
});

test('a slow two-finger touch that hardly moves sends its view when it can be no tap, not an undo', () => {
  const t = new Touches();
  t.down(finger(1, 500, 500, 0));
  t.down(finger(2, 540, 520, 40));
  assert.deepEqual(t.move(finger(2, 545, 520, 100)), []);
  const [v, ...rest] = t.up(finger(1, 500, 500, TAP_MS + 100));
  assert.equal(v?.type, 'view');
  assert.ok(v.f > 1);
  assert.deepEqual(rest, []);
  assert.deepEqual(t.up(finger(2, 545, 520, TAP_MS + 120)), []);
});

test('a pen that lands while fingers move the view leaves the view as they moved it', () => {
  const t = new Touches();
  t.down({ id: 9, type: 'pen', x: 0, y: 0, time: 0 });
  t.up({ id: 9, type: 'pen', x: 0, y: 0, time: 10 });
  // a finger panning for a while: meant
  t.down(finger(1, 500, 500, 1000));
  assert.deepEqual(t.move(finger(1, 505, 500, 1030)), []);
  const late = 1000 + PALM_BEFORE_MS + 50;
  assert.deepEqual(kinds(t.down({ id: 9, type: 'pen', x: 0, y: 0, time: late })), ['view', 'down']);
  t.up({ id: 9, type: 'pen', x: 0, y: 0, time: late + 100 });
  t.up(finger(1, 505, 500, late + 200));
  // two fingers pinching, just before the pen: meant too
  t.down(finger(2, 100, 100, 5000));
  t.down(finger(3, 300, 100, 5010));
  assert.equal(t.move(finger(3, 500, 100, 5400))[0].f, 2);
  assert.deepEqual(kinds(t.down({ id: 9, type: 'pen', x: 0, y: 0, time: 5450 })), ['down']);
});

test('a finger alone just before the pen was the hand: the view it panned goes back', () => {
  const t = new Touches();
  t.down({ id: 9, type: 'pen', x: 0, y: 0, time: 0 });
  t.up({ id: 9, type: 'pen', x: 0, y: 0, time: 10 });
  // the palm lands and slides, past a tap, so the view moves…
  t.down(finger(1, 500, 500, 2000));
  const sent = [...t.move(finger(1, 520, 510, 2100)), ...t.move(finger(1, 540, 530, 2350)), ...t.move(finger(1, 545, 532, 2400))];
  assert.deepEqual(kinds(sent), ['mark', 'view', 'view', 'view'], 'the view marked before it first moves');
  const [dx, dy] = sent.slice(1).reduce(([x, y], v) => [x + v.dx, y + v.dy], [0, 0]);
  assert.deepEqual([dx, dy], [45, 32]);
  // …then the pencil writes: the view goes back where it was
  const out = t.down({ id: 9, type: 'pen', x: 100, y: 100, time: 2500 });
  assert.deepEqual(kinds(out), ['back', 'down']);
  // a palm that only jiggled (held back, as a tap might be) moves nothing at all
  t.up({ id: 9, type: 'pen', x: 100, y: 100, time: 2600 });
  t.up(finger(1, 545, 532, 2650));
  t.down(finger(2, 500, 500, 4000));
  assert.deepEqual(t.move(finger(2, 504, 503, 4050)), []);
  assert.deepEqual(kinds(t.down({ id: 9, type: 'pen', x: 100, y: 100, time: 4100 })), ['down']);
});

test('the view a palm panned is put back where it was, also where the pages held it still', () => {
  const ed = new Editor(new Board([makePages({ x: 0, y: 0, w: 793.7, h: 1122.52, n: 3 })]));
  ed.setViewport(800, 600);
  ed.showPage(0);
  const start = ed.camera;
  const t = new Touches();
  let mark = null;
  // as ui.js does
  const run = (as) => {
    for (const a of as) {
      if (a.type === 'view') ed.moveView(a.dx, a.dy, a.x, a.y, a.f);
      else if (a.type === 'mark') mark = ed.camera;
      else if (a.type === 'back') ed.setCamera(mark);
    }
  };
  run(t.move({ id: 9, type: 'pen', x: 0, y: 0, time: 0 })); // a pen was seen
  run(t.down(finger(1, 400, 300, 1000))); // the palm lands
  for (let k = 1; k <= 10; k++) run(t.move(finger(1, 400 + 3 * k, 300 + 10 * k, 1400 + k))); // and drags down: above the first page, held
  assert.ok(Math.abs(ed.camera.y - start.y) < 1e-6, 'no room above the first page');
  run(t.down({ id: 2, type: 'pen', x: 300, y: 300, time: 1500 })); // the pen lands
  for (const k of ['x', 'y', 'zoom']) assert.ok(Math.abs(ed.camera[k] - start[k]) < 1e-6, `${k}: where it was, not 100 px off`);
});

test('fingers landing while the pen hovers over the board are the hand', () => {
  const t = new Touches();
  // a pencil hovering (newer iPads) before it ever touched: a pen is here
  assert.deepEqual(kinds(t.move({ id: 9, type: 'pen', x: 300, y: 300, time: 0 })), ['move']);
  assert.ok(t.penSeen);
  assert.deepEqual(t.down(finger(1, 400, 400, 100)), []);
  assert.deepEqual(t.move(finger(1, 450, 420, 150)), []);
  assert.deepEqual(t.down(finger(2, 420, 380, 160)), [], 'no pinch');
  assert.deepEqual([...t.up(finger(1, 450, 420, 200)), ...t.up(finger(2, 420, 380, 220))], [], 'no undo');
  // the pencil gone a while: one finger pans again
  t.down(finger(3, 100, 100, 100 + 1000));
  assert.equal(t.move(finger(3, 140, 100, 1500))[1].dx, 40);
});

test('an eraser drag taken back gives back what could be redone', () => {
  const a = pen(100, 100), b = pen(100, 200);
  const ed = setup([a]);
  ed.board.commit([], [b]);
  ed.board.undo();
  assert.ok(ed.board.canRedo);
  ed.setTool('eraser');
  ed.pointerDown(at(105, 100));
  assert.equal(ed.board.has(a.id), false);
  assert.equal(ed.board.canRedo, false);
  ed.abort();
  assert.ok(ed.board.has(a.id));
  assert.ok(ed.board.canRedo, 'the three-finger tap can still redo');
  ed.redo();
  assert.ok(ed.board.has(b.id));
  // and an eraser drag that is kept drops it, as any change does
  ed.undo();
  ed.pointerDown(at(105, 100));
  ed.pointerUp(at(105, 100, 30));
  assert.equal(ed.board.canRedo, false);
  ed.undo();
  assert.ok(ed.board.has(a.id));
  assert.equal(ed.board.redoStack.some((s) => 'redo' in s), false, 'a step undone carries no old redo stack');
});

test('a finger that drew a closed shape back to where it began is not taken back by a late second finger', () => {
  const t = new Touches();
  t.down(finger(1, 100, 100, 0));
  // a square, back to the start, over 800 ms
  for (const [x, y, time] of [[200, 100, 200], [200, 200, 400], [100, 200, 600], [100, 100, 800]]) t.move(finger(1, x, y, time));
  assert.deepEqual(kinds(t.down(finger(2, 300, 300, 2000))), ['up']);
});

test('with a pen, fingers landing just after it is lifted are the hand: not heard, no undo', () => {
  const t = new Touches();
  t.down({ id: 9, type: 'pen', x: 0, y: 0, time: 0 });
  t.up({ id: 9, type: 'pen', x: 10, y: 10, time: 100 });
  // a palm's two points, a moment later, briefly
  const out = [...t.down(finger(1, 50, 50, 200)), ...t.down(finger(2, 60, 55, 260)),
    ...t.move(finger(1, 52, 51, 300)), ...t.up(finger(1, 52, 51, 380)), ...t.up(finger(2, 60, 55, 400))];
  assert.deepEqual(out, []);
  // later, a real two-finger tap still undoes
  const tap = [...t.down(finger(3, 50, 50, 2000)), ...t.down(finger(4, 150, 50, 2030)),
    ...t.up(finger(3, 50, 50, 2150)), ...t.up(finger(4, 150, 50, 2160))];
  assert.deepEqual(kinds(tap), ['undo']);
});

test('those told of an undo already see that it can be redone', () => {
  const b = new Board();
  const seen = [];
  b.onChange(() => seen.push([b.canUndo, b.canRedo]));
  b.commit([], [makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 10, 10, 0.5], z: 1 })]);
  b.undo();
  assert.deepEqual(seen.at(-1), [false, true]);
  b.redo();
  assert.deepEqual(seen.at(-1), [true, false]);
});
