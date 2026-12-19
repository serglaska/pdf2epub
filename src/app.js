import * as pdfjs from '../vendor/pdf.min.mjs';
import { analyzePdf, convertPdf } from './convert.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const els = {
  drop: $('drop'), file: $('file'), dropText: $('drop-text'),
  form: $('form'), fileInfo: $('file-info'), scanNote: $('scan-note'),
  title: $('title'), author: $('author'), language: $('language'), mode: $('mode'),
  strip: $('strip'), cover: $('cover'), convert: $('convert'),
  progress: $('progress'), bar: $('bar'), status: $('status'),
  error: $('error'), result: $('result'), download: $('download'), summary: $('summary'),
};

let doc = null;
let busy = false;
let downloadUrl = null;

const show = (el, on = true) => { el.hidden = !on; };
const fmtSize = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} КБ` : `${(b / 1024 / 1024).toFixed(1)} МБ`);
const safeName = (s) => (s || 'book').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'book';

function showError(msg) {
  els.error.textContent = msg;
  show(els.error, !!msg);
}

function resetResult() {
  show(els.result, false);
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
}

async function renderPage(page, maxWidth) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, maxWidth / base.width);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

async function openFile(file) {
  if (busy || !file) return;
  showError('');
  resetResult();
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showError('Це не PDF-файл.');
    return;
  }
  if (doc) { await doc.destroy(); doc = null; }

  busy = true;
  show(els.form, false);
  els.dropText.innerHTML = `<strong>${file.name.replace(/</g, '&lt;')}</strong> · читаю…`;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    doc = await pdfjs.getDocument({ data }).promise;
    const info = await analyzePdf(doc, file.name);
    els.title.value = info.title;
    els.author.value = info.author;
    els.language.value = [...els.language.options].some((o) => o.value === info.language) ? info.language : 'en';
    els.mode.value = info.isScan ? 'images' : 'text';
    show(els.scanNote, info.isScan);
    els.fileInfo.textContent = `${file.name} · ${info.numPages} стор. · ${fmtSize(file.size)}`;
    els.dropText.innerHTML = '<strong>Інший PDF?</strong> Оберіть або перетягніть';
    show(els.form);
  } catch (e) {
    console.error(e);
    els.dropText.innerHTML = '<strong>Оберіть PDF</strong> або перетягніть його сюди';
    showError(e?.name === 'PasswordException'
      ? 'PDF захищений паролем — зніміть захист і спробуйте ще раз.'
      : 'Не вдалося відкрити PDF. Можливо, файл пошкоджений.');
  } finally {
    busy = false;
  }
}

async function convert(ev) {
  ev.preventDefault();
  if (busy || !doc) return;
  busy = true;
  showError('');
  resetResult();
  els.convert.disabled = true;
  show(els.progress);
  els.bar.value = 0;

  const title = els.title.value.trim() || 'Untitled';
  try {
    const res = await convertPdf(
      doc,
      {
        title,
        author: els.author.value.trim(),
        language: els.language.value,
        mode: els.mode.value,
        stripHeaders: els.strip.checked,
        cover: els.cover.checked,
      },
      {
        JSZip: window.JSZip,
        renderPage,
        onProgress: (f, msg) => { els.bar.value = f; els.status.textContent = msg; },
      }
    );
    downloadUrl = URL.createObjectURL(res.file);
    const name = safeName(title) + '.epub';
    els.download.href = downloadUrl;
    els.download.download = name;
    els.download.textContent = `Завантажити «${name}»`;
    els.summary.textContent = `${res.pages} стор. → ${res.chapters} розд. у змісті · ${fmtSize(res.file.size)}`;
    show(els.progress, false);
    show(els.result);
    els.download.click();
  } catch (e) {
    console.error(e);
    show(els.progress, false);
    showError(e?.code === 'NO_TEXT' ? e.message : `Помилка конвертації: ${e?.message || e}`);
  } finally {
    busy = false;
    els.convert.disabled = false;
  }
}

els.file.addEventListener('change', () => openFile(els.file.files[0]));
els.form.addEventListener('submit', convert);
for (const t of ['dragenter', 'dragover']) {
  els.drop.addEventListener(t, (e) => { e.preventDefault(); els.drop.classList.add('over'); });
}
for (const t of ['dragleave', 'drop']) {
  els.drop.addEventListener(t, (e) => { e.preventDefault(); els.drop.classList.remove('over'); });
}
els.drop.addEventListener('drop', (e) => openFile(e.dataTransfer.files[0]));
// Щоб файл, кинутий повз зону, не відкривався у вкладці.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
