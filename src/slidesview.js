// slides.html: the slides of a board, opened in a new tab (*save → present slides in a new tab*).
//
// The app opens this page at the click, makes the slides' .html (slideshow.js) and hands it
// over here; it is written in as this page's document, and its player runs. The .html cannot
// be opened as a blob: URL instead: a blob: document keeps the policy of the page that made
// it, the app's, under which the player and its styles would not run. This page's policy is
// the slides' own (playerCSP), and 'self' for this script.
//
// Only the app's own pages (this origin), and only the window that opened this one, are
// listened to; the .html is the same as the file (no board data runs: slideshow.js).

const READY = 'whiteboard:slides-ready';

const opener = window.opener;
const note = document.getElementById('note');

if (!opener) {
  note.textContent = 'This page shows the slides of a board: open a board, then save → present slides in a new tab.';
} else {
  addEventListener('message', (e) => {
    if (e.source !== opener || e.origin !== location.origin) return;
    const html = e.data?.slides;
    if (typeof html === 'string' && html.startsWith('<!DOCTYPE html>')) {
      window.opener = null; // nothing here talks to the app again
      document.open();
      document.write(html);
      document.close();
    } else if (typeof e.data?.failed === 'string') {
      note.textContent = `The slides could not be made: ${e.data.failed}`;
    }
  });
  opener.postMessage(READY, location.origin);
}
