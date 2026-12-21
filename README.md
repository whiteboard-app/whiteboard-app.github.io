<img src="icons/icon.svg" width="72" align="right" alt="">

# Whiteboard

An infinite board to write and draw on, in the browser: a pen that follows your pen's
pressure, a highlighter, an eraser and a lasso, on paper that never ends, or in a notebook of
A4 pages. One static page,
no installation, no account; your boards stay in your browser.

**→ <https://whiteboard-app.github.io/>**

## Using it

- **Draw** with the pen (`P`) or the highlighter (`H`); pick a colour and a width in the
  toolbar (the rainbow ring opens a colour wheel, as in Philips Hue's app: round for the
  hue, in and out for how strong, a slider for brightness, and the colours used lately).
  With a drawing tablet the line follows the pen's pressure; with a mouse, a fast line comes out a little thinner. A pen's eraser end
  erases.
- **Shapes**: hold the pen still for a moment at the end of a stroke, before lifting it, and
  a line, an arrow, a rectangle, an ellipse (or circle) or a triangle drawn by hand is made
  clean — at once, so you see it before you lift the pen; drawing on lets it be. What fits
  nothing stays as drawn. Nearly level lines and rectangles are made level. With `Shift`
  held, the pen (or highlighter) draws a straight line from where it started, in 15° steps.
  A shape is a stroke like any other.
- **Erase** (`E`) whole strokes by brushing over them, or — *partial* — only the parts the
  eraser passes over; three sizes. The eraser leaves text, pictures and frames alone.
- **Write** (`T`): click to start a text box, click a text box to change it (or double-click
  it with the lasso), drag it to move it (a picture too). Maths goes between `$…$` (in the line) or `$$…$$` (on its own), in LaTeX:
  `$\frac{a}{b}$`, `$x_i^2$`, `$\sqrt[3]{x}$`, `$\sum_{k=1}^n$`, `$\int_0^\infty$`, Greek,
  `$\mathbb{R}$`, `$\hat x$`, `$\left( … \right)$`, `pmatrix`, `cases`, `aligned` and
  more; `\$` is a dollar. `Enter` starts a new line; `Esc`, `Ctrl+Enter` or a click
  elsewhere finishes. A colour or a width picked while writing is the text box's. The browser
  draws the maths itself (MathML); what the converter does not know is shown in red.
  `$\newcommand{\R}{\mathbb{R}}$` or `$\newcommand{\abs}[1]{\left|#1\right|}$` (up to
  nine arguments, `#1`…`#9`) in any text box defines a macro for the whole board: every text
  box on it is shown with it. Where a name is defined twice, the definition stacked higher
  wins. A command the converter knows (`\frac`, `\vec`…) can be changed only with
  `\renewcommand`. A definition shows as nothing, except in a text box that holds nothing
  but definitions: there they are shown small and grey. A macro that never ends (one that
  calls itself) is stopped and shown in red, and so is a text box whose macros grow too big.
  Changing a definition fits the text boxes that use it to their new size, in the same step.
  Copying text, or saving a selection as .svg, takes along the text boxes that define the
  macros it uses; pasted on a board that already defines them the same, they are left out.
- **Pictures**: paste one (`Ctrl+V`), drop it on the board, or pick it with the picture
  button. PNG, JPEG, GIF and WebP; very big ones are made smaller. A picture is kept once in
  this browser, whatever boards use it; one that no board uses any more (deleted, or on a
  deleted board) is removed a day or two later, unless it is used again meanwhile.
- **PDFs**: pick one with the picture button, drop it or paste it, and its pages go on the
  board as pictures to write over (at most 200), at their own size, one under another: beside
  what is already on the board, or where it was dropped. The first page is shown. A PDF with
  a password asks for it. Pages are drawn sharp up to 200 % zoom. Each page is also a
  slide (a frame named after the file and the page, after the slides already there): present
  them one by one, or save as .pdf to get the same pages back with what you wrote on them.
  On a board of pages, they come in as new pages after the one you are on, each picture as
  big as the page allows.
- **Laser pointer** (`K`): a glowing red trail that fades a moment after you lift the pen —
  for pointing while presenting. It is not kept.
- **Select** with the lasso (`S`): draw around strokes (those at least half inside are
  taken; text and pictures by their middle; frames only whole), then drag inside the dashed
  box to move them, or its corner handle to resize them, or the round handle above it to
  turn them (it stops at quarter turns; with `Shift`, in 15° steps). A text box or a
  picture needs no lasso: drag it, and it stays selected for its handles. `Delete` deletes them, `Ctrl+C` / `Ctrl+X` / `Ctrl+V`
  copy, cut and paste (also into another board), `Ctrl+D` duplicates, `Ctrl+A` selects
  everything. A colour picked while strokes or text are selected recolours them; the arrows
  that replace the widths move the selection to the front or back, or one step forward or
  backward (`Ctrl+Shift+]`, `Ctrl+]`, `Ctrl+[`, `Ctrl+Shift+[`), past the next thing it
  overlaps that it is then drawn over (or under). Things stack in the order
  they were made, except that highlighter always goes under writing. Pasting text
  from elsewhere makes a text box of it.
- **Insert space** (`I`): press where the space should go and drag down; everything wholly
  below that line (strokes, text, pictures alike) moves down with the pointer, and the space
  it leaves is shaded. Drag up instead to close a gap (what is closed is struck through in
  red): what moves may end up over what is above, as you leave it. A drag that starts
  sideways does the same right of an upright line. What the line goes through stays where it
  is. Letting go is one step, undone with `Ctrl+Z`.
- **Slides** (`F`, the frame tool): drag a rectangle to make a frame, a slide, named
  *Slide 1*, *Slide 2*… above its corner. Click its name (with the frame tool or the lasso)
  to rename it (with the lasso, unless the selection, a text box or a picture is over it);
  drag its name to move the slide with everything wholly on it, in one step;
  its corner handle resizes the frame alone. Frames are drawn under everything, as thin
  outlines, and stay upright when what is around them is turned. The eraser leaves them
  alone, and the lasso takes one only when it goes all round it. *slides* (bottom right)
  lists them in order: click one to go there, ↑ ↓ to move it in the order. *present* shows
  them one by one, full screen, each as big as it fits: `→`, `Space` or `PageDown` for the
  next, `←` or `PageUp` back, `Home` and `End`, or the ‹ › buttons; `Esc` or *end* stops.
  The pen, highlighter, eraser and laser still work while presenting, so you can write on
  the slides (pasting and dropping pictures wait until the show ends). On a shared board,
  *present: others follow my view* first, and the others follow you from slide to slide. If
  the slide shown goes (undone, deleted, or by someone else), the show goes to the one that
  took its place, and ends when none are left; if it is moved or resized, the show follows it.
- **Move around**: scroll to pan (`Shift`+scroll sideways), `Ctrl`+scroll or pinch to zoom,
  or drag with the middle button, with `Space` held, or with the hand tool.
  `Ctrl+=` / `Ctrl+−` zoom, `Ctrl+0` is 100 %, `Shift+1` (*fit*) shows the whole board, or
  the selection.
- **Undo** `Ctrl+Z`, **redo** `Ctrl+Shift+Z` or `Ctrl+Y`.
- **Fingers** (on a touch screen): one finger draws like the mouse; two pan and pinch to zoom,
  whatever the tool. A second finger that lands just after the first (within a quarter of a
  second, or before the first has moved) takes back what the first began, so a pinch leaves no
  stray stroke (nor takes away what you could redo). A quick tap with two fingers undoes, with
  three redoes; the view does not move for it, and you keep following a presenter. Once a
  pen (an Apple Pencil, a stylus) has been used on the page, fingers no longer draw: one
  finger pans, and while the pen is down, hovers over the screen (newer iPads), or for half a
  second after it is lifted, a resting hand is not heard at all. A hand that lands just before
  the pen and slides does not move the board either: the view goes back when the pen writes.
- **Paper**: plain, dots, grid or lines (bottom right).
- **Pages**: a board is infinite, or a notebook of A4 pages (portrait or landscape), one
  under another: choose it when making a board (*＋ new board*); a
  board stays as it was made (infinite, or pages portrait, or pages landscape). Ink is kept only on the pages: a stroke that runs off
  one is cut at its edge, text is written only on them, and pictures land on them; what lies
  off them (from before) stays, faded. The view stays on the pages (zoomed out at most to a page as wide as the window), and *fit* (`Shift+1`)
  shows the page you are on as wide as the window. The button beside ☰ (top left) shows the
  pages in a pane on the left, a small picture of each (click one to go to it; the board's
  pages move over to make room, and the pane stays open for boards of pages until the button
  closes it). Beside *fit*: which page you are on (click:
  that page, as wide as the window; `PageUp` / `PageDown`: the page before or after), ↑ and ↓
  to move the page. In the pane, the red ✕ on a page's picture deletes it with what is on it,
  and a ＋ between two pictures (or before the first, after the last; shown when the mouse is
  over it) adds an empty page there, as does the ＋ on the board itself, in the gap between two
  pages, above the first and below the last; each is one step, undone at once. Saved as .pdf, the pages are its pages; as
  slides (.html, or a new tab), its slides.
- **Share** (top right): *share and copy the link* gives a link; whoever opens it draws on
  the same board with you, live, and sees where your pointer and your laser are. *Copy
  view-only link* gives one that can only look (and point with the laser). With *also ask for
  a password*, the links do not carry the key: they need the password, told another way.
  While others are there, their round initials show by the *share* button, in their colours
  (with a ring while they draw): click one to go where they are and see what they see (or to
  follow them, while they present). Choose your name and your colour in the share panel;
  without a colour chosen you get one no one there has yet.
  Each browser keeps its own copy, so a board can be drawn on offline and catches up when
  it is back. What passes between you is end-to-end encrypted: the relay that passes it on
  ([`worker/relay.js`](worker/relay.js), a Cloudflare Worker) cannot read it and keeps
  nothing — a board is only where its people's browsers are.
- **Present**: *present: others follow my view* (in the share panel) makes everyone else's
  window show what yours shows, as you move and zoom, whatever the size of their window. They
  see *Following …* at the top with a *stop* button; moving or zooming themselves stops
  following too, and *follow* (on that bar, or by your name in the share panel) takes them
  back. Whoever starts presenting last is followed (two who start within half a second: the
  same one of them everywhere); a view-only link can present as well. A view zoomed out
  beyond what a much smaller window can show is shown by its middle, and the bar says so.
- **White or black**: choose it when making a board (*＋ new board*), or switch a board with
  *white / black* at the bottom. What is drawn shows on either: on the blackboard black ink
  is white chalk and dark colours are shown lighter, and back on white they are as drawn.
  Highlighter lightens the blackboard, but over a picture (a PDF's page) it marks as on
  paper, keeping the text under it dark.
  The toolbar and panels follow: light on a whiteboard, dark on a blackboard.
- **Library** (☰): every board is kept in this browser and saved as you draw; rename one by
  clicking its name. The library covers the window (`Esc` goes back to the board): a picture
  of each board (made a few seconds after you stop drawing, and when you leave it), in
  folders (＋ *folder*; folders in folders), sorted by when they changed, were made, or by
  name. *＋ new board* asks for its name and shows, as small pictures, what it can be:
  infinite, A4 pages or A4 landscape pages; white or black; plain, dots, grid or lines (the
  last choices are offered again). A new board, or one opened from a file, goes into the folder shown. The ☆ on a board
  makes it a favourite (*Favourites* shows them together), and its ⋯ menu opens, renames,
  duplicates, moves (to another folder) or deletes it; a folder's renames, moves or deletes it
  (its boards are kept: they go up a folder). *find a board…* looks in every folder for the
  boards whose name, or whose text boxes, have every word you type in them (`Enter` opens the
  first). A board deleted there is left by the other tabs that have it open. *save* → *.svg* (`Ctrl+S`) downloads the board as an SVG picture — it
  shows in any browser and on GitHub — with the board itself (pictures included) kept inside
  it, so that *open file…* can read it back. *.png* is a picture of it at twice its size.
  *.pdf* draws it in vectors, so that lines stay sharp at any zoom (text boxes go in as fine
  pictures): one page the size of the board, or, on a board with slides, one page per slide,
  in their order, each just what the frame holds. *present slides in a new tab* opens the
  slides at once, as the .html below shows them (a reload of that tab, though, leaves it
  empty: present again from the board). *slides as .html* (on a board with slides)
  is a presentation in one file, to open in any browser, from disk too, with nothing else
  needed: each slide as big as the window allows, drawn as in the .svg (maths included).
  `→`, `Space`, `Enter` or `PageDown` for the next, `←`, `PageUp` or `Backspace` back,
  `Home` and `End`, a click on the right or left half, a swipe, or the ‹ › buttons (they
  fade while the mouse is still); `F` for full screen. The address ends in the slide's
  number (`#3`), so a link or a reload keeps it, and printing gives a page per slide. The
  file loads nothing from anywhere and holds no board to open again. With something selected, the same menu also saves
  only the selection, or copies it as a picture (`Ctrl+Shift+C`, or the picture button next
  to the stacking arrows) to paste into another program. Below the list it says how much the
  site keeps in this browser.
- **GitHub**: sign in (with GitHub, or with a personal access token that may read and write
  *Contents*) and *save to GitHub* puts the board in a repository as that same .svg file.
  The dot on the button turns amber when the board has changed since its last commit;
  *commit* writes it, *get changes* takes in what was committed elsewhere (opening the board
  does that too). When both changed, they are merged item by item: each side keeps its own
  changes, and where the same item was changed on both, the change made here wins.
  Every tab with the board open follows its link: a commit, or *unlink*, in one shows in the
  others. *unlink* waits for a commit or a pull on its way.
  *history* lists the commits that changed the board's file (when, who, and the message;
  *older* for more): *open* opens that version as a new board, a copy not linked to the
  file, and *restore* makes the board as it was then, its name and paper too — the drawing
  in one step, which undo takes back, and which those sharing the board see — for *commit* to
  save (it takes in what was committed since first, so that the commit is that version). *open a
  board from GitHub* lists a repository's .svg files. The token stays in this browser and is
  sent only to GitHub.
- **The library on GitHub**: ☁ in the library keeps the whole library in a repository (best
  one of its own: make an empty one on GitHub first). Every board is a file there,
  `folder/name.svg`, and this browser keeps a copy, so it works offline. It syncs by itself:
  when the page opens or comes back into sight, every two minutes, half a minute after you
  stop drawing (at most once a minute while you draw), and after changes to the library
  (☁ → *sync now* at once). What changed there
  comes in (merged item by item, as above), boards added, moved, renamed or deleted on another
  device are so here too, and what changed here goes there as one commit. Favourites and
  empty folders are kept in `.whiteboard/library.json`. A board deleted here whose file was
  changed elsewhere meanwhile comes back; one deleted there that you changed here is written
  again. Boards saved to another repository stay there, and a board only viewed through a
  view link is not kept. A board kept there cannot be unlinked from its file (stop keeping
  the library there first). A board open in another tab is synced by that tab.

It installs as an app (the browser's *install* button) and then starts without a network.
When a new version of the site is out, an open page says so (when it comes back into sight,
and every half hour) and offers to *reload*: the board is saved first. *later* waits for the
next one.

## Licence

[MIT](LICENSE). PDFs are read with Mozilla's [pdf.js](https://mozilla.github.io/pdf.js/)
(Apache 2.0), kept in `vendor/pdfjs/` and loaded only when a PDF is imported.

## Development

No dependencies and no build: `index.html` loads the ES modules in `src/` as they are. The
one exception is pdf.js, vendored as downloaded in `vendor/pdfjs/` (its README says how to
update it; a test checks its files against `SHA256SUMS`).

```sh
python3 -m http.server 8000     # then open http://localhost:8000/
node --test tests/*.test.js      # the tests (Node 20 or later)
node worker/dev-relay.mjs        # a relay for sharing on localhost (the page uses it there)
```

The relay runs on Cloudflare's free plan (one Durable Object per shared board, hibernating
while no one draws). The `relay` workflow deploys it when `worker/` changes on `master`, or
by hand (*Actions → relay → Run workflow*); it needs the repository secrets
`CLOUDFLARE_API_TOKEN` (a token from the *Edit Cloudflare Workers* template) and
`CLOUDFLARE_ACCOUNT_ID`. By hand: `cd worker && npx wrangler deploy`.

*Sign in with GitHub* needs a GitHub App and the sign-in relay (`worker/auth/`, a stateless
Worker that adds the app's client secret when trading GitHub's one-time codes for tokens,
as in meditor). Without them only personal access tokens are offered. To set them up:

1. Create the app (for the `whiteboard-app` organization: *Settings → Developer settings →
   GitHub Apps → New GitHub App*). Homepage `https://whiteboard-app.github.io/`; callback
   URLs `https://whiteboard-app.github.io/` and `http://localhost:8000/`; *Expire user
   authorization tokens* on; *Request user authorization (OAuth) during installation* on;
   webhook off; *Repository permissions → Contents: Read and write*; installable on any
   account.
2. Put its client ID and URL name into `src/config.js` (`GITHUB_APP`) and the client ID
   into `worker/auth/wrangler.toml` (`GITHUB_CLIENT_ID`).
3. Generate a client secret and keep it as the repository secret `GH_APP_CLIENT_SECRET`;
   the `relay` workflow then deploys the sign-in relay too.

See [CLAUDE.md](CLAUDE.md) for the rules the code keeps.
