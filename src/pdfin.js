// Importing a PDF: its pages go on the board as pictures, to write over.
//
// The pages are drawn by pdf.js (vendor/pdfjs, loaded by ui.js only when a PDF comes in);
// what is decided here is pure: whether bytes are a PDF, how many pixels a page is drawn
// with, and where the pages go on the board. A page keeps its size: a PDF point is 4/3 of a
// board unit (a CSS pixel), as .pdf export writes them, so a page exported again has the size
// it came with.
//
// Each page also gets a frame of its rectangle (frames.js): the pages are slides, presented one
// by one, and exported as .pdf they come back as the same pages, with what was written on them.
//
// Pure, tested headless.

import { MAX_FRAME_NAME } from './board.js';

/** The pdf.js kept in vendor/pdfjs (its README says how to update it). */
export const PDFJS_VERSION = '6.5.438';
/** Board units in a PDF point. */
export const UNITS_PER_PT = 4 / 3;
/** Pixels a page is drawn with per board unit: sharp at 200 % zoom on a plain screen. */
export const PAGE_DENSITY = 2;
/** The most a page's picture has a side (as any picture, see MAX_SIDE in ui.js)… */
export const PAGE_MAX_SIDE = 4096;
/** …and in all (pixels): about 32 MB to draw, and a few hundred kB kept. */
export const PAGE_MAX_PIXELS = 8e6;
/** The most pages one import takes. */
export const MAX_PAGES = 200;
/** The gap between two pages on the board (units): room for the name of the frame below. */
export const PAGE_GAP = 64;

/** Whether `bytes` (the start of a file, as a Uint8Array) are a PDF: `%PDF-` in its first 1 KiB. */
export function isPDF(bytes) {
  const n = Math.min(bytes.length, 1024) - 5;
  for (let i = 0; i <= n; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
}

/** Whether a file (its type and name) says it is a PDF. */
export const namedPDF = (type, name = '') => type === 'application/pdf' || /\.pdf$/i.test(name);

/**
 * How a page `w` × `h` points (as turned) is drawn: `scale` (pixels per point, for pdf.js's
 * viewport), its picture's `px` × `py`, and its size on the board `w` × `h` (units).
 */
export function pageRaster(wPt, hPt) {
  const w = Math.max(1, wPt) * UNITS_PER_PT, h = Math.max(1, hPt) * UNITS_PER_PT;
  const d = Math.min(PAGE_DENSITY, PAGE_MAX_SIDE / Math.max(w, h), Math.sqrt(PAGE_MAX_PIXELS / (w * h)));
  const px = Math.max(1, Math.round(w * d)), py = Math.max(1, Math.round(h * d));
  return { scale: d * UNITS_PER_PT, px, py, w: round2(w), h: round2(h) };
}

/**
 * Where pages `w` × `h` (units) go: one under another, centred on x = `at[0]`, the first one's
 * middle at `at`. Returns their top-left corners.
 */
export function pageLayout(sizes, at) {
  if (!sizes.length) return [];
  const [cx, cy] = at;
  let y = cy - sizes[0].h / 2;
  return sizes.map(({ w, h }) => {
    const p = { x: round2(cx - w / 2), y: round2(y) };
    y += h + PAGE_GAP;
    return p;
  });
}

/**
 * Where the first page `first` ({w, h}) goes when no place was chosen (the button, not a
 * drop): its middle, so that the pages are right of `box` (what is on the board, or null),
 * their top at its top, and cover nothing. On an empty board: `view`'s middle.
 */
export function besideBox(box, first, view) {
  if (!box) return [(view[0] + view[2]) / 2, (view[1] + view[3]) / 2];
  return [box[2] + 4 * PAGE_GAP + first.w / 2, box[1] + first.h / 2];
}

/**
 * The name of the frame around page `k` (from 1) of the PDF file `file`: "lecture, page 3",
 * or "Page 3" for a file of no name. At most MAX_FRAME_NAME characters, the page kept.
 */
export function pageName(file, k) {
  const base = String(file ?? '').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const page = `page ${k}`;
  if (!base) return `Page ${k}`;
  const room = MAX_FRAME_NAME - page.length - 2;
  const cut = [...base].slice(0, room).join('');
  return `${cut}, ${page}`;
}

const round2 = (v) => Math.round(v * 100) / 100;
