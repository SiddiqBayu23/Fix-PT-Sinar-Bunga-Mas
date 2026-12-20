/**
 * Jembatan tipis ke SheetJS (`xlsx`) untuk membaca berkas Excel/CSV yang diunggah
 * HRD dan menulis template `.xlsx` sungguhan.
 *
 * Library dimuat **dinamis** (`await import('xlsx')`) supaya bundle utama tidak
 * membengkak untuk fitur yang jarang dipakai.
 */

import { neutralizeSpreadsheetFormula } from './exportUtils';

export interface SpreadsheetSheet {
  name: string;
  rows: Array<Array<string | number>>;
}

export interface SpreadsheetReadResult {
  /** Nama sheet asal yang dibaca (sheet pertama, atau sheet "Data Karyawan"). */
  sheetName: string;
  sheetNames: string[];
  rows: unknown[][];
}

const EXCEL_MIME_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Nama sheet yang diprioritaskan bila berkas punya beberapa sheet. */
const PREFERRED_SHEET_HINTS = ['datakaryawan', 'karyawan', 'data'];

export function pickSheetName(sheetNames: string[]): string {
  if (sheetNames.length === 0) return '';
  const normalized = sheetNames.map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const hint of PREFERRED_SHEET_HINTS) {
    const index = normalized.findIndex((name) => name.includes(hint));
    if (index >= 0) return sheetNames[index];
  }
  return sheetNames[0];
}

/**
 * Baca berkas `.xlsx`, `.xls` (SpreadsheetML maupun biner), atau `.csv` menjadi
 * tabel baris × kolom. Baris pertama diasumsikan header.
 */
export async function readSpreadsheetRows(file: File): Promise<SpreadsheetReadResult> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetNames = workbook.SheetNames ?? [];
  const sheetName = pickSheetName(sheetNames);
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) throw new Error('Berkas tidak memuat sheet yang bisa dibaca.');
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    blankrows: false,
    defval: '',
  }) as unknown[][];
  return { sheetName, sheetNames, rows };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Beri waktu browser memulai unduhan sebelum URL dilepas.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Tulis satu atau beberapa sheet sebagai `.xlsx` sungguhan lalu unduh. */
export async function downloadSpreadsheet(filename: string, sheets: SpreadsheetSheet[]): Promise<void> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const safeRows = sheet.rows.map((row) =>
      row.map((cell) => (typeof cell === 'string' ? neutralizeSpreadsheetFormula(cell) : cell))
    );
    const worksheet = XLSX.utils.aoa_to_sheet(safeRows);
    const widths = (sheet.rows[0] ?? []).map((cell) => ({
      wch: Math.min(48, Math.max(12, String(cell ?? '').length + 4)),
    }));
    if (widths.length > 0) worksheet['!cols'] = widths;
    // Nama sheet Excel maksimal 31 karakter dan tidak boleh memuat : \ / ? * [ ]
    const safeName = sheet.name.replace(/[:\\/?*[\]]/g, '-').slice(0, 31) || 'Sheet1';
    XLSX.utils.book_append_sheet(workbook, worksheet, safeName);
  }
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  triggerDownload(new Blob([data], { type: EXCEL_MIME_XLSX }), filename);
}
