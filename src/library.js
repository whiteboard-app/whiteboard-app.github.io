// The library: the boards of this browser in folders, as in GoodNotes.
//
// A board's folder is its path (`meta.folder`: "School/Maths", '' or none at the top), so
// that a folder is the boards in it and the folders under it: it can be a directory in a
// repository just as well. A folder with nothing in it yet is kept by the library's list of
// folders (ui.js, in local storage). Folder names are cleaned (`cleanSegment`) to what any
// file system takes. A board is a favourite with `meta.fav`.
//
// Pure: ui.js draws the library and keeps the boards (store.js).

/** at most this many folders, one in another */
export const MAX_DEPTH = 8;
/** a folder's name, at most (characters) */
export const MAX_SEGMENT = 80;
/** how the boards may be sorted */
export const SORTS = Object.freeze(['updated', 'created', 'name']);

/**
 * A folder's name as it may be: no slashes nor characters file systems refuse, no dot in
 * front (a hidden file), white space as one space, at most MAX_SEGMENT characters; '' if
 * nothing is left.
 */
export function cleanSegment(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .slice(0, MAX_SEGMENT)
    .replace(/[\uD800-\uDBFF]$/, '') // not half an emoji: a path must be well formed to go into a URL
    .trim();
}

/** A folder's path as it may be: each name cleaned, empty ones left out, at most MAX_DEPTH. */
export function normFolder(path) {
  return String(path ?? '').split('/').map(cleanSegment).filter(Boolean).slice(0, MAX_DEPTH).join('/');
}

/** The folder a board is in ('' at the top). */
export function folderOf(meta) {
  return typeof meta?.folder === 'string' ? normFolder(meta.folder) : '';
}

/** The folder a folder is in ('' for one at the top, and for the top itself). */
export function parentOf(path) {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

/** A folder's own name: the last of its path. */
export function folderName(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The folders from the top down to `path`: `{name, path}` each, the top ('') first. */
export function crumbs(path, top = 'Library') {
  const out = [{ name: top, path: '' }];
  let at = '';
  for (const seg of path ? path.split('/') : []) {
    at = at ? `${at}/${seg}` : seg;
    out.push({ name: seg, path: at });
  }
  return out;
}

/** Whether folder `f` is `path` or in it, however deep. */
export function isWithin(f, path) {
  return !path || f === path || f.startsWith(`${path}/`);
}

/**
 * Every folder there is: those of the boards and the ones kept (`kept`, empty or not), with
 * the folders they are in. @returns {Set<string>}
 */
export function allFolders(boards, kept = []) {
  const out = new Set();
  const add = (f) => { for (let p = f; p && !out.has(p); p = parentOf(p)) out.add(p); };
  for (const b of boards) add(folderOf(b));
  for (const f of kept) add(normFolder(f));
  return out;
}

/** The folders right in `path`, by name. @param {Iterable<string>} folders */
export function subfolders(folders, path) {
  const out = [];
  for (const f of folders) if (f && parentOf(f) === path) out.push(f);
  return out.sort((a, b) => byName(folderName(a), folderName(b)));
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
const byName = (a, b) => (collator ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0);

/** The boards sorted `by` (SORTS): changed or made most recently first, or by name. */
export function sortBoards(boards, by = 'updated') {
  const key = by === 'created' ? 'created' : 'updated';
  return [...boards].sort((a, b) => (by === 'name'
    ? byName(a.name ?? '', b.name ?? '') || (b.updated ?? 0) - (a.updated ?? 0)
    : (b[key] ?? 0) - (a[key] ?? 0)));
}

/** How many boards are in folder `path`, however deep. */
export function countIn(boards, path) {
  let n = 0;
  for (const b of boards) if (isWithin(folderOf(b), path)) n++;
  return n;
}

/**
 * Folder `f` once folder `from` has become `to` (moved or renamed; what is in it goes with
 * it); `f` itself if it is not in `from`.
 */
export function movedFolder(f, from, to) {
  if (!from || !isWithin(f, from)) return f;
  return normFolder(to + f.slice(from.length));
}

/** A name for a copy of a board called `name`: "name (copy)", "name (copy 2)", …, not in `taken`. */
export function copyName(name, taken = []) {
  const have = new Set(taken);
  const base = String(name).replace(/ \(copy(?: \d+)?\)$/, '');
  for (let k = 1; ; k++) {
    const n = `${base} (copy${k > 1 ? ` ${k}` : ''})`;
    if (!have.has(n)) return n;
  }
}
