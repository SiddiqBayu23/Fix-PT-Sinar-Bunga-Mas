import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DIVISION_SHIFT_RULES,
  DEFAULT_ATTENDANCE_LOCATION,
  DEFAULT_INVOICE_SETTINGS,
  DEFAULT_PAYROLL_SETTINGS,
  FALLBACK_DIVISION_SHIFT_CODES,
  NO_SCHEDULE_ATTENDANCE_NOTICE,
  SHIFT_TEMPLATES,
  allShiftTemplates,
  addMonthsToIsoDate,
  buildOutsourcingPayrollPreset,
  buildShiftTemplate,
  calculateClientInvoice,
  calculateEmployeeThr,
  calculateDistanceMeters,
  calculateInclusiveDays,
  calculateLateMinutes,
  calculateOvertimeEstimate,
  calculateOvertimePayForRequest,
  calculatePayslip,
  calculateWorkMinutes,
  countSixDayWorkWeekDays,
  effectiveShiftForDate,
  evaluateAttendanceAvailability,
  evaluateEmployeeDocumentVerification,
  findScheduleConflict,
  findShiftTemplate,
  formatReportTypesLabel,
  formatNominal,
  formatRupiah,
  formatThousands,
  buildEmployeeNik,
  nextEmployeeNikSequence,
  getDivisionCompensationDefaults,
  getWibComponents,
  hiddenShiftTemplates,
  isAllowedTodoAttachmentFile,
  isShiftTemplateHidden,
  safeTodoMediaUrl,
  isValidEmailAddress,
  isValidNpwpDigits,
  mergePayrollSettings,
  requiredReportFormats,
  registerHiddenShiftTemplates,
  registerShiftTemplates,
  resolveDivisionShiftRule,
  resolvePayrollPeriodRange,
  resolveShiftTolerance,
  shiftsConflictOnDates,
  resolvePayslipComponentAmount,
  sanitizeString,
  sanitizeNpwpDigits,
  schedulesMirroringProfileShift,
  validateClockIn,
  validateClockOut,
  validateShiftSwap,
  getStaffDutyInfo,
  getShiftRostersForDate,
  checkScheduleGaps,
  contractTypeFullLabel,
  buildDefaultContractDocument,
  checkLeaveBackupCoverage,
  normalizeAttendanceLocation,
  normalizeShiftConfigSetting,
  normalizeShiftSwapPolicy,
  isDivisionShiftSwapAllowed,
  parseGoogleMapsCoordinateInput,
  validateAttendanceCoordinates,
  validateAttendanceRadius,
  contractRemainingDays,
  evaluateEmployeeLoginAccess,
  evaluateEmployeeDeletion,
  UNREGISTERED_ACCOUNT_NOTICE,
  ATTENDANCE_EXEMPT_NOTICE,
} from './hrisLogic';
import type { ShiftSwapValidationInput } from './hrisLogic';
import {
  computeAnnualPph21Pasal17,
  computeEmployeeMonthlyPph21,
  computeMonthlyPph21,
  countDependents,
  resolveEmployeePtkp,
} from './pph21';
import { buildKertasKerjaPph21Rows } from './pph21KertasKerja';
import type {
  AttendanceRecord,
  Division,
  Employee,
  LeaveRequest,
  OvertimeRequest,
  PayslipComponent,
  ShiftCode,
  ShiftSwapRequest,
} from '../types/hris';

const sampleEmployee: Employee = {
  uid: 'uid_admin_01',
  nik: 'ADMIN01',
  name: 'HRD Administrator',
  position: 'HR Manager',
  division: 'HRD',
  role: 'hrd',
  shiftCode: 'REGULER',
  email: 'fikriramadhan998@gmail.com',
  phone: '0812-8800-1100',
  address: 'Jakarta Selatan',
  joinDate: '2026-01-10',
  contractType: 'PKWTT',
  contractEnd: '2028-01-10',
  contractSigned: true,
  contractSignedAt: '2026-01-10 08:00 WIB',
  baseSalary: 8500000,
  leaveQuota: 12,
  active: true,
  npwpNumber: '09.254.294.3-407.000',
};

test('sanitizeString, isValidEmailAddress, buildEmployeeNik, and division defaults', () => {
  assert.equal(sanitizeString('  Halo Dunia  ', 4), 'Halo');
  assert.equal(isValidEmailAddress('karyawan@sinarbungamas.co.id'), true);
  assert.equal(isValidEmailAddress('bukan-email'), false);
  assert.equal(isValidEmailAddress('a@b'), false);

  assert.equal(buildEmployeeNik('supervisor', '2026-12-01', 12344), 'SPV20261212344');
  assert.equal(buildEmployeeNik('hrd', '2026-01-01', 1), 'HRD20260100001');
  assert.equal(buildEmployeeNik('employee', '2026-01-01', 40), 'KRY20260100040');
  assert.match(buildEmployeeNik('supervisor', '2026-12-01', 12344), /^[A-Z]{3}\d{11}$/);

  assert.equal(
    nextEmployeeNikSequence(
      ['SPV20261200001', 'SPV20261200007', 'KRY20261200009', 'SPV20260100100'],
      'supervisor',
      '2026-12-31'
    ),
    8
  );
  assert.equal(nextEmployeeNikSequence([], 'employee', '2026-12-01'), 1);

  const secComp = getDivisionCompensationDefaults('Security');
  assert.equal(secComp.contractType, 'PKO');
  assert.ok(secComp.baseSalary > 0);

  const hrdComp = getDivisionCompensationDefaults('HRD');
  assert.equal(hrdComp.contractType, 'PKWTT');
});

test('calculateDistanceMeters computes accurate Haversine distance', () => {
  assert.equal(calculateDistanceMeters(-6.208763, 106.845599, -6.208763, 106.845599), 0);
  const dist = calculateDistanceMeters(-6.208763, 106.845599, -6.209763, 106.845599);
  assert.ok(dist > 100 && dist < 120, `Expected ~111m, got ${dist}`);
});

test('calculateLateMinutes respects 10-minute tolerance on shift start', () => {
  assert.equal(calculateLateMinutes('07:55:00', 'REGULER'), 0);
  assert.equal(calculateLateMinutes('08:10:00', 'REGULER'), 0);
  assert.equal(calculateLateMinutes('08:25:00', 'REGULER'), 25);
  assert.equal(calculateLateMinutes('07:15:00', 'PAGI'), 15);
});

test('resolveShiftTolerance uses defaults and per-division overrides', () => {
  assert.deepEqual(resolveShiftTolerance('REGULER'), {
    earlyInMinutes: 60,
    lateInMinutes: 10,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  });
  const override = {
    division: 'Operasional',
    allowedShiftCodes: ['REGULER'] as ShiftCode[],
    defaultShiftCode: 'REGULER' as ShiftCode,
    shiftTolerances: {
      REGULER: { earlyInMinutes: 120, lateInMinutes: 30, earlyOutMinutes: 5, lateOutMinutes: 20 },
    },
  };
  assert.deepEqual(resolveShiftTolerance('REGULER', override), {
    earlyInMinutes: 120,
    lateInMinutes: 30,
    earlyOutMinutes: 5,
    lateOutMinutes: 20,
  });
});

test('validateClockIn enforces both early and late clock-in windows', () => {
  // Default REGULER: jam masuk 08:00, masuk awal 60 menit (07:00), telat 10 menit (08:10).
  assert.equal(validateClockIn('07:00:00', 'REGULER').ok, true);
  assert.equal(validateClockIn('06:59:00', 'REGULER').ok, false);
  assert.equal(validateClockIn('08:10:00', 'REGULER').ok, true);
  assert.equal(validateClockIn('08:11:00', 'REGULER').ok, false);
  assert.equal(validateClockIn('09:30:00', 'REGULER').ok, false);

  // Override divisi: masuk awal 10 menit (07:50), telat 10 menit (08:10).
  const strictRule = {
    division: 'Operasional',
    allowedShiftCodes: ['REGULER', 'MALAM'] as ShiftCode[],
    defaultShiftCode: 'REGULER' as ShiftCode,
    shiftTolerances: {
      REGULER: { earlyInMinutes: 10, lateInMinutes: 10, earlyOutMinutes: 15, lateOutMinutes: 15 },
      MALAM: { earlyInMinutes: 10, lateInMinutes: 90, earlyOutMinutes: 15, lateOutMinutes: 15 },
    },
  };
  assert.equal(validateClockIn('07:49:00', 'REGULER', strictRule).ok, false);
  assert.equal(validateClockIn('07:50:00', 'REGULER', strictRule).ok, true);
  assert.equal(validateClockIn('08:00:00', 'REGULER', strictRule).ok, true);
  assert.equal(validateClockIn('08:10:00', 'REGULER', strictRule).ok, true);
  assert.equal(validateClockIn('08:11:00', 'REGULER', strictRule).ok, false);

  // Shift malam 23:00: lewat tengah malam ditolak bila melebihi batas telat, diterima bila masih dalam batas.
  assert.equal(validateClockIn('00:30:00', 'MALAM').ok, false);
  assert.equal(validateClockIn('23:05:00', 'MALAM').ok, true);
  assert.equal(validateClockIn('00:30:00', 'MALAM', strictRule).ok, true);
});

test('validateClockOut enforces early and late clock-out tolerance windows', () => {
  // Jam pulang 17:00, toleransi pulang awal 15 menit (16:45) & telat pulang 15 menit (17:15).
  assert.equal(validateClockOut('16:45:00', 'REGULER').ok, true);
  assert.equal(validateClockOut('16:44:00', 'REGULER').ok, false);
  assert.equal(validateClockOut('17:15:00', 'REGULER').ok, true);
  assert.equal(validateClockOut('17:16:00', 'REGULER').ok, false);
  assert.equal(validateClockOut('23:00:00', 'REGULER').ok, false);
  // Shift malam 23:00-07:00: pulang 06:45-07:15 diterima, di luar rentang ditolak.
  assert.equal(validateClockOut('06:50:00', 'MALAM').ok, true);
  assert.equal(validateClockOut('06:40:00', 'MALAM').ok, false);
  assert.equal(validateClockOut('07:15:00', 'MALAM').ok, true);
  assert.equal(validateClockOut('07:16:00', 'MALAM').ok, false);
  // Override divisi bisa memperpanjang batas waktu pulang.
  const extendedOut = {
    division: 'Operasional',
    allowedShiftCodes: ['REGULER'] as ShiftCode[],
    defaultShiftCode: 'REGULER' as ShiftCode,
    shiftTolerances: {
      REGULER: { earlyInMinutes: 60, lateInMinutes: 10, earlyOutMinutes: 15, lateOutMinutes: 45 },
    },
  };
  assert.equal(validateClockOut('17:45:00', 'REGULER', extendedOut).ok, true);
  assert.equal(validateClockOut('17:46:00', 'REGULER', extendedOut).ok, false);
});

test('calculateWorkMinutes supports standard, overnight, and 24-hour shifts', () => {
  assert.equal(calculateWorkMinutes('08:00:00', '17:00:00'), 540);
  assert.equal(calculateWorkMinutes('23:00:00', '07:00:00'), 480);
  assert.equal(calculateWorkMinutes('07:00:00', '07:00:00', 'SECURITY24'), 1440);
  assert.equal(calculateWorkMinutes('06:55:00', '07:00:00', 'SECURITY24'), 1440);
});

test('calculateInclusiveDays and calculateOvertimeEstimate compute accurately', () => {
  assert.equal(calculateInclusiveDays('2026-11-24', '2026-11-26'), 3);
  assert.equal(calculateInclusiveDays('2026-11-26', '2026-11-24'), 0);
  const ot = calculateOvertimeEstimate('17:00', '20:00', 5190000);
  assert.equal(ot.hours, 3);
  assert.equal(ot.estimatedPay, 135000);
});

test('calculatePayslip sums allowances, approved overtime, and deductions by UID', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-1',
      uid: 'uid_admin_01',
      nik: 'ADMIN01',
      employeeName: 'HRD Administrator',
      division: 'HRD',
      date: '2026-11-24',
      shiftCode: 'REGULER',
      clockInTime: '08:20:00',
      clockInPhotoVerified: true,
      clockInLat: -6.208763,
      clockInLng: 106.845599,
      clockInAddress: 'Kantor Pusat SBM',
      clockInDistanceMeters: 12,
      clockOutTime: '17:05:00',
      clockOutPhotoVerified: true,
      clockOutLat: -6.208763,
      clockOutLng: 106.845599,
      clockOutAddress: 'Kantor Pusat SBM',
      lateMinutes: 20,
      workMinutes: 525,
      status: 'Terlambat',
    },
  ];
  const overtime: OvertimeRequest[] = [
    {
      id: 'ot-1',
      uid: 'uid_admin_01',
      nik: 'ADMIN01',
      employeeName: 'HRD Administrator',
      division: 'HRD',
      date: '2026-11-24',
      startTime: '17:30',
      endTime: '19:30',
      hours: 2,
      estimatedPay: 147399,
      reason: 'Audit payroll',
      status: 'Disetujui',
      createdLabel: '2026-11-24 10:00 WIB',
      reviewedBy: 'HRD Administrator',
    },
    {
      id: 'ot-2',
      uid: 'uid_admin_01',
      nik: 'ADMIN01',
      employeeName: 'HRD Administrator',
      division: 'HRD',
      date: '2026-11-25',
      startTime: '17:30',
      endTime: '19:30',
      hours: 2,
      estimatedPay: 147399,
      reason: 'Pending overtime should not be paid yet',
      status: 'Menunggu',
      createdLabel: '2026-11-25 10:00 WIB',
      reviewedBy: '',
    },
  ];

  const slip = calculatePayslip(sampleEmployee, '2026-11', 'November 2026', attendance, overtime);
  assert.equal(slip.overtimeHours, 2);
  // 2 jam lembur: jam-1 x1,5 + jam-2 x2 dari upah sejam (8.500.000/173).
  assert.equal(slip.overtimePay, 171965);
  assert.equal(slip.lateDeduction, 20000);
  assert.equal(slip.bpjsKesehatan, 85000);
  // JHT 2% + JP 1% dari dasar BPJS (8.500.000)
  assert.equal(slip.bpjsJht, 170000);
  assert.equal(slip.bpjsJp, 85000);
  assert.equal(slip.bpjsKetenagakerjaan, 255000);
  assert.equal(slip.netPay, slip.grossPay - slip.totalDeductions);
  assert.equal(formatRupiah(1500000), 'Rp 1.500.000');
  assert.equal(formatRupiah(-5000), '-Rp 5.000');
  assert.equal(formatNominal(1500000), '1.500.000');
  assert.equal(formatNominal(-5000), '-5.000');
  assert.equal(formatThousands(5_000_000), '5.000.000');
  assert.equal(formatThousands('005000000'), '5.000.000');
  assert.equal(formatThousands(''), '');
});

test('calculatePayslip membayar gaji berdasar jumlah absen hadir (contoh 26 hari kerja = 5 juta)', () => {
  const staff: Employee = {
    ...sampleEmployee,
    uid: 'uid_staff_5jt',
    baseSalary: 5_000_000,
  };

  // 0 hari hadir -> gaji hadir Rp 0 dan tidak ada potongan BPJS negatif
  const zeroSlip = calculatePayslip(staff, '2026-11', 'November 2026', [], []);
  assert.equal(zeroSlip.dailyBaseRate, 192308);
  assert.equal(zeroSlip.workDaysTarget, 26);
  assert.equal(zeroSlip.earnedBasePay, 0);
  assert.equal(zeroSlip.netPay, 0);

  // 1 hari hadir -> 5.000.000 / 26 = Rp 192.308
  const oneDayAtt: AttendanceRecord[] = [
    {
      id: 'att-1',
      uid: staff.uid,
      nik: staff.nik,
      employeeName: staff.name,
      division: staff.division,
      date: '2026-11-02',
      shiftCode: 'REGULER',
      clockInTime: '08:00:00',
      clockInPhotoVerified: true,
      clockInLat: 0,
      clockInLng: 0,
      clockInAddress: 'Kantor',
      clockInDistanceMeters: 5,
      lateMinutes: 0,
      clockOutTime: '17:00:00',
      clockOutPhotoVerified: true,
      clockOutLat: 0,
      clockOutLng: 0,
      clockOutAddress: 'Kantor',
      workMinutes: 540,
      status: 'Selesai',
    },
  ];
  const oneSlip = calculatePayslip(staff, '2026-11', 'November 2026', oneDayAtt, []);
  assert.equal(oneSlip.earnedBasePay, 192308);

  // 26 hari hadir penuh -> pas Rp 5.000.000 dikurangi BPJS (1% + 2% = Rp 150.000) -> Rp 4.850.000
  const fullAtt: AttendanceRecord[] = Array.from({ length: 26 }, (_, i) => ({
    ...oneDayAtt[0],
    id: `att-${i}`,
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
  }));
  const fullSlip = calculatePayslip(staff, '2026-11', 'November 2026', fullAtt, []);
  assert.equal(fullSlip.earnedBasePay, 5_000_000);
  assert.equal(fullSlip.bpjsKesehatan, 50_000);
  // JHT 2% + JP 1% dari gaji pokok 5.000.000
  assert.equal(fullSlip.bpjsKetenagakerjaan, 150_000);
  assert.equal(fullSlip.netPay, 4_800_000);
});

test('resolveDivisionShiftRule enforces 24-hour Security and short Cleaning Service windows', () => {
  const security = resolveDivisionShiftRule('Security');
  assert.deepEqual(security.allowedShiftCodes, ['SECURITY24', 'PAGI', 'SIANG', 'MALAM']);
  assert.equal(security.defaultShiftCode, 'SECURITY24');

  const cleaning = resolveDivisionShiftRule('Cleaning Service');
  assert.deepEqual(cleaning.allowedShiftCodes, ['PAGI']);
  assert.equal(SHIFT_TEMPLATES.PAGI.endTime < '18:00', true);

  // Divisi buatan HRD tanpa aturan khusus memakai fallback, bukan aturan Security.
  const custom = resolveDivisionShiftRule('Gudang');
  assert.deepEqual(custom.allowedShiftCodes, FALLBACK_DIVISION_SHIFT_CODES);
});

test('shift bawaan yang dihapus hilang dari katalog & pilihan divisi, lalu pulih lagi', () => {
  registerHiddenShiftTemplates([]);
  assert.equal(allShiftTemplates().some((tpl) => tpl.code === 'PAGI'), true);

  registerHiddenShiftTemplates(['PAGI']);
  // Hilang dari katalog...
  assert.equal(allShiftTemplates().some((tpl) => tpl.code === 'PAGI'), false);
  // ...dan tidak lagi ditawarkan ke divisi yang memakainya (Cleaning Service hanya PAGI).
  const cleaning = resolveDivisionShiftRule('Cleaning Service');
  assert.equal(cleaning.allowedShiftCodes.includes('PAGI'), false);
  assert.equal(cleaning.allowedShiftCodes.length > 0, true);
  // Template tetap bisa di-resolve supaya absensi/jadwal lama tidak kehilangan jam kerja.
  assert.equal(SHIFT_TEMPLATES.PAGI.startTime, '07:00');
  // Security: PAGI dibuang, sisa shift lain tetap urut.
  assert.deepEqual(resolveDivisionShiftRule('Security').allowedShiftCodes, [
    'SECURITY24',
    'SIANG',
    'MALAM',
  ]);

  registerHiddenShiftTemplates([]);
  assert.deepEqual(resolveDivisionShiftRule('Security').allowedShiftCodes, [
    'SECURITY24',
    'PAGI',
    'SIANG',
    'MALAM',
  ]);
});

test('toleransi pulang shift tersimpan di katalog dan jadi default divisi', () => {
  registerHiddenShiftTemplates([]);
  const built = buildShiftTemplate(
    {
      name: 'Shift Sore',
      startTime: '13:00',
      endTime: '21:00',
      toleranceMinutes: 10,
      earlyOutMinutes: 25,
      lateOutMinutes: 30,
    },
    []
  );
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.template.earlyOutMinutes, 25);
  assert.equal(built.template.lateOutMinutes, 30);
  registerShiftTemplates([built.template]);

  // Tanpa override divisi: toleransi pulang mengikuti katalog shift (bukan 15 menit hardcode).
  assert.equal(resolveShiftTolerance('SHIFT_SORE').earlyOutMinutes, 25);
  assert.equal(resolveShiftTolerance('SHIFT_SORE').lateOutMinutes, 30);
  // Override divisi tetap menang.
  assert.equal(
    resolveShiftTolerance('SHIFT_SORE', {
      division: 'Operasional',
      allowedShiftCodes: ['SHIFT_SORE'],
      defaultShiftCode: 'SHIFT_SORE',
      shiftTolerances: {
        SHIFT_SORE: { earlyInMinutes: 60, lateInMinutes: 10, earlyOutMinutes: 5, lateOutMinutes: 12 },
      },
    }).lateOutMinutes,
    12
  );
  // Bawaan aplikasi tetap 15 menit saat katalog tidak menyebut nilai.
  assert.equal(resolveShiftTolerance('REGULER').earlyOutMinutes, 15);
  assert.equal(resolveShiftTolerance('REGULER').lateOutMinutes, 15);

  registerShiftTemplates([]);
  registerHiddenShiftTemplates([]);
});

test('shift buatan HRD yang dihapus hilang dari katalog & pilihan divisi, lalu bisa dipulihkan', () => {
  registerShiftTemplates([]);
  registerHiddenShiftTemplates([]);
  const built = buildShiftTemplate(
    { name: 'Shift Sore', startTime: '13:00', endTime: '21:00', toleranceMinutes: 10 },
    []
  );
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const code = built.template.code;
  registerShiftTemplates([built.template]);
  assert.equal(allShiftTemplates().some((tpl) => tpl.code === code), true);
  assert.equal(isShiftTemplateHidden(code), false);

  // "Hapus" menyembunyikan barisnya, bukan membuangnya (FK absensi/jadwal memakai RESTRICT).
  registerShiftTemplates([{ ...built.template, hidden: true }]);
  assert.equal(allShiftTemplates().some((tpl) => tpl.code === code), false);
  assert.deepEqual(
    hiddenShiftTemplates().map((tpl) => tpl.code),
    [code]
  );
  assert.equal(isShiftTemplateHidden(code), true);
  // Shift tersembunyi berhenti ditawarkan ke divisi...
  assert.equal(
    resolveDivisionShiftRule('Operasional', [
      { division: 'Operasional', allowedShiftCodes: [code], defaultShiftCode: code },
    ]).allowedShiftCodes.includes(code),
    false
  );
  // ...tetapi template-nya tetap ada supaya absensi lama tidak kehilangan jam kerja.
  assert.equal(findShiftTemplate(code)?.startTime, '13:00');

  // Pulihkan: kembali muncul di katalog.
  registerShiftTemplates([{ ...built.template, hidden: false }]);
  assert.equal(allShiftTemplates().some((tpl) => tpl.code === code), true);
  assert.deepEqual(hiddenShiftTemplates(), []);

  registerShiftTemplates([]);
  registerHiddenShiftTemplates([]);
});

test('normalizeShiftConfigSetting mempertahankan status hapus shift buatan HRD', () => {
  const normalized = normalizeShiftConfigSetting({
    customShiftTemplates: [
      {
        code: 'SHIFT_SORE',
        name: 'Shift Sore',
        label: 'SHIFT SORE (13:00-21:00)',
        startTime: '13:00',
        endTime: '21:00',
        toleranceMinutes: 10,
        earlyOutMinutes: 15,
        lateOutMinutes: 15,
        hidden: true,
      },
      {
        code: 'SHIFT_MALAM_2',
        name: 'Shift Malam 2',
        label: 'SHIFT MALAM 2 (23:00-07:00)',
        startTime: '23:00',
        endTime: '07:00',
        toleranceMinutes: 10,
        earlyOutMinutes: 15,
        lateOutMinutes: 15,
      },
    ],
    hiddenShiftCodes: [],
  });
  assert.equal(normalized.customShiftTemplates[0].hidden, true);
  assert.equal('hidden' in normalized.customShiftTemplates[1], false);
});

test('validateShiftSwap rejects overlaps, disallowed shifts, leave, and duplicates', () => {
  const base: ShiftSwapValidationInput = {
    uid: 'uid_sec_01',
    division: 'Security' as Division,
    date: '2026-11-25',
    fromShift: 'PAGI' as ShiftCode,
    toShift: 'SIANG' as ShiftCode,
    schedules: [],
    rules: DEFAULT_DIVISION_SHIFT_RULES,
    shiftSwaps: [] as ShiftSwapRequest[],
  };

  assert.deepEqual(validateShiftSwap(base), { ok: true });

  const overlapping = validateShiftSwap({
    ...base,
    schedules: [
      {
        id: 'sch-1',
        uid: base.uid,
        nik: 'SEC-0001',
        date: base.date,
        shiftCode: 'SECURITY24',
        location: 'Pos Utama',
        notes: '',
        patrolCompleted: false,
      },
    ],
  });
  assert.equal(overlapping.ok, false);

  const disallowed = validateShiftSwap({ ...base, division: 'Cleaning Service' });
  assert.equal(disallowed.ok, false);

  const onLeave = validateShiftSwap({ ...base, onApprovedLeave: true });
  assert.equal(onLeave.ok, false);

  const duplicated = validateShiftSwap({
    ...base,
    shiftSwaps: [
      {
        id: 'swap-1',
        uid: base.uid,
        nik: 'SEC-0001',
        employeeName: 'Petugas',
        division: base.division,
        date: base.date,
        fromShift: base.fromShift,
        toShift: base.toShift,
        reason: 'Keperluan keluarga',
        status: 'Menunggu',
        createdLabel: '2026-11-24 09:00 WIB',
        reviewedBy: '',
      },
    ],
  });
  assert.equal(duplicated.ok, false);
});

test('validateShiftSwap and isDivisionShiftSwapAllowed block divisions disabled by HRD', () => {
  const base: ShiftSwapValidationInput = {
    uid: 'uid_sec_01',
    division: 'Keuangan' as Division,
    date: '2026-11-25',
    fromShift: 'REGULER' as ShiftCode,
    toShift: 'PAGI' as ShiftCode,
    schedules: [],
    rules: DEFAULT_DIVISION_SHIFT_RULES,
    shiftSwaps: [] as ShiftSwapRequest[],
  };
  // Divisi yang dinonaktifkan tukar shift oleh HRD wajib ditolak meski shift tujuannya tersedia di divisi.
  const blockedDivision = validateShiftSwap({
    ...base,
    division: 'Keuangan',
    fromShift: 'REGULER',
    toShift: 'PAGI',
    rules: [
      {
        division: 'Keuangan',
        allowedShiftCodes: ['REGULER', 'PAGI'],
        defaultShiftCode: 'REGULER',
        allowShiftSwap: false,
      },
    ],
  });
  assert.equal(blockedDivision.ok, false);
  if (!blockedDivision.ok) {
    assert.match(blockedDivision.error, /Keuangan/);
  }

  const normalizedPolicy = normalizeShiftSwapPolicy({
    disabledDivisions: ['  HRD ', 'hrd', 'Keuangan', 'X', 'Cleaning Service'],
  });
  assert.deepEqual(normalizedPolicy.disabledDivisions, ['HRD', 'Keuangan', 'Cleaning Service']);
  assert.equal(
    isDivisionShiftSwapAllowed('Keuangan', DEFAULT_DIVISION_SHIFT_RULES, normalizedPolicy.disabledDivisions),
    false
  );
  assert.equal(
    isDivisionShiftSwapAllowed('Security', DEFAULT_DIVISION_SHIFT_RULES, normalizedPolicy.disabledDivisions),
    true
  );
});

test('requiredReportFormats supports multi-format tasks and legacy single format', () => {
  assert.deepEqual(requiredReportFormats({ reportTypeRequired: 'gambar' }), ['gambar']);
  assert.deepEqual(requiredReportFormats({ reportTypeRequired: 'semua' }), [
    'pesan',
    'gambar',
    'dokumen',
  ]);
  assert.deepEqual(
    requiredReportFormats({ reportTypeRequired: 'gambar', reportTypes: ['dokumen', 'gambar'] }),
    ['gambar', 'dokumen']
  );
  assert.deepEqual(requiredReportFormats({ reportTypeRequired: 'pesan', reportTypes: ['semua'] }), [
    'pesan',
    'gambar',
    'dokumen',
  ]);
  assert.equal(formatReportTypesLabel(['gambar', 'dokumen']), 'Gambar + Dokumen');
});

test('overtime pay modes and payroll component basis compute per employee', () => {
  const perJam = calculateOvertimePayForRequest({ hours: 2 }, 3460000, {
    ...DEFAULT_PAYROLL_SETTINGS,
    overtimeRateMode: 'perJam',
    overtimeHourlyMultiplier: 1.5,
  });
  // Jam pertama x1,5 dan jam berikutnya x2 (UU 13/2003 Pasal 78 ayat 2).
  assert.equal(perJam, Math.round((3460000 / 173) * (1.5 + 2)));

  const perSesi = calculateOvertimePayForRequest({ hours: 5 }, 3460000, {
    ...DEFAULT_PAYROLL_SETTINGS,
    overtimeRateMode: 'perSesi',
    overtimeSessionRate: 75000,
  });
  assert.equal(perSesi, 75000);

  const bpjs = resolvePayslipComponentAmount(
    {
      id: 'pc-1',
      name: 'BPJS Kesehatan',
      kind: 'deduction',
      basis: 'persenGajiPokok',
      amount: 1,
      scope: 'employee',
      employeeUid: sampleEmployee.uid,
      active: true,
      createdAt: '2026-01-01 08:00 WIB',
    },
    sampleEmployee
  );
  assert.equal(bpjs, 85000);
});

test('getWibComponents produces stable WIB date and time labels', () => {
  const wib = getWibComponents(new Date('2026-11-24T01:54:23.000Z'));
  assert.equal(wib.timeFull, '08:54:23');
  assert.equal(wib.isoDate, '2026-11-24');
  assert.equal(wib.fullIndonesianDate, 'Selasa, 24 November 2026');
});


test('shift conflicts are detected across midnight (night/24-hour shifts)', () => {
  // MALAM (23:00-07:00) hari ini vs PAGI (07:00-15:00) besok: bersambung, bukan bentrok.
  assert.equal(
    shiftsConflictOnDates(
      { shiftCode: 'MALAM', date: '2026-11-24' },
      { shiftCode: 'PAGI', date: '2026-11-25' },
      '2026-11-24'
    ),
    false
  );
  // SECURITY24 (07:00-07:00) menutup seluruh hari, jadi PAGI pada tanggal yang sama bentrok.
  assert.equal(
    shiftsConflictOnDates(
      { shiftCode: 'SECURITY24', date: '2026-11-24' },
      { shiftCode: 'PAGI', date: '2026-11-24' },
      '2026-11-24'
    ),
    true
  );
  // SECURITY24 kemarin sudah selesai 07:00 hari ini: SIANG hari ini aman.
  assert.equal(
    shiftsConflictOnDates(
      { shiftCode: 'SECURITY24', date: '2026-11-23' },
      { shiftCode: 'SIANG', date: '2026-11-24' },
      '2026-11-24'
    ),
    false
  );
  // SIANG (15:00-23:00) hari ini bertabrakan dengan MALAM (23:00) hari yang sama? tidak.
  assert.equal(
    shiftsConflictOnDates(
      { shiftCode: 'SIANG', date: '2026-11-24' },
      { shiftCode: 'MALAM', date: '2026-11-24' },
      '2026-11-24'
    ),
    false
  );
});

test('findScheduleConflict ignores the row being replaced and unrelated employees', () => {
  const schedules = [
    {
      id: 'sch_a_20261124',
      uid: 'uid_a',
      nik: 'SEC-0001',
      date: '2026-11-24',
      shiftCode: 'SECURITY24' as ShiftCode,
      location: 'Pos Utama',
      notes: '',
      patrolCompleted: false,
    },
    {
      id: 'sch_b_20261124',
      uid: 'uid_b',
      nik: 'SEC-0002',
      date: '2026-11-24',
      shiftCode: 'PAGI' as ShiftCode,
      location: 'Pos Utama',
      notes: '',
      patrolCompleted: false,
    },
  ];

  // Mengganti baris itu sendiri tidak dianggap bentrok.
  assert.equal(
    findScheduleConflict({
      uid: 'uid_a',
      date: '2026-11-24',
      shiftCode: 'MALAM',
      schedules,
      ignoreId: 'sch_a_20261124',
    }),
    null
  );

  // Karyawan lain tidak memengaruhi pemeriksaan.
  assert.equal(
    findScheduleConflict({ uid: 'uid_c', date: '2026-11-24', shiftCode: 'PAGI', schedules }),
    null
  );

  // Tanpa ignoreId, shift 24 jam milik karyawan yang sama pada tanggal sama tetap bentrok.
  const conflict = findScheduleConflict({
    uid: 'uid_a',
    date: '2026-11-24',
    shiftCode: 'PAGI',
    schedules,
  });
  assert.equal(conflict?.id, 'sch_a_20261124');
});

test('effectiveShiftForDate prefers the schedule entry over the profile shift', () => {
  const schedules = [
    {
      id: 'sch_a_20261125',
      uid: 'uid_a',
      nik: 'SEC-0001',
      date: '2026-11-25',
      shiftCode: 'SIANG' as ShiftCode,
      location: 'Pos Utama',
      notes: '',
      patrolCompleted: false,
    },
  ];
  assert.equal(effectiveShiftForDate('uid_a', '2026-11-25', schedules, 'PAGI'), 'SIANG');
  assert.equal(effectiveShiftForDate('uid_a', '2026-11-26', schedules, 'PAGI'), 'PAGI');
});

test('schedulesMirroringProfileShift moves only today/upcoming rows that follow the old profile shift', () => {
  const row = (id: string, uid: string, date: string, shiftCode: ShiftCode) => ({
    id,
    uid,
    nik: 'SEC-0001',
    date,
    shiftCode,
    location: 'Pos Utama',
    notes: '',
    patrolCompleted: false,
  });
  const schedules = [
    row('sch_a_today', 'uid_a', '2026-11-26', 'PAGI'),
    row('sch_a_tomorrow', 'uid_a', '2026-11-27', 'PAGI'),
    row('sch_a_past', 'uid_a', '2026-11-25', 'PAGI'),
    row('sch_a_other_shift', 'uid_a', '2026-11-28', 'SIANG'),
    row('sch_b_today', 'uid_b', '2026-11-26', 'PAGI'),
  ];

  // Shift profil PAGI → MALAM: jadwal hari ini & ke depan yang masih PAGI ikut pindah,
  // jadwal lampau, shift lain, dan karyawan lain tidak tersentuh.
  const mirrored = schedulesMirroringProfileShift({
    uid: 'uid_a',
    previousShift: 'PAGI',
    nextShift: 'MALAM',
    fromDate: '2026-11-26',
    schedules,
  });
  assert.deepEqual(
    mirrored.map((sch) => sch.id),
    ['sch_a_today', 'sch_a_tomorrow']
  );

  // Tidak ada perubahan / karyawan belum punya shift profil: tidak ada yang dipindah.
  assert.deepEqual(
    schedulesMirroringProfileShift({
      uid: 'uid_a',
      previousShift: 'PAGI',
      nextShift: 'PAGI',
      fromDate: '2026-11-26',
      schedules,
    }),
    []
  );
  assert.deepEqual(
    schedulesMirroringProfileShift({
      uid: 'uid_a',
      previousShift: undefined,
      nextShift: 'MALAM',
      fromDate: '2026-11-26',
      schedules,
    }),
    []
  );
});

test('getStaffDutyInfo and getShiftRostersForDate accurately compute duty partners and backup staff', () => {
  const dummyEmployees = [
    { uid: 'u1', name: 'Budi Santoso', nik: 'SEC-01', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
    { uid: 'u2', name: 'Anton Wijaya', nik: 'SEC-02', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
    { uid: 'u3', name: 'Caca Backup', nik: 'SEC-03', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
  ];

  const dummySchedules = [
    { id: 's1', uid: 'u1', nik: 'SEC-01', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Pos 1', notes: '', patrolCompleted: false, isBackup: false },
    { id: 's2', uid: 'u2', nik: 'SEC-02', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Pos 1', notes: '', patrolCompleted: false, isBackup: false },
    { id: 's3', uid: 'u3', nik: 'SEC-03', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Pos 1', notes: '', patrolCompleted: false, isBackup: true },
  ];

  const budiDuty = getStaffDutyInfo({
    uid: 'u1',
    date: '2026-11-28',
    schedules: dummySchedules,
    employees: dummyEmployees,
    fallbackShift: 'PAGI',
  });

  assert.equal(budiDuty.isBackup, false);
  assert.equal(budiDuty.dutyPartners.length, 1);
  assert.equal(budiDuty.dutyPartners[0].uid, 'u2');
  assert.equal(budiDuty.backupStaff?.uid, 'u3');

  const cacaDuty = getStaffDutyInfo({
    uid: 'u3',
    date: '2026-11-28',
    schedules: dummySchedules,
    employees: dummyEmployees,
    fallbackShift: 'PAGI',
  });
  assert.equal(cacaDuty.isBackup, true);

  const rosters = getShiftRostersForDate({
    date: '2026-11-28',
    division: 'Security',
    schedules: dummySchedules,
    employees: dummyEmployees,
  });
  assert.equal(rosters.length, 1);
  assert.equal(rosters[0].primaryStaff.length, 2);
  assert.equal(rosters[0].backupStaff?.uid, 'u3');
});

test('checkScheduleGaps detects dates with missing schedule or missing backup', () => {
  const dummyEmployees = [
    { uid: 'u1', name: 'Budi', nik: 'SEC-01', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
  ];

  const gapsNoSched = checkScheduleGaps({
    divisions: ['Security'],
    employees: dummyEmployees,
    schedules: [],
    startDate: '2026-11-28',
    daysCount: 1,
  });
  assert.equal(gapsNoSched.length, 1);
  assert.equal(gapsNoSched[0].type, 'no_schedule');

  const gapsNoBackup = checkScheduleGaps({
    divisions: ['Security'],
    employees: dummyEmployees,
    schedules: [
      { id: 's1', uid: 'u1', nik: 'SEC-01', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: '', notes: '', patrolCompleted: false, isBackup: false },
    ],
    startDate: '2026-11-28',
    daysCount: 1,
  });
  assert.equal(gapsNoBackup.length, 1);
  assert.equal(gapsNoBackup[0].type, 'no_backup');
});

test('contract helpers format labels, add calendar months safely, and compute remaining days', () => {
  assert.equal(contractTypeFullLabel('PKO'), 'PERJANJIAN KEMITRAAN OPERASIONAL (PKO)');
  assert.equal(contractTypeFullLabel('PKWT'), 'PERJANJIAN KERJA WAKTU TERTENTU (PKWT)');
  assert.equal(contractTypeFullLabel('PKWTT'), 'PERJANJIAN KERJA WAKTU TIDAK TERTENTU (PKWTT)');

  assert.equal(addMonthsToIsoDate('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsToIsoDate('2026-03-15', 12), '2027-03-15');
  assert.equal(addMonthsToIsoDate('2026-06-30', 6), '2026-12-30');

  assert.equal(contractRemainingDays('2026-11-30', '2026-11-27'), 3);
  assert.equal(contractRemainingDays('2026-11-27', '2026-11-27'), 0);
  assert.equal(contractRemainingDays('2026-11-20', '2026-11-27'), -7);
  assert.equal(contractRemainingDays('invalid', '2026-11-27'), null);

  const def = buildDefaultContractDocument(
    { nik: 'OPR-01', contractType: 'PKWT', baseSalary: 5_000_000, leaveQuota: 12 },
    2026
  );
  assert.equal(def.contractNumber, 'No. SBM/HRD/PKWT/OPR-01/2026');
  assert.equal(def.clauses.length, 3);
  assert.match(def.clauses[1], /5\.000\.000/);
  assert.match(def.clauses[2], /12 hari kerja/);

  const pko = buildDefaultContractDocument(
    { nik: 'OPR-02', contractType: 'PKO', baseSalary: 5_000_000, leaveQuota: 12 },
    2026
  );
  assert.equal(pko.contractNumber, 'No. SBM/HRD/PKO/OPR-02/2026');
  assert.equal(pko.clauses.length, 18);
  assert.match(pko.clauses[0], /BENTUK KEMITRAAN/);
  assert.match(pko.clauses[4], /4A\. TARGET DAN PRODUKTIVITAS/);
});
test('isValidNpwpDigits and sanitizeNpwpDigits accept 15 or 16 digits and strip separators', () => {
  assert.equal(isValidNpwpDigits('123456789012345'), true);
  assert.equal(isValidNpwpDigits('1234567890123456'), true);
  assert.equal(isValidNpwpDigits('12345678901234'), false);
  assert.equal(isValidNpwpDigits('12345678901234567'), false);
  assert.equal(sanitizeNpwpDigits('09.254.294.3-407.000'), '092542943407000');
  assert.equal(sanitizeNpwpDigits('3275-0123-4567-8901'), '3275012345678901');
  assert.equal(sanitizeNpwpDigits('12345'), '');
});

test('checkLeaveBackupCoverage detects scheduled backup staff in the same division across leave dates', () => {
  const dummyEmployees = [
    { uid: 'u1', name: 'Budi', nik: 'SEC-01', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
    { uid: 'u2', name: 'Andi Backup', nik: 'SEC-02', division: 'Security', active: true, shiftCode: 'PAGI' } as Employee,
    { uid: 'u3', name: 'Cici Lain', nik: 'OPR-01', division: 'Operasional', active: true, shiftCode: 'PAGI' } as Employee,
  ];
  const dummySchedules = [
    { id: 's1', uid: 'u1', nik: 'SEC-01', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Pos 1', notes: '', patrolCompleted: false, isBackup: false },
    { id: 's2', uid: 'u2', nik: 'SEC-02', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Pos 1', notes: '', patrolCompleted: false, isBackup: true },
    { id: 's3', uid: 'u3', nik: 'OPR-01', date: '2026-11-28', shiftCode: 'PAGI' as ShiftCode, location: 'Kantor', notes: '', patrolCompleted: false, isBackup: true },
  ];

  const found = checkLeaveBackupCoverage({
    uid: 'u1',
    division: 'Security',
    startDate: '2026-11-28',
    endDate: '2026-11-28',
    schedules: dummySchedules,
    employees: dummyEmployees,
  });
  assert.equal(found.hasScheduledBackup, true);
  assert.equal(found.primaryBackupUid, 'u2');
  assert.equal(found.primaryBackupName, 'Andi Backup');
  assert.deepEqual(found.scheduledDutyDates, ['2026-11-28']);

  const missing = checkLeaveBackupCoverage({
    uid: 'u1',
    division: 'Security',
    startDate: '2026-11-29',
    endDate: '2026-11-29',
    schedules: dummySchedules,
    employees: dummyEmployees,
  });
  assert.equal(missing.hasScheduledBackup, false);
  assert.equal(missing.primaryBackupUid, '');
});

test('normalizeAttendanceLocation and validateAttendanceRadius enforce bounds and geofence rules', () => {
  const normalized = normalizeAttendanceLocation({
    name: '  Gudang Cikarang  ',
    lat: -6.3012348,
    lng: 107.1523456,
    radiusMeters: 2,
    enforceRadius: true,
  });
  assert.equal(normalized.name, 'Gudang Cikarang');
  assert.equal(normalized.lat, -6.301235);
  assert.equal(normalized.lng, 107.152346);
  assert.equal(normalized.radiusMeters, 10);

  const fallback = normalizeAttendanceLocation({ lat: 999, lng: -999, radiusMeters: 999999 });
  assert.equal(fallback.lat, DEFAULT_ATTENDANCE_LOCATION.lat);
  assert.equal(fallback.lng, DEFAULT_ATTENDANCE_LOCATION.lng);
  assert.equal(fallback.radiusMeters, 1000);
  assert.equal(normalizeAttendanceLocation({ radiusMeters: 500 }).radiusMeters, 500);
  assert.equal(normalizeAttendanceLocation({ radiusMeters: 1000 }).radiusMeters, 1000);
  assert.ok(DEFAULT_ATTENDANCE_LOCATION.radiusMeters <= 1000);

  assert.equal(validateAttendanceRadius(150, { ...DEFAULT_ATTENDANCE_LOCATION, radiusMeters: 200 }).ok, true);
  assert.equal(validateAttendanceRadius(250, { ...DEFAULT_ATTENDANCE_LOCATION, radiusMeters: 200 }).ok, false);
  assert.equal(
    validateAttendanceRadius(2500, { ...DEFAULT_ATTENDANCE_LOCATION, radiusMeters: 200, enforceRadius: false }).ok,
    true
  );

  // Validasi koordinat GPS penuh (tolak NaN, luar batas bumi, (0,0), dan jarak di luar radius)
  assert.equal(
    validateAttendanceCoordinates(
      DEFAULT_ATTENDANCE_LOCATION.lat,
      DEFAULT_ATTENDANCE_LOCATION.lng,
      DEFAULT_ATTENDANCE_LOCATION
    ).ok,
    true
  );
  assert.equal(validateAttendanceCoordinates(0, 0, DEFAULT_ATTENDANCE_LOCATION).ok, false);
  assert.equal(validateAttendanceCoordinates(95, 106, DEFAULT_ATTENDANCE_LOCATION).ok, false);
  assert.equal(validateAttendanceCoordinates(-7.0, 110.4, DEFAULT_ATTENDANCE_LOCATION).ok, false);

  // Parser URL dan koordinat Google Maps
  const fromPlaceUrl = parseGoogleMapsCoordinateInput(
    'https://www.google.com/maps/place/Kantor+Semarang/@-6.9825,110.4091,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-6.982512!4d110.409188'
  );
  assert.deepEqual(fromPlaceUrl, {
    lat: -6.982512,
    lng: 110.409188,
    extractedName: 'Kantor Semarang',
  });

  const fromAtUrl = parseGoogleMapsCoordinateInput(
    'https://www.google.com/maps/@-6.208763,106.845599,18z'
  );
  assert.deepEqual(fromAtUrl, {
    lat: -6.208763,
    lng: 106.845599,
    extractedName: undefined,
  });

  const fromQueryUrl = parseGoogleMapsCoordinateInput(
    'https://www.google.com/maps?q=-6.991234,110.422345'
  );
  assert.deepEqual(fromQueryUrl, {
    lat: -6.991234,
    lng: 110.422345,
    extractedName: undefined,
  });

  const fromRawPair = parseGoogleMapsCoordinateInput(' -6.208763, 106.845599 ');
  assert.deepEqual(fromRawPair, {
    lat: -6.208763,
    lng: 106.845599,
  });

  assert.equal(parseGoogleMapsCoordinateInput('bukan-koordinat'), null);
});

test('evaluateEmployeeLoginAccess rejects unregistered users (including verified Google users) and deactivated accounts', () => {
  const unregisteredGoogle = evaluateEmployeeLoginAccess({
    emailVerified: true,
    isBootstrapAdmin: false,
    employeeRecord: null,
  });
  assert.equal(unregisteredGoogle.allowed, false);
  if (!unregisteredGoogle.allowed) {
    assert.equal(unregisteredGoogle.reason, 'unregistered');
    assert.equal(unregisteredGoogle.message, UNREGISTERED_ACCOUNT_NOTICE);
  }

  const unverifiedUser = evaluateEmployeeLoginAccess({
    emailVerified: false,
    isBootstrapAdmin: false,
    employeeRecord: { name: 'Budi', active: true },
  });
  assert.equal(unverifiedUser.allowed, false);
  if (!unverifiedUser.allowed) {
    assert.equal(unverifiedUser.reason, 'unverified');
  }

  const deactivatedUser = evaluateEmployeeLoginAccess({
    emailVerified: true,
    isBootstrapAdmin: false,
    employeeRecord: { name: 'Rina', active: false },
  });
  assert.equal(deactivatedUser.allowed, false);
  if (!deactivatedUser.allowed) {
    assert.equal(deactivatedUser.reason, 'deactivated');
    assert.match(deactivatedUser.message, /dinonaktifkan/);
  }

  const registeredEmployee = evaluateEmployeeLoginAccess({
    emailVerified: true,
    isBootstrapAdmin: false,
    employeeRecord: { name: 'Budi', active: true },
  });
  assert.deepEqual(registeredEmployee, {
    allowed: true,
    autoCreateBootstrapProfile: false,
  });

  const bootstrapFirstLogin = evaluateEmployeeLoginAccess({
    emailVerified: true,
    isBootstrapAdmin: true,
    employeeRecord: null,
  });
  assert.deepEqual(bootstrapFirstLogin, {
    allowed: true,
    autoCreateBootstrapProfile: true,
  });
});

test('evaluateAttendanceAvailability blocks employee, supervisor, and admin without schedule or outside window', () => {
  const strictRules = [
    {
      division: 'Operasional',
      allowedShiftCodes: ['REGULER'] as ShiftCode[],
      defaultShiftCode: 'REGULER' as ShiftCode,
      shiftTolerances: {
        REGULER: { earlyInMinutes: 10, lateInMinutes: 10, earlyOutMinutes: 15, lateOutMinutes: 15 },
      },
    },
    {
      division: 'HRD',
      allowedShiftCodes: ['REGULER'] as ShiftCode[],
      defaultShiftCode: 'REGULER' as ShiftCode,
      shiftTolerances: {
        REGULER: { earlyInMinutes: 10, lateInMinutes: 10, earlyOutMinutes: 15, lateOutMinutes: 15 },
      },
    },
  ];

  // Tanpa jadwal kerja hari ini -> employee, supervisor, maupun admin diblokir.
  for (const [uid, div] of [
    ['u_emp', 'Operasional'],
    ['u_sup', 'Operasional'],
    ['u_hrd', 'HRD'],
  ] as const) {
    const noSch = evaluateAttendanceAvailability({
      uid,
      division: div,
      isoDate: '2026-11-28',
      timeFull: '08:00:00',
      schedules: [],
      divisionShiftRules: strictRules,
    });
    assert.equal(noSch.hasSchedule, false);
    assert.equal(noSch.canClockIn, false);
    assert.equal(noSch.canClockOut, false);
    assert.equal(noSch.clockInBlockReason, NO_SCHEDULE_ATTENDANCE_NOTICE);
  }

  const schedules = [
    {
      id: 'sch_u_emp_20261128',
      uid: 'u_emp',
      nik: 'OPS-01',
      date: '2026-11-28',
      shiftCode: 'REGULER' as ShiftCode,
      location: 'Kantor',
      notes: '',
      patrolCompleted: false,
    },
  ];

  // Terjadwal tapi di luar batas waktu masuk (10 menit awal 07:50, 10 menit telat 08:10).
  const tooEarly = evaluateAttendanceAvailability({
    uid: 'u_emp',
    division: 'Operasional',
    isoDate: '2026-11-28',
    timeFull: '07:49:00',
    schedules,
    divisionShiftRules: strictRules,
  });
  assert.equal(tooEarly.hasSchedule, true);
  assert.equal(tooEarly.canClockIn, false);
  assert.match(tooEarly.clockInBlockReason ?? '', /07:50/);

  const tooLate = evaluateAttendanceAvailability({
    uid: 'u_emp',
    division: 'Operasional',
    isoDate: '2026-11-28',
    timeFull: '08:11:00',
    schedules,
    divisionShiftRules: strictRules,
  });
  assert.equal(tooLate.canClockIn, false);
  assert.match(tooLate.clockInBlockReason ?? '', /08:10/);

  // Tepat di dalam rentang masuk (07:50 - 08:10) -> dibuka.
  const validIn = evaluateAttendanceAvailability({
    uid: 'u_emp',
    division: 'Operasional',
    isoDate: '2026-11-28',
    timeFull: '08:05:00',
    schedules,
    divisionShiftRules: strictRules,
  });
  assert.equal(validIn.canClockIn, true);
  assert.equal(validIn.canClockOut, false);
  assert.equal(validIn.window?.inOpensAt, '07:50');
  assert.equal(validIn.window?.inClosesAt, '08:10');

  // Sudah Absen Masuk: cek jendela pulang (16:45 - 17:15).
  const clockedInAtt: AttendanceRecord = {
    id: 'att_u_emp_20261128',
    uid: 'u_emp',
    nik: 'OPS-01',
    employeeName: 'Budi',
    division: 'Operasional',
    date: '2026-11-28',
    shiftCode: 'REGULER',
    clockInTime: '08:00:00',
    clockInPhotoVerified: true,
    clockInLat: -6.2,
    clockInLng: 106.8,
    clockInAddress: 'Kantor',
    clockInDistanceMeters: 5,
    lateMinutes: 0,
    clockOutTime: '',
    clockOutPhotoVerified: false,
    clockOutLat: 0,
    clockOutLng: 0,
    clockOutAddress: '',
    workMinutes: 0,
    status: 'Tepat Waktu',
  };
  const midDayOutBlocked = evaluateAttendanceAvailability({
    uid: 'u_emp',
    division: 'Operasional',
    isoDate: '2026-11-28',
    timeFull: '14:00:00',
    schedules,
    divisionShiftRules: strictRules,
    todayAttendance: clockedInAtt,
  });
  assert.equal(midDayOutBlocked.canClockIn, false);
  assert.equal(midDayOutBlocked.canClockOut, false);

  const validOut = evaluateAttendanceAvailability({
    uid: 'u_emp',
    division: 'Operasional',
    isoDate: '2026-11-28',
    timeFull: '17:00:00',
    schedules,
    divisionShiftRules: strictRules,
    todayAttendance: clockedInAtt,
  });
  assert.equal(validOut.canClockOut, true);
});

test('normalizeShiftConfigSetting strips undefined and preserves tolerances cleanly', () => {
  const normalized = normalizeShiftConfigSetting({
    divisions: [' Operasional ', 'operasional', 'HRD'],
    divisionShiftRules: [
      {
        division: 'Operasional',
        allowedShiftCodes: ['REGULER'],
        defaultShiftCode: 'REGULER',
        shiftTolerances: {
          REGULER: { earlyInMinutes: 10, lateInMinutes: 10, earlyOutMinutes: 15, lateOutMinutes: 15 },
        },
        updatedAt: undefined,
      },
    ],
    customShiftTemplates: [],
    hiddenShiftCodes: ['PAGI'],
  });
  assert.deepEqual(normalized.divisions, ['Operasional', 'HRD']);
  assert.equal(normalized.divisionShiftRules[0].shiftTolerances?.REGULER?.earlyInMinutes, 10);
  assert.equal('updatedAt' in normalized.divisionShiftRules[0], false);
  assert.deepEqual(normalized.hiddenShiftCodes, ['PAGI']);
});

test('evaluateEmployeeDeletion mengizinkan HRD menghapus user lain dan melindungi diri sendiri serta bootstrap admin', () => {
  const bootstrapEmail = 'fikriramadhan998@gmail.com';

  assert.deepEqual(
    evaluateEmployeeDeletion({
      actorUid: 'hrd_1',
      actorRole: 'hrd',
      target: { uid: 'emp_1', email: 'budi@sbm.co.id' },
      bootstrapAdminEmail: bootstrapEmail,
    }),
    { allowed: true }
  );

  const nonHrd = evaluateEmployeeDeletion({
    actorUid: 'sup_1',
    actorRole: 'supervisor',
    target: { uid: 'emp_1', email: 'budi@sbm.co.id' },
    bootstrapAdminEmail: bootstrapEmail,
  });
  assert.equal(nonHrd.allowed, false);
  if (!nonHrd.allowed) assert.equal(nonHrd.reason, 'forbidden');

  const missing = evaluateEmployeeDeletion({
    actorUid: 'hrd_1',
    actorRole: 'hrd',
    target: null,
    bootstrapAdminEmail: bootstrapEmail,
  });
  assert.equal(missing.allowed, false);
  if (!missing.allowed) assert.equal(missing.reason, 'not_found');

  const selfDel = evaluateEmployeeDeletion({
    actorUid: 'hrd_1',
    actorRole: 'hrd',
    target: { uid: 'hrd_1', email: 'hrd@sbm.co.id' },
    bootstrapAdminEmail: bootstrapEmail,
  });
  assert.equal(selfDel.allowed, false);
  if (!selfDel.allowed) assert.equal(selfDel.reason, 'self');

  const bootstrapDel = evaluateEmployeeDeletion({
    actorUid: 'hrd_1',
    actorRole: 'hrd',
    target: { uid: 'boot_1', email: 'FIKRIRAMADHAN998@GMAIL.COM' },
    bootstrapAdminEmail: bootstrapEmail,
  });
  assert.equal(bootstrapDel.allowed, false);
  if (!bootstrapDel.allowed) assert.equal(bootstrapDel.reason, 'bootstrap');
});

test('outsourcing cutoff 18-17, 6-day work week, MIN cap, rejected filter, and Nexa Titan invoice match Excel guide', () => {
  const nexaSettings = mergePayrollSettings({
    ...DEFAULT_PAYROLL_SETTINGS,
    ...buildOutsourcingPayrollPreset(),
  });

  // 1. Cut-off September 2026: 18 Agt 2026 - 17 Sep 2026 = 27 hari kerja (6 HK, Minggu libur)
  const sepRange = resolvePayrollPeriodRange('2026-09', 'September 2026', nexaSettings);
  assert.equal(sepRange.startDate, '2026-08-18');
  assert.equal(sepRange.endDate, '2026-09-17');
  assert.equal(sepRange.standardSixDayWorkDays, 27);
  assert.equal(countSixDayWorkWeekDays('2026-07-18', '2026-08-17'), 26);

  const spvSalatiga: Employee = {
    ...sampleEmployee,
    uid: 'uid_spv_achmed',
    nik: 'SPV-SLTG-01',
    name: 'Achmed Ghofir Mubarrok',
    position: 'SPV Salatiga',
    division: 'Sales',
    role: 'supervisor',
    baseSalary: 3254827,
  };
  const spvComponents: PayslipComponent[] = [
    {
      id: 'comp_jabatan_spv',
      name: 'Tunjangan Jabatan',
      kind: 'earning',
      basis: 'nominal',
      amount: 100173,
      scope: 'employee',
      employeeUid: spvSalatiga.uid,
      active: true,
    },
    {
      id: 'comp_makan_spv',
      name: 'Tunjangan Makan & Transport',
      kind: 'earning',
      basis: 'nominal',
      amount: 500000,
      scope: 'employee',
      employeeUid: spvSalatiga.uid,
      active: true,
    },
  ];
  const dseSemarang: Employee = {
    ...sampleEmployee,
    uid: 'uid_dse_anindha',
    nik: 'DSE-SRG-05',
    name: 'Anindha Putri Hadi',
    position: 'DSE - SRG 1',
    division: 'Sales',
    role: 'employee',
    baseSalary: 2400000,
  };
  const holdEmployee: Employee = {
    ...dseSemarang,
    uid: 'uid_hold',
    nik: 'DSE-HOLD-01',
    name: 'Resign Hold Staff',
  };

  // SPV hadir 29 hari di rentang cut-off (18 Agt - 17 Sep) + 1 hari ditolak HRD + 1 hari di luar cut-off
  const makeAtt = (uid: string, date: string, validation?: 'Valid' | 'Ditolak'): AttendanceRecord => ({
    id: `att_${uid}_${date}`,
    uid,
    nik: 'X',
    employeeName: 'X',
    division: 'Sales',
    date,
    shiftCode: 'REGULER',
    clockInTime: '08:00:00',
    clockInPhotoVerified: true,
    clockInLat: 0,
    clockInLng: 0,
    clockInAddress: 'Lapangan',
    clockInDistanceMeters: 0,
    lateMinutes: 0,
    clockOutTime: '17:00:00',
    clockOutPhotoVerified: true,
    clockOutLat: 0,
    clockOutLng: 0,
    clockOutAddress: 'Lapangan',
    workMinutes: 540,
    status: 'Selesai',
    adminValidationStatus: validation,
  });

  // Generate 29 tanggal dari 2026-08-18 s.d. 2026-09-15
  const spvAttendance: AttendanceRecord[] = Array.from({ length: 29 }, (_, idx) => {
    const d = new Date(Date.parse('2026-08-18T00:00:00Z') + idx * 86_400_000);
    return makeAtt(spvSalatiga.uid, d.toISOString().slice(0, 10), 'Valid');
  });
  // Tambah 1 absen yang ditolak HRD dan 1 absen setelah cut-off (18 Sep) -> harus diabaikan
  spvAttendance.push(makeAtt(spvSalatiga.uid, '2026-09-16', 'Ditolak'));
  spvAttendance.push(makeAtt(spvSalatiga.uid, '2026-09-18', 'Valid'));

  // DSE hadir 11 hari (7-17 Sep 2026)
  const dseAttendance: AttendanceRecord[] = Array.from({ length: 11 }, (_, idx) => {
    const d = new Date(Date.parse('2026-09-07T00:00:00Z') + idx * 86_400_000);
    return makeAtt(dseSemarang.uid, d.toISOString().slice(0, 10), 'Valid');
  });

  const allAttendance = [...spvAttendance, ...dseAttendance, makeAtt(holdEmployee.uid, '2026-09-10', 'Valid')];

  const userConfigs = {
    [spvSalatiga.uid]: {
      workDaysTarget: 0, // ikut standar 6 HK = 27
      bpjsKesehatanRate: 0.01,
      bpjsJhtEmployeeRate: 0.02,
      bpjsJpEmployeeRate: 0.01,
      employerBpjsActive: true,
      bpjsBaseMode: 'baseSalary' as const,
      workBranch: 'Salatiga',
    },
    [dseSemarang.uid]: {
      workDaysTarget: 0, // ikut standar 6 HK = 27
      bpjsKesehatanRate: 0,
      bpjsJhtEmployeeRate: 0,
      bpjsJpEmployeeRate: 0,
      employerBpjsActive: false,
      bpjsBpuAmount: 16800,
      workBranch: 'Semarang',
    },
    [holdEmployee.uid]: {
      workDaysTarget: 0,
      payoutStatus: 'resign_hold' as const,
    },
  };

  // Slip SPV: 29 HK capped at 27 => 100% bruto = 3.855.000; BPJS Kes 1% = 32.548; BPJS TK 3% = 97.645
  const spvSlip = calculatePayslip(
    spvSalatiga,
    '2026-09',
    'September 2026',
    allAttendance,
    [],
    spvComponents,
    nexaSettings,
    userConfigs[spvSalatiga.uid]
  );
  assert.equal(spvSlip.attendanceDays, 29);
  assert.equal(spvSlip.workDaysTarget, 27);
  assert.equal(spvSlip.earnedBasePay, 3254827);
  // Tunjangan kini komponen gaji: dibayar penuh, tidak diprorata kehadiran.
  assert.equal(spvSlip.allowanceTotal, 600173);
  assert.equal(spvSlip.grossPay, 3855000);
  assert.equal(spvSlip.bpjsKesehatan, 32548);
  assert.equal(spvSlip.bpjsKetenagakerjaan, 97645);
  assert.equal(spvSlip.netPay, 3855000 - 32548 - 97645);

  // Slip DSE: 11/27 * 2.400.000 = 977.778, tanpa potongan BPJS
  const dseSlip = calculatePayslip(
    dseSemarang,
    '2026-09',
    'September 2026',
    allAttendance,
    [],
    [],
    nexaSettings,
    userConfigs[dseSemarang.uid]
  );
  assert.equal(dseSlip.attendanceDays, 11);
  assert.equal(dseSlip.grossPay, Math.round((2400000 * 11) / 27));
  assert.equal(dseSlip.totalDeductions, 0);
  assert.equal(dseSlip.netPay, dseSlip.grossPay);

  // Slip Hold: Rp 0
  const holdSlip = calculatePayslip(
    holdEmployee,
    '2026-09',
    'September 2026',
    allAttendance,
    [],
    [],
    nexaSettings,
    userConfigs[holdEmployee.uid]
  );
  assert.equal(holdSlip.netPay, 0);

  // Invoice Klien: Hold tidak masuk tagihan, BPU terpisah (includeBpuInMainInvoice = false)
  const inv = calculateClientInvoice({
    employees: [spvSalatiga, dseSemarang, holdEmployee],
    periodKey: '2026-09',
    periodLabel: 'September 2026',
    attendance: allAttendance,
    overtimes: [],
    payrollSettings: nexaSettings,
    userPayrollConfigs: userConfigs,
  });
  assert.equal(inv.lines.length, 2);
  assert.equal(inv.excludedEmployees.length, 1);
  assert.equal(inv.totalEmployerBpjsKes, Math.round(3254827 * 0.04));
  assert.equal(inv.totalEmployerBpjsTk, Math.round(3254827 * 0.0624));
  assert.equal(inv.totalBpuSeparate, 16800);
  assert.equal(inv.totalBpuInInvoice, 0);
  assert.equal(inv.managementFee, Math.round(inv.totalBiayaTenagaKerja * 0.08));

  // PPh 21 slip gaji: TER bulanan sesuai PTKP karyawan (PP 58/2023), bukan tarif rata
  const pphSlip = calculatePayslip(
    dseSemarang,
    '2026-09',
    'September 2026',
    allAttendance,
    [],
    [],
    nexaSettings,
    userConfigs[dseSemarang.uid]
  );
  assert.equal(pphSlip.pph21Ptkp, 'TK/0'); // PTKP turunan karena status kawin/anak kosong
  assert.equal(pphSlip.pph21Ter, 'TER A');
  assert.equal(pphSlip.pph21, Math.round(computeMonthlyPph21('TK/0', pphSlip.grossPay).amount));
  assert.equal(
    pphSlip.deductions.some((d) => d.code === 'PPH21' && d.amount === pphSlip.pph21),
    true
  );
  assert.equal(pphSlip.netPay, pphSlip.grossPay - pphSlip.pph21);

  // Karyawan PTKP K/2 dengan bruto 20 juta -> TER B, potongan = bruto x tarif efektif
  const highEarner: Employee = {
    ...sampleEmployee,
    uid: 'uid_mgr_pph',
    baseSalary: 20_000_000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    ptkpStatus: 'K/2',
  };
  const highSlip = calculatePayslip(
    highEarner,
    '2026-09',
    'September 2026',
    [makeAtt(highEarner.uid, '2026-09-10', 'Valid')],
    [],
    [],
    nexaSettings,
    { workDaysTarget: 1, bpjsKesehatanRate: 0, bpjsJhtEmployeeRate: 0, bpjsJpEmployeeRate: 0 }
  );
  const highExpected = Math.round(computeMonthlyPph21('K/2', highSlip.grossPay).amount);
  assert.equal(highSlip.grossPay, 20_000_000);
  assert.equal(highSlip.pph21Ter, 'TER B');
  assert.equal(highSlip.pph21Ptkp, 'K/2');
  assert.equal(highSlip.pph21, highExpected);
  assert.equal(highExpected, Math.round(20_000_000 * 0.08));
  assert.equal(
    highSlip.deductions.some((d) => d.code === 'PPH21' && d.amount === highExpected),
    true
  );
  assert.equal(inv.dppNilaiLain, Math.round((inv.managementFee * 11) / 12));
  assert.equal(inv.ppnAmount, Math.round(inv.dppNilaiLain * 0.12));
  assert.equal(inv.pph23Amount, Math.round(inv.managementFee * 0.02));
  assert.equal(inv.grandTotal, inv.subtotalTagihan + inv.ppnAmount - inv.pph23Amount);
});

test('nota tambahan invoice (mis. peminjaman seragam) menambah Subtotal & PPN dan hanya berlaku pada periodenya', () => {
  const baseSettings = mergePayrollSettings({
    ...DEFAULT_PAYROLL_SETTINGS,
    ...buildOutsourcingPayrollPreset(),
  });
  const withExtras = mergePayrollSettings({
    ...baseSettings,
    invoiceSettings: {
      ...DEFAULT_INVOICE_SETTINGS,
      ...baseSettings.invoiceSettings,
      periodExtras: {
        '2026-09': {
          charges: [
            {
              id: 'chg_seragam',
              description: 'Peminjaman Seragam (Sewa)',
              qty: 12,
              unit: 'pcs',
              unitPrice: 150_000,
            },
            // Baris kosong (tanpa deskripsi/qty/harga) harus diabaikan, bukan ditagihkan Rp 0
            { id: 'chg_kosong', description: '', qty: 0, unit: 'pcs', unitPrice: 0 },
          ],
          note: 'Seragam dikembalikan paling lambat 30 September 2026.',
        },
      },
    },
  });

  const employee: Employee = { ...sampleEmployee, uid: 'uid_nota_seragam', nik: 'NOTA-01' };
  const attendance: AttendanceRecord[] = [
    {
      id: `att_${employee.uid}_20260910`,
      uid: employee.uid,
      nik: employee.nik,
      employeeName: employee.name,
      division: employee.division,
      date: '2026-09-10',
      shiftCode: 'REGULER',
      clockInTime: '08:00:00',
      clockInPhotoVerified: true,
      clockInLat: 0,
      clockInLng: 0,
      clockInAddress: 'Kantor',
      clockInDistanceMeters: 0,
      lateMinutes: 0,
      clockOutTime: '17:00:00',
      clockOutPhotoVerified: true,
      clockOutLat: 0,
      clockOutLng: 0,
      clockOutAddress: 'Kantor',
      workMinutes: 540,
      status: 'Selesai',
      adminValidationStatus: 'Valid',
    },
  ];
  const userPayrollConfigs = { [employee.uid]: { workDaysTarget: 0 } };

  const inv = calculateClientInvoice({
    employees: [employee],
    periodKey: '2026-09',
    periodLabel: 'September 2026',
    attendance,
    overtimes: [],
    payrollSettings: withExtras,
    userPayrollConfigs,
  });

  assert.equal(inv.additionalCharges.length, 1);
  assert.equal(inv.additionalCharges[0].amount, 1_800_000);
  assert.equal(inv.totalAdditionalCharges, 1_800_000);
  assert.equal(inv.additionalNote, 'Seragam dikembalikan paling lambat 30 September 2026.');

  // Nota tambahan tanpa Management Fee: masuk Subtotal Tagihan + DPP/PPN, grand total tetap konsisten
  assert.equal(inv.subtotalBiayaTenagaKerja, inv.totalBiayaTenagaKerja + inv.managementFee);
  assert.equal(inv.subtotalTagihan, inv.subtotalBiayaTenagaKerja + 1_800_000);
  assert.equal(inv.dppAdditionalCharges, Math.round((1_800_000 * 11) / 12));
  assert.equal(inv.ppnAmount, Math.round((inv.dppNilaiLain + inv.dppAdditionalCharges) * 0.12));
  assert.equal(inv.grandTotal, inv.subtotalTagihan + inv.ppnAmount - inv.pph23Amount);

  // Periode berikutnya tidak ikut menagih seragam bulan September
  const nextInv = calculateClientInvoice({
    employees: [employee],
    periodKey: '2026-10',
    periodLabel: 'Oktober 2026',
    attendance,
    overtimes: [],
    payrollSettings: withExtras,
    userPayrollConfigs,
  });
  assert.equal(nextInv.additionalCharges.length, 0);
  assert.equal(nextInv.totalAdditionalCharges, 0);
  assert.equal(nextInv.subtotalTagihan, nextInv.subtotalBiayaTenagaKerja);

  // Basis PPh 23 = Subtotal: nota tambahan ikut dasar pengenaan pajak
  const subtotalBasisSettings = mergePayrollSettings({
    ...withExtras,
    invoiceSettings: {
      ...DEFAULT_INVOICE_SETTINGS,
      ...withExtras.invoiceSettings,
      pph23Basis: 'subtotal',
    },
  });
  const invSubtotalBasis = calculateClientInvoice({
    employees: [employee],
    periodKey: '2026-09',
    periodLabel: 'September 2026',
    attendance,
    overtimes: [],
    payrollSettings: subtotalBasisSettings,
    userPayrollConfigs,
  });
  assert.equal(invSubtotalBasis.pph23Amount, Math.round(invSubtotalBasis.subtotalTagihan * 0.02));
  assert.ok(invSubtotalBasis.pph23Amount > inv.pph23Amount);
});

test('evaluateEmployeeDocumentVerification and evaluateAttendanceAvailability block presensi until KTP and KK are uploaded and validated', () => {
  const schedule = [
    {
      id: 'sch_u1_20260910',
      uid: 'u1',
      nik: 'SBM-001',
      date: '2026-09-10',
      shiftCode: 'REGULER' as const,
      location: 'Kantor',
      notes: '',
      patrolCompleted: false,
    },
  ];

  // 1. Belum upload KTP & KK
  const emptyDocs = evaluateEmployeeDocumentVerification({ documents: {}, meta: {} });
  assert.equal(emptyDocs.isCompleteAndValidated, false);
  assert.equal(emptyDocs.ktpStatus, 'Belum Diunggah');
  assert.equal(emptyDocs.kkStatus, 'Belum Diunggah');
  assert.equal(emptyDocs.missingOrInvalidReasons.length, 2);

  const blockedEmpty = evaluateAttendanceAvailability({
    uid: 'u1',
    division: 'Operasional',
    isoDate: '2026-09-10',
    timeFull: '08:00:00',
    schedules: schedule,
    documentVerification: emptyDocs,
  });
  assert.equal(blockedEmpty.canClockIn, false);
  assert.match(blockedEmpty.clockInBlockReason ?? '', /KTP belum diunggah/i);

  // 2. Sudah upload tapi masih Menunggu validasi admin
  const pendingDocs = evaluateEmployeeDocumentVerification({
    documents: { ktp: 'data:image/jpeg;base64,abc', kk: 'data:image/jpeg;base64,def' },
    meta: {
      ktp: { validationStatus: 'Menunggu' },
      kk: { validationStatus: 'Menunggu' },
    },
  });
  assert.equal(pendingDocs.isCompleteAndValidated, false);
  const blockedPending = evaluateAttendanceAvailability({
    uid: 'u1',
    division: 'Operasional',
    isoDate: '2026-09-10',
    timeFull: '08:00:00',
    schedules: schedule,
    documentVerification: pendingDocs,
  });
  assert.equal(blockedPending.canClockIn, false);
  assert.match(blockedPending.clockInBlockReason ?? '', /menunggu validasi/i);

  // 3. KTP Ditolak dengan catatan admin
  const rejectedDocs = evaluateEmployeeDocumentVerification({
    documents: { ktp: 'data:image/jpeg;base64,abc', kk: 'data:image/jpeg;base64,def' },
    meta: {
      ktp: { validationStatus: 'Ditolak', validationNotes: 'Foto buram dan terpotong' },
      kk: { validationStatus: 'Valid' },
    },
  });
  assert.equal(rejectedDocs.isCompleteAndValidated, false);
  assert.match(rejectedDocs.blockReason ?? '', /Foto buram dan terpotong/);

  // 4. KTP & KK sudah Valid -> boleh presensi masuk
  const validDocs = evaluateEmployeeDocumentVerification({
    documents: { ktp: 'data:image/jpeg;base64,abc', kk: 'data:image/jpeg;base64,def' },
    meta: {
      ktp: { validationStatus: 'Valid' },
      kk: { validationStatus: 'Valid' },
    },
  });
  assert.equal(validDocs.isCompleteAndValidated, true);
  assert.equal(validDocs.blockReason, null);
  const allowed = evaluateAttendanceAvailability({
    uid: 'u1',
    division: 'Operasional',
    isoDate: '2026-09-10',
    timeFull: '08:00:00',
    schedules: schedule,
    documentVerification: validDocs,
  });
  assert.equal(allowed.canClockIn, true);
});

test('isAllowedTodoAttachmentFile and safeTodoMediaUrl reject HTML/SVG/script payloads and allow safe attachments', () => {
  assert.equal(isAllowedTodoAttachmentFile('laporan.pdf', 'application/pdf', 'document'), true);
  assert.equal(isAllowedTodoAttachmentFile('foto.jpg', 'image/jpeg', 'image'), true);
  assert.equal(isAllowedTodoAttachmentFile('xss.svg', 'image/svg+xml', 'image'), false);
  assert.equal(isAllowedTodoAttachmentFile('phish.html', 'text/html', 'document'), false);
  assert.equal(isAllowedTodoAttachmentFile('run.exe', 'application/octet-stream', 'document'), false);

  assert.equal(safeTodoMediaUrl('javascript:alert(1)', 'document'), null);
  assert.equal(safeTodoMediaUrl('data:text/html;base64,PHNjcmlwdD4=', 'document'), null);
  assert.equal(safeTodoMediaUrl('data:image/svg+xml;base64,PHN2Zz4=', 'image'), null);
  assert.equal(
    safeTodoMediaUrl('https://drive.google.com/file/d/abc123/view', 'document'),
    null
  );
  assert.equal(
    safeTodoMediaUrl('data:image/jpeg;base64,/9j/4AAQ', 'image'),
    'data:image/jpeg;base64,/9j/4AAQ'
  );
  assert.equal(
    safeTodoMediaUrl('todos/user-123/task_1_laporan.pdf', 'document'),
    'todos/user-123/task_1_laporan.pdf'
  );
  assert.equal(safeTodoMediaUrl('todos/user-123/xss.svg', 'image'), null);
});

test('karyawan bebas presensi: absen diblokir dengan pesan jelas dan gaji dibayar penuh', () => {
  const availability = evaluateAttendanceAvailability({
    uid: 'hrd-1',
    division: 'HRD',
    isoDate: '2026-09-10',
    timeFull: '08:00:00',
    schedules: [],
    attendanceExempt: true,
  });
  assert.equal(availability.attendanceExempt, true);
  assert.equal(availability.canClockIn, false);
  assert.equal(availability.canClockOut, false);
  assert.equal(availability.clockInBlockReason, ATTENDANCE_EXEMPT_NOTICE);
  assert.equal(availability.clockOutBlockReason, ATTENDANCE_EXEMPT_NOTICE);

  const exemptComponents: PayslipComponent[] = [
    {
      id: 'comp_jabatan_hrd',
      name: 'Tunjangan Jabatan',
      kind: 'earning',
      basis: 'nominal',
      amount: 1_500_000,
      scope: 'employee',
      employeeUid: 'hrd-1',
      active: true,
    },
    {
      id: 'comp_makan_hrd',
      name: 'Tunjangan Makan & Transport',
      kind: 'earning',
      basis: 'nominal',
      amount: 1_000_000,
      scope: 'employee',
      employeeUid: 'hrd-1',
      active: true,
    },
  ];
  const slip = calculatePayslip(
    {
      uid: 'hrd-1',
      baseSalary: 8_500_000,
      attendanceExempt: true,
    } as Employee,
    '2026-09',
    'September 2026',
    [],
    [],
    exemptComponents,
    DEFAULT_PAYROLL_SETTINGS
  );
  // Tanpa catatan absensi pun gaji pokok & tunjangan dibayar penuh.
  assert.equal(slip.attendanceDays, slip.workDaysTarget);
  assert.equal(slip.earnedBasePay, 8_500_000);
  assert.equal(slip.allowanceTotal, 2_500_000);
  assert.equal(slip.grossPay, 11_000_000);
});

// ---------------------------------------------------------------------------
// PPh 21: iuran JHT/JP terpisah, premi pemberi kerja, THR/bonus, PTKP & Pasal 17.
// ---------------------------------------------------------------------------

function makeTaxEmployee(overrides: Partial<Employee> = {}): Employee {
  return {
    uid: 'uid_tax_01',
    nik: 'TAX-0001',
    name: 'Karyawan Pajak',
    position: 'Staf',
    division: 'Operasional',
    role: 'employee',
    shiftCode: 'REGULER',
    email: 'pajak@sinarbungamas.co.id',
    phone: '0812-0000-0000',
    address: 'Jakarta',
    joinDate: '2025-01-01',
    contractType: 'PKWTT',
    contractEnd: '2028-01-01',
    contractSigned: true,
    contractSignedAt: '2025-01-01 08:00 WIB',
    baseSalary: 12_000_000,
    leaveQuota: 12,
    active: true,
    ktpNumber: '3175010101900001',
    maritalStatus: 'Menikah',
    childrenCount: 2,
    ptkpStatus: 'K/2',
    npwpNumber: '',
    ...overrides,
  };
}

function makeTaxAttendance(uid: string, days: number): AttendanceRecord[] {
  return Array.from({ length: days }, (_, index) => {
    const date = `2026-12-${String(index + 1).padStart(2, '0')}`;
    return {
      id: `att_${uid}_${date}`,
      uid,
      nik: 'TAX-0001',
      employeeName: 'Karyawan Pajak',
      division: 'Operasional',
      date,
      shiftCode: 'REGULER',
      clockInTime: '08:00:00',
      clockInPhotoVerified: true,
      clockInLat: 0,
      clockInLng: 0,
      clockInAddress: 'Kantor',
      clockInDistanceMeters: 0,
      lateMinutes: 0,
      clockOutTime: '17:00:00',
      clockOutPhotoVerified: true,
      clockOutLat: 0,
      clockOutLng: 0,
      clockOutAddress: 'Kantor',
      workMinutes: 540,
      status: 'Selesai',
      adminValidationStatus: 'Valid',
    };
  });
}

test('iuran JHT 2% dan JP 1% dihitung terpisah dengan batas upah JP', () => {
  const emp = makeTaxEmployee();
  const attendance = makeTaxAttendance(emp.uid, 26);
  const slip = calculatePayslip(emp, '2026-12', 'Desember 2026', attendance, []);

  // Dasar BPJS = gaji pokok 12.000.000.
  assert.equal(slip.bpjsJht, 240_000);
  assert.equal(slip.bpjsJp, 120_000);
  assert.equal(slip.bpjsKetenagakerjaan, 360_000);
  assert.ok(slip.deductions.some((line) => line.code === 'BPJS_JHT'));
  assert.ok(slip.deductions.some((line) => line.code === 'BPJS_JP'));

  const capped = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    { ...DEFAULT_PAYROLL_SETTINGS, bpjsJpSalaryCap: 10_000_000 }
  );
  assert.equal(capped.bpjsJht, 240_000);
  assert.equal(capped.bpjsJp, 100_000); // 1% dari batas upah 10.000.000
});

test('premi JKK/JKM/Kes perusahaan menambah dasar PPh 21 (pajak dipotong dari gaji)', () => {
  const emp = makeTaxEmployee();
  const attendance = makeTaxAttendance(emp.uid, 26);

  const tanpaPremi = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    undefined,
    undefined,
    undefined,
    { decemberReconciliation: false }
  );
  const denganPremi = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    { workDaysTarget: 0, employerBpjsActive: true },
    undefined,
    undefined,
    { decemberReconciliation: false }
  );

  // 4% Kes + 6,24% TK dari 12.000.000
  assert.equal(denganPremi.employerBpjsKes, 480_000);
  assert.equal(denganPremi.employerBpjsTk, 748_800);
  // Dasar pajak hanya premi JKK + JKM + Kesehatan; iuran JHT/JP pemberi kerja
  // baru menjadi penghasilan saat manfaatnya dibayarkan.
  assert.equal(denganPremi.employerBpjsJkk, 28_800);
  assert.equal(denganPremi.employerBpjsJkm, 36_000);
  assert.equal(denganPremi.employerPremiums, 544_800);
  assert.equal(
    denganPremi.pph21TaxableGross,
    denganPremi.grossPay + denganPremi.employerPremiums
  );
  assert.equal(
    denganPremi.pph21,
    Math.round(computeEmployeeMonthlyPph21(emp, denganPremi.pph21TaxableGross).amount)
  );
  assert.ok(denganPremi.pph21 > tanpaPremi.pph21);
  // Premi bukan uang diterima karyawan: bruto tunai tetap, sehingga take home hanya
  // berkurang sebesar tambahan PPh 21 atas premi tersebut.
  assert.equal(denganPremi.grossPay, tanpaPremi.grossPay);
  assert.equal(
    tanpaPremi.netPay - denganPremi.netPay,
    denganPremi.pph21 - tanpaPremi.pph21
  );

  const switchOff = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    { ...DEFAULT_PAYROLL_SETTINGS, pph21IncludeEmployerPremiums: false },
    { workDaysTarget: 0, employerBpjsActive: true },
    undefined,
    undefined,
    { decemberReconciliation: false }
  );
  assert.equal(switchOff.employerPremiums, 0);
  assert.equal(switchOff.pph21, tanpaPremi.pph21);
});

test('THR/bonus periode menambah bruto bulan berjalan dan proyeksi setahun', () => {
  const emp = makeTaxEmployee();
  const attendance = makeTaxAttendance(emp.uid, 26);
  const periodIncomes = [
    { id: 'pi_1', uid: emp.uid, periodKey: '2026-12', kind: 'THR' as const, amount: 5_000_000 },
    { id: 'pi_2', uid: 'uid_lain', periodKey: '2026-12', kind: 'BONUS' as const, amount: 9_000_000 },
  ];

  const slip = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    undefined,
    periodIncomes
  );
  assert.equal(slip.periodIncomeTotal, 5_000_000);
  assert.equal(slip.grossPay, 17_000_000);
  assert.ok(slip.earnings.some((line) => line.code === 'PERIOD_THR'));
  // Desember adalah masa pajak terakhir: PPh slip = PPh setahun - yang sudah dipotong Jan-Nov.
  assert.equal(slip.pph21DecemberReconciliation, true);
  assert.equal(slip.pph21, (slip.pph21SetahunTerutang ?? 0) - (slip.pph21WithheldBefore ?? 0));

  const rows = buildKertasKerjaPph21Rows({
    employees: [emp],
    attendance,
    overtimes: [],
    payslipComponents: [],
    payrollSettings: DEFAULT_PAYROLL_SETTINGS,
    userPayrollConfigs: {},
    periodIncomes,
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });
  const row = rows[0];
  assert.equal(row.penghasilanLainBulan, 5_000_000);
  assert.equal(row.brutoBulan, 17_000_000);
  // Proyeksi setahun: penghasilan rutin 12.000.000 x 12 + THR 5.000.000.
  assert.equal(row.brutoSetahun, 149_000_000);
  assert.equal(row.jhtBulan, 240_000);
  assert.equal(row.jpBulan, 120_000);
  assert.equal(row.identitasPajak, '3175010101900001'); // NIK dipakai bila NPWP kosong
  assert.equal(row.metode, 'ter');
});

test('PTKP: tanggungan digabung (maks 3), skema MT, dan pegawai tidak tetap memakai Pasal 17', () => {
  const emp = makeTaxEmployee({ childrenCount: 2, dependentsOthers: 1, ptkpScheme: 'otomatis' });
  assert.equal(countDependents(emp), 3);
  assert.equal(resolveEmployeePtkp(emp), 'K/2'); // PTKP manual diisi HRD

  const derived = makeTaxEmployee({ ptkpStatus: '', childrenCount: 2, dependentsOthers: 1 });
  assert.equal(resolveEmployeePtkp(derived), 'K/3');

  const capped = makeTaxEmployee({ ptkpStatus: '', childrenCount: 5, dependentsOthers: 2 });
  assert.equal(resolveEmployeePtkp(capped), 'K/3'); // maksimal 3 tanggungan

  const marriedWoman = makeTaxEmployee({
    gender: 'Perempuan',
    maritalStatus: 'Menikah',
    ptkpScheme: 'MT',
  });
  assert.equal(resolveEmployeePtkp(marriedWoman), 'TK/0');

  const forcedTk = makeTaxEmployee({ ptkpScheme: 'TK', ptkpStatus: 'K/2' });
  assert.equal(resolveEmployeePtkp(forcedTk), 'TK/2'); // prefix TK dipaksa, 2 anak

  // Pasal 17 progresif: 66.000.000 = 60jt x 5% + 6jt x 15%.
  assert.equal(computeAnnualPph21Pasal17(66_000_000), 3_900_000);
  // Pegawai tidak tetap yang dibayar bulanan memakai TER bulanan (PMK 168/2023).
  const tidakTetap = makeTaxEmployee({ taxEmploymentStatus: 'tidak_tetap', ptkpStatus: 'TK/0' });
  const pph = computeEmployeeMonthlyPph21(tidakTetap, 10_000_000);
  assert.equal(pph.method, 'ter');
  assert.equal(pph.ptkp, 'TK/0');
  // Belum punya NPWP -> PPh 21 dipotong 20% lebih tinggi: 2% x 10.000.000 x 1,2.
  assert.equal(pph.amount, 240_000);

  // Bukan pegawai: dasar pengenaan 50% bruto, tarif Pasal 17 per masa pajak.
  const bukanPegawai = makeTaxEmployee({
    taxEmploymentStatus: 'bukan_pegawai',
    ptkpStatus: 'TK/0',
    npwpNumber: '09.254.294.3-407.000',
  });
  const pphBukanPegawai = computeEmployeeMonthlyPph21(bukanPegawai, 10_000_000);
  assert.equal(pphBukanPegawai.method, 'pasal17');
  assert.equal(pphBukanPegawai.amount, 250_000); // 5% x (50% x 10.000.000)
});

test('PPh 21 bulanan menambah 20% untuk karyawan tanpa NPWP (TER & Pasal 17)', () => {
  const withNpwp = makeTaxEmployee({ npwpNumber: '09.254.294.3-407.000', ptkpStatus: 'TK/0' });
  const withoutNpwp = makeTaxEmployee({ npwpNumber: '', ptkpStatus: 'TK/0' });

  const terWith = computeEmployeeMonthlyPph21(withNpwp, 10_000_000);
  const terWithout = computeEmployeeMonthlyPph21(withoutNpwp, 10_000_000);
  assert.equal(Math.round(terWith.amount), 200_000);
  assert.equal(Math.round(terWithout.amount), 240_000);

  const pasal17With = computeEmployeeMonthlyPph21(
    { ...withNpwp, taxEmploymentStatus: 'bukan_pegawai' },
    10_000_000
  );
  const pasal17Without = computeEmployeeMonthlyPph21(
    { ...withoutNpwp, taxEmploymentStatus: 'bukan_pegawai' },
    10_000_000
  );
  assert.equal(Math.round(pasal17Without.amount), Math.round(pasal17With.amount * 1.2));
});

test('slip periode setelah tanggal resign tidak membayar gaji, tunjangan, atau potongan apa pun', () => {
  const emp = makeTaxEmployee({
    npwpNumber: '09.254.294.3-407.000',
    baseSalary: 5_000_000,
    attendanceExempt: true,
    ptkpStatus: 'TK/0',
  });
  const components: PayslipComponent[] = [
    {
      id: 'comp_after_resign',
      name: 'Tunjangan Komunikasi',
      kind: 'earning',
      basis: 'nominal',
      amount: 450_000,
      scope: 'employee',
      employeeUid: emp.uid,
      active: true,
    },
    {
      id: 'comp_potongan_global',
      name: 'Potongan Koperasi',
      kind: 'deduction',
      basis: 'nominal',
      amount: 100_000,
      scope: 'global',
      active: true,
    },
  ];
  const config = {
    workDaysTarget: 0,
    payoutStatus: 'resign_paid' as const,
    resignDate: '2026-11-11',
  };
  const novAttendance: AttendanceRecord[] = [
    { ...makeTaxAttendance(emp.uid, 1)[0], date: '2026-11-02' },
  ];

  const finalSlip = calculatePayslip(
    emp,
    '2026-11',
    'November 2026',
    novAttendance,
    [],
    components,
    DEFAULT_PAYROLL_SETTINGS,
    config
  );
  assert.equal(finalSlip.earnedBasePay, 5_000_000);
  assert.equal(finalSlip.allowanceTotal, 450_000);
  assert.ok(finalSlip.pph21 > 0);

  const afterSlip = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    [],
    [],
    components,
    DEFAULT_PAYROLL_SETTINGS,
    config
  );
  assert.equal(afterSlip.earnedBasePay, 0);
  assert.equal(afterSlip.allowanceTotal, 0);
  assert.equal(afterSlip.grossPay, 0);
  assert.equal(afterSlip.pph21, 0);
  assert.equal(afterSlip.totalDeductions, 0);
  assert.equal(afterSlip.netPay, 0);
});

test('tunjangan tetap yang dibayar tanpa kehadiran tetap menjadi dasar PPh 21', () => {
  const emp = makeTaxEmployee({ npwpNumber: '09.254.294.3-407.000', ptkpStatus: 'TK/0' });
  const components: PayslipComponent[] = [
    {
      id: 'comp_tetap',
      name: 'Tunjangan Tetap',
      kind: 'earning',
      basis: 'nominal',
      amount: 6_000_000,
      scope: 'employee',
      employeeUid: emp.uid,
      active: true,
    },
  ];
  const slip = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    [],
    [],
    components,
    DEFAULT_PAYROLL_SETTINGS
  );
  assert.equal(slip.earnedBasePay, 0);
  assert.equal(slip.grossPay, 6_000_000);
  assert.ok(slip.pph21 > 0);
  assert.equal(slip.deductions.some((line) => line.code === 'PPH21'), true);
});

test('calculateEmployeeThr menghitung THR berdasarkan masa kerja sejak joinDate', () => {
  const baseEmp = {
    joinDate: '2026-01-01',
    baseSalary: 4_800_000,
    active: true,
  };
  const monthlyAllowance = 1_200_000;

  // Kurang dari 1 bulan -> belum berhak THR (Rp 0)
  const underMonth = calculateEmployeeThr(baseEmp, '2026-01-20', undefined, monthlyAllowance);
  assert.equal(underMonth.eligible, false);
  assert.equal(underMonth.tenureMonths, 0);
  assert.equal(underMonth.amount, 0);

  // 3 bulan (Januari-Maret 2026) -> 3/12 x (4.800.000 + 1.200.000) = 1.500.000
  const threeMonths = calculateEmployeeThr(baseEmp, '2026-03-31', undefined, monthlyAllowance);
  assert.equal(threeMonths.eligible, true);
  assert.equal(threeMonths.tenureMonths, 3);
  assert.equal(threeMonths.monthlyWage, 6_000_000);
  assert.equal(threeMonths.amount, 1_500_000);

  // 12 bulan penuh (1 Jan - 31 Des 2026) -> 100% upah bulanan
  const twelveMonths = calculateEmployeeThr(baseEmp, '2026-12-31', undefined, monthlyAllowance);
  assert.equal(twelveMonths.eligible, true);
  assert.equal(twelveMonths.tenureMonths, 12);
  assert.equal(twelveMonths.ratio, 1);
  assert.equal(twelveMonths.amount, 6_000_000);

  // Karyawan keluar kerja di bulan Maret -> tidak menerima THR (Rp 0)
  const resigned = calculateEmployeeThr(
    { ...baseEmp, active: false },
    '2026-03-31',
    { payoutStatus: 'resign_paid', resignDate: '2026-03-15' },
    monthlyAllowance
  );
  assert.equal(resigned.eligible, false);
  assert.equal(resigned.amount, 0);
  assert.equal(resigned.tenureMonths, 2);
});


// ---------------------------------------------------------------------------
// Regresi audit 12 Des 2026: tarif TER, tunjangan lama, cuti dibayar, lembur,
// dan rekonsiliasi PPh 21 masa pajak terakhir.
// ---------------------------------------------------------------------------

test('TER C: lapisan 5% berakhir di Rp15.550.000 sesuai PMK 168/2023', () => {
  // Sebelum diperbaiki batasnya Rp15.500.000 sehingga bruto ini kena 6%.
  assert.equal(Math.round(computeMonthlyPph21('K/3', 15_520_000).amount), 776_000);
  assert.equal(Math.round(computeMonthlyPph21('K/3', 15_550_000).amount), 777_500);
  assert.equal(Math.round(computeMonthlyPph21('K/3', 15_550_001).amount), 933_000);
});

test('tunjangan lama (jabatan & makan) tetap masuk slip, tidak dobel setelah migrasi komponen', () => {
  const emp = makeTaxEmployee({
    baseSalary: 4_500_000,
    positionAllowance: 250_000,
    mealTransportAllowance: 300_000,
  });
  const attendance = makeTaxAttendance(emp.uid, 26);

  const slip = calculatePayslip(emp, '2026-11', 'November 2026', attendance, [], [], DEFAULT_PAYROLL_SETTINGS);
  assert.equal(slip.allowanceTotal, 550_000);
  assert.ok(slip.earnings.some((line) => line.code === 'LEGACY_JABATAN'));
  assert.ok(slip.earnings.some((line) => line.code === 'LEGACY_MAKAN'));

  // Setelah migrasi 06, tunjangan yang sama sudah menjadi komponen gaji.
  const migrated: PayslipComponent[] = [
    {
      id: `comp-jabatan-${emp.uid}`,
      name: 'Tunjangan Jabatan',
      kind: 'earning',
      basis: 'nominal',
      amount: 250_000,
      scope: 'employee',
      employeeUid: emp.uid,
      active: true,
    },
    {
      id: `comp-makan-${emp.uid}`,
      name: 'Tunjangan Makan & Transport',
      kind: 'earning',
      basis: 'nominal',
      amount: 300_000,
      scope: 'employee',
      employeeUid: emp.uid,
      active: true,
    },
  ];
  const migratedSlip = calculatePayslip(
    emp,
    '2026-11',
    'November 2026',
    attendance,
    [],
    migrated,
    DEFAULT_PAYROLL_SETTINGS
  );
  assert.equal(migratedSlip.allowanceTotal, 550_000);
  assert.ok(!migratedSlip.earnings.some((line) => line.code.startsWith('LEGACY')));
});

test('cuti tahunan disetujui menambah hari dibayar; izin pribadi tidak dibayar', () => {
  const emp = makeTaxEmployee({ baseSalary: 4_500_000 });
  const attendance = makeTaxAttendance(emp.uid, 22);
  const cuti = (type: LeaveRequest['type']): LeaveRequest[] => [
    {
      id: 'lv_1',
      uid: emp.uid,
      nik: emp.nik,
      employeeName: emp.name,
      division: 'Operasional',
      type,
      startDate: '2026-12-23',
      endDate: '2026-12-26',
      days: 4,
      reason: 'Keperluan keluarga',
      status: 'Disetujui',
      createdLabel: '2026-12-10 08:00 WIB',
      reviewedBy: 'HRD',
    },
  ];

  const berbayar = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    undefined,
    undefined,
    cuti('Cuti Tahunan'),
    { decemberReconciliation: false }
  );
  // Presensi 1-22 Des + 4 hari cuti (23-26 Des) = 26 dari 26 hari target -> gaji penuh.
  assert.equal(berbayar.paidLeaveDays, 4);
  assert.equal(berbayar.attendanceDays, 26);
  assert.equal(berbayar.earnedBasePay, 4_500_000);

  const tidakBerbayar = calculatePayslip(
    emp,
    '2026-12',
    'Desember 2026',
    attendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    undefined,
    undefined,
    cuti('Izin Pribadi'),
    { decemberReconciliation: false }
  );
  assert.equal(tidakBerbayar.paidLeaveDays, 0);
  assert.equal(tidakBerbayar.attendanceDays, 22);
  assert.ok(tidakBerbayar.earnedBasePay < 4_500_000);
});

test('lembur hari kerja memakai 1,5x jam pertama lalu 2x; hari Minggu 2x/3x/4x', () => {
  const weekday = calculateOvertimePayForRequest(
    { hours: 4, date: '2026-12-02' },
    8_650_000,
    { ...DEFAULT_PAYROLL_SETTINGS, overtimeRateMode: 'perJam', overtimeHourlyMultiplier: 1.5 }
  );
  // 1 jam x1,5 + 3 jam x2 = 7,5 jam upah
  assert.equal(weekday, Math.round((8_650_000 / 173) * 7.5));

  const sunday = calculateOvertimePayForRequest(
    { hours: 8, date: '2026-12-27' },
    8_650_000,
    { ...DEFAULT_PAYROLL_SETTINGS, overtimeRateMode: 'perJam' }
  );
  // 7 jam x2 + 1 jam x3 = 17 jam upah
  assert.equal(sunday, Math.round((8_650_000 / 173) * 17));
});

test('PPh 21 Desember = PPh setahun - Jan..Nov, dan total setahun sama dengan kewajiban', () => {
  const emp = makeTaxEmployee({
    npwpNumber: '09.254.294.3-407.000',
    ptkpStatus: 'K/1',
    baseSalary: 8_000_000,
    attendanceExempt: true,
  });
  const attendance: AttendanceRecord[] = [];
  const perMonth: number[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const key = `2026-${String(month).padStart(2, '0')}`;
    const slip = calculatePayslip(emp, key, `Bulan ${month}`, attendance, []);
    perMonth.push(slip.pph21);
    if (month === 12) {
      assert.equal(slip.pph21DecemberReconciliation, true);
      assert.equal(slip.pph21, (slip.pph21SetahunTerutang ?? 0) - (slip.pph21WithheldBefore ?? 0));
    } else {
      assert.equal(slip.pph21DecemberReconciliation, false);
    }
  }
  const total = perMonth.reduce((sum, value) => sum + value, 0);
  const december = calculatePayslip(emp, '2026-12', 'Desember 2026', attendance, []);
  assert.equal(total, december.pph21SetahunTerutang);
});
