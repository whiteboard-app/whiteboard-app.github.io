// Following the presenter: on a shared board, one person presents and the others see what
// they see.
//
// A presenter puts `v: {r: [x0, y0, x1, y1], age}` into every awareness message (session.js):
// `r` the world rectangle their window shows (so that windows of any size can show it whole),
// `age` how many milliseconds ago they started presenting. The age, not a time, so that
// clocks that differ do not matter: each browser counts the start in its own clock, when the
// first message comes. Only one presenter matters at a time: the one who started last.
//
// Awareness comes from anyone on the board, view links included: every field is checked.
//
// Pure, tested headless.

const MAX_COORD = 1e9; // farther than anyone draws
const MAX_SIZE = 1e7; // wider than a window shows at the least zoom
const MIN_SIZE = 1e-3;
const MAX_AGE = 7 * 24 * 3600 * 1000;

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * A presenter's view from awareness, or null when it is not one.
 * @returns {{rect: [number, number, number, number], age: number} | null}
 */
export function readView(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.r) || v.r.length !== 4 || !v.r.every(num)) return null;
  const [x0, y0, x1, y1] = v.r;
  if (v.r.some((c) => Math.abs(c) > MAX_COORD)) return null;
  const w = x1 - x0, h = y1 - y0;
  if (!(w >= MIN_SIZE && h >= MIN_SIZE && w <= MAX_SIZE && h <= MAX_SIZE)) return null;
  const age = num(v.age) ? Math.min(MAX_AGE, Math.max(0, v.age)) : 0;
  return { rect: [x0, y0, x1, y1], age };
}

/** The awareness field for this browser's view `rect`, presenting since `start` (ms, `now`'s clock). */
export function viewField(rect, start, now) {
  const r2 = (x) => Math.round(x * 100) / 100;
  return { r: rect.map(r2), age: Math.max(0, Math.round(now - start)) };
}

/** Is a the later start? Ties (the same millisecond) go to the greater peer id, everywhere alike. */
const later = (a, b) => a.start > b.start || (a.start === b.start && a.peer > b.peer);

/**
 * Who presents, as this browser sees it.
 * @typedef {{peer: string, rect: [number, number, number, number], start: number}} Presenter
 */
export class Presenters {
  constructor() {
    /** @type {Map<string, Presenter>} */
    this.all = new Map();
  }

  /**
   * A peer's awareness came, at `now` (this browser's clock): `v` its view field, if any. A
   * peer that goes on presenting keeps the start it was first seen with.
   */
  seen(peer, v, now) {
    const view = readView(v);
    if (!view) { this.all.delete(peer); return; }
    const had = this.all.get(peer);
    this.all.set(peer, { peer, rect: view.rect, start: had ? had.start : now - view.age });
  }

  /** A peer went (or said bye). */
  drop(peer) { this.all.delete(peer); }

  /** Forget those not among `here` (the peers still on the board). */
  keepOnly(here) { for (const id of this.all.keys()) if (!here.has(id)) this.all.delete(id); }

  clear() { this.all.clear(); }

  /**
   * The one who presents: the last to start, this browser included when `self` (its peer id
   * and start) is given.
   * @param {{peer: string, start: number} | null} [self]
   * @returns {Presenter | {peer: string, start: number} | null}
   */
  current(self = null) {
    let best = self;
    for (const p of this.all.values()) if (!best || later(p, best)) best = p;
    return best;
  }
}
