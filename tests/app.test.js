import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('the service worker keeps every module and stylesheet the page loads', () => {
  const sw = read('sw.js');
  for (const f of readdirSync(new URL('src/', root))) assert.ok(sw.includes(`'src/${f}'`), `sw.js SHELL is missing src/${f}`);
  for (const m of sw.matchAll(/'((?:src|icons)\/[^']+)'/g)) assert.ok(existsSync(new URL(m[1], root)), m[1]);
});

test('every module imported exists', () => {
  for (const f of readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js'))) {
    for (const m of read(`src/${f}`).matchAll(/from '(\.\/[^']+)'/g)) assert.ok(existsSync(new URL(`src/${m[1]}`, root)), `${f} imports ${m[1]}`);
  }
});

test('vendored pdf.js is as downloaded (vendor/pdfjs/SHA256SUMS), and only ui.js loads it', async () => {
  const { createHash } = await import('node:crypto');
  const dir = new URL('vendor/pdfjs/', root);
  const sums = read('vendor/pdfjs/SHA256SUMS').trim().split('\n').map((l) => l.split(/\s+\*?/));
  const listed = new Set(sums.map(([, f]) => f.replace(/^\.\//, '')));
  for (const [sum, f] of sums) assert.equal(createHash('sha256').update(readFileSync(new URL(f, dir))).digest('hex'), sum, f);
  const all = (d, pre = '') => readdirSync(new URL(pre, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(d, `${pre}${e.name}/`) : [pre + e.name]));
  for (const f of all(dir)) if (!['SHA256SUMS', 'README.md'].includes(f)) assert.ok(listed.has(f), `vendor/pdfjs/${f} is not in SHA256SUMS`);
  const { PDFJS_VERSION } = await import('../src/pdfin.js');
  assert.match(read('vendor/pdfjs/pdf.min.mjs'), new RegExp(`pdfjsVersion = ${PDFJS_VERSION.replaceAll('.', '\\.')}`));
  assert.ok(read('vendor/pdfjs/README.md').includes(`pdfjs-dist ${PDFJS_VERSION}`));
  for (const f of readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js'))) {
    const code = read(`src/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (f !== 'ui.js') assert.doesNotMatch(code, /['"`][^'"`]*vendor\//, `${f} loads from vendor/`);
  }
  assert.match(read('src/ui.js'), /await import\('\.\.\/vendor\/pdfjs\/pdf\.min\.mjs'\)/, 'loaded only when needed');
});

test('the manifest is valid and its icons exist', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(existsSync(new URL(i.src, root)), i.src);
});

test('Pages publishes everything the page refers to', () => {
  const wf = read('.github/workflows/pages.yml');
  for (const f of ['index.html', 'slides.html', 'manifest.webmanifest', 'sw.js', 'icons', 'src', 'vendor']) assert.match(wf, new RegExp(`cp -r .*\\b${f.replace('.', '\\.')}\\b`));
});

test('the Content Security Policy allows nothing inline and no other site than the relays and GitHub\'s API', async () => {
  const html = read('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dir['script-src'], ["'self'"]);
  assert.deepEqual(dir['style-src'], ["'self'"]);
  const { RELAY, DEV_RELAY, GITHUB_APP } = await import('../src/config.js');
  assert.deepEqual(dir['connect-src'], ["'self'", 'https://api.github.com', GITHUB_APP.relay, RELAY, DEV_RELAY, DEV_RELAY.replace('localhost', '127.0.0.1')]);
  assert.deepEqual(dir['object-src'], ["'none'"]);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script');
  assert.doesNotMatch(html, /<style\b/, 'no inline stylesheet');
  assert.doesNotMatch(html, /\sstyle="/, 'no style attributes');
  assert.doesNotMatch(html, /\son[a-z]+="/, 'no inline handlers');
});

test('slides.html has the slides\' own policy, and its script\'s: the player runs there, nothing else', async () => {
  const { playerCSP, playerHash } = await import('../src/slideshow.js');
  const html = read('slides.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const hash = await playerHash();
  assert.equal(csp, playerCSP(`'self' ${hash}`), 'playerCSP with this page\'s script: update the hash in slides.html when PLAYER changes');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline script of its own');
  assert.match(html, /<script type="module" src="src\/slidesview\.js"><\/script>/);
  const sw = read('sw.js');
  assert.ok(sw.includes("'slides.html'"), 'kept for offline');
});

test('every id ui.js looks up is in the page', () => {
  const html = read('index.html');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of read('src/ui.js').matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(m[1]), `#${m[1]} is not in index.html`);
});

test('only ui.js, render.js and textlayer.js touch the DOM; only store.js the storage', () => {
  for (const f of readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js'))) {
    const src = read(`src/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      // the script of an exported presentation is text here: it runs in that file, not in the app
      .replace(/export const PLAYER = String\.raw`[^`]*`;/, '');
    if (!['ui.js', 'render.js', 'textlayer.js', 'main.js', 'slidesview.js'].includes(f)) assert.doesNotMatch(src, /\b(document|window|navigator|location)\.|\bnew Path2D\b|\brequestAnimationFrame\(/, f);
    if (f !== 'store.js') assert.doesNotMatch(src, /\bindexedDB\b/, f);
  }
});

test('every module parses (the browser-only ones are not imported by any test)', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const f of readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', new URL(`src/${f}`, root).pathname], { stdio: 'pipe' });
  }
});

test('presenting hides the panels, but not the colour wheel of the pens it keeps', () => {
  const css = read('src/app.css');
  const rule = css.slice(css.indexOf('body.slideshow .topleft'));
  const hidden = rule.slice(0, rule.indexOf('{'));
  assert.ok(hidden.includes('.panel'), 'the panels are hidden');
  for (const sel of hidden.split(',').map((s) => s.trim())) assert.ok(!/\.panel$/.test(sel), `${sel} hides the colour panel too`);
  assert.ok(read('index.html').includes('class="float panel colorpanel"'));
});
