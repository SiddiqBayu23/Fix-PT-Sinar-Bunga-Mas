import type {
  AttendanceRecord,
  Employee,
  EmployeePeriodIncome,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
  Pph21Method,
  PtkpStatus,
  UserPayrollConfig,
} from '../types/hris';
import { calculatePayslip, mergePayrollSettings } from './hrisLogic';
import {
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
  periodKey: string;
  periodLabel: string;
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
  return [...input.employees]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((emp, index) => {
      const slip = calculatePayslip(
        emp,
        input.periodKey,
        input.periodLabel,
        input.attendance,
        input.overtimes,
        input.payslipComponents,
        settings,
        input.userPayrollConfigs[emp.uid],
        periodIncomes
      );
      const ptkp = slip.pph21Ptkp ?? resolveEmployeePtkp(emp);
      const ter = slip.pph21Ter ?? resolveTerCategory(ptkp);
      const penghasilanLainBulan = slip.periodIncomeTotal ?? 0;
      const brutoBulan = slip.grossPay;
      return {
        no: index + 1,
        emp,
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
        tunjanganBulan: slip.positionAllowance + slip.mealTransportAllowance,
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
