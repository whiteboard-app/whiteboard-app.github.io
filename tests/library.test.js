import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSegment, normFolder, folderOf, parentOf, folderName, crumbs, isWithin, allFolders, subfolders, sortBoards, countIn, movedFolder, copyName, MAX_DEPTH, MAX_SEGMENT } from '../src/library.js';
import { metaToPut } from '../src/store.js';

test('folder names are what any file system takes', () => {
  assert.equal(cleanSegment('  Maths   1 '), 'Maths 1');
  assert.equal(cleanSegment('a/b\\c:d*e?"<>|'), 'a-b-c-d-e-----');
  assert.equal(cleanSegment('.hidden'), 'hidden');
  assert.equal(cleanSegment('..'), '');
  assert.equal(cleanSegment('x'.repeat(200)).length, MAX_SEGMENT);
  assert.equal(normFolder('/School//Maths/ '), 'School/Maths');
  assert.equal(normFolder('a/../b'), 'a/b');
  assert.equal(normFolder(Array.from({ length: 20 }, (_, i) => `f${i}`).join('/')).split('/').length, MAX_DEPTH);
  assert.equal(folderOf({}), '');
  assert.equal(folderOf({ folder: 7 }), '');
  assert.equal(folderOf({ folder: 'A/B' }), 'A/B');
});

test('folders: their path, parents and what is in them', () => {
  assert.equal(parentOf('A/B/C'), 'A/B');
  assert.equal(parentOf('A'), '');
  assert.equal(folderName('A/B/C'), 'C');
  assert.deepEqual(crumbs('A/B'), [{ name: 'Library', path: '' }, { name: 'A', path: 'A' }, { name: 'B', path: 'A/B' }]);
  assert.ok(isWithin('A/B', 'A') && isWithin('A', 'A') && isWithin('A', ''));
  assert.ok(!isWithin('AB', 'A'));
  const boards = [{ folder: 'A/B' }, { folder: 'A' }, {}, { folder: 'C/D/E' }];
  const all = allFolders(boards, ['Empty', 'A/New']);
  assert.deepEqual([...all].sort(), ['A', 'A/B', 'A/New', 'C', 'C/D', 'C/D/E', 'Empty']);
  assert.deepEqual(subfolders(all, ''), ['A', 'C', 'Empty']);
  assert.deepEqual(subfolders(all, 'A'), ['A/B', 'A/New']);
  assert.equal(countIn(boards, 'A'), 2);
  assert.equal(countIn(boards, ''), 4);
});

test('a folder moved or renamed takes what is in it along', () => {
  assert.equal(movedFolder('A/B', 'A', 'X'), 'X/B');
  assert.equal(movedFolder('A', 'A', 'X/Y'), 'X/Y');
  assert.equal(movedFolder('AB', 'A', 'X'), 'AB');
  assert.equal(movedFolder('A/B', 'A/B', ''), '', 'to the top');
});

test('boards sorted by when they changed, were made, or by name (numbers as numbers)', () => {
  const b = [{ name: 'b 10', created: 1, updated: 5 }, { name: 'B 9', created: 3, updated: 4 }, { name: 'a', created: 2, updated: 6 }];
  assert.deepEqual(sortBoards(b).map((x) => x.name), ['a', 'b 10', 'B 9']);
  assert.deepEqual(sortBoards(b, 'created').map((x) => x.name), ['B 9', 'a', 'b 10']);
  assert.deepEqual(sortBoards(b, 'name').map((x) => x.name), ['a', 'B 9', 'b 10']);
  assert.notEqual(sortBoards(b), b, 'a new array');
});

test('a copy is named after the board, and not as another one is', () => {
  assert.equal(copyName('Notes'), 'Notes (copy)');
  assert.equal(copyName('Notes', ['Notes (copy)']), 'Notes (copy 2)');
  assert.equal(copyName('Notes (copy)', ['Notes (copy)']), 'Notes (copy 2)');
});

test('a save keeps the folder and the star the store has, unless it is of them', () => {
  const stored = { id: 'b', name: 'B', folder: 'X', fav: true };
  assert.deepEqual(metaToPut(stored, { id: 'b', name: 'C' }), { id: 'b', name: 'C', folder: 'X', fav: true });
  assert.equal(metaToPut(stored, { id: 'b', name: 'B', folder: 'Old' }).folder, 'X');
  const moved = metaToPut(stored, { id: 'b', name: 'B', folder: 'Y' }, { library: true });
  assert.deepEqual([moved.folder, 'fav' in moved], ['Y', false]);
  assert.equal(metaToPut(undefined, { id: 'n', folder: 'Z' }, { create: true }).folder, 'Z');
});

test('a folder name cut to MAX_SEGMENT does not end in half an emoji', () => {
  const name = cleanSegment('a'.repeat(MAX_SEGMENT - 1) + '\u{1F600}b');
  assert.equal(name, 'a'.repeat(MAX_SEGMENT - 1));
  assert.ok(normFolder(`x/${'a'.repeat(MAX_SEGMENT - 2)}\u{1F600}b`).endsWith('\u{1F600}'));
  assert.doesNotThrow(() => encodeURIComponent(normFolder(`${'a'.repeat(MAX_SEGMENT - 1)}\u{1F600}`)));
});
