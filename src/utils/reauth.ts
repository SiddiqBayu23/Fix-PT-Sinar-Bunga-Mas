/**
 * Verifikasi ulang kata sandi untuk aksi berisiko (mis. membuat banyak akun
 * sekaligus lewat Asisten AI).
 *
 * Kata sandi **tidak pernah** dikirim ke model AI atau disimpan: nilai hanya
 * diteruskan ke Supabase Auth untuk membuktikan bahwa orang yang menekan tombol
 * adalah pemilik sesi yang sedang login. Hasilnya dibandingkan dengan uid sesi,
 * sehingga akun lain yang kebetulan tahu kata sandinya tetap ditolak.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

/** Jumlah akun dalam satu aksi yang mulai dianggap "massal". */
export const BULK_EMPLOYEE_REAUTH_THRESHOLD = 10;

export interface ReauthResult {
  ok: boolean;
  error?: string;
}

/**
 * Cocokkan kata sandi dengan akun yang sedang login.
 * Pesan galat sengaja umum agar tidak membocorkan apakah email terdaftar.
 */
export async function verifyPasswordForUser(
  client: SupabaseClient | null,
  email: string,
  expectedUid: string,
  password: string
): Promise<ReauthResult> {
  const cleanEmail = (email ?? '').trim().toLowerCase();
  if (!client) {
    return { ok: false, error: 'Supabase belum dikonfigurasi; verifikasi tidak bisa dilakukan.' };
  }
  if (!cleanEmail || !expectedUid) {
    return { ok: false, error: 'Sesi tidak aktif. Masuk ulang lalu coba lagi.' };
  }
  if (!password) {
    return { ok: false, error: 'Kata sandi wajib diisi.' };
  }

  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error) {
      return {
        ok: false,
        error:
          error.status === 429
            ? 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'
            : 'Kata sandi tidak cocok dengan akun yang sedang login.',
      };
    }
    if (!data.user || data.user.id !== expectedUid) {
      return {
        ok: false,
        error: 'Akun yang memverifikasi tidak cocok dengan sesi yang sedang login.',
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Verifikasi gagal karena koneksi ke server autentikasi.' };
  }
}
