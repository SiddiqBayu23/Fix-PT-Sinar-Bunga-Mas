/**
 * Deteksi niat HRD dari bahasa alami untuk aksi yang dijalankan **aplikasi**,
 * bukan oleh model. Jalur ini deterministik supaya perintah seperti
 * "tambahkan divisi Marketing" atau "cek 26 hari kerja bulan ini" tetap bekerja
 * walau model tidak tersedia.
 *
 * Semua fungsi hanya membaca teks; tidak ada akses database atau efek samping.
 */

import { INDONESIAN_MONTHS } from './hrisLogic';

export interface PeriodTarget {
  /** `YYYY-MM`. */
  periodKey: string;
  /** Label tampilan, mis. `Desember 2026`. */
  periodLabel: string;
}

const MONTH_LOOKUP = new Map(
  INDONESIAN_MONTHS.map((name, index) => [name.toLowerCase(), index + 1])
);

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Ubah bulan `YYYY-MM` menjadi label Indonesia tanpa bergantung zona waktu.
 * Tanggal 1 dipakai karena `Date.UTC` tidak bergeser oleh zona lokal.
 */
export function periodLabelOf(periodKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!match) return periodKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return `${INDONESIAN_MONTHS[month - 1] ?? match[2]} ${year}`;
}

function shiftPeriod(periodKey: string, months: number): string {
  const [year, month] = periodKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

/**
 * Periode gaji yang dimaksud. Urutan: `YYYY-MM` eksplisit, nama bulan
 * (+ tahun opsional), "bulan lalu/depan", lalu bulan berjalan.
 */
export function resolvePeriodFromText(text: string, todayIso: string): PeriodTarget {
  const source = (text ?? '').toLowerCase();
  const explicit = /(20\d{2})-(\d{2})/.exec(source);
  if (explicit && Number(explicit[2]) >= 1 && Number(explicit[2]) <= 12) {
    const periodKey = `${explicit[1]}-${explicit[2]}`;
    return { periodKey, periodLabel: periodLabelOf(periodKey) };
  }

  const todayKey = (todayIso || new Date().toISOString().slice(0, 10)).slice(0, 7);
  if (/bulan lalu|bulan kemarin|periode lalu/.test(source)) {
    const periodKey = shiftPeriod(todayKey, -1);
    return { periodKey, periodLabel: periodLabelOf(periodKey) };
  }
  if (/bulan depan|periode depan/.test(source)) {
    const periodKey = shiftPeriod(todayKey, 1);
    return { periodKey, periodLabel: periodLabelOf(periodKey) };
  }

  const yearMatch = /\b(20\d{2})\b/.exec(source);
  for (const [name, month] of MONTH_LOOKUP) {
    if (!new RegExp(`\\b${name}\\b`).test(source)) continue;
    const year = yearMatch ? Number(yearMatch[1]) : Number(todayKey.slice(0, 4));
    const periodKey = `${year}-${pad2(month)}`;
    return { periodKey, periodLabel: periodLabelOf(periodKey) };
  }

  return { periodKey: todayKey, periodLabel: periodLabelOf(todayKey) };
}

function cleanName(value: string): string {
  return value
    .replace(/^[\s:,"'“”‘’]+|[\s:,.!?"'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/**
 * "tambahkan divisi Marketing" → `Marketing`.
 * Ditolak bila kalimatnya tentang jam kerja/shift (ditangani intent lain).
 */
export function detectAddDivisionIntent(text: string): string | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  if (!/\b(tambah(?:kan)?|buat(?:kan)?|daftar(?:kan)?|bikin)\b/i.test(source)) return null;
  if (!/\bdivisi\b/i.test(source)) return null;
  if (/\b(jam|shift|pukul|operasional|kerja)\b/i.test(source)) return null;

  const after = source.split(/\bdivisi\b/i).slice(1).join(' ');
  const withoutPrefix = after
    .replace(/^\s*(baru|dengan nama|bernama|:|-)\s*/i, '')
    .trim();
  const name = cleanName(withoutPrefix.split(/[.;\n]/)[0] ?? '');
  if (name.length < 2) return null;
  if (/^(ini|itu|tersebut|baru)$/i.test(name)) return null;
  return name;
}

export interface DivisionShiftIntent {
  division: string;
  /** Nama shift/sesi; bila tidak disebut, dibuat dari jamnya. */
  name: string;
  startTime: string;
  endTime: string;
  toleranceMinutes: number;
}

interface ClockValue {
  time: string;
  index: number;
}

const MERIDIEM_OFFSET: Record<string, number> = { pagi: 0, siang: 0, sore: 12, malam: 12 };

function normalizeMeridiem(hour: number, meridiem?: string): number {
  if (!meridiem) return hour;
  if (meridiem === 'malam' && hour === 12) return 0;
  if (meridiem === 'pagi' && hour === 12) return 0;
  const offset = MERIDIEM_OFFSET[meridiem] ?? 0;
  const shifted = hour + offset;
  return shifted % 24;
}

function toClock(hour: number, minute: number): string | null {
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Ambil dua jam pertama dari teks: `08:00`, `08.00`, atau `jam 8 pagi`. */
function extractClocks(source: string): ClockValue[] {
  const clocks: ClockValue[] = [];
  const explicit = /(?:jam|pukul)?\s*(\d{1,2})[:.](\d{2})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = explicit.exec(source)) !== null) {
    const time = toClock(Number(match[1]), Number(match[2]));
    if (time) clocks.push({ time, index: match.index });
  }
  if (clocks.length >= 2) return clocks;

  const spoken = /\b(?:jam|pukul)\s+(\d{1,2})(?:\s*(pagi|siang|sore|malam))?\b/gi;
  while ((match = spoken.exec(source)) !== null) {
    const hour = normalizeMeridiem(Number(match[1]), match[2]?.toLowerCase());
    const time = toClock(hour, 0);
    if (time && !clocks.some((clock) => clock.index === match!.index)) {
      clocks.push({ time, index: match.index });
    }
  }
  return clocks.sort((a, b) => a.index - b.index);
}


/**
 * "tambahkan jam kerja untuk divisi Security shift Malam jam 22:00 sampai 06:00"
 * → parameter shift custom untuk divisi tersebut.
 *
 * Wajib menyebut divisi yang sudah ada dan dua jam. Nama shift diambil dari kata
 * setelah "shift"/"sesi"; tanpa nama, dipakai `Shift HH.MM-HH.MM`.
 */
export function detectDivisionShiftIntent(
  text: string,
  divisions: string[],
  /** Pesan sebelumnya di sesi yang sama; dipakai untuk "divisi ini". */
  contextText = ''
): DivisionShiftIntent | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  if (!/\b(tambah(?:kan)?|atur|buat(?:kan)?|setel|ubah|bikin)\b/i.test(source)) return null;
  if (!/\b(jam|shift|sesi|pukul|operasional)\b/i.test(source)) return null;

  const patternFor = (item: string) =>
    new RegExp(`\\b${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  let division = divisions.find((item) => patternFor(item).test(source));
  if (!division && contextText) {
    // "divisi ini" → pakai divisi yang disebut paling akhir di percakapan.
    let bestIndex = -1;
    for (const item of divisions) {
      const matches = Array.from(contextText.matchAll(new RegExp(patternFor(item).source, 'gi')));
      const last = matches.at(-1)?.index ?? -1;
      if (last > bestIndex) {
        bestIndex = last;
        division = item;
      }
    }
  }
  if (!division) return null;

  const clocks = extractClocks(source);
  if (clocks.length < 2) return null;
  const [start, end] = clocks;
  if (start.time === end.time) return null;

  const named =
    /\b(?:shift|sesi)\s+([A-Za-z][A-Za-z0-9 ]{1,40}?)\s*(?=\b(?:jam|pukul|mulai|dari)\b|\d|[-–])/i.exec(
      source
    )?.[1] ?? '';
  const clean = cleanName(named.split(/\b(?:untuk|divisi|pada)\b/i)[0] ?? '');
  const name =
    clean && !/^(untuk|divisi|baru|ini|pada)$/i.test(clean)
      ? clean
      : `Shift ${start.time.replace(':', '.')}-${end.time.replace(':', '.')}`;

  return {
    division,
    name,
    startTime: start.time,
    endTime: end.time,
    toleranceMinutes: 10,
  };
}

/**
 * Permintaan memeriksa data karyawan dari lampiran (Excel/CSV/PDF), bukan
 * membuat akun dan bukan cek data karyawan di database HRIS.
 * Contoh: "cek input data user menggunakan excel".
 */
export function detectEmployeeDataCheckIntent(text: string, hasAttachments = false): boolean {
  const source = (text ?? '').toLowerCase();
  if (!source.trim()) return false;
  const check = /\b(cek|periksa|validasi|audit|tinjau|review|verifikasi)\b/.test(source);
  const fileMention = /\b(excel|xlsx|csv|berkas|file|dokumen|lampiran|import|impor)\b/.test(source);
  const dataMention = /\b(data karyawan|input data|data user|karyawan|pegawai|user)\b/.test(source);
  const create = /\b(tambah(?:kan)?|buat(?:kan)?|daftar(?:kan)?|bikin)\b/.test(source);
  if (!check || create) return false;
  if (hasAttachments) return fileMention || dataMention;
  return fileMention;
}

/** Permintaan cek 26 hari kerja / target hari kerja per periode. */
export function detectWorkDaysAuditIntent(text: string): boolean {
  const source = (text ?? '').toLowerCase();
  if (!source.trim()) return false;
  const target = /\b(hari kerja|26 hari|dua puluh enam|target kerja|hari hadir)\b/.test(source);
  const check = /\b(cek|periksa|hitung|audit|tinjau|verifikasi|apakah|cukup|kurang|terpenuhi|tercapai)\b/.test(
    source
  );
  return target && check;
}

/** Permintaan cek kesiapan slip gaji periode tertentu. */
export function detectPayslipAuditIntent(text: string): boolean {
  const source = (text ?? '').toLowerCase();
  if (!source.trim()) return false;
  if (detectWorkDaysAuditIntent(source)) return false;
  const slip = /\b(slip(?:\s+gaji)?|payroll|gaji)\b/.test(source);
  const check =
    /\b(cek|periksa|audit|masuk|siap|gagal|error|eror|bermasalah|lengkap|terkirim|terbit|jadi|valid)\b/.test(
      source
    );
  return slip && check;
}
