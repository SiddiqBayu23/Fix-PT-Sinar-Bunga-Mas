/**
 * Perhitungan PPh 21 metode Tarif Efektif Rata-rata (TER) bulanan sesuai
 * PP 58/2023 jo. PMK 168/2023, dipakai oleh halaman "Kertas Kerja PPh 21".
 *
 * Modul ini murni: hanya konstanta tarif + fungsi murni, tanpa data karyawan
 * dan tanpa state aplikasi.
 */
import type { Employee, MaritalStatus, Pph21Method, PtkpStatus } from '../types/hris';

/** Kategori Tarif Efektif Rata-rata bulanan. */
export type TerCategory = 'TER A' | 'TER B' | 'TER C';

/** Satu lapisan bruto bulanan; `upTo: Infinity` menandai lapisan terakhir. */
export interface TerBracket {
  /** Batas atas penghasilan bruto bulanan (Rp), inklusif. */
  upTo: number;
  /** Tarif efektif lapisan (fraksi, mis. 0.025 = 2,5%). */
  rate: number;
}

/** PTKP setahun per status (PMK 168/2023). */
export const PTKP_ANNUAL: Record<PtkpStatus, number> = {
  'TK/0': 54_000_000,
  'TK/1': 58_500_000,
  'TK/2': 63_000_000,
  'TK/3': 67_500_000,
  'K/0': 58_500_000,
  'K/1': 63_000_000,
  'K/2': 67_500_000,
  'K/3': 72_000_000,
};

/** Status PTKP ke kategori TER (TER A: TK/0, TK/1, K/0; TER B: TK/2, TK/3, K/1, K/2; TER C: K/3). */
const TER_CATEGORY_BY_PTKP: Record<PtkpStatus, TerCategory> = {
  'TK/0': 'TER A',
  'TK/1': 'TER A',
  'K/0': 'TER A',
  'TK/2': 'TER B',
  'TK/3': 'TER B',
  'K/1': 'TER B',
  'K/2': 'TER B',
  'K/3': 'TER C',
};

/** Lapisan bruto bulanan TER A (PTKP TK/0, TK/1, K/0). */
const TER_A: TerBracket[] = [
  { upTo: 5_400_000, rate: 0 },
  { upTo: 5_650_000, rate: 0.0025 },
  { upTo: 5_950_000, rate: 0.005 },
  { upTo: 6_300_000, rate: 0.0075 },
  { upTo: 6_750_000, rate: 0.01 },
  { upTo: 7_500_000, rate: 0.0125 },
  { upTo: 8_550_000, rate: 0.015 },
  { upTo: 9_650_000, rate: 0.0175 },
  { upTo: 10_050_000, rate: 0.02 },
  { upTo: 10_350_000, rate: 0.0225 },
  { upTo: 10_700_000, rate: 0.025 },
  { upTo: 11_050_000, rate: 0.03 },
  { upTo: 11_600_000, rate: 0.035 },
  { upTo: 12_500_000, rate: 0.04 },
  { upTo: 13_750_000, rate: 0.05 },
  { upTo: 15_100_000, rate: 0.06 },
  { upTo: 16_950_000, rate: 0.07 },
  { upTo: 19_750_000, rate: 0.08 },
  { upTo: 24_150_000, rate: 0.09 },
  { upTo: 26_450_000, rate: 0.1 },
  { upTo: 28_000_000, rate: 0.11 },
  { upTo: 30_050_000, rate: 0.12 },
  { upTo: 32_400_000, rate: 0.13 },
  { upTo: 35_400_000, rate: 0.14 },
  { upTo: 39_100_000, rate: 0.15 },
  { upTo: 43_850_000, rate: 0.16 },
  { upTo: 47_800_000, rate: 0.17 },
  { upTo: 51_400_000, rate: 0.18 },
  { upTo: 56_300_000, rate: 0.19 },
  { upTo: 62_200_000, rate: 0.2 },
  { upTo: 68_600_000, rate: 0.21 },
  { upTo: 77_500_000, rate: 0.22 },
  { upTo: 89_000_000, rate: 0.23 },
  { upTo: 103_000_000, rate: 0.24 },
  { upTo: 125_000_000, rate: 0.25 },
  { upTo: 157_000_000, rate: 0.26 },
  { upTo: 206_000_000, rate: 0.27 },
  { upTo: 337_000_000, rate: 0.28 },
  { upTo: 454_000_000, rate: 0.29 },
  { upTo: 550_000_000, rate: 0.3 },
  { upTo: 695_000_000, rate: 0.31 },
  { upTo: 910_000_000, rate: 0.32 },
  { upTo: 1_400_000_000, rate: 0.33 },
  { upTo: Infinity, rate: 0.34 },
];

/** Lapisan bruto bulanan TER B (PTKP TK/2, TK/3, K/1, K/2). */
const TER_B: TerBracket[] = [
  { upTo: 6_200_000, rate: 0 },
  { upTo: 6_500_000, rate: 0.0025 },
  { upTo: 6_850_000, rate: 0.005 },
  { upTo: 7_300_000, rate: 0.0075 },
  { upTo: 9_200_000, rate: 0.01 },
  { upTo: 10_750_000, rate: 0.015 },
  { upTo: 11_250_000, rate: 0.02 },
  { upTo: 11_600_000, rate: 0.025 },
  { upTo: 12_600_000, rate: 0.03 },
  { upTo: 13_600_000, rate: 0.04 },
  { upTo: 14_950_000, rate: 0.05 },
  { upTo: 16_400_000, rate: 0.06 },
  { upTo: 18_450_000, rate: 0.07 },
  { upTo: 21_850_000, rate: 0.08 },
  { upTo: 26_000_000, rate: 0.09 },
  { upTo: 27_700_000, rate: 0.1 },
  { upTo: 29_350_000, rate: 0.11 },
  { upTo: 31_450_000, rate: 0.12 },
  { upTo: 33_950_000, rate: 0.13 },
  { upTo: 37_100_000, rate: 0.14 },
  { upTo: 41_100_000, rate: 0.15 },
  { upTo: 45_800_000, rate: 0.16 },
  { upTo: 49_500_000, rate: 0.17 },
  { upTo: 53_800_000, rate: 0.18 },
  { upTo: 58_500_000, rate: 0.19 },
  { upTo: 64_000_000, rate: 0.2 },
  { upTo: 71_000_000, rate: 0.21 },
  { upTo: 80_000_000, rate: 0.22 },
  { upTo: 93_000_000, rate: 0.23 },
  { upTo: 109_000_000, rate: 0.24 },
  { upTo: 129_000_000, rate: 0.25 },
  { upTo: 163_000_000, rate: 0.26 },
  { upTo: 211_000_000, rate: 0.27 },
  { upTo: 374_000_000, rate: 0.28 },
  { upTo: 459_000_000, rate: 0.29 },
  { upTo: 555_000_000, rate: 0.3 },
  { upTo: 704_000_000, rate: 0.31 },
  { upTo: 957_000_000, rate: 0.32 },
  { upTo: 1_405_000_000, rate: 0.33 },
  { upTo: Infinity, rate: 0.34 },
];

/** Lapisan bruto bulanan TER C (PTKP K/3). */
const TER_C: TerBracket[] = [
  { upTo: 6_600_000, rate: 0 },
  { upTo: 6_950_000, rate: 0.0025 },
  { upTo: 7_350_000, rate: 0.005 },
  { upTo: 7_800_000, rate: 0.0075 },
  { upTo: 8_850_000, rate: 0.01 },
  { upTo: 9_800_000, rate: 0.0125 },
  { upTo: 10_950_000, rate: 0.015 },
  { upTo: 11_200_000, rate: 0.0175 },
  { upTo: 12_050_000, rate: 0.02 },
  { upTo: 12_950_000, rate: 0.03 },
  { upTo: 14_150_000, rate: 0.04 },
  { upTo: 15_550_000, rate: 0.05 },
  { upTo: 17_050_000, rate: 0.06 },
  { upTo: 19_500_000, rate: 0.07 },
  { upTo: 22_700_000, rate: 0.08 },
  { upTo: 26_600_000, rate: 0.09 },
  { upTo: 28_100_000, rate: 0.1 },
  { upTo: 30_100_000, rate: 0.11 },
  { upTo: 32_600_000, rate: 0.12 },
  { upTo: 35_400_000, rate: 0.13 },
  { upTo: 38_900_000, rate: 0.14 },
  { upTo: 43_000_000, rate: 0.15 },
  { upTo: 47_400_000, rate: 0.16 },
  { upTo: 51_200_000, rate: 0.17 },
  { upTo: 55_800_000, rate: 0.18 },
  { upTo: 60_400_000, rate: 0.19 },
  { upTo: 66_700_000, rate: 0.2 },
  { upTo: 74_500_000, rate: 0.21 },
  { upTo: 83_200_000, rate: 0.22 },
  { upTo: 95_600_000, rate: 0.23 },
  { upTo: 110_000_000, rate: 0.24 },
  { upTo: 134_000_000, rate: 0.25 },
  { upTo: 169_000_000, rate: 0.26 },
  { upTo: 221_000_000, rate: 0.27 },
  { upTo: 390_000_000, rate: 0.28 },
  { upTo: 463_000_000, rate: 0.29 },
  { upTo: 561_000_000, rate: 0.3 },
  { upTo: 709_000_000, rate: 0.31 },
  { upTo: 965_000_000, rate: 0.32 },
  { upTo: 1_419_000_000, rate: 0.33 },
  { upTo: Infinity, rate: 0.34 },
];

/** Tabel lapisan TER per kategori untuk dipakai halaman & ditampilkan sebagai acuan. */
export const TER_BRACKETS: Record<TerCategory, TerBracket[]> = {
  'TER A': TER_A,
  'TER B': TER_B,
  'TER C': TER_C,
};

/** Kategori TER (A/B/C) dari status PTKP. */
export function resolveTerCategory(ptkp: PtkpStatus): TerCategory {
  return TER_CATEGORY_BY_PTKP[ptkp];
}

/** Tarif efektif (fraksi) untuk bruto bulanan pada kategori TER tertentu. */
export function findTerRate(category: TerCategory, monthlyGross: number): number {
  const brackets = TER_BRACKETS[category];
  for (const bracket of brackets) {
    if (monthlyGross <= bracket.upTo) return bracket.rate;
  }
  return brackets[brackets.length - 1].rate;
}

/** PPh 21 bulanan metode TER = penghasilan bruto bulanan x tarif efektif. */
export function computeMonthlyPph21(
  ptkp: PtkpStatus,
  monthlyGross: number
): { category: TerCategory; rate: number; amount: number } {
  const category = resolveTerCategory(ptkp);
  const rate = findTerRate(category, monthlyGross);
  return { category, rate, amount: monthlyGross * rate };
}

/**
 * PTKP dari status kawin + jumlah tanggungan (anak + tanggungan lain, maks 3).
 * Status cerai (hidup/mati) dihitung TK, hanya "Menikah" yang mendapat K.
 */
export function derivePtkpStatus(marital: MaritalStatus | '', children: number): PtkpStatus {
  const dependents = Math.min(3, Math.max(0, Math.trunc(Number.isFinite(children) ? children : 0)));
  return `${marital === 'Menikah' ? 'K' : 'TK'}/${dependents}` as PtkpStatus;
}

/** PTKP dari prefix keluarga yang dipilih HRD + jumlah tanggungan (maks 3). */
export function buildPtkpStatus(prefix: 'K' | 'TK', dependents: number): PtkpStatus {
  const n = Math.min(3, Math.max(0, Math.trunc(Number.isFinite(dependents) ? dependents : 0)));
  return `${prefix}/${n}` as PtkpStatus;
}

/** Total tanggungan keluarga (anak + tanggungan lain) yang dihitung PTKP, maks 3. */
export function countDependents(
  emp: Pick<Employee, 'childrenCount' | 'dependentsOthers'>
): number {
  const children = Number(emp.childrenCount ?? 0);
  const others = Number(emp.dependentsOthers ?? 0);
  const total = (Number.isFinite(children) ? children : 0) + (Number.isFinite(others) ? others : 0);
  return Math.min(3, Math.max(0, Math.trunc(total)));
}

/** Metode pemotongan PPh 21: hanya "bukan pegawai" yang memakai Pasal 17 (50% × bruto). */
export function resolvePph21Method(emp: Pick<Employee, 'taxEmploymentStatus'>): Pph21Method {
  return emp.taxEmploymentStatus === 'bukan_pegawai' ? 'pasal17' : 'ter';
}

/**
 * PTKP karyawan untuk pemotongan pajak:
 * - `ptkpScheme = 'MT'`   : karyawati menikah yang digabung suami → PTKP TK/0 (TER A).
 * - `ptkpScheme = 'TK'/'K'`: prefix keluarga dipilih HRD + jumlah tanggungan turunan.
 * - `otomatis` (bawaan)   : pakai Status PTKP manual bila diisi, kalau kosong turunan
 *                           status kawin + total tanggungan (bawaan TK/0).
 */
export function resolveEmployeePtkp(
  emp: Pick<
    Employee,
    'ptkpStatus' | 'maritalStatus' | 'childrenCount' | 'dependentsOthers' | 'ptkpScheme'
  >
): PtkpStatus {
  const dependents = countDependents(emp);
  if (emp.ptkpScheme === 'MT') return 'TK/0';
  if (emp.ptkpScheme === 'K' || emp.ptkpScheme === 'TK') return buildPtkpStatus(emp.ptkpScheme, dependents);
  return emp.ptkpStatus || derivePtkpStatus(emp.maritalStatus ?? '', dependents);
}

/** Lapisan tarif Pasal 17 UU HPP untuk PKP setahun. */
const PASAL_17_BRACKETS: TerBracket[] = [
  { upTo: 60_000_000, rate: 0.05 },
  { upTo: 250_000_000, rate: 0.15 },
  { upTo: 500_000_000, rate: 0.25 },
  { upTo: 5_000_000_000, rate: 0.3 },
  { upTo: Infinity, rate: 0.35 },
];

/** Biaya jabatan 5% dari bruto setahun, dibatasi Rp 500.000 per bulan masa kerja. */
export const BIAYA_JABATAN_RATE = 0.05;
export const BIAYA_JABATAN_MAX_PER_MONTH = 500_000;
/** Tambahan PPh 21 bagi penerima penghasilan yang belum punya NPWP (Pasal 21 ayat 5a UU PPh). */
export const NON_NPWP_SURCHARGE = 0.2;
/** Bukan pegawai: dasar pengenaan = 50% dari penghasilan bruto (PMK 168/2023). */
export const BUKAN_PEGAWAI_DPP_RATE = 0.5;


/** PPh 21 setahun tarif Pasal 17 progresif dari Penghasilan Kena Pajak (PKP). */
export function computeAnnualPph21Pasal17(pkp: number): number {
  let remaining = Math.max(0, Math.round(Number.isFinite(pkp) ? pkp : 0));
  let lowerBound = 0;
  let total = 0;
  for (const bracket of PASAL_17_BRACKETS) {
    if (remaining <= 0) break;
    const layer = bracket.upTo === Infinity ? remaining : Math.min(remaining, bracket.upTo - lowerBound);
    total += layer * bracket.rate;
    remaining -= layer;
    lowerBound = bracket.upTo;
  }
  return Math.round(total);
}

/**
 * PPh 21 terutang satu tahun (masa pajak terakhir) dari angka setahun.
 *
 * Dipakai bersama oleh slip Desember (`calculatePayslip`) dan Kertas Kerja PPh 21
 * supaya kedua tempat tidak pernah menghasilkan angka berbeda:
 * biaya jabatan 5% (maks Rp 500.000/bulan masa kerja) → iuran JHT/JP karyawan →
 * PTKP → PKP dibulatkan ke bawah ribuan → tarif Pasal 17 → surcaj 20% bila tanpa NPWP.
 */
export interface AnnualPph21Result {
  brutoSetahun: number;
  biayaJabatan: number;
  nettoSetahun: number;
  ptkpSetahun: number;
  pkp: number;
  /** PPh 21 setahun sebelum surcaj non-NPWP. */
  pphSetahun: number;
  /** PPh 21 setahun yang benar-benar dipakai (sudah termasuk surcaj bila tanpa NPWP). */
  pphTerutang: number;
  isNonNpwp: boolean;
}

export function computeAnnualPph21(params: {
  brutoSetahun: number;
  iuranJhtJpSetahun: number;
  /** Jumlah bulan masa kerja dalam tahun pajak (dasar batas biaya jabatan). */
  months: number;
  ptkp: PtkpStatus;
  hasNpwp: boolean;
}): AnnualPph21Result {
  const bruto = Math.max(0, Math.round(params.brutoSetahun));
  const iuran = Math.max(0, Math.round(params.iuranJhtJpSetahun));
  const months = Math.max(0, Math.round(params.months));
  const biayaJabatan = Math.min(
    Math.round(bruto * BIAYA_JABATAN_RATE),
    BIAYA_JABATAN_MAX_PER_MONTH * months
  );
  const nettoSetahun = Math.max(0, bruto - biayaJabatan - iuran);
  const ptkpSetahun = PTKP_ANNUAL[params.ptkp];
  const pkp = Math.max(0, Math.floor(Math.max(0, nettoSetahun - ptkpSetahun) / 1000) * 1000);
  const pphSetahun = computeAnnualPph21Pasal17(pkp);
  const isNonNpwp = !params.hasNpwp;
  const pphTerutang = isNonNpwp
    ? Math.round(pphSetahun * (1 + NON_NPWP_SURCHARGE))
    : pphSetahun;
  return { brutoSetahun: bruto, biayaJabatan, nettoSetahun, ptkpSetahun, pkp, pphSetahun, pphTerutang, isNonNpwp };
}

/**
 * PPh 21 bulanan satu karyawan dari penghasilan bruto kena pajak bulan ini.
 *
 * - Pegawai tetap & pegawai tidak tetap yang dibayar bulanan: TER bulanan (PP 58/2023).
 * - Bukan pegawai: 50% × bruto × tarif Pasal 17 per masa pajak (PMK 168/2023).
 *
 * Penerima penghasilan yang belum punya NPWP dipotong 20% lebih tinggi
 * (Pasal 21 ayat 5a UU PPh, PMK 168/2023).
 */
export function computeEmployeeMonthlyPph21(
  emp: Pick<
    Employee,
    | 'ptkpStatus'
    | 'maritalStatus'
    | 'childrenCount'
    | 'dependentsOthers'
    | 'ptkpScheme'
    | 'taxEmploymentStatus'
    | 'npwpNumber'
  >,
  monthlyTaxableGross: number
): { method: Pph21Method; ptkp: PtkpStatus; category?: TerCategory; rate?: number; amount: number } {
  const ptkp = resolveEmployeePtkp(emp);
  const gross = Math.max(0, monthlyTaxableGross);
  const nonNpwpMultiplier = emp.npwpNumber?.trim() ? 1 : 1.2;
  if (resolvePph21Method(emp) === 'pasal17') {
    // Bukan pegawai: DPP = 50% bruto, tarif Pasal 17 per masa pajak (PMK 168/2023).
    const dpp = Math.round(gross * BUKAN_PEGAWAI_DPP_RATE);
    return {
      method: 'pasal17',
      ptkp,
      amount: computeAnnualPph21Pasal17(dpp) * nonNpwpMultiplier,
    };
  }
  const ter = computeMonthlyPph21(ptkp, gross);
  return {
    method: 'ter',
    ptkp,
    category: ter.category,
    rate: ter.rate,
    amount: ter.amount * nonNpwpMultiplier,
  };
}
