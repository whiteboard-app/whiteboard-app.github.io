// The slides as a presentation in one .html file, to open in any browser, from disk too.
//
// Each slide is an inline <svg> of its frame's rectangle, drawn as the board's .svg draws it
// (svgfile.js's itemSVG: the same escaping), the frames themselves left out, as in the .pdf
// (pdf.js's pdfPages and drawnOn). Pictures are kept once, in a hidden <svg>'s <defs>, and
// every slide uses them from there. A small script of its own (PLAYER, fixed: nothing of the
// board is in it) turns the slides; the file's Content Security Policy lets only that script
// run (by its SHA-256) and lets the file load nothing from anywhere. The board's data is not
// in the file: it is a presentation, not a board to open again.
//
// Pure, tested headless.

import { drawOrder } from './board.js';
import { itemSVG, assetSVG, TEXT_CSS } from './svgfile.js';
import { esc as xml, collectMacros } from './math.js';
import { lookOf, highlightSplit } from './surface.js';
import { pdfPages, drawnOn } from './pdf.js';

const num = (v) => String(Math.round(v * 100) / 100);

/** The script that turns the slides. Fixed text: the file allows it by its hash. */
export const PLAYER = String.raw`(function () {
  'use strict';
  var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  var n = slides.length, at = -1, idle = 0, touch = null, touches = 0, touched = 0;
  var bar = document.getElementById('bar'), count = document.getElementById('count');
  var prev = document.getElementById('prev'), next = document.getElementById('next'), full = document.getElementById('full');
  var root = document.documentElement;
  // #k is slide k; past the end, the last; anything else, the first
  function fromHash() {
    var s = location.hash.slice(1);
    var k = /^[0-9]+$/.test(s) ? Number(s) : 1;
    return Math.max(1, Math.min(n, k)) - 1;
  }
  function go(k, fromAddress) {
    k = Math.max(0, Math.min(n - 1, k));
    if (k !== at) {
      for (var i = 0; i < n; i++) slides[i].classList.toggle('on', i === k);
      at = k;
    }
    count.textContent = (k + 1) + ' / ' + n;
    prev.disabled = k <= 0;
    next.disabled = k >= n - 1;
    // the address says the slide shown (opened without a hash: left without one)
    if ((!fromAddress || location.hash) && location.hash !== '#' + (k + 1)) {
      try { history.replaceState(null, '', '#' + (k + 1)); } catch (e) { location.replace('#' + (k + 1)); }
    }
  }
  function fullElement() { return document.fullscreenElement || document.webkitFullscreenElement; }
  function toggleFull() {
    if (fullElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      var p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      if (p && p.catch) p.catch(function () {});
    }
  }
  if (!root.requestFullscreen && !root.webkitRequestFullscreen) full.hidden = true;
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(idle);
    idle = setTimeout(function () { document.body.classList.add('idle'); }, 2500);
  }
  var keys = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 };
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('button')) return;
    var d = keys[e.key];
    if (d) go(at + (e.key === ' ' && e.shiftKey ? -1 : d));
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n - 1);
    else if (e.key === 'f' || e.key === 'F') toggleFull();
    else return;
    e.preventDefault();
  });
  // a button clicked with the mouse lets go of the focus, so that Enter and Space turn slides again
  function button(b, f) { b.addEventListener('click', function (e) { f(); if (e.detail) b.blur(); }); }
  button(prev, function () { go(at - 1); });
  button(next, function () { go(at + 1); });
  button(full, toggleFull);
  function half(x) { go(at + (x < innerWidth / 2 ? -1 : 1)); }
  // a click on the left or right half; a touch is read here (a tap, or a swipe), and the click after it left alone
  var stage = document.getElementById('slides');
  stage.addEventListener('click', function (e) { if (Date.now() - touched > 800) half(e.clientX); });
  stage.addEventListener('pointerdown', function (e) {
    if (e.pointerType !== 'touch') return;
    touches++;
    touch = touches === 1 ? { x: e.clientX, y: e.clientY } : null;
  });
  stage.addEventListener('pointerup', function (e) {
    if (e.pointerType !== 'touch') return;
    touches = Math.max(0, touches - 1);
    touched = Date.now();
    if (!touch) return;
    var dx = e.clientX - touch.x, dy = e.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(at + (dx < 0 ? 1 : -1));
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) half(e.clientX);
  });
  stage.addEventListener('pointercancel', function (e) { if (e.pointerType === 'touch') { touches = Math.max(0, touches - 1); touch = null; } });
  document.addEventListener('mousemove', wake);
  window.addEventListener('hashchange', function () { go(fromHash(), true); });
  go(fromHash(), true);
  wake();
})();`;

/** The CSP source that lets PLAYER run: 'sha256-…' of its text. */
export async function playerHash() {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PLAYER)));
  let s = '';
  for (const b of d) s += String.fromCharCode(b);
  return `'sha256-${btoa(s)}'`;
}

/** The file's Content Security Policy: only its own script and styles, pictures from data: URLs, nothing loaded. */
export const playerCSP = (hash) => `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src ${hash}; base-uri 'none'; form-action 'none'`;

const CSS = `
html, body { margin: 0; height: 100%; background: #16181a; color: #e9ecef; overflow: hidden; }
body { font: 14px/1.3 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
body.idle, body.idle * { cursor: none; }
.defs { position: absolute; width: 0; height: 0; overflow: hidden; }
.slide { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; touch-action: pinch-zoom; }
.slide.on { display: flex; }
.slide svg { display: block; overflow: hidden;
  width: min(100vw, calc(100vh * var(--w) / var(--h))); height: min(100vh, calc(100vw * var(--h) / var(--w)));
  width: min(100vw, calc(100dvh * var(--w) / var(--h))); height: min(100dvh, calc(100vw * var(--h) / var(--w))); }
.bar { position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 4px;
  padding: 4px; border-radius: 10px; background: rgba(33, 37, 41, 0.85); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  transition: opacity 0.4s; }
body.idle .bar { opacity: 0; }
.bar button { font: inherit; font-size: 20px; color: inherit; background: none; border: 0; border-radius: 6px; width: 36px; height: 32px;
  display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
.bar button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); }
.bar button:disabled { opacity: 0.35; cursor: default; }
.bar button[hidden] { display: none; }
.count { min-width: 4.5em; text-align: center; font-variant-numeric: tabular-nums; }
@media print {
  html, body { height: auto; overflow: visible; background: none; }
  .bar { display: none; }
  .slide, .slide.on { position: static; display: flex; width: 100vw; height: 100vh; break-after: page; page-break-after: always; break-inside: avoid; }
  .slide:last-child { break-after: auto; page-break-after: auto; }
  .slide svg { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}
`;

const FULL_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

/**
 * The slides of a board as a presentation: one .html file.
 * @param {import('./board.js').Item[]} items  the board's items
 * @param {{name?: string, surface?: string}} meta  `surface`: paper or blackboard (surface.js)
 * @param {Map<string, string>} assets  asset id → data: URL, for the pictures among the items
 * @param {Map<string, object>} [macros]  the board's LaTeX macros
 * @returns {Promise<string>}
 */
export async function slideshowHTML(items, { name = 'Whiteboard', surface = 'paper' } = {}, assets = new Map(), macros = collectMacros(items)) {
  const look = lookOf(surface);
  surface = look === lookOf('blackboard') ? 'blackboard' : 'paper';
  // the slides; a board without frames is one slide of all of it
  const pages = pdfPages(items);
  const ordered = drawOrder([...items]);
  const shown = pages.map((p) => ordered.filter((it) => drawnOn(it, p)));
  const used = [...new Set(shown.flat().filter((it) => it.kind === 'image' && assets.has(it.asset)).map((it) => it.asset))];
  const landscape = pages[0].w >= pages[0].h;
  const out = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${playerCSP(await playerHash())}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="Whiteboard">',
    `<title>${xml(name)}</title>`,
    `<style>${CSS}@page { size: ${landscape ? 'landscape' : 'portrait'}; margin: 0; }\n${TEXT_CSS}\n</style>`,
    '</head>',
    `<body class="${surface}">`,
  ];
  if (used.length) out.push(`<svg class="defs" aria-hidden="true" focusable="false"><defs>${used.map((a) => assetSVG(a, assets.get(a))).join('')}</defs></svg>`);
  out.push('<main id="slides">');
  pages.forEach((p, k) => {
    const [x, y, w, h] = [p.x, p.y, p.w, p.h].map(num);
    out.push(
      `<section class="slide${k ? '' : ' on'}" aria-label="${xml(p.name || `${k + 1}`)}">`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" style="--w:${w};--h:${h}" role="img" aria-label="${xml(p.name || `slide ${k + 1}`)}">`,
      `<clipPath id="clip-${k + 1}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`,
      `<g clip-path="url(#clip-${k + 1})">`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${look.fill}"/>`,
    );
    const pictures = shown[k].filter((it) => it.kind === 'image'); // all highlightSplit looks at
    // an item on two slides is drawn twice: its ids (a highlighter's clip paths) per slide
    for (const it of shown[k]) out.push(...itemSVG(it, surface, assets, macros, highlightSplit(it, pictures, surface), `s${k + 1}-`));
    out.push('</g>', '</svg>', '</section>');
  });
  out.push(
    '</main>',
    '<nav id="bar" class="bar" aria-label="slides">',
    '<button id="prev" type="button" title="previous slide (←)" aria-label="previous slide">‹</button>',
    `<span id="count" class="count" aria-live="polite">1 / ${pages.length}</span>`,
    '<button id="next" type="button" title="next slide (→ or Space)" aria-label="next slide">›</button>',
    `<button id="full" type="button" title="full screen (F)" aria-label="full screen">${FULL_ICON}</button>`,
    '</nav>',
    `<script>${PLAYER}</script>`,
    '</body>',
    '</html>',
    '',
  );
  return out.join('\n');
}
