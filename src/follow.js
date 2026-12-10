// Following the presenter: on a shared board, one person presents and the others see what
// they see.
//
// A presenter puts `v: {r: [x0, y0, x1, y1], age, id}` into every awareness message (session.js):
// `r` the world rectangle their window shows (so that windows of any size can show it whole),
// `age` how many milliseconds ago they started presenting. The age, not a time, so that
// clocks that differ do not matter: each browser counts the start in its own clock, when the
// first message comes. Only one presenter matters at a time: the one who started last. That
// start includes the message's way over the network, so starts closer than TIE_MS are a tie,
// which the greater peer id wins: two people who click "present" at about the same time
// would otherwise each see the other as the later one, and both stop. `id` names the
// presentation (random, chosen when it starts): a follower who stopped following one is not
// pulled back into it when its presenter is seen again after a pause.
//
// Awareness comes from anyone on the board, view links included: every field is checked.
//
// Pure, tested headless.

const MAX_COORD = 1e9; // farther than anyone draws
const MAX_SIZE = 1e7; // wider than a window shows at the least zoom
const MIN_SIZE = 1e-3;
const MAX_AGE = 7 * 24 * 3600 * 1000;
const TIE_MS = 500;
const ID = /^[A-Za-z0-9_-]{1,24}$/;

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * A world rectangle a window shows, [x0, y0, x1, y1], from awareness (the presenter's, or
 * anyone's: people.js), or null when it is not one.
 * @returns {[number, number, number, number] | null}
 */
export function readRect(r) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(num)) return null;
  const [x0, y0, x1, y1] = r;
  if (r.some((c) => Math.abs(c) > MAX_COORD)) return null;
  const w = x1 - x0, h = y1 - y0;
  if (!(w >= MIN_SIZE && h >= MIN_SIZE && w <= MAX_SIZE && h <= MAX_SIZE)) return null;
  return [x0, y0, x1, y1];
}

/**
 * A presenter's view from awareness, or null when it is not one.
 * @returns {{rect: [number, number, number, number], age: number, id: string | null} | null}
 */
export function readView(v) {
  const rect = v && typeof v === 'object' ? readRect(v.r) : null;
  if (!rect) return null;
  const [x0, y0, x1, y1] = rect;
  const age = num(v.age) ? Math.min(MAX_AGE, Math.max(0, v.age)) : 0;
  const id = typeof v.id === 'string' && ID.test(v.id) ? v.id : null;
  return { rect: [x0, y0, x1, y1], age, id };
}

/**
 * The awareness field for this browser's view `rect`, presenting since `start` (ms, `now`'s
 * clock), the presentation `id` (if given).
 */
export function viewField(rect, start, now, id) {
  const r2 = (x) => Math.round(x * 100) / 100;
  const f = { r: rect.map(r2), age: Math.max(0, Math.round(now - start)) };
  if (id) f.id = id;
  return f;
}

/** Is a the later start? Starts closer than TIE_MS are a tie: the greater peer id, everywhere alike. */
const later = (a, b) => Math.abs(a.start - b.start) < TIE_MS ? a.peer > b.peer : a.start > b.start;

/**
 * Who presents, as this browser sees it.
 * @typedef {{peer: string, rect: [number, number, number, number], start: number, id: string | null}} Presenter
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
    const same = had && had.id === view.id;
    this.all.set(peer, { peer, rect: view.rect, start: same ? had.start : now - view.age, id: view.id });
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
