// Merging a board with its file on GitHub, item by item.
//
// A board saved to GitHub remembers what the file held when they last agreed (`base`: each
// item's id and a hash of it). When both have changed since, each item goes the way that
// changed it: changed here only, it is kept as here; changed there only, it is taken from
// there; deleted on one side and untouched on the other, it is deleted. Changed on both
// sides, the change made here wins, and it is counted as a conflict (as is a deletion on one
// side of an item changed on the other: the change is kept).
//
// Pure, tested headless.

import { plain } from './board.js';

/** Items are frozen: each is hashed once (a linked board's state is worked out after every save). */
const hashes = new WeakMap();

/** A short hash of an item as stored (FNV-1a, 52 bits). */
export function itemHash(it) {
  if (!Object.isFrozen(it)) return hashOf(it);
  let h = hashes.get(it);
  if (h === undefined) hashes.set(it, h = hashOf(it));
  return h;
}

function hashOf(it) {
  const s = JSON.stringify(plain(it));
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return (h1.toString(36) + (h2 & 0xfffff).toString(36));
}

/** What a list of items is, for a later merge: id → hash. */
export function fingerprint(items) {
  const out = {};
  for (const it of items) out[it.id] = itemHash(it);
  return out;
}

/**
 * Merge the board here (`local`) with the file (`remote`), both changed since `base`.
 * @param {Record<string, string> | null} base  what both were (fingerprint), or null: never agreed
 * @param {import('./board.js').Item[]} local
 * @param {import('./board.js').Item[]} remote
 * @returns {{items: import('./board.js').Item[], remove: string[], add: import('./board.js').Item[],
 *   conflicts: number, differs: boolean}}
 *   `items`: the merge, bottom to top; `remove` and `add`: what turns the board here into it;
 *   `differs`: the merge is not what the file holds (it needs a commit)
 */
export function merge3(base, local, remote) {
  base ??= {};
  const L = new Map(local.map((it) => [it.id, it]));
  const R = new Map(remote.map((it) => [it.id, it]));
  const out = [];
  const remove = [], add = [];
  let conflicts = 0, differs = false;
  const ids = new Set([...L.keys(), ...R.keys()]);
  for (const id of ids) {
    const l = L.get(id), r = R.get(id), b = base[id];
    const lh = l && itemHash(l), rh = r && itemHash(r);
    let pick; // the item kept, or null: deleted
    if (lh === rh) pick = l;
    else if (b === undefined) {
      // new on one side, or (both new with one id: never) on both: here wins
      pick = l ?? r;
      if (l && r) conflicts++;
    } else {
      const lChanged = lh !== b, rChanged = rh !== b;
      if (!rChanged) pick = l ?? null;
      else if (!lChanged) pick = r ?? null;
      else {
        conflicts++;
        pick = l ?? r; // both changed: here wins; a deletion loses to a change
      }
    }
    if (!pick) {
      if (l) remove.push(id);
      if (r) differs = true;
      continue;
    }
    out.push(pick);
    if (pick !== l) { if (l) remove.push(id); add.push(pick); }
    if (!r || (pick !== r && itemHash(pick) !== rh)) differs = true;
  }
  out.sort((a, b) => a.z - b.z);
  return { items: out, remove, add, conflicts, differs };
}

/**
 * What turns the board here (`local`) into `target` (an earlier version of its file, read
 * with its ids kept): the items that differ are replaced, those not in it removed, the rest
 * left alone. As with merge3, `remove` and `add` go onto the board as one commit.
 * @param {import('./board.js').Item[]} local
 * @param {import('./board.js').Item[]} target
 * @returns {{remove: string[], add: import('./board.js').Item[]}}
 */
export function restoreTo(local, target) {
  const L = new Map(local.map((it) => [it.id, it]));
  const T = new Set(target.map((it) => it.id));
  const remove = [], add = [];
  for (const it of local) if (!T.has(it.id)) remove.push(it.id);
  for (const it of target) {
    const l = L.get(it.id);
    if (l && itemHash(l) === itemHash(it)) continue;
    if (l) remove.push(it.id);
    add.push(it);
  }
  return { remove, add };
}
