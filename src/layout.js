// Перетворення рядків сторінок у структуровану книгу:
// прибирання колонтитулів, склеювання абзаців і переносів, заголовки, розділи.

const SENT_END = /[.!?…:;»"”’)\]]$/;
const PAGE_NUM = [
  /^[-–—\s[(]*(\d{1,4}|[ivxlcdm]{1,7})[-–—\s\])]*$/i,
  /^(page|p\.|стор\.?|сторінка|с\.|стр\.?|seite|s\.)\s*\d{1,4}$/i,
  /^\d{1,4}\s*(\/|of|з|із|из|von)\s*\d{1,4}$/i,
];

const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
};

/** Розмір основного тексту: медіана розмірів, зважена за довжиною рядків. */
export function bodyFontSize(pages) {
  const counts = new Map();
  for (const p of pages) for (const l of p.lines) counts.set(l.size, (counts.get(l.size) || 0) + l.text.length);
  let best = 0;
  let bestCount = -1;
  for (const [size, c] of counts) if (c > bestCount) [best, bestCount] = [size, c];
  return best || 10;
}

const normRepeat = (t) => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
const isPageNumber = (t) => PAGE_NUM.some((re) => re.test(t.trim()));

/**
 * Прибирає колонтитули (рядки, що повторюються вгорі/внизу сторінок) і номери сторінок.
 * Повертає нові сторінки, вхідні не змінює.
 */
export function stripHeadersFooters(pages) {
  const K = 2;
  // Колонтитул відокремлений від тексту більшим проміжком, ніж звичайний міжрядковий.
  const isolatedTop = (p, i) => {
    const next = p.lines[i + 1];
    return !next || next.y - p.lines[i].y > Math.max(next.size, p.lines[i].size) * 1.8;
  };
  const isolatedBottom = (p, i) => {
    const prev = p.lines[i - 1];
    return !prev || p.lines[i].y - prev.y > Math.max(prev.size, p.lines[i].size) * 1.8;
  };
  const inTop = (p, l) => l.y < p.height * 0.15 && l.text.length <= 120 && isolatedTop(p, p.lines.indexOf(l));
  const inBottom = (p, l) => l.y > p.height * 0.85 && l.text.length <= 120 && isolatedBottom(p, p.lines.indexOf(l));

  const counts = new Map();
  for (const p of pages) {
    const keys = new Set();
    p.lines.slice(0, K).forEach((l) => inTop(p, l) && keys.add('t|' + normRepeat(l.text)));
    p.lines.slice(-K).forEach((l) => inBottom(p, l) && keys.add('b|' + normRepeat(l.text)));
    for (const k of keys) counts.set(k, (counts.get(k) || 0) + 1);
  }
  const minRepeats = pages.length >= 4 ? 3 : Infinity;
  const repeated = (pos, l) => (counts.get(pos + '|' + normRepeat(l.text)) || 0) >= minRepeats;

  return pages.map((p) => {
    const lines = [...p.lines];
    for (let i = 0; i < K && lines.length; i++) {
      const l = lines[0];
      if (inTop(p, l) && (isPageNumber(l.text) || repeated('t', l))) lines.shift();
      else break;
    }
    for (let i = 0; i < K && lines.length; i++) {
      const l = lines[lines.length - 1];
      if (inBottom(p, l) && (isPageNumber(l.text) || repeated('b', l))) lines.pop();
      else break;
    }
    return { ...p, lines };
  });
}

/** Склеює два рядки, прибираючи перенос слова. */
export function joinLines(a, b) {
  if (/\p{L}[-\u2010\u00AD]$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b;
  if (a.endsWith('\u00AD')) return a.slice(0, -1) + b;
  return a + ' ' + b;
}

/**
 * Рядки всіх сторінок → блоки: {type:'h', level:1|2, text, page} | {type:'p', text, page}
 */
export function buildBlocks(pages) {
  const body = bodyFontSize(pages);
  const isBody = (l) => Math.abs(l.size - body) <= body * 0.12;

  const gaps = [];
  for (const p of pages) {
    for (let i = 1; i < p.lines.length; i++) {
      const a = p.lines[i - 1];
      const b = p.lines[i];
      if (isBody(a) && isBody(b) && b.y > a.y) gaps.push(b.y - a.y);
    }
  }
  const spacing = median(gaps) || body * 1.2;

  const allBody = pages.flatMap((p) => p.lines.filter(isBody));
  const globalMargins = {
    left: percentile(allBody.map((l) => l.x), 0.1),
    right: percentile(allBody.map((l) => l.xEnd), 0.9),
  };
  const margins = pages.map((p) => {
    const bl = p.lines.filter(isBody);
    if (bl.length < 5) return globalMargins;
    return { left: percentile(bl.map((l) => l.x), 0.1), right: percentile(bl.map((l) => l.xEnd), 0.9) };
  });

  const blocks = [];
  let cur = null;
  let prev = null;

  pages.forEach((p, pi) => {
    const m = margins[pi];
    for (const line of p.lines) {
      const heading = line.size >= body * 1.25 && line.text.length < 150;
      if (heading) {
        const level = line.size >= body * 1.6 ? 1 : 2;
        const continues =
          cur && cur.type === 'h' && prev && prev.page === pi &&
          Math.abs(prev.size - line.size) < 0.5 && line.y - prev.y < line.size * 2.2;
        if (continues) cur.text = joinLines(cur.text, line.text);
        else blocks.push((cur = { type: 'h', level, text: line.text, page: pi }));
      } else {
        let newPara = !cur || cur.type === 'h';
        if (!newPara) {
          const prevEnds = SENT_END.test(prev.text);
          const indented = line.x > m.left + body * 0.8;
          const prevShort = prev.xEnd < prev.margins.right - body * 3;
          if (prev.page === pi && line.y - prev.y > spacing * 1.5) newPara = true;
          else if (prevEnds && (indented || prevShort)) newPara = true;
        }
        if (newPara) blocks.push((cur = { type: 'p', text: line.text, page: pi }));
        else cur.text = joinLines(cur.text, line.text);
      }
      prev = { ...line, page: pi, margins: m };
    }
  });
  return blocks;
}

const normTitle = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Розбиває блоки на розділи.
 * @param {Array} blocks
 * @param {Array<{title:string,page:number}>} outline зміст PDF (може бути порожнім)
 * @param {{bookTitle:string, pagesPerChunk?:number}} opts
 * @returns {Array<{title:string, blocks:Array}>}
 */
export function splitChapters(blocks, outline, opts) {
  if (!blocks.length) return [];
  const starts = []; // {idx, title}

  if (outline && outline.length >= 2) {
    for (const e of outline) {
      const from = starts.length ? starts[starts.length - 1].idx : 0;
      let idx = -1;
      const want = normTitle(e.title).slice(0, 40);
      for (let i = from; i < blocks.length && blocks[i].page <= e.page; i++) {
        if (blocks[i].page !== e.page || !want) continue;
        const have = normTitle(blocks[i].text);
        if (have.length >= 3 && (have.startsWith(want) || want.startsWith(have.slice(0, 40)))) {
          idx = i;
          break;
        }
      }
      if (idx < 0) idx = blocks.findIndex((b, i) => i >= from && b.page >= e.page);
      if (idx < 0) continue;
      if (starts.length && starts[starts.length - 1].idx === idx) continue;
      starts.push({ idx, title: e.title });
    }
  }

  if (starts.length < 2) {
    starts.length = 0;
    const h1 = blocks.map((b, i) => [b, i]).filter(([b]) => b.type === 'h' && b.level === 1);
    const hAll = blocks.map((b, i) => [b, i]).filter(([b]) => b.type === 'h');
    const pick = h1.length >= 2 ? h1 : hAll.length >= 2 && hAll.length <= 400 ? hAll : null;
    if (pick) {
      for (const [b, i] of pick) starts.push({ idx: i, title: b.text });
    } else {
      const per = opts.pagesPerChunk || 10;
      const lastPage = blocks[blocks.length - 1].page;
      for (let p = 0; p <= lastPage; p += per) {
        const idx = blocks.findIndex((b) => b.page >= p);
        if (idx >= 0 && (!starts.length || starts[starts.length - 1].idx !== idx)) {
          starts.push({ idx, title: `${p + 1}–${Math.min(p + per, lastPage + 1)}` });
        }
      }
    }
  }

  const chapters = [];
  if (starts[0].idx > 0) chapters.push({ title: opts.bookTitle, blocks: blocks.slice(0, starts[0].idx) });
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].idx : blocks.length;
    const title = s.title.length > 120 ? s.title.slice(0, 117) + '…' : s.title;
    chapters.push({ title, blocks: blocks.slice(s.idx, end) });
  });
  return chapters;
}

/** Груба автодетекція мови за текстом. */
export function detectLanguage(text) {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (!letters.length) return 'en';
  const cyr = (letters.match(/[\u0400-\u04FF]/g) || []).length;
  if (cyr / letters.length > 0.4) {
    const uk = (text.match(/[іїєґІЇЄҐ]/g) || []).length;
    const ru = (text.match(/[ыэъёЫЭЪЁ]/g) || []).length;
    return uk >= ru ? 'uk' : 'ru';
  }
  if (/[ąęłńśźż]/i.test(text)) return 'pl';
  if (/[äöüß]/i.test(text)) return 'de';
  return 'en';
}
