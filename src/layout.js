// Where the floating controls go, so that none covers another: ui.js measures them, and
// this decides.
//
// Pure, tested headless.

/** The least room between two groups of controls, in CSS pixels. */
export const GAP = 8;

/**
 * Whether the toolbar, `bar` wide and centred in a window `width` wide, fits at the top
 * between the top-left group, which ends at `left`, and the top-right one, which starts at
 * `right`. A group not shown is given as 0 (left) or `width` (right).
 */
export function barFitsTop(width, bar, left, right) {
  return (width - bar) / 2 >= left + GAP && (width + bar) / 2 <= right - GAP;
}

/**
 * How wide the top-left group may be, beside the top-right group (which starts at `right`):
 * up to it, less the gap. Null when that is under `least`: then the top-right group goes
 * below it. `start` is where the top-left group starts.
 */
export function leftRoom(start, right, least) {
  const room = right - GAP - start;
  return room >= least ? room : null;
}

/**
 * Room to keep at the bottom of the window, above the bar whose top is at `top` (in a
 * window `height` high): what is placed above it stands this far from the bottom.
 */
export const roomAbove = (height, top) => Math.max(0, Math.round(height - top)) + 6;
