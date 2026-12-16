/**
 * Template Supabase Edge Function: `telemetry`
 * Salin ke: supabase/functions/telemetry/index.ts
 * Tambahkan ke supabase/config.toml:
 *   [functions.telemetry]
 *   verify_jwt = false
 *
 * Desain keamanan:
 * 1. User sudah login mengirim Authorization: Bearer <jwt> (memakai fetch keepalive).
 *    Token diverifikasi via auth.getUser(jwt) -> user_id diisi dari server (bukan klaim client).
 * 2. Event pra-login (gagal login, rate-limit 429, error boot sebelum login) boleh dikirim
 *    via sendBeacon/fetch tanpa JWT, TETAPI dibatasi ketat:
 *    - hanya event allowlist pra-login (auth_login_failed, auth_rate_limited, runtime_error, ...)
 *    - rate limit per IP per isolate (maks 20 req/menit)
 *    - maksimal 20 event per batch, maksimal 2 KB per payload
 *    - sanitasi string otomatis (hapus JWT, email, pola NIK/KTP 16 digit)
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALL_EVENTS = new Set([
  'session_boot',
  'web_vital',
  'runtime_error',
  'unhandled_rejection',
  'react_boundary_error',
  'auth_login_ok',
  'auth_login_failed',
  'auth_rate_limited',
  'realtime_error',
  'realtime_too_many_joins',
  'attendance_clock_in',
  'attendance_clock_out',
  'r2_upload_ok',
  'r2_upload_failed',
  'r2_fallback_base64',
  'api_error',
]);

const PRELOGIN_EVENTS = new Set([
  'session_boot',
  'web_vital',
  'runtime_error',
  'unhandled_rejection',
  'react_boundary_error',
  'auth_login_failed',
  'auth_rate_limited',
  'api_error',
]);

const PLATFORMS = new Set(['web', 'android_webview', 'android_kotlin']);
const LEVELS = new Set(['info', 'warn', 'error']);

// Batas DB (byte, bukan karakter): CHECK octet_length(payload::text) <= 2048.
// 1800 menyisakan margin untuk normalisasi JSONB (spasi setelah ':') dan pembungkus baris.
const MAX_PAYLOAD_BYTES = 1800;
const textEncoder = new TextEncoder();

function sliceByBytes(value: string, maxBytes: number): string {
  if (textEncoder.encode(value).length <= maxBytes) return value;
  let out = '';
  let used = 0;
  for (const ch of value) {
    const cost = textEncoder.encode(ch).length;
    if (used + cost > maxBytes) break;
    out += ch;
    used += cost;
  }
  return out;
}

// Rate limiter per IP per isolate (best-effort proteksi banjir pra-login)
const ipHits = new Map<string, { count: number; windowStart: number }>();
const WINDOW_MS = 60_000;
const MAX_ANON_BATCHES_PER_MIN = 20;

function allowAnonIp(ip: string): boolean {
  const now = Date.now();
  const entry = ipHits.get(ip);
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    ipHits.set(ip, { count: 1, windowStart: now });
    if (ipHits.size > 2000) ipHits.clear();
    return true;
  }
  if (entry.count >= MAX_ANON_BATCHES_PER_MIN) return false;
  entry.count += 1;
  return true;
}

function scrubPii(input: string): string {
  return input
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(/\b\d{15,16}\b/g, '[ID16_REDACTED]')
    .slice(0, 400);
}

function sanitizePayload(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 16)) {
    const cleanKey = k.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40);
    if (!cleanKey) continue;
    if (typeof v === 'string') out[cleanKey] = scrubPii(v);
    else if (typeof v === 'number' && Number.isFinite(v)) out[cleanKey] = v;
    else if (typeof v === 'boolean') out[cleanKey] = v;
  }
  // Batas DB: CHECK octet_length(payload::text) <= 2048 BYTE (bukan karakter).
  // JSONB juga menambah spasi setelah ':' saat disimpan, jadi sisakan margin.
  const serialized = JSON.stringify(out);
  if (textEncoder.encode(serialized).length > MAX_PAYLOAD_BYTES) {
    return { truncated: true, preview: sliceByBytes(serialized, 400) };
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: 'Server misconfigured' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verifikasi opsional: jika membawa Bearer token sah, ikat ke user_id
  let verifiedUserId: string | null = null;
  const authHeader = req.headers.get('Authorization') ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && !token.startsWith('sb_publishable_')) {
      const { data } = await admin.auth.getUser(token).catch(() => ({ data: { user: null } }));
      if (data?.user?.id) verifiedUserId = data.user.id;
    }
  }

  if (!verifiedUserId) {
    const clientIp =
      req.headers.get('cf-connecting-ip') ||
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    if (!allowAnonIp(clientIp)) {
      return new Response(JSON.stringify({ error: 'Rate limit telemetry tercapai' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  const body = (await req.json().catch(() => null)) as {
    sessionId?: unknown;
    platform?: unknown;
    appVersion?: unknown;
    events?: unknown[];
  } | null;

  if (!body || !Array.isArray(body.events) || body.events.length === 0) {
    return new Response(JSON.stringify({ error: 'events wajib berupa array non-kosong' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim().slice(0, 64)
      : 'anon';
  const platform =
    typeof body.platform === 'string' && PLATFORMS.has(body.platform) ? body.platform : 'web';
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 24) : '';

  const rows: Array<Record<string, unknown>> = [];
  for (const rawEv of body.events.slice(0, 20)) {
    if (!rawEv || typeof rawEv !== 'object') continue;
    const ev = rawEv as Record<string, unknown>;
    const name = typeof ev.event === 'string' ? ev.event.trim() : '';
    if (!ALL_EVENTS.has(name)) continue;
    if (!verifiedUserId && !PRELOGIN_EVENTS.has(name)) continue;

    const level = typeof ev.level === 'string' && LEVELS.has(ev.level) ? ev.level : 'info';
    const durationMs =
      typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)
        ? Math.min(600_000, Math.max(0, Math.round(ev.durationMs)))
        : null;

    rows.push({
      user_id: verifiedUserId,
      session_id: sessionId,
      platform,
      event: name,
      level,
      duration_ms: durationMs,
      app_version: appVersion,
      payload: sanitizePayload(ev.payload),
    });
  }

  if (rows.length === 0) {
    return new Response(JSON.stringify({ accepted: 0 }), {
      status: 202,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const { error } = await admin.from('app_events').insert(rows);
  if (error) {
    console.error('telemetry insert error:', error.message);
    return new Response(JSON.stringify({ error: 'Insert gagal' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ accepted: rows.length }), {
    status: 202,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
