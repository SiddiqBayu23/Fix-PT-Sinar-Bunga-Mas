import type {
  AttendanceRecord,
  Employee,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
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
  attendanceDays: number;
  workDaysTarget: number;
  gajiPokokBulan: number;
  tunjanganBulan: number;
  brutoBulan: number;
  brutoSetahun: number;
  pphBulan: number;
  pphSetahun: number;
  bpjsKesBulan: number;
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
  periodKey: string;
  periodLabel: string;
}

export interface KertasKerjaPph21Totals {
  karyawan: number;
  gajiPokokBulan: number;
  tunjanganBulan: number;
  brutoBulan: number;
  brutoSetahun: number;
  pphBulan: number;
  pphSetahun: number;
  bpjsKesBulan: number;
  bpjsTkBulan: number;
  potonganLainBulan: number;
  diterimaBulan: number;
}

/** Baris kertas kerja, urut nama karyawan, satu baris per karyawan aplikasi. */
export function buildKertasKerjaPph21Rows(input: KertasKerjaPph21Input): KertasKerjaPph21Row[] {
  const settings = mergePayrollSettings(input.payrollSettings);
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
        input.userPayrollConfigs[emp.uid]
      );
      const ptkp = slip.pph21Ptkp ?? resolveEmployeePtkp(emp);
      const ter = slip.pph21Ter ?? resolveTerCategory(ptkp);
      return {
        no: index + 1,
        emp,
        periodKey: input.periodKey,
        periodLabel: input.periodLabel,
        periodRangeLabel: slip.periodRangeLabel ?? input.periodLabel,
        ptkp,
        ter,
        rate: findTerRate(ter, slip.grossPay),
        attendanceDays: slip.attendanceDays,
        workDaysTarget: slip.workDaysTarget,
        gajiPokokBulan: slip.baseSalary,
        tunjanganBulan: slip.positionAllowance + slip.mealTransportAllowance,
        brutoBulan: slip.grossPay,
        brutoSetahun: slip.grossPay * 12,
        pphBulan: slip.pph21,
        pphSetahun: slip.pph21 * 12,
        bpjsKesBulan: slip.bpjsKesehatan,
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
      brutoBulan: acc.brutoBulan + row.brutoBulan,
      brutoSetahun: acc.brutoSetahun + row.brutoSetahun,
      pphBulan: acc.pphBulan + row.pphBulan,
      pphSetahun: acc.pphSetahun + row.pphSetahun,
      bpjsKesBulan: acc.bpjsKesBulan + row.bpjsKesBulan,
      bpjsTkBulan: acc.bpjsTkBulan + row.bpjsTkBulan,
      potonganLainBulan: acc.potonganLainBulan + row.potonganLainBulan,
      diterimaBulan: acc.diterimaBulan + row.diterimaBulan,
    }),
    {
      karyawan: 0,
      gajiPokokBulan: 0,
      tunjanganBulan: 0,
      brutoBulan: 0,
      brutoSetahun: 0,
      pphBulan: 0,
      pphSetahun: 0,
      bpjsKesBulan: 0,
      bpjsTkBulan: 0,
      potonganLainBulan: 0,
      diterimaBulan: 0,
    }
  );
}
