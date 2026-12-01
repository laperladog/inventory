// Clover catalog import (.xlsx / .csv). Never touches physical counts; never contacts Clover.
import { readXlsx } from './xlsx.js';
import { parseCSV } from './csv.js';
import { fold, parseMoney } from './util.js';
import { S, newProduct, codeKey, saveProducts, effCost } from './model.js';
import { checksumOK } from './barcode.js';

export const FIELDS = [
  { key: 'name', label: 'Product name', syn: ['name', 'item name', 'product name', 'item', 'product', 'description', 'item description'] },
  { key: 'barcode', label: 'Barcode / UPC', syn: ['product code', 'upc', 'barcode', 'bar code', 'ean', 'gtin', 'upc code', 'upc/ean', 'product code (upc)'] },
  { key: 'sku', label: 'SKU', syn: ['sku', 'item sku', 'sku number'] },
  { key: 'category', label: 'Category', syn: ['categories', 'category', 'department', 'category name'] },
  { key: 'price', label: 'Retail price', syn: ['price', 'retail price', 'sale price', 'selling price', 'retail'] },
  { key: 'cost', label: 'Wholesale unit cost', syn: ['cost', 'wholesale cost', 'unit cost', 'item cost', 'cost price', 'wholesale', 'cost per unit'] },
  { key: 'caseCost', label: 'Case cost', syn: ['case cost', 'case price', 'cost per case', 'case wholesale cost'] },
  { key: 'unitsPerCase', label: 'Units per case', syn: ['units per case', 'case size', 'pack size', 'case qty', 'units/case', 'qty per case'] },
  { key: 'cloverId', label: 'Clover ID', syn: ['clover id', 'item id', 'id'] },
];

export async function parseFile(file) {
  const name = file.name.toLowerCase();
  const buf = new Uint8Array(await file.arrayBuffer());
  let rows, sheetName = '';
  if (name.endsWith('.csv') || name.endsWith('.txt') || (buf[0] !== 0x50 && !name.endsWith('.xlsx'))) {
    rows = parseCSV(new TextDecoder().decode(buf));
    sheetName = 'CSV';
  } else if (name.endsWith('.xls') && buf[0] === 0xd0) {
    throw new Error('Old .xls format is not supported. In Excel/Numbers choose "Save as .xlsx" or CSV, or re-export from Clover.');
  } else {
    const sheets = await readXlsx(buf);
    let best = null, bestScore = -1;
    for (const sh of sheets) {
      const { score } = findHeader(sh.rows);
      const bonus = /^items?$/i.test(sh.name.trim()) ? 5 : 0;
      if (score + bonus > bestScore) { bestScore = score + bonus; best = sh; }
    }
    if (!best) throw new Error('No worksheets found in this file.');
    rows = best.rows; sheetName = best.name;
  }
  const { index } = findHeader(rows);
  const headers = (rows[index] || []).map((h) => String(h).trim());
  const data = rows.slice(index + 1).filter((r) => r.some((v) => String(v).trim() !== ''));
  return { headers, rows: data, sheetName, mapping: guessMapping(headers) };
}

function findHeader(rows) {
  let best = { index: 0, score: 0 };
  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const m = guessMapping((rows[i] || []).map(String));
    const score = Object.values(m).filter((v) => v >= 0).length;
    if (score > best.score) best = { index: i, score };
  }
  return best;
}

export function guessMapping(headers) {
  const norm = headers.map((h) => fold(h).replace(/[_*]/g, ' ').replace(/\s+/g, ' ').trim());
  const map = {};
  const used = new Set();
  for (const f of FIELDS) {
    let idx = -1;
    for (const syn of f.syn) {
      idx = norm.findIndex((h, i) => !used.has(i) && h === syn);
      if (idx >= 0) break;
    }
    map[f.key] = idx;
    if (idx >= 0) used.add(idx);
  }
  return map;
}

const cell = (row, idx) => (idx >= 0 && idx < row.length ? String(row[idx] ?? '').trim() : '');

function splitCodes(s) {
  return String(s || '').split(/[,;|\s]+/).map((x) => x.trim()).filter((x) => x && x !== '0').map(restoreZero);
}
// Excel may store barcodes as numbers and drop the leading zero (e.g. 11-digit UPC-A). Restore it when the checksum confirms.
function restoreZero(c) {
  if (/^\d{7}$|^\d{11}$/.test(c)) {
    const padded = '0' + c;
    if (checksumOK(padded.split('').map(Number))) return padded;
  }
  return c;
}

/**
 * Build an import plan without saving. opts.costMode: 'fill' (only fill missing costs, default) | 'replace' | 'ignore'
 */
export function planImport(rows, mapping, opts = {}) {
  const costMode = opts.costMode || 'fill';
  const byClover = new Map(), byCode = new Map(), bySku = new Map(), byName = new Map();
  for (const p of S.products) {
    if (p.cloverId) byClover.set(p.cloverId, p);
    for (const b of p.barcodes || []) byCode.set(codeKey(b), p);
    if (p.sku) bySku.set(fold(p.sku), p);
    byName.set(fold(p.name), p);
  }
  const adds = [], updates = new Map(), skipped = [];
  let dupInFile = 0, unchanged = 0;
  const touched = new Set();
  rows.forEach((row, ri) => {
    const name = cell(row, mapping.name);
    const codes = splitCodes(cell(row, mapping.barcode));
    const sku = cell(row, mapping.sku);
    const cloverId = cell(row, mapping.cloverId);
    let category = cell(row, mapping.category).split(/,(?![^()]*\))/)[0].trim();
    const price = parseMoney(cell(row, mapping.price));
    let cost = parseMoney(cell(row, mapping.cost));
    if (cost !== null && cost <= 0) cost = null; // Clover uses 0 for "no cost entered" -> treat as missing
    let caseCost = parseMoney(cell(row, mapping.caseCost));
    if (caseCost !== null && caseCost <= 0) caseCost = null;
    let upc = parseMoney(cell(row, mapping.unitsPerCase));
    if (upc !== null && upc <= 0) upc = null;
    if (!name && !codes.length && !sku) { skipped.push({ row: ri + 2, reason: 'Empty row' }); return; }
    let p = (cloverId && byClover.get(cloverId)) || null;
    if (!p) for (const c of codes) { p = byCode.get(codeKey(c)); if (p) break; }
    if (!p && sku) p = bySku.get(fold(sku)) || null;
    if (!p && !codes.length && !sku && !cloverId && name) p = byName.get(fold(name)) || null;
    const isNew = !p;
    if (p && touched.has(p.id)) dupInFile++;
    if (!p) {
      p = newProduct({ name: name || (codes[0] ? `Item ${codes[0]}` : sku), source: 'clover' });
      adds.push(p);
    } else if (!isNew && !adds.includes(p)) {
      if (!updates.has(p.id)) updates.set(p.id, { before: JSON.stringify(p), p: structuredClone(p) });
      p = updates.get(p.id).p;
    }
    touched.add(p.id);
    if (name) p.name = name;
    if (category) p.category = category;
    else if (!p.category) p.category = 'Uncategorized';
    if (sku) p.sku = sku;
    if (cloverId && !p.cloverId) p.cloverId = cloverId;
    if (price !== null) p.retailPrice = price;
    const allCodes = new Set((p.barcodes || []).map(codeKey));
    for (const c of codes) if (!allCodes.has(codeKey(c))) { p.barcodes = [...(p.barcodes || []), c]; allCodes.add(codeKey(c)); }
    if (upc !== null) p.unitsPerCase = upc;
    const hasCost = effCost(p) !== null;
    const apply = costMode === 'replace' || (costMode === 'fill' && (!hasCost || isNew));
    if (apply) {
      if (cost !== null) { p.unitCost = cost; p.costMode = 'unit'; }
      else if (caseCost !== null && p.unitsPerCase > 0) { p.caseCost = caseCost; p.costMode = 'case'; }
    }
    if (p.needsId && name) p.needsId = false;
    // keep index current for duplicates later in the same file
    if (p.cloverId) byClover.set(p.cloverId, p);
    for (const b of p.barcodes) byCode.set(codeKey(b), p);
    if (p.sku) bySku.set(fold(p.sku), p);
  });
  const upd = [];
  for (const { before, p } of updates.values()) {
    if (JSON.stringify(p) === before) unchanged++; else upd.push(p);
  }
  const missingCost = [...adds, ...upd].filter((p) => effCost(p) === null).length;
  return { adds, updates: upd, unchanged, skipped, dupInFile, missingCost };
}

export async function applyImport(plan) {
  const list = [...plan.adds, ...plan.updates];
  await saveProducts(list);
  return list.length;
}
