// Boards kept in this browser (IndexedDB).
//
// Three stores: `boards` holds one small record per board (its name, when it changed, where
// it was looked at, its paper), `items` one record per item, keyed [board, item], and
// `assets` the pictures, each once, keyed by the SHA-256 of its bytes. A change is saved as
// the items it adds and removes, so that saving does not grow with the board.
//
// Browser only. The records are plain: see board.js's `plain`.

const DB = 'whiteboard';
const VERSION = 2;

/**
 * @typedef {{id: string, name: string, created: number, updated: number,
 *   camera?: {x: number, y: number, zoom: number}, background?: string, nameV?: [number, string],
 *   share?: {key?: string, pwKey?: string, password?: boolean, check?: string, pub: string, d?: string},
 *   github?: {owner: string, repo: string, branch: string, path: string, sha: string|null,
 *     base: Record<string, string>|null, name?: string, background?: string, at?: number}}} BoardMeta
 *   `share`: the board is shared: its keys (key: in the link; pwKey: derived from the password)
 *   `github`: the board is a file on GitHub (ui.js, merge.js)
 */

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('boards')) d.createObjectStore('boards', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: ['b', 'id'] });
      if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The board store is blocked by another tab of this page.'));
  });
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

/**
 * Put a board's record. Its `share` is kept as stored unless `withShare`: another tab may have
 * shared the board (or stopped) since this one read it, and must not lose its keys.
 */
function putMeta(boards, meta, withShare) {
  if (withShare) { boards.put(meta); return; }
  const req = boards.get(meta.id);
  req.onsuccess = () => {
    const { share, ...rest } = meta;
    const stored = req.result?.share;
    boards.put(stored ? { ...rest, share: stored } : rest);
  };
}

/** @param {BoardMeta} meta  @param {boolean} [withShare]  its `share` too (see putMeta) */
export async function putBoard(meta, withShare = false) {
  const tx = (await db()).transaction('boards', 'readwrite');
  putMeta(tx.objectStore('boards'), meta, withShare);
  return done(tx);
}

/**
 * Save a change: the board's record, the items to remove (ids), and the records to put
 * (items with their versions, and the deletions a shared board remembers).
 * @param {BoardMeta} meta
 */
export async function saveChange(meta, removedIds, records) {
  const tx = (await db()).transaction(['boards', 'items'], 'readwrite');
  const items = tx.objectStore('items');
  for (const id of removedIds) items.delete([meta.id, id]);
  for (const r of records) items.put({ ...r, b: meta.id });
  putMeta(tx.objectStore('boards'), meta, false);
  return done(tx);
}

export async function deleteBoard(id) {
  const tx = (await db()).transaction(['boards', 'items'], 'readwrite');
  tx.objectStore('boards').delete(id);
  tx.objectStore('items').delete(itemsOf(id));
  return done(tx);
}

/** Keep a picture. @param {{id: string, blob: Blob}} asset */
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
