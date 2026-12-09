// The camera: which part of the infinite board the window shows.
//
// A camera is {x, y, zoom}: (x, y) is the world point at the window's top-left corner, and
// one world unit is `zoom` CSS pixels. Cameras are values; every function returns a new one.
//
// Pure, tested headless.

/** @typedef {{x: number, y: number, zoom: number}} Camera */

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

export const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** @param {Camera} c @returns {[number, number]} */
export const toScreen = (c, wx, wy) => [(wx - c.x) * c.zoom, (wy - c.y) * c.zoom];

/** @param {Camera} c @returns {[number, number]} */
export const toWorld = (c, sx, sy) => [sx / c.zoom + c.x, sy / c.zoom + c.y];

/** Zoom by `factor`, keeping the world point under screen point (sx, sy) where it is. */
export function zoomAt(c, sx, sy, factor) {
  const zoom = clampZoom(c.zoom * factor);
  const [wx, wy] = toWorld(c, sx, sy);
  return { x: wx - sx / zoom, y: wy - sy / zoom, zoom };
}

/** Move the view by (dsx, dsy) screen pixels: the board follows the pointer. */
export const panBy = (c, dsx, dsy) => ({ x: c.x - dsx / c.zoom, y: c.y - dsy / c.zoom, zoom: c.zoom });

/** The world rectangle a w × h window shows. */
export const viewRect = (c, w, h) => /** @type {import('./geometry.js').BBox} */ ([c.x, c.y, c.x + w / c.zoom, c.y + h / c.zoom]);

/** A camera showing `rect` whole in a w × h window, `margin` pixels around it, at most `most` (100 %). */
export function fit(rect, w, h, margin = 48, most = 1) {
  const rw = Math.max(rect[2] - rect[0], 1), rh = Math.max(rect[3] - rect[1], 1);
  const zoom = clampZoom(Math.min(most, (w - 2 * margin) / rw, (h - 2 * margin) / rh));
  const cx = (rect[0] + rect[2]) / 2, cy = (rect[1] + rect[3]) / 2;
  return { x: cx - w / 2 / zoom, y: cy - h / 2 / zoom, zoom };
}

/**
 * The zoom factor for one wheel event with Ctrl held (a trackpad pinch is reported so too).
 * A mouse wheel's notch is a big delta, a pinch many small ones: both come out about right.
 */
export function wheelZoomFactor(deltaY, deltaMode = 0) {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const notch = Math.abs(px) >= 50;
  const k = notch ? 0.002 : 0.01;
  return Math.exp(Math.min(0.5, Math.max(-0.5, -px * k)));
}
