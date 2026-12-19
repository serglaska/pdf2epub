// Збирання файлу EPUB 3 (з toc.ncx для сумісності зі старими читалками).

const INVALID_XML =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export const esc = (s) =>
  String(s)
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const uuid = () =>
  globalThis.crypto?.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

const CSS = `body { margin: 0 4%; line-height: 1.5; font-family: serif; }
h1, h2 { line-height: 1.25; page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.6em; margin: 1.5em 0 0.8em; }
h2 { font-size: 1.25em; margin: 1.2em 0 0.6em; }
p { margin: 0; text-indent: 1.5em; text-align: justify; }
h1 + p, h2 + p { text-indent: 0; }
.page { margin: 0; padding: 0; text-align: center; page-break-after: always; }
.page img, .cover img { max-width: 100%; max-height: 100vh; }
.cover { margin: 0; padding: 0; text-align: center; }
`;

/** Блоки тексту → HTML-тіло розділу. */
export function blocksToHtml(blocks) {
  return blocks
    .map((b) => (b.type === 'h' ? `<h${b.level}>${esc(b.text)}</h${b.level}>` : `<p>${esc(b.text)}</p>`))
    .join('\n');
}

const xhtml = (title, lang, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head><meta charset="UTF-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`;

/**
 * @param {object} book
 * @param {string} book.title
 * @param {string} [book.author]
 * @param {string} [book.language]
 * @param {Array<{title:string, html:string, inToc?:boolean}>} book.chapters
 * @param {Uint8Array|ArrayBuffer} [book.cover] JPEG
 * @param {Array<{name:string, data:Uint8Array|ArrayBuffer, type?:string}>} [book.images] файли у images/
 * @param {typeof import('jszip')} JSZip
 * @param {'blob'|'uint8array'} [type]
 */
export async function buildEpub(book, JSZip, type = 'blob') {
  const lang = book.language || 'en';
  const title = book.title || 'Untitled';
  const id = 'urn:uuid:' + uuid();
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const zip = new JSZip();

  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`
  );

  const oebps = zip.folder('OEBPS');
  oebps.file('style.css', CSS);

  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
  ];
  const spine = [];

  if (book.cover) {
    oebps.file('images/cover.jpg', book.cover);
    oebps.file('cover.xhtml', xhtml(title, lang, `<div class="cover"><img src="images/cover.jpg" alt="${esc(title)}"/></div>`));
    manifest.push('<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
    manifest.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="cover" linear="yes"/>');
  }

  (book.images || []).forEach((img, i) => {
    oebps.file('images/' + img.name, img.data);
    manifest.push(`<item id="img${i + 1}" href="images/${esc(img.name)}" media-type="${img.type || 'image/jpeg'}"/>`);
  });

  const toc = [];
  book.chapters.forEach((ch, i) => {
    const file = `ch${String(i + 1).padStart(4, '0')}.xhtml`;
    oebps.file(file, xhtml(ch.title, lang, ch.html));
    manifest.push(`<item id="c${i + 1}" href="${file}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${i + 1}"/>`);
    if (ch.inToc !== false) toc.push({ title: ch.title, file });
  });
  if (!toc.length && book.chapters.length) toc.push({ title, file: 'ch0001.xhtml' });

  oebps.file(
    'content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${esc(lang)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${id}</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
${book.author ? `    <dc:creator>${esc(book.author)}</dc:creator>\n` : ''}    <dc:language>${esc(lang)}</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
${book.cover ? '    <meta name="cover" content="cover-image"/>\n' : ''}  </metadata>
  <manifest>
    ${manifest.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spine.join('\n    ')}
  </spine>
</package>
`
  );

  oebps.file(
    'nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head><meta charset="UTF-8"/><title>${esc(title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>${esc(title)}</h1>
<ol>
${toc.map((t) => `<li><a href="${t.file}">${esc(t.title)}</a></li>`).join('\n')}
</ol>
</nav>
</body>
</html>
`
  );

  oebps.file(
    'toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${id}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${esc(title)}</text></docTitle>
<navMap>
${toc.map((t, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(t.title)}</text></navLabel><content src="${t.file}"/></navPoint>`).join('\n')}
</navMap>
</ncx>
`
  );

  return zip.generateAsync({
    type,
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
