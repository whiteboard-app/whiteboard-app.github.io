// Merging a board's changes between browsers: every item and every deletion carries a version
// stamp [counter, peer] (a Lamport clock), and of two versions of an item the later stamp wins.
// So everyone ends up with the same board, whatever order changes arrive in, and changes
// made offline merge when the browsers meet again.
//
// An entry is {id, v, item}: the item now (as plain() gives it), or null when it was deleted.
//
// Pure, tested headless.

import { plain, makeItem, MAX_Z } from './board.js';
import { readItem } from './svgfile.js';

/** @typedef {[number, string]} Version */
/** @typedef {{id: string, v: Version, item: object | null}} Entry */

/** Compare two versions: < 0, 0, > 0. */
export const cmp = (a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);

const ID = /^[a-z0-9]{1,40}$/;
// Counters stay far below 2^53, so that the next stamp is always a safe integer. A counter is
// at most the number of changes ever made to the board, by anyone, so a stamp from elsewhere
// is honestly ahead of what this browser knew when it opened the board by no more than the
// changes made since that it has not seen: fewer than AHEAD (4 billion), even for a peer back
// from a long time offline. So stamps from elsewhere may take the clock at most AHEAD past
// where this browser's own knowledge put it (`#ceiling`), however many there are and however
// they come (one entry after another, in many messages): one peer cannot use the counters up
// and stop everyone's changes. Opened again, the board starts from what was kept, so a hostile
// peer gains at most AHEAD a visit: 2^20 visits from MAX_CLOCK.
const MAX_CLOCK = 2 ** 52;
export const AHEAD = 2 ** 32;
/** A well-formed version stamp. */
export const validVersion = (v) => Array.isArray(v) && v.length === 2 && Number.isSafeInteger(v[0]) && v[0] >= 0 && v[0] <= MAX_CLOCK && typeof v[1] === 'string' && v[1].length <= 40;

/** An item from another browser, checked like one from a file, keeping its id and place. */
export function checkItem(raw, id) {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.z) || Math.abs(raw.z) > MAX_Z) return null;
  const it = readItem(raw, raw.z);
  return it && makeItem({ ...plain(it), id });
}

export class Replica {
  /**
   * @param {string} peer  this browser's name in version stamps
   * @param {{versions?: Map<string, Version>, tombs?: Map<string, Version>}} known
   */
  constructor(peer, { versions = new Map(), tombs = new Map() } = {}) {
    this.peer = peer;
    this.versions = versions;
    this.tombs = tombs;
    this.clock = 0;
    this.#ceiling = AHEAD;
    for (const v of [...versions.values(), ...tombs.values()]) this.see(v);
  }

  /** the most a stamp from elsewhere may be */
  #ceiling;

  /** A stamp kept here (or made here): the clock goes past it. */
  see(v) {
    if (!validVersion(v) || v[0] <= this.clock) return;
    this.clock = v[0];
    this.#ceiling = Math.max(this.#ceiling, this.clock + AHEAD);
  }
  /** A stamp from elsewhere, once `accepts` took it: the clock goes past it, the ceiling stays. */
  take(v) { if (this.accepts(v) && v[0] > this.clock) this.clock = v[0]; }
  /** May a stamp from elsewhere be taken: well-formed, and not absurdly far ahead? */
  accepts(v) { return validVersion(v) && v[0] <= this.#ceiling; }
  tick() {
    // a change made here: those who see it may go one further
    this.#ceiling = Math.min(MAX_CLOCK, this.#ceiling + 1);
    return /** @type {Version} */ ([++this.clock, this.peer]);
  }
  version(id) { return this.versions.get(id) ?? this.tombs.get(id) ?? null; }

  /**
   * A change made here: stamp it, and return the entries to send.
   * @param {{removed: import('./board.js').Item[], added: import('./board.js').Item[]}} change
   * @returns {Entry[]}
   */
  local({ removed, added }) {
    const out = [];
    const again = new Set(added.map((it) => it.id));
    for (const it of removed) {
      if (again.has(it.id)) continue;
      const v = this.tick();
      this.versions.delete(it.id);
      this.tombs.set(it.id, v);
      out.push({ id: it.id, v, item: null });
    }
    for (const it of added) {
      const v = this.tick();
      this.tombs.delete(it.id);
      this.versions.set(it.id, v);
      out.push({ id: it.id, v, item: plain(it) });
    }
    return out;
  }

  /**
   * Entries from elsewhere: what changes here (only the newer ones win; anything malformed
   * is ignored).
   * @param {Entry[]} entries
   * @returns {{removed: string[], added: import('./board.js').Item[]}}
   */
  remote(entries) {
    const removed = [], added = [];
    if (!Array.isArray(entries)) return { removed, added };
    for (const e of entries) {
      if (!e || typeof e.id !== 'string' || !ID.test(e.id) || !this.accepts(e.v)) continue;
      const cur = this.version(e.id);
      if (cur && cmp(e.v, cur) <= 0) continue;
      if (e.item === null) {
        this.take(e.v);
        this.versions.delete(e.id);
        this.tombs.set(e.id, e.v);
        removed.push(e.id);
      } else {
        const it = checkItem(e.item, e.id);
        if (!it) continue;
        this.take(e.v);
        this.tombs.delete(e.id);
        this.versions.set(e.id, e.v);
        added.push(it);
      }
    }
    return { removed, added };
  }

  /** Everything, to send to a browser that has just come: the items and the deletions. */
  snapshot(items) {
    const out = items.map((it) => ({ id: it.id, v: this.versions.get(it.id) ?? [0, ''], item: plain(it) }));
    for (const [id, v] of this.tombs) out.push({ id, v, item: null });
    return out;
  }
}
