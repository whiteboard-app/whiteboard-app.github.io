import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardPDF, pdfPages, shownOn, pdfImage, jpegInfo, pathOps, imageMatrix, pageScale, num, pdfString, deflate } from '../src/pdf.js';
import { makeStroke, makeImage, makeText, makeFrame, textRoom } from '../src/board.js';
import { inkOn } from '../src/surface.js';

const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A PDF read back by its cross-reference table: its objects by number, the streams inflated. */
async function parse(pdf) {
  const s = latin1(pdf);
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)[1]);
  const xref = /^xref\n0 (\d+)\n/.exec(s.slice(startxref));
  assert.ok(xref, 'startxref points at the table');
  const n = Number(xref[1]);
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, n - 1);
  const objects = new Map();
  for (let i = 0; i < offsets.length; i++) {
    const head = new RegExp(`^${i + 1} 0 obj\\n`).exec(s.slice(offsets[i]));
    assert.ok(head, `object ${i + 1} where the table says`);
    const start = offsets[i] + head[0].length;
    const body = s.slice(start, s.indexOf('\nendobj\n', start));
    const st = /^(<<[\s\S]*\/Length (\d+)[\s\S]*?>>)\nstream\n/.exec(body);
    if (st) {
      const from = start + st[0].length, len = Number(st[2]);
      assert.equal(s.slice(from + len, from + len + 10), '\nendstream', `object ${i + 1}: its length`);
      let data = pdf.subarray(from, from + len);
      if (/\/Filter \/FlateDecode/.test(st[1])) data = await inflate(data);
      objects.set(i + 1, { dict: st[1], data, text: latin1(data) });
    } else objects.set(i + 1, { dict: body });
  }
  const trailer = /trailer\n(<<[^]*?>>)\n/.exec(s)[1];
  const ref = (dict, key) => Number(new RegExp(`/${key} (\\d+) 0 R`).exec(dict)?.[1]);
  const root = objects.get(ref(trailer, 'Root'));
  const pages = objects.get(ref(root.dict, 'Pages'));
  const kids = [...(/\/Kids \[([^\]]*)\]/.exec(pages.dict)[1]).matchAll(/(\d+) 0 R/g)].map((m) => objects.get(Number(m[1])));
  return { s, objects, trailer, root, ref, info: objects.get(ref(trailer, 'Info')), pages: kids.map((p) => ({ ...p, content: objects.get(ref(p.dict, 'Contents')).text, box: /\/MediaBox \[([^\]]*)\]/.exec(p.dict)[1].split(' ').map(Number) })) };
}

const stroke = (o) => makeStroke({ tool: 'pen', color: '#1f6feb', size: 4, z: 1, ...o });

test('a board without frames: one page around it, the xref right, the board\'s fill under it', async () => {
  const items = [stroke({ pts: [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5] })];
  const pdf = await boardPDF({ items, title: 'My (board)' });
  const { pages, info, trailer } = await parse(pdf);
  assert.equal(pages.length, 1);
  // boardBox: the ink and 32 round it, at 0.75 pt a unit
  const [, , pw, ph] = pages[0].box;
  assert.ok(Math.abs(pw - 0.75 * (100 + 64 + 2 * 1.7)) < 2, String(pw));
  assert.match(info.dict, /\/Title \(My \\\(board\\\)\)/);
  assert.match(trailer, /\/Size \d+ \/Root \d+ 0 R \/Info \d+ 0 R/);
  assert.match(pages[0].content, /^q\n0\.75 0 0 -0\.75 [\d.]+ [\d.]+ cm\n1 J 1 j\n0\.988 0\.984 0\.973 rg /);
});

test('a stroke is a path: its runs, quadratic pieces as cubics, its width, its colour as shown', async () => {
  const pts = [0, 0, 0.5, 30, 0, 0.5, 30, 30, 0.5];
  const content = (await parse(await boardPDF({ items: [stroke({ pts, color: '#000000' })], surface: 'blackboard' }))).pages[0].content;
  // M 0 0 L 15 0 Q 30 0 30 15 L 30 30
  assert.match(content, /\n3\.996 w 0 0 m 15 0 l 25 0 30 5 30 15 c 30 30 l S/);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(inkOn('#000000', 'blackboard').slice(i, i + 2), 16) / 255);
  assert.ok(content.includes(`${num(r, 3)} ${num(g, 3)} ${num(b, 3)} RG`), 'black ink as white chalk');
});

test('highlighter: half seen through, multiplied on paper, screened on the blackboard', async () => {
  const hl = stroke({ tool: 'highlighter', color: '#ffd400', size: 16, pts: [0, 0, 0.5, 50, 0, 0.5] });
  for (const [surface, bm] of [['paper', 'Multiply'], ['blackboard', 'Screen']]) {
    const { objects, pages, ref } = await parse(await boardPDF({ items: [hl], surface }));
    const gs = objects.get(ref(/\/ExtGState << ([^>]*) >>/.exec(pages[0].dict)[1], 'Hl'));
    assert.equal(gs.dict, `<< /Type /ExtGState /CA 0.5 /BM /${bm} >>`);
    assert.match(pages[0].content, /q \/Hl gs 1 0\.831 0 RG\n15\.968 w [^\n]* S\nQ/);
  }
  // no highlighter: no ExtGState in the page
  const { pages } = await parse(await boardPDF({ items: [stroke({ pts: [0, 0, 0.5, 9, 9, 0.5] })] }));
  assert.doesNotMatch(pages[0].dict, /ExtGState/);
});

test('on the blackboard, a highlighter over a picture is multiplied there, screened elsewhere', async () => {
  const img = await pdfImage({ width: 1, height: 1, rgba: Uint8Array.from([255, 255, 255, 255]) });
  const asset = 'a'.repeat(64);
  const page = makeImage({ x: 0, y: 0, w: 100, h: 100, asset, z: 1 });
  const hl = stroke({ tool: 'highlighter', color: '#ffd400', size: 16, pts: [50, 50, 0.5, 150, 50, 0.5], z: 2 });
  const { objects, pages, ref } = await parse(await boardPDF({ items: [page, hl], surface: 'blackboard', images: new Map([[asset, img]]) }));
  const res = /\/ExtGState << ([^>]*) >>/.exec(pages[0].dict)[1];
  assert.equal(objects.get(ref(res, 'Hl')).dict, '<< /Type /ExtGState /CA 0.5 /BM /Screen >>');
  assert.equal(objects.get(ref(res, 'HlM')).dict, '<< /Type /ExtGState /CA 0.5 /BM /Multiply >>');
  const c = pages[0].content;
  // clipped to the picture, multiplied; then the picture cut out of a box around it (even-odd), screened
  assert.match(c, /q 0 0 m 100 0 l 100 100 l 0 100 l h W n \/HlM gs 1 0\.831 0 RG\n[^\n]* S\nQ/);
  assert.match(c, /q -?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+ re 0 0 m 100 0 l 100 100 l 0 100 l h W\* n \/Hl gs 1 0\.831 0 RG\n[^\n]* S\nQ/);
  // on paper it is multiplied everywhere: no split
  const paper = await parse(await boardPDF({ items: [page, hl], images: new Map([[asset, img]]) }));
  assert.doesNotMatch(paper.pages[0].content, /W n|HlM/);
});

test('a picture used twice is in the file once; turned through the matrix; see-through by a soft mask', async () => {
  const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128]);
  const img = await pdfImage({ width: 2, height: 1, rgba });
  const asset = 'a'.repeat(64);
  const items = [
    makeImage({ x: 0, y: 0, w: 20, h: 10, asset, z: 1 }),
    makeImage({ x: 100, y: 0, w: 20, h: 10, asset, rot: 90, z: 2 }),
  ];
  const { objects, pages, ref } = await parse(await boardPDF({ items, images: new Map([[asset, img]]) }));
  const images = [...objects.values()].filter((o) => /\/Subtype \/Image/.test(o.dict) && !/DeviceGray/.test(o.dict));
  assert.equal(images.length, 1);
  assert.deepEqual([...images[0].data], [255, 0, 0, 0, 255, 0]);
  const mask = objects.get(ref(images[0].dict, 'SMask'));
  assert.deepEqual([...mask.data], [255, 128]);
  const uses = [...pages[0].content.matchAll(/q ([-\d. ]+) cm \/Im0 Do Q/g)].map((m) => m[1]);
  assert.deepEqual(uses, ['20 0 0 -10 0 10', imageMatrix(100, 0, 20, 10, 90)]);
  // turned a quarter: the image's top row goes down the board's x = 100, its width along y
  assert.equal(imageMatrix(100, 0, 20, 10, 90), '0 20 10 0 90 0');
  // opaque pixels need no mask
  assert.equal((await pdfImage({ width: 1, height: 1, rgba: Uint8Array.from([1, 2, 3, 255]) })).alpha, null);
});

test('a JPEG goes in as it is; one turned by its Exif tag, or in CMYK, does not', async () => {
  // SOI, APP1 (Exif, big-endian, orientation 6), SOF0 3 × 2, 3 components, EOI
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
  const sof = (c) => [0xff, 0xc0, 0, 8 + 3 * c, 8, 0, 2, 0, 3, c, ...Array(3 * c).fill(1)];
  const jpeg = (...seg) => Uint8Array.from([0xff, 0xd8, ...seg.flat(), 0xff, 0xd9]);
  assert.deepEqual(jpegInfo(jpeg(sof(3))), { width: 3, height: 2, components: 3, orientation: 1 });
  assert.equal(jpegInfo(jpeg(app1, sof(3))).orientation, 6);
  const plain = await pdfImage({ jpeg: jpeg(sof(3)) });
  assert.equal(plain.filter, 'DCTDecode');
  assert.equal(plain.space, 'DeviceRGB');
  assert.equal(await pdfImage({ jpeg: jpeg(app1, sof(3)) }), null);
  assert.equal(await pdfImage({ jpeg: jpeg(sof(4)) }), null);
  assert.equal(jpegInfo(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0])), null);
  const { objects } = await parse(await boardPDF({ items: [makeImage({ x: 0, y: 0, w: 3, h: 2, asset: 'b'.repeat(64), z: 1 })], images: new Map([['b'.repeat(64), plain]]) }));
  assert.ok([...objects.values()].some((o) => /\/Filter \/DCTDecode/.test(o.dict) && o.data.length === jpeg(sof(3)).length));
});

test('frames: a page each, in slide order, the size of the frame, nothing outside, no outline', async () => {
  const items = [
    makeFrame({ x: 1000, y: 0, w: 400, h: 300, name: 'Second', order: 2, z: 1 }),
    makeFrame({ x: 0, y: 0, w: 800, h: 600, name: 'Úvod (1)', order: 1, z: 2 }),
    makeFrame({ x: 0, y: 1000, w: 200, h: 100, name: 'Third', order: 3, z: 3 }),
    stroke({ pts: [10, 10, 0.5, 20, 20, 0.5], z: 4 }),
    stroke({ pts: [1010, 10, 0.5, 1020, 20, 0.5], color: '#e03131', z: 5 }),
    stroke({ pts: [5000, 5000, 0.5, 5010, 5010, 0.5], color: '#2f9e44', z: 6 }),
  ];
  const pages = pdfPages(items);
  assert.deepEqual(pages.map((p) => p.name), ['Úvod (1)', 'Second', 'Third']);
  assert.deepEqual(shownOn(items, pages).map((it) => it.z), [4, 5]);
  const pdf = await parse(await boardPDF({ items, title: 'Tabule č' }));
  assert.deepEqual(pdf.pages.map((p) => p.box), [[0, 0, 600, 450], [0, 0, 300, 225], [0, 0, 150, 75]]);
  assert.match(pdf.pages[0].content, /0\.122 0\.435 0\.922 RG/);
  assert.doesNotMatch(pdf.pages[0].content, /0\.878 0\.192 0\.192 RG/);
  assert.match(pdf.pages[1].content, /0\.878 0\.192 0\.192 RG/);
  assert.match(pdf.pages[1].content, /\n0\.75 0 0 -0\.75 -750 225 cm\n1 J 1 j\n[\d. ]+ rg 1000 0 400 300 re f\n/);
  for (const p of pdf.pages) assert.doesNotMatch(p.content, /1\.5 w/, 'no frame outline');
  assert.match(pdf.info.dict, /\/Title <FEFF0054006100620075006C00650020010D>/);
  // the slides by name in the reader's side panel, names escaped
  const outlines = pdf.objects.get(pdf.ref(pdf.root.dict, 'Outlines'));
  const first = pdf.objects.get(pdf.ref(outlines.dict, 'First'));
  assert.match(first.dict, /\/Title <FEFF00DA0076006F00640020002800310029>/);
  assert.match(pdf.objects.get(pdf.ref(first.dict, 'Next')).dict, /\/Title \(Second\)/);
  // a selection: one page, frames drawn as outlines with their names
  const sel = pdfPages(items, { slides: false });
  assert.equal(sel.length, 1);
  const one = await parse(await boardPDF({ items, pages: sel }));
  assert.equal(one.pages.length, 1);
  assert.equal(one.pages[0].content.match(/1\.5 w/g).length, 3);
});

test('text boxes are drawn as their pictures, over their room, turned', async () => {
  const t = makeText({ x: 10, y: 20, text: 'a $x^2$', size: 20, color: '#000000', w: 60, h: 26, rot: 30, z: 1 });
  const px = await pdfImage({ width: 2, height: 2, rgba: new Uint8Array(16) });
  const { pages } = await parse(await boardPDF({ items: [t], texts: new Map([[t.id, px]]) }));
  assert.ok(pages[0].content.includes(`q ${imageMatrix(10, 20, ...textRoom(t), 30)} cm /Im0 Do Q`));
});

test('numbers: finite, short, never in exponent form', () => {
  assert.equal(num(1 / 3), '0.33');
  assert.equal(num(-0.001), '0');
  assert.equal(num(NaN), '0');
  assert.equal(num(1e-7, 6), '0');
  assert.equal(num(1e30), '1000000000');
  assert.equal(pathOps('M1 2L3 4Q5 6 7 8C1 2 3 4 5 6'), '1 2 m 3 4 l 4.33 5.33 5.67 6.67 7 8 c 1 2 3 4 5 6 c');
});

test('page scale: a CSS pixel is 0.75 pt, but no page over 200 inches nor under 3 pt', () => {
  assert.deepEqual(pageScale(800, 600), [0.75, 0.75]);
  assert.equal(pageScale(40000, 10000)[0] * 40000, 14400);
  assert.deepEqual(pageScale(1, 100), [3, 3]);
  // too long and thin for both: each side within the limits, stretched
  const [fx, fy] = pageScale(200000, 0.5);
  assert.ok(Math.abs(200000 * fx - 14400) < 1e-6 && Math.abs(0.5 * fy - 3) < 1e-9, `${200000 * fx} × ${0.5 * fy}`);
});

test('PDF strings: ASCII escaped, the rest as UTF-16', () => {
  assert.equal(pdfString('a\\b'), '(a\\\\b)');
  assert.equal(pdfString('Tabule č'), '<FEFF0054006100620075006C00650020010D>');
  assert.equal(pdfString('😀'), '<FEFFD83DDE00>');
});

test('deflate makes zlib data', async () => {
  const d = await deflate(new Uint8Array(1000));
  assert.equal(d[0], 0x78);
  assert.ok(d.length < 100);
});

/** n pictures, n highlighter strokes and n pen strokes that count how often their kind is read. */
function countedBoard(n) {
  const counter = { reads: 0 };
  const items = [];
  for (let i = 0; i < n; i++) {
    items.push(makeImage({ x: i * 500, y: 0, w: 100, h: 100, asset: 'a'.repeat(64), z: i + 1 }));
    items.push(makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 10, pts: [i * 500, 5000, 0.5, i * 500 + 10, 5000, 0.5], z: n + i + 1 }));
    const pen = { ...makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [i * 500, 9000, 0.5, i * 500 + 10, 9000, 0.5], z: 2 * n + i + 1 }) };
    Object.defineProperty(pen, 'kind', { get: () => (counter.reads++, 'stroke'), enumerable: true });
    items.push(Object.freeze(pen));
  }
  return { items, counter };
}

test('on the blackboard, a highlighter looks among the pictures only', async () => {
  const n = 60, { items, counter } = countedBoard(n);
  await boardPDF({ items, surface: 'blackboard' });
  assert.ok(counter.reads / n < 20, `${counter.reads / n} reads of each pen stroke`);
});

test('on a page around a board that reaches far, the drawing fills the page exactly', async () => {
  const page = { x: -5e7, y: 0, w: 1.3e8, h: 1000 };
  const { pages } = await parse(await boardPDF({ items: [stroke({ pts: [0, 0, 0.5, 9, 9, 0.5] })], pages: [page] }));
  const [a, d, e, f] = /^q\n(\S+) 0 0 (\S+) (\S+) (\S+) cm$/m.exec(pages[0].content).slice(1).map(Number);
  const [, , w, h] = pages[0].box;
  assert.ok(Math.abs(page.x * a + e) < 0.01 && Math.abs((page.x + page.w) * a + e - w) < 0.01, `${page.x * a + e} … ${(page.x + page.w) * a + e} on a page ${w} wide`);
  assert.ok(Math.abs((page.y + page.h) * d + f) < 0.01 && Math.abs(page.y * d + f - h) < 0.01);
});
