import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versionLabel, BUILD, REPO_URL, deployedCommit, newerBuild, UPDATE_EVERY_MS, UPDATE_GAP_MS } from '../src/version.js';

test('a deployed build is labelled with its short commit and date, linking to the commit', () => {
  const commit = '1d34170aa0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5';
  assert.deepEqual(versionLabel({ commit, date: '2026-12-03' }), { text: 'version 1d34170 · 2026-12-03', href: `${REPO_URL}/commit/${commit}` });
  assert.equal(versionLabel({ commit }).text, 'version 1d34170');
});

test('without a build (running from a checkout), or a strange one, it says so', () => {
  assert.equal(BUILD, null);
  assert.equal(versionLabel().text, 'development version');
  assert.equal(versionLabel({ commit: '<b>x</b>', date: '2026-12-03' }).href, REPO_URL);
});

test('the Pages workflow writes the build into the line it replaces', () => {
  const wf = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const src = readFileSync(new URL('../src/version.js', import.meta.url), 'utf8');
  assert.ok(src.includes('export const BUILD = null;'));
  assert.ok(wf.includes('export const BUILD = null;'), 'pages.yml must replace that line');
});

test('a newer version is one the site serves now under another commit', () => {
  const a = '1d34170'.padEnd(40, 'a'), b = '9446f2c'.padEnd(40, 'b');
  const served = (c) => `// Which commit…\nexport const BUILD = { commit: '${c}', date: '2026-12-19' };\n`;
  assert.equal(deployedCommit(served(b)), b);
  assert.equal(newerBuild(served(b), { commit: a, date: '2026-12-10' }), b);
  assert.equal(newerBuild(served(a), { commit: a }), null, 'the same one');
  assert.equal(newerBuild(served(b), null), null, 'a development page is never told');
  assert.equal(newerBuild('export const BUILD = null;\n', { commit: a }), null, 'a development site neither');
  for (const junk of ['', '<html>offline</html>', null, undefined, "export const BUILD = { commit: 'x\\'); evil' };"]) assert.equal(newerBuild(junk, { commit: a }), null);
  assert.ok(UPDATE_GAP_MS < UPDATE_EVERY_MS);
});
