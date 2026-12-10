// Who is on a shared board: their colours, their initials, and what they say about themselves
// in awareness (where they look, whether they are drawing).
//
// A colour is one of PALETTE's (chosen in the share panel, or by default one picked from the
// peer id) and goes with the name in hello, state and aw messages (session.js) as `color`:
// "#rrggbb", or a palette id. Awareness carries `w: [x0, y0, x1, y1]`, the world rectangle
// the window shows, and `b: 1` while the pen, highlighter or eraser is down.
//
// Everything here comes from anyone on the board, view links included: every field is
// checked, and a colour is taken only as one of the palette's or as six hex digits.
//
// Pure, tested headless.

import { readRect } from './follow.js';

/** Colours to tell people apart: as far apart as can be, and readable on paper and blackboard. */
export const PALETTE = [
  { id: 'red', color: '#e03131' },
  { id: 'orange', color: '#e8590c' },
  { id: 'gold', color: '#c99700' },
  { id: 'green', color: '#2f9e44' },
  { id: 'teal', color: '#0c8599' },
  { id: 'blue', color: '#1c7ed6' },
  { id: 'violet', color: '#845ef7' },
  { id: 'purple', color: '#be4bdb' },
  { id: 'pink', color: '#e64980' },
  { id: 'brown', color: '#a5682a' },
];

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A colour received (or kept): "#rrggbb", lower case, or null when it is not one. */
export function readColor(v) {
  if (typeof v !== 'string') return null;
  const p = PALETTE.find((c) => c.id === v);
  if (p) return p.color;
  return HEX.test(v) ? v.toLowerCase() : null;
}

/** The palette's name for a colour, if it is one. */
export const colorName = (color) => PALETTE.find((c) => c.color === color)?.id ?? null;

const hash = (s) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};

/**
 * The colour of someone who chose none: one of the palette's, picked from their peer id,
 * passing over those in `taken` while any is left.
 */
export function defaultColor(peer, taken = []) {
  const n = PALETTE.length, at = hash(String(peer)) % n;
  for (let k = 0; k < n; k++) {
    const c = PALETTE[(at + k) % n].color;
    if (!taken.includes(c)) return c;
  }
  return PALETTE[at].color;
}

/**
 * This browser's colour: the one chosen, or else a default not taken by those with a smaller
 * peer id (they do not move for this one: so everyone settles, whoever comes when).
 * @param {string} peer
 * @param {unknown} chosen
 * @param {Iterable<[string, {color?: string | null}]>} others
 */
export function ownColor(peer, chosen, others) {
  const c = readColor(chosen);
  if (c) return c;
  const taken = [];
  for (const [id, p] of others) if (id < peer && p?.color) taken.push(p.color);
  return defaultColor(peer, taken);
}

/** The text that reads on a colour: white, or near black on a light one. */
export function textOn(color) {
  const c = readColor(color);
  if (!c) return '#ffffff';
  const lin = (i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return (1.05 / (l + 0.05)) >= 3 ? '#ffffff' : '#111111';
}

/** One or two letters for a name: its first word's first, and its last word's; "?" for a guest. */
export function initials(name) {
  const s = typeof name === 'string' ? name.trim() : '';
  if (!s || /^guest(\s+\d+)?$/i.test(s)) return '?';
  const words = s.split(/[\s\-_.]+/).map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean);
  if (!words.length) return '?';
  const two = words.length > 1 ? words[0] + words.at(-1) : words[0];
  return two.toLocaleUpperCase();
}

/**
 * What a peer's awareness says about them: the world rectangle their window shows (or null)
 * and whether they are drawing.
 * @returns {{view: [number, number, number, number] | null, busy: boolean}}
 */
export function readPresence(aw) {
  if (!aw || typeof aw !== 'object') return { view: null, busy: false };
  return { view: readRect(aw.w), busy: aw.b === 1 };
}

/** The awareness fields for this browser: the view `rect`, and whether it draws. */
export function presenceFields(rect, busy) {
  const r2 = (x) => Math.round(x * 100) / 100;
  const f = { w: rect.map(r2) };
  if (busy) f.b = 1;
  return f;
}

/**
 * The avatars to show, at most `max` (`self` last, always) and how many more there are: the
 * presenter first, then the others in the order they came.
 * @template {{id: string}} P
 * @param {P[]} others
 * @param {P | null} self
 * @param {{max?: number, first?: string | null}} [o]
 * @returns {{shown: P[], more: number}}
 */
export function pickAvatars(others, self, { max = 6, first = null } = {}) {
  const ordered = first ? [...others.filter((p) => p.id === first), ...others.filter((p) => p.id !== first)] : [...others];
  const room = Math.max(1, max) - (self ? 1 : 0);
  // a "+N" takes a place too: all fit, or one place fewer and the rest counted
  const fit = ordered.length <= room ? ordered.length : Math.max(0, room - 1);
  const shown = ordered.slice(0, fit);
  return { shown: self ? [...shown, self] : shown, more: ordered.length - fit };
}
