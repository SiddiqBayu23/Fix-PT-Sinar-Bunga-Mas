/**
 * Template Modul Telemetry Frontend (Zero-Dependency, Fail-Silent)
 * Salin ke: frontend/src/utils/telemetry.ts
 * Lalu panggil `initTelemetry()` sekali di `frontend/src/main.tsx` SETELAH `render(<App />)`
 * dan panggil `trackTelemetry(...)` di `ErrorBoundary.tsx`, `HrisContext.tsx`, & `supabaseDb.ts`.
 *
 * Aturan keras:
 * - Tidak boleh melempar exception atau memblokir thread UI.
 * - Tidak menyimpan PII (email, NIK, KTP, isi foto, token).
 * - Saat user sudah login: pakai `fetch(..., { keepalive: true })` dengan Bearer JWT
 *   karena `navigator.sendBeacon` tidak mendukung header `Authorization`.
 * - Saat pra-login: boleh memakai `sendBeacon` / `fetch` tanpa JWT ke Edge Function
 *   `telemetry` (dibatasi ketat di server).
 */
import { supabase } from '../supabase';
import { APP_VERSION } from './appVersion';

export type TelemetryEventName =
  | 'session_boot'
  | 'web_vital'
  | 'runtime_error'
  | 'unhandled_rejection'
  | 'react_boundary_error'
  | 'auth_login_ok'
  | 'auth_login_failed'
  | 'auth_rate_limited'
  | 'realtime_error'
  | 'realtime_too_many_joins'
  | 'attendance_clock_in'
  | 'attendance_clock_out'
  | 'r2_upload_ok'
  | 'r2_upload_failed'
  | 'r2_fallback_base64'
  | 'api_error';

export type TelemetryLevel = 'info' | 'warn' | 'error';

interface QueuedEvent {
  event: TelemetryEventName;
  level: TelemetryLevel;
  durationMs?: number;
  payload?: Record<string, string | number | boolean>;
}

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
const TELEMETRY_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/telemetry` : '';

const MAX_QUEUE = 20;
const FLUSH_INTERVAL_MS = 10_000;
const MAX_EVENTS_PER_SESSION = 40; // jaring aman anti-flooding dari satu tab

const sessionId =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let initialized = false;
let sentInSession = 0;
let queue: QueuedEvent[] = [];
let flushTimer: number | null = null;
const dedupeSeen = new Set<string>();

function detectPlatform(): 'web' | 'android_webview' {
  if (typeof window !== 'undefined' && window.location?.origin === 'https://appassets.androidplatform.net') {
    return 'android_webview';
  }
  return 'web';
}

function scrubText(raw: string): string {
  return raw
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\b\d{15,16}\b/g, '[ID16]')
    .slice(0, 240);
}

async function flush(useBeacon = false): Promise<void> {
  if (!TELEMETRY_URL || !SUPABASE_ANON_KEY || queue.length === 0) return;
  const batch = queue.splice(0, MAX_QUEUE);
  const body = JSON.stringify({
    sessionId,
    platform: detectPlatform(),
    appVersion: APP_VERSION,
    events: batch,
  });

  try {
    let token = '';
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      token = data.session?.access_token ?? '';
    }

    if (useBeacon && !token && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      // HARUS text/plain: sendBeacon tidak bisa melakukan preflight CORS, sedangkan
      // Blob application/json ke origin lain (supabase.co) memicu preflight sehingga
      // request dibuang diam-diam. Edge Function tetap mem-parse body sebagai JSON.
      const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
      if (navigator.sendBeacon(TELEMETRY_URL, blob)) return;
      // Beacon ditolak (mis. queue penuh): lanjut ke fetch keepalive di bawah.
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    await fetch(TELEMETRY_URL, {
      method: 'POST',
      headers,
      body,
      keepalive: true,
    });
  } catch {
    // Fail-silent: jangan pernah mengganggu UI pengguna bila telemetry gagal.
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null || typeof window === 'undefined') return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flush(false);
  }, FLUSH_INTERVAL_MS);
}

export function trackTelemetry(
  event: TelemetryEventName,
  options?: {
    level?: TelemetryLevel;
    durationMs?: number;
    payload?: Record<string, string | number | boolean>;
    dedupeKey?: string;
    immediate?: boolean;
  }
): void {
  if (!TELEMETRY_URL || sentInSession >= MAX_EVENTS_PER_SESSION) return;
  if (options?.dedupeKey) {
    if (dedupeSeen.has(options.dedupeKey)) return;
    dedupeSeen.add(options.dedupeKey);
  }
  sentInSession += 1;

  const cleanPayload: Record<string, string | number | boolean> = {};
  if (options?.payload) {
    for (const [k, v] of Object.entries(options.payload)) {
      cleanPayload[k] = typeof v === 'string' ? scrubText(v) : v;
    }
  }

  queue.push({
    event,
    level: options?.level ?? 'info',
    durationMs: options?.durationMs,
    payload: cleanPayload,
  });

  if (options?.immediate || queue.length >= MAX_QUEUE) {
    void flush(false);
  } else {
    scheduleFlush();
  }
}

export function initTelemetry(): void {
  if (initialized || typeof window === 'undefined' || !TELEMETRY_URL) return;
  initialized = true;

  // 1) Catat error runtime global
  window.addEventListener('error', (ev) => {
    const msg = scrubText(ev.message || 'Unknown error');
    trackTelemetry('runtime_error', {
      level: 'error',
      dedupeKey: `err:${msg}:${ev.lineno}`,
      payload: {
        message: msg,
        source: ev.filename ? scrubText(ev.filename.split('/').pop() || '') : '',
        line: ev.lineno || 0,
      },
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const raw = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? 'Rejection');
    const msg = scrubText(raw);
    trackTelemetry('unhandled_rejection', {
      level: 'error',
      dedupeKey: `rej:${msg}`,
      payload: { message: msg },
    });
  });

  // 2) Waktu muat awal (Navigation Timing) tanpa dependency web-vitals eksternal.
  //    Bila modul dimuat setelah event `load` sudah lewat, kirim langsung.
  const reportBoot = () => {
    window.setTimeout(() => {
      try {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        if (nav) {
          trackTelemetry('session_boot', {
            level: 'info',
            durationMs: Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd || 0),
            payload: {
              ttfb_ms: Math.round(nav.responseStart - nav.requestStart),
              dom_ready_ms: Math.round(nav.domContentLoadedEventEnd),
            },
          });
        }
      } catch {
        // ignore
      }
    }, 0);
  };
  if (document.readyState === 'complete') {
    reportBoot();
  } else {
    window.addEventListener('load', reportBoot, { once: true });
  }

  // 3) Flush sebelum tab tertutup
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && queue.length > 0) {
      void flush(true);
    }
  });
}

/** Domain email saja (tanpa local-part) — tidak pernah mengirim alamat lengkap. */
function emailDomain(email: string): string {
  const at = email.lastIndexOf('@');
  return at >= 0 ? email.slice(at + 1).toLowerCase() : '';
}

async function sha256Hex(value: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      const bytes = new Uint8Array(digest);
      let hex = '';
      for (const b of bytes) hex += b.toString(16).padStart(2, '0');
      return hex;
    }
  } catch {
    // Konteks tidak aman / WebCrypto tidak tersedia: lanjut tanpa hash.
  }
  return '';
}

/**
 * Catat percobaan login gagal. PII yang dikirim hanya pseudonim:
 * `email_hash` (SHA-256 dari `VITE_TELEMETRY_SALT|email`, 16 hex pertama)
 * dan `email_domain`. Alamat email utuh tidak pernah dikirim.
 */
export async function reportLoginFailure(reason: string, email: string): Promise<void> {
  const normalized = (email || '').trim().toLowerCase();
  const salt = (import.meta.env.VITE_TELEMETRY_SALT ?? '').trim();
  const hash = normalized ? await sha256Hex(`${salt}|${normalized}`) : '';
  trackTelemetry('auth_login_failed', {
    level: 'warn',
    immediate: true,
    payload: {
      reason: reason.slice(0, 40),
      email_hash: hash ? hash.slice(0, 16) : '',
      email_domain: normalized ? emailDomain(normalized) : '',
    },
  });
}
