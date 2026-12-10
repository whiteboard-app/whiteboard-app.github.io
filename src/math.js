// Text with LaTeX maths: `$…$` inline and `$$…$$` displayed, turned into MathML, which
// browsers draw themselves.
//
// The converter knows the common part of LaTeX's maths: scripts and limits, fractions, roots,
// Greek, operators, relations and arrows, functions, font alphabets (\mathbb, \mathcal…),
// accents, \left…\right and sized delimiters, spacing, \text, and the matrix, cases and
// aligned environments. What it does not know is shown as its source, marked.
//
// \newcommand and \renewcommand define macros for a whole board: collectMacros gathers them
// from its text boxes, and every formula is expanded with them before it is parsed.
//
// The result is a tree of {t: tag, a?: attributes, c: children} with strings for text. Only
// tags and attributes this module writes appear in it, and the text is kept as text: to the
// DOM it goes through createElementNS / createTextNode (textlayer.js), to a file through
// toXML, which escapes it. So a board's text cannot inject markup.
//
// Pure, tested headless.

/** @typedef {{t: string, a?: Record<string, string>, c: (Node|string)[], limits?: boolean, fn?: boolean}} Node */

export const MATHML = 'http://www.w3.org/1998/Math/MathML';

const el = (t, c = [], a) => (a ? { t, a, c } : { t, c });
const mo = (s, a) => el('mo', [s], a);
const mi = (s, a) => el('mi', [s], a);
const space = (w) => el('mspace', [], { width: w });
/** One node for a list: the node itself, or an mrow around several. */
const row = (c) => (c.length === 1 ? c[0] : el('mrow', c));

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο',
  pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
};
const GREEK_UPPER = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
/** Symbols that are identifiers (ordinary). */
const ORD = {
  infty: '∞', partial: '∂', nabla: '∇', emptyset: '∅', varnothing: '∅', ell: 'ℓ', hbar: 'ℏ', hslash: 'ℏ',
  aleph: 'ℵ', beth: 'ℶ', Re: 'ℜ', Im: 'ℑ', wp: '℘', top: '⊤', bot: '⊥', angle: '∠', triangle: '△',
  Box: '□', square: '□', blacksquare: '■', diamond: '⋄', Diamond: '◇', clubsuit: '♣', heartsuit: '♡',
  spadesuit: '♠', diamondsuit: '♢', flat: '♭', natural: '♮', sharp: '♯', checkmark: '✓', dagger: '†',
  ddagger: '‡', imath: 'ı', jmath: 'ȷ', mho: '℧', complement: '∁', P: '¶', S: '§', degree: '°',
};
/** Symbols that are operators, relations, arrows, punctuation, delimiters. */
const OPS = {
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆', circ: '∘', bullet: '∙',
  oplus: '⊕', ominus: '⊖', otimes: '⊗', oslash: '⊘', odot: '⊙', cup: '∪', cap: '∩', setminus: '∖',
  smallsetminus: '∖', wedge: '∧', land: '∧', vee: '∨', lor: '∨', sqcup: '⊔', sqcap: '⊓', uplus: '⊎',
  amalg: '⨿', wr: '≀', lhd: '⊲', rhd: '⊳', unlhd: '⊴', unrhd: '⊵', bigtriangleup: '△', bigtriangledown: '▽',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', leqslant: '⩽', geqslant: '⩾', neq: '≠', ne: '≠', equiv: '≡',
  approx: '≈', approxeq: '≊', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', lll: '⋘',
  ggg: '⋙', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', subsetneq: '⊊', supsetneq: '⊋',
  nsubseteq: '⊈', nsupseteq: '⊉', sqsubset: '⊏', sqsupset: '⊐', sqsubseteq: '⊑', sqsupseteq: '⊒',
  in: '∈', notin: '∉', ni: '∋', owns: '∋', mid: '∣', nmid: '∤', parallel: '∥', nparallel: '∦', perp: '⊥',
  models: '⊨', vdash: '⊢', dashv: '⊣', vDash: '⊨', Vdash: '⊩', nvdash: '⊬', nvDash: '⊭', prec: '≺',
  succ: '≻', preceq: '⪯', succeq: '⪰', lesssim: '≲', gtrsim: '≳', asymp: '≍', doteq: '≐', triangleq: '≜',
  coloneqq: '≔', eqqcolon: '≕', nleq: '≰', ngeq: '≱', nless: '≮', ngtr: '≯', nsim: '≁', ncong: '≇',
  bowtie: '⋈', Join: '⨝', smile: '⌣', frown: '⌢', therefore: '∴', because: '∵',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒',
  Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⟹', impliedby: '⟸', iff: '⟺', mapsto: '↦',
  longrightarrow: '⟶', longleftarrow: '⟵', longleftrightarrow: '⟷', Longrightarrow: '⟹',
  Longleftarrow: '⟸', Longleftrightarrow: '⟺', longmapsto: '⟼', uparrow: '↑', downarrow: '↓',
  updownarrow: '↕', Uparrow: '⇑', Downarrow: '⇓', Updownarrow: '⇕', nearrow: '↗', searrow: '↘',
  swarrow: '↙', nwarrow: '↖', hookrightarrow: '↪', hookleftarrow: '↩', twoheadrightarrow: '↠',
  rightharpoonup: '⇀', rightharpoondown: '⇁', leftharpoonup: '↼', rightleftharpoons: '⇌',
  leadsto: '⇝', rightsquigarrow: '⇝', nrightarrow: '↛', nleftarrow: '↚', nRightarrow: '⇏',
  circlearrowleft: '↺', circlearrowright: '↻', curvearrowright: '↷', upharpoonright: '↾',
  forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', lbrace: '{', rbrace: '}',
  lbrack: '[', rbrack: ']', vert: '|', Vert: '‖', lvert: '|', rvert: '|', lVert: '‖', rVert: '‖',
  backslash: '∖', colon: ':', ldots: '…', dots: '…', dotsc: '…', dotsb: '⋯', cdots: '⋯', vdots: '⋮',
  ddots: '⋱', prime: '′', '{': '{', '}': '}', '|': '‖', '#': '#', '%': '%', '$': '$', '&': '&', _: '_',
};
const BIG_OPS = {
  sum: '∑', prod: '∏', coprod: '∐', bigcup: '⋃', bigcap: '⋂', bigvee: '⋁', bigwedge: '⋀',
  bigoplus: '⨁', bigotimes: '⨂', bigodot: '⨀', biguplus: '⨄', bigsqcup: '⨆',
};
const INTEGRALS = { int: '∫', iint: '∬', iiint: '∭', oint: '∮', oiint: '∯' };
const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'coth', 'log', 'ln', 'lg', 'exp', 'dim', 'ker', 'hom', 'deg', 'arg',
]);
const LIMIT_FUNCTIONS = new Set(['lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr']);
const FUNCTION_NAMES = { liminf: 'lim inf', limsup: 'lim sup' };
const ACCENTS = {
  hat: 'ˆ', widehat: 'ˆ', check: 'ˇ', tilde: '˜', widetilde: '˜', bar: '¯', overline: '‾', vec: '→',
  overrightarrow: '→', overleftarrow: '←', dot: '˙', ddot: '¨', dddot: '⃛', breve: '˘', acute: '´',
  grave: '`', mathring: '˚', overbrace: '⏞',
};
const STRETCHY_ACCENTS = new Set(['widehat', 'widetilde', 'overline', 'overrightarrow', 'overleftarrow', 'overbrace']);
const UNDER = { underline: '_', underbrace: '⏟', underrightarrow: '→', underleftarrow: '←' };
const SPACES = {
  ',': '0.1667em', thinspace: '0.1667em', ':': '0.2222em', '>': '0.2222em', medspace: '0.2222em',
  ';': '0.2778em', thickspace: '0.2778em', '!': '-0.1667em', negthinspace: '-0.1667em', quad: '1em',
  qquad: '2em', enspace: '0.5em', ' ': '0.25em',
};
const SIZES = {
  big: '1.2em', bigl: '1.2em', bigr: '1.2em', bigm: '1.2em', Big: '1.8em', Bigl: '1.8em', Bigr: '1.8em',
  Bigm: '1.8em', bigg: '2.4em', biggl: '2.4em', biggr: '2.4em', biggm: '2.4em', Bigg: '3em',
  Biggl: '3em', Biggr: '3em', Biggm: '3em',
};
const ENVIRONMENTS = {
  matrix: [null, null], smallmatrix: [null, null], pmatrix: ['(', ')'], bmatrix: ['[', ']'],
  Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', null], rcases: [null, '}'],
  aligned: [null, null], align: [null, null], 'align*': [null, null], gathered: [null, null],
  gather: [null, null], 'gather*': [null, null], split: [null, null], array: [null, null],
  equation: [null, null], 'equation*': [null, null],
};

// ---- alphabets ------------------------------------------------------------------

// letters missing from the Unicode blocks of mathematical alphabets, found elsewhere
const HOLES = {
  'double-struck': { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
  script: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' },
  fraktur: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' },
  italic: { h: 'ℎ' },
};
// where A, a and 0 of each alphabet are
const ALPHABETS = {
  bold: [0x1d400, 0x1d41a, 0x1d7ce], italic: [0x1d434, 0x1d44e, null], 'bold-italic': [0x1d468, 0x1d482, 0x1d7ce],
  script: [0x1d49c, 0x1d4b6, null], fraktur: [0x1d504, 0x1d51e, null], 'double-struck': [0x1d538, 0x1d552, 0x1d7d8],
  'sans-serif': [0x1d5a0, 0x1d5ba, 0x1d7e2], monospace: [0x1d670, 0x1d68a, 0x1d7f6],
};

/** `s` in a mathematical alphabet (letters and digits that have one; the rest unchanged). */
export function alphabet(s, variant) {
  const base = ALPHABETS[variant];
  if (!base) return s;
  let out = '';
  for (const ch of s) {
    const hole = HOLES[variant]?.[ch];
    if (hole) { out += hole; continue; }
    const c = ch.charCodeAt(0);
    if (ch >= 'A' && ch <= 'Z') out += String.fromCodePoint(base[0] + c - 65);
    else if (ch >= 'a' && ch <= 'z') out += String.fromCodePoint(base[1] + c - 97);
    else if (ch >= '0' && ch <= '9' && base[2]) out += String.fromCodePoint(base[2] + c - 48);
    else out += ch;
  }
  return out;
}

const FONTS = {
  mathbb: 'double-struck', Bbb: 'double-struck', mathcal: 'script', mathscr: 'script', mathfrak: 'fraktur',
  mathbf: 'bold', bf: 'bold', mathit: 'italic', mathsf: 'sans-serif', mathtt: 'monospace',
  boldsymbol: 'bold-italic', bm: 'bold-italic', mathrm: 'normal', rm: 'normal', operatorname: 'normal',
};

/** The node with its letters set in `variant` ('normal' makes single letters upright). */
function setFont(node, variant) {
  if (typeof node === 'string') return node;
  if (node.t === 'mi' || node.t === 'mn' || node.t === 'mtext') {
    const text = node.c.join('');
    if (variant === 'normal') return node.t === 'mi' ? mi(text, { mathvariant: 'normal' }) : node;
    // a single italic letter is italic already; bold-italic and the others are spelled out
    return el(node.t, [alphabet(text, variant === 'bold' && node.t === 'mi' && /^\p{L}$/u.test(text) && text.length === 1 ? 'bold' : variant)],
      node.t === 'mi' && text.length === 1 ? { mathvariant: 'normal' } : undefined);
  }
  return { ...node, c: node.c.map((k) => setFont(k, variant)) };
}

// ---- tokens --------------------------------------------------------------------

const TEXT_COMMANDS = new Set(['text', 'textrm', 'textit', 'textbf', 'textsf', 'texttt', 'mbox', 'hbox', 'textnormal', 'operatorname', 'operatorname*']);

/** The text inside the balanced braces at `s[i]` (which is "{"), and where it ends. */
function braced(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

export function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') {
      let j = i + 1;
      let name;
      if (/[a-zA-Z]/.test(s[j] ?? '')) {
        while (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
        name = s.slice(i + 1, j);
        if (name === 'operatorname' && s[j] === '*') { name += '*'; j++; }
      } else if (j < s.length) {
        name = s[j];
        j++;
      } else { i = j; continue; }
      i = j;
      if (TEXT_COMMANDS.has(name) || name === 'begin' || name === 'end') {
        let k = i;
        while (k < s.length && s[k] === ' ') k++;
        if (s[k] === '{') {
          const [arg, end] = braced(s, k);
          i = end;
          if (name === 'begin') out.push({ begin: arg.trim() });
          else if (name === 'end') out.push({ end: arg.trim() });
          else out.push({ text: arg, cmd: name });
          continue;
        }
      }
      out.push({ cmd: name });
      continue;
    }
    if (/\s/.test(ch)) {
      while (i < s.length && /\s/.test(s[i])) i++;
      out.push({ space: true });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9]/.test(s[j])) j++;
      if (s[j] === '.' && /[0-9]/.test(s[j + 1] ?? '')) { j++; while (j < s.length && /[0-9]/.test(s[j])) j++; }
      out.push({ num: s.slice(i, j) });
      i = j;
      continue;
    }
    const cp = String.fromCodePoint(s.codePointAt(i));
    out.push({ ch: cp });
    i += cp.length;
  }
  return out;
}

// ---- macros --------------------------------------------------------------------
//
// `\newcommand{\name}[n]{body}` (or `\renewcommand`) written in any text box's maths defines
// \name for the whole board. The definitions are taken from the board's text boxes in their
// stacking order (z, then id), the same in every browser and file; a later definition of a
// name wins. \newcommand may not take a name the converter knows (\frac, \alpha…);
// \renewcommand may. A definition is drawn as nothing, or, in a text box that holds nothing
// but definitions, as its source, small and grey (so that the box can still be seen); a
// broken one as its source in red.
//
// Expansion is TeX's: a macro's arguments are balanced {groups} or single tokens, and what it
// expands to is expanded again. A board is untrusted, so expansion stops, and the formula is
// shown as an error, past MAX_EXPANSION_DEPTH nested expansions or MAX_EXPANDED tokens made:
// a macro that calls itself ends there. The characters of the tokens a macro makes (digits,
// command names, the text it puts into \text{…}) count too, and the formulas of one text box
// share the budget, so that a box can never grow past it however its macros nest.

export const MAX_EXPANSION_DEPTH = 32;
export const MAX_EXPANDED = 20000;
class TooBig extends Error {}

const DEFINE = new Set(['newcommand', 'renewcommand']);
// commands that are read before expansion, or that define: never redefined
const FIXED = new Set([...DEFINE, ...TEXT_COMMANDS, 'begin', 'end']);
// what the parser does by name, besides the tables (Parser.command's switch)
const SWITCH = ['frac', 'dfrac', 'tfrac', 'cfrac', 'binom', 'dbinom', 'tbinom', 'sqrt', 'left', 'right', 'middle',
  'overset', 'stackrel', 'underset', 'not', 'mod', 'bmod', 'pmod', 'phantom', 'boxed', 'fbox', 'cancel', 'bcancel',
  'xcancel', 'mathop', 'mathbin', 'mathrel', 'mathord', 'displaystyle', 'textstyle', 'scriptstyle', 'mathstrut',
  'color', 'textcolor', 'colorbox', 'limits', 'nolimits'];
/** Whether the converter knows command `name` itself. */
export function builtIn(name) {
  return FIXED.has(name) || SWITCH.includes(name) || FUNCTIONS.has(name) || LIMIT_FUNCTIONS.has(name) ||
    [GREEK, GREEK_UPPER, ORD, OPS, BIG_OPS, INTEGRALS, ACCENTS, UNDER, SPACES, SIZES, FONTS].some((t) => Object.hasOwn(t, name));
}

/** Tokens back as source. */
export function detokenize(ts) {
  let s = '';
  ts.forEach((t, k) => {
    if (t.space) s += ' ';
    else if (t.num !== undefined) s += t.num;
    else if (t.ch !== undefined) s += t.ch;
    else if (t.param !== undefined) s += '#' + t.param;
    else if (t.begin !== undefined) s += `\\begin{${t.begin}}`;
    else if (t.end !== undefined) s += `\\end{${t.end}}`;
    else if (t.text !== undefined) s += `\\${t.cmd}{${t.text}}`;
    else if (t.cmd !== undefined) {
      s += '\\' + t.cmd;
      // a space where a letter would run on into the name
      const n = ts[k + 1];
      if (/[a-zA-Z]$/.test(t.cmd) && /^[a-zA-Z]/.test(n?.ch ?? '')) s += ' ';
    } else if (t.def !== undefined) s += t.def;
  });
  return s;
}

/** Skip the spaces next in reader `r` (`peek` and `next`, over a list or expanding). */
function spaces(r) { while (r.peek()?.space) r.next(); }

/** The tokens up to the "}" matching a "{" just read (not included), and that "}". */
function group(take) {
  const out = [];
  let depth = 1;
  for (let t; (t = take());) {
    if (t.ch === '{') depth++;
    else if (t.ch === '}' && --depth === 0) return out;
    out.push(t);
  }
  return out;
}

/**
 * The definition after \newcommand or \renewcommand (`cmd`), read from `r`:
 * {name, n, body, sig, src} or, if it is not a sound one, {err: true, src}.
 */
function definition(cmd, r) {
  const seen = [{ cmd }];
  const take = () => { const t = r.next(); if (t) seen.push(t); return t; };
  const peek = () => { while (r.peek()?.space) take(); return r.peek(); };
  let ok = true;
  if (peek()?.ch === '*') take();
  // the name: {\name} or \name
  let name;
  const t = peek();
  if (t?.ch === '{') {
    take();
    const g = group(take).filter((x) => !x.space);
    if (g.length === 1 && g[0].cmd !== undefined && g[0].text === undefined) name = g[0].cmd;
  } else if (t?.cmd !== undefined && t.text === undefined) { take(); name = t.cmd; }
  if (!name || !/^[a-zA-Z]+$/.test(name) || FIXED.has(name) || (cmd === 'newcommand' && builtIn(name))) ok = false;
  // how many arguments: [n]
  let n = 0;
  if (peek()?.ch === '[') {
    take();
    const g = [];
    for (let x; (x = take()) && x.ch !== ']';) if (!x.space) g.push(x);
    if (g.length === 1 && /^[1-9]$/.test(g[0].num ?? '')) n = Number(g[0].num);
    else ok = false;
  }
  // the body: {…}, its #1…#n made parameters
  let body = [];
  if (peek()?.ch === '{') {
    take();
    const raw = group(take);
    for (let k = 0; k < raw.length; k++) {
      const x = raw[k];
      if (x.ch === '#') {
        const d = raw[k + 1]?.num?.[0];
        if (!d || !(d >= 1 && d <= n)) { ok = false; continue; }
        body.push({ param: Number(d) });
        if (raw[k + 1].num.length > 1) body.push({ num: raw[k + 1].num.slice(1) });
        k++;
        continue;
      }
      if (x.text !== undefined && x.text.includes('#')) {
        if ([...x.text.matchAll(/#(.?)/g)].some((m) => !(m[1] >= 1 && m[1] <= n))) ok = false;
        body.push({ ...x, params: true });
        continue;
      }
      body.push(x);
    }
  } else ok = false;
  const src = detokenize(seen);
  if (!ok) return { err: true, src };
  return { name, n, body, sig: `${n}:${detokenize(body)}`, src };
}

/** A reader over a list of tokens. */
const reader = (ts) => { let i = 0; return { peek: () => ts[i], next: () => ts[i++] }; };

/** The definitions in a formula's tokens (sound or not), and whether it holds nothing else. */
function definitions(ts) {
  const r = reader(ts);
  const out = [];
  let only = true;
  for (let t; (t = r.next());) {
    if (t.cmd !== undefined && t.text === undefined && DEFINE.has(t.cmd)) out.push(definition(t.cmd, r));
    else if (!t.space) only = false;
  }
  return { defs: out, only: only && out.length > 0 };
}

/** The text boxes among `items` that may define macros, in stacking order (z, then id). */
const defining = (items) => [...items].filter((it) => it.kind === 'text' && /\\(re)?newcommand/.test(it.text))
  .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * The macros defined on a board: its text boxes' definitions, in stacking order (z, then id),
 * a later one of a name winning.
 * @param {Iterable<{kind: string, id: string, z: number, text?: string}>} items
 * @returns {Map<string, {n: number, body: object[], sig: string}>}
 */
export function collectMacros(items) {
  const out = new Map();
  for (const it of defining(items)) {
    for (const seg of splitRich(it.text)) {
      if (!('src' in seg)) continue;
      for (const d of definitions(tokenize(seg.src)).defs) if (!d.err) out.set(d.name, { n: d.n, body: d.body, sig: d.sig });
    }
  }
  return out;
}

/** Whether two boards' macros are the same. */
export function sameMacros(a, b) {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k)?.sig !== v.sig) return false;
  return true;
}

/**
 * What a token costs of the budget: one, and its characters (a number's digits, a command's
 * name, the text of \text{…}), so that a long one copied many times runs the budget out.
 */
const cost = (t) => 1 + (t.text?.length ?? 0) + (t.num?.length ?? 0) + (t.cmd?.length ?? 0) + (t.begin?.length ?? 0) + (t.end?.length ?? 0);

/**
 * A formula's tokens with the macros expanded, and the definitions in it made `def` tokens.
 * The names of the macros used go into `used`; what is made is taken from `budget.left`
 * (shared by the formulas of a text box). Throws TooBig past the limits.
 */
function expand(tokens, macros, used, budget = { left: MAX_EXPANDED }) {
  const frames = [{ t: tokens, i: 0, depth: 0 }];
  const top = () => {
    while (frames.length && frames[frames.length - 1].i >= frames[frames.length - 1].t.length) frames.pop();
    return frames[frames.length - 1];
  };
  let depth = 0; // of the token last read
  const r = {
    peek: () => { const f = top(); return f?.t[f.i]; },
    next: () => { const f = top(); if (!f) return undefined; depth = f.depth; return f.t[f.i++]; },
  };
  const out = [];
  const spend = (n) => { if ((budget.left -= n) < 0) throw new TooBig(); };
  /** A macro's argument: a {group}'s tokens, or one token. */
  const arg = () => {
    spaces(r);
    const t = r.peek();
    if (!t || t.ch === '}') return [];
    r.next();
    const d = depth;
    if (t.ch === '{') return group(r.next);
    if (t.num?.length > 1) {
      // one digit, as in \frac12: the rest stays to be read
      frames.push({ t: [{ num: t.num.slice(1) }], i: 0, depth: d });
      return [{ num: t.num[0] }];
    }
    return [t];
  };
  for (let t; (t = r.next());) {
    if (t.cmd === undefined || t.text !== undefined) { out.push(t); continue; }
    if (DEFINE.has(t.cmd)) {
      const d = definition(t.cmd, r);
      out.push(d.err ? { def: d.src, err: true } : { def: d.src });
      continue;
    }
    const m = macros?.get(t.cmd);
    if (!m) { out.push(t); continue; }
    used?.add(t.cmd);
    const d = depth + 1;
    if (d > MAX_EXPANSION_DEPTH) throw new TooBig();
    const args = [];
    for (let k = 0; k < m.n; k++) args.push(arg());
    spend(1);
    const body = [];
    const srcs = [];
    const src = (k) => (srcs[k] ??= detokenize(args[k - 1]));
    for (const x of m.body) {
      if (x.param !== undefined) for (const a of args[x.param - 1]) { spend(cost(a)); body.push(a); }
      else if (x.params) {
        // its length counted before it is made
        spend(1 + x.text.replace(/#[1-9]/g, '').length + [...x.text.matchAll(/#([1-9])/g)].reduce((n, [, k]) => n + src(k).length, 0));
        body.push({ text: x.text.replace(/#([1-9])/g, (_, k) => src(k)), cmd: x.cmd });
      } else { spend(cost(x)); body.push(x); }
    }
    if (body.length) frames.push({ t: body, i: 0, depth: d });
  }
  return out;
}

/**
 * Which of the board's macros a text box's look depends on, with their definitions, as a
 * string: the same as long as the box is drawn the same.
 */
export function macrosUsed(text, macros) {
  return [...usedNames(text, macros)].sort().map((n) => `${n}=${macros.get(n).sig}`).join('\n');
}

/** The names of the macros a text box uses, directly or through others. */
function usedNames(text, macros) {
  const used = new Set();
  if (!macros?.size || !text.includes('\\')) return used;
  const budget = { left: MAX_EXPANDED };
  for (const seg of splitRich(text)) {
    if (!('src' in seg)) continue;
    // past the limits (or anything else going wrong) the box is drawn as an error: what it
    // used until then is what it depends on
    try { expand(tokenize(seg.src), macros, used, budget); } catch { /* as above */ }
  }
  return used;
}

/**
 * The text boxes of a board (`all`) that define the macros the text boxes among `items` use,
 * directly or through other macros, and that are not among `items` themselves: what a part of
 * the board must carry (a selection saved as a file, or copied) to look the same elsewhere.
 * For each name, the box whose definition wins. Bottom to top.
 */
export function definingBoxes(items, all) {
  all = [...all];
  const macros = collectMacros(all);
  const used = new Set();
  for (const it of items) if (it.kind === 'text') for (const n of usedNames(it.text, macros)) used.add(n);
  if (!used.size) return [];
  const winner = new Map();
  for (const it of defining(all)) {
    for (const seg of splitRich(it.text)) {
      if (!('src' in seg)) continue;
      for (const d of definitions(tokenize(seg.src)).defs) if (!d.err && used.has(d.name)) winner.set(d.name, it);
    }
  }
  const ids = new Set(items.map((it) => it.id));
  const need = new Set(winner.values());
  return defining(all).filter((it) => need.has(it) && !ids.has(it.id));
}

/** Whether the text boxes among `items` look the same with macros `a` as with `b`. */
export function sameLook(items, a, b) {
  return items.every((it) => it.kind !== 'text' || macrosUsed(it.text, a) === macrosUsed(it.text, b));
}

// ---- parser --------------------------------------------------------------------

const OPEN = new Set(['(', '[', '{', '⟨', '⌊', '⌈']);
const CLOSE = new Set([')', ']', '}', '⟩', '⌋', '⌉']);
const CHAR_OPS = { '-': '−', '*': '∗', "'": '′' };

// how deep groups and commands may nest: deeper, the formula is shown as an error, rather
// than overflowing the stack here and in everything that walks the tree
const MAX_DEPTH = 64;
class TooDeep extends Error {}

class Parser {
  constructor(tokens, display, quiet = false) {
    this.t = tokens;
    this.i = 0;
    this.display = display;
    this.quiet = quiet; // definitions are shown, grey
    this.depth = 0;
  }

  /** `f()` one level deeper (every recursion goes through atom or arg). */
  nested(f) {
    if (++this.depth > MAX_DEPTH) throw new TooDeep();
    try { return f(); } finally { this.depth--; }
  }

  skip() { while (this.t[this.i]?.space) this.i++; }
  peek() { this.skip(); return this.t[this.i]; }
  next() { this.skip(); return this.t[this.i++]; }

  /** Atoms up to (not including) a token `stop` accepts, or the end. */
  seq(stop = () => false) {
    const out = [];
    for (;;) {
      const t = this.peek();
      if (!t || stop(t)) return out;
      const a = this.scripted();
      if (!a) continue;
      out.push(a);
      if (a.fn) out.push(space('0.1667em'));
    }
  }

  /** An atom with its sub- and superscripts. */
  scripted() {
    const first = this.peek();
    let base = first?.ch === '^' || first?.ch === '_' ? null : this.atom();
    let sub = null, sup = null;
    for (;;) {
      const t = this.peek();
      if (t?.cmd === 'limits' || t?.cmd === 'nolimits') {
        this.i++;
        if (base) base = { ...base, limits: t.cmd === 'limits', forced: true };
      } else if (t?.ch === '^' && !sup) { this.i++; sup = this.arg(); }
      else if (t?.ch === '_' && !sub) { this.i++; sub = this.arg(); }
      else if (t?.ch === "'" && !sup) {
        let primes = '';
        while (this.t[this.i]?.ch === "'") { primes += '′'; this.i++; }
        sup = mo(primes);
      } else break;
    }
    if (!sub && !sup) return base;
    const fn = base?.fn;
    base ??= el('mrow');
    const limits = base.limits && (this.display || base.forced);
    const clean = { t: base.t, ...(base.a ? { a: base.a } : {}), c: base.c };
    let out;
    if (sub && sup) out = el(limits ? 'munderover' : 'msubsup', [clean, sub, sup]);
    else if (sub) out = el(limits ? 'munder' : 'msub', [clean, sub]);
    else out = el(limits ? 'mover' : 'msup', [clean, sup]);
    if (fn) out.fn = true;
    return out;
  }

  /** A command's argument: a {group}, or a single token (one digit, as in \\frac12). */
  arg() { return this.nested(() => this.arg1()); }

  arg1() {
    const t = this.peek();
    if (!t) return el('mrow');
    if (t.num?.length > 1) this.t.splice(this.i, 1, { num: t.num[0] }, ...tokenize(t.num.slice(1)));
    if (t.ch === '{') {
      this.i++;
      const c = this.seq((x) => x.ch === '}');
      this.i++;
      return row(c.length ? c : [el('mrow')]);
    }
    return this.atom() ?? el('mrow');
  }

  /** [optional] argument, raw tokens to a node, or null. */
  optional() {
    if (this.peek()?.ch !== '[') return null;
    this.i++;
    const c = this.seq((x) => x.ch === ']');
    this.i++;
    return row(c);
  }

  /** The delimiter after \left, \right, \big…: its character, '' for '.', or null. */
  delimiter() {
    const t = this.next();
    if (!t) return null;
    if (t.ch === '.') return '';
    if (t.ch) return t.ch;
    if (t.cmd && OPS[t.cmd] !== undefined) return OPS[t.cmd];
    return null;
  }

  atom() { return this.nested(() => this.atom1()); }

  atom1() {
    const t = this.next();
    if (!t) return null;
    if (t.ch === '{') {
      const c = this.seq((x) => x.ch === '}');
      this.i++;
      return row(c.length ? c : [el('mrow')]);
    }
    if (t.ch === '}' || t.end !== undefined) return null; // stray
    if (t.num !== undefined) return el('mn', [t.num]);
    if (t.def !== undefined) return t.err || this.quiet ? el('mtext', [t.def], { class: t.err ? 'wb-err' : 'wb-def' }) : null;
    if (t.text !== undefined) return this.textCommand(t);
    if (t.begin !== undefined) return this.environment(t.begin);
    if (t.ch !== undefined) {
      if (t.ch === '~') return el('mtext', [' ']);
      if (t.ch === '&' || t.ch === '^' || t.ch === '_') return null; // out of place
      if (/\p{L}/u.test(t.ch)) return mi(t.ch);
      const s = CHAR_OPS[t.ch] ?? t.ch;
      if (OPEN.has(s) || CLOSE.has(s) || s === '|') return mo(s, { stretchy: 'false' });
      return mo(s);
    }
    return this.command(t.cmd);
  }

  textCommand(t) {
    const text = t.text.replace(/~/g, ' ').replace(/\\([{}$%&#_ ])/g, '$1');
    if (t.cmd.startsWith('operatorname')) {
      const n = mi(text, text.length === 1 ? { mathvariant: 'normal' } : undefined);
      n.fn = true;
      if (t.cmd.endsWith('*')) n.limits = true;
      return n;
    }
    const variant = { textbf: 'bold', textit: 'italic', textsf: 'sans-serif', texttt: 'monospace' }[t.cmd];
    return el('mtext', [variant ? alphabet(text, variant) : text]);
  }

  command(name) {
    if (GREEK[name]) return mi(GREEK[name]);
    if (GREEK_UPPER[name]) return mi(GREEK_UPPER[name], { mathvariant: 'normal' });
    if (ORD[name]) return mi(ORD[name], ORD[name].length === 1 ? { mathvariant: 'normal' } : undefined);
    if (BIG_OPS[name]) return { ...mo(BIG_OPS[name], { largeop: String(this.display), movablelimits: 'true' }), limits: true };
    if (INTEGRALS[name]) return mo(INTEGRALS[name], { largeop: String(this.display) });
    if (FUNCTIONS.has(name) || LIMIT_FUNCTIONS.has(name)) {
      const n = mi(FUNCTION_NAMES[name] ?? name);
      n.fn = true;
      if (LIMIT_FUNCTIONS.has(name)) n.limits = true;
      return n;
    }
    if (SPACES[name]) return space(SPACES[name]);
    if (name === '\\') return null; // a line break outside an environment: ignored
    if (OPS[name] !== undefined) {
      const s = OPS[name];
      return OPEN.has(s) || CLOSE.has(s) || s === '|' || s === '‖' ? mo(s, { stretchy: 'false' }) : mo(s);
    }
    if (FONTS[name]) return setFont(this.arg(), FONTS[name]);
    if (ACCENTS[name]) {
      const a = { accent: 'true' };
      const m = mo(ACCENTS[name], STRETCHY_ACCENTS.has(name) ? { stretchy: 'true' } : { stretchy: 'false' });
      return el('mover', [this.arg(), m], a);
    }
    if (UNDER[name]) return el('munder', [this.arg(), mo(UNDER[name], { stretchy: 'true' })], { accentunder: 'true' });
    switch (name) {
      case 'frac': case 'dfrac': case 'tfrac': case 'cfrac': {
        const num = this.arg();
        return el('mfrac', [num, this.arg()]);
      }
      case 'binom': case 'dbinom': case 'tbinom': {
        const n = this.arg();
        return el('mrow', [mo('('), el('mfrac', [n, this.arg()], { linethickness: '0' }), mo(')')]);
      }
      case 'sqrt': {
        const index = this.optional();
        const body = this.arg();
        return index ? el('mroot', [body, index]) : el('msqrt', [body]);
      }
      case 'left': {
        const open = this.delimiter();
        const body = this.seq((x) => x.cmd === 'right');
        this.i++;
        const close = this.delimiter();
        const c = [];
        if (open) c.push(mo(open, { fence: 'true', stretchy: 'true' }));
        c.push(...body);
        if (close) c.push(mo(close, { fence: 'true', stretchy: 'true' }));
        return el('mrow', c);
      }
      case 'right': return null; // without \left
      case 'middle': {
        const d = this.delimiter();
        return d ? mo(d, { stretchy: 'true' }) : null;
      }
      case 'overset': case 'stackrel': {
        const over = this.arg();
        return el('mover', [this.arg(), over]);
      }
      case 'underset': {
        const under = this.arg();
        return el('munder', [this.arg(), under]);
      }
      case 'not': {
        const n = this.atom();
        if (n?.t === 'mo' || n?.t === 'mi') return { ...n, c: [n.c.join('') + '̸'] };
        return n;
      }
      case 'mod': case 'bmod': return el('mrow', [space('0.2222em'), mo('mod'), space('0.2222em')]);
      case 'pmod': return el('mrow', [space('1em'), mo('('), mi('mod'), space('0.3333em'), this.arg(), mo(')')]);
      case 'phantom': return el('mphantom', [this.arg()]);
      case 'boxed': case 'fbox': case 'cancel': case 'bcancel': case 'xcancel': case 'mathop': case 'mathbin':
      case 'mathrel': case 'mathord': case 'displaystyle': case 'textstyle': case 'scriptstyle': case 'mathstrut':
        return name.endsWith('style') || name === 'mathstrut' ? null : this.arg();
      case 'color': this.arg(); return null;
      case 'textcolor': case 'colorbox': this.arg(); return this.arg();
    }
    if (SIZES[name]) {
      const d = this.delimiter();
      return d ? mo(d, { minsize: SIZES[name], maxsize: SIZES[name], stretchy: 'true' }) : null;
    }
    return el('mtext', ['\\' + name], { class: 'wb-err' });
  }

  environment(name) {
    if (name === 'array') {
      // the column spec: {lcr|…}, not drawn
      if (this.peek()?.ch === '{') { this.i++; this.seq((x) => x.ch === '}'); this.i++; }
    }
    const rows = [];
    let cells = [];
    for (;;) {
      const c = this.seq((x) => x.ch === '&' || x.cmd === '\\' || x.end !== undefined);
      cells.push(c);
      const t = this.next();
      if (!t || t.end !== undefined) break;
      if (t.cmd === '\\') { rows.push(cells); cells = []; this.optional(); }
    }
    if (cells.length > 1 || cells[0].length) rows.push(cells);
    if (!ENVIRONMENTS[name]) return el('mtext', [`\\begin{${name}}`], { class: 'wb-err' });
    const aligned = /^(aligned|align\*?|split)$/.test(name);
    const left = name === 'cases' || name === 'rcases';
    const table = el('mtable', rows.map((r) => el('mtr', r.map((cell, k) => {
      const align = aligned ? (k % 2 ? 'left' : 'right') : left ? 'left' : 'center';
      return el('mtd', [row(cell.length ? cell : [el('mrow')])], align === 'center' ? undefined : { columnalign: align, class: `wb-${align}` });
    }))));
    if (aligned || name.startsWith('equation') || name.startsWith('gather')) table.a = { displaystyle: 'true' };
    const [open, close] = ENVIRONMENTS[name];
    if (!open && !close) return table;
    const c = [];
    if (open) c.push(mo(open, { fence: 'true', stretchy: 'true' }));
    c.push(table);
    if (close) c.push(mo(close, { fence: 'true', stretchy: 'true' }));
    return el('mrow', c);
  }
}

/** Strip what only the parser uses (limits, fn) from a tree. */
function clean(n) {
  if (typeof n === 'string') return n;
  const out = { t: n.t, c: n.c.map(clean) };
  if (n.a) out.a = n.a;
  return out;
}

/** A formula shown as its source, marked as an error. */
function failed(src, display) {
  const math = el('math', [el('mtext', [src], { class: 'wb-err' })]);
  if (display) math.a = { display: 'block' };
  return math;
}

/**
 * LaTeX maths as a MathML tree. It never throws: past the limits, the formula is its source,
 * marked as an error.
 * @param {string} src
 * @param {boolean} display  displayed ($$…$$) rather than inline
 * @param {{macros?: Map<string, object>, quiet?: boolean, budget?: {left: number}}} [opts]
 *   the board's macros (collectMacros); `quiet`: definitions are shown (grey) rather than
 *   drawn as nothing; `budget`: what expansion may still make (shared by a text box's formulas)
 * @returns {Node}
 */
export function latex(src, display = false, { macros = null, quiet = false, budget = { left: MAX_EXPANDED } } = {}) {
  try {
    const c = [];
    const p = new Parser(expand(tokenize(src), macros, null, budget), display, quiet);
    while (p.i < p.t.length) {
      c.push(...p.seq());
      if (p.i < p.t.length) p.i++; // a stray closing brace or \right
    }
    const math = el('math', [row(c.length ? c : [el('mrow')])].map(clean));
    if (display) math.a = { display: 'block' };
    return math;
  } catch {
    // TooDeep, TooBig, or anything else (a string too long…): one formula never stops a board
    return failed(src, display);
  }
}

/**
 * A text box's text: plain text with $inline$ and $$displayed$$ maths (\$ is a dollar), with
 * the board's `macros`. A box that holds nothing but definitions shows them (grey).
 * @returns {({text: string} | {math: Node, display: boolean, src: string})[]}
 */
export function parseRich(src, macros = null) {
  try {
    const segs = splitRich(src);
    const quiet = segs.some((s) => 'src' in s) && segs.every((s) => ('src' in s ? definitions(tokenize(s.src)).only : !s.text.trim()));
    const budget = { left: MAX_EXPANDED };
    return segs.map((s) => ('src' in s ? { math: latex(s.src, s.display, { macros, quiet, budget }), display: s.display, src: s.src } : s));
  } catch {
    // never thrown by the above as it is; but a box must never stop a board from opening
    return [{ math: failed(src, false), display: false, src }];
  }
}

/** A text box's text cut into plain text and maths: {text} and {src, display}. */
function splitRich(src) {
  const out = [];
  let text = '';
  let i = 0;
  const flush = () => { if (text) out.push({ text }); text = ''; };
  while (i < src.length) {
    if (src[i] === '\\' && src[i + 1] === '$') { text += '$'; i += 2; continue; }
    if (src[i] === '$') {
      const display = src[i + 1] === '$';
      const open = display ? 2 : 1;
      let j = i + open;
      let end = -1;
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '$' && (!display || src[j + 1] === '$')) { end = j; break; }
        j++;
      }
      const body = end < 0 ? '' : src.slice(i + open, end);
      if (end >= 0 && body.trim()) {
        flush();
        out.push({ src: body, display });
        i = end + open;
        // a displayed formula is its own block: the line break after it is its own too
        if (display && src[i] === '\n') i++;
        continue;
      }
      text += src.slice(i, i + open);
      i += open;
      continue;
    }
    text += src[i++];
  }
  flush();
  return out;
}

// what XML forbids even as &#…;: control characters, U+FFFE, U+FFFF and lone surrogates
// (no lookbehind, which Safari has only from 16.4: a pair is matched whole and kept)
const NOT_XML = /([\uD800-\uDBFF][\uDC00-\uDFFF])|[\uD800-\uDFFF\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Text or an attribute value as XML: escaped, and without the characters XML cannot hold. */
export const esc = (s) => String(s).replace(NOT_XML, (m, pair) => pair ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A MathML tree as XML (for a file). */
export function toXML(n) {
  if (typeof n === 'string') return esc(n);
  const attrs = Object.entries(n.a ?? {}).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const ns = n.t === 'math' ? ` xmlns="${MATHML}"` : '';
  return `<${n.t}${ns}${attrs}>${n.c.map(toXML).join('')}</${n.t}>`;
}
