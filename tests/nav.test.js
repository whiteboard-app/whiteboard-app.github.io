import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardFromHash, hashFor, fileName, selectionName } from '../src/nav.js';

test('the board id in the address', () => {
  assert.equal(boardFromHash('#board=abc123'), 'abc123');
  assert.equal(boardFromHash(hashFor('x9')), 'x9');
  assert.equal(boardFromHash(''), null);
  assert.equal(boardFromHash('#other=1'), null);
  assert.equal(boardFromHash('#board=../../etc'), null);
  assert.equal(boardFromHash('#board=' + 'a'.repeat(41)), null);
});

test('file names', () => {
  assert.equal(fileName('Lecture 3: proofs'), 'Lecture 3 proofs.svg');
  assert.equal(fileName('a/b\\c'), 'a b c.svg');
  assert.equal(fileName('...'), 'Whiteboard.svg');
  assert.equal(fileName('  '), 'Whiteboard.svg');
  assert.equal(fileName('Příliš žluťoučký'), 'Příliš žluťoučký.svg');
  // a cut does not leave half an emoji, which encodeURIComponent refuses
  const f = fileName('a'.repeat(119) + '😀 notes');
  assert.equal(f, 'a'.repeat(119) + '.svg');
  encodeURIComponent(f);
  assert.equal(fileName('a'.repeat(118) + '😀 notes'), 'a'.repeat(118) + '😀.svg');
});

test('a file of the selection only is named after the board', () => {
  assert.equal(selectionName('Lecture 3'), 'Lecture 3 (selection)');
  assert.equal(fileName(selectionName('Lecture 3'), 'png'), 'Lecture 3 (selection).png');
  assert.equal(selectionName('  '), 'Whiteboard (selection)');
  // a long name: the mark stays, so the file is not named as the whole board's
  const long = 'Lecture notes '.repeat(15);
  assert.notEqual(fileName(selectionName(long), 'png'), fileName(long, 'png'));
  assert.match(fileName(selectionName(long), 'png'), / \(selection\)\.png$/);
  assert.match(fileName(selectionName('x'.repeat(99) + '😀'), 'png'), /^x{99} \(selection\)\.png$/, 'not half an emoji');
});
