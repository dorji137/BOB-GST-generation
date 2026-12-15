// Parser for the Mastercard "ERROR DETAIL - MESSAGE LEVEL REJECT" report (T140): text report, one block per rejected message.

export interface RejRecord {
  fileId: string;
  date: Date | null;
  card: string;
  amount: number | null;
  errorCode: string;
  errorDescription: string;
  rrn: string;
  approval: string;
  mid: string;
  merchant: string;
  currency: string;
}

export interface RejSummaryRow { currency: string; count: number; total: number }

export interface RejResult {
  records: RejRecord[];
  summary: RejSummaryRow[];
  withErrors: number;
  withoutErrors: number;
  files: number;
  reportDates: string[]; // DDMMYYYY, from the report's RUN DATE
}

export const REJ_COLUMNS = ['File ID', 'Transaction Date', 'Card Number', 'Amount', 'Error Code', 'Error Description', 'RRN', 'Approval Code', 'MID', 'Merchant Name', 'Currency Code'] as const;

export function isRejection(text: string): boolean {
  return /^[ \t]*SOURCE MESSAGE #:[ \t]*\d+/m.test(text);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function getField(block: string, field: string): string {
  const m = block.match(new RegExp(`^[ \\t]*\\*?${esc(field)}[ \\t]+(.*?)[ \\t]*$`, 'm'));
  return m ? m[1].trim() : '';
}

function convertDate(raw: string): Date | null {
  const s = raw.trim();
  if (!/^\d{6}$/.test(s)) return null;
  const y = 2000 + +s.slice(0, 2), mo = +s.slice(2, 4), d = +s.slice(4, 6);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
}

function convertAmount(raw: string): number | null {
  const s = (raw || '').trim();
  return /^\d+$/.test(s) ? Number(s) / 100 : null;
}

function getAllErrors(block: string): { codes: string; descriptions: string } {
  const lines = block.split(/\r?\n/);
  const start = lines.findIndex(l => /^[ \t]*ERROR[ \t]+.*\bSOURCE\b/.test(l));
  if (start < 0) return { codes: '', descriptions: '' };
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) if (/\bMESSAGE DETAILS\b/.test(lines[i])) { end = i; break; }
  if (end < 0) return { codes: '', descriptions: '' };

  const errors: { code: string; description: string }[] = [];
  let cur: { code: string; description: string } | null = null;
  for (const line of lines.slice(start + 1, end)) {
    // Complete row: 4-digit code, description, 8-digit source message number, element ID (may contain a space)
    const m = line.match(/^[ \t]*(\d{4})[ \t]{2,}(.*?)[ \t]{2,}(\d{8})[ \t]+(.+?)[ \t]*$/);
    if (m) {
      if (cur) errors.push(cur);
      cur = { code: m[1].trim(), description: m[2].trim() };
    } else if (cur) {
      const c = line.trim();
      if (c) cur.description += ' ' + c; // wrapped description continues on the next line
    }
  }
  if (cur) errors.push(cur);
  return { codes: errors.map(e => e.code).join('\n'), descriptions: errors.map(e => e.description).join('\n') };
}

export function parseRejections(files: { name: string; text: string }[], opts: { maskCards: boolean }): RejResult {
  const records: RejRecord[] = [];
  const reportDates: string[] = [];
  for (const f of files) {
    const text = f.text.replace(/\uFEFF/g, '');
    const rd = text.match(/RUN DATE:[ \t]*(\d{4})\/(\d{2})\/(\d{2})/);
    if (rd) reportDates.push(rd[3] + rd[2] + rd[1]);
    const msgs = Array.from(text.matchAll(/^[ \t]*SOURCE MESSAGE #:[ \t]*\d+/gm)).map(m => m.index!);
    const fileIds = Array.from(text.matchAll(/^[ \t]*FILE ID:[ \t]*(\S+)/gm)).map(m => ({ at: m.index!, id: m[1] }));

    msgs.forEach((start, i) => {
      const block = text.slice(start, i + 1 < msgs.length ? msgs[i + 1] : text.length);
      const prev = fileIds.filter(x => x.at < start);
      const { codes, descriptions } = getAllErrors(block);
      let card = getField(block, 'D0002');
      if (opts.maskCards && /^\d{16}$/.test(card)) card = card.slice(0, 6) + '******' + card.slice(-4);
      records.push({
        fileId: prev.length ? prev[prev.length - 1].id : '',
        date: convertDate(getField(block, 'D0012 S01')),
        card,
        amount: convertAmount(getField(block, 'D0004')),
        errorCode: codes,
        errorDescription: descriptions,
        rrn: getField(block, 'D0037'),
        approval: getField(block, 'D0038'),
        mid: getField(block, 'D0042'),
        merchant: getField(block, 'D0043 S01'),
        currency: getField(block, 'D0049'),
      });
    });
  }

  // Currency summary: the three usual currencies first, then any other currency found in the file
  const codes = ['064', '840', '356'];
  records.forEach(r => { if (r.currency && !codes.includes(r.currency)) codes.push(r.currency); });
  const summary: RejSummaryRow[] = codes.map(c => {
    const rows = records.filter(r => r.currency === c);
    return { currency: c, count: rows.length, total: Math.round(rows.reduce((a, r) => a + (r.amount ?? 0), 0) * 100) / 100 };
  });
  summary.push({ currency: 'Grand Total', count: summary.reduce((a, s) => a + s.count, 0), total: Math.round(summary.reduce((a, s) => a + s.total, 0) * 100) / 100 });

  const withErrors = records.filter(r => r.errorCode !== '').length;
  return { records, summary, withErrors, withoutErrors: records.length - withErrors, files: files.length, reportDates };
}

export async function buildRejectionWorkbook(r: RejResult): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank of Bhutan - Digital Banking Services Department';
  wb.lastModifiedBy = 'Bank of Bhutan - Digital Banking Services Department';
  wb.title = 'Mastercard Error Details';
  wb.company = 'Bank of Bhutan';
  const ws = wb.addWorksheet('Error Details');
  const navy = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF1F4E78' } };
  const light = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFD9EAF7' } };

  const head = ws.getRow(1);
  REJ_COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = navy;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  head.height = 30;

  r.records.forEach((rec, ri) => {
    const row = ws.getRow(ri + 2);
    const vals = [rec.fileId, rec.date, rec.card, rec.amount, rec.errorCode, rec.errorDescription, rec.rrn, rec.approval, rec.mid, rec.merchant, rec.currency];
    vals.forEach((v, ci) => {
      const cell = row.getCell(ci + 1);
      cell.value = v === '' ? null : (v as any);
      if (ci === 1) cell.numFmt = 'dd-mmm-yyyy';
      if (ci === 3) cell.numFmt = '#,##0.00';
      if ([0, 2, 6, 7, 8, 10].includes(ci)) cell.numFmt = '@';
      if (ci === 4 || ci === 5) cell.alignment = { vertical: 'top', wrapText: true };
    });
  });

  const titleRow = r.records.length + 4;
  ws.getCell(titleRow, 1).value = 'CURRENCY SUMMARY';
  ws.getCell(titleRow, 1).font = { bold: true, size: 12, color: { argb: 'FF1F4E78' } };
  ['Currency Code', 'Transaction Count', 'Total Amount'].forEach((h, i) => {
    const c = ws.getCell(titleRow + 1, i + 1);
    c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = navy; c.alignment = { horizontal: 'center' };
  });
  r.summary.forEach((s, i) => {
    const row = titleRow + 2 + i;
    ws.getCell(row, 1).value = s.currency; ws.getCell(row, 1).numFmt = '@';
    ws.getCell(row, 2).value = s.count;
    ws.getCell(row, 3).value = s.total; ws.getCell(row, 3).numFmt = '#,##0.00';
    if (i === r.summary.length - 1) for (let c = 1; c <= 3; c++) { ws.getCell(row, c).font = { bold: true }; ws.getCell(row, c).fill = light; }
  });

  // widths fitted to content (description capped, it wraps)
  const text = (rec: RejRecord): string[] => [rec.fileId, '12-Dec-2026', rec.card, '1,000,000.00', rec.errorCode, rec.errorDescription, rec.rrn, rec.approval, rec.mid, rec.merchant, rec.currency];
  REJ_COLUMNS.forEach((c, i) => {
    let max = c.length;
    r.records.forEach(rec => text(rec)[i].split('\n').forEach(part => { if (part.length > max) max = part.length; }));
    ws.getColumn(i + 1).width = Math.min(Math.max(max + 3, 12), i === 5 ? 100 : 45);
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  if (r.records.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: r.records.length + 1, column: REJ_COLUMNS.length } };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// File name: Mastercard_REJ_Details DDMMYYYY (RUN DATE of the report; a range if several dates)
export function rejFileName(r: RejResult): string {
  const days = Array.from(new Set(r.reportDates))
    .map(d => ({ d, t: Date.UTC(+d.slice(4), +d.slice(2, 4) - 1, +d.slice(0, 2)) }))
    .sort((a, b) => a.t - b.t)
    .map(x => x.d);
  const date = days.length === 0 ? '' : days.length === 1 ? days[0] : `${days[0]}-${days[days.length - 1]}`;
  return date ? `Mastercard_REJ_Details ${date}.xlsx` : 'Mastercard_REJ_Details.xlsx';
}
