// render.js draws on a canvas; here the browser is stood in for (a context that takes any
// call, bitmaps and images that are only their sizes), to check what it keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Renderer, textScale, pdfTextScale, pictureSize, pictureHalvings, pictureFits, blobPictureSize, picturePixels, MAX_PICTURE_SIDE, MAX_PICTURE_PIXELS } from '../src/render.js';
import { Board, makeImage, makeStroke, makeText, transformItem, textRoom } from '../src/board.js';

const anything = () => new Proxy(() => {}, { get: (t, k) => (k in t ? t[k] : anything()), set: () => true, apply: () => anything() });
const ctx = () => anything();
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: ctx }) };
globalThis.requestAnimationFrame ??= () => 0;
let paths = 0;
globalThis.Path2D ??= class { constructor() { paths++; } };
/** Decoded bitmaps: {width, height, closed}. */
const decoded = [];
globalThis.createImageBitmap = async (blob, opts = {}) => {
  const size = pictureSize(new Uint8Array(await blob.arrayBuffer()));
  const b = { width: opts.resizeWidth ?? size.width, height: opts.resizeHeight ?? size.height, closed: false, close() { this.closed = true; } };
  decoded.push(b);
  return b;
};
/** Text images: decoded when `decodeAll` is called. */
let waiting = [];
globalThis.Image = class { decode() { return new Promise((r) => waiting.push(r)); } };
const decodeAll = () => { for (const r of waiting.splice(0)) r(); };
const settle = () => new Promise((r) => setTimeout(r, 0));

function renderer(items, camera = { x: 0, y: 0, zoom: 1 }) {
  const editor = { board: new Board(items), hidden: new Set(), camera, live: () => ({ lasers: [] }), pruneLasers: () => false };
  const r = new Renderer({ width: 1200, height: 800, getContext: ctx }, editor);
  r.background = 'none';
  return r;
}

/** The first bytes of a PNG of w × h. */
function png(w, h) {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

test('a picture\'s size is read from its first bytes, a JPEG\'s as turned by its Exif tag', () => {
  assert.deepEqual(pictureSize(png(4096, 3072)), { width: 4096, height: 3072 });
  assert.deepEqual(pictureSize(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x2c, 0x01, 0x10, 0])), { width: 300, height: 16 });
  const riff = (chunk, body) => Uint8Array.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), ...Buffer.from(chunk), 0, 0, 0, 0, ...body]);
  // VP8: a frame tag, the start code, then 14 bits of width and of height
  assert.deepEqual(pictureSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00, 0, 0])), { width: 320, height: 240 });
  // VP8L: a signature byte, then 14 bits of width − 1 and of height − 1
  const bits = 319 | (239 << 14);
  assert.deepEqual(pictureSize(riff('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255, 0, 0, 0, 0, 0])), { width: 320, height: 240 });
  // VP8X: flags, then 24 bits of width − 1 and of height − 1
  assert.deepEqual(pictureSize(riff('VP8X', [0, 0, 0, 0, 0x3f, 0x01, 0, 0xef, 0, 0])), { width: 320, height: 240 });
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
  const sof = [0xff, 0xc0, 0, 17, 8, 0, 2, 0, 3, 3, ...Array(9).fill(1)];
  assert.deepEqual(pictureSize(Uint8Array.from([0xff, 0xd8, ...sof])), { width: 3, height: 2 });
  assert.deepEqual(pictureSize(Uint8Array.from([0xff, 0xd8, ...app1, ...sof])), { width: 2, height: 3 });
  assert.equal(pictureSize(Uint8Array.from([1, 2, 3])), null);
  assert.equal(pictureSize(png(0, 5)), null);
});

test('a picture is decoded halved as often as it can be for the scale it is drawn at', () => {
  const it = makeImage({ x: 0, y: 0, w: 4096, h: 3072, asset: 'a' });
  assert.equal(pictureHalvings(4096, 3072, it, 1), 0);
  assert.equal(pictureHalvings(4096, 3072, it, 2), 0);
  assert.equal(pictureHalvings(4096, 3072, it, 0.5), 1);
  assert.equal(pictureHalvings(4096, 3072, it, 0.3), 1);
  assert.equal(pictureHalvings(4096, 3072, it, 0.03), 5);
  // never below a pixel
  assert.equal(pictureHalvings(4096, 3072, it, 1e-9), 11);
  // an item drawn smaller than its picture
  assert.equal(pictureHalvings(4096, 3072, makeImage({ x: 0, y: 0, w: 400, h: 300, asset: 'a' }), 1), 3);
});

test('pictures seen from afar are decoded small, and those decoded are kept within a budget', async () => {
  decoded.length = 0;
  const items = [], blobs = new Map();
  for (let k = 0; k < 40; k++) {
    blobs.set(`a${k}`, new Blob([png(4096, 3072)]));
    items.push(makeImage({ x: k * 5000, y: 0, w: 4096, h: 3072, asset: `a${k}`, z: k }));
  }
  const r = renderer(items, { x: -100, y: -100, zoom: 0.005 });
  r.loadAsset = async (id) => blobs.get(id);
  // tiles are drawn within a time budget per frame: draw until all are (fewer frames when the machine is busy)
  const drawUntil = async (done) => { for (let n = 0; n < 500 && !done(); n++) { r.draw(); await settle(); } };
  await drawUntil(() => decoded.length >= 40);
  assert.equal(decoded.length, 40);
  // drawn 20 pixels wide (in tiles of at most twice that): halved 7 times, 32 × 24
  assert.ok(decoded.every((b) => b.width === 32 && b.height === 24), JSON.stringify(decoded[0]));
  // the board's picture: as small
  r.thumbnail();
  for (let n = 0; n < 3; n++) { r.draw(); await settle(); }
  assert.ok(decoded.every((b) => b.width <= 32), decoded.map((b) => b.width).join());
  // each seen close up in turn: the least recently drawn are let go
  decoded.length = 0;
  for (let k = 0; k < 40; k++) {
    r.editor.camera = { x: k * 5000, y: 0, zoom: 1 };
    await drawUntil(() => decoded.filter((b) => b.width === 4096).length > k);
  }
  assert.ok(decoded.filter((b) => b.width === 4096).length >= 40);
  assert.ok(r.bitmapBytes <= 256 * 2 ** 20 + 2 * 4096 * 3072 * 4, `${r.bitmapBytes / 2 ** 20} MiB kept`);
  assert.equal(r.bitmapBytes, [...r.bitmaps.values()].reduce((a, b) => a + b.bytes, 0));
  assert.ok([...r.bitmaps.values()].every((b) => !b.bitmap?.closed));
  assert.ok(decoded.some((b) => b.closed));
  // and the one on screen is kept
  assert.ok(!r.pictureFor(items[39], 1).bitmap.closed);
  r.forgetBitmaps();
  assert.equal(r.bitmapBytes, 0);
});

test('a picture being decoded at a new size is drawn meanwhile from one decoded already', async () => {
  const r = renderer([makeImage({ x: 0, y: 0, w: 4096, h: 3072, asset: 'p' })]);
  r.loadAsset = async () => new Blob([png(4096, 3072)]);
  r.pictureFor(r.editor.board.items.values().next().value, 0.25);
  await settle(); await settle();
  const it = [...r.editor.board.items.values()][0];
  for (let n = 0; n < 3; n++) { r.pictureFor(it, 0.25); await settle(); }
  const small = r.pictureFor(it, 0.25);
  assert.equal(small.done, true);
  assert.equal(small.bitmap.width, 1024);
  const near = r.pictureFor(it, 1);
  assert.equal(near.done, false);
  assert.equal(near.bitmap, small.bitmap);
});

test('a picture that cannot be decoded at full size is drawn halved, not missing', async () => {
  const decode = globalThis.createImageBitmap;
  // out of memory but halved
  globalThis.createImageBitmap = async (blob, opts = {}) => {
    if (!opts.resizeWidth) throw new Error('oom');
    return decode(blob, opts);
  };
  try {
    const it = makeImage({ x: 0, y: 0, w: 4000, h: 4000, asset: 'big' });
    const r = renderer([it]);
    r.loadAsset = async () => new Blob([png(4000, 4000)]);
    const until = async (f) => { for (let n = 0; n < 10 && !f(); n++) await settle(); return f(); };
    r.pictureFor(it, 0.25);
    const far = await until(() => r.pictureFor(it, 0.25).done && r.pictureFor(it, 0.25));
    assert.equal(far.bitmap.width, 1000);
    r.pictureFor(it, 1); // fails at full size
    const near = await until(() => r.pictureFor(it, 1).done && r.pictureFor(it, 1));
    assert.ok(near.bitmap, 'not missing');
    assert.equal(near.bitmap.width, 2000, 'the finest size it decodes at');
    assert.equal(r.pictureFor(it, 0.25).bitmap, far.bitmap, 'and the smaller one still used');
    // no bytes at all: missing
    const gone = makeImage({ x: 0, y: 0, w: 10, h: 10, asset: 'gone' });
    const r2 = renderer([gone]);
    assert.ok(await until(() => r2.pictureFor(gone, 1).done));
    assert.equal(r2.pictures.get('gone').state, 'missing');
  } finally {
    globalThis.createImageBitmap = decode;
  }
});

test('a picture too big to decode, or of a size that cannot be read, is drawn as missing and never decoded', async () => {
  assert.ok(pictureFits({ width: 4096, height: 4096 }) && pictureFits({ width: MAX_PICTURE_SIDE, height: MAX_PICTURE_PIXELS / MAX_PICTURE_SIDE }));
  assert.ok(!pictureFits({ width: 40000, height: 40000 }) && !pictureFits({ width: MAX_PICTURE_SIDE + 1, height: 1 }));
  assert.ok(!pictureFits({ width: 6000, height: 6000 }), 'each side fits, the pixels in all do not');
  assert.ok(!pictureFits(null));
  // a JPEG coded in a way jpegInfo does not take (arithmetic, SOF9) still has its size read
  const sof9 = [0xff, 0xc9, 0, 11, 8, 0x9c, 0x40, 0x9c, 0x40, 1, 1, 0x11, 0];
  assert.deepEqual(pictureSize(Uint8Array.from([0xff, 0xd8, ...sof9])), { width: 40000, height: 40000 });
  // and a JPEG with more than 256 KB before its frame header, read whole
  const app = [0xff, 0xe2, 0xff, 0xff, ...Array(0xfffd).fill(0)];
  const far = new Blob([Uint8Array.from([0xff, 0xd8, ...app, ...app, ...app, ...app, ...app, ...sof9])]);
  assert.equal(far.size > 2 ** 18, true);
  assert.deepEqual(await blobPictureSize(far), { width: 40000, height: 40000 });
  for (const bytes of [png(40000, 40000), Uint8Array.from([0xff, 0xd8, ...sof9]), Uint8Array.from([1, 2, 3])]) {
    const it = makeImage({ x: 0, y: 0, w: 100, h: 100, asset: 'b' });
    const r = renderer([it]);
    r.loadAsset = async () => new Blob([bytes]);
    decoded.length = 0;
    r.pictureFor(it, 1);
    await settle(); await settle();
    assert.deepEqual(r.pictureFor(it, 1), { bitmap: null, done: true });
    assert.equal(decoded.length, 0, 'not decoded');
  }
  assert.equal(await picturePixels(new Blob([png(40000, 40000)]), 4096), null, 'nor for a .pdf');
});

test('a text box at a new scale is drawn from its image at another until its own is drawn', async () => {
  waiting = [];
  const it = makeText({ x: 0, y: 0, text: 'Hello $x^2$', size: 24, color: '#000000', w: 100, h: 30 });
  const r = renderer([it]);
  assert.equal(r.textImage(it, 1), null);
  decodeAll();
  await settle();
  const one = r.textImage(it, 1);
  assert.ok(one);
  // past a power of two (zooming in, or scaling a selection): the old one until the new is drawn
  assert.equal(r.textImage(it, 1.1), one);
  decodeAll();
  await settle();
  const two = r.textImage(it, 1.1);
  assert.ok(two && two !== one);
  // not another surface's
  r.surface = 'blackboard';
  assert.equal(r.textImage(it, 1), null);
});

test('a text box moved, turned or scaled is drawn at once from the image it had', async () => {
  waiting = [];
  const it = makeText({ id: 't', x: 0, y: 0, text: 'Hello $x^2$', size: 24, color: '#000000', w: 100, h: 30 });
  const r = renderer([it]);
  r.textImage(it, 1);
  decodeAll();
  await settle();
  const one = r.textImage(it, 1);
  assert.ok(one);
  const moved = transformItem(it, 1, 10, 0);
  r.editor.board.commit([it], [moved]);
  assert.equal(r.textImage(moved, 1), one, 'moved: the same look, the same image');
  const turned = transformItem(moved, 1, 0, 0, 30);
  assert.equal(r.textImage(turned, 1), one, 'turned');
  assert.equal(waiting.length, 0, 'nothing drawn again');
  // scaled: drawn again, the old one stretched meanwhile
  const big = transformItem(turned, 1.5, 0, 0);
  assert.equal(r.textImage(big, 1), one);
  assert.equal(waiting.length, 1);
  decodeAll();
  await settle();
  assert.ok(r.textImage(big, 1) && r.textImage(big, 1) !== one);
  // other text: not another's image
  assert.equal(r.textImage({ ...big, text: 'Bye' }, 1), null);
});

test('text boxes\' images are kept within a budget, those just drawn besides', async () => {
  waiting = [];
  // far off the screen: drawn by no tile
  const items = Array.from({ length: 12 }, (_, k) => makeText({ x: 1e6, y: k * 2000, text: `box ${k}`, size: 24, color: '#000000', w: 900, h: 900 }));
  const r = renderer(items);
  for (const it of items) r.textImage(it, 4);
  decodeAll();
  await settle();
  // kept through the frame that draws them, then trimmed
  r.draw();
  r.draw();
  assert.ok(r.textBytes <= 128 * 2 ** 20, `${r.textBytes / 2 ** 20} MiB kept`);
  assert.ok(r.texts.size < items.length);
  assert.equal(r.textBytes, [...r.texts.values()].reduce((a, m) => a + m.bytes, 0));
  // the last drawn are those kept
  assert.ok(r.textImage(items.at(-1), 4));
});

test('a text box\'s image is a power of two pixels a unit, never over 4096 a side', () => {
  assert.equal(textScale(1, [100, 50]), 1);
  assert.equal(textScale(1.5, [100, 50]), 2);
  assert.equal(textScale(0.3, [200, 50]), 0.5);
  assert.equal(textScale(1.5, [4014, 3960]), 1);
  assert.equal(textScale(3, [1264, 1010]), 2);
  assert.equal(textScale(1, [10000, 10]), 0.25);
  for (const [scale, room] of [[1.5, [4014, 3960]], [3, [1264, 1010]], [64, [33, 20]], [0.7, [5000, 100]]]) {
    assert.ok(Math.max(...room) * textScale(scale, room) <= 4096, `${scale} ${room}`);
  }
});

test('a text box in a .pdf is four pixels a unit, on a canvas iOS can hold', () => {
  assert.equal(pdfTextScale(textRoom({ size: 24, w: 100, h: 30 })), 4);
  for (const room of [textRoom({ size: 48, w: 900, h: 1250 }), [1151, 1267], [4097, 4097], [20000, 10], [8193, 3000], [1, 1e7]]) {
    const s = pdfTextScale(room);
    const [w, h] = room.map((v) => Math.ceil(v * s));
    assert.ok(w * h <= 4096 * 4096 && w <= 8192 && h <= 8192 && s > 0, `${room}: ${w} × ${h}`);
    assert.ok(w * h > 0.99 * Math.min(16 * room[0] * room[1], 4096 * 4096) || w >= 8191 || h >= 8191, `${room}: no smaller than it need be`);
  }
});

test('zoomed out, a text box is not laid out again once its image is 64 pixels on its long side', () => {
  assert.equal(textScale(0.3, [100, 50]), 1);
  const levels = new Set([1, 0.5, 0.25, 0.125, 1 / 16, 1 / 32, 1 / 64].map((s) => textScale(s, [139, 40])));
  assert.deepEqual([...levels], [1, 0.5]);
  for (const [scale, room] of [[0.001, [100, 50]], [1e-6, [5000, 100]], [0.01, [0, 0]], [0.5, [3, 2]]]) {
    const px = Math.max(...room, 1) * textScale(scale, room);
    assert.ok(px >= 64 && px <= 4096, `${scale} ${room}: ${px}`);
  }
});

test('a stroke drawn small at a scale that keeps changing is simplified once, not every frame', () => {
  const pts = [];
  for (let k = 0; k < 300; k++) pts.push(k * 3, Math.sin(k / 5) * 40, 0.5);
  const it = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts });
  const r = renderer([it]);
  const before = paths;
  // a selection being scaled at low zoom: f a little different every frame
  for (let k = 0; k < 60; k++) r.drawItem(ctx(), it, 0.1 * (1 + k * 0.003));
  assert.ok(paths - before <= 2, `${paths - before} paths made`);
});

test('just zoomed out, a tile not drawn yet is stood in for by the finer ones kept', () => {
  const items = [];
  for (let k = 0; k < 600; k++) items.push(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [(k % 30) * 40, Math.floor(k / 30) * 40, 0.5, (k % 30) * 40 + 30, Math.floor(k / 30) * 40 + 30, 0.5] }));
  const r = renderer(items);
  // the screen's drawImage calls, recorded
  const drawn = [];
  const screen = anything();
  r.ctx = new Proxy(screen, { get: (t, k) => (k === 'drawImage' ? (img, ...rest) => drawn.push([img, ...rest]) : screen[k]) });
  const now = performance.now;
  try {
    performance.now = () => 0;
    r.draw(); // zoom 1, given all the time it takes: every tile drawn
    const tiles = new Set([...r.tiles.values()].map((t) => t.canvas).filter(Boolean));
    assert.ok(tiles.size > 10);
    drawn.length = 0;
    r.editor.camera = { x: 0, y: 0, zoom: 0.49 };
    let calls = 0;
    performance.now = () => (calls++ < 2 ? 0 : 100); // past the budget after the first tile
    r.draw();
    const stood = drawn.filter(([img]) => tiles.has(img));
    assert.ok(stood.length >= tiles.size - 4, `${stood.length} of ${tiles.size} finer tiles drawn`);
  } finally {
    performance.now = now;
  }
});

test('the board is shown exactly the size it is drawn for', () => {
  // in CSS units (100vw × 100vh) it could be stretched: on an iPad, 100vh is taller than the
  // window while Safari's bars show, and the line would sit below the pencil
  const canvas = { width: 0, height: 0, style: {}, getContext: ctx };
  const editor = { board: new Board([]), hidden: new Set(), camera: { x: 0, y: 0, zoom: 1 }, live: () => ({ lasers: [] }), pruneLasers: () => false };
  const r = new Renderer(canvas, editor);
  r.resize(1024, 702.5, 2);
  assert.deepEqual([canvas.width, canvas.height, canvas.style.width, canvas.style.height], [2048, 1405, '1024px', '702.5px']);
  assert.ok(!/100v[wh]/.test(readFileSync(new URL('../src/app.css', import.meta.url), 'utf8').match(/\.board \{[^}]*\}/)[0]), 'no size in CSS units');
});
