// Measuring text boxes: how big a box of text (with its maths) is, laid out by the browser.
//
// The board draws text boxes on the canvas, as images of their HTML and MathML (render.js);
// their size is measured here, once, when they are written, in a hidden element of the same
// font and markup, and kept with the item.
//
// Browser only. Its content is built with createElementNS / createTextNode from math.js's
// trees: no HTML is ever parsed from a board's text.

import { parseRich, MATHML } from './math.js';

/** Build the text box's content: text nodes, and <math> elements from the trees; `macros`: the board's. */
export function buildContent(doc, text, macros = null) {
  const frag = doc.createDocumentFragment();
  const build = (n) => {
    if (typeof n === 'string') return doc.createTextNode(n);
    const e = doc.createElementNS(MATHML, n.t);
    for (const [k, v] of Object.entries(n.a ?? {})) e.setAttribute(k, v);
    for (const c of n.c) e.append(build(c));
    return e;
  };
  try {
    for (const seg of parseRich(text, macros)) frag.append('text' in seg ? doc.createTextNode(seg.text) : build(seg.math));
  } catch {
    // parseRich does not throw; but should anything, the box is its text, marked
    const err = doc.createElement('span');
    err.className = 'wb-err';
    err.append(doc.createTextNode(text));
    frag.replaceChildren(err);
  }
  return frag;
}

export class TextMeasure {
  /** @param {HTMLElement} root  where the hidden measuring element goes */
  constructor(root) {
    this.probe = document.createElement('div');
    this.probe.className = 'wb-text probe';
    this.probe.setAttribute('aria-hidden', 'true');
    root.append(this.probe);
  }

  /** The size a text box of `text` at font size `size` takes, in world units, with the board's `macros`. */
  measure(text, size, macros = null) {
    this.probe.style.fontSize = `${size}px`;
    this.probe.replaceChildren(buildContent(document, text, macros));
    const r = this.probe.getBoundingClientRect();
    this.probe.replaceChildren();
    return { w: Math.ceil(r.width), h: Math.ceil(r.height) };
  }
}
