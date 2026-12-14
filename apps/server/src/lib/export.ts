import ExcelJS from 'exceljs';
import type { Response } from 'express';

export interface Column {
  key: string;
  header: string;
  width?: number;
  numeric?: boolean;
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  // ป้องกัน CSV/Formula injection เมื่อเปิดใน Excel
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[], columns: Column[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c.key])).join(','));
  return '\uFEFF' + lines.join('\r\n'); // BOM ให้ Excel อ่านภาษาไทยถูก
}

export async function toXlsx(rows: Record<string, unknown>[], columns: Column[], sheetName = 'Report'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const row: Record<string, unknown> = {};
    for (const c of columns) {
      const v = r[c.key];
      row[c.key] = c.numeric && v !== null && v !== undefined && v !== '' ? Number(v) : v;
    }
    ws.addRow(row);
  }
  columns.forEach((c, i) => {
    if (c.numeric) ws.getColumn(i + 1).numFmt = '#,##0.00';
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function sendTable(res: Response, format: string | undefined, filename: string, rows: Record<string, unknown>[], columns: Column[]) {
  const safe = filename.replace(/[^\w.-]/g, '_');
  if (format === 'xlsx') {
    const buf = await toXlsx(rows, columns, filename);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}.xlsx"`);
    return res.send(buf);
  }
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}.csv"`);
    return res.send(toCsv(rows, columns));
  }
  return res.json({ rows, columns });
}

/** อ่านไฟล์ CSV/XLSX เป็น array ของ object (key = header) */
export async function readTable(buffer: Buffer, filename: string): Promise<Record<string, string>[]> {
  if (/\.xlsx$/i.test(filename)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const headers: string[] = [];
    ws.getRow(1).eachCell((cell, col) => (headers[col] = String(cell.value ?? '').trim()));
    const out: Record<string, string>[] = [];
    ws.eachRow((row, idx) => {
      if (idx === 1) return;
      const o: Record<string, string> = {};
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        const h = headers[col];
        if (!h) return;
        const v = cell.value as unknown;
        o[h] = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' && v && 'text' in v ? String((v as { text: unknown }).text) : String(v);
      });
      if (Object.values(o).some((x) => x !== '')) out.push(o);
    });
    return out;
  }
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const rows = parseCsv(text);
  const [header, ...data] = rows;
  if (!header) return [];
  return data
    .filter((r) => r.some((c) => c.trim() !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
