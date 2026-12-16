import test from 'node:test';
import assert from 'node:assert/strict';
import type { Employee, UserPayrollConfig } from '../types/hris';
import { DEFAULT_PAYROLL_SETTINGS } from './hrisLogic';
import {
  buildKertasKerjaBulananRows,
  buildKertasKerjaTahunanRows,
  summarizeKertasKerjaBulanan,
  summarizeKertasKerjaTahunan,
} from './pph21KertasKerja';
import { PTKP_ANNUAL, computeAnnualPph21Pasal17, computeEmployeeMonthlyPph21 } from './pph21';

const employee: Employee = {
  uid: 'uid_tetap_01',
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
  baseSalary: 10_000_000,
  leaveQuota: 12,
  active: true,
  gender: 'Laki-laki',
  maritalStatus: '',
  childrenCount: 0,
  ptkpStatus: 'TK/0',
  npwpNumber: '',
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

test('rekap bulanan menampilkan gaji pokok, tunjangan, premi, bruto, dan PPh 21', () => {
  const rows = buildKertasKerjaBulananRows({
    ...inputBase,
    periodKey: '2026-03',
    periodLabel: 'Maret 2026',
  });
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.gender, 'L');
  assert.equal(row.jabatan, 'Staf Operasional');
  // Bebas presensi: gaji pokok dibayar penuh, tunjangan tidak ada.
  assert.equal(row.gajiPokok, 10_000_000);
  assert.equal(row.tunjangan, 0);
  assert.equal(row.premiJkkJkmKes, 0);
  assert.equal(row.bruto, 10_000_000);
  // Iuran karyawan JHT 2% + JP 1%.
  assert.equal(row.pengurangJhtJp, 300_000);
  const expected = computeEmployeeMonthlyPph21(employee, 10_000_000).amount;
  assert.equal(row.pph21, Math.round(expected));

  const totals = summarizeKertasKerjaBulanan(rows);
  assert.equal(totals.karyawan, 1);
  assert.equal(totals.bruto, 10_000_000);
  assert.equal(totals.pph21, row.pph21);
});

test('rekap setahun menjumlahkan 12 bulan, mengurangi biaya jabatan & iuran JHT/JP, lalu menghitung PPh Pasal 21', () => {
  const rows = buildKertasKerjaTahunanRows({
    ...inputBase,
    year: 2026,
    periodIncomesByPeriod: {},
  });
  assert.equal(rows.length, 1);
  const row = rows[0];

  assert.equal(row.masaKerjaBulan, 12);
  assert.equal(row.status, 'Aktif');
  // Desember = slip bulan ke-12.
  assert.equal(row.desGajiPokok, 10_000_000);
  assert.equal(row.desBruto, 10_000_000);
  assert.equal(row.totalGajiPokok, 120_000_000);
  assert.equal(row.brutoSetahun, 120_000_000);
  // Biaya jabatan 5% = 6.000.000 (batas 500.000/bulan).
  assert.equal(row.biayaJabatan, 6_000_000);
  assert.equal(row.totalIuranJhtJp, 3_600_000);
  assert.equal(row.nettoSetahun, 110_400_000);
  assert.equal(row.ptkpSetahun, PTKP_ANNUAL['TK/0']);
  assert.equal(row.pkp, 56_400_000);
  assert.equal(row.pphSetahun, computeAnnualPph21Pasal17(56_400_000));
  // Tanpa NPWP: PPh setahun + 20%.
  assert.equal(row.isNonNpwp, true);
  assert.equal(row.pphSetahunNonNpwp, Math.round(row.pphSetahun * 1.2));

  const monthly = buildKertasKerjaBulananRows({
    ...inputBase,
    periodKey: '2026-01',
    periodLabel: 'Januari 2026',
  })[0].pph21;
  assert.equal(row.pphJanNov, monthly * 11);
  assert.equal(row.pphDesember, row.pphSetahunNonNpwp - monthly * 11);

  const totals = summarizeKertasKerjaTahunan(rows);
  assert.equal(totals.karyawan, 1);
  assert.equal(totals.brutoSetahun, 120_000_000);
  assert.equal(totals.nettoSetahun, 110_400_000);
  assert.equal(totals.pphSetahun, row.pphSetahun);
});

test('rekap setahun membatasi bulan kerja sesuai tanggal masuk dan hanya menghitung THR/bonus sebagai penghasilan tidak teratur', () => {
  const lateJoiner: Employee = {
    ...employee,
    uid: 'uid_tetap_02',
    nik: 'OPS-0002',
    name: 'Karyawan Masuk Juli',
    joinDate: '2026-07-01',
    npwpNumber: '09.254.294.3-407.000',
  };
  const rows = buildKertasKerjaTahunanRows({
    ...inputBase,
    employees: [lateJoiner],
    year: 2026,
    periodIncomesByPeriod: {
      '2026-12': [
        {
          id: 'pi_thr',
          uid: lateJoiner.uid,
          periodKey: '2026-12',
          kind: 'THR',
          amount: 5_000_000,
          note: '',
          createdBy: '',
        },
        {
          id: 'pi_bonus',
          uid: lateJoiner.uid,
          periodKey: '2026-12',
          kind: 'BONUS',
          amount: 1_000_000,
          note: '',
          createdBy: '',
        },
      ],
    },
  });
  const row = rows[0];
  assert.equal(row.masaKerjaBulan, 6);
  assert.equal(row.totalGajiPokok, 60_000_000);
  assert.equal(row.totalThr, 5_000_000);
  assert.equal(row.totalBonus, 1_000_000);
  assert.equal(row.desThr, 5_000_000);
  assert.equal(row.desBonus, 1_000_000);
  // THR/bonus Desember ikut bruto Desember dan bruto setahun.
  assert.equal(row.desBruto, 16_000_000);
  assert.equal(row.brutoSetahun, 66_000_000);
  // Punya NPWP: tidak ada tambahan 20%.
  assert.equal(row.isNonNpwp, false);
  assert.equal(row.pphSetahunNonNpwp, row.pphSetahun);

  const noWork = buildKertasKerjaTahunanRows({
    ...inputBase,
    employees: [{ ...employee, joinDate: '2027-02-01' }],
    year: 2026,
    periodIncomesByPeriod: {},
  })[0];
  assert.equal(noWork.masaKerjaBulan, 0);
  assert.equal(noWork.brutoSetahun, 0);
  assert.equal(noWork.biayaJabatan, 0);
  assert.equal(noWork.pkp, 0);
  assert.equal(noWork.pphSetahun, 0);
});

test('karyawan nonaktif dengan gaji ditahan: THR mentah tidak dihitung, semua nilai setahun nol', () => {
  const resigned: Employee = {
    ...employee,
    uid: 'uid_resign_01',
    nik: 'OPS-0003',
    name: 'Karyawan Keluar',
    active: false,
  };
  const rows = buildKertasKerjaTahunanRows({
    ...inputBase,
    employees: [resigned],
    userPayrollConfigs: {
      [resigned.uid]: {
        payoutStatus: 'resign_hold',
        resignDate: '2026-03-19',
        workDaysTarget: 0,
      },
    },
    year: 2026,
    periodIncomesByPeriod: {
      '2026-03': [
        {
          id: 'pi_thr_hold',
          uid: resigned.uid,
          periodKey: '2026-03',
          kind: 'THR',
          amount: 4_500_000,
          note: '',
          createdBy: '',
        },
      ],
    },
  });
  const row = rows[0];
  assert.equal(row.status, 'Nonaktif');
  assert.equal(row.masaKerjaBulan, 3);
  // Gaji ditahan: slip kosong, jadi THR/bonus tidak boleh muncul dari data mentah.
  assert.equal(row.totalThr, 0);
  assert.equal(row.totalBonus, 0);
  assert.equal(row.desThr, 0);
  assert.equal(row.totalGajiPokok, 0);
  assert.equal(row.brutoSetahun, 0);
  assert.equal(row.biayaJabatan, 0);
  assert.equal(row.nettoSetahun, 0);
  assert.equal(row.pkp, 0);
  assert.equal(row.pphSetahun, 0);
  assert.equal(row.pphDesember, 0);
});

test('karyawan yang sudah keluar tetap tampil tetapi diurutan paling bawah dan ditandai isFormer', () => {
  const aktifA: Employee = { ...employee, uid: 'uid_aktif_a', name: 'Ani Aktif', nik: 'OPS-0011' };
  const aktifB: Employee = { ...employee, uid: 'uid_aktif_b', name: 'Budi Aktif', nik: 'OPS-0012' };
  // Nama "Ahmad" akan berada di atas kalau diurutkan murni alfabet: membuktikan
  // karyawan keluar dipindah ke akhir, bukan sekadar ikut urutan nama.
  const keluar: Employee = {
    ...employee,
    uid: 'uid_keluar',
    name: 'Ahmad Keluar',
    nik: 'OPS-0013',
    active: false,
  };

  const bulanan = buildKertasKerjaBulananRows({
    ...inputBase,
    employees: [aktifA, keluar, aktifB],
    periodKey: '2026-06',
    periodLabel: 'Juni 2026',
  });
  assert.deepEqual(
    bulanan.map((row) => row.emp.name),
    ['Ani Aktif', 'Budi Aktif', 'Ahmad Keluar']
  );
  assert.deepEqual(
    bulanan.map((row) => row.isFormer),
    [false, false, true]
  );
  // Nomor urut tetap rapat 1..n; karyawan keluar menjadi nomor terakhir.
  assert.deepEqual(bulanan.map((row) => row.no), [1, 2, 3]);
  // Barisnya tetap dihitung, bukan dikosongkan.
  assert.equal(bulanan[2].gajiPokok, 10_000_000);

  const tahunan = buildKertasKerjaTahunanRows({
    ...inputBase,
    employees: [aktifA, keluar, aktifB],
    year: 2026,
    periodIncomesByPeriod: {},
  });
  assert.equal(tahunan[2].emp.name, 'Ahmad Keluar');
  assert.equal(tahunan[2].isFormer, true);
  assert.equal(tahunan[2].status, 'Nonaktif');
});

test('resign date memindahkan karyawan ke bawah hanya untuk periode setelah tanggal keluar', () => {
  const aktif: Employee = { ...employee, uid: 'uid_aktif', name: 'Ani Aktif' };
  const resignFeb: Employee = { ...employee, uid: 'uid_resign', name: 'Budi Resign' };
  const resignPaid: Record<string, UserPayrollConfig> = {
    [resignFeb.uid]: { workDaysTarget: 26, payoutStatus: 'resign_paid', resignDate: '2026-02-10' },
  };
  const resignMasihAktif: Record<string, UserPayrollConfig> = {
    [resignFeb.uid]: { workDaysTarget: 26, payoutStatus: 'active', resignDate: '2026-02-10' },
  };

  const januari = buildKertasKerjaBulananRows({
    ...inputBase,
    employees: [aktif, resignFeb],
    userPayrollConfigs: resignPaid,
    periodKey: '2026-01',
    periodLabel: 'Januari 2026',
  });
  // Statusnya sudah "resign dibayarkan", jadi tetap di bawah walau tanggalnya
  // belum lewat pada Januari.
  assert.equal(januari[1].isFormer, true);

  const maret = buildKertasKerjaBulananRows({
    ...inputBase,
    employees: [aktif, resignFeb],
    userPayrollConfigs: resignMasihAktif,
    periodKey: '2026-03',
    periodLabel: 'Maret 2026',
  });
  assert.equal(maret[0].emp.name, 'Ani Aktif');
  assert.equal(maret[1].isFormer, true);

  const januariTanpaResign = buildKertasKerjaBulananRows({
    ...inputBase,
    employees: [aktif, resignFeb],
    userPayrollConfigs: resignMasihAktif,
    periodKey: '2026-01',
    periodLabel: 'Januari 2026',
  });
  assert.equal(januariTanpaResign[0].emp.name, 'Ani Aktif');
  assert.equal(januariTanpaResign[1].isFormer, false);
});