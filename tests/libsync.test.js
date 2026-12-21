import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardPath, planPull, planPush, goneAfter, mergeSets, readLibraryFile, libraryFile, isBoardFile, folderOfPath, inLibrary, LIBRARY_FILE } from '../src/libsync.js';

const lib = { owner: 'me', repo: 'notes', branch: 'main' };
const sha = (c) => c.repeat(40);
const link = (path, s) => ({ ...lib, path, sha: s });

test('a board’s file is <folder>/<name>.svg, numbered when the path is taken (whatever the case)', () => {
  assert.equal(boardPath('School/Maths', 'Week 1', new Set()), 'School/Maths/Week 1.svg');
  assert.equal(boardPath('', 'a/b: c?', new Set()), 'a b c.svg');
  assert.equal(boardPath('', 'Notes', new Set(['notes.svg'])), 'Notes (2).svg');
  assert.equal(boardPath('', 'Notes', new Set(['notes.svg', 'notes (2).svg'])), 'Notes (3).svg');
  assert.equal(boardPath('', 'Notes', new Set(['notes.svg']), 'Notes (7).svg'), 'Notes (7).svg', 'its own path kept while it fits');
  assert.equal(boardPath('X', 'Notes', new Set(), 'Notes.svg'), 'X/Notes.svg', 'moved to another folder');
});

test('which files are boards, and in which folder', () => {
  assert.ok(isBoardFile('a/b.svg') && isBoardFile('B.SVG'));
  assert.ok(!isBoardFile(LIBRARY_FILE) && !isBoardFile('.github/x.svg') && !isBoardFile('README.md'));
  assert.equal(folderOfPath('School/Maths/W.svg'), 'School/Maths');
  assert.equal(folderOfPath('W.svg'), '');
  assert.ok(inLibrary(link('a.svg', null), lib));
  assert.ok(!inLibrary({ ...lib, repo: 'other', path: 'a.svg' }, lib));
});

test('taking in: changed files are merged, new ones come, moved ones move, deleted ones go', () => {
  const files = [
    { path: 'A.svg', sha: sha('1') }, // unchanged
    { path: 'B.svg', sha: sha('9') }, // changed there
    { path: 'Moved/C.svg', sha: sha('3') }, // C, moved there
    { path: 'New.svg', sha: sha('4') }, // new there
    { path: 'Gone here.svg', sha: sha('5') }, // deleted here, unchanged there
    { path: 'Gone but changed.svg', sha: sha('7') }, // deleted here, changed there
    { path: 'README.md', sha: sha('8') },
  ];
  const boards = [
    { id: 'a', name: 'A', github: link('A.svg', sha('1')) },
    { id: 'b', name: 'B', github: link('B.svg', sha('2')) },
    { id: 'c', name: 'C', github: link('C.svg', sha('3')) },
    { id: 'd', name: 'D', github: link('D.svg', sha('6')) }, // deleted there, unchanged here
    { id: 'e', name: 'E', github: link('E.svg', sha('c')), changed: true }, // deleted there, changed here
    { id: 'f', name: 'F' }, // not in the repository yet
    { id: 'g', name: 'G', github: { ...lib, repo: 'other', path: 'G.svg', sha: sha('d') } },
  ];
  const gone = [{ path: 'Gone here.svg', sha: sha('5') }, { path: 'Gone but changed.svg', sha: sha('6') }, { path: 'Long gone.svg', sha: sha('a') }];
  const p = planPull({ files, boards, lib, gone });
  assert.deepEqual(p.take, [{ id: 'b', path: 'B.svg', sha: sha('9') }]);
  assert.deepEqual(p.moved, [{ id: 'c', path: 'Moved/C.svg' }]);
  assert.deepEqual(p.drop, ['d']);
  assert.deepEqual(p.again, ['e']);
  assert.deepEqual(p.fresh.map((f) => f.path).sort(), ['Gone but changed.svg', 'New.svg']);
  assert.deepEqual(p.gone, [{ path: 'Gone here.svg', sha: sha('5') }]);
});

test('writing: changed, new and moved boards, and the files of boards deleted here, in one go', () => {
  const files = [{ path: 'A.svg', sha: sha('1') }, { path: 'B.svg', sha: sha('2') }, { path: 'Notes.svg', sha: sha('3') }, { path: 'Old.svg', sha: sha('4') }, { path: 'X/R.svg', sha: sha('5') }];
  const boards = [
    { id: 'a', name: 'A', github: link('A.svg', sha('1')) }, // as there: nothing
    { id: 'b', name: 'B', github: link('B.svg', sha('2')), changed: true },
    { id: 'n', name: 'Notes' }, // new, its name taken
    { id: 'm', name: 'M', folder: 'School', github: link('Notes.svg', sha('3')) }, // renamed and moved here
    { id: 'r', name: 'R', folder: 'X', github: link('X/R.svg', null) }, // to be written again
    { id: 'o', name: 'O', github: { ...lib, repo: 'other', path: 'O.svg', sha: sha('6') }, changed: true },
  ];
  const p = planPush({ files, boards, lib, gone: [{ path: 'Old.svg', sha: sha('4') }, { path: 'Never.svg', sha: sha('7') }] });
  assert.deepEqual(p.remove, ['Old.svg']);
  assert.deepEqual(p.write, [
    { id: 'b', path: 'B.svg', from: null },
    { id: 'r', path: 'X/R.svg', from: null },
    { id: 'n', path: 'Notes (2).svg', from: null },
    { id: 'm', path: 'School/M.svg', from: 'Notes.svg' },
  ]);
});

test('two boards of one name in one folder get two files', () => {
  const p = planPush({ files: [], boards: [{ id: '1', name: 'Untitled' }, { id: '2', name: 'Untitled' }], lib });
  assert.deepEqual(p.write.map((w) => w.path), ['Untitled.svg', 'Untitled (2).svg']);
});

test('a path freed here and given to another board is written, not also deleted (one commit)', () => {
  // board "Notes" deleted here, and a new board "Notes" made before the next sync
  const files = [{ path: 'Notes.svg', sha: sha('1') }];
  const gone = [{ path: 'Notes.svg', sha: sha('1') }];
  const boards = [{ id: 'b', name: 'Notes' }];
  const pull = planPull({ files, boards, lib, gone });
  assert.deepEqual(planPush({ files, boards, lib, gone: pull.gone }), { write: [{ id: 'b', path: 'Notes.svg', from: null }], remove: [] });
  // "Notes" renamed "Notes old", and a new "Notes"
  const p = planPush({ files, boards: [{ id: 'a', name: 'Notes old', github: link('Notes.svg', sha('1')) }, { id: 'b', name: 'Notes' }], lib });
  assert.deepEqual(p, { write: [{ id: 'a', path: 'Notes old.svg', from: null }, { id: 'b', path: 'Notes.svg', from: null }], remove: [] });
});

test('a board deleted while a sync runs is still deleted there at the next one', () => {
  const old = { path: 'Old.svg', sha: sha('1') }, other = { path: 'Other.svg', sha: sha('2') }, done = { path: 'Done.svg', sha: sha('3') };
  // the sync planned from [other, done]: done is gone there too, other still to go; Old deleted meanwhile
  assert.deepEqual(goneAfter([other, done], [other], [other, done, old]), [other, old]);
  // deleted again at a path whose deletion was planned: the newer one wins
  const again = { path: 'Other.svg', sha: sha('4') };
  assert.deepEqual(goneAfter([other], [other], [again]), [again]);
  assert.deepEqual(goneAfter([], [], []), []);
});

test('favourites and folders merge as sets: what one side added is in, what one took out is out', () => {
  assert.deepEqual(mergeSets(['a', 'b'], ['a', 'b', 'c'], ['b', 'd']), ['b', 'c', 'd']);
  assert.deepEqual(mergeSets([], ['x'], ['x']), ['x']);
  assert.deepEqual(mergeSets(['x'], [], ['x']), []);
});

test('the library file is read as untrusted, and written back the same', () => {
  const t = libraryFile({ favourites: ['b.svg', 'a.svg'], folders: ['Empty'] });
  assert.deepEqual(readLibraryFile(t), { favourites: ['a.svg', 'b.svg'], folders: ['Empty'] });
  assert.deepEqual(readLibraryFile('{"favourites": ["x.svg", 3, "../y.svg", "z.txt"], "folders": ["ok", "a//b", "", 1]}'), { favourites: ['x.svg'], folders: ['ok'] });
  assert.deepEqual(readLibraryFile('not json'), { favourites: [], folders: [] });
});
