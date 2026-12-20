/**
 * Ekspor data dari chat AI.
 *
 * Dua sumber tabel:
 * 1. `export_employees` — baris dibangun aplikasi dari data HRIS asli (`employees`),
 *    jadi model tidak pernah mengarang nama/gaji. Berguna untuk permintaan seperti
 *    "buatkan file Excel semua karyawan" atau "ekspor karyawan divisi Security".
 * 2. `export_table` — model mengirim kolom + baris eksplisit, dipakai ketika
 *    pengguna menempel datanya sendiri di chat (rekap manual).
 *
 * Format unduhan: `.xlsx` (SheetJS), `.csv` (BOM UTF-8 + pemisah `;` agar Excel
 * Indonesia membuka rapi), dan `.md` (tabel Markdown).
 */

import { rowsToMarkdownTable } from './documentToMarkdown';
import { neutralizeSpreadsheetFormula } from './exportUtils';

export type ExportFormat = 'xlsx' | 'csv' | 'md';

export interface ExportEmployee {
  uid: string;
  nik: string;
  name: string;
  email: string;
  division: string;
  position: string;
  role: string;
  active: boolean;
  attendanceExempt?: boolean;
  joinDate: string;
  shiftCode?: string;
}

export const EMPLOYEE_EXPORT_FIELD_ORDER = [
  'name',
  'email',
  'division',
  'position',
  'role',
  'status',
  'joinDate',
  'shift',
] as const;

export type EmployeeExportField = (typeof EMPLOYEE_EXPORT_FIELD_ORDER)[number];

export const EMPLOYEE_EXPORT_FIELD_LABELS: Record<EmployeeExportField, string> = {
  name: 'Nama Lengkap',
  email: 'Email',
  division: 'Divisi',
  position: 'Jabatan',
  role: 'Peran',
  status: 'Status',
  joinDate: 'Tanggal Masuk',
  shift: 'Shift',
};

const ROLE_LABELS: Record<string, string> = {
  hrd: 'HRD/Admin',
  supervisor: 'Supervisor',
  employee: 'Karyawan',
};

export interface EmployeeTable {
  headers: string[];
  rows: string[][];
  /** Jumlah baris sebelum filter (untuk keterangan di kartu). */
  totalEmployees: number;
}

function statusLabel(employee: ExportEmployee): string {
  if (!employee.active) return 'Nonaktif';
  if (employee.attendanceExempt) return 'Bebas Absen';
  return 'Aktif';
}

/**
 * Bangun tabel karyawan siap ekspor. `division` dan `onlyActive` opsional;
 * nama divisi sudah dicocokkan dengan daftar resmi oleh pemanggil.
 */
export function buildEmployeeTable(
  employees: ExportEmployee[],
  options: { division?: string; onlyActive?: boolean } = {}
): EmployeeTable {
  const division = options.division?.trim();
  const onlyActive = options.onlyActive !== false;
  const filtered = employees.filter((employee) => {
    if (onlyActive && !employee.active) return false;
    if (division && employee.division.toLowerCase() !== division.toLowerCase()) return false;
    return true;
  });
  const sorted = [...filtered].sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const rows = sorted.map((employee) =>
    EMPLOYEE_EXPORT_FIELD_ORDER.map((field) => {
      switch (field) {
        case 'name':
          return employee.name;
        case 'email':
          return employee.email;
        case 'division':
          return employee.division;
        case 'position':
          return employee.position;
        case 'role':
          return ROLE_LABELS[employee.role] ?? employee.role;
        case 'status':
          return statusLabel(employee);
        case 'joinDate':
          return employee.joinDate;
        case 'shift':
          return employee.shiftCode ?? '';
        default:
          return '';
      }
    })
  );
  return {
    headers: EMPLOYEE_EXPORT_FIELD_ORDER.map((field) => EMPLOYEE_EXPORT_FIELD_LABELS[field]),
    rows,
    totalEmployees: employees.length,
  };
}

/** Baris dari model (`export_table`): kolom + baris eksplisit, disanitasi. */
export interface CustomTable {
  title: string;
  headers: string[];
  rows: string[][];
}

export function normalizeCustomTable(raw: {
  title?: unknown;
  columns?: unknown;
  rows?: unknown;
  headers?: unknown;
}): CustomTable | null {
  const columnsRaw = Array.isArray(raw.columns) ? raw.columns : Array.isArray(raw.headers) ? raw.headers : [];
  const headers = columnsRaw
    .map((cell) => String(cell ?? '').trim())
    .filter((cell) => cell.length > 0)
    .slice(0, 12);
  if (headers.length === 0) return null;
  const rowsRaw = Array.isArray(raw.rows) ? raw.rows : [];
  const rows: string[][] = [];
  for (const row of rowsRaw.slice(0, 500)) {
    if (!Array.isArray(row)) continue;
    const cells = headers.map((_, index) => String(row[index] ?? '').replace(/\s+/g, ' ').trim());
    if (cells.some((cell) => cell.length > 0)) rows.push(cells);
  }
  if (rows.length === 0) return null;
  return {
    title: String(raw.title ?? 'Tabel').trim().slice(0, 120) || 'Tabel',
    headers,
    rows,
  };
}

function csvCell(value: string): string {
  // Baris baru di dalam sel dirapatkan jadi spasi supaya baris CSV tetap utuh
  // saat dibuka di Excel atau dipecah per baris oleh skrip lain.
  const text = neutralizeSpreadsheetFormula(String(value ?? '').replace(/\r?\n/g, ' '));
  return /[";]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV dengan BOM + pemisah `;` supaya langsung rapi di Excel ber-locale Indonesia. */
export function tableToCsv(headers: string[], rows: string[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(';'));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function tableToMarkdown(headers: string[], rows: string[][]): string {
  return rowsToMarkdownTable([headers, ...rows]);
}

export function exportFileName(base: string, format: ExportFormat, today: string): string {
  const safe = (base || 'data-karyawan')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${safe}-${today}.${format}`;
}

const EXPORT_VERB =
  /(ekspor|export|unduh|download|buatkan file|buat file|buatkan excel|jadikan (file|excel|csv|tabel)|simpan (ke|sebagai)|ubah (ke|jadi)|konversi)/i;
const FILE_HINT = /(excel|xlsx|xls|csv|spreadsheet|markdown|\.md|file)/i;
const PEOPLE_HINT = /(karyawan|pegawai|staff|staf|direktori|data karyawan|daftar karyawan|semua orang)/i;
const ALL_HINT = /(semua|seluruh|keseluruhan|termasuk nonaktif|nonaktif|non-aktif)/i;

export interface ExportIntent {
  kind: 'employees';
  division?: string;
  onlyActive: boolean;
  format: ExportFormat;
}

/**
 * Apakah pesan berisi baris data yang ditempel pengguna (bukan permintaan ke database)?
 * Ditandai pemisah `|`/tab berulang plus alamat email, atau rujukan "data ini".
 */
export function looksLikePastedRows(source: string): boolean {
  const lines = (source ?? '').split(/\r?\n/).filter((line) => line.trim().length > 0);
  const structured = lines.filter(
    (line) => (line.match(/\|/g) ?? []).length >= 2 || (line.match(/\t/g) ?? []).length >= 2
  );
  if (structured.length >= 1 && /@/.test(source)) return true;
  return /data (ini|berikut|di atas|yang saya|tadi)|tabel (ini|berikut)|yang saya (tempel|kirim|ketik)|di bawah ini/i.test(
    source
  );
}

const GENERIC_HEADERS = ['Nama', 'Email', 'Divisi', 'Jabatan', 'Gaji', 'Catatan'];

/** Apakah pengguna minta berkas (kata kerja ekspor atau menyebut format berkas)? */
export function wantsFileExport(source: string): boolean {
  const text = source ?? '';
  return EXPORT_VERB.test(text) || FILE_HINT.test(text);
}

/** Format yang diminta; bawaan Excel. */
export function detectExportFormat(source: string): ExportFormat {
  const text = source ?? '';
  if (/\bcsv\b/i.test(text)) return 'csv';
  if (/(markdown|\.md\b)/i.test(text)) return 'md';
  return 'xlsx';
}

/**
 * Ubah baris tempelan pengguna (`Nama | email | Divisi | Jabatan`) menjadi tabel
 * siap ekspor — jalur deterministik, tidak bergantung pada model.
 */
export function buildTableFromPastedRows(source: string): CustomTable | null {
  /** Buang kalimat pengantar sebelum kolom pertama ("rapikan jadi excel: Budi | ..."). */
  const stripPrefix = (line: string): string => {
    const pipeIndex = line.indexOf('|');
    if (pipeIndex <= 0) return line;
    const prefix = line.slice(0, pipeIndex);
    if (!prefix.includes(':')) return line;
    const tail = prefix.slice(prefix.lastIndexOf(':') + 1).trim();
    return tail ? `${tail} ${line.slice(pipeIndex)}` : line.slice(pipeIndex + 1).trim();
  };

  const lines = (source ?? '')
    .split(/\r?\n/)
    .map((line) => stripPrefix(line.trim()))
    .filter((line) => line.length > 0 && (line.match(/\|/g) ?? []).length >= 2);
  if (lines.length === 0) return null;

  const split = (line: string) =>
    line
      .split(/\s*[|\t]\s*/)
      .map((cell) => cell.trim())
      .filter((cell, index, all) => !(cell === '' && (index === 0 || index === all.length - 1)));

  const firstCells = split(lines[0]);
  const firstIsHeader = !/@/.test(lines[0]) && firstCells.every((cell) => !/^\d+$/.test(cell));
  const bodyLines = firstIsHeader ? lines.slice(1) : lines;
  const rows = bodyLines.map(split).filter((cells) => cells.some((cell) => cell.length > 0));
  if (rows.length === 0) return null;
  // Kalimat panjang di dalam sel menandakan pesan bebas (bukan tabel) — mis.
  // "Ini data karyawan baru: Budi ... dan Ani ... Tolong jadikan file excel".
  // Kasus seperti ini diserahkan ke model agar dirapikan dengan benar.
  if (rows.some((cells) => cells.some((cell) => cell.length > 60))) return null;

  const width = Math.max(...rows.map((cells) => cells.length), firstIsHeader ? firstCells.length : 0);
  const headers: string[] = [];
  for (let index = 0; index < width; index += 1) {
    const fromHeader = firstIsHeader ? firstCells[index] : undefined;
    headers.push(
      (fromHeader && fromHeader.length > 0 ? fromHeader : GENERIC_HEADERS[index]) ??
        `Kolom ${index + 1}`
    );
  }
  return {
    title: 'Data yang Anda berikan',
    headers,
    rows: rows.map((cells) => headers.map((_, index) => cells[index] ?? '')),
  };
}

/** Deteksi permintaan ekspor data karyawan dari bahasa alami. */
export function detectEmployeeExportIntent(text: string, divisions: string[]): ExportIntent | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  if (!PEOPLE_HINT.test(source)) return null;
  const wantsFile = EXPORT_VERB.test(source) || FILE_HINT.test(source);
  if (!wantsFile) return null;
  // Baris yang ditempel pengguna harus diekspor apa adanya, bukan diambil dari database.
  if (looksLikePastedRows(source)) return null;
  // "impor excel" = membuat akun dari berkas, bukan permintaan ekspor.
  if (/(impor|import)\b/i.test(source) && !/(ekspor|export|unduh|download)/i.test(source)) return null;
  // Pertanyaan biasa ("berapa karyawan aktif?") tidak boleh memicu kartu ekspor.
  if (/^\s*(berapa|siapa|kapan|mengapa|kenapa|apakah)\b/i.test(source) && !FILE_HINT.test(source)) {
    return null;
  }

  const division = divisions.find((item) =>
    new RegExp(`\\b${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(source)
  );
  // "semua karyawan" / "termasuk nonaktif" → ikutkan yang nonaktif; default aktif saja.
  const onlyActive = !(ALL_HINT.test(source) || /non-?aktif/i.test(source));
  const format = detectExportFormat(source);

  return {
    kind: 'employees',
    ...(division ? { division } : {}),
    onlyActive,
    format,
  };
}
