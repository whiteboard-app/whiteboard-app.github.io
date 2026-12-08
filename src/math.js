// Text with LaTeX maths: `$…$` inline and `$$…$$` displayed, turned into MathML, which
// browsers draw themselves.
//
// The converter knows the common part of LaTeX's maths: scripts and limits, fractions, roots,
// Greek, operators, relations and arrows, functions, font alphabets (\mathbb, \mathcal…),
// accents, \left…\right and sized delimiters, spacing, \text, and the matrix, cases and
// aligned environments. What it does not know is shown as its source, marked.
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

// ---- parser --------------------------------------------------------------------

const OPEN = new Set(['(', '[', '{', '⟨', '⌊', '⌈']);
const CLOSE = new Set([')', ']', '}', '⟩', '⌋', '⌉']);
const CHAR_OPS = { '-': '−', '*': '∗', "'": '′' };

// how deep groups and commands may nest: deeper, the formula is shown as an error, rather
// than overflowing the stack here and in everything that walks the tree
const MAX_DEPTH = 64;
class TooDeep extends Error {}

class Parser {
  constructor(tokens, display) {
    this.t = tokens;
    this.i = 0;
    this.display = display;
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

/**
 * LaTeX maths as a MathML tree.
 * @param {string} src
 * @param {boolean} display  displayed ($$…$$) rather than inline
 * @returns {Node}
 */
export function latex(src, display = false) {
  const p = new Parser(tokenize(src), display);
  let c = [];
  try {
    while (p.i < p.t.length) {
      c.push(...p.seq());
      if (p.i < p.t.length) p.i++; // a stray closing brace or \right
    }
  } catch (e) {
    if (!(e instanceof TooDeep)) throw e;
    c = [el('mtext', [src], { class: 'wb-err' })];
  }
  const math = el('math', [row(c.length ? c : [el('mrow')])].map(clean));
  if (display) math.a = { display: 'block' };
  return math;
}

/**
 * A text box's text: plain text with $inline$ and $$displayed$$ maths (\$ is a dollar).
 * @returns {({text: string} | {math: Node, display: boolean, src: string})[]}
 */
export function parseRich(src) {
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
        out.push({ math: latex(body, display), display, src: body });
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
