import test from 'node:test';
import assert from 'node:assert/strict';
import { auditWorkDays, buildWorkDaysAuditTable } from './workDaysAudit';
import type { WorkDaysAuditEmployee } from './workDaysAudit';

const EMPLOYEES: WorkDaysAuditEmployee[] = [
  { uid: 'u1', name: 'Budi Santoso', division: 'Security', active: true },
  { uid: 'u2', name: 'Ani Wijaya', division: 'Security', active: true },
  { uid: 'u3', name: 'Citra Lestari', division: 'Operasional', active: false },
  { uid: 'u4', name: 'Dewi Anggraini', division: 'HRD', active: true, attendanceExempt: true },
];

function datesInDecember(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`);
}

test('auditWorkDays: target 26 hari, jadwal kurang, bebas absen, nonaktif diabaikan', () => {
  const schedules = [
    ...datesInDecember(26).map((date) => ({ uid: 'u1', date })),
    ...datesInDecember(20).map((date) => ({ uid: 'u2', date })),
  ];
  const attendance = datesInDecember(20).map((date) => ({
    uid: 'u1',
    date,
    adminValidationStatus: 'Valid' as const,
  }));

  const result = auditWorkDays({
    employees: EMPLOYEES,
    schedules,
    attendance,
    leaves: [],
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });

  assert.equal(result.rows.length, 3, 'karyawan nonaktif tidak ikut');
  const budi = result.rows.find((row) => row.uid === 'u1');
  const ani = result.rows.find((row) => row.uid === 'u2');
  const dewi = result.rows.find((row) => row.uid === 'u4');

  assert.equal(budi?.target, 26);
  assert.equal(budi?.scheduledDays, 26);
  assert.equal(budi?.attendedDays, 20);
  assert.equal(budi?.status, 'ok');

  assert.equal(ani?.scheduledDays, 20);
  assert.equal(ani?.shortfall, 6);
  assert.equal(ani?.status, 'kurang');

  assert.equal(dewi?.status, 'bebas-absen');
  assert.equal(dewi?.shortfall, 0);

  assert.equal(result.totalShortfall, 6);
  assert.equal(result.shortCount, 1);
});

test('auditWorkDays: cuti disetujui mengurangi kebutuhan jadwal', () => {
  const schedules = datesInDecember(24).map((date) => ({ uid: 'u2', date }));
  const result = auditWorkDays({
    employees: EMPLOYEES.filter((employee) => employee.uid === 'u2'),
    schedules,
    attendance: [],
    leaves: [
      {
        uid: 'u2',
        startDate: '2026-12-01',
        endDate: '2026-12-02',
        status: 'Disetujui',
      },
    ],
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });

  const ani = result.rows[0];
  assert.equal(ani?.leaveDays, 2);
  assert.equal(ani?.requiredDays, 24);
  assert.equal(ani?.scheduledDays, 24);
  assert.equal(ani?.status, 'ok');
});

test('auditWorkDays: tanpa jadwal ditandai terpisah dan tabelnya lengkap', () => {
  const result = auditWorkDays({
    employees: EMPLOYEES.filter((employee) => employee.uid === 'u1'),
    schedules: [],
    attendance: [],
    leaves: [],
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });

  assert.equal(result.rows[0]?.status, 'tanpa-jadwal');
  assert.equal(result.noScheduleCount, 1);
  const table = buildWorkDaysAuditTable(result);
  assert.equal(table.headers[0], 'Nama');
  assert.equal(table.rows[0]?.[0], 'Budi Santoso');
  assert.equal(table.rows[0]?.[7], 'Belum ada jadwal');
});
