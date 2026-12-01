// Dependency-free 1D barcode decoder: UPC-A, EAN-13, EAN-8, UPC-E, Code 128.
// Works on camera frames (ImageData). Uses sub-pixel edge detection + checksum validation.

const LW = [[3,2,1,1],[2,2,2,1],[2,1,2,2],[1,4,1,1],[1,1,3,2],[1,2,3,1],[1,1,1,4],[1,3,1,2],[1,2,1,3],[3,1,1,2]];
const GW = LW.map((p) => p.slice().reverse());
const EAN_FIRST = { LLLLLL: 0, LLGLGG: 1, LLGGLG: 2, LLGGGL: 3, LGLLGG: 4, LGGLLG: 5, LGGGLL: 6, LGLGLG: 7, LGLGGL: 8, LGGLGL: 9 };
const UPCE_NS0 = ['GGGLLL','GGLGLL','GGLLGL','GGLLLG','GLGGLL','GLLGGL','GLLLGG','GLGLGL','GLGLLG','GLLGLG'];

export const C128 = ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411141','211412','211214','211232','233111'].map((s) => s.split('').map(Number));

const MAX_DIGIT_ERR = 1.5;  // sum of |module deviations| over 4 elements
const MAX_C128_ERR = 2.2;

export function checksumOK(digits) {
  let sum = 0;
  for (let i = digits.length - 1, w = 1; i >= 0; i--, w = w === 1 ? 3 : 1) sum += digits[i] * w;
  return sum % 10 === 0;
}

export function expandUPCE(code) {
  // code: 8 digits NS + 6 + check -> 12-digit UPC-A
  const ns = code[0], d = code.slice(1, 7), ck = code[7];
  const last = d[5];
  let m;
  if ('012'.includes(last)) m = d[0] + d[1] + last + '0000' + d[2] + d[3] + d[4];
  else if (last === '3') m = d[0] + d[1] + d[2] + '00000' + d[3] + d[4];
  else if (last === '4') m = d[0] + d[1] + d[2] + d[3] + '00000' + d[4];
  else m = d[0] + d[1] + d[2] + d[3] + d[4] + '0000' + last;
  return ns + m + ck;
}

function err(runs, p, pat, modules) {
  let s = 0;
  for (let j = 0; j < pat.length; j++) s += runs[p + j];
  const k = modules / s;
  let e = 0;
  for (let j = 0; j < pat.length; j++) e += Math.abs(runs[p + j] * k - pat[j]);
  return e;
}

function sumRuns(runs, p, n) { let s = 0; for (let j = 0; j < n; j++) s += runs[p + j]; return s; }

function guardOK(runs, p, n, mod) {
  for (let j = 0; j < n; j++) {
    const r = runs[p + j] / mod;
    if (r < 0.4 || r > 2.2) return false;
  }
  const s = sumRuns(runs, p, n) / mod;
  return s > n * 0.6 && s < n * 1.6;
}

function digitLG(runs, p, mod) {
  const s = sumRuns(runs, p, 4);
  if (s < mod * 7 * 0.55 || s > mod * 7 * 1.6) return null;
  let best = 99, bd = -1, bp = 'L';
  for (let d = 0; d < 10; d++) {
    const eL = err(runs, p, LW[d], 7);
    if (eL < best) { best = eL; bd = d; bp = 'L'; }
    const eG = err(runs, p, GW[d], 7);
    if (eG < best) { best = eG; bd = d; bp = 'G'; }
  }
  return best <= MAX_DIGIT_ERR ? { d: bd, par: bp, mod: s / 7 } : null;
}
function digitR(runs, p, mod) {
  const s = sumRuns(runs, p, 4);
  if (s < mod * 7 * 0.55 || s > mod * 7 * 1.6) return null;
  let best = 99, bd = -1;
  for (let d = 0; d < 10; d++) {
    const e = err(runs, p, LW[d], 7);
    if (e < best) { best = e; bd = d; }
  }
  return best <= MAX_DIGIT_ERR ? { d: bd, mod: s / 7 } : null;
}

function quietAfter(runs, p, mod, minMods) {
  if (p >= runs.length) return false;
  return runs[p] >= mod * minMods || p === runs.length - 1 && runs[p] >= mod * 2;
}

function tryEAN13(runs, i, mod0) {
  if (i + 59 >= runs.length) return null;
  let p = i + 3, mod = mod0;
  const digits = [], par = [];
  for (let k = 0; k < 6; k++) {
    const r = digitLG(runs, p, mod); if (!r) return null;
    digits.push(r.d); par.push(r.par); mod = r.mod; p += 4;
  }
  if (!guardOK(runs, p, 5, mod)) return null;
  p += 5;
  for (let k = 0; k < 6; k++) {
    const r = digitR(runs, p, mod); if (!r) return null;
    digits.push(r.d); mod = r.mod; p += 4;
  }
  if (!guardOK(runs, p, 3, mod)) return null;
  if (!quietAfter(runs, p + 3, mod, 3)) return null;
  const first = EAN_FIRST[par.join('')];
  if (first === undefined) return null;
  const all = [first, ...digits];
  if (!checksumOK(all)) return null;
  const s = all.join('');
  return first === 0 ? { format: 'upc_a', text: s.slice(1) } : { format: 'ean_13', text: s };
}

function tryEAN8(runs, i, mod0) {
  if (i + 43 >= runs.length) return null;
  let p = i + 3, mod = mod0;
  const digits = [];
  for (let k = 0; k < 4; k++) {
    const r = digitLG(runs, p, mod); if (!r || r.par !== 'L') return null;
    digits.push(r.d); mod = r.mod; p += 4;
  }
  if (!guardOK(runs, p, 5, mod)) return null;
  p += 5;
  for (let k = 0; k < 4; k++) {
    const r = digitR(runs, p, mod); if (!r) return null;
    digits.push(r.d); mod = r.mod; p += 4;
  }
  if (!guardOK(runs, p, 3, mod)) return null;
  if (!quietAfter(runs, p + 3, mod, 3)) return null;
  if (!checksumOK(digits)) return null;
  return { format: 'ean_8', text: digits.join('') };
}

function tryUPCE(runs, i, mod0) {
  if (i + 33 >= runs.length) return null;
  let p = i + 3, mod = mod0;
  const digits = [], par = [];
  for (let k = 0; k < 6; k++) {
    const r = digitLG(runs, p, mod); if (!r) return null;
    digits.push(r.d); par.push(r.par); mod = r.mod; p += 4;
  }
  if (!guardOK(runs, p, 6, mod)) return null;
  if (!quietAfter(runs, p + 6, mod, 3)) return null;
  const ps = par.join('');
  for (let ns = 0; ns <= 1; ns++) {
    for (let ck = 0; ck < 10; ck++) {
      let pat = UPCE_NS0[ck];
      if (ns === 1) pat = pat.replace(/[LG]/g, (c) => (c === 'L' ? 'G' : 'L'));
      if (pat === ps) {
        const code = ns + digits.join('') + ck;
        const upca = expandUPCE(code);
        if (checksumOK(upca.split('').map(Number))) return { format: 'upc_e', text: code, alt: upca };
      }
    }
  }
  return null;
}

function decodeUPCEAN(runs) {
  for (let i = 1; i + 33 < runs.length; i += 2) {
    const mod = (runs[i] + runs[i + 1] + runs[i + 2]) / 3;
    if (mod <= 0.5) continue;
    if (runs[i] < mod * 0.5 || runs[i] > mod * 1.7 || runs[i + 1] < mod * 0.5 || runs[i + 1] > mod * 1.7 || runs[i + 2] < mod * 0.5 || runs[i + 2] > mod * 1.7) continue;
    if (runs[i - 1] < mod * 3) continue; // quiet zone
    const r = tryEAN13(runs, i, mod) || tryUPCE(runs, i, mod) || tryEAN8(runs, i, mod);
    if (r) return r;
  }
  return null;
}

function c128Match(runs, p) {
  let best = 99, bi = -1;
  for (let k = 0; k < C128.length; k++) {
    const e = err(runs, p, C128[k], 11);
    if (e < best) { best = e; bi = k; }
  }
  return best <= MAX_C128_ERR ? bi : -1;
}

function decodeC128Values(vals) {
  const start = vals[0];
  let set = start === 103 ? 'A' : start === 104 ? 'B' : 'C';
  let out = '', shift = false;
  for (let k = 1; k < vals.length; k++) {
    const v = vals[k];
    const cur = shift ? (set === 'A' ? 'B' : 'A') : set;
    shift = false;
    if (cur === 'C') {
      if (v < 100) out += String(v).padStart(2, '0');
      else if (v === 100) set = 'B';
      else if (v === 101) set = 'A';
      continue;
    }
    if (v < 96) {
      const code = cur === 'A' ? (v < 64 ? v + 32 : v - 64) : v + 32;
      if (code >= 32) out += String.fromCharCode(code);
    } else if (v === 98) shift = true;
    else if (v === 99) set = 'C';
    else if (v === 100 && cur === 'A') set = 'B';
    else if (v === 101 && cur === 'B') set = 'A';
  }
  return out;
}

function decodeCode128(runs) {
  for (let i = 1; i + 6 * 3 + 7 < runs.length; i += 2) {
    const s = sumRuns(runs, i, 6);
    const mod = s / 11;
    if (mod <= 0.5) continue;
    if (runs[i - 1] < mod * 4) continue;
    const st = c128Match(runs, i);
    if (st < 103 || st > 105) continue;
    const vals = [st];
    let p = i + 6, ok = false, m = mod;
    while (p + 7 <= runs.length) {
      const ss = sumRuns(runs, p, 6);
      if (ss < m * 11 * 0.6 || ss > m * 11 * 1.5) break;
      const v = c128Match(runs, p);
      if (v < 0) break;
      m = ss / 11;
      if (v === 106) {
        const term = runs[p + 6] / m;
        if (term > 1 && term < 3.2 && quietAfter(runs, p + 7, m, 4)) ok = true;
        break;
      }
      vals.push(v);
      p += 6;
      if (vals.length > 60) break;
    }
    if (!ok || vals.length < 3) continue;
    const check = vals.pop();
    let sum = vals[0];
    for (let k = 1; k < vals.length; k++) sum += vals[k] * k;
    if (sum % 103 !== check) continue;
    const text = decodeC128Values(vals);
    if (text.length >= 3) return { format: 'code_128', text };
  }
  return null;
}

/** Convert a grayscale line (Float32Array) into alternating runs starting with a SPACE. */
export function toRuns(v, smooth = true) {
  const n = v.length;
  if (n < 40) return null;
  let s = v;
  if (smooth) {
    s = new Float32Array(n);
    s[0] = v[0]; s[n - 1] = v[n - 1];
    for (let x = 1; x < n - 1; x++) s[x] = (v[x - 1] + 2 * v[x] + v[x + 1]) * 0.25;
  }
  let gmin = 255, gmax = 0;
  for (let x = 0; x < n; x++) { if (s[x] < gmin) gmin = s[x]; if (s[x] > gmax) gmax = s[x]; }
  if (gmax - gmin < 28) return null;
  const B = 24, nb = Math.ceil(n / B);
  const bmin = new Float32Array(nb), bmax = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    let mn = 255, mx = 0;
    for (let x = b * B; x < Math.min(n, (b + 1) * B); x++) { if (s[x] < mn) mn = s[x]; if (s[x] > mx) mx = s[x]; }
    bmin[b] = mn; bmax[b] = mx;
  }
  const thr = new Float32Array(nb);
  const gmid = (gmin + gmax) / 2, grange = gmax - gmin;
  const R = 3;
  for (let b = 0; b < nb; b++) {
    let mn = 255, mx = 0;
    for (let k = Math.max(0, b - R); k <= Math.min(nb - 1, b + R); k++) { if (bmin[k] < mn) mn = bmin[k]; if (bmax[k] > mx) mx = bmax[k]; }
    thr[b] = mx - mn < grange * 0.35 ? gmid : (mn + mx) / 2;
  }
  const T = (x) => {
    const f = x / B - 0.5;
    const b0 = Math.max(0, Math.min(nb - 1, Math.floor(f)));
    const b1 = Math.min(nb - 1, b0 + 1);
    const t = Math.max(0, Math.min(1, f - b0));
    return thr[b0] * (1 - t) + thr[b1] * t;
  };
  const runs = [];
  let prevT = T(0);
  let black = s[0] < prevT;
  if (black) runs.push(0);
  let lastEdge = 0;
  for (let x = 1; x < n; x++) {
    const t = T(x);
    const c = s[x] < t;
    if (c !== black) {
      const a = s[x - 1] - prevT, b = s[x] - t;
      const frac = a === b ? 0.5 : Math.max(0, Math.min(1, a / (a - b)));
      const edge = x - 1 + frac;
      runs.push(edge - lastEdge);
      lastEdge = edge; black = c;
    }
    prevT = t;
  }
  runs.push(n - lastEdge);
  if (runs.length % 2 === 0) runs.push(0); // ensure ends with a space
  return runs;
}

export function decodeRuns(runs) {
  return decodeUPCEAN(runs) || decodeCode128(runs);
}

function tryRuns(runs) {
  if (!runs || runs.length < 25) return null;
  return decodeRuns(runs) || decodeRuns(runs.slice().reverse());
}
export function decodeLine(v) {
  return tryRuns(toRuns(v, true)) || tryRuns(toRuns(v, false));
}

function rowLine(data, w, h, y, x0, x1) {
  const out = new Float32Array(x1 - x0);
  const y0 = Math.max(0, y - 1), y2 = Math.min(h - 1, y + 1);
  for (let x = x0; x < x1; x++) {
    let acc = 0;
    for (const yy of [y0, y, y2]) {
      const i = (yy * w + x) * 4;
      acc += data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29;
    }
    out[x - x0] = acc / (256 * 3);
  }
  return out;
}
function colLine(data, w, h, x, y0, y1) {
  const out = new Float32Array(y1 - y0);
  const xa = Math.max(0, x - 1), xb = Math.min(w - 1, x + 1);
  for (let y = y0; y < y1; y++) {
    let acc = 0;
    for (const xx of [xa, x, xb]) {
      const i = (y * w + xx) * 4;
      acc += data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29;
    }
    out[y - y0] = acc / (256 * 3);
  }
  return out;
}

/**
 * Scan an ImageData-like object. Returns [{text, format, votes, alt}] sorted by votes.
 * opts: { lines: number of scan lines, vertical: also scan columns }
 */
export function scanImage(img, opts = {}) {
  const { data, width: w, height: h } = img;
  const nLines = opts.lines || 16;
  const votes = new Map();
  const add = (r) => {
    if (!r) return;
    const k = r.text;
    const e = votes.get(k);
    if (e) e.votes++; else votes.set(k, { ...r, votes: 1 });
  };
  for (let k = 0; k < nLines; k++) {
    const y = Math.round(h * (0.12 + 0.76 * (k / Math.max(1, nLines - 1))));
    add(decodeLine(rowLine(data, w, h, y, 0, w)));
  }
  if (opts.vertical) {
    for (let k = 0; k < nLines; k++) {
      const x = Math.round(w * (0.12 + 0.76 * (k / Math.max(1, nLines - 1))));
      add(decodeLine(colLine(data, w, h, x, 0, h)));
    }
  }
  return Array.from(votes.values()).sort((a, b) => b.votes - a.votes);
}
