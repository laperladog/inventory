// Accountant-ready report: data -> paginated layout (US Letter) -> HTML (print) / PDF / XLSX.
import { PDFDoc, fitText } from './pdf.js';
import { writeXlsx, ST } from './xlsx.js';
import { round2, fmtDate, fmtDateTime, esc } from './util.js';
import { catSort, summarize } from './model.js';

const moneyS = (n) => (n === null || n === undefined ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const unitS = (n) => {
  if (n === null || n === undefined) return '';
  const r = Math.round(n * 10000) / 10000;
  const dec = Math.abs(r * 100 - Math.round(r * 100)) < 1e-9 ? 2 : 4;
  return '$' + r.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
};
const qtyS = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });

/**
 * opts: { categories: string[]|null, includeZero: bool, includeUncounted: bool }
 */
export function buildReport(inv, lines, settings, opts = {}) {
  const cats = opts.categories && opts.categories.length ? new Set(opts.categories) : null;
  const scoped = lines.filter((l) => !cats || cats.has(l.category));
  const sum = summarize(scoped);
  const groups = new Map();
  for (const l of scoped) {
    const include = l.qty === null ? opts.includeUncounted !== false : l.qty === 0 ? !!opts.includeZero : true;
    if (!include) continue;
    if (!groups.has(l.category)) groups.set(l.category, []);
    groups.get(l.category).push(l);
  }
  const groupArr = Array.from(groups.keys()).sort(catSort).map((cat) => {
    const items = groups.get(cat).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
    const c = sum.byCat[cat];
    return { category: cat, items, subtotal: c.value, onHand: c.onHand, units: c.units, missingCost: c.missingCost, uncounted: c.products - c.counted };
  });
  const isFinal = inv.status === 'final';
  const incomplete = sum.missingCost > 0 || sum.uncounted > 0;
  return {
    business: settings.businessName || 'La Perla Jarocha Restaurant & Store',
    year: inv.year, isFinal, incomplete,
    completedAt: inv.finalizedAt, countDate: inv.countDate, generatedAt: Date.now(),
    scope: cats ? Array.from(cats).sort(catSort).join(', ') : 'All categories',
    partial: !!cats,
    groups: groupArr, sum,
    catSummary: Object.values(sum.byCat).sort((a, b) => catSort(a.category, b.category)),
  };
}

// ---------------- Layout ----------------
// Content box: 540 x 720 pt (US Letter with 0.5" margins). y grows downward.
const CW = 540, CH = 712, FOOT = 20;
const COLS = [
  { k: 'name', x: 0, w: 228, label: 'Product' },
  { k: 'barcode', x: 232, w: 96, label: 'Barcode' },
  { k: 'qty', x: 330, w: 56, label: 'Qty', align: 'right' },
  { k: 'cost', x: 390, w: 70, label: 'Unit Cost', align: 'right' },
  { k: 'value', x: 462, w: 78, label: 'Value', align: 'right' },
];
const SCOLS = [
  { x: 0, w: 220, label: 'Category' },
  { x: 222, w: 72, label: 'Products', align: 'right' },
  { x: 296, w: 70, label: 'Units', align: 'right' },
  { x: 368, w: 72, label: 'Missing Cost', align: 'right' },
  { x: 442, w: 98, label: 'Value', align: 'right' },
];
const RED = '#a4161a', GRAY = '#e5e7eb', DARK = '#111111', MUTED = '#4b5563';

function statusLabel(r) {
  if (!r.isFinal) return r.incomplete ? 'DRAFT – INCOMPLETE' : 'DRAFT';
  return r.incomplete ? 'FINAL – INCOMPLETE' : 'FINAL';
}

function firstHeaderHeight(r) { return r.incomplete || !r.isFinal ? 118 : 94; }

export function layout(r) {
  const blocks = [];
  for (const g of r.groups) {
    blocks.push({ t: 'cat', h: 17, g, keep: 2 });
    for (const it of g.items) blocks.push({ t: 'item', h: 13, it, g });
    blocks.push({ t: 'sub', h: 17, g });
    blocks.push({ t: 'gap', h: 7 });
  }
  if (!r.groups.length) blocks.push({ t: 'empty', h: 30 });
  blocks.push({ t: 'grand', h: 24 });
  blocks.push({ t: 'shead', h: 30, keep: 3, section: 'summary' });
  blocks.push({ t: 'scol', h: 18 });
  for (const c of r.catSummary) blocks.push({ t: 'srow', h: 13, c });
  blocks.push({ t: 'stotal', h: 22 });
  blocks.push({ t: 'notes', h: 62 });
  blocks.push({ t: 'sign', h: 66 });

  const pages = [];
  let page = null, y = 0, table = 'detail', curCat = null;
  const limit = CH - FOOT;
  const newPage = () => {
    page = { items: [] };
    pages.push(page);
    y = pages.length === 1 ? firstHeaderHeight(r) : 30;
    page.items.push({ t: 'hdr', y: 0 });
    if (table === 'detail') { page.items.push({ t: 'col', y }); y += 18; }
    else if (table === 'summary') { page.items.push({ t: 'scol', y }); y += 18; }
  };
  newPage();
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.t === 'shead') table = 'summary-pending';
    if (b.t === 'scol') table = 'summary';
    let need = b.h;
    if (b.keep) for (let k = 1; k <= b.keep && i + k < blocks.length; k++) need += blocks[i + k].h;
    if (y + need > limit) {
      const tbl = table;
      if (tbl === 'summary-pending') table = null;
      newPage();
      table = tbl;
      if ((b.t === 'item' || b.t === 'sub') && curCat) { page.items.push({ t: 'cat', y, g: curCat, cont: true }); y += 17; }
      if (b.t === 'scol') continue; // fresh page already has column header
    }
    if (b.t === 'cat') curCat = b.g;
    if (b.t === 'gap' && page.items.length && y === (pages.length === 1 ? firstHeaderHeight(r) : 30) + 18) continue;
    page.items.push({ ...b, y });
    y += b.h;
  }
  return pages;
}

// Render primitives through a backend: { text(x,y,s,o), rect(x,y,w,h,o), line(x1,y1,x2,y2,o) }
function drawPage(be, r, page, pi, total) {
  const T = (x, y, s, o = {}) => be.text(x, y, o.w ? fitText(s, o.size || 8.5, o.bold, o.w) : s, o);
  for (const it of page.items) {
    const y = it.y;
    switch (it.t) {
      case 'hdr': {
        if (pi === 0) {
          T(0, 16, r.business, { size: 15, bold: true, w: CW });
          T(0, 34, `Year-End Physical Inventory Valuation — ${r.year}`, { size: 11.5, bold: true, w: CW });
          const comp = r.isFinal ? `Completed: ${fmtDate(r.completedAt)}` : `Not finalized — figures as of ${fmtDateTime(r.generatedAt)}`;
          const cd = r.countDate ? `Count date: ${fmtDate(r.countDate + 'T12:00:00')}  ·  ` : '';
          T(0, 50, `${cd}${comp}  ·  Status: ${statusLabel(r)}`, { size: 9, color: MUTED, w: CW });
          T(0, 63, `Scope: ${r.scope}  ·  Valuation basis: wholesale unit cost × counted quantity (retail prices not used)`, { size: 8.5, color: MUTED, w: CW });
          T(0, 80, `Products on hand: ${r.sum.onHand.toLocaleString('en-US')}  ·  Units: ${qtyS(r.sum.units)}  ·  Total inventory value: ${moneyS(r.sum.totalValue)}`, { size: 10.5, bold: true, w: CW });
          if (r.incomplete || !r.isFinal) {
            be.rect(0, 88, CW, 22, { stroke: RED, lw: 1 });
            const parts = [];
            if (!r.isFinal) parts.push('DRAFT – inventory not finalized');
            if (r.sum.missingCost) parts.push(`${r.sum.missingCost} product(s) missing wholesale cost (excluded from totals)`);
            if (r.sum.uncounted) parts.push(`${r.sum.uncounted} product(s) not counted`);
            T(6, 102.5, (r.incomplete ? 'INCOMPLETE: ' : '') + parts.join(' · '), { size: 8.5, bold: true, color: RED, w: CW - 12 });
          }
        } else {
          T(0, 12, `${r.business} — Inventory ${r.year}`, { size: 9, bold: true, w: 380 });
          T(380, 12, statusLabel(r), { size: 8.5, bold: true, align: 'right', w: 160, color: r.incomplete ? RED : DARK });
          be.line(0, 18, CW, 18, { lw: 0.6, color: '#9ca3af' });
        }
        // footer
        be.line(0, CH - 13, CW, CH - 13, { lw: 0.4, color: '#9ca3af' });
        T(0, CH - 3, `Generated ${fmtDateTime(r.generatedAt)}`, { size: 7.5, color: MUTED });
        T(0, CH - 3, `Page ${pi + 1} of ${total}`, { size: 8, bold: true, align: 'center', w: CW });
        T(340, CH - 3, `${r.year} · ${statusLabel(r)}`, { size: 7.5, align: 'right', w: 200, color: MUTED });
        break;
      }
      case 'col':
        be.rect(0, y, CW, 16, { fill: GRAY });
        for (const c of COLS) T(c.x + (c.align ? 0 : 3), y + 11.5, c.label, { size: 8.5, bold: true, align: c.align || 'left', w: c.w - (c.align ? 3 : 0) });
        be.line(0, y + 16, CW, y + 16, { lw: 0.8 });
        break;
      case 'cat':
        be.rect(0, y + 2, CW, 14, { fill: '#f3f4f6' });
        T(3, y + 12.5, `${it.g.category}${it.cont ? ' (continued)' : ''}`, { size: 9.5, bold: true, w: CW - 6 });
        break;
      case 'item': {
        const l = it.it, by = y + 9.5;
        T(3, by, l.name + (l.needsId ? ' (needs ID)' : ''), { size: 8.5, w: COLS[0].w - 3 });
        T(COLS[1].x, by, l.barcode || l.sku || '', { size: 8, w: COLS[1].w });
        if (l.qty === null) {
          T(COLS[2].x - 14, by, 'NOT COUNTED', { size: 7, bold: true, color: RED, align: 'right', w: COLS[2].w + 14 - 3 });
        } else T(COLS[2].x, by, qtyS(l.qty), { size: 8.5, align: 'right', w: COLS[2].w - 3 });
        if (l.unitCost === null) T(COLS[3].x, by, l.qty === 0 ? '' : 'MISSING', { size: 7.5, bold: true, color: RED, align: 'right', w: COLS[3].w - 3 });
        else T(COLS[3].x, by, unitS(l.unitCost), { size: 8.5, align: 'right', w: COLS[3].w - 3 });
        T(COLS[4].x, by, l.value === null ? (l.qty === 0 ? '$0.00' : '—') : moneyS(l.value), { size: 8.5, align: 'right', w: COLS[4].w - 3 });
        be.line(0, y + 12.6, CW, y + 12.6, { lw: 0.25, color: '#d1d5db' });
        break;
      }
      case 'sub': {
        be.line(COLS[4].x, y + 2, CW, y + 2, { lw: 0.7 });
        let note = `${it.g.onHand} on hand`;
        if (it.g.missingCost) note += ` · ${it.g.missingCost} missing cost`;
        if (it.g.uncounted) note += ` · ${it.g.uncounted} not counted`;
        T(3, y + 13, `Subtotal — ${it.g.category}`, { size: 9, bold: true, w: 260 });
        T(262, y + 13, note, { size: 7.5, color: it.g.missingCost || it.g.uncounted ? RED : MUTED, align: 'right', w: 196 });
        T(COLS[4].x, y + 13, moneyS(it.g.subtotal), { size: 9, bold: true, align: 'right', w: COLS[4].w - 3 });
        break;
      }
      case 'empty':
        T(3, y + 18, 'No products match the selected options.', { size: 9, color: MUTED });
        break;
      case 'grand':
        be.line(0, y + 4, CW, y + 4, { lw: 1 });
        be.line(0, y + 6, CW, y + 6, { lw: 1 });
        T(3, y + 19, `GRAND TOTAL — ${r.scope}`, { size: 11, bold: true, w: 380 });
        T(380, y + 19, moneyS(r.sum.totalValue), { size: 11, bold: true, align: 'right', w: 157 });
        break;
      case 'shead':
        T(0, y + 22, 'Category Summary', { size: 12, bold: true });
        break;
      case 'scol':
        be.rect(0, y, CW, 16, { fill: GRAY });
        for (const c of SCOLS) T(c.x + (c.align ? 0 : 3), y + 11.5, c.label, { size: 8.5, bold: true, align: c.align || 'left', w: c.w - (c.align ? 3 : 0) });
        be.line(0, y + 16, CW, y + 16, { lw: 0.8 });
        break;
      case 'srow': {
        const c = it.c, by = y + 9.5;
        T(3, by, c.category, { size: 8.5, w: SCOLS[0].w - 3 });
        T(SCOLS[1].x, by, `${c.onHand}`, { size: 8.5, align: 'right', w: SCOLS[1].w - 3 });
        T(SCOLS[2].x, by, qtyS(c.units), { size: 8.5, align: 'right', w: SCOLS[2].w - 3 });
        T(SCOLS[3].x, by, c.missingCost ? String(c.missingCost) : '0', { size: 8.5, align: 'right', w: SCOLS[3].w - 3, color: c.missingCost ? RED : DARK, bold: !!c.missingCost });
        T(SCOLS[4].x, by, moneyS(c.value), { size: 8.5, align: 'right', w: SCOLS[4].w - 3 });
        be.line(0, y + 12.6, CW, y + 12.6, { lw: 0.25, color: '#d1d5db' });
        break;
      }
      case 'stotal':
        be.line(0, y + 3, CW, y + 3, { lw: 1 });
        T(3, y + 16, 'Total inventory value', { size: 10, bold: true });
        T(SCOLS[1].x, y + 16, `${r.sum.onHand}`, { size: 9, bold: true, align: 'right', w: SCOLS[1].w - 3 });
        T(SCOLS[2].x, y + 16, qtyS(r.sum.units), { size: 9, bold: true, align: 'right', w: SCOLS[2].w - 3 });
        T(SCOLS[3].x, y + 16, String(r.sum.missingCost), { size: 9, bold: true, align: 'right', w: SCOLS[3].w - 3, color: r.sum.missingCost ? RED : DARK });
        T(SCOLS[4].x, y + 16, moneyS(r.sum.totalValue), { size: 10, bold: true, align: 'right', w: SCOLS[4].w - 3 });
        break;
      case 'notes': {
        const lines = [
          'Notes: Inventory value = physically counted quantity × wholesale unit cost, rounded to the cent per product line.',
          'Unit cost from a case price = case price ÷ units per case. Retail selling prices are never used for valuation.',
          r.sum.missingCost ? `${r.sum.missingCost} product(s) on hand have no wholesale cost; they are marked MISSING and excluded from all totals.` : 'All products on hand have a wholesale cost.',
          r.sum.uncounted ? `${r.sum.uncounted} product(s) in scope were not counted and are marked NOT COUNTED.` : 'All products in scope were counted (zero-quantity items are omitted unless selected).',
        ];
        lines.forEach((s, k) => T(0, y + 14 + k * 12, s, { size: 7.8, color: MUTED, w: CW }));
        break;
      }
      case 'sign':
        T(0, y + 30, 'Counted by: ______________________________', { size: 9 });
        T(300, y + 30, 'Date: ________________', { size: 9 });
        T(0, y + 56, 'Reviewed by: _____________________________', { size: 9 });
        T(300, y + 56, 'Date: ________________', { size: 9 });
        break;
    }
  }
}

// ---------- HTML backend ----------
export function renderHTML(r) {
  const pages = layout(r);
  return pages.map((pg, pi) => {
    const parts = [];
    const be = {
      text(x, y, s, o = {}) {
        const size = o.size || 8.5;
        const w = o.w || 0;
        const style = `left:${x}pt;top:${(y - size * 0.93).toFixed(2)}pt;font-size:${size}pt;line-height:${(size * 1.2).toFixed(2)}pt;${w ? `width:${w}pt;` : ''}${o.bold ? 'font-weight:700;' : ''}${o.color ? `color:${o.color};` : ''}text-align:${o.align || 'left'}`;
        parts.push(`<div class="rt" style="${style}">${esc(s)}</div>`);
      },
      rect(x, y, w, h, o = {}) {
        parts.push(`<div class="rr" style="left:${x}pt;top:${y}pt;width:${w}pt;height:${h}pt;${o.fill ? `background:${o.fill};` : ''}${o.stroke ? `border:${o.lw || 0.5}pt solid ${o.stroke};box-sizing:border-box;` : ''}"></div>`);
      },
      line(x1, y1, x2, y2, o = {}) {
        const lw = o.lw || 0.5;
        parts.push(`<div class="rr" style="left:${x1}pt;top:${(y1 - lw / 2).toFixed(2)}pt;width:${x2 - x1}pt;height:${lw}pt;background:${o.color || '#000'}"></div>`);
      },
    };
    drawPage(be, r, pg, pi, pages.length);
    return `<div class="rpt-page"><div class="rpt-inner">${parts.join('')}</div></div>`;
  }).join('');
}

// ---------- PDF backend ----------
export async function renderPDF(r, { compress = true } = {}) {
  const pages = layout(r);
  const doc = new PDFDoc({ title: `${r.business} — Inventory ${r.year}` });
  const M = 36;
  pages.forEach((pg, pi) => {
    const p = doc.addPage();
    const be = {
      text: (x, y, s, o) => doc.text(p, M + x, M + y, s, o),
      rect: (x, y, w, h, o) => doc.rect(p, M + x, M + y, w, h, o),
      line: (x1, y1, x2, y2, o) => doc.line(p, M + x1, M + y1, M + x2, M + y2, o),
    };
    drawPage(be, r, pg, pi, pages.length);
  });
  return { bytes: await doc.build({ compress }), pageCount: pages.length };
}

// ---------- XLSX ----------
export function renderXLSX(r) {
  const T = (v, s = ST.DEFAULT) => ({ v, s });
  const rows = [];
  rows.push([T(r.business, ST.TITLE)]);
  rows.push([T(`Year-End Physical Inventory Valuation — ${r.year}`, ST.BOLD)]);
  rows.push([T(`Status: ${statusLabel(r)}${r.isFinal ? ` · Completed ${fmtDate(r.completedAt)}` : ` · As of ${fmtDateTime(r.generatedAt)}`}${r.countDate ? ` · Count date ${fmtDate(r.countDate + 'T12:00:00')}` : ''} · Scope: ${r.scope}`)]);
  const warn = [];
  if (r.sum.missingCost) warn.push(`${r.sum.missingCost} product(s) missing wholesale cost (excluded from totals)`);
  if (r.sum.uncounted) warn.push(`${r.sum.uncounted} product(s) not counted`);
  rows.push([warn.length ? T('INCOMPLETE: ' + warn.join(' · '), ST.RED) : T('Valuation: counted quantity × wholesale unit cost. Retail prices are not used.')]);
  const head = ['Category', 'Product', 'Barcode', 'SKU', 'Quantity', 'Wholesale Unit Cost', 'Inventory Value', 'Notes'];
  rows.push(head.map((h) => T(h, ST.HEADER)));
  for (const g of r.groups) {
    for (const l of g.items) {
      const notes = [];
      if (l.qty === null) notes.push('NOT COUNTED');
      if (l.unitCost === null && l.qty !== 0) notes.push('MISSING COST');
      if (l.needsId) notes.push('Needs identification');
      rows.push([
        T(g.category), T(l.name), T(l.barcode || '', ST.TEXT), T(l.sku || '', ST.TEXT),
        l.qty === null ? T('') : T(l.qty, ST.QTY),
        l.unitCost === null ? T('') : T(Math.round(l.unitCost * 10000) / 10000, ST.MONEY4),
        l.value === null ? (l.qty === 0 ? T(0, ST.MONEY) : T('')) : T(l.value, ST.MONEY),
        notes.length ? T(notes.join('; '), ST.RED) : T(''),
      ]);
    }
    rows.push([T(''), T(`Subtotal — ${g.category}`, ST.BOLD), T(''), T(''), T(g.units, ST.BOLD_QTY), T(''), T(g.subtotal, ST.BOLD_MONEY),
      g.missingCost || g.uncounted ? T([g.missingCost ? `${g.missingCost} missing cost` : '', g.uncounted ? `${g.uncounted} not counted` : ''].filter(Boolean).join('; '), ST.RED) : T('')]);
    rows.push([]);
  }
  rows.push([T('GRAND TOTAL', ST.BOLD), T(r.scope, ST.BOLD), T(''), T(''), T(r.sum.units, ST.BOLD_QTY), T(''), T(r.sum.totalValue, ST.BOLD_MONEY)]);

  const srows = [[T(`${r.business} — Category Summary ${r.year}`, ST.TITLE)], [],
    ['Category', 'Products on Hand', 'Units', 'Products Missing Cost', 'Not Counted', 'Inventory Value'].map((h) => T(h, ST.HEADER))];
  for (const c of r.catSummary) srows.push([T(c.category), T(c.onHand, ST.QTY), T(c.units, ST.QTY), T(c.missingCost, ST.QTY), T(c.products - c.counted, ST.QTY), T(c.value, ST.MONEY)]);
  srows.push([T('TOTAL', ST.BOLD), T(r.sum.onHand, ST.BOLD_QTY), T(r.sum.units, ST.BOLD_QTY), T(r.sum.missingCost, ST.BOLD_QTY), T(r.sum.uncounted, ST.BOLD_QTY), T(r.sum.totalValue, ST.BOLD_MONEY)]);

  const erows = [[T('Exceptions — items to resolve before the report is complete', ST.TITLE)], [],
    ['Issue', 'Product', 'Barcode', 'Category', 'Quantity'].map((h) => T(h, ST.HEADER))];
  for (const g of r.groups) for (const l of g.items) {
    if (l.unitCost === null && l.qty !== null && l.qty > 0) erows.push([T('Missing wholesale cost', ST.RED), T(l.name), T(l.barcode, ST.TEXT), T(g.category), T(l.qty, ST.QTY)]);
    if (l.qty === null) erows.push([T('Not counted', ST.RED), T(l.name), T(l.barcode, ST.TEXT), T(g.category), T('')]);
  }
  if (erows.length === 3) erows.push([T('None — report is complete.')]);

  return writeXlsx([
    { name: 'Inventory', rows, colWidths: [20, 42, 16, 12, 10, 14, 15, 26], freezeRow: 5, printTitleRow: 5 },
    { name: 'Category Summary', rows: srows, colWidths: [30, 16, 12, 20, 13, 16], printTitleRow: 3 },
    { name: 'Exceptions', rows: erows, colWidths: [24, 42, 16, 22, 10], printTitleRow: 3 },
  ]);
}

export function reportFileBase(r) {
  return `LaPerlaJarocha-Inventory-${r.year}${r.partial ? '-partial' : ''}${r.isFinal ? '' : '-DRAFT'}`;
}
export { round2 };
