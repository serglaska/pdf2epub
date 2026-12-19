// Повний конвеєр PDF → EPUB. Не залежить від DOM: рендер сторінок у JPEG передається ззовні.
import { extractPage, extractOutline } from './extract.js';
import { stripHeadersFooters, buildBlocks, splitChapters, detectLanguage } from './layout.js';
import { buildEpub, blocksToHtml, esc } from './epub.js';

const cleanTitle = (t) =>
  (t || '')
    .replace(/^Microsoft (Word|PowerPoint) - /i, '')
    .replace(/\.(docx?|pptx?|odt|rtf|txt|indd|tex)$/i, '')
    .trim();

const fromFileName = (name) => (name || '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();

/**
 * Швидкий аналіз PDF для заповнення форми.
 * @returns {Promise<{title:string, author:string, language:string, numPages:number, isScan:boolean}>}
 */
export async function analyzePdf(doc, fileName) {
  let info = {};
  try {
    info = (await doc.getMetadata())?.info || {};
  } catch {
    /* без метаданих */
  }
  const sampleN = Math.min(doc.numPages, 8);
  let sample = '';
  for (let i = 1; i <= sampleN; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    sample += tc.items.map((it) => it.str || '').join(' ') + '\n';
    page.cleanup();
  }
  const chars = sample.replace(/\s/g, '').length;
  return {
    title: cleanTitle(info.Title) || fromFileName(fileName) || 'Untitled',
    author: (info.Author || '').trim(),
    language: detectLanguage(sample),
    numPages: doc.numPages,
    isScan: chars / sampleN < 40,
  };
}

/**
 * @param {import('pdfjs-dist').PDFDocumentProxy} doc
 * @param {{title:string, author?:string, language?:string, mode?:'text'|'images', stripHeaders?:boolean, cover?:boolean}} opts
 * @param {{JSZip:any, renderPage?:(page:any, maxWidth:number)=>Promise<Uint8Array>, onProgress?:(fraction:number, msg:string)=>void, output?:'blob'|'uint8array'}} env
 */
export async function convertPdf(doc, opts, env) {
  const { JSZip, renderPage, onProgress = () => {}, output = 'blob' } = env;
  const n = doc.numPages;
  const outline = await extractOutline(doc);
  const book = {
    title: opts.title,
    author: opts.author,
    language: opts.language,
    chapters: [],
    images: [],
  };

  if (opts.mode === 'images') {
    if (!renderPage) throw new Error('Режим зображень потребує рендерингу сторінок');
    const titles = new Map();
    for (const e of outline) if (!titles.has(e.page)) titles.set(e.page, e.title);
    for (let i = 0; i < n; i++) {
      onProgress((i / n) * 0.9, `Сторінка ${i + 1} з ${n}`);
      const page = await doc.getPage(i + 1);
      const data = await renderPage(page, 1400);
      page.cleanup();
      const name = `p${String(i + 1).padStart(4, '0')}.jpg`;
      book.images.push({ name, data });
      if (i === 0 && opts.cover) book.cover = data;
      book.chapters.push({
        title: titles.get(i) || String(i + 1),
        inToc: outline.length ? titles.has(i) : true,
        html: `<div class="page"><img src="images/${name}" alt="${esc(String(i + 1))}"/></div>`,
      });
    }
  } else {
    let pages = [];
    for (let i = 0; i < n; i++) {
      onProgress((i / n) * 0.85, `Текст сторінки ${i + 1} з ${n}`);
      const page = await doc.getPage(i + 1);
      pages.push(await extractPage(page));
      page.cleanup();
    }
    onProgress(0.86, 'Абзаци та розділи');
    if (opts.stripHeaders !== false) pages = stripHeadersFooters(pages);
    const blocks = buildBlocks(pages);
    if (!blocks.length) {
      const err = new Error('У PDF не знайдено тексту. Схоже, це скан — оберіть режим «Зображення сторінок».');
      err.code = 'NO_TEXT';
      throw err;
    }
    const chapters = splitChapters(blocks, outline, { bookTitle: opts.title });
    book.chapters = chapters.map((c) => ({ title: c.title, html: blocksToHtml(c.blocks) }));
    if (opts.cover && renderPage) {
      onProgress(0.9, 'Обкладинка');
      const page = await doc.getPage(1);
      book.cover = await renderPage(page, 1200);
      page.cleanup();
    }
  }

  onProgress(0.93, 'Пакування EPUB');
  const file = await buildEpub(book, JSZip, output);
  onProgress(1, 'Готово');
  return { file, chapters: book.chapters.filter((c) => c.inToc !== false).length, pages: n };
}
