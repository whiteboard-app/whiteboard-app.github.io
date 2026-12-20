// whiteboard's service worker: lets the installed app start without a network.
//
// It keeps a copy of the page's own files and nothing else. Network first, so an update to
// the site is picked up on the next start whenever online; the copy is only used when the
// network fails. Boards live in IndexedDB, not here. pdf.js (vendor/pdfjs, 4.7 MB) is not in
// SHELL: it is kept, like any file of the app's fetched here, once a PDF has been imported.

const CACHE = 'whiteboard-v15';
const SHELL = [
  './',
  'slides.html',
  'manifest.webmanifest',
  'src/app.css',
  'src/main.js',
  'src/ui.js',
  'src/editor.js',
  'src/board.js',
  'src/camera.js',
  'src/geometry.js',
  'src/spatial.js',
  'src/render.js',
  'src/svgfile.js',
  'src/store.js',
  'src/nav.js',
  'src/math.js',
  'src/textlayer.js',
  'src/crypto.js',
  'src/sync.js',
  'src/session.js',
  'src/net.js',
  'src/config.js',
  'src/colorwheel.js',
  'src/auth.js',
  'src/github.js',
  'src/merge.js',
  'src/version.js',
  'src/pdf.js',
  'src/surface.js',
  'src/follow.js',
  'src/people.js',
  'src/layout.js',
  'src/shapes.js',
  'src/boardlist.js',
  'src/assets.js',
  'src/touch.js',
  'src/frames.js',
  'src/slideshow.js',
  'src/pdfin.js',
  'src/slidesview.js',
  'src/library.js',
  'src/libsync.js',
  'src/pages.js',
  'icons/icon.svg',
  'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // only this app's own files: other pages of the same site are left alone
  const root = new URL('./', self.registration.scope);
  if (!url.pathname.startsWith(root.pathname)) return;
  let key = req;
  if (req.mode === 'navigate') {
    // the app, and the page its slides open in (slides.html); no other page of the site
    if (url.pathname === root.pathname + 'slides.html') key = new Request(new URL('slides.html', root));
    else if (url.pathname !== root.pathname && url.pathname !== root.pathname + 'index.html') return;
    else key = new Request(root);
  }
  e.respondWith(
    // always asked of the server (a file that has not changed comes back as a short 304):
    // the browser's own cache could hand out old modules beside new ones after an update
    fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(key, copy));
      }
      return res;
    }).catch(() => caches.match(key, { ignoreSearch: true }).then((hit) => hit || Response.error())),
  );
});
