import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSecrets, linkKey, passwordKey, passwordCheck, signingKey, verifyingKey, encrypt, decrypt, sign, verify, b64u, unb64u, exportKey } from '../src/crypto.js';
import { parseHash, shareHash } from '../src/nav.js';
import { Replica, cmp, checkItem, AHEAD } from '../src/sync.js';
import { Session } from '../src/session.js';
import { Board, makeStroke, makeText, makeItem, plain, MAX_Z } from '../src/board.js';
import { Editor } from '../src/editor.js';

const stroke = (x, z = 1) => makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: [x, 0, 0.5, x + 10, 0, 0.5], z });

// ---- crypto ------------------------------------------------------------------------

test('base64url', () => {
  const b = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(unb64u(b64u(b)), b);
  assert.doesNotMatch(b64u(b), /[+/=]/);
  assert.throws(() => unb64u('a+b'));
});

test('encrypt, decrypt; a wrong key or a changed byte fails', async () => {
  const s = await newSecrets();
  const key = await linkKey(s.key);
  const ct = await encrypt(key, new TextEncoder().encode('hello'));
  assert.equal(new TextDecoder().decode(await decrypt(key, ct)), 'hello');
  const other = await linkKey((await newSecrets()).key);
  await assert.rejects(decrypt(other, ct));
  ct[20] ^= 1;
  await assert.rejects(decrypt(key, ct));
  await assert.rejects(linkKey(b64u(new Uint8Array(16))));
});

test('a password gives the same key for the same board, another for another', async () => {
  const a = await exportKey(await passwordKey('sesame', 'room1', 1000));
  assert.equal(await exportKey(await passwordKey('sesame', 'room1', 1000)), a);
  assert.notEqual(await exportKey(await passwordKey('sesame', 'room2', 1000)), a);
  assert.notEqual(await exportKey(await passwordKey('sesam', 'room1', 1000)), a);
});

test('signatures: the board\'s key signs, its public key checks', async () => {
  const s = await newSecrets();
  const data = new TextEncoder().encode('ops');
  const sig = await sign(await signingKey(s.d, s.pub), data);
  const v = await verifyingKey(s.pub);
  assert.ok(await verify(v, sig, data));
  assert.ok(!(await verify(v, sig, new TextEncoder().encode('opz'))));
  const other = await newSecrets();
  assert.ok(!(await verify(await verifyingKey(other.pub), sig, data)));
});

// ---- links ---------------------------------------------------------------------------

test('share links carry what they should, and only that', async () => {
  const s = await newSecrets();
  const edit = parseHash(shareHash('room1', s, true));
  assert.deepEqual(edit, { id: 'room1', share: { pub: s.pub, password: false, key: s.key, edit: s.d } });
  const view = parseHash(shareHash('room1', s, false));
  assert.equal(view.share.edit, undefined);
  assert.equal(view.share.key, s.key);
  const check = await passwordCheck(await exportKey(await passwordKey('sesame', 'room1', 1000)));
  const pw = parseHash(shareHash('room1', { ...s, password: true, check }, true));
  assert.equal(pw.share.key, undefined);
  assert.equal(pw.share.password, true);
  assert.equal(pw.share.check, check);
  assert.equal(await passwordCheck(await exportKey(await passwordKey('sesame', 'room1', 1000))), check, 'the same password passes');
  assert.notEqual(await passwordCheck(await exportKey(await passwordKey('sesam', 'room1', 1000))), check, 'another does not');
  assert.ok(!shareHash('room1', { ...s, password: true }, true).includes(s.key), 'a password board\'s link has no key');
  assert.deepEqual(parseHash('#board=abc'), { id: 'abc', share: null });
  assert.deepEqual(parseHash('#board=abc&pub=x.y&key=k'), { id: 'abc', share: null }, 'malformed secrets are no share');
  assert.equal(parseHash('#nothing'), null);
});

// ---- merging -------------------------------------------------------------------------

test('versions: the later wins, the peer breaks ties', () => {
  assert.ok(cmp([2, 'a'], [1, 'z']) > 0);
  assert.ok(cmp([1, 'b'], [1, 'a']) > 0);
  assert.equal(cmp([1, 'a'], [1, 'a']), 0);
});

test('two replicas converge whatever the order changes arrive in', () => {
  const a = new Replica('a'), b = new Replica('b');
  const s = stroke(0);
  const add = a.local({ removed: [], added: [s] });
  const moved = makeStroke({ ...s, pts: [5, 5, 0.5, 15, 5, 0.5] });
  const move = a.local({ removed: [s], added: [moved] });
  const del = b.remote([...move, ...add]); // the move arrives first
  assert.deepEqual(del.added.map((i) => i.pts[0]), [5], 'the older add loses to the move');
  const later = b.local({ removed: [moved], added: [] });
  const r = a.remote(later);
  assert.deepEqual(r.removed, [s.id]);
  assert.deepEqual(a.remote(add).added, [], 'an old add cannot bring back what was deleted later');
  assert.ok(a.tombs.has(s.id) && b.tombs.has(s.id));
});

test('concurrent edits of one item: everyone keeps the same one', () => {
  const a = new Replica('a'), b = new Replica('b');
  const t = makeText({ x: 0, y: 0, text: 'x', size: 20, color: '#000000', w: 5, h: 5, z: 1 });
  const base = a.local({ removed: [], added: [t] });
  b.remote(base);
  const ea = a.local({ removed: [t], added: [makeText({ ...t, text: 'from a' })] });
  const eb = b.local({ removed: [t], added: [makeText({ ...t, text: 'from b' })] });
  const ra = a.remote(eb), rb = b.remote(ea);
  // same counter: peer 'b' > 'a', so b's edit wins on both sides
  assert.equal(ra.added[0]?.text, 'from b');
  assert.equal(rb.added.length, 0);
});

test('entries from elsewhere are checked like a file', () => {
  const r = new Replica('a');
  const ok = { id: 'abc', v: [1, 'b'], item: { ...plain(stroke(0)), id: 'abc' } };
  const bad = [
    null, { id: 'ABC!', v: [1, 'b'], item: null }, { id: 'abc', v: [1], item: null }, { id: 'abc', v: [-1, 'b'], item: null },
    { id: 'abc', v: [1, 'b'], item: { ...ok.item, color: 'javascript:' } }, { id: 'abc', v: [1, 'b'], item: { ...ok.item, z: 'top' } },
  ];
  assert.deepEqual(r.remote(bad), { removed: [], added: [] });
  assert.deepEqual(r.remote('nonsense'), { removed: [], added: [] });
  assert.equal(r.remote([ok]).added[0].id, 'abc');
  assert.equal(checkItem({ kind: 'text', x: 0, y: 0, text: 'a', size: 2, color: '#000000', w: 1, h: 1, z: 3 }, 'q').id, 'q');
});

test('the clock goes on from what was seen, so new changes win over old ones', () => {
  const r = new Replica('a', { versions: new Map([['x', [41, 'b']]]) });
  assert.deepEqual(r.tick(), [42, 'a']);
  r.remote([{ id: 'y', v: [100, 'c'], item: null }]);
  assert.deepEqual(r.tick(), [101, 'a']);
});

// ---- sessions over a relay made of arrays -------------------------------------------------

/** A relay: what one sends, the others get (asynchronously, like a network). */
function relay() {
  const ends = new Set();
  return {
    join() {
      const end = {
        onmessage: null,
        send(bytes) { for (const o of ends) if (o !== end && !o.cut) queueMicrotask(() => o.onmessage?.(bytes.slice())); },
      };
      ends.add(end);
      return end;
    },
  };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 1)); };

/** A browser: a board, its replica, its session. */
function browser(name, net, keys, items = []) {
  const board = new Board(items);
  const replica = new Replica(name);
  const assets = new Map();
  const seen = [];
  const session = new Session({
    peer: name, name, transport: net.join(), ...keys,
    snapshot: () => replica.snapshot(board.all()),
    apply: (entries) => { const { removed, added } = replica.remote(entries); board.applyRemote(removed, added); },
    getAsset: async (id) => assets.get(id) ?? null,
    putAsset: async (id, type, bytes) => { assets.set(id, { type, bytes }); },
    onAwareness: (peer, aw) => seen.push([peer, aw]),
  });
  board.onChange((c) => { if (!c.remote) session.changed(replica.local(c)); });
  return { board, replica, session, assets, seen };
}

async function keysFor(s, { edit = true, password = null } = {}) {
  return {
    key: password ? await passwordKey(password, 'room', 1000) : await linkKey(s.key),
    signer: edit ? await signingKey(s.d, s.pub) : null,
    verifier: await verifyingKey(s.pub),
  };
}

test('two browsers: what one has the other gets on joining; then every change, both ways', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const b = browser('b', net, await keysFor(s), [stroke(100)]);
  await b.session.start();
  await settle();
  assert.equal(a.board.size, 2);
  assert.equal(b.board.size, 2);
  a.board.commit([], [stroke(200)]);
  await settle();
  assert.equal(b.board.size, 3);
  const victim = b.board.all()[0];
  b.board.commit([victim], []);
  await settle();
  assert.ok(!a.board.has(victim.id));
  assert.ok(!a.board.canUndo || a.board.undoStack.length === 1, 'remote changes are not in the history');
  assert.deepEqual(a.session.peers.get('b')?.name, 'b');
});

test('a view link sees everything and changes nothing; awareness still goes both ways', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const v = browser('v', net, await keysFor(s, { edit: false }));
  assert.equal(v.session.canWrite, false);
  await v.session.start();
  await settle();
  assert.equal(v.board.size, 1, 'the viewer got the board');
  // a viewer that tries anyway (its board is not read-only here): its changes are ignored
  v.board.commit([], [stroke(500)]);
  await settle();
  assert.equal(a.board.size, 1);
  await v.session.aware({ cursor: [1, 2] });
  await settle();
  assert.deepEqual(a.seen.at(-1), ['v', { cursor: [1, 2] }]);
  // who may only look is known by their unsigned hello (people.js shows it)
  assert.equal(a.session.peers.get('v').view, true);
  assert.equal(v.session.peers.get('a').view, false);
});

test('a wrong key reads nothing and says so; a forged signature is ignored', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const troubles = [];
  const wrong = browser('w', net, { ...(await keysFor(s)), key: await linkKey((await newSecrets()).key) });
  wrong.session.o.onTrouble = (t) => troubles.push(t);
  // someone with the encryption key but a signing key of their own
  const forger = await newSecrets();
  const f = browser('f', net, { ...(await keysFor(s)), signer: await signingKey(forger.d, forger.pub) });
  await wrong.session.start();
  await f.session.start();
  await settle();
  assert.equal(wrong.board.size, 0);
  assert.deepEqual(troubles, ['unreadable'], 'said once, as soon as the answer to its hello cannot be read');
  f.board.commit([], [stroke(900)]);
  await settle();
  assert.equal(a.board.size, 1, 'unsigned (or wrongly signed) changes are not taken');
  assert.equal(f.board.size, 2, 'the forger still reads the board (it has the key), and has its own stroke');
});

test('a password board: the same password joins', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s, { password: 'open sesame' }), [stroke(0)]);
  await a.session.start();
  const b = browser('b', net, await keysFor(s, { password: 'open sesame' }));
  await b.session.start();
  await settle();
  assert.equal(b.board.size, 1);
});

test('large messages travel in pieces', async () => {
  const s = await newSecrets();
  const net = relay();
  const big = [];
  for (let k = 0; k < 400; k++) {
    const pts = [];
    for (let i = 0; i < 300; i++) pts.push(k + i * 0.37, i * 1.13, 0.5);
    big.push(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts, z: k + 1 }));
  }
  const a = browser('a', net, await keysFor(s), big);
  await a.session.start();
  const b = browser('b', net, await keysFor(s));
  await b.session.start();
  await settle();
  await new Promise((r) => setTimeout(r, 200));
  await settle();
  assert.equal(b.board.size, 400);
});

test('pictures: asked for, sent, checked against their hash', async () => {
  const { sha256 } = await import('../src/crypto.js');
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s));
  const b = browser('b', net, await keysFor(s));
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const id = await sha256(bytes);
  a.assets.set(id, { type: 'image/png', bytes });
  await a.session.start();
  await b.session.start();
  await b.session.want([id]);
  await settle();
  assert.deepEqual(b.assets.get(id)?.bytes, bytes);
  // a picture that does not match its name is refused
  const fake = 'f'.repeat(64);
  a.assets.set(fake, { type: 'image/png', bytes });
  await b.session.want([fake]);
  await settle();
  assert.ok(!b.assets.has(fake));
});

test('a peer that says bye, or goes quiet, is gone', async () => {
  const s = await newSecrets();
  const net = relay();
  let t = 0;
  const a = browser('a', net, await keysFor(s));
  a.session.o.now = () => t;
  const b = browser('b', net, await keysFor(s));
  const c = browser('c', net, await keysFor(s));
  await a.session.start(); await b.session.start(); await c.session.start();
  await settle();
  assert.equal(a.session.peers.size, 2);
  await b.session.close();
  await settle();
  assert.deepEqual([...a.session.peers.keys()], ['c']);
  t = 60000;
  a.session.tick();
  assert.equal(a.session.peers.size, 0);
});

test('without keys (tabs of one unshared board) everything is taken as it is', async () => {
  const net = relay();
  const a = browser('a', net, {}, [stroke(0)]);
  const b = browser('b', net, {});
  await a.session.start(); await b.session.start();
  await settle();
  assert.equal(b.board.size, 1);
});

test('the board\'s name travels, the later one wins', async () => {
  const s = await newSecrets();
  const net = relay();
  const titles = { a: ['Algebra', [5, 'a']], b: ['Untitled', [1, 'b']] };
  const mk = async (n) => {
    const x = browser(n, net, await keysFor(s));
    x.session.o.title = () => titles[n];
    x.session.o.onTitle = (t) => { const { cmp } = { cmp: (p, q) => p[0] - q[0] || (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0) }; if (cmp(t[1], titles[n][1]) > 0) titles[n] = t; };
    return x;
  };
  const a = await mk('a'), b = await mk('b');
  await a.session.start(); await b.session.start();
  await settle();
  assert.equal(titles.b[0], 'Algebra');
  titles.b = ['Linear algebra', [9, 'b']];
  await b.session.renamed();
  await settle();
  assert.equal(titles.a[0], 'Linear algebra');
});

// ---- review fixes ----------------------------------------------------------------------

test('a session that is closing takes nothing more: no frame reaches the board opened next', async () => {
  const s = await newSecrets();
  const frames = [];
  const a = new Session({ peer: 'a', name: 'a', transport: { send: (b) => frames.push(b), onmessage: null }, ...(await keysFor(s)), snapshot: () => [], apply() {} });
  await a.changed(new Replica('a').local({ removed: [], added: [stroke(0)] }));
  const t = { send() {}, onmessage: null };
  const applied = [];
  const b = new Session({ peer: 'b', name: 'b', transport: t, ...(await keysFor(s)), snapshot: () => [], apply: (e) => applied.push(e) });
  const deliver = t.onmessage;
  deliver(frames[0]); // being checked and read when the board is switched
  const closing = b.close();
  deliver(frames[0]); // and one more, still on its way
  await closing; await b.in;
  assert.deepEqual(applied, []);
  assert.equal(t.onmessage, null);
});

test('frames that are not ciphertext (noise, a tab not shared yet) do not say the key is wrong', async () => {
  const s = await newSecrets();
  const t = { send() {}, onmessage: null };
  const troubles = [];
  const me = new Session({ peer: 'me', name: 'me', transport: t, ...(await keysFor(s)), snapshot: () => [], apply() {}, onTrouble: (w) => troubles.push(w) });
  t.onmessage(new Uint8Array(18).fill(7));
  t.onmessage(new Uint8Array([0, ...new TextEncoder().encode(JSON.stringify({ t: 'aw', from: 'tabB', aw: { c: [1, 2] } }))]));
  await me.in;
  assert.deepEqual(troubles, []);
  // a message under another key does
  const other = await newSecrets();
  t.onmessage(new Uint8Array([0, ...(await encrypt(await linkKey(other.key), new TextEncoder().encode('{"t":"aw"}')))]));
  await me.in;
  assert.deepEqual(troubles, ['unreadable']);
});

test('changes stamped while there is no session win over the old copies once connected', () => {
  const st = stroke(0);
  const a = new Replica('a'), b = new Replica('b');
  b.remote(a.local({ removed: [], added: [st] }));
  // b moves the stroke while locked (no session): stamped all the same
  const moved = makeStroke({ ...plain(st), pts: [100, 0, 0.5, 110, 0, 0.5] });
  b.local({ removed: [st], added: [moved] });
  assert.equal(a.remote(b.snapshot([moved])).added.length, 1);
  assert.equal(b.remote(a.snapshot([moved])).added.length, 0);
});

test('a picture that did not come is asked for again: later, on reconnecting, when a new peer comes', async () => {
  const sent = [];
  let now = 0;
  const t = { send: (f) => sent.push(JSON.parse(new TextDecoder().decode(f.subarray(1)))), onmessage: null };
  const s = new Session({ peer: 'a', name: 'A', transport: t, snapshot: () => [], apply() {}, now: () => now });
  const h = 'a'.repeat(64);
  await s.want([h]);
  await s.want([h]);
  assert.equal(sent.filter((m) => m.t === 'need').length, 1, 'not twice at once');
  await s.start();
  assert.equal(sent.filter((m) => m.t === 'need').length, 2, 'again after reconnecting');
  now = 3000; // (not asked again when it was asked a moment ago)
  t.onmessage(new TextEncoder().encode('\0' + JSON.stringify({ t: 'aw', from: 'b', aw: null })));
  await s.in; await s.out;
  assert.equal(sent.filter((m) => m.t === 'need').length, 3, 'again when someone new comes');
  now = 60000;
  s.peers.get('b').seen = now;
  s.tick(); await s.out;
  assert.equal(sent.filter((m) => m.t === 'need').length, 4, 'again after a while');
  assert.deepEqual(sent.at(-1).ids, [h]);
});

test('version stamps: none absurdly far ahead, so the clock cannot be used up; the title is checked too', async () => {
  const c = new Replica('c');
  assert.equal(c.remote([{ id: 'x1', v: [Number.MAX_SAFE_INTEGER, 'evil'], item: plain(stroke(0)) }]).added.length, 0);
  assert.equal(c.remote([{ id: 'x2', v: [2 ** 40, 'evil'], item: plain(stroke(0)) }]).added.length, 0);
  assert.equal(c.remote([{ id: 'x3', v: [1000, 'b'], item: plain(stroke(0)) }]).added.length, 1);
  assert.ok(Number.isSafeInteger(c.tick()[0]));
  assert.ok(!c.accepts([1e300, '']) && !c.accepts(['9e99', '']));
  // a stored stamp that is not one does not move the clock
  const r = new Replica('r', { versions: new Map([['y', [Number.MAX_SAFE_INTEGER, 'e']]]) });
  assert.deepEqual(r.tick(), [1, 'r']);
  // a title whose version is not a version is not taken
  const t = { send() {}, onmessage: null };
  const titles = [];
  new Session({ peer: 'me', name: 'me', transport: t, snapshot: () => [], apply() {}, onTitle: (x) => titles.push(x) });
  const send = (title) => t.onmessage(new TextEncoder().encode('\0' + JSON.stringify({ t: 'ops', from: 'b', entries: [], title })));
  send(['Evil', [1e300, '']]); send(['Evil', ['9e99', '']]); send(['Fine', [3, 'b']]);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(titles, [['Fine', [3, 'b']]]);
});

test('stamps from elsewhere take the clock at most AHEAD past what was known here, one after another or not', () => {
  // each entry AHEAD past the one before, in one batch and in many
  const r = new Replica('me');
  r.remote(Array.from({ length: 64 }, (_, k) => ({ id: 'z' + k, v: [(k + 1) * AHEAD, 'x'], item: null })));
  for (let k = 64; k < 128; k++) r.remote([{ id: 'z' + k, v: [(k + 1) * AHEAD, 'x'], item: null }]);
  r.take([AHEAD + 1, 'x']);
  assert.equal(r.clock, AHEAD, 'only the first came in');
  assert.equal(r.tombs.size, 1);
  assert.ok(r.accepts([AHEAD + 1, 'x']) === false && r.accepts([AHEAD, 'y']));
  // a change made here lets the others go one further
  assert.deepEqual(r.tick(), [AHEAD + 1, 'me']);
  assert.ok(r.accepts([AHEAD + 1, 'x']) && !r.accepts([AHEAD + 2, 'x']));
  // an honest peer far ahead (a long time offline) is taken; what is kept moves the ceiling on
  const s = new Replica('s', { tombs: new Map([['a', [5000, 'q']]]) });
  assert.equal(s.remote([{ id: 'b', v: [5000 + AHEAD, 'p'], item: null }]).removed.length, 1);
  const again = new Replica('s', { tombs: s.tombs });
  assert.ok(again.accepts([5000 + 2 * AHEAD, 'p']), 'opened again, from what was kept');
});

test('pieces: none longer than a piece, only a few frames at a time, and none kept for long', async () => {
  const t = { send() {}, onmessage: null };
  let now = 0;
  const s = new Session({ peer: 'p', name: 'a', transport: t, snapshot: () => [], apply() {}, now: () => now });
  const piece = (k, size, i = 0, n = 3) => { const f = new Uint8Array(13 + size); f[0] = 2; f[1] = k; f[10] = i; f[12] = n; return f; };
  t.onmessage(piece(1, 1 << 20)); // longer than a piece
  t.onmessage(piece(2, 100)); // not the last, and short
  await s.in;
  assert.equal(s.pieces.size, 0);
  t.onmessage(piece(3, 192 * 1024, 1)); // its first piece was not seen
  await s.in;
  assert.equal(s.pieces.size, 0);
  for (let k = 0; k < 20; k++) t.onmessage(piece(k, 192 * 1024));
  await s.in;
  assert.equal(s.pieces.size, 16);
  now = 10 * 60 * 1000;
  s.tick();
  assert.equal(s.pieces.size, 0);
});

test('pieces of many frames at once, interleaved: those that found room all come through', async () => {
  const big = [{ id: 'x', v: [1, 'p'], item: null, pad: 'y'.repeat(500000) }]; // 3 pieces
  const streams = [];
  for (let k = 0; k < 20; k++) {
    const out = [];
    const s = new Session({ peer: 'p' + k, name: 'p' + k, transport: { send: (f) => out.push(f), onmessage: null }, snapshot: () => big, apply() {} });
    await s.start();
    await s.out;
    streams.push(out);
  }
  assert.equal(streams[0].length, 3);
  let taken = 0;
  const t = { send() {}, onmessage: null };
  const r = new Session({ peer: 'me', name: 'me', transport: t, snapshot: () => [], apply: () => { taken++; } });
  for (let i = 0; i < 3; i++) for (const out of streams) t.onmessage(out[i]); // one piece of each in turn
  await r.in;
  assert.equal(taken, 16);
  assert.equal(r.pieces.size, 0);
  await r.close();
  // nine at a time all come through
  taken = 0;
  const r2 = new Session({ peer: 'me', name: 'me', transport: t, snapshot: () => [], apply: () => { taken++; } });
  for (let i = 0; i < 3; i++) for (const out of streams.slice(0, 9)) t.onmessage(out[i]);
  await r2.in;
  assert.equal(taken, 9);
  await r2.close();
});

test('hellos sent again and again, or under ever new names, get one answer at a time; a replayed one none', async () => {
  const s = await newSecrets();
  const rec = [];
  const v = new Session({ peer: 'v', name: 'v', transport: { send: (b) => rec.push(b), onmessage: null }, ...(await keysFor(s, { edit: false })), snapshot: () => [], apply() {} });
  for (let k = 0; k < 50; k++) { v.peer = `fake${k}`; await v.start(); }
  const states = [];
  const t = { send(b) { states.push(b); }, onmessage: null };
  const b = new Session({ peer: 'b', name: 'b', transport: t, ...(await keysFor(s)), snapshot: () => [{ id: 'q', v: [1, 'b'], item: null }], apply() {} });
  for (let i = 0; i < 100; i++) t.onmessage(rec[0]); // one replayed: read once
  await b.in; await b.out;
  assert.equal(states.length, 1);
  for (const f of rec.slice(1)) t.onmessage(f); // the others: one answer, a little later, to them all
  await b.in; await b.out;
  assert.equal(states.length, 1);
  await new Promise((r) => setTimeout(r, 2100));
  await b.out;
  assert.equal(states.length, 2);
  const to = JSON.parse(new TextDecoder().decode(await decrypt(await linkKey(s.key), states[1].subarray(65)))).to;
  assert.equal(to.length, 49);
  // each of them takes it
  const got = [];
  const w = new Session({ peer: 'fake7', name: 'w', transport: { send() {}, onmessage: null }, ...(await keysFor(s, { edit: false })), snapshot: () => [], apply: (e) => got.push(e) });
  w.o.transport.onmessage(states[1]);
  await w.in;
  assert.deepEqual(got, [[{ id: 'q', v: [1, 'b'], item: null }]]);
  // more than a room holds: everyone takes the answer
  rec.length = 0;
  for (let k = 50; k < 200; k++) { v.peer = `fake${k}`; await v.start(); }
  for (const f of rec) t.onmessage(f);
  await b.in;
  await new Promise((r) => setTimeout(r, 2100));
  await b.out;
  assert.equal(states.length, 3);
  assert.equal(JSON.parse(new TextDecoder().decode(await decrypt(await linkKey(s.key), states[2].subarray(65)))).to, '*');
  await b.close();
});

test('who may edit: a signed frame says so for good; an unsigned hello in their name cannot take it away', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s), [stroke(0)]);
  await a.session.start();
  const e = browser('e', net, await keysFor(s));
  await e.session.start();
  await settle();
  assert.equal(a.session.peers.get('e').view, false);
  // someone with the key but not the private part says hello as 'e', and answers as 'e'
  const key = await linkKey(s.key);
  const spoof = async (m) => a.session.o.transport.onmessage(new Uint8Array([0, ...(await encrypt(key, new TextEncoder().encode(JSON.stringify({ from: 'e', name: 'e', entries: [], ...m }))))]));
  await spoof({ t: 'hello' });
  await spoof({ t: 'state', to: 'a' });
  await spoof({ t: 'bye' });
  await spoof({ t: 'hello' });
  await a.session.in; await settle();
  assert.equal(a.session.peers.get('e').view, false, 'still an editor');
  // and one who was taken for a viewer (an unsigned hello came first) is an editor once it signs
  await spoof({ t: 'hello', from: 'f' });
  await a.session.in;
  assert.equal(a.session.peers.get('f').view, true);
  const f = browser('f', net, await keysFor(s));
  await f.session.start();
  await settle();
  assert.equal(a.session.peers.get('f').view, false);
});

test('a viewer gone quiet and heard of again is still a viewer; someone not known is not called one', async () => {
  const s = await newSecrets();
  const t = { send() {}, onmessage: null };
  let now = 0;
  const me = new Session({ peer: 'me', name: 'me', transport: t, ...(await keysFor(s)), snapshot: () => [], apply() {}, now: () => now });
  const key = await linkKey(s.key);
  const send = async (m) => { t.onmessage(new Uint8Array([0, ...(await encrypt(key, new TextEncoder().encode(JSON.stringify(m))))])); await me.in; };
  await send({ t: 'hello', from: 'v', name: 'Vic', entries: [] });
  assert.equal(me.peers.get('v').view, true);
  now = 31000;
  me.tick();
  assert.equal(me.peers.has('v'), false, 'pruned');
  await send({ t: 'aw', from: 'v', name: 'Vic', aw: { c: [1, 2] } });
  assert.equal(me.peers.get('v').view, true, 'a viewer still');
  await send({ t: 'aw', from: 'u', name: 'Una', aw: { c: [1, 2] } });
  assert.equal(me.peers.get('u').view, false, 'not known: no label');
  // a viewer's bye forgets it; what is remembered stays bounded
  await send({ t: 'bye', from: 'v' });
  assert.equal(me.known.has('v'), false);
  me.known.set('ed', 'edit');
  for (let i = 0; i < 1100; i++) await send({ t: 'hello', from: `x${i}`, name: 'x', entries: [] });
  assert.ok(me.known.size <= 1000);
  assert.equal(me.known.get('ed'), 'edit', 'viewers are forgotten first');
});

test('pieces from someone without the key cannot hold up the frames of others, nor much memory', async () => {
  const s = await newSecrets();
  let now = 0;
  const keys = await keysFor(s);
  const out = [];
  const a = new Session({ peer: 'a', name: 'a', transport: { send: (f) => out.push(f), onmessage: null }, ...keys, snapshot: () => [], apply() {}, now: () => now });
  const t = { send() {}, onmessage: null };
  const got = [];
  const b = new Session({ peer: 'b', name: 'b', transport: t, ...keys, snapshot: () => [], apply: (e) => got.push(...e), now: () => now });
  // first pieces of 16 frames "of 341 pieces" (the header is in the clear), each kept growing
  const PIECE = 192 * 1024;
  const junk = (k, i) => { const f = new Uint8Array(13 + PIECE); f[0] = 2; f[1] = k + 1; f[10] = i; f[11] = 341 >> 8; f[12] = 341 & 255; return f; };
  for (let k = 0; k < 16; k++) t.onmessage(junk(k, 0));
  now = 1000;
  for (let k = 0; k < 16; k++) t.onmessage(junk(k, 1));
  await b.in;
  assert.equal(b.pieces.size, 16);
  const entries = [];
  for (let i = 0; i < 3000; i++) entries.push({ id: `i${i}`, v: [i + 1, 'a'], item: plain(makeStroke({ tool: 'pen', color: '#000000', size: 2, pts: Array.from({ length: 60 }, (_, j) => j), z: i + 1 })) });
  await a.changed(entries);
  assert.ok(out.length > 1, 'in pieces');
  now = 2000;
  for (const f of out) t.onmessage(f);
  await b.in;
  assert.equal(got.length, 3000, 'the frame came through');
  // a frame that keeps growing but never completes goes STALE_MS after its first piece
  for (let i = 2; i < 6; i++) { now += 30000; t.onmessage(junk(0, i)); await b.in; b.tick(); }
  assert.ok(![...b.pieces.values()].some((p) => p.got > 2), 'dropped though it grew');
  // and what is kept in pieces stays bounded: 16 frames of 341 pieces would be about 1 GB
  b.pieces.clear(); b.buffered = 0;
  for (let k = 0; k < 3; k++) for (let i = 0; i < 340; i++) { t.onmessage(junk(k, i)); if (i % 50 === 0) await b.in; }
  await b.in;
  assert.ok(b.buffered <= 128 * 1024 * 1024, `${b.buffered} bytes kept`);
  assert.equal(b.buffered, [...b.pieces.values()].reduce((n, p) => n + p.bytes, 0));
});

test('a picture asked for again and again (or a `need` replayed) is sent once in a while', async () => {
  const { sha256 } = await import('../src/crypto.js');
  const s = await newSecrets();
  let now = 0;
  const pic = new Uint8Array(1000).map((_, i) => i * 7);
  const id = await sha256(pic);
  const sent = [];
  const t = { send: (f) => sent.push(f), onmessage: null };
  const a = new Session({ peer: 'a', name: 'a', transport: t, ...(await keysFor(s)), snapshot: () => [], apply() {}, now: () => now, getAsset: async (x) => (x === id ? { type: 'image/png', bytes: pic } : null) });
  const asks = [];
  const v = new Session({ peer: 'v', name: 'v', transport: { send: (f) => asks.push(f), onmessage: null }, ...(await keysFor(s, { edit: false })), snapshot: () => [], apply() {}, now: () => now });
  await v.want([id]);
  for (let k = 0; k < 20; k++) t.onmessage(asks[0]); // replayed
  await a.in; await a.out;
  assert.equal(sent.length, 1);
  now = 31000;
  await v.want([id]); // asked again, a fresh frame
  t.onmessage(asks.at(-1));
  await a.in; await a.out;
  assert.equal(sent.length, 2, 'once more, after a while');
  await v.want([id]);
  t.onmessage(asks.at(-1)); // asked again at once (by another name, say)
  await a.in; await a.out;
  assert.equal(sent.length, 2, 'not twice in a row');
});

test('a view link cannot speak for an editor: its name, its pointer, its bye', async () => {
  const s = await newSecrets();
  const net = relay();
  const a = browser('a', net, await keysFor(s));
  const b = browser('b', net, await keysFor(s));
  await a.session.start(); await b.session.start();
  await settle();
  const fake = new Session({ peer: 'a', name: 'Mallory', transport: net.join(), ...(await keysFor(s, { edit: false })), snapshot: () => [], apply() {} });
  await fake.setName('Mallory');
  await fake.aware({ v: { r: [0, 0, 10, 10], age: 0 } });
  await fake.close();
  await settle();
  assert.equal(b.session.peers.get('a')?.name, 'a');
  assert.ok(!b.seen.some(([p]) => p === 'a'), 'no pointer, no presenting, no bye in its name');
  // its own frames still come
  await a.session.aware({ c: [1, 2] });
  await settle();
  assert.deepEqual(b.seen.at(-1), ['a', { c: [1, 2] }]);
});

test('an item at the highest z a peer may send does not make what is drawn here unsendable', () => {
  const a = new Replica('aaaa'), b = new Replica('bbbb');
  const A = new Board();
  for (const z of [MAX_Z, -MAX_Z]) {
    const { removed, added } = a.remote([{ id: `edge${z > 0 ? 'hi' : 'lo'}`, v: [1, 'mmmm'], item: plain(stroke(0, z)) }]);
    A.applyRemote(removed, added);
  }
  assert.equal(A.items.size, 2);
  const mine = stroke(50, A.nextZ());
  A.commit([], [mine]);
  assert.ok(mine.z <= MAX_Z);
  assert.equal(b.remote(a.local({ removed: [], added: [mine] })).added.length, 1, 'the others take it');
  // to the front, and to the back, past those at the limit: still within it
  const ed = new Editor(A);
  for (const where of ['front', 'back', 'forward', 'backward']) {
    ed.setSelection([mine.id]);
    ed.restack(where);
    const now = A.get(mine.id);
    assert.ok(Math.abs(now.z) <= MAX_Z, where);
    assert.ok(checkItem(plain(now), now.id), where);
  }
  // a z past the limit is not taken from a peer
  assert.equal(checkItem(plain(makeItem({ ...plain(stroke(0)), z: MAX_Z + 1 })), 'x'), null);
});

test('a hello gets the board from the first editor in line, not from everyone; from the next when the first is gone', async () => {
  const s = await newSecrets();
  const net = relay();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const counted = (x) => { x.boards = 0; const f = x.session.o.snapshot; x.session.o.snapshot = () => { x.boards++; return f(); }; return x; };
  const a = counted(browser('a', net, await keysFor(s), [stroke(0), stroke(10), stroke(20)]));
  await a.session.start();
  const others = [];
  for (const id of ['b', 'c', 'd', 'e']) others.push(counted(browser(id, net, await keysFor(s))));
  await Promise.all(others.map((x) => x.session.start()));
  await settle();
  await wait(2100); // a answers the first at once, the others together a little later
  await settle();
  for (const x of others) assert.equal(x.board.size, 3, x.session.peer);
  for (const x of [a, ...others]) x.boards = 0;
  await wait(2000); // (a answered a moment ago: one more would wait for ANSWER_MS)
  // one more comes: everyone says who they are, but only a, here first, sends the board
  const late = browser('late', net, await keysFor(s));
  await late.session.start();
  await wait(3200); // and no one sends it again after it came
  await settle();
  assert.equal(late.board.size, 3);
  assert.equal(late.session.peers.size, 5);
  assert.deepEqual([a, ...others].map((x) => x.boards), [1, 0, 0, 0, 0]);
  // a goes without a word: the next in line sends the board, a little later
  a.session.o.transport.cut = true;
  a.session.o.transport.send = () => {};
  for (const x of others) x.boards = 0;
  const late2 = browser('late2', net, await keysFor(s));
  await late2.session.start();
  await settle();
  assert.equal(late2.board.size, 0);
  await wait(3200);
  await settle();
  assert.equal(late2.board.size, 3);
  assert.ok(others.reduce((n, x) => n + x.boards, 0) >= 1);
  for (const x of [late, late2, ...others]) await x.session.close();
});
