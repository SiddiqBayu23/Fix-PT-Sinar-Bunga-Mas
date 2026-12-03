import { createClient, type SupabaseClient, type User as SupabaseUser } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    })
  : null;

export interface AppAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

export function toAppAuthUser(user: SupabaseUser | null | undefined): AppAuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const displayName =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
        ? meta.name
        : null;
  return {
    uid: user.id,
    email: user.email ?? null,
    displayName,
    emailVerified: Boolean(user.email_confirmed_at || (user as { confirmed_at?: string | null }).confirmed_at),
  };
}

export function consumeOAuthCallbackErrorFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hashRaw);
  const rawError =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error');
  if (!rawError) return null;

  // Bersihkan parameter error dari URL agar tidak muncul ulang saat refresh.
  try {
    const cleanUrl = `${window.location.pathname}`;
    window.history.replaceState({}, document.title, cleanUrl);
  } catch {
    // ignore
  }
  return mapSupabaseAuthError({ message: rawError.replace(/\+/g, ' ') });
}

export function getAuthRedirectUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/`;
  }
  return 'http://localhost:5174/';
}

export function mapSupabaseAuthError(err: unknown): string {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : '';
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return 'Email atau kata sandi salah.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email akun Anda belum diverifikasi. Silakan periksa kotak masuk email Anda.';
  }
  if (lower.includes('user banned') || lower.includes('banned')) {
    return 'Akun Anda sedang dinonaktifkan oleh Admin HRD.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Terlalu banyak percobaan login. Tunggu beberapa saat lalu coba lagi.';
  }
  if (lower.includes('already registered') || lower.includes('already exists')) {
    return 'Email ini sudah terdaftar.';
  }
  if (lower.includes('unable to exchange external code')) {
    return 'Gagal menukar kode OAuth Google di server Supabase. Periksa kecocokan Client ID & Client Secret Google pada Supabase Dashboard (Authentication -> Providers -> Google).';
  }
  if (lower.includes('flow_state_already_used') || lower.includes('state has already been used')) {
    return 'Sesi login Google sudah kedaluwarsa atau sudah digunakan (hindari menekan Back/Refresh atau klik ganda saat redirect). Silakan klik Masuk dengan Google lagi.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return 'Koneksi internet bermasalah. Tidak dapat terhubung ke server Supabase.';
  }
  return msg || 'Autentikasi gagal. Periksa email, kata sandi, dan koneksi Anda.';
}

function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error('VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY belum dikonfigurasi.');
  }
  return supabase;
}

export async function provisionEmployeeAccount(
  email: string,
  password: string,
  displayName: string
): Promise<string> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<{ uid: string }>('provision-employee', {
    body: { email, password, displayName },
  });
  if (error || !data?.uid) {
    throw new Error(error?.message || 'Gagal membuat akun karyawan.');
  }
  return data.uid;
}

export async function setEmployeeActiveAccount(uid: string, active: boolean): Promise<boolean> {
  const client = requireSupabase();
  const { error } = await client.functions.invoke('set-employee-active', {
    body: { uid, active },
  });
  if (error) {
    throw new Error(error.message || 'Gagal memperbarui status aktif karyawan.');
  }
  return true;
}

export async function deleteEmployeeAccount(uid: string): Promise<boolean> {
  const client = requireSupabase();
  const { error } = await client.functions.invoke('delete-employee', {
    body: { uid },
  });
  if (error) {
    throw new Error(error.message || 'Gagal menghapus akun karyawan.');
  }
  return true;
}

export type ServiceConnectionStatus = 'connected' | 'unconfigured' | 'disconnected';

export interface ServiceHealthResult {
  status: ServiceConnectionStatus;
  latencyMs?: number;
  detail: string;
}

export async function checkSupabaseConnection(signal?: AbortSignal): Promise<ServiceHealthResult> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      status: 'unconfigured',
      detail: 'VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum dikonfigurasi.',
    };
  }
  const started = performance.now();
  try {
    let query = supabase.from('divisions').select('id').limit(1);
    if (signal) {
      query = query.abortSignal(signal);
    }
    const { error } = await query;
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (error) {
      return {
        status: 'disconnected',
        latencyMs,
        detail: error.message || 'Gagal terhubung ke database Supabase.',
      };
    }
    return {
      status: 'connected',
      latencyMs,
      detail: 'Database, Auth & RLS aktif',
    };
  } catch (err) {
    return {
      status: 'disconnected',
      detail: err instanceof Error ? err.message : 'Koneksi Supabase gagal.',
    };
  }
}
