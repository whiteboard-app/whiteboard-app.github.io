// The board's file: an SVG that any browser (and github.com) shows as a picture, with the
// board itself kept inside it, in <metadata id="whiteboard">, as JSON. Opening the file
// reads only that JSON, and the pictures (each once, in <defs>, as data: URLs); the drawing
// is there to be looked at.
//
// A file is untrusted when it is read: every item is checked and rebuilt, pictures are taken
// only as base64 PNG, JPEG, GIF or WebP, nothing else is taken from it.
//
// Pure, tested headless.

import { strokeRuns, union, inflate, TOOLS, MAX_STROKE_POINTS } from './geometry.js';
import { makeStroke, makeText, textRoom, makeImage, makeFrame, makePages, makeItem, plain, drawOrder, MAX_STROKE_SIZE, MAX_TEXT_SIZE, MAX_TEXT, MAX_FRAME_SIZE, MAX_FRAME_NAME, MAX_Z } from './board.js';
import { parseRich, toXML, esc, collectMacros } from './math.js';
import { SURFACES, lookOf, inkOn, highlightSplit } from './surface.js';
import { MAX_PAGES, MIN_PAGE_SIZE, notebookOf, pageRects } from './pages.js';

export const FORMAT = 'whiteboard';
export const VERSION = 2;
export const BACKGROUNDS = ['none', 'dots', 'grid', 'lines'];
export const PAPER = lookOf('paper').fill;
export const HIGHLIGHT_OPACITY = 0.5;
export const TEXT_FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';
export const MATH_FONT = '"Latin Modern Math", "STIX Two Math", "Cambria Math", math';
export const TEXT_LINE_HEIGHT = 1.3;
/** How text boxes' maths is laid out: the same on the board (render.js), in files and in app.css. */
export const TEXT_CSS = `mtd.wb-left{text-align:left}mtd.wb-right{text-align:right}.wb-err{color:#c62f2f}.wb-def{color:#868e96;font-size:0.7em}math{font-family:${MATH_FONT}}math[display="block"]{margin:0.25em 0}`;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** A frame's name in a file: this size (in the board's units), this far above it. */
export const FRAME_LABEL = 14;
export const FRAME_LABEL_GAP = 5;

const MAX_ITEMS = 200000;
const MAX_POINTS = 3 * MAX_STROKE_POINTS;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ASSET = /^[0-9a-f]{64}$/;

const xml = esc;
const num = (v) => String(Math.round(v * 100) / 100);

/**
 * A text box as XHTML; `color`: as it is shown (surface.js's inkOn), its own by default;
 * `macros`: the board's (math.js's collectMacros).
 */
export function textXHTML(it, color = it.color, macros = null) {
  let parts;
  // parseRich does not throw; but should anything, the box is its text, marked, not a board
  // that cannot be drawn or saved
  try { parts = parseRich(it.text, macros).map((s) => ('text' in s ? xml(s.text) : toXML(s.math))).join(''); } catch { parts = `<span class="wb-err">${xml(it.text)}</span>`; }
  const style = `font-family:${TEXT_FONT};font-size:${num(it.size)}px;line-height:${TEXT_LINE_HEIGHT};color:${color};white-space:pre;margin:0;padding:1px`;
  return `<div xmlns="http://www.w3.org/1999/xhtml" style="${xml(style)}">${parts}</div>`;
}

/** The part of the board a file shows: around all its items, with a margin. @returns {[x, y, w, h]} */
export function boardBox(items) {
  let b = null;
  for (const it of items) b = union(b, it.bbox);
  b = b ? inflate(b, 32).map((v) => Math.round(v)) : [0, 0, 800, 600];
  return [b[0], b[1], b[2] - b[0], b[3] - b[1]];
}

/** A picture, kept once in <defs> and drawn by <use href="#asset-…">: a unit square, scaled. */
export const assetSVG = (id, url) => `<image id="asset-${xml(id)}" width="1" height="1" preserveAspectRatio="none" href="${xml(url)}"/>`;

/**
 * An item as SVG elements, as the board draws it on `surface`: its pictures (`assets`:
 * which are in <defs>) by reference, its text with the board's `macros`. Everything from
 * the item is escaped. `prefix` goes before the ids it makes, which must be unique in a
 * document that draws the item more than once (the slides' .html). @returns {string[]}
 */
export function itemSVG(it, surface, assets, macros, split = null, prefix = '') {
  const look = lookOf(surface);
  if (it.kind === 'frame') {
    // a slide: a thin outline, its name above it
    const out = [`<rect x="${num(it.x)}" y="${num(it.y)}" width="${num(it.w)}" height="${num(it.h)}" rx="${num(Math.min(8, it.w / 4, it.h / 4))}" fill="none" stroke="${look.frame}" stroke-width="1.5"/>`];
    if (it.name) out.push(`<text x="${num(it.x)}" y="${num(it.y - FRAME_LABEL_GAP)}" font-family="${xml(TEXT_FONT)}" font-size="${FRAME_LABEL}" fill="${look.label}">${xml(it.name)}</text>`);
    return out;
  }
  if (it.kind === 'image') {
    return assets.has(it.asset) ? [`<use href="#asset-${xml(it.asset)}" transform="translate(${num(it.x)} ${num(it.y)})${it.rot ? ` rotate(${num(it.rot)})` : ''} scale(${num(it.w)} ${num(it.h)})"/>`] : [];
  }
  if (it.kind === 'text') {
    const turn = it.rot ? ` transform="rotate(${num(it.rot)} ${num(it.x)} ${num(it.y)})"` : '';
    return [`<foreignObject x="${num(it.x)}" y="${num(it.y)}"${turn} width="${num(textRoom(it)[0])}" height="${num(textRoom(it)[1])}">${textXHTML(it, inkOn(it.color, surface), macros)}</foreignObject>`];
  }
  const hl = it.tool === 'highlighter';
  const runs = strokeRuns(it.tool, it.size, it.pts);
  const stroke = (blend, extra = '') => {
    const attrs = `fill="none" stroke="${xml(hl ? it.color : inkOn(it.color, surface))}" stroke-linecap="round" stroke-linejoin="round"` +
      (hl ? ` stroke-opacity="${HIGHLIGHT_OPACITY}" style="mix-blend-mode:${blend}"` : '') + extra;
    if (runs.length === 1) return `<path ${attrs} stroke-width="${runs[0].w}" d="${runs[0].d}"/>`;
    return `<g ${attrs}>${runs.map((r) => `<path stroke-width="${r.w}" d="${r.d}"/>`).join('')}</g>`;
  };
  if (!hl || !split) return [stroke(look.blend)];
  // over the pictures under it multiplied, as on paper; elsewhere as the surface has it, cut
  // out of each picture in turn (a clip path's own clip-path: the two are intersected)
  const id = `${prefix}hl-${xml(it.id)}`;
  const quad = (q) => `M${q.map((v, i) => num(v) + (i % 2 ? ' ' : ',')).join('').trim()}Z`;
  const [x0, y0, x1, y1] = split.box;
  const box = `M${num(x0)},${num(y0)} ${num(x1)},${num(y0)} ${num(x1)},${num(y1)} ${num(x0)},${num(y1)}Z`;
  const out = [`<clipPath id="${id}-in"><path d="${split.quads.map(quad).join('')}"/></clipPath>`];
  split.quads.forEach((q, k) => {
    const next = k + 1 < split.quads.length ? ` clip-path="url(#${id}-out${k + 1})"` : '';
    out.push(`<clipPath id="${id}-out${k}"${next}><path clip-rule="evenodd" d="${box}${quad(q)}"/></clipPath>`);
  });
  out.push(stroke('multiply', ` clip-path="url(#${id}-in)"`), stroke(look.blend, ` clip-path="url(#${id}-out0)"`));
  return out;
}

/**
 * The board as an SVG document.
 * @param {import('./board.js').Item[]} items  bottom to top
 * @param {{name?: string, background?: string, surface?: string}} meta  `surface`: paper or
 *   blackboard (surface.js), which the board and its ink are drawn for
 * @param {Map<string, string>} assets  asset id → data: URL, for the pictures among the items
 * @param {Map<string, object>} macros  the board's LaTeX macros (those of `items` by default:
 *   a part of a board is given the whole board's)
 */
export function toSVG(items, { name = 'Whiteboard', background = 'none', surface = 'paper' } = {}, assets = new Map(), macros = collectMacros(items)) {
  const look = lookOf(surface);
  const [x, y, w, h] = boardBox(items);
  const data = JSON.stringify({ format: FORMAT, version: VERSION, name, background, ...(surface !== 'paper' && { surface }), items: items.map(plain) })
    // < and > can only be inside strings, where \u003c and \u003e mean the same: so the data
    // holds no markup, and no "]]>" that would end the CDATA block
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    // nor U+FFFE / U+FFFF, which XML forbids and JSON.stringify leaves as they are
    .replace(/\uFFFE/g, '\\ufffe').replace(/\uFFFF/g, '\\uffff');
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">`,
    `<title>${xml(name)}</title>`,
    `<metadata id="whiteboard"><![CDATA[${data}]]></metadata>`,
  ];
  const pictures = items.filter((it) => it.kind === 'image');
  const used = [...new Set(pictures.map((it) => it.asset))].filter((a) => assets.has(a));
  if (used.length || items.some((it) => it.kind === 'text')) {
    out.push('<defs>');
    out.push(`<style>${xml(TEXT_CSS)}</style>`);
    for (const a of used) out.push(assetSVG(a, assets.get(a)));
    out.push('</defs>');
  }
  const nb = notebookOf(items);
  if (!nb) out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${look.fill}"/>`);
  else {
    // a board of pages: the sheets on the desk
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${look.desk}"/>`);
    for (const [x0, y0, x1, y1] of pageRects(nb)) out.push(`<rect x="${num(x0)}" y="${num(y0)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}" fill="${look.fill}"/>`);
  }
  for (const it of drawOrder(items)) out.push(...itemSVG(it, surface, assets, macros, highlightSplit(it, pictures, surface)));
  out.push('</svg>', '');
  return out.join('\n');
}

const finite = (v, lim = 1e9) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim;

/** A checked copy of an item read from a file, or null if it is not one. */
export function readItem(raw, z) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind ?? 'stroke';
  if (kind === 'text') {
    const { x, y, text, size, color, w, h, rot = 0 } = raw;
    if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w < 0 || h < 0 || !finite(rot)) return null;
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) return null;
    if (typeof size !== 'number' || !(size > 0 && size <= MAX_TEXT_SIZE)) return null;
    if (typeof color !== 'string' || !HEX.test(color)) return null;
    return makeText({ x, y, text, size, color: color.toLowerCase(), w, h, rot, z });
  }
  if (kind === 'image') {
    const { x, y, w, h, asset, rot = 0 } = raw;
    if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || !(w > 0) || !(h > 0) || !finite(rot)) return null;
    if (typeof asset !== 'string' || !ASSET.test(asset)) return null;
    return makeImage({ x, y, w, h, asset, rot, z });
  }
  if (kind === 'frame') {
    const { x, y, w, h, name, order = 0 } = raw;
    if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || !(w > 0 && w <= MAX_FRAME_SIZE) || !(h > 0 && h <= MAX_FRAME_SIZE)) return null;
    if (typeof name !== 'string' || name.length > MAX_FRAME_NAME || !finite(order, 1e12)) return null;
    return makeFrame({ x, y, w, h, name, order, z });
  }
  if (kind === 'pages') {
    const { x, y, w, h, n } = raw;
    if (!finite(x) || !finite(y) || !finite(w) || !finite(h)) return null;
    if (!(w >= MIN_PAGE_SIZE && w <= MAX_FRAME_SIZE) || !(h >= MIN_PAGE_SIZE && h <= MAX_FRAME_SIZE)) return null;
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAGES) return null;
    return makePages({ x, y, w, h, n, z });
  }
  if (kind !== 'stroke') return null;
  const { tool, color, size, pts } = raw;
  if (!TOOLS.includes(tool)) return null;
  if (typeof color !== 'string' || !HEX.test(color)) return null;
  if (typeof size !== 'number' || !(size > 0 && size <= MAX_STROKE_SIZE)) return null;
  if (!Array.isArray(pts) || pts.length < 3 || pts.length % 3 || pts.length > MAX_POINTS) return null;
  if (!pts.every((v) => finite(v))) return null;
  return makeStroke({ tool, color: color.toLowerCase(), size, pts: pts.slice(), z });
}

/** The pictures kept in a file: asset id → {type, base64}. Only those that look right. */
export function readAssets(text) {
  const out = new Map();
  // A tag ends at the next < at the latest, so that a file of unclosed tags takes linear time.
  for (const m of text.matchAll(/<image\b[^<>]*>/g)) {
    const tag = m[0];
    const id = /\bid="asset-([0-9a-f]{64})"/.exec(tag)?.[1];
    const href = /\bhref="data:(image\/(?:png|jpeg|gif|webp));base64,([^"]*)"/.exec(tag);
    if (id && href && isBase64(href[2])) out.set(id, { type: href[1], base64: href[2] });
  }
  return out;
}

/**
 * Whether atob reads a string: whole groups of 4, the last one maybe short or padded. Checked
 * without a repeated group, which overflows V8's regexp stack on a picture of a few MB.
 */
function isBase64(s) {
  const body = s.replace(/={1,2}$/, '');
  const pad = s.length - body.length;
  if (!body || /[^A-Za-z0-9+/]/.test(body) || body.length % 4 === 1) return false;
  return !pad || s.length % 4 === 0;
}

/**
 * The JSON in a file's <metadata id="whiteboard"><![CDATA[…]]></metadata>, or null. Only the
 * first such element is read, and found without rescanning, so that a hostile file takes
 * linear time.
 */
function boardData(text) {
  let tag;
  for (const m of text.matchAll(/<metadata\b[^<>]*>/g)) if (/\bid="whiteboard"/.test(m[0])) { tag = m; break; }
  if (!tag) return null;
  const cdata = /\s*<!\[CDATA\[/y;
  cdata.lastIndex = tag.index + tag[0].length;
  if (!cdata.test(text)) return null;
  const start = cdata.lastIndex;
  const end = text.indexOf(']]>', start);
  if (end < 0) return null;
  const close = /\s*<\/metadata>/y;
  close.lastIndex = end + 3;
  return close.test(text) ? text.slice(start, end) : null;
}

const KEPT_ID = /^[a-z0-9]{1,40}$/;

/**
 * The board kept in an SVG made by toSVG. Items get new ids, so that a file opened twice
 * does not clash with itself; with `keep`, they keep their ids and places (`z`) where those
 * are sound and unique (a board on GitHub: merge.js matches items by id). Pictures whose
 * data is missing are left out.
 * @returns {{name: string, background: string, surface: string, items: import('./board.js').Item[], assets: Map<string, {type: string, base64: string}>, skipped: number}}
 */
export function fromSVG(text, { keep = false } = {}) {
  const json = boardData(text);
  if (json === null) throw new Error('This SVG is not a whiteboard file (it has no board data in it).');
  let data;
  try { data = JSON.parse(json); } catch { throw new Error('The board data in this file is damaged.'); }
  if (!data || data.format !== FORMAT) throw new Error('This SVG is not a whiteboard file.');
  if (!(data.version <= VERSION)) throw new Error('This file was made by a newer version of whiteboard.');
  const assets = readAssets(text);
  const raw = Array.isArray(data.items) ? data.items.slice(0, MAX_ITEMS) : [];
  const items = [];
  const seen = new Set();
  for (const r of raw) {
    let it = readItem(r, items.length + 1);
    if (!it || (it.kind === 'image' && !assets.has(it.asset))) continue;
    if (keep) {
      const id = typeof r.id === 'string' && KEPT_ID.test(r.id) && !seen.has(r.id) ? r.id : it.id;
      const z = Number.isFinite(r.z) && Math.abs(r.z) <= MAX_Z ? r.z : it.z;
      seen.add(id);
      it = makeItem({ ...plain(it), id, z });
    }
    items.push(it);
  }
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 200) : 'Imported board';
  const background = BACKGROUNDS.includes(data.background) ? data.background : 'none';
  const surface = SURFACES.includes(data.surface) ? data.surface : 'paper';
  const used = new Set(items.filter((it) => it.kind === 'image').map((it) => it.asset));
  const usedAssets = new Map([...assets].filter(([id]) => used.has(id)));
  return { name, background, surface, items, assets: usedAssets, skipped: (Array.isArray(data.items) ? data.items.length : 0) - items.length };
}
