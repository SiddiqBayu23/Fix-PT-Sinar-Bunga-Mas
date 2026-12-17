/**
 * Audit kesiapan slip gaji: memastikan setiap karyawan aktif pada periode
 * berjalan punya data yang cukup untuk menghasilkan slip, lalu mendeteksi
 * hasil perhitungan yang tidak wajar (gaji pokok kosong, periode gagal dihitung,
 * take home pay negatif).
 *
 * Dipakai chat AI ("cek slip gaji bulan ini") dan Panel Notifikasi HRD, sehingga
 * kesalahan data yang membuat slip gagal muncul tanpa harus membuka Payroll.
 */

import {
  DEFAULT_PAYROLL_SETTINGS,
  calculatePayslip,
  resolveEffectivePayrollSettings,
  resolvePayrollPeriodRange,
  type PayrollPeriodRange,
} from './hrisLogic';
import type {
  AttendanceRecord,
  Employee,
  LeaveRequest,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
  UserPayrollConfig,
} from '../types/hris';

export type PayslipAuditStatus = 'siap' | 'perhatian' | 'gagal';

export interface PayslipAuditIssue {
  severity: 'error' | 'warning';
  message: string;
}

export interface PayslipAuditRow {
  uid: string;
  name: string;
  division: string;
  status: PayslipAuditStatus;
  workDaysTarget: number;
  attendanceDays: number;
  grossPay: number;
  netPay: number;
  issues: PayslipAuditIssue[];
}

export interface PayslipAuditResult {
  periodKey: string;
  periodLabel: string;
  range: PayrollPeriodRange;
  rows: PayslipAuditRow[];
  errorCount: number;
  warningCount: number;
  totalNetPay: number;
}

export interface PayslipAuditParams {
  employees: Employee[];
  attendance: AttendanceRecord[];
  overtimes: OvertimeRequest[];
  leaves: LeaveRequest[];
  payslipComponents: PayslipComponent[];
  payrollSettings: PayrollSettings;
  userPayrollConfigs: Record<string, UserPayrollConfig>;
  periodKey: string;
  periodLabel: string;
}

/** Perhitungan slip bisa melempar galat (data rusak) — audit menangkapnya per karyawan. */
export function auditPayslipPeriod(params: PayslipAuditParams): PayslipAuditResult {
  const range = resolvePayrollPeriodRange(
    params.periodKey,
    params.periodLabel,
    params.payrollSettings ?? DEFAULT_PAYROLL_SETTINGS
  );
  // Kelompokkan sekali per karyawan: calculatePayslip memindai array yang
  // diberikan, jadi jangan berikan seluruh riwayat absensi untuk tiap slip.
  const attendanceByUid = new Map<string, AttendanceRecord[]>();
  for (const record of params.attendance) {
    if (record.date < range.startDate || record.date > range.endDate) continue;
    const bucket = attendanceByUid.get(record.uid);
    if (bucket) bucket.push(record);
    else attendanceByUid.set(record.uid, [record]);
  }
  const overtimeByUid = new Map<string, OvertimeRequest[]>();
  for (const request of params.overtimes) {
    if (request.date < range.startDate || request.date > range.endDate) continue;
    const bucket = overtimeByUid.get(request.uid);
    if (bucket) bucket.push(request);
    else overtimeByUid.set(request.uid, [request]);
  }
  const leavesByUid = new Map<string, LeaveRequest[]>();
  for (const leave of params.leaves) {
    if (leave.endDate < range.startDate || leave.startDate > range.endDate) continue;
    const bucket = leavesByUid.get(leave.uid);
    if (bucket) bucket.push(leave);
    else leavesByUid.set(leave.uid, [leave]);
  }

  const rows = params.employees
    .filter((employee) => employee.active)
    .map((employee): PayslipAuditRow => {
      const userConfig = params.userPayrollConfigs[employee.uid];
      const { workDaysTarget } = resolveEffectivePayrollSettings(
        params.payrollSettings,
        userConfig,
        range
      );
      const issues: PayslipAuditIssue[] = [];
      let attendanceDays = 0;
      let grossPay = 0;
      let netPay = 0;

      if (!(employee.baseSalary > 0)) {
        issues.push({
          severity: 'error',
          message: 'Gaji pokok belum diisi — slip tidak bisa dihitung sampai HRD melengkapi nominalnya.',
        });
      }
      if (!(workDaysTarget > 0)) {
        issues.push({
          severity: 'error',
          message: 'Target hari kerja 0 — pembagi gaji harian tidak valid.',
        });
      }

      try {
        const slip = calculatePayslip(
          employee,
          params.periodKey,
          params.periodLabel,
          attendanceByUid.get(employee.uid) ?? [],
          overtimeByUid.get(employee.uid) ?? [],
          params.payslipComponents,
          params.payrollSettings,
          userConfig,
          [],
          leavesByUid.get(employee.uid) ?? []
        );
        attendanceDays = slip.attendanceDays;
        grossPay = slip.grossPay;
        netPay = slip.netPay;
        if (attendanceDays === 0) {
          issues.push({
            severity: 'warning',
            message: 'Belum ada absensi pada periode ini — slip berisi gaji kehadiran Rp0.',
          });
        }
        if (slip.netPay < 0) {
          issues.push({
            severity: 'error',
            message: `Take home pay negatif (${slip.netPay}) — potongan melebihi penghasilan.`,
          });
        } else if (slip.netPay === 0 && attendanceDays > 0) {
          issues.push({
            severity: 'error',
            message: 'Take home pay Rp0 padahal ada kehadiran — periksa komponen potongan.',
          });
        }
      } catch (error) {
        issues.push({
          severity: 'error',
          message: `Perhitungan gagal: ${error instanceof Error ? error.message : 'galat tidak dikenal'}.`,
        });
      }

      const hasError = issues.some((issue) => issue.severity === 'error');
      return {
        uid: employee.uid,
        name: employee.name,
        division: employee.division,
        status: hasError ? 'gagal' : issues.length > 0 ? 'perhatian' : 'siap',
        workDaysTarget,
        attendanceDays,
        grossPay,
        netPay,
        issues,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  return {
    periodKey: params.periodKey,
    periodLabel: range.periodLabel || params.periodLabel,
    range,
    rows,
    errorCount: rows.filter((row) => row.status === 'gagal').length,
    warningCount: rows.filter((row) => row.status === 'perhatian').length,
    totalNetPay: rows.reduce((total, row) => total + row.netPay, 0),
  };
}

const STATUS_LABEL: Record<PayslipAuditStatus, string> = {
  siap: 'Siap',
  perhatian: 'Perlu dicek',
  gagal: 'Gagal',
};

export function buildPayslipAuditTable(result: PayslipAuditResult): {
  title: string;
  headers: string[];
  rows: string[][];
} {
  return {
    title: `Audit Slip Gaji ${result.periodLabel}`,
    headers: [
      'Nama',
      'Divisi',
      'Status',
      'Target Hari',
      'Hari Hadir',
      'Bruto',
      'Take Home Pay',
      'Catatan',
    ],
    rows: result.rows.map((row) => [
      row.name,
      row.division,
      STATUS_LABEL[row.status],
      String(row.workDaysTarget),
      String(row.attendanceDays),
      String(row.grossPay),
      String(row.netPay),
      row.issues.map((issue) => issue.message).join(' '),
    ]),
  };
}

export function buildPayslipAuditNarrative(result: PayslipAuditResult): string {
  const lines = [
    `Audit slip gaji **${result.periodLabel}** (${result.range.rangeLabel}).`,
    '',
    `- Karyawan aktif: **${result.rows.length}**`,
    `- Slip siap: **${result.rows.length - result.errorCount - result.warningCount}**`,
    `- Perlu dicek: **${result.warningCount}**`,
    `- Gagal dibuat: **${result.errorCount}**`,
  ];
  const failed = result.rows.filter((row) => row.status === 'gagal');
  if (failed.length > 0) {
    lines.push('', 'Kesalahan yang harus diperbaiki:');
    for (const row of failed.slice(0, 10)) {
      lines.push(`- **${row.name}** (${row.division}): ${row.issues[0]?.message ?? 'perhitungan gagal'}`);
    }
    if (failed.length > 10) lines.push(`- …dan ${failed.length - 10} karyawan lain (lihat tabel).`);
    lines.push(
      '',
      'Ringkasan yang sama juga muncul di **Panel Notifikasi Beranda** HRD sampai data diperbaiki.'
    );
  } else {
    lines.push('', 'Tidak ada slip yang gagal dibuat. Tabel lengkap bisa diunduh di kartu bawah.');
  }
  return lines.join('\n');
}

export interface PayrollNotificationSummary {
  severity: 'error';
  title: string;
  description: string;
}

/**
 * Ringkasan untuk Panel Notifikasi. `null` = tidak ada kesalahan yang perlu
 * ditampilkan (peringatan "belum ada absensi" saja tidak memenuhi syarat).
 */
export function summarizePayrollNotification(
  result: PayslipAuditResult
): PayrollNotificationSummary | null {
  const failed = result.rows.filter((row) => row.status === 'gagal');
  if (failed.length === 0) return null;
  const names = failed.slice(0, 3).map((row) => row.name).join(', ');
  const reasons = Array.from(
    new Set(
      failed
        .map((row) => row.issues.find((issue) => issue.severity === 'error')?.message ?? '')
        .filter(Boolean)
    )
  ).slice(0, 2);
  return {
    severity: 'error',
    title: `${failed.length} Slip Gaji ${result.periodLabel} Gagal Dibuat`,
    description: `${names}${failed.length > 3 ? ` dan ${failed.length - 3} lainnya` : ''}. ${
      reasons.join(' ') || 'Data payroll belum lengkap.'
    } Ketik "cek slip gaji ${result.periodLabel.toLowerCase()}" di menu AI untuk rincian dan unduhan.`,
  };
}
