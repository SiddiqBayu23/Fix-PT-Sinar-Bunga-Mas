/**
 * DAFTAR AKUN DEMO (50 akun baru) — aplikasi DEMO PT Sinar Bunga Mas.
 *
 * Berkas ini adalah SATU-SATUNYA sumber kebenaran daftar akun demo:
 *   1. UI login (src/shared/LoginView.tsx) menampilkan tombolnya.
 *   2. `scripts/generate-demo-sql.mjs` men-generate `supabase/04-demo-accounts.sql`
 *      dari daftar ini, sehingga tombol login dan baris database selalu sinkron.
 *
 * Seluruh 50 user baru masuk kerja tanggal 1 Januari 2026 (`2026-01-01`) dan
 * riwayat jadwal/presensi/lembur-nya membentang hampir setahun penuh
 * (Januari 2026 s/d Desember 2026).
 *
 * Sebagian user (8 dari 50) disimulasikan keluar kerja (resign) pada bulan yang
 * tersebar acak sepanjang Februari s/d November 2026 — BUKAN semuanya di bulan
 * Maret dan bukan seluruh 50 user. Setiap akun membawa data kepegawaian lengkap
 * (Belum Menikah, Menikah, Cerai Hidup, Cerai Mati, serta jumlah anak dan
 * tanggungan).
 *
 * PENTING: berkas ini HARUS bebas dari impor lain (dipakai oleh skrip Node).
 */

export type DemoRole = 'hrd' | 'supervisor' | 'employee';
export type DemoDivision = 'HRD' | 'Security' | 'Cleaning Service' | 'Operasional' | 'Keuangan';
export type DemoGender = 'Laki-laki' | 'Perempuan';
export type DemoMaritalStatus = 'Belum Menikah' | 'Menikah' | 'Cerai Hidup' | 'Cerai Mati';
export type DemoContractType = 'PKWT' | 'PKO' | 'PKWTT';
export type DemoEducation = 'SMA/SMK' | 'D3' | 'S1' | 'S2';
export type DemoPayoutStatus = 'active' | 'resign_paid' | 'resign_hold';

export const DEMO_EMAIL_DOMAIN = 'demo.sbe.local';
export const DEMO_PASSWORD = 'DemoSbe2026!';
/** Akun yang dipromosikan sebagai administrator utama (padanan bootstrap admin). */
export const DEMO_BOOTSTRAP_ADMIN_EMAIL = `admin@${DEMO_EMAIL_DOMAIN}`;
export const DEMO_JOIN_DATE = '2026-01-01';

/** Komponen gaji demo milik satu akun (pengganti tunjangan tetap karyawan). */
export interface DemoPayslipComponent {
  /** ID deterministik, mis. `demo-comp-jabatan-<local>`. */
  id: string;
  name: string;
  kind: 'earning' | 'deduction';
  basis: 'nominal' | 'persenGajiPokok';
  amount: number;
  scope: 'employee';
}

export interface DemoAccount {
  email: string;
  /** Bagian sebelum "@" — dipakai sebagai label pendek di tombol login. */
  local: string;
  name: string;
  role: DemoRole;
  division: DemoDivision;
  position: string;
  shiftCode: string;
  nik: string;
  supervisorEmail: string | null;
  attendanceExempt: boolean;
  active: boolean;
  resignDate: string | null;
  payoutStatus: DemoPayoutStatus;
  resignReason: string;
  joinDate: string;
  contractType: DemoContractType;
  contractEnd: string;
  baseSalary: number;
  /** Komponen gaji scope `employee` milik akun ini (dibayar penuh tiap bulan). */
  payslipComponents: DemoPayslipComponent[];
  leaveQuota: number;
  gender: DemoGender;
  maritalStatus: DemoMaritalStatus;
  childrenCount: number;
  dependentsOthers: number;
  education: DemoEducation;
  workRegion: string;
  projectName: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  ktpNumber: string;
  kkNumber: string;
  npwpNumber: string;
  phone: string;
  address: string;
  birthPlace: string;
  birthDate: string;
  motherName: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
}

/** Bibit ringkas; sisanya diturunkan deterministik oleh buildAccounts(). */
interface DemoSeedRow {
  email: string;
  name: string;
  position: string;
  role: DemoRole;
  division: DemoDivision;
  gender: DemoGender;
  contractType: DemoContractType;
  baseSalary: number;
  maritalStatus: DemoMaritalStatus;
  childrenCount: number;
  dependentsOthers?: number;
  education?: DemoEducation;
  resignDate?: string;
  payoutStatus?: 'resign_paid' | 'resign_hold';
  resignReason?: string;
}

const SEED: DemoSeedRow[] = [
  // ---------------------------------------------------------------- HRD (4)
  {
    email: 'admin',
    name: 'Bagus Prakoso',
    position: 'Manajer HRD',
    role: 'hrd',
    division: 'HRD',
    gender: 'Laki-laki',
    contractType: 'PKWTT',
    baseSalary: 9800000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
    education: 'S2',
  },
  {
    email: 'hrd.kompensasi',
    name: 'Nadia Kusuma',
    position: 'Spesialis Payroll & Benefit',
    role: 'hrd',
    division: 'HRD',
    gender: 'Perempuan',
    contractType: 'PKWTT',
    baseSalary: 6800000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'hrd.rekrut',
    name: 'Dimas Prasetya',
    position: 'Staf Rekrutmen & Pelatihan',
    role: 'hrd',
    division: 'HRD',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 6100000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
    education: 'S1',
  },
  {
    email: 'hrd.personalia',
    name: 'Ratih Purnamasari',
    position: 'Staf Personalia & GA',
    role: 'hrd',
    division: 'HRD',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 5900000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'S1',
  },

  // ------------------------------------------------------- Supervisor (6)
  {
    email: 'spv.sec1',
    name: 'Taufik Hidayatullah',
    position: 'Koordinator Security Shift A',
    role: 'supervisor',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWTT',
    baseSalary: 6000000,
    maritalStatus: 'Menikah',
    childrenCount: 3,
    dependentsOthers: 0,
    education: 'D3',
  },
  {
    email: 'spv.sec2',
    name: 'Antonius Wibowo',
    position: 'Koordinator Security Shift B',
    role: 'supervisor',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 5600000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 2,
    dependentsOthers: 0,
    education: 'SMA/SMK',
  },
  {
    email: 'spv.cs1',
    name: 'Endang Sulistyowati',
    position: 'Koordinator Cleaning Service',
    role: 'supervisor',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWTT',
    baseSalary: 5400000,
    maritalStatus: 'Cerai Mati',
    childrenCount: 2,
    dependentsOthers: 1,
    education: 'D3',
  },
  {
    email: 'spv.ops1',
    name: 'Wahyu Nugraha',
    position: 'Koordinator Operasional Area 1',
    role: 'supervisor',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWTT',
    baseSalary: 6200000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'spv.ops2',
    name: 'Rendi Kurnia',
    position: 'Koordinator Operasional Area 2',
    role: 'supervisor',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 5800000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
    education: 'D3',
  },
  {
    email: 'spv.keu1',
    name: 'Melinda Hartono',
    position: 'Koordinator Keuangan',
    role: 'supervisor',
    division: 'Keuangan',
    gender: 'Perempuan',
    contractType: 'PKWTT',
    baseSalary: 6400000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'S1',
  },

  // -------------------------------------------- Karyawan — Security (12)
  {
    email: 'usr.201',
    name: 'Aditya Mahendra',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
  },
  {
    email: 'usr.202',
    name: 'Rama Wijaksono',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
    resignDate: '2025-03-31',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.203',
    name: 'Ilham Saputro',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 1,
  },
  {
    email: 'usr.204',
    name: 'Teguh Santosa',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 1,
    dependentsOthers: 0,
  },
  {
    email: 'usr.205',
    name: 'Galih Permadi',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKO',
    baseSalary: 4350000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
    resignDate: '2025-05-16',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.206',
    name: 'Yoga Pratama',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 3,
    dependentsOthers: 0,
  },
  {
    email: 'usr.207',
    name: 'Reza Alamsyah',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
  },
  {
    email: 'usr.208',
    name: 'Haris Munandar',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    resignDate: '2025-07-31',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.209',
    name: 'Nugroho Susanto',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Cerai Mati',
    childrenCount: 2,
    dependentsOthers: 0,
  },
  {
    email: 'usr.210',
    name: 'Danang Herlambang',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 1,
  },
  {
    email: 'usr.211',
    name: 'Ferry Oktavianus',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    resignDate: '2025-09-30',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.212',
    name: 'Bima Sakti Putra',
    position: 'Anggota Security',
    role: 'employee',
    division: 'Security',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4500000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
  },

  // ------------------------------------ Karyawan — Cleaning Service (9)
  {
    email: 'usr.213',
    name: 'Fitri Handayani',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4250000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
  },
  {
    email: 'usr.214',
    name: 'Yanti Suryaningsih',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4250000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 2,
    dependentsOthers: 0,
    resignDate: '2025-11-14',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.215',
    name: 'Rini Anggraini',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4250000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
  },
  {
    email: 'usr.216',
    name: 'Dewi Kartikasari',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4250000,
    maritalStatus: 'Menikah',
    childrenCount: 4,
    dependentsOthers: 0,
  },
  {
    email: 'usr.217',
    name: 'Maya Puspita',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKO',
    baseSalary: 4150000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    resignDate: '2026-01-31',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.218',
    name: 'Tri Wahyuningsih',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4300000,
    maritalStatus: 'Cerai Mati',
    childrenCount: 3,
    dependentsOthers: 0,
  },
  {
    email: 'usr.219',
    name: 'Lia Nurjanah',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4300000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
  },
  {
    email: 'usr.220',
    name: 'Eka Setiawati',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4300000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 0,
    dependentsOthers: 1,
    resignDate: '2026-03-20',
    payoutStatus: 'resign_paid',
    resignReason: 'Berhenti mendadak tanpa serah terima kartu akses.',
  },
  {
    email: 'usr.221',
    name: 'Wulan Dariati',
    position: 'Petugas Cleaning Service',
    role: 'employee',
    division: 'Cleaning Service',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4300000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
  },

  // -------------------------------------- Karyawan — Operasional (13)
  {
    email: 'usr.222',
    name: 'Nisa Oktaviana',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4650000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    education: 'D3',
  },
  {
    email: 'usr.223',
    name: 'Rizki Ramadhan',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4650000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'D3',
    resignDate: '2026-06-30',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.224',
    name: 'Alvin Simanjuntak',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4650000,
    maritalStatus: 'Menikah',
    childrenCount: 3,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'usr.225',
    name: 'Hafizurahman',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4650000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
  },
  {
    email: 'usr.226',
    name: 'Bagas Adi Nugroho',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4650000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 2,
    dependentsOthers: 0,
    resignDate: '2026-08-14',
    payoutStatus: 'resign_paid',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.227',
    name: 'Kevin Tanuwijaya',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'usr.228',
    name: 'Surya Darmawan',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 1,
  },
  {
    email: 'usr.229',
    name: 'Anisa Larasati',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    education: 'S1',
    resignDate: '2026-10-31',
    payoutStatus: 'resign_hold',
    resignReason: 'Mendapat pekerjaan dengan kompensasi lebih baik.',
  },
  {
    email: 'usr.230',
    name: 'Rendra Saputra',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKO',
    baseSalary: 4550000,
    maritalStatus: 'Cerai Mati',
    childrenCount: 1,
    dependentsOthers: 1,
  },
  {
    email: 'usr.231',
    name: 'Putri Maharani',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'D3',
  },
  {
    email: 'usr.232',
    name: 'Farhan Syahputra',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 2,
  },
  {
    email: 'usr.233',
    name: 'Naufal Firdaus',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Menikah',
    childrenCount: 3,
    dependentsOthers: 0,
  },
  {
    email: 'usr.234',
    name: 'Tiara Kusumawardani',
    position: 'Staf Operasional',
    role: 'employee',
    division: 'Operasional',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 4750000,
    maritalStatus: 'Cerai Hidup',
    childrenCount: 1,
    dependentsOthers: 0,
  },

  // ---------------------------------------- Karyawan — Keuangan (6)
  {
    email: 'usr.235',
    name: 'Shinta Febriani',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 5100000,
    maritalStatus: 'Menikah',
    childrenCount: 2,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'usr.236',
    name: 'Ardian Kusnadi',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 5100000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'usr.237',
    name: 'Clarissa Nathania',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 5100000,
    maritalStatus: 'Menikah',
    childrenCount: 1,
    dependentsOthers: 0,
    education: 'S1',
  },
  {
    email: 'usr.238',
    name: 'Yohanes Pramono',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 5200000,
    maritalStatus: 'Cerai Mati',
    childrenCount: 2,
    dependentsOthers: 0,
    education: 'D3',
  },
  {
    email: 'usr.239',
    name: 'Aulia Rahmadani',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Perempuan',
    contractType: 'PKWT',
    baseSalary: 5200000,
    maritalStatus: 'Belum Menikah',
    childrenCount: 0,
    dependentsOthers: 1,
    education: 'S1',
  },
  {
    email: 'usr.240',
    name: 'Fikrianto Utomo',
    position: 'Staf Keuangan',
    role: 'employee',
    division: 'Keuangan',
    gender: 'Laki-laki',
    contractType: 'PKWT',
    baseSalary: 5200000,
    maritalStatus: 'Menikah',
    childrenCount: 3,
    dependentsOthers: 0,
    education: 'S1',
  },
];

/** Prefix NIK menurut peran: SPV = supervisor, HRD = HRD, KRY = karyawan. */
const ROLE_PREFIX: Record<DemoRole, string> = {
  hrd: 'HRD',
  supervisor: 'SPV',
  employee: 'KRY',
};

/** Periode NIK (YYYYMM) dari tanggal masuk — dipakai juga sebagai reset urutan. */
const DEMO_NIK_PERIOD = DEMO_JOIN_DATE.slice(0, 7).replace('-', '');

/** Shift default per divisi (divariasikan ringan agar demo presensi terasa hidup). */
const SHIFT_BY_DIVISION: Record<DemoDivision, (indexInDivision: number) => string> = {
  HRD: () => 'REGULER',
  Security: (i) => (i % 6 === 3 ? 'PAGI' : i % 6 === 4 ? 'SIANG' : i % 6 === 5 ? 'MALAM' : 'SECURITY24'),
  'Cleaning Service': (i) => (i % 3 === 2 ? 'REGULER' : 'PAGI'),
  Operasional: (i) => (i % 4 === 3 ? 'SIANG' : 'REGULER'),
  Keuangan: () => 'REGULER',
};

const DEMO_BANKS = ['BCA', 'Mandiri', 'BRI', 'BNI'];
const DEMO_BIRTH_PLACES = ['Jakarta', 'Bogor', 'Bekasi', 'Depok', 'Tangerang', 'Bandung', 'Semarang'];
const DEMO_WORK_REGIONS = ['DKI Jakarta', 'Bekasi', 'Tangerang', 'Depok', 'Bogor'];
const DEMO_PROJECTS: Record<DemoDivision, string> = {
  HRD: 'Kantor Pusat PT Sinar Bunga Mas',
  Security: 'Pengamanan Gedung & Area Kantor Pusat',
  'Cleaning Service': 'Kebersihan Gedung & Area Utama',
  Operasional: 'Operasional Logistik & Layanan Klien',
  Keuangan: 'Administrasi Keuangan Kantor Pusat',
};
const DEMO_MOTHERS = ['Endah Wahyuni', 'Sumarni', 'Ratna Dewi', 'Kusmiyati', 'Nuraini', 'Aminah'];
const DEMO_STREETS = [
  'Jl. Sudirman Kav.',
  'Jl. Gatot Subroto No.',
  'Jl. Ahmad Yani No.',
  'Jl. Diponegoro No.',
  'Jl. Veteran Raya No.',
];
const DEMO_EDUCATION: DemoEducation[] = ['SMA/SMK', 'D3', 'S1'];

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function addYears(isoDate: string, years: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

/** Menurunkan 50 akun lengkap dari seed ringkas (deterministik). */
/**
 * NIK demo yang konsisten dengan tanggal lahir & jenis kelamin: 6 digit wilayah
 * (317501 = Jakarta Selatan) + DDMMYY (tanggal +40 untuk perempuan) + 4 digit urut.
 * Dipakai agar audit identitas di aplikasi tidak menandai NIK contoh sebagai
 * "tidak wajar".
 */
function buildDemoNikNumber(
  year: number,
  month: number,
  day: number,
  gender: string,
  index: number
): string {
  const marker = day + (String(gender ?? '').trim().toUpperCase().startsWith('P') ? 40 : 0);
  const sequence = String(1000 + ((index * 37) % 9000)).padStart(4, '0');
  return `317501${String(marker).padStart(2, '0')}${String(month).padStart(2, '0')}${String(
    year % 100
  ).padStart(2, '0')}${sequence}`;
}

function buildAccounts(): DemoAccount[] {
  const supervisorsByDivision = new Map<DemoDivision, string[]>();
  for (const row of SEED) {
    if (row.role !== 'supervisor') continue;
    const list = supervisorsByDivision.get(row.division) ?? [];
    list.push(row.email);
    supervisorsByDivision.set(row.division, list);
  }

  const usedByDivision = new Map<DemoDivision, number>();
  const usedByRole = new Map<DemoRole, number>();

  return SEED.map((row, index) => {
    const indexInDivision = usedByDivision.get(row.division) ?? 0;
    usedByDivision.set(row.division, indexInDivision + 1);
    const indexInRole = (usedByRole.get(row.role) ?? 0) + 1;
    usedByRole.set(row.role, indexInRole);

    const supervisors = supervisorsByDivision.get(row.division) ?? [];
    const role = row.role;
    const resignDate = row.resignDate ?? null;
    const active = !resignDate;
    const payoutStatus: DemoPayoutStatus = resignDate ? row.payoutStatus ?? 'resign_paid' : 'active';
    const firstName = row.name.split(' ')[0];
    const jabatanAmount =
      role === 'hrd'
        ? row.position.startsWith('Manajer')
          ? 2500000
          : 600000
        : role === 'supervisor'
          ? 1250000
          : 400000;
    const makanAmount = role === 'hrd' ? 800000 : role === 'supervisor' ? 750000 : 650000;

    return {
      email: `${row.email}@${DEMO_EMAIL_DOMAIN}`,
      local: row.email,
      name: row.name,
      role,
      division: row.division,
      position: row.position,
      shiftCode: SHIFT_BY_DIVISION[row.division](indexInDivision),
      nik: `${ROLE_PREFIX[role]}${DEMO_NIK_PERIOD}${pad(indexInRole, 5)}`,
      supervisorEmail:
        role === 'employee' && supervisors.length > 0
          ? `${supervisors[indexInDivision % supervisors.length]}@${DEMO_EMAIL_DOMAIN}`
          : null,
      attendanceExempt: role === 'hrd',
      active,
      resignDate,
      payoutStatus,
      resignReason: row.resignReason ?? '',
      joinDate: DEMO_JOIN_DATE,
      contractType: row.contractType,
      contractEnd: addYears(DEMO_JOIN_DATE, row.contractType === 'PKWTT' ? 5 : row.contractType === 'PKWT' ? 2 : 1),
      baseSalary: row.baseSalary,
      payslipComponents: [
        {
          id: `demo-comp-jabatan-${row.email}`,
          name: 'Tunjangan Jabatan',
          kind: 'earning',
          basis: 'nominal',
          amount: jabatanAmount,
          scope: 'employee',
        },
        {
          id: `demo-comp-makan-${row.email}`,
          name: 'Tunjangan Makan & Transport',
          kind: 'earning',
          basis: 'nominal',
          amount: makanAmount,
          scope: 'employee',
        },
      ],
      leaveQuota: 12,
      gender: row.gender,
      maritalStatus: row.maritalStatus,
      childrenCount: row.childrenCount,
      dependentsOthers: row.dependentsOthers ?? 0,
      education: row.education ?? DEMO_EDUCATION[index % DEMO_EDUCATION.length],
      workRegion: DEMO_WORK_REGIONS[index % DEMO_WORK_REGIONS.length],
      projectName: DEMO_PROJECTS[row.division],
      bankName: DEMO_BANKS[index % DEMO_BANKS.length],
      bankAccountName: row.name.toUpperCase(),
      bankAccountNumber: String(2000000000 + index * 1357913),
      ktpNumber: buildDemoNikNumber(
        1978 + (index % 23),
        1 + (index % 12),
        1 + (index % 27),
        row.gender,
        index
      ),
      kkNumber: `3175${pad(700000000 + index * 9638527, 12)}`,
      npwpNumber: index % 5 === 0 ? '' : `08${pad(2234567890123 + index * 211, 13)}`,
      phone: `0813${pad(45678901 + index * 193, 8)}`,
      address: `${DEMO_STREETS[index % DEMO_STREETS.length]} ${index + 10}, ${DEMO_WORK_REGIONS[index % DEMO_WORK_REGIONS.length]}`,
      birthPlace: DEMO_BIRTH_PLACES[index % DEMO_BIRTH_PLACES.length],
      birthDate: `${1978 + (index % 23)}-${pad(1 + (index % 12), 2)}-${pad(1 + (index % 27), 2)}`,
      motherName: DEMO_MOTHERS[index % DEMO_MOTHERS.length],
      emergencyContactName: `${firstName} (Keluarga)`,
      emergencyContactPhone: `0852${pad(11223344 + index * 179, 8)}`,
    };
  });
}

export const DEMO_ACCOUNTS: DemoAccount[] = buildAccounts();

export const DEMO_ROLE_ORDER: DemoRole[] = ['hrd', 'supervisor', 'employee'];

export const DEMO_ROLE_LABELS: Record<DemoRole, string> = {
  hrd: 'HRD / Admin',
  supervisor: 'Supervisor',
  employee: 'Karyawan',
};
