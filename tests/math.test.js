import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latex, parseRich, toXML, alphabet, tokenize } from '../src/math.js';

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
