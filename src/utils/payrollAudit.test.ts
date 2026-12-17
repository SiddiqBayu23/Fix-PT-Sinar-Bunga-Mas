import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPayslipPeriod,
  buildPayslipAuditTable,
  summarizePayrollNotification,
} from './payrollAudit';
import { DEFAULT_PAYROLL_SETTINGS } from './hrisLogic';
import type { AttendanceRecord, Employee } from '../types/hris';

const EMPLOYEE: Employee = {
  uid: 'uid_staf_01',
  nik: 'OPS-0001',
  name: 'Karyawan Tetap',
  position: 'Staf Operasional',
  division: 'Operasional',
  role: 'employee',
  shiftCode: 'REGULER',
  email: 'tetap@sinarbungamas.co.id',
  phone: '0812-0000-0000',
  address: 'Jakarta',
  joinDate: '2026-01-01',
  contractType: 'PKWTT',
  contractEnd: '2029-01-01',
  contractSigned: true,
  contractSignedAt: '2026-01-01 08:00 WIB',
  baseSalary: 5_000_000,
  leaveQuota: 12,
  active: true,
  gender: 'Laki-laki',
  maritalStatus: '',
  childrenCount: 0,
  ptkpStatus: 'TK/0',
  npwpNumber: '',
  attendanceExempt: false,
};

function attendanceOn(date: string): AttendanceRecord {
  return {
    id: `att-${date}`,
    uid: EMPLOYEE.uid,
    nik: EMPLOYEE.nik,
    employeeName: EMPLOYEE.name,
    division: EMPLOYEE.division,
    date,
    shiftCode: 'REGULER',
    clockInTime: '08:00:00',
    clockInPhotoVerified: true,
    clockInLat: 0,
    clockInLng: 0,
    clockInAddress: 'Kantor',
    clockInDistanceMeters: 5,
    lateMinutes: 0,
    clockOutTime: '16:00:00',
    clockOutPhotoVerified: true,
    clockOutLat: 0,
    clockOutLng: 0,
    clockOutAddress: 'Kantor',
    workMinutes: 480,
    status: 'Selesai',
    adminValidationStatus: 'Valid',
  };
}

function audit(overrides: Partial<Parameters<typeof auditPayslipPeriod>[0]> = {}) {
  return auditPayslipPeriod({
    employees: [EMPLOYEE],
    attendance: ['2026-12-01', '2026-12-02', '2026-12-03'].map(attendanceOn),
    overtimes: [],
    leaves: [],
    payslipComponents: [],
    payrollSettings: DEFAULT_PAYROLL_SETTINGS,
    userPayrollConfigs: {},
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
    ...overrides,
  });
}

test('auditPayslipPeriod: slip normal siap dan nilai dihitung lokal', () => {
  const result = audit();
  const row = result.rows[0];
  assert.equal(result.errorCount, 0);
  assert.equal(row?.status, 'siap');
  assert.equal(row?.attendanceDays, 3);
  assert.ok((row?.netPay ?? 0) > 0);
  assert.ok((row?.grossPay ?? 0) > 0);
  assert.equal(buildPayslipAuditTable(result).headers[0], 'Nama');
});

test('auditPayslipPeriod: gaji pokok kosong ditandai gagal + notifikasi panel', () => {
  const result = audit({ employees: [{ ...EMPLOYEE, baseSalary: 0 }] });
  const row = result.rows[0];
  assert.equal(row?.status, 'gagal');
  assert.equal(result.errorCount, 1);
  assert.match(row?.issues[0]?.message ?? '', /Gaji pokok belum diisi/);

  const notice = summarizePayrollNotification(result);
  assert.ok(notice);
  assert.match(notice?.title ?? '', /Slip Gaji Desember 2026 Gagal Dibuat/);
  assert.match(notice?.description ?? '', /Karyawan Tetap/);
});

test('auditPayslipPeriod: karyawan nonaktif tidak ikut audit', () => {
  const result = audit({ employees: [{ ...EMPLOYEE, active: false, baseSalary: 0 }] });
  assert.equal(result.rows.length, 0);
  assert.equal(summarizePayrollNotification(result), null);
});
