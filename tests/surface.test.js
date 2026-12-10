import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inkOn, contrast, LOOK, highlightOn, highlightSplit } from '../src/surface.js';
import { makeStroke, makeImage, makeText } from '../src/board.js';
import { PEN_COLORS, HIGHLIGHTER_COLORS } from '../src/editor.js';

test('on paper, the pens show as they are', () => {
  for (const c of PEN_COLORS) assert.equal(inkOn(c, 'paper'), c);
  for (const c of HIGHLIGHTER_COLORS) assert.equal(inkOn(c, 'paper'), c);
});

test('on the blackboard, every pen reads: black becomes white chalk', () => {
  const white = inkOn('#1b1f24', 'blackboard');
  assert.ok(contrast(white, LOOK.blackboard.fill) > 10, white);
  for (const c of PEN_COLORS) {
    const shown = inkOn(c, 'blackboard');
    assert.ok(contrast(shown, LOOK.blackboard.fill) >= 3, `${c} → ${shown}`);
  }
});

test('the hue is kept: blue stays blue, red stays red', () => {
  const blue = inkOn('#1f5fbf', 'blackboard');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(blue.slice(i, i + 2), 16));
  assert.ok(b > r && b > g, blue);
  const red = inkOn('#7a1010', 'blackboard');
  const [r2, g2, b2] = [1, 3, 5].map((i) => parseInt(red.slice(i, i + 2), 16));
  assert.ok(r2 > g2 && r2 > b2, red);
});

test('a light colour on the blackboard is kept; white chalk on paper becomes dark', () => {
  assert.equal(inkOn('#ffd43b', 'blackboard'), '#ffd43b');
  assert.equal(inkOn('#ffffff', 'blackboard'), '#ffffff');
  const onPaper = inkOn('#f4f4f4', 'paper');
  assert.ok(contrast(onPaper, LOOK.paper.fill) >= 3, onPaper);
  // a light yellow pen on paper is the user's choice: kept
  assert.equal(inkOn('#ffd43b', 'paper'), '#ffd43b');
});

test('there and back: black ink drawn, shown on the blackboard, is still black on paper', () => {
  assert.equal(inkOn('#000000', 'paper'), '#000000');
  assert.notEqual(inkOn('#000000', 'blackboard'), '#000000');
});

test('anything that is not a #rrggbb colour is left alone', () => {
  assert.equal(inkOn('red', 'blackboard'), 'red');
  assert.equal(inkOn(undefined, 'blackboard'), undefined);
});

test('a highlight in a (transparent) tile comes out as it does over the board and in files', () => {
  // a tile holds the colour at HIGHLIGHT_OPACITY and is pasted over the fill; over the board
  // itself, and in files, the colour is blended (screen, multiply) with the fill
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const blend = { screen: (c, f) => c + f - (c * f) / 255, multiply: (c, f) => (c * f) / 255 };
  for (const surface of ['paper', 'blackboard']) {
    const look = LOOK[surface], f = rgb(look.fill);
    for (const c of ['#1c7ed6', '#ffd43b', '#e03131']) {
      const tile = rgb(highlightOn(c, surface)).map((v, i) => 0.5 * v + 0.5 * f[i]);
      const board = rgb(c).map((v, i) => 0.5 * blend[look.blend](v, f[i]) + 0.5 * f[i]);
      tile.forEach((v, i) => assert.ok(Math.abs(v - board[i]) <= 0.5, `${surface} ${c}: ${tile} vs ${board}`));
    }
  }
  // blue on the blackboard: about rgb(42,95,130), not the darker rgb(29,85,127)
  const blue = rgb(highlightOn('#1c7ed6', 'blackboard')).map((v, i) => 0.5 * v + 0.5 * rgb(LOOK.blackboard.fill)[i]);
  [42, 95, 130].forEach((v, i) => assert.ok(Math.abs(blue[i] - v) <= 1, `${blue}`));
});

test('a text box being written on the blackboard reads: its box is dark, not white', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const m = css.match(/body\.blackboard \.texteditor \{[^}]*background: rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/);
  assert.ok(m, 'app.css gives the editor a background on the blackboard');
  // the box over the board, as it shows
  const [r, g, b, a] = m.slice(1).map(Number);
  const fill = LOOK.blackboard.fill.match(/\w\w/g).map((h) => parseInt(h, 16));
  const over = '#' + [r, g, b].map((v, k) => Math.round(v * a + fill[k] * (1 - a)).toString(16).padStart(2, '0')).join('');
  for (const c of PEN_COLORS) assert.ok(contrast(inkOn(c, 'blackboard'), over) >= 3, `${c} on ${over}`);
});

test('on the blackboard a highlighter is multiplied over the pictures under it, as on paper', () => {
  const hl = makeStroke({ tool: 'highlighter', color: '#ffd43b', size: 18, pts: [0, 0, 0.5, 300, 0, 0.5] });
  const page = makeImage({ x: 100, y: -50, w: 100, h: 100, asset: 'a'.repeat(64) });
  const turned = makeImage({ x: 250, y: -10, w: 20, h: 10, asset: 'b'.repeat(64), rot: 90 });
  const far = makeImage({ x: 1000, y: 1000, w: 10, h: 10, asset: 'c'.repeat(64) });
  const text = makeText({ x: 0, y: 0, text: 'x', size: 20, color: '#ffffff', w: 10, h: 20 });
  const split = highlightSplit(hl, [page, turned, far, text], 'blackboard');
  assert.equal(split.quads.length, 2, 'only the pictures its box meets');
  assert.deepEqual(split.quads[0], [100, -50, 200, -50, 200, 50, 100, 50]);
  assert.deepEqual(split.quads[1].map((v) => Math.round(v)), [250, -10, 250, 10, 240, 10, 240, -10], 'as turned');
  const [x0, y0, x1, y1] = split.box;
  assert.ok(x0 < hl.bbox[0] && y0 < hl.bbox[1] && x1 > hl.bbox[2] && y1 > hl.bbox[3], 'the box holds the whole stroke');
  // paper multiplies everywhere; ink is not blended; no picture under it: nothing to split
  assert.equal(highlightSplit(hl, [page], 'paper'), null);
  assert.equal(highlightSplit(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: hl.pts }), [page], 'blackboard'), null);
  assert.equal(highlightSplit(hl, [far, text], 'blackboard'), null);
  // the stroke being drawn has no box yet: its points give it
  const live = { tool: 'highlighter', color: '#ffd43b', size: 18, pts: [150, 0, 0.5, 160, 0, 0.5] };
  assert.equal(highlightSplit(live, [page], 'blackboard').quads.length, 1);
});
