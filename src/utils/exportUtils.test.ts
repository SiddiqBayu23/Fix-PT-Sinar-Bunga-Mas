import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AttendanceRecord,
  Employee,
  ExitClearanceRequest,
  LeaveRequest,
  OvertimeRequest,
  PayrollPayout,
  ScheduleEntry,
  ShiftSwapRequest,
} from '../types/hris';
import {
  FULL_WORKBOOK_SHEET_COUNT,
  buildAttendanceExcel,
  buildEmployeesCsv,
  buildEmployeesExcel,
  buildExcelWorkbookXml,
  buildExitClearancesExcel,
  buildFullJsonExport,
  buildInvoiceExcel,
  buildLeavesExcel,
  buildOvertimesExcel,
  buildPayrollRecapExcel,
  buildSchedulesExcel,
  buildShiftSwapsExcel,
  csvCell,
  neutralizeSpreadsheetFormula,
  type FullExportDataset,
} from './exportUtils';
import {
  DEFAULT_INVOICE_SETTINGS,
  DEFAULT_PAYROLL_SETTINGS,
  calculateClientInvoice,
  calculatePayslip,
  mergePayrollSettings,
} from './hrisLogic';

const sampleEmployees: Employee[] = [
  {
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
  },
  {
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    name: 'Budi Santoso',
    position: 'Staff Security',
    division: 'Security',
    role: 'employee',
    shiftCode: 'PAGI',
    email: 'budi@sinarbungamas.co.id',
    phone: '0813-9900-2211',
    address: 'Jakarta Timur',
    joinDate: '2026-02-01',
    contractType: 'PKO',
    contractEnd: '2027-02-01',
    contractSigned: false,
    contractSignedAt: '',
    baseSalary: 5400000,
    leaveQuota: 12,
    ptkpStatus: 'K/1',
    npwpNumber: '1234567890123456',
    active: true,
  },
];

const sampleAttendance: AttendanceRecord[] = [
  {
    id: 'att_sec_20261124',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    employeeName: 'Budi Santoso',
    division: 'Security',
    date: '2026-11-24',
    shiftCode: 'PAGI',
    clockInTime: '06:58:00',
    clockInPhotoVerified: true,
    clockInLat: -6.208763,
    clockInLng: 106.845599,
    clockInAddress: 'Kantor Pusat SBM',
    clockInDistanceMeters: 18,
    clockOutTime: '15:02:00',
    clockOutPhotoVerified: true,
    clockOutLat: -6.208763,
    clockOutLng: 106.845599,
    clockOutAddress: 'Kantor Pusat SBM',
    lateMinutes: 0,
    workMinutes: 484,
    status: 'Selesai',
  },
];

const sampleLeaves: LeaveRequest[] = [
  {
    id: 'lv_1',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    employeeName: 'Budi Santoso',
    division: 'Security',
    type: 'Cuti Tahunan',
    startDate: '2026-11-28',
    endDate: '2026-11-29',
    days: 2,
    reason: 'Keperluan keluarga',
    status: 'Menunggu',
    createdLabel: '2026-11-24 09:00 WIB',
    reviewedBy: '',
  },
];

const sampleOvertimes: OvertimeRequest[] = [
  {
    id: 'ot_1',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    employeeName: 'Budi Santoso',
    division: 'Security',
    date: '2026-11-24',
    startTime: '15:00',
    endTime: '18:00',
    hours: 3,
    estimatedPay: 140462,
    reason: 'Pengamanan acara kantor',
    status: 'Disetujui',
    createdLabel: '2026-11-24 14:30 WIB',
    reviewedBy: 'HRD Administrator',
  },
];

const sampleShiftSwaps: ShiftSwapRequest[] = [
  {
    id: 'sw_1',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    employeeName: 'Budi Santoso',
    division: 'Security',
    date: '2026-11-26',
    fromShift: 'PAGI',
    toShift: 'SIANG',
    reason: 'Keperluan kontrol kesehatan pagi',
    status: 'Menunggu',
    createdLabel: '2026-11-24 09:15 WIB',
    reviewedBy: '',
  },
];

const sampleExits: ExitClearanceRequest[] = [
  {
    id: 'ex_1',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    employeeName: 'Budi Santoso',
    position: 'Staff Security',
    division: 'Security',
    lastWorkingDate: '2026-12-31',
    reason: 'Akhir kontrak',
    assets: [
      {
        inventoryId: 'empi_1',
        itemName: 'Seragam Security',
        category: 'Seragam',
        unit: 'set',
        quantity: 2,
        requiresReturn: true,
        status: 'Dikembalikan',
        checkedAt: '2026-11-25 10:00 WIB',
        checkedBy: 'HRD',
        note: '',
      },
    ],
    checklist: [
      { department: 'HRD', task: 'Pengembalian ID Card', cleared: true },
      { department: 'Operasional', task: 'Serah terima area', cleared: true },
      { department: 'IT & Aset', task: 'Pengembalian seragam', cleared: false },
      { department: 'Keuangan', task: 'Verifikasi kasbon', cleared: false },
    ],
    status: 'Menunggu',
    createdLabel: '2026-11-24 09:20 WIB',
    reviewedBy: '',
  },
];

const sampleSchedules: ScheduleEntry[] = [
  {
    id: 'sch_1',
    uid: 'uid_sec_01',
    nik: 'SEC-0001',
    date: '2026-11-24',
    shiftCode: 'PAGI',
    location: 'Kantor Pusat SBM',
    notes: 'Jaga lobby depan',
    patrolCompleted: true,
  },
];

const sampleDataset: FullExportDataset = {
  exportedAtWib: '2026-11-24 09:30 WIB',
  periodKey: '2026-11',
  periodLabel: 'November 2026',
  scopeLabel: 'Seluruh Perusahaan (HRD)',
  employees: sampleEmployees,
  attendance: sampleAttendance,
  leaves: sampleLeaves,
  overtimes: sampleOvertimes,
  shiftSwaps: sampleShiftSwaps,
  exitClearances: sampleExits,
  schedules: sampleSchedules,
  payrollPayouts: [
    {
      id: 'pp_full_1',
      uid: 'uid_sec_01',
      periodKey: '2026-11',
      amount: 5_400_000,
      bankName: 'BCA',
      bankAccountNumber: '1234567890',
      bankAccountName: 'Budi Santoso',
      paidDate: '2026-11-25',
      transferRef: 'FULL-1',
      proofUrl: '',
      note: '',
      recordedBy: 'HRD Administrator',
    },
  ],
};

test('per-table Excel builders emit single-sheet SpreadsheetML without QR/PIN fields', () => {
  const empXls = buildEmployeesExcel(sampleEmployees);
  assert.ok(empXls.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(empXls.includes('<?mso-application progid="Excel.Sheet"?>'));
  assert.ok(empXls.includes('<Worksheet ss:Name="Karyawan">'));
  assert.equal(empXls.match(/<Worksheet /g)?.length, 1, 'Employee export must hold exactly 1 sheet');
  assert.ok(empXls.includes('SEC-0001'));
  assert.ok(empXls.includes('budi@sinarbungamas.co.id'));
  assert.ok(empXls.includes('<Data ss:Type="Number">5400000</Data>'), 'Salary must stay numeric');
  assert.ok(empXls.includes('K/1'));
  assert.ok(empXls.includes('1234567890123456'));
  assert.equal(empXls.toLowerCase().includes('qr'), false);

  const attXls = buildAttendanceExcel(sampleAttendance);
  assert.ok(attXls.includes('<Worksheet ss:Name="Absensi">'));
  assert.ok(attXls.includes('Kantor Pusat SBM'));
  assert.ok(attXls.includes('Terverifikasi'));
  assert.ok(attXls.includes('-6.20876'), 'GPS coordinates must be exported');
  assert.equal(attXls.toLowerCase().includes('qr'), false);

  const leaveXls = buildLeavesExcel(sampleLeaves);
  assert.ok(leaveXls.includes('<Worksheet ss:Name="Izin dan Cuti">'));
  assert.ok(leaveXls.includes('Cuti Tahunan'));

  const otXls = buildOvertimesExcel(sampleOvertimes);
  assert.ok(otXls.includes('<Worksheet ss:Name="Lembur">'));
  assert.ok(otXls.includes('<Data ss:Type="Number">140462</Data>'));

  const swapXls = buildShiftSwapsExcel(sampleShiftSwaps);
  assert.ok(swapXls.includes('<Worksheet ss:Name="Tukar Shift">'));
  assert.ok(swapXls.includes('SIANG'));

  const exitXls = buildExitClearancesExcel(sampleExits);
  assert.ok(exitXls.includes('<Worksheet ss:Name="Exit Clearance">'));
  assert.ok(exitXls.includes('2/4'));

  const schXls = buildSchedulesExcel(sampleSchedules);
  assert.ok(schXls.includes('<Worksheet ss:Name="Jadwal">'));
  assert.ok(schXls.includes('Jaga lobby depan'));

  const samplePayout: PayrollPayout = {
    id: 'pp_test_1',
    uid: sampleEmployees[0].uid,
    periodKey: '2026-11',
    amount: 5_000_000,
    bankName: 'BCA',
    bankAccountNumber: '1234567890',
    bankAccountName: sampleEmployees[0].name,
    paidDate: '2026-11-25',
    transferRef: 'TRX-TEST-1',
    proofUrl: '',
    note: '',
    recordedBy: 'HRD Administrator',
  };
  const wrongPeriodPayout: PayrollPayout = {
    ...samplePayout,
    id: 'pp_test_wrong_period',
    uid: sampleEmployees[1].uid,
    periodKey: '2026-12',
    amount: 7_770_000,
    transferRef: 'TRX-WRONG-PERIOD',
  };
  const payrollXls = buildPayrollRecapExcel(
    sampleEmployees,
    '2026-11',
    'November 2026',
    sampleAttendance,
    sampleOvertimes,
    [],
    DEFAULT_PAYROLL_SETTINGS,
    {},
    [],
    [samplePayout, wrongPeriodPayout]
  );
  assert.ok(payrollXls.includes('<Worksheet ss:Name="Rekap Gaji">'));
  assert.ok(payrollXls.includes('Take Home Pay'));
  assert.ok(payrollXls.includes('HRD Administrator'));
  assert.ok(payrollXls.includes('Tunjangan (Komponen)'));
  assert.equal(payrollXls.includes('Tunjangan Jabatan'), false);
  assert.ok(payrollXls.includes('Status Transfer'));
  assert.ok(payrollXls.includes('Nominal Ditransfer'));
  assert.ok(payrollXls.includes('Dicatat Oleh'));
  assert.ok(payrollXls.includes('Sudah Ditransfer'));
  assert.ok(payrollXls.includes('<Data ss:Type="Number">5000000</Data>'));
  assert.ok(payrollXls.includes('TRX-TEST-1'));
  assert.ok(payrollXls.includes('HRD Administrator'));
  assert.equal(payrollXls.includes('TRX-WRONG-PERIOD'), false);
  assert.equal(payrollXls.includes('7770000'), false);
});

test('buildPayrollRecapExcel menghitung cuti berbayar disetujui seperti slip', () => {
  const approvedLeave: LeaveRequest = {
    ...sampleLeaves[0],
    startDate: '2026-11-25',
    endDate: '2026-11-26',
    days: 2,
    status: 'Disetujui',
  };
  const buildRecap = (leaves: LeaveRequest[]) =>
    buildPayrollRecapExcel(
      [sampleEmployees[1]],
      '2026-11',
      'November 2026',
      sampleAttendance,
      [],
      [],
      DEFAULT_PAYROLL_SETTINGS,
      {},
      [],
      [],
      leaves
    );
  const expected = calculatePayslip(
    sampleEmployees[1],
    '2026-11',
    'November 2026',
    sampleAttendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS,
    {},
    [],
    [approvedLeave]
  );
  const withoutLeave = calculatePayslip(
    sampleEmployees[1],
    '2026-11',
    'November 2026',
    sampleAttendance,
    [],
    [],
    DEFAULT_PAYROLL_SETTINGS
  );
  assert.notEqual(expected.attendanceDays, withoutLeave.attendanceDays);
  assert.ok(
    buildRecap([approvedLeave]).includes(
      `<Data ss:Type="Number">${expected.attendanceDays}</Data>`
    ),
    'Hari dibayar harus memuat cuti disetujui'
  );
  assert.ok(
    buildRecap([approvedLeave]).includes(`<Data ss:Type="Number">${expected.netPay}</Data>`),
    'Take Home Pay harus sama dengan slip'
  );
  assert.equal(
    buildRecap([]).includes(`<Data ss:Type="Number">${expected.netPay}</Data>`),
    false,
    'Tanpa cuti, nominal harus berbeda'
  );
});

test('ekspor Data Karyawan: kolom pilihan dipakai Excel & CSV, nama atasan dari daftar penuh', () => {
  const csv = buildEmployeesCsv(sampleEmployees, ['nama', 'gajiPokok', 'statusAktif']);
  assert.ok(csv.startsWith('\ufeff'), 'CSV harus memakai BOM UTF-8');
  assert.ok(csv.includes('Nama Lengkap;Gaji Pokok;Status Aktif'));
  assert.ok(csv.includes('Budi Santoso;5400000;Aktif'));
  assert.equal(csv.includes('SEC-0001'), false, 'kolom yang tidak dipilih tidak boleh ikut');

  const supervisor: Employee = {
    ...sampleEmployees[1],
    uid: 'uid_spv_01',
    nik: 'SPV-0001',
    name: 'Bambang Sutrisno',
    role: 'supervisor',
  };
  const subordinate: Employee = {
    ...sampleEmployees[1],
    uid: 'uid_sub_01',
    nik: 'SUB-0001',
    name: 'Ani; "Pagar"',
    supervisorUid: supervisor.uid,
  };
  const subsetCsv = buildEmployeesCsv([subordinate], ['nik', 'nama', 'atasan'], [
    supervisor,
    subordinate,
  ]);
  assert.ok(
    subsetCsv.includes('SUB-0001;"Ani; ""Pagar""";Bambang Sutrisno'),
    'nama atasan langsung tetap terisi walau hanya sebagian karyawan yang diekspor'
  );

  const xls = buildEmployeesExcel(sampleEmployees, ['nama', 'gajiPokok']);
  assert.ok(xls.includes('<Data ss:Type="Number">5400000</Data>'), 'gaji pokok tetap numerik');
  assert.equal(xls.includes('>NPWP</Data>'), false, 'kolom tak dipilih tidak ikut di Excel');
});

test('every Excel export escapes XML entities and strips illegal control characters', () => {
  const tricky = {
    ...sampleLeaves[0],
    reason: 'Izin \u0001<mendesak> & "penting" 😀',
  };
  const xml = buildLeavesExcel([tricky]);
  assert.ok(xml.includes('Izin &lt;mendesak&gt; &amp; &quot;penting&quot;'));
  assert.equal(xml.includes('<mendesak>'), false);
  assert.equal(xml.includes('\u0001'), false, 'Kontrol XML ilegal harus dibuang');
  assert.ok(xml.includes('😀'), 'Emoji valid tidak boleh ikut terbuang');
});

test('buildExcelWorkbookXml generates valid 8-sheet SpreadsheetML workbook without QR sheet', () => {
  const xml = buildExcelWorkbookXml(sampleDataset);
  assert.ok(xml.includes('<?mso-application progid="Excel.Sheet"?>'));
  for (const sheetName of [
    'Absensi',
    'Karyawan',
    'Rekap Gaji',
    'Izin dan Cuti',
    'Lembur',
    'Tukar Shift',
    'Jadwal',
    'Exit Clearance',
  ]) {
    assert.ok(xml.includes(`<Worksheet ss:Name="${sheetName}">`), `Missing sheet ${sheetName}`);
  }
  assert.equal(xml.match(/<Worksheet /g)?.length, FULL_WORKBOOK_SHEET_COUNT);
  assert.equal(xml.includes('QR Pos Area'), false, 'Excel export must not contain QR sheet');
  assert.ok(xml.includes('Tunjangan (Komponen)'));
  assert.equal(xml.includes('Tunj. Makan/Transp'), false);
  assert.ok(xml.includes('Status Transfer'));
  assert.ok(xml.includes('Nominal Ditransfer'));
  assert.ok(xml.includes('FULL-1'));
  assert.ok(xml.includes('Jaga lobby depan'), 'Jadwal karyawan harus ikut ekspor lengkap');
});

test('buildInvoiceExcel emits INV IMUN, INV PAYROLL, and Saltab BPJS worksheets', () => {
  const summary = calculateClientInvoice({
    employees: sampleEmployees,
    periodKey: '2026-11',
    periodLabel: 'November 2026',
    attendance: sampleAttendance,
    overtimes: sampleOvertimes,
  });
  const xml = buildInvoiceExcel(summary);
  assert.ok(xml.includes('<Worksheet ss:Name="INV IMUN">'));
  assert.ok(xml.includes('<Worksheet ss:Name="INV PAYROLL">'));
  assert.ok(xml.includes('<Worksheet ss:Name="Saltab BPJS">'));
  assert.ok(xml.includes('GRAND TOTAL TAGIHAN'));

  // Nota tambahan (mis. peminjaman seragam) tampil sebagai baris INV IMUN + catatan invoice
  const summaryWithExtras = calculateClientInvoice({
    employees: sampleEmployees,
    periodKey: '2026-11',
    periodLabel: 'November 2026',
    attendance: sampleAttendance,
    overtimes: sampleOvertimes,
    payrollSettings: mergePayrollSettings({
      invoiceSettings: {
        ...DEFAULT_INVOICE_SETTINGS,
        periodExtras: {
          '2026-11': {
            charges: [
              {
                id: 'chg_seragam',
                description: 'Peminjaman Seragam (Sewa)',
                qty: 4,
                unit: 'pcs',
                unitPrice: 125_000,
              },
            ],
            note: 'Seragam dikembalikan 30 November 2026.',
          },
        },
      },
    }),
  });
  const xmlWithExtras = buildInvoiceExcel(summaryWithExtras);
  assert.ok(xmlWithExtras.includes('Peminjaman Seragam (Sewa)'));
  assert.ok(xmlWithExtras.includes('4 pcs x'));
  assert.ok(xmlWithExtras.includes(String(summaryWithExtras.totalAdditionalCharges)));
  assert.ok(xmlWithExtras.includes('Catatan Nota Tambahan'));
  assert.equal(summaryWithExtras.totalAdditionalCharges, 500_000);
  assert.equal(
    summaryWithExtras.subtotalTagihan,
    summaryWithExtras.subtotalBiayaTenagaKerja + 500_000
  );
});

test('buildFullJsonExport memuat seluruh tabel, ringkasan payroll, dan bukti transfer', () => {
  const parsed = JSON.parse(buildFullJsonExport(sampleDataset));
  assert.equal(parsed.totals.employees, sampleEmployees.length);
  assert.equal(parsed.totals.attendance, sampleAttendance.length);
  assert.equal(parsed.totals.payrollPayouts, sampleDataset.payrollPayouts.length);
  assert.equal(parsed.data.payrollSummary.length, sampleEmployees.length);
  assert.equal(parsed.data.payrollPayouts[0].transferRef, 'FULL-1');
  assert.equal('qrCheckpoints' in parsed.totals, false);
  assert.equal('pin' in parsed.data.employees[0], false);
});

test('neutralizeSpreadsheetFormula & csvCell menetralkan injeksi rumus tapi membiarkan angka negatif', () => {
  assert.equal(neutralizeSpreadsheetFormula('=HYPERLINK("http://x")'), '\'=HYPERLINK("http://x")');
  assert.equal(neutralizeSpreadsheetFormula('+cmd|calc'), '\'+cmd|calc');
  assert.equal(neutralizeSpreadsheetFormula('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(neutralizeSpreadsheetFormula('-1+1'), '\'-1+1');
  assert.equal(neutralizeSpreadsheetFormula('-15000'), '-15000');
  assert.equal(csvCell('=1+1'), '\'=1+1');
});
