import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSVG, fromSVG, readItem, boardBox, TEXT_CSS } from '../src/svgfile.js';
import { makeStroke, makeText, makeImage } from '../src/board.js';
import { collectMacros } from '../src/math.js';

const items = [
  makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [0, 0, 0.5, 100, 0, 0.5], z: 1 }),
  makeStroke({ tool: 'pen', color: '#1b1f24', size: 2, pts: [0, 0, 0.2, 50, 20, 0.5, 100, 0, 0.9], z: 2 }),
];

test('a board survives the round trip through its file', () => {
  const svg = toSVG(items, { name: 'Proofs & <stuff>', background: 'grid' });
  const back = fromSVG(svg);
  assert.equal(back.name, 'Proofs & <stuff>');
  assert.equal(back.background, 'grid');
  assert.equal(back.skipped, 0);
  assert.deepEqual(back.items.map((i) => [i.tool, i.color, i.size, i.pts, i.z]), items.map((i) => [i.tool, i.color, i.size, i.pts, i.z]));
  assert.notEqual(back.items[0].id, items[0].id, 'opened items get new ids');
});

test('the file is a picture: a viewBox around the ink, paper, and a path per stroke', () => {
  const svg = toSVG(items, { name: 'x' });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-?\d+ -?\d+ \d+ \d+"/);
  assert.match(svg, /<title>x<\/title>/);
  assert.match(svg, /stroke-opacity="0.5" style="mix-blend-mode:multiply"/);
  assert.match(svg, /<g fill="none" stroke="#1b1f24"[^>]*><path stroke-width/); // runs of a pen
  assert.equal(toSVG([], {}).includes('viewBox="0 0 800 600"'), true);
});

test('the name is escaped in the title and cannot close the data block', () => {
  const svg = toSVG(items, { name: ']]></metadata><script>alert(1)</script>' });
  assert.ok(!svg.includes('<script>'));
  assert.equal((svg.match(/]]>/g) || []).length, 1);
  assert.equal(fromSVG(svg).name, ']]></metadata><script>alert(1)</script>');
});

test('files that are not boards, or damaged, are refused with a reason', () => {
  assert.throws(() => fromSVG('<svg xmlns="http://www.w3.org/2000/svg"/>'), /not a whiteboard file/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{oops]]></metadata></svg>'), /damaged/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{"format":"other"}]]></metadata></svg>'), /not a whiteboard/);
  assert.throws(() => fromSVG('<svg><metadata id="whiteboard"><![CDATA[{"format":"whiteboard","version":99}]]></metadata></svg>'), /newer/);
});

test('every item read from a file is checked', () => {
  const ok = { tool: 'pen', color: '#AABBCC', size: 2, pts: [0, 0, 1] };
  assert.equal(readItem(ok, 1).color, '#aabbcc');
  for (const bad of [
    null, 'x', { ...ok, tool: 'script' }, { ...ok, color: 'red' }, { ...ok, color: '#000;x' },
    { ...ok, size: -1 }, { ...ok, size: 1e9 }, { ...ok, size: '2' }, { ...ok, pts: [] }, { ...ok, pts: [0, 0] },
    { ...ok, pts: [0, 0, NaN] }, { ...ok, pts: [0, '0', 1] }, { ...ok, pts: [1e12, 0, 1] }, { ...ok, pts: 'abc' },
  ]) assert.equal(readItem(bad, 1), null, JSON.stringify(bad));
  const svg = `<svg><metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 1, name: 5, background: 'evil', items: [ok, { tool: 'x' }] })}]]></metadata></svg>`;
  const back = fromSVG(svg);
  assert.equal(back.items.length, 1);
  assert.equal(back.skipped, 1);
  assert.equal(back.name, 'Imported board');
  assert.equal(back.background, 'none');
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const A = 'a'.repeat(64);

test('text and pictures survive the round trip; pictures are in the file once', () => {
  const its = [
    makeText({ x: 0, y: 0, text: 'Euler: $e^{i\\pi}+1=0$ <b>', size: 24, color: '#1f5fbf', w: 200, h: 32, z: 1 }),
    makeImage({ x: 0, y: 50, w: 100, h: 100, asset: A, z: 2 }),
    makeImage({ x: 200, y: 50, w: 50, h: 50, asset: A, z: 3 }),
  ];
  const svg = toSVG(its, { name: 't' }, new Map([[A, `data:image/png;base64,${PNG}`]]));
  assert.equal(svg.split(PNG).length - 1, 1);
  assert.equal((svg.match(/<use href="#asset-/g) || []).length, 2);
  assert.match(svg, /<foreignObject[^>]*><div xmlns="http:\/\/www.w3.org\/1999\/xhtml"[^>]*>Euler: <math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML">/);
  assert.ok(svg.includes('&lt;b&gt;') && !svg.includes('<b>'), 'text is escaped');
  assert.ok(svg.indexOf('<foreignObject') < svg.indexOf('<use '), 'stacked as on the board: the text is below the pictures added after it');
  const back = fromSVG(svg);
  assert.equal(back.items.length, 3);
  assert.equal(back.items[0].text, its[0].text);
  assert.deepEqual([...back.assets.keys()], [A]);
  assert.equal(back.assets.get(A).type, 'image/png');
});

test('pictures without their data, or of other types, are left out', () => {
  const img = { kind: 'image', x: 0, y: 0, w: 10, h: 10, asset: A };
  const meta = `<metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 2, items: [img] })}]]></metadata>`;
  assert.equal(fromSVG(`<svg>${meta}</svg>`).items.length, 0);
  assert.equal(fromSVG(`<svg>${meta}<image id="asset-${A}" href="data:image/svg+xml;base64,PHN2Zz4="/></svg>`).items.length, 0);
  assert.equal(fromSVG(`<svg>${meta}<image id="asset-${A}" href="javascript:alert(1)"/></svg>`).items.length, 0);
  assert.equal(fromSVG(`<svg>${meta}<image id="asset-${A}" href="data:image/png;base64,${PNG}"/></svg>`).items.length, 1);
  // base64 that atob would refuse: that picture is left out, the rest of the file is read
  const line = { tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 10, 10, 0.5] };
  const both = `<metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 2, items: [img, line] })}]]></metadata>`;
  for (const bad of ['AAAAA', 'AAA==', 'A', 'AA=A', '']) {
    const back = fromSVG(`<svg>${both}<image id="asset-${A}" href="data:image/png;base64,${bad}"/></svg>`);
    assert.deepEqual(back.items.map((it) => it.kind), ['stroke'], bad);
  }
  for (const good of ['AAA', 'AA==', 'AAA=', 'AAAA']) {
    const back = fromSVG(`<svg>${both}<image id="asset-${A}" href="data:image/png;base64,${good}"/></svg>`);
    assert.equal(back.items.length, 2, good);
    atob(back.assets.get(A).base64);
  }
});

test('characters XML cannot hold are left out of the file', () => {
  const it = readItem({ kind: 'text', x: 0, y: 0, w: 10, h: 10, size: 16, color: '#000000', text: 'page 1\fpage 2\u000b$x\u0001$ \uFFFF\uDC00 😀' }, 1);
  const svg = toSVG([it], { name: 'a\u0001b\uFFFE' });
  // the whole file, the board data included
  assert.doesNotMatch(svg, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  assert.match(svg, /😀/);
  assert.equal(fromSVG(svg).name, 'a\u0001b\uFFFE');
  assert.match(svg, /<title>ab<\/title>/);
  assert.match(svg, />page 1page 2</);
  assert.equal(fromSVG(svg).items[0].text, it.text, 'the board data keeps the text as it was');
});

test('text and pictures from a file are checked', () => {
  const t = { kind: 'text', x: 0, y: 0, text: 'a', size: 20, color: '#000000', w: 10, h: 10 };
  assert.ok(readItem(t, 1));
  for (const bad of [{ ...t, text: '' }, { ...t, text: 5 }, { ...t, text: 'x'.repeat(30000) }, { ...t, color: 'red' }, { ...t, w: -1 }, { ...t, size: 0 },
    { kind: 'image', x: 0, y: 0, w: 0, h: 10, asset: A }, { kind: 'image', x: 0, y: 0, w: 10, h: 10, asset: '../x' }, { kind: 'script' }]) {
    assert.equal(readItem(bad, 1), null, JSON.stringify(bad).slice(0, 80));
  }
});

test('with `keep`, items keep their ids and places, where sound and unique', () => {
  const a = makeStroke({ id: 'aaa111', tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 9, 9, 0.5], z: 17 });
  const b = makeStroke({ id: 'bbb222', tool: 'pen', color: '#000000', size: 2, pts: [5, 0, 0.5, 9, 9, 0.5], z: 40 });
  const svg = toSVG([a, b]);
  const kept = fromSVG(svg, { keep: true }).items;
  assert.deepEqual(kept.map((it) => [it.id, it.z]), [['aaa111', 17], ['bbb222', 40]]);
  const fresh = fromSVG(svg).items;
  assert.ok(fresh.every((it) => it.id !== 'aaa111' && it.id !== 'bbb222'), 'a plain import gets new ids');
  // a repeated or odd id gets a new one
  const odd = svg.replace('"bbb222"', '"aaa111"');
  const ids = fromSVG(odd, { keep: true }).items.map((it) => it.id);
  assert.equal(ids[0], 'aaa111');
  assert.notEqual(ids[1], 'aaa111');
  const bad = fromSVG(svg.replace('"aaa111"', '"../x"'), { keep: true }).items;
  assert.notEqual(bad[0].id, '../x');
});

test('turned text and pictures are drawn turned and read back so; a bad angle is refused', () => {
  const its = [
    makeText({ x: 10, y: 20, text: 'up', size: 24, color: '#000000', w: 30, h: 32, rot: 270, z: 1 }),
    makeImage({ x: 0, y: 50, w: 100, h: 60, rot: 12.5, asset: A, z: 2 }),
  ];
  const svg = toSVG(its, {}, new Map([[A, `data:image/png;base64,${PNG}`]]));
  assert.match(svg, /<foreignObject x="10" y="20" transform="rotate\(270 10 20\)"/);
  assert.match(svg, /transform="translate\(0 50\) rotate\(12.5\) scale\(100 60\)"/);
  const back = fromSVG(svg).items;
  assert.deepEqual(back.map((it) => it.rot), [270, 12.5]);
  const t = { kind: 'text', x: 0, y: 0, text: 'a', size: 20, color: '#000000', w: 10, h: 10 };
  for (const rot of ['90', Infinity, null]) assert.equal(readItem({ ...t, rot }, 1), null, String(rot));
  assert.equal(readItem({ ...t, rot: -90 }, 1).rot, 270);
});

test('text boxes are laid out in files as on the board: display maths keeps its margin', () => {
  const t = makeText({ x: 0, y: 0, text: 'a\n$$\\sum_i x_i$$\nb', size: 40, color: '#000000', w: 100, h: 200, z: 1 });
  const svg = toSVG([t]);
  assert.match(TEXT_CSS, /math\[display="block"\]\{margin:0\.25em 0\}/);
  assert.ok(svg.includes('math[display=&quot;block&quot;]{margin:0.25em 0}'), svg);
});

test('files show text boxes with the board\'s macros', () => {
  const def = makeText({ x: 0, y: 0, text: '$\\newcommand{\\R}{\\mathbb{R}}$', size: 20, color: '#000000', w: 100, h: 20, z: 1 });
  const use = makeText({ x: 0, y: 50, text: '$x \\in \\R$', size: 20, color: '#000000', w: 100, h: 20, z: 2 });
  const svg = toSVG([def, use]);
  assert.ok(svg.includes('ℝ') && !svg.includes('wb-err\">\\R'), 'the macro is expanded');
  assert.ok(svg.includes('<mtext class="wb-def">\\newcommand{\\R}{\\mathbb{R}}</mtext>'), 'the definitions box shows them');
  assert.ok(svg.includes('.wb-def{'), 'styled in the file');
  assert.ok(toSVG([use], {}, new Map(), collectMacros([def, use])).includes('ℝ'), 'a part of the board is given the board\'s macros');
  assert.match(toSVG([use]), /<mtext class="wb-err">\\R<\/mtext>/);
  assert.equal(fromSVG(svg).items[1].text, use.text, 'the file keeps the text as it is');
});

test('a file of some items only is framed around them, and holds only them', () => {
  const near = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [0, 0, 0.5, 10, 0, 0.5], z: 1 });
  const far = makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [5000, 5000, 0.5, 5010, 5000, 0.5], z: 2 });
  const [x, y, w, h] = boardBox([far]);
  assert.ok(w < 200 && h < 200, 'the frame is around the selection, not the board');
  const svg = toSVG([far], { name: 'Board (selection)' });
  assert.match(svg, new RegExp(`viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}"`));
  const back = fromSVG(svg);
  assert.equal(back.items.length, 1);
  assert.equal(back.name, 'Board (selection)');
  assert.ok(!svg.includes(near.id));
});

test('a picture of several MB is read back', () => {
  // a repeated group in a regexp overflowed V8's stack at about 3.4 MB of picture
  const big = 'A'.repeat(8 * 1024 * 1024);
  const img = makeImage({ x: 0, y: 0, w: 10, h: 10, asset: A, z: 1 });
  const back = fromSVG(toSVG([img], {}, new Map([[A, `data:image/jpeg;base64,${big}`]])));
  assert.equal(back.items.length, 1);
  assert.equal(back.assets.get(A).base64.length, big.length);
});

test('hostile files are read in linear time', () => {
  const meta = `<metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 2, items: [] })}]]></metadata>`;
  const files = [
    `<svg>${meta}${'<image '.repeat(100000)}`,
    `<svg>${'<metadata id="whiteboard"><![CDATA[x'.repeat(40000)}`,
    `<svg><metadata ${'id="whiteboard"'.repeat(50000)}`,
    `<svg>${meta}<image id="asset-${A}" ${'href="data:image/png;base64,'.repeat(50000)}`,
  ];
  for (const f of files) {
    const t = Date.now();
    try { fromSVG(f); } catch (e) { assert.match(e.message, /not a whiteboard file/); }
    assert.ok(Date.now() - t < 500, `${f.length} characters read in ${Date.now() - t} ms`);
  }
  // the board data is the first whiteboard <metadata>; others are passed over
  assert.equal(fromSVG(`<svg><metadata id="other"/>${meta.replace('"items":[]', '"items":[],"name":"B"')}</svg>`).name, 'B');
});

test('many pictures no item uses cost no more than reading them (not a look over the items each)', () => {
  const N = 20000, A = 40000;
  const raw = Array.from({ length: N }, (_, i) => ({ kind: 'stroke', tool: 'pen', color: '#000000', size: 2, pts: [i, 0, 0.5] }));
  let imgs = '';
  for (let i = 0; i < A; i++) imgs += `<image id="asset-${i.toString(16).padStart(64, '0')}" href="data:image/png;base64,AAAA"/>`;
  const text = `<svg xmlns="http://www.w3.org/2000/svg"><metadata id="whiteboard"><![CDATA[${JSON.stringify({ format: 'whiteboard', version: 1, items: raw })}]]></metadata><defs>${imgs}</defs></svg>`;
  const t = Date.now();
  const back = fromSVG(text);
  const ms = Date.now() - t;
  assert.ok(ms < 1500, `${ms} ms`);
  assert.equal(back.items.length, N);
  assert.equal(back.assets.size, 0, 'unused pictures are left out');
});

test('on the blackboard, a highlighter over a picture is drawn twice: multiplied over it, screened elsewhere', () => {
  const page = makeImage({ x: 0, y: 0, w: 100, h: 100, asset: 'a'.repeat(64), z: 1 });
  const hl = makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [50, 50, 0.5, 150, 50, 0.5], z: 2 });
  const svg = toSVG([page, hl], { surface: 'blackboard' });
  const id = `hl-${hl.id}`;
  assert.ok(svg.includes(`<clipPath id="${id}-in"><path d="M0,0 100,0 100,100 0,100Z"/></clipPath>`));
  assert.match(svg, new RegExp(`<clipPath id="${id}-out0"><path clip-rule="evenodd" d="M[^"]+ZM0,0 100,0 100,100 0,100Z"/></clipPath>`));
  assert.match(svg, new RegExp(`style="mix-blend-mode:multiply" clip-path="url\\(#${id}-in\\)"`));
  assert.match(svg, new RegExp(`style="mix-blend-mode:screen" clip-path="url\\(#${id}-out0\\)"`));
  // two pictures: the clips that cut them out are chained (intersected)
  const two = toSVG([page, makeImage({ x: 120, y: 0, w: 50, h: 100, asset: 'b'.repeat(64), z: 1 }), hl], { surface: 'blackboard' });
  assert.ok(two.includes(`<clipPath id="${id}-out0" clip-path="url(#${id}-out1)">`));
  // on paper, or on the blackboard with no picture under it: one path, as before
  assert.doesNotMatch(toSVG([page, hl], { surface: 'paper' }), /clipPath/);
  assert.doesNotMatch(toSVG([hl], { surface: 'blackboard' }), /clipPath/);
  // its data is unchanged: the stroke is read back
  assert.ok(fromSVG(svg, { keep: true }).items.some((it) => it.tool === 'highlighter' && it.id === hl.id));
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

test('on the blackboard, a highlighter looks among the pictures only', () => {
  const n = 60, { items, counter } = countedBoard(n);
  toSVG(items, { surface: 'blackboard' });
  assert.ok(counter.reads / n < 20, `${counter.reads / n} reads of each pen stroke`);
});
