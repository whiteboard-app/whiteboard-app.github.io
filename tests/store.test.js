import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaToPut, sweepAssets, copyBoard, listBoards } from '../src/store.js';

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

test('an old copy does not put back the old name, surface or background (another tab changed them)', () => {
  const stored = { id: 'b', name: 'Renamed', nameV: [9, 'A'], surface: 'blackboard', background: 'grid', updated: 2 };
  const tabB = { id: 'b', name: 'Old', nameV: [3, 'B'], surface: 'paper', background: 'dots', updated: 3 };
  const m = metaToPut(stored, tabB);
  assert.deepEqual([m.name, m.nameV, m.surface, m.background, m.updated], ['Renamed', [9, 'A'], 'blackboard', 'grid', 3]);
  // a look the store has none of is not made up
  assert.equal('surface' in metaToPut({ id: 'b', name: 'B' }, { id: 'b', name: 'B', surface: 'paper' }), false);
});

test('a newer name, and the look when the save is of it, are written as given', () => {
  const stored = { id: 'b', name: 'Old', nameV: [3, 'B'], surface: 'paper', background: 'dots' };
  const m = metaToPut(stored, { id: 'b', name: 'New', nameV: [4, 'A'], surface: 'blackboard', background: 'grid' }, { look: true });
  assert.deepEqual([m.name, m.nameV, m.surface, m.background], ['New', [4, 'A'], 'blackboard', 'grid']);
  // never stamped (a board from before names were): the name given
  assert.equal(metaToPut({ id: 'b', name: 'Old' }, { id: 'b', name: 'New' }).name, 'New');
  assert.equal(metaToPut({ id: 'b', name: 'Old', nameV: [2, 'x'] }, { id: 'b', name: 'New', nameV: [2, 'x'] }).name, 'New');
});

test('a save does not bring back a board deleted meanwhile (in another tab)', () => {
  const m = { id: 'n', name: 'N', updated: 5 };
  assert.equal(metaToPut(undefined, m), null);
  assert.equal(metaToPut(undefined, m, { share: true, github: true }), null);
});

// ---- an IndexedDB in memory, enough for sweepAssets and copyBoard, which logs their transactions

const cmp = (a, b) => {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = cmp(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};
const range = (lo, hi, loOpen, hiOpen) => ({
  includes: (k) => (lo === undefined || cmp(k, lo) > (loOpen ? 0 : -1)) && (hi === undefined || cmp(k, hi) < (hiOpen ? 0 : 1)),
});
const idb = { stores: new Map(), log: [] };

function fakeTransaction(names, mode = 'readonly') {
  const entry = { stores: [names].flat(), mode, read: 0 };
  idb.log.push(entry);
  let pending = 0;
  const tx = {};
  const settle = () => setTimeout(() => { if (!pending) tx.oncomplete?.(); });
  const request = (fn) => {
    const req = {};
    pending++;
    setTimeout(() => { req.result = fn(); req.onsuccess?.(); pending--; settle(); });
    return req;
  };
  tx.objectStore = (name) => {
    const { keyPath, data } = idb.stores.get(name);
    const keyOf = (v) => (Array.isArray(keyPath) ? keyPath.map((k) => v[k]) : v[keyPath]);
    const sorted = (q) => [...data.values()].filter((e) => q == null || (q.includes ? q.includes(e.key) : cmp(e.key, q) === 0)).sort((a, b) => cmp(a.key, b.key));
    const write = () => assert.equal(mode, 'readwrite', `a write to ${name} in a ${mode} transaction`);
    return {
      get: (k) => request(() => data.get(JSON.stringify(k))?.value),
      put: (v) => { write(); return request(() => { data.set(JSON.stringify(keyOf(v)), { key: keyOf(v), value: structuredClone(v) }); }); },
      delete: (q) => { write(); return request(() => { for (const e of sorted(q)) data.delete(JSON.stringify(e.key)); }); },
      getAll: (q, count = Infinity) => request(() => {
        const rows = sorted(q).slice(0, count).map((e) => structuredClone(e.value));
        entry.read = Math.max(entry.read, rows.length);
        return rows;
      }),
      openCursor: () => {
        const all = sorted();
        let i = 0;
        const req = {};
        const step = () => {
          const r = request(() => {
            const e = all[i++];
            return e && {
              value: structuredClone(e.value),
              update: (v) => { write(); data.set(JSON.stringify(e.key), { key: e.key, value: structuredClone(v) }); },
              delete: () => { write(); data.delete(JSON.stringify(e.key)); },
              continue: step,
            };
          });
          r.onsuccess = () => { req.result = r.result; req.onsuccess?.(); };
        };
        step();
        return req;
      },
    };
  };
  settle();
  return tx;
}

globalThis.IDBKeyRange = { bound: (lo, hi) => range(lo, hi, false, false), lowerBound: (lo, open = false) => range(lo, undefined, open, false) };
globalThis.indexedDB = {
  open: () => {
    const req = {};
    setTimeout(() => {
      req.result = {
        objectStoreNames: { contains: (n) => idb.stores.has(n) },
        createObjectStore: (n, { keyPath }) => idb.stores.set(n, { keyPath, data: new Map() }),
        transaction: fakeTransaction,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const DAY = 24 * 3600 * 1000;
const seed = (name, rows) => {
  const { keyPath, data } = idb.stores.get(name);
  data.clear();
  for (const v of rows) {
    const key = Array.isArray(keyPath) ? keyPath.map((k) => v[k]) : v[keyPath];
    data.set(JSON.stringify(key), { key, value: v });
  }
};
const assetsNow = () => Object.fromEntries([...idb.stores.get('assets').data.values()].map((e) => [e.value.id, e.value.unused ?? null]));

test('a sweep reads the items in batches, only to read, and still finds every picture in use', async () => {
  await listBoards(); // the stores are made
  const now = 10 * DAY;
  const items = [];
  for (const b of ['a', 'b', 'c']) for (let i = 0; i < 700; i++) items.push({ b, id: `s${String(i).padStart(4, '0')}`, kind: 'stroke', pts: [0, 0, 0.5] });
  items.push({ b: 'c', id: 'z-last', kind: 'image', asset: 'P' }); // the very last record
  items.push({ b: 'b', id: 's0350x', kind: 'image', asset: 'M' }); // in the middle
  items.push({ b: 'a', id: 'gone', del: true, kind: 'image', asset: 'T' }); // a deletion uses nothing
  seed('items', items);
  seed('assets', [
    { id: 'P', unused: now - 2 * DAY }, { id: 'M', unused: now - 2 * DAY }, { id: 'T', unused: now - 2 * DAY },
    { id: 'K', unused: now - 2 * DAY }, { id: 'N' }, { id: 'U', unused: now - DAY / 2 },
  ]);
  idb.log.length = 0;
  const counts = await sweepAssets({ keep: ['K'], now });
  assert.deepEqual(counts, { pictures: 6, marked: 1, unmarked: 3, deleted: 1 });
  assert.deepEqual(assetsNow(), { P: null, M: null, K: null, N: now, U: now - DAY / 2 });
  const reads = idb.log.filter((t) => t.stores.includes('items'));
  for (const t of reads) {
    assert.notEqual(t.mode, 'readwrite', 'saving is not held up while the items are read');
    assert.ok(t.read <= 500, `${t.read} items in memory at once`);
  }
  assert.ok(reads.length >= 5);
});

test('a board copied takes the mark off its pictures, as a save does', async () => {
  await listBoards();
  seed('boards', [{ id: 'a', name: 'A' }]);
  seed('items', [{ b: 'a', id: 'i', kind: 'image', asset: 'P', v: [3, 'x'] }, { b: 'a', id: 'g', del: true, v: [4, 'x'] }]);
  seed('assets', [{ id: 'P', unused: 5 }, { id: 'Q', unused: 5 }]);
  await copyBoard('a', { id: 'b', name: 'A (2)' });
  assert.deepEqual(assetsNow(), { P: null, Q: 5 });
  const copied = [...idb.stores.get('items').data.values()].map((e) => e.value).filter((r) => r.b === 'b');
  assert.deepEqual(copied, [{ b: 'b', id: 'i', kind: 'image', asset: 'P', v: [0, ''] }]);
});
