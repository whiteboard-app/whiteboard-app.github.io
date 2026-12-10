import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaToPut } from '../src/store.js';

const g1 = { owner: 'o', repo: 'r', branch: 'main', path: 'b.svg', sha: 'a1', base: { s1: 'h' } };
const g2 = { ...g1, sha: 'b2', base: { s1: 'h', s2: 'k' } };

test('a save keeps the link to GitHub the store has: a tab with an old copy cannot undo a commit', () => {
  const stored = { id: 'b', name: 'B', updated: 2, github: g2 };
  // the other tab never saw the board linked
  assert.deepEqual(metaToPut(stored, { id: 'b', name: 'B', updated: 3 }), { id: 'b', name: 'B', updated: 3, github: g2 });
  // it saw an older commit
  assert.equal(metaToPut(stored, { id: 'b', name: 'B', updated: 3, github: g1 }).github, g2);
  // nor bring back a link another tab took away
  assert.equal('github' in metaToPut({ id: 'b', name: 'B' }, { id: 'b', name: 'B', github: g1 }), false);
});

test('the link is written as given only when the save is of the link', () => {
  const stored = { id: 'b', name: 'B', github: g1 };
  assert.equal(metaToPut(stored, { id: 'b', name: 'B', github: g2 }, { github: true }).github, g2);
  assert.equal('github' in metaToPut(stored, { id: 'b', name: 'B' }, { github: true }), false); // unlinked
});

test('the share is kept as stored the same way, and once shared a board stays so', () => {
  const share = { key: 'k', pub: 'p' };
  const stored = { id: 'b', name: 'B', share, shared: true };
  assert.equal(metaToPut(stored, { id: 'b', name: 'B' }).share, share);
  assert.equal(metaToPut(stored, { id: 'b', name: 'B', shared: false }).shared, true);
  assert.equal('share' in metaToPut(stored, { id: 'b', name: 'B' }, { share: true }), false);
  assert.equal(metaToPut(stored, { id: 'b', name: 'B' }, { share: true }).shared, true);
  assert.equal(metaToPut({ id: 'b' }, { id: 'b', share }).share, undefined);
});

test('a board not stored yet is put as it is, its link included, when the save makes it', () => {
  const m = { id: 'n', name: 'N', github: g1 };
  assert.equal(metaToPut(undefined, m, { create: true }), m);
});

test('a save does not bring back a board deleted meanwhile (in another tab)', () => {
  const m = { id: 'n', name: 'N', updated: 5 };
  assert.equal(metaToPut(undefined, m), null);
  assert.equal(metaToPut(undefined, m, { share: true, github: true }), null);
});
