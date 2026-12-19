// Витягування тексту зі сторінок PDF (pdf.js) у вигляді рядків з координатами.
// Працює і в браузері, і в Node (для тестів).

function mul(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/**
 * @param {import('pdfjs-dist').PDFPageProxy} page
 * @returns {Promise<{width:number,height:number,lines:Array<{text:string,x:number,xEnd:number,y:number,size:number}>}>}
 */
export async function extractPage(page) {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = [];
  for (const it of content.items) {
    if (typeof it.str !== 'string' || !it.str.trim()) continue;
    const t = mul(viewport.transform, it.transform);
    const size = Math.hypot(t[2], t[3]) || it.height || 10;
    // Пропускаємо вертикальний / повернутий текст (поля, водяні знаки).
    if (Math.abs(t[1]) > Math.abs(t[0]) * 0.2) continue;
    items.push({ str: it.str, x: t[4], xEnd: t[4] + (it.width || 0), y: t[5], size });
  }
  return { width: viewport.width, height: viewport.height, lines: groupLines(items) };
}

/** Групує фрагменти тексту в рядки за базовою лінією. */
export function groupLines(items) {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.y - row.y) <= Math.max(it.size, row.size) * 0.4) {
      row.items.push(it);
      row.size = Math.max(row.size, it.size);
    } else {
      rows.push({ y: it.y, size: it.size, items: [it] });
    }
  }
  return rows.map((row) => {
    const parts = row.items.sort((a, b) => a.x - b.x);
    let text = '';
    let last = null;
    let mainSize = 0;
    let mainLen = -1;
    for (const p of parts) {
      // Псевдо-жирний текст (той самий рядок, надрукований двічі з зсувом).
      if (last && p.str === last.str && Math.abs(p.x - last.x) < p.size * 0.3) continue;
      if (last) {
        const gap = p.x - last.xEnd;
        if (gap > p.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
      }
      text += p.str;
      if (p.str.length > mainLen) {
        mainLen = p.str.length;
        mainSize = p.size;
      }
      last = p;
    }
    return {
      text: text.replace(/\s+/g, ' ').trim(),
      x: parts[0].x,
      xEnd: Math.max(...parts.map((p) => p.xEnd)),
      y: row.y,
      size: Math.round(mainSize * 10) / 10,
    };
  }).filter((l) => l.text);
}

/**
 * Зміст PDF (закладки) → плоский список {title, page} з індексами сторінок (від 0).
 * @param {import('pdfjs-dist').PDFDocumentProxy} doc
 */
export async function extractOutline(doc) {
  let outline;
  try {
    outline = await doc.getOutline();
  } catch {
    return [];
  }
  if (!outline || !outline.length) return [];
  // Часто корінь — один пункт з назвою книги, а розділи всередині.
  if (outline.length === 1 && outline[0].items?.length) outline = outline[0].items;

  const flat = [];
  const walk = (items, depth) => {
    for (const it of items) {
      flat.push({ title: (it.title || '').trim(), dest: it.dest, depth });
      if (depth < 1 && it.items?.length) walk(it.items, depth + 1);
    }
  };
  walk(outline, 0);
  const entries = flat.length > 500 ? flat.filter((e) => e.depth === 0) : flat;

  const result = [];
  for (const e of entries) {
    if (!e.title || !e.dest) continue;
    try {
      const dest = typeof e.dest === 'string' ? await doc.getDestination(e.dest) : e.dest;
      if (!dest) continue;
      const ref = dest[0];
      const page = typeof ref === 'number' ? ref : await doc.getPageIndex(ref);
      result.push({ title: e.title, page, depth: e.depth });
    } catch {
      /* битий пункт змісту — пропускаємо */
    }
  }
  return result;
}
