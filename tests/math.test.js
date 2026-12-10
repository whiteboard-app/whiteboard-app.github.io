import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latex, parseRich, toXML, alphabet, tokenize, collectMacros, sameMacros, macrosUsed, definingBoxes, sameLook } from '../src/math.js';

const m = (src, display = false) => toXML(latex(src, display)).replace(/^<math[^>]*>|<\/math>$/g, '');

test('letters, numbers, operators', () => {
  assert.equal(m('x+1'), '<mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow>');
  assert.equal(m('3.14'), '<mn>3.14</mn>');
  assert.equal(m('a-b'), '<mrow><mi>a</mi><mo>−</mo><mi>b</mi></mrow>');
  assert.equal(m('(x)'), '<mrow><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo></mrow>');
});

test('scripts', () => {
  assert.equal(m('x^2'), '<msup><mi>x</mi><mn>2</mn></msup>');
  assert.equal(m('x_i^{n+1}'), '<msubsup><mi>x</mi><mi>i</mi><mrow><mi>n</mi><mo>+</mo><mn>1</mn></mrow></msubsup>');
  assert.equal(m("f'"), '<msup><mi>f</mi><mo>′</mo></msup>');
  assert.equal(m('^2'), '<msup><mrow></mrow><mn>2</mn></msup>');
});

test('big operators take limits above and below when displayed', () => {
  assert.match(m('\\sum_{i=1}^n i', true), /^<mrow><munderover><mo largeop="true" movablelimits="true">∑<\/mo>/);
  assert.match(m('\\sum_{i=1}^n i'), /^<mrow><msubsup><mo largeop="false"/);
  assert.match(m('\\int_0^1 f', true), /^<mrow><msubsup><mo largeop="true">∫/);
  assert.match(m('\\lim_{x\\to 0} f', true), /^<mrow><munder><mi>lim<\/mi>/);
  assert.match(m('\\sum\\limits_{i} x'), /<munder>/);
});

test('fractions, roots, binomials', () => {
  assert.equal(m('\\frac{a}{b}'), '<mfrac><mi>a</mi><mi>b</mi></mfrac>');
  // an argument without braces is one digit, as in LaTeX
  assert.equal(m('\\frac12'), '<mfrac><mn>1</mn><mn>2</mn></mfrac>');
  assert.equal(m('\\frac12 x'), '<mrow><mfrac><mn>1</mn><mn>2</mn></mfrac><mi>x</mi></mrow>');
  assert.equal(m('x^23'), '<mrow><msup><mi>x</mi><mn>2</mn></msup><mn>3</mn></mrow>');
  assert.equal(m('\\sqrt2.5'), '<mrow><msqrt><mn>2</mn></msqrt><mo>.</mo><mn>5</mn></mrow>');
  assert.equal(m('x^{23}+12'), '<mrow><msup><mi>x</mi><mn>23</mn></msup><mo>+</mo><mn>12</mn></mrow>');
  assert.equal(m('\\frac a b'), '<mfrac><mi>a</mi><mi>b</mi></mfrac>');
  assert.equal(m('\\sqrt{x}'), '<msqrt><mi>x</mi></msqrt>');
  assert.equal(m('\\sqrt[3]{x}'), '<mroot><mi>x</mi><mn>3</mn></mroot>');
  assert.match(m('\\binom{n}{k}'), /<mfrac linethickness="0">/);
});

test('Greek, symbols, functions', () => {
  assert.equal(m('\\alpha'), '<mi>α</mi>');
  assert.equal(m('\\Omega'), '<mi mathvariant="normal">Ω</mi>');
  assert.equal(m('a \\leq b'), '<mrow><mi>a</mi><mo>≤</mo><mi>b</mi></mrow>');
  assert.equal(m('\\infty'), '<mi mathvariant="normal">∞</mi>');
  assert.equal(m('\\sin x'), '<mrow><mi>sin</mi><mspace width="0.1667em"></mspace><mi>x</mi></mrow>');
  assert.equal(m('\\not\\in'), '<mo>∈\u0338</mo>');
  assert.equal(m('\\operatorname{rank} A'), '<mrow><mi>rank</mi><mspace width="0.1667em"></mspace><mi>A</mi></mrow>');
});

test('alphabets', () => {
  assert.equal(alphabet('RNx', 'double-struck'), 'ℝℕ𝕩');
  assert.equal(alphabet('ABL', 'script'), '𝒜ℬℒ');
  assert.equal(alphabet('a1', 'bold'), '𝐚𝟏');
  assert.equal(m('\\mathbb{R}'), '<mi mathvariant="normal">ℝ</mi>');
  assert.equal(m('\\mathrm{d}x'), '<mrow><mi mathvariant="normal">d</mi><mi>x</mi></mrow>');
  assert.equal(m('\\mathbf{v}'), '<mi mathvariant="normal">𝐯</mi>');
});

test('accents, \\left…\\right, sizes, spaces, text', () => {
  assert.equal(m('\\hat{x}'), '<mover accent="true"><mi>x</mi><mo stretchy="false">ˆ</mo></mover>');
  assert.equal(m('\\vec v'), '<mover accent="true"><mi>v</mi><mo stretchy="false">→</mo></mover>');
  assert.equal(m('\\left( x \\right)'), '<mrow><mo fence="true" stretchy="true">(</mo><mi>x</mi><mo fence="true" stretchy="true">)</mo></mrow>');
  assert.equal(m('\\left. x \\right|'), '<mrow><mi>x</mi><mo fence="true" stretchy="true">|</mo></mrow>');
  assert.equal(m('\\left\\{ x \\right\\}'), '<mrow><mo fence="true" stretchy="true">{</mo><mi>x</mi><mo fence="true" stretchy="true">}</mo></mrow>');
  assert.equal(m('\\Big('), '<mo minsize="1.8em" maxsize="1.8em" stretchy="true">(</mo>');
  assert.equal(m('a\\,b'), '<mrow><mi>a</mi><mspace width="0.1667em"></mspace><mi>b</mi></mrow>');
  assert.equal(m('\\text{if } x'), '<mrow><mtext>if </mtext><mi>x</mi></mrow>');
});

test('environments: matrices, cases, aligned', () => {
  assert.equal(m('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'),
    '<mrow><mo fence="true" stretchy="true">(</mo><mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr></mtable><mo fence="true" stretchy="true">)</mo></mrow>');
  const cases = m('|x| = \\begin{cases} x & x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}');
  assert.match(cases, /<mo fence="true" stretchy="true">\{<\/mo><mtable>/);
  assert.match(cases, /<mtd columnalign="left" class="wb-left">/);
  assert.match(m('\\begin{aligned} a &= b \\\\ &= c \\end{aligned}'), /^<mtable displaystyle="true"><mtr><mtd columnalign="right" class="wb-right"><mi>a<\/mi><\/mtd><mtd columnalign="left" class="wb-left">/);
  assert.match(m('\\begin{array}{cc} 1 & 2 \\end{array}'), /^<mtable><mtr><mtd><mn>1<\/mn>/);
  assert.match(m('\\begin{pmatrix} a \\\\ \\end{pmatrix}'), /<\/mtr><\/mtable>/, 'a trailing \\\\ makes no empty row');
});

test('what it does not know, it shows as source, marked; broken input does not throw', () => {
  assert.equal(m('\\foo'), '<mtext class="wb-err">\\foo</mtext>');
  assert.match(m('\\begin{tikzpicture}x\\end{tikzpicture}'), /wb-err/);
  for (const bad of ['{', '}', '\\frac{', '\\left(', 'x^', '\\', '\\sqrt[', '}}}{{{', '\\begin{matrix', '&&', '\\right)']) {
    assert.doesNotThrow(() => toXML(latex(bad)), bad);
  }
});

test('nothing from the source becomes markup', () => {
  const x = toXML(latex('\\text{<script>alert(1)</script>} < > & "'));
  assert.ok(!x.includes('<script>'));
  assert.match(x, /&lt;script&gt;/);
  assert.ok(x.includes('<mo>&lt;</mo><mo>&gt;</mo><mo>&quot;</mo>'), x); // a bare & aligns, and is dropped outside a table
  // only tags the converter writes
  const tags = new Set([...toXML(latex('\\frac{\\sqrt[3]{x}}{\\hat y} \\begin{cases} a \\\\ b \\end{cases} \\left( \\Big[ \\right) \\phantom{x} \\underbrace{x} \\foo')).matchAll(/<([a-z]+)/g)].map((t) => t[1]));
  for (const t of tags) assert.ok(['math', 'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'msup', 'msub', 'msubsup', 'munder', 'mover', 'munderover', 'mfrac', 'msqrt', 'mroot', 'mtable', 'mtr', 'mtd', 'mphantom'].includes(t), t);
});

test('displayed maths is marked as a block', () => {
  assert.match(toXML(latex('x', true)), /^<math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML" display="block">/);
});

test('text with maths in it', () => {
  assert.deepEqual(parseRich('plain'), [{ text: 'plain' }]);
  const r = parseRich('Let $x>0$. Then $$x^2>0$$\nso.');
  assert.deepEqual(r.map((s) => ('text' in s ? s.text : s.display ? 'D' : 'I')), ['Let ', 'I', '. Then ', 'D', 'so.']);
  assert.equal(r[1].src, 'x>0');
  assert.deepEqual(parseRich('costs \\$5 and $6'), [{ text: 'costs $5 and $6' }], 'an escaped $ and an unclosed one are text');
  assert.deepEqual(parseRich('$$'), [{ text: '$$' }]);
  assert.deepEqual(parseRich('a $ $ b'), [{ text: 'a $ $ b' }], 'empty maths is text');
  assert.equal(parseRich('$\\$x$')[0].src, '\\$x');
});

test('tokens', () => {
  assert.deepEqual(tokenize('\\text{a b}x'), [{ text: 'a b', cmd: 'text' }, { ch: 'x' }]);
  assert.deepEqual(tokenize('\\begin{pmatrix}'), [{ begin: 'pmatrix' }]);
  assert.deepEqual(tokenize('\\,'), [{ cmd: ',' }]);
  assert.deepEqual(tokenize('𝔸'), [{ ch: '𝔸' }]);
});

test('maths nested too deep is shown as an error, not a stack overflow', () => {
  for (const src of ['{'.repeat(3000), '\\sqrt'.repeat(3000), '\\frac'.repeat(3000), '\\left('.repeat(3000), '^{'.repeat(3000)]) {
    assert.match(m(src), /^<mtext class="wb-err">/, src.slice(0, 10));
  }
  assert.doesNotMatch(m('{'.repeat(20) + 'x' + '}'.repeat(20)), /wb-err/);
  assert.ok(toXML(parseRich('$' + '{'.repeat(3000) + '$')[0].math).length > 3000);
});

test('text is escaped, without the characters XML cannot hold', () => {
  assert.equal(toXML(latex('\\text{a\fb\u0001<\uFFFF\uD83D}')), '<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>ab&lt;</mtext></math>');
  assert.equal(toXML(latex('\\text{\uDC00😀\uD83D\uD83D😀}')), '<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>😀😀</mtext></math>');
  assert.doesNotMatch(readFileSync(new URL('../src/math.js', import.meta.url), 'utf8'), /\(\?<[=!]/, 'no lookbehind: Safari before 16.4 cannot parse it');
  assert.equal(toXML(latex('\\text{😀}')), '<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>😀</mtext></math>');
});

const box = (text, z = 1, id = `b${z}`) => ({ kind: 'text', id, z, text });

test('macros: \\newcommand and \\renewcommand, with and without arguments', () => {
  const macros = collectMacros([box('$\\newcommand{\\R}{\\mathbb{R}} \\newcommand\\abs[1]{\\left|#1\\right|}$'), box('$\\renewcommand{\\vec}[1]{\\mathbf{#1}}$ and $\\newcommand{\\pair}[2]{(#1, #2)}$', 2)]);
  assert.deepEqual([...macros.keys()], ['R', 'abs', 'vec', 'pair']);
  const mm = (src) => toXML(latex(src, false, { macros })).replace(/^<math[^>]*>|<\/math>$/g, '');
  assert.equal(mm('\\R'), m('\\mathbb{R}'));
  assert.equal(mm('\\abs{x+1}'), m('\\left|x+1\\right|'));
  assert.equal(mm('\\abs x y'), m('\\left|x\\right| y'), 'an argument without braces is one token');
  assert.equal(mm('\\abs12'), m('\\left|1\\right|2'), 'or one digit');
  assert.equal(mm('\\vec v'), m('\\mathbf{v}'));
  assert.equal(mm('\\pair{\\R}{\\abs{a}}'), m('(\\mathbb{R}, \\left|a\\right|)'), 'what a macro makes is expanded again');
  assert.equal(mm('\\vec{\\frac12}'), m('\\mathbf{\\frac12}'));
  assert.equal(mm('\\foo'), '<mtext class="wb-err">\\foo</mtext>', 'what is not defined is still an error');
});

test('macros: the definitions are taken in stacking order, the same whatever the order given', () => {
  const a = box('$\\newcommand{\\x}{1}$', 5, 'a'), b = box('$\\newcommand{\\x}{2}$', 3, 'b'), c = box('$\\renewcommand{\\x}{3}$', 5, 'c');
  for (const items of [[a, b, c], [c, b, a], [b, c, a]]) assert.equal(collectMacros(items).get('x').sig, '0:3');
  assert.equal(collectMacros([a, b]).get('x').sig, '0:1');
});

test('macros: what cannot be defined is shown in red, and not defined', () => {
  for (const bad of ['\\newcommand{\\frac}{x}', '\\newcommand{\\alpha}{x}', '\\renewcommand{\\text}{x}', '\\newcommand{\\newcommand}{x}',
    '\\newcommand{x}{y}', '\\newcommand{\\a}[0]{x}', '\\newcommand{\\a}[10]{x}', '\\newcommand{\\a}[1]{#2}', '\\newcommand{\\a}', '\\newcommand{\\a b}{x}']) {
    assert.equal(collectMacros([box(`$${bad}$`)]).size, 0, bad);
    assert.match(m(bad), /^<mtext class="wb-err">\\(re)?newcommand/, bad);
  }
  assert.equal(collectMacros([box('$\\renewcommand{\\frac}[2]{#2/#1}$')]).get('frac').n, 2, 'a known command may be renewed');
});

test('macros: a definition is drawn as nothing; in a box of nothing but definitions, as its source, grey', () => {
  const x = (text) => parseRich(text).map((s) => ('text' in s ? s.text : toXML(s.math).replace(/^<math[^>]*>|<\/math>$/g, '')));
  assert.deepEqual(x('$\\newcommand{\\R}{\\mathbb{R}}$ reals: $\\R$')[0], '<mrow></mrow>');
  assert.deepEqual(x('$\\newcommand{\\R}{\\mathbb{R}}$\n$$\\newcommand\\abs[1]{|#1|}$$'),
    ['<mtext class="wb-def">\\newcommand{\\R}{\\mathbb{R}}</mtext>', '\n', '<mtext class="wb-def">\\newcommand\\abs[1]{|#1|}</mtext>']);
  assert.deepEqual(x('$\\newcommand{\\frac}{x}$ hi')[0], '<mtext class="wb-err">\\newcommand{\\frac}{x}</mtext>');
});

test('macros: arguments in \\text, and a macro inside an argument', () => {
  const macros = collectMacros([box('$\\newcommand{\\note}[1]{\\text{see #1}} \\newcommand{\\sq}[1]{{#1}^2}$')]);
  assert.equal(toXML(latex('\\note{p. 3}', false, { macros })), toXML(latex('\\text{see p. 3}')));
  assert.equal(toXML(latex('\\sq{\\sq{x}}', false, { macros })), toXML(latex('{{{x}^2}}^2')));
});

test('macros: an untrusted board cannot make expansion run away', () => {
  const macros = collectMacros([box('$\\newcommand{\\loop}{x\\loop} \\newcommand{\\self}{\\self} \\newcommand{\\two}{\\two\\two} \\newcommand{\\nine}[1]{#1#1#1#1#1#1#1#1#1}$')]);
  for (const src of ['\\loop', '\\self', '\\two', '\\nine{\\nine{\\nine{\\nine{\\nine{x}}}}}', '\\nine{'.repeat(30) + 'x']) {
    const t = Date.now();
    assert.match(toXML(latex(src, false, { macros })), /^<math[^>]*><mtext class="wb-err">/, src);
    assert.ok(Date.now() - t < 1000, src);
  }
  assert.doesNotMatch(toXML(latex('\\nine{\\nine{x}}', false, { macros })), /wb-err/, 'within the limits it works');
});

test('macros: text put into \\text{…} counts, and a text box has one budget for all its formulas', () => {
  // each level puts its argument into \text ten times: eight levels would make a string of 10^9
  const names = 'abcdefghijkl';
  let defs = '';
  for (let k = 0; k < 12; k++) defs += `\\newcommand{\\q${names[k]}}[1]{${k < 11 ? `\\q${names[k + 1]}` : ''}\\text{${'#1'.repeat(10)}}}`;
  const bomb = collectMacros([box(`$${defs}$`)]);
  let t = Date.now();
  const segs = parseRich('$\\qa{xxxxxxxxxx}$ and $x$', bomb);
  const xml = segs.map((s) => ('math' in s ? toXML(s.math) : s.text)).join('');
  assert.ok(Date.now() - t < 200, 'fast');
  assert.ok(xml.length < 1000, 'small');
  assert.match(xml, /<mtext class="wb-err">\\qa\{xxxxxxxxxx\}<\/mtext>/, 'shown as an error');
  assert.match(xml, /<mi>x<\/mi>/, 'the box’s other formulas still drawn');
  assert.match(macrosUsed('$\\qa{xxxxxxxxxx}$', bomb), /^qa=/);
  // 2^11 x's in a formula is within the limits, but not a thousand times in one box
  defs = '';
  for (let k = 0; k < 11; k++) defs += `\\newcommand{\\m${names[k]}}{\\m${names[k + 1]}\\m${names[k + 1]}}`;
  const doubling = collectMacros([box(`$${defs}\\newcommand{\\ml}{x}$`)]);
  assert.doesNotMatch(toXML(latex('\\ma', false, { macros: doubling })), /wb-err/);
  t = Date.now();
  const many = parseRich(Array(1000).fill('$\\ma$').join(' '), doubling);
  const count = (n) => (typeof n === 'string' ? 1 : 1 + n.c.reduce((s, c) => s + count(c), 0));
  assert.ok(Date.now() - t < 200, 'fast');
  assert.ok(many.reduce((s, x) => s + (x.math ? count(x.math) : 0), 0) < 50000, 'bounded');
  assert.match(toXML(many.at(-1).math), /wb-err/);
});

test('macros: a long number or command name copied counts by its characters', () => {
  // ten copies, four deep, of 19,000 digits would be 190 MB of MathML from a 19 KB box
  const copies = collectMacros([box('$\\newcommand\\a[1]{#1#1#1#1#1#1#1#1#1#1}$')]);
  for (const long of ['1'.repeat(19000), `\\${'x'.repeat(19000)}`, `\\begin{${'x'.repeat(19000)}}`]) {
    const t = Date.now();
    const xml = parseRich(`$\\a{\\a{\\a{\\a{${long}}}}}$`, copies).map((s) => ('math' in s ? toXML(s.math) : s.text)).join('');
    assert.ok(Date.now() - t < 500, 'fast');
    assert.ok(xml.length < 50000, 'small');
    assert.match(xml, /wb-err/);
  }
  // once is still fine
  assert.doesNotMatch(toXML(latex(`\\a{${'1'.repeat(1000)}}`, false, { macros: copies })), /wb-err/);
});

test('macros: which a text box uses, for knowing when to draw it again', () => {
  const macros = collectMacros([box('$\\newcommand{\\R}{\\mathbb{R}} \\newcommand{\\Rn}{\\R^n} \\newcommand{\\C}{\\mathbb{C}}$')]);
  assert.equal(macrosUsed('$\\Rn$', macros), 'R=0:\\mathbb{R}\nRn=0:\\R^n', 'through other macros too');
  assert.equal(macrosUsed('no maths \\R', macros), '');
  assert.equal(macrosUsed('$x$', macros), '');
  const after = collectMacros([box('$\\newcommand{\\R}{\\mathbf{R}} \\newcommand{\\Rn}{\\R^n} \\newcommand{\\C}{\\mathbb{C}}$')]);
  assert.notEqual(macrosUsed('$\\Rn$', macros), macrosUsed('$\\Rn$', after));
  assert.equal(macrosUsed('$\\C$', macros), macrosUsed('$\\C$', after));
  assert.ok(!sameMacros(macros, after) && sameMacros(macros, collectMacros([box('$\\newcommand{\\R}{\\mathbb{R}}\\newcommand{\\Rn}{\\R^n}\\newcommand{\\C}{\\mathbb{C}}$')])));
});

test('macros: the boxes a part of the board must carry to look the same elsewhere', () => {
  const R = { kind: 'text', id: 'r', z: 1, text: '$\\newcommand{\\R}{\\mathbb{R}}$' };
  const Rn = { kind: 'text', id: 'n', z: 2, text: 'and $\\newcommand{\\Rn}{\\R^n}$ more' };
  const old = { kind: 'text', id: 'o', z: 0, text: '$\\newcommand{\\C}{\\mathbf{C}}$' };
  const C = { kind: 'text', id: 'c', z: 3, text: '$\\renewcommand{\\C}{\\mathbb{C}}$' };
  const unused = { kind: 'text', id: 'u', z: 4, text: '$\\newcommand{\\Q}{\\mathbb{Q}}$' };
  const use = { kind: 'text', id: 'x', z: 5, text: '$x \\in \\Rn, z \\in \\C$' };
  const stroke = { kind: 'stroke', id: 's', z: 6 };
  const all = [use, unused, C, old, Rn, R, stroke];
  assert.deepEqual(definingBoxes([use, stroke], all).map((it) => it.id), ['r', 'n', 'c'], 'through other macros, the winning ones, bottom to top');
  assert.deepEqual(definingBoxes([use, R], all).map((it) => it.id), ['n', 'c'], 'not those already carried');
  assert.deepEqual(definingBoxes([stroke, unused], all), []);
  const carried = [...definingBoxes([use], all), use];
  assert.ok(sameLook([use], collectMacros(all), collectMacros(carried)), 'carried, it looks the same');
  assert.ok(!sameLook([use], collectMacros(all), collectMacros([use])), 'alone, it does not');
});
