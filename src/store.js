// Boards kept in this browser (IndexedDB).
//
// Four stores: `boards` holds one small record per board (its name, when it changed, where
// it was looked at, its paper), `items` one record per item, keyed [board, item], `assets`
// the pictures, each once, keyed by the SHA-256 of its bytes, and `thumbs` a small picture
// of each board for the boards panel, with the text it can be found by (boardlist.js). A
// change is saved as the items it adds and removes, so that saving does not grow with the
// board.
//
// Pictures no board uses are removed by `sweepAssets` (assets.js says how): a record of
// `assets` may carry `unused`, the time a sweep found it so. Saving an item that uses a
// picture takes that mark off at once.
//
// Browser only. The records are plain: see board.js's `plain`.

import { usedAssets, assetFate } from './assets.js';
import { cmp } from './sync.js';

const DB = 'whiteboard';
const VERSION = 3; // 3: `thumbs` added

/**
 * @typedef {{id: string, name: string, created: number, updated: number,
 *   camera?: {x: number, y: number, zoom: number}, background?: string, nameV?: [number, string],
 *   share?: {key?: string, pwKey?: string, password?: boolean, check?: string, pub: string, d?: string},
 *   shared?: boolean,
 *   github?: {owner: string, repo: string, branch: string, path: string, sha: string|null,
 *     base: Record<string, string>|null, name?: string, background?: string, at?: number}}} BoardMeta
 *   `share`: the board is shared: its keys (key: in the link; pwKey: derived from the password)
 *   `shared`: it was shared, and is no longer here: it still remembers its deletions (ui.js)
 *   `github`: the board is a file on GitHub (ui.js, merge.js)
 *   `folder`, `fav`: where it is in the library, and whether it is a favourite (library.js)
 */

let dbPromise = null;
/** waiting for other tabs to let the store be changed (see onNotice) */
let blocked = false;
let notice = (/** @type {'blocked' | 'ready' | 'newer'} */ what) => {};
/**
 * Tell `fn` when the store waits for other tabs ('blocked': an older page, open elsewhere,
 * holds it while this one changes its stores; 'ready' once they are closed), and when a newer
 * page in another tab took it over ('newer': this one should be reloaded).
 */
export function onNotice(fn) { notice = fn; }

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('boards')) d.createObjectStore('boards', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: ['b', 'id'] });
      if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('thumbs')) d.createObjectStore('thumbs', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      // a newer version of the page, in another tab, wants to change the stores: let it
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; notice('newer'); };
      resolve(req.result);
      if (blocked) { blocked = false; notice('ready'); }
    };
    req.onerror = () => { blocked = false; reject(req.error); };
    // an older page in another tab holds the store: onsuccess comes once it is closed
    req.onblocked = () => { blocked = true; notice('blocked'); };
  }).catch((err) => { dbPromise = null; throw err; }); // the next call tries again
  return dbPromise;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error ?? new Error('aborted'));
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const itemsOf = (id) => IDBKeyRange.bound([id, ''], [id, '￿']);

/** Every board, the most recently changed first. @returns {Promise<BoardMeta[]>} */
export async function listBoards() {
  const tx = (await db()).transaction('boards');
  const all = await result(tx.objectStore('boards').getAll());
  return all.sort((a, b) => b.updated - a.updated);
}

/** @returns {Promise<BoardMeta|undefined>} */
export async function getBoard(id) {
  const tx = (await db()).transaction('boards');
  return result(tx.objectStore('boards').get(id));
}

/**
 * A board's items as stored: plain records with their version stamp `v` (sync.js), and the
 * deletions a shared board remembers ({id, v, del: true}).
 */
export async function loadItems(id) {
  const tx = (await db()).transaction('items');
  const rows = await result(tx.objectStore('items').getAll(itemsOf(id)));
  return rows.map(({ b, ...it }) => it);
}

const stamp = (v) => (Array.isArray(v) ? v : [0, '']);

/**
 * The record to put for a board (`meta`) over the one stored. Its `share`, its `github`, its
 * place in the library (`folder`, `fav`: own.library) and its look (`surface`, `background`:
 * own.look) are kept as stored unless `own` names them: another tab may have shared the board
 * (or stopped), linked it to a file on GitHub, committed it (a new sha and base) or unlinked
 * it, or turned it into a blackboard, since this one read it, and an old copy must not undo
 * that. The name is the one of the newest stamp (`nameV`), stored or given. With no record
 * stored, `meta` is put as it is when the save makes the board (`own.create`); otherwise
 * nothing is put (null): the board was deleted, in another tab say, and a tab that still has
 * it open must not bring it back.
 * Pure.
 * @param {BoardMeta | undefined} stored  @param {BoardMeta} meta
 * @param {{share?: boolean, github?: boolean, library?: boolean, look?: boolean, create?: boolean}} [own]  the fields `meta` decides
 * @returns {BoardMeta | null}
 */
export function metaToPut(stored, meta, own = {}) {
  if (!stored) return own.create ? meta : null;
  const { share, github, folder, fav, ...rest } = meta;
  const s = own.share ? share : stored.share;
  const g = own.github ? github : stored.github;
  const lib = own.library ? { folder, fav } : { folder: stored.folder, fav: stored.fav };
  if (!own.look) {
    for (const k of ['surface', 'background']) if (k in stored) rest[k] = stored[k]; else delete rest[k];
  }
  if (cmp(stamp(stored.nameV), stamp(meta.nameV)) > 0) { rest.name = stored.name; rest.nameV = stored.nameV; }
  // (and once shared, it was: another tab may have stopped sharing it meanwhile)
  if (stored.shared) rest.shared = true;
  return { ...rest, ...(s ? { share: s } : {}), ...(g ? { github: g } : {}), ...(lib.folder ? { folder: lib.folder } : {}), ...(lib.fav ? { fav: true } : {}) };
}

/** Put a board's record (see metaToPut), then run `then` if it was put. */
function putMeta(boards, meta, own, then = () => {}) {
  const req = boards.get(meta.id);
  req.onsuccess = () => {
    const m = metaToPut(req.result, meta, own);
    if (!m) return;
    boards.put(m);
    then();
  };
}

/**
 * @param {BoardMeta} meta
 * @param {{share?: boolean, github?: boolean, library?: boolean, look?: boolean, create?: boolean}} [own]
 * its `share`, its `github`, its place, its look, as given; `create`: put it even when no record is
 * stored (see metaToPut)
 */
export async function putBoard(meta, own = {}) {
  const tx = (await db()).transaction('boards', 'readwrite');
  putMeta(tx.objectStore('boards'), meta, own);
  return done(tx);
}

/**
 * Save a change: the board's record, the items to remove (ids), and the records to put
 * (items with their versions, and the deletions a shared board remembers). A picture an item
 * put here uses loses its mark (sweepAssets), in the same transaction: one used again (an
 * undo, a paste, another tab's change) gets its full day again once it is unused again.
 * @param {BoardMeta} meta  @param {{share?: boolean, github?: boolean}} [own]  see metaToPut
 */
export async function saveChange(meta, removedIds, records, own = {}) {
  const tx = (await db()).transaction(['boards', 'items', 'assets'], 'readwrite');
  // nothing for a board deleted meanwhile (in another tab, say), unless this save makes it
  putMeta(tx.objectStore('boards'), meta, own, () => {
    const items = tx.objectStore('items');
    for (const id of removedIds) items.delete([meta.id, id]);
    for (const r of records) items.put({ ...r, b: meta.id });
    unmark(tx, records);
  });
  return done(tx);
}

/** Take the mark (sweepAssets) off the pictures `records` use, in `tx`, which writes them. */
function unmark(tx, records) {
  const assets = tx.objectStore('assets');
  for (const id of usedAssets(records)) {
    const req = assets.get(id);
    req.onsuccess = () => {
      if (req.result?.unused === undefined) return;
      const { unused, ...rest } = req.result;
      assets.put(rest);
    };
  }
}

/**
 * Put a board somewhere else in the library, or star it: `place` sets `folder` ('' : the top)
 * and/or `fav`, over the record stored (read and written in one transaction, so nothing of a
 * change made meanwhile is lost). When it changed is left as it is.
 * @param {string} id  @param {{folder?: string, fav?: boolean}} place
 */
export async function setPlace(id, place) {
  const tx = (await db()).transaction('boards', 'readwrite');
  const boards = tx.objectStore('boards');
  const req = boards.get(id);
  req.onsuccess = () => {
    if (!req.result) return;
    const m = { ...req.result, ...place };
    if (!m.folder) delete m.folder;
    if (!m.fav) delete m.fav;
    boards.put(m);
  };
  return done(tx);
}

/**
 * A copy of board `from`, as board `meta` (a new id): its items as they are, but new to
 * sharing (version stamps from zero, no deletions remembered), and its picture.
 * @param {string} from  @param {BoardMeta} meta
 */
export async function copyBoard(from, meta) {
  const tx = (await db()).transaction(['boards', 'items', 'thumbs', 'assets'], 'readwrite');
  tx.objectStore('boards').put(meta);
  const items = tx.objectStore('items');
  const req = items.getAll(itemsOf(from));
  req.onsuccess = () => {
    const copies = req.result.filter((r) => !r.del).map(({ b, v, ...r }) => ({ ...r, v: [0, ''], b: meta.id }));
    for (const r of copies) items.put(r);
    unmark(tx, copies); // as saveChange does: sweepAssets counts on it
  };
  const thumbs = tx.objectStore('thumbs');
  const t = thumbs.get(from);
  t.onsuccess = () => { if (t.result) thumbs.put({ ...t.result, id: meta.id }); };
  return done(tx);
}

export async function deleteBoard(id) {
  const tx = (await db()).transaction(['boards', 'items', 'thumbs'], 'readwrite');
  tx.objectStore('boards').delete(id);
  tx.objectStore('items').delete(itemsOf(id));
  tx.objectStore('thumbs').delete(id);
  return done(tx);
}

/**
 * Keep a board's picture for the boards panel, and the text it is found by.
 * @param {{id: string, blob: Blob, find: string, at: number}} thumb
 */
export async function putThumb(thumb) {
  const tx = (await db()).transaction(['boards', 'thumbs'], 'readwrite');
  // not for a board deleted meanwhile (in another tab, say)
  const req = tx.objectStore('boards').getKey(thumb.id);
  req.onsuccess = () => { if (req.result !== undefined) tx.objectStore('thumbs').put(thumb); };
  return done(tx);
}

/**
 * Keep the text a board is found by, for a board that has no picture yet (from before
 * pictures were kept): the picture is made when the board is opened.
 */
export async function putFindText(id, find) {
  const tx = (await db()).transaction(['boards', 'thumbs'], 'readwrite');
  const thumbs = tx.objectStore('thumbs');
  const req = tx.objectStore('boards').getKey(id);
  req.onsuccess = () => {
    if (req.result === undefined) return;
    const had = thumbs.getKey(id);
    had.onsuccess = () => { if (had.result === undefined) thumbs.put({ id, blob: null, find, at: 0 }); };
  };
  return done(tx);
}

/** Every board's picture (blob null: none yet), by board id. @returns {Promise<Map<string, {id: string, blob: Blob|null, find: string, at: number}>>} */
export async function listThumbs() {
  const tx = (await db()).transaction('thumbs');
  return new Map((await result(tx.objectStore('thumbs').getAll())).map((t) => [t.id, t]));
}

/** Whether board `id` has a picture yet. */
export async function hasThumb(id) {
  const tx = (await db()).transaction('thumbs');
  return (await result(tx.objectStore('thumbs').get(id)))?.blob instanceof Blob;
}

/** Keep a picture (a mark of a sweep goes: it is wanted). @param {{id: string, blob: Blob}} asset */
export async function putAsset(asset) {
  const tx = (await db()).transaction('assets', 'readwrite');
  tx.objectStore('assets').put(asset);
  return done(tx);
}

/** A picture's bytes, or undefined. @returns {Promise<Blob|undefined>} */
export async function getAsset(id) {
  const tx = (await db()).transaction('assets');
  return (await result(tx.objectStore('assets').get(id)))?.blob;
}

/** How many item records a sweep reads at a time, each batch in a transaction of its own. */
const SWEEP_BATCH = 500;

/**
 * Sweep the pictures (assets.js): mark those no item of any board refers to, nor `keep` (what
 * this tab still holds: undo, the copied items, the open board), take the mark off those used
 * again, and delete those marked a day before `now` or more. Nothing while the store waits for
 * other tabs (null).
 *
 * The items are read a batch at a time, only to read, so that saving goes on meanwhile and only
 * a batch is in memory; then the pictures are changed in one transaction of their own. A picture
 * used by an item written meanwhile is still never deleted: every write of an item takes its
 * picture's mark off in the same transaction (saveChange, copyBoard), and putAsset writes one
 * unmarked, so such a picture is unmarked, or marked just now by another sweep, when the
 * pictures are swept, and is marked at most. An item not written meanwhile keeps its key, so
 * one of the batches reads it.
 * @param {{keep?: Iterable<string>, now?: number}} [o]
 * @returns {Promise<{pictures: number, marked: number, unmarked: number, deleted: number}|null>}
 */
export async function sweepAssets({ keep = [], now = Date.now() } = {}) {
  if (blocked) return null;
  const used = new Set(keep);
  for (let after = null; ;) {
    const tx = (await db()).transaction('items');
    const rows = await result(tx.objectStore('items').getAll(after && IDBKeyRange.lowerBound(after, true), SWEEP_BATCH));
    usedAssets(rows, used);
    if (rows.length < SWEEP_BATCH) break;
    const last = rows[rows.length - 1];
    after = [last.b, last.id];
  }
  const tx = (await db()).transaction('assets', 'readwrite');
  const counts = { pictures: 0, marked: 0, unmarked: 0, deleted: 0 };
  const cursor = tx.objectStore('assets').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const { unused, ...rest } = c.value;
    counts.pictures++;
    const fate = assetFate(unused, used.has(rest.id), now);
    if (fate === 'mark') { c.update({ ...rest, unused: now }); counts.marked++; }
    else if (fate === 'unmark') { c.update(rest); counts.unmarked++; }
    else if (fate === 'delete') { c.delete(); counts.deleted++; }
    c.continue();
  };
  await done(tx);
  return counts;
}
