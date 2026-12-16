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

/**
 * Supabase mengirim tautan recovery dari Edge Function `reset-employee-password`
 * memakai flow implicit (hash `#access_token=...&type=recovery`), sedangkan client
 * aplikasi memakai PKCE dan menolak callback implicit. Adopsi token hash tersebut
 * secara manual agar tautan email reset tetap bisa dipakai.
 */
export async function adoptImplicitSessionFromUrl(): Promise<{
  error: string | null;
  recovery: boolean;
}> {
  if (typeof window === 'undefined' || !supabase) return { error: null, recovery: false };
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  if (!hashRaw) return { error: null, recovery: false };
  const hash = new URLSearchParams(hashRaw);
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (!accessToken || !refreshToken) return { error: null, recovery: false };

  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error) return { error: mapSupabaseAuthError(error), recovery: false };

  try {
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
  } catch {
    // ignore
  }
  return { error: null, recovery: hash.get('type') === 'recovery' };
}

export function getAuthRedirectUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/`;
  }
  return 'http://localhost:5174/';
}

export function getAuthResetPasswordUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/reset-password`;
  }
  return 'http://localhost:5174/reset-password';
}

function extractAuthErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return '';
}

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'banned'
  | 'email_rate_limit'
  | 'rate_limited'
  | 'otp_expired'
  | 'already_registered'
  | 'oauth_exchange'
  | 'flow_state_used'
  | 'network'
  | 'unknown';

/**
 * Klasifikasi error Supabase Auth menjadi kode stabil untuk telemetry.
 * Pesan pengguna tetap sama dengan mapSupabaseAuthError() (dipakai di banyak layar).
 */
export function classifySupabaseAuthError(err: unknown): {
  code: AuthErrorCode;
  message: string;
} {
  const msg = extractAuthErrorMessage(err);
  const lower = msg.toLowerCase();

  const rules: Array<[AuthErrorCode, string[], string]> = [
    [
      'invalid_credentials',
      ['invalid login credentials', 'invalid_credentials'],
      'Email atau kata sandi salah.',
    ],
    [
      'email_not_confirmed',
      ['email not confirmed'],
      'Email akun Anda belum diverifikasi. Silakan periksa kotak masuk email Anda.',
    ],
    [
      'banned',
      ['user banned', 'banned'],
      'Akun Anda sedang dinonaktifkan oleh Admin HRD.',
    ],
    [
      'email_rate_limit',
      ['email rate limit', 'over_email_send_rate_limit'],
      'Batas kirim email Supabase tercapai (maks. 2 email/jam tanpa Custom SMTP). Tunggu beberapa saat atau minta tautan reset dari Admin HRD.',
    ],
    [
      'rate_limited',
      ['rate limit', 'too many requests'],
      'Terlalu banyak percobaan login. Tunggu beberapa saat lalu coba lagi.',
    ],
    [
      'otp_expired',
      ['otp_expired', 'token has expired', 'invalid token'],
      'Tautan reset kata sandi sudah kedaluwarsa atau pernah dipakai. Silakan minta tautan baru.',
    ],
    [
      'already_registered',
      ['already registered', 'already exists'],
      'Email ini sudah terdaftar.',
    ],
    [
      'oauth_exchange',
      ['unable to exchange external code'],
      'Gagal menukar kode OAuth Google di server Supabase. Periksa kecocokan Client ID & Client Secret Google pada Supabase Dashboard (Authentication -> Providers -> Google).',
    ],
    [
      'flow_state_used',
      ['flow_state_already_used', 'state has already been used'],
      'Sesi login Google sudah kedaluwarsa atau sudah digunakan (hindari menekan Back/Refresh atau klik ganda saat redirect). Silakan klik Masuk dengan Google lagi.',
    ],
    [
      'network',
      ['network', 'failed to fetch'],
      'Koneksi internet bermasalah. Tidak dapat terhubung ke server Supabase.',
    ],
  ];

  for (const [code, needles, message] of rules) {
    if (needles.some((needle) => lower.includes(needle))) {
      return { code, message };
    }
  }
  return {
    code: 'unknown',
    message: msg || 'Autentikasi gagal. Periksa email, kata sandi, dan koneksi Anda.',
  };
}

export function mapSupabaseAuthError(err: unknown): string {
  return classifySupabaseAuthError(err).message;
}

function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error('VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY belum dikonfigurasi.');
  }
  return supabase;
}

async function extractEdgeFunctionError(error: unknown, fallback: string): Promise<string> {
  if (error !== null && typeof error === 'object' && 'context' in error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof ctx === 'object' && 'json' in ctx && typeof (ctx as Response).json === 'function') {
      try {
        const body = (await (ctx as Response).clone().json()) as { error?: unknown; message?: unknown };
        if (typeof body?.error === 'string' && body.error.trim()) return body.error.trim();
        if (typeof body?.message === 'string' && body.message.trim()) return body.message.trim();
      } catch {
        // fallback below
      }
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export interface ProvisionEmployeeResult {
  uid: string;
  nik?: string;
  dbProvisioned: boolean;
}

export async function provisionEmployeeAccount(
  email: string,
  password: string,
  displayName: string,
  options?: {
    redirectTo?: string;
    employee?: Record<string, unknown>;
    profile?: Record<string, unknown>;
  }
): Promise<ProvisionEmployeeResult> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<{
    uid: string;
    nik?: string;
    dbProvisioned?: boolean;
  }>('provision-employee', {
    body: {
      email,
      password,
      displayName,
      ...(options?.redirectTo ? { redirectTo: options.redirectTo } : {}),
      ...(options?.employee ? { employee: options.employee } : {}),
      ...(options?.profile ? { profile: options.profile } : {}),
    },
  });
  if (error || !data?.uid) {
    const message = await extractEdgeFunctionError(error, 'Gagal membuat akun karyawan.');
    if (message.includes('bukan administrator HRD')) {
      throw new Error(
        'Edge Function provision-employee di server Supabase masih versi lama (khusus HRD). Silakan deploy ulang supabase/functions/provision-employee ke Supabase agar Supervisor dapat menambahkan user.'
      );
    }
    throw new Error(message);
  }
  return {
    uid: data.uid,
    nik: data.nik,
    dbProvisioned: Boolean(data.dbProvisioned),
  };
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

export async function verifyRecoveryTokenHash(
  tokenHash: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = requireSupabase();
  const { error } = await client.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'recovery',
  });
  if (error) {
    return { ok: false, error: mapSupabaseAuthError(error) };
  }
  return { ok: true };
}

export interface EmployeePasswordResetResult {
  email: string;
  emailSent: boolean;
  emailError?: string;
  recoveryLink?: string;
}

export async function requestEmployeePasswordReset(
  uid: string,
  redirectTo: string
): Promise<EmployeePasswordResetResult> {
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<EmployeePasswordResetResult>(
    'reset-employee-password',
    {
      body: { uid, redirectTo },
    }
  );
  if (error || !data?.email) {
    throw new Error(error?.message || 'Gagal memproses reset kata sandi karyawan.');
  }
  return data;
}

export type ServiceConnectionStatus = 'connected' | 'unconfigured' | 'disconnected';

export interface ServiceHealthResult {
  status: ServiceConnectionStatus;
  latencyMs?: number;
  detail: string;
  /** Penjelasan tambahan mengapa koneksi gagal dan apa yang perlu diperiksa. */
  hint?: string;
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
