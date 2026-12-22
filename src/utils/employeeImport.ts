/**
 * Impor & template Excel Data Karyawan (khusus HRD/Admin).
 *
 * Berkas ini murni (tanpa DOM / tanpa library spreadsheet) supaya logika
 * pemetaan kolom dan validasi baris bisa diuji dengan `node:test`. Pembacaan
 * dan penulisan `.xlsx` yang sebenarnya ada di `xlsxIo.ts` (SheetJS, dimuat
 * dinamis agar tidak memberatkan bundle awal).
 */

import type { Division, ShiftCode, UserRole } from '../types/hris';

/** Satu baris siap dikirim ke `addEmployeeByHrd` (tanpa PII opsional). */
export interface EmployeeImportRowInput {
  name: string;
  email: string;
  division: Division;
  position: string;
  role: UserRole;
  joinDate: string;
  contractType: 'PKWT' | 'PKO' | 'PKWTT';
  contractEnd: string;
  baseSalary: number;
  leaveQuota: number;
  phone: string;
  address: string;
  shiftCode?: ShiftCode;
  supervisorEmail: string;
  /**
   * Kata sandi awal akun login. Wajib ≥ 8 karakter bila diisi; bila kosong,
   * `buildEmployeeImportRows` membuatkan kata sandi acak dan menandai barisnya.
   */
  initialPassword: string;
}

export interface EmployeeImportColumn {
  key: keyof EmployeeImportRowInput;
  header: string;
  required: boolean;
  hint: string;
  example: string;
}

/**
 * Kolom template. Urutan di sini = urutan kolom di berkas Excel, dan header
 * harus sama persis agar HRD tidak salah menaruh data.
 */
export const EMPLOYEE_IMPORT_COLUMNS: EmployeeImportColumn[] = [
  { key: 'name', header: 'Nama Lengkap', required: true, hint: 'Sesuai KTP', example: 'Budi Santoso' },
  { key: 'email', header: 'Email', required: true, hint: 'Unik, dipakai untuk login', example: 'budi.santoso@sbm.local' },
  { key: 'division', header: 'Divisi', required: true, hint: 'Harus divisi yang sudah ada', example: 'Operasional' },
  { key: 'position', header: 'Jabatan', required: true, hint: 'Nama posisi', example: 'Staf Operasional' },
  { key: 'role', header: 'Peran', required: false, hint: 'Karyawan / Supervisor / HRD', example: 'Karyawan' },
  { key: 'joinDate', header: 'Tanggal Masuk', required: false, hint: 'YYYY-MM-DD atau DD/MM/YYYY', example: '2026-12-01' },
  { key: 'contractType', header: 'Tipe Kontrak', required: false, hint: 'PKWT / PKO / PKWTT', example: 'PKWT' },
  { key: 'contractEnd', header: 'Akhir Kontrak', required: false, hint: 'Kosongkan bila PKWTT', example: '2027-12-01' },
  { key: 'baseSalary', header: 'Gaji Pokok', required: false, hint: 'Angka tanpa titik/Rp', example: '4500000' },
  { key: 'leaveQuota', header: 'Kuota Cuti', required: false, hint: 'Hari per tahun', example: '12' },
  { key: 'phone', header: 'Telepon', required: false, hint: 'Nomor HP', example: '081234567890' },
  { key: 'address', header: 'Alamat', required: false, hint: 'Alamat domisili', example: 'Jl. Melati No. 5, Jakarta' },
  { key: 'shiftCode', header: 'Shift', required: false, hint: 'Kode shift; kosong = bawaan divisi', example: 'REGULER' },
  { key: 'supervisorEmail', header: 'Email Atasan', required: false, hint: 'Supervisor aktif di divisi sama', example: '' },
  {
    key: 'initialPassword',
    header: 'Kata Sandi Awal',
    required: false,
    hint: 'Minimal 8 karakter; kosong = dibuatkan otomatis',
    example: '',
  },
];

export const EMPLOYEE_IMPORT_HEADERS = EMPLOYEE_IMPORT_COLUMNS.map((column) => column.header);

/** Baris contoh di bawah header (dihapus HRD sebelum dipakai). */
export function buildImportTemplateExampleRow(): string[] {
  return EMPLOYEE_IMPORT_COLUMNS.map((column) => column.example);
}

/** Lembar bantuan di berkas template: penjelasan tiap kolom. */
export function buildImportTemplateGuideRows(): string[][] {
  return [
    ['Kolom', 'Wajib', 'Keterangan', 'Contoh'],
    ...EMPLOYEE_IMPORT_COLUMNS.map((column) => [
      column.header,
      column.required ? 'Ya' : 'Tidak',
      column.hint,
      column.example || '(boleh kosong)',
    ]),
    [],
    ['Catatan', '', '', ''],
    ['1', '', 'Baris contoh di lembar "Data Karyawan" silakan dihapus sebelum diunggah.', ''],
    ['2', '', 'Email harus unik; email yang sudah terdaftar akan dilewati.', ''],
    ['3', '', 'Peran HRD hanya boleh untuk divisi HRD.', ''],
    ['4', '', 'Impor menambah baris direktori karyawan; akun login dibuat terpisah.', ''],
  ];
}

/** Header dinormalkan: huruf kecil, tanpa spasi/tanda baca. */
export function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const HEADER_LOOKUP = new Map<string, keyof EmployeeImportRowInput>(
  EMPLOYEE_IMPORT_COLUMNS.map((column) => [normalizeHeader(column.header), column.key])
);

/** Nama kolom alternatif yang tetap dikenali (istilah yang sering dipakai HRD). */
const HEADER_ALIASES: Record<string, keyof EmployeeImportRowInput> = {
  nama: 'name',
  'nama karyawan': 'name',
  'email kantor': 'email',
  'divisi kerja': 'division',
  'jabatan posisi': 'position',
  posisi: 'position',
  role: 'role',
  'tgl masuk': 'joinDate',
  'tanggal join': 'joinDate',
  masuk: 'joinDate',
  kontrak: 'contractType',
  'tipe kontrak kerja': 'contractType',
  'akhir pkwt': 'contractEnd',
  gaji: 'baseSalary',
  gajipokok: 'baseSalary',
  cuti: 'leaveQuota',
  'kuota cuti tahunan': 'leaveQuota',
  nohp: 'phone',
  hp: 'phone',
  'telepon hp': 'phone',
  'alamat domisili': 'address',
  'kode shift': 'shiftCode',
  atasan: 'supervisorEmail',
  'email supervisor': 'supervisorEmail',
};

function resolveHeaderKey(header: unknown): keyof EmployeeImportRowInput | null {
  const normalized = normalizeHeader(header);
  if (!normalized) return null;
  const direct = HEADER_LOOKUP.get(normalized);
  if (direct) return direct;
  const alias = HEADER_ALIASES[normalized];
  if (alias) return alias;
  const spaced = String(header ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ');
  return HEADER_ALIASES[spaced] ?? null;
}

export interface ImportTableParseResult {
  /** Kolom wajib yang tidak ditemukan di baris pertama. */
  missingHeaders: string[];
  /** Baris data (tanpa header, tanpa baris kosong) beserta nilai per kolom. */
  rows: Array<{ rowNumber: number; values: Partial<Record<keyof EmployeeImportRowInput, unknown>> }>;
  /** Jumlah kolom yang berhasil dipetakan (untuk pesan diagnostik). */
  mappedColumns: number;
}

/**
 * Petakan tabel mentah (baris pertama = header) ke kolom template.
 * Baris yang seluruhnya kosong dilewati; nomor baris mengikuti Excel (header = 1).
 */
export function parseImportTable(table: unknown[][]): ImportTableParseResult {
  const headerRow = Array.isArray(table[0]) ? table[0] : [];
  const keyByIndex = new Map<number, keyof EmployeeImportRowInput>();
  const found = new Set<keyof EmployeeImportRowInput>();

  // Dua tahap: header yang persis sama dengan template didahulukan, baru alias.
  // Tanpa ini, berkas yang punya "Posisi" (area kerja) sebelum "Jabatan" akan
  // memetakan area kerja ke jabatan hanya karena urutan kolomnya lebih awal.
  const exact = new Map<number, keyof EmployeeImportRowInput>();
  const aliased = new Map<number, keyof EmployeeImportRowInput>();
  headerRow.forEach((header, index) => {
    const key = resolveHeaderKey(header);
    if (!key) return;
    if (HEADER_LOOKUP.get(normalizeHeader(header)) === key) exact.set(index, key);
    else aliased.set(index, key);
  });
  for (const [index, key] of [...exact.entries(), ...aliased.entries()]) {
    if (found.has(key)) continue;
    keyByIndex.set(index, key);
    found.add(key);
  }

  const missingHeaders = EMPLOYEE_IMPORT_COLUMNS.filter(
    (column) => column.required && !found.has(column.key)
  ).map((column) => column.header);

  const rows: ImportTableParseResult['rows'] = [];
  for (let index = 1; index < table.length; index += 1) {
    const raw = Array.isArray(table[index]) ? table[index] : [];
    const values: Partial<Record<keyof EmployeeImportRowInput, unknown>> = {};
    let hasValue = false;
    for (const [columnIndex, key] of keyByIndex) {
      const value = raw[columnIndex];
      if (value === undefined || value === null || String(value).trim() === '') continue;
      values[key] = value;
      hasValue = true;
    }
    if (!hasValue) continue;
    rows.push({ rowNumber: index + 1, values });
  }

  return { missingHeaders, rows, mappedColumns: keyByIndex.size };
}

/**
 * Pecah satu baris tabel Markdown (GFM) menjadi sel. Pipa yang di-escape (`\|`)
 * dianggap teks biasa, karena `documentToMarkdown` meng-escape isi sel begitu.
 */
export function splitMarkdownRow(line: string): string[] {
  const trimmed = String(line ?? '').trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let buffer = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === '\\' && trimmed[index + 1] === '|') {
      buffer += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(buffer.trim());
      buffer = '';
      continue;
    }
    buffer += char;
  }
  cells.push(buffer.trim());
  return cells;
}

/**
 * Ambil semua tabel Markdown di dalam teks (baris pertama = header).
 * Dipakai jalur "lampiran dokumen di chat AI": berkas Excel yang dilampirkan
 * sudah dikonversi menjadi tabel Markdown, sehingga isinya bisa dipetakan dengan
 * `parseImportTable()` yang sama seperti fitur Impor Excel.
 */
export function parseMarkdownTables(markdown: string): string[][][] {
  const tables: string[][][] = [];
  let current: string[][] = [];
  const flush = () => {
    if (current.length > 0) tables.push(current);
    current = [];
  };
  for (const line of (markdown ?? '').split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      flush();
      continue;
    }
    const cells = splitMarkdownRow(trimmed);
    // Baris pemisah `| --- | :---: |` bukan data.
    if (cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    current.push(cells);
  }
  flush();
  return tables;
}

/** Angka dari Excel/sel teks: "Rp 4.500.000" -> 4500000, "4,5" -> 4500000? (lihat catatan). */
export function parseImportNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const text = String(raw).trim();
  if (!text) return null;
  // Buang "Rp", spasi, dan pemisah ribuan (titik). Koma diperlakukan sebagai
  // desimal hanya bila tidak diikuti tepat tiga digit.
  let clean = text.replace(/[Rr]p\.?/g, '').replace(/\s/g, '');
  const commaDecimal = /,\d{1,2}$/.test(clean);
  clean = clean.replace(/\./g, '').replace(commaDecimal ? ',' : /,/g, commaDecimal ? '.' : '');
  const value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

/** Tanggal: Date (SheetJS), serial Excel, atau teks ISO / DD/MM/YYYY. */
export function parseImportDate(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Serial Excel: 1 = 1900-01-01 (dengan bug tahun kabisat 1900 yang sudah
    // ditangani SheetJS, jadi konversi manual di sini memakai epoch 1899-12-30).
    const ms = Date.UTC(1899, 11, 30) + raw * 24 * 60 * 60 * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
  }
  const text = String(raw).trim();
  if (!text) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/.exec(text);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${month}-${day}`;
  }
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
}

export function parseImportRole(raw: unknown): UserRole {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return 'employee';
  if (text.startsWith('hrd') || text.startsWith('admin') || text === 'hr') return 'hrd';
  if (text.startsWith('super') || text.startsWith('atasan') || text === 'spv') return 'supervisor';
  return 'employee';
}

export function parseImportContractType(raw: unknown): 'PKWT' | 'PKO' | 'PKWTT' {
  const text = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (text === 'PKWTT' || text === 'TETAP') return 'PKWTT';
  if (text === 'PKO' || text === 'OUTSOURCING') return 'PKO';
  return 'PKWT';
}

/** Samakan teks divisi dengan daftar divisi aplikasi (tanpa peduli besar-kecil huruf). */
export function matchDivision(raw: unknown, divisions: string[]): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const exact = divisions.find((division) => division.toLowerCase() === text.toLowerCase());
  if (exact) return exact;
  const startsWith = divisions.find(
    (division) =>
      division.toLowerCase().startsWith(text.toLowerCase()) ||
      text.toLowerCase().startsWith(division.toLowerCase())
  );
  return startsWith ?? null;
}

export interface EmployeeImportFieldIssue {
  /** Kolom penyebab masalah (kunci template). */
  field: keyof EmployeeImportRowInput;
  /** Pesan siap dibaca HRD. */
  message: string;
}

export interface EmployeeImportRow {
  rowNumber: number;
  input: EmployeeImportRowInput;
  errors: string[];
  /** Versi terstruktur dari `errors` (dipakai ringkasan "data kurang lengkap"). */
  issues: EmployeeImportFieldIssue[];
  /** true bila kata sandi awal dibuat otomatis (kolomnya dikosongkan HRD). */
  passwordGenerated: boolean;
}

export interface ImportContext {
  /** Email yang sudah ada di direktori (huruf kecil). */
  existingEmails: string[];
  /** Divisi yang terdaftar di aplikasi. */
  divisions: string[];
  /** Hari ini (YYYY-MM-DD WIB) untuk default tanggal masuk. */
  today: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Kata sandi awal untuk akun login yang kolomnya dikosongkan HRD.
 * Tanpa huruf/angka yang mudah tertukar (0/O, 1/l/I) dan selalu memuat
 * minimal satu huruf besar serta satu angka.
 */
function cryptoRandomFraction(): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] / 0x100000000;
}

export function generateInitialPassword(random: () => number = cryptoRandomFraction, length = 12): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const size = Math.max(8, Math.trunc(length));
  const chars: string[] = [];
  for (let index = 0; index < size; index += 1) {
    const pick = Math.floor(random() * alphabet.length);
    chars.push(alphabet[Math.min(alphabet.length - 1, Math.max(0, pick))]);
  }
  chars[0] = 'S';
  chars[size - 1] = String(Math.abs(Math.floor(random() * 10)) % 10);
  return chars.join('');
}

/**
 * Ubah hasil `parseImportTable` menjadi baris siap impor + daftar kesalahan per
 * baris. Baris dengan `errors` tidak akan diimpor; baris lain tetap jalan.
 */
export function buildEmployeeImportRows(
  table: ImportTableParseResult,
  context: ImportContext
): EmployeeImportRow[] {
  const existing = new Set(context.existingEmails.map((email) => email.trim().toLowerCase()));
  const seenInFile = new Set<string>();

  return table.rows.map(({ rowNumber, values }) => {
    const errors: string[] = [];
    const issues: EmployeeImportFieldIssue[] = [];
    /** Catat masalah sekali di `errors` (teks) dan `issues` (kolom penyebab). */
    const flag = (field: keyof EmployeeImportRowInput, message: string) => {
      errors.push(message);
      issues.push({ field, message });
    };
    const name = String(values.name ?? '').trim().replace(/\s+/g, ' ');
    const email = String(values.email ?? '').trim().toLowerCase();
    const position = String(values.position ?? '').trim();
    const divisionText = String(values.division ?? '').trim();
    const division = matchDivision(divisionText, context.divisions);
    const role = parseImportRole(values.role);

    if (name.length < 2) flag('name', 'Nama Lengkap wajib diisi (minimal 2 huruf).');
    if (!email) flag('email', 'Email wajib diisi.');
    else if (!EMAIL_PATTERN.test(email)) flag('email', `Format email "${email}" tidak valid.`);
    else if (existing.has(email)) flag('email', `Email ${email} sudah terdaftar di direktori.`);
    else if (seenInFile.has(email)) flag('email', `Email ${email} ganda di dalam berkas.`);

    if (!divisionText) flag('division', 'Divisi wajib diisi.');
    else if (!division) flag('division', `Divisi "${divisionText}" belum terdaftar (pilihan: ${context.divisions.join(', ')}).`);
    if (position.length < 2) flag('position', 'Jabatan wajib diisi.');
    if (role === 'hrd' && division && division !== 'HRD') {
      flag('role', 'Peran HRD hanya boleh untuk divisi HRD.');
    }

    const joinDate = parseImportDate(values.joinDate) || context.today;
    if (values.joinDate && !parseImportDate(values.joinDate)) {
      flag('joinDate', 'Tanggal Masuk tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY).');
    }
    const contractEndRaw = parseImportDate(values.contractEnd);
    if (values.contractEnd && !contractEndRaw) {
      flag('contractEnd', 'Akhir Kontrak tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY).');
    }

    const baseSalary = parseImportNumber(values.baseSalary);
    if (values.baseSalary !== undefined && baseSalary === null) {
      flag('baseSalary', 'Gaji Pokok harus berupa angka.');
    }
    const leaveQuota = parseImportNumber(values.leaveQuota);
    if (values.leaveQuota !== undefined && leaveQuota === null) {
      flag('leaveQuota', 'Kuota Cuti harus berupa angka.');
    }

    const providedPassword = String(values.initialPassword ?? '').trim();
    if (providedPassword && providedPassword.length < 8) {
      flag('initialPassword', 'Kata Sandi Awal minimal 8 karakter.');
    }
    const passwordGenerated = providedPassword.length === 0;
    const initialPassword = passwordGenerated ? generateInitialPassword() : providedPassword;

    if (email && EMAIL_PATTERN.test(email) && !existing.has(email)) {
      seenInFile.add(email);
    }

    return {
      rowNumber,
      input: {
        name,
        email,
        division: (division ?? divisionText) as Division,
        position,
        role,
        joinDate,
        contractType: parseImportContractType(values.contractType),
        contractEnd: contractEndRaw,
        baseSalary: baseSalary ?? 0,
        leaveQuota: leaveQuota ?? 12,
        phone: String(values.phone ?? '').trim(),
        address: String(values.address ?? '').trim(),
        shiftCode: values.shiftCode ? String(values.shiftCode).trim() : undefined,
        supervisorEmail: String(values.supervisorEmail ?? '').trim().toLowerCase(),
        initialPassword,
      },
      errors,
      issues,
      passwordGenerated,
    };
  });
}

export interface ImportSummary {
  total: number;
  ready: number;
  invalid: number;
}

export function summarizeImport(rows: EmployeeImportRow[]): ImportSummary {
  const invalid = rows.filter((row) => row.errors.length > 0).length;
  return { total: rows.length, ready: rows.length - invalid, invalid };
}

/** Ringkasan kolom wajib yang datanya kurang/tidak valid di satu berkas unggahan. */
export interface ImportFieldGap {
  field: keyof EmployeeImportRowInput;
  /** Nama kolom template (mis. "Email"). */
  label: string;
  /** Jumlah baris terdampak. */
  count: number;
  /** Nomor baris Excel yang bermasalah (dibatasi agar pesan tetap ringkas). */
  rows: number[];
  /** Pesan contoh untuk ditampilkan. */
  message: string;
  /** true = kolom wajib template (bukan sekadar nilai tidak valid). */
  required: boolean;
}

export interface ImportGapReport {
  /** true bila tidak ada kolom hilang dan semua baris valid. */
  complete: boolean;
  /** Kolom wajib yang tidak ada sama sekali di berkas. */
  missingColumns: string[];
  /** Masalah per kolom (kosong/tidak valid). */
  fieldGaps: ImportFieldGap[];
  /** Jumlah baris yang akan dilewati. */
  invalidRows: number;
  totalRows: number;
  /** Kalimat ringkas siap tampil di kartu. */
  headline: string;
}

const MAX_ROWS_PER_GAP = 8;

/**
 * Kumpulkan penyebab "data untuk membuat user kurang lengkap" dari hasil validasi:
 * kolom wajib yang hilang, serta nilai wajib yang kosong/tidak valid per kolom.
 *
 * Dipakai dialog Impor Excel untuk menampilkan pesan spesifik (apa yang kurang)
 * sekaligus meminta HRD mengirim ulang berkas yang sudah diperbaiki.
 */
export function summarizeImportGaps(
  rows: EmployeeImportRow[],
  missingHeaders: string[] = []
): ImportGapReport {
  const byField = new Map<keyof EmployeeImportRowInput, ImportFieldGap>();
  for (const row of rows) {
    for (const issue of row.issues ?? []) {
      const column = EMPLOYEE_IMPORT_COLUMNS.find((item) => item.key === issue.field);
      const current = byField.get(issue.field);
      if (current) {
        current.count += 1;
        if (current.rows.length < MAX_ROWS_PER_GAP) current.rows.push(row.rowNumber);
        continue;
      }
      byField.set(issue.field, {
        field: issue.field,
        label: column?.header ?? issue.field,
        count: 1,
        rows: [row.rowNumber],
        message: issue.message,
        required: column?.required ?? false,
      });
    }
  }
  const fieldGaps = Array.from(byField.values()).sort(
    (a, b) => Number(b.required) - Number(a.required) || b.count - a.count
  );
  const invalidRows = rows.filter((row) => row.errors.length > 0).length;
  const complete = missingHeaders.length === 0 && invalidRows === 0;

  let headline = '';
  if (missingHeaders.length > 0) {
    headline = `Kolom wajib belum ada: ${missingHeaders.join(', ')}.`;
  } else if (fieldGaps.length > 0) {
    headline = `${invalidRows} dari ${rows.length} baris belum lengkap (${fieldGaps
      .map((gap) => gap.label)
      .join(', ')}).`;
  }

  return {
    complete,
    missingColumns: missingHeaders,
    fieldGaps,
    invalidRows,
    totalRows: rows.length,
    headline,
  };
}

/** Pesan siap-kirim (dipakai di dialog/chat) untuk meminta berkas dikirim ulang. */
export function buildMissingDataMessage(report: ImportGapReport): string {
  if (report.complete) return 'Data karyawan sudah lengkap.';
  const parts: string[] = ['Data untuk membuat user kurang lengkap.'];
  if (report.missingColumns.length > 0) {
    parts.push(`Kolom wajib yang belum ada: ${report.missingColumns.join(', ')}.`);
  }
  for (const gap of report.fieldGaps) {
    const rowsText = gap.rows.length > 0 ? ` (baris ${gap.rows.join(', ')})` : '';
    parts.push(`- ${gap.label}: ${gap.message}${rowsText}`);
  }
  parts.push('Silakan perbaiki berkasnya, lalu kirim ulang Excel-nya.');
  return parts.join('\n');
}
