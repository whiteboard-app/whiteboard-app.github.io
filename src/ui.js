// The page: the only module that touches the DOM. It wires the browser's events to the
// editor, the editor to the renderer, and boards to the browser's storage.

import { Board, makeItem, makeText, makePages, plain, newId, changeBounds, MAX_TEXT, MAX_FRAME_NAME } from './board.js';
import { PAGE_FORMATS, MAX_PAGES as MAX_NOTEBOOK_PAGES, NOTEBOOK_GAP, pagesAround, fitPage, notebookOf, pageRect, pagesOf } from './pages.js';
import { collectMacros, sameMacros, macrosUsed, definingBoxes } from './math.js';
import { Editor, followEdit, PEN_COLORS, HIGHLIGHTER_COLORS, SIZES, LASER_POINTS } from './editor.js';
import { Renderer, rasterize, textPixels, labelPixels, picturePixels, pictureFits, blobPictureSize } from './render.js';
import { TextMeasure } from './textlayer.js';
import { toSVG, fromSVG, readAssets, boardBox, BACKGROUNDS, IMAGE_TYPES } from './svgfile.js';
import { boardPDF, pdfPages, shownOn, pdfImage, jpegInfo } from './pdf.js';
import { slideshowHTML } from './slideshow.js';
import { toScreen, toWorld, viewRect } from './camera.js';
import { boardFromHash, parseHash, hashFor, shareHash, fileName, selectionName } from './nav.js';
import { Replica, cmp, validVersion } from './sync.js';
import { Session } from './session.js';
import { RelayTransport, TabTransport, both } from './net.js';
import { relayFor, GITHUB_APP } from './config.js';
import { newSecrets, linkKey, passwordKey, passwordCheck, exportKey, signingKey, verifyingKey } from './crypto.js';
import { fit } from './camera.js';
import { pixelSize } from './geometry.js';
import { hsvToHex, hexToHsv, normalHex, wheelAt, wheelPoint, remember } from './colorwheel.js';
import * as store from './store.js';
import { Auth, AUTH_KEY, credentialStore, keepSignIn, signInReturn } from './auth.js';
import { GitHub, isConflict, isSafePath, isSafeRef, isOwner, isRepoName } from './github.js';
import { LIBRARY_FILE, inLibrary, folderOfPath, planPull, planPush, goneAfter, mergeSets, readLibraryFile, libraryFile } from './libsync.js';
import { merge3, fingerprint, restoreTo } from './merge.js';
import { SURFACES, inkOn, lookOf } from './surface.js';
import { versionLabel, newerBuild, UPDATE_EVERY_MS, UPDATE_GAP_MS } from './version.js';
import { Presenters, viewField } from './follow.js';
import { PALETTE, readColor, colorName, defaultColor, OwnColor, textOn, initials, readPresence, presenceFields, pickAvatars } from './people.js';
import { findText, boardMatches, fold } from './boardlist.js';
import { SORTS, normFolder, cleanSegment, folderOf, parentOf, folderName, crumbs, isWithin, allFolders, subfolders, sortBoards, countIn, movedFolder, copyName } from './library.js';
import { Touches } from './touch.js';
import { usedAssets, sweepDue, formatBytes } from './assets.js';
import { barFitsTop, leftRoom, roomAbove, GAP } from './layout.js';
import { slides, step, slideCamera, slideIn, slideAfter, slideMoved } from './frames.js';
import { isPDF, namedPDF, pageRaster, pageName, MAX_PAGES } from './pdfin.js';

const $ = (id) => document.getElementById(id);
const LAST = 'whiteboard:last';
const RECENT = 'whiteboard:colors';
const UNTITLED = 'Untitled board';

/** @type {Editor} */ let editor;
/** @type {Renderer} */ let renderer;
/** @type {TextMeasure} */ let texts;
/** @type {import('./store.js').BoardMeta | null} */ let meta = null;
/** unsaved changes: id → the item now, or null when it is gone */
const dirty = new Map();
let saveTimer = 0, viewTimer = 0, toastTimer = 0, thumbTimer = 0;
/** the open board changed since its picture (boards panel) was made; tries left at one still loading */
let thumbStale = false, thumbTries = 0;
let unhook = null;
let opening = Promise.resolve();

// ---- sharing state ----
/** this page's name in version stamps and among the peers: new for every page load */
const PEER = newId();
const NAME = 'whiteboard:name';
const COLOR = 'whiteboard:color'; // the colour chosen to be known by (people.js)
const SHARED = 'whiteboard:shared'; // [board id, when]: its share changed in another tab
const LINKED = 'whiteboard:linked'; // [board id, when]: its link to GitHub changed in another tab
const LOOK = 'whiteboard:look'; // [board id, when]: its name, surface or background changed in another tab
const DELETED = 'whiteboard:deleted'; // [board id, when]: another tab deleted it
const SWEPT = 'whiteboard:swept'; // when the pictures no board uses were last swept (assets.js)
/** @type {Replica} */ let replica = new Replica(PEER);
/** @type {Session | null} */ let session = null;
/** Counts disconnect() calls: a connect() that waited on its keys is stale when it changed. */
let connects = 0;
/** @type {RelayTransport | null} */ let relay = null;
let transport = null;
/** the others on this board: where their pointer is, in what colour */
const peerViews = new Map();
/** their laser trails, by `${peer}/${trail}` (the trails themselves, with their `peer`, are in editor.lasers) */
const remoteTrails = new Map();
/** who presents (follow.js) */
const presenters = new Presenters();
/** since when (performance.now()) this browser presents: the others follow its view; null when not */
let presenting = null, presentId = '';
/** the presentation followed here, `${peer}@${id}`, and the one stopped following (not followed again by itself) */
let following = null, declined = null;
/** the camera following last set: any other is the person looking around themselves */
let followCam = null;
let followShown = '';

// ---- theme --------------------------------------------------------------------

// the controls follow the board: light on paper, dark on the blackboard
localStorage.removeItem('whiteboard:theme'); // the switch it kept is gone

function applyTheme(surface) {
  const dark = surface === 'blackboard';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', lookOf(surface).fill);
  if (renderer) renderer.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || renderer.accent;
}
applyTheme('paper');

// ---- messages -----------------------------------------------------------------

function toast(text, ms = 4000) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---- a new version ------------------------------------------------------------

/** when the server was last asked; the newer version found, and the one put off with *later* */
let updateAsked = -Infinity, updateFound = null, updateDismissed = null;

/**
 * Is a newer version of the app out? The site's version.js says which commit it serves; a
 * page left open (or an app on a tablet, back from the background) is told, and offered a
 * reload. Asked of the server past every cache (the service worker answers offline with the
 * copy it has: this one, so nothing is said).
 */
async function checkForUpdate(force = false) {
  const now = performance.now();
  if (document.hidden || (!force && now - updateAsked < UPDATE_GAP_MS)) return;
  updateAsked = now;
  let text = '';
  try {
    const res = await fetch(new URL('src/version.js', location.href), { cache: 'no-store' });
    if (res.ok) text = await res.text();
  } catch { return; } // offline: ask again later
  updateFound = newerBuild(text);
  if (updateFound && updateFound !== updateDismissed) $('updateBar').hidden = false;
}

async function reloadForUpdate() {
  $('updateReload').disabled = true;
  finishEdit();
  await flush(); // what is drawn is kept before the page goes
  location.reload();
}

// ---- saving -------------------------------------------------------------------

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}

function scheduleViewSave() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    if (!meta) return;
    meta.camera = { ...editor.camera };
    store.putBoard({ ...meta }).catch(saveFailed);
  }, 800);
}

function saveFailed(err) {
  console.error(err);
  toast(`Could not save the board in this browser: ${err?.message ?? err}`, 8000);
}

/** Write what changed since the last save. */
async function flush() {
  clearTimeout(saveTimer);
  if (!meta || !dirty.size) return;
  const m = meta, batch = new Map(dirty);
  const removed = [], records = [];
  for (const [id, it] of batch) {
    if (it) records.push({ ...plain(it), v: replica.version(id) ?? [0, ''] });
    // a shared board (or one shared before: it may be again) remembers what was deleted, so
    // that an old copy cannot bring it back
    else if ((meta.share || meta.shared) && replica.tombs.has(id)) records.push({ id, del: true, v: replica.tombs.get(id) });
    else removed.push(id);
  }
  dirty.clear();
  m.updated = Date.now();
  m.camera = { ...editor.camera };
  try { await store.saveChange({ ...m }, removed, records); libSyncAfterSave(); } catch (err) {
    saveFailed(err);
    // not saved: the next save tries again, with each item as it is now (a later save may have
    // written a newer one under the newest stamp, which this old one must not then overwrite)
    if (meta === m) for (const id of batch.keys()) if (!dirty.has(id)) dirty.set(id, editor.board.items.get(id) ?? null);
  }
  if (meta === m && meta.github) updateGitHub();
}

// ---- board pictures (boards panel) ------------------------------------------------

/** The open board changed: make its picture once it has been left alone for a while. */
function scheduleThumb(ms = 4000) {
  thumbStale = true;
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(makeThumb, ms);
}

/** Make the open board's picture now, if it changed since the last one. */
async function makeThumb() {
  clearTimeout(thumbTimer);
  if (!meta || !thumbStale) return;
  thumbStale = false;
  const m = meta;
  try {
    let { canvas, complete } = renderer.thumbnail();
    const find = findText(editor.board.items.values());
    const encode = () => new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
    let blob;
    // a browser that will not let a canvas with text boxes (<foreignObject>) be read: without them
    try { blob = await encode(); } catch (err) {
      if (err?.name !== 'SecurityError') throw err;
      ({ canvas } = renderer.thumbnail({ text: false }));
      blob = await encode();
    }
    if (!blob) return;
    await store.putThumb({ id: m.id, blob, find, at: Date.now() });
    // pictures or text boxes were still being loaded: once more, a little later
    if (!complete && meta === m && !thumbStale && thumbTries-- > 0) scheduleThumb();
    if (libOpen()) showThumb(m.id, blob, find);
  } catch (err) {
    console.warn('board picture not made:', err);
  }
}

// ---- boards -------------------------------------------------------------------

const centred = () => ({ x: -innerWidth / 2, y: -innerHeight / 2, zoom: 1 });

function newMeta(id, name = UNTITLED, surface = 'paper') {
  const now = Date.now();
  return { id, name, created: now, updated: now, background: 'dots', surface, camera: centred() };
}

/**
 * Start an empty board: white (paper) or black (blackboard), infinite or of pages of `format`
 * (pages.js), on paper `background` (svgfile.js's BACKGROUNDS), called `name`; in the folder shown.
 */
async function newBoard({ surface = 'paper', format = '', background = 'dots', name = '' } = {}) {
  const id = newId();
  const m = { ...newMeta(id, name.trim() || UNTITLED, SURFACES.includes(surface) ? surface : 'paper'), ...placeHere() };
  if (BACKGROUNDS.includes(background)) m.background = background;
  const nb = PAGE_FORMATS[format] ? makePages(pagesAround(null, format)) : null;
  if (nb) m.camera = editor.pageCamera(nb, 0);
  await store.putBoard(m, { create: true });
  // its pages from the start, not a step undo would take back
  if (nb) await store.saveChange(m, [], [{ ...plain(nb), v: [0, ''] }]);
  location.hash = hashFor(id);
  toggleBoards(false);
}

// ---- a new board ---------------------------------------------------------------

/** local storage: the choices of the last board made ({surface, format, background}), offered again */
const NEW_CHOICES = 'whiteboard:newBoard';

function lastChoices() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(NEW_CHOICES) ?? '{}') ?? {}; } catch { /* the defaults */ }
  return {
    surface: SURFACES.includes(c.surface) ? c.surface : 'paper',
    format: c.format === '' || PAGE_FORMATS[c.format] ? c.format : '',
    background: BACKGROUNDS.includes(c.background) ? c.background : 'dots',
  };
}

/** The new board dialog: its name, kind (infinite or pages), colour and paper; made where the library is. */
function chooseNewBoard() {
  const d = $('newDialog');
  const form = $('newForm');
  const c = lastChoices();
  const pick = (name, value) => { for (const r of form.elements[name]) r.checked = r.value === value; };
  pick('newKind', c.format);
  pick('newSurface', c.surface);
  pick('newBg', c.background);
  $('newName').value = '';
  $('newWhere').textContent = lib.fav ? 'It goes into the library, starred.' : lib.folder ? `It goes into ${lib.folder}.` : 'It goes into the library.';
  const show = () => { d.dataset.surface = form.elements.newSurface.value; d.dataset.bg = form.elements.newBg.value; };
  show();
  form.onchange = show;
  $('newCancel').onclick = () => d.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    const choice = { surface: form.elements.newSurface.value, format: form.elements.newKind.value, background: form.elements.newBg.value };
    try { localStorage.setItem(NEW_CHOICES, JSON.stringify(choice)); } catch { /* not kept */ }
    const name = $('newName').value;
    d.close();
    newBoard({ ...choice, name }).catch(saveFailed);
  };
  d.showModal();
  $('newName').focus();
}

const surfaceOf = () => (SURFACES.includes(meta?.surface) ? meta.surface : 'paper');
/** A colour of ink as it shows on this board (surface.js). */
const shown = (color) => inkOn(color, surfaceOf());

/** Show the board white or black. */
function applySurface() {
  const s = surfaceOf();
  renderer.surface = s;
  document.body.classList.toggle('blackboard', s === 'blackboard');
  applyTheme(s);
  $('surface').value = s;
  renderer.invalidateAll();
  paneAllStale();
  if (editing) editing.el.style.color = shown(editing.color);
  updateToolbar();
}

function setSurface(s) {
  if (!meta || !SURFACES.includes(s) || s === surfaceOf()) return;
  meta.surface = s;
  applySurface();
  scheduleThumb(1000);
  saveLook().catch(saveFailed);
  if (meta.github) updateGitHub();
  libSyncAfterSave();
}

/** Open board `id`, making it if this browser has no such board. */
async function openBoard(id) {
  // a text being typed, or a stroke being drawn, goes to the board it was made on, and is saved
  finishEdit();
  finishRename();
  stopShow();
  editor.pointerCancel();
  $('pwDialog').close(); // the password asked for was the board left's (connect() asks again)
  await flush();
  await makeThumb(); // the board left
  holdOpen(id); // before its items are read: see isOpen
  let m = await store.getBoard(id);
  if (!m) { m = newMeta(id); await store.putBoard(m, { create: true }); }
  const items = [];
  const versions = new Map(), tombs = new Map();
  for (const r of await store.loadItems(id)) {
    if (r.del) { if (validVersion(r.v)) tombs.set(r.id, r.v); continue; }
    try { items.push(makeItem(r)); if (validVersion(r.v)) versions.set(r.id, r.v); } catch { /* a record this version cannot read */ }
  }
  const board = new Board(items);
  // stop the old board, and save what came to it while this one was loading
  unhook?.();
  unhook = null;
  disconnect();
  await flush();
  await makeThumb();
  dirty.clear();
  clearTimeout(thumbTimer);
  thumbStale = false;
  thumbTries = 2;
  meta = m;
  replica = new Replica(PEER, { versions, tombs });
  if (validVersion(m.nameV)) replica.see(m.nameV);
  unhook = board.onChange((change) => {
    const box = changeBounds(change);
    if (box) renderer.invalidate(box);
    if ([...change.removed, ...change.added].some(defines)) updateMacros();
    // stamped even with no session (a password board still locked), so that the change wins
    // over the old copies once it is connected
    if (!change.remote) { const entries = replica.local(change); session?.changed(entries); }
    else fetchMissing(change.added);
    for (const it of change.removed) dirty.set(it.id, null);
    for (const it of change.added) dirty.set(it.id, it);
    paneChanged(change);
    scheduleSave();
    scheduleThumb();
  });
  renderer.background = BACKGROUNDS.includes(m.background) ? m.background : 'dots';
  applySurface();
  paneKey = ''; // the pane's pictures are another board's
  editor.setBoard(board, m.camera ?? centred());
  macros = collectMacros(board.items.values());
  renderer.setMacros(macros);
  renderer.forgetBitmaps();
  renderer.invalidateAll();
  localStorage.setItem(LAST, id);
  showMeta();
  if (libOpen()) await fillBoardList();
  // a board from before pictures were kept (or from a file): one once its pictures are loaded
  if (!(await store.hasThumb(id).catch(() => true)) && meta === m) scheduleThumb(1500);
  updateGitHub();
  ghCheck();
  await connect();
}

function showMeta() {
  $('boardName').value = meta.name;
  $('background').value = renderer.background;
  document.title = `${meta.name} — Whiteboard`;
}

/** Open the board the address names, or the last one, or a new one. */
async function openFromHash() {
  const link = parseHash(location.hash);
  if (link?.share) { await joinFromLink(link.id, link.share); return; }
  let id = boardFromHash(location.hash);
  if (!id) {
    const last = localStorage.getItem(LAST);
    if (last && (await store.getBoard(last))) id = last;
    else id = (await store.listBoards())[0]?.id ?? newId();
    history.replaceState(null, '', hashFor(id));
  }
  if (meta?.id === id) return;
  await openBoard(id);
}

function navigate() {
  opening = opening.then(openFromHash).catch((err) => {
    console.error(err);
    toast(`Could not open the board: ${err?.message ?? err}`, 8000);
  });
}

// ---- the library ----------------------------------------------------------------
//
// Every board of this browser, full screen, in folders (library.js): a grid of the boards'
// pictures, the folders first, and the favourites in one place. Each has a ⋯ menu (open,
// rename, duplicate, move, delete); the star makes a board a favourite. Everything is drawn
// once (fillBoardList), and which folder is shown, or what a search finds, only hides and
// shows (filterBoardList). Folders with nothing in them are kept in local storage (FOLDERS).

const FOLDERS = 'whiteboard:folders', SORT = 'whiteboard:sort', AT_FOLDER = 'whiteboard:folder';
/** what the library shows: a folder ('' : the top), or the favourites */
let lib = { folder: '', fav: false };
/** the boards in the library as last read (fillBoardList) */
let libBoards = [];

const libOpen = () => !$('library').hidden;

function keptFolders() {
  try {
    const f = JSON.parse(localStorage.getItem(FOLDERS) ?? '[]');
    return Array.isArray(f) ? f.filter((x) => typeof x === 'string').map(normFolder).filter(Boolean) : [];
  } catch { return []; }
}
function keepFolders(list) {
  try { localStorage.setItem(FOLDERS, JSON.stringify([...new Set(list.map(normFolder).filter(Boolean))])); } catch { /* not kept while empty */ }
}
function sortBy() {
  try { const s = localStorage.getItem(SORT); return SORTS.includes(s) ? s : 'updated'; } catch { return 'updated'; }
}
/** Where a board made now goes: the folder shown (a favourite, if the favourites are). */
const placeHere = () => (!libOpen() ? {} : lib.fav ? { fav: true } : lib.folder ? { folder: lib.folder } : {});

/** blob: URLs of the pictures in the library, let go when it is filled again */
let thumbURLs = [];
/** each tile of the library: what it is and what it is found by */
const rowFind = new WeakMap();

/**
 * The image of thumbnail record `t`, if it may be shown. An .svg only if written here
 * (`checked`, fileThumb): one kept before was a repository's file as it was, which might hold
 * a picture too big to decode; that board gets its picture when opened.
 */
const thumbBlob = (t) => (t?.blob instanceof Blob && (t.blob.type !== 'image/svg+xml' || t.checked) ? t.blob : null);

/** A board's picture: its image, or a blank of its surface while it has none. */
function thumbEl(b, blob) {
  const box = document.createElement('span');
  box.className = `thumb ${b.surface === 'blackboard' ? 'blackboard' : 'paper'}`;
  if (blob) {
    const img = document.createElement('img');
    const url = URL.createObjectURL(blob);
    thumbURLs.push(url);
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    box.append(img);
  }
  return box;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A small drawing of lines (`d`: path data each) in a 24 × 24 box. */
function icon(...d) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const p of d) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', p);
    svg.append(path);
  }
  return svg;
}
const FOLDER_ICON = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const STAR_ICON = 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z';

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

function moreButton(what, onClick) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'icon more';
  more.title = `more for “${what}”: rename, move, delete…`;
  more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-haspopup', 'menu');
  more.textContent = '⋯';
  more.addEventListener('click', (e) => { e.stopPropagation(); onClick(more); });
  return more;
}

const boardsCount = (n) => (n === 1 ? '1 board' : `${n} boards`);

/** A folder's tile (or the favourites', `fav`): opened by a click, with its menu. */
function folderTile(path, n, fav = false) {
  const li = document.createElement('li');
  li.className = `folder${fav ? ' favs' : ''}`;
  rowFind.set(li, fav ? { kind: 'fav' } : { kind: 'folder', path });
  const name = fav ? 'Favourites' : folderName(path);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'open';
  open.title = `open “${name}”`;
  const pic = span('thumb foldericon', '');
  pic.append(icon(fav ? STAR_ICON : FOLDER_ICON));
  open.append(pic, span('name', name), span('when', boardsCount(n)));
  open.addEventListener('click', () => goFolder(fav ? '' : path, fav));
  li.append(open);
  if (!fav) li.append(moreButton(name, (btn) => folderMenu(path, btn)));
  return li;
}

/** A board's tile: its picture opens it; the star, and its menu. */
function boardTile(b, t) {
  const li = document.createElement('li');
  li.className = 'card';
  li.dataset.id = b.id;
  if (b.id === meta?.id) li.classList.add('current');
  const folder = folderOf(b);
  rowFind.set(li, { kind: 'board', name: b.name, find: typeof t?.find === 'string' ? t.find : '', folder, fav: !!b.fav });
  const open = document.createElement('a');
  open.className = 'open';
  open.href = hashFor(b.id);
  open.title = `open “${b.name}”`;
  open.addEventListener('click', () => toggleBoards(false));
  const when = new Date(b.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  open.append(thumbEl(b, thumbBlob(t)), span('name', b.name), span('when', when), span('where', folder ? `in ${folder.replaceAll('/', ' › ')}` : 'in the library'));
  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'icon star';
  star.setAttribute('aria-pressed', String(!!b.fav));
  star.title = b.fav ? 'a favourite: click to take it out' : 'make it a favourite';
  star.setAttribute('aria-label', star.title);
  star.append(icon(STAR_ICON));
  star.addEventListener('click', () => libAct(() => store.setPlace(b.id, { fav: !b.fav })));
  li.append(open, star, moreButton(b.name, (btn) => boardMenu(b, btn)));
  return li;
}

/** boards' text being read to be found by (fillBoardList): "none found" would be early */
let indexing = false;

/** Draw the library anew: every folder and board, then show the ones in view. */
async function fillBoardList() {
  const list = $('boardList');
  const [boards, thumbs] = await Promise.all([store.listBoards(), store.listThumbs().catch(() => new Map())]);
  for (const u of thumbURLs) URL.revokeObjectURL(u);
  thumbURLs = [];
  libBoards = boards;
  const folders = allFolders(boards, keptFolders());
  if (lib.folder && !folders.has(lib.folder)) lib.folder = ''; // gone (renamed in another tab, say)
  $('libSort').value = sortBy();
  const tiles = [];
  const favs = boards.filter((b) => b.fav).length;
  if (favs) tiles.push(folderTile('', favs, true));
  // the folders, each with those in it after it, by name
  const walk = (p) => { for (const f of subfolders(folders, p)) { tiles.push(folderTile(f, countIn(boards, f))); walk(f); } };
  walk('');
  for (const b of sortBoards(boards, sortBy())) tiles.push(boardTile(b, thumbs.get(b.id)));
  list.replaceChildren(...tiles);
  filterBoardList();
  // boards from before their text was kept to be found by (not opened since): read it now
  const missing = boards.filter((b) => !thumbs.has(b.id));
  if (missing.length && !indexing) indexBoards(missing);
}

/** Read the text of boards that have none kept to be found by, and keep it. */
async function indexBoards(boards) {
  indexing = true;
  filterBoardList();
  try {
    for (const b of boards) {
      const find = findText(await store.loadItems(b.id));
      await store.putFindText(b.id, find);
      for (const li of $('boardList').children) if (li.dataset.id === b.id && rowFind.has(li)) rowFind.get(li).find = find;
    }
  } catch (err) {
    console.warn('boards not indexed:', err);
  } finally {
    indexing = false;
    filterBoardList();
  }
}

/**
 * Show what is in view: the folders and boards of the folder shown (or the favourites), or,
 * while searching, every board found, wherever it is.
 */
function filterBoardList() {
  const q = $('boardSearch').value;
  const searching = fold(q) !== '';
  let shown = 0;
  for (const li of $('boardList').children) {
    const f = rowFind.get(li);
    if (!f) continue;
    let show;
    if (f.kind === 'fav') show = !searching && !lib.fav && !lib.folder;
    else if (f.kind === 'folder') show = !searching && !lib.fav && parentOf(f.path) === lib.folder;
    else show = searching ? boardMatches(q, f.name, f.find) : lib.fav ? f.fav : f.folder === lib.folder;
    li.hidden = !show;
    if (show) shown++;
  }
  $('library').classList.toggle('flat', searching || lib.fav);
  $('boardNone').hidden = !searching || shown > 0 || indexing;
  $('libEmpty').hidden = searching || shown > 0;
  showCrumbs(searching);
}

/** The path to the folder shown, each folder on it a button to go there. */
function showCrumbs(searching) {
  const parts = searching ? [{ name: 'Found', path: null }]
    : lib.fav ? [{ name: 'Library', path: '' }, { name: 'Favourites', path: null }]
      : crumbs(lib.folder);
  const out = [];
  parts.forEach((c, i) => {
    if (i) out.push(span('sep', '›'));
    if (i === parts.length - 1 || c.path === null) { out.push(span('here', c.name)); return; }
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = c.name;
    b.title = `go to “${c.name}”`;
    b.addEventListener('click', () => goFolder(c.path));
    out.push(b);
  });
  $('libCrumbs').replaceChildren(...out);
}

/** Show folder `path` (or the favourites). */
function goFolder(path, fav = false) {
  lib = { folder: path, fav };
  try { localStorage.setItem(AT_FOLDER, fav ? '' : path); } catch { /* the top, next time */ }
  if ($('boardSearch').value) $('boardSearch').value = '';
  hideMenu();
  filterBoardList();
  $('library').scrollTop = 0;
}

/** The open board's new picture, into its tile. */
function showThumb(id, blob, find) {
  for (const li of $('boardList').children) {
    if (li.dataset.id !== id) continue;
    const f = rowFind.get(li);
    if (f) f.find = find;
    const old = li.querySelector('.thumb');
    old?.replaceWith(thumbEl({ surface: surfaceOf() }, blob));
    const url = old?.querySelector('img')?.src;
    if (url) { URL.revokeObjectURL(url); thumbURLs = thumbURLs.filter((u) => u !== url); }
  }
  filterBoardList();
}

/** Enter in the search box: open the first board it finds. */
function openFirstFound(e) {
  if (e.key !== 'Enter') return;
  const li = [...$('boardList').children].find((el) => !el.hidden && el.dataset.id);
  if (li) { e.preventDefault(); location.hash = hashFor(li.dataset.id); toggleBoards(false); }
}

/** Do a change to the library, then draw it anew; say so if it failed. */
async function libAct(fn) {
  try { await fn(); } catch (err) { console.error(err); toast(`The library was not changed: ${err?.message ?? err}`, 8000); }
  await fillBoardList();
  scheduleLibSync(3000);
}

// the ⋯ menu

function showMenu(anchor, entries) {
  const m = $('libMenu');
  m.replaceChildren(...entries.map(([label, fn, danger]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    if (danger) b.className = 'danger';
    b.addEventListener('click', () => { hideMenu(); fn(); });
    return b;
  }));
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  m.style.top = `${r.bottom + 4 + h <= innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - h - 4)}px`;
  m.querySelector('button')?.focus();
}
function hideMenu() { $('libMenu').hidden = true; }

function boardMenu(b, btn) {
  showMenu(btn, [
    ['open', () => { location.hash = hashFor(b.id); toggleBoards(false); }],
    // a view link's name is the editors' (the name field is read-only too)
    ...(b.share && !b.share.d ? [] : [['rename…', () => renameBoard(b)]]),
    ['duplicate', () => duplicateBoard(b)],
    ['move to…', () => moveBoard(b)],
    [b.fav ? 'no longer a favourite' : 'make it a favourite', () => libAct(() => store.setPlace(b.id, { fav: !b.fav }))],
    ['delete…', () => removeBoard(b), true],
  ]);
}

function folderMenu(path, btn) {
  showMenu(btn, [
    ['open', () => goFolder(path)],
    ['rename…', () => renameFolder(path)],
    ['move to…', () => moveFolder(path)],
    ['delete…', () => deleteFolder(path), true],
  ]);
}

// what the menu does

async function renameBoard(b) {
  const name = prompt('The board’s new name:', b.name)?.trim();
  if (!name || name === b.name) return;
  if (b.id === meta?.id) { $('boardName').value = name; rename(); await fillBoardList(); return; }
  await libAct(async () => {
    // a name stamped past every change the board has seen, so that it wins when shared
    const r = new Replica(PEER);
    for (const it of await store.loadItems(b.id)) r.see(it.v);
    r.see(b.nameV);
    await store.putBoard({ ...b, name, nameV: r.tick(), updated: Date.now() });
    lookSaved(b.id);
  });
}

async function duplicateBoard(b) {
  if (b.id === meta?.id) await flush();
  const { share, shared, github, nameV, fav, ...rest } = b;
  const now = Date.now();
  const copy = { ...rest, id: newId(), name: copyName(b.name, libBoards.map((x) => x.name)), created: now, updated: now };
  await libAct(() => store.copyBoard(b.id, copy));
  toast(`“${copy.name}” made.`);
}

/** The folder chosen in the move dialog: '' for the top, null if none was. `not`: a folder it may not go into (with what is in it). */
function chooseFolder(what, not = null) {
  const sel = $('moveTo');
  const option = (value, label, disabled = false) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    o.disabled = disabled;
    return o;
  };
  const folders = [...allFolders(libBoards, keptFolders())];
  const tree = [];
  const walk = (p, depth) => { for (const f of subfolders(folders, p)) { tree.push([f, depth]); walk(f, depth + 1); } };
  walk('', 1);
  sel.replaceChildren(option('', 'Library (the top)'), ...tree.map(([f, d]) => option(f, `${'\u00a0\u00a0'.repeat(d)}${folderName(f)}`, not !== null && isWithin(f, not))), option('\n', '＋ a new folder…'));
  sel.value = lib.fav ? '' : lib.folder;
  if (sel.selectedOptions[0]?.disabled) sel.value = '';
  $('moveWhat').textContent = what;
  const d = $('moveDialog');
  return new Promise((resolve) => {
    const finish = (v) => { d.close(); $('moveOk').onclick = $('moveCancel').onclick = d.onclose = null; resolve(v); };
    $('moveOk').onclick = () => {
      if (sel.value !== '\n') return finish(sel.value);
      const name = cleanSegment(prompt(`The new folder’s name (in ${lib.folder || 'the library'}):`) ?? '');
      if (!name) return;
      const path = normFolder(lib.fav ? name : `${lib.folder}/${name}`);
      keepFolders([...keptFolders(), path]);
      finish(path);
    };
    $('moveCancel').onclick = () => finish(null);
    d.onclose = () => finish(null);
    d.showModal();
  });
}

async function moveBoard(b) {
  const to = await chooseFolder(`Move “${b.name}” to:`);
  if (to === null || to === folderOf(b)) { await fillBoardList(); return; }
  await libAct(() => store.setPlace(b.id, { folder: to }));
}

/** Folder `from` becomes `to`, with what is in it (moved, or renamed): folders kept, boards, and the view. */
async function refolder(from, to) {
  if (!to || to === from) return;
  await libAct(async () => {
    keepFolders(keptFolders().map((f) => movedFolder(f, from, to)));
    for (const b of libBoards) {
      const f = folderOf(b);
      if (isWithin(f, from)) await store.setPlace(b.id, { folder: movedFolder(f, from, to) });
    }
    if (!lib.fav && isWithin(lib.folder, from) && lib.folder) lib.folder = movedFolder(lib.folder, from, to);
  });
}

async function renameFolder(path) {
  const name = cleanSegment(prompt('The folder’s new name:', folderName(path)) ?? '');
  if (!name) return;
  const p = parentOf(path);
  await refolder(path, normFolder(p ? `${p}/${name}` : name));
}

async function moveFolder(path) {
  const to = await chooseFolder(`Move the folder “${folderName(path)}”, with what is in it, to:`, path);
  if (to === null) { await fillBoardList(); return; }
  await refolder(path, normFolder(to ? `${to}/${folderName(path)}` : folderName(path)));
}

async function deleteFolder(path) {
  const n = countIn(libBoards, path), up = parentOf(path);
  const there = up ? `“${folderName(up)}”` : 'the library';
  if (!confirm(n ? `Delete the folder “${folderName(path)}”? Its ${boardsCount(n)} are kept: they go to ${there}.` : `Delete the empty folder “${folderName(path)}”?`)) return;
  await libAct(async () => {
    keepFolders(keptFolders().filter((f) => !isWithin(f, path)));
    for (const b of libBoards) if (isWithin(folderOf(b), path)) await store.setPlace(b.id, { folder: up });
    if (!lib.fav && isWithin(lib.folder, path) && lib.folder) lib.folder = up;
  });
}

function newFolder() {
  const name = cleanSegment(prompt(`The new folder’s name (in ${lib.fav || !lib.folder ? 'the library' : `“${folderName(lib.folder)}”`}):`) ?? '');
  if (!name) return;
  const path = normFolder(lib.fav ? name : `${lib.folder}/${name}`);
  keepFolders([...keptFolders(), path]);
  lib = { folder: path, fav: false };
  try { localStorage.setItem(AT_FOLDER, path); } catch { /* the top, next time */ }
  fillBoardList();
}

async function removeBoard(b) {
  if (!confirm(`Delete the board “${b.name}”? This cannot be undone.`)) return;
  await dropBoard(b);
  await fillBoardList();
}

/**
 * Delete board `b` here. Its file in the library's repository goes at the next sync, unless
 * it went there already (`there`).
 */
async function dropBoard(b, { there = false } = {}) {
  const open = b.id === meta?.id;
  if (open) forget();
  await store.deleteBoard(b.id);
  // the other tabs that have it open leave it (the store would not save it again anyway)
  try { localStorage.setItem(DELETED, JSON.stringify([b.id, Date.now()])); } catch { /* they keep showing it */ }
  scheduleSweep(5000); // its pictures, if no other board uses them
  if (!there && inLibrary(b.github, libRepo) && b.github.sha) {
    setLibGone([...libGone().filter((d) => d.path !== b.github.path), { path: b.github.path, sha: b.github.sha }]);
    scheduleLibSync(3000);
  }
  if (open) {
    if (there) toast(`“${b.name}” was deleted on GitHub (in the library’s repository).`, 8000);
    await leaveDeleted(b.id);
  }
}

/** Stop saving the open board: it is being deleted. */
function forget() {
  dirty.clear(); clearTimeout(saveTimer); clearTimeout(viewTimer); clearTimeout(thumbTimer); thumbStale = false;
  // from now on nothing saves it again (a change from another tab, the camera's timer)
  meta = null;
  holdOpen(null);
}

/**
 * The board this tab has open (or is opening) holds a shared Web Lock, `whiteboard-open:<id>`,
 * until another is opened or the tab closes: a library sync leaves a board alone while any tab
 * holds it (isOpen), since that tab's editor would not see what the sync wrote to the store.
 */
let openLock = null;
function holdOpen(id) {
  if (openLock?.id === id) return;
  openLock?.release();
  openLock = null;
  if (!id || !navigator.locks) return;
  let release;
  const held = new Promise((r) => { release = r; });
  navigator.locks.request(`whiteboard-open:${id}`, { mode: 'shared' }, () => held).catch(() => {});
  openLock = { id, release };
}

/** Whether board `id` is open (or being opened) in a tab, this one included. */
async function isOpen(id) {
  if (meta?.id === id || openLock?.id === id) return true;
  if (!navigator.locks?.query) return false;
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].some((l) => l.name === `whiteboard-open:${id}`);
}

/** Open another board in place of the deleted board `id`. */
async function leaveDeleted(id) {
  if (localStorage.getItem(LAST) === id) localStorage.removeItem(LAST);
  history.replaceState(null, '', location.pathname + location.search);
  navigate();
  await opening;
}

/** Another tab deleted a board: leave it if it is open here. */
async function boardDeleted(e) {
  if (e.key !== DELETED) return;
  let id;
  try { [id] = JSON.parse(e.newValue); } catch { return; }
  if (meta?.id === id) {
    forget();
    toast('This board was deleted in another tab.');
    await leaveDeleted(id);
  }
  if (libOpen()) await fillBoardList();
}

/** Open or close the library (it covers the board). */
function toggleBoards(show = !libOpen()) {
  $('library').hidden = !show;
  $('boardsBtn').setAttribute('aria-expanded', String(show));
  if (!show) { hideMenu(); return; }
  try { lib = { folder: normFolder(localStorage.getItem(AT_FOLDER) ?? ''), fav: false }; } catch { /* the top */ }
  // the open board's picture as it is now, then the list
  makeThumb().finally(fillBoardList);
  showStorage();
  showLibSync();
  libSyncSoon();
}

/** How much this site keeps in this browser (boards, pictures, the app itself), if it can say. */
async function showStorage() {
  const used = (await navigator.storage?.estimate?.().catch(() => null))?.usage;
  $('storageUsed').textContent = Number.isFinite(used) ? ` (${formatBytes(used)} here)` : '';
}

// ---- pictures no board uses ----------------------------------------------------

let sweepTimer = 0;

/** Sweep the pictures (assets.js) `ms` from now, when the page is idle. */
function scheduleSweep(ms) {
  clearTimeout(sweepTimer);
  sweepTimer = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => sweep(), { timeout: 10000 });
    else sweep();
  }, ms);
}

/** The pictures this tab still holds: on the open board, in its undo and redo, copied. */
function heldAssets() {
  const held = usedAssets(editor.board.all());
  for (const step of [...editor.board.undoStack, ...editor.board.redoStack]) {
    usedAssets(step.before, held);
    usedAssets(step.after, held);
  }
  return usedAssets(editor.clipboard ?? [], held);
}

async function sweep() {
  try {
    const counts = await store.sweepAssets({ keep: heldAssets() });
    if (!counts) return; // the store waits for other tabs: next time
    try { localStorage.setItem(SWEPT, String(Date.now())); } catch { /* swept again next time */ }
    console.debug('pictures swept:', counts);
  } catch (err) {
    console.warn('sweeping the pictures:', err);
  }
}

function rename() {
  if (!meta || readOnly()) return;
  const name = $('boardName').value.trim() || UNTITLED;
  $('boardName').value = name;
  if (name === meta.name) return;
  meta.name = name;
  meta.nameV = replica.tick();
  meta.updated = Date.now();
  document.title = `${name} — Whiteboard`;
  const id = meta.id;
  store.putBoard({ ...meta }).then(() => lookSaved(id), saveFailed);
  session?.renamed();
  if (meta.github) updateGitHub();
  libSyncAfterSave();
}

// ---- sharing ------------------------------------------------------------------

const myName = () => localStorage.getItem(NAME) || 'Guest';
/** The colour chosen here (checked), or null. */
const chosenColor = () => readColor(localStorage.getItem(COLOR));
/** This browser's colour when none is chosen: picked when it connects, then kept (people.js). */
let own = new OwnColor(PEER);
/** This browser's colour as the others see it: the one chosen, or its own default. */
const myColor = () => own.get(chosenColor(), session?.peers ?? [], performance.now());

/** A peer's colour: the one they sent (checked in session.js), or one from their id. */
function colorFor(peer) {
  if (peer === PEER) return session?.color ?? myColor();
  return session?.peers.get(peer)?.color ?? defaultColor(peer);
}

const readOnly = () => !!(meta?.share && !meta.share.d);

/**
 * Save a board's record with its share (or without one): any other save keeps the share the
 * store has, so that a tab that has not seen the board shared cannot unshare it. The other
 * tabs are told, and take the new keys. `create`: put it even if it is not stored (a link to a
 * board new here); otherwise a board deleted meanwhile stays deleted.
 */
async function saveShare(m, create = false) {
  await store.putBoard({ ...m }, { share: true, create });
  try { localStorage.setItem(SHARED, JSON.stringify([m.id, Date.now()])); } catch { /* no storage: the other tabs learn on reload */ }
}

/** Another tab shared this board, stopped sharing it, or gave its password. */
async function shareChanged(e) {
  if (e.key !== SHARED || !meta) return;
  let id;
  try { [id] = JSON.parse(e.newValue); } catch { return; }
  if (id !== meta.id) return;
  const m = await store.getBoard(id);
  if (!m || meta?.id !== id) return;
  if (m.share) meta.share = m.share; else delete meta.share;
  if (m.shared) meta.shared = true;
  await connect();
}

/**
 * Save the open board's record with its surface and background as they are here: any other
 * save keeps those the store has (store.js's metaToPut), so that a tab that has not seen them
 * changed cannot put the old ones back. The other tabs are told.
 */
async function saveLook() {
  const id = meta.id;
  await store.putBoard({ ...meta }, { look: true });
  lookSaved(id);
}

/** Tell the other tabs that a board's name or look was saved: a tab with it open takes them. */
function lookSaved(id) {
  try { localStorage.setItem(LOOK, JSON.stringify([id, Date.now()])); } catch { /* no storage: the other tabs learn on reload */ }
}

/** Another tab renamed this board, or changed its surface or background. */
async function lookChanged(e) {
  if (e.key !== LOOK || !meta) return;
  let id;
  try { [id] = JSON.parse(e.newValue); } catch { return; }
  if (id !== meta.id) return;
  const m = await store.getBoard(id);
  if (!m || meta?.id !== id) return;
  // the newer name (as saving does); the look as stored
  if (validVersion(m.nameV) && cmp(m.nameV, meta.nameV ?? [0, '']) > 0) { meta.name = m.name; meta.nameV = m.nameV; replica.see(m.nameV); }
  const bg = BACKGROUNDS.includes(m.background) ? m.background : 'dots';
  if (bg !== renderer.background) { renderer.background = bg; renderer.request(); }
  if (m.background) meta.background = m.background; else delete meta.background;
  if ((m.surface ?? 'paper') !== surfaceOf()) { meta.surface = m.surface; applySurface(); scheduleThumb(1000); }
  showMeta();
  if (meta.github) updateGitHub();
}

/** Connect this board: to the other tabs always, to the relay when it is shared. */
async function connect() {
  disconnect();
  const m = meta, gen = connects;
  // a view link stays read-only even while its password has not been given
  editor.board.readOnly = readOnly();
  applyReadOnly();
  const keys = {};
  if (m.share) {
    try {
      const raw = m.share.key ?? m.share.pwKey;
      if (!raw) { askPassword(); updateShare(); return; }
      keys.key = await linkKey(raw);
      keys.verifier = await verifyingKey(m.share.pub);
      keys.signer = m.share.d ? await signingKey(m.share.d, m.share.pub) : null;
    } catch (err) {
      console.error(err);
      toast('The keys of this shared board are damaged: open its link again.', 8000);
      return;
    }
  }
  if (meta !== m || gen !== connects) return; // another board was opened, or connect() called again, meanwhile
  const tab = new TabTransport(`whiteboard:${m.id}`);
  relay = m.share ? new RelayTransport(`${relayFor(location)}/room/${m.id}`) : null;
  transport = both(tab, relay);
  // what a session gets after it was closed (another board opened) is not this board's
  const current = () => session === s;
  own = new OwnColor(PEER);
  const s = new Session({
    peer: PEER, name: myName(), color: myColor(), transport, ...keys,
    snapshot: () => replica.snapshot(editor.board.all()),
    apply: (entries) => {
      if (!current()) return;
      const { removed, added } = replica.remote(entries);
      editor.board.applyRemote(removed, added);
    },
    title: () => [meta.name, meta.nameV ?? [0, '']],
    onTitle: (t) => { if (current()) takeTitle(t); },
    getAsset: async (id) => {
      // only this board's pictures: the store holds every board's, private ones included
      if (!current() || !usedAssets(editor.board.items.values()).has(id)) return null;
      const b = await store.getAsset(id);
      return b ? { type: b.type, bytes: new Uint8Array(await b.arrayBuffer()) } : null;
    },
    putAsset: async (id, type, bytes) => {
      await store.putAsset({ id, blob: new Blob([bytes], { type }) });
      renderer.forgetBitmap(id);
    },
    onPeers: () => {
      if (!current()) return;
      // without a colour chosen, just come: another one, if someone here before has this one
      const mine = myColor();
      if (mine !== s.color) s.setName(myName(), mine);
      prunePeers();
      updateShare();
      if (presenting !== null) sendAwareness(true); // someone new: show them where to look
    },
    onAwareness: (peer, aw) => { if (current()) onAwareness(peer, aw); },
    onTrouble: (what) => {
      if (what !== 'unreadable' || !current()) { console.warn('sharing:', what); return; }
      // a password that passed the board's check is right: what cannot be read is someone
      // else's (an older share, another tab), not a reason to ask for the password again
      if (m.share?.check) { console.warn('sharing: a message that cannot be read'); return; }
      if (m.share?.password) {
        delete m.share.pwKey;
        saveShare(m).catch(saveFailed);
        toast('That password does not open this board.', 6000);
        connect();
      } else toast('The others\' messages cannot be read here: is the link complete?', 8000);
    },
  });
  session = s;
  const hello = () => { own.hello(performance.now()); return s.start(); };
  if (relay) {
    relay.onopen = hello;
    relay.onstatus = updateShare;
  }
  hello();
  fetchMissing(editor.board.all()); // pictures that did not come before
  updateShare();
}

function disconnect() {
  connects++;
  const s = session, t = transport;
  session = null; transport = null; relay = null;
  if (s) s.close().finally(() => t?.close()); else t?.close();
  peerViews.clear();
  for (const tr of remoteTrails.values()) tr.end ??= performance.now();
  remoteTrails.clear();
  renderer.peers = peerViews;
  presenters.clear();
  presenting = following = declined = null;
  updateShare();
  updateFollow();
}

/** A share link was opened: keep its keys with the board (not in the address), and open it. */
async function joinFromLink(id, share) {
  let m = await store.getBoard(id);
  if (!m) m = { ...newMeta(id, 'Shared board'), nameV: [0, ''] };
  const same = m.share?.pub === share.pub;
  m.share = {
    pub: share.pub, password: share.password,
    ...(share.key ? { key: share.key } : {}),
    ...(share.check ? { check: share.check } : {}),
    // an edit link may edit; a view link does not take that away from an edit link opened before
    ...(share.edit ? { d: share.edit } : same && m.share.d ? { d: m.share.d } : {}),
    ...(same && m.share.pwKey ? { pwKey: m.share.pwKey } : {}),
  };
  await saveShare(m, true); // (a board new here is made)
  history.replaceState(null, '', hashFor(id));
  if (meta?.id === id) { meta.share = m.share; await connect(); return; }
  await openBoard(id);
}

function askPassword() {
  const d = $('pwDialog');
  $('pwInput').value = '';
  if (!d.open) d.showModal();
  $('pwInput').focus();
}

async function submitPassword() {
  const pw = $('pwInput').value;
  if (!pw || !meta?.share || $('pwOpen').disabled) return; // Enter pressed again while it works
  $('pwOpen').disabled = true;
  const m = meta;
  try {
    const key = await exportKey(await passwordKey(pw, m.id));
    const check = await passwordCheck(key);
    if (meta !== m || !m.share) return; // another board opened meanwhile (or the share stopped)
    if (m.share.check && check !== m.share.check) {
      toast('That is not the password of this board.', 5000);
      $('pwInput').select();
      return;
    }
    m.share.pwKey = key;
  } finally { $('pwOpen').disabled = false; }
  $('pwDialog').close();
  await saveShare(meta);
  connect();
}

async function startSharing() {
  if (!meta || meta.share) return;
  const usePassword = $('sharePasswordOn').checked;
  const pw = $('sharePassword').value;
  if (usePassword && pw.length < 6) { toast('A password needs at least 6 characters.'); $('sharePassword').focus(); return; }
  const m = meta;
  await flush();
  const s = await newSecrets();
  const share = { pub: s.pub, d: s.d, password: usePassword };
  if (usePassword) {
    share.pwKey = await exportKey(await passwordKey(pw, m.id));
    share.check = await passwordCheck(share.pwKey);
  }
  else share.key = s.key;
  if (meta !== m || meta.share) return; // clicked twice, or another board opened meanwhile
  meta.share = share;
  // this board's name wins over "Shared board" in the browsers that join
  meta.nameV = replica.tick();
  await saveShare(m);
  $('sharePassword').value = '';
  if (meta !== m) return; // another board opened while it was saved
  await connect();
  if (meta === m) copyLink(true);
}

async function stopSharing() {
  if (!meta?.share) return;
  const viewer = readOnly();
  const q = viewer
    ? 'Leave this board? Its copy stays in this browser, but no longer changes with the others.'
    : 'Stop sharing in this browser? Its copy stays here; the others keep theirs, and can go on with the link they have.';
  if (!confirm(q)) return;
  delete meta.share;
  meta.shared = true; // its deletions are still remembered (flush)
  editor.board.readOnly = false;
  await saveShare(meta);
  await connect();
}

function shareLink(edit) {
  return location.origin + location.pathname + shareHash(meta.id, { ...meta.share, key: meta.share.key, d: meta.share.d }, edit);
}

async function copyLink(edit) {
  const link = shareLink(edit);
  try {
    await navigator.clipboard.writeText(link);
    toast(edit ? 'The link to edit is copied: anyone with it can change the board.' : 'The view-only link is copied.');
  } catch {
    prompt('Copy the link:', link);
  }
}

function takeTitle([name, v]) {
  if (!meta || !replica.accepts(v) || cmp(v, meta.nameV ?? [0, '']) <= 0) return;
  meta.name = name;
  meta.nameV = v;
  replica.take(v);
  store.putBoard({ ...meta }).catch(saveFailed);
  showMeta();
}

/** Ask the others for the pictures among `items` this browser does not have. */
async function fetchMissing(items) {
  const s = session, want = [];
  for (const it of items) if (it.kind === 'image' && !want.includes(it.asset) && !(await store.getAsset(it.asset))) want.push(it.asset);
  if (want.length && session === s) s?.want(want);
}

// what the others point at
const r2 = (v) => Math.round(v * 100) / 100;
const point = (c) => Array.isArray(c) && c.length === 2 && c.every((v) => typeof v === 'number' && Number.isFinite(v));

function onAwareness(peer, aw) {
  if (!aw || typeof aw !== 'object') { presenters.drop(peer); updateFollow(); return; }
  presenters.seen(peer, aw.v, performance.now());
  updateFollow();
  const v = peerViews.get(peer) ?? {};
  v.color = colorFor(peer);
  v.ink = textOn(v.color);
  v.name = session?.peers.get(peer)?.name || 'Guest';
  v.cursor = point(aw.c) ? aw.c : null;
  const { view, busy } = readPresence(aw);
  v.view = view;
  const was = v.busy;
  v.busy = busy;
  peerViews.set(peer, v);
  if (was !== busy) updatePeople();
  const l = aw.l && typeof aw.l === 'object' && typeof aw.l.id === 'string' ? aw.l : null;
  const key = l ? `${peer}/${l.id.slice(0, 20)}` : null;
  // a trail of theirs this message does not go on with has ended (its end may have been lost)
  for (const [k, t] of remoteTrails) if (t.peer === peer && k !== key) { t.end ??= performance.now(); remoteTrails.delete(k); }
  if (l) {
    let t = remoteTrails.get(key);
    // (its last points only: a trail is not longer than that here)
    const p = Array.isArray(l.p) && l.p.length % 2 === 0 ? l.p.slice(-2 * LASER_POINTS) : null;
    if (p?.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      if (!t) { t = { pts: [], end: null, color: v.color, peer }; remoteTrails.set(key, t); editor.lasers.push(t); }
      t.pts = p;
    }
    if (l.end && t) { t.end = performance.now(); remoteTrails.delete(key); }
  }
  renderer.peers = peerViews;
  renderer.request();
}

/** Forget the pointers and trails of those who have gone. */
function prunePeers() {
  const here = session?.peers ?? new Map();
  for (const [id, v] of peerViews) {
    if (!here.has(id)) peerViews.delete(id);
    else { v.color = colorFor(id); v.ink = textOn(v.color); } // a new colour, perhaps
  }
  for (const [key, t] of remoteTrails) if (!here.has(t.peer)) { t.end ??= performance.now(); remoteTrails.delete(key); }
  presenters.keepOnly(here);
  updateFollow();
  renderer.request();
}

// ---- presenting and following ----

const peerName = (peer) => session?.peers.get(peer)?.name || 'Guest';

/** Who presents now, as seen here: this browser too, while it presents. */
function presenter() {
  return session ? presenters.current(presenting !== null ? { peer: PEER, start: presenting } : null) : null;
}

/**
 * After anything that may change who presents or what they show: follow them (a new
 * presentation by itself, unless this one was stopped following), and show the bar.
 */
function updateFollow() {
  let p = presenter();
  if (presenting !== null && p && p.peer !== PEER) {
    // someone started after this browser: they present now
    presenting = null;
    toast(`${peerName(p.peer)} is presenting now.`);
    sendAwareness(true);
    p = presenter();
  }
  const other = p && p.peer !== PEER && 'rect' in p ? p : null;
  const key = other ? `${other.peer}@${other.id ?? other.start}` : null;
  if (key !== following && key !== declined) following = key;
  else if (key !== following) following = null;
  // the presenter's view, unless a gesture is under way here: it would jump under the pen
  // (the gesture's end comes back here)
  let partly = false;
  if (other && following && !editor.gesture) {
    const c = fit(other.rect, innerWidth, innerHeight, 0, Infinity);
    // beyond the least or the most zoom, only the middle of their view fits in this window
    partly = c.zoom > 1.001 * Math.min(innerWidth / (other.rect[2] - other.rect[0]), innerHeight / (other.rect[3] - other.rect[1]));
    const now = editor.camera;
    if (Math.abs(c.zoom - now.zoom) > 1e-9 || Math.abs(c.x - now.x) * now.zoom > 0.5 || Math.abs(c.y - now.y) * now.zoom > 0.5) {
      followCam = c;
      editor.setCamera(c);
    }
    followCam = editor.camera;
  }
  // the peer list shows who presents, and offers to follow them
  const shown = `${p?.peer}@${p?.start}/${following}`;
  if (shown !== followShown) { followShown = shown; updateShare(); }
  const bar = $('followBar');
  bar.hidden = !p;
  if (!p) return;
  bar.classList.toggle('following', !!following);
  $('followDot').style.background = colorFor(p.peer);
  $('followText').textContent = p.peer === PEER ? 'You are presenting: the others follow your view'
    : following ? `Following ${peerName(p.peer)}${partly ? ' (their view is too big to show whole here)' : ''}` : `${peerName(p.peer)} is presenting`;
  const btn = $('followBtn');
  btn.textContent = p.peer === PEER || following ? 'stop' : 'follow';
  btn.title = p.peer === PEER ? 'stop presenting' : following ? 'stop following: look around yourself' : `follow ${peerName(p.peer)}'s view`;
}

/** Start or stop presenting: the others' windows follow this one. */
function togglePresent() {
  if (!session) return;
  presenting = presenting === null ? performance.now() : null;
  presentId = newId(8);
  sendAwareness(true);
  updateFollow();
  updateShare();
}

function followPresenter() {
  declined = null;
  following = null;
  updateFollow();
}

function stopFollowing() {
  declined = following;
  following = null;
  updateFollow();
}

/** The bar's button: stop presenting, stop following, or follow again. */
function followButton() {
  const p = presenter();
  if (p?.peer === PEER) togglePresent();
  else if (following) stopFollowing();
  else followPresenter();
}

const WHERE_MS = 500; // the view is sent this long after it stops moving
let lastAware = 0, awareTimer = 0, whereTimer = 0, myTrail = null;
const trailIds = new WeakMap();
/** Tell the others where this pointer is (at most 20 times a second), and the laser. */
function sendAwareness(force = false) {
  if (!session || !session.peers.size) return;
  const now = performance.now();
  clearTimeout(awareTimer);
  if (!force && now - lastAware < 50) { awareTimer = setTimeout(() => sendAwareness(true), 50); return; }
  lastAware = now;
  clearTimeout(whereTimer); // this one says where this window looks
  const aw = { c: editor.pointer ? editor.pointer.map(r2) : null };
  const g = editor.gesture;
  if (g?.kind === 'laser') {
    if (!trailIds.has(g.trail)) trailIds.set(g.trail, newId(8));
    myTrail = g.trail;
    aw.l = { id: trailIds.get(g.trail), p: g.trail.pts };
  } else if (myTrail) {
    aw.l = { id: trailIds.get(myTrail), p: myTrail.pts, end: true };
    myTrail = null;
  }
  Object.assign(aw, presenceFields(viewRect(editor.camera, editor.width, editor.height), g?.kind === 'draw' || g?.kind === 'erase'));
  if (presenting !== null) aw.v = viewField(viewRect(editor.camera, editor.width, editor.height), presenting, performance.now(), presentId);
  session.aware(aw);
}

/** The toolbar of someone who may only look: the hand and the laser. */
function applyReadOnly() {
  const ro = readOnly();
  document.body.classList.toggle('readonly', ro);
  if (ro && !['pan', 'laser'].includes(editor.tool)) editor.setTool('pan');
  $('boardName').readOnly = ro;
}

function updateShare() {
  const btn = $('shareBtn');
  if (!btn || !meta) return;
  updatePeople();
  const shared = !!meta.share;
  const others = session ? [...session.peers.values()] : [];
  const status = !shared ? 'off' : !session ? 'locked' : relay?.status ?? 'connecting';
  btn.dataset.status = status;
  $('shareLabel').textContent = !shared ? 'share' : status === 'locked' ? 'locked' : readOnly() ? `view only${others.length ? ` · ${others.length + 1}` : ''}` : `shared${others.length ? ` · ${others.length + 1}` : ''}`;
  btn.title = !shared ? 'share this board' : { open: 'shared: connected', connecting: 'shared: connecting…', offline: 'shared: cannot reach the relay; trying again', locked: 'shared: needs the password' }[status] ?? '';
  $('shareOff').hidden = shared;
  $('shareOn').hidden = !shared;
  if (!shared) return;
  $('shareStatus').textContent = {
    open: others.length ? 'Connected. Here now:' : 'Connected. No one else is here now.',
    connecting: 'Connecting…',
    offline: 'Cannot reach the relay; trying again. What you draw is kept, and goes out when it is back.',
    locked: 'This board needs its password.',
  }[status] ?? '';
  const list = $('sharePeers'), pr = presenter();
  list.replaceChildren(...(status === 'open' ? [[PEER, { name: `${myName()} (you)` }], ...(session?.peers ?? [])] : []).map(([id, p]) => {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'peerdot';
    dot.style.background = colorFor(id);
    li.append(dot, document.createTextNode(p.name || 'Guest'));
    if (id !== PEER && p.view) li.append(document.createTextNode(' · view only'));
    if (id === pr?.peer) {
      li.append(document.createTextNode(' · presenting'));
      if (id !== PEER && !following) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'linkish';
        b.textContent = 'follow';
        b.title = `follow ${p.name || 'Guest'}'s view`;
        b.addEventListener('click', followPresenter);
        li.append(document.createTextNode(' '), b);
      }
    }
    return li;
  }));
  $('presentBtn').hidden = status !== 'open';
  $('presentBtn').textContent = presenting !== null ? 'stop presenting' : 'present: others follow my view';
  $('editLinkRow').hidden = readOnly();
  $('sharePwNote').hidden = !meta.share.password;
  $('shareStop').textContent = readOnly() ? 'leave this board' : 'stop sharing here';
  $('readOnlyNote').hidden = !readOnly();
}

function toggleShare(show = $('sharePanel').hidden) {
  $('sharePanel').hidden = !show;
  $('shareBtn').setAttribute('aria-expanded', String(show));
  if (show) { $('myName').value = myName(); updateColors(); updateShare(); }
}

// ---- who is here: avatars by the share button, and the colour chosen ----

let peopleShown = '';
/** Avatars of those here (and of this browser), while connected with others; a click goes to them. */
function updatePeople() {
  const row = $('people');
  const on = !!(meta?.share && session && relay?.status === 'open' && session.peers.size);
  if (!on) { if (!row.hidden) { row.hidden = true; row.replaceChildren(); peopleShown = ''; } return; }
  const pr = presenter();
  const person = (id, p) => ({
    id, name: p.name || 'Guest', color: colorFor(id), view: id === PEER ? readOnly() : !!p.view,
    busy: id !== PEER && !!peerViews.get(id)?.busy, presenting: id === pr?.peer,
  });
  const others = [...session.peers].map(([id, p]) => person(id, p));
  const me = person(PEER, { name: myName() });
  // a narrow window: two places, oneself left out (the share button's label goes: app.css)
  const narrow = innerWidth <= 640;
  const { shown, more } = pickAvatars(others, narrow ? null : me, { max: narrow ? 2 : innerWidth <= 900 ? 3 : 6, first: pr?.peer ?? null });
  const key = JSON.stringify([shown, more]);
  if (key === peopleShown && !row.hidden) return;
  peopleShown = key;
  row.hidden = false;
  const els = shown.map((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar';
    b.classList.toggle('me', p.id === PEER);
    b.classList.toggle('busy', p.busy);
    b.classList.toggle('presenting', p.presenting);
    b.textContent = initials(p.name);
    b.style.setProperty('--c', p.color); // checked: readColor's #rrggbb
    b.style.color = textOn(p.color);
    const notes = [p.id === PEER && 'you', p.presenting && 'presenting', p.view && 'view only', p.busy && 'drawing'].filter(Boolean);
    const what = p.id === PEER ? 'your name and colour: in the share panel' : p.presenting && !following ? 'click to follow their view' : 'click to go where they are';
    b.title = `${p.name}${notes.length ? ` (${notes.join(', ')})` : ''}\n${what}`;
    b.setAttribute('aria-label', `${p.name}${notes.length ? `, ${notes.join(', ')}` : ''}`);
    b.dataset.peer = p.id;
    return b;
  });
  if (more) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar more';
    b.textContent = `+${more}`;
    b.title = `${more} more here: see them all in the share panel`;
    els.splice(shown.at(-1)?.id === PEER ? els.length - 1 : els.length, 0, b);
  }
  row.replaceChildren(...els);
}

/** Go to where someone is: follow them if they present, else fit their window's view, or their pointer. */
function goToPeer(peer) {
  if (!session || peer === PEER) { toggleShare(true); return; }
  if (!session.peers.has(peer)) return;
  const name = peerName(peer);
  const pr = presenter();
  if (pr?.peer === peer) { if (!following) followPresenter(); return; }
  const v = peerViews.get(peer);
  if (v?.view) {
    editor.setCamera(fit(v.view, innerWidth, innerHeight, 0, Infinity));
    toast(`What ${name} sees.`, 2000);
  } else if (v?.cursor) {
    const z = editor.camera.zoom;
    editor.setCamera({ x: v.cursor[0] - innerWidth / 2 / z, y: v.cursor[1] - innerHeight / 2 / z, zoom: z });
    toast(`Where ${name} points.`, 2000);
  } else toast(`It is not known yet where ${name} is.`);
}

/** The colours to choose from (share panel): the palette's, and "auto". */
function updateColors() {
  const row = $('myColors'), chosen = chosenColor();
  if (!row.children.length) {
    for (const p of [...PALETTE, null]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = p ? 'colorchoice' : 'colorchoice auto';
      if (p) b.style.setProperty('--c', p.color);
      b.dataset.color = p?.id ?? '';
      b.title = p ? `${p.id}: your colour for the others` : 'auto: a colour no one here has yet';
      b.setAttribute('aria-label', p ? p.id : 'auto');
      if (!p) b.textContent = 'auto';
      row.append(b);
    }
  }
  const id = chosen ? colorName(chosen) : '';
  for (const b of row.children) b.setAttribute('aria-pressed', String(b.dataset.color === id));
}

function chooseColor(id) {
  const c = readColor(id);
  if (c) localStorage.setItem(COLOR, id); else { localStorage.removeItem(COLOR); own.reset(); }
  session?.setName(myName(), myColor());
  updateColors();
  updateShare();
  updateFollow();
}

// ---- files --------------------------------------------------------------------

const dataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** The board's name, background and surface, as a file keeps them. */
const boardLook = () => ({ name: meta.name, background: renderer.background, surface: surfaceOf() });

/**
 * The pictures among `items` that are here, as data: URLs: asset id → URL. `drawn`: for what
 * a browser draws (an .svg made into a .png, the slides' .html), so without those too big to
 * decode (pictureFits).
 */
async function assetURLs(items, { drawn = false } = {}) {
  const assets = new Map();
  for (const id of new Set(items.filter((it) => it.kind === 'image').map((it) => it.asset))) {
    const blob = await store.getAsset(id);
    if (blob && (!drawn || pictureFits(await blobPictureSize(blob)))) assets.set(id, await dataURL(blob));
  }
  return assets;
}

/**
 * The picture in the library of a board read from a file (`data`, readBoardFile: its pictures
 * kept here): the board written again, without the pictures too big to decode. Never the file
 * itself: an <img> draws everything in it, and it may hold any picture, of any size.
 */
async function fileThumb(data) {
  const look = { name: data.name, background: data.background, surface: data.surface };
  return new Blob([toSVG(data.items, look, await assetURLs(data.items, { drawn: true }))], { type: 'image/svg+xml' });
}

/** The board as an .svg document, its pictures inside; `look`: as it was when `items` were taken. */
async function boardSVG(items, look = boardLook(), opts = {}) {
  return toSVG(items, look, await assetURLs(items, opts), macros);
}

/** The pictures among `items` whose bytes this browser does not have (yet). */
async function missingAssets(items) {
  const out = [];
  for (const id of new Set(items.filter((it) => it.kind === 'image').map((it) => it.asset))) if (!(await store.getAsset(id))) out.push(id);
  return out;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const MAX_PIXELS = 4096 * 4096; // a .png of a big board is drawn smaller: the most a canvas can hold on iOS
const MAX_CANVAS = 16384; // the widest canvas browsers take

/** A canvas with a picture of `items` (their .svg, `svg`) at `scale` pixels a unit, or fewer. */
async function pictureOf(items, svg, scale) {
  const [, , w, h] = boardBox(items);
  const [W, H] = pixelSize(w, h, scale, MAX_PIXELS, MAX_CANVAS);
  return { canvas: await rasterize(svg, W, H), w, h, W, H };
}

const pngOf = (canvas) => new Promise((resolve, reject) => {
  try { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('the picture could not be made'))), 'image/png'); } catch (e) { reject(e); }
});

/** Say which pictures among `items` are not here yet, and so not in what is made of them. */
async function warnMissing(items, what) {
  const lost = (await missingAssets(items)).length;
  if (lost) toast(`${lost} picture(s) have not reached this browser yet, and are not in ${what}.`, 8000);
}

/** Why a picture of text boxes could not be made, as the toast says it. */
const pictureError = (err, what) => (err?.name === 'SecurityError'
  // Safari will not let a page read a picture with text boxes in it
  ? `This browser does not let the page make ${what} of text boxes. Save it as .svg and open that in another browser.`
  : `${what[0].toUpperCase()}${what.slice(1)} could not be made: ${err?.message ?? err}`);

/**
 * A .pdf of `items` (pdf.js): one page per slide with `bySlide` when there are frames, else
 * one page of them all. Pictures go in once each, a JPEG as it is, others as their pixels;
 * text boxes (and frames' names) as pictures the browser draws, as on the board.
 */
async function pdfOf(items, name, bySlide) {
  const surface = surfaceOf();
  const pages = pdfPages(items, { slides: bySlide });
  const shown = shownOn(items, pages);
  const images = new Map(), texts = new Map(), labels = new Map();
  for (const id of new Set(shown.filter((it) => it.kind === 'image').map((it) => it.asset))) {
    const blob = await store.getAsset(id);
    if (!blob) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const info = jpegInfo(bytes);
    const jpeg = info && Math.max(info.width, info.height) <= MAX_SIDE ? await pdfImage({ jpeg: bytes }) : null;
    // one too big to decode is left out, as a missing one
    const pixels = jpeg ? null : await picturePixels(blob, MAX_SIDE);
    if (jpeg || pixels) images.set(id, jpeg ?? await pdfImage(pixels));
  }
  for (const it of shown) {
    if (it.kind === 'text') texts.set(it.id, await pdfImage(await textPixels(it, surface, macros)));
    else if (it.kind === 'frame' && it.name) {
      const { w, h, ...px } = labelPixels(it.name, surface);
      labels.set(it.id, { image: await pdfImage(px), w, h });
    }
  }
  return boardPDF({ items, pages, surface, title: name, images, texts, labels });
}

/** Save the board as a file: 'svg', 'png', 'pdf' or 'html' (the slides); with `selection`, only what is selected. */
async function exportAs(kind, selection = false) {
  if (!meta) return;
  finishEdit();
  toggleExport(false);
  const items = selection ? editor.selectedItems() : editor.board.all();
  if (selection && !items.length) return;
  const name = selection ? selectionName(meta.name) : meta.name;
  await warnMissing(items, 'the file');
  try {
    if (kind === 'pdf') {
      download(new Blob([await pdfOf(items, name, !selection)], { type: 'application/pdf' }), fileName(name, 'pdf'));
      return;
    }
    if (kind === 'html') {
      if (selection || (!slides(items).length && !notebookOf(items))) return;
      const html = await slideshowHTML(items, { name, surface: surfaceOf() }, await assetURLs(items, { drawn: true }), macros);
      download(new Blob([html], { type: 'text/html' }), fileName(name, 'html'));
      return;
    }
    if (kind === 'svg') {
      // a selection's file carries the text boxes that define the macros its text uses
      // (math.js's definingBoxes), so that it opens elsewhere looking the same
      const all = selection ? [...definingBoxes(items, editor.board.items.values()), ...items].sort((a, b) => a.z - b.z) : items;
      download(new Blob([await boardSVG(all, { ...boardLook(), name })], { type: 'image/svg+xml' }), fileName(name));
      return;
    }
    const svg = await boardSVG(items, { ...boardLook(), name }, { drawn: true });
    download(await pngOf((await pictureOf(items, svg, 2)).canvas), fileName(name, 'png'));
  } catch (err) {
    toast(pictureError(err, `a .${kind}`), 8000);
  }
}

/**
 * Open the slides' .html in a new tab (slides.html, src/slidesview.js). The tab is opened
 * now, while the click lets it be, and given the .html once it is made and the tab is ready.
 */
function presentInTab() {
  if (!meta) return;
  const items = editor.board.all();
  if (!slides(items).length && !notebookOf(items)) return;
  finishEdit();
  toggleExport(false);
  const tab = window.open(new URL('slides.html', location.href).href, '_blank');
  if (!tab) { toast('The browser did not let a new tab open: allow pop-ups for this site, or save the slides as .html.', 8000); return; }
  let ready = false, html = null, failed = null;
  const send = () => {
    if (!ready || (html === null && failed === null)) return;
    removeEventListener('message', onMessage);
    tab.postMessage(html !== null ? { slides: html } : { failed }, location.origin);
  };
  const onMessage = (e) => {
    if (e.source !== tab || e.origin !== location.origin || e.data !== 'whiteboard:slides-ready') return;
    ready = true;
    send();
  };
  addEventListener('message', onMessage);
  // a tab closed (or never ready) does not keep the listener, nor the .html, for long
  setTimeout(() => removeEventListener('message', onMessage), 120000);
  (async () => {
    try {
      await warnMissing(items, 'the slides');
      html = await slideshowHTML(items, { name: meta.name, surface: surfaceOf() }, await assetURLs(items, { drawn: true }), macros);
    } catch (err) {
      failed = pictureError(err, 'the slides');
      toast(failed, 8000);
    }
    send();
  })();
}

/** Put a .png of the selection on the clipboard, to paste into another program. */
function copyPicture() {
  if (!meta || !editor.selection.size) return;
  finishEdit();
  toggleExport(false);
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    toast('This browser cannot put a picture on the clipboard: save the selection as .png instead.', 6000);
    return;
  }
  const items = editor.selectedItems();
  // the picture is made while the clipboard waits for it: Safari takes a picture only so,
  // within the click or key that asked for it
  const png = (async () => {
    await warnMissing(items, 'the picture');
    const svg = await boardSVG(items, { ...boardLook(), name: selectionName(meta.name) }, { drawn: true });
    return pngOf((await pictureOf(items, svg, 2)).canvas);
  })();
  let made = null;
  png.catch((err) => { made = err; });
  navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    .then(() => toast('The selection is copied as a picture.'))
    .catch((err) => toast(made ? pictureError(made, 'the picture') : `The picture could not be copied: ${err?.message ?? err}`, 8000));
}

function toggleExport(show = $('exportPanel').hidden) {
  $('exportPanel').hidden = !show;
  $('exportBtn').setAttribute('aria-expanded', String(show));
  if (show) updateExport();
}

/** The export panel offers the selection only while there is one, and the slides when there are some. */
function updateExport() {
  $('exportSelection').hidden = !editor.selection.size;
  // a board of pages: its pages are the slides
  const none = !slideList().length && !editor.board.pages();
  $('saveHTML').disabled = $('presentTab').disabled = none;
  $('saveHTMLNote').textContent = none ? 'no slides yet: draw a frame with the frame tool (F)' : editor.board.pages() ? 'the pages as a presentation in one file, to open in any browser' : 'a presentation in one file, to open in any browser';
  $('presentTabNote').textContent = none ? 'no slides yet' : 'the slides as the .html shows them, opened at once';
}

// ---- slides (frames.js) ----------------------------------------------------------

/** The slide show: the slide shown (its frame's id) and where it was in the list, whether it
 *  went full screen, and the tool before; null when not presenting. */
let show = null;

/** The board's slides, in order. */
const slideList = () => slides(editor.board.frames());

function toggleSlides(open = $('slidesPanel').hidden) {
  $('slidesPanel').hidden = !open;
  $('slidesBtn').setAttribute('aria-expanded', String(open));
  if (open) fillSlides();
}

/** The slides panel: each slide, to go to, move up or down, or present from. */
function fillSlides() {
  const list = slideList();
  const ro = readOnly();
  const at = slideIn(list, viewRect(editor.camera, editor.width, editor.height));
  const small = (text, title, onClick, disabled = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon';
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };
  $('slideList').replaceChildren(...list.map((f, k) => {
    const li = document.createElement('li');
    if (k === at) li.className = 'current';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'go';
    go.textContent = f.name || 'Untitled slide';
    go.title = 'go to this slide';
    go.addEventListener('click', () => toSlide(f));
    li.append(
      go,
      small('↑', 'move up', () => editor.moveSlide(f.id, k - 1), ro || k === 0),
      small('↓', 'move down', () => editor.moveSlide(f.id, k + 1), ro || k === list.length - 1),
      small('▶', 'present from this slide', () => startShow(f)),
    );
    return li;
  }));
  $('slidesNone').hidden = list.length > 0;
  $('slidesPresent').disabled = !list.length;
}

/** The room the controls take over the board while presenting: [top, bottom] in pixels. */
function slideRoom() {
  let top = 0, bottom = 0;
  for (const el of [document.querySelector('.toolbar'), $('slideBar')]) {
    if (!el || el.hidden) continue;
    // at the top or at the bottom (the toolbar goes down in a narrow window)
    const r = el.getBoundingClientRect();
    if (r.top + r.bottom < innerHeight) top = Math.max(top, r.bottom + 4);
    else bottom = Math.max(bottom, innerHeight - r.top + 4);
  }
  return { top, bottom };
}

/** Show slide `f`, as big as it fits between the controls. */
function toSlide(f) {
  editor.setCamera(slideCamera(f, editor.width, editor.height, slideRoom()));
  if (show?.id === f.id) show.shown = [f.x, f.y, f.w, f.h]; // where it was, for slidesChanged
  if (!$('slidesPanel').hidden) fillSlides();
}

/** Present the slides, from `from` (a frame) or the first: full screen, with only the writing tools and the slide bar. */
function startShow(from = null) {
  const list = slideList();
  if (!list.length) { toast('No slides yet: draw a frame with the frame tool (F).'); return; }
  finishEdit();
  finishRename();
  toggleSlides(false);
  toggleBoards(false); toggleShare(false); toggleExport(false); toggleColor(false); toggleGitHub(false);
  const tool = editor.tool;
  const first = from ?? list[0];
  show = { id: first.id, at: Math.max(0, list.indexOf(first)), full: false, tool };
  // the tools left while presenting: pen, highlighter, eraser, laser
  if (!['pen', 'highlighter', 'eraser', 'laser'].includes(tool)) editor.setTool(readOnly() ? 'laser' : 'pen');
  document.body.classList.add('slideshow');
  updatePagePane();
  renderer.labels = false; // the slides' names are not shown on them
  $('slideBar').hidden = false;
  const el = document.documentElement;
  if (el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen({ navigationUI: 'hide' }).then(() => { if (show) show.full = true; }).catch(() => { /* not allowed here: in the window */ });
  }
  showSlide();
}

/** Show the slide the show is at (or, if it is gone, the one that took its place); with none left, stop. */
function showSlide() {
  if (!show) return;
  const list = slideList();
  const k = slideAfter(list, show.id, show.at);
  if (k < 0) { stopShow(); return; }
  Object.assign(show, { id: list[k].id, at: k });
  toSlide(list[k]);
  updateSlideCount(list);
}

/** The board changed: the slide shown may have gone (undone, deleted, by a peer), moved on the board, or moved in the list. */
function slidesChanged() {
  if (!show) return;
  const list = slideList();
  const k = list.findIndex((it) => it.id === show.id);
  if (k < 0) { showSlide(); return; }
  show.at = k;
  // moved or resized (an undo, a peer, the space tool): the camera follows it
  if (slideMoved(show.shown, list[k])) toSlide(list[k]);
  updateSlideCount(list);
}

function updateSlideCount(list = slideList()) {
  if (!show) return;
  const k = list.findIndex((it) => it.id === show.id);
  $('slideCount').textContent = `${k + 1} / ${list.length}`;
  $('slidePrev').disabled = k <= 0;
  $('slideNext').disabled = k >= list.length - 1;
}

/** Go to the 'next', 'previous', 'first' or 'last' slide. */
function goSlide(how) {
  if (!show) return;
  const list = slideList();
  const k = step(list.findIndex((it) => it.id === show.id), list.length, how);
  if (k < 0) { stopShow(); return; }
  Object.assign(show, { id: list[k].id, at: k });
  showSlide();
}

function stopShow() {
  if (!show) return;
  const { tool } = show;
  show = null;
  document.body.classList.remove('slideshow');
  updatePagePane();
  renderer.labels = true;
  renderer.request();
  $('slideBar').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  if (editor.tool !== tool && !(readOnly() && !['pan', 'laser'].includes(tool))) editor.setTool(tool);
}

// ---- a frame's name ------------------------------------------------------------

/** The frame being renamed: its id and the input. */
let renaming = null;

function placeRename() {
  const f = editor.board.get(renaming.id);
  if (!f) { finishRename(); return; }
  const [sx, sy] = toScreen(editor.camera, f.x, f.y);
  renaming.el.style.left = `${sx}px`;
  renaming.el.style.top = `${sy - 2}px`;
}

/** Rename frame `f`: a small input where its name is; Enter or a click elsewhere keeps it, Esc does not. */
function startRename(f) {
  finishRename();
  if (readOnly()) return;
  const el = document.createElement('input');
  el.type = 'text';
  el.className = 'framename';
  el.maxLength = MAX_FRAME_NAME;
  el.spellcheck = false;
  el.value = f.name;
  el.setAttribute('aria-label', 'the slide\'s name');
  renaming = { id: f.id, el, cancel: false };
  placeRename();
  document.body.append(el);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && renaming) renaming.cancel = true;
    if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); el.blur(); }
  });
  el.addEventListener('blur', () => finishRename());
  setTimeout(() => { el.focus(); el.select(); }, 0);
}

function finishRename() {
  if (!renaming) return;
  const r = renaming;
  renaming = null;
  r.el.remove();
  // an empty name keeps the old one
  if (!r.cancel && r.el.value.trim()) editor.renameFrame(r.id, r.el.value);
}

/** Keep a picture read from a file under the SHA-256 of its bytes. @returns that id */
async function keepAsset({ type, base64 }) {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const real = await sha256(bytes);
  await store.putAsset({ id: real, blob: new Blob([bytes], { type }) });
  renderer.forgetBitmap(real); // if it was missing here, it is not now
  return real;
}

/**
 * A board file's contents (svgfile.js's fromSVG; throws when it is none), its pictures kept
 * in this browser under the hash of their bytes (which a file cannot lie about). `keep`: the
 * items keep their ids (a file on GitHub, merged by id).
 */
async function readBoardFile(text, keep = false) {
  const data = fromSVG(text, { keep });
  const rename = new Map();
  for (const [id, a] of data.assets) rename.set(id, await keepAsset(a));
  data.items = data.items.map((it) => (it.kind === 'image' ? makeItem({ ...it, asset: rename.get(it.asset) }) : it));
  return data;
}

/** Keep a board read from a file as a new board here, and open it. */
async function addBoard(data, extra = {}) {
  const m = { ...newMeta(newId(), data.name), ...placeHere(), ...extra };
  m.background = data.background;
  m.surface = data.surface;
  const b = data.items.reduce((acc, it) => acc ? [Math.min(acc[0], it.bbox[0]), Math.min(acc[1], it.bbox[1]), Math.max(acc[2], it.bbox[2]), Math.max(acc[3], it.bbox[3])] : [...it.bbox], null);
  if (b) m.camera = fit(b, innerWidth, innerHeight);
  await store.saveChange(m, [], data.items.map(plain), { github: true, create: true });
  if (data.skipped) toast(`${data.skipped} item(s) in the file could not be read and were left out.`);
  location.hash = hashFor(m.id);
  toggleBoards(false);
}

async function importFile(file) {
  let data;
  try { data = await readBoardFile(await file.text()); } catch (err) { toast(err.message, 8000); return; }
  await addBoard(data);
}

// ---- GitHub -------------------------------------------------------------------
//
// A board saved to GitHub is linked to a file (`meta.github`: owner, repo, branch, path; the
// blob `sha` last seen, and `base`, what the file held then: see merge.js). Committing first
// takes in what was committed elsewhere since, merging item by item.

const credStore = credentialStore(() => localStorage, () => sessionStorage);
const auth = new Auth(GITHUB_APP, credStore);
const PENDING = 'whiteboard:signin';
let gh = null, ghUser = '', ghRepos = null, ghBusy = false;
/** The history shown (of the file `key`): pages loaded, whether there are older ones. */
let ghHist = { key: null, page: 0, more: false, loading: false, shas: new Set() };
const fileKey = (g) => (g ? [g.owner, g.repo, g.branch, g.path].join('\n') : null);

const installUrl = () => `https://github.com/apps/${encodeURIComponent(GITHUB_APP.slug)}/installations/new`;
const fileUrl = (g) => `https://github.com/${g.owner}/${g.repo}/blob/${encodeURIComponent(g.branch)}/${g.path.split('/').map(encodeURIComponent).join('/')}`;

/** Whoever the stored credentials say, checked with GitHub. */
async function useCredentials() {
  gh = null;
  ghUser = '';
  ghRepos = null;
  if (!auth.creds) return;
  const g = new GitHub(auth);
  try {
    ghUser = (await g.user()).login;
    gh = g;
  } catch (e) {
    if (!keepSignIn(e)) auth.signOut();
    throw e;
  }
}

async function signInWithToken() {
  const token = $('ghToken').value.trim();
  if (!token) return;
  try {
    const user = await new GitHub(token).user();
    auth.usePat(token);
    gh = new GitHub(auth);
    ghUser = user.login;
    ghRepos = null;
    $('ghToken').value = '';
    updateGitHub();
    ghCheck();
  } catch (e) { toast(`GitHub did not take the token: ${e.message}`, 8000); }
}

async function signInWithGitHub() {
  try {
    finishEdit();
    await flush();
    const { url, pending } = await auth.begin(location.href);
    sessionStorage.setItem(PENDING, JSON.stringify({ ...pending, hash: location.hash }));
    location.assign(url);
  } catch (e) { toast(e.message, 8000); }
}

/** Back from github.com (?code=…&state=…, or the app installed): what it says; the address cleaned. */
function takeSignInReturn() {
  if (!signInReturn(location.search, null)) return null;
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(PENDING) || 'null'); sessionStorage.removeItem(PENDING); } catch { /* none */ }
  const back = signInReturn(location.search, pending);
  // the code is single-use, and should not stay in the address or the history
  history.replaceState(null, '', location.pathname + (pending?.hash || location.hash));
  return { back, pending };
}

async function finishSignIn({ back, pending }) {
  if (back.kind === 'ignore') return;
  if (back.kind === 'error') { toast(`GitHub did not sign you in: ${back.message}`, 8000); return; }
  if (back.kind === 'installed') { ghRepos = null; toast('The app can now see the repositories you chose.'); return; }
  let issued = false;
  try {
    credStore.remember = true;
    await auth.complete(back.code, back.state, pending);
    issued = true;
    await useCredentials();
    const inst = await gh.request('GET', '/user/installations?per_page=1').catch(() => null);
    toast(inst && inst.total_count === 0
      ? `Signed in as ${ghUser}. Now let the app see the repositories to keep boards in (in the GitHub panel).`
      : `Signed in as ${ghUser}.`, 8000);
  } catch (e) {
    if (issued && !keepSignIn(e)) auth.signOut();
    toast(e.message, 8000);
  }
}

function signOut() {
  auth.signOut();
  gh = null;
  ghUser = '';
  ghRepos = null;
  updateGitHub();
}

/** Has the board changed since it last agreed with its file? */
function changedSinceSync(g) {
  if (meta.name !== g.name || renderer.background !== g.background || surfaceOf() !== (g.surface ?? 'paper')) return true;
  const fp = fingerprint(editor.board.all());
  const base = g.base ?? {};
  const keys = Object.keys(fp);
  return keys.length !== Object.keys(base).length || keys.some((k) => fp[k] !== base[k]);
}

/** The button's dot, and the panel when it is open. */
function updateGitHub() {
  if (!meta) return;
  const g = meta.github ?? null;
  const btn = $('ghBtn');
  const status = !g ? 'off' : changedSinceSync(g) ? 'ahead' : 'synced';
  btn.dataset.status = status;
  btn.title = !g ? 'save this board to a GitHub repository'
    : status === 'ahead' ? `changed since the last commit to ${g.owner}/${g.repo}` : `the same as ${g.path} in ${g.owner}/${g.repo}`;
  if ($('ghPanel').hidden) return;
  $('ghOut').hidden = !!gh;
  $('ghIn').hidden = !gh;
  $('ghAppRow').hidden = !auth.enabled;
  if (ghHist.key !== null && ghHist.key !== fileKey(gh && g)) { clearHistory(); $('ghHistory').open = false; }
  if (!gh) return;
  $('ghUser').textContent = ghUser;
  $('ghLinked').hidden = !g;
  $('ghNew').hidden = !!g;
  $('ghCommit').disabled = $('ghSave').disabled = readOnly(); // a view link: see ghWrite
  for (const b of $('ghVersions').querySelectorAll('button.restore')) b.disabled = readOnly();
  $('ghInstallNote').hidden = !(auth.kind === 'app' && GITHUB_APP.slug);
  $('ghInstall').href = installUrl();
  if (g) {
    $('ghWhere').textContent = `${g.owner}/${g.repo}: ${g.path} (${g.branch})`;
    $('ghUnlink').hidden = inLibrary(g, libRepo); // see ghUnlink
    $('ghWhere').href = fileUrl(g);
    $('ghState').textContent = status === 'ahead' ? 'Changed here since the last commit.'
      : `The same as on GitHub${g.at ? ` (as of ${new Date(g.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })})` : ''}.`;
    $('ghMessage').placeholder = `Update ${meta.name}`;
  } else {
    if (!$('ghPath').value || $('ghPath').dataset.auto === '1') { $('ghPath').value = `boards/${fileName(meta.name)}`; $('ghPath').dataset.auto = '1'; }
    fillRepos($('ghRepo'), true);
  }
}

/** The repositories into a <select>; `branch`: also set the branch field to its default. */
async function fillRepos(select, branch = false) {
  if (select.options.length && ghRepos) return;
  try {
    ghRepos ??= await gh.repos();
  } catch (e) { toast(e.message, 8000); return; }
  const keep = select.value;
  select.replaceChildren(...ghRepos.map((r) => {
    const o = document.createElement('option');
    o.value = r.full;
    o.textContent = r.full + (r.private ? ' (private)' : '');
    return o;
  }));
  if (ghRepos.some((r) => r.full === keep)) select.value = keep;
  if (branch) $('ghBranch').value = ghRepos.find((r) => r.full === select.value)?.defaultBranch ?? '';
}

function toggleGitHub(show = $('ghPanel').hidden) {
  $('ghPanel').hidden = !show;
  $('ghBtn').setAttribute('aria-expanded', String(show));
  if (show) updateGitHub();
}

/** The board the GitHub task that is running started on (its meta). */
let ghOn = null;

/** Stop the GitHub task when another board was opened (or this one deleted) while it waited. */
function ghStill() {
  if (meta !== ghOn) throw new Error('Another board was opened meanwhile: the GitHub action stopped.');
}

/** Do one GitHub thing at a time, on one board, and say what went wrong. */
async function ghTask(fn) {
  if (ghBusy || !gh || !meta) return;
  if (libSyncing) { toast('The library is being synced with GitHub: try again in a moment.'); return; }
  ghBusy = true;
  ghOn = meta;
  $('ghPanel').classList.add('busy');
  try { await fn(); } catch (e) {
    console.error(e);
    toast(e.message, 8000);
  } finally {
    const moved = meta !== ghOn;
    ghBusy = false;
    ghOn = null;
    $('ghPanel').classList.remove('busy');
    updateGitHub();
    if (moved) ghCheck(); // the board opened meanwhile did not catch up: this one was busy
    if (libAgain) { libAgain = false; scheduleLibSync(1000); } // a library sync asked for meanwhile
  }
}

const viewOnly = () => new Error('This board is view-only here: it cannot be saved to GitHub, nor take in what is there.');

/** Save a board's link to its file: into the board it belongs to, even when another one is open now. */
async function saveLink(m, g) {
  m.github = g;
  if (meta === m) await store.putBoard({ ...meta }, { github: true });
  else {
    const stored = await store.getBoard(m.id);
    if (!stored) return;
    await store.putBoard({ ...stored, github: g }, { github: true });
  }
  linkSaved(m.id);
}

/**
 * Tell the other tabs that a board's link to GitHub changed: any other save keeps the link the
 * store has (store.js's metaToPut), and a tab with the board open takes the new one.
 */
function linkSaved(id) {
  try { localStorage.setItem(LINKED, JSON.stringify([id, Date.now()])); } catch { /* no storage: the other tabs learn on reload */ }
}

/** Another tab linked this board to GitHub, committed it, took in its file or unlinked it. */
async function linkChanged(e) {
  if (e.key !== LINKED || !meta) return;
  let id;
  try { [id] = JSON.parse(e.newValue); } catch { return; }
  if (id !== meta.id) return;
  const m = await store.getBoard(id);
  if (!m || meta?.id !== id) return;
  if (m.github) meta.github = m.github; else delete meta.github;
  updateGitHub();
}

/** The error for a linked file that cannot be read as a board (damaged, or of a newer version). */
const notABoard = (path, e) => Object.assign(new Error(`${path} on GitHub is not a board: ${e.message}`), { notABoard: true });

/** Take in the file as it is on GitHub now (`remote`), merged with the board here (merge.js). */
async function mergeIn(g, remote, still = ghStill) {
  let data;
  try { data = await readBoardFile(remote.text, true); } catch (e) { throw notABoard(g.path, e); }
  still();
  const m = merge3(g.base, editor.board.all(), data.items);
  // a view link cannot change the board: the file would be marked as taken in when it is not
  if ((m.remove.length || m.add.length) && editor.board.readOnly) throw viewOnly();
  if (m.remove.length || m.add.length) editor.board.commit(m.remove, m.add);
  // a new name or paper there, where they were not changed here
  const was = [meta.name, meta.background, meta.surface];
  if (data.name !== g.name && meta.name === g.name) { meta.name = data.name; meta.nameV = replica.tick(); showMeta(); session?.renamed(); }
  if (data.background !== g.background && renderer.background === g.background) { renderer.background = data.background; meta.background = data.background; renderer.request(); showMeta(); }
  if (data.surface !== (g.surface ?? 'paper') && surfaceOf() === (g.surface ?? 'paper')) { meta.surface = data.surface; applySurface(); }
  if (was[0] !== meta.name || was[1] !== meta.background || was[2] !== meta.surface) saveLook().catch(saveFailed);
  Object.assign(g, { sha: remote.sha, base: fingerprint(data.items), name: data.name, background: data.background, surface: data.surface });
  return m;
}

const conflictNote = (m) => (m.conflicts ? ` ${m.conflicts} item(s) changed on both sides were kept as they are here.` : '');

/** Write the board to its file (`g`), taking in first what was committed there meanwhile. */
async function ghWrite(g, message) {
  if (readOnly()) throw viewOnly();
  const m0 = meta;
  finishEdit();
  await flush();
  ghStill();
  for (let attempt = 0; ; attempt++) {
    const remote = await gh.getFile(g.owner, g.repo, g.path, g.branch);
    ghStill();
    let note = '';
    if (remote && remote.sha !== g.sha) note = ` Merged with what was committed there meanwhile.${conflictNote(await mergeIn(g, remote))}`;
    // what is written, and then recorded as written, is taken once
    const items = editor.board.all();
    const look = boardLook();
    // a picture whose bytes have not come here is taken from the file, or the commit waits:
    // a file without it would delete it everywhere at the next merge
    let missing = await missingAssets(items);
    if (missing.length && remote) {
      const there = readAssets(remote.text);
      for (const id of missing) if (there.has(id)) await keepAsset(there.get(id));
      missing = await missingAssets(items);
    }
    ghStill();
    if (missing.length) {
      fetchMissing(items);
      throw new Error(`${missing.length} picture(s) on this board have not reached this browser yet: commit again once they have (or remove them).`);
    }
    const svg = await boardSVG(items, look);
    ghStill();
    try {
      const r = await gh.putFile(g.owner, g.repo, g.path, { text: svg, message, branch: g.branch, sha: remote?.sha });
      // `base`: what the file holds as read back, so that an item it could not keep counts as not there yet
      Object.assign(g, { sha: r.sha, base: fingerprint(fromSVG(svg, { keep: true }).items), ...look, at: Date.now() });
      await saveLink(m0, g);
      if (meta === m0) loadHistory(); // the new commit at the top
      toast(`Committed to ${g.owner}/${g.repo}.${note}`, note ? 8000 : 4000);
      return;
    } catch (e) {
      if (isConflict(e) && attempt < 2) continue; // committed there just now: once more
      throw e;
    }
  }
}

function ghSaveNew() {
  return ghTask(async () => {
    const repo = ghRepos?.find((r) => r.full === $('ghRepo').value);
    if (!repo) throw new Error('Choose a repository.');
    const branch = $('ghBranch').value.trim() || repo.defaultBranch;
    let path = $('ghPath').value.trim().replace(/^\/+/, '');
    if (!/\.svg$/i.test(path)) path += '.svg';
    if (!isSafePath(path)) throw new Error(`“${path}” cannot be a file’s path.`);
    if (!isSafeRef(branch)) throw new Error(`“${branch}” cannot be a branch.`);
    const g = { owner: repo.owner, repo: repo.name, branch, path, sha: null, base: null, name: meta.name, background: renderer.background, surface: surfaceOf() };
    const there = await gh.getFile(g.owner, g.repo, g.path, g.branch);
    ghStill();
    if (there && !confirm(`${path} is already in ${repo.full}. Put this board together with the one there?`)) return;
    await ghWrite(g, `Add ${meta.name}`);
  });
}

async function pullFrom(g, remote) {
  const m = await mergeIn(g, remote);
  g.at = Date.now();
  await saveLink(meta, g);
  loadHistory();
  toast(`Took in the changes from GitHub.${conflictNote(m)}`, m.conflicts ? 8000 : 4000);
}

function ghCommit() {
  return ghTask(async () => {
    const g = meta.github;
    if (!g) return;
    if (!changedSinceSync(g)) {
      const remote = await gh.getFile(g.owner, g.repo, g.path, g.branch);
      ghStill();
      if (remote) {
        if (remote.sha !== g.sha) await pullFrom(g, remote);
        else toast('Nothing to commit: the board is as on GitHub.');
        return;
      }
    }
    await ghWrite(g, $('ghMessage').value.trim() || `Update ${meta.name}`);
    $('ghMessage').value = '';
  });
}

/** Take in what was committed to the board's file elsewhere. `quiet`: say nothing when there is nothing. */
function ghPull(quiet = false) {
  return ghTask(async () => {
    const g = meta.github;
    if (!g) return;
    const remote = await gh.getFile(g.owner, g.repo, g.path, g.branch);
    ghStill();
    if (!remote) { if (!quiet) toast(`${g.path} is not in ${g.owner}/${g.repo} (${g.branch}) any more. Commit to write it again.`, 8000); return; }
    if (remote.sha === g.sha) { if (!quiet) toast('Nothing new on GitHub.'); return; }
    await pullFrom(g, remote);
  });
}

/** A linked board was opened, or the sign-in came: catch up with GitHub, quietly. */
function ghCheck() {
  if (gh && meta?.github && !readOnly() && navigator.onLine !== false) ghPull(true);
}

function ghUnlink() {
  const g = meta?.github;
  if (!g) return;
  // a commit or a pull on its way would link it again when it returns
  if (ghBusy) { toast('Wait for the GitHub action to finish, then unlink.'); return; }
  // the next sync would make its file a board again, and write this board to a second file
  if (inLibrary(g, libRepo)) { toast('This board is kept in the library’s repository, as every board is: stop keeping the library there to unlink it.', 8000); return; }
  if (!confirm(`Forget that this board is ${g.path} in ${g.owner}/${g.repo}? The board stays here, and the file stays on GitHub.`)) return;
  delete meta.github;
  const id = meta.id;
  store.putBoard({ ...meta }, { github: true }).then(() => linkSaved(id), saveFailed);
  updateGitHub();
}

/** The .svg files of the repository chosen under "open a board from GitHub". */
let ghListing = 0;
async function listGitHubFiles() {
  const repo = ghRepos?.find((r) => r.full === $('ghOpenRepo').value);
  const list = $('ghFiles');
  const n = ++ghListing;
  list.replaceChildren();
  if (!repo) return;
  let r;
  try { r = await gh.svgFiles(repo.owner, repo.name, repo.defaultBranch); } catch (e) { if (n === ghListing) toast(e.message, 8000); return; }
  if (n !== ghListing) return; // another repository was chosen meanwhile: its list comes
  if (!r.files.length) {
    const li = document.createElement('li');
    li.textContent = 'No .svg files here.';
    list.append(li);
    return;
  }
  list.replaceChildren(...r.files.map((f) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'linkish';
    b.textContent = f.path;
    b.addEventListener('click', () => openFromGitHub(repo, f.path));
    li.append(b);
    return li;
  }));
}

function openFromGitHub(repo, path) {
  return ghTask(async () => {
    const g = { owner: repo.owner, repo: repo.name, branch: repo.defaultBranch, path };
    // already here: open that board (which catches up)
    const mine = (await store.listBoards()).find((b) => b.github && ['owner', 'repo', 'branch', 'path'].every((k) => b.github[k] === g[k]));
    if (mine) { toggleGitHub(false); location.hash = hashFor(mine.id); return; }
    const remote = await gh.getFile(g.owner, g.repo, g.path, g.branch);
    if (!remote) throw new Error(`${path} is not there any more.`);
    let data;
    try { data = await readBoardFile(remote.text, true); } catch (e) { throw new Error(`${path} is not a board: ${e.message}`); }
    Object.assign(g, { sha: remote.sha, base: fingerprint(data.items), name: data.name, background: data.background, surface: data.surface, at: Date.now() });
    toggleGitHub(false);
    await addBoard(data, { github: g });
  });
}

// ---- the library on GitHub -------------------------------------------------------
//
// The whole library kept in a repository (libsync.js says how): every board a file,
// `<folder>/<name>.svg`, linked like any board saved to GitHub; favourites and empty folders
// in LIBRARY_FILE. A sync reads the branch's tree, takes in what changed there, and writes
// what changed here as one commit. It runs when the page starts or comes back into sight,
// every LIB_EVERY_MS while in sight, LIB_AFTER_SAVE_MS after the board was last saved (and
// LIB_SAVE_GAP_MS after the last sync at the soonest: a whole board is written each time), and
// after changes to the library; one tab at a time (a Web Lock), one sync at a time.

const LIB_REPO = 'whiteboard:libraryRepo', LIB_GONE = 'whiteboard:libraryGone', LIB_BASE = 'whiteboard:libraryBase', LIB_NOT = 'whiteboard:libraryNotBoards';
const LIB_EVERY_MS = 2 * 60_000, LIB_GAP_MS = 20_000, LIB_AFTER_SAVE_MS = 30_000, LIB_SAVE_GAP_MS = 60_000;
const libKey = (l) => (l ? `${l.owner}/${l.repo}#${l.branch}` : '');

function readJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return v ?? fallback; } catch { return fallback; }
}
function writeJSON(key, v) {
  try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* kept only for now */ }
}

/** the repository the library is kept in: {owner, repo, branch}, or null */
let libRepo = (() => {
  const l = readJSON(LIB_REPO, null);
  return l && isOwner(l.owner) && isRepoName(l.repo) && isSafeRef(l.branch) ? { owner: l.owner, repo: l.repo, branch: l.branch } : null;
})();
let libSyncing = false, libAgain = false, libTimer = 0, libLast = 0, libDone = 0, libError = '';
/** when the board was last saved, and when a sync last read the store (after its flush) */
let libSaved = 0, libCovered = 0, libSaveTimer = 0;

/** the files of boards deleted here, still to be deleted there: [{path, sha}] */
const libGone = () => (readJSON(LIB_GONE, { key: '' }).key === libKey(libRepo) ? readJSON(LIB_GONE, {}).files ?? [] : []);
const setLibGone = (files) => writeJSON(LIB_GONE, { key: libKey(libRepo), files });
/** the library file as last synced: its blob, favourites and folders */
const libBase = () => { const b = readJSON(LIB_BASE, {}); return b.key === libKey(libRepo) ? b : { sha: null, favourites: [], folders: [] }; };
/** files found not to be boards (path@sha), so as not to read them at every sync */
const libNot = () => new Set(readJSON(LIB_NOT, []));

/** Sync soon: in `ms`, unless one is due sooner. */
function scheduleLibSync(ms = 0) {
  if (!libRepo) return;
  const at = Date.now() + ms;
  if (libTimer && libTimer.at <= at) return;
  clearTimeout(libTimer?.id);
  libTimer = { at, id: setTimeout(() => { libTimer = 0; libSync(); }, ms) };
}

/**
 * The board was saved: sync LIB_AFTER_SAVE_MS after the last save (each save puts it off), and
 * not sooner than LIB_SAVE_GAP_MS after the last sync began.
 */
function libSyncAfterSave() {
  if (!libRepo) return;
  libSaved = Date.now();
  clearTimeout(libSaveTimer);
  libSaveTimer = setTimeout(libSaveDue, LIB_AFTER_SAVE_MS);
}

function libSaveDue() {
  libSaveTimer = 0;
  if (libSaved <= libCovered) return; // a sync since took it
  const wait = libLast + LIB_SAVE_GAP_MS - Date.now();
  if (wait > 0) libSaveTimer = setTimeout(libSaveDue, wait);
  else scheduleLibSync(0);
}

/** Sync when the page comes into sight or online, unless it did just now. */
function libSyncSoon() {
  if (libRepo && Date.now() - libLast > LIB_GAP_MS) scheduleLibSync(500);
}

/** A sync, unless one is running (then another once it is done). */
async function libSync() {
  if (!libRepo || !gh || navigator.onLine === false) { showLibSync(); return; }
  if (libSyncing || ghBusy) { libAgain = true; return; }
  libSyncing = true;
  libLast = Date.now();
  showLibSync();
  const lib = libRepo;
  try {
    const run = () => syncLibrary(lib);
    await (navigator.locks ? navigator.locks.request(`whiteboard-library:${libKey(lib)}`, run) : run());
    libError = '';
    libDone = Date.now();
  } catch (e) {
    console.error(e);
    libError = e?.message ?? String(e);
  } finally {
    libSyncing = false;
    showLibSync();
    if (libAgain) { libAgain = false; scheduleLibSync(1000); }
  }
}

/** Throw if the library was moved elsewhere (or stopped) meanwhile. */
function libStill(lib) {
  if (libKey(libRepo) !== libKey(lib)) throw new Error('The library’s repository changed meanwhile: the sync stopped.');
}

/** A board's items: the open board's as they are now, another's as stored. */
async function boardItemsOf(id) {
  if (meta?.id === id) return editor.board.all();
  const out = [];
  for (const r of await store.loadItems(id)) if (!r.del) { try { out.push(makeItem(r)); } catch { /* a record this version cannot read */ } }
  return out;
}

const lookFor = (b) => (meta?.id === b.id ? boardLook() : { name: b.name, background: BACKGROUNDS.includes(b.background) ? b.background : 'dots', surface: SURFACES.includes(b.surface) ? b.surface : 'paper' });

/** Whether a stored board changed since it was last written to its file, or taken from it. */
async function changedSince(b) {
  const g = b.github;
  if (!g) return true;
  if (meta?.id === b.id) return changedSinceSync(g);
  const look = lookFor(b);
  if (look.name !== g.name || look.background !== g.background || look.surface !== (g.surface ?? 'paper')) return true;
  if ((b.updated ?? 0) <= (g.at ?? 0)) return false;
  const fp = fingerprint(await boardItemsOf(b.id));
  const base = g.base ?? {};
  const keys = Object.keys(fp);
  return keys.length !== Object.keys(base).length || keys.some((k) => fp[k] !== base[k]);
}

/** The boards of this browser that the library keeps: not those only viewed (a view link). */
const libBoardsOf = (boards) => boards.filter((b) => !(b.share && !b.share.d));

/** Put a board's new link to its file (and its folder, if `folder` is given). */
async function setLink(id, g, folder) {
  if (meta?.id === id) await saveLink(meta, g);
  else {
    const stored = await store.getBoard(id);
    if (!stored) return;
    await store.putBoard({ ...stored, github: g }, { github: true });
    linkSaved(id);
  }
  if (folder !== undefined) await store.setPlace(id, { folder });
}

/** Take a file in, merged with stored board `b` (not the open one): as mergeIn does for that. */
async function mergeStored(b, g, text) {
  let data;
  try { data = await readBoardFile(text, true); } catch (e) { throw notABoard(g.path, e); }
  const rows = await store.loadItems(b.id);
  const local = [];
  for (const r of rows) if (!r.del) { try { local.push(makeItem(r)); } catch { /* left as it is */ } }
  const m = merge3(g.base, local, data.items);
  const look = lookFor(b);
  const next = { ...b, updated: Date.now() };
  if (data.name !== g.name && look.name === g.name) next.name = data.name;
  if (data.background !== g.background && look.background === g.background) next.background = data.background;
  if (data.surface !== (g.surface ?? 'paper') && look.surface === (g.surface ?? 'paper')) next.surface = data.surface;
  // version stamps past every one the board has seen, so that the change wins when it is shared
  const r = new Replica(PEER);
  for (const row of rows) r.see(row.v);
  r.see(b.nameV);
  if (next.name !== b.name) next.nameV = r.tick();
  const added = new Set(m.add.map((it) => it.id));
  const records = m.add.map((it) => ({ ...plain(it), v: r.tick() }));
  const removed = [];
  for (const id of m.remove) {
    if (added.has(id)) continue;
    if (b.share || b.shared) records.push({ id, del: true, v: r.tick() });
    else removed.push(id);
  }
  await store.saveChange(next, removed, records, { look: next.background !== b.background || next.surface !== b.surface });
  lookSaved(b.id);
  return { data, conflicts: m.conflicts, differs: m.differs };
}

/** The board's file, as text. */
async function fileOf(b, items) {
  const open = meta?.id === b.id;
  return toSVG(items, lookFor(b), await assetURLs(items), open ? macros : collectMacros(items));
}

/** Files of linked boards a sync could not read (path@sha), already said so. */
const unreadableSaid = new Set();

/** One sync of library `lib` (see libsync.js). */
async function syncLibrary(lib) {
  for (let attempt = 0; ; attempt++) {
    await flush();
    libCovered = Date.now();
    let head = await gh.head(lib.owner, lib.repo, lib.branch);
    libStill(lib);
    if (!head) {
      // an empty repository: its first commit, the library file (the Git data API needs one)
      await gh.putFile(lib.owner, lib.repo, LIBRARY_FILE, { text: libraryFile({}), message: 'Start a whiteboard library', branch: lib.branch });
      head = await gh.head(lib.owner, lib.repo, lib.branch);
      if (!head) throw new Error('GitHub did not make the first commit.');
    }
    const files = await gh.files(lib.owner, lib.repo, head.tree);
    libStill(lib);
    const notBoards = libNot();
    const boardFiles = files.filter((f) => !notBoards.has(`${f.path}@${f.sha}`));
    let note = '';
    let conflicts = 0;

    // 1. take in what changed there
    let boards = libBoardsOf(await store.listBoards());
    const sb = [];
    for (const b of boards) sb.push({ id: b.id, name: b.name, folder: folderOf(b), github: b.github, changed: inLibrary(b.github, lib) ? await changedSince(b) : true });
    const goneBefore = libGone();
    const pull = planPull({ files: boardFiles, boards: sb, lib, gone: goneBefore });
    const byId = new Map(boards.map((b) => [b.id, b]));
    // boards whose file was not taken in this time: not written either (that would undo the
    // changes there); the next sync tries again
    const later = new Set();
    const OPENED = new Error('Another board was opened meanwhile.');
    // a linked board's file that cannot be read as a board: said once (per version of the file)
    const unreadable = (t, e) => {
      if (unreadableSaid.has(`${t.path}@${t.sha}`)) return;
      unreadableSaid.add(`${t.path}@${t.sha}`);
      toast(`${e.message.replace(/\.$/, '')}. Its board here is not synced until the file is a board again.`, 10000);
    };
    for (const mv of pull.moved) {
      const b = byId.get(mv.id);
      await setLink(mv.id, { ...b.github, path: mv.path }, folderOfPath(mv.path));
    }
    for (const t of pull.take) {
      const b = byId.get(t.id);
      const g = { ...b.github, path: t.path };
      const text = await gh.blob(lib.owner, lib.repo, t.sha);
      libStill(lib);
      if (meta?.id === t.id) {
        if (readOnly()) { later.add(t.id); continue; }
        // the board must still be the open one when the merge goes onto it
        const m0 = meta;
        let m;
        try {
          m = await mergeIn(g, { text, sha: t.sha }, () => { libStill(lib); if (meta !== m0) throw OPENED; });
        } catch (e) {
          if (e !== OPENED && !e.notABoard) throw e;
          later.add(t.id);
          if (e.notABoard) unreadable(t, e);
          continue;
        }
        conflicts += m.conflicts;
        g.at = Date.now();
        await saveLink(m0, g);
      } else {
        // open in another tab: its editor would not see the merge, and would write over it
        if (await isOpen(t.id)) { later.add(t.id); continue; }
        // before the merge saves the board: what it kept from here is then newer than the link,
        // so changedSince compares it with the file, and it is written
        const t0 = Date.now() - 1;
        let r;
        // not taken in: not written either, which would put this board's items over the file
        try { r = await mergeStored(b, g, text); } catch (e) {
          console.warn(`${t.path} not taken in:`, e);
          later.add(t.id);
          if (e.notABoard) unreadable(t, e);
          continue;
        }
        // opened meanwhile, here or in another tab, perhaps from the store as it was: not linked,
        // so that the next sync merges the file into that board's editor
        if (await isOpen(t.id)) { later.add(t.id); continue; }
        conflicts += r.conflicts;
        const d = r.data;
        await setLink(t.id, { ...g, sha: t.sha, base: fingerprint(d.items), name: d.name, background: d.background, surface: d.surface, at: r.differs ? t0 : Date.now() });
        await store.putThumb({ id: t.id, blob: await fileThumb(d), checked: true, find: findText(d.items), at: Date.now() }).catch(() => {});
      }
    }
    for (const id of pull.again) await setLink(id, { ...byId.get(id).github, sha: null });
    for (const id of pull.drop) await dropBoard(byId.get(id), { there: true });
    for (const f of pull.fresh) {
      const text = await gh.blob(lib.owner, lib.repo, f.sha);
      libStill(lib);
      let data;
      try { data = await readBoardFile(text, true); } catch {
        notBoards.add(`${f.path}@${f.sha}`);
        writeJSON(LIB_NOT, [...notBoards].slice(-500));
        continue;
      }
      const now = Date.now();
      const m = { ...newMeta(newId(), data.name), background: data.background, surface: data.surface, created: now, updated: now };
      const folder = folderOfPath(f.path);
      if (folder) m.folder = folder;
      const box = data.items.reduce((acc, it) => (acc ? [Math.min(acc[0], it.bbox[0]), Math.min(acc[1], it.bbox[1]), Math.max(acc[2], it.bbox[2]), Math.max(acc[3], it.bbox[3])] : [...it.bbox]), null);
      if (box) m.camera = fit(box, innerWidth, innerHeight);
      m.github = { ...lib, path: f.path, sha: f.sha, base: fingerprint(data.items), name: data.name, background: data.background, surface: data.surface, at: now };
      await store.saveChange(m, [], data.items.map(plain), { github: true, create: true, library: true });
      await store.putThumb({ id: m.id, blob: await fileThumb(data), checked: true, find: findText(data.items), at: now }).catch(() => {});
    }
    // with the boards deleted while this sync ran
    setLibGone(goneAfter(goneBefore, pull.gone, libGone()));

    // the favourites and empty folders there, merged with those here
    const base = libBase();
    const libFile = files.find((f) => f.path === LIBRARY_FILE);
    let there = { favourites: base.favourites ?? [], folders: base.folders ?? [] };
    if (libFile && libFile.sha !== base.sha) there = readLibraryFile(await gh.blob(lib.owner, lib.repo, libFile.sha));
    libStill(lib);
    boards = libBoardsOf(await store.listBoards());
    const favHere = boards.filter((b) => b.fav && inLibrary(b.github, lib)).map((b) => b.github.path);
    const favs = new Set(mergeSets(base.favourites ?? [], favHere, there.favourites));
    for (const b of boards) {
      if (!inLibrary(b.github, lib)) continue;
      const fav = favs.has(b.github.path);
      if (fav !== !!b.fav) await store.setPlace(b.id, { fav });
    }
    keepFolders(mergeSets(base.folders ?? [], keptFolders(), there.folders));

    // 2. write what changed here, as one commit
    boards = libBoardsOf(await store.listBoards());
    const sp = [];
    for (const b of boards) {
      if (later.has(b.id)) continue;
      // an empty board never written (the one a first visit makes): not until it has something
      if (!b.github && b.name === UNTITLED && !(await boardItemsOf(b.id)).length) continue;
      sp.push({ id: b.id, name: b.name, folder: folderOf(b), github: b.github, changed: inLibrary(b.github, lib) ? await changedSince(b) : true });
    }
    const push = planPush({ files, boards: sp, lib, gone: libGone() });
    const changes = [], written = [], names = [];
    let skipped = 0;
    const byId2 = new Map(boards.map((b) => [b.id, b]));
    for (const w of push.write) {
      const b = byId2.get(w.id);
      if (meta?.id === b.id && readOnly()) continue;
      if (meta?.id !== b.id && !(await store.getBoard(b.id))) continue; // deleted meanwhile
      const at = Date.now();
      const items = await boardItemsOf(b.id);
      if ((await missingAssets(items)).length) { skipped++; continue; }
      const look = lookFor(b);
      const text = await fileOf(b, items);
      const sha = await gh.putBlob(lib.owner, lib.repo, text);
      libStill(lib);
      changes.push({ path: w.path, sha });
      if (w.from) changes.push({ path: w.from, sha: null });
      written.push({ id: b.id, path: w.path, sha, base: fingerprint(fromSVG(text, { keep: true }).items), look, at });
      names.push(look.name);
    }
    for (const p of push.remove) changes.push({ path: p, sha: null });
    // the library file, with the favourites at their paths as they are now
    const pathOf = new Map(written.map((w) => [w.id, w.path]));
    const favNow = boards.filter((b) => b.fav).map((b) => pathOf.get(b.id) ?? (inLibrary(b.github, lib) ? b.github.path : null)).filter(Boolean);
    const libText = libraryFile({ favourites: favNow, folders: keptFolders() });
    const libNow = readLibraryFile(libText);
    const same = !!libFile && JSON.stringify(there) === JSON.stringify(libNow);
    let libSha = libFile?.sha ?? null;
    if (!same) { libSha = await gh.putBlob(lib.owner, lib.repo, libText); changes.push({ path: LIBRARY_FILE, sha: libSha }); }
    if (changes.length) {
      const what = [...names.slice(0, 3), ...(names.length > 3 ? [`${names.length - 3} more`] : [])].join(', ');
      const message = names.length ? `Update ${what}` : push.remove.length ? `Delete ${push.remove.length} board(s)` : 'Update the library';
      try {
        await gh.commitFiles(lib.owner, lib.repo, lib.branch, { parent: head.commit, base: head.tree, changes, message });
      } catch (e) {
        if (isConflict(e) && attempt < 2) continue; // committed there just now: once more, from the start
        throw e;
      }
      libStill(lib);
      setLibGone(libGone().filter((d) => !push.remove.includes(d.path)));
      for (const w of written) {
        if (meta?.id !== w.id && !(await store.getBoard(w.id))) {
          // deleted while it was written: the file just written goes at the next sync
          setLibGone([...libGone().filter((d) => d.path !== w.path), { path: w.path, sha: w.sha }]);
          scheduleLibSync(3000);
          continue;
        }
        await setLink(w.id, { ...lib, path: w.path, sha: w.sha, base: w.base, ...w.look, at: w.at });
      }
    }
    writeJSON(LIB_BASE, { key: libKey(lib), sha: libSha, ...libNow });
    if (conflicts) note = ` ${conflicts} item(s) changed both here and on GitHub were kept as they are here.`;
    if (skipped) note += ` ${skipped} board(s) wait for pictures that have not reached this browser yet.`;
    if (note) toast(`Library synced with GitHub.${note}`, 8000);
    if (meta?.github) updateGitHub();
    if (libOpen()) await fillBoardList();
    return;
  }
}

/** The library's GitHub button: where it is kept, and how the last sync went. */
function showLibSync() {
  const b = $('libCloud');
  if (!b) return;
  let text, title;
  if (!libRepo) { text = 'keep on GitHub…'; title = 'keep the whole library in a GitHub repository, synced'; }
  else if (!gh) { text = 'GitHub: sign in'; title = `the library is kept in ${libRepo.owner}/${libRepo.repo}: sign in to sync`; }
  else if (libSyncing) { text = 'syncing…'; title = `syncing with ${libRepo.owner}/${libRepo.repo}`; }
  else if (libError) { text = 'not synced'; title = `${libRepo.owner}/${libRepo.repo}: ${libError}`; }
  else if (navigator.onLine === false) { text = 'offline'; title = 'synced again once online'; }
  else { text = libDone ? `synced ${new Date(libDone).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : 'GitHub'; title = `kept in ${libRepo.owner}/${libRepo.repo} (${libRepo.branch})`; }
  b.textContent = `☁ ${text}`;
  b.title = title;
  b.classList.toggle('bad', !!libRepo && !!libError);
}

/** The library's GitHub button: set it up, sign in, or the menu (sync now, open, stop). */
function libCloud() {
  if (!gh) { toggleBoards(false); toggleGitHub(true); if (!libRepo) toast('Sign in to GitHub first, then choose the library’s repository (☁ in the library).', 8000); return; }
  if (!libRepo) { chooseLibRepo(); return; }
  showMenu($('libCloud'), [
    ['sync now', () => { libLast = 0; libSync(); }],
    ['open the repository', () => window.open(`https://github.com/${libRepo.owner}/${libRepo.repo}/tree/${libRepo.branch.split('/').map(encodeURIComponent).join('/')}`, '_blank', 'noopener')],
    ['keep it elsewhere…', () => chooseLibRepo()],
    ['stop keeping it on GitHub…', stopLibRepo, true],
  ]);
}

async function chooseLibRepo() {
  const d = $('libRepoDialog');
  const sel = $('libRepoSel');
  sel.replaceChildren();
  d.showModal();
  try { ghRepos ??= await gh.repos(); } catch (e) { toast(e.message, 8000); d.close(); return; }
  const writable = ghRepos.filter((r) => r.canPush);
  sel.replaceChildren(...writable.map((r) => { const o = document.createElement('option'); o.value = r.full; o.textContent = `${r.full}${r.private ? ' (private)' : ''}`; return o; }));
  if (libRepo) sel.value = `${libRepo.owner}/${libRepo.repo}`;
  const pick = () => { const r = writable.find((x) => x.full === sel.value); $('libRepoBranch').value = r && libRepo && `${libRepo.owner}/${libRepo.repo}` === r.full ? libRepo.branch : r?.defaultBranch ?? ''; };
  sel.onchange = pick;
  pick();
  $('libRepoInstall').href = installUrl();
  $('libRepoInstallNote').hidden = gh.auth?.kind !== 'app';
}

function useLibRepo() {
  const r = ghRepos?.find((x) => x.full === $('libRepoSel').value);
  const branch = $('libRepoBranch').value.trim() || r?.defaultBranch;
  if (!r || !isSafeRef(branch)) { toast('Choose a repository and a branch.'); return; }
  const next = { owner: r.owner, repo: r.name, branch };
  $('libRepoDialog').close();
  if (libKey(next) === libKey(libRepo)) return;
  libRepo = next;
  writeJSON(LIB_REPO, libRepo);
  libError = '';
  libDone = 0;
  toast(`The library is kept in ${r.full} now: its boards go there, and the boards there come here.`, 8000);
  libLast = 0;
  libSync();
}

function stopLibRepo() {
  if (!confirm(`Stop keeping the library in ${libRepo.owner}/${libRepo.repo}? The boards stay here (each still linked to its file), and the files stay on GitHub.`)) return;
  libRepo = null;
  writeJSON(LIB_REPO, null);
  clearTimeout(libTimer?.id);
  libTimer = 0;
  clearTimeout(libSaveTimer);
  libSaveTimer = 0;
  showLibSync();
  updateGitHub(); // its boards can be unlinked now
}

// ---- GitHub: the file's history -------------------------------------------------
//
// The commits that changed a linked board's file, newest first, a page at a time. A version
// opens as a new board (not linked), or is restored: the board becomes it in one commit (one
// undo step, shared like any change), for the usual commit to save.

const when = (iso) => {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'some time';
};
const firstLine = (msg) => msg.split('\n')[0].trim() || '(no message)';

function clearHistory() {
  ghHist = { key: null, page: 0, more: false, loading: false, shas: new Set() };
  $('ghVersions').replaceChildren();
  $('ghMore').hidden = true;
}

/** The first page of the history (`more`: the next one), when the panel shows it. */
async function loadHistory(more = false) {
  const g = meta?.github;
  // a fresh start replaces a page being loaded (its answer is then dropped below)
  if (!gh || !g || !$('ghHistory').open || (more && ghHist.loading)) return;
  const key = fileKey(g);
  if (!more || ghHist.key !== key) { clearHistory(); ghHist.key = key; }
  const h = ghHist;
  h.loading = true;
  $('ghMore').disabled = true;
  const list = $('ghVersions');
  try {
    const r = await gh.commits(g.owner, g.repo, g.path, g.branch, h.page + 1);
    if (ghHist !== h || fileKey(meta?.github) !== key) return; // another board, or started again
    h.page++;
    h.more = r.more;
    // commits made since the last page push it down: those already shown are not shown twice
    const fresh = r.commits.filter((c) => !h.shas.has(c.sha));
    for (const c of fresh) h.shas.add(c.sha);
    list.append(...fresh.map((c) => versionRow(g, c)));
    if (!list.children.length) {
      const li = document.createElement('li');
      li.className = 'note';
      li.textContent = 'No commits of this file on its branch yet.';
      list.append(li);
    }
  } catch (e) {
    toast(e.message, 8000);
  } finally {
    h.loading = false;
    if (ghHist === h) { $('ghMore').hidden = !h.more; $('ghMore').disabled = false; }
  }
}

/** One version in the list: when, who, what it says, and what can be done with it. */
function versionRow(g, c) {
  const li = document.createElement('li');
  const head = document.createElement('div');
  head.className = 'vhead';
  const date = document.createElement('span');
  date.textContent = when(c.date);
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = c.author;
  head.append(date, who);
  const msg = document.createElement(c.url ? 'a' : 'span');
  msg.className = 'msg';
  msg.textContent = firstLine(c.message);
  msg.title = c.message;
  if (c.url) { msg.href = c.url; msg.target = '_blank'; msg.rel = 'noopener noreferrer'; }
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = 'open';
  open.title = 'open this version as a new board (a copy, not linked)';
  open.addEventListener('click', () => ghOpenVersion(g, c));
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.className = 'restore';
  restore.textContent = 'restore';
  restore.title = 'make this board as it was in this version (undo takes it back; commit saves it)';
  restore.disabled = readOnly();
  restore.addEventListener('click', () => ghRestore(g, c));
  const btns = document.createElement('div');
  btns.className = 'vbtns';
  btns.append(open, restore);
  li.append(head, msg, btns);
  return li;
}

/** A version of the board's file, read like any file (`keep`: its items keep their ids). */
async function versionData(g, c, keep) {
  const f = await gh.fileAt(g.owner, g.repo, g.path, c.sha);
  if (!f) throw new Error(`That commit deleted ${g.path}: pick an earlier version.`);
  try { return await readBoardFile(f.text, keep); } catch (e) { throw new Error(`${g.path} in that version is not a board: ${e.message}`); }
}

function ghOpenVersion(g, c) {
  return ghTask(async () => {
    const data = await versionData(g, c, false);
    ghStill();
    data.name = `${data.name} (${when(c.date)})`;
    toggleGitHub(false);
    await addBoard(data);
  });
}

function ghRestore(g, c) {
  return ghTask(async () => {
    if (fileKey(meta.github) !== fileKey(g)) return; // unlinked, or another board meanwhile
    g = meta.github;
    if (readOnly()) throw new Error('This board is view-only here: it cannot be restored to an earlier version.');
    if (!confirm(`Make this board as it was on ${when(c.date)} (“${firstLine(c.message)}”)? Undo takes the drawing back; commit saves it to GitHub.`)) return;
    finishEdit();
    const data = await versionData(g, c, true);
    ghStill();
    // first catch up with the file as it is now, so that the next commit writes the version,
    // not a merge of it with what was committed there since this board last caught up
    const head = await gh.getFile(g.owner, g.repo, g.path, g.branch);
    ghStill();
    if (fileKey(meta.github) !== fileKey(g) || readOnly()) return;
    if (head && head.sha !== g.sha) {
      await mergeIn(g, head);
      g.at = Date.now();
      await saveLink(meta, g);
      ghStill();
      if (fileKey(meta.github) !== fileKey(g) || readOnly()) return;
    }
    const r = restoreTo(editor.board.all(), data.items);
    // its name and paper too
    const look = data.name !== meta.name || data.background !== renderer.background || data.surface !== surfaceOf();
    if (!r.remove.length && !r.add.length && !look) { toast('The board is already as in that version.'); return; }
    if (r.remove.length || r.add.length) editor.board.commit(r.remove, r.add);
    if (look) {
      if (data.name !== meta.name) { meta.name = data.name; meta.nameV = replica.tick(); session?.renamed(); }
      if (data.background !== renderer.background) { renderer.background = data.background; meta.background = data.background; renderer.request(); }
      if (data.surface !== surfaceOf()) { meta.surface = data.surface; applySurface(); }
      showMeta();
      await saveLook();
      updateGitHub();
    }
    if (data.skipped) toast(`Restored, without ${data.skipped} item(s) of that version that could not be read. Commit to save it.`, 8000);
    else toast(`Restored the version of ${when(c.date)}. Commit to save it to GitHub.`, 6000);
  });
}

// ---- toolbar ------------------------------------------------------------------

/** The tool whose colours and sizes the toolbar shows: pen, highlighter or text. */
const styleTool = () => (['highlighter', 'text'].includes(editor.tool) ? editor.tool : 'pen');

function buildToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => editor.setTool(b.dataset.tool));
  wireColorPanel();
  $('undo').addEventListener('click', () => editor.undo());
  $('redo').addEventListener('click', () => editor.redo());
  $('imageBtn').addEventListener('click', () => $('imageFile').click());
  $('imageFile').addEventListener('change', (e) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    addImageFiles(files);
  });
  updateToolbar();
}

function pickColor(color) {
  if (editor.tool === 'lasso' && editor.selection.size) { editor.recolorSelection(color); return; }
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { color });
  if (editing) { editing.color = color; editing.el.style.color = shown(color); editing.el.focus(); }
}

// ---- another colour: the wheel ----------------------------------------------------

/** The wheel's colour while it is open: hue, saturation, brightness (colorwheel.js). */
let hsv = { h: 0, s: 1, v: 1 };

function recentColors() {
  try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]').map(normalHex).filter(Boolean); } catch { return []; }
}

/** Take a colour from the wheel: for the tool, or for the selection. */
function useColor(color) {
  pickColor(color);
  localStorage.setItem(RECENT, JSON.stringify(remember(recentColors(), color)));
  showRecent();
}

function showRecent() {
  $('recentColors').replaceChildren(...recentColors().map((c) => {
    const b = button('swatch', c, false, () => { hsv = hexToHsv(c); showWheel(); useColor(c); });
    b.style.setProperty('--c', c);
    return b;
  }));
}

/** Show `hsv` on the wheel, the slider, the preview and the hex field. */
function showWheel(hex = true) {
  const color = hsvToHex(hsv.h, hsv.s, hsv.v);
  const panel = $('colorPanel'), wheel = $('wheel');
  panel.style.setProperty('--c', color);
  panel.style.setProperty('--full', hsvToHex(hsv.h, hsv.s, 1));
  const r = wheel.clientWidth / 2;
  const p = wheelPoint(hsv.h, hsv.s, r);
  $('wheelThumb').style.left = `${r + p.x}px`;
  $('wheelThumb').style.top = `${r + p.y}px`;
  wheel.setAttribute('aria-valuetext', color);
  $('brightness').value = String(Math.round(hsv.v * 100));
  if (hex) $('colorHex').value = color;
  return color;
}

function toggleColor(show = $('colorPanel').hidden) {
  const panel = $('colorPanel'), btn = $('customBtn');
  panel.hidden = !show;
  btn.setAttribute('aria-expanded', String(show));
  if (!show) return;
  // under the rainbow button, or above it when the toolbar is at the bottom (a narrow
  // window), inside the window
  const r = btn.getBoundingClientRect();
  const h = panel.offsetHeight;
  const top = r.bottom + 10 + h <= innerHeight - 8 ? r.bottom + 10 : r.top - 10 - h;
  panel.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, top))}px`;
  panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.left + r.width / 2 - panel.offsetWidth / 2))}px`;
  const old = hsv;
  hsv = hexToHsv(editor.styles[styleTool()].color);
  if (!hsv.s) hsv.h = old.h; // a grey has no hue: keep the last one
  showWheel();
  showRecent();
}

function wireColorPanel() {
  $('customBtn').addEventListener('click', () => toggleColor());
  const wheel = $('wheel');
  let dragging = null;
  const at = (e) => {
    const r = wheel.getBoundingClientRect();
    ({ h: hsv.h, s: hsv.s } = wheelAt(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2, r.width / 2));
    showWheel();
  };
  wheel.addEventListener('pointerdown', (e) => {
    if (dragging !== null) return;
    e.preventDefault();
    if (!editing) wheel.focus(); // a text box being written keeps the focus (its colour is picked)
    dragging = e.pointerId;
    wheel.setPointerCapture(e.pointerId);
    // from a dark grey (black ink), a colour on the wheel means that colour, not a near-black
    if (hsv.s < 0.35 && hsv.v < 0.4) hsv.v = 1;
    at(e);
  });
  wheel.addEventListener('pointermove', (e) => { if (e.pointerId === dragging) at(e); });
  const end = (e) => {
    if (e.pointerId !== dragging) return;
    dragging = null;
    if (e.type === 'pointerup') useColor(showWheel());
  };
  wheel.addEventListener('pointerup', end);
  wheel.addEventListener('pointercancel', end);
  wheel.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 15 : 5;
    if (e.key === 'ArrowLeft') hsv.h = (hsv.h + 360 - step) % 360;
    else if (e.key === 'ArrowRight') hsv.h = (hsv.h + step) % 360;
    else if (e.key === 'ArrowUp') hsv.s = Math.min(1, hsv.s + step / 100);
    else if (e.key === 'ArrowDown') hsv.s = Math.max(0, hsv.s - step / 100);
    else return;
    e.preventDefault();
    e.stopPropagation();
    useColor(showWheel());
  });
  $('brightness').addEventListener('input', (e) => { hsv.v = Number(e.target.value) / 100; showWheel(); });
  $('brightness').addEventListener('change', () => useColor(showWheel()));
  $('colorHex').addEventListener('input', (e) => {
    const c = normalHex(e.target.value);
    if (!c) return;
    const old = hsv;
    hsv = hexToHsv(c);
    if (!hsv.s) hsv.h = old.h;
    showWheel(false);
  });
  $('colorHex').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const c = normalHex(e.target.value);
    if (c) useColor(c); else e.target.value = showWheel();
  });
}

function pickSize(size) {
  const t = styleTool();
  if (editor.tool !== t) editor.setTool(t);
  editor.setStyle(t, { size });
  if (editing) { editing.size = size; placeEditor(); editing.el.focus(); }
}

function button(cls, title, pressed, onClick, content) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.setAttribute('aria-pressed', String(pressed));
  if (content) b.append(content);
  b.addEventListener('click', onClick);
  return b;
}

function updateToolbar() {
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === editor.tool));
  const canvas = $('board');
  canvas.className = `board tool-${editor.tool}`;
  updateCursor();
  const custom = $('customBtn');
  if (editor.tool === 'eraser') {
    // the eraser's options take the colours' place
    const { mode, size } = editor.eraser;
    custom.hidden = true;
    toggleColor(false);
    $('swatches').replaceChildren(
      button('mode', 'erase whole strokes', mode === 'stroke', () => editor.setEraser({ mode: 'stroke' }), 'strokes'),
      button('mode', 'erase only where the eraser passes', mode === 'partial', () => editor.setEraser({ mode: 'partial' }), 'partial'),
    );
    $('sizes').replaceChildren(...SIZES.eraser.map((r, k) => {
      const dot = document.createElement('span');
      dot.className = 'ring';
      dot.style.width = dot.style.height = `${6 + k * 5}px`;
      return button('icon size', `eraser ${['small', 'medium', 'large'][k]}`, r === size, () => editor.setEraser({ size: r }), dot);
    }));
    return;
  }
  if (editor.tool === 'lasso' && editor.selection.size) {
    // something selected: its colours (to recolour it) and where it is in the stack
    const icon = (d) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const path of d) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); svg.append(p); }
      return svg;
    };
    $('sizes').replaceChildren(
      button('icon', 'to the back (Ctrl+Shift+[)', false, () => editor.restack('back'), icon(['M12 4v12', 'M7 11l5 5 5-5', 'M5 20h14'])),
      button('icon', 'backward (Ctrl+[)', false, () => editor.restack('backward'), icon(['M12 5v12', 'M7 12l5 5 5-5'])),
      button('icon', 'forward (Ctrl+])', false, () => editor.restack('forward'), icon(['M12 19V7', 'M7 12l5-5 5 5'])),
      button('icon', 'to the front (Ctrl+Shift+])', false, () => editor.restack('front'), icon(['M12 20V8', 'M7 13l5-5 5 5', 'M5 4h14'])),
      button('icon', 'copy as picture (Ctrl+Shift+C)', false, copyPicture, icon(['M4 6h16v12H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M15.5 9.5h.01'])),
    );
  }
  if (editor.tool === 'laser' || editor.tool === 'pan' || editor.tool === 'space' || editor.tool === 'frame') {
    custom.hidden = true;
    toggleColor(false);
    $('swatches').replaceChildren();
    $('sizes').replaceChildren();
    return;
  }
  custom.hidden = false;
  const t = styleTool();
  const style = editor.styles[t];
  const colors = t === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const recolour = editor.tool === 'lasso' && editor.selection.size > 0;
  $('swatches').replaceChildren(...colors.map((c) => {
    const b = button('swatch', recolour ? `give the selection this colour (${c})` : c, !recolour && c === style.color, () => pickColor(c));
    // as the colour shows on this board (highlighters show as they are)
    b.style.setProperty('--c', t === 'highlighter' ? c : shown(c));
    return b;
  }));
  // a colour of none of the swatches: the rainbow ring shows it is chosen
  custom.classList.toggle('on', !recolour && !colors.includes(style.color));
  custom.style.setProperty('--c', t === 'highlighter' ? style.color : shown(style.color));
  if (recolour) return;
  $('sizes').replaceChildren(...SIZES[t].map((s, k) => {
    const name = ['small', 'medium', 'large'][k];
    let mark;
    if (t === 'text') {
      mark = document.createElement('span');
      mark.className = 'letter';
      mark.textContent = 'A';
      mark.style.fontSize = `${11 + k * 4}px`;
    } else {
      mark = document.createElement('span');
      mark.className = 'dot';
      const px = t === 'pen' ? 3 + k * 4 : 6 + k * 4;
      mark.style.width = mark.style.height = `${px}px`;
    }
    return button('icon size', `${name} ${t}`, s === style.size, () => pickSize(s), mark);
  }));
}

function updateHistory() {
  $('undo').disabled = !editor.board.canUndo;
  $('redo').disabled = !editor.board.canRedo;
}

/** The view bar's pages: on a board of pages, which page is in view. */
function updatePages() {
  const nb = editor.board.pages();
  const ro = readOnly();
  $('pageBar').hidden = !nb;
  $('pagePaneBtn').hidden = !nb;
  syncPagePane();
  placePageGaps();
  if (!nb) return;
  const k = editor.currentPage();
  $('pageNo').textContent = `${k + 1} / ${nb.n}`;
  paneCurrent(k);
  $('pageUp').disabled = ro || k === 0;
  $('pageDown').disabled = ro || k === nb.n - 1;
}

/** screen pixels from the window's top to below the controls there, and from its bottom to above those there (layout) */
let edgeTop = 64, edgeBottom = 60;
/** a ＋ before the first page or after the last: this far from the page (screen pixels) */
const EDGE_PLUS_PX = 22;

/**
 * ＋ on the board, for each place a page can be added that is in sight: in the gap between
 * two pages, above the first and below the last (the view may go far enough past them for it
 * to show clear of the controls: `Editor.setEdgeRoom`). Not on view-only boards, at the page
 * limit, or while presenting.
 */
function placePageGaps() {
  const nb = editor.board.pages();
  const box = $('pageGaps');
  const on = !!nb && !readOnly() && !show && nb.n < MAX_NOTEBOOK_PAGES;
  const room = EDGE_PLUS_PX + 16;
  editor.setEdgeRoom(on ? { above: edgeTop + room, below: edgeBottom + room } : null);
  box.hidden = !on;
  if (!on) { box.replaceChildren(); return; }
  const c = editor.camera;
  const step = nb.h + NOTEBOOK_GAP;
  const [sx] = toScreen(c, nb.x + nb.w / 2, 0);
  // where the ＋ for a page at place `at` goes (screen y)
  const yOf = (at) => {
    if (at === 0) return toScreen(c, 0, nb.y)[1] - EDGE_PLUS_PX;
    if (at === nb.n) return toScreen(c, 0, nb.y + nb.n * step - NOTEBOOK_GAP)[1] + EDGE_PLUS_PX;
    return toScreen(c, 0, nb.y + at * step - NOTEBOOK_GAP / 2)[1];
  };
  // the places in sight (or nearly)
  const first = Math.max(0, Math.floor((c.y - nb.y) / step));
  const last = Math.min(nb.n, Math.ceil((c.y + innerHeight / c.zoom - nb.y) / step));
  const kids = [];
  for (let at = first; at <= last; at++) {
    const sy = yOf(at);
    if (sy < -20 || sy > innerHeight + 20) continue;
    let b = box.children[kids.length];
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.className = 'pagegap';
      b.textContent = '+';
    }
    b.dataset.at = String(at);
    // what it says hangs on the number of pages too: set it whenever it differs
    const title = `add an empty page ${at === 0 ? 'before the first page' : at === nb.n ? 'after the last page' : `between pages ${at} and ${at + 1}`}`;
    if (b.title !== title) {
      b.title = title;
      b.setAttribute('aria-label', title);
    }
    b.style.left = `${sx}px`;
    b.style.top = `${sy}px`;
    kids.push(b);
  }
  if (kids.length !== box.children.length || kids.some((b, i) => box.children[i] !== b)) box.replaceChildren(...kids);
}

// ---- the pages pane --------------------------------------------------------------

/** local storage: '1' while the pages pane is wanted (it shows on boards of pages) */
const PAGE_PANE = 'whiteboard:pagePane';
/** a page's picture is drawn this long after the last change to it */
const PANE_DRAW_MS = 400;
/** pages drawn at a time before the page gets its turn again */
const PANE_BATCH = 4;

let pagePaneWanted = (() => { try { return localStorage.getItem(PAGE_PANE) === '1'; } catch { return false; } })();
/** what the pages' pictures were made for: the pages' place, size and number, and the surface */
let paneKey = '';
/** pages whose pictures are to be drawn again, and those in (or near) sight in the pane */
const paneStale = new Set();
const paneSeen = new Set();
/** pages drawn with something still loading (a picture, a text box): drawn again a little later */
const paneLater = new Set();
let paneTimer = 0, laterTimer = 0;
/** how often each page in `paneLater` has been drawn again: past `PANE_TRIES`, it is let be */
const paneTries = new Map();
const PANE_TRIES = 20;
let paneObserver = null;
let paneAt = -1;

const paneShown = () => !$('pagePane').hidden;
/** Where the pane ends, and the board's room begins (screen pixels). */
const paneRight = () => $('pagePane').getBoundingClientRect().right + GAP;

function togglePagePane(open = !pagePaneWanted) {
  pagePaneWanted = open;
  try { localStorage.setItem(PAGE_PANE, open ? '1' : '0'); } catch { /* only for now */ }
  updatePagePane();
}

/** Whether the pane is to be shown: wanted, on a board of pages, not presenting. */
const paneWanted = () => pagePaneWanted && !!editor.board.pages() && !show;

/** Show or hide the pages pane as it is wanted, and keep the board's pages clear of it. */
function updatePagePane() {
  const on = paneWanted();
  $('pagePaneBtn').setAttribute('aria-expanded', String(on));
  $('pagePaneBtn').setAttribute('aria-pressed', String(on));
  $('pagePane').hidden = !on;
  if (!on) {
    paneKey = '';
    paneAt = -1;
    $('pageThumbs').replaceChildren();
    paneSeen.clear();
    paneStale.clear();
    paneLater.clear();
    paneTries.clear();
    editor.setInset(0);
    return;
  }
  fillPagePane();
  editor.setInset(paneRight());
}

/** On a change of the board's pages: the pane shown or hidden, or made again for other pages. */
function syncPagePane() {
  if (paneWanted() !== paneShown()) { updatePagePane(); return; }
  if (paneShown()) fillPagePane();
}

/** A picture's slot for each page, made again only when the pages are other ones. */
function fillPagePane() {
  const nb = editor.board.pages();
  const key = nb ? `${nb.x},${nb.y},${nb.w},${nb.h},${nb.n},${renderer.surface},${readOnly()}` : '';
  if (key === paneKey) return;
  paneKey = key;
  paneAt = -1;
  paneSeen.clear();
  paneStale.clear();
  paneLater.clear();
  paneTries.clear();
  paneObserver ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      const k = Number(e.target.dataset.k);
      if (e.isIntersecting) paneSeen.add(k); else paneSeen.delete(k);
    }
    schedulePane(0);
  }, { root: $('pagePane'), rootMargin: '300px 0px' });
  paneObserver.disconnect();
  const items = [];
  const ro = readOnly();
  const canAdd = !ro && nb.n < MAX_NOTEBOOK_PAGES;
  // ＋ before page `at` (at n: after the last)
  const plus = (at) => {
    const p = document.createElement('button');
    p.type = 'button';
    p.className = 'pageins';
    p.dataset.at = String(at);
    const what = at === 0 ? 'before the first page' : at === nb.n ? 'after the last page' : `between pages ${at} and ${at + 1}`;
    p.title = `add an empty page ${what}`;
    p.setAttribute('aria-label', p.title);
    const sign = document.createElement('span');
    sign.textContent = '+';
    p.append(sign);
    return p;
  };
  for (let k = 0; k < nb.n; k++) {
    const li = document.createElement('li');
    if (canAdd) li.append(plus(k));
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.k = String(k);
    b.title = `page ${k + 1}`;
    const c = document.createElement('canvas');
    // the page's shape before it is drawn
    c.width = 120;
    c.height = Math.round((120 * nb.h) / nb.w);
    const n = document.createElement('span');
    n.textContent = String(k + 1);
    b.append(c, n);
    const page = document.createElement('div');
    page.className = 'pagethumb';
    page.append(b);
    // the last page is not deleted (only what is on it): no ✕ on a lone page
    if (!ro && nb.n > 1) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'pagedel';
      x.dataset.del = String(k);
      x.title = `delete page ${k + 1} and what is on it (undo brings it back)`;
      x.setAttribute('aria-label', `delete page ${k + 1}`);
      x.textContent = '✕';
      page.append(x);
    }
    li.append(page);
    items.push(li);
    paneStale.add(k);
    paneObserver.observe(b);
  }
  if (canAdd) {
    const end = document.createElement('li');
    end.className = 'end';
    end.append(plus(nb.n));
    items.push(end);
  }
  $('pageThumbs').replaceChildren(...items);
  paneCurrent(editor.currentPage());
}

/** Mark the page in view in the pane, and keep it in sight there. */
function paneCurrent(k) {
  if (!paneShown() || k === paneAt) return;
  const list = $('pageThumbs').children;
  list[paneAt]?.classList.remove('current');
  paneAt = k;
  const li = list[k];
  if (!li) return;
  li.classList.add('current');
  li.querySelector('button[data-k]').setAttribute('aria-current', 'page');
  for (const o of list) if (o !== li) o.querySelector('button[data-k]')?.removeAttribute('aria-current');
  li.scrollIntoView({ block: 'nearest' });
}

/** The pages a change touched are drawn again (all of them if the pages themselves changed). */
function paneChanged(change) {
  if (!paneShown()) return;
  const nb = editor.board.pages();
  if (!nb) return;
  for (const it of [...change.removed, ...change.added]) {
    if (it.kind === 'pages') { syncPagePane(); paneAllStale(); return; }
    if (!it.bbox) continue;
    const [a, b] = pagesOf(nb, it.bbox);
    for (let k = a; k <= b; k++) paneStale.add(k);
  }
  schedulePane();
}

function paneAllStale() {
  if (!paneShown()) return;
  const nb = editor.board.pages();
  if (!nb) return;
  if (paneKey !== `${nb.x},${nb.y},${nb.w},${nb.h},${nb.n},${renderer.surface},${readOnly()}`) { fillPagePane(); return; }
  for (let k = 0; k < nb.n; k++) paneStale.add(k);
  schedulePane();
}

function schedulePane(ms = PANE_DRAW_MS) {
  clearTimeout(paneTimer);
  paneTimer = setTimeout(drawPane, ms);
}

/** Draw the pages in sight whose pictures are out of date, a few at a time. */
function drawPane() {
  const nb = editor.board.pages();
  if (!paneShown() || !nb) return;
  const list = $('pageThumbs').children;
  const dpr = devicePixelRatio || 1;
  let drawn = 0;
  // the page in view and those near it first
  const todo = [...paneSeen].filter((k) => paneStale.has(k)).sort((a, b) => Math.abs(a - paneAt) - Math.abs(b - paneAt));
  for (const k of todo) {
    if (drawn >= PANE_BATCH) break;
    const canvas = list[k]?.querySelector('canvas');
    if (!canvas || k >= nb.n) { paneStale.delete(k); continue; }
    const w = canvas.clientWidth || 120;
    const h = (w * nb.h) / nb.w;
    const { complete } = renderer.thumbnail({ box: pageRect(nb, k), w, h, pad: 0, dpr, canvas });
    paneStale.delete(k);
    // counted per page, so that one that never completes (a text box that will not draw)
    // does not use up the tries of the others
    const tries = complete ? 0 : (paneTries.get(k) ?? 0) + 1;
    if (tries && tries <= PANE_TRIES) { paneLater.add(k); paneTries.set(k, tries); } else { paneLater.delete(k); paneTries.delete(k); }
    drawn++;
  }
  if (todo.length > drawn) schedulePane(16);
  else if (paneLater.size && !laterTimer) {
    laterTimer = setTimeout(() => {
      laterTimer = 0;
      for (const k of paneLater) paneStale.add(k);
      paneLater.clear();
      drawPane();
    }, 500);
  }
}

function updateZoom() {
  $('zoomLabel').textContent = `${Math.round(editor.camera.zoom * 100)} %`;
}

let overSelection = false;
let overHandle = null; // the selection's handle under the pointer: 'turn', 'scale' or null
function updateCursor() {
  const c = $('board');
  c.classList.toggle('panning', editor.spacePan || editor.gesture?.kind === 'pan');
  c.classList.toggle('grabbing', editor.gesture?.kind === 'pan');
  c.classList.toggle('over-selection', overSelection || editor.gesture?.kind === 'move');
  const handle = { rotate: 'turn', scale: 'scale' }[editor.gesture?.kind] ?? (editor.gesture ? null : overHandle);
  c.classList.toggle('over-turn', handle === 'turn');
  c.classList.toggle('over-scale', handle === 'scale');
  // inserting space: which way, once the drag has told
  const axis = editor.gesture?.kind === 'space' ? editor.gesture.axis : null;
  c.classList.toggle('space-y', axis === 'y');
  c.classList.toggle('space-x', axis === 'x');
}

// ---- text ---------------------------------------------------------------------

/** The text box being written: the textarea, and where and how the box will be. */
let editing = null;

function placeEditor() {
  const e = editing;
  const c = editor.camera;
  const [sx, sy] = toScreen(c, e.x, e.y);
  e.el.style.left = `${sx}px`;
  e.el.style.top = `${sy}px`;
  e.el.style.fontSize = `${e.size * c.zoom}px`;
  e.el.style.color = shown(e.color);
  // a turned text box is written turned
  e.el.style.transformOrigin = '0 0';
  e.el.style.transform = e.rot ? `rotate(${e.rot}deg)` : '';
}

/** Write a text box: an existing one ({item}) or a new one at world point ({x, y}). */
function startEdit({ item = null, x, y }) {
  finishEdit();
  if (readOnly()) return;
  const style = editor.styles.text;
  const ta = document.createElement('textarea');
  ta.className = 'texteditor';
  ta.spellcheck = false;
  ta.maxLength = MAX_TEXT; // what a board file may hold
  ta.value = item?.text ?? '';
  ta.placeholder = 'text, $maths$ or $$maths$$';
  ta.setAttribute('aria-label', 'text: maths between $…$ (inline) or $$…$$ (displayed)');
  editing = { item, x: item?.x ?? x, y: item?.y ?? y, size: item?.size ?? style.size, color: item?.color ?? style.color, rot: item?.rot ?? 0, el: ta };
  if (item) editor.setEditing(item.id);
  placeEditor();
  document.body.append(ta);
  ta.addEventListener('blur', () => finishEdit());
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finishEdit(); }
  });
  setTimeout(() => ta.focus(), 0);
}

function finishEdit() {
  if (!editing) return;
  const e = editing.item ? followEdit(editing, editor.board.get(editing.item.id)) : editing;
  editing = null;
  e.el.remove();
  editor.setEditing(null);
  commitTextBox(e.item, { x: e.x, y: e.y, text: e.el.value.replace(/\s+$/, ''), size: e.size, color: e.color });
}

// ---- LaTeX macros (math.js): the board's, from its text boxes --------------------

/** The board's macros: those its text boxes define. */
let macros = new Map();

/** Whether an item may define macros. */
const defines = (it) => it.kind === 'text' && it.text.includes('newcommand');

/** The board's text boxes changed what they define: draw again those that look different. */
function updateMacros() {
  const m = collectMacros(editor.board.items.values());
  if (sameMacros(m, macros)) return;
  macros = m;
  renderer.setMacros(m);
  paneAllStale();
}

/**
 * Write text box `old` (or a new one) with `fields` (but w × h), measured with the macros
 * the board will have then. If it changes what is defined, the other text boxes that look
 * different are measured again, and changed in the same step. (Other ways definitions
 * change, by undo, deleting, a peer or a file, leave sizes as they are until the boxes are
 * edited: they are drawn with room to spare, textRoom.)
 */
function commitTextBox(old, fields) {
  const { text, size } = fields;
  const others = [...editor.board.items.values()].filter((it) => it.id !== old?.id);
  const next = collectMacros(text ? [...others, { kind: 'text', id: old?.id ?? '', z: old?.z ?? Infinity, text }] : others);
  const { w, h } = text ? texts.measure(text, size, next) : { w: 0, h: 0 };
  const also = [];
  if (!sameMacros(next, macros)) {
    for (const it of others) {
      if (it.kind !== 'text' || macrosUsed(it.text, macros) === macrosUsed(it.text, next)) continue;
      const r = texts.measure(it.text, it.size, next);
      if (Math.abs(r.w - it.w) > 0.5 || Math.abs(r.h - it.h) > 0.5) also.push(makeText({ ...it, w: Math.round(r.w * 100) / 100, h: Math.round(r.h * 100) / 100 }));
    }
  }
  return editor.commitText(old, { ...fields, w, h }, also);
}

// ---- pictures -----------------------------------------------------------------

const MAX_SIDE = 4096;
/** A picture file put on the board here: decoded once, then made at most MAX_SIDE a side. */
const insertable = ({ width, height }) => Math.max(width, height) <= 32768 && width * height <= 2 ** 28;

async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Put picture files (and PDFs: their pages) on the board, around world point `at` (or the middle of the view). */
async function addImageFiles(files, at = null) {
  // a view-only board takes none (nor keeps their bytes), nor does a slide show (it has no lasso)
  if (readOnly() || show) return;
  const pdfs = files.filter((f) => namedPDF(f.type, f.name));
  files = files.filter((f) => !pdfs.includes(f));
  for (const f of pdfs) await importPDF(f, at);
  if (!files.length) return;
  const pictures = [];
  for (const f of files) {
    if (!IMAGE_TYPES.includes(f.type)) { toast(`${f.name || 'This file'} is not a PNG, JPEG, GIF or WebP picture.`); continue; }
    try {
      let blob = f;
      // decoded whole before it is made smaller: one that says it is huge (a few hundred KB of
      // PNG can say 40000 × 40000) is not decoded at all
      const size = await blobPictureSize(blob);
      if (size && !insertable(size)) { toast(`${f.name || 'This picture'} is too big (${size.width} × ${size.height}).`); continue; }
      let bmp = await createImageBitmap(blob);
      if (Math.max(bmp.width, bmp.height) > MAX_SIDE) {
        // very big pictures are made smaller (a board is not a photo archive)
        const k = MAX_SIDE / Math.max(bmp.width, bmp.height);
        const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        blob = await c.convertToBlob({ type: f.type === 'image/png' ? 'image/png' : 'image/jpeg', quality: 0.9 });
        bmp = await createImageBitmap(blob);
      }
      const id = await sha256(await blob.arrayBuffer());
      await store.putAsset({ id, blob });
      renderer.addBitmap(id, bmp);
      pictures.push({ asset: id, w: bmp.width, h: bmp.height });
    } catch (err) {
      console.error(err);
      toast(`Could not read the picture ${f.name ?? ''}: ${err?.message ?? err}`);
    }
  }
  editor.insertImages(pictures, at);
}

/** pdf.js (vendor/pdfjs), loaded the first time a PDF comes in. */
let pdfjs = null;
async function loadPDFjs() {
  if (!pdfjs) {
    const lib = await import('../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    pdfjs = lib;
  }
  return pdfjs;
}

/** A PDF import under way (one at a time): set `stop` to end it. */
let pdfImport = null;

/** Put the pages of PDF file `file` on the board as pictures, the first one's middle at `at`. */
async function importPDF(file, at = null) {
  if (readOnly() || show) return;
  if (pdfImport) { toast('A PDF is being imported already: wait for it to finish.'); return; }
  // on pages, only as many as there is room for: none are drawn and kept for nothing
  const room = () => { const nb = editor.board.pages(); return nb ? MAX_NOTEBOOK_PAGES - nb.n : Infinity; };
  const full = `This board has ${MAX_NOTEBOOK_PAGES} pages, as many as it may: no more can be added.`;
  if (room() <= 0) { toast(full, 6000); return; }
  const job = pdfImport = { stop: false };
  const on = meta;
  const still = () => !job.stop && meta === on && !readOnly() && !show;
  let task = null;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (!isPDF(data)) throw new Error(`${file.name || 'This file'} is not a PDF.`);
    const lib = await loadPDFjs();
    const base = new URL('../vendor/pdfjs/', import.meta.url).href;
    task = lib.getDocument({
      data,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      useWasm: false, // the JavaScript decoders: the CSP allows no WebAssembly
      isEvalSupported: false,
      enableXfa: false,
    });
    let asked = false;
    task.onPassword = (answer, reason) => {
      const again = asked && reason === lib.PasswordResponses.INCORRECT_PASSWORD;
      asked = true;
      const pw = prompt(again ? `Wrong password. The password of ${file.name || 'this PDF'}:` : `${file.name || 'This PDF'} is protected. Its password:`);
      if (pw === null) { job.stop = true; task.destroy(); } else answer(pw);
    };
    const doc = await task.promise;
    const n = Math.min(doc.numPages, MAX_PAGES, room());
    if (n <= 0) { toast(full, 6000); return; }
    if (doc.numPages > n) toast(`Only the first ${n} of its ${doc.numPages} pages are imported${n < MAX_PAGES ? `: the board has room for no more` : ''}.`, 6000);
    const pages = [];
    for (let k = 1; k <= n && still(); k++) {
      toast(`Importing ${file.name || 'the PDF'}: page ${k} of ${n}…`, 60000);
      const page = await doc.getPage(k);
      const box = page.getViewport({ scale: 1 }); // as turned by its /Rotate
      const r = pageRaster(box.width, box.height);
      const canvas = document.createElement('canvas');
      canvas.width = r.px;
      canvas.height = r.py;
      const viewport = page.getViewport({ scale: r.scale });
      // stretched to whole pixels: a page a fraction of a pixel short would leave a line
      const transform = [r.px / viewport.width, 0, 0, r.py / viewport.height, 0, 0];
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, transform, background: '#ffffff' }).promise;
      page.cleanup();
      const blob = await pageBlob(canvas);
      canvas.width = canvas.height = 0;
      const id = await sha256(await blob.arrayBuffer());
      // only kept: the renderer decodes it when drawn, no bigger than it is drawn
      await store.putAsset({ id, blob });
      pages.push({ asset: id, w: r.w, h: r.h });
    }
    if (!still() || !pages.length) { $('toast').hidden = true; return; }
    const items = editor.insertPages(pages, at, pages.map((_, k) => pageName(file.name, k + 1)));
    // the first page, fitted in the window
    if (items.length) editor.setCamera(fit([items[0].x, items[0].y, items[0].x + items[0].w, items[0].y + items[0].h], innerWidth, innerHeight));
    // on pages, the pictures alone (as many as there was room for), as pages; else with frames
    const paged = !!editor.board.pages(), added = paged ? items.length : items.length / 2;
    toast(!added ? full
      : paged ? (added === 1 ? 'The page is in, after the page that was in view: write on it.' : `Its ${added} pages are in, after the page that was in view.`)
        : added === 1 ? 'The page is on the board, as a slide: write on it.' : `Its ${added} pages are on the board, one under another, as slides.`, 6000);
  } catch (e) {
    if (job.stop) { $('toast').hidden = true; return; }
    console.error(e);
    const name = e?.name ?? '';
    toast(name === 'InvalidPDFException' ? `${file.name || 'This file'} is not a PDF that can be read.`
      : name === 'PasswordException' ? 'The PDF was not opened: it needs its password.'
      : `Could not import ${file.name || 'the PDF'}: ${e?.message ?? e}`, 8000);
  } finally {
    if (pdfImport === job) pdfImport = null;
    task?.destroy();
  }
}

/** A page's picture: WebP where the browser writes it (small and sharp), else JPEG. */
function pageBlob(canvas) {
  const encode = (type) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the page could not be made into a picture'))), type, 0.9));
  return encode('image/webp').then((b) => (b.type === 'image/webp' ? b : encode('image/jpeg')));
}

// ---- clipboard ----------------------------------------------------------------

/** What was last copied from a board here: the clipboard holds this marker for it. */
let copyMark = null;
const COPY_MARK = /^whiteboard:[a-z0-9]{12}$/;

function onCopy(e, cut = false) {
  if (libOpen()) return;
  if (typing(document.activeElement) || !editor.selection.size) return;
  e.preventDefault();
  if (cut) editor.cut(); else editor.copy();
  copyMark = `whiteboard:${newId()}`;
  e.clipboardData.setData('text/plain', copyMark);
}

function onPaste(e) {
  if (libOpen()) return;
  if (typing(document.activeElement)) return;
  // a view-only board takes nothing; a slide show has only the writing tools (no lasso)
  if (readOnly() || show) return;
  const data = e.clipboardData;
  if (!data) return;
  e.preventDefault();
  const files = [...data.files].filter((f) => f.type.startsWith('image/') || namedPDF(f.type, f.name));
  let text = data.getData('text/plain');
  const at = editor.pointer;
  if (files.length) { addImageFiles(files, at); return; }
  if (text && text === copyMark) { editor.paste(); return; }
  // the marker of a copy made in another tab, or before a reload: its items are not here
  if (COPY_MARK.test(text)) { toast('What was copied in another tab cannot be pasted here: copy it again in this one.'); return; }
  if (text.trim()) {
    // text from elsewhere: a text box with it, under the pointer
    if (text.length > MAX_TEXT) {
      text = text.slice(0, MAX_TEXT);
      toast(`Only the first ${MAX_TEXT} characters were pasted: a text box holds no more.`, 6000);
    }
    const [x, y] = at ?? toWorld(editor.camera, innerWidth / 2, innerHeight / 2);
    const item = commitTextBox(null, { x, y, text, size: editor.styles.text.size, color: editor.styles.text.color });
    if (item) { editor.setTool('lasso'); editor.setSelection([item.id]); }
    return;
  }
  if (editor.clipboard) editor.paste();
}

// ---- input --------------------------------------------------------------------

function pointerInput(e, base = e) {
  return {
    x: e.clientX, y: e.clientY,
    pressure: e.pressure, pointerType: base.pointerType,
    button: base.button, buttons: base.buttons, time: e.timeStamp, shift: e.shiftKey,
  };
}

function wireCanvas(canvas) {
  // fingers, the pen and the mouse: touch.js says who draws and when fingers move the view
  const touches = new Touches();
  /** the text box a finger's press opened */
  let touchEdit = null;
  /** the view before a lone finger panned it, put back if that finger was the hand */
  let viewMark = null;
  // the pen held still at the end of a stroke makes it a shape: the editor says when
  let holdTimer = 0, holdAt = null;
  const scheduleHold = () => {
    const due = editor.holdDue();
    if (due === holdAt) return;
    clearTimeout(holdTimer);
    holdAt = due;
    if (due === null) return;
    holdTimer = setTimeout(() => { holdAt = null; editor.hold(performance.now()); scheduleHold(); }, Math.max(0, due - performance.now()));
  };
  const ended = () => {
    clearTimeout(holdTimer);
    holdAt = null;
    if (following) updateFollow(); // the presenter's view, held back during the gesture
    sendAwareness(true);
    updateCursor();
  };
  const point = (e) => ({ id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, time: e.timeStamp });
  const run = (actions, e) => {
    for (const a of actions) {
      if (a.type === 'down') {
        const was = editing;
        editor.pointerDown(pointerInput(e));
        touchEdit = e.pointerType === 'touch' && editing !== was ? editing : null;
        if (!editor.gesture) {
          touches.release(e.pointerId);
          if (e.pointerType !== 'touch') canvas.releasePointerCapture(e.pointerId);
        }
        scheduleHold();
        updateCursor();
      } else if (a.type === 'move') {
        const events = touches.owner === a.id && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const ce of events.length ? events : [e]) editor.pointerMove(pointerInput(ce, e));
        if (touches.owner === a.id) scheduleHold();
      } else if (a.type === 'up') {
        const at = a.at ? { x: a.at.x, y: a.at.y, time: a.at.time, pointerType: 'touch', button: 0, buttons: 0 } : pointerInput(e);
        editor.pointerUp(at);
        ended();
      } else if (a.type === 'cancel') {
        editor.pointerCancel();
        ended();
      } else if (a.type === 'abort') {
        // the finger began a pinch, not a gesture: as if it never touched the board
        editor.abort();
        if (touchEdit && touchEdit === editing) finishEdit(); // empty: nothing is kept
        touchEdit = null;
        ended();
      } else if (a.type === 'view') {
        editor.moveView(a.dx, a.dy, a.x, a.y, a.f);
      } else if (a.type === 'mark') viewMark = editor.camera;
      else if (a.type === 'back') {
        if (viewMark) editor.setCamera(viewMark);
        viewMark = null;
      } else if (a.type === 'undo') editor.undo();
      else if (a.type === 'redo') editor.redo();
    }
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); // no autoscroll, and focus stays where ui.js puts it
    canvas.setPointerCapture(e.pointerId);
    const actions = touches.down(point(e));
    // a pointer that is heard (not a resting hand, nor one while another draws) closes the
    // panels and finishes the text box being edited, before the editor has it
    const heard = e.pointerType === 'touch' ? !touches.fingers.get(e.pointerId)?.ignored : actions.some((a) => a.type === 'down');
    if (heard) {
      toggleBoards(false);
      toggleShare(false);
      toggleExport(false);
      toggleColor(false);
      toggleGitHub(false);
      toggleSlides(false);
      document.activeElement?.blur?.();
    }
    run(actions, e);
  });
  canvas.addEventListener('pointermove', (e) => {
    run(touches.move(point(e)), e);
    sendAwareness();
    if (touches.owner === null && e.pointerType !== 'touch' && ['lasso', 'text', 'frame'].includes(editor.tool)) {
      // over what a drag would move: with the lasso the selection, a text box or picture, or a
      // frame's name, as a press takes them; with the frame tool a frame's name; with the text
      // tool a picture (a text box there is clicked to be edited)
      const over = editor.tool === 'lasso' ? !!editor.lassoTarget(e.clientX, e.clientY)
        : editor.tool === 'frame' ? !!editor.frameLabelAt(e.clientX, e.clientY)
          : editor.movableAt(e.clientX, e.clientY)?.kind === 'image';
      const handle = editor.handleAt(e.clientX, e.clientY);
      if (over !== overSelection || handle !== overHandle) { overSelection = over; overHandle = handle; updateCursor(); }
    }
  });
  const end = (e) => {
    run(touches.up(point(e), e.type === 'pointercancel'), e);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', (e) => {
    if (touches.owner === null && e.pointerType !== 'touch') { editor.pointer = null; renderer.request(); sendAwareness(true); }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('selectstart', (e) => e.preventDefault());
  // iPad Safari's own gestures (selection, Scribble's handwriting, a callout) can take the
  // pencil's touches while a hand rests on the board, and the stroke is never heard: the
  // pencil's touches, and any while more than one is down, are the board's alone. A single
  // finger keeps its defaults, so that a double tap still edits a text box (dblclick).
  const ownTouches = (e) => {
    if (e.touches.length > 1 || [...e.changedTouches].some((t) => t.touchType === 'stylus')) e.preventDefault();
  };
  canvas.addEventListener('touchstart', ownTouches, { passive: false });
  canvas.addEventListener('touchmove', ownTouches, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    if (editor.tool !== 'lasso') return;
    const item = editor.textAt(e.clientX, e.clientY);
    if (item) { editor.clearSelection(); startEdit({ item }); }
  });
  // pictures dropped on the board
  canvas.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  canvas.addEventListener('drop', (e) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    addImageFiles(files, toWorld(editor.camera, e.clientX, e.clientY));
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    editor.wheel({ x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, deltaMode: e.deltaMode });
  }, { passive: false });
  // Safari's pinch on a trackpad
  let gestureScale = 1;
  // (iOS sends these for a pinch of fingers on the screen too: touch.js zooms then)
  canvas.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureScale = 1; });
  canvas.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (touches.touching) return;
    const f = e.scale / gestureScale;
    gestureScale = e.scale;
    editor.zoomAround(e.clientX, e.clientY, f);
  });
}

const typing = (el) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function onKeyDown(e) {
  // the library covers the board: none of its keys, and Esc closes the menu, then the library
  if (libOpen()) {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
      if (!$('libMenu').hidden) { e.preventDefault(); hideMenu(); }
      else if (!(typing(e.target) && e.target.value)) { e.preventDefault(); toggleBoards(false); } // (a search: the box clears itself)
    }
    return;
  }
  if (typing(e.target)) {
    // Enter in a textarea (a text box) is a line break: Esc or Ctrl+Enter finish it there
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA')) e.target.blur();
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  const act = (fn) => { e.preventDefault(); fn(); };
  if (mod) {
    if (k === 'z') act(() => (e.shiftKey ? editor.redo() : editor.undo()));
    else if (k === 'y') act(() => editor.redo());
    else if (k === 'a') act(() => { if (!show) editor.selectAll(); });
    else if (k === 'c' && e.shiftKey) act(copyPicture);
    // Ctrl+C, X, V: the copy, cut and paste events (they see the system clipboard)
    else if (k === 'd') act(() => { if (!show) editor.duplicate(); });
    else if (e.code === 'BracketRight') act(() => editor.restack(e.shiftKey ? 'front' : 'forward'));
    else if (e.code === 'BracketLeft') act(() => editor.restack(e.shiftKey ? 'back' : 'backward'));
    else if (k === 's') act(() => exportAs('svg'));
    else if (k === '=' || k === '+') act(() => editor.zoomBy(1.25));
    else if (k === '-') act(() => editor.zoomBy(0.8));
    else if (k === '0') act(() => editor.zoomTo(1));
    return;
  }
  if (e.altKey) return;
  if (show) {
    // presenting: the keys a clicker sends, and Esc
    const how = { ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', ' ': 'next', Enter: 'next', ArrowLeft: 'previous', ArrowUp: 'previous', PageUp: 'previous', Backspace: 'previous', Home: 'first', End: 'last' }[e.key];
    if (how) return act(() => goSlide(e.shiftKey && e.key === ' ' ? 'previous' : how));
    if (e.key === 'Escape') return act(stopShow);
  }
  if (e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) { editor.spacePan = true; updateCursor(); }
    return;
  }
  if (e.key === '!' || (e.shiftKey && e.code === 'Digit1')) return act(() => editor.zoomToFit());
  // a board of pages: the page before or after
  if ((e.key === 'PageDown' || e.key === 'PageUp') && editor.board.pages()) return act(() => editor.showPage(editor.currentPage() + (e.key === 'PageDown' ? 1 : -1)));
  if (e.key === 'Delete' || e.key === 'Backspace') return act(() => editor.deleteSelection());
  if (e.key === 'Escape') { toggleBoards(false); toggleShare(false); toggleExport(false); toggleColor(false); toggleGitHub(false); toggleSlides(false); return act(() => editor.clearSelection()); }
  const tools = { p: 'pen', h: 'highlighter', e: 'eraser', s: 'lasso', l: 'lasso', t: 'text', i: 'space', f: 'frame', k: 'laser' };
  // presenting: only the tools it shows
  if (show && !['pen', 'highlighter', 'eraser', 'laser'].includes(tools[k])) return;
  if (tools[k] && !e.shiftKey && !(readOnly() && !['pan', 'laser'].includes(tools[k]))) act(() => editor.setTool(tools[k]));
}

function onKeyUp(e) {
  if (e.key === ' ') { editor.spacePan = false; updateCursor(); }
}

// ---- start --------------------------------------------------------------------

/**
 * Keep the floating controls out of each other's way (layout.js): the board's name gives
 * way to the buttons on the right, which go below it when even a short name would not fit
 * beside them (a phone); the toolbar is at the top while it fits between the two
 * corners, else at the bottom, above the view bar (which wraps in a narrow window); the
 * slides panel stands above whichever is higher.
 */
let barWidest = 0;

function layout() {
  const q = (sel) => document.querySelector(sel);
  const tl = q('.topleft'), tr = q('.topright'), bar = q('.toolbar'), zoom = q('.zoombar');
  const box = (el) => (el.offsetWidth ? el.getBoundingClientRect() : null);
  const r = box(tr);
  const room = r ? leftRoom(box(tl)?.left ?? 12, r.left, 140) : null;
  const stacked = !!r && room === null;
  document.body.classList.toggle('stacked', stacked);
  tl.style.maxWidth = room === null ? '' : `${room}px`;
  const l = box(tl);
  const was = document.body.classList.contains('lowbar');
  // as wide as it has been (a selection's options, say): it does not move with the tool
  barWidest = Math.max(barWidest, bar.offsetWidth);
  const low = !barFitsTop(innerWidth, barWidest, l?.right ?? 0, r && !stacked ? r.left : innerWidth);
  document.body.classList.toggle('lowbar', low);
  const z = box(zoom);
  const zoomRoom = z ? roomAbove(innerHeight, z.top) : 60;
  document.body.style.setProperty('--zoom-room', `${zoomRoom}px`);
  const b = box(bar);
  document.body.style.setProperty('--bar-room', `${b && b.top > innerHeight / 2 ? roomAbove(innerHeight, b.top) : zoomRoom}px`);
  // the pages pane: below what is at the top on the left, and the board's pages beside it
  let top = 12;
  for (const el of [tl, low ? null : bar, tr]) {
    const e = el && box(el);
    if (e && e.left < 160 && e.top < innerHeight / 2) top = Math.max(top, e.bottom + GAP);
  }
  document.body.style.setProperty('--top-room', `${Math.round(top)}px`);
  // room for the board's ＋ before the first page and after the last, clear of the controls
  edgeTop = 12;
  for (const el of [tl, low ? null : bar, tr]) {
    const e = el && box(el);
    if (e && e.top < innerHeight / 2) edgeTop = Math.max(edgeTop, e.bottom);
  }
  edgeBottom = b && b.top > innerHeight / 2 ? roomAbove(innerHeight, b.top) : zoomRoom;
  if (editor) placePageGaps();
  if (paneShown()) editor.setInset(paneRight());
  // the slide shown is fitted between the controls
  if (show && low !== was) showSlide();
}

function resize() {
  // the new size first: layout's setInset and setEdgeRoom limit the camera against it
  editor.setViewport(innerWidth, innerHeight);
  layout();
  renderer.resize(innerWidth, innerHeight, devicePixelRatio || 1);
  if (show) showSlide(); // the slide, fitted to the new size (full screen, say)
  if (following) updateFollow(); // the presenter's view, fitted to the new size
  else sendAwareness();
  updatePeople();
}

export function start() {
  store.onNotice((what) => {
    if (what === 'blocked') toast('This page was updated: close the other tabs of the whiteboard to go on.', 600000);
    else if (what === 'ready') toast('Updated.');
    else toast('A newer version of this page is open in another tab: reload this one to go on.', 600000);
  });
  const canvas = $('board');
  editor = new Editor();
  renderer = new Renderer(canvas, editor);
  renderer.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || renderer.accent;
  texts = new TextMeasure($('textLayer'));
  renderer.loadAsset = async (id) => {
    const blob = await store.getAsset(id);
    // not here (removed while another tab still held it, say): the others may have it
    if (!blob) session?.want([id]);
    return blob;
  };
  editor.on((kind, data) => {
    if (kind === 'view') {
      renderer.request(); updateZoom(); updatePages(); scheduleViewSave(); if (editing) placeEditor(); if (renaming) placeRename();
      // looking around while following: no longer following
      if (following && editor.camera !== followCam) stopFollowing();
      // a presenter's view at once (the others follow it); anyone else's, for a click on
      // their avatar, once it stops moving; a follower's not at all (it is the presenter's)
      if (presenting !== null) sendAwareness();
      else if (!following) { clearTimeout(whereTimer); whereTimer = setTimeout(() => sendAwareness(true), WHERE_MS); }
    }
    else if (kind === 'live' || kind === 'selection') {
      renderer.request();
      if (editor.gesture?.kind === 'space') updateCursor();
    }
    else if (kind === 'hidden') renderer.invalidate(data);
    else if (kind === 'history') {
      updateHistory();
      // the box being written was moved, scaled or turned (a peer, a merge): the editor follows it
      if (editing?.item) {
        const e = followEdit(editing, editor.board.get(editing.item.id));
        if (e !== editing) { Object.assign(editing, e); placeEditor(); }
      }
      if (!$('slidesPanel').hidden) fillSlides();
      slidesChanged();
      updatePages();
    }
    else if (kind === 'edit') startEdit(data);
    else if (kind === 'rename') startRename(data.item);
    if (kind === 'tool' || kind === 'style' || kind === 'selection') updateToolbar();
    if (kind === 'selection') updateExport();
  });

  resize();
  addEventListener('resize', resize);
  // the controls change size with the window, the avatars, the tool's options
  const sizes = new ResizeObserver(() => layout());
  for (const sel of ['.topleft', '.topright', '.toolbar', '.zoombar']) sizes.observe(document.querySelector(sel));
  // a window moved to a screen of another density
  const watchDpr = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); renderer.invalidateAll(); watchDpr(); }, { once: true });
  watchDpr();

  wireCanvas(canvas);
  buildToolbar();
  addEventListener('keydown', onKeyDown);
  // a colour or size picked while writing a text box is for that box: the click must not
  // take the focus from it (which would end the edit first); the colour panel's fields may
  document.addEventListener('mousedown', (e) => {
    if (editing && !typing(e.target) && e.target.closest?.('#swatches, #sizes, #customBtn, #colorPanel')) e.preventDefault();
  });
  addEventListener('keyup', onKeyUp);
  document.addEventListener('copy', (e) => onCopy(e));
  document.addEventListener('cut', (e) => onCopy(e, true));
  document.addEventListener('paste', onPaste);
  addEventListener('blur', () => { editor.spacePan = false; updateCursor(); });

  $('pageGaps').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-at]');
    if (b && !readOnly()) editor.addPage(Number(b.dataset.at));
  });
  // the wheel over a ＋ scrolls the board as it would anywhere else
  $('pageGaps').addEventListener('wheel', (e) => {
    e.preventDefault();
    canvas.dispatchEvent(new WheelEvent('wheel', e));
  }, { passive: false });
  $('boardsBtn').addEventListener('click', () => toggleBoards());
  $('newBoard').addEventListener('click', chooseNewBoard);
  $('pageUp').addEventListener('click', () => { finishEdit(); editor.movePage(-1); });
  $('pageDown').addEventListener('click', () => { finishEdit(); editor.movePage(1); });
  $('pageNo').addEventListener('click', () => editor.showPage(editor.currentPage()));
  $('pagePaneBtn').addEventListener('click', () => togglePagePane());
  $('pageThumbs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k], button[data-del], button[data-at]');
    if (!b) return;
    finishEdit();
    if (b.dataset.k) editor.showPage(Number(b.dataset.k));
    else if (b.dataset.at) editor.addPage(Number(b.dataset.at));
    else {
      const k = Number(b.dataset.del);
      editor.deletePage(k);
      toast(`Page ${k + 1} deleted: undo (Ctrl+Z, or a two-finger tap) brings it back.`);
    }
  });
  $('boardSearch').addEventListener('input', filterBoardList);
  $('boardSearch').addEventListener('keydown', openFirstFound);
  $('libClose').addEventListener('click', () => toggleBoards(false));
  $('libSort').addEventListener('change', (e) => {
    try { localStorage.setItem(SORT, e.target.value); } catch { /* sorted so only now */ }
    fillBoardList();
  });
  $('newFolder').addEventListener('click', newFolder);
  $('libCloud').addEventListener('click', (e) => { e.stopPropagation(); libCloud(); });
  $('libRepoUse').addEventListener('click', useLibRepo);
  $('libRepoCancel').addEventListener('click', () => $('libRepoDialog').close());
  // the ⋯ menu goes at a click elsewhere, or when the library scrolls
  addEventListener('pointerdown', (e) => { if (!$('libMenu').hidden && !$('libMenu').contains(e.target)) hideMenu(); }, true);
  $('library').addEventListener('scroll', hideMenu, { passive: true });
  $('surface').addEventListener('change', (e) => setSurface(e.target.value));
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) importFile(f);
  });
  $('boardName').addEventListener('change', rename);
  $('boardName').addEventListener('blur', rename);
  $('exportBtn').addEventListener('click', () => { toggleShare(false); toggleGitHub(false); toggleExport(); });
  $('saveSVG').addEventListener('click', () => exportAs('svg'));
  $('savePNG').addEventListener('click', () => exportAs('png'));
  $('savePDF').addEventListener('click', () => exportAs('pdf'));
  $('saveHTML').addEventListener('click', () => exportAs('html'));
  $('presentTab').addEventListener('click', presentInTab);
  $('copyPicture').addEventListener('click', copyPicture);
  $('saveSelSVG').addEventListener('click', () => exportAs('svg', true));
  $('saveSelPNG').addEventListener('click', () => exportAs('png', true));
  $('saveSelPDF').addEventListener('click', () => exportAs('pdf', true));
  $('zoomIn').addEventListener('click', () => editor.zoomBy(1.25));
  $('zoomOut').addEventListener('click', () => editor.zoomBy(0.8));
  $('zoomLabel').addEventListener('click', () => editor.zoomTo(1));
  $('zoomFit').addEventListener('click', () => editor.zoomToFit());
  $('slidesBtn').addEventListener('click', () => { toggleExport(false); toggleShare(false); toggleGitHub(false); toggleSlides(); });
  $('slidesPresent').addEventListener('click', () => startShow());
  $('slidePrev').addEventListener('click', () => goSlide('previous'));
  $('slideNext').addEventListener('click', () => goSlide('next'));
  $('slideEnd').addEventListener('click', stopShow);
  // leaving full screen (Esc, which the page is not told of) ends the show
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && show?.full) stopShow(); });
  $('background').addEventListener('change', (e) => {
    renderer.background = e.target.value;
    renderer.request();
    if (meta) { meta.background = e.target.value; saveLook().catch(saveFailed); }
    if (meta?.github) updateGitHub();
    libSyncAfterSave();
  });

  $('shareBtn').addEventListener('click', () => { toggleExport(false); toggleGitHub(false); toggleShare(); });
  $('ghBtn').addEventListener('click', () => { toggleShare(false); toggleExport(false); toggleGitHub(); });
  $('ghSignIn').addEventListener('click', signInWithGitHub);
  $('ghTokenUse').addEventListener('click', signInWithToken);
  $('ghToken').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); signInWithToken(); } });
  $('ghSignOut').addEventListener('click', signOut);
  $('ghSave').addEventListener('click', ghSaveNew);
  $('ghCommit').addEventListener('click', ghCommit);
  $('ghMessage').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ghCommit(); } });
  $('ghPull').addEventListener('click', () => ghPull());
  $('ghUnlink').addEventListener('click', ghUnlink);
  $('ghRepo').addEventListener('change', () => { $('ghBranch').value = ghRepos?.find((r) => r.full === $('ghRepo').value)?.defaultBranch ?? ''; });
  $('ghPath').addEventListener('input', () => { $('ghPath').dataset.auto = '0'; });
  $('ghOpen').addEventListener('toggle', async () => { if ($('ghOpen').open && gh) { await fillRepos($('ghOpenRepo')); listGitHubFiles(); } });
  $('ghOpenRepo').addEventListener('change', listGitHubFiles);
  $('ghHistory').addEventListener('toggle', () => { if ($('ghHistory').open) loadHistory(); });
  $('ghMore').addEventListener('click', () => loadHistory(true));
  auth.onchange = () => { useCredentials().catch(() => {}).finally(() => { updateGitHub(); showLibSync(); libSyncSoon(); }); };
  addEventListener('storage', (e) => { if (e.key === AUTH_KEY || e.key === null) auth.sync(); });
  addEventListener('storage', shareChanged);
  addEventListener('storage', linkChanged);
  addEventListener('storage', lookChanged);
  addEventListener('storage', boardDeleted);
  $('shareStart').addEventListener('click', startSharing);
  $('sharePasswordOn').addEventListener('change', (e) => { $('sharePassword').disabled = !e.target.checked; if (e.target.checked) $('sharePassword').focus(); });
  $('copyEdit').addEventListener('click', () => copyLink(true));
  $('copyView').addEventListener('click', () => copyLink(false));
  $('shareStop').addEventListener('click', stopSharing);
  $('presentBtn').addEventListener('click', togglePresent);
  $('followBtn').addEventListener('click', followButton);
  $('myColors').addEventListener('click', (e) => {
    const b = e.target.closest('.colorchoice');
    if (b) chooseColor(b.dataset.color);
  });
  {
    // an avatar: a click goes to them; a long press (a finger: no tooltips) says who it is
    let press = 0, said = false;
    $('people').addEventListener('click', (e) => {
      const b = e.target.closest('.avatar');
      if (!b || said) { said = false; return; }
      if (b.dataset.peer) goToPeer(b.dataset.peer); else toggleShare(true);
    });
    $('people').addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.avatar');
      clearTimeout(press);
      said = false;
      if (b && e.pointerType === 'touch') press = setTimeout(() => { said = true; toast(b.title.split('\n')[0]); }, 500);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('people').addEventListener(ev, () => clearTimeout(press));
    $('people').addEventListener('contextmenu', (e) => e.preventDefault());
  }
  $('myName').addEventListener('change', (e) => {
    const name = e.target.value.trim().slice(0, 60);
    if (name) localStorage.setItem(NAME, name); else localStorage.removeItem(NAME);
    session?.setName(myName());
    updateShare();
  });
  $('pwOpen').addEventListener('click', submitPassword);
  $('pwInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitPassword(); } });
  $('pwCancel').addEventListener('click', () => $('pwDialog').close());
  if (!localStorage.getItem(NAME)) localStorage.setItem(NAME, `Guest ${100 + Math.floor(Math.random() * 900)}`);
  // still here (and where), every few seconds; and forget those who are not
  setInterval(() => { if (session) { session.tick(); sendAwareness(true); } }, 10000);
  addEventListener('online', () => relay?.retryNow());
  addEventListener('pagehide', () => { session?.close(); });

  const version = versionLabel();
  $('version').textContent = version.text;
  $('version').href = version.href;

  addEventListener('hashchange', navigate);
  addEventListener('pagehide', () => { finishEdit(); flush(); makeThumb(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { flush(); makeThumb(); } else { checkForUpdate(); libSyncSoon(); } });
  // a newer version: asked when the page comes back into sight, and now and then while open
  setInterval(() => checkForUpdate(true), UPDATE_EVERY_MS);
  addEventListener('online', () => { checkForUpdate(); libSyncSoon(); });
  addEventListener('offline', showLibSync);
  $('updateReload').addEventListener('click', reloadForUpdate);
  $('updateLater').addEventListener('click', () => {
    $('updateBar').hidden = true;
    updateDismissed = updateFound; // told again only of a version newer than this one
  });
  // back from signing in to GitHub: the address is cleaned (and the board's put back) first
  const back = takeSignInReturn();
  navigate();
  // the pictures no board uses, about once a day, once the page has settled
  if (sweepDue(Number(localStorage.getItem(SWEPT) ?? NaN), Date.now())) scheduleSweep(15000);
  (back ? finishSignIn(back) : useCredentials())
    .catch((e) => toast(`GitHub: ${e.message}`, 8000))
    .finally(() => { updateGitHub(); ghCheck(); showLibSync(); libSyncSoon(); });
  setInterval(() => { if (!document.hidden) libSyncSoon(); }, LIB_EVERY_MS);
}
