/**
 * Audit rencana hari kerja per periode gaji (bawaan 26 hari, mengikuti
 * Pengaturan Payroll). Dipakai chat AI ("cek 26 hari kerja bulan ini") dan
 * dapat dipakai panel lain: hasilnya murni dari jadwal, absensi, cuti, serta
 * target hari kerja per karyawan.
 */

import {
  DEFAULT_PAYROLL_SETTINGS,
  resolveEffectivePayrollSettings,
  resolvePayrollPeriodRange,
  type PayrollPeriodRange,
} from './hrisLogic';
import { collectApprovedLeaveDates } from './schedulePlanner';
import type { PayrollSettings, UserPayrollConfig } from '../types/hris';

export type WorkDaysStatus = 'ok' | 'kurang' | 'tanpa-jadwal' | 'bebas-absen';

export interface WorkDaysAuditEmployee {
  uid: string;
  name: string;
  division: string;
  active: boolean;
  attendanceExempt?: boolean;
}

export interface WorkDaysAuditSchedule {
  uid: string;
  date: string;
}

export interface WorkDaysAuditAttendance {
  uid: string;
  date: string;
  adminValidationStatus?: 'Menunggu' | 'Valid' | 'Ditolak';
}

export interface WorkDaysLeave {
  uid: string;
  startDate: string;
  endDate: string;
  status: string;
  hrdStatus?: string;
  supervisorStatus?: string;
}

export interface WorkDaysAuditRow {
  uid: string;
  name: string;
  division: string;
  target: number;
  /** Hari yang sudah ada di jadwal shift pada periode ini. */
  scheduledDays: number;
  /** Hari dengan catatan absensi (tanpa yang ditolak HRD). */
  attendedDays: number;
  /** Hari cuti/izin disetujui yang mengurangi kebutuhan jadwal. */
  leaveDays: number;
  /** target − cuti; jumlah hari kerja yang perlu dijadwalkan. */
  requiredDays: number;
  /** Selisih jadwal terhadap `requiredDays`. */
  shortfall: number;
  status: WorkDaysStatus;
  note: string;
}

export interface WorkDaysAuditResult {
  periodKey: string;
  periodLabel: string;
  range: PayrollPeriodRange;
  rows: WorkDaysAuditRow[];
  /** Total kekurangan hari di semua karyawan. */
  totalShortfall: number;
  okCount: number;
  shortCount: number;
  noScheduleCount: number;
}

export interface WorkDaysAuditParams {
  employees: WorkDaysAuditEmployee[];
  schedules: WorkDaysAuditSchedule[];
  attendance: WorkDaysAuditAttendance[];
  leaves: WorkDaysLeave[];
  payrollSettings?: PayrollSettings;
  userPayrollConfigs?: Record<string, UserPayrollConfig>;
  periodKey: string;
  periodLabel: string;
}

/**
 * Hitung hari kerja yang sudah direncanakan vs target periode. Karyawan aktif
 * dengan jadwal kosong tetap muncul supaya HRD tahu siapa yang belum dijadwalkan.
 */
export function auditWorkDays(params: WorkDaysAuditParams): WorkDaysAuditResult {
  const settings = params.payrollSettings ?? DEFAULT_PAYROLL_SETTINGS;
  const range = resolvePayrollPeriodRange(params.periodKey, params.periodLabel, settings);
  const leaveDates = collectApprovedLeaveDates(
    params.leaves,
    range.startDate,
    range.endDate
  );

  // Hitung per uid sekali agar tidak memindai seluruh jadwal untuk tiap karyawan.
  const scheduledCount = new Map<string, number>();
  const scheduledDates = new Map<string, Set<string>>();
  for (const item of params.schedules) {
    if (item.date < range.startDate || item.date > range.endDate) continue;
    const dates = scheduledDates.get(item.uid) ?? new Set<string>();
    if (dates.has(item.date)) continue;
    dates.add(item.date);
    scheduledDates.set(item.uid, dates);
    scheduledCount.set(item.uid, dates.size);
  }

  const attendedCount = new Map<string, number>();
  const attendedDates = new Map<string, Set<string>>();
  for (const item of params.attendance) {
    if (item.date < range.startDate || item.date > range.endDate) continue;
    if (item.adminValidationStatus === 'Ditolak') continue;
    const dates = attendedDates.get(item.uid) ?? new Set<string>();
    if (dates.has(item.date)) continue;
    dates.add(item.date);
    attendedDates.set(item.uid, dates);
    attendedCount.set(item.uid, dates.size);
  }

  const rows: WorkDaysAuditRow[] = params.employees
    .filter((employee) => employee.active)
    .map((employee) => {
      const { workDaysTarget } = resolveEffectivePayrollSettings(
        settings,
        params.userPayrollConfigs?.[employee.uid],
        range
      );
      const leaveDays = (leaveDates[employee.uid] ?? []).length;
      const requiredDays = Math.max(0, workDaysTarget - leaveDays);
      const scheduledDays = scheduledCount.get(employee.uid) ?? 0;
      const attendedDays = attendedCount.get(employee.uid) ?? 0;

      let status: WorkDaysStatus;
      let shortfall = 0;
      let note = '';
      if (employee.attendanceExempt) {
        status = 'bebas-absen';
        note = 'Karyawan bebas absen — target hari kerja tidak dicek.';
      } else if (requiredDays === 0) {
        status = 'ok';
        note = 'Seluruh periode tertutup cuti/izin disetujui.';
      } else if (scheduledDays === 0) {
        status = 'tanpa-jadwal';
        shortfall = requiredDays;
        note = `Belum ada jadwal pada ${range.rangeLabel}.`;
      } else if (scheduledDays < requiredDays) {
        status = 'kurang';
        shortfall = requiredDays - scheduledDays;
        note = `Jadwal kurang ${shortfall} hari dari target ${requiredDays} hari kerja.`;
      } else {
        status = 'ok';
        note = 'Jadwal memenuhi target hari kerja.';
      }

      return {
        uid: employee.uid,
        name: employee.name,
        division: employee.division,
        target: workDaysTarget,
        scheduledDays,
        attendedDays,
        leaveDays,
        requiredDays,
        shortfall,
        status,
        note,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  return {
    periodKey: params.periodKey,
    periodLabel: range.periodLabel || params.periodLabel,
    range,
    rows,
    totalShortfall: rows.reduce((total, row) => total + row.shortfall, 0),
    okCount: rows.filter((row) => row.status === 'ok' || row.status === 'bebas-absen').length,
    shortCount: rows.filter((row) => row.status === 'kurang').length,
    noScheduleCount: rows.filter((row) => row.status === 'tanpa-jadwal').length,
  };
}

const STATUS_LABEL: Record<WorkDaysStatus, string> = {
  ok: 'Cukup',
  kurang: 'Kurang',
  'tanpa-jadwal': 'Belum ada jadwal',
  'bebas-absen': 'Bebas absen',
};

export function buildWorkDaysAuditTable(result: WorkDaysAuditResult): {
  title: string;
  headers: string[];
  rows: string[][];
} {
  return {
    title: `Audit Hari Kerja ${result.periodLabel}`,
    headers: [
      'Nama',
      'Divisi',
      'Target Hari',
      'Dijadwalkan',
      'Hadir',
      'Cuti',
      'Kurang',
      'Status',
      'Catatan',
    ],
    rows: result.rows.map((row) => [
      row.name,
      row.division,
      String(row.target),
      String(row.scheduledDays),
      String(row.attendedDays),
      String(row.leaveDays),
      String(row.shortfall),
      STATUS_LABEL[row.status],
      row.note,
    ]),
  };
}

/** Narasi ringkas untuk balon chat AI. */
export function buildWorkDaysAuditNarrative(result: WorkDaysAuditResult): string {
  const lines = [
    `Audit hari kerja **${result.periodLabel}** (${result.range.rangeLabel}).`,
    '',
    `- Karyawan dicek: **${result.rows.length}**`,
    `- Memenuhi target: **${result.okCount}**`,
    `- Jadwal kurang: **${result.shortCount}**`,
    `- Belum punya jadwal: **${result.noScheduleCount}**`,
    `- Total kekurangan: **${result.totalShortfall} hari**`,
  ];
  const problems = result.rows.filter((row) => row.shortfall > 0);
  if (problems.length > 0) {
    lines.push('', 'Perlu tindakan:');
    for (const row of problems.slice(0, 10)) {
      lines.push(`- **${row.name}** (${row.division}): ${row.note}`);
    }
    if (problems.length > 10) lines.push(`- …dan ${problems.length - 10} karyawan lain (lihat tabel).`);
  } else {
    lines.push('', 'Semua karyawan aktif sudah memenuhi target hari kerja periode ini.');
  }
  lines.push('', 'Unduh tabel lengkap lewat kartu di bawah (Excel/CSV/Markdown).');
  return lines.join('\n');
}
