/**
 * Aksi yang bisa dijalankan asisten AI, tanpa membiarkan model menulis apa pun
 * langsung ke database: model hanya boleh **mengusulkan** daftar karyawan dalam
 * blok JSON, lalu HRD mengonfirmasi lewat kartu di dalam chat.
 *
 * Dua jalur yang didukung:
 * 1. `extractActionBlocks()` — membaca blok ```json {"action":"create_employees"}``` dari
 *    jawaban model.
 * 2. `parseQuickEmployeeLines()` — format cepat yang diisi HRD sendiri:
 *    `Nama | email | Divisi | Jabatan [| Gaji]` satu baris per karyawan. Jalur ini
 *    deterministik, jadi tetap bekerja walau model tidak mendukung instruksi.
 *
 * Keduanya bermuara ke `buildActionRows()` yang memakai validator impor Excel
 * (`buildEmployeeImportRows`) — validasi, kata sandi otomatis, dan aturan
 * divisi/peran tidak berbeda jalur dengan fitur Impor Excel.
 */

import {
  buildEmployeeImportRows,
  type EmployeeImportRow,
  type ImportContext,
} from './employeeImport';
import { normalizeCustomTable, type ExportFormat } from './aiExport';

/** Nilai mentah satu karyawan calon, apa adanya dari model / format cepat. */
export type DraftValues = Record<string, unknown>;

export interface ParsedActionReply {
  /** Jawaban model tanpa blok aksi (untuk ditampilkan sebagai teks). */
  text: string;
  /** Baris calon karyawan yang diajukan model. */
  drafts: DraftValues[];
}

const ACTION_FENCE = /```(?:json)?\s*([\s\S]*?)```/gi;

const KEY_ALIASES: Record<string, string> = {
  nama: 'name',
  namalengkap: 'name',
  name: 'name',
  email: 'email',
  emailkantor: 'email',
  divisi: 'division',
  division: 'division',
  departemen: 'division',
  jabatan: 'position',
  posisi: 'position',
  position: 'position',
  peran: 'role',
  role: 'role',
  gaji: 'baseSalary',
  gajipokok: 'baseSalary',
  basesalary: 'baseSalary',
  kontrak: 'contractType',
  tipekontrak: 'contractType',
  contracttype: 'contractType',
  tanggamasuk: 'joinDate',
  tanggalmasuk: 'joinDate',
  joindate: 'joinDate',
  telepon: 'phone',
  hp: 'phone',
  phone: 'phone',
  alamat: 'address',
  address: 'address',
  shift: 'shiftCode',
  shiftcode: 'shiftCode',
  atasan: 'supervisorEmail',
  emailsupervisor: 'supervisorEmail',
  supervisor: 'supervisorEmail',
  cuti: 'leaveQuota',
  kuotacuti: 'leaveQuota',
  leavequota: 'leaveQuota',
  sandi: 'initialPassword',
  katasandi: 'initialPassword',
  password: 'initialPassword',
  initialpassword: 'initialPassword',
};

/** Samakan nama kunci (Indonesia/Inggris, camelCase) ke kunci validator impor. */
export function normalizeDraftKeys(raw: unknown): DraftValues {
  if (!raw || typeof raw !== 'object') return {};
  const out: DraftValues = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = KEY_ALIASES[key.toLowerCase().replace(/[^a-z]/g, '')];
    if (normalized) out[normalized] = value;
  }
  return out;
}

/**
 * Ambil blok aksi `create_employees` dari jawaban model.
 * Blok yang bukan aksi (atau JSON rusak) dibiarkan sebagai teks biasa.
 */
export function extractActionBlocks(reply: string): ParsedActionReply {
  const drafts: DraftValues[] = [];
  const kept: string[] = [];
  let cursor = 0;
  const source = reply ?? '';

  ACTION_FENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_FENCE.exec(source)) !== null) {
    const body = (match[1] ?? '').trim();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
    const candidate = parsed as { action?: unknown; employees?: unknown } | null;
    const isAction =
      candidate &&
      typeof candidate === 'object' &&
      candidate.action === 'create_employees' &&
      Array.isArray(candidate.employees);
    if (!isAction) continue;

    for (const employee of candidate.employees as unknown[]) {
      const values = normalizeDraftKeys(employee);
      if (values.email || values.name) drafts.push(values);
    }
    // Buang blok aksi dari teks yang ditampilkan.
    kept.push(source.slice(cursor, match.index));
    cursor = match.index + match[0].length;
  }
  kept.push(source.slice(cursor));
  const text = kept.join('').replace(/\n{3,}/g, '\n\n').trim();
  return { text: drafts.length > 0 ? text : source, drafts };
}

/** Format cepat: "Nama | email | Divisi | Jabatan" (pemisah `|`, `;`, atau tab). */
export function parseQuickEmployeeLines(text: string, limit = 25): DraftValues[] {
  const drafts: DraftValues[] = [];
  for (const line of (text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '');
    if (!trimmed.includes('@')) continue;
    const parts = trimmed
      .split(/\s*[|;\t]\s*/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length < 2) continue;

    const emailIndex = parts.findIndex((part) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(part));
    if (emailIndex < 0) continue;

    const email = parts[emailIndex];
    const name = (emailIndex === 0 ? parts[1] : parts[0]) ?? '';
    const after = parts.slice(emailIndex + 1);
    const division = after[0] ?? '';
    const position = after[1] ?? '';
    const salary = after[2] ?? '';

    drafts.push({
      name,
      email,
      division,
      position,
      ...(salary ? { baseSalary: salary } : {}),
    });
    if (drafts.length >= limit) break;
  }
  return drafts;
}

/**
 * Apakah pesan pengguna meminta pembuatan karyawan? Dipakai untuk memutuskan
 * memakai format cepat (tanpa memanggil model) atau meneruskan ke model.
 */
export function hasCreateEmployeeIntent(text: string): boolean {
  const source = (text ?? '').toLowerCase();
  if (!source.trim()) return false;
  const mentionsEmployee = /(karyawan|pegawai|user|akun|staff|staf)/.test(source);
  const mentionsCreate = /(tambah|tambahkan|input|masukkan|buat|daftarkan|import|impor|entry)/.test(source);
  return mentionsEmployee && mentionsCreate;
}

/** Ubah draft menjadi baris tervalidasi (dipakai kartu konfirmasi). */
export function buildActionRows(
  drafts: DraftValues[],
  context: ImportContext
): EmployeeImportRow[] {
  const rows = drafts.map((values, index) => ({ rowNumber: index + 1, values }));
  return buildEmployeeImportRows({ missingHeaders: [], rows, mappedColumns: 0 }, context);
}

/** Permintaan ekspor berkas yang dikirim model lewat blok JSON. */
export type ExportRequest =
  | {
      kind: 'employees';
      division?: string;
      onlyActive: boolean;
      format?: ExportFormat;
    }
  | {
      kind: 'table';
      title: string;
      headers: string[];
      rows: string[][];
      format?: ExportFormat;
    };

export interface ParsedExportReply {
  /** Jawaban model tanpa blok ekspor. */
  text: string;
  exports: ExportRequest[];
}

function asFormat(value: unknown): ExportFormat | undefined {
  return value === 'csv' || value === 'md' || value === 'xlsx' ? value : undefined;
}

/**
 * Ambil blok `export_employees` / `export_table` dari jawaban model.
 * Blok aksi lain (mis. `create_employees`) dibiarkan untuk `extractActionBlocks`.
 */
export function extractExportBlocks(reply: string): ParsedExportReply {
  const exports: ExportRequest[] = [];
  const kept: string[] = [];
  const source = reply ?? '';
  let cursor = 0;

  ACTION_FENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_FENCE.exec(source)) !== null) {
    const body = (match[1] ?? '').trim();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const candidate = parsed as Record<string, unknown>;

    if (candidate.action === 'export_employees') {
      const division = typeof candidate.division === 'string' ? candidate.division.trim() : '';
      exports.push({
        kind: 'employees',
        onlyActive: candidate.onlyActive !== false,
        ...(division ? { division } : {}),
        ...(asFormat(candidate.format) ? { format: asFormat(candidate.format) } : {}),
      });
    } else if (candidate.action === 'export_table') {
      const table = normalizeCustomTable({
        title: candidate.title,
        columns: candidate.columns,
        headers: candidate.headers,
        rows: candidate.rows,
      });
      if (!table) continue;
      exports.push({
        kind: 'table',
        title: table.title,
        headers: table.headers,
        rows: table.rows,
        ...(asFormat(candidate.format) ? { format: asFormat(candidate.format) } : {}),
      });
    } else {
      continue;
    }

    kept.push(source.slice(cursor, match.index));
    cursor = match.index + match[0].length;
  }
  kept.push(source.slice(cursor));
  const text = kept.join('').replace(/\n{3,}/g, '\n\n').trim();
  return { text: exports.length > 0 ? text : source, exports };
}

/** Ringkasan singkat untuk judul kartu aksi. */
export function summarizeActionRows(rows: EmployeeImportRow[]): {
  total: number;
  ready: number;
  invalid: number;
} {
  const invalid = rows.filter((row) => row.errors.length > 0).length;
  return { total: rows.length, ready: rows.length - invalid, invalid };
}

export interface ScheduleRequest {
  division: string;
  startDate: string;
  endDate: string;
}

export interface ParsedScheduleReply {
  text: string;
  schedules: ScheduleRequest[];
}

/**
 * Ambil blok `schedule_plan` dari jawaban model.
 * Model hanya menyebut divisi + rentang tanggal; baris jadwal dihitung aplikasi.
 */
export function extractScheduleBlocks(reply: string): ParsedScheduleReply {
  const schedules: ScheduleRequest[] = [];
  const kept: string[] = [];
  const source = reply ?? '';
  let cursor = 0;

  ACTION_FENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_FENCE.exec(source)) !== null) {
    const body = (match[1] ?? '').trim();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const candidate = parsed as Record<string, unknown>;
    if (candidate.action !== 'schedule_plan') continue;

    const division = typeof candidate.division === 'string' ? candidate.division.trim() : '';
    const startDate = typeof candidate.startDate === 'string' ? candidate.startDate.trim() : '';
    const endDate = typeof candidate.endDate === 'string' ? candidate.endDate.trim() : '';
    if (!division || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      continue;
    }
    schedules.push({ division, startDate, endDate });
    kept.push(source.slice(cursor, match.index));
    cursor = match.index + match[0].length;
  }
  kept.push(source.slice(cursor));
  const text = kept.join('').replace(/\n{3,}/g, '\n\n').trim();
  return { text: schedules.length > 0 ? text : source, schedules };
}
