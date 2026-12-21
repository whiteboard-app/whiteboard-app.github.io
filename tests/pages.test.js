import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A4, PAGE_FORMATS, NOTEBOOK_GAP, MAX_PAGES, notebookOf, formatOf, pageRect, pageRects, columnBox, pageIndexAt, pageAt, ontoPage, clipToPages, limitView, fitPage, pagesAround, intoArea, outOfArea, pagesOf, pageInView, MIN_PAGE_SIZE } from '../src/pages.js';
import { checkItem } from '../src/sync.js';
import { MAX_ZOOM } from '../src/camera.js';
import { Board, makePages, makeStroke, makeText, makeFrame, makeImage, plain, drawOrder } from '../src/board.js';
import { Editor } from '../src/editor.js';
import { readItem, toSVG, fromSVG } from '../src/svgfile.js';
import { pdfPages } from '../src/pdf.js';
import { readFileSync, readdirSync } from 'node:fs';

const nb3 = () => makePages({ id: 'pages1', x: 0, y: 0, w: 800, h: 1000, n: 3 });
const step = 1000 + NOTEBOOK_GAP;

test('pages are a column of equal sheets; a point belongs to the page it is nearest', () => {
  const nb = nb3();
  assert.deepEqual(pageRect(nb, 1), [0, step, 800, step + 1000]);
  assert.equal(pageRects(nb).length, 3);
  assert.deepEqual(columnBox(nb), [0, 0, 800, 3 * step - NOTEBOOK_GAP]);
  assert.deepEqual(nb.bbox, columnBox(nb));
  assert.equal(pageIndexAt(nb, -500), 0);
  assert.equal(pageIndexAt(nb, 1000 + NOTEBOOK_GAP / 2 - 1), 0, 'the upper half of the gap is page 1’s');
  assert.equal(pageIndexAt(nb, 1000 + NOTEBOOK_GAP / 2 + 1), 1);
  assert.equal(pageIndexAt(nb, 1e9), 2);
  assert.equal(pageAt(nb, 400, 500), 0);
  assert.equal(pageAt(nb, 400, 1010), -1, 'in the gap');
  assert.equal(pageAt(nb, 900, 500), -1, 'beside the page');
  assert.deepEqual(ontoPage(nb, 900, 1010), [800, 1000]);
  assert.deepEqual(ontoPage(nb, 100, 200), [100, 200]);
  assert.deepEqual(PAGE_FORMATS.a4, [A4.w, A4.h]);
  assert.equal(formatOf(makePages({ x: 0, y: 0, w: A4.h, h: A4.w, n: 1 })), 'a4-landscape');
  assert.equal(formatOf(nb), null);
  // two (two peers made pages at once): the smallest id, everywhere
  assert.equal(notebookOf([makePages({ id: 'b', x: 0, y: 0, w: 1, h: 1, n: 1 }), makePages({ id: 'a', x: 0, y: 0, w: 1, h: 1, n: 1 })]).id, 'a');
  assert.equal(notebookOf([]), null);
});

test('a stroke is cut at the pages’ edges, the pressure there taken between', () => {
  const nb = nb3();
  // from the page out to the right, and back in
  const pieces = clipToPages([100, 100, 0.2, 1000, 100, 0.8, 1000, 300, 0.8, 100, 300, 0.4], nb);
  assert.deepEqual(pieces, [[100, 100, 0.2, 800, 100, 0.67], [800, 300, 0.71, 100, 300, 0.4]]);
  // down across the gap: a piece on each page
  const down = clipToPages([400, 900, 0.5, 400, 1200, 0.5], nb);
  assert.deepEqual(down, [[400, 900, 0.5, 400, 1000, 0.5], [400, step, 0.5, 400, 1200, 0.5]]);
  // wholly off the pages: nothing; a dot on a page: kept
  assert.deepEqual(clipToPages([900, 100, 0.5, 950, 100, 0.5], nb), []);
  assert.deepEqual(clipToPages([10, 10, 0.5], nb), [[10, 10, 0.5]]);
  assert.deepEqual(clipToPages([900, 10, 0.5], nb), []);
  // wholly on a page: as it was
  const on = [10, 10, 0.5, 20, 20, 0.6, 30, 10, 0.7];
  assert.deepEqual(clipToPages(on, nb), [on]);
});

test('the view keeps on the pages, zoomed out no further than a page as wide as the window', () => {
  const nb = nb3(); // 800 wide; window 1000 × 800: least zoom (1000 - 32) / 800
  const least = (1000 - 32) / 800;
  const out = limitView({ x: 0, y: -5000, zoom: 0.2 }, nb, 1000, 800);
  assert.equal(out.zoom, least, 'zoomed out no further');
  assert.ok(Math.abs(out.x + 500 / least - 400) < 1e-9, 'the page in the middle, its sides at the window’s');
  assert.ok(Math.abs(out.y - (0 - 16 / least)) < 1e-9, 'no higher than the first page’s top');
  const far = limitView({ x: 50000, y: 50000, zoom: 2 }, nb, 1000, 800);
  assert.ok(Math.abs(far.x + 1000 / 2 - (800 + 16 / 2)) < 1e-9, 'its right side at the pages’ right (and the margin)');
  const bottom = 3 * 1000 + 2 * NOTEBOOK_GAP;
  assert.ok(Math.abs(far.y + 800 / 2 - (bottom + 8)) < 1e-9, 'its bottom at the last page’s bottom');
  const near = { x: 100, y: 100, zoom: 2 };
  assert.equal(limitView(near, nb, 1000, 800), near, 'on the pages: unchanged');
  const f = fitPage(nb, 1, 1000, 800);
  assert.equal(f.zoom, (1000 - 32) / 800);
  assert.ok(Math.abs(f.x + 500 / f.zoom - 400) < 1e-9, 'the page in the middle');
  assert.ok(f.y < step && f.y > step - 20, 'its top at the top');
});

test('pages for a board that had none cover what is on it', () => {
  assert.deepEqual(pagesAround(null), { x: -A4.w / 2, y: -A4.h / 2, w: A4.w, h: A4.h, n: 1 });
  const p = pagesAround([100, 200, 300, 200 + 3000], 'a4');
  assert.deepEqual([p.x, p.y, p.n], [52, 152, 3]);
  assert.equal(pagesAround([0, 0, 10, 1e9]).n, MAX_PAGES);
});

test('the pages item is read like any item, within limits, and is no item to draw, select or find', () => {
  const nb = nb3();
  assert.deepEqual(plain(nb), { kind: 'pages', id: 'pages1', x: 0, y: 0, w: 800, h: 1000, n: 3, z: 0 });
  const back = readItem(plain(nb), 0);
  assert.deepEqual([back.kind, back.n, back.w], ['pages', 3, 800]);
  for (const bad of [{ n: 0 }, { n: 1.5 }, { n: MAX_PAGES + 1 }, { w: -1 }, { h: 1e7 }, { x: Infinity }]) assert.equal(readItem({ ...plain(nb), ...bad }, 0), null, JSON.stringify(bad));
  const s = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [10, 10, 0.5, 20, 20, 0.5] });
  const board = new Board([nb, s]);
  assert.equal(board.pages(), nb);
  assert.deepEqual(board.query([-1e6, -1e6, 1e6, 1e6]).map((it) => it.id), [s.id], 'not found by place');
  assert.deepEqual(drawOrder(board.all()).map((it) => it.id), [s.id]);
  assert.deepEqual(board.bounds(), s.bbox, 'what is on the board, not the pages');
  board.commit([nb], []);
  assert.equal(board.pages(), null);
  board.undo();
  assert.equal(board.pages().id, nb.id);
  const ed = new Editor(board);
  ed.setViewport(1000, 800);
  ed.selectAll();
  assert.deepEqual([...ed.selection], [s.id], 'select all leaves the pages out');
});

test('a pages item’s sizes must be numbers, and a page no smaller than MIN_PAGE_SIZE', () => {
  const nb = plain(nb3());
  for (const bad of [{ w: '800' }, { h: '1e6' }, { w: [500] }, { h: true }, { w: 0.001 }, { h: MIN_PAGE_SIZE - 1 }]) {
    assert.equal(readItem({ ...nb, ...bad }, 0), null, JSON.stringify(bad));
    assert.equal(checkItem({ ...nb, ...bad }, 'p0'), null, 'nor from a peer: ' + JSON.stringify(bad));
  }
  assert.equal(readItem({ ...nb, w: MIN_PAGE_SIZE, h: MIN_PAGE_SIZE }, 0).w, MIN_PAGE_SIZE);
});

test('narrow pages never hold the view zoomed in past MAX_ZOOM', () => {
  const nb = makePages({ x: 0, y: 0, w: MIN_PAGE_SIZE, h: MIN_PAGE_SIZE, n: 1 });
  assert.equal(limitView({ x: 0, y: 0, zoom: 1 }, nb, 1200, 800).zoom, MAX_ZOOM);
  const ed = new Editor(new Board([nb]));
  ed.setViewport(1200, 800);
  ed.zoomToFit();
  assert.ok(ed.camera.zoom <= MAX_ZOOM, String(ed.camera.zoom));
});

test('files keep the pages, and show them as sheets; the .pdf has a page per page', () => {
  const nb = nb3();
  const t = makeText({ x: 100, y: step + 100, text: 'two', size: 20, color: '#000000', w: 40, h: 24 });
  const svg = toSVG([nb, t], { name: 'n' });
  assert.equal((svg.match(/<rect /g) ?? []).length, 1 + 3, 'the desk and three sheets');
  const read = fromSVG(svg, { keep: true });
  assert.equal(notebookOf(read.items)?.n, 3);
  const pages = pdfPages([nb, t, makeFrame({ x: 0, y: 0, w: 10, h: 10, name: 'f', order: 1 })]);
  assert.deepEqual(pages.map((p) => [p.y, p.w, p.h, p.name]), [[0, 800, 1000, 'Page 1'], [step, 800, 1000, 'Page 2'], [2 * step, 800, 1000, 'Page 3']]);
  assert.equal(pdfPages([nb, t], { slides: false }).length, 1, 'a selection is one page');
});

function notebook(items = [], n = 3) {
  const ed = new Editor(new Board([makePages({ id: 'nb', x: 0, y: 0, w: 800, h: 1000, n }), ...items]));
  ed.setViewport(1000, 800);
  ed.showPage(0);
  return ed;
}
const ink = (y, id) => makeStroke({ id, tool: 'pen', color: '#000000', size: 2, pts: [100, y, 0.5, 200, y, 0.5] });
const ys = (ed) => Object.fromEntries([...ed.board.items.values()].filter((it) => it.kind === 'stroke').map((it) => [it.id, it.pts[1]]));

test('pages are added, moved and deleted with what is on them, each one undo step', () => {
  const ed = notebook([ink(100, 'a'), ink(step + 100, 'b'), ink(2 * step + 100, 'c')]);
  ed.showPage(0);
  ed.addPage();
  assert.equal(ed.board.pages().n, 4);
  assert.equal(ed.currentPage(), 1, 'the new page is shown');
  assert.deepEqual(ys(ed), { a: 100, b: 2 * step + 100, c: 3 * step + 100 });
  ed.undo();
  assert.equal(ed.board.pages().n, 3);
  assert.deepEqual(ys(ed), { a: 100, b: step + 100, c: 2 * step + 100 });
  // page 1 (with b) down to the end
  ed.showPage(1);
  ed.movePage(1);
  assert.deepEqual(ys(ed), { a: 100, b: 2 * step + 100, c: step + 100 });
  assert.equal(ed.currentPage(), 2, 'the view goes with the page');
  ed.undo();
  assert.deepEqual(ys(ed), { a: 100, b: step + 100, c: 2 * step + 100 });
  // delete page 1: b goes, c moves up
  ed.showPage(1);
  ed.deletePage();
  assert.equal(ed.board.pages().n, 2);
  assert.deepEqual(ys(ed), { a: 100, c: step + 100 });
  ed.undo();
  assert.equal(ed.board.pages().n, 3);
  assert.deepEqual(ys(ed), { a: 100, b: step + 100, c: 2 * step + 100 });
  // the last page stays: only what is on it goes
  const one = notebook([ink(100, 'a')], 1);
  one.deletePage();
  assert.equal(one.board.pages().n, 1);
  assert.deepEqual(ys(one), {});
});

test('a page is added at any place (before the first, between two, after the last), and any page deleted', () => {
  const ed = notebook([ink(100, 'a'), ink(step + 100, 'b'), ink(2 * step + 100, 'c')]);
  ed.addPage(0);
  assert.deepEqual(ys(ed), { a: step + 100, b: 2 * step + 100, c: 3 * step + 100 }, 'before the first: all move down');
  assert.equal(ed.currentPage(), 0, 'the new page is shown');
  ed.undo();
  ed.addPage(3);
  assert.deepEqual(ys(ed), { a: 100, b: step + 100, c: 2 * step + 100 }, 'after the last: nothing moves');
  assert.equal(ed.currentPage(), 3);
  ed.undo();
  ed.addPage(2);
  assert.deepEqual(ys(ed), { a: 100, b: step + 100, c: 3 * step + 100 });
  ed.undo();
  // deleting a page above the one in view: the same page stays in view
  ed.showPage(2);
  const seen = ed.currentPage();
  ed.deletePage(0);
  assert.deepEqual(ys(ed), { b: 100, c: step + 100 });
  assert.equal(seen, 2);
  assert.equal(ed.currentPage(), 1, 'c’s page, now the second, still in view');
  // deleting one below it: the view stays
  ed.showPage(0);
  const cam = ed.camera;
  ed.deletePage(1);
  assert.equal(ed.camera, cam);
  ed.deletePage(7);
  assert.equal(ed.board.pages().n, 1, 'no such page: nothing');
});

test('deleting the first or last page leaves what is off the pages, above, below or beside them', () => {
  const side = makeStroke({ id: 's', tool: 'pen', color: '#000000', size: 2, pts: [5000, 100, 0.5, 5100, 100, 0.5] });
  const items = () => [ink(-50000, 'up'), ink(-10, 'near'), ink(100, 'a'), side, ink(step + 100, 'b'), ink(2 * step + 100, 'c'), ink(2 * step + 1010, 'gap'), ink(100000, 'down')];
  const ed = notebook(items());
  ed.deletePage(2);
  assert.deepEqual(ys(ed), { up: -50000, near: -10, a: 100, s: 100, b: step + 100, down: 100000 - step }, 'c and what is within half a gap below it go; what is far below moves up with the pages');
  ed.undo();
  ed.deletePage(0);
  assert.deepEqual(ys(ed), { up: -50000, s: 100, b: 100, c: step + 100, gap: step + 1010, down: 100000 - step }, 'a and what is within half a gap above it go; what is far above, or beside, stays');
  ed.undo();
  // adding and moving pages keep taking the nearest page's things with it
  ed.addPage(3);
  assert.equal(ys(ed).down, 100000, 'after the last: nothing moves');
  ed.undo();
  ed.addPage(2);
  assert.deepEqual([ys(ed).c, ys(ed).gap, ys(ed).down], [3 * step + 100, 3 * step + 1010, 100000 + step]);
  ed.undo();
  ed.showPage(2);
  ed.movePage(-1);
  assert.deepEqual([ys(ed).c, ys(ed).b, ys(ed).down], [step + 100, 2 * step + 100, 100000 - step]);
});

test('the text tool on a picture off the pages starts no text box there', () => {
  const bottom = 1000, gy = 1000 + NOTEBOOK_GAP / 2; // in the gap between pages 1 and 2
  const pic = makeImage({ id: 'pic', x: 200, y: bottom - 100, w: 400, h: 300, asset: 'a'.repeat(64), z: 1 });
  const ed = notebook([pic], 2);
  ed.setCamera({ x: 0, y: bottom - 400, zoom: 1 });
  ed.setTool('text');
  const c = ed.camera, at = (wx, wy) => ({ x: (wx - c.x) * c.zoom, y: (wy - c.y) * c.zoom, pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1 });
  const edits = [];
  ed.on((k, d) => { if (k === 'edit') edits.push(d); });
  ed.pointerDown(at(400, gy));
  ed.pointerUp({ ...at(400, gy), buttons: 0 });
  assert.deepEqual(edits, [], 'in the gap: none');
  ed.pointerDown(at(400, bottom - 50));
  ed.pointerUp({ ...at(400, bottom - 50), buttons: 0 });
  assert.equal(edits.length, 1, 'on the page, over the picture: one');
});

test('on pages, ink is cut at their edges, text is written only on them, pictures land on them', () => {
  const ed = notebook();
  ed.setTool('pen');
  const c = ed.camera, at = (wx, wy) => ({ x: (wx - c.x) * c.zoom, y: (wy - c.y) * c.zoom, pressure: 0.5, pointerType: 'mouse', button: 0, buttons: 1 });
  ed.pointerDown(at(700, 100));
  for (let x = 720; x <= 900; x += 20) ed.pointerMove(at(x, 100));
  ed.pointerUp({ ...at(900, 100), buttons: 0 });
  const [s] = ed.board.all().filter((it) => it.kind === 'stroke');
  assert.ok(Math.max(...s.pts.filter((_, i) => i % 3 === 0)) <= 800, 'cut at the edge');
  let edits = 0;
  ed.on((k) => { if (k === 'edit') edits++; });
  ed.setTool('text');
  ed.pointerDown(at(850, 100));
  assert.equal(edits, 0, 'beside the page: no text box');
  ed.pointerDown(at(400, 100));
  assert.equal(edits, 1);
  const [pic] = ed.insertImages([{ asset: 'a'.repeat(64), w: 100, h: 100 }], [5000, 5000]);
  assert.ok(pic.x + pic.w / 2 <= 800 && pic.y + pic.h / 2 <= 3 * step, 'onto the nearest page');
});

test('the editor offers no way to change what a board is made of: infinite, or pages of one format', () => {
  for (const m of ['setPages', 'setPageFormat']) assert.equal(typeof Editor.prototype[m], 'undefined', m);
});

test('a PDF imported into pages comes in as new pages after the one in view, fitted', () => {
  const ed = notebook([ink(step + 100, 'b')], 2);
  ed.showPage(0);
  const pics = ed.insertPages([{ asset: 'a'.repeat(64), w: 1600, h: 1000 }, { asset: 'b'.repeat(64), w: 400, h: 500 }]);
  assert.equal(ed.board.pages().n, 4);
  assert.deepEqual(ys(ed), { b: 3 * step + 100 }, 'what was after moves down');
  assert.equal(ed.board.all().filter((it) => it.kind === 'frame').length, 0, 'no frames: the pages are the pages');
  assert.deepEqual([pics[0].w, pics[0].h, pics[0].x], [800, 500, 0], 'as wide as the page');
  assert.ok(pics[0].y > step && pics[0].y + pics[0].h < step + 1000);
  assert.deepEqual([pics[1].w, pics[1].h], [800, 1000]);
  ed.undo();
  assert.equal(ed.board.pages().n, 2);
});

test('every module of the page parses (an import that clashes is a SyntaxError only a browser would see)', async () => {
  for (const f of readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js'))) {
    try { await import(`../src/${f}`); } catch (e) { assert.ok(!(e instanceof SyntaxError), `${f}: ${e.message}`); }
  }
  assert.ok(readFileSync(new URL('../sw.js', import.meta.url), 'utf8').includes("'src/pages.js'"));
});

test('with the pages pane open, the pages are fitted and kept in the room right of it', () => {
  const ed = notebook();
  const full = ed.camera;
  assert.equal(full.zoom, (1000 - 32) / 800);
  ed.setInset(200);
  const least = (800 - 32) / 800;
  assert.equal(ed.camera.zoom, least, 'a page as wide as the room left: zoomed out to fit');
  const left = (cam) => (0 - cam.x) * cam.zoom; // the pages' left edge on the screen
  assert.ok(Math.abs(left(ed.camera) - (200 + 16)) < 1e-9, 'the page’s left edge just right of the pane');
  assert.equal(ed.currentPage(), 0, 'the same page');
  ed.showPage(1);
  assert.ok(Math.abs(left(ed.camera) - 216) < 1e-9, 'showing a page: beside the pane');
  ed.setCamera({ x: -5000, y: ed.camera.y, zoom: 2 });
  assert.ok(Math.abs(left(ed.camera) - 216) < 1e-9, 'scrolled left: the pages’ edge stops beside the pane');
  ed.setInset(0);
  assert.equal(ed.camera.zoom, 2, 'a zoom of its own is kept when the pane goes');
  ed.showPage(0);
  ed.setInset(200);
  ed.setInset(0);
  assert.equal(ed.camera.zoom, full.zoom, 'fitted, it fits the window again');
});

test('a resize keeps the view within the pages’ limits in the new size', () => {
  const ed = notebook();
  ed.setViewport(400, 800);
  ed.setCamera({ x: 0, y: 0, zoom: 0.01 });
  const narrow = ed.camera.zoom;
  ed.setViewport(1600, 900);
  const nb = ed.board.pages();
  assert.deepEqual(ed.camera, limitView(ed.camera, nb, 1600, 900));
  assert.ok(ed.camera.zoom > narrow, 'zoomed in: no page narrower than the wider window');
});

test('a camera for the room right of the pane, and back; the pages a box reaches', () => {
  const c = { x: 10, y: 20, zoom: 2 };
  assert.deepEqual(intoArea(c, 100), { x: 60, y: 20, zoom: 2 });
  assert.deepEqual(outOfArea(intoArea(c, 100), 100), c);
  assert.equal(intoArea(c, 0), c);
  const nb = nb3();
  assert.deepEqual(pagesOf(nb, [0, 10, 5, 20]), [0, 0]);
  assert.deepEqual(pagesOf(nb, [0, 900, 5, step + 10]), [0, 1]);
  assert.deepEqual(pagesOf(nb, [0, -500, 5, 9e9]), [0, 2], 'off the pages: the nearest');
});

test('the page in view is the one most of which shows (the upper of two showing as much)', () => {
  const nb = nb3();
  assert.equal(pageInView(nb, -16, -16 + 2 * step), 0, 'two whole pages in sight: the first');
  assert.equal(pageInView(nb, 800, 1800), 1, 'more of the second');
  assert.equal(pageInView(nb, 200, 900), 0);
  assert.equal(pageInView(nb, 9e5, 9e5 + 10), 2, 'past the pages: the nearest');
});

test('the view may go further above the first page and below the last when asked (room for a ＋ there)', () => {
  const nb = nb3();
  const z = 2; // above the least zoom (968 / 800)
  const top = limitView({ x: 0, y: -5000, zoom: z }, nb, 1000, 800, { above: 100, below: 60 });
  assert.ok(Math.abs(top.y - -100 / z) < 1e-9, 'the first page’s top 100 px down');
  const bottom = 3 * 1000 + 2 * NOTEBOOK_GAP;
  const low = limitView({ x: 0, y: 50000, zoom: z }, nb, 1000, 800, { above: 100, below: 60 });
  assert.ok(Math.abs(low.y + 800 / z - (bottom + 60 / z)) < 1e-9, 'the last page’s bottom 60 px up');
  // a page shorter than the window: in the middle of the room between the two
  const one = makePages({ id: 'p', x: 0, y: 0, w: 800, h: 300, n: 1 });
  const mid = limitView({ x: 0, y: 0, zoom: z }, one, 1000, 800, { above: 100, below: 60 });
  assert.ok(Math.abs(mid.y + 400 / z - (300 + (60 - 100) / z) / 2) < 1e-9);
});
