import type {
  AttendanceRecord,
  Employee,
  EmployeePeriodIncome,
  EmployeePayoutStatus,
  LeaveRequest,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
  Pph21Method,
  PtkpStatus,
  UserPayrollConfig,
} from '../types/hris';
import { INDONESIAN_MONTHS, calculatePayslip, employmentMonthsInYear, mergePayrollSettings } from './hrisLogic';
import {
  computeAnnualPph21,
  findTerRate,
  resolveEmployeePtkp,
  resolveTerCategory,
  type TerCategory,
} from './pph21';

/**
 * Perhitungan baris "Kertas Kerja PPh 21" dari data aplikasi.
 *
 * Dipakai halaman HRD dan ekspor Excel supaya angka di layar dan di berkas
 * selalu identik. Setiap baris memakai `calculatePayslip` — fungsi yang sama
 * dengan Slip Gaji — sehingga PPh 21 di sini sama dengan potongan pada slip
 * periode tersebut.
 */
export interface KertasKerjaPph21Row {
  no: number;
  emp: Employee;
  /** true = karyawan sudah keluar; baris tampil paling bawah dengan latar merah muda. */
  isFormer: boolean;
  periodKey: string;
  periodLabel: string;
  periodRangeLabel: string;
  ptkp: PtkpStatus;
  ter: TerCategory;
  rate: number;
  /** Metode pemotongan bulan ini: TER bulanan (pegawai tetap) atau Pasal 17. */
  metode: Pph21Method;
  /** Identitas bukti potong: NPWP bila ada, kalau tidak NIK KTP 16 digit. */
  identitasPajak: string;
  attendanceDays: number;
  workDaysTarget: number;
  gajiPokokBulan: number;
  tunjanganBulan: number;
  /** Penghasilan periodik (THR/bonus/insentif) periode ini. */
  penghasilanLainBulan: number;
  brutoBulan: number;
  /** Dasar PPh 21 bulan ini = bruto bulan + premi pemberi kerja. */
  brutoPajakBulan: number;
  /** Premi JKK/JKM/Kes dibayar perusahaan yang menambah penghasilan bruto pajak. */
  premiPemberiKerjaBulan: number;
  brutoSetahun: number;
  pphBulan: number;
  pphSetahun: number;
  bpjsKesBulan: number;
  /** Iuran JHT porsi karyawan bulan ini. */
  jhtBulan: number;
  /** Iuran JP porsi karyawan bulan ini. */
  jpBulan: number;
  bpjsTkBulan: number;
  potonganLainBulan: number;
  diterimaBulan: number;
}

export interface KertasKerjaPph21Input {
  employees: Employee[];
  attendance: AttendanceRecord[];
  overtimes: OvertimeRequest[];
  payslipComponents: PayslipComponent[];
  payrollSettings: PayrollSettings;
  userPayrollConfigs: Record<string, UserPayrollConfig>;
  /** Penghasilan periodik (THR/bonus/insentif) pada periode ini. */
  periodIncomes?: EmployeePeriodIncome[];
  /** Izin/cuti karyawan — cuti berbayar menambah hari dibayar pada slip. */
  leaves?: LeaveRequest[];
  periodKey: string;
  periodLabel: string;
}

/** Kode jenis kelamin pada rekap: L = laki-laki, P = perempuan. */
function resolveGenderCode(emp: Employee): 'L' | 'P' | '—' {
  if (emp.gender === 'Laki-laki') return 'L';
  if (emp.gender === 'Perempuan') return 'P';
  return '—';
}

/**
 * Karyawan yang "sudah keluar": dinonaktifkan di Data Karyawan, status pencairan
 * resign/batal join, atau tanggal resign-nya sudah lewat sebelum akhir periode.
 *
 * Baris mereka TETAP masuk Kertas Kerja PPh 21 — bukti potong tahun berjalan masih
 * harus dilaporkan — tetapi ditaruh paling bawah dengan latar merah muda supaya
 * tidak tercampur dengan karyawan aktif.
 */
export function isFormerEmployee(
  emp: Employee,
  cfg: UserPayrollConfig | undefined,
  cutoffPeriodKey: string
): boolean {
  if (!emp.active) return true;
  const payoutStatus = cfg?.payoutStatus;
  if (
    payoutStatus === 'resign_paid' ||
    payoutStatus === 'resign_hold' ||
    payoutStatus === 'batal_join'
  ) {
    return true;
  }
  const resignMonth = cfg?.resignDate?.slice(0, 7) ?? '';
  return Boolean(resignMonth && resignMonth <= cutoffPeriodKey);
}

/**
 * Urutan baris kertas kerja: karyawan aktif dulu (urut nama), lalu karyawan yang
 * sudah keluar (urut nama) di paling bawah. Nomor urut dihitung setelah pengurutan,
 * jadi karyawan keluar selalu menjadi nomor terakhir.
 */
function orderEmployeesForKertasKerja(
  source: { employees: Employee[]; userPayrollConfigs: Record<string, UserPayrollConfig> },
  cutoffPeriodKey: string
): Array<{ emp: Employee; cfg: UserPayrollConfig | undefined; isFormer: boolean }> {
  return source.employees
    .map((emp) => {
      const cfg = source.userPayrollConfigs[emp.uid];
      return { emp, cfg, isFormer: isFormerEmployee(emp, cfg, cutoffPeriodKey) };
    })
    .sort((a, b) => {
      if (a.isFormer !== b.isFormer) return a.isFormer ? 1 : -1;
      return a.emp.name.localeCompare(b.emp.name);
    });
}

/** Baris rekap bulanan: gaji + tunjangan + premi + PPh 21 satu periode. */
export interface KertasKerjaBulananRow {
  no: number;
  emp: Employee;
  /** true = karyawan sudah keluar; baris tampil paling bawah dengan latar merah muda. */
  isFormer: boolean;
  jabatan: string;
  gender: 'L' | 'P' | '—';
  ptkp: PtkpStatus;
  ter: TerCategory;
  metode: Pph21Method;
  /** Tarif TER efektif bulan ini (0 untuk pegawai tidak tetap/Pasal 17). */
  rate: number;
  /** Gaji pokok yang dibayarkan bulan ini (mengikuti kehadiran). */
  gajiPokok: number;
  tunjangan: number;
  /** Premi pemberi kerja JKK + JKM + Kesehatan. */
  premiJkkJkmKes: number;
  /** Bruto kena pajak bulan ini (gaji + tunjangan + lembur/THR + premi). */
  bruto: number;
  pph21: number;
  /** Iuran karyawan JHT + JP bulan ini. */
  pengurangJhtJp: number;
}

export interface KertasKerjaBulananTotals {
  karyawan: number;
  gajiPokok: number;
  tunjangan: number;
  premiJkkJkmKes: number;
  bruto: number;
  pph21: number;
  pengurangJhtJp: number;
}

/** Rekap bulanan seluruh karyawan untuk satu periode payroll. */
export function buildKertasKerjaBulananRows(
  input: KertasKerjaPph21Input
): KertasKerjaBulananRow[] {
  const settings = mergePayrollSettings(input.payrollSettings);
  const periodIncomes = input.periodIncomes ?? [];
  const ordered = orderEmployeesForKertasKerja(input, input.periodKey);
  return ordered.map(({ emp, cfg, isFormer }, index) => {
      const slip = calculatePayslip(
        emp,
        input.periodKey,
        input.periodLabel,
        input.attendance,
        input.overtimes,
        input.payslipComponents,
        settings,
        cfg,
        periodIncomes,
        input.leaves ?? []
      );
      const ptkp = slip.pph21Ptkp ?? resolveEmployeePtkp(emp);
      const ter = slip.pph21Ter ?? resolveTerCategory(ptkp);
      return {
        no: index + 1,
        emp,
        isFormer,
        jabatan: emp.position,
        gender: resolveGenderCode(emp),
        ptkp,
        ter,
        metode: slip.pph21Method ?? 'ter',
        rate:
          slip.pph21Method === 'pasal17'
            ? 0
            : findTerRate(ter, slip.pph21TaxableGross ?? slip.grossPay),
        gajiPokok: slip.earnedBasePay,
        tunjangan: slip.allowanceTotal,
        premiJkkJkmKes:
          (slip.employerBpjsJkk ?? 0) + (slip.employerBpjsJkm ?? 0) + (slip.employerBpjsKes ?? 0),
        bruto: slip.pph21TaxableGross ?? slip.grossPay,
        pph21: slip.pph21,
        pengurangJhtJp: (slip.bpjsJht ?? 0) + (slip.bpjsJp ?? 0),
      };
    });
}

export function summarizeKertasKerjaBulanan(
  rows: KertasKerjaBulananRow[]
): KertasKerjaBulananTotals {
  return rows.reduce<KertasKerjaBulananTotals>(
    (acc, row) => ({
      karyawan: acc.karyawan + 1,
      gajiPokok: acc.gajiPokok + row.gajiPokok,
      tunjangan: acc.tunjangan + row.tunjangan,
      premiJkkJkmKes: acc.premiJkkJkmKes + row.premiJkkJkmKes,
      bruto: acc.bruto + row.bruto,
      pph21: acc.pph21 + row.pph21,
      pengurangJhtJp: acc.pengurangJhtJp + row.pengurangJhtJp,
    }),
    { karyawan: 0, gajiPokok: 0, tunjangan: 0, premiJkkJkmKes: 0, bruto: 0, pph21: 0, pengurangJhtJp: 0 }
  );
}

/** Input rekap setahun: semua data aplikasi + penghasilan periodik 12 bulan. */
export interface KertasKerjaTahunanInput {
  employees: Employee[];
  attendance: AttendanceRecord[];
  overtimes: OvertimeRequest[];
  payslipComponents: PayslipComponent[];
  payrollSettings: PayrollSettings;
  userPayrollConfigs: Record<string, UserPayrollConfig>;
  year: number;
  /** Penghasilan periodik (THR/bonus/insentif) per periode YYYY-MM. */
  periodIncomesByPeriod: Record<string, EmployeePeriodIncome[]>;
  /** Izin/cuti karyawan — cuti berbayar menambah hari dibayar pada slip. */
  leaves?: LeaveRequest[];
}

export interface KertasKerjaTahunanRow {
  no: number;
  emp: Employee;
  jabatan: string;
  gender: 'L' | 'P' | '—';
  status: 'Aktif' | 'Nonaktif';
  /** true = karyawan sudah keluar; baris tampil paling bawah dengan latar merah muda. */
  isFormer: boolean;
  /** Status pembayaran payroll; `resign_hold`/`batal_join` berarti slip sengaja dikosongkan. */
  payoutStatus: EmployeePayoutStatus;
  ptkp: PtkpStatus;
  ter: TerCategory;
  /** Jumlah bulan masa kerja dalam tahun ini (dasar batas biaya jabatan). */
  masaKerjaBulan: number;
  /** Nilai slip Desember (kolom "DESEMBER" pada 1721-A1). */
  desGajiPokok: number;
  desTunjangan: number;
  desPremi: number;
  desBruto: number;
  desThr: number;
  desBonus: number;
  totalGajiPokok: number;
  totalTunjangan: number;
  totalPremi: number;
  /** Natura/kenikmatan belum punya sumber data di aplikasi (selalu Rp 0). */
  totalNatura: number;
  totalThr: number;
  totalBonus: number;
  brutoSetahun: number;
  biayaJabatan: number;
  totalIuranJhtJp: number;
  nettoSetahun: number;
  ptkpSetahun: number;
  pkp: number;
  pphSetahun: number;
  /** PPh 21 setahun dengan tambahan 20% bila karyawan belum punya NPWP. */
  pphSetahunNonNpwp: number;
  isNonNpwp: boolean;
  pphJanNov: number;
  pphDesember: number;
}

export interface KertasKerjaTahunanTotals {
  karyawan: number;
  desGajiPokok: number;
  desTunjangan: number;
  desPremi: number;
  desBruto: number;
  desThr: number;
  desBonus: number;
  totalGajiPokok: number;
  totalTunjangan: number;
  totalPremi: number;
  totalNatura: number;
  totalThr: number;
  totalBonus: number;
  brutoSetahun: number;
  biayaJabatan: number;
  totalIuranJhtJp: number;
  nettoSetahun: number;
  ptkpSetahun: number;
  pkp: number;
  pphSetahun: number;
  pphSetahunNonNpwp: number;
  pphJanNov: number;
  pphDesember: number;
}


function periodKeyOf(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Rentang bulan kerja karyawan dalam satu tahun (1..12). */
function resolveEmploymentMonths(
  emp: Employee,
  year: number,
  userConfig?: UserPayrollConfig
): { start: number; end: number; months: number } {
  const yearStart = `${year}-01`;
  const yearEnd = `${year}-12`;
  const joinMonth = emp.joinDate?.slice(0, 7) ?? '';
  const resignMonth = userConfig?.resignDate?.slice(0, 7) ?? '';
  if (joinMonth && joinMonth > yearEnd) return { start: 1, end: 0, months: 0 };
  if (resignMonth && resignMonth < yearStart) return { start: 1, end: 0, months: 0 };
  const start = joinMonth.startsWith(String(year)) ? Number(joinMonth.slice(5, 7)) || 1 : 1;
  const end = resignMonth.startsWith(String(year)) ? Number(resignMonth.slice(5, 7)) || 12 : 12;
  const from = Math.min(12, Math.max(1, start));
  const to = Math.min(12, Math.max(0, end));
  return { start: from, end: to, months: to >= from ? to - from + 1 : 0 };
}

/**
 * Rekap setahun penuh per karyawan: total gaji/tunjangan/premi/THR-bonus,
 * biaya jabatan, iuran JHT/JP, PTKP, PKP, PPh 21 setahun (Pasal 17), serta
 * PPh 21 Jan–Nov dan Desember (selisih setahun).
 */
export function buildKertasKerjaTahunanRows(
  input: KertasKerjaTahunanInput
): KertasKerjaTahunanRow[] {
  const settings = mergePayrollSettings(input.payrollSettings);
  const year = input.year;
  const ordered = orderEmployeesForKertasKerja(input, `${year}-12`);
  return ordered.map(({ emp, cfg, isFormer }, index) => {
      const { start, end, months } = resolveEmploymentMonths(emp, year, cfg);
      const payoutStatus = cfg?.payoutStatus ?? 'active';
      const ptkp = resolveEmployeePtkp(emp);
      const ter = resolveTerCategory(ptkp);

      let desGajiPokok = 0;
      let desTunjangan = 0;
      let desPremi = 0;
      let desBruto = 0;
      let desThr = 0;
      let desBonus = 0;
      let totalGajiPokok = 0;
      let totalTunjangan = 0;
      let totalPremi = 0;
      let totalThr = 0;
      let totalBonus = 0;
      let brutoSetahun = 0;
      let totalIuranJhtJp = 0;
      let pphJanNov = 0;

      for (let month = 1; month <= 12; month += 1) {
        const key = periodKeyOf(year, month);
        const label = `${INDONESIAN_MONTHS[month - 1]} ${year}`;
        const incomes = input.periodIncomesByPeriod[key] ?? [];
        const slip = calculatePayslip(
          emp,
          key,
          label,
          input.attendance,
          input.overtimes,
          input.payslipComponents,
          settings,
          cfg,
          incomes,
          input.leaves ?? []
        );
        // THR/bonus dibaca dari baris slip sendiri, bukan dari data mentah: baris slip
        // sudah kosong saat status gaji ditahan/dibatalkan (mis. karyawan nonaktif
        // dengan gaji ditahan), sehingga totalnya tidak bisa melebihi bruto.
        let thr = 0;
        let bonus = 0;
        for (const line of slip.earnings) {
          if (!line.code.startsWith('PERIOD_')) continue;
          if (line.code === 'PERIOD_THR') thr += line.amount;
          else bonus += line.amount;
        }
        const premi =
          (slip.employerBpjsJkk ?? 0) +
          (slip.employerBpjsJkm ?? 0) +
          (slip.employerBpjsKes ?? 0);
        const bruto = slip.pph21TaxableGross ?? slip.grossPay;

        // Kolom Desember hanya diisi bila karyawan masih bekerja pada Desember tahun itu.
        if (month === 12 && month >= start && month <= end) {
          desGajiPokok = slip.earnedBasePay;
          desTunjangan = slip.allowanceTotal;
          desPremi = premi;
          desBruto = bruto;
          desThr = thr;
          desBonus = bonus;
        }
        if (month < start || month > end) continue;

        totalGajiPokok += slip.earnedBasePay;
        totalTunjangan += slip.allowanceTotal;
        totalPremi += premi;
        totalThr += thr;
        totalBonus += bonus;
        brutoSetahun += bruto;
        totalIuranJhtJp += (slip.bpjsJht ?? 0) + (slip.bpjsJp ?? 0);
        if (month <= 11) pphJanNov += slip.pph21;
      }

      const annual = computeAnnualPph21({
        brutoSetahun,
        iuranJhtJpSetahun: totalIuranJhtJp,
        months,
        ptkp,
        hasNpwp: Boolean(emp.npwpNumber?.trim()),
      });
      const biayaJabatan = annual.biayaJabatan;
      const nettoSetahun = annual.nettoSetahun;
      const ptkpSetahun = annual.ptkpSetahun;
      const pkp = annual.pkp;
      const pphSetahun = annual.pphSetahun;
      const isNonNpwp = annual.isNonNpwp;
      const pphSetahunNonNpwp = annual.pphTerutang;
      // Selisih setahun dikurangi pemotongan Jan–Nov. Negatif berarti lebih potong
      // (dikembalikan ke karyawan), sehingga total Desember + Jan–Nov = PPh setahun.
      const pphDesember = pphSetahunNonNpwp - pphJanNov;

      return {
        no: index + 1,
        emp,
        isFormer,
        jabatan: emp.position,
        gender: resolveGenderCode(emp),
        status: emp.active ? 'Aktif' : 'Nonaktif',
        payoutStatus,
        ptkp,
        ter,
        masaKerjaBulan: months,
        desGajiPokok,
        desTunjangan,
        desPremi,
        desBruto,
        desThr,
        desBonus,
        totalGajiPokok,
        totalTunjangan,
        totalPremi,
        totalNatura: 0,
        totalThr,
        totalBonus,
        brutoSetahun,
        biayaJabatan,
        totalIuranJhtJp,
        nettoSetahun,
        ptkpSetahun,
        pkp,
        pphSetahun,
        pphSetahunNonNpwp,
        isNonNpwp,
        pphJanNov,
        pphDesember,
      };
    });
}

export function summarizeKertasKerjaTahunan(
  rows: KertasKerjaTahunanRow[]
): KertasKerjaTahunanTotals {
  const money: Array<Exclude<keyof KertasKerjaTahunanTotals, 'karyawan'>> = [
    'desGajiPokok',
    'desTunjangan',
    'desPremi',
    'desBruto',
    'desThr',
    'desBonus',
    'totalGajiPokok',
    'totalTunjangan',
    'totalPremi',
    'totalNatura',
    'totalThr',
    'totalBonus',
    'brutoSetahun',
    'biayaJabatan',
    'totalIuranJhtJp',
    'nettoSetahun',
    'ptkpSetahun',
    'pkp',
    'pphSetahun',
    'pphSetahunNonNpwp',
    'pphJanNov',
    'pphDesember',
  ];
  const totals = { karyawan: rows.length } as KertasKerjaTahunanTotals;
  money.forEach((key) => {
    totals[key] = rows.reduce((sum, row) => sum + row[key], 0);
  });
  return totals;
}

export interface KertasKerjaPph21Totals {
  karyawan: number;
  gajiPokokBulan: number;
  tunjanganBulan: number;
  penghasilanLainBulan: number;
  brutoBulan: number;
  premiPemberiKerjaBulan: number;
  brutoPajakBulan: number;
  brutoSetahun: number;
  pphBulan: number;
  pphSetahun: number;
  bpjsKesBulan: number;
  jhtBulan: number;
  jpBulan: number;
  bpjsTkBulan: number;
  potonganLainBulan: number;
  diterimaBulan: number;
}

/** Baris kertas kerja, urut nama karyawan, satu baris per karyawan aplikasi. */
export function buildKertasKerjaPph21Rows(input: KertasKerjaPph21Input): KertasKerjaPph21Row[] {
  const settings = mergePayrollSettings(input.payrollSettings);
  const periodIncomes = input.periodIncomes ?? [];
  const ordered = orderEmployeesForKertasKerja(input, input.periodKey);
  return ordered.map(({ emp, cfg, isFormer }, index) => {
      const slip = calculatePayslip(
        emp,
        input.periodKey,
        input.periodLabel,
        input.attendance,
        input.overtimes,
        input.payslipComponents,
        settings,
        cfg,
        periodIncomes,
        input.leaves ?? []
      );
      const ptkp = slip.pph21Ptkp ?? resolveEmployeePtkp(emp);
      const ter = slip.pph21Ter ?? resolveTerCategory(ptkp);
      const penghasilanLainBulan = slip.periodIncomeTotal ?? 0;
      const brutoBulan = slip.grossPay;
      return {
        no: index + 1,
        emp,
        isFormer,
        periodKey: input.periodKey,
        periodLabel: input.periodLabel,
        periodRangeLabel: slip.periodRangeLabel ?? input.periodLabel,
        ptkp,
        ter,
        rate: slip.pph21Method === 'pasal17' ? 0 : findTerRate(ter, slip.pph21TaxableGross ?? brutoBulan),
        metode: slip.pph21Method ?? 'ter',
        identitasPajak: emp.npwpNumber?.trim() || emp.ktpNumber?.trim() || '',
        attendanceDays: slip.attendanceDays,
        workDaysTarget: slip.workDaysTarget,
        gajiPokokBulan: slip.baseSalary,
        tunjanganBulan: slip.allowanceTotal,
        penghasilanLainBulan,
        brutoBulan,
        brutoPajakBulan: slip.pph21TaxableGross ?? brutoBulan,
        premiPemberiKerjaBulan: slip.employerPremiums ?? 0,
        // Proyeksi setahun: penghasilan rutin x 12 + penghasilan periodik (THR/bonus) sekali.
        brutoSetahun: (brutoBulan - penghasilanLainBulan) * 12 + penghasilanLainBulan,
        pphBulan: slip.pph21,
        pphSetahun: slip.pph21 * 12,
        bpjsKesBulan: slip.bpjsKesehatan,
        jhtBulan: slip.bpjsJht ?? 0,
        jpBulan: slip.bpjsJp ?? 0,
        bpjsTkBulan: slip.bpjsKetenagakerjaan,
        potonganLainBulan: Math.max(
          0,
          slip.totalDeductions - slip.pph21 - slip.bpjsKesehatan - slip.bpjsKetenagakerjaan
        ),
        diterimaBulan: slip.netPay,
      };
    });
}

/** Jumlah kolom uang pada baris kertas kerja. */
export function summarizeKertasKerjaPph21(rows: KertasKerjaPph21Row[]): KertasKerjaPph21Totals {
  return rows.reduce<KertasKerjaPph21Totals>(
    (acc, row) => ({
      karyawan: acc.karyawan + 1,
      gajiPokokBulan: acc.gajiPokokBulan + row.gajiPokokBulan,
      tunjanganBulan: acc.tunjanganBulan + row.tunjanganBulan,
      penghasilanLainBulan: acc.penghasilanLainBulan + row.penghasilanLainBulan,
      brutoBulan: acc.brutoBulan + row.brutoBulan,
      premiPemberiKerjaBulan: acc.premiPemberiKerjaBulan + row.premiPemberiKerjaBulan,
      brutoPajakBulan: acc.brutoPajakBulan + row.brutoPajakBulan,
      brutoSetahun: acc.brutoSetahun + row.brutoSetahun,
      pphBulan: acc.pphBulan + row.pphBulan,
      pphSetahun: acc.pphSetahun + row.pphSetahun,
      bpjsKesBulan: acc.bpjsKesBulan + row.bpjsKesBulan,
      jhtBulan: acc.jhtBulan + row.jhtBulan,
      jpBulan: acc.jpBulan + row.jpBulan,
      bpjsTkBulan: acc.bpjsTkBulan + row.bpjsTkBulan,
      potonganLainBulan: acc.potonganLainBulan + row.potonganLainBulan,
      diterimaBulan: acc.diterimaBulan + row.diterimaBulan,
    }),
    {
      karyawan: 0,
      gajiPokokBulan: 0,
      tunjanganBulan: 0,
      penghasilanLainBulan: 0,
      brutoBulan: 0,
      premiPemberiKerjaBulan: 0,
      brutoPajakBulan: 0,
      brutoSetahun: 0,
      pphBulan: 0,
      pphSetahun: 0,
      bpjsKesBulan: 0,
      jhtBulan: 0,
      jpBulan: 0,
      bpjsTkBulan: 0,
      potonganLainBulan: 0,
      diterimaBulan: 0,
    }
  );
}
