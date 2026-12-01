// La Perla Jarocha — Year-End Inventory (UI)
import * as M from './model.js';
import { S } from './model.js';
import { $, $$, esc, money, unitMoney, qtyFmt, fmtDate, fmtDateTime, todayISO, debounce, isIOS, isStandalone, parseMoney, fold } from './util.js';
import { CameraScanner } from './camera.js';
import { parseFile, planImport, applyImport, FIELDS } from './importer.js';
import { buildReport, renderHTML, renderPDF, renderXLSX, reportFileBase } from './report.js';
import { toCSV } from './csv.js';

const APP_VERSION = '1.0.0';
const st = {
  view: 'home', filter: 'all', cat: '', search: '', limit: 150,
  last: null, recent: [], cam: null, camOn: false, torch: false, zoom: 1,
  report: { invId: null, cats: null, includeZero: false, includeUncounted: true },
  sheets: 0,
};
window.__app = { M, S, st, handleScan: (c) => handleScan(c, 'test') };

// ---------------- Sound ----------------
let actx = null;
function ensureAudio() {
  try {
    if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) actx = new AC(); }
    if (actx && actx.state === 'suspended') actx.resume();
  } catch (_) {}
}
function applyAudioSession() {
  try { if (navigator.audioSession) navigator.audioSession.type = S.settings.audioPlayback ? 'playback' : 'auto'; } catch (_) {}
}
function beep(kind) {
  if (!S.settings.sound) return;
  ensureAudio();
  if (!actx) return;
  const seqs = { ok: [[1900, 0.08]], new: [[1200, 0.08], [1600, 0.1]], err: [[260, 0.22]], undo: [[900, 0.06], [600, 0.08]] };
  let t = actx.currentTime + 0.005;
  for (const [f, d] of seqs[kind] || seqs.ok) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = kind === 'err' ? 'square' : 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + d + 0.02);
    t += d + 0.03;
  }
}
document.addEventListener('pointerdown', ensureAudio, { passive: true });

// ---------------- UI helpers ----------------
function toast(msg, kind = '') {
  const root = $('#toast-root');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.innerHTML = msg;
  root.appendChild(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}
function errorToast(e) { console.error(e); toast('⚠️ ' + esc(e && e.message ? e.message : e), 'bad'); }

function openSheet({ title, body, actions = '', onMount, cls = '' }) {
  const root = $('#sheet-root');
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet ${cls}" role="dialog" aria-modal="true">
    <div class="sheet-head"><h2>${title}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>
    <div class="sheet-body">${body}</div>${actions ? `<div class="sheet-actions">${actions}</div>` : ''}</div>`;
  root.appendChild(wrap);
  st.sheets++;
  if (st.cam) st.cam.paused = true;
  let closed = false;
  const api = {
    el: wrap,
    close() {
      if (closed) return; closed = true;
      wrap.classList.add('closing');
      st.sheets--;
      if (st.cam && !st.sheets) st.cam.paused = false;
      setTimeout(() => wrap.remove(), 180);
      api.onClose && api.onClose();
    },
  };
  wrap.querySelector('.sheet-backdrop').addEventListener('click', () => api.close());
  wrap.querySelector('[data-close]').addEventListener('click', () => api.close());
  requestAnimationFrame(() => wrap.classList.add('open'));
  onMount && onMount(wrap, api);
  return api;
}

function confirmBox(message, { title = 'Please confirm', ok = 'OK', danger = false, cancel = 'Cancel' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet({
      title, cls: 'small', body: `<p class="lead">${message}</p>`,
      actions: `<button class="btn" data-no>${cancel}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${ok}</button>`,
      onMount(el, api) {
        el.querySelector('[data-yes]').onclick = () => { done = true; resolve(true); api.close(); };
        el.querySelector('[data-no]').onclick = () => { done = true; resolve(false); api.close(); };
      },
    });
    s.onClose = () => { if (!done) resolve(false); };
  });
}

function fileOffer(bytes, filename, mime, label) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  const file = new File([blob], filename, { type: mime });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const s = openSheet({
    title: label || 'File ready', cls: 'small',
    body: `<p class="lead"><b>${esc(filename)}</b><br><span class="muted">${(blob.size / 1024).toFixed(1)} KB</span></p>
      ${canShare ? '<p class="muted small">“Save / Share” lets you Save to Files, AirDrop, email, or Print.</p>' : ''}`,
    actions: `${canShare ? '<button class="btn primary" data-share>Save / Share…</button>' : ''}<button class="btn ${canShare ? '' : 'primary'}" data-dl>Download</button>`,
    onMount(el, api) {
      const sh = el.querySelector('[data-share]');
      if (sh) sh.onclick = async () => {
        try { await navigator.share({ files: [file], title: filename }); api.close(); }
        catch (e) { if (e.name !== 'AbortError') errorToast(e); }
      };
      el.querySelector('[data-dl]').onclick = () => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        api.close();
      };
    },
  });
  return s;
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => { resolve(inp.files[0] || null); inp.remove(); };
    inp.click();
  });
}

const casesText = (p, q) => {
  if (!p || !(p.unitsPerCase > 1) || q === null || q < p.unitsPerCase) return '';
  const c = Math.floor(q / p.unitsPerCase), r = Math.round((q - c * p.unitsPerCase) * 1000) / 1000;
  return `${c} case${c === 1 ? '' : 's'}${r ? ` + ${qtyFmt(r)}` : ''}`;
};

// ---------------- Navigation ----------------
const VIEWS = { home: viewHome, scan: viewScan, products: viewProducts, reports: viewReports, more: viewMore };
function go(view, opts = {}) {
  if (st.view === 'scan' && view !== 'scan') stopCamera();
  if (opts.filter !== undefined) { st.filter = opts.filter; st.limit = 150; }
  if (opts.cat !== undefined) st.cat = opts.cat;
  if (opts.search !== undefined) st.search = opts.search;
  st.view = view;
  try { history.replaceState(null, '', '#' + view); } catch (_) {}
  for (const b of $$('#tabs button')) b.classList.toggle('active', b.dataset.go === view);
  render();
  window.scrollTo(0, 0);
}
function render() {
  const v = $('#view');
  v.innerHTML = VIEWS[st.view]();
  v.dataset.view = st.view;
  const hook = MOUNT[st.view];
  if (hook) hook(v);
  updateTopStatus();
}
function updateTopStatus() {
  const el = $('#top-status');
  if (!el) return;
  const inv = S.inv;
  el.innerHTML = inv ? `<span class="pill ${inv.status === 'final' ? 'final' : 'open'}">${inv.year} · ${inv.status === 'final' ? 'Final' : 'Counting'}</span>` : '';
}

// ---------------- Scan handling ----------------
async function handleScan(raw, source) {
  const code = String(raw || '').trim();
  if (!code) return;
  if (!M.canCount()) {
    beep('err');
    toast(S.inv ? `The ${S.inv.year} inventory is finalized. Reopen it or start a new year to count.` : 'Start an inventory first (Home screen).', 'bad');
    return;
  }
  try {
    let p = M.findByCode(code);
    let created = false;
    if (!p) { p = await M.createPlaceholder(code); created = true; lookupInBackground(p, code); }
    const mode = S.settings.scanMode;
    if (mode === 'ask') {
      beep(created ? 'new' : 'ok');
      st.last = { pid: p.id, delta: 0, created };
      refreshScanUI();
      qtyDialog(p, { fromScan: true, created });
      return;
    }
    let n = 1;
    if (mode === 'case') {
      if (!(p.unitsPerCase > 0)) {
        const u = await askUnitsPerCase(p);
        if (!u) return;
      }
      n = p.unitsPerCase;
    }
    await M.applyCount(p.id, { type: 'add', n }, { created });
    beep(created ? 'new' : 'ok');
    st.last = { pid: p.id, delta: n, created, t: Date.now() };
    st.recent.unshift({ pid: p.id, delta: n, t: Date.now() });
    st.recent = st.recent.slice(0, 20);
    if (st.view === 'scan') refreshScanUI(true);
    else toast(`<b>+${qtyFmt(n)}</b> ${esc(p.name)} → <b>${qtyFmt(M.getQty(p.id))}</b>`);
  } catch (e) { beep('err'); errorToast(e); }
}

async function lookupOnline(code) {
  if (!navigator.onLine) return null;
  const q = /^\d{6,14}$/.test(code) ? (code.length <= 13 ? code.padStart(13, '0') : code) : code;
  const bases = [['https://world.openfoodfacts.org', 'Open Food Facts'], ['https://world.openproductsfacts.org', 'Open Products Facts']];
  for (const [base, src] of bases) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 7000);
      const res = await fetch(`${base}/api/v2/product/${encodeURIComponent(q)}.json?fields=product_name,product_name_en,product_name_es,brands,quantity`, { signal: ctl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const j = await res.json();
      if (j.status === 1 && j.product) {
        const pr = j.product;
        const nm = (pr.product_name || pr.product_name_en || pr.product_name_es || '').trim();
        if (!nm) continue;
        const brand = (pr.brands || '').split(',')[0].trim();
        const parts = [];
        if (brand && !fold(nm).includes(fold(brand))) parts.push(brand);
        parts.push(nm);
        if (pr.quantity && !fold(nm).includes(fold(pr.quantity))) parts.push(pr.quantity);
        return { name: parts.join(' ').slice(0, 120), source: src };
      }
    } catch (_) { /* offline / timeout */ }
  }
  return null;
}

async function lookupInBackground(p, code) {
  if (!S.settings.onlineLookup || !navigator.onLine) return;
  const r = await lookupOnline(code);
  const cur = S.byId.get(p.id);
  if (r && cur && cur.needsId) {
    cur.name = r.name; cur.needsId = false; cur.lookupSource = r.source;
    await M.saveProduct(cur);
    toast(`🔎 Identified online: <b>${esc(r.name)}</b>`);
    if (st.view === 'scan') refreshScanUI(); else if (st.view === 'products') renderList();
  }
}

function askUnitsPerCase(p) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet({
      title: 'Units per case', cls: 'small',
      body: `<p class="lead">${esc(p.name)}</p><label class="field"><span>How many units are in one case?</span>
        <input id="upc-in" type="number" inputmode="numeric" min="1" step="1" placeholder="e.g. 24"></label>`,
      actions: `<button class="btn" data-close2>Cancel</button><button class="btn primary" data-ok>Save & count case</button>`,
      onMount(el, api) {
        const inp = el.querySelector('#upc-in');
        setTimeout(() => inp.focus(), 250);
        const ok = async () => {
          const v = parseFloat(inp.value);
          if (!(v > 0)) { inp.focus(); return; }
          p.unitsPerCase = v; await M.saveProduct(p); done = true; resolve(v); api.close();
        };
        el.querySelector('[data-ok]').onclick = ok;
        inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
        el.querySelector('[data-close2]').onclick = () => api.close();
      },
    });
    s.onClose = () => { if (!done) resolve(null); };
  });
}

function qtyDialog(p, { fromScan = false, created = false } = {}) {
  if (!M.canCount()) { toast('No inventory is open for counting.', 'bad'); return; }
  const cur = M.getQty(p.id);
  const hasCase = p.unitsPerCase > 0;
  openSheet({
    title: fromScan ? 'Enter quantity' : 'Quantity', cls: 'small',
    body: `<p class="lead"><b>${esc(p.name)}</b><br><span class="muted">Currently: ${cur === null ? 'Not counted' : qtyFmt(cur)}${cur !== null && casesText(p, cur) ? ` (${casesText(p, cur)})` : ''}</span></p>
      <div class="seg" id="q-unit">
        <button class="on" data-u="unit">Units</button>
        <button data-u="case" ${hasCase ? '' : 'disabled'}>Cases${hasCase ? ` (×${qtyFmt(p.unitsPerCase)})` : ''}</button>
      </div>
      <input id="q-in" class="big-input" type="text" inputmode="decimal" autocomplete="off" placeholder="0">
      <p class="muted small" id="q-hint">${hasCase ? '' : 'Tip: set “Units per case” on the product to count by cases.'}</p>`,
    actions: `<button class="btn" data-mode="set">Set total</button><button class="btn primary" data-mode="add">Add</button>`,
    onMount(el, api) {
      let unit = 'unit';
      const inp = el.querySelector('#q-in');
      setTimeout(() => inp.focus(), 250);
      el.querySelectorAll('#q-unit button').forEach((b) => b.onclick = () => {
        unit = b.dataset.u;
        el.querySelectorAll('#q-unit button').forEach((x) => x.classList.toggle('on', x === b));
        inp.focus();
      });
      const submit = async (mode) => {
        const raw = inp.value.trim();
        // A barcode scanner typing into this box: treat it as a new scan, not a quantity
        if (/^\d{7,}$/.test(raw)) { api.close(); handleScan(raw, 'hid'); return; }
        const v = parseFloat(raw.replace(',', '.'));
        if (!isFinite(v) || v < 0) { inp.focus(); inp.select(); return; }
        const n = unit === 'case' ? v * p.unitsPerCase : v;
        if (n > 9999 && !(await confirmBox(`Quantity ${qtyFmt(n)} is very large. Is it correct?`, { ok: 'Yes, save' }))) return;
        try {
          await M.applyCount(p.id, { type: mode, n }, { created: created && cur === null });
          beep('ok');
          st.last = { pid: p.id, delta: mode === 'add' ? n : null, created, t: Date.now() };
          st.recent.unshift({ pid: p.id, delta: mode === 'add' ? n : null, set: mode === 'set' ? n : null, t: Date.now() });
          api.close();
          refreshAfterCount();
        } catch (e) { errorToast(e); }
      };
      el.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => submit(b.dataset.mode));
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit('add'); } };
    },
  });
}

async function quickCount(pid, op) {
  try {
    const p = S.byId.get(pid);
    if (op.type === 'case') {
      if (!(p.unitsPerCase > 0)) { const u = await askUnitsPerCase(p); if (!u) return; }
      op = { type: 'add', n: p.unitsPerCase };
    }
    await M.applyCount(pid, op);
    beep('ok');
    st.last = { pid, delta: op.type === 'add' ? op.n : null, t: Date.now() };
    refreshAfterCount();
  } catch (e) { errorToast(e); }
}

async function doUndo() {
  const r = await M.undo();
  if (!r) { toast('Nothing to undo.'); return; }
  beep('undo');
  const name = r.product ? r.product.name : 'item';
  if (r.removedPlaceholder) toast(`↶ Undone — removed ${esc(name)}`);
  else toast(`↶ Undone — ${esc(name)} is now <b>${r.entry.prev === null ? 'Not counted' : qtyFmt(r.entry.prev)}</b>`);
  const i = st.recent.findIndex((x) => x.pid === r.entry.pid);
  if (i >= 0) st.recent.splice(i, 1);
  st.last = r.removedPlaceholder ? null : { pid: r.entry.pid, delta: null, t: Date.now() };
  refreshAfterCount();
}

function refreshAfterCount() {
  if (st.view === 'scan') refreshScanUI(true);
  else if (st.view === 'products') renderList();
  else if (st.view === 'home') render();
  const ed = $('#sheet-root .product-editor');
  if (ed && ed._refreshCount) ed._refreshCount();
}

// ---------------- HOME ----------------
function viewHome() {
  const inv = S.inv;
  if (!inv) {
    return `<section class="card welcome">
      <h1>Welcome 👋</h1>
      <p>This app counts your store merchandise at year-end and calculates its value for your accountant. Everything is saved on this device and works offline.</p>
      <ol class="steps">
        <li><b>Import your Clover catalog</b> (Excel or CSV export).<br><button class="btn primary" data-act="import">Import Clover catalog</button>
          ${S.products.length ? `<div class="ok-note">✓ ${S.products.length} products in catalog</div>` : ''}</li>
        <li><b>Start the inventory</b> for the year you are counting.<br><button class="btn ${S.products.length ? 'primary' : ''}" data-act="new-inv">Start ${M.suggestedYear()} inventory</button></li>
        <li><b>Scan</b> every item on your shelves. Each scan adds one unit.</li>
      </ol>
      <p class="muted small">Moving from another device? <a href="#" data-act="restore">Restore a backup file</a>.</p>
    </section>`;
  }
  const final = inv.status === 'final';
  const sum = final && inv.summary ? inv.summary : M.summarize(M.liveLines());
  const pct = sum.products ? Math.round((sum.counted / sum.products) * 100) : 0;
  const cats = Object.values(sum.byCat).sort((a, b) => M.catSort(a.category, b.category));
  const daysSinceBackup = S.settings.lastBackupAt ? Math.floor((Date.now() - S.settings.lastBackupAt) / 86400000) : null;
  const needBackup = S.counts.size > 0 && (daysSinceBackup === null || daysSinceBackup >= 3);
  return `
  <section class="hero ${final ? 'final' : ''}">
    <div class="hero-top">
      <div><div class="eyebrow">Inventory ${inv.year}</div>
      <span class="pill ${final ? 'final' : 'open'}">${final ? `Finalized ${fmtDate(inv.finalizedAt)}` : 'Counting in progress'}</span></div>
    </div>
    <div class="hero-value">${money(sum.totalValue)}</div>
    <div class="hero-sub">Total inventory value at wholesale cost${sum.missingCost ? ` · <b class="warn-text">excludes ${sum.missingCost} item${sum.missingCost === 1 ? '' : 's'} missing cost</b>` : ''}</div>
    <div class="progress"><div style="width:${pct}%"></div></div>
    <div class="hero-sub">${sum.counted.toLocaleString()} of ${sum.products.toLocaleString()} products counted (${pct}%) · ${qtyFmt(sum.units)} units on hand</div>
  </section>
  <div class="tiles">
    <button class="tile t-warn" data-go="products" data-filter="uncounted"><span class="n">${sum.uncounted}</span><span class="l">Not counted</span></button>
    <button class="tile t-bad" data-go="products" data-filter="missing"><span class="n">${sum.missingCost}</span><span class="l">Missing cost</span></button>
    <button class="tile t-info" data-go="products" data-filter="needsid"><span class="n">${sum.needsId}</span><span class="l">Need ID</span></button>
    <button class="tile t-ok" data-go="products" data-filter="counted"><span class="n">${sum.counted}</span><span class="l">Counted</span></button>
  </div>
  ${final ? `
    <div class="btn-col">
      <button class="btn primary xl" data-go="reports">🖨️ Print / download report</button>
      <button class="btn xl" data-act="new-inv">Start ${inv.year + 1} inventory</button>
      <button class="btn ghost" data-act="reopen">Reopen ${inv.year} for corrections</button>
    </div>` : `
    <div class="btn-col">
      <button class="btn primary xl" data-go="scan">📷 Start scanning</button>
      <button class="btn xl" data-act="finalize">✅ Finalize ${inv.year} inventory</button>
    </div>`}
  ${needBackup ? `<div class="card notice"><b>💾 Back up your count.</b> ${daysSinceBackup === null ? 'You have not made a backup yet.' : `Last backup ${daysSinceBackup} days ago.`} A backup file protects your work if this device is lost or its data is cleared.
    <div><button class="btn small primary" data-act="backup">Back up now</button></div></div>` : ''}
  <h3 class="section-title">Value by category</h3>
  <div class="card list">
    ${cats.length ? cats.map((c) => `<button class="row" data-go="products" data-filter="all" data-cat="${esc(c.category)}">
      <div class="row-main"><div class="row-title">${esc(c.category)}</div>
      <div class="row-sub">${c.counted}/${c.products} counted${c.missingCost ? ` · <span class="warn-text">${c.missingCost} missing cost</span>` : ''}</div></div>
      <div class="row-end"><b>${money(c.value)}</b></div></button>`).join('') : '<div class="empty">No products yet. Import your Clover catalog or start scanning.</div>'}
  </div>`;
}

// ---------------- SCAN ----------------
function viewScan() {
  if (!M.canCount()) {
    return `<section class="card"><h2>Nothing to count</h2><p>${S.inv ? `The ${S.inv.year} inventory is finalized.` : 'No inventory has been started.'}</p>
      <button class="btn primary" data-act="new-inv">Start ${S.inv ? S.inv.year + 1 : M.suggestedYear()} inventory</button>
      ${S.inv ? '<button class="btn" data-act="reopen">Reopen for corrections</button>' : ''}</section>`;
  }
  const mode = S.settings.scanMode;
  return `<div class="scan-layout">
    <section class="cam-card">
      <div class="cam-box" id="cam-box">
        <video id="cam-video" playsinline muted autoplay></video>
        <div class="cam-guide"><div class="cam-line"></div></div>
        <div class="cam-msg" id="cam-msg">${CameraScanner.supported() ? 'Tap <b>Start camera</b>, then hold a barcode inside the box' : 'Camera not available — use a Bluetooth scanner or type barcodes below'}</div>
      </div>
      <div class="cam-controls">
        <button class="btn primary" id="cam-toggle">📷 Start camera</button>
        <button class="btn" id="cam-torch" hidden>🔦 Light</button>
        <button class="btn" id="cam-zoom" hidden>🔍 1×</button>
      </div>
    </section>
    <section class="scan-side">
      <div class="seg wide" id="scan-mode" role="group" aria-label="Each scan adds">
        <button data-m="unit" class="${mode === 'unit' ? 'on' : ''}">+1 unit</button>
        <button data-m="case" class="${mode === 'case' ? 'on' : ''}">+1 case</button>
        <button data-m="ask" class="${mode === 'ask' ? 'on' : ''}">Ask qty</button>
      </div>
      <form id="manual-form" class="manual" autocomplete="off">
        <input id="scan-input" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="Type barcode / SKU or use Bluetooth scanner">
        <button class="btn" type="submit">Add</button>
      </form>
      <div id="last-card"></div>
      <h3 class="section-title">Recent scans</h3>
      <div class="card list" id="recent"></div>
    </section>
  </div>`;
}

function lastCardHTML() {
  const l = st.last && S.byId.get(st.last.pid);
  if (!l) {
    return `<div class="last-card idle"><div class="lc-name">Ready to scan</div>
      <div class="lc-meta">Each scan adds ${S.settings.scanMode === 'case' ? 'one case' : S.settings.scanMode === 'ask' ? 'the quantity you type' : 'one unit'}. A Bluetooth scanner works on any screen.</div>
      <div class="lc-actions"><button class="btn" data-act="undo">↶ Undo last</button></div></div>`;
  }
  const p = l, q = M.getQty(p.id), cost = M.effCost(p);
  return `<div class="last-card ${p.needsId ? 'needs' : ''}" id="lc">
    <div class="lc-top"><div>
      <div class="lc-name">${esc(p.name)}</div>
      <div class="lc-meta">${esc(p.barcodes[0] || p.sku || '')} · ${esc(p.category)} · ${cost === null ? '<span class="warn-text">no cost</span>' : unitMoney(cost) + '/unit'}</div>
    </div>${st.last.delta ? `<div class="lc-delta">+${qtyFmt(st.last.delta)}</div>` : ''}</div>
    <div class="lc-qty"><span class="big">${q === null ? '—' : qtyFmt(q)}</span><span class="unit">${q === null ? 'not counted' : 'units'}</span>${casesText(p, q) ? `<span class="cases">${casesText(p, q)}</span>` : ''}</div>
    ${p.needsId || cost === null ? `<div class="lc-flags">
      ${p.needsId ? `<button class="chip warn" data-act="edit" data-pid="${p.id}">❓ Unknown item — tap to identify</button>` : ''}
      ${cost === null ? `<button class="chip bad" data-act="edit" data-pid="${p.id}">$ Add wholesale cost</button>` : ''}</div>` : ''}
    <div class="lc-actions">
      <button class="btn" data-act="undo">↶ Undo</button>
      <button class="btn" data-act="q" data-pid="${p.id}" data-op="-1">−1</button>
      <button class="btn" data-act="q" data-pid="${p.id}" data-op="1">+1</button>
      <button class="btn" data-act="q" data-pid="${p.id}" data-op="case">+Case${p.unitsPerCase > 0 ? ` ×${qtyFmt(p.unitsPerCase)}` : ''}</button>
      <button class="btn primary" data-act="qty" data-pid="${p.id}">Qty…</button>
    </div></div>`;
}

function recentHTML() {
  if (!st.recent.length) return '<div class="empty">Scans will appear here.</div>';
  return st.recent.slice(0, 12).map((r) => {
    const p = S.byId.get(r.pid);
    if (!p) return '';
    return `<button class="row" data-act="edit" data-pid="${p.id}"><div class="row-main"><div class="row-title">${esc(p.name)}</div>
      <div class="row-sub">${new Date(r.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</div></div>
      <div class="row-end"><span class="muted">${r.delta ? '+' + qtyFmt(r.delta) : r.set !== null && r.set !== undefined ? '=' + qtyFmt(r.set) : ''}</span> <b>${qtyFmt(M.getQty(p.id))}</b></div></button>`;
  }).join('');
}

function refreshScanUI(flash) {
  const lc = $('#last-card');
  if (!lc) return;
  lc.innerHTML = lastCardHTML();
  $('#recent').innerHTML = recentHTML();
  if (flash) { const c = $('#lc'); if (c) { c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); } }
}

function mountScan(v) {
  if (!M.canCount()) return;
  refreshScanUI();
  $('#scan-mode').onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    await M.setSetting('scanMode', b.dataset.m);
    $$('#scan-mode button').forEach((x) => x.classList.toggle('on', x === b));
    if (!st.last) refreshScanUI();
  };
  $('#manual-form').onsubmit = (e) => {
    e.preventDefault();
    const inp = $('#scan-input');
    const val = inp.value.trim();
    inp.value = '';
    if (val) handleScan(val, 'manual');
  };
  $('#cam-toggle').onclick = () => (st.camOn ? stopCamera() : startCamera());
  $('#cam-torch').onclick = async () => { st.torch = !st.torch; await st.cam.setTorch(st.torch); $('#cam-torch').classList.toggle('on', st.torch); };
  $('#cam-zoom').onclick = async () => {
    const caps = st.cam.capabilities();
    const max = caps.zoom ? caps.zoom.max : 1;
    const steps = [1, 1.5, 2, 3].filter((z) => z <= max);
    st.zoom = steps[(steps.indexOf(st.zoom) + 1) % steps.length] || 1;
    await st.cam.setZoom(st.zoom);
    $('#cam-zoom').textContent = `🔍 ${st.zoom}×`;
  };
}

async function startCamera() {
  const video = $('#cam-video'), msg = $('#cam-msg');
  if (!video) return;
  ensureAudio();
  try {
    msg.innerHTML = 'Starting camera…';
    st.cam = new CameraScanner(video, {
      onCode: (r) => handleScan(r.text, 'camera'),
      getRescanDelay: () => Number(S.settings.rescanDelay) || 1,
    });
    await st.cam.start();
    st.camOn = true;
    msg.innerHTML = '';
    $('#cam-box').classList.add('live');
    $('#cam-toggle').textContent = '■ Stop camera';
    const caps = st.cam.capabilities();
    if (caps.torch) $('#cam-torch').hidden = false;
    if (caps.zoom && caps.zoom.max >= 1.5) $('#cam-zoom').hidden = false;
  } catch (e) {
    st.camOn = false; st.cam = null;
    msg.innerHTML = e.name === 'NotAllowedError'
      ? 'Camera permission was denied. On iPhone: Settings › Safari › Camera › Allow (or Ask), then try again.'
      : 'Could not start camera: ' + esc(e.message);
  }
}
function stopCamera() {
  if (st.cam) st.cam.stop();
  st.cam = null; st.camOn = false; st.torch = false; st.zoom = 1;
  const b = $('#cam-toggle'); if (b) b.textContent = '📷 Start camera';
  const box = $('#cam-box'); if (box) box.classList.remove('live');
  const msg = $('#cam-msg'); if (msg) msg.innerHTML = 'Camera stopped. Tap <b>Start camera</b> to continue.';
}

// ---------------- PRODUCTS ----------------
const FILTERS = [['all', 'All'], ['uncounted', 'Not counted'], ['counted', 'Counted'], ['missing', 'Missing cost'], ['needsid', 'Need ID']];
function viewProducts() {
  const cats = M.categories();
  return `<div class="sticky-tools">
      <div class="search"><input id="search" type="search" placeholder="Search name, barcode or SKU" value="${esc(st.search)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></div>
      <div class="chips" id="filters">${FILTERS.map(([k, l]) => `<button class="chip ${st.filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="tools-row">
        <select id="cat-sel"><option value="">All categories</option>${cats.map((c) => `<option ${st.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <button class="btn small primary" data-act="add-product">+ Add product</button>
      </div>
    </div>
    <div id="list-info" class="list-info"></div>
    <div class="card list" id="plist"></div>`;
}

function filteredProducts() {
  const q = fold(st.search);
  const qDigits = st.search.trim().replace(/^0+/, '');
  let list = S.products;
  if (st.cat) list = list.filter((p) => p.category === st.cat);
  const f = st.filter;
  if (f !== 'all') list = list.filter((p) => {
    const qty = M.getQty(p.id);
    if (f === 'uncounted') return qty === null;
    if (f === 'counted') return qty !== null;
    if (f === 'missing') return M.effCost(p) === null && (qty === null || qty > 0);
    if (f === 'needsid') return p.needsId;
    return true;
  });
  if (q) {
    list = list.filter((p) => fold(p.name).includes(q) || fold(p.sku).includes(q) || fold(p.category).includes(q)
      || (p.barcodes || []).some((b) => b.includes(st.search.trim()) || (qDigits && b.replace(/^0+/, '').includes(qDigits))));
  }
  return list.slice().sort((a, b) => M.catSort(a.category, b.category) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
}

function productRowHTML(p) {
  const qty = M.getQty(p.id), cost = M.effCost(p);
  const val = qty !== null && cost !== null ? Math.round(qty * cost * 100) / 100 : null;
  const inlineCost = st.filter === 'missing';
  const inlineCount = st.filter === 'uncounted' && M.canCount();
  return `<div class="row prow" data-pid="${p.id}">
    <button class="row-main" data-act="edit" data-pid="${p.id}">
      <div class="row-title">${p.needsId ? '❓ ' : ''}${esc(p.name)}</div>
      <div class="row-sub">${esc(p.barcodes[0] || p.sku || 'no barcode')} · ${esc(p.category)}${cost === null ? ' · <span class="warn-text">no cost</span>' : ' · ' + unitMoney(cost)}</div>
    </button>
    ${inlineCost ? `<div class="row-end inline-cost"><span>$</span><input class="cost-in" data-pid="${p.id}" type="text" inputmode="decimal" placeholder="unit cost" enterkeyhint="next"></div>`
      : inlineCount ? `<div class="row-end"><button class="btn small" data-act="zero" data-pid="${p.id}">0</button><button class="btn small primary" data-act="qty" data-pid="${p.id}">Count</button></div>`
      : `<div class="row-end">${qty === null ? '<span class="badge">Not counted</span>' : `<b>${qtyFmt(qty)}</b>`}<div class="row-sub">${val !== null ? money(val) : qty !== null && qty > 0 ? '<span class="warn-text">no cost</span>' : ''}</div></div>`}
  </div>`;
}

function renderList() {
  const el = $('#plist');
  if (!el) return;
  const list = filteredProducts();
  const shown = list.slice(0, st.limit);
  let extra = '';
  if (st.filter === 'uncounted' && list.length && M.canCount()) extra = `<button class="btn small" data-act="zero-all">Mark these ${list.length} as zero (not in stock)</button>`;
  $('#list-info').innerHTML = `<span>${list.length.toLocaleString()} product${list.length === 1 ? '' : 's'}</span>${extra}`;
  el.innerHTML = shown.length ? shown.map(productRowHTML).join('') + (list.length > shown.length ? `<button class="row more" data-act="more">Show more (${list.length - shown.length} remaining)</button>` : '')
    : `<div class="empty">${S.products.length ? 'No products match.' : 'No products yet — import your Clover catalog from the More tab.'}</div>`;
  el.querySelectorAll('.cost-in').forEach((inp) => {
    const save = async () => {
      const v = parseMoney(inp.value);
      if (v === null) return;
      const p = S.byId.get(inp.dataset.pid);
      p.unitCost = v; p.costMode = 'unit';
      await M.saveProduct(p);
      inp.closest('.row').classList.add('saved');
      inp.disabled = true;
    };
    inp.addEventListener('change', save);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        save();
        const all = $$('.cost-in:not([disabled])');
        const next = all[all.indexOf(inp) + 1];
        if (next) next.focus(); else inp.blur();
      }
    });
  });
}

function mountProducts() {
  renderList();
  const inp = $('#search');
  inp.oninput = debounce(() => { st.search = inp.value; st.limit = 150; renderList(); }, 120);
  $('#filters').onclick = (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    st.filter = b.dataset.f; st.limit = 150;
    $$('#filters .chip').forEach((x) => x.classList.toggle('on', x === b));
    renderList();
  };
  $('#cat-sel').onchange = (e) => { st.cat = e.target.value; st.limit = 150; renderList(); };
}

function productEditor(p, { isNew = false } = {}) {
  const cats = M.categories();
  const w = structuredClone(p);
  const s = openSheet({
    title: isNew ? 'New product' : 'Product', cls: 'product-editor',
    body: `
      ${w.needsId ? `<div class="notice-inline">❓ This barcode was not in your catalog. Enter the name (or look it up online), or link it to an existing product.</div>` : ''}
      <label class="field"><span>Product name</span><input id="e-name" value="${esc(w.needsId && w.name.startsWith('Unidentified') ? '' : w.name)}" placeholder="${esc(w.name)}" autocomplete="off"></label>
      <div class="grid2">
        <label class="field"><span>Category</span><input id="e-cat" list="cat-list" value="${esc(w.category)}" autocomplete="off"><datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="field"><span>SKU</span><input id="e-sku" value="${esc(w.sku)}" autocomplete="off" autocapitalize="off"></label>
      </div>
      <div class="field"><span>Barcodes</span>
        <div class="chips" id="e-codes"></div>
        <div class="inline-add"><input id="e-code-in" placeholder="Add barcode (type or scan)" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn small" id="e-code-add" type="button">Add</button><button class="btn small" id="e-code-cam" type="button">📷</button></div>
      </div>
      <div class="cost-box">
        <div class="cost-head"><b>Wholesale cost</b><div class="seg" id="e-cmode"><button data-m="unit" class="${w.costMode !== 'case' ? 'on' : ''}">Per unit</button><button data-m="case" class="${w.costMode === 'case' ? 'on' : ''}">Per case</button></div></div>
        <div id="e-unitwrap" class="grid2">
          <label class="field"><span>Cost per unit ($)</span><input id="e-ucost" inputmode="decimal" value="${w.unitCost ?? ''}" placeholder="Missing"></label>
        </div>
        <div id="e-casewrap" class="grid2">
          <label class="field"><span>Case price ($)</span><input id="e-ccost" inputmode="decimal" value="${w.caseCost ?? ''}" placeholder="Missing"></label>
        </div>
        <label class="field"><span>Units per case</span><input id="e-upc" inputmode="decimal" value="${w.unitsPerCase ?? ''}" placeholder="e.g. 24"></label>
        <div class="calc" id="e-calc"></div>
      </div>
      <label class="field"><span>Retail price ($) — reference only, never used for valuation</span><input id="e-price" inputmode="decimal" value="${w.retailPrice ?? ''}"></label>
      ${isNew ? '' : `<div class="count-box" id="e-count"></div>`}
      ${!isNew && w.barcodes.length ? `<button class="btn small ghost" id="e-lookup" type="button">🔎 Look up name online</button>` : ''}
      ${!isNew && w.needsId ? `<button class="btn small ghost" id="e-link" type="button">🔗 Link to an existing product</button>` : ''}
      ${!isNew ? `<button class="btn small danger-ghost" id="e-del" type="button">Delete product</button>` : ''}
    `,
    actions: `<button class="btn" data-cancel>Cancel</button><button class="btn primary" data-save>Save</button>`,
    onMount(el, api) {
      const editor = el.querySelector('.sheet');
      editor.classList.add('product-editor');
      const codesEl = el.querySelector('#e-codes');
      const drawCodes = () => {
        codesEl.innerHTML = w.barcodes.length ? w.barcodes.map((c, i) => `<span class="chip code">${esc(c)}<button data-i="${i}" aria-label="Remove">✕</button></span>`).join('') : '<span class="muted small">No barcodes</span>';
      };
      drawCodes();
      codesEl.onclick = (e) => { const b = e.target.closest('button[data-i]'); if (b) { w.barcodes.splice(+b.dataset.i, 1); drawCodes(); } };
      const addCode = (c) => {
        c = String(c || '').trim();
        if (!c) return;
        const owner = M.barcodeOwner(c, w.id);
        if (owner) { toast(`Barcode already belongs to “${esc(owner.name)}”.`, 'bad'); return; }
        if (!w.barcodes.some((b) => M.codeKey(b) === M.codeKey(c))) w.barcodes.push(c);
        drawCodes();
      };
      const codeIn = el.querySelector('#e-code-in');
      el.querySelector('#e-code-add').onclick = () => { addCode(codeIn.value); codeIn.value = ''; };
      codeIn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addCode(codeIn.value); codeIn.value = ''; } };
      el.querySelector('#e-code-cam').onclick = () => captureBarcode().then((c) => c && addCode(c));

      let cmode = w.costMode === 'case' ? 'case' : 'unit';
      const calc = () => {
        el.querySelector('#e-unitwrap').style.display = cmode === 'unit' ? '' : 'none';
        el.querySelector('#e-casewrap').style.display = cmode === 'case' ? '' : 'none';
        const cc = parseMoney(el.querySelector('#e-ccost').value), u = parseFloat(el.querySelector('#e-upc').value);
        const uc = parseMoney(el.querySelector('#e-ucost').value);
        let txt = '';
        if (cmode === 'case') txt = cc !== null && u > 0 ? `= <b>${unitMoney(cc / u)}</b> per unit` : '<span class="warn-text">Enter case price and units per case</span>';
        else txt = uc === null ? '<span class="warn-text">Cost missing — this product will be flagged, not valued at $0</span>' : (u > 0 ? `Case equivalent: ${money(uc * u)}` : '');
        el.querySelector('#e-calc').innerHTML = txt;
      };
      el.querySelector('#e-cmode').onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return;
        cmode = b.dataset.m;
        el.querySelectorAll('#e-cmode button').forEach((x) => x.classList.toggle('on', x === b));
        calc();
      };
      ['#e-ccost', '#e-upc', '#e-ucost'].forEach((sel) => el.querySelector(sel).addEventListener('input', calc));
      calc();

      const countBox = el.querySelector('#e-count');
      const drawCount = () => {
        if (!countBox) return;
        const cur = S.byId.get(w.id) || w;
        const q = M.getQty(w.id);
        if (!M.canCount()) { countBox.innerHTML = `<div class="muted small">Counting is closed (${S.inv ? `${S.inv.year} is finalized` : 'no inventory'}).</div>`; return; }
        countBox.innerHTML = `<div class="count-head"><span>Count · ${S.inv.year}</span><span class="big">${q === null ? 'Not counted' : qtyFmt(q)}</span></div>
          ${casesText(cur, q) ? `<div class="muted small right">${casesText(cur, q)}</div>` : ''}
          <div class="lc-actions">
            <button class="btn" data-c="-1" type="button">−1</button><button class="btn" data-c="1" type="button">+1</button>
            <button class="btn" data-c="case" type="button">+Case</button><button class="btn primary" data-c="qty" type="button">Qty…</button>
            <button class="btn" data-c="zero" type="button">Set 0</button><button class="btn ghost" data-c="clear" type="button">Not counted</button>
          </div>`;
      };
      editor._refreshCount = drawCount;
      drawCount();
      if (countBox) countBox.onclick = async (e) => {
        const b = e.target.closest('[data-c]'); if (!b) return;
        const c = b.dataset.c;
        const live = S.byId.get(w.id);
        if (c === 'qty') return qtyDialog(live);
        if (c === 'zero') return quickCount(w.id, { type: 'set', n: 0 });
        if (c === 'clear') return quickCount(w.id, { type: 'clear' });
        if (c === 'case') return quickCount(w.id, { type: 'case' });
        return quickCount(w.id, { type: 'add', n: +c });
      };

      const lk = el.querySelector('#e-lookup');
      if (lk) lk.onclick = async () => {
        if (!navigator.onLine) { toast('You are offline. Online lookup needs internet.', 'bad'); return; }
        lk.disabled = true; lk.textContent = 'Searching…';
        let r = null;
        for (const c of w.barcodes) { r = await lookupOnline(c); if (r) break; }
        lk.disabled = false; lk.textContent = '🔎 Look up name online';
        if (r) { el.querySelector('#e-name').value = r.name; toast(`Found in ${r.source}`); }
        else toast('Not found in the free online databases. Please type the name.', 'bad');
      };
      const ln = el.querySelector('#e-link');
      if (ln) ln.onclick = () => linkDialog(w.id, api);
      const del = el.querySelector('#e-del');
      if (del) del.onclick = async () => {
        if (await confirmBox(`Delete “${esc(w.name)}”? Its count in the current inventory is removed too. Finalized reports from previous years are not affected.`, { ok: 'Delete', danger: true })) {
          await M.deleteProduct(w.id); api.close(); toast('Product deleted'); refreshAfterCount();
          if (st.view === 'home') render();
        }
      };
      el.querySelector('[data-cancel]').onclick = () => api.close();
      el.querySelector('[data-save]').onclick = async () => {
        const name = el.querySelector('#e-name').value.trim() || (w.needsId ? '' : w.name);
        if (!name) { toast('Please enter a product name.', 'bad'); el.querySelector('#e-name').focus(); return; }
        const pending = codeIn.value.trim(); if (pending) addCode(pending);
        const live = S.byId.get(w.id) || w;
        Object.assign(live, {
          name, category: el.querySelector('#e-cat').value.trim() || 'Uncategorized', sku: el.querySelector('#e-sku').value.trim(),
          barcodes: w.barcodes, costMode: cmode,
          unitCost: parseMoney(el.querySelector('#e-ucost').value), caseCost: parseMoney(el.querySelector('#e-ccost').value),
          unitsPerCase: parseFloat(el.querySelector('#e-upc').value) > 0 ? parseFloat(el.querySelector('#e-upc').value) : null,
          retailPrice: parseMoney(el.querySelector('#e-price').value), needsId: false,
        });
        if (cmode === 'unit' && live.unitCost === null && live.caseCost !== null && live.unitsPerCase > 0) live.costMode = 'case';
        await M.saveProduct(live);
        api.close();
        toast('Saved');
        if (isNew && M.canCount() && await confirmBox(`Count “${esc(live.name)}” now?`, { ok: 'Enter quantity', cancel: 'Not now' })) qtyDialog(live);
        if (st.view === 'products') renderList(); else if (st.view === 'scan') refreshScanUI(); else render();
      };
    },
  });
  return s;
}

function linkDialog(srcId, parentApi) {
  const src = S.byId.get(srcId);
  openSheet({
    title: 'Link to existing product', cls: 'small',
    body: `<p class="muted small">Barcode ${esc(src.barcodes.join(', '))} will be added to the product you choose, and any quantity counted so far will be moved to it.</p>
      <input id="l-q" type="search" placeholder="Search products" autocomplete="off"><div class="list card" id="l-res"></div>`,
    onMount(el, api) {
      const q = el.querySelector('#l-q'), res = el.querySelector('#l-res');
      const draw = () => {
        const t = fold(q.value);
        const list = S.products.filter((p) => p.id !== srcId && !p.needsId && (!t || fold(p.name).includes(t) || fold(p.sku).includes(t))).slice(0, 40);
        res.innerHTML = list.map((p) => `<button class="row" data-id="${p.id}"><div class="row-main"><div class="row-title">${esc(p.name)}</div><div class="row-sub">${esc(p.category)} · ${esc(p.barcodes[0] || '')}</div></div></button>`).join('') || '<div class="empty">No matches</div>';
      };
      q.oninput = debounce(draw, 100); draw();
      setTimeout(() => q.focus(), 250);
      res.onclick = async (e) => {
        const b = e.target.closest('[data-id]'); if (!b) return;
        const tgt = S.byId.get(b.dataset.id);
        if (!(await confirmBox(`Link barcode to “${esc(tgt.name)}”?`, { ok: 'Link' }))) return;
        await M.mergeInto(srcId, tgt.id);
        if (st.last && st.last.pid === srcId) st.last.pid = tgt.id;
        st.recent.forEach((r) => { if (r.pid === srcId) r.pid = tgt.id; });
        api.close(); parentApi.close();
        toast(`Linked to <b>${esc(tgt.name)}</b>`);
        refreshAfterCount();
      };
    },
  });
}

function captureBarcode() {
  return new Promise((resolve) => {
    let cam = null, done = false;
    const s = openSheet({
      title: 'Scan barcode', cls: 'small',
      body: `<div class="cam-box live small"><video playsinline muted autoplay id="cap-video"></video><div class="cam-guide"><div class="cam-line"></div></div></div><p class="muted small" id="cap-msg">Hold the barcode inside the box.</p>`,
      onMount(el, api) {
        cam = new CameraScanner(el.querySelector('#cap-video'), {
          onCode: (r) => { beep('ok'); done = true; resolve(r.text); api.close(); },
        });
        cam.start().catch((e) => { el.querySelector('#cap-msg').textContent = 'Camera error: ' + e.message; });
      },
    });
    s.onClose = () => { if (cam) cam.stop(); if (!done) resolve(null); };
  });
}

// ---------------- REPORTS ----------------
function viewReports() {
  if (!S.inventories.length) return `<section class="card"><h2>No inventories yet</h2><p>Start an inventory on the Home screen first.</p></section>`;
  const r = st.report;
  if (!r.invId || !S.inventories.some((i) => i.id === r.invId)) r.invId = S.inv ? S.inv.id : S.inventories[0].id;
  const cats = M.categories();
  return `<section class="card">
    <label class="field"><span>Inventory</span><select id="r-inv">${S.inventories.map((i) => `<option value="${i.id}" ${i.id === r.invId ? 'selected' : ''}>${i.year} — ${i.status === 'final' ? `Final (${fmtDate(i.finalizedAt)})` : 'Open / draft'}</option>`).join('')}</select></label>
    <div class="field"><span>Categories</span>
      <div class="seg wide" id="r-scope"><button data-s="all" class="${r.cats ? '' : 'on'}">All categories</button><button data-s="pick" class="${r.cats ? 'on' : ''}">Choose…</button></div>
      <div id="r-cats" class="cat-picks" ${r.cats ? '' : 'hidden'}>${cats.map((c) => `<label class="check"><input type="checkbox" value="${esc(c)}" ${!r.cats || r.cats.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</div>
    </div>
    <label class="check"><input type="checkbox" id="r-zero" ${r.includeZero ? 'checked' : ''}> Include products counted as zero</label>
    <label class="check"><input type="checkbox" id="r-unc" ${r.includeUncounted ? 'checked' : ''}> List products not counted (flagged)</label>
  </section>
  <section class="card" id="r-summary"></section>
  <div class="btn-col">
    <button class="btn primary xl" data-act="print">🖨️ Print report (preview)</button>
    <div class="btn-row"><button class="btn xl" data-act="pdf">⬇︎ PDF</button><button class="btn xl" data-act="xlsx">⬇︎ Excel</button></div>
  </div>
  <p class="muted small center">Reports are formatted for US Letter (8.5 × 11 in) with page numbers and repeated column headings.</p>`;
}

async function currentReport() {
  const r = st.report;
  const inv = S.inventories.find((i) => i.id === r.invId);
  const lines = await M.linesFor(inv);
  return buildReport(inv, lines, S.settings, { categories: r.cats, includeZero: r.includeZero, includeUncounted: r.includeUncounted });
}

async function drawReportSummary() {
  const el = $('#r-summary');
  if (!el) return;
  const rep = await currentReport();
  const s = rep.sum;
  el.innerHTML = `<div class="sum-grid">
      <div><span class="muted small">Total value</span><b class="big">${money(s.totalValue)}</b></div>
      <div><span class="muted small">Products on hand</span><b>${s.onHand.toLocaleString()}</b></div>
      <div><span class="muted small">Units</span><b>${qtyFmt(s.units)}</b></div>
      <div><span class="muted small">Status</span><b>${rep.isFinal ? 'Final' : 'Draft'}</b></div>
    </div>
    ${rep.incomplete ? `<div class="notice-inline bad">⚠️ Incomplete: ${s.missingCost ? `${s.missingCost} product(s) missing wholesale cost` : ''}${s.missingCost && s.uncounted ? ' · ' : ''}${s.uncounted ? `${s.uncounted} not counted` : ''}. The report will be clearly marked INCOMPLETE.</div>` : '<div class="ok-note">✓ Complete — every product counted and costed.</div>'}`;
}

function mountReports() {
  if (!S.inventories.length) return;
  drawReportSummary();
  const r = st.report;
  $('#r-inv').onchange = (e) => { r.invId = e.target.value; drawReportSummary(); };
  $('#r-scope').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#r-scope button').forEach((x) => x.classList.toggle('on', x === b));
    const pick = b.dataset.s === 'pick';
    $('#r-cats').hidden = !pick;
    r.cats = pick ? $$('#r-cats input:checked').map((i) => i.value) : null;
    drawReportSummary();
  };
  $('#r-cats').onchange = () => { r.cats = $$('#r-cats input:checked').map((i) => i.value); drawReportSummary(); };
  $('#r-zero').onchange = (e) => { r.includeZero = e.target.checked; drawReportSummary(); };
  $('#r-unc').onchange = (e) => { r.includeUncounted = e.target.checked; drawReportSummary(); };
}

async function showPrintPreview() {
  const rep = await currentReport();
  if (st.report.cats && !st.report.cats.length) { toast('Choose at least one category.', 'bad'); return; }
  const root = $('#print-root');
  root.innerHTML = `<div class="pv-toolbar">
      <button class="btn" data-pv="close">✕ Close</button>
      <div class="pv-title">Print preview · ${rep.year}</div>
      <button class="btn" data-pv="pdf">PDF</button>
      <button class="btn primary" data-pv="print">🖨️ Print</button>
    </div><div class="pv-pages">${renderHTML(rep)}</div>`;
  root.classList.add('show');
  document.body.classList.add('previewing');
  const fit = () => {
    const w = Math.min(window.innerWidth - 16, 900);
    const z = Math.min(1, w / 816);
    root.querySelectorAll('.rpt-page').forEach((p) => { p.style.zoom = z; });
  };
  fit();
  window.addEventListener('resize', fit);
  root.onclick = async (e) => {
    const b = e.target.closest('[data-pv]'); if (!b) return;
    if (b.dataset.pv === 'close') { root.classList.remove('show'); root.innerHTML = ''; document.body.classList.remove('previewing'); window.removeEventListener('resize', fit); }
    if (b.dataset.pv === 'print') window.print();
    if (b.dataset.pv === 'pdf') downloadPDF();
  };
}

async function downloadPDF() {
  try {
    const rep = await currentReport();
    const { bytes } = await renderPDF(rep);
    fileOffer(bytes, reportFileBase(rep) + '.pdf', 'application/pdf', 'PDF report ready');
  } catch (e) { errorToast(e); }
}
async function downloadXLSX() {
  try {
    const rep = await currentReport();
    fileOffer(renderXLSX(rep), reportFileBase(rep) + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel report ready');
  } catch (e) { errorToast(e); }
}

// ---------------- MORE ----------------
function viewMore() {
  const invs = S.inventories;
  return `
  <section class="card">
    <h2>Catalog</h2>
    <button class="btn block" data-act="import">📥 Import / update Clover catalog</button>
    <button class="btn block" data-act="export-catalog">📤 Export product catalog (CSV)</button>
    <p class="muted small">${S.products.length.toLocaleString()} products saved on this device.</p>
  </section>
  <section class="card">
    <h2>Backup & restore</h2>
    <button class="btn block primary" data-act="backup">💾 Download full backup</button>
    <button class="btn block" data-act="restore">♻️ Restore from backup file</button>
    <p class="muted small">Last backup: ${S.settings.lastBackupAt ? fmtDateTime(S.settings.lastBackupAt) : 'never'}. Use backups to move your data to another iPhone/iPad.</p>
  </section>
  <section class="card">
    <h2>Inventory years</h2>
    <div class="list">${invs.length ? invs.map((i) => `<div class="row"><div class="row-main"><div class="row-title">${i.year} ${S.inv && S.inv.id === i.id ? '<span class="pill open">active</span>' : ''}</div>
      <div class="row-sub">${i.status === 'final' ? `Final · completed ${fmtDate(i.finalizedAt)} · ${money(i.summary ? i.summary.totalValue : null)}` : `Open · started ${fmtDate(i.createdAt)}`}</div></div>
      <div class="row-end"><button class="btn small" data-act="inv-report" data-id="${i.id}">Report</button>${S.inv && S.inv.id === i.id ? '' : `<button class="btn small ghost" data-act="inv-activate" data-id="${i.id}">Open</button>`}<button class="btn small danger-ghost" data-act="inv-delete" data-id="${i.id}">Delete</button></div></div>`).join('') : '<div class="empty">None yet</div>'}</div>
    <button class="btn block" data-act="new-inv">➕ Start a new year's inventory</button>
  </section>
  <section class="card">
    <h2>Settings</h2>
    <label class="field"><span>Business name (printed on reports)</span><input id="s-name" value="${esc(S.settings.businessName)}"></label>
    <label class="check"><input type="checkbox" id="s-sound" ${S.settings.sound ? 'checked' : ''}> Beep after each scan</label>
    <label class="check"><input type="checkbox" id="s-audio" ${S.settings.audioPlayback ? 'checked' : ''}> Beep even when the iPhone silent switch is on</label>
    <label class="check"><input type="checkbox" id="s-lookup" ${S.settings.onlineLookup ? 'checked' : ''}> Look up unknown barcodes online (free Open Food Facts database)</label>
    <label class="field"><span>Same-item camera rescan delay: <b id="s-delay-v">${Number(S.settings.rescanDelay).toFixed(1)} s</b></span>
      <input type="range" id="s-delay" min="0.5" max="3" step="0.1" value="${S.settings.rescanDelay}"></label>
    <p class="muted small">To count the same product again with the camera, move it out of view for this long, then back. Different products count immediately.</p>
  </section>
  <section class="card">
    <h2>Storage & app</h2>
    <div id="storage-info" class="muted small">Checking storage…</div>
    <p class="muted small">Version ${APP_VERSION} · ${isStandalone() ? 'Installed app' : 'Running in browser — install it to your Home Screen for offline use'}</p>
    <button class="btn block ghost" data-act="help">❔ Help & limitations</button>
  </section>`;
}

async function mountMore() {
  const name = $('#s-name');
  name.onchange = () => M.setSetting('businessName', name.value.trim() || M.DEFAULTS.businessName);
  $('#s-sound').onchange = (e) => M.setSetting('sound', e.target.checked);
  $('#s-audio').onchange = (e) => { M.setSetting('audioPlayback', e.target.checked); setTimeout(applyAudioSession, 0); };
  $('#s-lookup').onchange = (e) => M.setSetting('onlineLookup', e.target.checked);
  $('#s-delay').oninput = (e) => { $('#s-delay-v').textContent = Number(e.target.value).toFixed(1) + ' s'; };
  $('#s-delay').onchange = (e) => M.setSetting('rescanDelay', Number(e.target.value));
  const info = $('#storage-info');
  try {
    const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    info.innerHTML = `${est ? `Using ${(est.usage / 1048576).toFixed(2)} MB of ${(est.quota / 1048576 / 1024).toFixed(1)} GB available. ` : ''}Storage protection: <b>${persisted ? 'on (persistent)' : 'standard'}</b>.${persisted ? '' : ' Keep regular backups.'}`;
  } catch (_) { info.textContent = ''; }
}

// ---------------- Import ----------------
async function importFlow() {
  const file = await pickFile('.xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (!file) return;
  let parsed;
  try { parsed = await parseFile(file); } catch (e) { errorToast(e); return; }
  if (!parsed.rows.length) { toast('No product rows found in that file.', 'bad'); return; }
  const mapping = { ...parsed.mapping };
  let costMode = 'fill';
  openSheet({
    title: 'Import catalog', cls: 'wide',
    body: `<p class="muted small"><b>${esc(file.name)}</b>${parsed.sheetName && parsed.sheetName !== 'CSV' ? ` · sheet “${esc(parsed.sheetName)}”` : ''} · ${parsed.rows.length.toLocaleString()} rows. Your physical counts are never changed by an import, and nothing is sent to Clover.</p>
      <h3>Columns</h3>
      <div class="map-grid">${FIELDS.map((f) => `<label class="field"><span>${f.label}</span><select data-k="${f.key}"><option value="-1">— not in file —</option>${parsed.headers.map((h, i) => `<option value="${i}" ${mapping[f.key] === i ? 'selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('')}</select></label>`).join('')}</div>
      <h3>Wholesale costs in the file</h3>
      <div class="radio-col" id="i-cost">
        <label class="check"><input type="radio" name="ic" value="fill" checked> Only fill in costs that are missing in the app (recommended)</label>
        <label class="check"><input type="radio" name="ic" value="replace"> Replace app costs with file costs</label>
        <label class="check"><input type="radio" name="ic" value="ignore"> Ignore costs in the file</label>
      </div>
      <p class="muted small">A cost of $0 or blank is treated as <b>missing</b> (flagged), never as a real $0 cost. Retail price is stored for reference only.</p>
      <h3>Preview</h3><div class="preview-table" id="i-prev"></div>
      <div id="i-plan" class="plan"></div>`,
    actions: `<button class="btn" data-x>Cancel</button><button class="btn primary" data-go-import>Import</button>`,
    onMount(el, api) {
      const draw = () => {
        const sample = parsed.rows.slice(0, 5);
        const keys = ['name', 'barcode', 'sku', 'category', 'price', 'cost'];
        el.querySelector('#i-prev').innerHTML = `<table><thead><tr>${keys.map((k) => `<th>${FIELDS.find((f) => f.key === k).label}</th>`).join('')}</tr></thead><tbody>${sample.map((row) => `<tr>${keys.map((k) => `<td>${mapping[k] >= 0 ? esc(row[mapping[k]] ?? '') : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        if (mapping.name < 0 && mapping.barcode < 0) { el.querySelector('#i-plan').innerHTML = '<div class="notice-inline bad">Choose at least the Product name or Barcode column.</div>'; return null; }
        const plan = planImport(parsed.rows, mapping, { costMode });
        el.querySelector('#i-plan').innerHTML = `<div class="sum-grid">
          <div><span class="muted small">New products</span><b>${plan.adds.length}</b></div>
          <div><span class="muted small">Updated</span><b>${plan.updates.length}</b></div>
          <div><span class="muted small">Unchanged</span><b>${plan.unchanged}</b></div>
          <div><span class="muted small">Missing cost</span><b class="${plan.missingCost ? 'warn-text' : ''}">${plan.missingCost}</b></div></div>
          ${plan.dupInFile ? `<p class="muted small">${plan.dupInFile} duplicate row(s) in the file were merged (no duplicate products created).</p>` : ''}
          ${plan.skipped.length ? `<p class="muted small">${plan.skipped.length} empty row(s) skipped.</p>` : ''}`;
        return plan;
      };
      let plan = draw();
      el.querySelectorAll('.map-grid select').forEach((s) => s.onchange = () => { mapping[s.dataset.k] = +s.value; plan = draw(); });
      el.querySelector('#i-cost').onchange = (e) => { costMode = e.target.value; plan = draw(); };
      el.querySelector('[data-x]').onclick = () => api.close();
      el.querySelector('[data-go-import]').onclick = async () => {
        if (!plan) return;
        const b = el.querySelector('[data-go-import]');
        b.disabled = true; b.textContent = 'Importing…';
        try {
          const n = await applyImport(plan);
          api.close();
          toast(`✓ Imported: ${plan.adds.length} new, ${plan.updates.length} updated${n ? '' : ' (no changes)'}`);
          render();
        } catch (e) { errorToast(e); b.disabled = false; b.textContent = 'Import'; }
      };
    },
  });
}

// ---------------- Inventory lifecycle ----------------
function newInventoryFlow() {
  const open = S.inventories.find((i) => i.status === 'open');
  if (open) {
    confirmBox(`The ${open.year} inventory is still open. Finalize it first so its quantities and costs are preserved, then start the new year.`, { title: 'Finish current inventory first', ok: `Finalize ${open.year}…` })
      .then(async (yes) => { if (yes) { if (S.inv !== open) await M.setActive(open); finalizeFlow(); } });
    return;
  }
  const last = S.inventories[0];
  const year = last ? Math.max(last.year + 1, M.suggestedYear()) : M.suggestedYear();
  openSheet({
    title: 'Start a new inventory', cls: 'small',
    body: `<label class="field"><span>Inventory year</span><input id="n-year" type="number" inputmode="numeric" value="${year}"></label>
      <ul class="bullets"><li>Your product catalog and wholesale costs are kept.</li><li>Every product starts as <b>Not counted</b>.</li><li>Previous years' finalized reports stay unchanged.</li></ul>`,
    actions: `<button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Start inventory</button>`,
    onMount(el, api) {
      el.querySelector('[data-x]').onclick = () => api.close();
      el.querySelector('[data-ok]').onclick = async () => {
        const y = parseInt(el.querySelector('#n-year').value, 10);
        if (!(y > 1990 && y < 2200)) { toast('Enter a valid year', 'bad'); return; }
        if (S.inventories.some((i) => i.year === y) && !(await confirmBox(`An inventory for ${y} already exists. Create another one?`, { ok: 'Create' }))) return;
        await M.createInventory(y);
        st.last = null; st.recent = [];
        api.close();
        toast(`✓ ${y} inventory started`);
        go('home');
      };
    },
  });
}

function finalizeFlow() {
  if (!M.canCount()) return;
  const sum = M.summarize(M.liveLines());
  openSheet({
    title: `Finalize ${S.inv.year} inventory`,
    body: `
      <div class="sum-grid"><div><span class="muted small">Total value</span><b class="big">${money(sum.totalValue)}</b></div>
      <div><span class="muted small">Counted</span><b>${sum.counted} / ${sum.products}</b></div></div>
      ${sum.uncounted ? `<div class="warn-row"><div>⚠️ <b>${sum.uncounted}</b> product(s) not counted.</div><button class="btn small" data-rev="uncounted">Review</button></div>
        <label class="check strong"><input type="checkbox" id="f-zero"> Mark the ${sum.uncounted} uncounted product(s) as <b>zero</b> (not in stock)</label>` : ''}
      ${sum.missingCost ? `<div class="warn-row"><div>⚠️ <b>${sum.missingCost}</b> product(s) on hand have no wholesale cost. They will be marked MISSING and excluded from totals.</div><button class="btn small" data-rev="missing">Review</button></div>` : ''}
      ${sum.needsId ? `<div class="warn-row"><div>❓ <b>${sum.needsId}</b> unidentified product(s).</div><button class="btn small" data-rev="needsid">Review</button></div>` : ''}
      ${!sum.uncounted && !sum.missingCost ? '<div class="ok-note">✓ Everything is counted and costed.</div>' : ''}
      <label class="field"><span>Count date (date of physical inventory)</span><input type="date" id="f-date" value="${todayISO()}"></label>
      <p class="muted small">Finalizing saves a permanent snapshot of quantities and costs for ${S.inv.year}. Later product edits will not change it. You can reopen it for corrections if needed.</p>`,
    actions: `<button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Finalize</button>`,
    onMount(el, api) {
      el.querySelector('[data-x]').onclick = () => api.close();
      el.querySelectorAll('[data-rev]').forEach((b) => b.onclick = () => { api.close(); go('products', { filter: b.dataset.rev, cat: '', search: '' }); });
      el.querySelector('[data-ok]').onclick = async () => {
        const z = el.querySelector('#f-zero');
        try {
          const inv = await M.finalize({ markUncountedZero: !!(z && z.checked), countDate: el.querySelector('#f-date').value || null });
          api.close();
          toast(`✓ ${inv.year} inventory finalized`);
          st.report.invId = inv.id;
          go('reports');
        } catch (e) { errorToast(e); }
      };
    },
  });
}

// ---------------- Backup ----------------
async function backupFlow() {
  try {
    const obj = await M.exportBackup();
    const d = new Date();
    const name = `LaPerlaJarocha-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`;
    const s = fileOffer(new Blob([JSON.stringify(obj)], { type: 'application/json' }), name, 'application/json', 'Backup ready');
    await M.setSetting('lastBackupAt', Date.now());
    s.onClose = () => { if (st.view === 'home' || st.view === 'more') render(); };
  } catch (e) { errorToast(e); }
}
async function restoreFlow() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  try {
    const obj = JSON.parse(await file.text());
    const info = M.validateBackup(obj);
    const ok = await confirmBox(`Restore backup from <b>${info.exportedAt ? fmtDateTime(info.exportedAt) : 'unknown date'}</b>?<br>${info.products} products · ${info.inventories} inventories · ${info.counts} counts.<br><br><b>This replaces all data currently on this device.</b>`, { ok: 'Replace & restore', danger: true });
    if (!ok) return;
    stopCamera();
    await M.restoreBackup(obj);
    st.last = null; st.recent = []; st.report.invId = null;
    toast('✓ Backup restored');
    go('home');
  } catch (e) { errorToast(e); }
}

function helpSheet() {
  openSheet({
    title: 'Help & limitations', cls: 'wide',
    body: `<div class="help">
    <h3>Counting</h3><ul class="bullets">
      <li><b>Camera:</b> Scan tab › Start camera. Hold the barcode flat inside the box, 4–8 inches away. Each successful read beeps and adds one.</li>
      <li><b>Same product again:</b> move it out of view about 1 second, then back (adjustable in Settings). Or tap <b>+1</b> / <b>Qty…</b>.</li>
      <li><b>Bluetooth scanner</b> (HID keyboard mode): pair it in iPhone Settings › Bluetooth, open the app and scan on any screen — no tapping needed.</li>
      <li><b>Many units:</b> choose “Ask qty” or tap <b>Qty…</b> after a scan, then Add or Set total. Count by cases once “Units per case” is set.</li>
      <li><b>Mistake?</b> Tap <b>Undo</b> (repeatable).</li>
      <li><b>Unknown barcodes</b> are counted right away as “Unidentified item”. Identify them later from Home › Need ID.</li></ul>
    <h3>Limitations</h3><ul class="bullets">
      <li>Data is stored only on this device (in the app's private storage). Deleting the Home Screen app, or clearing Safari website data, erases it — <b>download backups regularly</b>.</li>
      <li>Install the app to the Home Screen: iOS protects installed apps' data from the automatic 7-day cleanup that applies to websites in Safari.</li>
      <li>Each device has its own separate data. Use Backup → Restore to move data between your iPhone and iPad (no live sync).</li>
      <li>Camera scanning reads UPC-A, UPC-E, EAN-13, EAN-8 and Code 128 barcodes. Damaged, very small or curved barcodes may need the Bluetooth scanner or typing.</li>
      <li>iOS may ask for camera permission again after the app is restarted.</li>
      <li>Beeps follow the silent switch unless you enable “Beep even when the silent switch is on”.</li>
      <li>Online lookup uses the free Open Food Facts database; many products (especially local brands) will not be found.</li>
      <li>Printing needs an AirPrint printer on the same Wi-Fi. You can also save the PDF and print it from any computer.</li></ul>
    </div>`,
  });
}

// ---------------- Global events ----------------
const MOUNT = { scan: mountScan, products: mountProducts, reports: mountReports, more: mountMore };

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-go],[data-act]');
  if (!t || t.closest('#print-root')) return;
  if (t.tagName === 'A') e.preventDefault();
  try {
    if (t.dataset.go) {
      go(t.dataset.go, { filter: t.dataset.filter, cat: t.dataset.cat !== undefined ? t.dataset.cat : (t.dataset.filter ? '' : undefined), search: t.dataset.filter ? '' : undefined });
      return;
    }
    const pid = t.dataset.pid;
    switch (t.dataset.act) {
      case 'import': return importFlow();
      case 'new-inv': return newInventoryFlow();
      case 'finalize': return finalizeFlow();
      case 'reopen': {
        const inv = S.inv;
        if (await confirmBox(`Reopen the ${inv.year} inventory for corrections? Its saved snapshot is replaced when you finalize again (using current product costs).`, { ok: 'Reopen' })) { await M.reopen(inv); toast(`${inv.year} reopened`); go('home'); }
        return;
      }
      case 'backup': return backupFlow();
      case 'restore': return restoreFlow();
      case 'help': return helpSheet();
      case 'undo': return doUndo();
      case 'q': return quickCount(pid, t.dataset.op === 'case' ? { type: 'case' } : { type: 'add', n: +t.dataset.op });
      case 'qty': return qtyDialog(S.byId.get(pid));
      case 'zero': await M.applyCount(pid, { type: 'set', n: 0 }); beep('ok'); return renderList();
      case 'zero-all': {
        const list = filteredProducts();
        if (!(await confirmBox(`Set ${list.length} product(s) to quantity 0 (counted, not in stock)?`, { ok: 'Set to zero' }))) return;
        for (const p of list) if (M.getQty(p.id) === null) await M.applyCount(p.id, { type: 'set', n: 0 });
        toast(`✓ ${list.length} marked as zero`); return renderList();
      }
      case 'edit': { const p = S.byId.get(pid); if (p) productEditor(p); return; }
      case 'add-product': {
        const p = M.newProduct({ category: st.cat || 'Uncategorized' });
        if (/^\d{6,}$/.test(st.search.trim())) p.barcodes = [st.search.trim()];
        return productEditor(p, { isNew: true });
      }
      case 'more': st.limit += 300; return renderList();
      case 'print': return showPrintPreview();
      case 'pdf': return downloadPDF();
      case 'xlsx': return downloadXLSX();
      case 'export-catalog': {
        const rows = [['Name', 'Category', 'Barcodes', 'SKU', 'Retail Price', 'Wholesale Unit Cost', 'Case Price', 'Units Per Case', 'Needs ID']];
        for (const p of S.products) rows.push([p.name, p.category, (p.barcodes || []).join(' '), p.sku, p.retailPrice ?? '', p.costMode === 'case' ? '' : (p.unitCost ?? ''), p.caseCost ?? '', p.unitsPerCase ?? '', p.needsId ? 'yes' : '']);
        return fileOffer(new Blob(['﻿' + toCSV(rows)], { type: 'text/csv' }), `LaPerlaJarocha-catalog-${todayISO()}.csv`, 'text/csv', 'Catalog export ready');
      }
      case 'inv-report': st.report.invId = t.dataset.id; return go('reports');
      case 'inv-activate': { const inv = S.inventories.find((i) => i.id === t.dataset.id); await M.setActive(inv); st.last = null; st.recent = []; toast(`${inv.year} is now the active inventory`); return render(); }
      case 'inv-delete': {
        const inv = S.inventories.find((i) => i.id === t.dataset.id);
        if (await confirmBox(`Permanently delete the ${inv.year} inventory (${inv.status === 'final' ? 'finalized' : 'open'}) and all its counts? Products are kept. This cannot be undone.`, { ok: 'Delete inventory', danger: true })) {
          await M.deleteInventory(inv); toast('Inventory deleted'); render();
        }
        return;
      }
    }
  } catch (err) { errorToast(err); }
});

// Bluetooth (HID keyboard) barcode scanners: fast keystrokes ending with Enter/Tab
const kb = { buf: '', last: 0, first: 0 };
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const tag = t && t.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const now = performance.now();
  if (e.key === 'Enter' || e.key === 'Tab') {
    const code = kb.buf;
    const fast = code.length >= 3 && (now - kb.last) < 300 && (kb.last - kb.first) / Math.max(1, code.length - 1) < 60;
    kb.buf = '';
    kb.first = 0;
    if (fast) {
      e.preventDefault();
      if (st.sheets || $('#print-root').classList.contains('show')) { beep('err'); toast('Close the open window to keep scanning.', 'bad'); return; }
      handleScan(code, 'hid');
    }
    return;
  }
  if (e.key && e.key.length === 1) {
    if (!kb.buf || now - kb.last > 150) { kb.buf = ''; kb.first = now; }
    kb.buf += e.key; kb.last = now;
    if (e.key === ' ') e.preventDefault();
  }
});

// ---------------- Boot ----------------
async function boot() {
  try {
    await M.load();
  } catch (e) {
    $('#view').innerHTML = `<section class="card"><h2>Storage problem</h2><p>${esc(e.message)}</p><p class="muted small">If you are in Private Browsing mode, switch to normal mode.</p></section>`;
    return;
  }
  applyAudioSession();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const start = (location.hash || '').slice(1);
  go(VIEWS[start] ? start : 'home');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
  window.addEventListener('online', () => toast('Back online'));
  window.addEventListener('offline', () => toast('Offline — everything keeps working (except online lookups)'));
  document.addEventListener('visibilitychange', () => { if (document.hidden && st.camOn) stopCamera(); });
  window.__appReady = true;
}
boot();
