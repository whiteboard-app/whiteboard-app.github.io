// A board as a PDF, in vectors: strokes are PDF paths (the same curves as in the .svg),
// pictures are images, each kept once in the file however often it is used, and text boxes
// are pictures too (PDF cannot draw MathML), drawn by the browser at four times their size.
// A board with frames gives one page per slide, in their order, each page the frame's
// rectangle; else one page around everything, as the .svg shows it.
//
// Written by hand: a PDF of paths and images is a handful of kinds of object. Every stream is
// compressed (FlateDecode, by the platform's CompressionStream); a JPEG goes in as it is.
//
// Pure (CompressionStream is in browsers and in Node), tested headless. The pixels of
// pictures and text boxes come from ui.js and render.js, which have the DOM.

import { strokeRuns, intersects } from './geometry.js';
import { drawOrder, textRoom } from './board.js';
import { boardBox, HIGHLIGHT_OPACITY, FRAME_LABEL, FRAME_LABEL_GAP } from './svgfile.js';
import { lookOf, inkOn, highlightSplit } from './surface.js';
import { slides } from './frames.js';
import { notebookOf, pageRects } from './pages.js';

const r2 = (v) => Math.round(v * 100) / 100;

const te = new TextEncoder();
const MAX_PT = 14400; // the largest page a PDF reader must take: 200 inches
const MIN_PT = 3; // the smallest
export const PT_PER_PX = 0.75; // a CSS pixel is 1/96 inch, a point 1/72

/** zlib-compress bytes. */
export async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A PDF text string: plain ASCII escaped, anything else as UTF-16 with a byte-order mark. */
export function pdfString(s) {
  s = String(s);
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, '\\$&')})`;
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** A number as PDF writes it: finite, at most `d` decimals, never in exponent form, no "-0". */
export function num(v, d = 2) {
  if (!Number.isFinite(v)) return '0';
  const k = 10 ** d;
  const r = Math.round(Math.max(-1e9, Math.min(1e9, v)) * k) / k;
  return r === 0 ? '0' : String(r);
}

/** A page's scale, in no exponent form: 12 decimals, as around a board 1e9 units wide it is 7e-6. */
const scaleText = (f) => f.toFixed(12).replace(/\.?0+$/, '');

/** A colour #rrggbb as three numbers 0…1. */
const rgb = (hex) => {
  const n = parseInt(String(hex).slice(1), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => num(c / 255, 3)).join(' ');
};

/**
 * How many points a board unit is on a page `w` × `h` units, across and down: 0.75 (a CSS
 * pixel), unless the page would be too big or too small. A page too long and thin for both
 * limits has each side kept within them, and is drawn stretched.
 * @returns {[number, number]}
 */
export function pageScale(w, h) {
  w = Math.max(w, 1e-9);
  h = Math.max(h, 1e-9);
  const f = Math.min(Math.max(PT_PER_PX, MIN_PT / Math.min(w, h)), MAX_PT / Math.max(w, h));
  const side = (v) => Math.max(MIN_PT, Math.min(MAX_PT, v * f)) / v;
  return [side(w), side(h)];
}

/**
 * The pages: with `slides`, on a board of pages its pages (pages.js), else one per frame, in
 * slide order (frames.js), when there are frames; else one around all of `items` (svgfile.js's
 * boardBox).
 * @returns {{x: number, y: number, w: number, h: number, name?: string, frame?: string}[]}
 */
export function pdfPages(items, { slides: bySlide = true } = {}) {
  // a board of pages: its pages, whatever frames are on them
  const nb = bySlide ? notebookOf(items) : null;
  if (nb) return pageRects(nb).map(([x0, y0, x1, y1], k) => ({ x: x0, y: y0, w: r2(x1 - x0), h: r2(y1 - y0), name: `Page ${k + 1}` }));
  const list = bySlide ? slides(items) : [];
  if (list.length) return list.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, name: f.name, frame: f.id }));
  const [x, y, w, h] = boardBox(items);
  return [{ x, y, w, h }];
}

const rectOf = (p) => [p.x, p.y, p.x + p.w, p.y + p.h];

/** Whether `it` is drawn on page `p`: frames only on a page that is not a slide. */
export const drawnOn = (it, p) => (it.kind !== 'frame' || !p.frame) && intersects(it.bbox, rectOf(p));

/** The items any of `pages` shows (those whose pictures have to be made). */
export function shownOn(items, pages) {
  return items.filter((it) => pages.some((p) => drawnOn(it, p)));
}

// ---- pictures ------------------------------------------------------------------

/**
 * A JPEG's size, colour components and orientation (its Exif tag; 1 if none), or null if
 * it is not one this reads (or is coded in a way PDF readers may not all take).
 */
export function jpegInfo(b) {
  if (!(b?.length > 4) || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2, orientation = 1;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    if (m === 0xe1) orientation = exifOrientation(b.subarray(i + 4, i + 2 + len)) ?? orientation;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      // baseline, extended or progressive, with Huffman coding: what every reader decodes
      if (m > 0xc2 || len < 8) return null;
      const height = (b[i + 5] << 8) | b[i + 6], width = (b[i + 7] << 8) | b[i + 8], components = b[i + 9];
      return width && height ? { width, height, components, orientation } : null;
    }
    if (m === 0xd9 || m === 0xda) return null;
    i += 2 + len;
  }
  return null;
}

/** The orientation in an APP1 segment's Exif data, if it has one. */
function exifOrientation(s) {
  if (s.length < 14 || String.fromCharCode(...s.subarray(0, 4)) !== 'Exif') return null;
  const t = s.subarray(6);
  const le = t[0] === 0x49;
  if (!le && t[0] !== 0x4d) return null;
  const u16 = (o) => (o + 2 <= t.length ? (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]) : -1);
  const u32 = (o) => (o + 4 <= t.length ? (le ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2)) : -1);
  const ifd = u32(4);
  const n = u16(ifd);
  for (let k = 0; ifd >= 0 && k < n; k++) {
    const e = ifd + 2 + 12 * k;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return null;
}

/**
 * @typedef {{width: number, height: number, space: string, filter: string, data: Uint8Array, alpha: Uint8Array|null}} PdfImage
 *   a picture as it goes into the file
 */

/**
 * A picture for the PDF: a JPEG as it is (`{jpeg}`: its bytes; null if it cannot go in so,
 * when the caller gives its pixels instead), or pixels (`{width, height, rgba}`, as from
 * getImageData), compressed, the alpha apart (none when all is opaque).
 * @returns {Promise<PdfImage|null>}
 */
export async function pdfImage(src) {
  if (src.jpeg) {
    const info = jpegInfo(src.jpeg);
    if (!info || info.orientation !== 1 || (info.components !== 1 && info.components !== 3)) return null;
    return { width: info.width, height: info.height, space: info.components === 1 ? 'DeviceGray' : 'DeviceRGB', filter: 'DCTDecode', data: src.jpeg, alpha: null };
  }
  const { width, height, rgba } = src;
  if (!(width > 0 && height > 0) || rgba.length !== width * height * 4) throw new Error('the pixels do not fit the size');
  const n = width * height;
  const color = new Uint8Array(n * 3), alpha = new Uint8Array(n);
  let opaque = true;
  for (let i = 0; i < n; i++) {
    color[3 * i] = rgba[4 * i];
    color[3 * i + 1] = rgba[4 * i + 1];
    color[3 * i + 2] = rgba[4 * i + 2];
    alpha[i] = rgba[4 * i + 3];
    if (alpha[i] !== 255) opaque = false;
  }
  return { width, height, space: 'DeviceRGB', filter: 'FlateDecode', data: await deflate(color), alpha: opaque ? null : await deflate(alpha) };
}

// ---- drawing -------------------------------------------------------------------

/** SVG path data of M, L, Q and C (strokeRuns') as PDF path operators; a Q becomes a C. */
export function pathOps(d) {
  const out = [];
  let cx = 0, cy = 0;
  for (const m of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const v = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === 'M' && v.length >= 2) { [cx, cy] = v; out.push(`${num(cx)} ${num(cy)} m`); } else if (m[1] === 'L' && v.length >= 2) {
      [cx, cy] = v;
      out.push(`${num(cx)} ${num(cy)} l`);
    } else if (m[1] === 'Q' && v.length >= 4) {
      const [qx, qy, x, y] = v;
      out.push(`${num(cx + (2 / 3) * (qx - cx))} ${num(cy + (2 / 3) * (qy - cy))} ${num(x + (2 / 3) * (qx - x))} ${num(y + (2 / 3) * (qy - y))} ${num(x)} ${num(y)} c`);
      cx = x; cy = y;
    } else if (m[1] === 'C' && v.length >= 6) {
      out.push(`${v.slice(0, 6).map((a) => num(a)).join(' ')} c`);
      cx = v[4]; cy = v[5];
    }
  }
  return out.join(' ');
}

/**
 * The matrix that puts an image (PDF's unit square, its first row at the top) on the board
 * at (x, y), `w` × `h`, turned `rot` degrees about its top-left corner, in the board's
 * coordinates (y down).
 */
export function imageMatrix(x, y, w, h, rot = 0) {
  const t = (rot * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const a = w * c, b = w * s, cc = -h * s, d = h * c;
  return [a, b, -cc, -d, cc + x, d + y].map((v) => num(v, 4)).join(' ');
}

/** A rectangle with rounded corners (radius r) as a path, as the .svg draws a frame. */
function roundRect(x, y, w, h, r) {
  const k = r * 0.5523; // a quarter circle as one cubic
  const p = (...v) => v.map((a) => num(a)).join(' ');
  return [
    `${p(x + r, y)} m`, `${p(x + w - r, y)} l`, `${p(x + w - r + k, y, x + w, y + r - k, x + w, y + r)} c`,
    `${p(x + w, y + h - r)} l`, `${p(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)} c`,
    `${p(x + r, y + h)} l`, `${p(x + r - k, y + h, x, y + h - r + k, x, y + h - r)} c`,
    `${p(x, y + r)} l`, `${p(x, y + r - k, x + r - k, y, x + r, y)} c`, 'h',
  ].join(' ');
}

/**
 * The board as a PDF file.
 * @param {object} o
 * @param {import('./board.js').Item[]} o.items  the items (any order: they are drawn in drawOrder)
 * @param {ReturnType<typeof pdfPages>} [o.pages]  pdfPages(items) by default
 * @param {string} [o.surface]  paper or blackboard (surface.js)
 * @param {string} [o.title]  the board's name, for the file's properties
 * @param {Map<string, PdfImage>} [o.images]  asset id → its picture (pictures without one are left out, as in the .svg)
 * @param {Map<string, PdfImage>} [o.texts]  text box id → its picture, drawn over textRoom(it)
 * @param {Map<string, {image: PdfImage, w: number, h: number}>} [o.labels]  frame id → its
 *   name's picture, `w` × `h` board units, the name's baseline FRAME_LABEL from its top
 * @returns {Promise<Uint8Array>}
 */
export async function boardPDF({ items, pages = pdfPages(items), surface = 'paper', title = '', images = new Map(), texts = new Map(), labels = new Map() }) {
  const look = lookOf(surface);
  const ordered = drawOrder([...items]);
  // the pictures, found once: highlightSplit looks only at them, for every highlighter on every page
  const pictures = [...items].filter((it) => it.kind === 'image');
  /** @type {(string | [string, Uint8Array] | null)[]} objects by number − 1 */
  const objects = [];
  const alloc = () => objects.push(null);
  const catalog = alloc(), pagesRef = alloc(), info = alloc(), gs = alloc();
  objects[info - 1] = `<< /Title ${pdfString(title)} /Producer (Whiteboard) >>`;
  objects[gs - 1] = `<< /Type /ExtGState /CA ${HIGHLIGHT_OPACITY} /BM /${look.blend === 'screen' ? 'Screen' : 'Multiply'} >>`;
  // on the blackboard, a highlighter over a picture is multiplied, as on paper (highlightSplit)
  let gsMultiply = 0;

  // each picture once, under its name in the pages' resources
  const xobjects = new Map(); // PdfImage → {name, ref}
  const xobject = (img) => {
    let x = xobjects.get(img);
    if (!x) {
      let mask = '';
      if (img.alpha) {
        const m = alloc();
        objects[m - 1] = [`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Interpolate true /Length ${img.alpha.length} >>`, img.alpha];
        mask = ` /SMask ${m} 0 R`;
      }
      const ref = alloc();
      objects[ref - 1] = [`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.space} /BitsPerComponent 8 /Filter /${img.filter} /Interpolate true${mask} /Length ${img.data.length} >>`, img.data];
      x = { name: `Im${xobjects.size}`, ref };
      xobjects.set(img, x);
    }
    return x;
  };

  const kids = [];
  for (const page of pages) {
    // the scale as written, and everything else from that same value: rounded to fewer
    // decimals, it put the drawing off the page of a board that reaches far (a tiny scale)
    const [fx, fy] = pageScale(page.w, page.h).map((f) => Number(scaleText(f)));
    const pw = num(page.w * fx), ph = num(page.h * fy);
    const used = new Set();
    let highlight = false, multiplied = false;
    const draw = (img, x, y, w, h, rot) => {
      const o = xobject(img);
      used.add(o);
      return `q ${imageMatrix(x, y, w, h, rot)} cm /${o.name} Do Q`;
    };
    // board units, y down, the page's top-left corner at its origin
    const ops = ['q', `${scaleText(fx)} 0 0 ${scaleText(-fy)} ${num(-page.x * fx, 4)} ${num((page.y + page.h) * fy, 4)} cm`, '1 J 1 j'];
    ops.push(`${rgb(look.fill)} rg ${num(page.x)} ${num(page.y)} ${num(page.w)} ${num(page.h)} re f`);
    for (const it of ordered) {
      if (!drawnOn(it, page)) continue;
      if (it.kind === 'frame') {
        ops.push(`${rgb(look.frame)} RG 1.5 w ${roundRect(it.x, it.y, it.w, it.h, Math.min(8, it.w / 4, it.h / 4))} S`);
        const l = labels.get(it.id);
        if (l) ops.push(draw(l.image, it.x, it.y - FRAME_LABEL_GAP - FRAME_LABEL, l.w, l.h, 0));
      } else if (it.kind === 'image') {
        const img = images.get(it.asset);
        if (img) ops.push(draw(img, it.x, it.y, it.w, it.h, it.rot || 0));
      } else if (it.kind === 'text') {
        const img = texts.get(it.id);
        if (img) ops.push(draw(img, it.x, it.y, ...textRoom(it), it.rot || 0));
      } else {
        const hl = it.tool === 'highlighter';
        if (hl) highlight = true;
        const lines = strokeRuns(it.tool, it.size, it.pts).map((r) => `${num(r.w, 3)} w ${pathOps(r.d)} S`);
        const split = hl ? highlightSplit(it, pictures, surface) : null;
        if (split) {
          // as in the .svg: multiplied over the pictures under it, and elsewhere as the surface has
          // it, cut out of each picture in turn (each clip is intersected with the one before)
          multiplied = true;
          if (!gsMultiply) {
            gsMultiply = alloc();
            objects[gsMultiply - 1] = `<< /Type /ExtGState /CA ${HIGHLIGHT_OPACITY} /BM /Multiply >>`;
          }
          const quad = (q) => `${num(q[0])} ${num(q[1])} m ${num(q[2])} ${num(q[3])} l ${num(q[4])} ${num(q[5])} l ${num(q[6])} ${num(q[7])} l h`;
          const [x0, y0, x1, y1] = split.box;
          const box = `${num(x0)} ${num(y0)} ${num(x1 - x0)} ${num(y1 - y0)} re`;
          ops.push(`q ${split.quads.map(quad).join(' ')} W n /HlM gs ${rgb(it.color)} RG`, ...lines, 'Q');
          ops.push(`q ${split.quads.map((q) => `${box} ${quad(q)} W* n`).join(' ')} /Hl gs ${rgb(it.color)} RG`, ...lines, 'Q');
          continue;
        }
        // as in the .svg: a highlighter in its own colour, half seen through, blended in
        ops.push(`${hl ? 'q /Hl gs ' : ''}${rgb(hl ? it.color : inkOn(it.color, surface))} RG`, ...lines);
        if (hl) ops.push('Q');
      }
    }
    ops.push('Q', '');
    const content = await deflate(te.encode(ops.join('\n')));
    const c = alloc();
    objects[c - 1] = [`<< /Filter /FlateDecode /Length ${content.length} >>`, content];
    const res = [];
    if (used.size) res.push(`/XObject << ${[...used].map((o) => `/${o.name} ${o.ref} 0 R`).join(' ')} >>`);
    if (highlight) res.push(`/ExtGState << /Hl ${gs} 0 R${multiplied ? ` /HlM ${gsMultiply} 0 R` : ''} >>`);
    const p = alloc();
    objects[p - 1] = `<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << ${res.join(' ')} >> /Contents ${c} 0 R >>`;
    kids.push({ ref: p, name: page.name });
  }
  objects[pagesRef - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k.ref} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  // slides are listed by name in the reader's side panel
  let outlines = '';
  if (kids.some((k) => k.name)) {
    const root = alloc();
    const refs = kids.map(() => alloc());
    kids.forEach((k, i) => {
      objects[refs[i] - 1] = `<< /Title ${pdfString(k.name || `${i + 1}`)} /Parent ${root} 0 R` +
        `${i ? ` /Prev ${refs[i - 1]} 0 R` : ''}${i < kids.length - 1 ? ` /Next ${refs[i + 1]} 0 R` : ''} /Dest [${k.ref} 0 R /Fit] >>`;
    });
    objects[root - 1] = `<< /Type /Outlines /First ${refs[0]} 0 R /Last ${refs[refs.length - 1]} 0 R /Count ${refs.length} >>`;
    outlines = ` /Outlines ${root} 0 R`;
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRef} 0 R${outlines} >>`;
  return writeFile(objects, catalog, info);
}

/** The bytes of a PDF of `objects` (numbered from 1): each where the cross-reference table says. */
function writeFile(objects, root, info) {
  // the second line: bytes above 127, which tell programs that the file is binary
  const parts = [Uint8Array.from([...'%PDF-1.4\n%'].map((c) => c.charCodeAt(0)).concat([0xe2, 0xe3, 0xcf, 0xd3, 10]))];
  let size = parts[0].length;
  const offsets = [];
  const add = (bytes) => { parts.push(bytes); size += bytes.length; };
  objects.forEach((o, i) => {
    offsets.push(size);
    if (Array.isArray(o)) {
      add(te.encode(`${i + 1} 0 obj\n${o[0]}\nstream\n`));
      add(o[1]);
      add(te.encode('\nendstream\nendobj\n'));
    } else add(te.encode(`${i + 1} 0 obj\n${o}\nendobj\n`));
  });
  const xref = size;
  add(te.encode(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  ));
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
