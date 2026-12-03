/**
 * Perhitungan PPh 21 metode Tarif Efektif Rata-rata (TER) bulanan sesuai
 * PP 58/2023 jo. PMK 168/2023, dipakai oleh halaman "Kertas Kerja PPh 21".
 *
 * Modul ini murni: hanya konstanta tarif + fungsi murni, tanpa data karyawan
 * dan tanpa state aplikasi.
 */
import type { Employee, MaritalStatus, PtkpStatus } from '../types/hris';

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
  { upTo: 15_500_000, rate: 0.05 },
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
 * PTKP dari status kawin + jumlah anak. Status cerai (hidup/mati) dihitung TK,
 * hanya "Menikah" yang mendapat K; tanggungan dibatasi 3 sesuai PMK 168/2023.
 */
export function derivePtkpStatus(marital: MaritalStatus | '', children: number): PtkpStatus {
  const dependents = Math.min(3, Math.max(0, Math.trunc(Number.isFinite(children) ? children : 0)));
  return `${marital === 'Menikah' ? 'K' : 'TK'}/${dependents}` as PtkpStatus;
}

/**
 * PTKP karyawan untuk pemotongan pajak: pakai Status PTKP yang diisi HRD, atau
 * turunan status kawin + jumlah anak bila kosong (bawaan TK/0).
 */
export function resolveEmployeePtkp(
  emp: Pick<Employee, 'ptkpStatus' | 'maritalStatus' | 'childrenCount'>
): PtkpStatus {
  return emp.ptkpStatus || derivePtkpStatus(emp.maritalStatus ?? '', emp.childrenCount ?? 0);
}
