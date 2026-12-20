import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmployeeAiContext,
  buildEmployeeDataAudit,
  buildEmployeeDataAuditTable,
} from './employeeDataAudit';
import type { Employee } from '../types/hris';

function makeEmployee(overrides: Partial<Employee> = {}): Employee {
  return {
    uid: 'u1',
    nik: 'SBM-001',
    name: 'Budi Santoso',
    position: 'Staf Security',
    division: 'Security',
    role: 'employee',
    shiftCode: 'PAGI',
    email: 'budi@sbm.local',
    phone: '081234567890',
    address: 'Jl. Melati No. 1',
    joinDate: '2025-01-10',
    contractType: 'PKWT',
    contractEnd: '2026-12-30',
    contractSigned: true,
    contractSignedAt: '2025-01-10',
    baseSalary: 4500000,
    leaveQuota: 12,
    active: true,
    ktpNumber: '3175011505900001',
    kkNumber: '3175010101010002',
    birthDate: '1990-05-15',
    motherName: 'Siti Aminah',
    bankAccountNumber: '1234567890',
    ...overrides,
  };
}

test('buildEmployeeDataAudit menghitung kelengkapan, kontrak hampir habis, dan statistik bulan ini', () => {
  const emp1 = makeEmployee();
  const emp2 = makeEmployee({
    uid: 'u2',
    name: 'Ani Wijaya',
    division: 'Operasional',
    ktpNumber: '',
    kkNumber: '',
    phone: '',
    bankAccountNumber: '',
    contractType: 'PKWT',
    contractEnd: '2026-12-01',
    contractSigned: false,
  });

  const audit = buildEmployeeDataAudit({
    employees: [emp1, emp2],
    today: '2026-12-15',
    employeeDocumentMeta: {
      u1: {
        ktp: { validationStatus: 'Valid' },
        kk: { validationStatus: 'Valid' },
      },
    },
    employeeDocuments: {
      u1: { ktp: 'ktp.jpg', kk: 'kk.jpg' },
    },
    attendance: [
      {
        id: 'a1',
        uid: 'u1',
        nik: 'SBM-001',
        employeeName: 'Budi Santoso',
        division: 'Security',
        date: '2026-12-14',
        shiftCode: 'PAGI',
        clockInTime: '07:15:00',
        clockInPhotoVerified: true,
        clockInLat: -6.2,
        clockInLng: 106.8,
        clockInAddress: 'Kantor',
        clockInDistanceMeters: 10,
        lateMinutes: 15,
        clockOutTime: '15:00:00',
        clockOutPhotoVerified: true,
        clockOutLat: -6.2,
        clockOutLng: 106.8,
        clockOutAddress: 'Kantor',
        workMinutes: 465,
        status: 'Terlambat',
      },
    ],
    schedules: [
      {
        id: 's1',
        uid: 'u1',
        nik: 'SBM-001',
        date: '2026-12-14',
        shiftCode: 'PAGI',
        location: 'Kantor',
        notes: '',
        patrolCompleted: false,
      },
    ],
  });

  assert.equal(audit.total, 2);
  assert.equal(audit.active, 2);
  assert.equal(audit.completeCount, 1);
  assert.equal(audit.incompleteCount, 1);
  assert.equal(audit.contractExpiringCount, 1);
  assert.equal(audit.contractExpiredCount, 1);
  assert.equal(audit.unsignedContractCount, 1);

  const budi = audit.rows.find((row) => row.uid === 'u1')!;
  assert.deepEqual(budi.missingFields, []);
  assert.equal(budi.attendedThisMonth, 1);
  assert.equal(budi.lateThisMonth, 1);
  assert.equal(budi.scheduledThisMonth, 1);
  assert.equal(budi.recentShiftSummary, 'PAGI:1');
});

test('buildEmployeeAiContext tidak membocorkan NIK, KK, rekening, atau gaji ke prompt', () => {
  const emp = makeEmployee({
    ktpNumber: '3175011505900001',
    kkNumber: '3175010101010002',
    bankAccountNumber: '998877665544',
    baseSalary: 9876543,
  });
  const audit = buildEmployeeDataAudit({ employees: [emp], today: '2026-12-15' });
  const ctx = buildEmployeeAiContext(audit, {
    query: 'cek data Budi Santoso',
    divisions: ['Security'],
  });

  assert.match(ctx, /Budi Santoso/);
  assert.match(ctx, /Security/);
  assert.ok(!ctx.includes('3175011505900001'), 'NIK mentah dilarang masuk konteks AI');
  assert.ok(!ctx.includes('3175010101010002'), 'KK mentah dilarang masuk konteks AI');
  assert.ok(!ctx.includes('998877665544'), 'Rekening dilarang masuk konteks AI');
  assert.ok(!ctx.includes('9876543'), 'Nominal gaji dilarang masuk konteks AI');

  const table = buildEmployeeDataAuditTable(audit);
  assert.equal(table.rows.length, 1);
  assert.equal(table.headers[0], 'Nama');
});

test('buildEmployeeDataAudit menyinkronkan status scan kontrak Valid / Menunggu / Ditolak', () => {
  const empWaiting = makeEmployee({ uid: 'u-wait', name: 'Citra', contractSigned: false });
  const empValid = makeEmployee({ uid: 'u-valid', name: 'Dodi', contractSigned: false });

  const audit = buildEmployeeDataAudit({
    employees: [empWaiting, empValid],
    today: '2026-12-15',
    employeeContracts: {
      'u-wait': {
        uid: 'u-wait',
        contractNumber: 'No. 1',
        introText: '',
        clauses: [],
        notes: '',
        updatedAt: '2026-12-15',
        signedScanUrl: 'contracts/u-wait/pkwt.pdf',
        signedScanReviewStatus: 'Menunggu',
      },
      'u-valid': {
        uid: 'u-valid',
        contractNumber: 'No. 2',
        introText: '',
        clauses: [],
        notes: '',
        updatedAt: '2026-12-15',
        signedScanUrl: 'contracts/u-valid/pkwt.pdf',
        signedScanReviewStatus: 'Valid',
      },
    },
  });

  assert.equal(audit.waitingContractValidationCount, 1);
  const waitRow = audit.rows.find((r) => r.uid === 'u-wait')!;
  const validRow = audit.rows.find((r) => r.uid === 'u-valid')!;
  assert.equal(waitRow.contractScanStatus, 'Menunggu');
  assert.equal(waitRow.contractSigned, false);
  assert.ok(waitRow.missingFields.some((f) => /menunggu validasi/i.test(f)));
  assert.equal(validRow.contractScanStatus, 'Valid');
  assert.equal(validRow.contractSigned, true);
});
