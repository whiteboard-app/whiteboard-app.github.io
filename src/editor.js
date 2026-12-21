// The editor: tools, gestures, the selection and the camera, on top of a Board.
//
// It is told about the pointer in screen (CSS pixel) coordinates and turns that into strokes,
// erasing, lasso selections, moves, resizes and turns, text boxes to edit, space put in or
// taken out, frames (slides) drawn, moved by their name and renamed, the laser pointer and panning. It knows nothing of the DOM or the canvas: ui.js feeds it events, render.js and
// textlayer.js draw what `live()` describes, and they all listen to it.
//
// Pure, tested headless.

import * as cam from './camera.js';
import { Board, makeStroke, makeText, makeImage, makeFrame, makePages, makeItem, transformItem, translate, newId, drawOrder, covers, MAX_STROKE_SIZE, MAX_TEXT_SIZE, MAX_TEXT, MAX_FRAME_SIZE, clampZ } from './board.js';
import { strokeHitsSweep, eraseStroke, itemInLasso, pointsBBox, inflate, contains, intersects, union } from './geometry.js';
import { recognize, shapePoints, straightEnd, HOLD_MS } from './shapes.js';
import { labelAt, contents, defaultName, nextOrder, reorder, cleanName, MIN_FRAME_PX } from './frames.js';
import { collectMacros, definingBoxes, sameLook } from './math.js';
import { pageLayout, besideBox } from './pdfin.js';
import { limitView, fitPage, intoArea, outOfArea, pageIndexAt, pageInView, pageAt, ontoPage, pageRect, clipToPages, addPage, deletePage, movePage, NOTEBOOK_GAP, MAX_PAGES } from './pages.js';

export const PEN_COLORS = ['#1b1f24', '#1f5fbf', '#c62f2f', '#1f7a4d', '#7a4bc2', '#d9730d'];
export const HIGHLIGHTER_COLORS = ['#ffd43b', '#8ce99a', '#ffa8d0', '#91d5ff'];
export const SIZES = { pen: [1.2, 2.5, 5], highlighter: [10, 18, 32], text: [16, 24, 40], eraser: [6, 12, 24] };
export const TOOL_NAMES = ['pen', 'highlighter', 'eraser', 'lasso', 'text', 'space', 'frame', 'laser', 'pan'];

const MIN_STEP_PX = 0.75; // closer points than this (on screen) are not kept
const STREAMLINE = 0.55; // how far a new point moves the stroke toward the pointer
const HANDLE_PX = 9; // the resize handle's half-size on screen
const SELECTION_PAD_PX = 5; // the selection's dashed box is this far out
const TURN_PX = 26; // the turning handle is this far above the selection's box
const SNAP_DEG = 4; // a turn this close to a quarter (or, with shift, a 15° step) is made exact
const DRAG_PX = 4; // a press that moves less than this (on screen) is a click
export const LASER_FADE_MS = 900; // a laser trail fades this long after the pen is lifted
export const LASER_POINTS = 1000; // a laser trail keeps its last this many points (it is sent whole)

/**
 * A text box being edited (`e`: its place, size and colour, and the `item` they were taken
 * from) after the box changed under it (`current`: moved, scaled or turned by a peer, an undo,
 * a merge): it takes the new place and turn, and the new size and colour unless they were
 * changed in the editor. Pure.
 * @template {{item: import('./board.js').Text | null, x: number, y: number, size: number, color: string, rot: number}} E
 * @param {E} e  @param {import('./board.js').Text | undefined} current
 * @returns {E}
 */
export function followEdit(e, current) {
  if (!e.item || !current || current === e.item) return e;
  return {
    ...e,
    item: current,
    x: current.x,
    y: current.y,
    rot: current.rot ?? 0,
    size: e.size === e.item.size ? current.size : e.size,
    color: e.color === e.item.color ? current.color : e.color,
  };
}
const HOLD_PX = 6; // the pen held within this (on screen) is held still
const SHAPE_MIN_PX = 16; // a stroke smaller than this (on screen) is not made a shape
const SHAPE_STEP_PX = 8; // a shape's points are this far apart (on screen)

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** how many pages can still be added */
const MAX_PAGES_LEFT = (nb) => Math.max(0, MAX_PAGES - nb.n);
const r2 = (v) => Math.round(v * 100) / 100;

/** @typedef {import('./board.js').Item} Item */
/**
 * @typedef {{x: number, y: number, pressure?: number, pointerType?: string, button?: number,
 *   buttons?: number, time?: number, shift?: boolean}} PointerInput  screen (CSS pixel) coordinates
 */

export class Editor {
  /** @param {Board} board */
  constructor(board = new Board()) {
    /** @type {cam.Camera} */
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.width = 800;
    /** screen pixels on the left kept clear of pages (setInset) */
    this.left = 0;
    /** screen pixels the view may show above the first page and below the last (setEdgeRoom) */
    this.edgeRoom = null;
    this.height = 600;
    this.tool = 'pen';
    this.styles = {
      pen: { color: PEN_COLORS[0], size: SIZES.pen[1] },
      highlighter: { color: HIGHLIGHTER_COLORS[0], size: SIZES.highlighter[1] },
      text: { color: PEN_COLORS[0], size: SIZES.text[1] },
    };
    /** whole strokes, or the parts of them it passes over; radius in screen pixels */
    this.eraser = { mode: 'stroke', size: SIZES.eraser[1] };
    /** @type {Set<string>} */
    this.selection = new Set();
    /** items not to be drawn from the board (they are drawn live: being moved, or edited) */
    this.hidden = new Set();
    /** held space: the pointer pans whatever the tool */
    this.spacePan = false;
    /** @type {any} */
    this.gesture = null;
    /** @type {string[]} what was selected when the gesture began (see `abort`) */
    this.selectedBefore = [];
    /** where the pointer is, in world coordinates (for the eraser's ring) */
    this.pointer = null;
    /** laser trails: world points [x, y, …] and when they ended (null while drawn) */
    /** @type {{pts: number[], end: number|null}[]} */
    this.lasers = [];
    /** @type {Item[] | null} */
    this.clipboard = null;
    /** the text boxes that define the macros the copied text uses (math.js's definingBoxes),
     *  and those macros: pasted with it where the board it goes on does not have them */
    this.clipboardDefs = { boxes: [], macros: new Map() };
    this.pasteCount = 0;
    /** @type {Set<(kind: string, data?: any) => void>} */
    this.listeners = new Set();
    this.setBoard(board);
  }

  /**
   * Listen for 'view', 'live', 'tool', 'style', 'selection', 'history', 'hidden' (data: a box),
   * 'edit' (data: {item} or {x, y}: a text box to edit, or to start there) and 'rename'
   * (data: {item}: a frame whose name was clicked).
   */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind, data) { for (const fn of this.listeners) fn(kind, data); }

  setBoard(board, camera = null) {
    this.unlisten?.();
    this.board = board;
    this.gesture = null;
    this.selection = new Set();
    this.hidden = new Set();
    this.editingId = null;
    this.lasers = [];
    this.unlisten = board.onChange(() => {
      // what undo took away cannot stay selected
      const kept = [...this.selection].filter((id) => board.has(id));
      if (kept.length !== this.selection.size) { this.selection = new Set(kept); this.emit('selection'); }
      this.emit('history');
    });
    if (camera) this.camera = this.#limit({ ...camera });
    this.emit('view');
    this.emit('selection');
    this.emit('history');
  }

  setViewport(width, height) {
    this.width = width;
    this.height = height;
    // a board of pages keeps its limits in the new size (a page no narrower than the window)
    this.camera = this.#limit(this.camera);
    this.emit('view');
  }

  setCamera(c) { this.camera = this.#limit(c); this.emit('view'); }

  /**
   * The screen pixels on the left that the board's pages keep clear of (the pages pane, ui.js):
   * on a board of pages, the view is limited and pages fitted in the window less them.
   */
  setInset(left) {
    left = Math.max(0, Math.min(this.width / 2, left || 0));
    if (left === this.left) return;
    const nb = this.board.pages();
    // a page shown as wide as the window was: as wide as the room left now
    const fitted = nb && this.width && Math.abs(this.camera.zoom - fitPage(nb, 0, this.width - this.left, this.height).zoom) < 1e-6 * this.camera.zoom;
    const cy = this.camera.y + this.height / 2 / this.camera.zoom;
    this.left = left;
    if (fitted) this.setCamera(this.pageCamera(nb, this.currentPage(), { top: false, cy }));
    else this.setCamera(this.camera);
  }

  /**
   * Let the view go `above` screen pixels above the first page and `below` below the last
   * (null: the usual margin), for what is put there (ui.js: a ＋ clear of the controls).
   */
  setEdgeRoom(room) {
    const same = (a, b) => (a && b ? a.above === b.above && a.below === b.below : a === b);
    if (same(room, this.edgeRoom)) return;
    this.edgeRoom = room;
    this.setCamera(this.camera);
  }

  /** On a board of pages, the view keeps on them (pages.js), right of the inset. */
  #limit(c) {
    const nb = this.board.pages();
    if (!nb || !this.width) return c;
    return outOfArea(limitView(intoArea(c, this.left), nb, this.width - this.left, this.height, this.edgeRoom ?? undefined), this.left);
  }

  /** A camera showing page k of `nb` as wide as the room right of the inset (`fitPage`'s options). */
  pageCamera(nb, k, opts) {
    return outOfArea(fitPage(nb, k, this.width - this.left, this.height, opts), this.left);
  }

  // ---- tools ------------------------------------------------------------------

  setTool(tool) {
    if (!TOOL_NAMES.includes(tool) || tool === this.tool) return;
    this.tool = tool;
    // the frame tool keeps selected frames, for their handle
    if (tool === 'frame') {
      const frames = [...this.selection].filter((id) => this.board.get(id)?.kind === 'frame');
      if (frames.length !== this.selection.size) this.setSelection(frames);
    } else if (tool !== 'lasso') this.clearSelection();
    this.emit('tool');
    this.emit('live');
  }

  /** @param {'pen'|'highlighter'|'text'} tool @param {{color?: string, size?: number}} style */
  setStyle(tool, style) {
    Object.assign(this.styles[tool], style);
    this.emit('style');
  }

  /** @param {{mode?: 'stroke'|'partial', size?: number}} e */
  setEraser(e) {
    Object.assign(this.eraser, e);
    this.emit('style');
    this.emit('live');
  }

  // ---- pointer ----------------------------------------------------------------

  /** @param {PointerInput} e */
  pointerDown(e) {
    if (this.gesture) return;
    const [wx, wy] = cam.toWorld(this.camera, e.x, e.y);
    this.pointer = [wx, wy];
    // what was selected before: a gesture taken back gives it back
    this.selectedBefore = [...this.selection];
    const button = e.button ?? 0;
    if (button === 1 || this.tool === 'pan' || this.spacePan) {
      this.gesture = { kind: 'pan', last: [e.x, e.y] };
      this.emit('live');
      return;
    }
    // a pen's eraser end (or its eraser button) erases whatever the tool
    const penEraser = e.pointerType === 'pen' && (button === 5 || ((e.buttons ?? 0) & 32));
    if (button !== 0 && !penEraser) return;
    const tool = penEraser ? 'eraser' : this.tool;
    if (tool === 'pen' || tool === 'highlighter') {
      this.clearSelection();
      const { color, size } = this.styles[tool];
      this.gesture = {
        kind: 'draw', tool, color, size, pts: [],
        pen: e.pointerType === 'pen', p: 0.5, sx: wx, sy: wy, sp: [e.x, e.y], t: e.time ?? 0,
        // the clean shape drawn instead (Shift's line, or what holding still made of it)
        shape: null, shift: false, held: false, still: { x: e.x, y: e.y, t: e.time ?? 0 },
      };
      this.#addPoint(this.gesture, e, true);
    } else if (tool === 'eraser') {
      this.clearSelection();
      this.gesture = { kind: 'erase', group: newId(), last: [wx, wy] };
      this.#erase(wx, wy, wx, wy);
    } else if (tool === 'lasso') {
      const box = this.selectionBox();
      const handle = this.handleAt(e.x, e.y);
      if (handle === 'turn') {
        // the turning handle: turn about the middle of the selection
        const c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
        this.gesture = { kind: 'rotate', box, centre: c, from: Math.atan2(wy - c[1], wx - c[0]), rot: 0 };
        this.#setHidden(new Set(this.selection));
      } else if (handle === 'scale') {
        this.#startScale(box, wx, wy);
      } else {
        const at = this.lassoTarget(e.x, e.y);
        if (at?.frame) this.#pressLabel(at.frame, e, wx, wy);
        else if (at) {
          // a text box or a picture: take it and drag it at once, no lasso needed
          if (at.item) this.setSelection([at.item.id]);
          this.gesture = { kind: 'move', start: [wx, wy], dx: 0, dy: 0 };
          this.#setHidden(new Set(this.selection));
        } else {
          this.clearSelection();
          this.gesture = { kind: 'lasso', pts: [wx, wy] };
        }
      }
    } else if (tool === 'text') {
      const hit = this.movableAt(e.x, e.y);
      if (hit) {
        // a click on a text box edits it, a drag moves it (a picture too)
        this.gesture = { kind: 'press', item: hit, at: [e.x, e.y], start: [wx, wy] };
        return;
      }
      const nb = this.board.pages();
      if (nb && pageAt(nb, wx, wy) < 0) return; // text only on the pages
      this.emit('edit', { x: r2(wx), y: r2(wy - this.styles.text.size * 0.65) });
      return;
    } else if (tool === 'space') {
      // which way is not known yet: the first few pixels of the drag tell (pointerMove)
      this.gesture = { kind: 'space', start: [wx, wy], at: [e.x, e.y], axis: null, d: 0, ids: null };
    } else if (tool === 'frame') {
      const label = this.frameLabelAt(e.x, e.y);
      if (this.handleAt(e.x, e.y) === 'scale') this.#startScale(this.selectionBox(), wx, wy);
      else if (label) this.#pressLabel(label, e, wx, wy);
      else {
        this.clearSelection();
        this.gesture = { kind: 'frame', start: [wx, wy], end: [wx, wy] };
      }
    } else if (tool === 'laser') {
      this.gesture = { kind: 'laser', trail: { pts: [wx, wy], end: null } };
      this.lasers.push(this.gesture.trail);
    }
    this.emit('live');
  }

  /** @param {PointerInput} e */
  pointerMove(e) {
    const [wx, wy] = cam.toWorld(this.camera, e.x, e.y);
    this.pointer = [wx, wy];
    const g = this.gesture;
    if (!g) { if (this.tool === 'eraser') this.emit('live'); return; }
    switch (g.kind) {
      case 'pan':
        this.camera = this.#limit(cam.panBy(this.camera, e.x - g.last[0], e.y - g.last[1]));
        g.last = [e.x, e.y];
        this.emit('view');
        return;
      case 'draw': this.#addPoint(g, e, false); this.#drawShape(g, e); break;
      case 'erase': this.#erase(g.last[0], g.last[1], wx, wy); g.last = [wx, wy]; break;
      case 'lasso': g.pts.push(r2(wx), r2(wy)); break;
      case 'press':
        if (Math.hypot(e.x - g.at[0], e.y - g.at[1]) < DRAG_PX) return;
        // it is a drag: move the item, selected only while it moves
        this.selection = new Set([g.item.id]);
        this.gesture = { kind: 'move', start: g.start, dx: wx - g.start[0], dy: wy - g.start[1], only: true };
        this.#setHidden(new Set(this.selection));
        this.emit('selection');
        break;
      case 'label': {
        if (Math.hypot(e.x - g.at[0], e.y - g.at[1]) < DRAG_PX) return;
        // a drag: the frame moves with everything wholly inside it, and stays selected
        const f = this.board.get(g.frame.id);
        if (!f) { this.gesture = null; break; }
        this.selection = new Set([f.id, ...contents(f, this.board.query(f.bbox)).map((it) => it.id)]);
        this.gesture = { kind: 'move', start: g.start, dx: wx - g.start[0], dy: wy - g.start[1], after: [f.id] };
        this.#setHidden(new Set(this.selection));
        this.emit('selection');
        break;
      }
      case 'frame': g.end = [wx, wy]; break;
      case 'resize': g.end = [wx, wy]; break;
      case 'move': g.dx = wx - g.start[0]; g.dy = wy - g.start[1]; break;
      case 'space': this.#space(g, e, wx, wy); break;
      case 'scale': {
        const [ax, ay] = g.anchor, [cx, cy] = g.corner;
        const diag = (cx - ax) + (cy - ay);
        g.f = diag > 0 ? Math.min(g.hi, Math.max(g.lo, ((wx - g.start[0]) + (wy - g.start[1]) + diag) / diag)) : 1;
        break;
      }
      case 'rotate': {
        const [cx, cy] = g.centre;
        let deg = ((Math.atan2(wy - cy, wx - cx) - g.from) * 180) / Math.PI;
        deg = ((deg % 360) + 540) % 360 - 180; // −180 … 180
        const step = e.shift ? 15 : 90;
        const near = Math.round(deg / step) * step;
        g.rot = e.shift || Math.abs(deg - near) <= SNAP_DEG ? near : Math.round(deg * 10) / 10;
        break;
      }
      case 'laser': {
        const q = g.trail.pts;
        q.push(r2(wx), r2(wy));
        if (q.length > 2 * LASER_POINTS) q.splice(0, q.length - 2 * LASER_POINTS);
        break;
      }
    }
    this.emit('live');
  }

  /** @param {PointerInput | null} e */
  pointerUp(e) {
    if (!this.gesture) return;
    // the last move can still turn a press into a drag
    if (e) this.pointerMove(e);
    const g = this.gesture;
    this.gesture = null;
    if (g.kind === 'press') {
      if (!e) return; // taken away: no click
      const item = g.item.kind === 'text' ? this.board.get(g.item.id) : null;
      const [wx, wy] = g.start;
      if (!item) {
        // a click on a picture starts a text box there, but only on the pages (a picture
        // may lie partly off them)
        const nb = this.board.pages();
        if (nb && pageAt(nb, wx, wy) < 0) return;
      }
      this.emit('edit', item ? { item } : { x: r2(wx), y: r2(wy - this.styles.text.size * 0.65) });
      return;
    }
    if (g.kind === 'label') {
      // a click on a frame's name: it is selected, and renamed
      const f = this.board.get(g.frame.id);
      if (!e || !f) return;
      this.setSelection([f.id]);
      this.emit('rename', { item: f });
      return;
    }
    if (g.kind === 'frame') {
      const r = this.#frameRect(g);
      if (r) {
        const f = makeFrame({ ...r, name: defaultName(this.board.items.values()), order: nextOrder(this.board.items.values()), z: this.board.nextZ() });
        this.board.commit([], [f]);
        this.setSelection([f.id]);
      }
      this.emit('live');
      return;
    }
    if (g.kind === 'resize') {
      this.#setHidden(new Set(this.editingId ? [this.editingId] : []));
      const now = this.board.get(g.frame.id);
      const r = this.#resized(g);
      if (now && (r.w !== now.w || r.h !== now.h)) this.board.commit([now], [makeFrame({ ...now, w: r.w, h: r.h })]);
      this.emit('selection');
      this.emit('live');
      return;
    }
    if (g.kind === 'draw') {
      if (e) this.#addPoint(g, e, false, true);
      const pts = g.shape ?? g.pts;
      // on a board of pages, ink is kept only on them: cut at their edges
      const nb = this.board.pages();
      const pieces = !pts.length ? [] : nb ? clipToPages(pts, nb) : [pts];
      if (pieces.length) this.board.commit([], pieces.map((p) => makeStroke({ tool: g.tool, color: g.color, size: g.size, pts: p, z: this.board.nextZ() })));
    } else if (g.kind === 'lasso') {
      this.#finishLasso(g.pts);
    } else if (g.kind === 'move' || g.kind === 'scale' || g.kind === 'rotate') {
      const [f, tx, ty, rot] = this.#transformOf(g);
      const items = this.#selected();
      this.#setHidden(new Set(this.editingId ? [this.editingId] : []));
      if (f !== 1 || tx || ty || rot) this.board.commit(items, items.map((it) => transformItem(it, f, tx, ty, rot)));
      if (g.only) this.selection = new Set();
      if (g.after) this.selection = new Set(g.after.filter((id) => this.board.has(id)));
      this.emit('selection');
    } else if (g.kind === 'space') {
      this.#setHidden(new Set(this.editingId ? [this.editingId] : []));
      const d = r2(g.d);
      // what is there now (a peer may have changed it meanwhile), all as one step
      const items = g.ids && d ? [...g.ids].map((id) => this.board.get(id)).filter(Boolean) : [];
      if (items.length) this.board.commit(items, items.map((it) => (g.axis === 'x' ? translate(it, d, 0) : translate(it, 0, d))));
    } else if (g.kind === 'laser') {
      g.trail.end = e?.time ?? 0;
    }
    this.emit('live');
  }

  /** The gesture was taken away (the window lost the pointer): keep what was drawn. */
  pointerCancel() { this.pointerUp(null); }

  /**
   * Take back the gesture under way as if it never was (a finger that began it was the start
   * of a pinch): a stroke is not kept, what an eraser drag took is put back without a trace in
   * the history, a move, resize or turn is not made, a lasso is dropped, a laser trail goes,
   * and what was selected before is selected again.
   */
  abort() {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    if (g.kind === 'erase') this.board.takeBack(g.group);
    else if (g.kind === 'laser') this.lasers = this.lasers.filter((t) => t !== g.trail);
    if (g.kind === 'move' || g.kind === 'scale' || g.kind === 'rotate' || g.kind === 'space' || g.kind === 'resize') this.#setHidden(new Set(this.editingId ? [this.editingId] : []));
    const before = (this.selectedBefore ?? []).filter((id) => this.board.has(id));
    if (before.length !== this.selection.size || before.some((id) => !this.selection.has(id))) this.selection = new Set(before);
    this.emit('selection');
    this.emit('live');
  }

  // ---- space ------------------------------------------------------------------

  /**
   * Inserting or removing space: the first few pixels of the drag choose the way (mostly down
   * or up: a level line where it was pressed, and what lies wholly below it moves; mostly
   * sideways: an upright line, and what lies wholly right of it moves). What the line crosses
   * stays. From then on the drag only goes that way.
   */
  #space(g, e, wx, wy) {
    if (!g.axis) {
      const dx = e.x - g.at[0], dy = e.y - g.at[1];
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      g.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
      const k = g.axis === 'x' ? 0 : 1;
      g.ids = new Set(this.board.beyond(g.axis, g.start[k]).map((it) => it.id));
      // drawn live while they move, not from the board's tiles
      this.#setHidden(new Set([...this.hidden, ...g.ids]));
    }
    g.d = g.axis === 'x' ? wx - g.start[0] : wy - g.start[1];
  }

  // ---- frames -------------------------------------------------------------------

  /** The frame whose name is at screen point (x, y), if any. */
  frameLabelAt(x, y) {
    const [wx, wy] = cam.toWorld(this.camera, x, y);
    return labelAt(this.board.frames(), wx, wy, this.camera.zoom);
  }

  /**
   * What a press of the lasso at screen point (x, y) takes, its handles aside: the selection
   * ({selection: true}, inside its box), a text box or picture ({item}), a frame's name
   * ({frame}), or nothing (null: a lasso is drawn). Frames are drawn under everything, so
   * what covers a name is taken first. Selected frames alone are moved by their name: inside
   * them, the lasso takes what is on them.
   */
  lassoTarget(x, y) {
    const [wx, wy] = cam.toWorld(this.camera, x, y);
    const box = this.framesOnly() ? null : this.selectionBox();
    if (box && contains(inflate(box, SELECTION_PAD_PX / this.camera.zoom), wx, wy)) return { selection: true };
    const item = this.movableAt(x, y);
    if (item) return { item };
    const frame = this.frameLabelAt(x, y);
    return frame ? { frame } : null;
  }

  /** A press on a frame's name: a click renames it, a drag moves it (pointerMove). */
  #pressLabel(frame, e, wx, wy) {
    this.gesture = { kind: 'label', frame, at: [e.x, e.y], start: [wx, wy] };
  }

  /** The selection's resize handle: one frame is resized alone, anything else scaled. */
  #startScale(box, wx, wy) {
    const sel = this.#selected();
    if (sel.length === 1 && sel[0].kind === 'frame') this.gesture = { kind: 'resize', frame: sel[0], start: [wx, wy], end: [wx, wy] };
    // scale about the opposite corner
    else this.gesture = { kind: 'scale', anchor: [box[0], box[1]], corner: [box[2], box[3]], start: [wx, wy], f: 1, ...this.#scaleLimits() };
    this.#setHidden(new Set(this.selection));
  }

  /** The frame being drawn, {x, y, w, h}, or null while it is too small to be one. */
  #frameRect(g) {
    const [x0, y0] = g.start, [x1, y1] = g.end;
    const min = MIN_FRAME_PX / this.camera.zoom;
    const w = Math.min(MAX_FRAME_SIZE, r2(Math.abs(x1 - x0))), h = Math.min(MAX_FRAME_SIZE, r2(Math.abs(y1 - y0)));
    if (w < min || h < min) return null;
    return { x: r2(Math.min(x0, x1)), y: r2(Math.min(y0, y1)), w, h };
  }

  /** The frame being resized by its handle, as it would be now: its top-left corner stays. */
  #resized(g) {
    const f = g.frame, min = MIN_FRAME_PX / this.camera.zoom;
    const w = clamp(r2(f.w + g.end[0] - g.start[0]), Math.min(min, f.w), MAX_FRAME_SIZE);
    const h = clamp(r2(f.h + g.end[1] - g.start[1]), Math.min(min, f.h), MAX_FRAME_SIZE);
    return makeFrame({ ...f, w, h });
  }

  /** Give frame `id` a new name (a click on its name asked for it). */
  renameFrame(id, name) {
    const f = this.board.get(id);
    name = cleanName(name);
    if (f?.kind === 'frame' && name !== f.name) this.board.commit([f], [makeFrame({ ...f, name })]);
  }

  /** Move slide `id` to place `to` among the slides (frames.js), in one step. */
  moveSlide(id, to) {
    const changed = reorder(this.board.items.values(), id, to);
    if (changed.length) this.board.commit(changed.map((f) => f.id), changed);
  }

  // ---- shapes -------------------------------------------------------------------

  /**
   * When the pen, drawing, will have been held still long enough to make the stroke a shape
   * (in the pointer events' time), or null: ui.js calls `hold` then.
   */
  holdDue() {
    const g = this.gesture;
    return g?.kind === 'draw' && !g.held && !g.shift ? g.still.t + HOLD_MS : null;
  }

  /**
   * The pen is still held at `time`: if it has been held still long enough, the stroke is
   * shown as the shape it was meant as (a line, an arrow, a rectangle, an ellipse or a
   * triangle), and lifting the pen keeps the shape. Nothing changes when none fits. True when
   * it was made a shape.
   */
  hold(time) {
    const g = this.gesture;
    const due = this.holdDue();
    if (due === null || time < due) return false;
    g.held = true; // once per stop: moving on and stopping again tries again
    const z = this.camera.zoom;
    const box = pointsBBox(g.pts, 3);
    if (!box || Math.max(box[2] - box[0], box[3] - box[1]) * z < SHAPE_MIN_PX) return false;
    // the stroke trails the pointer (#addPoint): the shape ends where the pen is
    const pts = g.pts.slice();
    if (this.pointer) {
      const [x, y] = this.pointer, n = pts.length;
      if (n > 3 && Math.hypot(x - pts[n - 3], y - pts[n - 2]) < MIN_STEP_PX / z) { pts[n - 3] = r2(x); pts[n - 2] = r2(y); }
      else pts.push(r2(x), r2(y), pts[n - 1]);
    }
    const shape = recognize(pts);
    if (!shape) return false;
    g.shape = shapePoints(shape, this.#meanPressure(g.pts), SHAPE_STEP_PX / z);
    this.emit('live');
    return true;
  }

  #meanPressure(pts) {
    let sum = 0;
    for (let i = 2; i < pts.length; i += 3) sum += pts[i];
    return r2(sum / (pts.length / 3));
  }

  /** Shift draws a straight line; a shape made by holding still lasts until the pen moves on. */
  #drawShape(g, e) {
    if (Math.hypot(e.x - g.still.x, e.y - g.still.y) > HOLD_PX) {
      g.still = { x: e.x, y: e.y, t: e.time ?? g.still.t };
      if (g.held && !g.shift) g.shape = null;
      g.held = false;
    }
    if (e.shift) {
      // from where the stroke began to where the pen is, in 15° steps
      const a = [g.pts[0], g.pts[1]];
      const b = straightEnd(a, cam.toWorld(this.camera, e.x, e.y));
      // back at the start: no line (it would be drawn as nothing), the stroke as drawn
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) * this.camera.zoom >= MIN_STEP_PX;
      g.shape = long ? shapePoints({ kind: 'line', a, b }, this.#meanPressure(g.pts), SHAPE_STEP_PX / this.camera.zoom) : null;
      g.shift = true;
    } else if (g.shift) {
      // Shift let go: back to the stroke as drawn
      g.shape = null;
      g.shift = false;
      g.held = false;
      g.still = { x: e.x, y: e.y, t: e.time ?? g.still.t };
    }
  }

  /**
   * How far the selection can be resized, [lo, hi], so that what it holds stays within what a
   * board file may hold: strokes and text no thicker or bigger than the limits, pictures not
   * shrunk to nothing. Never so as to keep it from staying as it is.
   */
  #scaleLimits() {
    let lo = 0.05, hi = Infinity;
    for (const it of this.#selected()) {
      if (it.kind === 'stroke') hi = Math.min(hi, MAX_STROKE_SIZE / it.size);
      else if (it.kind === 'text') hi = Math.min(hi, MAX_TEXT_SIZE / it.size);
      else lo = Math.max(lo, 0.01 / Math.min(it.w, it.h));
    }
    return { lo: Math.min(1, lo), hi: Math.max(1, hi) };
  }

  /** A move, resize or turn as p ↦ f·R(rot)·p + t: [f, tx, ty, rot] (rot in degrees). */
  #transformOf(g) {
    if (g.kind === 'move') return [1, r2(g.dx), r2(g.dy), 0];
    if (g.kind === 'rotate') {
      // about the centre c: p ↦ R(p − c) + c
      const [cx, cy] = g.centre, r = (g.rot * Math.PI) / 180;
      const c = Math.cos(r), s = Math.sin(r);
      return [1, cx - (c * cx - s * cy), cy - (s * cx + c * cy), g.rot];
    }
    const f = Math.round(g.f * 1000) / 1000;
    return [f, r2(g.anchor[0] * (1 - f)), r2(g.anchor[1] * (1 - f)), 0];
  }

  /**
   * Which of the selection's handles are shown: with the lasso both (but no turning for frames
   * alone: they stay upright); with the frame tool, the resize handle of selected frames.
   */
  #handles() {
    if (!this.selection.size || (this.tool !== 'lasso' && this.tool !== 'frame')) return { scale: false, turn: false };
    const frames = this.framesOnly();
    return this.tool === 'lasso' ? { scale: true, turn: !frames } : { scale: frames, turn: false };
  }

  /** Whether what is selected is frames and nothing else. */
  framesOnly() { return this.#known().framesOnly; }

  /** The selection's handle under screen point (x, y), if any: 'turn' or 'scale'. */
  handleAt(x, y) {
    const shown = this.#handles();
    const box = shown.scale ? this.selectionBox() : null;
    if (!box) return null;
    const [wx, wy] = cam.toWorld(this.camera, x, y);
    const z = this.camera.zoom, h = HANDLE_PX / z, pad = SELECTION_PAD_PX / z;
    const [tx, ty] = this.#turnHandle(box);
    if (shown.turn && Math.hypot(wx - tx, wy - ty) <= h * 1.2) return 'turn';
    if (Math.abs(wx - (box[2] + pad)) <= h && Math.abs(wy - (box[3] + pad)) <= h) return 'scale';
    return null;
  }

  /** Where the turning handle of the selection's box is: above its middle. */
  #turnHandle(box) {
    const z = this.camera.zoom;
    return [(box[0] + box[2]) / 2, box[1] - (SELECTION_PAD_PX + TURN_PX) / z];
  }

  #selected() { return this.#known().items; }

  /**
   * The selected items bottom to top, their box and whether they are frames alone: worked out
   * again only when the selection (a new Set each time) or the board changed, as the pointer
   * asks for them at every move.
   */
  #known() {
    const k = this.#cache;
    if (k && k.selection === this.selection && k.board === this.board && k.version === this.board.version) return k;
    const items = [...this.selection].map((id) => this.board.get(id)).filter(Boolean).sort((a, b) => a.z - b.z);
    let box = null;
    for (const it of items) box = union(box, it.bbox);
    this.#cache = {
      selection: this.selection, board: this.board, version: this.board.version,
      items, box, framesOnly: items.length > 0 && items.every((it) => it.kind === 'frame'),
    };
    return this.#cache;
  }

  /** @type {{selection: Set<string>, board: Board, version: number, items: Item[], box: import('./geometry.js').BBox|null, framesOnly: boolean} | null} */
  #cache = null;

  /** The selected items, bottom to top: what a picture or file of the selection shows. */
  selectedItems() { return [...this.#selected()]; }

  #addPoint(g, e, first, last = false) {
    const [rx, ry] = cam.toWorld(this.camera, e.x, e.y);
    // a mouse's or a finger's stroke trails the pointer a little, which takes the jitter out
    // of it; a pen's is where the pen is: it does not shake, and trailing it would put the
    // line off its path (more so the fewer points the browser gives: iPad Safari's 60 a second)
    if (first || last || g.pen) { g.sx = rx; g.sy = ry; } else { g.sx += (rx - g.sx) * STREAMLINE; g.sy += (ry - g.sy) * STREAMLINE; }
    let target;
    if (g.pen) target = clamp(e.pressure ?? 0.5, 0.05, 1);
    else {
      // a mouse has no pressure: a fast line comes out a little thinner
      const dt = Math.max(1, (e.time ?? g.t + 16) - g.t);
      const speed = Math.hypot(e.x - g.sp[0], e.y - g.sp[1]) / dt; // px per ms
      target = first ? 0.5 : clamp(0.62 - speed * 0.08, 0.3, 0.62);
    }
    g.p += (target - g.p) * (g.pen ? 0.6 : 0.2);
    g.sp = [e.x, e.y];
    g.t = e.time ?? g.t + 16;
    const n = g.pts.length;
    const minStep = MIN_STEP_PX / this.camera.zoom;
    const [x, y] = last ? [rx, ry] : [g.sx, g.sy];
    if (n && Math.hypot(x - g.pts[n - 3], y - g.pts[n - 2]) < minStep) {
      if (last && n > 3) { g.pts[n - 3] = r2(x); g.pts[n - 2] = r2(y); }
      return;
    }
    g.pts.push(r2(x), r2(y), r2(g.p));
  }

  /** The eraser takes strokes only: text and pictures are deleted with the lasso. */
  #erase(x0, y0, x1, y1) {
    const r = this.eraser.size / this.camera.zoom;
    const rect = inflate([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)], r);
    const strokes = this.board.query(rect).filter((it) => it.kind === 'stroke');
    const group = this.gesture?.group;
    if (this.eraser.mode === 'partial') {
      const before = [], after = [];
      for (const it of strokes) {
        const pieces = eraseStroke(it, x0, y0, x1, y1, r);
        if (!pieces) continue;
        before.push(it);
        for (const pts of pieces) after.push(makeStroke({ ...it, id: newId(), pts }));
      }
      if (before.length) this.board.commit(before, after, group);
      return;
    }
    const hits = strokes.filter((it) => strokeHitsSweep(it, x0, y0, x1, y1, r));
    if (hits.length) this.board.commit(hits, [], group);
  }

  #finishLasso(poly) {
    if (poly.length < 6) return;
    const box = pointsBBox(poly);
    const ids = this.board.query(box).filter((it) => itemInLasso(it, poly)).map((it) => it.id);
    this.setSelection(ids);
  }

  #setHidden(set) {
    const box = this.board.bounds([...this.hidden, ...set]);
    this.hidden = set;
    if (box) this.emit('hidden', box);
  }

  // ---- what is drawn on top of the board -----------------------------------------

  /** What is drawn over the board: the stroke in progress, the lasso, a move, the laser… */
  live() {
    const g = this.gesture;
    const z = this.camera.zoom;
    const out = {
      stroke: null, lasso: null, space: null, frame: null, moving: null, selection: null, handle: null, turnHandle: null, turning: null, eraser: null,
      lasers: this.lasers, panning: g?.kind === 'pan',
    };
    if (g?.kind === 'draw') out.stroke = { tool: g.tool, color: g.color, size: g.size, pts: g.shape ?? g.pts };
    if (g?.kind === 'lasso') out.lasso = g.pts;
    if (g?.kind === 'frame') {
      // the frame being drawn, as a box from corner to corner (null while it is a click)
      const r = this.#frameRect(g);
      if (r) out.frame = { box: [r.x, r.y, r.x + r.w, r.y + r.h], name: defaultName(this.board.items.values()) };
    }
    if (g?.kind === 'space' && g.axis) {
      // the line (x or y = at) and how far what is beyond it has moved
      const d = r2(g.d), [tx, ty] = g.axis === 'x' ? [d, 0] : [0, d];
      out.space = { axis: g.axis, at: g.axis === 'x' ? g.start[0] : g.start[1], d };
      // only what is in sight: found through the index, in the view moved back by the drag
      const v = cam.viewRect(this.camera, this.width, this.height);
      const items = this.board.query([v[0] - tx, v[1] - ty, v[2] - tx, v[3] - ty]).filter((it) => g.ids.has(it.id));
      out.moving = { items, f: 1, tx, ty, rot: 0 };
    }
    const resizing = g?.kind === 'resize' ? this.#resized(g) : null;
    const box = resizing ? resizing.bbox : this.selectionBox();
    if (resizing) out.moving = { items: [resizing], f: 1, tx: 0, ty: 0, rot: 0 };
    if (box) {
      const transforming = g?.kind === 'move' || g?.kind === 'scale' || g?.kind === 'rotate';
      const [f, tx, ty, rot] = transforming ? this.#transformOf(g) : [1, 0, 0, 0];
      if (g?.kind === 'rotate') {
        // the box as it was, turned with the selection about its middle
        out.selection = g.box;
        out.turning = { centre: g.centre, rot };
      } else out.selection = [box[0] * f + tx, box[1] * f + ty, box[2] * f + tx, box[3] * f + ty];
      if (transforming) out.moving = { items: this.#selected(), f, tx, ty, rot };
      const pad = SELECTION_PAD_PX / z;
      const shown = this.#handles();
      if (shown.scale && g?.kind !== 'rotate') out.handle = [out.selection[2] + pad, out.selection[3] + pad, HANDLE_PX / z];
      // the turning handle, and the top of the box its stem starts from
      if (shown.turn) out.turnHandle = [...this.#turnHandle(out.selection), HANDLE_PX / z, out.selection[1] - pad];
    }
    if ((this.tool === 'eraser' || g?.kind === 'erase') && this.pointer && g?.kind !== 'pan') {
      out.eraser = [this.pointer[0], this.pointer[1], this.eraser.size / z];
    }
    return out;
  }

  /** Forget laser trails that have faded by `now`; true while some are still to be drawn. */
  pruneLasers(now) {
    this.lasers = this.lasers.filter((t) => t.end === null || now - t.end < LASER_FADE_MS);
    return this.lasers.length > 0;
  }

  // ---- text and pictures --------------------------------------------------------

  /** The topmost text box or picture under screen point (x, y), as drawn, if any. */
  movableAt(x, y) {
    const [wx, wy] = cam.toWorld(this.camera, x, y);
    const pad = 4 / this.camera.zoom;
    const hits = this.board.query([wx - pad, wy - pad, wx + pad, wy + pad]).filter((it) => it.kind === 'text' || it.kind === 'image');
    return drawOrder(hits).reverse().find((it) => covers(it, wx, wy, pad)) ?? null;
  }

  /** The topmost text box under screen point (x, y), if any. */
  textAt(x, y) {
    const [wx, wy] = cam.toWorld(this.camera, x, y);
    const pad = 4 / this.camera.zoom;
    const hits = this.board.query([wx - pad, wy - pad, wx + pad, wy + pad]).filter((it) => it.kind === 'text' && covers(it, wx, wy, pad));
    return hits[hits.length - 1] ?? null;
  }

  /**
   * A text box was edited (`old`), or written anew (`old` null). Empty text deletes it.
   * @param {import('./board.js').Text | null} old
   * @param {{x: number, y: number, text: string, size: number, color: string, w: number, h: number}} fields
   * @param {import('./board.js').Text[]} also  other text boxes changed with it, in the same
   *   step (measured again for the macros it defines)
   */
  commitText(old, fields, also = []) {
    if (this.board.readOnly) return null; // a view-only board: nothing is written
    const current = old ? this.board.get(old.id) : null;
    // no longer than a board file may hold (ui.js cuts it first, to measure what is kept)
    if (fields.text.length > MAX_TEXT) fields = { ...fields, text: fields.text.slice(0, MAX_TEXT) };
    if (!fields.text.trim()) {
      if (current) this.board.commit([current, ...also], also);
      return null;
    }
    if (current && current.text === fields.text && current.color === fields.color && current.size === fields.size) return current;
    // where the box is now (a peer may have moved it while it was written), as it is turned
    const at = current ? { x: current.x, y: current.y } : {};
    const item = makeText({ ...fields, ...at, w: r2(fields.w), h: r2(fields.h), rot: current?.rot ?? 0, id: current?.id, z: current?.z ?? this.board.nextZ() });
    this.board.commit([...(current ? [current] : []), ...also], [item, ...also]);
    return item;
  }

  /**
   * Put pictures on the board, side by side, around world point `at` (or the middle of the
   * view): at their own size on screen, but no bigger than most of the window.
   * @param {{asset: string, w: number, h: number}[]} pictures  w × h in pixels
   */
  insertImages(pictures, at = null) {
    if (!pictures.length || this.board.readOnly) return [];
    const z = this.camera.zoom;
    const gap = 16 / z;
    const sized = pictures.map(({ asset, w, h }) => {
      const k = Math.min(1, (this.width * 0.6) / w, (this.height * 0.6) / h) / z;
      return { asset, w: r2(w * k), h: r2(h * k) };
    });
    const total = sized.reduce((s, p) => s + p.w, 0) + gap * (sized.length - 1);
    const tallest = Math.max(...sized.map((p) => p.h));
    const view = cam.viewRect(this.camera, this.width, this.height);
    let [cx, cy] = at ?? [(view[0] + view[2]) / 2, (view[1] + view[3]) / 2];
    const nb = this.board.pages();
    if (nb) [cx, cy] = ontoPage(nb, cx, cy);
    let x = cx - total / 2;
    const items = sized.map((p) => {
      const it = makeImage({ ...p, x: r2(x), y: r2(cy - tallest / 2), z: this.board.nextZ() });
      x += p.w + gap;
      return it;
    });
    this.board.commit([], items);
    this.setTool('lasso');
    this.setSelection(items.map((it) => it.id));
    return items;
  }

  /**
   * Put a PDF's pages on the board as pictures `{asset, w, h}` (units: their own size, not
   * fitted to the view), one under another, the first one's middle at `at`, or else right of
   * all that is on the board (`besideBox`): a PDF is big, and covers nothing there. Each page
   * gets a frame of its rectangle named `names[k]`, its slides after those there are. One
   * step; they are selected. Returns the pictures, then the frames.
   */
  insertPages(pages, at = null, names = []) {
    if (!pages.length || this.board.readOnly) return [];
    if (this.board.pages()) return this.#pdfIntoPages(pages);
    const view = cam.viewRect(this.camera, this.width, this.height);
    const spots = pageLayout(pages, at ?? besideBox(this.board.bounds(), pages[0], view));
    const pictures = pages.map((p, k) => makeImage({ asset: p.asset, w: p.w, h: p.h, ...spots[k], z: this.board.nextZ() }));
    const first = nextOrder(this.board.items.values());
    const frames = pages.map((p, k) => makeFrame({ ...spots[k], w: p.w, h: p.h, name: cleanName(names[k] ?? `Page ${k + 1}`), order: first + k, z: this.board.nextZ() }));
    const items = [...pictures, ...frames];
    this.board.commit([], items);
    this.setTool('lasso');
    this.setSelection(items.map((it) => it.id));
    return items;
  }

  /**
   * A PDF's pages on a board of pages: as new pages after the one in view, each picture as
   * big as the page allows, in its middle. One step; the pictures are selected.
   */
  #pdfIntoPages(pages) {
    let nb = this.board.pages();
    const after = this.currentPage();
    const count = Math.min(pages.length, MAX_PAGES_LEFT(nb));
    if (!count) return [];
    const step = nb.h + NOTEBOOK_GAP;
    // what lies after the page in view moves down to make room
    const below = this.board.all().filter((it) => it.kind !== 'pages' && pageIndexAt(nb, (it.bbox[1] + it.bbox[3]) / 2) > after);
    const grown = makePages({ ...nb, n: nb.n + count });
    const pictures = pages.slice(0, count).map((p, k) => {
      const [x0, y0, x1, y1] = pageRect(grown, after + 1 + k);
      const f = Math.min((x1 - x0) / p.w, (y1 - y0) / p.h);
      const w = r2(p.w * f), h = r2(p.h * f);
      return makeImage({ asset: p.asset, w, h, x: r2((x0 + x1 - w) / 2), y: r2((y0 + y1 - h) / 2), z: this.board.nextZ() });
    });
    this.board.commit([nb, ...below], [grown, ...below.map((it) => translate(it, 0, count * step)), ...pictures]);
    this.setTool('lasso');
    this.setSelection(pictures.map((it) => it.id));
    return pictures;
  }

  // ---- pages ------------------------------------------------------------------

  /** The page in view (the one nearest the middle of the window), or -1 on an infinite board. */
  currentPage() {
    const nb = this.board.pages();
    if (!nb) return -1;
    const c = this.camera;
    return pageInView(nb, c.y, c.y + this.height / c.zoom);
  }

  /** Add an empty page at place `at` (0: before the first; n: after the last; by default after the one in view), and show it. */
  addPage(at = this.currentPage() + 1) {
    const nb = this.board.pages();
    if (!nb || this.board.readOnly) return;
    at = Math.max(0, Math.min(nb.n, at));
    const change = addPage(nb, at - 1, this.board.all(), { move: translate, remake: makePages });
    if (!change) return;
    this.board.commit(change.remove, change.add);
    this.setCamera(this.pageCamera(this.board.pages(), at));
  }

  /**
   * Delete page k (the one in view if not given) with what is on it (undo brings it back). The
   * page in view stays in view; if it was k, the one that takes its place is shown.
   */
  deletePage(k = this.currentPage()) {
    const nb = this.board.pages();
    if (!nb || this.board.readOnly || k < 0 || k >= nb.n) return;
    const cur = this.currentPage();
    const change = deletePage(nb, k, this.board.all(), { move: translate, remake: makePages });
    if (!change) return;
    this.clearSelection();
    this.board.commit(change.remove, change.add);
    const now = this.board.pages();
    if (k === cur) this.setCamera(this.pageCamera(now, Math.min(k, now.n - 1)));
    else if (k < cur && now.n < nb.n) this.setCamera({ ...this.camera, y: this.camera.y - (nb.h + NOTEBOOK_GAP) });
  }

  /** Move the page in view up (-1) or down (+1) a place, and keep it in view. */
  movePage(by) {
    const nb = this.board.pages();
    if (!nb || this.board.readOnly) return;
    const k = this.currentPage(), to = Math.max(0, Math.min(nb.n - 1, k + by));
    if (to === k) return;
    const change = movePage(nb, k, to, this.board.all(), { move: translate });
    if (change) this.board.commit(change.remove, change.add);
    // the view goes with the page
    this.setCamera({ ...this.camera, y: this.camera.y + (to - k) * (nb.h + NOTEBOOK_GAP) });
  }

  /** Show page k as wide as the window. */
  showPage(k) {
    const nb = this.board.pages();
    if (nb) this.setCamera(this.pageCamera(nb, Math.max(0, Math.min(nb.n - 1, k))));
  }

  // ---- selection --------------------------------------------------------------

  setSelection(ids) {
    this.selection = new Set(ids);
    this.emit('selection');
    this.emit('live');
  }

  clearSelection() {
    if (!this.selection.size) return;
    this.setSelection([]);
  }

  selectionBox() { return this.#known().box; }

  selectAll() {
    if (this.board.readOnly) return;
    this.setTool('lasso');
    this.setSelection([...this.board.items.values()].filter((it) => it.kind !== 'pages').map((it) => it.id));
  }

  deleteSelection() {
    if (!this.selection.size) return;
    this.board.commit([...this.selection], []);
    this.clearSelection();
  }

  copy() {
    if (!this.selection.size) return false;
    this.clipboard = [...this.#selected()];
    const boxes = definingBoxes(this.clipboard, this.board.items.values());
    this.clipboardDefs = { boxes, macros: collectMacros([...boxes, ...this.clipboard]) };
    this.pasteCount = 0;
    return true;
  }

  /** Cut: the first paste puts the items back where they were. */
  cut() { if (this.copy()) { this.pasteCount = -1; this.deleteSelection(); } }

  /** Paste the copied items: a little lower and to the right each time, or under the pointer
   *  when what was copied is out of sight. */
  paste(items = this.clipboard) {
    // on a view-only board nothing is pasted, and the tool stays (its lasso is not shown)
    if (!items?.length || this.board.readOnly) return;
    let b = null;
    for (const it of items) b = union(b, it.bbox);
    const view = cam.viewRect(this.camera, this.width, this.height);
    let dx, dy;
    if (items === this.clipboard && intersects(b, view)) {
      this.pasteCount++;
      dx = dy = (24 * this.pasteCount) / this.camera.zoom;
    } else {
      const [cx, cy] = this.pointer && contains(view, ...this.pointer) ? this.pointer : [(view[0] + view[2]) / 2, (view[1] + view[3]) / 2];
      dx = cx - (b[0] + b[2]) / 2;
      dy = cy - (b[1] + b[3]) / 2;
    }
    let copies = this.#copies(items, dx, dy);
    // the definitions the copied text uses come too, unless this board already gives it the
    // same look (as when it is pasted on the board it was copied from)
    const { boxes, macros } = this.clipboardDefs;
    if (items === this.clipboard && boxes.length && !sameLook(items, macros, collectMacros([...this.board.items.values(), ...copies]))) {
      copies = this.#copies([...boxes, ...items].sort((a, b) => a.z - b.z), dx, dy);
    }
    this.board.commit([], copies);
    this.setTool('lasso');
    this.setSelection(copies.map((c) => c.id));
  }

  /**
   * Restack the selection: 'front' and 'back' to the very top or bottom, 'forward' and
   * 'backward' past the next item it overlaps that this shows on the screen. Order within the
   * selection is kept.
   */
  restack(where) {
    const sel = this.#selected();
    if (!sel.length) return;
    const all = this.board.all();
    const others = all.filter((it) => !this.selection.has(it.id));
    const box = this.selectionBox();
    let zs;
    if (where === 'front') zs = sel.map(() => this.board.nextZ());
    else if (where === 'back') {
      const low = (all[0]?.z ?? 0) - sel.length - 1;
      zs = sel.map((_, k) => low + k);
    } else {
      const lo = sel[0].z, hi = sel[sel.length - 1].z;
      // frames are drawn under everything else whatever their z: past them, nothing would show
      const frames = sel.filter((it) => it.kind === 'frame').length;
      const overlapping = others.filter((it) => intersects(it.bbox, box) &&
        (frames === sel.length ? it.kind === 'frame' : frames > 0 || it.kind !== 'frame'));
      // just above `next`, or just below `prev`
      const past = (next) => {
        const after = others.find((it) => it.z > next.z);
        const top = after ? after.z : next.z + sel.length + 1;
        return sel.map((_, k) => next.z + ((top - next.z) * (k + 1)) / (sel.length + 1));
      };
      const under = (prev) => {
        const before = others.filter((it) => it.z < prev.z).pop();
        const bottom = before ? before.z : prev.z - sel.length - 1;
        return sel.map((_, k) => bottom + ((prev.z - bottom) * (k + 1)) / (sel.length + 1));
      };
      // the order the selection and what it overlaps are drawn in, the selection at `zs`: a
      // step that leaves it as it was (highlighter stays under ink between two pictures) is
      // not taken, and the next one is tried
      const near = new Set([...sel, ...overlapping].map((it) => it.id));
      // of the rest, only pictures change how those are drawn (they split drawOrder's runs):
      // leave the others out, so that each try is not a sort of the whole board
      const base = others.filter((it) => near.has(it.id) || it.kind === 'image');
      const shown = (zs) => {
        const moved = sel.map((it, k) => ({ ...it, z: zs[k] }));
        return drawOrder([...base, ...moved].sort((a, b) => a.z - b.z)).filter((it) => near.has(it.id)).map((it) => it.id).join(' ');
      };
      const now = shown(sel.map((it) => it.z));
      const forward = where === 'forward';
      const passed = forward ? overlapping.filter((it) => it.z > hi) : overlapping.filter((it) => it.z < lo).reverse();
      // A step within the run between two pictures, past an item of the other kind than all
      // the selection's (ink past highlighter, or highlighter past ink), changes nothing from
      // the step before: known without drawOrder, so that a selection that can go nowhere
      // does not try every item it overlaps.
      const mark = (it) => it.kind === 'stroke' && it.tool === 'highlighter';
      const kind = sel.every(mark) ? true : sel.every((it) => !mark(it) && it.kind !== 'image' && it.kind !== 'frame') ? false : null;
      const pictureZs = base.filter((it) => it.kind === 'image').map((it) => it.z);
      const runOf = (it) => {
        // the pictures under the selection once it is past `it`
        let lo = 0, hi = pictureZs.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (forward ? pictureZs[m] <= it.z : pictureZs[m] < it.z) lo = m + 1; else hi = m; }
        return lo;
      };
      zs = null;
      let run = -1;
      for (const it of passed) {
        const r = runOf(it);
        const same = run === r && kind !== null && it.kind !== 'image' && it.kind !== 'frame' && mark(it) !== kind;
        run = r;
        if (same) continue;
        const t = forward ? past(it) : under(it);
        if (shown(t) !== now) { zs = t; break; }
      }
      if (!zs) return;
    }
    // (never past the z peers and files take, whatever is already there)
    this.board.commit(sel, sel.map((it, k) => makeItem({ ...it, z: clampZ(zs[k]) })));
  }

  /** The text box being edited is not drawn (a text field stands in its place). */
  setEditing(id) {
    const set = new Set(this.hidden);
    if (this.editingId) set.delete(this.editingId);
    this.editingId = id;
    if (id) set.add(id);
    this.#setHidden(set);
  }

  /** Give the selected strokes and text `color`. */
  recolorSelection(color) {
    const items = this.#selected().filter((it) => 'color' in it && it.color !== color);
    if (items.length) this.board.commit(items, items.map((it) => makeItem({ ...it, color })));
  }

  /** New items like `items`, moved by (dx, dy), on top; frames among them as the last slides. */
  #copies(items, dx, dy) {
    let order = nextOrder(this.board.items.values());
    return items.map((it) => translate(makeItem({ ...it, id: newId(), z: this.board.nextZ(), ...(it.kind === 'frame' && { order: order++ }) }), dx, dy));
  }

  duplicate() {
    if (!this.selection.size || this.board.readOnly) return;
    const d = 24 / this.camera.zoom;
    const copies = this.#copies(this.#selected(), d, d);
    this.board.commit([], copies);
    this.setSelection(copies.map((c) => c.id));
  }

  // ---- history ----------------------------------------------------------------

  undo() { if (!this.gesture) this.board.undo(); }
  redo() { if (!this.gesture) this.board.redo(); }

  // ---- view -------------------------------------------------------------------

  /** A wheel event: scroll pans, Ctrl (or a pinch) zooms around the pointer. */
  wheel({ x, y, dx = 0, dy = 0, ctrl = false, shift = false, deltaMode = 0 }) {
    if (ctrl) {
      this.camera = this.#limit(cam.zoomAt(this.camera, x, y, cam.wheelZoomFactor(dy, deltaMode)));
    } else {
      const k = deltaMode === 1 ? 16 : deltaMode === 2 ? this.height : 1;
      // Shift turns a plain wheel sideways where the browser does not do so itself
      const [px, py] = shift && !dx ? [dy, 0] : [dx, dy];
      this.camera = this.#limit(cam.panBy(this.camera, -px * k, -py * k));
    }
    this.emit('view');
  }

  /** Fingers moved the view: pan by (dx, dy) screen pixels, then zoom by `factor` about (x, y). */
  moveView(dx, dy, x, y, factor = 1) { this.setCamera(cam.zoomAt(cam.panBy(this.camera, dx, dy), x, y, factor)); }

  zoomAround(x, y, factor) { this.setCamera(cam.zoomAt(this.camera, x, y, factor)); }
  zoomBy(factor) { this.setCamera(cam.zoomAt(this.camera, this.width / 2, this.height / 2, factor)); }
  zoomTo(zoom) { this.zoomBy(zoom / this.camera.zoom); }

  /** Show the selection, or the whole board, whole. */
  zoomToFit() {
    // a board of pages: the page in view, as wide as the window
    const nb = this.board.pages();
    if (nb && !this.selection.size) { this.setCamera(this.pageCamera(nb, this.currentPage())); return; }
    const b = this.selectionBox() ?? this.board.bounds();
    if (!b) { this.setCamera({ x: -this.width / 2, y: -this.height / 2, zoom: 1 }); return; }
    this.setCamera(cam.fit(b, this.width, this.height));
  }
}
