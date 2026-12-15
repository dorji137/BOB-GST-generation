// Parser for the Mastercard ATM clearing report (T464): fixed-width FHDR / SHDR / FREC / NREC / STRL / FTRL lines.
// Field positions are 1-based, as in the original conversion script.

export const FIELD_POS: Record<string, [number, number]> = {
  'Transaction Date': [19, 6],
  'Card Number': [33, 16],
  'P. Code': [52, 6],
  'Trace Number': [58, 6],
  'MCC': [64, 4],
  'RRN': [71, 12],
  'Terminal': [93, 8],
  'Auth Code': [119, 6],
  'Presentment Currency': [125, 3],
  'Presentment Amount': [129, 12],
  'Access Fees': [155, 8],
  'Settlement Currency': [164, 3],
  'Settlement Amount': [175, 13],
  'Reimbursement Fee': [189, 10],
};

export const AMOUNT_FIELDS = ['Presentment Amount', 'Access Fees', 'Settlement Amount', 'Reimbursement Fee'] as const;

export const OUTPUT_COLUMNS = [
  'Record Type', 'Transaction Date', 'Card Number', 'P. Code', 'Trace Number', 'MCC', 'RRN', 'Terminal', 'Auth Code',
  'Presentment Currency',
  'Presentment Amount C/D', 'Presentment Amount',
  'Access Fees C/D', 'Access Fees',
  'Settlement Currency',
  'Settlement Amount C/D', 'Settlement Amount',
  'Reimbursement Fee C/D', 'Reimbursement Fee',
  'Source File', 'Source Line',
] as const;

export type T464Record = Record<string, string | number | null>;

export interface T464Error { file: string; line: number; recordType: string; error: string; raw: string }

export interface T464Result {
  records: T464Record[];
  errors: T464Error[];
  reportDates: string[];
  frec: number;
  nrec: number;
  fileChecks: { file: string; lines: number; trailerCount: number | null; ok: boolean | null }[];
}

const slice = (line: string, pos: number, len: number) => line.substr(pos - 1, len).trim();

// MMDDYY -> DDMMYY (same as the original script); unchanged if it can't be read as a date
export function formatDate(v: string): string {
  const s = v.trim();
  if (!/^\d{6}$/.test(s)) return s;
  const mm = +s.slice(0, 2), dd = +s.slice(2, 4);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return s;
  return s.slice(2, 4) + s.slice(0, 2) + s.slice(4, 6);
}

export function maskCard(card: string): string {
  const c = card.trim();
  return c.length === 16 ? c.slice(0, 6) + '******' + c.slice(-4) : c;
}

function readAmount(line: string, pos: number, len: number): { raw: string; cd: string; amount: number | null; error: string | null } {
  const start = pos - 1, end = start + len;
  const raw = line.slice(start, end).trim();
  const cd = end < line.length ? line[end].trim().toUpperCase() : '';
  if (!raw) return { raw, cd, amount: null, error: 'Blank amount' };
  const cleaned = raw.replace(/,/g, '').replace(/ /g, '');
  if (!/^\d+$/.test(cleaned)) return { raw, cd, amount: null, error: 'Invalid amount' };
  const value = Number(cleaned) / 100;
  if (cd === 'C') return { raw, cd, amount: Math.abs(value), error: null };
  if (cd === 'D') return { raw, cd, amount: -Math.abs(value), error: null };
  return { raw, cd, amount: null, error: 'Missing or invalid C/D indicator' };
}

export function isT464(text: string): boolean {
  return /^(FHDR|SHDR|FREC|NREC)/m.test(text);
}

export function parseT464(files: { name: string; text: string }[], opts: { maskCards: boolean }): T464Result {
  const res: T464Result = { records: [], errors: [], reportDates: [], frec: 0, nrec: 0, fileChecks: [] };

  for (const f of files) {
    const lines = f.text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    let trailerCount: number | null = null;

    lines.forEach((rawLine, i) => {
      const line = rawLine.replace(/[\r\n]+$/, '');
      const n = i + 1;

      if (line.startsWith('FHDR')) {
        const d = line.slice(4, 10).trim();
        if (d) res.reportDates.push(formatDate(d));
      }
      if (line.startsWith('FTRL')) {
        const m = line.slice(4).match(/(\d{9})\s*$/);
        if (m) trailerCount = parseInt(m[1], 10);
      }

      const type = line.startsWith('FREC') ? 'FREC' : line.startsWith('NREC') ? 'NREC' : null;
      if (!type) return;

      if (line.length < 199) {
        res.errors.push({ file: f.name, line: n, recordType: type, error: 'Record too short; expected at least 199 characters', raw: line });
        return;
      }

      const rec: T464Record = { 'Record Type': type };
      for (const [name, [pos, len]] of Object.entries(FIELD_POS)) {
        if ((AMOUNT_FIELDS as readonly string[]).includes(name)) continue;
        let v = slice(line, pos, len);
        if (name === 'Transaction Date') v = formatDate(v);
        else if (name === 'Card Number' && opts.maskCards) v = maskCard(v);
        rec[name] = v;
      }
      for (const name of AMOUNT_FIELDS) {
        const [pos, len] = FIELD_POS[name];
        const a = readAmount(line, pos, len);
        rec[name + ' Raw'] = a.raw;
        rec[name + ' C/D'] = a.cd;
        rec[name] = a.amount;
        if (a.error) res.errors.push({ file: f.name, line: n, recordType: type, error: `${name}: ${a.error}`, raw: line });
      }
      rec['Source File'] = f.name;
      rec['Source Line'] = n;
      res.records.push(rec);
      if (type === 'FREC') res.frec++; else res.nrec++;
    });

    res.fileChecks.push({ file: f.name, lines: lines.length, trailerCount, ok: trailerCount === null ? null : trailerCount === lines.length });
  }
  return res;
}

const NUM_FMT = '#,##0.00;[Red]\\-#,##0.00';

// Builds the styled Excel report (same layout as the reference output)
export async function buildT464Workbook(r: T464Result): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank of Bhutan - Digital Banking Services Department';
  wb.lastModifiedBy = 'Bank of Bhutan - Digital Banking Services Department';
  wb.title = 'Mastercard Consolidated Transaction Report';
  wb.company = 'Bank of Bhutan';
  const ws = wb.addWorksheet('Mastercard Report');
  const cols = OUTPUT_COLUMNS as readonly string[];

  ws.getCell('A1').value = 'MASTERCARD CONSOLIDATED TRANSACTION REPORT';
  ws.getCell('A1').font = { bold: true, size: 14 };
  const dates = Array.from(new Set(r.reportDates.filter(Boolean))).sort();
  ws.getCell('A2').value = 'Report Date: ' + (dates.length ? dates.join(', ') : 'Not found');
  ws.getCell('A2').font = { bold: true, size: 11 };

  const headerRow = ws.getRow(4);
  cols.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = c;
    cell.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  const dataStart = 5;
  r.records.forEach((rec, ri) => {
    const row = ws.getRow(dataStart + ri);
    cols.forEach((c, ci) => {
      const v = rec[c];
      const cell = row.getCell(ci + 1);
      cell.value = v === '' || v === undefined ? null : v;
      if ((AMOUNT_FIELDS as readonly string[]).includes(c)) cell.numFmt = NUM_FMT;
    });
  });

  const dataEnd = dataStart + r.records.length - 1;
  const totalRow = dataEnd + 1;
  ws.getCell(totalRow, 1).value = 'TOTAL';
  const letter = (n: number) => ws.getColumn(n).letter;
  for (const a of AMOUNT_FIELDS) {
    const n = cols.indexOf(a) + 1;
    const cell = ws.getCell(totalRow, n);
    cell.value = { formula: `SUM(${letter(n)}${dataStart}:${letter(n)}${dataEnd})` };
    cell.numFmt = NUM_FMT;
  }
  for (let n = 1; n <= cols.length; n++) {
    const cell = ws.getCell(totalRow, n);
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAF7' } };
  }

  const s = totalRow + 3;
  ws.getCell(s, 1).value = 'TRANSACTION COUNT SUMMARY';
  ws.getCell(s, 1).font = { bold: true, size: 12 };
  [['FREC Count', r.frec], ['NREC Count', r.nrec], ['Overall Count', r.records.length]].forEach(([k, v], i) => {
    ws.getCell(s + 1 + i, 1).value = k as string;
    ws.getCell(s + 1 + i, 1).font = { bold: true };
    ws.getCell(s + 1 + i, 2).value = v as number;
  });

  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: dataEnd, column: cols.length } };
  cols.forEach((c, i) => {
    // fit each column to its longest value (header included)
    let max = c.length;
    r.records.forEach(rec => {
      const v = rec[c];
      const text = typeof v === 'number' ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v ?? '');
      if (text.length > max) max = text.length;
    });
    ws.getColumn(i + 1).width = Math.min(Math.max(max + 3, 10), 45);
  });

  if (r.errors.length) {
    const es = wb.addWorksheet('Processing Errors');
    const eh = ['Source File', 'Line Number', 'Record Type', 'Error', 'Raw Record'];
    es.addRow(eh).eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC00000' } };
    });
    r.errors.forEach(e => es.addRow([e.file, e.line, e.recordType, e.error, e.raw]));
    es.views = [{ state: 'frozen', ySplit: 1 }];
    es.columns.forEach((col, i) => { col.width = i === 4 ? 60 : 24; });
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// File name: Mastercard_Consolidated_Report-DDMMYYYY (date taken from the report header; a range if several dates)
export function t464FileName(r: T464Result): string {
  const days = Array.from(new Set(r.reportDates.filter(d => /^\d{6}$/.test(d))))
    .map(d => ({ d, t: Date.UTC(2000 + +d.slice(4, 6), +d.slice(2, 4) - 1, +d.slice(0, 2)) }))
    .sort((a, b) => a.t - b.t)
    .map(x => x.d.slice(0, 4) + '20' + x.d.slice(4, 6));
  const date = days.length === 0 ? '' : days.length === 1 ? days[0] : `${days[0]}-${days[days.length - 1]}`;
  return date ? `Mastercard_Consolidated_Report-${date}.xlsx` : 'Mastercard_Consolidated_Report.xlsx';
}
