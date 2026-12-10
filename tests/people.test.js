import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE, readColor, colorName, defaultColor, OwnColor, textOn, initials, readPresence, presenceFields, pickAvatars } from '../src/people.js';
import { contrast, LOOK } from '../src/surface.js';
import { Session } from '../src/session.js';

test('the palette: distinct colours, each readable on paper and on the blackboard', () => {
  assert.ok(PALETTE.length >= 8 && PALETTE.length <= 10);
  assert.equal(new Set(PALETTE.map((p) => p.id)).size, PALETTE.length);
  assert.equal(new Set(PALETTE.map((p) => p.color)).size, PALETTE.length);
  for (const p of PALETTE) {
    assert.match(p.color, /^#[0-9a-f]{6}$/);
    assert.ok(contrast(p.color, LOOK.paper.fill) >= 2.5, `${p.id} on paper`);
    assert.ok(contrast(p.color, LOOK.blackboard.fill) >= 2.5, `${p.id} on the blackboard`);
    // its initials (and a pointer's name) read on it
    assert.ok(contrast(p.color, textOn(p.color)) >= 3, `${p.id}: text on it (bold, as large text)`);
  }
  // no two alike: apart by at least 50 in RGB
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  for (const a of PALETTE) for (const b of PALETTE) {
    if (a === b) continue;
    const d = Math.hypot(...rgb(a.color).map((v, i) => v - rgb(b.color)[i]));
    assert.ok(d >= 50, `${a.id} and ${b.id} too alike`);
  }
});

test('a colour received is taken only as a palette id or #rrggbb', () => {
  assert.equal(readColor('blue'), PALETTE.find((p) => p.id === 'blue').color);
  assert.equal(readColor('#A1B2C3'), '#a1b2c3');
  for (const bad of [
    null, undefined, 7, {}, ['#ffffff'], '', 'Blue', 'navy', '#fff', '#ffffffff', '#gggggg', ' #ffffff', '#ffffff ',
    'red; background: url(x)', '#ffffff;}', 'url(javascript:1)', 'var(--x)', 'hsl(0 0% 0%)', '__proto__', 'constructor', 'toString',
  ]) assert.equal(readColor(bad), null, JSON.stringify(bad));
  assert.equal(colorName(PALETTE[3].color), PALETTE[3].id);
  assert.equal(colorName('#123456'), null);
});

test('default colours: from the peer id, passing over those taken; one\'s own settles', () => {
  const c = defaultColor('peer-x');
  assert.ok(PALETTE.some((p) => p.color === c));
  assert.equal(defaultColor('peer-x'), c, 'the same everywhere');
  assert.notEqual(defaultColor('peer-x', [c]), c);
  assert.equal(defaultColor('peer-x', PALETTE.map((p) => p.color)), c, 'all taken: its own anyway');
  // chosen wins; else a default, picked once
  assert.equal(new OwnColor('m').get('pink', [], 0), readColor('pink'));
  assert.equal(new OwnColor('m').get('bogus;', [], 0), defaultColor('m'));
});

test('one\'s own colour stays: only someone just come gives way, and only a few times', () => {
  const mine = defaultColor('m');
  const other = PALETTE.find((p) => p.color !== mine).color;
  // picked not to be anyone's here
  assert.notEqual(new OwnColor('m').get(null, [['z', { color: mine, fresh: false }]], 0), mine);
  // here first: someone who comes later with the same colour does not move it, whatever their id
  const o = new OwnColor('m');
  assert.equal(o.get(null, [], 0), mine);
  o.hello(0);
  assert.equal(o.get(null, [['a', { color: mine, fresh: true }]], 5000), mine, 'after a while');
  const o2 = new OwnColor('m');
  o2.get(null, [], 0); o2.hello(0);
  assert.equal(o2.get(null, [['b', { color: other, fresh: true }]], 2500), mine);
  assert.equal(o2.get(null, [['b', { color: other, fresh: true }], ['a', { color: mine, fresh: true }]], 2600), mine, 'came 2.6 s later: not at the same moment');
  // just come: gives way to those here before (their state came), whatever their id
  const n = new OwnColor('m');
  n.get(null, [], 0); n.hello(0);
  const got = n.get(null, [['z', { color: mine, fresh: false }]], 100);
  assert.notEqual(got, mine);
  assert.equal(n.get(null, [['z', { color: mine, fresh: false }]], 200), got, 'and stays');
  assert.equal(n.get(null, [], 200), got, 'never moves back: the other went');
  // came at the same moment: the greater id gives way, the smaller does not
  const lo = new OwnColor('a'), hi = new OwnColor('m');
  const c = defaultColor('m');
  lo.color = c; hi.get(null, [], 0); lo.hello(0); hi.hello(0);
  assert.equal(lo.get(null, [['m', { color: c, fresh: true }]], 50), c);
  assert.notEqual(hi.get(null, [['a', { color: c, fresh: true }]], 50), c);
  // a peer that keeps changing colour moves it a few times at most, and only just after coming
  const v = new OwnColor('m');
  v.get(null, [], 0); v.hello(0);
  let moves = 0, last = v.color;
  for (let i = 0; i < 50; i++) {
    const now = v.get(null, [['z', { color: last, fresh: false }]], i * 10);
    if (now !== last) moves++;
    last = now;
  }
  assert.ok(moves <= 3, `${moves} moves`);
  // "auto" again: a colour no one here has
  v.reset();
  assert.notEqual(v.get(null, [['z', { color: last, fresh: false }]], 9000), last);
});

test('settling colours: someone coming or going recolours no one already here', () => {
  const rid = (i) => `p${(i * 7919 % 10007).toString(36)}${i}`;
  let recoloured = 0;
  for (let t = 0; t < 200; t++) {
    const here = new Map(); // id -> {own, color, fresh}
    let clock = t * 100000;
    const join = (id) => {
      const own = new OwnColor(id);
      own.get(null, [], clock); own.hello(clock);
      const view = () => [...here].map(([k, p]) => [k, { color: p.color, fresh: false }]);
      here.set(id, { own, color: own.get(null, view(), clock + 10) });
    };
    for (let i = 0; i < 6; i++) { join(rid(t * 10 + i)); clock += 5000; }
    const before = new Map([...here].map(([k, p]) => [k, p.color]));
    // everyone hears the newcomer, as fresh, and some time later one leaves
    join(rid(t * 10 + 9));
    const last = [...here.keys()].at(-1);
    here.delete([...here.keys()][0]);
    for (const [id, p] of here) {
      const others = [...here].filter(([k]) => k !== id).map(([k, q]) => [k, { color: q.color, fresh: k === last }]);
      if (id !== last && p.own.get(null, others, clock + 100) !== before.get(id)) recoloured++;
    }
  }
  assert.equal(recoloured, 0);
});

test('initials: one or two letters; "?" for a guest or a name without letters', () => {
  assert.equal(initials('Ann'), 'A');
  assert.equal(initials('ann lee'), 'AL');
  assert.equal(initials('Jean-Luc Picard'), 'JP');
  assert.equal(initials('  Ondřej  Lengál '), 'OL');
  assert.equal(initials('Željko'), 'Ž');
  assert.equal(initials('Guest 123'), '?');
  assert.equal(initials('Guest'), '?');
  assert.equal(initials('Guestbook'), 'G');
  assert.equal(initials(''), '?');
  assert.equal(initials('---'), '?');
  assert.equal(initials(null), '?');
  assert.equal(initials('<b>x</b> y'), 'BY');
});

test('presence in awareness: a checked view rectangle and a busy flag', () => {
  const f = presenceFields([0.123, 10, 800.555, 600], true);
  assert.deepEqual(f, { w: [0.12, 10, 800.56, 600], b: 1 });
  assert.deepEqual(readPresence(JSON.parse(JSON.stringify(f))), { view: f.w, busy: true });
  assert.deepEqual(presenceFields([0, 0, 1, 1], false), { w: [0, 0, 1, 1] });
  for (const bad of [null, 'x', 7, [], { w: 'x' }, { w: [0, 0, 10] }, { w: [0, 0, NaN, 10] }, { w: [10, 0, 0, 10] }, { w: [0, 0, 1e9, 10] }, { w: ['0', 0, 10, 10] }]) {
    assert.equal(readPresence(bad).view, null, JSON.stringify(bad));
  }
  for (const b of [true, '1', 2, {}, [1]]) assert.equal(readPresence({ b }).busy, false, JSON.stringify(b));
});

test('avatars: at most max, oneself last, the presenter first, the rest counted', () => {
  const ps = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));
  const me = { id: 'me' };
  const ids = (r) => [r.shown.map((p) => p.id).join(','), r.more];
  assert.deepEqual(ids(pickAvatars(ps(2), me)), ['p0,p1,me', 0]);
  assert.deepEqual(ids(pickAvatars(ps(5), me)), ['p0,p1,p2,p3,p4,me', 0], 'six fit');
  assert.deepEqual(ids(pickAvatars(ps(6), me)), ['p0,p1,p2,p3,me', 2], 'seven: four, "+2", oneself');
  assert.deepEqual(ids(pickAvatars(ps(6), me, { first: 'p5' })), ['p5,p0,p1,p2,me', 2]);
  assert.deepEqual(ids(pickAvatars(ps(3), me, { max: 2 })), ['me', 3], 'narrow: "+3" and oneself');
  assert.deepEqual(ids(pickAvatars(ps(1), me, { max: 2 })), ['p0,me', 0]);
  assert.deepEqual(ids(pickAvatars(ps(3), null, { max: 2 })), ['p0', 2]);
});

test('a peer\'s colour is checked as it comes; a hostile one is not taken, a good one is', async () => {
  const t = { send() {}, onmessage: null };
  let peers = null;
  const s = new Session({ peer: 'me', name: 'me', color: 'teal', transport: t, snapshot: () => [], apply() {}, onPeers: (p) => { peers = p; } });
  assert.equal(s.color, readColor('teal'));
  const send = (m) => t.onmessage(new TextEncoder().encode('\0' + JSON.stringify({ from: 'b', ...m })));
  send({ t: 'hello', name: 'Bob', color: 'red;}body{display:none', entries: [] });
  await s.in;
  assert.equal(peers.get('b').color, null);
  send({ t: 'aw', name: 'Bob', color: '#00FF00', aw: null });
  await s.in;
  assert.equal(peers.get('b').color, '#00ff00');
  send({ t: 'aw', name: 'Bob', color: 'url(x)', aw: null });
  await s.in;
  assert.equal(peers.get('b').color, null, 'a bad colour is no colour (not the last good one)');
  send({ t: 'aw', name: 'Bob', color: 'violet', aw: { c: [1, 2] } });
  send({ t: 'need', ids: [] }); // says nothing of colour: it stays
  await s.in;
  assert.equal(peers.get('b').color, readColor('violet'));
  // what this browser sends: its colour with its name
  const sent = [];
  t.send = (f) => sent.push(JSON.parse(new TextDecoder().decode(f.subarray(1))));
  await s.setName('Me', '#ABCDEF');
  await s.setName('Me', 'nonsense');
  assert.deepEqual(sent.map((m) => [m.t, m.name, m.color]), [['aw', 'Me', '#abcdef'], ['aw', 'Me', undefined]]);
});
