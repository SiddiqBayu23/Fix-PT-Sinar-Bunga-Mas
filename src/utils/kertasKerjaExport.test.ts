import test from 'node:test';
import assert from 'node:assert/strict';
import type { Employee } from '../types/hris';
import { DEFAULT_PAYROLL_SETTINGS } from './hrisLogic';
import { buildKertasKerjaPph21Rows, buildKertasKerjaTahunanRows } from './pph21KertasKerja';
import {
  buildKertasKerjaExportTable,
  columnsForScope,
  exportFileName,
  renderKertasKerjaCsv,
  renderKertasKerjaExport,
  type KertasKerjaExportMeta,
  type KertasKerjaExportRow,
} from './kertasKerjaExport';
import { csvCell } from './exportUtils';

const employee: Employee = {
  uid: 'uid_export_01',
  nik: 'OPS-0001',
  name: 'Karyawan Tetap',
  fullNameKtp: 'Karyawan Tetap Sesuai KTP',
  ktpNumber: '3174091503920007',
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
  baseSalary: 10_000_000,
  leaveQuota: 12,
  active: true,
  gender: 'Laki-laki',
  maritalStatus: '',
  childrenCount: 0,
  ptkpStatus: 'TK/0',
  npwpNumber: '0123456789012345',
  attendanceExempt: true,
};

const inputBase = {
  employees: [employee],
  attendance: [],
  overtimes: [],
  payslipComponents: [],
  payrollSettings: DEFAULT_PAYROLL_SETTINGS,
  userPayrollConfigs: {},
};

const monthlyRows = buildKertasKerjaPph21Rows({
  ...inputBase,
  periodIncomes: [],
  periodKey: '2026-12',
  periodLabel: 'Desember 2026',
});
const annualRows = buildKertasKerjaTahunanRows({
  ...inputBase,
  year: 2026,
  periodIncomesByPeriod: {},
});

const rows: KertasKerjaExportRow[] = monthlyRows.map((row, index) => ({
  no: index + 1,
  emp: row.emp,
  monthly: row,
  annual: annualRows.find((item) => item.emp.uid === row.emp.uid) ?? null,
}));

const meta: KertasKerjaExportMeta = {
  title: 'Kertas Kerja PPh 21',
  periodLabel: 'Desember 2026',
  scopeLabel: 'Semua karyawan',
  exportedAt: 'Kamis, 11 Desember 2026 09.00 WIB',
};

test('kolom REG dan NPWP mengambil nama KTP, NIK KTP, dan nomor NPWP', () => {
  const columns = columnsForScope(['nama', 'namaReg', 'nomorReg', 'npwp', 'statusNpwp'], false);
  const table = buildKertasKerjaExportTable(rows, columns);
  assert.deepEqual(table.headers, [
    'Nama',
    'Nama REG (sesuai KTP)',
    'Nomor REG (NIK KTP)',
    'NPWP',
    'Status NPWP',
  ]);
  assert.deepEqual(table.rows[0], [
    'Karyawan Tetap',
    'Karyawan Tetap Sesuai KTP',
    '3174091503920007',
    '0123456789012345',
    'NPWP',
  ]);
});

test('kolom rekap setahun hanya ikut saat ekspor setahun penuh', () => {
  const monthly = columnsForScope(['nama', 'pkp', 'nettoSetahun'], false);
  assert.deepEqual(monthly.map((column) => column.id), ['nama']);
  const annual = columnsForScope(['nama', 'pkp', 'nettoSetahun'], true);
  assert.deepEqual(annual.map((column) => column.id), ['nama', 'nettoSetahun', 'pkp']);
});

test('rekap setahun memakai angka tahunan, bukan proyeksi bulanan', () => {
  const columns = columnsForScope(['brutoSetahun', 'pphSetahun'], true);
  const table = buildKertasKerjaExportTable(rows, columns);
  assert.deepEqual(table.rows[0], [annualRows[0].brutoSetahun, annualRows[0].pphSetahun]);
  assert.deepEqual(table.totals, [annualRows[0].brutoSetahun, annualRows[0].pphSetahun]);
});

test('CSV memakai BOM, pemisah titik koma, angka murni, dan baris total', () => {
  const table = buildKertasKerjaExportTable(rows, columnsForScope(['no', 'nama', 'gajiPokok'], false));
  const csv = renderKertasKerjaCsv(table, meta);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes('No;Nama;Gaji Pokok'));
  assert.ok(csv.includes('1;Karyawan Tetap;10000000'));
  assert.ok(csv.trimEnd().endsWith(';10000000'));
  assert.ok(csv.includes('\r\n'));
});

test('sel CSV yang memuat pemisah atau kutip dibungkus dan di-escape', () => {
  assert.equal(csvCell('PT Sinar; "Bunga" Mas'), '"PT Sinar; ""Bunga"" Mas"');
  assert.equal(csvCell('Desember 2026'), 'Desember 2026');
  assert.equal(csvCell(1_250_000), '1250000');
});

test('Excel memuat sheet rekap PTKP/TER hanya bila diminta', () => {
  const columns = columnsForScope(['nama', 'gajiPokok', 'ptkp', 'ter'], false);
  const withoutSummary = renderKertasKerjaExport(rows, columns, meta, 'excel');
  assert.ok(withoutSummary.filename.endsWith('.xls'));
  assert.ok(withoutSummary.content.includes('ss:Name="Kertas Kerja PPh 21"'));
  assert.ok(!withoutSummary.content.includes('Rekap PTKP dan TER'));

  const withSummary = renderKertasKerjaExport(rows, columns, meta, 'excel', { ptkpTerSummary: true });
  assert.ok(withSummary.content.includes('ss:Name="Rekap PTKP dan TER"'));
  assert.ok(withSummary.content.includes('TK/0 / TER A'));
  assert.ok(withSummary.content.includes('ss:Type="Number"'));
});

test('CSV tidak menambahkan sheet rekap dan memakai nama berkas aman', () => {
  const columns = columnsForScope(['nama'], false);
  const csv = renderKertasKerjaExport(rows, columns, { ...meta, title: 'Kertas/Kerja' }, 'csv', {
    ptkpTerSummary: true,
  });
  assert.equal(csv.filename, 'Kertas-Kerja - Desember 2026.csv');
  assert.ok(!csv.content.includes('Rekap PTKP'));
  assert.equal(exportFileName(meta, 'excel'), 'Kertas Kerja PPh 21 - Desember 2026.xls');
});