import type { Employee } from '../types/hris';
import { derivePtkpStatus } from './pph21';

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
  | 'ptkp'
  | 'ptkpBeda'
  | 'gajiPokok';

export const DATA_GAP_LABELS: Record<DataGapKey, string> = {
  nikKtp: 'NIK KTP 16 digit belum terisi',
  npwp: 'NPWP kosong',
  npwpFormat: 'NPWP bukan 15/16 digit',
  statusKawin: 'Status kawin kosong',
  ptkp: 'PTKP kosong',
  ptkpBeda: 'PTKP beda dari status/anak',
  gajiPokok: 'Gaji pokok 0',
};

export interface AppDataRequirement {
  label: string;
  alasan: string;
  tempat: string;
}

/** Kolom yang belum tersedia di aplikasi sehingga PPh 21 tidak bisa dihitung penuh. */
export const APP_DATA_REQUIREMENTS: AppDataRequirement[] = [
  {
    label: 'Premi JKK/JKM/Kes dibayar perusahaan',
    alasan: 'Premi yang ditanggung pemberi kerja menambah penghasilan bruto dan menjadi dasar TER.',
    tempat: 'Belum ada di tabel employees / employee_profiles.',
  },
  {
    label: 'Iuran JHT 2% + JP 1% (porsi karyawan)',
    alasan: 'Pengurang penghasilan bruto pada perhitungan PPh 21 setahun (1721-A1).',
    tempat: 'Hanya ada tarif gabungan payrollSettings.bpjsKetenagakerjaanRate, tanpa pemisahan JHT/JP.',
  },
  {
    label: 'Status pegawai tetap / tidak tetap',
    alasan: 'Menentukan pemakaian TER bulanan atau tarif Pasal 17 untuk pegawai tidak tetap.',
    tempat: 'contractType hanya PKWT/PKO/PKWTT; perlu penanda status pajak tersendiri.',
  },
  {
    label: 'Jumlah tanggungan selain anak',
    alasan: 'PTKP menghitung maksimal 3 tanggungan keluarga, tidak hanya anak kandung.',
    tempat: 'employee_profiles.children_count hanya menghitung anak.',
  },
  {
    label: 'Penghasilan lain di luar gaji (THR, bonus, lembur)',
    alasan: 'Menaikkan bruto tahunan dan bruto bulan berjalan untuk TER.',
    tempat: 'Lembur ada di pengajuan, tetapi THR/bonus tidak direkap untuk pajak.',
  },
];

/** Catatan keterbatasan data yang perlu diketahui sebelum memakai angka PTKP. */
export const APP_DATA_NOTES: string[] = [
  'Jumlah anak tersimpan dengan nilai bawaan 0, sehingga "belum diisi" tidak bisa dibedakan dari "0 anak"; PTKP turunan memakai 0 tanggungan.',
  'PTKP seharusnya diturunkan dari status kawin + jumlah anak (maks 3 tanggungan); karyawati menikah dikecualikan karena bisa memilih MT.',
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

  if (!emp.ptkpStatus) gaps.push('ptkp');
  else if (marital && !(marital === 'Menikah' && emp.gender === 'Perempuan')) {
    // Wanita menikah bisa memilih MT (PTKP TK) walau berstatus Menikah, jadi tidak
    // dibandingkan agar tidak muncul selisih palsu.
    if (emp.ptkpStatus !== derivePtkpStatus(marital, emp.childrenCount ?? 0)) gaps.push('ptkpBeda');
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