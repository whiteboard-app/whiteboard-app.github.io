# whiteboard — project conventions

A static web page (GitHub Pages): an infinite board to write and draw on, in the spirit of
GoodNotes, or (chosen per board) a notebook of pages. Conventions follow meditor (`~/meditor`), whose palette it
shares and whose GitHub sign-in it is meant to reuse (milestone 2).

## Hard constraints

- **No runtime dependencies. No CDN. No build step.** `index.html` loads native ES modules
  from `src/`; Pages serves exactly those files. The one exception is pdf.js, for importing
  PDFs (a browser gives a script no way to draw a PDF's pages): `vendor/pdfjs/`, copied
  unchanged from the npm package (`SHA256SUMS`, checked by a test; its README says how to
  update it), served from the site, loaded by `ui.js` alone with a dynamic `import()` when
  a PDF comes in, and not in `SHELL` (the service worker keeps it once used, and
  carries it over to a new `CACHE`). It runs with
  `useWasm: false` (its JavaScript image decoders), so the CSP needs nothing more.
- **No server.** Boards are kept in the browser (IndexedDB, `src/store.js`). Saving to GitHub
  (milestone 2) must keep it so. Live sharing goes through `worker/relay.js` (a Cloudflare
  Worker, a Durable Object per board) that only passes encrypted frames on: it must stay
  that small, keep nothing and read nothing. `worker/dev-relay.mjs` is the same for
  localhost (no dependencies). `worker/auth/auth.js` (meditor's sign-in relay) only trades
  GitHub's OAuth codes and refresh tokens for tokens, adding the GitHub App's client
  secret; it keeps nothing. Everything else talks to `api.github.com` from the browser, and
  the token goes nowhere else.
- `node --test tests/*.test.js` must pass with **zero `node_modules`**.
- **Only `ui.js`, `render.js` (the canvas it is given) and `textlayer.js` (measuring text
  boxes) touch the DOM; only `store.js` touches IndexedDB.** Geometry, the camera, the board
  and its history, the editor (tools and gestures), LaTeX → MathML (`math.js`), the file
  format and navigation are pure modules with headless tests; `tests/app.test.js` checks
  this.
- **Text is never parsed as HTML.** `math.js` turns LaTeX into a tree of only the MathML
  tags and attributes it writes itself, with text as text; `textlayer.js` builds it with
  `createElementNS` / `createTextNode`, `toXML` escapes it for files and for the SVG images
  `render.js` draws text boxes from, and for the .html of the slides. Keep it so: no
  `innerHTML`, and nothing from a board's text as a tag or attribute name.
- **Board files are untrusted.** `svgfile.js`'s `fromSVG` reads only the JSON in
  `<metadata id="whiteboard">` and rebuilds every item through `readItem`, which checks every
  field; keep it so for any new kind of item. Pictures are taken only as base64 PNG, JPEG,
  GIF or WebP (`readAssets`), and are stored under the SHA-256 of their bytes as computed
  here, not the id the file gives. In `toSVG`, the JSON has `<` and `>` escaped, so that it
  holds no markup and cannot end its CDATA block.
- `index.html` carries a Content Security Policy (a `<meta>`; Pages cannot send headers): no
  inline scripts, styles, style attributes or handlers (setting `el.style` from a module is
  fine), and network access only to this site. A new host (GitHub's API, a relay) must be
  added there too.
- It installs as an app (`manifest.webmanifest`, `sw.js`). A new file in `src/` must also go
  into `SHELL` in `sw.js` (a test checks), and a new top-level file the page needs must be
  copied in `.github/workflows/pages.yml`. The PNG icons are rendered from `icons/icon.svg`
  and `icons/icon-maskable.svg` with `rsvg-convert`.
- A new version is noticed by `checkForUpdate` (ui.js): it fetches `src/version.js` past
  every cache (`no-store`, which the service worker neither answers nor keeps) and compares the commit Pages wrote there with the page's own `BUILD`
  (`newerBuild`, version.js; never on a development page). Asked when the page comes back
  into sight or online (at most every `UPDATE_GAP_MS`), and every `UPDATE_EVERY_MS`; the bar
  offers *reload* (after `flush`) or *later* (quiet until a newer commit still). The service
  worker is network first, so a reload is the new version.

## How it works, briefly

- World coordinates are unbounded; a camera `{x, y, zoom}` maps them to the window.
- A stroke is `[x, y, pressure, …]`. It is drawn as a smooth curve through the midpoints of
  its points, cut into runs of one width (widths in 8 % steps): the same SVG path data feeds
  `Path2D` and the exported file. A mouse's or finger's points trail the pointer
  (`STREAMLINE`, to steady them); a pen's are where the pen is (trailing it put the line off
  its path, on iPad Safari's 60 points a second by up to 3 px).
- Items are frozen; every change is "replace these items by those", which gives undo/redo
  for free. Gestures that make several changes (an eraser drag) share a history `group`.
- Items are strokes, text boxes (`$…$` / `$$…$$` LaTeX in plain text; w × h measured when
  edited) and pictures (an `asset`: the SHA-256 of bytes kept once in IndexedDB's `assets`).
  Text and pictures may be turned (`rot`, degrees about their top-left corner, kept only when
  not 0); a turned stroke is just its points turned. Every change, moves, resizes and turns
  included, is `transformItem` (p ↦ f·R·p + t) or a replacement.
- A PDF is imported as pictures (`importPDF` in ui.js, `pdfin.js` pure): pdf.js draws each
  page on a canvas at `pageRaster` (2 pixels a unit, at most 4096 a side and 8 MP), kept as
  WebP (JPEG where the browser cannot write WebP) like any picture; `Editor.insertPages`
  puts them at their own size (a PDF point is 4/3 of a unit), one under another
  (`pageLayout`), where dropped or else right of the board's content (`besideBox`), each
  with a frame of its rectangle (`pageName`: "file, page k"; slides after those there are),
  as one step: exported as .pdf, the pages come back as they were, written on. Opening another board stops an import. PDFs are untrusted: pdf.js parses them in
  its worker, and only pixels come out.
- Pictures no board uses are removed by mark and sweep (`assets.js`, `store.sweepAssets`),
  about once a day (a few seconds after the page starts, idle) and soon after a board is
  deleted. The items are read in batches (`SWEEP_BATCH`, readonly, so saving goes on), then
  in one transaction over `assets`: a picture no item refers to
  (tombstones do not count), nor what this tab holds (the open board, its undo and redo, the
  copied items), is marked `unused: <time>`; one marked a day before or more is deleted; one
  used again loses its mark (at once: every write of an item, `saveChange` and `copyBoard`,
  unmarks its pictures in the same transaction, so one used again and dropped again between
  two sweeps gets its full day, and one used by an item written while the sweep reads is
  marked at most), and so does one kept again (`putAsset` writes it unmarked), so a picture
  being added is never deleted. Other tabs are covered only by the day: a picture
  kept only in another tab's undo for longer comes back without its bytes, drawn as missing
  and asked for (`need`) if the board is shared.
- The board's canvas is sized in pixels by `Renderer.resize` (the window's `innerWidth` ×
  `innerHeight`), never in CSS units: on an iPad, `100vh` is taller than the window while
  Safari's bars show, and the stretched board put the pencil's line off, more so lower down.
- `render.js` draws the board in cached 256 px tiles at power-of-two zoom levels, and the
  live layer (stroke in progress, lasso, selection and its resize and turning handles, eraser, laser) on
  top every frame. Text boxes are drawn as images: an SVG whose <foreignObject> holds the
  same XHTML + MathML as the exported file (`textXHTML`), drawn by the browser once per
  zoom level (`textScale`: at most 4096 px a side, and at least 64 on the long one, drawn
  smaller further out); until it is, the image for the nearest
  level stands in. The images are kept by look (`textLook`: text, colour, size, room, macros
  used), not by item, so a box moved, turned or restacked is drawn from them at once (a scaled
  one, from its old look's until its own is drawn); `TEXT_BYTES` at most, the least recently
  drawn let go first. Their size is measured in the DOM (`textlayer.js`) when they are edited.
  Pictures are decoded no bigger than they are drawn (halved by powers of two,
  `pictureHalvings`, from the size `pictureSize` reads in their first bytes), and those
  decoded kept to `PICTURE_BYTES`, the least recently drawn let go first. One that fails to
  decode at a size (out of memory) is halved once more from then on (`minK`). It is missing
  without bytes, when it cannot be halved further, or when it is too big: one from a file or
  a peer may claim any size (a small PNG can decode to gigabytes), and one over
  `MAX_PICTURE_SIDE` a side or `MAX_PICTURE_PIXELS` in all, or whose size cannot be read
  (`pictureFits`), is never decoded: drawn as missing, left out of .pdf, .png and the slides'
  .html. A picture file put on the board here is decoded once, to be made at most 4096 a side
  (`MAX_SIDE`), unless it says it is huge (`insertable`).
- LaTeX macros (`\newcommand`, `\renewcommand`) belong to the whole board: `collectMacros`
  (math.js) takes the definitions from its text boxes by z, then id (a later one wins), and
  every text box is drawn with them, on the board, in thumbnails and in files (`textXHTML`,
  `toSVG`'s `macros`). Expansion is limited (`MAX_EXPANSION_DEPTH`, and `MAX_EXPANDED`
  tokens and their characters made, shared by all the formulas of a text box; past them
  the formula is an error), since boards are untrusted. `latex`, `parseRich` and `macrosUsed`
  never throw: one text box must never stop a board from opening or drawing. `render.js` keys a box's images by
  the definitions it uses (`macrosUsed`), so a changed definition redraws only those boxes.
  Committing a text box that changes the definitions re-measures the boxes that look
  different, in the same step (`commitTextBox` in ui.js); undo, peers and files leave sizes
  as they are. Files, sharing and merging know nothing of macros: they are text. A part of a
  board taken elsewhere (copied, or a selection saved as .svg) carries the boxes that define
  the macros its text uses (`definingBoxes`), as items like any other; a paste leaves them
  out where the board already gives the text the same look (`sameLook`). Pictures of a
  selection (.png, .pdf, copied as a picture) are drawn with the board's macros, and hold
  only the selection.
- Items are drawn in `drawOrder` (board.js) — the stacking order (z), except that between
  two pictures highlighter goes under ink and text — on the board and in the .svg alike.
  `Editor.restack` moves the selection to the front / back or one step past what it overlaps
  (skipping steps that would not change what is drawn: past a frame, highlighter past ink).
- Shapes are strokes: holding the pen still (`HOLD_MS`; ui.js runs the timer and calls
  `Editor.hold`) has `shapes.js` recognise the stroke as a line, arrow, rectangle, ellipse or
  triangle and give the points that draw it clean (corners as repeated points, so they stay
  sharp); Shift draws a straight line (`straightEnd`). Files, sync and merge know nothing of it.
- Pointers go through `touch.js` (pure): one finger is the editor's like the mouse, two pan and
  zoom (`Editor.moveView`), a quick tap of two or three is undo or redo. A second finger within
  `TAKE_BACK_MS`, or before the first moved `TAKE_BACK_PX`, takes the first's gesture back
  (`Editor.abort`: nothing kept; what an eraser drag took is put back by `Board.takeBack`, which
  leaves no history and gives back the redo stack the drag's first commit cleared). While a tap
  is still possible, the view the fingers move is held back (`held`, composed) and dropped if
  it was one, so a tap neither jogs the view nor stops following. Once a pen is seen (in memory only, so a page never stays deaf to fingers),
  one finger pans and fingers are ignored while the pen is down, hovers (`HOVER_MS` since a
  pen's move with nothing down; a hovering pen counts as seen) or was just lifted
  (`PALM_MS`). A lone finger that landed within `PALM_BEFORE_MS` of the pen and is still
  down was the hand: the view is put back as it was (`mark` before its pan first moved it, then
  `back`: on pages the view may have moved less than the finger), and what was held back dropped; a
  pinch, or an older pan, stays. Safari's `gesture*` events are
  ignored while fingers are down (iOS sends them for a finger pinch too). Nothing on the page
  but text fields can be selected (app.css: a resting palm is a long press), and the board's
  `touchstart`/`touchmove` are cancelled for the pencil (`touchType: 'stylus'`) and while more
  than one touch is down, so that Safari's own gestures (selection, Scribble) do not take the
  pencil's touches; a lone finger keeps its defaults, for `dblclick`.
- Inserting space (the 'space' tool) is a gesture like a move: its first `DRAG_PX` choose a
  level or upright line at the press, `Board.beyond` gives what lies wholly past it (by the
  box, as turned; what the line crosses stays), those are hidden from the tiles and drawn live
  (only what is in sight, through the index), and letting go is one `commit` of translations.
- Frames are slides (`frames.js`): `{x, y, w, h, name, order}` items, upright (`transformItem`
  moves a frame's middle and scales it, never turns it), checked by `readItem` like any item.
  They are drawn first (`drawOrder`); on the screen not in the tiles but every frame between
  the paper and the tiles (`Board.frames()`), lines and names a fixed size on the screen; in
  the .svg as outlines with `<text>` names. The slides are `slides(items)`: by `order`, then
  z, then id; moving one is `reorder` (all numbered again) as one commit. A frame's name is
  hit with `labelAt` (an estimated width), but the lasso takes the selection's box or a text
  box or picture over it first (`Editor.lassoTarget`, which the hover cursor uses too); dragged, it moves the frame and what lies wholly
  in it (`contents`). Names are cut to the frame's width by halving (`cutName`, kept per name
  and width in render.js), and not shown on a frame too small on the screen (`labelShown`).
  The lasso takes a frame only wholly inside it. Presenting (ui.js) fits `slideCamera`
  between the controls, full screen; following needs nothing more. If the slide shown goes,
  the show goes to the one in its place (`slideAfter`), or ends when there are none.
- A board of pages (`pages.js`, pure) is one item, `{kind: 'pages', x, y, w, h, n}` (board.js's
  `makePages`; read by `readItem` within `MAX_PAGES`, its sides numbers of at least
  `MIN_PAGE_SIZE`): n pages of w × h one under another,
  `NOTEBOOK_GAP` apart. Being an item, adding, deleting and moving pages (`addPage`,
  `deletePage`, `movePage`: the page and what is on it, by the middle of each item's box,
  `itemPage`; a deleted page takes only what reaches across it within half a gap of it, not
  what is off the pages above, below or beside it) are one commit each with what they move: undone, shared, merged and kept in files like any
  change. It is not in the index (`Board.#put`: nothing finds it by place, so no lasso,
  eraser or click), not drawn (`drawOrder`), not in `bounds`, `beyond` or `selectAll`;
  `transformItem` leaves it as it is. Of two (two peers made pages at once), the smallest id
  (`Board.pages()`, `notebookOf`). On pages: a finished stroke is cut to them (`clipToPages`),
  the text tool writes only on them, pictures go `ontoPage`, a PDF comes in as new pages after
  the one in view (`#pdfIntoPages`, no frames; only as many as the board has room for are drawn), every camera goes through `limitView` (zoomed out
  no further than a page as wide as the window, `leastZoom`, never past `MAX_ZOOM`; nothing shown past the pages), and *fit* is `fitPage`.
  The pages pane (ui.js, its button beside ☰ on boards of pages; wanted or not in `whiteboard:pagePane`) lists a picture of each
  page (`Renderer.thumbnail` of its `pageRect`), drawn for those in sight (an
  IntersectionObserver) when the pages a change touched (`pagesOf`) go stale; while it shows,
  `Editor.setInset` keeps the pages clear of it: `limitView` and `fitPage` see the room right
  of it as the window (`intoArea` / `outOfArea`, `pageCamera`). Pages are added and deleted
  in the pane: a ＋ before each picture and after the last (`Editor.addPage(at)`; seen only
  under the pointer where one can hover), a ✕ on each (`Editor.deletePage(k)`; none on a lone
  page); and on the board, a ＋ in each gap between two pages in sight, above the first and
  below the last (`placePageGaps`: buttons over the canvas in `#pageGaps`, placed on every
  view change; `Editor.setEdgeRoom` lets the view go far enough past the ends, `limitView`'s
  `above` / `below`, for those to show clear of the controls). The page in view (`currentPage`) is the one
  most of which shows (`pageInView`). render.js paints the desk
  (`LOOK.desk`), the sheets in sight with the paper's pattern clipped to them, the tiles,
  then a veil of the desk's colour off the pages (`OFF_PAGE_VEIL`: what is there shows
  faded) and the sheets' edges. The .svg draws the sheets on the desk; `pdfPages` gives the
  pages (before frames), so the .pdf and the slides' .html are the pages; the thumbnail is
  the first page. A new board of pages is written with its pages item at once (`newBoard`:
  no undo step).
- The eraser touches strokes only; its partial mode cuts a stroke into pieces
  (`eraseStroke`), adding points only where the eraser passes (`nearPart`), at most
  `MAX_STROKE_POINTS` a sweep, and none of the pieces longer than a stroke may be. The laser's trails live in the editor, never on the board.
- A board is white (paper) or black (a blackboard: `meta.surface`, surface.js); the controls
  follow it (light on paper, dark on the blackboard: `applyTheme` in ui.js). Items keep the colours they were drawn in: `inkOn` shows a
  colour that would not read on the surface with its lightness turned over (black ink as
  white chalk, and back), on the board, in the toolbar's swatches and in files alike.
  Highlighter is multiplied on paper and screened on the blackboard (so it shows on the dark
  board), except over pictures, where it is multiplied on the blackboard too: a white page
  takes no lightening, and the dark text on it stays dark. `highlightSplit` gives the
  pictures under a stroke (as turned corners); the stroke is drawn twice, clipped to them
  (multiply) and to a box with each cut out in turn (even-odd clips, intersected): in
  `drawStroke` (tiles, a moved selection with its own pictures, the stroke being drawn),
  in `itemSVG` (a clipPath, and a chain of clipPaths each clipped by the next) and in
  `boardPDF` (`W n`, then `W* n` per picture, /HlM).
- The library (ui.js, full screen over the board; `library.js` pure) shows a picture of each
  board (`Renderer.thumbnail`, fitted by `thumbFit` in boardlist.js) and finds boards, in every
  folder, by name and text (`findText`, `boardMatches`). A board's folder is a path,
  `meta.folder` ("School/Maths", cleaned by `normFolder` to what any file system takes), so
  that folders can be directories elsewhere; empty folders are kept in local storage
  (`whiteboard:folders`); `meta.fav` stars it. *＋ new board* is a dialog (`chooseNewBoard`:
  kind, colour, paper as radio cards whose CSS pictures take the colour and paper chosen;
  the last choices kept in `whiteboard:newBoard`) that calls `newBoard`. Both are written only by `store.setPlace` (one
  transaction) and kept by every other save (`metaToPut`'s `library`), like `share` and
  `github`. Every folder and board is drawn once (`fillBoardList`); going into a folder or
  searching only hides and shows (`filterBoardList`). Duplicating is `store.copyBoard` (items
  with fresh version stamps, no tombstones). The library takes no board keys, copy or paste.
  The open board's picture is made a few seconds after its last change, when it is left, and
  when the library opens; it is kept in IndexedDB's `thumbs` (with the text it is found by) and
  deleted with the board. Its text boxes come from `data:` URLs, not the tiles' `blob:` ones,
  so that the canvas can still be read (see below).
- .png is the .svg drawn on a canvas (`rasterize` in render.js) from a `data:` URL: from a
  `blob:` URL, Chrome leaves a canvas holding text boxes (<foreignObject>) unreadable.
- .pdf is vector, written by hand in `pdf.js` (`boardPDF`, pure): the .svg's look, item by
  item. Strokes are the same `strokeRuns` paths (Q as C), round caps and joins, colours as
  `inkOn` shows them; highlighter through an ExtGState (/CA 0.5, /BM Multiply on paper,
  Screen on the blackboard, Multiply over pictures there); the surface's fill under each page, no paper pattern (the .svg
  has none). Pictures are image XObjects, once each: a JPEG as it is (/DCTDecode, unless
  `jpegInfo` finds it turned by Exif, CMYK or arithmetic-coded), else its pixels (decoded in
  render.js's `picturePixels`, at most 4096 a side) as RGB with an /SMask. Text boxes (and
  frames' names) are pictures too, drawn by the browser from `data:` URLs at 4 pixels a unit
  (`textPixels`, `labelPixels`; fewer for a big box, `pdfTextScale`: a canvas iOS can hold,
  4096² pixels at most). With frames, `pdfPages` gives one page per slide in
  `slides()` order, the frame's rectangle exactly (what is outside is cut off, frames not
  drawn), and the slides' names as bookmarks; else one page of `boardBox`. A board unit is
  0.75 pt (a CSS pixel), less on a page over 200 inches, more on one under 3 pt (a page too
  long and thin for both is stretched). A selection is always one page.
- *slides as .html* is `slideshow.js` (`slideshowHTML`, pure): one HTML5 file, each slide
  (`pdfPages`, `drawnOn`: the same choices as the .pdf) an inline <svg> of its frame's
  rectangle, clipped to it, made of `itemSVG` (svgfile.js), the very elements `toSVG` writes
  (the ids it makes prefixed by the slide's, `s2-`, as an item may be on two slides),
  escaped the same way: an HTML parser reads them as the XML would be read (foreignObject's
  XHTML and MathML included; `toXML` writes no tag HTML would break out on). Pictures once,
  in a hidden <svg>'s <defs>, `<use>`d by every slide. The file runs only its own script,
  `PLAYER` (fixed text, nothing of the board in it), allowed by its SHA-256 in the file's
  CSP `<meta>` (`default-src 'none'`, `img-src data:`): it loads nothing. No board data in
  it. `PLAYER` is a string here, so the DOM test skips it.
  *present slides in a new tab* (`presentInTab` in ui.js) opens `slides.html` at the click
  (so no pop-up blocker stops it), makes the same .html and posts it there once
  `src/slidesview.js` says it is ready (both check the other's window and this origin);
  the page writes it in as its document. Not a blob: URL: a blob: document keeps the app's
  CSP, under which the player and the slides' styles would not run. `slides.html`'s CSP is
  `playerCSP` with `'self'` for its script (a test checks it: change the hash there when
  PLAYER changes); it is in SHELL, and the service worker serves it offline.
- The floating controls keep out of each other's way: ui.js's `layout` measures them (on a
  resize, and a ResizeObserver), `layout.js` decides. The toolbar is at the top while it fits
  between the corners (as wide as it has been, so it does not jump with the tool), else at
  the bottom above the view bar (which wraps); the board's name gives way to the top-right
  buttons, which go below it on a phone; the slides panel stands above both bars.

## Sharing

- A shared board's secrets are in the link's `#fragment` (`nav.js`): the AES-GCM `key` (or
  `pw=<check>`, and a key from the password by PBKDF2, salted with the board id), the ECDSA
  P-256 public key `pub`, and in an edit link its private part `edit`. Opening a link keeps
  them with the board (`meta.share`) and takes them out of the address.
- Every frame is encrypted (`session.js`); an editor signs every frame it sends, and peers
  take changes only from signed frames, so a view link cannot edit, nor speak in an editor's
  name (unsigned frames under the id of a peer that has signed are dropped). A frame seen
  before (its IV) is dropped. Big frames go in pieces under the relay's 1 MiB limit; pieces
  are kept, unchecked, for at most 16 frames, 128 MiB and 2 minutes from a frame's first.
  Hellos are answered at most once in 2 s (to all who asked), a picture at most once in 10 s.
  Everyone answers a hello (who is here), but the board goes only from the first editor in
  line: each ranks itself by id among the editors here before it came, and sends the board
  3 s later per rank unless one of those sent it meanwhile (`#answer`), so one gone without a
  bye holds no one up.
- Merging (`sync.js`): last writer wins per item, by Lamport stamps `[counter, peer]`;
  deletions are kept as tombstones (`{id, v, del: true}` rows in `items`), also once sharing
  has stopped (`meta.shared`), so that joining again does not bring them back. Remote changes
  come in through `Board.applyRemote`, outside the undo history. Stamps from elsewhere (and
  the title's) may take the clock at most `AHEAD` (2^32) past what this browser knew when it
  opened the board (`see` raises that ceiling, `take` does not; each local `tick` raises it by
  one), so that a peer cannot use the counters up: a counter is at most the number of changes
  ever made to the board, so honest peers, even back from long offline, stay far below.
- Tabs of the same browser sync over a BroadcastChannel (`net.js`), shared or not. Only a
  save that makes a board (`create`, store.js) writes its record when none is stored, so a
  board deleted in one tab stays deleted; the others are told (local storage) and leave it.
  A save keeps the stored surface and background unless it is of them (`own.look`:
  `saveLook` in ui.js), and the stored name when its `nameV` is newer (`metaToPut`), so a tab
  with an old copy cannot put old ones back; the others are told (`LOOK`) and take them.
- A z is at most `MAX_Z` (board.js) either way: peers and files are checked against it, and
  `nextZ` and `restack` keep within it, so that what is made here is always taken.
- Pictures are asked for by hash (`need` / `asset`) and checked against it. Only a picture
  the open board uses is sent: the store holds every board's, private ones too.
- Who is here (`people.js`): a name and a colour go with hello, state and aw messages
  (`color`: `#rrggbb` or a palette id, taken only through `readColor`). A peer whose hello
  was not signed is marked view only, unless a signed frame of theirs was ever verified;
  `Session.known` keeps this when they go quiet. The colour is the one chosen
  (`whiteboard:color`) or `OwnColor`'s default: picked free when connecting, then kept;
  only for a few seconds after a hello does it give way (to those here before, or a smaller
  id that came at the same moment), so no one here changes colour when someone comes or
  goes. Awareness carries the world rect the window shows (`w`, checked by `readRect` in
  follow.js; sent once the view stops moving, not while following) and `b: 1` while
  drawing; clicking someone's avatar fits that rect once (it is not following).
- Pointers, laser trails and a presenter's view are "awareness": sent, never kept. A
  presenter sends the world rect their window shows and how long ago they started
  (`follow.js`: checked like any awareness; the last to start is followed); a follower fits
  that rect (`camera.fit`) and stops following once their camera is not the one it set.

## GitHub

- Sign-in (`auth.js`) is meditor's: a GitHub App through `worker/auth/`, or a personal
  access token; `github.js` is a slim port of meditor's client, which checks every name it
  puts into a URL.
- A board saved to GitHub is linked to its file (`meta.github`: owner, repo, branch, path,
  the blob `sha` last seen and `base`, a fingerprint of what the file held then). A file is
  read with `fromSVG(text, {keep: true})`, so that its items keep their ids and places, and
  merged with the board by `merge3` (merge.js): each side keeps its own changes, here wins
  where both changed an item. A merge goes onto the board as one `commit` (one undo step,
  shared like any change).
- Only `saveLink` and unlinking write `meta.github` (`putBoard(m, {github: true})`); any other
  save keeps the link the store has (`metaToPut` in store.js, as for `share`), so that a tab
  with an old copy cannot undo a commit. The other tabs are told (`LINKED`) and take it.
- The history of a linked file is `commits` (github.js), and a version is `fileAt` its commit
  sha, read like any untrusted file. Restoring one is `restoreTo` (merge.js) of its items, read
  with `keep`, as one `commit`; the link (`sha`, `base`) stays, so the board shows as changed
  and the usual commit writes it.
- The library can be kept in a repository (`libsync.js`, pure; `syncLibrary` in ui.js): each
  board is linked to `<folder>/<name>.svg` there like any board above (so its history, commit
  and pull work as they did). A sync reads the branch's tree (`head`, `files`), takes in what
  changed there (`planPull`: merged by `mergeIn` for the open board, `mergeStored` for the
  others, with fresh version stamps; new files become boards, the same blob at another path is
  a move, a file gone deletes its board unless the board changed here), then writes what
  changed here (`planPush`: changed, new, moved or renamed boards, `boardPath`; the files of
  boards deleted here, `whiteboard:libraryGone`, unless changed there since) as one commit of
  the Git data API (`putBlob`, `commitFiles`: a tree over the head, a commit, the ref moved
  without force; refused if the branch moved on, then the sync starts again). Favourites and
  empty folders are `LIBRARY_FILE`, merged as sets against the last synced (`mergeSets`,
  `whiteboard:libraryBase`). One sync at a time, one tab at a time (Web Locks); the per-board
  GitHub actions wait for it (`ghTask`), and a sync asked for meanwhile runs after them. A tab
  holds a shared Web Lock on the board it shows (`whiteboard-open:<id>`, `holdOpen`), taken
  before it reads the board's items: a sync merges a file into a stored board only while no
  tab holds it (`isOpen`, asked before and after `mergeStored`, which writes the store behind
  that tab's editor), and a board whose file was not taken in is not written either; the next
  sync tries again. So too a board whose file cannot be read as a board (damaged, or from a
  newer version: `notABoard`, said once per version of the file): it is not synced, nor its
  file written over, until the file is a board again. A board merged so is linked with `at` from before the merge when the merge
  kept changes from here, so that they are written. Deletions made while a sync runs are kept
  (`goneAfter`), and a path one board leaves and another takes is written, not deleted
  (`planPush`). After a save, a sync comes `LIB_AFTER_SAVE_MS` after the last one, and
  `LIB_SAVE_GAP_MS` after the last sync at the soonest. A board in the library cannot be
  unlinked (its file would come back as a second board). A board changed since its last sync is found by
  `updated` past the link's `at`, then by its fingerprint. Boards from the repository get
  their file as their picture until opened, written again here (`fileThumb`: only what was
  read from it, without pictures too big to decode), never the file itself, which an <img>
  would draw whole.

## Hosting

`https://whiteboard-app.github.io/`, published from `whiteboard-app/whiteboard-app.github.io`
by `.github/workflows/pages.yml` (like meditor at `meditor-app.github.io`). The origin is the
site's own, so its IndexedDB, local storage (keys still prefixed `whiteboard:`) and, later,
GitHub tokens are not shared with other pages. The relay accepts only this origin and
localhost (`ALLOWED_ORIGINS` in `worker/wrangler.toml`).

## Workflow

`master` is protected: every change goes through a pull request (a standard one, ready to merge: not a draft), CI's
`test` job must pass, and Ondra merges by hand on GitHub. Never push to `master`, and never
merge a pull request. Merging deploys the site.

## Plan

1. **Drawing (done):** pen with pressure, highlighter, stroke eraser, lasso (move, delete,
   copy/paste, recolour), pan/zoom, undo/redo, boards in the browser, .svg export/import.
   Then: partial eraser, text with LaTeX maths, pictures, resize handle, laser pointer.
2. **Saving to GitHub (done)**, as in meditor: open/commit a board's .svg in a repository,
   with meditor's GitHub App sign-in, merging item by item.
3. **Live sharing (done):** an end-to-end encrypted relay rather than WebRTC (no STUN/TURN,
   works behind any NAT; the relay sees only ciphertext); "anyone with the
   link can edit" by default, with optional password (encrypted sync) and read-only links
   (signed changes).
4. **Shapes (done):** hold to straighten a stroke into a line, arrow, rectangle, ellipse or
   triangle; Shift for straight lines.
5. **Frames as slides (done):** frames named and ordered, moved with what is on them,
   presented full screen one by one (and followed, when shared).
5. **Touch (done):** two fingers pan and pinch, a two- or three-finger tap undoes or redoes,
   and a pen turns fingers into panning (palm rejection).
6. **Insert space (done):** drag from a line to push what is beyond it away, or back to close
   the gap.
7. **Vector PDF (done):** strokes as paths, pictures kept once, one page per slide.
