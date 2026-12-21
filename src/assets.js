// Removing pictures no board uses.
//
// A picture's bytes are kept once (store.js's `assets`), whatever boards use it, and nothing
// deletes them when a picture or a board is deleted. So now and then (ui.js) the store is
// swept, mark and sweep with a grace period: a picture no item refers to is first marked
// unused (the time it was found so), and deleted only by a later sweep, a day or more
// after, if it is still unused then. One used again loses its mark: at once when an item
// that uses it is saved (store.js's saveChange), else at the next sweep; and keeping a
// picture again (store.js's putAsset) takes its mark away too.
//
// The day is for other tabs: what they hold (undo, the copied items) is not seen here. A
// picture deleted on a board and kept only in another tab's undo for longer comes back
// without its bytes: drawn as missing, and asked for from the others if the board is shared.
//
// Pure: store.js reads and changes the records (sweepAssets says why that is safe outside
// one transaction).

/** How long a picture stays marked unused before it is deleted. */
export const GRACE_MS = 24 * 3600 * 1000;
/** How often the store is swept, at most (ui.js). */
export const SWEEP_EVERY_MS = 24 * 3600 * 1000;

/**
 * The pictures items refer to: those of the image items among `items`, but not of deletions
 * ({del: true}, which a shared board remembers).
 * @param {Iterable<any>} items  @param {Set<string>} [into]
 */
export function usedAssets(items, into = new Set()) {
  for (const it of items) if (it && !it.del && it.kind === 'image' && typeof it.asset === 'string') into.add(it.asset);
  return into;
}

/**
 * What a sweep does with a picture: 'unmark' one used again, 'mark' one found unused for the
 * first time (or whose mark is from the future: the clock was turned back), 'delete' one
 * marked at least GRACE_MS before `now`, and 'keep' (nothing to change) else.
 * @param {number|undefined} unused  its mark, if any  @param {boolean} used  @param {number} now
 * @returns {'keep' | 'mark' | 'unmark' | 'delete'}
 */
export function assetFate(unused, used, now) {
  const marked = typeof unused === 'number' && Number.isFinite(unused);
  if (used) return unused === undefined ? 'keep' : 'unmark';
  if (!marked || unused > now) return 'mark';
  return now - unused >= GRACE_MS ? 'delete' : 'keep';
}

/** Whether the store is due a sweep: never swept, swept a while ago, or the clock went back. */
export function sweepDue(last, now) {
  return !(Number.isFinite(last) && last <= now && now - last < SWEEP_EVERY_MS);
}

/** A number of bytes for people: "640 kB", "12 MB", "1.5 GB". */
export function formatBytes(n) {
  if (!(n >= 0)) return '';
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
