// Addresses and names: which board the page's address names, the secrets a share link
// carries, and what a board's file is called.
//
// A board's address is the page's own with #board=<id>. A share link adds what is needed to
// take part, all in the fragment (which browsers never send to a server):
//   key=…   the encryption key; or, when the board is shared with a password, instead
//   pw=…    a check of the key the password gives (crypto.js's passwordCheck), so that a
//           wrong password is told at once
//   pub=…   the board's public signing key
//   edit=…  its private signing key: only in a link that may edit
//
// Pure, tested headless.

const ID = /^[a-z0-9]{1,40}$/;
const B64 = /^[A-Za-z0-9_-]{20,200}$/;
const CHECK = /^[A-Za-z0-9_-]{8,40}$/;
const PUB = /^[A-Za-z0-9_-]{40,50}\.[A-Za-z0-9_-]{40,50}$/;

/** The board id in a location hash ("#board=abc"), or null. */
export function boardFromHash(hash) {
  return parseHash(hash)?.id ?? null;
}

/**
 * Everything a location hash says: the board, and the share secrets if it carries them.
 * @returns {null | {id: string, share: null | {key?: string, pub: string, edit?: string, password: boolean, check?: string}}}
 */
export function parseHash(hash) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const id = q.get('board');
  if (!id || !ID.test(id)) return null;
  const pub = q.get('pub');
  if (!pub || !PUB.test(pub)) return { id, share: null };
  const key = q.get('key');
  const edit = q.get('edit');
  const pw = q.get('pw');
  const password = pw !== null;
  if (!password && !(key && B64.test(key))) return { id, share: null };
  const share = { pub, password };
  if (!password) share.key = key;
  else if (CHECK.test(pw)) share.check = pw;
  if (edit && B64.test(edit)) share.edit = edit;
  return { id, share };
}

export const hashFor = (id) => `#board=${id}`;

/**
 * A share link's fragment. `edit`: the link may edit (it carries the private key).
 * @param {{key?: string, pub: string, d?: string, password?: boolean, check?: string}} share
 */
export function shareHash(id, share, edit) {
  const q = new URLSearchParams({ board: id });
  if (share.password) q.set('pw', share.check ?? '1'); else q.set('key', share.key);
  q.set('pub', share.pub);
  if (edit) q.set('edit', share.d);
  return `#${q}`;
}

/** The name of a file of a board's selection only: the board's, marked as a part of it. */
export function selectionName(name) {
  // short enough that fileName does not cut the mark off
  const base = String(name).trim().slice(0, 100).replace(/[\uD800-\uDBFF]$/, '').trim();
  return `${base || 'whiteboard'} (selection)`;
}

/** A file name for a board: its name, without what file systems refuse, and .svg (or `ext`). */
export function fileName(name, ext = 'svg') {
  const base = String(name)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .replace(/[\uD800-\uDBFF]$/, '') // not half an emoji
    .trim();
  return `${base || 'whiteboard'}.${ext}`;
}
