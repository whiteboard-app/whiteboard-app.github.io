// Fingers, a pen and a mouse on the board: who draws, and when fingers move the view.
//
// ui.js feeds every pointer's down, move and up to a `Touches`, which answers with what to do:
// pass the pointer on to the editor, take back the editor's gesture, move the view, or undo
// and redo. One finger draws like the mouse; two pan and pinch-zoom, whatever the tool; a
// quick tap of two fingers is undo, of three redo. Once a pen has been used, fingers no longer
// draw (palm rejection): one finger pans, and while the pen is down they are not heard at all;
// nor while it hovers over the board (a pencil that does, on newer iPads, is about to write),
// nor just after it is lifted. A finger that landed just before the pen was the hand too: the
// view it panned goes back to where it was (put back, not panned back: on pages the view may
// have moved less than the finger, or not at all).
// While fingers may still be tapping, the view they move is held back, and dropped if it was a
// tap: an undo tap does not jog the view (nor stop following a presenter).
//
// Pure, tested headless.

/** a second finger this soon after the first takes back what the first began… */
export const TAKE_BACK_MS = 250;
/** …and so it does while the first has travelled less than this (px), in all */
export const TAKE_BACK_PX = 10;
/** a tap: every finger down and up within this (ms)… */
export const TAP_MS = 300;
/** …and none moved further than this (px) */
export const TAP_PX = 12;
/** after the pen is lifted, fingers landing this soon (ms) are the hand that holds it: not heard */
export const PALM_MS = 500;
/** a single finger that landed this soon (ms) before the pen, and is still down, was the hand */
export const PALM_BEFORE_MS = 600;
/** fingers landing this soon (ms) after the pen was last seen hovering are the hand */
export const HOVER_MS = 300;

/**
 * @typedef {{id: number, type: string, x: number, y: number, time: number}} Pointer
 * @typedef {{type: 'down'|'move'|'up'|'cancel', id: number, at?: Pointer}
 *   | {type: 'abort'}
 *   | {type: 'view', dx: number, dy: number, x: number, y: number, f: number}
 *   | {type: 'mark'|'back'}
 *   | {type: 'undo'|'redo'}} Action
 *   'down', 'move', 'up', 'cancel': give that pointer's event to the editor ('up' with `at`:
 *   the finger is still down, end the gesture where it is); 'abort': take back the editor's
 *   gesture as if it never was; 'view': pan by (dx, dy), then zoom by f about (x, y); 'mark':
 *   remember the view as it is, 'back': put it back as it was at the last 'mark'.
 */

export class Touches {
  constructor() {
    /** a pen has been used on this page: fingers no longer draw */
    this.penSeen = false;
    /** a pen is down: fingers are not heard */
    this.penDown = false;
    /** when the pen was last lifted (fingers landing soon after are the hand) */
    this.penUpAt = -Infinity;
    /** when the pen was last seen hovering over the board */
    this.penHoverAt = -Infinity;
    /** the finger panning alone, when it landed, and whether it has moved the view (sent) */
    this.lone = null;
    /** the pointer whose gesture the editor follows, or null */
    this.owner = null;
    /** the editor took no gesture from the finger that has it (a click of the text tool) */
    this.released = false;
    /** `path`: how far the finger has travelled */
    /** @type {Map<number, {x: number, y: number, x0: number, y0: number, t0: number, path: number, ignored: boolean}>} */
    this.fingers = new Map();
    /** 'idle', 'draw' (a finger is the editor's), 'pan' (one finger pans), 'pinch', or 'rest' (what is left of a pinch) */
    this.mode = 'idle';
    /** the two fingers of a pinch, and their middle and distance when last seen */
    this.pinch = null;
    /** a tap in the making: since when, how many fingers at most, and whether it can still be one */
    this.tap = null;
    /** how the fingers moved the view while they might be tapping, not sent yet: p ↦ f·p + (tx, ty), last about (x, y) */
    this.held = null;
  }

  /** Whether any finger is on the board. */
  get touching() { return this.fingers.size > 0; }

  #active() { return [...this.fingers].filter(([, f]) => !f.ignored); }

  /** The editor took no gesture from pointer `id`: it has nothing to finish. */
  release(id) {
    if (this.owner !== id) return;
    if (this.fingers.has(id)) this.released = true;
    else this.owner = null;
  }

  /** @param {Pointer} p @returns {Action[]} */
  down(p) {
    if (p.type !== 'touch') return this.#otherDown(p);
    const palm = this.penDown || (this.penSeen && p.time - this.penUpAt < PALM_MS) || p.time - this.penHoverAt < HOVER_MS;
    const f = { x: p.x, y: p.y, x0: p.x, y0: p.y, t0: p.time, path: 0, ignored: palm };
    this.fingers.set(p.id, f);
    if (f.ignored) return [];
    const active = this.#active();
    const n = active.length;
    if (n === 1) {
      if (this.owner !== null) { f.ignored = true; return []; } // the mouse is busy
      this.tap = { t0: p.time, most: 1, ok: true };
      if (this.penSeen) {
        this.mode = 'pan';
        this.lone = { id: p.id, t0: p.time, sent: false };
        return [];
      }
      this.mode = 'draw';
      this.owner = p.id;
      this.released = false;
      return [{ type: 'down', id: p.id }];
    }
    if (this.tap) this.tap.most = Math.max(this.tap.most, n);
    this.lone = null; // a pinch is meant
    const out = [];
    if (this.mode === 'draw') {
      // the first finger meant the pinch, not a stroke: take it back while it is young or
      // has hardly moved (in all: a circle back to where it began has moved), as if it never
      // was; else it was meant, and is kept
      const first = this.fingers.get(this.owner);
      const young = p.time - first.t0 <= TAKE_BACK_MS || first.path <= TAKE_BACK_PX;
      if (young) out.push({ type: 'abort' });
      else {
        if (!this.released) out.push({ type: 'up', id: this.owner, at: { id: this.owner, type: 'touch', x: first.x, y: first.y, time: p.time } });
        if (this.tap) this.tap.ok = false; // what was kept is not taken back by a tap
      }
      this.owner = null;
      this.released = false;
    }
    if (this.mode !== 'pinch') this.#startPinch(active.slice(0, 2).map(([id]) => id));
    return out;
  }

  /** @param {Pointer} p @returns {Action[]} */
  move(p) {
    if (p.type !== 'touch') {
      // the mouse or the pen; with no pointer down, it only hovers
      if (p.type === 'pen' && this.owner !== p.id && !this.penDown) { this.penSeen = true; this.penHoverAt = p.time; }
      if (this.owner === p.id || (this.owner === null && this.mode === 'idle')) return [{ type: 'move', id: p.id }];
      return [];
    }
    const f = this.fingers.get(p.id);
    if (!f || f.ignored) return [];
    const dx = p.x - f.x, dy = p.y - f.y;
    f.x = p.x; f.y = p.y;
    f.path += Math.hypot(dx, dy);
    if (this.tap && Math.hypot(f.x - f.x0, f.y - f.y0) > TAP_PX) this.tap.ok = false;
    if (this.mode === 'draw' && this.owner === p.id) return this.released ? [] : [{ type: 'move', id: p.id }];
    if (this.mode === 'pan') return dx || dy ? this.#panned(this.#view({ type: 'view', dx, dy, x: p.x, y: p.y, f: 1 }, p.time)) : [];
    if (this.mode === 'pinch' && this.pinch.ids.includes(p.id)) {
      const [mx, my, d] = this.#measure();
      const pc = this.pinch;
      const out = { type: 'view', dx: mx - pc.mx, dy: my - pc.my, x: mx, y: my, f: d / pc.d };
      Object.assign(pc, { mx, my, d });
      return out.dx || out.dy || out.f !== 1 ? this.#view(out, p.time) : [];
    }
    return [];
  }

  /** Before a lone finger's pan first moves the view, mark it, to put it back if it was the hand. */
  #panned(out) {
    if (!this.lone || !out.length || this.lone.sent) return out;
    this.lone.sent = true;
    return [{ type: 'mark' }, ...out];
  }

  /** Whether what the fingers do may still be a tap (and the view they move is held back). */
  #mayTap(time) { return !!this.tap?.ok && time - this.tap.t0 <= TAP_MS; }

  /** Move the view by `v`, or hold it back while the fingers may be tapping. */
  #view(v, time) {
    if (!this.held && !this.#mayTap(time)) return [v];
    // as a map of the window, a view is p ↦ f·p + f·d + (1 − f)·c, d its pan and c its middle
    const h = this.held ?? { f: 1, tx: 0, ty: 0 };
    this.held = {
      f: h.f * v.f,
      tx: v.f * h.tx + v.f * v.dx + (1 - v.f) * v.x,
      ty: v.f * h.ty + v.f * v.dy + (1 - v.f) * v.y,
      x: v.x, y: v.y,
    };
    return this.#mayTap(time) ? [] : this.#release();
  }

  /** What was held back of the view, as one view about where the fingers last were. */
  #release() {
    const h = this.held;
    this.held = null;
    if (!h || (h.f === 1 && !h.tx && !h.ty)) return [];
    return [{ type: 'view', dx: (h.tx - (1 - h.f) * h.x) / h.f, dy: (h.ty - (1 - h.f) * h.y) / h.f, x: h.x, y: h.y, f: h.f }];
  }

  /** @param {Pointer} p @param {boolean} cancel the browser took the pointer away @returns {Action[]} */
  up(p, cancel = false) {
    if (p.type !== 'touch') return this.#otherUp(p, cancel);
    const f = this.fingers.get(p.id);
    if (!f) return [];
    this.fingers.delete(p.id);
    if (f.ignored) return [];
    if (cancel && this.tap) this.tap.ok = false;
    const out = [];
    if (this.lone?.id === p.id) this.lone = null;
    if (this.owner === p.id) {
      if (!this.released) out.push({ type: cancel ? 'cancel' : 'up', id: p.id });
      this.owner = null;
      this.released = false;
      this.mode = 'idle';
    }
    const active = this.#active();
    if (this.mode === 'pinch' && this.pinch.ids.includes(p.id)) {
      // a finger left of three pinches on with the others; one left of two does nothing
      if (active.length >= 2) this.#startPinch(active.slice(0, 2).map(([id]) => id));
      else this.mode = 'rest';
    }
    if (!active.length) {
      const t = this.tap;
      if (t?.ok && t.most >= 2 && p.time - t.t0 <= TAP_MS) {
        out.push({ type: t.most === 2 ? 'undo' : 'redo' });
        this.held = null; // a tap: the view stays as it was
      }
      this.tap = null;
      this.pinch = null;
      this.mode = 'idle';
    }
    if (this.held && !this.#mayTap(p.time)) out.unshift(...this.#release());
    return out;
  }

  #otherDown(p) {
    const out = [];
    if (p.type === 'pen') {
      this.penSeen = true;
      this.penDown = true;
      // the pen wins: what a finger (likely the hand) began is taken back, and fingers rest
      if (this.mode === 'draw' && this.owner !== null) {
        out.push({ type: 'abort' });
        this.owner = null;
        this.released = false;
      }
      for (const f of this.fingers.values()) f.ignored = true;
      const lone = this.lone;
      this.lone = null;
      if (lone && this.fingers.has(lone.id) && p.time - lone.t0 <= PALM_BEFORE_MS) {
        // a finger alone, just before the pen: the hand, not a pan; the view goes back
        this.held = null;
        if (lone.sent) out.push({ type: 'back' });
      } else out.push(...this.#release()); // what the fingers did to the view stays
      this.mode = 'idle';
      this.pinch = null;
      this.tap = null;
    }
    if (this.owner !== null || this.mode !== 'idle') return out; // fingers are busy
    this.owner = p.id;
    this.released = false;
    out.push({ type: 'down', id: p.id });
    return out;
  }

  #otherUp(p, cancel) {
    if (p.type === 'pen') { this.penDown = false; this.penUpAt = p.time; }
    if (this.owner !== p.id) return [];
    this.owner = null;
    return [{ type: cancel ? 'cancel' : 'up', id: p.id }];
  }

  #startPinch(ids) {
    this.mode = 'pinch';
    this.pinch = { ids, mx: 0, my: 0, d: 1 };
    const [mx, my, d] = this.#measure();
    Object.assign(this.pinch, { mx, my, d });
  }

  /** The pinching fingers' middle and distance (never less than 1 px). */
  #measure() {
    const [a, b] = this.pinch.ids.map((id) => this.fingers.get(id));
    return [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))];
  }
}
