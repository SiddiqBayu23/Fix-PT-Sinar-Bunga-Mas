import type { MainTab } from '../types/hris';

/**
 * Tab yang disembunyikan dari navigasi untuk karyawan berstatus "Bebas Absen"
 * (`employees.attendance_exempt`). Halaman-halamannya tetap bisa dibuka lewat
 * tautan kontekstual (menu cepat, panel notifikasi) — yang hilang hanya item
 * navigasinya, supaya navbar tidak penuh menu yang tidak dipakai.
 */
export const EXEMPT_HIDDEN_TABS: readonly MainTab[] = [
  'presensi',
  'schedule',
  'pengajuan',
  'dokumen',
];

export function isTabHiddenForExempt(
  tab: MainTab,
  attendanceExempt: boolean | undefined | null
): boolean {
  return Boolean(attendanceExempt) && EXEMPT_HIDDEN_TABS.includes(tab);
}
