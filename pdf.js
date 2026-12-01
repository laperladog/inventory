// Minimal PDF writer (US Letter, Helvetica). No external libraries.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
// WinAnsi specials outside Latin-1
const WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
const SPECIAL_W = { 0x80: 556, 0x82: 222, 0x84: 333, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x99: 1000, 0xa0: 278, 0xb0: 400, 0xbf: 611, 0xa1: 333 };

function charCode(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c < 127) return c;
  if (WIN[ch]) return WIN[ch];
  if (c >= 0xa0 && c <= 0xff) return c;
  return 63; // '?'
}
function charWidth(code, ch, bold) {
  const t = bold ? HELVB : HELV;
  if (code >= 32 && code < 127) return t[code - 32];
  if (SPECIAL_W[code]) return SPECIAL_W[code];
  const base = ch.normalize('NFD')[0];
  const bc = base.charCodeAt(0);
  if (bc >= 32 && bc < 127) return t[bc - 32];
  return 556;
}
export function measure(str, size, bold) {
  let w = 0;
  for (const ch of String(str)) w += charWidth(charCode(ch), ch, bold);
  return (w * size) / 1000;
}
export function fitText(str, size, bold, maxW) {
  str = String(str ?? '');
  if (measure(str, size, bold) <= maxW) return str;
  const ell = '...';
  let lo = 0, hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(str.slice(0, mid) + ell, size, bold) <= maxW) lo = mid; else hi = mid - 1;
  }
  return str.slice(0, lo).trimEnd() + ell;
}
function pdfStr(str) {
  let out = '(';
  for (const ch of String(str)) {
    const c = charCode(ch);
    if (c === 40 || c === 41 || c === 92) out += '\\' + String.fromCharCode(c);
    else if (c < 32 || c > 126) out += '\\' + c.toString(8).padStart(3, '0');
    else out += String.fromCharCode(c);
  }
  return out + ')';
}
const n2 = (v) => (Math.round(v * 100) / 100).toString();
const rgb = (hex) => {
  const h = (hex || '#000000').replace('#', '');
  return [0, 2, 4].map((i) => n2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
};

export class PDFDoc {
  constructor({ title = 'Report', width = 612, height = 792 } = {}) {
    this.title = title; this.W = width; this.H = height; this.pages = [];
  }
  addPage() { const p = { ops: [] }; this.pages.push(p); return p; }
  // Coordinates: x,y from top-left, y = baseline for text
  text(p, x, y, str, { size = 9, bold = false, color = '#000000', align = 'left', w = 0 } = {}) {
    let tx = x;
    if (align !== 'left') {
      const tw = measure(str, size, bold);
      tx = align === 'right' ? x + w - tw : x + (w - tw) / 2;
    }
    p.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${n2(tx)} ${n2(this.H - y)} Td ${pdfStr(str)} Tj ET`);
  }
  rect(p, x, y, w, h, { fill = null, stroke = null, lw = 0.5 } = {}) {
    let op = '';
    if (fill) op += `${rgb(fill)} rg `;
    if (stroke) op += `${rgb(stroke)} RG ${lw} w `;
    op += `${n2(x)} ${n2(this.H - y - h)} ${n2(w)} ${n2(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`;
    p.ops.push(op);
  }
  line(p, x1, y1, x2, y2, { color = '#000000', lw = 0.5 } = {}) {
    p.ops.push(`${rgb(color)} RG ${lw} w ${n2(x1)} ${n2(this.H - y1)} m ${n2(x2)} ${n2(this.H - y2)} l S`);
  }
  async build({ compress = true } = {}) {
    const enc = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
    const canCompress = compress && typeof CompressionStream !== 'undefined';
    const deflate = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const chunks = []; let size = 0; const offsets = [];
    const push = (u) => { chunks.push(u); size += u.length; };
    push(enc('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
    const nPages = this.pages.length;
    const pageObj = (i) => 6 + i * 2;
    const obj = (num, body) => { offsets[num] = size; push(enc(`${num} 0 obj\n`)); body.forEach(push); push(enc('\nendobj\n')); };
    obj(1, [enc('<< /Type /Catalog /Pages 2 0 R >>')]);
    obj(2, [enc(`<< /Type /Pages /Count ${nPages} /Kids [${this.pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`)]);
    obj(3, [enc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')]);
    obj(4, [enc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')]);
    const d = new Date();
    const pd = `D:${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;
    obj(5, [enc(`<< /Title ${pdfStr(this.title)} /Producer (LP Inventory) /CreationDate (${pd}) >>`)]);
    for (let i = 0; i < nPages; i++) {
      let content = enc(this.pages[i].ops.join('\n'));
      let filter = '';
      if (canCompress) { content = await deflate(content); filter = ' /Filter /FlateDecode'; }
      obj(pageObj(i), [enc(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`)]);
      obj(pageObj(i) + 1, [enc(`<< /Length ${content.length}${filter} >>\nstream\n`), content, enc('\nendstream')]);
    }
    const total = 6 + nPages * 2;
    const xref = size;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    x += `trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    push(enc(x));
    const out = new Uint8Array(size);
    let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}
