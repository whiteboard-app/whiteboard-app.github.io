// Taking part in a shared board: the messages browsers send each other through the relay (or
// between tabs), encrypted, signed, cut into pieces when large.
//
// Messages (JSON, then encrypted with the board's key):
//   hello  {name, color, entries, title}      I have come: here is all I have (nothing if I
//                                             may not edit)
//   state  {to, name, color, entries?, title?}  the answer to a hello: I am here, and all I
//                                             have if the board is mine to give (see #answer;
//                                             `to`: who asked, a list of them, or '*': everyone)
//   ops    {entries, title?}           I changed this
// (`title`: the board's name, [name, version], merged like an item)
//   aw     {name, color, aw}    where I am and what I point at (cursor, laser), what my
//                               window shows and whether I draw (people.js), and what I show
//                               while presenting (follow.js); aw null: only my name or colour
//                               changed
// (`color`: "#rrggbb" or a palette id, checked by people.js's readColor)
//   bye                         I am going
//   need   {ids}                who has these pictures?
//   asset  {id, type, data}     a picture (base64); checked against its id, the SHA-256
//
// On the wire a message is one frame: [0] + encrypted, or [1] + 64-byte signature + encrypted
// (signed with the board's private key: every frame from someone who may edit), or a piece of a
// larger frame: [2] + 8-byte id + index (2 bytes) + count (2 bytes) + bytes. Entries are taken
// only from signed frames, when the board has a public key: a view link cannot edit. Nor can it
// speak for an editor: once a peer has signed, frames in its name that are not signed are
// dropped (its name, its pointer, its bye). A frame seen before (its IV) is dropped too.
//
// Pure apart from Web Crypto, tested headless with a relay made of arrays.

import { encrypt, decrypt, sign, verify, sha256 } from './crypto.js';
import { IMAGE_TYPES } from './svgfile.js';
import { validVersion } from './sync.js';
import { readColor } from './people.js';

const PIECE = 192 * 1024;
const MAX_FRAME = 64 * 1024 * 1024;
const QUIET_MS = 30000; // a peer not heard from for this long has gone
const STALE_MS = 120000; // a frame coming in pieces that has not completed this long after its first is dropped
const MAX_PENDING = 16; // frames coming in pieces at a time
const MAX_BUFFERED = 2 * MAX_FRAME; // bytes kept in pieces at a time
const RETRY_MS = 30000; // a picture that has not come is asked for again after this
const ANSWER_MS = 2000; // hellos are answered (all at once) at most once in this time
const FALLBACK_MS = 3000; // a newcomer not given the board by those before this browser in line is, this much later for each
const MAX_OWED = 100; // newcomers the board may still be owed to
const GIVEN_MS = 10000; // a picture sent (by anyone) is not sent again for this long
const MAX_SEEN = 4096; // frames remembered (by their IV), so that one sent again is dropped
const MAX_KNOWN = 1000; // peers whose right to edit is remembered
const te = new TextEncoder(), td = new TextDecoder();

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * @typedef {{send(bytes: Uint8Array): void, onmessage: ((bytes: Uint8Array) => void) | null}} Transport
 * @typedef {{name: string, color: string | null, view: boolean, fresh: boolean, seen: number}} Peer
 * (`color` checked, or null when they sent none; `view`: they may only look, as far as is known;
 * `fresh`: the first word heard from them was a hello: they came after this browser, or with it)
 */

export class Session {
  /**
   * @param {{
   *   peer: string, name: string, color?: string | null, transport: Transport,
   *   key?: CryptoKey | null, signer?: CryptoKey | null, verifier?: CryptoKey | null,
   *   snapshot: () => import('./sync.js').Entry[],
   *   apply: (entries: import('./sync.js').Entry[]) => void,
   *   title?: () => [string, import('./sync.js').Version] | null,
   *   onTitle?: (title: [string, import('./sync.js').Version]) => void,
   *   getAsset?: (id: string) => Promise<{type: string, bytes: Uint8Array} | null>,
   *   putAsset?: (id: string, type: string, bytes: Uint8Array) => Promise<void>,
   *   onPeers?: (peers: Map<string, Peer>) => void,
   *   onAwareness?: (peer: string, aw: any) => void,
   *   onTrouble?: (what: string) => void,
   *   now?: () => number,
   * }} o
   */
  constructor(o) {
    this.o = o;
    this.peer = o.peer;
    this.name = o.name;
    this.color = readColor(o.color);
    /** @type {Map<string, Peer>} */
    this.peers = new Map();
    this.pieces = new Map();
    /** @type {Map<string, number>} pictures asked for, and when */
    this.wanted = new Map();
    this.answered = -Infinity; // when hellos were last answered
    /** @type {Set<string>} who said hello since, and waits for an answer */
    this.asking = new Set();
    /** @type {Map<string, number>} who said hello, and when, and may still need the board from here (#answer) */
    this.owed = new Map();
    /** @type {Map<string, number>} pictures sent lately (by this browser or another), and when */
    this.given = new Map();
    /** @type {Set<string>} the IVs of frames read lately */
    this.seen = new Set();
    this.buffered = 0; // bytes in this.pieces
    /**
     * @type {Map<string, 'edit' | 'view'>} who may edit, as far as is known: 'edit' once a
     * signed frame of theirs is verified (and then for good: an unsigned hello in their name
     * cannot take it away), 'view' from an unsigned hello or state. Kept when they go quiet,
     * so that a viewer heard of again is still one.
     */
    this.known = new Map();
    this.later = 0; // the answer put off (a timer)
    this.out = Promise.resolve();
    this.in = Promise.resolve();
    this.readable = 0; // messages read: if none ever is, the key (password) is wrong
    this.unreadable = 0;
    this.closing = false; // nothing that arrives is taken any more
    this.closed = false;
    o.transport.onmessage = (bytes) => { this.in = this.in.then(() => this.#receive(bytes)).catch((e) => this.o.onTrouble?.(`receive: ${e?.message ?? e}`)); };
  }

  /** May this browser change the board? (Not with a view link.) */
  get canWrite() { return !this.o.verifier || !!this.o.signer; }
  now() { return this.o.now?.() ?? Date.now(); }

  /** Say hello (again, after the relay connection came back): everyone answers, and one of them with all it has (#answer). */
  start() {
    const hello = this.#send({ t: 'hello', ...this.#me(), ...this.#all() });
    this.#askAgain(0); // (after the relay came back) what did not come before
    return hello;
  }

  /** Who this browser is: its name, and its colour if it has one. */
  #me() { return this.color ? { name: this.name, color: this.color } : { name: this.name }; }

  /** All this browser has, if it may edit. */
  #all() { return this.canWrite ? { entries: this.o.snapshot(), title: this.o.title?.() ?? null } : { entries: [] }; }

  /** Changes made here. */
  changed(entries) { if (entries.length && this.canWrite) return this.#send({ t: 'ops', entries }); }

  /** The board was renamed here. */
  renamed() { if (this.canWrite) return this.#send({ t: 'ops', entries: [], title: this.o.title?.() ?? null }); }

  /** This browser's name or colour changed. */
  setName(name, color = this.color) { this.name = name; this.color = readColor(color); return this.aware(null); }

  #take(msg, trusted) {
    if (!trusted) return;
    if (Array.isArray(msg.entries) && msg.entries.length) this.o.apply(msg.entries);
    const t = msg.title;
    if (Array.isArray(t) && typeof t[0] === 'string' && t[0].trim() && validVersion(t[1])) this.o.onTitle?.([t[0].slice(0, 200), t[1]]);
  }

  /** Where this browser's pointer is, what it points at. */
  aware(aw) { return this.#send({ t: 'aw', ...this.#me(), aw }); }

  /** Ask for pictures this browser does not have (again, if asked long enough ago). */
  want(ids) {
    const t = this.now();
    const ask = ids.filter((id) => !this.wanted.has(id) || t - this.wanted.get(id) >= RETRY_MS);
    return this.#need(ask);
  }

  #need(ids) {
    const t = this.now();
    for (const id of ids) this.wanted.set(id, t);
    let sent;
    for (let i = 0; i < ids.length; i += 100) sent = this.#send({ t: 'need', ids: ids.slice(i, i + 100) });
    return sent;
  }

  /** Ask again for the pictures still wanted that were asked for at least `ms` ago. */
  #askAgain(ms) {
    const t = this.now();
    return this.#need([...this.wanted].filter(([, at]) => t - at >= ms).map(([id]) => id));
  }

  /** Forget peers that have gone quiet, and pieces that never made a frame; ask again for pictures. */
  tick() {
    const t = this.now();
    let gone = false;
    for (const [id, p] of this.peers) if (t - p.seen > QUIET_MS) { this.peers.delete(id); gone = true; }
    if (gone) this.o.onPeers?.(this.peers);
    if (gone && this.owed.size) this.#schedule();
    for (const [id, at] of this.given) if (t - at >= GIVEN_MS) this.given.delete(id);
    this.#sweep();
    if (this.peers.size) this.#askAgain(RETRY_MS);
  }

  async close() {
    if (this.closing) return;
    // at once: a frame still arriving, or being read, must not reach the board opened next
    this.closing = true;
    this.o.transport.onmessage = null;
    clearTimeout(this.later);
    await this.#send({ t: 'bye' });
    await this.out;
    this.closed = true;
  }

  // ---- sending -------------------------------------------------------------------

  #send(msg) {
    if (this.closed) return this.out;
    this.out = this.out.then(async () => {
      const plain = te.encode(JSON.stringify({ ...msg, from: this.peer }));
      const payload = this.o.key ? await encrypt(this.o.key, plain) : plain;
      // an editor signs everything, so that no one can speak in its name
      const frame = this.o.signer
        ? concat([1], await sign(this.o.signer, payload), payload)
        : concat([0], payload);
      if (frame.length <= PIECE) { this.o.transport.send(frame); return; }
      const id = globalThis.crypto.getRandomValues(new Uint8Array(8));
      const n = Math.ceil(frame.length / PIECE);
      for (let i = 0; i < n; i++) {
        this.o.transport.send(concat([2], id, [i >> 8, i & 255], [n >> 8, n & 255], frame.subarray(i * PIECE, (i + 1) * PIECE)));
      }
    }).catch((e) => this.o.onTrouble?.(`send: ${e?.message ?? e}`));
    return this.out;
  }

  /**
   * Answer a hello, at most once in ANSWER_MS whoever asks: hellos sent again and again, or
   * under ever new names, get one answer (to all of them), a little later.
   *
   * Everyone answers (the newcomer learns who is here), but the board goes from few: each
   * editor ranks itself, by id, among the editors that were here before it came (not
   * `fresh`), and gives the board at once if it is first, else only if no editor in that line
   * (not fresh to it either) has given it after rank × FALLBACK_MS: those before it may have
   * gone without a bye. The oldest one here is always first; about ln N of N editors are.
   */
  #answer(from) {
    if (this.asking.size <= 100) this.asking.add(from); // (past that: everyone)
    if (this.canWrite) {
      this.owed.delete(from); // (asked again: from now)
      if (this.owed.size >= MAX_OWED) this.owed.delete(this.owed.keys().next().value);
      this.owed.set(from, this.now());
    }
    return this.#schedule();
  }

  /** Where this browser is in line to give `asker` the board: the editors before it (by id) that were here before it. */
  #rank(asker) {
    let r = 0;
    for (const [id, p] of this.peers) if (id !== asker && id < this.peer && this.#inLine(p)) r++;
    return r;
  }

  /** An editor that was here before this browser came. */
  #inLine(p) { return !!p && !p.view && !p.fresh; }

  /** Answer now, or set a timer for when it is time (the next answer, or a board that falls to this browser). */
  #schedule() {
    clearTimeout(this.later);
    this.later = 0;
    if (this.closing) return;
    const t = this.now();
    let at = this.asking.size ? t : Infinity;
    for (const [id, since] of this.owed) at = Math.min(at, since + this.#rank(id) * FALLBACK_MS);
    if (at === Infinity) return;
    at = Math.max(at, this.answered + ANSWER_MS);
    if (at <= t) return this.#state();
    this.later = setTimeout(() => this.#state(), at - t);
  }

  #state() {
    this.later = 0;
    const t = this.now();
    const due = [...this.owed].filter(([id, since]) => t - since >= this.#rank(id) * FALLBACK_MS).map(([id]) => id);
    if (!this.asking.size && !due.length) return this.#schedule();
    this.answered = t;
    for (const id of due) { this.owed.delete(id); if (this.asking.size <= 100) this.asking.add(id); }
    // (more than a room holds: no list, everyone takes it)
    const to = this.asking.size === 1 ? [...this.asking][0] : this.asking.size <= 100 ? [...this.asking] : '*';
    this.asking.clear();
    const sent = this.#send({ t: 'state', to, ...this.#me(), ...(due.length ? this.#all() : {}) });
    if (this.owed.size) this.#schedule();
    return sent;
  }

  /** Someone in line gave the board to `to`: it is not owed from here any more. */
  #given(to) {
    if (!this.owed.size) return;
    if (to === '*') this.owed.clear();
    for (const id of typeof to === 'string' ? [to] : Array.isArray(to) ? to : []) this.owed.delete(id);
    this.#schedule();
  }

  // ---- receiving -----------------------------------------------------------------

  /** Remember who may edit; when there are too many, forget a viewer first (editors are few: they sign). */
  #know(id, what) {
    if (this.known.get(id) === what) return;
    if (!this.known.has(id) && this.known.size >= MAX_KNOWN) {
      let drop = this.known.keys().next().value;
      for (const [k, v] of this.known) if (v === 'view') { drop = k; break; }
      this.known.delete(drop);
    }
    this.known.set(id, what);
  }

  /** Drop the pieces of frames that did not complete in time. */
  #sweep() {
    const t = this.now();
    for (const [k, q] of this.pieces) if (t - q.t0 > STALE_MS) this.#drop(k);
  }

  #drop(id) {
    const p = this.pieces.get(id);
    if (!p) return;
    this.buffered -= p.bytes;
    this.pieces.delete(id);
  }

  /** The frame coming in pieces that has gone longest without one, but `id`. */
  #stalest(id) {
    let k = null, t = Infinity;
    for (const [j, q] of this.pieces) if (j !== id && q.t < t) { k = j; t = q.t; }
    return k;
  }

  async #receive(frame) {
    if (this.closing || !(frame instanceof Uint8Array) || !frame.length) return;
    if (frame[0] === 2) {
      // Pieces are kept before anything can be checked (anyone in the room could send them):
      // only a few frames' worth, and not for long.
      this.#sweep();
      if (frame.length < 13) return;
      const id = hex(frame.subarray(1, 9));
      const i = (frame[9] << 8) | frame[10], n = (frame[11] << 8) | frame[12];
      const size = frame.length - 13; // every piece but the last is PIECE long
      if (!n || i >= n || n * PIECE > MAX_FRAME || size > PIECE || (i < n - 1 && size !== PIECE)) return;
      let p = this.pieces.get(id);
      if (!p) {
        // A frame's pieces come in order, so only its first opens an entry: then a frame that
        // lost its first piece cannot linger half-done. When there is no room, the frame that
        // has gone longest without a piece makes way: frames still coming in are not held up
        // by some that never finish.
        if (i !== 0) return;
        if (this.pieces.size >= MAX_PENDING) this.#drop(this.#stalest(id));
        p = { n, got: 0, parts: new Array(n), t0: this.now(), t: this.now(), bytes: 0 };
        this.pieces.set(id, p);
      }
      if (p.n !== n || p.parts[i]) return;
      for (let k; this.buffered + size > MAX_BUFFERED && (k = this.#stalest(id)) !== null;) this.#drop(k);
      p.parts[i] = frame.slice(13);
      p.bytes += size;
      this.buffered += size;
      p.t = this.now();
      if (++p.got < n) return;
      this.#drop(id);
      return this.#receive(concat(...p.parts));
    }
    if (frame[0] !== 0 && frame[0] !== 1) return;
    const signed = frame[0] === 1;
    if (signed && frame.length < 65) return;
    const payload = frame.subarray(signed ? 65 : 1);
    const trusted = !this.o.verifier || (signed && await verify(this.o.verifier, frame.subarray(1, 65), payload));
    let msg;
    try {
      const plain = this.o.key ? await decrypt(this.o.key, payload) : payload;
      msg = JSON.parse(td.decode(plain));
    } catch {
      // Not ciphertext at all (too short for an IV and a tag, or a message in the clear from a
      // tab where the board is not shared yet): no sign of a wrong key.
      if (this.closing || payload.length < 28 || (payload[0] === 0x7b && payload[1] === 0x22)) return;
      // the first message that could be ours cannot be read, and none ever could: the key (or
      // the password) may not be this board's
      if (!this.readable && ++this.unreadable === 1) this.o.onTrouble?.('unreadable');
      return;
    }
    if (this.closing) return;
    this.readable++;
    if (this.o.key) {
      // a frame sent again (replayed, or come both from another tab and through the relay)
      const iv = hex(payload.subarray(0, 12));
      if (this.seen.has(iv)) return;
      this.seen.add(iv);
      if (this.seen.size > MAX_SEEN) this.seen.delete(this.seen.values().next().value);
    }
    if (!msg || typeof msg !== 'object' || typeof msg.from !== 'string' || msg.from === this.peer) return;
    const from = msg.from.slice(0, 40);
    // an editor signs all it sends: what is not signed and says it is from one is not
    if (this.o.verifier && !trusted && this.known.get(from) === 'edit') return;
    const had = this.peers.get(from);
    const name = typeof msg.name === 'string' ? msg.name.slice(0, 60) : had?.name ?? '';
    const color = 'color' in msg ? readColor(msg.color) : had?.color ?? null;
    // a hello or a state not signed, on a board with a public key: from a view link
    if (this.o.verifier) {
      if (trusted) this.#know(from, 'edit');
      else if ((msg.t === 'hello' || msg.t === 'state') && this.known.get(from) !== 'edit') this.#know(from, 'view');
    }
    const view = this.known.get(from) === 'view';
    if (msg.t !== 'bye') {
      const known = !!had;
      this.peers.set(from, { name, color, view, fresh: had ? had.fresh : msg.t === 'hello', seen: this.now() });
      if (!known || msg.t === 'hello') this.o.onPeers?.(this.peers);
      if (!known) this.#askAgain(ANSWER_MS); // it may have the pictures no one else had
    }
    switch (msg.t) {
      case 'hello':
        this.#take(msg, trusted);
        await this.#answer(from);
        break;
      case 'state':
        if (msg.to === this.peer || msg.to === '*' || (Array.isArray(msg.to) && msg.to.includes(this.peer))) this.#take(msg, trusted);
        // with the board (from an editor in line): those it went to have it
        if (trusted && Array.isArray(msg.entries) && this.#inLine(this.peers.get(from))) this.#given(msg.to);
        break;
      case 'ops':
        this.#take(msg, trusted);
        break;
      case 'aw':
        if (msg.aw !== null) this.o.onAwareness?.(from, msg.aw);
        else this.o.onPeers?.(this.peers); // a new name
        break;
      case 'bye':
        // (a bye is not signed: who may edit stays known)
        if (this.known.get(from) === 'view') this.known.delete(from);
        if (this.peers.delete(from)) this.o.onPeers?.(this.peers);
        this.o.onAwareness?.(from, null);
        if (this.owed.size) this.#schedule(); // one before this browser in line may have gone
        break;
      case 'need':
        for (const id of Array.isArray(msg.ids) ? msg.ids.slice(0, 100) : []) {
          // everyone got a picture sent lately: one asked for again and again goes once
          if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || this.now() - (this.given.get(id) ?? -Infinity) < GIVEN_MS) continue;
          const a = await this.o.getAsset?.(id);
          if (this.closing) break;
          if (!a) continue;
          this.given.set(id, this.now());
          await this.#send({ t: 'asset', id, type: a.type, data: toBase64(a.bytes) });
        }
        break;
      case 'asset': {
        if (!this.wanted.has(msg.id) || !IMAGE_TYPES.includes(msg.type) || typeof msg.data !== 'string') break;
        let bytes;
        try { bytes = fromBase64(msg.data); } catch { break; }
        // a picture is named by its hash: anyone may send it, no one can send a false one
        if ((await sha256(bytes)) !== msg.id || this.closing) break;
        this.wanted.delete(msg.id);
        this.given.set(msg.id, this.now());
        await this.o.putAsset?.(msg.id, msg.type, bytes);
        break;
      }
    }
  }
}
