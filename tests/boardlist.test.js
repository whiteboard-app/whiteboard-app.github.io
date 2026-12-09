import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thumbFit, fold, findText, boardMatches, THUMB_W, THUMB_H, MAX_FIND } from '../src/boardlist.js';

const place = ({ scale, tx, ty }, x, y) => [x * scale + tx, y * scale + ty];

test('an empty board has nothing to place in its picture', () => {
  assert.equal(thumbFit(null), null);
});

test('a board is fitted into its picture, in the middle, with room around it', () => {
  // wide: the width decides
  const f = thumbFit([-1000, 0, 1000, 100]);
  const [x0, y0] = place(f, -1000, 0), [x1, y1] = place(f, 1000, 100);
  assert.ok(x0 > 0 && x1 < THUMB_W);
  assert.ok(Math.abs(x0 - (THUMB_W - x1)) < 1e-9 && Math.abs(y0 - (THUMB_H - y1)) < 1e-9, 'in the middle');
  assert.ok(x1 - x0 > THUMB_W * 0.85, 'fills the width');
  // tall: the height decides
  const g = thumbFit([0, 0, 50, 5000]);
  const [, ty0] = place(g, 0, 0), [, ty1] = place(g, 50, 5000);
  assert.ok(ty0 > 0 && ty1 < THUMB_H && ty1 - ty0 > THUMB_H * 0.8);
});

test('a small drawing is not blown up', () => {
  const f = thumbFit([10, 10, 20, 15]);
  assert.equal(f.scale, 1);
  const [cx, cy] = place(f, 15, 12.5);
  assert.deepEqual([cx, cy], [THUMB_W / 2, THUMB_H / 2]);
  // a single dot has no size, and still a place
  const d = thumbFit([5, 5, 5, 5]);
  assert.deepEqual(place(d, 5, 5), [THUMB_W / 2, THUMB_H / 2]);
});

test('text is folded for finding: case, accents and spaces do not matter', () => {
  assert.equal(fold('  Über\n\tCAFÉ  '), 'uber cafe');
  assert.equal(fold(undefined), '');
});

test('a board is found by what its text boxes say, not by its strokes', () => {
  const items = [
    { kind: 'stroke', pts: [0, 0, 0.5] },
    { kind: 'text', text: 'Lineární  Algebra' },
    { kind: 'image', asset: 'x' },
    { kind: 'text', text: '$\\alpha + \\beta$' },
  ];
  assert.equal(findText(items), 'linearni algebra $\\alpha + \\beta$');
  assert.equal(findText([]), '');
  assert.equal(findText([{ kind: 'text', text: 'x'.repeat(MAX_FIND * 2) }]).length, MAX_FIND);
});

test('a search finds a board when every word is in its name or text', () => {
  const text = findText([{ kind: 'text', text: 'Eigenvalues of $A$' }]);
  assert.ok(boardMatches('', 'Anything'));
  assert.ok(boardMatches('   ', 'Anything'));
  assert.ok(boardMatches('lin', 'Lineární algebra', text));
  assert.ok(boardMatches('LINEARNI eigen', 'Lineární algebra', text));
  assert.ok(boardMatches('eigenvalues', 'Untitled board', text));
  assert.ok(!boardMatches('eigen calculus', 'Lineární algebra', text));
  assert.ok(!boardMatches('physics', 'Untitled board'));
  // a word does not run from the name into the text
  assert.ok(!boardMatches('boardeigen', 'Untitled board', text));
});
