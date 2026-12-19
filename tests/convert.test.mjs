import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import JSZip from 'jszip';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyzePdf, convertPdf } from '../src/convert.js';
import { joinLines, detectLanguage, splitChapters, stripHeadersFooters } from '../src/layout.js';
import { esc } from '../src/epub.js';

const LINE = 15;
const LEFT = 72;

/** PDF на 6 сторінок: колонтитул, номери сторінок, 2 розділи, переноси та абзац через межу сторінок. */
async function makePdf() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Microsoft Word - Test Book.docx');
  pdf.setAuthor('Jane Tester');
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);

  for (let p = 1; p <= 6; p++) {
    const page = pdf.addPage([595, 842]);
    const H = 842;
    page.drawText('THE TEST BOOK', { x: 250, y: H - 40, size: 9, font });
    page.drawText(String(p), { x: 295, y: 30, size: 9, font });
    let y = H - 100;
    const line = (text, opts = {}) => {
      page.drawText(text, { x: opts.x ?? LEFT, y, size: opts.size ?? 11, font: opts.font ?? font });
      y -= opts.gap ?? LINE;
    };
    if (p === 1 || p === 4) {
      line(p === 1 ? 'Chapter One' : 'Chapter Two', { size: 22, font: bold, gap: 40 });
    }
    line(`Page ${p} paragraph starts here and continues with some ordinary words that`, { x: LEFT + 18 });
    line('fill the line completely so the paragraph keeps going on the next line with a hyphen-');
    line('ated word in the middle of the sentence and then ends right about here.');
    line(`Second paragraph on page ${p} has its own first-line indent and it is long enough`, { x: LEFT + 18 });
    line('to wrap onto a second line which runs all the way across the text column and then');
    line(p === 4 ? 'it keeps running without a full stop at the very end of the page and' : 'stops.');
  }
  return pdf.save();
}

async function openPdf(bytes) {
  return pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
}

test('analyzePdf reads metadata and detects text layer', async () => {
  const doc = await openPdf(await makePdf());
  const info = await analyzePdf(doc, 'whatever.pdf');
  assert.equal(info.title, 'Test Book');
  assert.equal(info.author, 'Jane Tester');
  assert.equal(info.numPages, 6);
  assert.equal(info.isScan, false);
  assert.equal(info.language, 'en');
});

test('full conversion produces a valid EPUB structure', async () => {
  const doc = await openPdf(await makePdf());
  const res = await convertPdf(
    doc,
    { title: 'Test Book', author: 'Jane Tester', language: 'en', mode: 'text', stripHeaders: true },
    { JSZip, output: 'uint8array' }
  );
  assert.equal(res.pages, 6);
  assert.equal(res.chapters, 2);

  const zip = await JSZip.loadAsync(res.file);
  const names = Object.keys(zip.files);
  assert.equal(names[0], 'mimetype', 'mimetype must be the first entry');
  assert.equal(await zip.file('mimetype').async('string'), 'application/epub+zip');
  // mimetype має бути без стиснення (метод 0) — перевіряємо сирий заголовок ZIP.
  assert.equal(res.file[8] | (res.file[9] << 8), 0);

  for (const f of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx', 'OEBPS/ch0001.xhtml', 'OEBPS/ch0002.xhtml']) {
    assert.ok(zip.file(f), `missing ${f}`);
  }
  const opf = await zip.file('OEBPS/content.opf').async('string');
  assert.match(opf, /<dc:title>Test Book<\/dc:title>/);
  assert.match(opf, /<dc:creator>Jane Tester<\/dc:creator>/);

  const nav = await zip.file('OEBPS/nav.xhtml').async('string');
  assert.match(nav, /Chapter One/);
  assert.match(nav, /Chapter Two/);

  const all = (await zip.file('OEBPS/ch0001.xhtml').async('string')) + (await zip.file('OEBPS/ch0002.xhtml').async('string'));
  assert.doesNotMatch(all, /THE TEST BOOK/, 'running header should be removed');
  assert.doesNotMatch(all, /<p>\d+<\/p>/, 'page numbers should be removed');
  assert.match(all, /hyphenated word/, 'hyphenation should be joined');
  assert.match(all, /<h1>Chapter One<\/h1>/);
  assert.match(all, /end of the page and Page 5 paragraph starts/, 'paragraph should continue across pages');
  const paras = all.match(/<p>/g).length;
  assert.equal(paras, 11, '12 paragraphs, one of them continued across pages');
});

test('joinLines', () => {
  assert.equal(joinLines('hyphen-', 'ated'), 'hyphenated');
  assert.equal(joinLines('пере-', 'нос'), 'перенос');
  assert.equal(joinLines('Kyiv-', 'Lviv'), 'Kyiv- Lviv');
  assert.equal(joinLines('one', 'two'), 'one two');
});

test('detectLanguage', () => {
  assert.equal(detectLanguage('Це українська мова, і їжак'), 'uk');
  assert.equal(detectLanguage('Hello world, this is English'), 'en');
});

test('splitChapters uses outline and matches headings on page', () => {
  const blocks = [
    { type: 'p', text: 'Preface text', page: 0 },
    { type: 'p', text: 'End of preface', page: 1 },
    { type: 'h', level: 1, text: 'Part I. Beginnings', page: 1 },
    { type: 'p', text: 'Body', page: 1 },
    { type: 'h', level: 1, text: 'Part II', page: 3 },
    { type: 'p', text: 'More', page: 3 },
  ];
  const outline = [
    { title: 'Part I — Beginnings', page: 1 },
    { title: 'Part II', page: 3 },
  ];
  const ch = splitChapters(blocks, outline, { bookTitle: 'Book' });
  assert.deepEqual(ch.map((c) => [c.title, c.blocks.length]), [['Book', 2], ['Part I — Beginnings', 2], ['Part II', 2]]);
});

test('stripHeadersFooters keeps body lines', () => {
  const mk = (i) => ({
    height: 800,
    lines: [
      { text: 'Running header', y: 40, x: 0, xEnd: 100, size: 9 },
      { text: `Body ${i}`, y: 400, x: 0, xEnd: 100, size: 11 },
      { text: `${i}`, y: 780, x: 0, xEnd: 10, size: 9 },
    ],
  });
  const out = stripHeadersFooters([1, 2, 3, 4].map(mk));
  assert.deepEqual(out.map((p) => p.lines.map((l) => l.text)), [['Body 1'], ['Body 2'], ['Body 3'], ['Body 4']]);
});

test('esc strips invalid XML characters', () => {
  assert.equal(esc('a<b>&"\u0001c'), 'a&lt;b&gt;&amp;&quot;c');
});
