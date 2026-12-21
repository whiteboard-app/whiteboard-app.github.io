// The library kept in a GitHub repository: every board a file, `<folder>/<name>.svg`, so that
// the repository reads as the library does; this browser holds a copy (store.js) that is
// synced with it.
//
// Each board in the library repository is linked to its file like any board saved to GitHub
// (`meta.github`: owner, repo, branch, path, the blob `sha` last seen and `base`, merge.js):
// its history and the per-board commit work as before. A sync (ui.js) reads the branch's tree
// (paths and blob shas: one request), then
//   1. takes in what changed there (`planPull`): files changed since they were last seen are
//      merged into their boards item by item (merge3), new files become boards, a file moved or
//      renamed there (the same blob at another path) moves its board, and a file deleted there
//      deletes its board, unless the board changed here since (then it is written again);
//   2. writes what changed here (`planPush`), as one commit: boards changed since they were
//      last written, boards not in the repository yet, boards moved or renamed here (their
//      file moves: `boardPath`), and the files of boards deleted here (`gone`), unless the file
//      changed there since (then it comes back as a board, in step 1).
// Favourites and the folders with nothing in them are in `LIBRARY_FILE`, merged as sets
// against what it held when last synced (`mergeSets`).
//
// Pure, tested headless.

import { fileName } from './nav.js';
import { normFolder, parentOf } from './library.js';

/** favourites and empty folders */
export const LIBRARY_FILE = '.whiteboard/library.json';

/** @typedef {{owner: string, repo: string, branch: string}} LibRepo */
/** @typedef {{path: string, sha: string}} RepoFile */
/**
 * A board as the plan sees it: `changed`, it changed here since it was last written (or
 * taken in); `github`, its link.
 * @typedef {{id: string, name: string, folder?: string, github?: {owner: string, repo: string,
 *   branch: string, path: string, sha: string|null}, changed?: boolean}} SyncBoard
 */

/** Whether link `g` is to a file of library `lib`. */
export function inLibrary(g, lib) {
  return !!g && !!lib && g.owner === lib.owner && g.repo === lib.repo && g.branch === lib.branch;
}

/** Whether a file of the repository is a board: an .svg, not hidden. */
export const isBoardFile = (path) => /\.svg$/i.test(path) && !path.split('/').some((s) => s.startsWith('.'));

/** The folder a file is in: its directory, as a library folder. */
export const folderOfPath = (path) => normFolder(parentOf(path));

const fold = (p) => p.normalize('NFC').toLowerCase();

/**
 * The path a board called `name` in folder `folder` gets: `<folder>/<name>.svg`, or with
 * " (2)", " (3)", … before ".svg" while the path is `taken` (a set of folded paths: lower case,
 * as on a file system that ignores case). `now`: the board's path now, kept if it still fits.
 */
export function boardPath(folder, name, taken, now = null) {
  const dir = normFolder(folder);
  const file = fileName(name);
  const stem = file.slice(0, -4);
  const at = (f) => (dir ? `${dir}/${f}` : f);
  if (now && fits(now, dir, stem)) return now;
  for (let k = 1; ; k++) {
    const p = at(k === 1 ? file : `${stem} (${k}).svg`);
    if (!taken.has(fold(p))) return p;
  }
}

/** Whether `path` is a board called (as a file) `stem` in folder `dir`: `stem.svg` or `stem (k).svg`. */
function fits(path, dir, stem) {
  if (folderOfPath(path) !== dir) return false;
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (base === `${stem}.svg`) return true;
  return base.startsWith(`${stem} (`) && /^ \(\d+\)\.svg$/.test(base.slice(stem.length));
}

/**
 * What to take in from the repository.
 * @param {{files: RepoFile[], boards: SyncBoard[], lib: LibRepo, gone?: RepoFile[]}} a
 *   `gone`: the files of boards deleted here, as last seen
 * @returns {{take: {id: string, path: string, sha: string}[], moved: {id: string, path: string}[],
 *   drop: string[], again: string[], fresh: RepoFile[], gone: RepoFile[]}}
 *   `take`: merge the file into the board; `moved`: the board's file is now at `path` (its folder
 *   follows); `drop`: delete the board (its file was deleted there); `again`: the file was
 *   deleted there but the board changed here: it is written again; `fresh`: new boards;
 *   `gone`: the deletions still to be written
 */
export function planPull({ files, boards, lib, gone = [] }) {
  const byPath = new Map(files.filter((f) => isBoardFile(f.path)).map((f) => [f.path, f]));
  const linked = new Set();
  const take = [], moved = [], drop = [], again = [], missing = [];
  for (const b of boards) {
    const g = b.github;
    if (!inLibrary(g, lib)) continue;
    const f = byPath.get(g.path);
    if (f) {
      linked.add(f.path);
      if (f.sha !== g.sha) take.push({ id: b.id, path: f.path, sha: f.sha });
    } else missing.push(b);
  }
  // a file not there may have moved: its blob, unchanged, at a path no board has
  const free = new Map();
  for (const f of byPath.values()) if (!linked.has(f.path)) { if (!free.has(f.sha)) free.set(f.sha, []); free.get(f.sha).push(f); }
  for (const b of missing) {
    const there = b.github.sha ? free.get(b.github.sha) : null;
    if (there?.length) {
      const f = there.shift();
      linked.add(f.path);
      moved.push({ id: b.id, path: f.path });
    } else if (b.changed || !b.github.sha) again.push(b.id);
    else drop.push(b.id);
  }
  // deleted here: the file goes, unless it changed there since (then it is a board again)
  const still = [];
  const goneHere = new Set();
  for (const d of gone) {
    const f = byPath.get(d.path);
    if (!f || linked.has(d.path)) continue; // gone there too (or the path is a board's again)
    if (f.sha === d.sha) { still.push(d); goneHere.add(d.path); }
  }
  const fresh = [];
  for (const f of byPath.values()) if (!linked.has(f.path) && !goneHere.has(f.path)) fresh.push({ path: f.path, sha: f.sha });
  return { take, moved, drop, again, fresh, gone: still };
}

/**
 * What to write: the files of boards changed here, new, or moved (`write`: the board's new
 * path, and the file it leaves, if any), and the files of boards deleted here (`remove`).
 * Boards linked to another repository are left as they are.
 * @param {{files: RepoFile[], boards: SyncBoard[], lib: LibRepo, gone?: RepoFile[]}} a
 * @returns {{write: {id: string, path: string, from: string|null}[], remove: string[]}}
 */
export function planPush({ files, boards, lib, gone = [] }) {
  const exists = new Set(files.map((f) => f.path));
  const remove = gone.filter((d) => exists.has(d.path)).map((d) => d.path);
  // the paths taken: every file staying, and those given out here
  const taken = new Set(files.map((f) => fold(f.path)));
  for (const p of remove) taken.delete(fold(p));
  const mine = boards.filter((b) => !b.github || inLibrary(b.github, lib));
  // boards whose path stays keep it first, so that a new board does not take it
  const write = [];
  const later = [];
  for (const b of mine) {
    const now = b.github && exists.has(b.github.path) ? b.github.path : null;
    if (now && fits(now, normFolder(b.folder ?? ''), fileName(b.name).slice(0, -4))) {
      if (b.changed || b.github.sha === null) write.push({ id: b.id, path: now, from: null });
    } else later.push(b);
  }
  for (const b of later) {
    const now = b.github && exists.has(b.github.path) ? b.github.path : null;
    if (now) taken.delete(fold(now)); // it leaves its path: it may take it again
    const path = boardPath(b.folder ?? '', b.name, taken);
    taken.add(fold(path));
    write.push({ id: b.id, path, from: now && now !== path ? now : null });
  }
  // a path freed here and given to another board is written, not deleted: one commit cannot
  // do both to one path
  const written = new Set(write.map((w) => w.path));
  for (const w of write) if (w.from && written.has(w.from)) w.from = null;
  return { write, remove: remove.filter((p) => !written.has(p)) };
}

/**
 * The deletions still to be written once a sync took in what changed there: `still` (planPull's
 * `gone`, planned from the list as it was then, `before`), and those made meanwhile (in `now`,
 * the list as it is now, but not in `before`), which win over an older one of their path.
 * @param {RepoFile[]} before @param {RepoFile[]} still @param {RepoFile[]} now
 */
export function goneAfter(before, still, now) {
  const key = (d) => `${d.path}\n${d.sha}`;
  const was = new Set(before.map(key));
  const added = now.filter((d) => !was.has(key(d)));
  const paths = new Set(added.map((d) => d.path));
  return [...still.filter((d) => !paths.has(d.path)), ...added];
}

/**
 * Two sets merged against what both were (`base`): what one side added is in, what one side
 * took out is out, the rest as both have it. Sorted.
 * @param {Iterable<string>} base @param {Iterable<string>} here @param {Iterable<string>} there
 */
export function mergeSets(base, here, there) {
  const B = new Set(base), H = new Set(here), T = new Set(there);
  const out = new Set();
  for (const x of new Set([...H, ...T])) {
    const inH = H.has(x), inT = T.has(x), inB = B.has(x);
    if ((inH && inT) || (inH && !inB) || (inT && !inB)) out.add(x);
  }
  return [...out].sort();
}

/**
 * The library file's contents, read as untrusted: the favourites (board paths) and folders,
 * each checked; anything else is left out.
 * @returns {{favourites: string[], folders: string[]}}
 */
export function readLibraryFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { favourites: [], folders: [] }; }
  const list = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter((s) => typeof s === 'string' && s.length < 1000 && ok(s)))].sort() : []);
  return {
    favourites: list(data?.favourites, isBoardFile),
    folders: list(data?.folders, (s) => normFolder(s) === s && s !== ''),
  };
}

/** The library file for `favourites` (board paths) and `folders`. */
export function libraryFile({ favourites = [], folders = [] }) {
  return `${JSON.stringify({ format: 1, about: 'The whiteboard library: its favourites, and its folders with nothing in them yet.', favourites: [...new Set(favourites)].sort(), folders: [...new Set(folders)].sort() }, null, 2)}\n`;
}
