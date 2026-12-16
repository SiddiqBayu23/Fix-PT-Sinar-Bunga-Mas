/**
 * Aturan tampil Panel Notifikasi Beranda.
 *
 * Panel hanya perlu tampil bila ada notifikasi yang perlu diperhatikan. Item
 * berstatus `success` hanyalah laporan "sudah aman" (mis. "Perjanjian Kerja Sudah
 * Ditandatangani"), sehingga beranda tidak lagi memuat panel notifikasi kosong.
 */
export type NotificationSeverity = 'error' | 'warning' | 'info' | 'success';

export function shouldShowNotificationPanel(
  items: ReadonlyArray<{ severity: NotificationSeverity }>
): boolean {
  return items.some((item) => item.severity !== 'success');
}

/** Pengingat presensi harian yang perlu ditampilkan di panel notifikasi. */
export type AttendanceReminder = 'blocked' | 'clock-in' | 'clock-out' | null;

export interface AttendanceReminderState {
  hasClockedIn: boolean;
  canClockIn: boolean;
  clockInBlockReason?: string | null;
  hasClockedOut: boolean;
  canClockOut: boolean;
}

/**
 * Urutan prioritas pengingat presensi:
 * 1. `blocked` — belum absen dan jendela masuk tidak terbuka (hanya bila ada alasan);
 * 2. `clock-in` — jendela masuk terbuka dan belum absen masuk;
 * 3. `clock-out` — sudah absen masuk, belum absen pulang, jendela pulang terbuka.
 *
 * Jendela yang terbuka tapi belum dipakai sebelumnya tidak pernah diingatkan
 * karena cabang `blocked` mensyaratkan `!canClockIn`.
 */
export function decideAttendanceReminder(state: AttendanceReminderState): AttendanceReminder {
  if (!state.hasClockedIn) {
    if (state.canClockIn) return 'clock-in';
    return state.clockInBlockReason ? 'blocked' : null;
  }
  if (!state.hasClockedOut && state.canClockOut) return 'clock-out';
  return null;
}

/**
 * Panel dirender bila ada notifikasi yang perlu diperhatikan, atau bila pengguna
 * memilih untuk tetap menampilkannya saat kosong (preferensi Pengaturan).
 */
export function shouldRenderNotificationPanel(
  items: ReadonlyArray<{ severity: NotificationSeverity }>,
  showWhenEmpty: boolean
): boolean {
  return showWhenEmpty || shouldShowNotificationPanel(items);
}

/** Preferensi: tetap tampilkan panel notifikasi walau tidak ada pesan. */
export const SHOW_EMPTY_NOTIFICATION_PANEL_KEY = 'sbn:notif-show-empty';
/** Awalan key localStorage untuk notifikasi yang disembunyikan per pengguna. */
export const DISMISSED_STORAGE_PREFIX = 'sbn:notif-dismissed:';
/** Sembunyikan manual berlaku 7 hari. */
export const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** "Tunda 1 hari" untuk notifikasi info. */
export const SNOOZE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Buang entri sembunyikan yang sudah kedaluwarsa (atau rusak), lalu kembalikan
 * peta baru berisi `id → waktu kedaluwarsa`. Dipakai saat memuat localStorage
 * agar notifikasi muncul lagi otomatis setelah TTL habis.
 */
export function pruneDismissed(
  entries: Record<string, number>,
  nowMs: number
): Record<string, number> {
  const kept: Record<string, number> = {};
  for (const [id, expiresAt] of Object.entries(entries)) {
    if (!Number.isFinite(expiresAt)) continue;
    if (expiresAt > nowMs) kept[id] = expiresAt;
  }
  return kept;
}

/** Tingkat peringatan sisa kuota cuti tahunan. */
export type LeaveQuotaNotice = 'none' | 'low' | 'exhausted';

/**
 * Kuota cuti dianggap menipis saat sisa ≤ 2 hari dan habis saat ≤ 0.
 * Batas ini dipakai panel notifikasi agar peringatan konsisten dengan copy-nya.
 */
export function decideLeaveQuotaNotice(leaveQuota: number): LeaveQuotaNotice {
  if (!Number.isFinite(leaveQuota)) return 'none';
  if (leaveQuota <= 0) return 'exhausted';
  if (leaveQuota <= 2) return 'low';
  return 'none';
}
