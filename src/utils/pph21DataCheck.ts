import type { Employee } from '../types/hris';
import { countDependents, derivePtkpStatus } from './pph21';

/**
 * Pemeriksaan kelengkapan data karyawan aplikasi (tabel `employees` +
 * `employee_profiles`) untuk perhitungan PPh 21.
 *
 * Semua pemeriksaan dijalankan pada objek `Employee` yang sudah digabung
 * HrisContext (data pribadi dari employee_profiles ikut terbaca di `employee.*`),
 * sehingga hasilnya mencerminkan isi menu Data Karyawan saat halaman dibuka.
 */

export type DataGapKey =
  | 'nikKtp'
  | 'npwp'
  | 'npwpFormat'
  | 'statusKawin'
  | 'keluargaBelumDiverifikasi'
  | 'ptkp'
  | 'ptkpBeda'
  | 'gajiPokok';

export const DATA_GAP_LABELS: Record<DataGapKey, string> = {
  nikKtp: 'NIK KTP 16 digit belum terisi',
  npwp: 'NPWP kosong',
  npwpFormat: 'NPWP bukan 15/16 digit',
  statusKawin: 'Status kawin kosong',
  keluargaBelumDiverifikasi: 'Jumlah tanggungan belum diverifikasi',
  ptkp: 'PTKP kosong',
  ptkpBeda: 'PTKP beda dari status/anak',
  gajiPokok: 'Gaji pokok 0',
};

export interface AppDataRequirement {
  label: string;
  alasan: string;
  tempat: string;
}

/** Kolom yang belum tersedia di aplikasi sehingga PPh 21 setahun belum bisa dihitung penuh. */
export const APP_DATA_REQUIREMENTS: AppDataRequirement[] = [
  {
    label: 'Ekspor Bukti Potong 1721-A1 & rekap tahunan',
    alasan: 'Bukti potong resmi memuat bruto setahun, pengurang, PKP, PPh 21 terutang, dan kredit pajak.',
    tempat: 'Belum ada. Kertas kerja baru menyajikan perhitungan bulanan + proyeksi setahun.',
  },
  {
    label: 'Biaya jabatan 5% (maks Rp500.000/bulan)',
    alasan: 'Pengurang penghasilan bruto setahun yang wajib ada pada perhitungan 1721-A1.',
    tempat: 'Belum dihitung; bulanan memakai TER, pegawai tidak tetap memakai proyeksi Pasal 17.',
  },
  {
    label: 'Kredit pajak / bukti potong dari pemotong lain',
    alasan: 'PPh 21 yang sudah dipotong pihak lain mengurangi PPh 21 terutang di SPT tahunan.',
    tempat: 'Belum ada tabelnya.',
  },
];

/** Catatan keterbatasan data yang perlu diketahui sebelum memakai angka PTKP. */
export const APP_DATA_NOTES: string[] = [
  'Jumlah anak/tanggungan boleh dikosongkan (NULL = belum diisi) sehingga berbeda dari "0 anak"; panel menandai karyawan yang data keluarganya belum diverifikasi HRD.',
  'PTKP diturunkan dari status kawin + total tanggungan (anak + tanggungan lain, maksimal 3); karyawati menikah dapat memilih skema MT (PTKP TK/0) di Detail Karyawan.',
  'Premi JKK/JKM/Kes yang dibayar perusahaan menambah penghasilan bruto dasar PPh 21; iuran JHT/JP karyawan dihitung terpisah 2% + 1%.',
  'NIK KTP 16 digit dipakai sebagai identitas bukti potong bila NPWP kosong.',
];

/** Daftar kekurangan data satu karyawan untuk perhitungan PPh 21. */
export function checkEmployeeData(emp: Employee): DataGapKey[] {
  const gaps: DataGapKey[] = [];
  if (!/^\d{16}$/.test(emp.ktpNumber ?? '')) gaps.push('nikKtp');

  const npwp = emp.npwpNumber ?? '';
  if (!npwp) gaps.push('npwp');
  else if (!/^\d{15,16}$/.test(npwp)) gaps.push('npwpFormat');

  const marital = emp.maritalStatus ?? '';
  if (!marital) gaps.push('statusKawin');
  if (!emp.familyVerifiedAt) gaps.push('keluargaBelumDiverifikasi');

  // Skema K/TK/MT menurunkan PTKP tanpa perlu ptkpStatus manual.
  if ((emp.ptkpScheme ?? 'otomatis') === 'otomatis') {
    if (!emp.ptkpStatus) gaps.push('ptkp');
    else if (marital) {
      // Wanita menikah bisa memilih MT (PTKP TK) walau berstatus Menikah, jadi tidak
      // dibandingkan agar tidak muncul selisih palsu.
      if (!(marital === 'Menikah' && emp.gender === 'Perempuan')) {
        if (emp.ptkpStatus !== derivePtkpStatus(marital, countDependents(emp))) gaps.push('ptkpBeda');
      }
    }
  }

  if (!(emp.baseSalary > 0)) gaps.push('gajiPokok');
  return gaps;
}

export interface GapSummary {
  key: DataGapKey;
  label: string;
  jumlah: number;
}

/** Jumlah karyawan per jenis kekurangan, terbesar lebih dulu. */
export function summarizeGaps(employees: Employee[]): GapSummary[] {
  const counts = new Map<DataGapKey, number>();
  employees.forEach((emp) => {
    checkEmployeeData(emp).forEach((key) => counts.set(key, (counts.get(key) ?? 0) + 1));
  });
  return (Object.keys(DATA_GAP_LABELS) as DataGapKey[])
    .map((key) => ({ key, label: DATA_GAP_LABELS[key], jumlah: counts.get(key) ?? 0 }))
    .sort((a, b) => b.jumlah - a.jumlah);
}