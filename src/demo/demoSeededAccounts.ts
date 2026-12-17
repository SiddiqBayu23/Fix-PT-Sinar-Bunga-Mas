/**
 * 20 AKUN YANG DIBUAT OLEH SEEDER SKENARIO 2 TAHUN — bukan bagian dari 50 akun
 * di `demoAccounts.ts`.
 *
 * `demoAccounts.ts` adalah sumber kebenaran 50 akun awal (juga dipakai
 * `scripts/generate-demo-sql.mjs`). Dua puluh akun di berkas ini dibuat belakangan
 * lewat Edge Function `provision-employee` oleh `scripts/seed-demo-2years.mjs`,
 * jadi UID/NIK-nya hanya ada di database — bukan hasil turunan lokal.
 *
 * Isi berkas ini disalin dari database demo (proyek wakrttffavjmdzbewhxg) sesudah
 * seeder dijalankan, semata-mata supaya kartu "Masuk cepat" di halaman login juga
 * memuat karyawan yang masuk/keluar di tengah periode 2 tahun. Jangan disunting
 * tangan: jalankan ulang seeder lalu salin ulang dari database.
 */
import type { DemoRole } from './demoAccounts';

export interface DemoSeededAccount {
  email: string;
  name: string;
  role: DemoRole;
  division: string;
  position: string;
  nik: string;
  joinDate: string;
  active: boolean;
  /** `null` untuk yang masih aktif; tanggal keluar untuk resign/batal join. */
  resignDate: string | null;
}

export const DEMO_SEEDED_ACCOUNTS: DemoSeededAccount[] = [
  { email: "usr.241@demo.sbe.local", name: "Rizky Ramadhani", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20250800500", joinDate: "2025-08-04", active: true, resignDate: null },
  { email: "usr.242@demo.sbe.local", name: "Salsabila Putri", role: "employee", division: "Keuangan", position: "Staf Keuangan", nik: "KRY20250900501", joinDate: "2025-09-01", active: true, resignDate: null },
  { email: "usr.243@demo.sbe.local", name: "Andi Firmansyah", role: "employee", division: "Security", position: "Anggota Security", nik: "KRY20251000502", joinDate: "2025-10-06", active: true, resignDate: null },
  { email: "usr.244@demo.sbe.local", name: "Yuni Astuti", role: "employee", division: "Cleaning Service", position: "Petugas Kebersihan", nik: "KRY20251200503", joinDate: "2025-12-01", active: false, resignDate: "2026-06-15" },
  { email: "hrd.payroll@demo.sbe.local", name: "Nabila Zahra", role: "hrd", division: "HRD", position: "Staf HRD", nik: "HRD20260300506", joinDate: "2026-03-02", active: true, resignDate: null },
  { email: "usr.245@demo.sbe.local", name: "Reza Pratama", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20260300504", joinDate: "2026-03-02", active: false, resignDate: "2026-07-31" },
  { email: "spv.sec3@demo.sbe.local", name: "Dewa Anggara", role: "supervisor", division: "Security", position: "Koordinator Security", nik: "SPV20260300505", joinDate: "2026-03-02", active: true, resignDate: null },
  { email: "usr.248@demo.sbe.local", name: "Gilang Ramadhan", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20260500507", joinDate: "2026-05-04", active: true, resignDate: null },
  { email: "usr.249@demo.sbe.local", name: "Intan Permata", role: "employee", division: "Keuangan", position: "Staf Keuangan", nik: "KRY20260500508", joinDate: "2026-05-04", active: true, resignDate: null },
  { email: "usr.250@demo.sbe.local", name: "Hendra Wijaya", role: "employee", division: "Security", position: "Anggota Security", nik: "KRY20260500509", joinDate: "2026-05-04", active: true, resignDate: null },
  { email: "usr.251@demo.sbe.local", name: "Maya Sari", role: "employee", division: "Cleaning Service", position: "Petugas Kebersihan", nik: "KRY20260700510", joinDate: "2026-07-01", active: false, resignDate: "2026-09-30" },
  { email: "usr.252@demo.sbe.local", name: "Fajar Nugroho", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20260700511", joinDate: "2026-07-01", active: true, resignDate: null },
  { email: "usr.253@demo.sbe.local", name: "Rina Marlina", role: "employee", division: "Keuangan", position: "Staf Keuangan", nik: "KRY20260700512", joinDate: "2026-07-01", active: true, resignDate: null },
  { email: "usr.254@demo.sbe.local", name: "Doni Setiawan", role: "employee", division: "Security", position: "Anggota Security", nik: "KRY20260700513", joinDate: "2026-07-01", active: false, resignDate: "2026-11-30" },
  { email: "usr.255@demo.sbe.local", name: "Ayu Lestari", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20260900514", joinDate: "2026-09-01", active: true, resignDate: null },
  { email: "usr.256@demo.sbe.local", name: "Bayu Saputra", role: "employee", division: "Security", position: "Anggota Security", nik: "KRY20260900515", joinDate: "2026-09-01", active: true, resignDate: null },
  { email: "usr.257@demo.sbe.local", name: "Citra Dewi", role: "employee", division: "Keuangan", position: "Staf Keuangan", nik: "KRY20260900516", joinDate: "2026-09-01", active: true, resignDate: null },
  { email: "usr.258@demo.sbe.local", name: "Eko Prasetyo", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20261100517", joinDate: "2026-11-02", active: true, resignDate: null },
  { email: "usr.259@demo.sbe.local", name: "Lestari Ningsih", role: "employee", division: "Cleaning Service", position: "Petugas Kebersihan", nik: "KRY20261100518", joinDate: "2026-11-02", active: false, resignDate: "2026-11-02" },
  { email: "usr.260@demo.sbe.local", name: "Rangga Aditya", role: "employee", division: "Operasional", position: "Staff Operasional", nik: "KRY20261200519", joinDate: "2026-12-01", active: false, resignDate: "2026-12-01" },
];
