// Cash list download: a PDF (drawn on a canvas, so Japanese and any other text prints right) or a CSV,
// listing each cash payment with when and what. No libraries: the PDF is written by hand (JPEG pages).
import { catOf } from './store.js';
import { money, moneyMix, sumByCur, parseISO, today } from './util.js';

const RC = { pending: 'To hand in', collected: 'Handed in' };

export function cashRows(state, { from, to, onlyPending }) {
  return Object.values(state.entries)
    .filter(e => e.pay === 'cash' && (!from || e.date >= from) && (!to || e.date <= to) && (!onlyPending || e.rc === 'pending'))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.created || 0) - (b.created || 0))
    .map(e => {
      const c = catOf(state.settings, e.cat), b = e.batch && state.batches[e.batch];
      return {
        date: e.date, what: e.note || c.name, cat: c.name, icon: c.icon, amount: e.amount, cur: e.cur,
        receipt: RC[e.rc] ? RC[e.rc] + (b ? ` (${b.name})` : '') : '—',
      };
    });
}

export const periodText = (from, to) =>
  !from && !to ? 'All cash payments' : `${from ? fullDate(from) : '…'} – ${to ? fullDate(to) : '…'}`;
const fullDate = iso => parseISO(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function cashCsv(rows) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const out = [['Date', 'What', 'Category', 'Amount', 'Currency', 'Receipt']];
  for (const r of rows) out.push([r.date, r.what, r.cat, r.amount, r.cur, r.receipt]);
  const totals = sumByCur(rows);
  for (const [cur, v] of Object.entries(totals)) out.push(['', 'Total', '', v, cur, '']);
  return new Blob(['\ufeff' + out.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
}

// ---------- PDF ----------
const W = 1654, H = 2339, M = 110; // A4 at 200 dpi, margins
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';
const COLS = [ // usable width: M .. W - M (1434 px)
  { key: 'date', x: M, w: 220 },
  { key: 'what', x: M + 230, w: 510 },
  { key: 'cat', x: M + 760, w: 250 },
  { key: 'amount', x: M + 1020, w: 200, right: true },
  { key: 'receipt', x: M + 1250, w: W - 2 * M - 1250 },
];
const ROW = 64;

function fit(g, text, w) {
  if (g.measureText(text).width <= w) return text;
  let s = text;
  while (s.length > 1 && g.measureText(s + '…').width > w) s = s.slice(0, -1);
  return s + '…';
}

function drawPages(rows, { title, period }) {
  const pages = [];
  const total = moneyMix(sumByCur(rows));
  const made = `Made ${fullDate(today())} · ${rows.length} payment${rows.length === 1 ? '' : 's'}`;
  let i = 0, n = 0;
  do {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#111'; g.textBaseline = 'middle';
    let y = M;
    if (n === 0) {
      g.font = `700 60px ${FONT}`; g.fillText(title, M, y + 30); y += 90;
      g.font = `400 34px ${FONT}`; g.fillStyle = '#444'; g.fillText(period, M, y + 17); y += 50;
      g.font = `400 28px ${FONT}`; g.fillStyle = '#777'; g.fillText(made, M, y + 14); y += 70;
      g.fillStyle = '#f2f2ee'; g.fillRect(M, y, W - 2 * M, 96);
      g.fillStyle = '#111'; g.font = `400 32px ${FONT}`; g.fillText('Total cash', M + 28, y + 48);
      g.font = `700 44px ${FONT}`; g.textAlign = 'right'; g.fillText(total, W - M - 28, y + 48); g.textAlign = 'left';
      y += 130;
    } else {
      g.font = `600 30px ${FONT}`; g.fillStyle = '#444'; g.fillText(`${title} · ${period} (continued)`, M, y + 15); y += 60;
    }
    // header
    g.font = `600 28px ${FONT}`; g.fillStyle = '#666';
    for (const [col, label] of [[0, 'Date'], [1, 'What'], [2, 'Category'], [3, 'Amount'], [4, 'Receipt']]) {
      const cdef = COLS[col];
      if (cdef.right) { g.textAlign = 'right'; g.fillText(label, cdef.x + cdef.w, y + 22); g.textAlign = 'left'; }
      else g.fillText(label, cdef.x, y + 22);
    }
    y += 48;
    g.fillStyle = '#111'; g.fillRect(M, y, W - 2 * M, 3); y += 8;
    const bottom = H - M - 60;
    if (!rows.length) { g.font = `400 32px ${FONT}`; g.fillStyle = '#777'; g.fillText('No cash payments in this period.', M, y + 50); }
    for (; i < rows.length && y + ROW <= bottom; i++) {
      const r = rows[i];
      if (i % 2) { g.fillStyle = '#f7f7f4'; g.fillRect(M, y, W - 2 * M, ROW); }
      g.fillStyle = '#111'; g.font = `400 31px ${FONT}`;
      const mid = y + ROW / 2;
      g.fillText(fit(g, fullDate(r.date), COLS[0].w), COLS[0].x + 8, mid);
      g.fillText(fit(g, r.what, COLS[1].w), COLS[1].x, mid);
      g.fillStyle = '#555'; g.fillText(fit(g, `${r.icon} ${r.cat}`, COLS[2].w), COLS[2].x, mid);
      g.fillStyle = '#111'; g.font = `600 31px ${FONT}`; g.textAlign = 'right';
      g.fillText(money(r.amount, r.cur), COLS[3].x + COLS[3].w, mid); g.textAlign = 'left';
      g.font = `400 27px ${FONT}`; g.fillStyle = r.receipt.startsWith('To hand') ? '#9a5b00' : '#666';
      g.fillText(fit(g, r.receipt, COLS[4].w), COLS[4].x, mid);
      y += ROW;
    }
    if (i >= rows.length && rows.length) {
      g.fillStyle = '#111'; g.fillRect(M, y + 6, W - 2 * M, 3);
      g.font = `700 34px ${FONT}`; g.fillText('Total', COLS[1].x, y + 50);
      g.textAlign = 'right'; g.fillText(total, COLS[3].x + COLS[3].w, y + 50); g.textAlign = 'left';
    }
    pages.push(c); n++;
  } while (i < rows.length);
  pages.forEach((c, k) => {
    const g = c.getContext('2d');
    g.font = `400 24px ${FONT}`; g.fillStyle = '#999'; g.textAlign = 'right';
    g.fillText(`${k + 1} / ${pages.length}`, W - M, H - M / 2); g.textAlign = 'left';
  });
  return pages;
}

const enc = new TextEncoder();
async function jpegBytes(canvas) {
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

// Minimal PDF: one full-page JPEG image per A4 page.
async function pdfFromCanvases(pages) {
  const parts = [], offsets = [];
  let len = 0;
  const push = p => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
  const obj = (id, body) => { offsets[id] = len; push(`${id} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length, kids = [];
  for (let k = 0; k < n; k++) kids.push(`${3 + k * 3} 0 R`);
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`);
  const PW = 595.28, PH = 841.89;
  for (let k = 0; k < n; k++) {
    const page = 3 + k * 3, content = page + 1, img = page + 2;
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`);
    const stream = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(content, [`<< /Length ${stream.length} >>\nstream\n`, stream, '\nendstream']);
    const jpg = await jpegBytes(pages[k]);
    obj(img, [`<< /Type /XObject /Subtype /Image /Width ${pages[k].width} /Height ${pages[k].height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
  }
  const xref = len, count = 3 + n * 3;
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let id = 1; id < count; id++) x += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

export async function cashPdf(rows, opts) {
  return pdfFromCanvases(drawPages(rows, { title: 'Cash payments', ...opts }));
}

export function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Share sheet (send to email, LINE, Drive…) where the phone supports sharing files.
export async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file], title: name }); } catch (e) { if (e.name !== 'AbortError') throw e; }
  return true;
}
export const canShareFiles = () => {
  try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; }
};
