// Minimal .xlsx reader & writer (no external libraries).
import { readZipEntries, unzipEntry, writeZip } from './zip.js';

const xmlEsc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function colIndex(ref) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}
export function colName(i) {
  let s = '';
  i++;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

function numToString(v) {
  const n = Number(v);
  if (!isFinite(n)) return String(v);
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return n.toFixed(0);
  return String(n);
}

function textOf(el) {
  // Concatenate <t> text, ignoring phonetic runs (<rPh>)
  let s = '';
  const walk = (node) => {
    for (const c of node.childNodes) {
      if (c.nodeType !== 1) continue;
      const ln = c.localName;
      if (ln === 'rPh' || ln === 'phoneticPr') continue;
      if (ln === 't') s += c.textContent;
      else walk(c);
    }
  };
  walk(el);
  return s;
}

/** Returns [{name, rows: string[][]}] */
export async function readXlsx(u8) {
  const entries = readZipEntries(u8);
  const lower = {};
  for (const k of Object.keys(entries)) lower[k.toLowerCase()] = entries[k];
  const getText = async (p) => {
    const e = entries[p] || lower[p.toLowerCase()];
    if (!e) return null;
    return new TextDecoder().decode(await unzipEntry(e));
  };
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const wbXml = await getText('xl/workbook.xml');
  if (!wbXml) throw new Error('This does not look like an Excel workbook (.xlsx).');
  const wb = parse(wbXml);
  const relsXml = await getText('xl/_rels/workbook.xml.rels');
  const relMap = {};
  if (relsXml) {
    for (const r of parse(relsXml).getElementsByTagName('Relationship')) relMap[r.getAttribute('Id')] = r.getAttribute('Target');
  }
  const shared = [];
  const ssXml = await getText('xl/sharedStrings.xml');
  if (ssXml) for (const si of parse(ssXml).getElementsByTagName('si')) shared.push(textOf(si));

  const sheets = [];
  const sheetEls = wb.getElementsByTagName('sheet');
  for (let si = 0; si < sheetEls.length; si++) {
    const s = sheetEls[si];
    const name = s.getAttribute('name');
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let target = relMap[rid] || `worksheets/sheet${si + 1}.xml`;
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    const xml = await getText(target);
    if (!xml) continue;
    const doc = parse(xml);
    const rows = [];
    for (const row of doc.getElementsByTagName('row')) {
      const rIdx = parseInt(row.getAttribute('r'), 10) - 1;
      const ri = isNaN(rIdx) ? rows.length : rIdx;
      const arr = [];
      let nextCol = 0;
      for (const c of row.getElementsByTagName('c')) {
        const ref = c.getAttribute('r');
        const ci = ref ? colIndex(ref) : nextCol;
        nextCol = ci + 1;
        const t = c.getAttribute('t');
        const vEl = c.getElementsByTagName('v')[0];
        let val = '';
        if (t === 's') val = vEl ? (shared[parseInt(vEl.textContent, 10)] ?? '') : '';
        else if (t === 'inlineStr') { const is = c.getElementsByTagName('is')[0]; val = is ? textOf(is) : ''; }
        else if (t === 'str' || t === 'e') val = vEl ? vEl.textContent : '';
        else if (t === 'b') val = vEl ? (vEl.textContent === '1' ? 'TRUE' : 'FALSE') : '';
        else val = vEl ? numToString(vEl.textContent) : '';
        arr[ci] = val;
      }
      for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = '';
      rows[ri] = arr;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name, rows });
  }
  return sheets;
}

// ---------------- Writer ----------------
// Style ids (cellXfs index):
export const ST = { DEFAULT: 0, BOLD: 1, MONEY: 2, BOLD_MONEY: 3, TEXT: 4, TITLE: 5, RED: 6, HEADER: 7, QTY: 8, BOLD_QTY: 9, SUBTITLE: 10, MONEY4: 11 };

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.###"/><numFmt numFmtId="166" formatCode="&quot;$&quot;#,##0.00##"/></numFmts>
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFB00020"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="12"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/**
 * sheets: [{ name, rows: [[cell]], colWidths: [number], freezeRow, printTitleRow, footer }]
 * cell: null | string | number | { v, s } (s = style id). Strings are always stored as text (keeps leading zeros).
 */
export function writeXlsx(sheets) {
  const files = [];
  const sheetEntries = sheets.map((sh, i) => {
    const rowsXml = sh.rows.map((row, ri) => {
      if (!row || !row.length) return `<row r="${ri + 1}"/>`;
      const cells = row.map((cell, ci) => {
        if (cell === null || cell === undefined || cell === '') return '';
        const ref = colName(ci) + (ri + 1);
        let v = cell, s = 0;
        if (typeof cell === 'object') { v = cell.v; s = cell.s || 0; }
        if (v === null || v === undefined || v === '') return s ? `<c r="${ref}" s="${s}"/>` : '';
        if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
        return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      }).join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join('');
    const cols = sh.colWidths ? `<cols>${sh.colWidths.map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const pane = sh.freezeRow ? `<pane ySplit="${sh.freezeRow}" topLeftCell="A${sh.freezeRow + 1}" activePane="bottomLeft" state="frozen"/>` : '';
    const footer = xmlEsc(sh.footer || '&LGenerated by LP Inventory&CPage &P of &N');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"${i === 0 ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowsXml}</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="1" orientation="portrait" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>${footer}</oddFooter></headerFooter></worksheet>`;
    files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml });
    return sh;
  });
  const safeName = (n) => String(n).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
  const defined = sheets.map((sh, i) => sh.printTitleRow
    ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${safeName(sh.name).replace(/'/g, "''")}'!$${sh.printTitleRow}:$${sh.printTitleRow}</definedName>` : '').join('');
  files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheetEntries.map((sh, i) => `<sheet name="${xmlEsc(safeName(sh.name))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ''}</workbook>` });
  files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
  files.push({ name: 'xl/styles.xml', data: STYLES_XML });
  files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
  files.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` });
  // [Content_Types].xml first is conventional
  files.unshift(files.pop());
  return writeZip(files);
}
