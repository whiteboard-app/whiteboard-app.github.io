# pdf.js, vendored

Mozilla's PDF renderer, used only to import a PDF's pages as pictures (`src/pdfin.js`,
`importPDF` in `src/ui.js`). It is the one exception to "no runtime dependencies": the
browser gives a script no way to draw a PDF's pages. Nothing else loads it, and it is loaded
only when a PDF is imported.

- **Version:** pdfjs-dist 6.5.438 (Apache-2.0, see LICENSE), from
  `https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz`, whose integrity was
  checked against npm's
  `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`.
- **Files, as in the package:** `build/pdf.min.mjs` and `build/pdf.worker.min.mjs` (here at
  the top), `standard_fonts/` (fonts a PDF names without embedding them), `cmaps/` (for
  CJK text), and the JavaScript image decoders `wasm/*_nowasm_fallback.js` with their
  licences. The page runs pdf.js with `useWasm: false`, so it needs no `'wasm-unsafe-eval'`
  in the CSP: no `.wasm` file is kept. Colour profiles (`iccs/`, `qcms`), the scripting
  sandbox and the viewer are left out.
- **Unchanged:** `SHA256SUMS` lists every file; `tests/app.test.js` checks them, so an edit
  here is noticed.

To update: download the new `pdfjs-dist` tarball, check it against `npm view pdfjs-dist
dist.integrity`, copy the same files, run `sha256sum` over them again (sorted, as here), and
update the version above and in `src/pdfin.js` (`PDFJS_VERSION`).
