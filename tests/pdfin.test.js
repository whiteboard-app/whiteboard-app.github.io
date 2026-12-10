import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPDF, namedPDF, pageRaster, pageLayout, besideBox, pageName, UNITS_PER_PT, PAGE_MAX_SIDE, PAGE_MAX_PIXELS, PAGE_GAP } from '../src/pdfin.js';
import { Editor } from '../src/editor.js';
import { Board, makeFrame, MAX_FRAME_NAME } from '../src/board.js';
import { slides } from '../src/frames.js';
import { pdfPages } from '../src/pdf.js';

const bytes = (s) => new TextEncoder().encode(s);

test('a PDF is known by its bytes, and by its type or name', () => {
  assert.ok(isPDF(bytes('%PDF-1.7\n%âãÏÓ\n')));
  assert.ok(isPDF(bytes('﻿junk before %PDF-1.4')), 'some writers put bytes before the header');
  assert.ok(!isPDF(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')));
  assert.ok(!isPDF(bytes('%PDF')), 'cut short');
  assert.ok(!isPDF(bytes(' '.repeat(1100) + '%PDF-1.4')), 'only in its first 1 KiB');
  assert.ok(!isPDF(new Uint8Array(0)));
  assert.ok(namedPDF('application/pdf', 'x'));
  assert.ok(namedPDF('', 'Lecture 3.PDF'), 'a drop with no type');
  assert.ok(!namedPDF('image/png', 'p.png'));
});

test('a page keeps its size on the board, drawn sharp but within bounds', () => {
  // A4: 595 × 842 pt is 793 × 1123 units, drawn at 2 pixels a unit
  const a4 = pageRaster(595.28, 841.89);
  assert.deepEqual([a4.w, a4.h], [793.71, 1122.52]);
  assert.deepEqual([a4.px, a4.py], [1587, 2245]);
  assert.ok(Math.abs(a4.scale - 2 * UNITS_PER_PT) < 1e-9);
  // a 16:9 slide
  const slide = pageRaster(960, 540);
  assert.deepEqual([slide.px, slide.py], [2560, 1440]);
  // a poster: fewer pixels a unit, at most PAGE_MAX_SIDE a side and PAGE_MAX_PIXELS in all
  for (const [w, h] of [[2384, 3370], [14400, 200], [14400, 14400]]) {
    const r = pageRaster(w, h);
    assert.ok(Math.max(r.px, r.py) <= PAGE_MAX_SIDE, `${w}×${h}: ${r.px}×${r.py}`);
    assert.ok(r.px * r.py <= PAGE_MAX_PIXELS * 1.001, `${w}×${h}: ${r.px * r.py}`);
    assert.ok(Math.abs(r.px / r.py - w / h) / (w / h) < 0.01, 'the shape kept');
    assert.equal(r.w, Math.round(w * UNITS_PER_PT * 100) / 100);
  }
  // a page of nothing is still a pixel
  const dot = pageRaster(0, 0);
  assert.ok(dot.px >= 1 && dot.py >= 1 && dot.w > 0);
});

test('pages go one under another, the first one centred where it was put', () => {
  const sizes = [{ w: 800, h: 1100 }, { w: 1100, h: 800 }, { w: 800, h: 1100 }];
  const at = pageLayout(sizes, [100, 50]);
  assert.deepEqual(at[0], { x: -300, y: -500 });
  assert.deepEqual(at[1], { x: -450, y: -500 + 1100 + PAGE_GAP });
  assert.deepEqual(at[2], { x: -300, y: -500 + 1100 + PAGE_GAP + 800 + PAGE_GAP });
  assert.deepEqual(pageLayout([], [0, 0]), []);
  // put with the button: right of what is on the board, top to top; on an empty board, in view
  assert.deepEqual(besideBox([0, 100, 500, 900], { w: 800, h: 1100 }, [0, 0, 10, 10]), [500 + 4 * PAGE_GAP + 400, 100 + 550]);
  assert.deepEqual(besideBox(null, { w: 800, h: 1100 }, [0, 0, 1000, 600]), [500, 300]);
});

test('the pages are one step, kept at their size and selected', () => {
  const editor = new Editor(new Board());
  editor.resize?.(1200, 800);
  const all = editor.insertPages([{ asset: 'a'.repeat(64), w: 793.71, h: 1122.52 }, { asset: 'b'.repeat(64), w: 793.71, h: 1122.52 }], [0, 0]);
  const items = all.filter((it) => it.kind === 'image');
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((it) => [it.kind, it.w, it.h]), [['image', 793.71, 1122.52], ['image', 793.71, 1122.52]]);
  assert.ok(items[1].y > items[0].y + items[0].h);
  assert.equal(editor.tool, 'lasso');
  assert.deepEqual([...editor.selection].sort(), all.map((it) => it.id).sort());
  // with no place given, beside what is there: they cover nothing
  const more = editor.insertPages([{ asset: 'c'.repeat(64), w: 500, h: 700 }]);
  assert.ok(more[0].x > items[0].x + items[0].w && more[0].y === items[0].y);
  editor.undo();
  editor.undo();
  assert.equal(editor.board.items.size, 0, 'one undo takes all of an import');
  const ro = new Editor(new Board());
  ro.board.readOnly = true;
  assert.deepEqual(ro.insertPages([{ asset: 'a'.repeat(64), w: 10, h: 10 }]), []);
});

test('each page is a slide of its rectangle: exported as .pdf, the same pages come back', () => {
  const editor = new Editor(new Board([makeFrame({ x: -5000, y: 0, w: 100, h: 100, name: 'Intro', order: 1 })]));
  const pages = [{ asset: 'a'.repeat(64), w: 793.71, h: 1122.52 }, { asset: 'b'.repeat(64), w: 1056, h: 816 }];
  const all = editor.insertPages(pages, [0, 0], [pageName('lecture.pdf', 1), pageName('lecture.pdf', 2)]);
  const pics = all.filter((it) => it.kind === 'image'), frames = all.filter((it) => it.kind === 'frame');
  assert.equal(frames.length, 2);
  for (let k = 0; k < 2; k++) assert.deepEqual([frames[k].x, frames[k].y, frames[k].w, frames[k].h], [pics[k].x, pics[k].y, pics[k].w, pics[k].h]);
  // after the slides there were, in page order
  assert.deepEqual(slides([...editor.board.items.values()]).map((f) => f.name), ['Intro', 'lecture, page 1', 'lecture, page 2']);
  const out = pdfPages([...editor.board.items.values()].filter((it) => it.id !== slides([...editor.board.items.values()])[0].id));
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((p) => [p.w, p.h]), [[793.71, 1122.52], [1056, 816]]);
  editor.undo();
  assert.equal(editor.board.items.size, 1, 'pages and frames are one step');
});

test('a page frame is named after the file and the page', () => {
  assert.equal(pageName('Lecture 3.pdf', 2), 'Lecture 3, page 2');
  assert.equal(pageName('notes.PDF', 1), 'notes, page 1');
  assert.equal(pageName('', 7), 'Page 7');
  assert.equal(pageName('a\nb.pdf', 1), 'a b, page 1');
  const long = pageName('x'.repeat(500) + '.pdf', 12);
  assert.ok(long.length <= MAX_FRAME_NAME && long.endsWith(', page 12'));
  assert.ok(!/[\ud800-\udbff],/.test(pageName('a'.repeat(MAX_FRAME_NAME - 11) + '😀😀.pdf', 3)), 'no half an emoji');
});
