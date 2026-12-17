/**
 * Status koneksi ke Cloud HRIS (Supabase).
 *
 * Layar "Menghubungkan ke Cloud HRIS PT Sinar Bunga Mas..." dulu berputar tanpa
 * batas: bila project Supabase lambat/mati, permintaan profil dan 26 koleksi
 * realtime tidak pernah selesai, jadi pengguna menunggu tanpa tahu ada masalah.
 * Modul ini memisahkan aturannya (bisa diuji tanpa DOM) dari tampilannya.
 */

/** Setelah sekian lama menunggu, tampilkan peringatan "cloud belum merespons". */
export const CLOUD_SLOW_WARN_MS = 12_000;

/** Apakah layar tunggu sudah cukup lama untuk menampilkan peringatan? */
export function shouldWarnSlowCloud(elapsedMs: number, warnAfterMs = CLOUD_SLOW_WARN_MS): boolean {
  if (!Number.isFinite(elapsedMs)) return false;
  return elapsedMs >= Math.max(0, warnAfterMs);
}

/**
 * Host project Supabase yang sedang dipakai, untuk ditampilkan di peringatan
 * (memudahkan mengecek project mana yang bermasalah).
 */
export function describeCloudTarget(url: unknown): string {
  if (typeof url !== 'string') return 'Cloud HRIS';
  const trimmed = url.trim();
  if (!trimmed) return 'Cloud HRIS';
  try {
    return new URL(trimmed).host;
  } catch {
    return trimmed;
  }
}

/** "10 detik" / "1 menit 5 detik" — dipakai pada teks peringatan. */
export function formatWaitSeconds(elapsedMs: number): string {
  const total = Math.max(0, Math.round((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 1000));
  if (total < 60) return `${total} detik`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds === 0 ? `${minutes} menit` : `${minutes} menit ${seconds} detik`;
}
