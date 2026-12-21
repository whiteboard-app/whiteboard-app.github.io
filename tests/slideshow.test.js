import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { slideshowHTML, PLAYER, playerHash, playerCSP } from '../src/slideshow.js';
import { makeStroke, makeImage, makeText, makeFrame } from '../src/board.js';
import { inkOn, lookOf } from '../src/surface.js';

const A = 'a'.repeat(64), B = 'b'.repeat(64);
const assets = new Map([[A, 'data:image/png;base64,AAAA'], [B, 'data:image/jpeg;base64,BBBB']]);
const line = (x, y, z, color = '#000000', tool = 'pen') => makeStroke({ tool, color, size: 3, pts: [x, y, 0.5, x + 40, y + 10, 0.5], z });

function board() {
  return [
    line(10, 10, 1),
    makeImage({ x: 20, y: 20, w: 50, h: 40, asset: A, rot: 15, z: 2 }),
    makeImage({ x: 520, y: 20, w: 50, h: 40, asset: A, z: 3 }),
    makeText({ x: 30, y: 80, text: '$\\newcommand{\\R}{\\mathbb{R}}$ $f\\colon \\R \\to \\R$', size: 20, color: '#000000', w: 200, h: 30, z: 4 }),
    line(530, 100, 5, '#ffd43b', 'highlighter'),
    makeImage({ x: 2000, y: 2000, w: 10, h: 10, asset: B, z: 6 }), // on no slide
    makeFrame({ x: 500, y: 0, w: 300, h: 200, name: 'Second', order: 2, z: 7 }),
    makeFrame({ x: 0, y: 0, w: 400, h: 300, name: 'First', order: 1, z: 8 }),
  ];
}

const sections = (html) => [...html.matchAll(/<section class="slide[^"]*" aria-label="([^"]*)">([\s\S]*?)<\/section>/g)];

test('one slide per frame, in order, each its frame\'s rectangle, clipped to it', async () => {
  const html = await slideshowHTML(board(), { name: 'Talk' }, assets);
  assert.ok(html.startsWith('<!DOCTYPE html>\n<html lang="en">'));
  assert.match(html, /<title>Talk<\/title>/);
  const s = sections(html);
  assert.deepEqual(s.map((m) => m[1]), ['First', 'Second']);
  assert.match(s[0][0], /^<section class="slide on"/);
  assert.match(s[1][0], /^<section class="slide"/);
  assert.match(s[0][2], /viewBox="0 0 400 300" style="--w:400;--h:300"/);
  assert.match(s[1][2], /viewBox="500 0 300 200"/);
  assert.match(s[0][2], /<clipPath id="clip-1"><rect x="0" y="0" width="400" height="300"\/><\/clipPath>\n<g clip-path="url\(#clip-1\)">/);
  assert.match(s[0][2], new RegExp(`fill="${lookOf('paper').fill}"`));
  // the frames are not drawn on the slides
  assert.doesNotMatch(html, /stroke-width="1.5"/);
  assert.doesNotMatch(html, /<text /);
  // what each slide shows
  assert.match(s[0][2], /<foreignObject/);
  assert.match(s[0][2], /<mi mathvariant="normal">ℝ<\/mi>/); // the board's macro
  assert.equal((s[0][2].match(/<use /g) ?? []).length, 1);
  assert.match(s[0][2], /rotate\(15\)/);
  assert.equal((s[1][2].match(/<use /g) ?? []).length, 1);
  assert.match(s[1][2], /mix-blend-mode:multiply/);
  assert.doesNotMatch(s[1][2], /<foreignObject/);
  assert.match(html, /<span id="count" class="count" aria-live="polite">1 \/ 2<\/span>/);
});

test('each picture is kept once, only those the slides show', async () => {
  const html = await slideshowHTML(board(), {}, assets);
  assert.equal((html.match(/<image /g) ?? []).length, 1);
  assert.equal((html.match(/id="asset-a{64}"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /BBBB/);
  assert.equal((html.match(/href="#asset-a{64}"/g) ?? []).length, 2);
  const none = await slideshowHTML([line(0, 0, 1), makeFrame({ x: 0, y: 0, w: 100, h: 100, name: '', order: 1, z: 2 })], {}, assets);
  assert.doesNotMatch(none, /class="defs"/);
});

test('on a blackboard: its colour, ink as shown on it', async () => {
  const html = await slideshowHTML(board(), { surface: 'blackboard' }, assets);
  assert.match(html, /<body class="blackboard">/);
  assert.match(html, new RegExp(`fill="${lookOf('blackboard').fill}"`));
  assert.match(html, new RegExp(`stroke="${inkOn('#000000', 'blackboard')}"`));
  assert.match(html, /mix-blend-mode:screen/);
  assert.match(html, new RegExp(`color:${inkOn('#000000', 'blackboard')}`));
  // an unknown surface is paper
  assert.match(await slideshowHTML(board(), { surface: '"><script>' }, assets), /<body class="paper">/);
});

test('a highlighter on two slides: each slide has clip paths of its own, under ids of its own', async () => {
  const items = [
    makeImage({ id: 'img1', x: 0, y: 0, w: 150, h: 300, asset: A, z: 1 }),
    makeImage({ id: 'img2', x: 250, y: 0, w: 150, h: 300, asset: A, z: 2 }),
    makeStroke({ id: 'hl', tool: 'highlighter', color: '#ffff00', size: 20, pts: [50, 100, 0.5, 350, 100, 0.5], z: 3 }),
    makeFrame({ id: 'f1', x: 0, y: 0, w: 200, h: 300, name: 'one', order: 1, z: 4 }),
    makeFrame({ id: 'f2', x: 200, y: 0, w: 200, h: 300, name: 'two', order: 2, z: 5 }),
  ];
  const html = await slideshowHTML(items, { surface: 'blackboard' }, assets);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((v, i) => ids.indexOf(v) !== i), [], 'no id twice');
  const [one, two] = sections(html).map((m) => m[2]);
  assert.match(one, /<clipPath id="s1-hl-hl-in"><path d="M0,0 150,0 150,300 0,300Z"/);
  assert.match(one, /url\(#s1-hl-hl-in\)/);
  assert.match(two, /<clipPath id="s2-hl-hl-in"><path d="M250,0 400,0 400,300 250,300Z"/);
  assert.match(two, /url\(#s2-hl-hl-in\)/);
  assert.doesNotMatch(two, /#s1-/);
});

test('a board without frames is one slide of it all', async () => {
  const html = await slideshowHTML([line(0, 0, 1)], {}, assets);
  assert.equal(sections(html).length, 1);
  assert.match(html, /1 \/ 1/);
});

test('the script runs by its hash, and nothing can be loaded', async () => {
  const html = await slideshowHTML(board(), {}, assets);
  const hash = `'sha256-${createHash('sha256').update(PLAYER, 'utf8').digest('base64')}'`;
  assert.equal(await playerHash(), hash);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp, playerCSP(hash));
  const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dir['default-src'], ["'none'"]);
  assert.deepEqual(dir['script-src'], [hash]);
  assert.deepEqual(dir['img-src'], ['data:']);
  // the one script is PLAYER, word for word
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0][1], PLAYER);
  assert.doesNotMatch(html, /\son[a-z]+="/);
  assert.doesNotMatch(html, /\b(?:src|href)="(?!data:|#)/);
  // the script can be read by itself
  assert.doesNotThrow(() => new Function(PLAYER));
});

test('names and text are escaped: nothing from the board becomes markup', async () => {
  const evil = '</script><script>alert(1)</script>';
  const items = [
    makeText({ x: 10, y: 10, text: '<img src=x onerror="alert(1)"> & </title></svg><script>alert(2)</script> $<b>x</b>$', size: 16, color: '#000000', w: 100, h: 20, z: 1 }),
    makeFrame({ x: 0, y: 0, w: 300, h: 200, name: evil, order: 1, z: 2 }),
  ];
  const html = await slideshowHTML(items, { name: `${evil}</title><img src=x onerror=alert(3)>` }, assets);
  // the only script is the player; no tag the board's text could have made
  assert.equal((html.match(/<script/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<b>/);
  assert.equal((html.match(/<\/title>/g) ?? []).length, 1);
  assert.match(html, /<title>&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;&lt;\/title&gt;&lt;img src=x onerror=alert\(3\)&gt;<\/title>/);
  assert.match(html, /aria-label="&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; &lt;\/title&gt;/);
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

test('on the blackboard, a highlighter looks among the pictures of its slide only', async () => {
  const n = 60, { items, counter } = countedBoard(n);
  items.push(makeFrame({ x: -10, y: -10, w: n * 500, h: 10000, name: 'All', order: 1, z: 4 * n }));
  await slideshowHTML(items, { surface: 'blackboard' }, assets);
  assert.ok(counter.reads / n < 20, `${counter.reads / n} reads of each pen stroke`);
});
