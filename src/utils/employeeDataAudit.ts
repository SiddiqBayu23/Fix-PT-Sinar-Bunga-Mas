/**
 * Audit & konteks data karyawan untuk Asisten AI HRD (tanpa membocorkan PII sensitif).
 *
 * Dipakai untuk:
 * 1. Memberi konteks karyawan yang akurat kepada model AI saat HRD bertanya /
 *    memeriksa data karyawan ("cek data karyawan", "siapa kontrak mau habis?",
 *    "siapa datanya belum lengkap?", "cek karyawan divisi Security").
 * 2. Menyusun ringkasan & tabel audit lokal yang bisa diunduh ke Excel/CSV/MD.
 *
 * Prinsip privasi: nomor NIK, KK, NPWP, rekening bank, dan nominal gaji TIDAK
 * pernah dimasukkan ke string konteks model — hanya status kelengkapannya
 * (`OK` / `Kurang`).
 */

import type {
  AttendanceRecord,
  ContractScanReviewStatus,
  Employee,
  EmployeeContractDocument,
  EmployeeDocumentKind,
  EmployeeDocumentValidationMeta,
  LeaveRequest,
  ScheduleEntry,
} from '../types/hris';
import { contractScanStatusOf } from './contractText';
import { evaluateEmployeeDocumentVerification } from './hrisLogic';
import { parseKkNumber, parseNik } from './identityAudit';

export type ContractHealth = 'pkwtt' | 'aktif' | 'segera-habis' | 'habis' | 'belum-diisi';

export interface EmployeeDataAuditRow {
  uid: string;
  name: string;
  email: string;
  division: string;
  position: string;
  role: string;
  active: boolean;
  attendanceExempt: boolean;
  shiftCode: string;
  joinDate: string;
  contractType: string;
  contractEnd: string;
  contractSigned: boolean;
  contractScanStatus: ContractScanReviewStatus;
  contractHealth: ContractHealth;
  daysToContractEnd: number | null;
  /** Daftar kekurangan data (tanpa nilai sensitif). */
  missingFields: string[];
  ktpStatus: string;
  kkStatus: string;
  /** Statistik operasional periode berjalan (bulan ini). */
  attendedThisMonth: number;
  lateThisMonth: number;
  scheduledThisMonth: number;
  recentShiftSummary: string;
}

export interface EmployeeDataAuditSummary {
  today: string;
  monthKey: string;
  total: number;
  active: number;
  inactive: number;
  completeCount: number;
  incompleteCount: number;
  contractExpiringCount: number;
  contractExpiredCount: number;
  unsignedContractCount: number;
  waitingContractValidationCount: number;
  rows: EmployeeDataAuditRow[];
}

function diffDaysIso(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return null;
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

function evaluateContractHealth(
  employee: Pick<Employee, 'contractType' | 'contractEnd'>,
  today: string
): { health: ContractHealth; daysRemaining: number | null } {
  if (employee.contractType === 'PKWTT') {
    return { health: 'pkwtt', daysRemaining: null };
  }
  const end = (employee.contractEnd ?? '').trim();
  if (!end) return { health: 'belum-diisi', daysRemaining: null };
  const days = diffDaysIso(today, end);
  if (days === null) return { health: 'belum-diisi', daysRemaining: null };
  if (days < 0) return { health: 'habis', daysRemaining: days };
  if (days <= 30) return { health: 'segera-habis', daysRemaining: days };
  return { health: 'aktif', daysRemaining: days };
}

export interface BuildEmployeeDataAuditParams {
  employees: Employee[];
  attendance?: AttendanceRecord[];
  schedules?: ScheduleEntry[];
  leaves?: LeaveRequest[];
  employeeDocuments?: Record<string, Partial<Record<EmployeeDocumentKind, string>>>;
  employeeDocumentMeta?: Record<string, Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>>>;
  employeeContracts?: Record<string, EmployeeContractDocument>;
  today: string;
}

/** Hitung audit komprehensif seluruh karyawan (lokal, aman, tanpa PII mentah ke AI). */
export function buildEmployeeDataAudit(params: BuildEmployeeDataAuditParams): EmployeeDataAuditSummary {
  const {
    employees,
    attendance = [],
    schedules = [],
    employeeDocuments = {},
    employeeDocumentMeta = {},
    employeeContracts = {},
    today,
  } = params;
  const monthKey = today.slice(0, 7);

  const attendedDaysByUid = new Map<string, Set<string>>();
  const lateCountByUid = new Map<string, number>();
  for (const record of attendance) {
    if (!record.date.startsWith(monthKey)) continue;
    if (record.adminValidationStatus === 'Ditolak') continue;
    const set = attendedDaysByUid.get(record.uid) ?? new Set<string>();
    set.add(record.date);
    attendedDaysByUid.set(record.uid, set);
    if ((record.lateMinutes ?? 0) > 0) {
      lateCountByUid.set(record.uid, (lateCountByUid.get(record.uid) ?? 0) + 1);
    }
  }

  const scheduledDaysByUid = new Map<string, Set<string>>();
  const shiftCountsByUid = new Map<string, Map<string, number>>();
  for (const item of schedules) {
    if (!item.date.startsWith(monthKey)) continue;
    const dates = scheduledDaysByUid.get(item.uid) ?? new Set<string>();
    dates.add(item.date);
    scheduledDaysByUid.set(item.uid, dates);
    const shiftMap = shiftCountsByUid.get(item.uid) ?? new Map<string, number>();
    shiftMap.set(item.shiftCode, (shiftMap.get(item.shiftCode) ?? 0) + 1);
    shiftCountsByUid.set(item.uid, shiftMap);
  }

  const rows: EmployeeDataAuditRow[] = employees
    .map((employee) => {
      const missingFields: string[] = [];
      if (!String(employee.phone ?? '').trim()) missingFields.push('Telepon');
      if (!String(employee.address ?? '').trim()) missingFields.push('Alamat domisili');
      if (!String(employee.birthDate ?? '').trim()) missingFields.push('Tanggal lahir');
      if (!String(employee.motherName ?? '').trim()) missingFields.push('Nama ibu kandung');

      const nik = parseNik(employee.ktpNumber);
      if (!nik.valid) missingFields.push('NIK (16 digit valid)');
      const kk = parseKkNumber(employee.kkNumber);
      if (!kk.valid) missingFields.push('No. KK (16 digit valid)');

      const docSummary = evaluateEmployeeDocumentVerification({
        documents: employeeDocuments[employee.uid] ?? {},
        meta: employeeDocumentMeta[employee.uid] ?? {},
      });
      if (docSummary.ktpStatus !== 'Valid') missingFields.push(`Foto KTP (${docSummary.ktpStatus})`);
      if (docSummary.kkStatus !== 'Valid') missingFields.push(`Foto KK (${docSummary.kkStatus})`);
      if (!String(employee.bankAccountNumber ?? '').trim()) missingFields.push('Rekening bank');

      const contractDoc = employeeContracts[employee.uid];
      const contractScanStatus = contractScanStatusOf(contractDoc);
      const effectiveContractSigned = employee.contractSigned || contractScanStatus === 'Valid';
      if (contractScanStatus === 'Menunggu') {
        missingFields.push('Pindaian kontrak menunggu validasi HRD');
      } else if (contractScanStatus === 'Ditolak') {
        missingFields.push('Pindaian kontrak ditolak HRD (perlu unggah ulang)');
      } else if (!effectiveContractSigned) {
        missingFields.push('Kontrak belum ditandatangani / diunggah');
      }

      const contract = evaluateContractHealth(employee, today);
      if (contract.health === 'habis') missingFields.push(`Kontrak berakhir (${employee.contractEnd})`);
      else if (contract.health === 'belum-diisi') missingFields.push('Tanggal akhir kontrak');

      const shiftMap = shiftCountsByUid.get(employee.uid);
      const recentShiftSummary =
        shiftMap && shiftMap.size > 0
          ? Array.from(shiftMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([code, count]) => `${code}:${count}`)
              .join(', ')
          : '-';

      return {
        uid: employee.uid,
        name: employee.name,
        email: employee.email,
        division: employee.division,
        position: employee.position,
        role: employee.role,
        active: employee.active,
        attendanceExempt: employee.attendanceExempt === true,
        shiftCode: employee.shiftCode,
        joinDate: employee.joinDate,
        contractType: employee.contractType,
        contractEnd: employee.contractEnd || '-',
        contractSigned: effectiveContractSigned,
        contractScanStatus,
        contractHealth: contract.health,
        daysToContractEnd: contract.daysRemaining,
        missingFields,
        ktpStatus: docSummary.ktpStatus,
        kkStatus: docSummary.kkStatus,
        attendedThisMonth: attendedDaysByUid.get(employee.uid)?.size ?? 0,
        lateThisMonth: lateCountByUid.get(employee.uid) ?? 0,
        scheduledThisMonth: scheduledDaysByUid.get(employee.uid)?.size ?? 0,
        recentShiftSummary,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const activeRows = rows.filter((row) => row.active);
  return {
    today,
    monthKey,
    total: rows.length,
    active: activeRows.length,
    inactive: rows.length - activeRows.length,
    completeCount: activeRows.filter((row) => row.missingFields.length === 0).length,
    incompleteCount: activeRows.filter((row) => row.missingFields.length > 0).length,
    contractExpiringCount: activeRows.filter((row) => row.contractHealth === 'segera-habis').length,
    contractExpiredCount: activeRows.filter((row) => row.contractHealth === 'habis').length,
    unsignedContractCount: activeRows.filter((row) => !row.contractSigned).length,
    waitingContractValidationCount: activeRows.filter(
      (row) => row.contractScanStatus === 'Menunggu'
    ).length,
    rows,
  };
}

/**
 * Susun konteks ringkas & aman (tanpa NIK/KK/rekening/NPWP/gaji) untuk prompt AI
 * supaya model bisa menjawab pertanyaan "cek data karyawan" secara akurat.
 */
export function buildEmployeeAiContext(
  audit: EmployeeDataAuditSummary,
  options: { query?: string; divisions?: string[]; maxRows?: number } = {}
): string {
  if (audit.total === 0) return 'Belum ada data karyawan terdaftar.';
  const maxRows = options.maxRows ?? 60;
  const query = (options.query ?? '').toLowerCase();

  const header = [
    `Ringkasan kelengkapan karyawan aktif (${audit.active} aktif, ${audit.inactive} nonaktif, periode ${audit.monthKey}):`,
    `- Data lengkap: ${audit.completeCount} | Perlu dilengkapi: ${audit.incompleteCount}`,
    `- Kontrak habis: ${audit.contractExpiredCount} | Kontrak <=30 hari: ${audit.contractExpiringCount} | Belum tanda tangan/validasi kontrak: ${audit.unsignedContractCount} | Pindaian kontrak menunggu validasi HRD: ${audit.waitingContractValidationCount}`,
  ];

  // Prioritaskan baris yang cocok dengan nama/divisi di pertanyaan, atau yang punya isu.
  const matchedDivision = (options.divisions ?? []).find((div) =>
    new RegExp(`\\b${div.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(query)
  );
  const mentionsInactive = /non-?aktif|semua/i.test(query);
  const baseRows = mentionsInactive ? audit.rows : audit.rows.filter((row) => row.active);

  const scored = baseRows
    .map((row) => {
      let priority = 0;
      if (matchedDivision && row.division.toLowerCase() === matchedDivision.toLowerCase()) priority += 50;
      if (query && (row.name.toLowerCase().includes(query) || query.includes(row.name.toLowerCase()))) {
        priority += 100;
      }
      if (row.contractHealth === 'habis' || row.contractHealth === 'segera-habis') priority += 10;
      if (row.missingFields.length > 0) priority += 5;
      if (row.lateThisMonth > 0) priority += 3;
      return { row, priority };
    })
    .sort((a, b) => b.priority - a.priority || a.row.name.localeCompare(b.row.name, 'id'))
    .slice(0, maxRows)
    .map((item) => item.row);

  const lines = scored.map((row) => {
    const status = !row.active ? 'Nonaktif' : row.attendanceExempt ? 'BebasAbsen' : 'Aktif';
    const contract =
      row.contractType === 'PKWTT'
        ? `PKWTT [Scan:${row.contractScanStatus}]`
        : `${row.contractType} s/d ${row.contractEnd}${
            row.daysToContractEnd !== null ? ` (${row.daysToContractEnd}h)` : ''
          } [Scan:${row.contractScanStatus}]`;
    const issues = row.missingFields.length > 0 ? row.missingFields.join('; ') : 'Lengkap';
    return `- ${row.name} | ${row.division} | ${row.position} | ${status} | Shift:${row.shiftCode} | ${contract} | Hadir:${row.attendedThisMonth} Telat:${row.lateThisMonth} Jadwal:${row.scheduledThisMonth} (${row.recentShiftSummary}) | Cek: ${issues}`;
  });

  if (baseRows.length > scored.length) {
    lines.push(`(Menampilkan ${scored.length} dari ${baseRows.length} karyawan yang paling relevan.)`);
  }

  return [...header, 'Daftar karyawan (tanpa NIK/rekening/gaji):', ...lines].join('\n');
}

/** Tabel audit kelengkapan data karyawan siap ekspor ke Excel/CSV/MD. */
export function buildEmployeeDataAuditTable(audit: EmployeeDataAuditSummary): {
  title: string;
  headers: string[];
  rows: string[][];
} {
  return {
    title: `Audit Data Karyawan ${audit.today}`,
    headers: [
      'Nama',
      'Divisi',
      'Jabatan',
      'Status',
      'Shift',
      'Kontrak',
      'Akhir Kontrak',
      'Hadir Bulan Ini',
      'Telat Bulan Ini',
      'Kelengkapan',
      'Kekurangan Data',
    ],
    rows: audit.rows
      .filter((row) => row.active)
      .map((row) => [
        row.name,
        row.division,
        row.position,
        row.attendanceExempt ? 'Bebas Absen' : 'Aktif',
        row.shiftCode,
        row.contractType,
        row.contractType === 'PKWTT' ? 'Tetap' : row.contractEnd,
        String(row.attendedThisMonth),
        String(row.lateThisMonth),
        row.missingFields.length === 0 ? 'Lengkap' : 'Belum Lengkap',
        row.missingFields.length === 0 ? '-' : row.missingFields.join('; '),
      ]),
  };
}
