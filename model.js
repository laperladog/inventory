// Data model & operations (no DOM). All data persisted in IndexedDB.
import * as db from './db.js';
import { uid, round2, fold } from './util.js';
import { expandUPCE } from './barcode.js';

export const DEFAULTS = {
  businessName: 'La Perla Jarocha Restaurant & Store',
  sound: true,
  rescanDelay: 1.0,          // seconds a barcode must leave the camera view before it can count again
  onlineLookup: true,
  scanMode: 'unit',          // 'unit' | 'case' | 'ask'
  lastBackupAt: null,
  activeInvId: null,
  audioPlayback: false,      // play beeps even when the iPhone silent switch is on
};

export const S = {
  products: [], byId: new Map(), codeIndex: new Map(), skuIndex: new Map(),
  inventories: [], inv: null, counts: new Map(), undo: [], settings: { ...DEFAULTS },
};

const round3 = (x) => Math.round(x * 1000) / 1000;

export function codeKey(c) {
  let k = String(c ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d+$/.test(k)) k = k.replace(/^0+/, '') || '0';
  return k;
}

export function reindex() {
  S.byId = new Map(); S.codeIndex = new Map(); S.skuIndex = new Map();
  for (const p of S.products) {
    S.byId.set(p.id, p);
    for (const b of p.barcodes || []) if (b) S.codeIndex.set(codeKey(b), p.id);
    if (p.sku) S.skuIndex.set(fold(p.sku), p.id);
  }
}

export async function load() {
  await db.openDB();
  const [products, inventories, settingsRows] = await Promise.all([db.getAll('products'), db.getAll('inventories'), db.getAll('settings')]);
  S.products = products;
  S.inventories = inventories.sort((a, b) => b.year - a.year || b.createdAt - a.createdAt);
  S.settings = { ...DEFAULTS };
  for (const r of settingsRows) S.settings[r.k] = r.v;
  reindex();
  S.inv = S.inventories.find((i) => i.id === S.settings.activeInvId) || S.inventories.find((i) => i.status === 'open') || S.inventories[0] || null;
  await loadInvData();
}

async function loadInvData() {
  S.counts = new Map(); S.undo = [];
  if (!S.inv) return;
  const rows = await db.getAllByIndex('counts', 'inv', S.inv.id);
  for (const r of rows) S.counts.set(r.pid, r.qty);
  const logs = await db.getAllByIndex('log', 'inv', S.inv.id);
  S.undo = logs.slice(-300);
  if (logs.length > 600) {
    const old = logs.slice(0, logs.length - 300);
    db.tx('log', 'readwrite', (s) => { for (const e of old) s.log.delete(e.seq); }).catch(() => {});
  }
}

export async function setSetting(k, v) { S.settings[k] = v; await db.put('settings', { k, v }); }

// ---------- Products ----------
export function newProduct(f = {}) {
  const now = Date.now();
  return {
    id: uid(), name: '', category: 'Uncategorized', sku: '', barcodes: [], retailPrice: null,
    unitCost: null, caseCost: null, unitsPerCase: null, costMode: 'unit', needsId: false,
    source: 'manual', cloverId: '', createdAt: now, updatedAt: now, ...f,
  };
}

export function effCost(p) {
  if (!p) return null;
  if (p.costMode === 'case') {
    const cc = num(p.caseCost), u = num(p.unitsPerCase);
    return cc !== null && u > 0 ? cc / u : null;
  }
  return num(p.unitCost);
}
function num(v) { if (v === null || v === undefined || v === '') return null; const n = Number(v); return isFinite(n) ? n : null; }

export function findByCode(raw) {
  const code = String(raw ?? '').trim();
  if (!code) return null;
  const variants = [code];
  if (/^[01]\d{7}$/.test(code)) variants.push(expandUPCE(code));
  for (const v of variants) {
    const id = S.codeIndex.get(codeKey(v));
    if (id && S.byId.has(id)) return S.byId.get(id);
  }
  const sid = S.skuIndex.get(fold(code));
  return sid ? S.byId.get(sid) : null;
}

export function barcodeOwner(code, exceptId) {
  const id = S.codeIndex.get(codeKey(code));
  return id && id !== exceptId ? S.byId.get(id) : null;
}

export async function saveProduct(p) {
  p.updatedAt = Date.now();
  p.barcodes = Array.from(new Set((p.barcodes || []).map((b) => String(b).trim()).filter(Boolean)));
  if (!S.byId.has(p.id)) S.products.push(p);
  else S.products[S.products.findIndex((x) => x.id === p.id)] = p;
  reindex();
  await db.put('products', p);
  return p;
}

export async function saveProducts(list) {
  for (const p of list) {
    if (!S.byId.has(p.id)) { S.products.push(p); S.byId.set(p.id, p); }
    else S.products[S.products.findIndex((x) => x.id === p.id)] = p;
  }
  reindex();
  await db.putMany('products', list);
}

export async function deleteProduct(id) {
  S.products = S.products.filter((p) => p.id !== id);
  S.counts.delete(id);
  reindex();
  const invId = S.inv?.id;
  await db.tx(['products', 'counts'], 'readwrite', (s) => {
    s.products.delete(id);
    if (invId) s.counts.delete(`${invId}|${id}`);
  });
}

export function categories() {
  const set = new Set(S.products.map((p) => p.category || 'Uncategorized'));
  return Array.from(set).sort(catSort);
}
export function catSort(a, b) {
  if (a === 'Uncategorized') return 1;
  if (b === 'Uncategorized') return -1;
  return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

export async function createPlaceholder(code) {
  const p = newProduct({ name: `Unidentified item ${code}`, barcodes: [code], needsId: true, source: 'scan' });
  await saveProduct(p);
  return p;
}

// ---------- Counting ----------
export const getQty = (pid) => (S.counts.has(pid) ? S.counts.get(pid) : null);
export const canCount = () => !!S.inv && S.inv.status === 'open';

export async function applyCount(pid, op, meta = {}) {
  if (!canCount()) throw new Error('NO_OPEN_INVENTORY');
  const prev = getQty(pid);
  let next;
  if (op.type === 'add') next = Math.max(0, round3((prev ?? 0) + Number(op.n)));
  else if (op.type === 'set') next = Math.max(0, round3(Number(op.n)));
  else next = null;
  if (next === null) S.counts.delete(pid); else S.counts.set(pid, next);
  const invId = S.inv.id;
  const entry = { inv: invId, pid, prev, next, ts: Date.now(), created: !!meta.created };
  S.undo.push(entry);
  if (S.undo.length > 300) S.undo.shift();
  await db.tx(['counts', 'log'], 'readwrite', (s) => {
    const key = `${invId}|${pid}`;
    if (next === null) s.counts.delete(key);
    else s.counts.put({ key, inv: invId, pid, qty: next, updatedAt: entry.ts });
    const r = s.log.add(entry);
    r.onsuccess = () => { entry.seq = r.result; };
  });
  return { prev, next };
}

export async function undo() {
  const e = S.undo.pop();
  if (!e) return null;
  const p = S.byId.get(e.pid);
  if (e.prev === null) S.counts.delete(e.pid); else S.counts.set(e.pid, e.prev);
  let removedPlaceholder = false;
  await db.tx(['counts', 'log'], 'readwrite', (s) => {
    const key = `${e.inv}|${e.pid}`;
    if (e.prev === null) s.counts.delete(key);
    else s.counts.put({ key, inv: e.inv, pid: e.pid, qty: e.prev, updatedAt: Date.now() });
    if (e.seq !== undefined) s.log.delete(e.seq);
  });
  if (e.created && p && p.needsId && e.prev === null) { await deleteProduct(p.id); removedPlaceholder = true; }
  return { entry: e, product: p, removedPlaceholder };
}

/** Merge a (placeholder) product into another: moves barcodes and adds counted quantity. */
export async function mergeInto(srcId, tgtId) {
  const src = S.byId.get(srcId), tgt = S.byId.get(tgtId);
  if (!src || !tgt || src === tgt) return;
  tgt.barcodes = [...(tgt.barcodes || []), ...(src.barcodes || [])];
  const sq = getQty(srcId);
  await deleteProduct(srcId);
  await saveProduct(tgt);
  if (sq !== null && canCount()) await applyCount(tgtId, { type: 'add', n: sq });
}

// ---------- Inventories ----------
export function suggestedYear() {
  const d = new Date();
  return d.getMonth() <= 2 ? d.getFullYear() - 1 : d.getFullYear(); // Jan–Mar counts usually belong to prior year-end
}

export async function createInventory(year) {
  const inv = { id: uid(), year: Number(year), status: 'open', createdAt: Date.now(), finalizedAt: null, countDate: null, lines: null, summary: null };
  S.inventories.unshift(inv);
  S.inventories.sort((a, b) => b.year - a.year || b.createdAt - a.createdAt);
  await db.put('inventories', inv);
  await setActive(inv);
  return inv;
}

export async function setActive(inv) {
  S.inv = inv;
  await setSetting('activeInvId', inv ? inv.id : null);
  await loadInvData();
}

export function lineFor(p, qty) {
  const cost = effCost(p);
  return {
    pid: p.id, name: p.name || '(no name)', category: p.category || 'Uncategorized',
    barcode: (p.barcodes && p.barcodes[0]) || '', barcodes: (p.barcodes || []).slice(), sku: p.sku || '',
    qty, unitCost: cost, value: qty !== null && cost !== null ? round2(qty * cost) : null,
    needsId: !!p.needsId, unitsPerCase: p.unitsPerCase || null,
  };
}

export function liveLines(counts = S.counts) {
  return S.products.map((p) => lineFor(p, counts.has(p.id) ? counts.get(p.id) : null));
}

export async function linesFor(inv) {
  if (!inv) return [];
  if (inv.status === 'final' && inv.lines) return inv.lines;
  if (S.inv && inv.id === S.inv.id) return liveLines();
  const rows = await db.getAllByIndex('counts', 'inv', inv.id);
  return liveLines(new Map(rows.map((r) => [r.pid, r.qty])));
}

export function summarize(lines) {
  const s = { products: lines.length, counted: 0, uncounted: 0, onHand: 0, units: 0, missingCost: 0, missingCostAll: 0, needsId: 0, totalValue: 0, byCat: {} };
  for (const l of lines) {
    const c = s.byCat[l.category] || (s.byCat[l.category] = { category: l.category, products: 0, counted: 0, onHand: 0, units: 0, value: 0, missingCost: 0 });
    c.products++;
    if (l.needsId) s.needsId++;
    if (l.unitCost === null) s.missingCostAll++;
    if (l.qty === null) { s.uncounted++; continue; }
    s.counted++; c.counted++;
    if (l.qty > 0) {
      s.onHand++; c.onHand++; s.units += l.qty; c.units += l.qty;
      if (l.unitCost === null) { s.missingCost++; c.missingCost++; }
    }
    if (l.value !== null) { s.totalValue += l.value; c.value += l.value; }
  }
  s.totalValue = round2(s.totalValue);
  s.units = round3(s.units);
  for (const k in s.byCat) { s.byCat[k].value = round2(s.byCat[k].value); s.byCat[k].units = round3(s.byCat[k].units); }
  return s;
}

export async function finalize({ markUncountedZero = false, countDate = null } = {}) {
  const inv = S.inv;
  if (!inv || inv.status !== 'open') throw new Error('No open inventory');
  if (markUncountedZero) {
    const rows = [];
    for (const p of S.products) if (!S.counts.has(p.id)) { S.counts.set(p.id, 0); rows.push({ key: `${inv.id}|${p.id}`, inv: inv.id, pid: p.id, qty: 0, updatedAt: Date.now() }); }
    if (rows.length) await db.putMany('counts', rows);
  }
  const lines = liveLines();
  inv.lines = lines;
  inv.summary = summarize(lines);
  inv.status = 'final';
  inv.finalizedAt = Date.now();
  inv.countDate = countDate || null;
  await db.put('inventories', inv);
  S.undo = [];
  return inv;
}

export async function reopen(inv) {
  inv.status = 'open'; inv.lines = null; inv.summary = null; inv.finalizedAt = null;
  await db.put('inventories', inv);
  await setActive(inv);
}

export async function deleteInventory(inv) {
  const counts = await db.getAllByIndex('counts', 'inv', inv.id);
  const logs = await db.getAllByIndex('log', 'inv', inv.id);
  await db.tx(['inventories', 'counts', 'log'], 'readwrite', (s) => {
    s.inventories.delete(inv.id);
    for (const c of counts) s.counts.delete(c.key);
    for (const l of logs) s.log.delete(l.seq);
  });
  S.inventories = S.inventories.filter((i) => i.id !== inv.id);
  if (S.inv && S.inv.id === inv.id) await setActive(S.inventories.find((i) => i.status === 'open') || S.inventories[0] || null);
}

// ---------- Backup ----------
export async function exportBackup() {
  const data = {};
  for (const s of ['products', 'inventories', 'counts', 'settings']) data[s] = await db.getAll(s);
  return { app: 'LaPerlaJarochaInventory', format: 1, exportedAt: new Date().toISOString(), data };
}

export function validateBackup(obj) {
  if (!obj || obj.app !== 'LaPerlaJarochaInventory' || !obj.data) throw new Error('This file is not a La Perla Jarocha inventory backup.');
  for (const s of ['products', 'inventories', 'counts']) if (!Array.isArray(obj.data[s])) throw new Error(`Backup is missing "${s}".`);
  return { products: obj.data.products.length, inventories: obj.data.inventories.length, counts: obj.data.counts.length, exportedAt: obj.exportedAt };
}

export async function restoreBackup(obj) {
  validateBackup(obj);
  const stores = ['products', 'inventories', 'counts', 'log', 'settings'];
  await db.tx(stores, 'readwrite', (s) => {
    for (const st of stores) s[st].clear();
    for (const p of obj.data.products) s.products.put(p);
    for (const i of obj.data.inventories) s.inventories.put(i);
    for (const c of obj.data.counts) s.counts.put(c);
    for (const r of obj.data.settings || []) s.settings.put(r);
  });
  await load();
}
