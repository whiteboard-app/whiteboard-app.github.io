import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHub, isConflict, isSafePath, bytesToBase64, slimCommit } from '../src/github.js';

/** A fake fetch: answers by "METHOD path" from `routes`, records the calls. */
function fake(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}${u.search}`;
    calls.push({ key, init, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes[key];
    if (!r) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    const [status, data, headers] = typeof r === 'function' ? r(init) : r;
    return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
  };
  return { fetchImpl, calls };
}

const b64 = (s) => bytesToBase64(new TextEncoder().encode(s));

test('a file is read as text, with its sha; a missing one is null', async () => {
  const { fetchImpl, calls } = fake({
    'GET /repos/o/r/contents/boards/a%20b.svg?ref=main': [200, { type: 'file', sha: 'f'.repeat(40), size: 9, encoding: 'base64', content: b64('<svg>č</svg>') }],
  });
  const gh = new GitHub('tok', fetchImpl);
  assert.deepEqual(await gh.getFile('o', 'r', 'boards/a b.svg', 'main'), { text: '<svg>č</svg>', sha: 'f'.repeat(40) });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(await gh.getFile('o', 'r', 'nothing.svg', 'main'), null);
});

test('a file over 1 MB comes from the blob API', async () => {
  const sha = 'a'.repeat(40);
  const { fetchImpl } = fake({
    'GET /repos/o/r/contents/big.svg?ref=main': [200, { type: 'file', sha, size: 2e6, encoding: 'none', content: '' }],
    [`GET /repos/o/r/git/blobs/${sha}`]: [200, { content: b64('big') }],
  });
  assert.equal((await new GitHub('t', fetchImpl).getFile('o', 'r', 'big.svg', 'main')).text, 'big');
});

test('a write sends the old sha; a changed file is a conflict', async () => {
  const { fetchImpl, calls } = fake({
    'PUT /repos/o/r/contents/b.svg': (init) => (JSON.parse(init.body).sha === 'old'
      ? [409, { message: 'b.svg does not match 1234' }]
      : [200, { content: { sha: 'new' }, commit: { sha: 'c', html_url: 'https://github.com/o/r/commit/c' } }]),
  });
  const gh = new GitHub('t', fetchImpl);
  const r = await gh.putFile('o', 'r', 'b.svg', { text: 'x', message: 'm', branch: 'main', sha: 'current' });
  assert.equal(r.sha, 'new');
  assert.deepEqual(calls[0].body, { message: 'm', content: b64('x'), branch: 'main', sha: 'current' });
  const e = await gh.putFile('o', 'r', 'b.svg', { text: 'x', message: 'm', branch: 'main', sha: 'old' }).catch((x) => x);
  assert.ok(isConflict(e));
});

test('names that could leave the repository are refused before any request', async () => {
  const { fetchImpl, calls } = fake({});
  const gh = new GitHub('t', fetchImpl);
  for (const [owner, name, path] of [['o', 'r', '../x.svg'], ['o', 'r', 'a/%2e%2e/b'], ['o/x', 'r', 'a'], ['o', '..', 'a'], ['o', 'r', 'a\\b']]) {
    await assert.rejects(gh.getFile(owner, name, path, 'main'));
  }
  assert.equal(calls.length, 0);
  assert.ok(isSafePath('boards/my board.svg'));
  assert.ok(isSafePath('boards/\u{1F600}.svg'));
  // half an emoji, which encodeURIComponent throws on
  assert.equal(isSafePath('boards/a\uD83D.svg'), false);
  assert.equal(isSafePath('boards/\uDE00a.svg'), false);
  await assert.rejects(gh.getFile('o', 'r', 'a\uD83D/b.svg', 'main'), (e) => e.status === 400);
});

test('the .svg files of a branch', async () => {
  const { fetchImpl } = fake({
    'GET /repos/o/r/git/trees/main?recursive=1': [200, { truncated: false, tree: [
      { type: 'blob', path: 'README.md', sha: '1', size: 3 },
      { type: 'tree', path: 'boards', sha: '2' },
      { type: 'blob', path: 'boards/a.svg', sha: '3', size: 30 },
      { type: 'blob', path: 'b.SVG', sha: '4', size: 40 },
    ] }],
  });
  const r = await new GitHub('t', fetchImpl).svgFiles('o', 'r', 'main');
  assert.deepEqual(r.files.map((f) => f.path), ['boards/a.svg', 'b.SVG']);
});

const commit = (sha, extra = {}) => ({
  sha,
  html_url: `https://github.com/o/r/commit/${sha}`,
  author: { login: 'ann' },
  commit: { author: { name: 'Ann A.', date: '2026-12-01T10:00:00Z' }, message: 'Add the board\n\nwith details' },
  ...extra,
});

test('the commits that changed a file, a page at a time, newest first', async () => {
  const s1 = '1'.repeat(40), s2 = '2'.repeat(40), s3 = '3'.repeat(40);
  const { fetchImpl, calls } = fake({
    'GET /repos/o/r/commits?path=boards/a%20b.svg&sha=feature%2Fx&per_page=2&page=1': [200, [commit(s1), commit(s2, { author: null })],
      { link: '<https://api.github.com/repositories/1/commits?page=2>; rel="next"' }],
    'GET /repos/o/r/commits?path=boards/a%20b.svg&sha=feature%2Fx&per_page=2&page=2': [200, [commit(s3), { sha: 'nope' }]],
  });
  const gh = new GitHub('t', fetchImpl);
  const first = await gh.commits('o', 'r', 'boards/a b.svg', 'feature/x', 1, 2);
  assert.equal(first.more, true);
  assert.deepEqual(first.commits.map((c) => c.sha), [s1, s2]);
  assert.deepEqual(first.commits[0], { sha: s1, date: '2026-12-01T10:00:00Z', author: 'ann', message: 'Add the board\n\nwith details', url: `https://github.com/o/r/commit/${s1}` });
  assert.equal(first.commits[1].author, 'Ann A.', 'no GitHub account: the name in the commit');
  const second = await gh.commits('o', 'r', 'boards/a b.svg', 'feature/x', 2, 2);
  assert.equal(second.more, false);
  assert.deepEqual(second.commits.map((c) => c.sha), [s3], 'a commit without a proper sha is left out');
  assert.equal(calls.length, 2);
});

test('a commit from the API is taken only as plain strings', () => {
  assert.equal(slimCommit({ sha: '../x' }), null);
  assert.equal(slimCommit(null), null);
  const c = slimCommit({ sha: 'a'.repeat(40), html_url: 'javascript:alert(1)', author: { login: 7 }, commit: { message: { evil: 1 }, author: { name: '<b>x</b>', date: 5 } } });
  assert.deepEqual(c, { sha: 'a'.repeat(40), date: '', author: '<b>x</b>', message: '', url: '' });
});

test('a version of the file is read at its commit; a deleted one is null; a bad sha is refused', async () => {
  const sha = 'c'.repeat(40);
  const { fetchImpl, calls } = fake({
    [`GET /repos/o/r/contents/a.svg?ref=${sha}`]: [200, { type: 'file', sha: 'f'.repeat(40), size: 6, encoding: 'base64', content: b64('<svg/>') }],
  });
  const gh = new GitHub('t', fetchImpl);
  assert.equal((await gh.fileAt('o', 'r', 'a.svg', sha)).text, '<svg/>');
  assert.equal(await gh.fileAt('o', 'r', 'a.svg', 'd'.repeat(40)), null);
  const n = calls.length;
  for (const bad of ['main', '../../user', 'C'.repeat(40), 'c'.repeat(39)]) await assert.rejects(gh.fileAt('o', 'r', 'a.svg', bad));
  await assert.rejects(gh.commits('o', 'r', '../x.svg', 'main'));
  await assert.rejects(gh.commits('o', 'r', 'a.svg', 'a/../../b'));
  assert.equal(calls.length, n, 'refused before any request');
});
