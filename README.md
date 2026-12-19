# PDF → EPUB

A simple PDF to EPUB converter that runs **entirely in the browser**. There is no server and no sign-up, and your file never leaves your machine.

## Features

- Pick a PDF (button or drag & drop), click **Convert to EPUB**, and the file downloads.
- Title, author and language are filled in from the PDF metadata. You can edit them.
- Removes running headers, footers and page numbers.
- Joins lines into paragraphs, including across page breaks, and removes word hyphenation.
- Detects headings by font size.
- Builds chapters and the table of contents from PDF bookmarks, or from headings when there are none.
- Uses the first page as the cover.
- **Page images** mode for scans with no text layer. It is turned on automatically.
- Produces EPUB 3 and includes `toc.ncx` for older readers.

> The interface is in Ukrainian.

## Limitations

A PDF has a fixed layout, so results depend on the source:

- works best with single-column, text-based PDFs (books, articles);
- multi-column layouts, tables, formulas and footnotes may not come out perfectly;
- illustrations are not carried over in text mode;
- scans are converted as page images (no OCR).

## Running locally

ES modules don't load over `file://`, so you need a static server:

```bash
npm start            # http://localhost:8080 (no dependencies)
# or
python3 -m http.server 8080
```

## Deploying to GitHub Pages

1. Create a repository and push the code to `main`.
2. Open **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The `.github/workflows/pages.yml` workflow runs the tests and publishes the site to `https://<user>.github.io/<repo>/`.

There is no build step: the libraries are in `vendor/`.

## Tests

```bash
npm install
npm test
```

The tests generate a PDF with `pdf-lib` and run it through the whole pipeline. They check the EPUB structure, header and footer removal, hyphenation joining and chapter splitting.

## Project structure

```
index.html, style.css   UI
src/app.js              UI logic, rendering pages to JPEG
src/convert.js          PDF → EPUB pipeline
src/extract.js          text and outline extraction (pdf.js)
src/layout.js           headers and footers, paragraphs, headings, chapters
src/epub.js             EPUB packaging (JSZip)
vendor/                 pdf.js 4.10.38, JSZip 3.10
```

## License

MIT. pdf.js is Apache-2.0 and JSZip is MIT/GPLv3 (see `vendor/`).
