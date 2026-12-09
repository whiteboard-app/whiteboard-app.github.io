// The boards panel's list: a small picture of each board, and finding boards by what they
// are called or what their text boxes say.
//
// Pure: ui.js draws the pictures (with render.js) and keeps them (store.js); this works out
// where a board goes in its picture, the words it can be found by, and which boards a
// search finds.

/** A board's picture, in CSS pixels (drawn at twice that, for sharp screens). */
export const THUMB_W = 160, THUMB_H = 100;
/** Room left around a board's drawing in its picture, in CSS pixels. */
const THUMB_PAD = 6;
/** How much text of a board is kept to be found by, at most (characters). */
export const MAX_FIND = 4000;

/**
 * Where a board whose items lie in `box` goes in a picture `w` × `h`: at `scale` picture
 * pixels per world unit, moved by (tx, ty), so that it fits with some room around it and is
 * in the middle. A small drawing is not blown up (at most one pixel per unit). An empty
 * board (box null) has nothing to place: null.
 * @param {[number, number, number, number]|null} box  [x0, y0, x1, y1]
 * @returns {{scale: number, tx: number, ty: number}|null}
 */
export function thumbFit(box, w = THUMB_W, h = THUMB_H, pad = THUMB_PAD) {
  if (!box) return null;
  const bw = Math.max(box[2] - box[0], 1e-6), bh = Math.max(box[3] - box[1], 1e-6);
  const scale = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh, 1);
  return { scale, tx: w / 2 - ((box[0] + box[2]) / 2) * scale, ty: h / 2 - ((box[1] + box[3]) / 2) * scale };
}

/**
 * Text folded for finding: lower case, without accents (so "uber" finds "Über"), white space
 * as one space.
 */
export function fold(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * What a board's text boxes say, folded, for finding it by (at most MAX_FIND characters;
 * LaTeX stays as typed: `$\alpha$` is found by "alpha").
 * @param {Iterable<{kind: string, text?: string}>} items
 */
export function findText(items) {
  let out = '';
  for (const it of items) {
    if (it.kind !== 'text' || typeof it.text !== 'string') continue;
    out += (out ? ' ' : '') + fold(it.text);
    if (out.length >= MAX_FIND) return out.slice(0, MAX_FIND);
  }
  return out;
}

/**
 * Whether a board called `name`, whose text boxes say `text` (findText's), is found by
 * `query`: every word of the query is somewhere in its name or text. An empty query finds
 * every board.
 */
export function boardMatches(query, name, text = '') {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = `${fold(name)}\n${text}`;
  return words.every((w) => hay.includes(w));
}
